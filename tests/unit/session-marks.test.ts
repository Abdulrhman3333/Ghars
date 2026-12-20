import {it,expect} from 'vitest';
import {sessionMark,type MarkRow} from '@/lib/mushaf/plan';
import {mergeSessionMarkChanges} from '@/lib/mushaf/local-marks';
import {clusterize} from '@/lib/mushaf/clusters';

const loc='78:1:1';
const initial:MarkRow={location:loc,typeId:1,id:'old',readonly:true,letterIndex:null,subtypeId:null};
function apply(rows:MarkRow[],id:string,type:number,gap?:number,note?:string){
  return mergeSessionMarkChanges(rows,[{...sessionMark(rows,loc,type,null,null,gap,note),
    id,insertId:id,createdAt:1}]);
}
it('keeps old marks and independent current types when toggling',()=>{
  const a=apply([initial],'a',1);
  const b=apply(a,'b',2);
  expect(b.map(r=>r.id)).toEqual(['old','a','b']);
  expect(apply(b,'c',1).map(r=>r.id)).toEqual(['old','b']);
});
it('restores and edits gaps separately without separating vowel marks',()=>{
  expect(clusterize('عَمَّ')).toEqual(['عَ','مَّ']);
  const before=apply([],'before',3,0);
  const inside=apply(before,'inside',3,1,'one');
  const edited=apply(inside,'edited',3,1,'two');
  expect(edited.map(r=>[r.gapIndex,r.note])).toEqual([[0,undefined],[1,'two']]);
  expect(apply(edited,'toggle',3,1)).toEqual(before);
});
