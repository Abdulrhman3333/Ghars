'use client';

import {useEffect, useState} from 'react';
import Link from 'next/link';
import {Sheet} from '@/components/sheet';
import {ayahAudioUrl, useMushafListening, wordAudioUrl} from '@/lib/mushaf/listening';
import {sessionListening} from '@/lib/mushaf/session-listening';
import {createClient} from '@/lib/supabase/client';
import {flushSessionMarkChanges,getSessionMarkChanges,mergeSessionMarkChanges} from '@/lib/mushaf/local-marks';
import {toArabicDigits as digits} from '@/lib/utils';
import type {MarkRow} from '@/lib/mushaf/plan';
import ar from '@/messages/ar.json';

const f=ar.flow;
type Word={location:string;page:number;text_uthmani:string};
type Entry=Word & {errors:{id:string;label:string;details:string}[]};

async function loadWords(id:string,storage?:string){
  const db=createClient();
  const saved:MarkRow[]=[];
  for(let offset=0;;offset+=500){
    const {data,error}=await db.from('mushaf_errors')
      .select('id,location,error_type_id,subtype_id,gap_index,mark_note')
      .eq('session_id',id).order('id').range(offset,offset+499);
    if(error || !data)throw error;
    for(const r of data) saved.push({id:r.id,location:r.location,typeId:r.error_type_id,
      subtypeId:r.subtype_id,letterIndex:null,gapIndex:r.gap_index,note:r.mark_note,readonly:true});
    if(data.length<500)break;
  }
  if(storage)await flushSessionMarkChanges(storage);
  const marks=storage?mergeSessionMarkChanges(saved,await getSessionMarkChanges(storage)):saved;
  const locations=[...new Set(marks.map(m=>m.location))];
  if(!locations.length)return [];
  const [types,subtypes]=await Promise.all([
    db.from('error_types').select('id,name_ar'),
    db.from('error_subtypes').select('id,name_ar'),
  ]);
  if(!types.data||!subtypes.data)throw new Error();
  const typeNames=new Map(types.data.map(t=>[t.id,t.name_ar]));
  const subNames=new Map(subtypes.data.map(t=>[t.id,t.name_ar]));
  const entries=new Map<string,Entry>();
  for(let i=0;i<locations.length;i+=100){
    const chunk=locations.slice(i,i+100);
    const {data,error}=await db.from('quran_words').select('location,page,text_uthmani').in('location',chunk);
    if(error || data?.length!==chunk.length)throw error;
    for(const w of data)entries.set(w.location,{...w,errors:[]});
  }
  for(const m of marks){
    const entry=entries.get(m.location);
    if(!entry || !typeNames.has(m.typeId))throw new Error();
    const subtype=m.subtypeId==null?undefined:subNames.get(m.subtypeId);
    const label=subtype || typeNames.get(m.typeId);
    const details=[label,
      m.gapIndex==null?null:m.gapIndex===0?f.beforeWord:f.beforeLetter+' '+digits(m.gapIndex+1),m.note]
      .filter(Boolean).join(' · ');
    entry.errors.push({id:m.id,label,details});
  }
  return [...entries.values()].sort((a,b)=>a.location.localeCompare(b.location,'en',{numeric:true}));
}

export function SessionWords({id,storage,closeSettings}:{id:string;storage?:string;closeSettings:()=>void}){
  const [open,setOpen]=useState(false);
  const [rows,setRows]=useState<Entry[]>();
  const [failed,setFailed]=useState(false);
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    if(!open)return;
    let active=true;
    setRows(undefined);setFailed(false);
    void loadWords(id,storage).then(data=>{if(active)setRows(data)})
      .catch(()=>{if(active)setFailed(true)});
    return ()=>{active=false};
  },[id,storage,open,attempt]);
  return <>
    <button type="button" className="btn-secondary flex w-full items-center justify-between"
      onClick={()=>setOpen(true)}><span>{f.markedWords}</span><span aria-hidden="true">‹</span></button>
    {open && <Sheet title={f.markedWords} onClose={()=>setOpen(false)}>
      {failed ? <p role="alert">{ar.common.unexpected} <button className="underline" onClick={()=>retry(n=>n+1)}>{f.retry}</button></p>
        : !rows ? <p role="status">{ar.common.loading}</p>
        : !rows.length ? <p>{ar.sessions.reviewEmpty}</p>
        : <MarkedList id={id} rows={rows} close={()=>{setOpen(false);closeSettings()}}/>}
    </Sheet>}
  </>;
}

