import 'server-only';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_MUSHAF_PAGE } from '@/lib/config';
import type { createClient } from '@/lib/supabase/server';
import {
  estimateWordTimesInIsland,
  findCandidatePagesFromTranscript,
  matchRecitedVersesFromAsr,
  normalizeArabic,
  type AsrWord,
  type QuranPagesMap,
  type SegmentResult,
} from './segment-verses';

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

/**
 * Pure TypeScript verse segmentation from a 16kHz 16-bit mono PCM WAV buffer.
 * Supports optional browser/ASR transcript (or island transcripts) so it can detect any verse
 * on the visited page(s) even when starting from the middle of a page.
 */
export async function segmentVersesInNode(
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
    return { detectedStartPage: pages[0] ?? DEFAULT_MUSHAF_PAGE, transcript: '', segments: [] };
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
      pageNumber: versePage.get(vKey) ?? pages[0] ?? DEFAULT_MUSHAF_PAGE,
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
        detectedStartPage: segments[0]?.pageNumber ?? pages[0] ?? DEFAULT_MUSHAF_PAGE,
        transcript: cleanClientWords.join(' '),
        segments,
      };
    }
  }

  // If no ASR transcript is available at all, do NOT guess a random middle verse on the page by duration
  // (which causes verse-jumping hallucinations like matching a 2s clip of 80:1 "عبس وتولى" to 80:21 "أماته فأقبره").
  return { detectedStartPage: pages[0] ?? DEFAULT_MUSHAF_PAGE, transcript: '', segments: [] };
}

/** Pre-warms the Modal Serverless Worker container as soon as the user clicks "Start Recording". */
