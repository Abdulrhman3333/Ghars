export type SegmentResult = {
  verseKey: string;
  surahNumber: number;
  ayahNumber: number;
  pageNumber?: number;
  startMs: number;
  endMs: number;
  text: string;
  matchScore: number;
};

export type QuranPageEntry = {
  surah_number: number;
  surah_name: string;
  surah_name_ar: string;
  ayah_number: number;
  text: string;
};

export type QuranPagesMap = Record<string, QuranPageEntry[]>;

/**
 * Stage 1 of 2-stage global Quran verse recognition:
 * Scores all 604 pages by word, bigram, and character 3-gram overlap with the ASR transcript
 * and returns the top candidate page windows (e.g. [[582, 583], [595, 596], ...]).
 */
export function findCandidatePagesFromTranscript(
  transcript: string,
  pagesMap: QuranPagesMap,
  hintPages: number[] = [],
  topK = 5,
): number[][] {
  const norm = normalizeArabic(transcript);
  const words = norm.split(' ').filter(Boolean);
  if (words.length === 0) {
    return hintPages.length > 0 ? [hintPages] : [[582]];
  }

  const basmala = ['بسم', 'الله', 'الرحمن', 'الرحيم'];
  const istiadha = ['اعوذ', 'بالله', 'من', 'الشيطان', 'الرجيم'];
  let offset = 0;
  for (const prefix of [istiadha, basmala]) {
    if (words.length - offset > prefix.length) {
      const slice = words.slice(offset, offset + prefix.length).join(' ');
      if (similarityRatio(slice, prefix.join(' ')) >= 75) {
        offset += prefix.length;
      }
    }
  }
  const activeWords = words.length > offset ? words.slice(offset) : words;
  const wordSet = new Set(activeWords);
  const bigrams = new Set<string>();
  for (let i = 0; i < activeWords.length - 1; i++) {
    bigrams.add(`${activeWords[i]} ${activeWords[i + 1]}`);
  }
  const joined = activeWords.join(' ');
  const char3Grams = new Set<string>();
  for (let i = 0; i <= joined.length - 3; i++) {
    char3Grams.add(joined.slice(i, i + 3));
  }

  const scored: Array<{ page: number; score: number }> = [];
  for (let p = 1; p <= 604; p++) {
    const ayahs = pagesMap[String(p)];
    if (!ayahs || ayahs.length === 0) continue;
    const pNorm = normalizeArabic(ayahs.map((a) => a.text).join(' '));
    const pWords = pNorm.split(' ').filter(Boolean);
    if (pWords.length === 0) continue;
    const pWordSet = new Set(pWords);
    let wHits = 0;
    for (const w of wordSet) {
      if (pWordSet.has(w)) wHits++;
    }
    let bHits = 0;
    if (bigrams.size > 0) {
      const pBigrams = new Set<string>();
      for (let i = 0; i < pWords.length - 1; i++) {
        pBigrams.add(`${pWords[i]} ${pWords[i + 1]}`);
      }
      for (const b of bigrams) {
        if (pBigrams.has(b)) bHits++;
      }
    }
    let cHits = 0;
    if (char3Grams.size > 0) {
      for (const g of char3Grams) {
        if (pNorm.includes(g)) cHits++;
      }
    }
    const wScore = wHits / Math.max(1, wordSet.size);
    const bScore = bigrams.size > 0 ? bHits / bigrams.size : 0;
    const cScore = char3Grams.size > 0 ? cHits / char3Grams.size : 0;
    const hintBonus = hintPages.includes(p) ? 0.03 : 0;
    const score = wScore * 0.45 + bScore * 0.35 + cScore * 0.2 + hintBonus;
    scored.push({ page: p, score });
  }

  scored.sort((a, b) => b.score - a.score);
  const windows: number[][] = [];
  if (hintPages.length > 0) {
    windows.push(hintPages);
  }
  for (const item of scored.slice(0, topK)) {
    const win = item.page < 604 ? [item.page, item.page + 1] : [item.page];
    if (!windows.some((w) => w.join(',') === win.join(','))) {
      windows.push(win);
    }
  }
  return windows.length > 0 ? windows : [[582]];
}

export type AsrWord = {
  word: string;
  norm: string;
  start: number;
  end: number;
  island: number;
};

