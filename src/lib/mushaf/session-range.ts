import pages from './verse-pages.json';
import {mergeSessionMarkChanges,type LocalMarkChange} from './local-marks';

export type Span = {from:string;to:string;source:'manual'|'recording'|'marks'|'pages'};
export type Settings = {title:string;notes:string;manual:boolean;from:string;to:string;pages:number[]};
export const verseNumber = (v:string) => {
  const [c,n]=v.split(':').map(Number);
  return pages[c-1]?.[n-1] ? c*1000+n : NaN;
};
export function ordered(from:string,to:string){return verseNumber(from)<=verseNumber(to)}
function extent(locations:string[],source:Span['source']):Span|undefined{
  const keys=locations.map(loc=>loc.split(':').slice(0,2).join(':')).filter(k=>Number.isFinite(verseNumber(k)));
  keys.sort((a,b)=>verseNumber(a)-verseNumber(b));
  if(keys.length)return {from:keys[0],to:keys[keys.length-1],source};
}
export function estimate(settings:Settings,recording:string[],changes:LocalMarkChange[],base:string[]=[]):Span{
  if(settings.manual)return {from:settings.from,to:settings.to,source:'manual'};
  const aligned=extent(recording,'recording');
  if(aligned)return aligned;
  const marks=extent([...base,...mergeSessionMarkChanges([],changes).map(r=>r.location)],'marks');
  if(marks)return marks;
  const visited=new Set(settings.pages);
  const keys:string[]=[];
  pages.forEach((verses,c)=>verses.forEach((page,v)=>{
    if(visited.has(page))keys.push((c+1)+':'+(v+1));
  }));
  return extent(keys,'pages')??{from:'78:1',to:'78:1',source:'pages'};
}
export function draftKey(owner:string,id:string){return 'ghars:settings:'+owner+':'+id}
export function titleFor(span:Span,names:Record<number,string>){
  const label=(key:string)=>{const [c,v]=key.split(':');return names[+c]+' '+v};
  return span.from===span.to?label(span.from):label(span.from)+' – '+label(span.to);
}
