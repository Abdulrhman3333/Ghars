'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import ar from '@/messages/ar.json';
import { SettingsFields,useSettings,type Context } from './settings-fields';
import { createClient } from '@/lib/supabase/client';
import { draftStore } from '@/lib/mushaf/recordings';
import { keepVoice } from '@/lib/mushaf/voice';
import { finishCorrection } from '@/lib/actions/sessions';
import {
  clearSessionMarkChanges,
  flushSessionMarkChanges,
  getSessionMarkChanges,
} from '@/lib/mushaf/local-marks';
import { Sheet } from '@/components/sheet';
import { useSessionReader } from '@/components/mushaf/correction-layout';
import { voiceBlocked } from '@/lib/mushaf/voice';
import {SessionWords} from './session-words';
import { ReviewerPicker } from './reviewer-picker';
import dynamic from 'next/dynamic';

const Imitation = dynamic(() => import('./imitation'));

export type SessionContactOption = { personId: string; name: string; code: string };
const f = ar.flow;
export function SendSessionButton({
  studentId, sessionId, ctx,
  owner,
  initialGeneralNotes,
  contacts,
  activePeerReviewId,
}: {
  ctx?: Context;
  studentId?: string;
  sessionId: string;
  owner: string;
  initialGeneralNotes: string;
  contacts: SessionContactOption[];
  activePeerReviewId: string | null;
}) {
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (!studentId) return;
    const page = Number(path.split('/').pop());
    if (!Number.isInteger(page) || page < 1 || page > 604) return;
    try {
      const key = 'ghars:students:' + owner;
      const history = JSON.parse(localStorage.getItem(key) || '{}');
      history[studentId] = {page, time:Date.now()};
      localStorage.setItem(key, JSON.stringify(history));
    } catch {}
  }, [studentId, owner, path, sessionId]);
  const compact = useSessionReader() !== null;
  const lock = useRef(false);
  const [open, setOpen] = useState(false);
  const [imitating, setImitating] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notes, setNotes] = useState(activePeerReviewId ? '' : initialGeneralNotes);
  const [both, setBoth] = useState(false);
  const [reviewers,setReviewers]=useState<string[]>([]);
  const storageKey = `review:${owner}:${sessionId}`;
  const draft = 'ghars:notes:' + owner + ':' + sessionId;
  const model=useSettings(owner,sessionId,ctx,open);
  useEffect(()=>{
    window.addEventListener('ghars:settings',show);
    return ()=>window.removeEventListener('ghars:settings',show);
  });
  async function draftAction(action:'save'|'delete'){
    if(lock.current || model.capture.busy)return;
    if(action==='delete' && !confirm(ctx?.reply?f.replyConfirm:f.draftConfirm))return;
    lock.current=true;setPending(true);setError('');
    try{
      const db=createClient();
      await flushSessionMarkChanges(storageKey);
      if(action==='delete'){
        const {data,error}=await db.rpc('discard_session_draft',{p_session:sessionId});
        if(error)throw error;
        model.clear();
        if(data?.length)await db.storage.from('audio').remove(data);
        await clearSessionMarkChanges(storageKey);
        await keepVoice(storageKey,null);
        await draftStore('session:'+owner+':'+sessionId,null);
        localStorage.removeItem(draft);
        sessionStorage.removeItem('ghars:tool:'+storageKey);
      }else{
        if(!await model.sync())return;
      }
      router.replace(action==='save'?'/sessions?box=drafts':'/sessions');
      router.refresh();
    }catch{setError(ar.common.unexpected)}
    finally{lock.current=false;setPending(false)}
  }
  function show() {
    setError('');
    setOpen(true);
    setBoth(false);
    setReviewers([]);
    setNotes(localStorage.getItem(draft) ?? notes);
  }
  async function submit(next = false) {
    if (lock.current || (both && !reviewers.length) || !model.valid) return;
    if(ctx?.student){
      if(!model.capture.ready || model.capture.busy){setError(f.needClip);return}
      setOpen(false);
      window.dispatchEvent(new CustomEvent('ghars:submit-recording',{detail:{id:sessionId,settings:model.payload}}));
      return;
    }
    lock.current = true;
    setPending(true);
    setError('');
    try {
      if(await voiceBlocked(storageKey)){setError(f.voicePending);return}
      await flushSessionMarkChanges(storageKey);
      const form = new FormData();
      form.set('sessionId', sessionId);
      form.set('changes', JSON.stringify(await getSessionMarkChanges(storageKey)));
      form.set('notes', model.settings?.notes??notes);
      if(model.payload) form.set('settings',JSON.stringify(model.payload));
      form.set('finishTarget', both ? 'both' : 'student');
      if (activePeerReviewId) form.set('peerReviewId', activePeerReviewId);
      if (both) for(const code of reviewers)form.append('peerCode',code);
      const result = await finishCorrection(form);
      if (!result.success) {
        setError(result.error ?? ar.common.unexpected);
        return;
      }
      model.clear();
      sessionStorage.removeItem('ghars:tool:' + storageKey);
      localStorage.removeItem(draft);
      await clearSessionMarkChanges(storageKey).catch(() => undefined);
      router.replace('/sessions?sent=' + result.success + (next ? '&next=1' : ''));
    } catch {
      setError(ar.common.unexpected);
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  return (
    <>
      {!compact && <button className="btn-primary py-2" onClick={show}>
        {ctx?.student?f.sessionReady:f.finish}
      </button>}
      {imitating && ctx?.student && model.settings && model.span && (
        <Imitation sessionId={sessionId} names={ctx.names} initial={model.span}
          settings={model.settings} close={() => setImitating(false)} sent={()=>{
            model.clear();
            void draftStore('session:'+owner+':'+sessionId,null).catch(()=>undefined);
          }} />
      )}
      {open && !imitating && (
        <Sheet title={f.readerSettings} locked={pending} onClose={() => setOpen(false)}>
          {ctx && <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-emerald-900">
              <strong>{ctx.reply?f.teacherReply:(ctx.student ? ar.people.recordRecitation : ar.people.correctRecitation)}</strong>
              <button role="status" disabled={pending} onClick={()=>void model.sync()}>{model.status}</button>
          </div>}
          {ctx?.student && <label className="block text-sm font-bold">{ar.imitation.type}
            <select className="field-input" value="normal" disabled={pending || model.capture.busy}
              onChange={e => setImitating(e.target.value === 'imitation')}>
              <option value="normal">{ar.imitation.normal}</option>
              <option value="imitation">{ar.imitation.title}</option>
            </select>
          </label>}
          <SessionWords id={sessionId} storage={storageKey} closeSettings={()=>setOpen(false)}/>
          {ctx && <>
            <section className="space-y-3 rounded-xl border border-sand p-3 text-sm">
              <h3 className="font-bold text-emerald-900">{f.sessionDetails}</h3>
              <SettingsFields ctx={ctx} model={model}/>
            </section>
          </>}
          <label className="block">
            {f.notesLabel}
            <textarea
              rows={2}
              className="field-input mt-2"
              maxLength={4000}
              value={model.settings?.notes??notes}
              onChange={(e) => {
                if(model.settings){model.update({...model.settings,notes:e.target.value});return}
                setNotes(e.target.value);
                localStorage.setItem(draft, e.target.value);
              }}
            />
          </label>
          {(!ctx?.student && !activePeerReviewId) && <details className="rounded-xl border border-sand p-3 text-sm">
          <summary className="cursor-pointer font-bold text-emerald-900">{f.moreSettings}</summary>
          <div className="space-y-3 pt-3">
          {!ctx?.student && !activePeerReviewId && <section className="space-y-3 rounded-xl bg-slate-50 p-3">
            <h3 className="font-bold">{ar.peers.heading}</h3>
            {ctx?.canEscalate ? <>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={both} disabled={pending} onChange={e=>{
                  setReviewers([]);setBoth(e.target.checked);setError('');
                }}/>
                {ar.peers.enable}
              </label>
              {both&&<ReviewerPicker contacts={contacts} id={sessionId} onChange={setReviewers}/>}
            </>:<p className="text-sm">{ar.peers.consent}</p>}
          </section>}
          </div></details>}
          {model.capture.busy&&<p>{f.closeRecorder}</p>}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <div className="sticky bottom-0 space-y-2 border-t border-sand bg-white py-2">
          <button
            className="btn-primary w-full"
            disabled={
              pending || !model.valid || model.capture.busy || (both && !reviewers.length)
            }
            onClick={() => submit()}
          >
            {pending ? ar.mushaf.saving : activePeerReviewId?ar.peers.reply:ctx?f.deliver:f.send}
          </button>
          </div>
          {ctx && <div className="flex justify-between gap-2">
            <button className="btn-secondary" disabled={pending||model.capture.busy} onClick={()=>draftAction('save')}>{f.draftSave}</button>
            <button className="text-danger" disabled={pending||model.capture.busy} onClick={()=>draftAction('delete')}>{f.draftDelete}</button>
          </div>}
          {studentId && !activePeerReviewId && !both && (
            <button className="btn-secondary w-full" disabled={pending || !model.valid}
              onClick={() => submit(true)}>{f.sendNext}</button>
          )}
        </Sheet>
      )}
    </>
  );
}
