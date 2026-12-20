import {toAsciiDigits} from '@/lib/utils';

export function reviewerCodes(selected:string[],raw:string){
  const normalized=toAsciiDigits(raw).replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-1776));
  return [...new Set([...selected,...normalized.split(/[\s,،;؛]+/)].filter(Boolean))];
}
export function previewRecipients(codes:string[],people:{code:string;person:string}[]){
  const byCode=new Map(people.map(p=>[p.code,p.person]));
  const invalid=codes.filter(code=>!byCode.has(code));
  const unique=new Map<string,string>();
  for(const code of codes){
    const person=byCode.get(code);
    if(person)unique.set(person,code);
  }
  return {invalid,valid:[...unique.values()]};
}
