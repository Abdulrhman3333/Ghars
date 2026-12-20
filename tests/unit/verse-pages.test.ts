import {expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import pages from '../../src/lib/mushaf/verse-pages.json';

it('maps every verse to its snapshot page, including chapters sharing a page',()=>{
  const seed=readFileSync('supabase/seed/quran_snapshot.sql','utf8');
  const actual=pages.flatMap((chapter,c)=>chapter.map((page,v)=>[c+1,v+1,page]));
  const expected=Array.from(seed.matchAll(/\('\d+:\d+', (\d+), (\d+), (\d+),/g),m=>m.slice(1).map(Number));
  expect(actual).toHaveLength(6236);
  expect(actual).toEqual(expected);
});
