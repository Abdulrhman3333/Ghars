'use client';

import { startMushafRecording, stopListening } from '@/lib/mushaf/listening';

import {useEffect,useRef,useState} from 'react';
import {prepareAudio} from '@/lib/mushaf/trim-audio';
import {uploadWordCorrection} from '@/lib/actions/word-corrections';
import {denormalizeVoice,keepVoice,pendingVoice,voiceBusy,type Voice} from '@/lib/mushaf/voice';
import ar from '@/messages/ar.json';

type Props = {
  sessionId:string;
  storageKey?:string;
  location:string;
  gapIndex?:number;
  temporary?:(clip:{audio:Blob;seconds:number})=>Promise<void>;
  onBusy?:(busy:boolean)=>void;
  stopPlayback:()=>void;
  onSaved:(location:string,url:string,gapIndex?:number)=>void;
  notify:(text:string)=>void;
  choose?:()=>void;
};
const f=ar.flow;
const holdMs=350;
export function WordRecorder({sessionId,storageKey,location,gapIndex,temporary,onBusy,stopPlayback,onSaved,notify,choose}:Props){
  const [state,setState]=useState<'idle'|'waiting'|'recording'|'uploading'>('idle');
  const [seconds,setSeconds]=useState(0);
  const [pending,setPending]=useState<Voice>();
  const [preview,setPreview]=useState('');
  const capture=useRef<MediaRecorder|null>(null);
  const token=useRef(0);
  const active=useRef(false);
  const pressed=useRef<number|null>(null);
  const loading=useRef(false);
  const alive=useRef(true);
  function busy(value:boolean){
    if(storageKey)voiceBusy(storageKey,value);
    onBusy?.(value);
  }
  function stop(cancel=false){
    pressed.current=null;
    if(!active.current)return;
    active.current=false;
    const rec=capture.current;
    capture.current=null;
    if(cancel || !rec){
      token.current++;
      busy(false);
      setState('idle');
    }else setState('uploading');
    if(rec?.state==='recording')rec.stop();
    rec?.stream.getTracks().forEach(t=>t.stop());
  }
  useEffect(()=>{
    alive.current=true;
    if(storageKey){
      loading.current=true;
      void pendingVoice(storageKey).then(value=>{if(alive.current)setPending(value)})
        .catch(()=>notify(f.unsavedAudio)).finally(()=>{loading.current=false});
    }
    const leave=()=>stop(true);
    const hide=()=>{if(document.hidden)stop()};
    window.addEventListener('pagehide',leave);
    document.addEventListener('visibilitychange',hide);
    return ()=>{
      alive.current=false;
      window.removeEventListener('pagehide',leave);
      document.removeEventListener('visibilitychange',hide);
      leave();
    };
  },[storageKey]);
  useEffect(()=>{
    if(!pending)return;
    const url=URL.createObjectURL(pending.audio);
    setPreview(url);
    return ()=>URL.revokeObjectURL(url);
  },[pending]);
  useEffect(()=>{
    if(state!=='recording')return;
    const started=Date.now();
    const timer=setInterval(()=>{
      const n=Math.floor((Date.now()-started)/1000);
      setSeconds(n);
      if(n>=60)stop();
    },200);
    return ()=>clearInterval(timer);
  },[state]);

  async function upload(clip:Voice){
    if(!storageKey)return;
    setState('uploading');
    busy(true);
    try{
      await keepVoice(storageKey,clip).catch(()=>notify(f.unsavedAudio));
      if(!navigator.onLine)throw Error('offline');
      const result=await uploadWordCorrection(denormalizeVoice(clip,sessionId));
      if(!result.correction)throw Error('upload failed');
      await keepVoice(storageKey,null);
      setPending(undefined);
      onSaved(clip.location,result.correction.audioUrl,clip.gapIndex);
      notify(ar.mushaf.pttSaved);
    }catch{
      setPending(clip);
      notify(navigator.onLine?ar.sessions.audio.saveFailed:f.offline);
    }finally{busy(false);setState('idle')}
  }

  async function begin(){
    if(active.current || loading.current || pending || state!=='idle')return;
    if(!location){choose?.();return}
    const id=++token.current;
    active.current=true;
    busy(true);
    setState('waiting');
    setSeconds(0);
    stopPlayback();
    stopListening();
    document.querySelectorAll('audio').forEach(el=>el.pause());
    let stream:MediaStream|undefined;
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(id!==token.current){stream.getTracks().forEach(t=>t.stop());return}
      const rec=new MediaRecorder(stream);
      capture.current=rec;
      const chunks:Blob[]=[];
      const started=Date.now();
      rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
      rec.onerror=()=>{stop(true);notify(f.noRecording)};
      rec.onstop=async()=>{
        rec.stream.getTracks().forEach(t=>t.stop());
        if(id!==token.current)return;
        active.current=false;
        capture.current=null;
        setState('uploading');
        try{
          const audio=new Blob(chunks,{type:rec.mimeType.split(';')[0]||'audio/webm'});
          if(audio.size<200){notify(f.noAudio);return}
          const prepared=await prepareAudio(audio).catch(()=>({audio,seconds:Math.max(1,Math.ceil((Date.now()-started)/1000))}));
          if(temporary)await temporary(prepared);
          else await upload({...prepared,pages:[],location,gapIndex,id:crypto.randomUUID()});
        }catch{notify(f.unsavedAudio)}
        finally{busy(false);setState('idle')}
      };
      startMushafRecording(rec, 200);
      setState('recording');
    }catch(error){
      stream?.getTracks().forEach(t=>t.stop());
      if(id!==token.current)return;
      stop(true);
      notify(error instanceof DOMException && error.name==='NotAllowedError'?f.micDenied:f.noRecording);
    }
  }
  function down(){
    if(active.current){stop();return}
    pressed.current=performance.now();
    void begin();
  }
  function up(){
    const start=pressed.current;
    pressed.current=null;
    if(start!==null && performance.now()-start>=holdMs)stop();
  }
  const label=state==='recording'?f.micStop:state==='waiting'?f.waitingMic:state==='uploading'?ar.mushaf.pttSaving:location?f.mic:f.chooseVoice;
  return <>
    <button type="button" title={label} aria-label={label} disabled={state==='uploading'||!!pending}
      className={'icon-btn touch-none select-none '+(state==='recording'?'bg-red-100 text-danger':'bg-emerald-50')}
      onPointerDown={e=>{
        if(!e.isPrimary||e.button!==0)return;
        e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);down();
      }}
      onPointerUp={e=>{if(e.isPrimary)up()}}
      onPointerCancel={()=>stop(true)}
      onLostPointerCapture={()=>{if(pressed.current!==null)stop(true)}}
      onContextMenu={e=>e.preventDefault()}
      onKeyDown={e=>{if(e.key===' '){e.preventDefault();if(!e.repeat)down()}}}
      onKeyUp={e=>{if(e.key===' ')up()}}
      onClick={e=>{if(e.detail===0){if(active.current)stop();else void begin()}}}>
      {state==='uploading'?'…':state==='recording'?'■':
        <svg width="20" height="20" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor" fill="none">
          <rect x="9" y="2" width="6" height="13" rx="3"/>
          <path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6"/>
        </svg>}
    </button>
    {(state==='recording'||state==='waiting') && <div className="voice-status">
      <span className="text-danger">{state==='waiting'?f.waitingMic:f.capturing+' · '+seconds}</span>
      <button type="button" className="btn-secondary" onClick={()=>stop(true)}>{ar.people.cancel}</button>
    </div>}
    {pending && <div className="voice-status">
      <span>{f.voiceReady} <bdi>{pending.location}</bdi></span>
      {preview && <audio controls src={preview} className="h-9 w-full" onPlay={stopPlayback}/>}
      <button disabled={state!=='idle'} className="btn-primary" onClick={()=>void upload(pending)}>{f.retry}</button>
      <button disabled={state!=='idle'} className="btn-secondary" onClick={async()=>{
        if(storageKey&&confirm(f.confirm)){await keepVoice(storageKey,null);setPending(undefined)}
      }}>{f.removeClip}</button>
    </div>}
  </>;
}
