'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { ayahAudioUrl, startMushafRecording, stopListening } from '@/lib/mushaf/listening';
import { decode, rate, type Reader, type Take } from '@/lib/mushaf/imitation';
import { toArabicDigits as digits } from '@/lib/utils';
import ar from '@/messages/ar.json';

const t = ar.imitation;
const fps = 25;
type Word = { page: number; text_uthmani: string; code_v2: string };

function VerseText({verse}: {verse:string}) {
  const [words,setWords] = useState<Word[]>([]);
  const [colored,setColored] = useState(false);
  const [error,setError] = useState('');
  const [attempt,retry] = useState(0);
  useEffect(()=>{
    const abort = new AbortController();
    const fonts: FontFace[] = [];
    async function load() {
      setError('');
      const {data} = await createClient().from('quran_words').select('page,text_uthmani,code_v2')
        .eq('verse_key',verse).order('word_position').abortSignal(abort.signal);
      if (abort.signal.aborted) return;
      if (!data?.length) throw new Error();
      setWords(data);
      // QCF V4 uses the page's existing V2 word codes with embedded tajweed colors.
      for (const page of new Set(data.map(w=>w.page))) {
        const url = 'https://verses.quran.foundation/fonts/quran/hafs/v4/colrv1/woff2/p'+page+'.woff2';
        const face = await new FontFace('Tajweed'+page,'url('+url+')').load();
        if (abort.signal.aborted) return;
        fonts.push(face);
        document.fonts.add(face);
      }
      setColored(true);
    }
    void load().catch(()=>{
      if (!abort.signal.aborted) setError(t.textError);
    });
    return ()=>{
      abort.abort();
      fonts.forEach(font=>document.fonts.delete(font));
    };
  },[verse,attempt]);
  return <div className="grid min-h-[25dvh] content-center rounded-2xl bg-amber-50/50 px-3 py-5 text-center">
    <p className="font-quran text-4xl leading-[2.1] sm:text-5xl sm:leading-[2.1]">
      {colored ? words.map((w,i)=><span key={i}>
        <span className="sr-only">{w.text_uthmani}</span>
        <span aria-hidden style={{fontFamily:'Tajweed'+w.page}}>{w.code_v2}</span>{' '}
      </span>) : words.map(w=>w.text_uthmani).join(' ')}
    </p>
    {error && <button onClick={()=>retry(attempt+1)}>{words.length ? t.fontError : error} {t.retry}</button>}
  </div>;
}

function peaks(samples?: Float32Array) {
  const levels: number[] = [];
  if (samples) for (let i=0;i<samples.length;i+=rate/fps) {
    let max = 0;
    for (let j=i;j<Math.min(i+rate/fps,samples.length);j++) max=Math.max(max,Math.abs(samples[j]));
    levels.push(max);
  }
  return levels;
}

function Wave({levels,seconds,position}:{levels:number[];seconds:number;position:number}) {
  const width = 640;
  const path = useMemo(()=>{
    const bars = new Float32Array(width);
    let peak = 0.01;
    levels.forEach((level,i)=>{
      const x = Math.floor(i*width/(fps*seconds));
      bars[x] = Math.max(bars[x],level);
      peak = Math.max(peak,level);
    });
    return Array.from(bars,(value,x)=>{
      const h = Math.sqrt(value/peak)*34;
      return value ? 'M'+x+' '+(36-h)+'V'+(36+h) : '';
    }).join('');
  },[levels,seconds]);
  const cursor = position*width/seconds;
  return <svg aria-hidden viewBox="0 0 640 72" preserveAspectRatio="none" className="h-14 w-full">
    <path d="M0 36H640" stroke="currentColor" opacity=".25"/>
    <path d={path} stroke="currentColor" strokeWidth={Math.max(1,Math.min(5,width/(fps*seconds)*0.72))}/>
    {position>0 && <path d={'M'+cursor+' 0V72'} stroke="#172f29" strokeWidth="3"/>}
  </svg>;
}

