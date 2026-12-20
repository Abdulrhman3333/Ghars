import { describe, it, expect } from 'vitest';
import { pageInput, matches, all } from '@/lib/mushaf/reading';
import index from '@/lib/mushaf/page-index.json';
import { readFileSync } from 'node:fs';
import type { MarkRow } from '@/lib/mushaf/plan';

describe('reader navigation', () => {
  it('waits for possible suffixes and accepts Arabic digits', () => {
    expect(pageInput('٥٨')).toEqual({ page: 58, delay: 700 });
    expect(pageInput('۵۸۲')).toEqual({ page: 582, delay: 0 });
    expect(pageInput('90')?.delay).toBe(0);
    expect(pageInput('٦٠٤')?.page).toBe(604);
  });
  it.each(['', '0', '605', '1.5', '1e2', '-1', '0001'])('rejects %s', (v) =>
    expect(pageInput(v)).toBeNull(),
  );
  it('uses the first page of every chapter and juz in the snapshot', () => {
    const sql = readFileSync('supabase/seed/quran_snapshot.sql', 'utf8');
    const chapters = new Map(),
      parts = new Map();
    for (const [, c, p, j] of sql.matchAll(/\('\d+:\d+', (\d+), \d+, (\d+), (\d+),/g)) {
      if (!chapters.has(c)) chapters.set(c, Number(p));
      if (!parts.has(j)) parts.set(j, Number(p));
    }
    expect(chapters.size).toBe(114);
    expect(parts.size).toBe(30);
    expect(index.chapters).toEqual([...chapters.values()]);
    expect(index.parts).toEqual([...parts.values()]);
  });
});
describe('personal marks', () => {
  const row: MarkRow = {
    markerId: 'a',
    date: new Date(2026, 4, 11, 23, 59).toISOString(),
    id: 'x',
    location: '78:1:2',
    letterIndex: null,
    typeId: 1,
    subtypeId: null,
    readonly: true,
  };
  it('includes all marks on initial load', () => expect(matches(row, all, 'owner')).toBe(true));
  it('includes the entire last day', () =>
    expect(matches(row, { ...all, to: '2026-05-11' }, 'owner')).toBe(true));
  it('combines inclusive start and multiple reviewers', () => {
    const filter = { from: '2026-05-11', to: '', people: ['a', 'b'] };
    expect(matches(row, filter, 'owner')).toBe(true);
    expect(matches({ ...row, markerId: 'c' }, filter, 'owner')).toBe(false);
    expect(matches(row, { ...filter, from: '2026-05-12' }, 'owner')).toBe(false);
  });
});
