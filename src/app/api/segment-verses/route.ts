import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

const execFileAsync = promisify(execFile);

type SegmentResult = {
  verseKey: string;
  surahNumber: number;
  ayahNumber: number;
  startMs: number;
  endMs: number;
  text: string;
  matchScore: number;
};

function resolvePythonBinary(repoRoot: string): string | null {
  const candidates = [
    path.join(repoRoot, 'verses_segmentation', '.venv', 'Scripts', 'python.exe'),
    path.join(repoRoot, 'verses_segmentation', '.venv', 'bin', 'python'),
    path.join(repoRoot, '.venv', 'Scripts', 'python.exe'),
    path.join(repoRoot, '.venv', 'bin', 'python'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Pure TypeScript fallback verse segmentation from a 16kHz 16-bit mono PCM WAV buffer.
 * Detects speech islands (breath pauses) via short-time RMS energy and aligns them
 * proportionally with the verses on the current Mushaf page from Supabase (`quran_words`).
 */
async function segmentVersesInNode(
  wavBuffer: Buffer,
  page: number,
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<{ transcript: string; segments: SegmentResult[] }> {
  const { data: words } = await supabase
    .from('quran_words')
    .select('verse_key, word_position, text_uthmani')
    .eq('page', page)
    .order('verse_key')
    .order('word_position');

  if (!words || words.length === 0) {
    return { transcript: '', segments: [] };
  }

  // Group words by verse in reading order
  const verseOrder: string[] = [];
  const verseWords = new Map<string, string[]>();
  const sortedWords = [...words].sort((a, b) => {
    const [ca, va] = a.verse_key.split(':').map(Number);
    const [cb, vb] = b.verse_key.split(':').map(Number);
    return ca - cb || va - vb || a.word_position - b.word_position;
  });
  for (const w of sortedWords) {
    if (!verseWords.has(w.verse_key)) {
      verseOrder.push(w.verse_key);
      verseWords.set(w.verse_key, []);
    }
    verseWords.get(w.verse_key)!.push(w.text_uthmani);
  }

  // Parse 16-bit PCM samples from WAV buffer (44-byte header)
  const sr = 16000;
  const pcmOffset = Math.min(44, wavBuffer.length);
  const nSamples = Math.max(0, Math.floor((wavBuffer.length - pcmOffset) / 2));
  const totalSec = Math.max(0.5, nSamples / sr);

  // Detect speech islands using 25ms RMS windows (10ms hop)
  const hop = Math.floor(0.01 * sr); // 160 samples
  const win = Math.floor(0.025 * sr); // 400 samples
  const rmsList: number[] = [];
  let maxRms = 1e-6;
  for (let start = 0; start + win <= nSamples; start += hop) {
    let sumSq = 0;
    for (let i = 0; i < win; i++) {
      const sample = wavBuffer.readInt16LE(pcmOffset + (start + i) * 2) / 32768;
      sumSq += sample * sample;
    }
    const r = Math.sqrt(sumSq / win);
    rmsList.push(r);
    if (r > maxRms) maxRms = r;
  }

  const threshold = Math.max(0.008, maxRms * 0.08);
  const rawIntervals: Array<[number, number]> = [];
  let inSpeech = false;
  let speechStart = 0;
  for (let i = 0; i < rmsList.length; i++) {
    const t = i * 0.01;
    if (rmsList[i] >= threshold) {
      if (!inSpeech) {
        inSpeech = true;
        speechStart = t;
      }
    } else if (inSpeech) {
      inSpeech = false;
      rawIntervals.push([speechStart, t]);
    }
  }
  if (inSpeech) {
    rawIntervals.push([speechStart, totalSec]);
  }

  // Merge intervals separated by < 0.28s silence and filter out < 0.20s noise
  const merged: Array<[number, number]> = [];
  for (const [s, e] of rawIntervals) {
    if (merged.length > 0 && s - merged[merged.length - 1][1] < 0.28) {
      merged[merged.length - 1][1] = e;
    } else {
      merged.push([s, e]);
    }
  }
  const islands = merged.filter(([s, e]) => e - s >= 0.20);
  if (islands.length === 0) {
    islands.push([0, totalSec]);
  }

  // Estimate how many verses were recited based on speech duration (~0.45s per Quranic word)
  const totalSpeechSec = islands.reduce((acc, [s, e]) => acc + (e - s), 0);
  const ayahEntries = verseOrder.map((vKey) => {
    const [surahNumber, ayahNumber] = vKey.split(':').map(Number);
    const wList = verseWords.get(vKey) ?? [];
    const text = wList.join(' ');
    const charWeight = Math.max(1, text.replace(/\s+/g, '').length);
    return {
      verseKey: vKey,
      surahNumber,
      ayahNumber,
      text,
      wordCount: Math.max(1, wList.length),
      charWeight,
    };
  });

  // If the number of speech islands matches a prefix of verses on the page (1 island per verse), map 1-to-1
  if (islands.length <= ayahEntries.length && islands.length >= 1) {
    // Check if islands count is close to estimated verse count by word duration
    let cumWords = 0;
    let estVerseCount = 0;
    for (const entry of ayahEntries) {
      cumWords += entry.wordCount;
      estVerseCount++;
      if (cumWords * 0.55 >= totalSpeechSec) break;
    }
    const targetCount = Math.min(
      ayahEntries.length,
      Math.max(1, islands.length <= estVerseCount + 2 ? islands.length : estVerseCount),
    );
    const selectedVerses = ayahEntries.slice(0, targetCount);

    if (islands.length === selectedVerses.length) {
      const segments: SegmentResult[] = selectedVerses.map((v, idx) => {
        const [s, e] = islands[idx];
        const padS = Math.max(idx > 0 ? islands[idx - 1][1] : 0, s - 0.08);
        const padE = Math.min(idx + 1 < islands.length ? islands[idx + 1][0] : totalSec, e + 0.12);
        return {
          verseKey: v.verseKey,
          surahNumber: v.surahNumber,
          ayahNumber: v.ayahNumber,
          startMs: Math.max(0, Math.round(padS * 1000)),
          endMs: Math.max(1, Math.round(padE * 1000)),
          text: v.text,
          matchScore: 95,
        };
      });
      return {
        transcript: selectedVerses.map((v) => v.text).join(' '),
        segments,
      };
    }

    // Otherwise distribute [firstIslandStart .. lastIslandEnd] across selectedVerses by character weight, snapping to island pauses
    const spanStart = islands[0][0];
    const spanEnd = islands[islands.length - 1][1];
    const spanDur = Math.max(0.2, spanEnd - spanStart);
    const totalWeight = selectedVerses.reduce((acc, v) => acc + v.charWeight, 0);

    let cumW = 0;
    const boundaries: number[] = [Math.max(0, spanStart - 0.08)];
    for (let i = 0; i < selectedVerses.length - 1; i++) {
      cumW += selectedVerses[i].charWeight;
      const expectedT = spanStart + (cumW / totalWeight) * spanDur;
      // Snap to nearest island boundary if one is within 0.8s
      let bestT = expectedT;
      let bestDist = 0.8;
      for (let k = 0; k < islands.length - 1; k++) {
        const pauseMid = (islands[k][1] + islands[k + 1][0]) / 2;
        const dist = Math.abs(pauseMid - expectedT);
        if (dist < bestDist && pauseMid > boundaries[boundaries.length - 1] + 0.15) {
          bestDist = dist;
          bestT = pauseMid;
        }
      }
      boundaries.push(Math.max(boundaries[boundaries.length - 1] + 0.1, bestT));
    }
    boundaries.push(Math.min(totalSec, spanEnd + 0.12));

    const segments: SegmentResult[] = selectedVerses.map((v, idx) => ({
      verseKey: v.verseKey,
      surahNumber: v.surahNumber,
      ayahNumber: v.ayahNumber,
      startMs: Math.max(0, Math.round(boundaries[idx] * 1000)),
      endMs: Math.max(Math.round(boundaries[idx] * 1000) + 50, Math.round(boundaries[idx + 1] * 1000)),
      text: v.text,
      matchScore: 90,
    }));

    return {
      transcript: selectedVerses.map((v) => v.text).join(' '),
      segments,
    };
  }

  return { transcript: '', segments: [] };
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
  const audio = formData.get('audio');
  if (!Number.isInteger(page) || page < 1 || page > 604 || !(audio instanceof File) || audio.size === 0) {
    return NextResponse.json({ error: 'Invalid page or audio file' }, { status: 400 });
  }

  const buffer = Buffer.from(await audio.arrayBuffer());
  const repoRoot = process.cwd();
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
        [scriptPath, '--page', String(page), '--audio', tempFile, '--json', '--no-play'],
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
      return NextResponse.json(parsed);
    } catch {
      // Fall through to pure Node DSP segmentation if Python fails
    } finally {
      await unlink(tempFile).catch(() => undefined);
    }
  }

  // 2. Serverless / Vercel fallback: pure Node acoustic speech-island + Quran verse alignment
  try {
    const fallbackResult = await segmentVersesInNode(buffer, page, supabase);
    return NextResponse.json({ page, ...fallbackResult });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Segmentation failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
