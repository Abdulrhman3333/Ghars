import pages from './verse-pages.json';
import { verseNumber } from './session-range';
import { encode } from './trim-audio';

export type Reader = 'husary' | 'minshawy';
export type Take = { samples: Float32Array; listened: boolean };
export const rate = 16000;

export function chapterRange(chapter: number) {
  return { from: chapter + ':1', to: chapter + ':' + pages[chapter - 1].length };
}

export function verseKeys(from: string, to: string) {
  const keys: string[] = [];
  const start = verseNumber(from), end = verseNumber(to);
  pages.forEach((verses, c) => verses.forEach((_, v) => {
    const n = (c + 1) * 1000 + v + 1;
    if (n >= start && n <= end) keys.push((c + 1) + ':' + (v + 1));
  }));
  return keys;
}

export async function decode(blob: Blob) {
  const buffer = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await blob.arrayBuffer());
  if (!buffer.length) throw new Error('Empty audio');
  return buffer.getChannelData(0);
}

// Use sample offsets, not rounded clip durations, so boundaries never drift.
export function assemble(keys: string[], takes: Map<string, Take>, reader: Reader) {
  const samples = new Float32Array(keys.reduce((n, key) => n + takes.get(key)!.samples.length, 0));
  let offset = 0;
  const ms = () => Math.round(offset * 1000 / rate);
  const segments = keys.map(verseKey => {
    const take = takes.get(verseKey)!;
    const startMs = ms();
    samples.set(take.samples, offset);
    offset += take.samples.length;
    return { verseKey, startMs, endMs: ms(), imitation: { reader, listened: take.listened } };
  });
  return { audio: encode(samples), seconds: Math.ceil(offset / rate), segments };
}