export function PracticeVerse({verse,reader,take,save,onListen,setBusy}:{
  verse:string; reader:Reader; take?:Take; save:(samples:Float32Array)=>void;
  onListen:()=>void; setBusy:(value:boolean)=>void;
}) {
  const [reference,setReference] = useState<Float32Array>();
  const [failed,setFailed] = useState(false);
  const [attempt,retry] = useState(0);
  const [error,setError] = useState('');
  const [phase,setPhase] = useState<'idle'|'pending'|'recording'>('idle');
  const [live,setLive] = useState<number[]>([]);
  const [playing,setPlaying] = useState<'mine'|'reader'>();
  const [position,setPosition] = useState(0);
  const context = useRef<AudioContext | null>(null);
  const player = useRef<AudioBufferSourceNode | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<number>(0);
  const mounted = useRef(false);
  const referenceLevels = useMemo(()=>peaks(reference),[reference]);
  const savedLevels = useMemo(()=>peaks(take?.samples),[take]);
  const mine = phase==='recording' ? live : savedLevels;
  const seconds = Math.max(1,referenceLevels.length/fps,mine.length/fps);

  useEffect(()=>{
    const abort = new AbortController();
    setFailed(false);
    void fetch(ayahAudioUrl(verse,reader),{signal:abort.signal}).then(async response=>{
      if (!response.ok) throw new Error();
      const samples = await decode(await response.blob());
      if (!abort.signal.aborted) setReference(samples);
    }).catch(()=>{ if (!abort.signal.aborted) setFailed(true); });
    return ()=>abort.abort();
  },[verse,reader,attempt]);

  useEffect(()=>{
    mounted.current=true;
    return ()=>{
      mounted.current=false;
      window.clearInterval(timer.current);
      recorder.current?.stream.getTracks().forEach(track=>track.stop());
      if (player.current) {
        player.current.onended=null;
        player.current.stop();
        player.current=null;
      }
      void context.current?.close();
      context.current=null;
    };
  },[]);

  function stop() {
    window.clearInterval(timer.current);
    player.current?.stop();
    player.current=null;
    setPlaying(undefined);
    setPosition(0);
  }

  function play(which:'reader'|'mine',samples:Float32Array) {
    stop();
    if (playing===which) return;
    setError('');
    try {
      const ctx = context.current ??= new AudioContext();
      const source = ctx.createBufferSource();
      const buffer = ctx.createBuffer(1,samples.length,rate);
      buffer.getChannelData(0).set(samples);
      source.buffer=buffer;
      source.connect(ctx.destination);
      player.current=source;
      source.onended=()=>{if (player.current===source && mounted.current) stop()};
      void ctx.resume().then(()=>{
        if (player.current!==source || !mounted.current) return;
        const start=ctx.currentTime;
        source.start();
        setPlaying(which);
        let heard=false;
        timer.current=window.setInterval(()=>{
          const elapsed=ctx.currentTime-start;
          if (!heard && which==='reader' && elapsed>0) {
            onListen();
            heard=true;
          }
          setPosition(elapsed);
        },40);
      }).catch(()=>setError(ar.flow.playFailed));
    } catch {setError(ar.flow.playFailed)}
  }

  async function record() {
    if (phase==='recording') {
      setPhase('pending');
      if (recorder.current?.state==='recording') recorder.current.stop();
      return;
    }
    stop();
    setError('');
    setBusy(true);
    setPhase('pending');
    let stream: MediaStream | undefined;
    function release() {
      window.clearInterval(timer.current);
      stream?.getTracks().forEach(track=>track.stop());
      recorder.current=null;
      if (mounted.current) {
        setPhase('idle');
        setBusy(false);
      }
    }
    try {
      const ctx = context.current ??= new AudioContext();
      await ctx.resume();
      stream = await navigator.mediaDevices.getUserMedia({audio:true});
      if (!mounted.current) return release();
      const analyser=ctx.createAnalyser();
      analyser.fftSize=2048;
      const input=ctx.createMediaStreamSource(stream);
      input.connect(analyser);
      const data=new Float32Array(analyser.fftSize);
      const rec=new MediaRecorder(stream);
      recorder.current=rec;
      const chunks: Blob[]=[];
      rec.ondataavailable=e=>{if(e.data.size) chunks.push(e.data)};
      rec.onerror=()=>{rec.onstop=null;input.disconnect();release();setError(t.mic)};
      rec.onstop=async ()=>{
        input.disconnect();
        window.clearInterval(timer.current);
        stream?.getTracks().forEach(track=>track.stop());
        try {
          if (!mounted.current) return;
          const samples=await decode(new Blob(chunks,{type:rec.mimeType}));
          if (mounted.current) save(samples);
        } catch {setError(t.mic)}
        finally {release()}
      };
      startMushafRecording(rec,1000);
      setPhase('recording');
      setLive([]);
      const levels:number[]=[];
      const start=ctx.currentTime;
      timer.current=window.setInterval(()=>{
        analyser.getFloatTimeDomainData(data);
        const frame=Math.floor((ctx.currentTime-start)*fps);
        if (frame>=1200*fps) {
          if (rec.state==='recording') rec.stop();
          return;
        }
        while (levels.length<frame) levels.push(0);
        levels[frame]=data.reduce((max,v)=>Math.max(max,Math.abs(v)),0);
        setLive([...levels]);
      },1000/fps);
    } catch { release(); setError(t.mic); }
  }

  return <>
    <VerseText verse={verse}/>
    <section className="space-y-2 rounded-xl border border-sand p-3">
      <div className="flex items-center justify-between gap-2">
        <strong>{t[reader]}</strong>
        <span dir="ltr">{digits((referenceLevels.length/fps).toFixed(1))}</span>
        <button className="btn-secondary" disabled={phase!=='idle' || !reference}
          onClick={()=>reference && play('reader',reference)}>{playing==='reader'?t.stop:t.listen}</button>
      </div>
      {failed && <button className="underline" onClick={()=>retry(attempt+1)}>{t.referenceError} {t.retry}</button>}
      <div className="text-emerald-700"><Wave levels={referenceLevels} seconds={seconds}
        position={playing==='reader'?position:0}/></div>
      <div className="flex items-center justify-between gap-2 border-t border-sand pt-3">
        <strong>{t.mine}</strong>
        <span dir="ltr">{digits((mine.length/fps).toFixed(1))}</span>
        <button className="btn-primary" disabled={phase==='pending'} onClick={record}>
          {phase==='recording'?t.stop:t.record}
        </button>
        <button className="btn-secondary" disabled={phase!=='idle'||!take}
          onClick={()=>take && play('mine',take.samples)}>{playing==='mine'?t.stop:t.listen}</button>
      </div>
      <div className="text-amber-700"><Wave levels={mine} seconds={seconds}
        position={playing==='mine'?position:0}/></div>
      {error && <p role="alert" className="text-danger">{error}</p>}
    </section>
  </>;
}