/** Normalize Arabic text for robust fuzzy matching between ASR output and Mushaf text. */
export function normalizeArabic(text: string): string {
  if (!text) return '';
  return text
    .replace(/ى\u0670/g, 'ا')
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/[ىئ]/g, 'ي')
    .replace(/[ؤ]/g, 'و')
    .replace(/ة/g, 'ه')
    .replace(/[^\u0621-\u064A\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalized Levenshtein similarity ratio in [0..100], matching rapidfuzz.fuzz.ratio. */
export function similarityRatio(a: string, b: string): number {
  if (!a && !b) return 100;
  if (!a || !b) return 0;
  if (a === b) return 100;
  const m = a.length;
  const n = b.length;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 2;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  const dist = prev[n];
  return Math.max(0, Math.min(100, ((m + n - dist) / (m + n)) * 100));
}

export function estimateWordTimesInIsland(
  words: string[],
  islandStart: number,
  islandEnd: number,
  rmsList: number[],
  islandIndex: number,
): AsrWord[] {
  const nWords = words.length;
  const duration = Math.max(0.05, islandEnd - islandStart);
  if (nWords === 1) {
    return [
      {
        word: words[0],
        norm: normalizeArabic(words[0]),
        start: islandStart,
        end: islandEnd,
        island: islandIndex,
      },
    ];
  }

  const weights = words.map((w) => {
    const nw = normalizeArabic(w);
    const baseLen = Math.max(1, nw.length);
    let longVowels = 0;
    for (const c of nw) {
      if (c === 'ا' || c === 'و' || c === 'ي') longVowels++;
    }
    return baseLen + 0.6 * longVowels;
  });
  const totalWeight = weights.reduce((acc, v) => acc + v, 0);
  const cumWeights: number[] = [];
  let running = 0;
  for (const w of weights) {
    running += w;
    cumWeights.push(running / totalWeight);
  }

  const boundaries: number[] = [islandStart];
  const searchRadiusSec = Math.min(0.22, (duration / nWords) * 0.4);

  for (let i = 0; i < nWords - 1; i++) {
    const expectedRelT = cumWeights[i] * duration;
    const minRelT = Math.max(0.02, expectedRelT - searchRadiusSec);
    const maxRelT = Math.min(duration - 0.02, expectedRelT + searchRadiusSec);

    const idxMin = Math.max(0, Math.floor((islandStart + minRelT) / 0.01));
    const idxMax = Math.min(rmsList.length - 1, Math.floor((islandStart + maxRelT) / 0.01));

    let snappedT = islandStart + expectedRelT;
    if (idxMax > idxMin && rmsList.length > 0) {
      const windowRms = rmsList.slice(idxMin, idxMax + 1);
      const minR = Math.min(...windowRms);
      const ptp = Math.max(...windowRms) - minR + 1e-8;
      let bestCost = Infinity;
      let bestIdx = idxMin;
      for (let k = 0; k < windowRms.length; k++) {
        const normR = (windowRms[k] - minR) / ptp;
        const pos = windowRms.length > 1 ? -1 + (2 * k) / (windowRms.length - 1) : 0;
        const cost = normR + 0.35 * (pos * pos);
        if (cost < bestCost) {
          bestCost = cost;
          bestIdx = idxMin + k;
        }
      }
      snappedT = bestIdx * 0.01;
    }

    snappedT = Math.max(
      boundaries[boundaries.length - 1] + 0.04,
      Math.min(islandEnd - 0.04 * (nWords - 1 - i), snappedT),
    );
    boundaries.push(snappedT);
  }
  boundaries.push(islandEnd);

  return words.map((w, i) => ({
    word: w,
    norm: normalizeArabic(w),
    start: Number(boundaries[i].toFixed(3)),
    end: Number(boundaries[i + 1].toFixed(3)),
    island: islandIndex,
  }));
}

function verseSegmentScore(
  segWords: string[],
  segStr: string,
  targetWords: string[],
  targetStr: string,
  asrWords: AsrWord[],
  endWordIdx: number,
  isLastVerse: boolean,
): number {
  const textSim = similarityRatio(segStr, targetStr);
  const firstWordSim =
    segWords.length > 0 && targetWords.length > 0
      ? similarityRatio(segWords[0], targetWords[0])
      : 0;
  const lastWordSim =
    segWords.length > 0 && targetWords.length > 0
      ? similarityRatio(segWords[segWords.length - 1], targetWords[targetWords.length - 1])
      : 0;
  const wordDiff = Math.abs(segWords.length - targetWords.length);
  const lenPenalty = wordDiff * 12.0;

  let pauseBonus = 0;
  if (!isLastVerse && endWordIdx < asrWords.length && endWordIdx > 0) {
    if (asrWords[endWordIdx - 1].island !== asrWords[endWordIdx].island) {
      pauseBonus = 18.0;
    }
  }

  return 0.65 * textSim + 0.2 * firstWordSim + 0.15 * lastWordSim - lenPenalty + pauseBonus;
}

/**
 * Matches ASR words with timestamps against the candidate verses on the visited Mushaf page(s)
 * and finds the exact verse where the user started and stopped reciting, regardless of position on the page.
 */
export function matchRecitedVersesFromAsr(
  asrWords: AsrWord[],
  ayahEntries: Array<{
    verseKey: string;
    surahNumber: number;
    ayahNumber: number;
    pageNumber?: number;
    text: string;
    normText: string;
    normWords: string[];
  }>,
  totalSec: number,
): SegmentResult[] {
  if (asrWords.length === 0 || ayahEntries.length === 0) return [];

  const recitedNormWords = asrWords.map((w) => w.norm);
  const basmalaWords = ['بسم', 'الله', 'الرحمن', 'الرحيم'];
  const istiadhaWords = ['اعوذ', 'بالله', 'من', 'الشيطان', 'الرجيم'];

  let startWordOffset = 0;
  for (const prefix of [istiadhaWords, basmalaWords]) {
    if (recitedNormWords.length - startWordOffset > prefix.length) {
      const candidate = recitedNormWords
        .slice(startWordOffset, startWordOffset + prefix.length)
        .join(' ');
      if (similarityRatio(candidate, prefix.join(' ')) >= 75) {
        startWordOffset += prefix.length;
      }
    }
  }

  let activeAsrWords = asrWords.slice(startWordOffset);
  let activeNormWords = activeAsrWords.map((w) => w.norm);
  if (activeAsrWords.length === 0) return [];

  const nAyahs = ayahEntries.length;
  let bestScore = -1;
  let bestSpan: [number, number] = [0, 0];
  let bestLeadTrim = 0;

  const maxLeadTrim = activeAsrWords.length >= 4 ? 1 : 0;
  for (let leadTrim = 0; leadTrim <= maxLeadTrim; leadTrim++) {
    const subNormWords = activeNormWords.slice(leadTrim);
    if (subNormWords.length === 0) continue;
    const subFullStr = subNormWords.join(' ');

    for (let i = 0; i < nAyahs; i++) {
      const concatWords: string[] = [];
      for (let j = i; j < nAyahs; j++) {
        concatWords.push(...ayahEntries[j].normWords);
        const candidateStr = concatWords.join(' ');
        const sim = similarityRatio(subFullStr, candidateStr);
        const firstWSim = concatWords.length > 0 ? similarityRatio(subNormWords[0], concatWords[0]) : 0;
        const lastWSim =
          concatWords.length > 0
            ? similarityRatio(subNormWords[subNormWords.length - 1], concatWords[concatWords.length - 1])
            : 0;
        const lenRatio =
          Math.min(subNormWords.length, concatWords.length) /
          Math.max(1, Math.max(subNormWords.length, concatWords.length));
        const score =
          sim * 0.72 +
          firstWSim * 0.1 +
          lastWSim * 0.06 +
          lenRatio * 100 * 0.12 -
          leadTrim * 2.5;

        if (score > bestScore) {
          bestScore = score;
          bestSpan = [i, j];
          bestLeadTrim = leadTrim;
        }
        if (concatWords.length > subNormWords.length * 2.2 + 6) break;
      }
    }
  }

  activeAsrWords = activeAsrWords.slice(bestLeadTrim);
  activeNormWords = activeAsrWords.map((w) => w.norm);
  const selectedAyahs = ayahEntries.slice(bestSpan[0], bestSpan[1] + 1);
  const nW = activeAsrWords.length;
  const nV = selectedAyahs.length;

  let rawVerses: Array<{
    verseKey: string;
    surahNumber: number;
    ayahNumber: number;
    pageNumber?: number;
    text: string;
    startTime: number;
    endTime: number;
    matchScore: number;
  }> = [];

  if (nV === 1) {
    const ayah = selectedAyahs[0];
    rawVerses = [
      {
        verseKey: ayah.verseKey,
        surahNumber: ayah.surahNumber,
        ayahNumber: ayah.ayahNumber,
        pageNumber: ayah.pageNumber,
        text: ayah.text,
        startTime: activeAsrWords[0].start,
        endTime: activeAsrWords[activeAsrWords.length - 1].end,
        matchScore: Number(bestScore.toFixed(1)),
      },
    ];
  } else {
    const dp: number[][] = Array.from({ length: nV }, () => new Array(nW + 1).fill(-1e9));
    const backtrack: number[][] = Array.from({ length: nV }, () => new Array(nW + 1).fill(0));

    for (let wEnd = 1; wEnd <= nW - (nV - 1); wEnd++) {
      const segWords = activeNormWords.slice(0, wEnd);
      dp[0][wEnd] = verseSegmentScore(
        segWords,
        segWords.join(' '),
        selectedAyahs[0].normWords,
        selectedAyahs[0].normText,
        activeAsrWords,
        wEnd,
        false,
      );
    }

    for (let v = 1; v < nV; v++) {
      const wMin = v + 1;
      const wMax = nW - (nV - 1 - v);
      for (let wEnd = wMin; wEnd <= wMax; wEnd++) {
        if (v === nV - 1 && wEnd !== nW) continue;
        for (let wPrev = v; wPrev < wEnd; wPrev++) {
          if (dp[v - 1][wPrev] <= -1e8) continue;
          const segWords = activeNormWords.slice(wPrev, wEnd);
          const s = verseSegmentScore(
            segWords,
            segWords.join(' '),
            selectedAyahs[v].normWords,
            selectedAyahs[v].normText,
            activeAsrWords,
            wEnd,
            v === nV - 1,
          );
          const total = dp[v - 1][wPrev] + s;
          if (total > dp[v][wEnd]) {
            dp[v][wEnd] = total;
            backtrack[v][wEnd] = wPrev;
          }
        }
      }
    }

    const splits: number[] = [nW];
    let currW = nW;
    for (let v = nV - 1; v > 0; v--) {
      const prevW = backtrack[v][currW];
      splits.push(prevW);
      currW = prevW;
    }
    splits.push(0);
    splits.reverse();

    for (let v = 0; v < nV; v++) {
      const wStart = splits[v];
      const wEnd = splits[v + 1];
      const verseAsr = activeAsrWords.slice(wStart, wEnd);
      if (verseAsr.length === 0) continue;
      const ayah = selectedAyahs[v];
      const segNorm = verseAsr.map((w) => w.norm).join(' ');
      const vScore = similarityRatio(segNorm, ayah.normText);
      rawVerses.push({
        verseKey: ayah.verseKey,
        surahNumber: ayah.surahNumber,
        ayahNumber: ayah.ayahNumber,
        pageNumber: ayah.pageNumber,
        text: ayah.text,
        startTime: verseAsr[0].start,
        endTime: verseAsr[verseAsr.length - 1].end,
        matchScore: Number(vScore.toFixed(1)),
      });
    }
  }

  const padBeforeSec = 0.08;
  const padAfterSec = 0.12;
  return rawVerses.map((v, i) => {
    const prevEnd = i > 0 ? rawVerses[i - 1].endTime : 0;
    const nextStart = i + 1 < rawVerses.length ? rawVerses[i + 1].startTime : totalSec;
    const startSec = Math.max(prevEnd, v.startTime - padBeforeSec);
    const gapToNext = Math.max(0, nextStart - v.endTime);
    const endSec = Math.min(totalSec, v.endTime + Math.min(padAfterSec, gapToNext * 0.5 + 0.02));
    return {
      verseKey: v.verseKey,
      surahNumber: v.surahNumber,
      ayahNumber: v.ayahNumber,
      pageNumber: v.pageNumber,
      startMs: Math.max(0, Math.round(startSec * 1000)),
      endMs: Math.max(1, Math.round(endSec * 1000)),
      text: v.text,
      matchScore: v.matchScore,
    };
  });
}
