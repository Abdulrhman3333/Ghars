import {draftStore,type Draft} from './recordings';
export type Voice = Draft & {location:string;gapIndex?:number;id:string};
const active=new Set<string>();
const failed=new Map<string,Voice>();
export function voiceBusy(key:string,value:boolean){
  if(value) active.add(key);
  else active.delete(key);
}
export async function pendingVoice(key:string){
  return failed.get(key) ?? await draftStore('voice:'+key) as Voice|undefined;
}
export async function keepVoice(key:string,value:Voice|null){
  if(value) failed.set(key,value);
  await draftStore('voice:'+key,value);
  failed.delete(key);
}
export async function voiceBlocked(key:string){
  return active.has(key) || !!await pendingVoice(key);
}
export function denormalizeVoice(clip:Voice,session:string){
  const form=new FormData();
  form.set('sessionId',session);
  form.set('location',clip.location);
  form.set('uploadId',clip.id);
  if(clip.gapIndex!=null)form.set('gapIndex',String(clip.gapIndex));
  form.set('durationSeconds',String(clip.seconds));
  form.set('audio',clip.audio,'word.'+(clip.audio.type.includes('wav')?'wav':clip.audio.type.includes('mp4')?'m4a':'webm'));
  return form;
}
