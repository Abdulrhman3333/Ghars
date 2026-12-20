import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import type { SegmentResult } from '@/lib/mushaf/segment-verses';
import { segmentVersesInNode } from '@/lib/mushaf/segment-verses-node';

const execFileAsync = promisify(execFile);

function resolvePythonBinary(repoRoot: string): string | null {
  const candidates = [
    path.join(repoRoot, 'verses_segmentation', '.venv', 'Scripts', 'python.exe'),
    path.join(repoRoot, 'verses_segmentation', '.venv', 'bin', 'python'),
    path.join(repoRoot, '.venv', 'Scripts', 'python.exe'),
    path.join(repoRoot, '.venv', 'bin', 'python'),
    'python',
    'py',
  ];
  for (const candidate of candidates) {
    if (candidate === 'python' || candidate === 'py' || existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export async function GET() {
  const modalWorkerUrl = process.env.MODAL_WORKER_URL?.trim();
  if (modalWorkerUrl) {
    void fetch(modalWorkerUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(15_000),
    }).catch(() => undefined);
  }
  return NextResponse.json({ status: 'warming' });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Invalid form data' }, { status: 400 });
  }

  const page = Number(formData.get('page'));
  const rawPages = String(formData.get('pages') ?? '');
  const clientTranscript =
    typeof formData.get('clientTranscript') === 'string'
      ? String(formData.get('clientTranscript')).trim()
      : null;

  const pages: number[] = [];
  if (rawPages) {
    for (const part of rawPages.split(',')) {
      const p = Number(part.trim());
      if (Number.isInteger(p) && p >= 1 && p <= 604 && !pages.includes(p)) {
        pages.push(p);
      }
    }
  }
  if (Number.isInteger(page) && page >= 1 && page <= 604 && !pages.includes(page)) {
    pages.push(page);
  }

  const audio = formData.get('audio');
  if (pages.length === 0 || !(audio instanceof File) || audio.size === 0) {
    return NextResponse.json({ error: 'Invalid page or audio file' }, { status: 400 });
  }

  const primaryPage = pages[0];
  const buffer = Buffer.from(await audio.arrayBuffer());
  const repoRoot = process.cwd();

  // 1. Primary Production Path: Modal.com Serverless GPU Worker (~1 second response, zero local wait)
  const modalWorkerUrl = process.env.MODAL_WORKER_URL?.trim();
  if (modalWorkerUrl) {
    try {
      const response = await fetch(modalWorkerUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pages,
          page: primaryPage,
          audio_base64: buffer.toString('base64'),
        }),
        signal: AbortSignal.timeout(45_000),
      });
      if (response.ok) {
        const parsed = (await response.json()) as {
          page?: number;
          detectedStartPage?: number;
          transcript?: string;
          segments?: SegmentResult[];
        };
        if (Array.isArray(parsed.segments)) {
          return NextResponse.json(parsed);
        }
      }
    } catch {
      // Fall through to local Python / Node fallback if Modal is temporarily unreachable
    }
  }

  const scriptPath = path.join(repoRoot, 'verses_segmentation', 'segment_verses.py');
  const pythonBin = resolvePythonBinary(repoRoot);

  // 1. If local Python virtual environment with HuggingFace Whisper is present, run the exact Python script
  if (pythonBin && existsSync(scriptPath)) {
    const tempDir = path.join(tmpdir(), 'ghars-segmentation');
    await mkdir(tempDir, { recursive: true });
    const tempFile = path.join(tempDir, `rec_${crypto.randomUUID()}.wav`);
    try {
      await writeFile(tempFile, buffer);
      const { stdout } = await execFileAsync(
        pythonBin,
        [
          scriptPath,
          '--page',
          String(primaryPage),
          '--pages',
          pages.join(','),
          '--audio',
          tempFile,
          '--json',
          '--no-play',
        ],
        {
          cwd: path.join(repoRoot, 'verses_segmentation'),
          timeout: 120_000,
          maxBuffer: 10 * 1024 * 1024,
          env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        },
      );

      const lines = stdout
        .trim()
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const jsonLine = lines[lines.length - 1] ?? '{}';
      const parsed = JSON.parse(jsonLine);
      if (Array.isArray(parsed.segments) && parsed.segments.length > 0) {
        return NextResponse.json(parsed);
      }
    } catch {
      // Fall through to pure Node segmentation if Python fails
    } finally {
      await unlink(tempFile).catch(() => undefined);
    }
  }

  // 2. Serverless / fallback: Node segmentation (uses clientTranscript if available, or acoustic alignment)
  try {
    const fallbackResult = await segmentVersesInNode(
      buffer,
      pages,
      clientTranscript,
      supabase,
      repoRoot,
    );
    return NextResponse.json({
      page: fallbackResult.detectedStartPage,
      pages,
      ...fallbackResult,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Segmentation failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
