import {it,expect} from 'vitest';
import {estimate,ordered,titleFor,type Settings} from '@/lib/mushaf/session-range';
import type {LocalMarkChange} from '@/lib/mushaf/local-marks';
const settings:Settings={title:'',notes:'',pages:[583,582],from:'78:39',to:'79:1',manual:false};
const mark:LocalMarkChange={id:'1',insertId:'m',location:'78:25:1',createdAt:1,removeIds:[],
  insert:{letterIndex:null,typeId:1,subtypeId:null}};
it('manual > recording > remaining marks > visited pages',()=>{
  expect(estimate({...settings,manual:true},['78:4'],[mark])).toEqual({source:'manual',from:'78:39',to:'79:1'});
  expect(estimate(settings,['78:10','78:2'],[mark])).toEqual({source:'recording',from:'78:2',to:'78:10'});
  expect(estimate(settings,[],[mark])).toEqual({source:'marks',from:'78:25',to:'78:25'});
  const removed={...mark,id:'2',insert:null,removeIds:['m']};
  expect(estimate(settings,[],[mark,removed])).toMatchObject({source:'pages',from:'78:1'});
});
it('validates actual verse bounds across chapters and generates a label',()=>{
  expect(ordered('78:40','79:1')).toBe(true);
  expect(ordered('78:41','79:1')).toBe(false);
  expect(ordered('79:1','78:40')).toBe(false);
  expect(titleFor(estimate(settings,[],[mark]),{78:'النبأ'})).toBe('النبأ 25');
});
