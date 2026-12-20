'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sheet } from '@/components/sheet';
import { uploadSessionRecording } from '@/lib/actions/recitation-recordings';
import { assemble, chapterRange, rate, verseKeys, type Reader, type Take } from '@/lib/mushaf/imitation';
import { ordered, titleFor, type Settings, type Span } from '@/lib/mushaf/session-range';
import { toArabicDigits as digits } from '@/lib/utils';
import ar from '@/messages/ar.json';
import { VerseEndpoint } from './settings-fields';
import { PracticeVerse } from './practice-verse';

const t = ar.imitation;

export default function Imitation({sessionId, names, initial, settings, close, sent}: {
  sessionId: string; names: Record<number,string>; initial: Span; settings: Settings;
  close: () => void; sent: () => void;
}) {
  const router = useRouter();
  const [reader,setReader] = useState<Reader>('husary');
  const [range,setRange] = useState(() => settings.manual
    ? {from:initial.from,to:initial.to} : chapterRange(Number(initial.from.split(':')[0])));
  const [keys,setKeys] = useState<string[]>([]);
  const [index,setIndex] = useState(0);
  const [takes,setTakes] = useState(new Map<string,Take>());
  const heard = useRef(new Set<string>());
  const upload = useRef('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [finished,setFinished] = useState(false);
  const valid = ordered(range.from,range.to);
  const span = {...range,source:'recording' as const};
  const title = titleFor(span,names);
  const overLimit = keys.length > 300 || Array.from(takes.values()).reduce((n,t) => n+t.samples.length,0) > 1200*rate;
  const missing = keys.findIndex(k => !takes.has(k));
  const key = keys[index];

  async function send() {
    if (busy || missing !== -1 || overLimit) return;
    setBusy(true);
    setError('');
    try {
      const {audio,seconds,segments} = assemble(keys,takes,reader);
      const form = new FormData();
      upload.current ||= crypto.randomUUID();
      form.set('uploadId',upload.current);
      form.set('sessionId',sessionId);
      form.set('submitToTeacher','true');
      form.set('durationSeconds',String(seconds));
      form.set('audio',audio,'recitation.wav');
      form.set('segments',JSON.stringify(segments));
      form.set('settings',JSON.stringify({...span,title:settings.title.trim() || title,notes:settings.notes}));
      const result = await uploadSessionRecording(form);
      if (!result.submitted) {
        setError(result.error || ar.sessions.audio.saveFailed);
        setBusy(false);
        return;
      }
      sent();
      router.replace('/sessions?sent=submitted');
      router.refresh();
    } catch {
      setBusy(false);
      setError(ar.sessions.audio.saveFailed);
    }
  }

  if (!key) return <Sheet title={t.title} onClose={close}>
    <label className="block">{t.reader}
      <select className="field-input" value={reader} onChange={e=>setReader(e.target.value as Reader)}>
        <option value="husary">{t.husary}</option>
        <option value="minshawy">{t.minshawy}</option>
      </select>
    </label>
    <VerseEndpoint value={range.from} names={names} label={ar.flow.fromVerse}
      change={(from,changed)=>setRange(changed ? chapterRange(Number(from.split(':')[0])) : {...range,from})}/>
    <VerseEndpoint value={range.to} names={names} label={ar.flow.toVerse}
      change={to=>setRange({...range,to})}/>
    {!valid && <p role="alert" className="text-danger">{ar.flow.rangeWrong}</p>}
    <small className="block">{t.limit}</small>
    <button className="btn-primary w-full" disabled={!valid}
      onClick={()=>setKeys(verseKeys(range.from,range.to))}>{t.start}</button>
  </Sheet>;

  function back() {
    setFinished(false);
    setError('');
    if (missing !== -1) setIndex(missing);
  }

  if (finished) return <Sheet title={t.finish} onClose={back} locked={busy}>
    <p className="font-bold">{digits(title)} · {t[reader]}</p>
    <p>{t.recorded} · {digits(takes.size)} / {digits(keys.length)}</p>
    {(overLimit || missing !== -1) && <p role="status">{overLimit ? t.limit : t.missing}</p>}
    {error && <p role="alert" className="text-danger">{error}</p>}
    <button className="btn-primary w-full" disabled={busy || overLimit || missing !== -1}
      onClick={send}>{busy ? ar.mushaf.saving : t.send}</button>
    <button className="btn-secondary w-full" disabled={busy}
      onClick={()=>router.replace('/sessions')}>{t.leave}</button>
    <button className="min-h-11 w-full" disabled={busy} onClick={back}>{t.back}</button>
  </Sheet>;

  const [chapter,verse] = key.split(':');
  return <Sheet full title={t.title} locked={busy} onClose={()=>{
    if (!takes.size || confirm(t.discard)) close();
  }}>
    <div className="flex items-center justify-between font-bold text-emerald-900">
      <span>{names[+chapter]} · {ar.flow.verse} {digits(verse)}</span>
      <span>{digits(index+1)} / {digits(keys.length)}</span>
    </div>
    <progress className="block h-1 w-full accent-emerald-700" value={index+1} max={keys.length}/>
    <PracticeVerse key={key} verse={key} reader={reader} take={takes.get(key)}
      onListen={()=>heard.current.add(key)} setBusy={setBusy}
      save={samples=>{
        upload.current='';
        setTakes(new Map(takes).set(key,{samples,listened:heard.current.has(key)}));
      }}/>
    <div className="flex gap-3">
      <button className="btn-secondary flex-1" disabled={!index || busy}
        onClick={()=>setIndex(index-1)}>{t.previous}</button>
      <button className="btn-primary flex-1" disabled={busy}
        onClick={()=>index+1===keys.length ? setFinished(true) : setIndex(index+1)}>
        {index+1===keys.length ? t.finish : t.next}
      </button>
    </div>
  </Sheet>;
}
