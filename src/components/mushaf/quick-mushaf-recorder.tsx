'use client';

import { startMushafRecording, stopListening } from '@/lib/mushaf/listening';

import { prepareAudio } from '@/lib/mushaf/trim-audio';

import { draftStore, listSaved, type Draft } from '@/lib/mushaf/recordings';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import ar from '@/messages/ar.json';
import { createAndSubmitQuickRecitationSession } from '@/lib/actions/recitation-recordings';
import { Sheet } from '@/components/sheet';
import { FormMessage } from '@/components/form-feedback';
import { toAsciiDigits } from '@/lib/utils';
import type { DetectedSegment } from './session-audio-recorder';

export type QuickContactOption = {
  personId: string;
  name: string;
};


const f = ar.flow;
export function QuickMushafRecorder({
  currentPage,
  owner,
  contacts,
  onBusy,
}: {
  currentPage: number;
  owner?: string;
  contacts: QuickContactOption[];
  onBusy: (busy: boolean) => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>();
  const [savedKeys, setSavedKeys] = useState<string[]>([]);
  const [library, setLibrary] = useState(false);
  const [savedKey, setSavedKey] = useState('');
  const [toast, setToast] = useState('');
  const [saveContact, setSaveContact] = useState(false);
  const [alias, setAlias] = useState('');

  const [url, setUrl] = useState('');
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [starting, setStarting] = useState(false);
  const [restoring, setRestoring] = useState(!!owner);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [recipient, setRecipient] = useState('');
  const [code, setCode] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);
  const pages = useRef<number[]>([]);
  const clock = useRef(0);
  const mounted = useRef(false);
  const sendingRef = useRef(false);
  const selectedTeacher = contacts.find(c => c.personId === recipient);
  const preference = 'ghars:recipient:' + owner;
  useEffect(() => {
    mounted.current = true;
    let active = true;
    if (owner) {
      void listSaved(owner)
        .then((keys) => {
          if (active) setSavedKeys(keys);
        })
        .catch(() => {});
      try {
        const last = localStorage.getItem(preference);
        setRecipient(last === 'public' ? last : contacts.find(c => c.personId === last)?.personId ?? '');
      } catch {}
      void draftStore(owner)
        .then((value) => {
          if (active && value && !recorder.current) setDraft(value);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setRestoring(false);
        });
    }
    return () => {
      active = false;
      mounted.current = false;
      const rec = recorder.current;
      if (rec && rec.state !== 'inactive') rec.stop();
      rec?.stream.getTracks().forEach((t) => t.stop());
    };
  }, [owner, preference]);
  useEffect(() => {
    if (!draft) return;
    const src = URL.createObjectURL(draft.audio);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [draft]);
  useEffect(() => {
    if (recording && !pages.current.includes(currentPage)) pages.current.push(currentPage);
  }, [currentPage, recording]);
  useEffect(() => {
    onBusy(recording || sending || starting);
    if (!recording) return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    const timer = setInterval(() => {
      if (paused) return;
      const seconds = Math.floor((Date.now() - clock.current) / 1000);
      setElapsed(seconds);
      if (seconds >= 1200) stop();
    }, 250);
    return () => {
      clearInterval(timer);
      window.removeEventListener('beforeunload', guard);
    };
  }, [recording, paused, sending, starting, onBusy]);

  async function start() {
    if (!owner) {
      window.dispatchEvent(new Event('ghars:open-drawer'));
      return;
    }
    if (draft) {
      setOpen(true);
      return;
    }
    setToast('');
    setStarting(true);
    setError('');
    let stream: MediaStream | undefined;
    try {
      stopListening();
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) =>
        MediaRecorder.isTypeSupported(t),
      );
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorder.current = rec;
      const chunks: Blob[] = [];
      pages.current = [currentPage];
      let last = 0;
      const snapshot = (): Draft => ({
        audio: new Blob(chunks, { type: rec.mimeType || chunks[0]?.type || 'audio/webm' }),
        pages: [...pages.current],
        seconds: Math.min(
          1200,
          Math.max(1, Math.round(((pauseAt.current || Date.now()) - clock.current) / 1000)),
        ),
      });
      rec.ondataavailable = (e) => {
        if (!e.data.size) return;
        chunks.push(e.data);
        if (Date.now() - last > 12000) {
          last = Date.now();
          void draftStore(owner, snapshot()).catch(() => setError(ar.flow.localFailed));
        }
      };
      rec.onstop = async () => {
        rec.stream.getTracks().forEach((t) => t.stop());
        const value = snapshot();
        if (value.audio.size) void draftStore(owner, value).catch(() => setError(ar.flow.localFailed));
        if (!mounted.current) return;
        setRecording(false);
        setPaused(false);
        if (!value.audio.size) {
          setError(f.noAudio);
          return;
        }
        setStarting(true);
        try {
          const prepared = await prepareAudio(value.audio);
          value.audio = prepared.audio;
          value.seconds = Math.min(1200, prepared.seconds);
        } catch {
          // Keep the browser recording when this codec cannot be decoded.
        } finally {
          if (mounted.current) setStarting(false);
        }
        if (!mounted.current) return;
        setDraft(value);
        setOpen(true);
        void draftStore(owner, value).catch(() => setError(ar.flow.localFailed));
      };
      pauseAt.current = 0;
      clock.current = Date.now();
      setElapsed(0);
      startMushafRecording(rec, 1000);
      setRecording(true);
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      setError(f.noRecording);
    } finally {
      setStarting(false);
    }
  }
  const pauseAt = useRef(0);
  function pause() {
    const rec = recorder.current;
    if (rec?.state === 'recording') {
      rec.pause();
      pauseAt.current = Date.now();
      setPaused(true);
    } else if (rec?.state === 'paused') {
      clock.current += Date.now() - pauseAt.current;
      pauseAt.current = 0;
      rec.resume();
      setPaused(false);
    }
  }
  function stop() {
    const rec = recorder.current;
    if (rec && rec.state !== 'inactive') rec.stop();
  }
  async function clear() {
    if (owner && !savedKey) await draftStore(owner, null).catch(() => setError(f.localFailed));
    setSavedKey('');
    setDraft(undefined);
    setOpen(false);
    setDeleting(false);
    setCode('');
    setAlias('');
    setSaveContact(false);
    setError('');
  }
  async function saveLocal() {
    if (!draft || !owner) return;
    const key = owner + ':' + Date.now();
    try {
      await draftStore(key, draft);
      setSavedKeys((keys) => [key, ...keys]);
      await clear();
      setToast(f.localReady);
    } catch {
      setError(f.localFailed);
    }
  }
  async function loadSaved(key: string) {
    const value = await draftStore(key).catch(() => undefined);
    if (!value) {
      setError(f.noAudio);
      setLibrary(false);
      return;
    }
    setError('');
    setSavedKey(key);
    setDraft(value);
    setLibrary(false);
    setOpen(true);
  }
  async function remove() {
    if (savedKey) {
      try {
        await draftStore(savedKey, null);
      } catch {
        setError(f.localFailed);
        return;
      }
      setSavedKeys((keys) => keys.filter((key) => key !== savedKey));
    }
    await clear();
  }
  async function send(privateSave: boolean) {
    if (!owner || !draft || sendingRef.current) return;
    if (!navigator.onLine) { setError(f.offline); return; }
    sendingRef.current = true;
    setSending(true);
    setError('');
    try {
      const target=privateSave?'private':recipient==='code'?'code:'+toAsciiDigits(code.trim()):recipient;
      if(draft.request?.target!==target){
        draft.request={target,id:crypto.randomUUID()};
        await draftStore(savedKey||owner,draft).catch(()=>setError(f.localFailed));
      }
      let audio = draft.audio;
      const form = new FormData();
      form.set('requestId',draft.request.id);
      form.set('durationSeconds', String(draft.seconds));
      form.set('page', String(draft.pages[0]));
      form.set('detectedPage', String(draft.pages[0]));
      form.set('pages', draft.pages.join(','));
      form.set('privateSave', String(privateSave));
      form.set('deliveryMode', privateSave || recipient === 'public' ? 'public' : 'direct');
      if (!privateSave) {
        if (recipient === 'code') {
          form.set('teacherCode', toAsciiDigits(code.trim()));
          if (saveContact) form.set('name', alias.trim());
        } else if (recipient !== 'public') form.set('teacherId', recipient);
        try {
          const wav = audio.type === 'audio/wav' ? audio : (await prepareAudio(audio, 'align')).audio;
          const alignment = new FormData();
          alignment.set('audio', wav, 'recitation.wav');
          alignment.set('page', String(draft.pages[0]));
          alignment.set('pages', draft.pages.join(','));
          const res = await fetch('/api/segment-verses', {
            method: 'POST',
            body: alignment,
            signal: AbortSignal.timeout(90000),
          });
          if (res.ok) {
            const data = (await res.json()) as { segments?: DetectedSegment[]; detectedStartPage?: number };
            if (data.segments?.length) {
              form.set(
                'segments',
                JSON.stringify(
                  data.segments.map(({ verseKey, startMs, endMs }) => ({ verseKey, startMs, endMs })),
                ),
              );
              form.set(
                'detectedPage',
                String(data.detectedStartPage ?? data.segments[0].pageNumber ?? draft.pages[0]),
              );
            }
          }
        } catch {
          /* Raw recording remains playable when alignment is unavailable. */
        }
      }
      form.set('audio', audio, 'recitation.' + extension(audio));
      const result = await createAndSubmitQuickRecitationSession(form);
      if (result.error) {
        setError(result.error);
        return;
      }
      if (!privateSave) {
        try {
          localStorage.setItem(preference, recipient === 'code' ? result.teacherId ?? '' : recipient);
        } catch {}
      }
      await clear();
      router.push('/sessions?sent=' + (privateSave ? 'saved' : 'submitted'));
    } catch {
      setError(ar.sessions.audio.saveFailed);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }
  const extension = (b: Blob) =>
    b.type.includes('mp4')
      ? 'm4a'
      : b.type.includes('ogg')
        ? 'ogg'
        : b.type.includes('wav')
          ? 'wav'
          : 'webm';
  const time = (n: number) => [Math.floor(n / 60), n % 60].map((v) => String(v).padStart(2, '0')).join(':');
  return (
    <>
      {error && !open && <FormMessage error={error} />}
      {toast && <FormMessage success={toast} />}
      {owner && !recording && !starting && !draft && savedKeys.length > 0 && (
        <button type="button" aria-label={f.localLibrary} onClick={() => setLibrary(true)}>
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth="1.7"
            fill="none"
          >
            <path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10H3zM7 13v2m5-5v7m5-4v2" />
          </svg>
        </button>
      )}
      {library && (
        <Sheet title={f.localLibrary} onClose={() => setLibrary(false)}>
          {savedKeys.map((key) => (
            <button key={key} className="menu-item w-full" onClick={() => loadSaved(key)}>
              {new Date(Number(key.split(':')[1])).toLocaleString('ar-SA-u-ca-gregory')}
            </button>
          ))}
        </Sheet>
      )}
      {recording ? (
        <>
          <button onClick={pause}>{paused ? f.resume : f.pause}</button>
          <span className="text-danger" dir="ltr">
            ● {time(elapsed)}
          </span>
          <button className="btn-primary" onClick={stop}>
            {f.stop}
          </button>
        </>
      ) : (
        <button className="btn-primary gap-2" disabled={starting || restoring} onClick={start}>
          <svg width="18" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="9" y="2" width="6" height="13" rx="3" />
            <path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6" />
          </svg>
          {draft ? f.pending : ar.sessions.audio.recordFromList}
        </button>
      )}
      {draft && open && (
        <Sheet
          title={f.ready + ' · ' + time(draft.seconds)}
          locked={sending}
          onClose={() => {
            if (savedKey) {
              setSavedKey('');
              setDraft(undefined);
            }
            setOpen(false);
            setDeleting(false);
          }}
        >
          <audio className="w-full" controls onPlay={stopListening} src={url || undefined} />
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <select
            className="field-input"
            aria-label={f.select}
            disabled={sending}
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
          >
            <option disabled value="">
              {f.choose}
            </option>
            {contacts.map((c) => (
              <option key={c.personId} value={c.personId}>
                {c.name}
              </option>
            ))}
            <option value="public">{f.public}</option>
            <option value="code">{f.code}</option>
          </select>
          {recipient === 'code' && (
            <input
              className="field-input"
              placeholder={f.code}
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          )}
          {recipient === 'code' && (
            <>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={saveContact}
                  onChange={(e) => setSaveContact(e.target.checked)}
                />
                {f.saveAlias}
              </label>
              {saveContact && (
                <input
                  className="field-input"
                  placeholder={f.alias}
                  maxLength={100}
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                />
              )}
            </>
          )}
          <button
            className="btn-primary w-full"
            disabled={
              sending ||
              !recipient ||
              (recipient === 'code' && (code.length !== 6 || (saveContact && alias.trim().length < 2)))
            }
            onClick={() => send(false)}
          >
            {sending
              ? ar.mushaf.saving
              : recipient === 'code' && code.length === 6
                ? f.confirmSend + ' ' + code
                : selectedTeacher ? f.sendTo + ' ' + selectedTeacher.name : f.submit}
          </button>
          {!sending && (
            <details className="space-y-2">
              <summary className="cursor-pointer py-2 text-center text-amber-brand">{f.other}</summary>
              <button className="btn-secondary w-full" onClick={() => send(true)}>
                {f.cloud}
              </button>
              {!savedKey && (
                <button className="btn-secondary w-full" onClick={saveLocal}>
                  {f.local}
                </button>
              )}
              <a
                className="btn-secondary w-full"
                href={url}
                download={'ghars-' + Date.now() + '.' + extension(draft.audio)}
              >
                {f.download}
              </a>
              <button
                className="w-full py-2 text-danger"
                onClick={() => (deleting ? remove() : setDeleting(true))}
              >
                {deleting ? f.confirm : f.deleteAudio}
              </button>
            </details>
          )}
        </Sheet>
      )}
    </>
  );
}
