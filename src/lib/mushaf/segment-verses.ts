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
 * ANTI-HALLUCINATION SEQUENTIAL VERSE ALIGNMENT:
 * Matches ASR words with timestamps against the candidate verses on the visited Mushaf page(s).
 * - Locks onto the starting verse where the user begins reciting.
 * - Advances sequentially verse-by-verse (`vCursor -> vCursor + 1`).
 * - Forbids jumping to a distant verse on a single misheard/hallucinated word (e.g. jumping from
 *   80:1 «عبس وتولى» to 80:21 «أماته فأقبره»), requiring a 3-consecutive-word high-confidence anchor
 *   for any non-sequential jump.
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
  const hasFatiha1 = ayahEntries.some((a) => a.surahNumber === 1 && a.ayahNumber === 1);
  const prefixes = hasFatiha1 ? [istiadhaWords] : [istiadhaWords, basmalaWords];

  let startWordOffset = 0;
  for (const prefix of prefixes) {
    if (recitedNormWords.length - startWordOffset >= prefix.length) {
      const candidate = recitedNormWords
        .slice(startWordOffset, startWordOffset + prefix.length)
        .join(' ');
      if (similarityRatio(candidate, prefix.join(' ')) >= 74) {
        startWordOffset += prefix.length;
      }
    }
  }

  const activeAsrWords = asrWords.slice(startWordOffset);
  const spokenNorms = activeAsrWords.map((w) => w.norm);
  const nSpoken = activeAsrWords.length;
  if (nSpoken === 0) return [];

  function bestConsumeForAyah(
    wStart: number,
    ayah: (typeof ayahEntries)[number],
  ): { score: number; wEnd: number } {
    const targetWords = ayah.normWords;
    const targetStr = ayah.normText;
    const nT = targetWords.length;
    if (nT === 0 || wStart >= nSpoken) return { score: 0, wEnd: wStart };

    const minTake = Math.max(1, Math.floor(nT * 0.5));
    const maxTake = Math.min(nSpoken - wStart, Math.max(nT + 3, Math.ceil(nT * 1.6)));
    if (maxTake < 1) return { score: 0, wEnd: wStart };

    let bestStructural = -1e9;
    let bestEnd = wStart + 1;

    for (let take = minTake; take <= maxTake; take++) {
      const wEnd = wStart + take;
      const segWords = spokenNorms.slice(wStart, wEnd);
      const segStr = segWords.join(' ');
      const s = verseSegmentScore(
        segWords,
        segStr,
        targetWords,
        targetStr,
        activeAsrWords,
        wEnd,
        wEnd === nSpoken,
      );
      if (s > bestStructural) {
        bestStructural = s;
        bestEnd = wEnd;
      }
    }

    const chosenWords = spokenNorms.slice(wStart, bestEnd);
    const chosenStr = chosenWords.join(' ');
    const lexicalSim = similarityRatio(chosenStr, targetStr);
    const firstWordSim =
      chosenWords.length > 0 && targetWords.length > 0
        ? similarityRatio(chosenWords[0], targetWords[0])
        : 0;
    const lastWordSim =
      chosenWords.length > 0 && targetWords.length > 0
        ? similarityRatio(chosenWords[chosenWords.length - 1], targetWords[targetWords.length - 1])
        : 0;

    // Require genuine lexical overlap with the target verse, not just pause bonus
    const combined =
      0.68 * lexicalSim +
      0.16 * firstWordSim +
      0.16 * lastWordSim -
      Math.abs(chosenWords.length - nT) * 7.5;
    return {
      score: Math.max(0, Math.min(100, Math.max(lexicalSim * 0.92, combined))),
      wEnd: bestEnd,
    };
  }

  function hasStrongAnchorForJump(
    wStart: number,
    ayah: (typeof ayahEntries)[number],
  ): boolean {
    const tWords = ayah.normWords;
    const rem = nSpoken - wStart;
    if (tWords.length >= 3) {
      if (rem < 3) return false;
      const s0 = similarityRatio(spokenNorms[wStart], tWords[0]);
      const s1 = similarityRatio(spokenNorms[wStart + 1], tWords[1]);
      const s2 = similarityRatio(spokenNorms[wStart + 2], tWords[2]);
      return Math.min(s0, s1, s2) >= 78 && (s0 + s1 + s2) / 3 >= 85;
    }
    if (tWords.length === 2) {
      if (rem < 2) return false;
      const s0 = similarityRatio(spokenNorms[wStart], tWords[0]);
      const s1 = similarityRatio(spokenNorms[wStart + 1], tWords[1]);
      return s0 >= 88 && s1 >= 88;
    }
    return false;
  }

  // Step 1: Find the initial starting verse (`vCursor`) at the beginning of the recording
  // Allow skipping at most 1 leading noise word (e.g. mic click hallucination)
  let bestInitScore = -1;
  let vCursor = -1;
  let wCursor = 0;
  const maxLeadSkip = nSpoken >= 3 ? 1 : 0;

  for (let wTry = 0; wTry <= maxLeadSkip; wTry++) {
    for (let idx = 0; idx < ayahEntries.length; idx++) {
      const { score } = bestConsumeForAyah(wTry, ayahEntries[idx]);
      const adj = score - wTry * 4.0;
      if (adj > bestInitScore) {
        bestInitScore = adj;
        vCursor = idx;
        wCursor = wTry;
      }
    }
  }

  if (vCursor < 0 || bestInitScore < 58) return [];

  const rawVerses: Array<{
    verseKey: string;
    surahNumber: number;
    ayahNumber: number;
    pageNumber?: number;
    text: string;
    startTime: number;
    endTime: number;
    matchScore: number;
  }> = [];

  // Step 2: Walk through the spoken words sequentially verse by verse
  while (wCursor < nSpoken && vCursor < ayahEntries.length) {
    const currAyah = ayahEntries[vCursor];
    const { score: scoreCurr, wEnd: wEndCurr } = bestConsumeForAyah(wCursor, currAyah);

    if (scoreCurr >= 60 && wEndCurr > wCursor) {
      const verseAsr = activeAsrWords.slice(wCursor, wEndCurr);
      const segNorm = verseAsr.map((w) => w.norm).join(' ');
      const rawSim = similarityRatio(segNorm, currAyah.normText);
      rawVerses.push({
        verseKey: currAyah.verseKey,
        surahNumber: currAyah.surahNumber,
        ayahNumber: currAyah.ayahNumber,
        pageNumber: currAyah.pageNumber,
        text: currAyah.text,
        startTime: verseAsr[0].start,
        endTime: verseAsr[verseAsr.length - 1].end,
        matchScore: Number(Math.max(rawSim, scoreCurr).toFixed(1)),
      });
      wCursor = wEndCurr;
      vCursor += 1;
      continue;
    }

    // Check if skipping 1 noise/stumble word lets us match the immediate expected `currAyah`
    if (wCursor + 1 < nSpoken) {
      const { score: scoreSkip1, wEnd: wEndSkip1 } = bestConsumeForAyah(wCursor + 1, currAyah);
      if (scoreSkip1 >= 68 && wEndSkip1 > wCursor + 1) {
        wCursor += 1;
        continue;
      }
    }

    // Only allow a non-sequential jump to another verse if the 3-Consecutive-Word Anchor passes!
    let jumpedIdx: number | null = null;
    let bestJumpScore = 82;
    for (let candIdx = 0; candIdx < ayahEntries.length; candIdx++) {
      if (candIdx === vCursor) continue;
      const candAyah = ayahEntries[candIdx];
      if (hasStrongAnchorForJump(wCursor, candAyah)) {
        const { score: scJump } = bestConsumeForAyah(wCursor, candAyah);
        if (scJump > bestJumpScore) {
          bestJumpScore = scJump;
          jumpedIdx = candIdx;
        }
      }
    }

    if (jumpedIdx !== null) {
      vCursor = jumpedIdx;
      continue;
    }

    // Otherwise: the word at `wCursor` is a single mispronounced or hallucinated word.
    // Do NOT jump to another verse! Discard this token and stay locked on `vCursor`.
    wCursor += 1;
  }

  if (rawVerses.length === 0) return [];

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