function MarkedList({id,rows,close}:{id:string;rows:Entry[];close:()=>void}){
  const audio=useMushafListening(id);
  const labels=ar.listening;
  const [student,setStudent]=useState<Awaited<ReturnType<typeof sessionListening>>>();
  const [live,setLive]=useState<{url:string;verses:Map<string,{startMs:number;endMs:number}>}>();
  useEffect(()=>{
    function refresh(){
      const store=window.__gharsActiveRecorder;
      setLive(store?.sessionId===id && store.audioUrl && store.segments.length
        ? {url:store.audioUrl,verses:new Map(store.segments.map(s=>[s.verseKey,s]))} : undefined);
    }
    refresh();
    window.addEventListener('ghars:live-segments',refresh);
    return ()=>window.removeEventListener('ghars:live-segments',refresh);
  },[id]);
  useEffect(()=>{
    const controller=new AbortController();
    void sessionListening(id,controller.signal).then(result=>{
      if(!controller.signal.aborted)setStudent(result);
    }).catch(()=>setStudent(undefined));
    return ()=>controller.abort();
  },[id]);

  const source=live ?? student;
  const own=!!live || !!student?.own;
  const hasStudent=source && rows.some(row=>source.verses.has(row.location.split(':').slice(0,2).join(':')));
  function playButton(key:string,label:string,shortLabel:string,play:()=>void){
    const active=audio.playing===key;
    return <button type="button" aria-pressed={active} onClick={play}
      aria-label={label} title={label}
      className="flex h-11 w-10 flex-col items-center justify-center rounded-lg text-xs hover:bg-slate-100 aria-pressed:bg-slate-200">
      <span aria-hidden="true">{active?'■':'▶'}</span>{shortLabel}
    </button>;
  }
  return <>
    <button type="button" className="btn-secondary w-full" aria-pressed={audio.playing==='all'}
      onClick={()=>void audio.toggle('all',wordAudioUrl(rows[0].location),undefined,undefined,
        {queue:rows.slice(1).map(row=>wordAudioUrl(row.location))})}>
      {audio.playing==='all'?labels.stop:labels.allMarked}
    </button>
    {hasStudent && <small>{labels.estimated}</small>}
    {audio.preparing && <p role="status">{labels.preparing}</p>}
    {audio.failed && <p role="alert">{f.playFailed}</p>}
    <div>
      <div className="flex justify-end gap-1 text-center text-xs text-ink/70">
        {hasStudent && <span className="w-20">{own?labels.ownVoice:labels.studentVoice}</span>}
      </div>
      <ol className="divide-y divide-sand">
        {rows.flatMap(w=>{
          const verse=w.location.split(':').slice(0,2).join(':');
          const segment=source?.verses.get(verse);
          return w.errors.map(error=>(
            <li key={error.id} className="relative flex items-center gap-1">
              <Link prefetch={false} href={'/mushaf/session/'+id+'/'+w.page+'#word-'+w.location}
                className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 py-3 after:absolute after:inset-0"
                title={error.details} onClick={close}>
                <strong className="font-quran shrink-0 text-xl">{w.text_uthmani}</strong>
                <span className="text-sm text-ink/70">{error.label}</span>
              </Link>
              <div role="group" aria-label={w.text_uthmani} className="relative flex shrink-0 gap-1">
                <div className="flex w-20">
                  {playButton('word-'+w.location,labels.sheikhWord,labels.shortWord,
                    ()=>void audio.toggle('word-'+w.location,wordAudioUrl(w.location)))}
                  {playButton('verse-'+verse,labels.sheikhVerse,labels.shortVerse,
                    ()=>void audio.toggle('verse-'+verse,ayahAudioUrl(verse)))}
                </div>
                {hasStudent && <div className="flex border-s border-sand empty:pointer-events-none">
                  {segment && source && <>
                    {!live && student && playButton(w.location,own?labels.myWord:labels.studentWord,labels.shortWord,
                      ()=>void audio.toggle(w.location,student.url,undefined,undefined,
                        {clip:()=>student.wordClip(w.location,verse)}))}
                    {playButton(verse,own?labels.myVerse:labels.studentVerse,own?ar.sessions.audio.myRecitation:labels.shortVerse,
                      ()=>void audio.toggle(verse,source.url,segment.startMs,segment.endMs))}
                  </>}
                </div>}
              </div>
            </li>
          ));
        })}
      </ol>
    </div>
    <small>{labels.credit}</small>
  </>;
}

export function SessionInfo({id,title,notes}:{
  id:string;title?:string|null;notes?:string|null;
}){
  const [open,setOpen]=useState(false);
  useEffect(()=>{
    const show=()=>setOpen(true);
    window.addEventListener('ghars:settings',show);
    return ()=>window.removeEventListener('ghars:settings',show);
  },[]);
  if(!open)return null;
  return <Sheet title={f.readerSettings} onClose={()=>setOpen(false)}>
    {title && <h3 className="font-bold">{title}</h3>}
    <SessionWords id={id} closeSettings={()=>setOpen(false)}/>
    {notes && <section className="rounded-xl bg-slate-50 p-3">
      <h3 className="font-bold">{f.notesLabel}</h3>
      <p className="whitespace-pre-wrap break-words">{notes}</p>
    </section>}
  </Sheet>;
}
