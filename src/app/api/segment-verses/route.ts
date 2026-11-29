import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  estimateWordTimesInIsland,
  findCandidatePagesFromTranscript,
  matchRecitedVersesFromAsr,
  normalizeArabic,
  type AsrWord,
  type QuranPagesMap,
  type SegmentResult,
} from '@/lib/mushaf/segment-verses';

const execFileAsync = promisify(execFile);

let cachedPagesMap: QuranPagesMap | null = null;
async function getQuranPagesMap(repoRoot: string): Promise<QuranPagesMap | null> {
  if (cachedPagesMap) return cachedPagesMap;
  const filePath = path.join(repoRoot, 'verses_segmentation', 'quran_pages.json');
  if (!existsSync(filePath)) return null;
  try {
    const raw = await readFile(filePath, 'utf-8');
    cachedPagesMap = JSON.parse(raw) as QuranPagesMap;
    return cachedPagesMap;
  } catch {
    return null;
  }
}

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

/**
 * Pure TypeScript verse segmentation from a 16kHz 16-bit mono PCM WAV buffer.
 * Supports optional browser/ASR transcript (or island transcripts) so it can detect any verse
 * on the visited page(s) even when starting from the middle of a page.
 */
async function segmentVersesInNode(
  wavBuffer: Buffer,
  pages: number[],
  clientTranscript: string | null,
  supabase: Awaited<ReturnType<typeof createClient>>,
  repoRoot: string,
): Promise<{ detectedStartPage: number; transcript: string; segments: SegmentResult[] }> {
  let targetPages = [...pages];

  // If the client captured a transcript (e.g. via Web Speech API), run Stage 1 global N-gram search
  // across all 604 pages so the user does NOT have to be on the exact Mushaf page while recording!
  if (clientTranscript && normalizeArabic(clientTranscript).length >= 4) {
    const pagesMap = await getQuranPagesMap(repoRoot);
    if (pagesMap) {
      const candidateWindows = findCandidatePagesFromTranscript(clientTranscript, pagesMap, pages, 3);
      for (const win of candidateWindows) {
        for (const p of win) {
          if (!targetPages.includes(p)) targetPages.push(p);
        }
      }
    }
  }

  const { data: words } = await supabase
    .from('quran_words')
    .select('verse_key, word_position, text_uthmani, page')
    .in('page', targetPages)
    .order('page')
    .order('verse_key')
    .order('word_position');

  if (!words || words.length === 0) {
    return { detectedStartPage: pages[0] ?? 582, transcript: '', segments: [] };
  }

  // Group words by verse in reading order across all target pages
  const verseOrder: string[] = [];
  const verseWords = new Map<string, string[]>();
  const versePage = new Map<string, number>();
  const sortedWords = [...words].sort((a, b) => {
    const [ca, va] = a.verse_key.split(':').map(Number);
    const [cb, vb] = b.verse_key.split(':').map(Number);
    return ca - cb || va - vb || a.word_position - b.word_position;
  });
  for (const w of sortedWords) {
    if (!verseWords.has(w.verse_key)) {
      verseOrder.push(w.verse_key);
      verseWords.set(w.verse_key, []);
      versePage.set(w.verse_key, w.page);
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
  const islands = merged.filter(([s, e]) => e - s >= 0.2);
  if (islands.length === 0) {
    islands.push([0, totalSec]);
  }

  const ayahEntries = verseOrder.map((vKey) => {
    const [surahNumber, ayahNumber] = vKey.split(':').map(Number);
    const wList = verseWords.get(vKey) ?? [];
    const text = wList.join(' ');
    const normText = normalizeArabic(text);
    const normWords = normText.split(' ').filter(Boolean);
    const charWeight = Math.max(1, normText.replace(/\s+/g, '').length);
    return {
      verseKey: vKey,
      surahNumber,
      ayahNumber,
      pageNumber: versePage.get(vKey) ?? pages[0] ?? 582,
      text,
      normText,
      normWords,
      wordCount: Math.max(1, normWords.length),
      charWeight,
    };
  });

  // If we have a transcript from browser SpeechRecognition or external ASR, align words to speech islands
  const cleanClientWords = (clientTranscript ?? '')
    .split(/\s+/)
    .filter((w) => normalizeArabic(w).length > 0);
  if (cleanClientWords.length > 0) {
    const totalIslandDur = Math.max(
      0.1,
      islands.reduce((acc, [s, e]) => acc + (e - s), 0),
    );
    const asrWords: AsrWord[] = [];
    let wordCursor = 0;
    for (let idx = 0; idx < islands.length; idx++) {
      const [s, e] = islands[idx];
      const remWords = cleanClientWords.length - wordCursor;
      if (remWords <= 0) break;
      const count =
        idx === islands.length - 1
          ? remWords
          : Math.max(
              1,
              Math.min(
                remWords - (islands.length - 1 - idx),
                Math.round(((e - s) / totalIslandDur) * cleanClientWords.length),
              ),
            );
      const chunkWords = cleanClientWords.slice(wordCursor, wordCursor + count);
      wordCursor += count;
      asrWords.push(...estimateWordTimesInIsland(chunkWords, s, e, rmsList, idx));
    }
    const segments = matchRecitedVersesFromAsr(asrWords, ayahEntries, totalSec);
    if (segments.length > 0) {
      return {
        detectedStartPage: segments[0]?.pageNumber ?? pages[0] ?? 582,
        transcript: cleanClientWords.join(' '),
        segments,
      };
    }
  }

  // Acoustic duration-pattern matching across any starting verse on the visited page(s):
  // Instead of hardcoding `slice(0, targetCount)`, find the starting verse whose cumulative
  // word/character durations best match the observed speech island durations.
  const totalSpeechSec = islands.reduce((acc, [s, e]) => acc + (e - s), 0);
  const islandDurations = islands.map(([s, e]) => Math.max(0.15, e - s));

  let bestStartIdx = 0;
  let bestCount = Math.min(ayahEntries.length, Math.max(1, islands.length));
  let bestAcousticCost = Infinity;

  for (let startIdx = 0; startIdx < ayahEntries.length; startIdx++) {
    let cumWords = 0;
    let estCount = 0;
    for (let k = startIdx; k < ayahEntries.length; k++) {
      cumWords += ayahEntries[k].wordCount;
      estCount++;
      if (cumWords * 0.55 >= totalSpeechSec) break;
    }
    const candidateCounts = new Set<number>([
      Math.min(ayahEntries.length - startIdx, Math.max(1, islands.length)),
      Math.min(ayahEntries.length - startIdx, Math.max(1, estCount)),
    ]);

    for (const count of candidateCounts) {
      if (count <= 0 || startIdx + count > ayahEntries.length) continue;
      const slice = ayahEntries.slice(startIdx, startIdx + count);
      const totalChars = slice.reduce((acc, v) => acc + v.charWeight, 0);
      const expectedSec = slice.reduce((acc, v) => acc + v.wordCount * 0.52, 0);
      let cost = Math.abs(totalSpeechSec - expectedSec) / Math.max(1, totalSpeechSec);

      if (count === islands.length && count > 1) {
        for (let m = 0; m < count; m++) {
          const islandFrac = islandDurations[m] / totalSpeechSec;
          const verseFrac = slice[m].charWeight / totalChars;
          cost += Math.abs(islandFrac - verseFrac) * 1.5;
        }
      } else {
        cost += Math.abs(count - islands.length) * 0.35;
      }

      cost += startIdx * 0.005;

      if (cost < bestAcousticCost) {
        bestAcousticCost = cost;
        bestStartIdx = startIdx;
        bestCount = count;
      }
    }
  }

  const selectedVerses = ayahEntries.slice(bestStartIdx, bestStartIdx + bestCount);
  if (selectedVerses.length === 0) {
    return { detectedStartPage: pages[0] ?? 582, transcript: '', segments: [] };
  }

  const detectedStartPage = selectedVerses[0]?.pageNumber ?? pages[0] ?? 582;

  if (islands.length === selectedVerses.length) {
    const segments: SegmentResult[] = selectedVerses.map((v, idx) => {
      const [s, e] = islands[idx];
      const padS = Math.max(idx > 0 ? islands[idx - 1][1] : 0, s - 0.08);
      const padE = Math.min(idx + 1 < islands.length ? islands[idx + 1][0] : totalSec, e + 0.12);
      return {
        verseKey: v.verseKey,
        surahNumber: v.surahNumber,
        ayahNumber: v.ayahNumber,
        pageNumber: v.pageNumber,
        startMs: Math.max(0, Math.round(padS * 1000)),
        endMs: Math.max(1, Math.round(padE * 1000)),
        text: v.text,
        matchScore: 95,
      };
    });
    return {
      detectedStartPage,
      transcript: selectedVerses.map((v) => v.text).join(' '),
      segments,
    };
  }

  const spanStart = islands[0][0];
  const spanEnd = islands[islands.length - 1][1];
  const spanDur = Math.max(0.2, spanEnd - spanStart);
  const totalWeight = selectedVerses.reduce((acc, v) => acc + v.charWeight, 0);

  let cumW = 0;
  const boundaries: number[] = [Math.max(0, spanStart - 0.08)];
  for (let i = 0; i < selectedVerses.length - 1; i++) {
    cumW += selectedVerses[i].charWeight;
    const expectedT = spanStart + (cumW / totalWeight) * spanDur;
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
    pageNumber: v.pageNumber,
    startMs: Math.max(0, Math.round(boundaries[idx] * 1000)),
    endMs: Math.max(Math.round(boundaries[idx] * 1000) + 50, Math.round(boundaries[idx + 1] * 1000)),
    text: v.text,
    matchScore: 90,
  }));

  return {
    detectedStartPage,
    transcript: selectedVerses.map((v) => v.text).join(' '),
    segments,
  };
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
