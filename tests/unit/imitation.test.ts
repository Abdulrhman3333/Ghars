import { describe, expect, it } from 'vitest';
import { assemble, chapterRange, verseKeys, type Take } from '@/lib/mushaf/imitation';

describe('imitation', () => {
  it('selects whole surahs and keeps inclusive boundaries across surahs', () => {
    expect(chapterRange(2)).toEqual({from:'2:1',to:'2:286'});
    expect(verseKeys('2:286','3:2')).toEqual(['2:286','3:1','3:2']);
    expect(verseKeys('1:1','1:1')).toEqual(['1:1']);
    expect(verseKeys('2:287','3:1')).toEqual([]);
    expect(verseKeys('3:2','3:1')).toEqual([]);
  });

  it('uses only the latest take in verse order and aligns the WAV to exact sample offsets', async () => {
    const takes = new Map<string, Take>();
    takes.set('1:2',{samples:new Float32Array(8007),listened:true});
    takes.set('1:3',{samples:new Float32Array(8007),listened:true});
    takes.set('1:2',{samples:new Float32Array(8007).fill(1),listened:false});
    const result=assemble(['1:2','1:3'],takes,'minshawy');
    expect(result.segments).toEqual([
      {verseKey:'1:2',startMs:0,endMs:500,imitation:{reader:'minshawy',listened:false}},
      {verseKey:'1:3',startMs:500,endMs:1001,imitation:{reader:'minshawy',listened:true}},
    ]);
    const wav=new DataView(await result.audio.arrayBuffer());
    expect(wav.getUint32(24,true)).toBe(16000);
    expect(wav.getUint32(40,true)).toBe(16014*2);
    expect(wav.getInt16(44,true)).toBe(32767);
    expect(wav.getInt16(44+8007*2,true)).toBe(0);
  });
});
