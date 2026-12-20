'use client';

import {useEffect,useRef,useState} from 'react';
import {usePathname} from 'next/navigation';
import {createClient} from '@/lib/supabase/client';
import {getSessionMarkChanges,flushSessionMarkChanges} from '@/lib/mushaf/local-marks';
import {draftKey,estimate,titleFor,ordered,type Settings,type Span} from '@/lib/mushaf/session-range';
import pages from '@/lib/mushaf/verse-pages.json';
import {toArabicDigits} from '@/lib/utils';
import ar from '@/messages/ar.json';
const f=ar.flow;

export type Context={
  canEscalate:boolean; names:Record<number,string>; partner?:string; student:boolean; reply:boolean;
  initial:Settings; revision:number; recording:string[]; base:string[];
};

export function useSettings(owner:string,id:string,ctx:Context|undefined,open:boolean){
  const path=usePathname();
  const key=draftKey(owner,id);
  const [settings,setSettings]=useState(ctx?.initial);
  const [recording,setRecording]=useState(ctx?.recording??[]);
  const [status,setStatus]=useState('');
  const [marks,setMarks]=useState<Awaited<ReturnType<typeof getSessionMarkChanges>>>([]);
  const revision=useRef(ctx?.revision??0);
  const latest=useRef(ctx?.initial);
  const scheduled=useRef<ReturnType<typeof setTimeout>|null>(null);
  const closed=useRef(false);
  const [capture,setCapture]=useState({busy:false,ready:false});
  async function sync(){
    if(!ctx||!latest.current||closed.current)return true;
    if(scheduled.current)clearTimeout(scheduled.current);
    const version=revision.current;
    setStatus(f.savingDraft);
    try{
      const {data,error}=await createClient().rpc('save_session_settings',{
        p_session:id,p_revision:version,p_settings:latest.current,
      });
      if(version!==revision.current)return false;
      if(error)throw error;
      setStatus(data?f.savedDraftStatus:f.settingsConflict);
      return !!data;
    }catch{
      if(version===revision.current)setStatus(f.retryDraft);
      return false;
    }
  }
  function update(value:Settings){
    if(closed.current)return;
    latest.current=value;
    setSettings(value);
    revision.current=Math.max(revision.current+1,Date.now());
    try{
      localStorage.setItem(key,JSON.stringify({value,revision:revision.current}));
      setStatus(f.localDraftStatus);
    }catch{setStatus(f.savingDraft)}
    if(scheduled.current)clearTimeout(scheduled.current);
    scheduled.current=setTimeout(()=>void sync(),600);
  }
  function clear(){
    closed.current=true;
    if(scheduled.current)clearTimeout(scheduled.current);
    localStorage.removeItem(key);
  }
  useEffect(()=>{
    if(!ctx)return;
    const page=Number(path.split('/').pop());
    if(!Number.isInteger(page)||page<1||page>604)return;
    let current=latest.current!;
    try{
      const saved=JSON.parse(localStorage.getItem(key)??'null');
      if(saved?.revision>revision.current && saved.value?.pages){
        current=saved.value; revision.current=saved.revision;
      }
    }catch{}
    update({...current,pages:[...new Set([...current.pages,page])]});
  },[path,key]);
  useEffect(()=>{
    if(!ctx)return;
    const online=()=>void sync();
    function audio(e:Event){
      const data=(e as CustomEvent).detail;
      if(data.id!==id)return;
      setCapture({ready:data.ready,busy:data.busy});
      setRecording(data.keys);
    }
    window.addEventListener('online',online);
    window.addEventListener('ghars:student-status',audio);
    return ()=>{
      window.removeEventListener('online',online);
      window.removeEventListener('ghars:student-status',audio);
      if(scheduled.current)clearTimeout(scheduled.current);
    };
  },[id]);
  useEffect(()=>{
    if(!open||!ctx)return;
    const storage='review:'+owner+':'+id;
    void flushSessionMarkChanges(storage).then(()=>getSessionMarkChanges(storage)).then(setMarks)
      .catch(()=>setStatus(f.markError));
  },[open,owner,id]);
  const span=settings&&ctx?estimate(settings,recording,marks,ctx.base):undefined;
  const title=span&&ctx?titleFor(span,ctx.names):'';
  const valid=!span||ordered(span.from,span.to);
  const payload=span&&settings?{...span,title:settings.title.trim()||title,notes:settings.notes}:undefined;
  return {settings,span,title,valid,payload,status,update,clear,sync,capture};
}

export function VerseEndpoint({value,label,names,change}:{
  value:string; label:string; names:Context['names']; change:(value:string,chapterChanged:boolean)=>void
}){
    const [chapter,verse]=value.split(':').map(Number);
    return <div className="flex items-center gap-2">
      <span className="w-8">{label}</span>
      <select className="field-input min-w-0 flex-1" value={chapter} aria-label={label+' '+f.surah}
        onChange={e=>change(e.target.value+':1',true)}>
        {Object.entries(names).map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select>
      <select className="field-input !w-24" value={verse} aria-label={label+' '+f.verse}
        onChange={e=>change(chapter+':'+e.target.value,false)}>
        {pages[chapter-1].map((_,i)=><option key={i} value={i+1}>{toArabicDigits(i+1)}</option>)}
      </select>
    </div>;
}

export function SettingsFields({ctx,model}:{ctx:Context;model:ReturnType<typeof useSettings>}){
  const {settings,span,title,valid,update}=model;
  if(!settings || !span)return null;
  return <>
    <label className="block">{f.sessionTitle}
      <input className="field-input" maxLength={120} value={settings.title} placeholder={title}
        onChange={e=>update({...settings,title:e.target.value})}/>
    </label>
    <label className="flex items-center gap-2"><input type="checkbox" checked={settings.manual}
      onChange={e=>update({...settings,manual:e.target.checked,from:span.from,to:span.to})}/>{f.manualRange}</label>
    {settings.manual?<>
      <VerseEndpoint value={span.from} label={f.fromVerse} names={ctx.names} change={from=>update({...settings,from})}/>
      <VerseEndpoint value={span.to} label={f.toVerse} names={ctx.names} change={to=>update({...settings,to})}/>
    </>:
      <p className="rounded-lg bg-emerald-50 p-3 text-sm">{f.suggested} · {toArabicDigits(title)}
        <small className="block">{span.source==='recording'?f.recordingRange:span.source==='marks'?f.marksRange:f.pagesRange}</small>
      </p>}
    {!valid&&<p role="alert" className="text-danger">{f.rangeWrong}</p>}
  </>;
}
