'use client';

import { startMushafRecording, stopListening } from '@/lib/mushaf/listening';

import { draftStore,type Draft } from '@/lib/mushaf/recordings';
import { draftKey } from '@/lib/mushaf/session-range';
import { prepareAudio } from '@/lib/mushaf/trim-audio';

import { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import ar from '@/messages/ar.json';
import { Sheet } from '@/components/sheet';
import { toArabicDigits } from '@/lib/utils';
import { removeRecitationTake, uploadSessionRecording } from '@/lib/actions/recitation-recordings';

export type DetectedSegment = {
  verseKey: string;
  startMs: number;
  endMs: number;
  pageNumber?: number;
  text?: string;
  matchScore?: number;
};

type BrowserSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: {
    resultIndex: number;
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type ActiveRecordingStore = {
  sessionId: string;
  recording: boolean;
  startTime: number;
  visitedPages: number[];
  mediaRecorder: MediaRecorder | null;
  stream: MediaStream | null;
  chunks: Blob[];
  speechRecognition: BrowserSpeechRecognition | null;
  speechParts: string[];
  interimSpeech: string;
  audioBlob: Blob | null;
  audioUrl: string | null;
  segments: DetectedSegment[];
  elapsedSeconds: number;
};

declare global {
  interface Window {
    __gharsActiveRecorder?: ActiveRecordingStore;
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  }
}

function getOrInitStore(sessionId: string, initialPage: number): ActiveRecordingStore {
  if (typeof window !== 'undefined') {
    const existing = window.__gharsActiveRecorder;
    if (existing && existing.sessionId === sessionId) {
      if (initialPage >= 1 && initialPage <= 604 && !existing.visitedPages.includes(initialPage)) {
        existing.visitedPages.push(initialPage);
      }
      return existing;
    }
  }
  const fresh: ActiveRecordingStore = {
    sessionId,
    recording: false,
    startTime: 0,
    visitedPages: [initialPage],
    mediaRecorder: null,
    stream: null,
    chunks: [],
    speechRecognition: null,
    speechParts: [],
    interimSpeech: '',
    audioBlob: null,
    audioUrl: null,
    segments: [],
    elapsedSeconds: 0,
  };
  if (typeof window !== 'undefined') {
    window.__gharsActiveRecorder = fresh;
  }
  return fresh;
}

/** Converts any browser-recorded audio Blob into a 16kHz mono 16-bit PCM WAV Blob via Web Audio API. */

export function SessionAudioRecorder({
  owner,
  settingsPanel=false,
  sessionId,
  page: pageProp,
  initialPage,
  chapters,
  canSubmitToTeacher = false,
}: {
  owner:string;
  settingsPanel?:boolean;
  sessionId: string;
  page?: number;
  initialPage?: number;
  chapters: Array<{ id: number; name_arabic: string }>;
  canSubmitToTeacher?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();

  // Derive current page from URL `/mushaf/session/<id>/<page>` so page navigation updates without remounting
  const currentPage = useMemo(() => {
    if (pathname) {
      const match = pathname.match(/\/mushaf\/session\/[0-9a-f-]{36}\/(\d+)/i);
      if (match) {
        const parsed = Number(match[1]);
        if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 604) {
          return parsed;
        }
      }
    }
    return pageProp ?? initialPage ?? 1;
  }, [pathname, pageProp, initialPage]);

  const effectivePage = currentPage ?? pageProp ?? initialPage ?? 1;

  const [supported, setSupported] = useState(true);
  const [recording, setRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [visitedPages, setVisitedPages] = useState<number[]>([effectivePage]);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [segments, setSegments] = useState<DetectedSegment[]>([]);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [segmenting, setSegmenting] = useState(false);
  const [surah, setSurah] = useState('');
  const [verse, setVerse] = useState('');
  const [message, setMessage] = useState('');
  const [uploading, setUploading] = useState(false);
  const key='session:'+owner+':'+sessionId;
  const request=useRef(0);
  const uploadId=useRef('');
  const sending=useRef(false);
  const [starting,setStarting]=useState(false);
  const [recovering,setRecovering]=useState(true);
  const [localError,setLocalError]=useState(false);
  const mounted=useRef(true);
  type Backup=Draft & {id:string;segments:DetectedSegment[]};
  function cache(audio:Blob,pages:number[],seconds:number,segments:DetectedSegment[]){
    const backup:Backup={audio,seconds,pages,segments,id:uploadId.current};
    void draftStore(key,backup).catch(()=>setLocalError(true));
  }
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    setSupported(
      typeof MediaRecorder !== 'undefined' &&
        typeof navigator !== 'undefined' &&
        !!navigator.mediaDevices,
    );
  }, []);

  useEffect(()=>{
    mounted.current=true;
    let cancelled=false;
    const store=getOrInitStore(sessionId,effectivePage);
    void draftStore(key).then(entry=>{
      if(cancelled || !entry || store.recording)return;
      const draft=entry as Backup;
      uploadId.current=draft.id;
      store.audioBlob=draft.audio;
      if(store.audioUrl)URL.revokeObjectURL(store.audioUrl);
      store.audioUrl=URL.createObjectURL(draft.audio);
      store.segments=draft.segments;
      store.visitedPages=draft.pages;
      store.elapsedSeconds=draft.seconds;
      setAudioBlob(draft.audio);
      setSegments(draft.segments);setElapsedSeconds(draft.seconds);setVisitedPages(draft.pages);
      broadcastLiveSegments(store.audioUrl,draft.segments);
      setMessage(ar.flow.recover);
    }).catch(()=>setLocalError(true)).finally(()=>{if(!cancelled)setRecovering(false)});
    function leave(){
      request.current++;
      if(store.recording)stopRecording();
      store.stream?.getTracks().forEach(t=>t.stop());
    }
    window.addEventListener('pagehide',leave);
    return ()=>{
      mounted.current=false;cancelled=true;leave();
      window.removeEventListener('pagehide',leave);
      if(store.audioUrl)URL.revokeObjectURL(store.audioUrl);
      if(window.__gharsActiveRecorder===store)delete window.__gharsActiveRecorder;
    };
  },[key]);
  useEffect(()=>{
    if(audioBlob && !segmenting && uploadId.current)cache(audioBlob,visitedPages,elapsedSeconds,segments);
  },[audioBlob,segmenting,segments]);

  // Rehydrate from global store if user navigated between pages during an active recording or after recording
  useEffect(() => {
    const store = getOrInitStore(sessionId, effectivePage);
    setRecording(store.recording);
    setVisitedPages([...store.visitedPages]);
    if (store.audioBlob) setAudioBlob(store.audioBlob);
    if (store.segments.length > 0) setSegments(store.segments);
    if (store.audioUrl) broadcastLiveSegments(store.audioUrl, store.segments);
    if (store.elapsedSeconds > 0) setElapsedSeconds(store.elapsedSeconds);

    if (store.recording) {
      if (timer.current) clearInterval(timer.current);
      timer.current = setInterval(() => {
        const seconds = Math.floor((Date.now() - store.startTime) / 1000);
        store.elapsedSeconds = seconds;
        setElapsedSeconds(seconds);
        if (seconds >= 1200) stopRecording();
      }, 250);
    }
  }, [sessionId]);

  // Track every page visited while recording (or update initial page before recording starts)
  useEffect(() => {
    if (!currentPage) return;
    const store = getOrInitStore(sessionId, currentPage);
    if (store.recording) {
      if (!store.visitedPages.includes(currentPage)) {
        store.visitedPages.push(currentPage);
      }
      setVisitedPages([...store.visitedPages]);
    } else if (!store.audioBlob) {
      store.visitedPages = [currentPage];
      setVisitedPages([currentPage]);
    }
    // Re-broadcast segments when user navigates to another page so the newly mounted MushafView highlights them
    if (store.audioUrl && store.segments.length > 0) {
      broadcastLiveSegments(store.audioUrl, store.segments);
    }
  }, [currentPage, sessionId]);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );

  useEffect(()=>{
    if(!settingsPanel)return;
    window.dispatchEvent(new CustomEvent('ghars:student-status',{detail:{
      id:sessionId,ready:!!audioBlob,busy:starting||recording||uploading||recovering||segmenting,
      keys:segments.filter(s=>s.endMs>s.startMs).map(s=>s.verseKey),
    }}));
  },[settingsPanel,sessionId,starting,recording,uploading,recovering,segmenting,audioBlob,segments]);
  useEffect(()=>{
    const send=(e:Event)=>{
      const detail=(e as CustomEvent).detail;
      if(detail.id===sessionId)void upload(true,detail.settings);
    };
    window.addEventListener('ghars:submit-recording',send);
    return ()=>window.removeEventListener('ghars:submit-recording',send);
  });
  function elapsedMs() {
    const store = getOrInitStore(sessionId, effectivePage);
    return Math.max(0, Math.round(Date.now() - store.startTime));
  }

  function broadcastLiveSegments(url: string, nextSegments: DetectedSegment[]) {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(
      new CustomEvent('ghars:live-segments', {
        detail: {
          sessionId,
          audioUrl: url,
          segments: nextSegments.map((s) => ({
            verseKey: s.verseKey,
            startMs: s.startMs,
            endMs: s.endMs,
          })),
        },
      }),
    );
  }

  async function runAutomaticVerseSegmentation(
    rawBlob: Blob,
    pagesToMatch: number[],
    clientSpeechTranscript: string,
  ) {
    const store = getOrInitStore(sessionId, effectivePage);
    setSegmenting(true);
    setMessage(ar.sessions.audio.segmenting);
    try {
      const { audio: wavBlob, seconds } = await prepareAudio(rawBlob, 'trim-wav');
      if(!mounted.current)return;
      store.elapsedSeconds = Math.min(1200, seconds);
      setElapsedSeconds(store.elapsedSeconds);
      const localUrl = URL.createObjectURL(wavBlob);
      store.audioBlob = wavBlob;
      store.audioUrl = localUrl;
      setAudioBlob(wavBlob);
      broadcastLiveSegments(localUrl, store.segments);

      const uniquePages = pagesToMatch.length > 0 ? pagesToMatch : [effectivePage];
      const form = new FormData();
      form.set('page', String(uniquePages[0]));
      form.set('pages', uniquePages.join(','));
      if (clientSpeechTranscript) {
        form.set('clientTranscript', clientSpeechTranscript);
      }
      form.set('audio', wavBlob, `pages_${uniquePages.join('_')}.wav`);

      const res = await fetch('/api/segment-verses', {
        method: 'POST',
        body: form,
      });
      if (!res.ok) {
        setMessage(ar.sessions.audio.segmentFailed);
        setSegmenting(false);
        return;
      }
      const data = (await res.json()) as {
        page?: number;
        detectedStartPage?: number;
        segments?: DetectedSegment[];
      };
      if(!mounted.current)return;
      if (Array.isArray(data.segments) && data.segments.length > 0) {
        store.segments = data.segments;
        setSegments(data.segments);
        broadcastLiveSegments(localUrl, data.segments);
        setMessage(ar.sessions.audio.segmentedSuccess);
        const targetPage =
          data.detectedStartPage ?? data.segments[0]?.pageNumber ?? data.page ?? effectivePage;
        if (
          targetPage >= 1 &&
          targetPage <= 604 &&
          targetPage !== effectivePage &&
          sessionId !== 'quick-mushaf'
        ) {
          router.push(`/mushaf/session/${sessionId}/${targetPage}`);
        }
      } else {
        setMessage(ar.sessions.audio.segmentFailed);
      }
    } catch {
      if (store.audioBlob) {
        setMessage(ar.sessions.audio.segmentFailed);
        return;
      }
      const fallbackUrl = URL.createObjectURL(rawBlob);
      store.audioBlob = rawBlob;
      store.audioUrl = fallbackUrl;
      setAudioBlob(rawBlob);
      broadcastLiveSegments(fallbackUrl, store.segments);
      setMessage(ar.sessions.audio.segmentFailed);
    } finally {
      setSegmenting(false);
    }
  }

  function startBrowserSpeechRecognition(store: ActiveRecordingStore) {
    if (typeof window === 'undefined') return;
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return;
    try {
      const recognition = new SpeechRec();
      recognition.lang = 'ar-SA';
      recognition.continuous = true;
      recognition.interimResults = true;
      store.speechParts = [];
      store.interimSpeech = '';
      recognition.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res?.[0]?.transcript?.trim() ?? '';
          if (!text) continue;
          if (res.isFinal) {
            store.speechParts.push(text);
          } else {
            interim += ' ' + text;
          }
        }
        store.interimSpeech = interim.trim();
      };
      recognition.onerror = () => undefined;
      recognition.onend = () => {
        // Automatically restart continuous recognition while recording is still active
        if (store.recording && store.speechRecognition === recognition) {
          try {
            recognition.start();
          } catch {
            // ignore
          }
        }
      };
      recognition.start();
      store.speechRecognition = recognition;
    } catch {
      store.speechRecognition = null;
    }
  }

  async function startRecording() {
    if (!supported) return;
    const store = getOrInitStore(sessionId, effectivePage);
    if (store.recording || starting || recovering || uploading || segmenting) return;
    const ticket=++request.current;
    setStarting(true);
    document.querySelectorAll('audio').forEach(el=>el.pause());
    try {
      stopListening();
      const capture = await navigator.mediaDevices.getUserMedia({ audio: true });
      if(ticket!==request.current){capture.getTracks().forEach(t=>t.stop());return}
      store.stream = capture;
      store.chunks = [];
      store.visitedPages = [effectivePage];
      setVisitedPages([effectivePage]);

      const preferred = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(
        (type) => MediaRecorder.isTypeSupported(type),
      );
      const recorder = preferred
        ? new MediaRecorder(capture, { mimeType: preferred })
        : new MediaRecorder(capture);
      store.mediaRecorder = recorder;

      startBrowserSpeechRecognition(store);
      // Pre-warm the serverless audio worker while the student is reciting so segmentation is instant on stop
      void fetch('/api/segment-verses', { method: 'GET' }).catch(() => undefined);

      let checkpoint=Date.now();
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) store.chunks.push(event.data);
        if(store.recording && store.chunks.length && Date.now()-checkpoint>12000){
          checkpoint=Date.now();
          cache(new Blob(store.chunks,{type:recorder.mimeType}),store.visitedPages,store.elapsedSeconds,store.segments);
        }
      };
      recorder.onstop = () => {
        if(store.recording)stopRecording();
        const blob = new Blob(store.chunks, { type: recorder.mimeType || 'audio/webm' });
        store.stream?.getTracks().forEach((track) => track.stop());
        store.stream = null;
        const capturedSpeech = [...store.speechParts, store.interimSpeech]
          .map((s) => s.trim())
          .filter(Boolean)
          .join(' ');
        const pagesSnapshot = [...store.visitedPages];
        if (!blob.size) {
          setSegmenting(false);
          setMessage(ar.flow.noAudio);
          return;
        }
        cache(blob,pagesSnapshot,Math.max(1,store.elapsedSeconds),store.segments);
        if(mounted.current)void runAutomaticVerseSegmentation(blob, pagesSnapshot, capturedSpeech);
      };

      startMushafRecording(recorder, 250);
      uploadId.current=crypto.randomUUID();
      if(store.audioUrl)URL.revokeObjectURL(store.audioUrl);
      broadcastLiveSegments('',[]);
      store.startTime = Date.now();
      store.recording = true;
      store.elapsedSeconds = 0;
      store.audioBlob = null;
      store.audioUrl = null;
      store.segments = [];

      setElapsedSeconds(0);
      setAudioBlob(null);
      setSegments([]);
      setMessage('');
      setRecording(true);

      if (timer.current) clearInterval(timer.current);
      timer.current = setInterval(() => {
        const seconds = Math.floor((Date.now() - store.startTime) / 1000);
        store.elapsedSeconds = seconds;
        setElapsedSeconds(seconds);
        if (seconds >= 1200) stopRecording();
      }, 250);
    } catch(error) {
      store.recording=false;
      store.stream?.getTracks().forEach(t=>t.stop());
      store.speechRecognition?.stop();
      setMessage(error instanceof DOMException && error.name==='NotAllowedError'?ar.flow.micDenied:ar.flow.noRecording);
    } finally {setStarting(false)}
  }

  function stopRecording() {
    const store = getOrInitStore(sessionId, effectivePage);
    if (!store.recording && !recording) return;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    const seconds = Math.max(1, Math.round((Date.now() - store.startTime) / 1000));
    store.elapsedSeconds = seconds;
    store.recording = false;
    setElapsedSeconds(seconds);
    if (seconds > 1200) setMessage(ar.sessions.audio.tooLong);

    if (store.speechRecognition) {
      const rec = store.speechRecognition;
      store.speechRecognition = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }

    if (store.mediaRecorder && store.mediaRecorder.state !== 'inactive') {
      setSegmenting(true);
      store.mediaRecorder.stop();
    }
    setRecording(false);
  }

  function markVerse() {
    const surahNumber = Number(surah);
    const verseNumber = Number(verse);
    if (!surahNumber || !verseNumber || !recording) return;
    const verseKey = `${surahNumber}:${verseNumber}`;
    const now = elapsedMs();
    setSegments((current) => {
      const previous = current.map((segment) => {
        if (segment.endMs === 0) return { ...segment, endMs: now };
        return segment;
      });
      const next = [...previous, { verseKey, startMs: now, endMs: 0 }];
      const store = getOrInitStore(sessionId, effectivePage);
      store.segments = next;
      return next;
    });
  }

  async function upload(submitToTeacher: boolean,settings?:unknown) {
    if (!audioBlob || sending.current || segmenting || recovering) return;
    if(!navigator.onLine){setMessage(ar.flow.offline);return}
    const seconds = Math.max(1, elapsedSeconds);
    if (seconds > 1200) {
      setMessage(ar.sessions.audio.tooLong);
      return;
    }
    const finalized = segments
      .map((segment) => ({
        verseKey: segment.verseKey,
        startMs: segment.startMs,
        endMs: segment.endMs > 0 ? segment.endMs : seconds * 1000,
      }))
      .filter(
        (segment, index, all) =>
          segment.endMs > segment.startMs &&
          all.findIndex((item) => item.verseKey === segment.verseKey) === index,
      );

    sending.current=true;
    setUploading(true);
    try {
    const form = new FormData();
    form.set('sessionId', sessionId);
    form.set('uploadId',uploadId.current);
    if(settings)form.set('settings',JSON.stringify(settings));
    form.set('durationSeconds', String(seconds));
    form.set('pages', visitedPages.join(','));
    form.set('segments', JSON.stringify(finalized));
    if (submitToTeacher) form.set('submitToTeacher', 'true');
    const ext = audioBlob.type.includes('wav')
      ? 'wav'
      : audioBlob.type.includes('mp4')
        ? 'm4a'
        : audioBlob.type.includes('ogg')
          ? 'ogg'
          : audioBlob.type.includes('mpeg')
            ? 'mp3'
            : 'webm';
    form.set('audio', audioBlob, `recitation.${ext}`);
    const result = await uploadSessionRecording(form);

    if (result.error) {
      setMessage(result.error);
      return;
    }
    if (result.submitted) {
      localStorage.removeItem(draftKey(owner,sessionId));
      await draftStore(key,null).catch(()=>undefined);
      setMessage(ar.sessions.audio.sentToTeacher);
      router.push('/sessions?sent=submitted');
      router.refresh();
    } else {
      setMessage(ar.sessions.audio.saved);
      router.refresh();
    }
    }catch{setMessage(ar.sessions.audio.saveFailed)}
    finally{sending.current=false;setUploading(false)}
  }

  async function removeRecording() {
    if (removing || !confirm(ar.flow.confirm)) return;
    setRemoving(true);
    try {
      const result = await removeRecitationTake(sessionId, uploadId.current);
      if (result.error) {
        setMessage(result.error);
        return;
      }
      await draftStore(key, null);
      const store = getOrInitStore(sessionId, effectivePage);
      if (store.audioUrl) URL.revokeObjectURL(store.audioUrl);
      store.audioBlob = null;
      store.audioUrl = null;
      store.segments = [];
      store.elapsedSeconds = 0;
      setAudioBlob(null);
      setSegments([]);
      setElapsedSeconds(0);
      setMessage('');
      setOptionsOpen(false);
      broadcastLiveSegments('', []);
    } catch {
      setMessage(ar.sessions.audio.saveFailed);
    } finally {
      setRemoving(false);
    }
  }

  const audio = ar.sessions.audio;
  const busy = recovering || starting || uploading || segmenting || removing;
  const clock = [Math.floor(elapsedSeconds / 60), elapsedSeconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
  const status = !supported ? audio.unsupported : starting ? ar.flow.waitingMic :
    localError ? ar.flow.unsavedAudio : message;

  useEffect(() => {
    if (!message || segmenting || uploading) return;
    const timeout = window.setTimeout(() => setMessage(''), 5000);
    return () => window.clearTimeout(timeout);
  }, [message, segmenting, uploading]);

  return (
    <>
      <div className="reader-dock text-sm font-bold" role="group" data-busy={busy || recording} aria-label={audio.controls}>
        {supported && (
          <button type="button" className={recording ? 'btn-secondary text-danger' : 'btn-primary'}
            disabled={busy} onClick={recording ? stopRecording : startRecording}>
            {recording ? audio.stop : audioBlob ? audio.restart : audio.start}
          </button>
        )}
        {(recording || audioBlob) && <span className="tabular-nums" dir="ltr">{toArabicDigits(clock)}</span>}
        {audioBlob && canSubmitToTeacher && (
          <button type="button" className="btn-primary" disabled={busy}
            onClick={() => settingsPanel ? window.dispatchEvent(new Event('ghars:settings')) : void upload(true)}>
            {audio.uploadAndSend}
          </button>
        )}
        {(recording || audioBlob) && (
          <button type="button" className="icon-btn recorder-options" disabled={busy}
            aria-label={ar.flow.moreSettings} onClick={() => setOptionsOpen(true)}>⋯</button>
        )}
      </div>
      {status && !optionsOpen && <p className="gh-toast" role={!supported || localError ? 'alert' : 'status'}>{status}</p>}
      {optionsOpen && (recording || audioBlob) && (
        <Sheet title={ar.flow.moreSettings} locked={removing || uploading} onClose={() => setOptionsOpen(false)}>
          {recording ? (
            <>
              <label className="block">{ar.flow.surah}
                <select className="field-input" value={surah} onChange={event => setSurah(event.target.value)}>
                  <option value="">{ar.flow.surah}</option>
                  {chapters.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.name_arabic}</option>)}
                </select>
              </label>
              <label className="block">{ar.sessions.verse}
                <input className="field-input" type="number" min="1" value={verse}
                  onChange={event => setVerse(event.target.value)} />
              </label>
              <button type="button" className="btn-secondary w-full" disabled={!surah || !verse}
                onClick={() => { markVerse(); setOptionsOpen(false); }}>{audio.markVerse}</button>
            </>
          ) : (
            <>
              <button type="button" className="btn-secondary w-full" disabled={busy}
                onClick={() => { setOptionsOpen(false); void upload(false); }}>{audio.upload}</button>
              <button type="button" className="btn-secondary w-full text-danger" disabled={busy}
                onClick={() => void removeRecording()}>{ar.flow.removeClip}</button>
              {status && <p role="status">{status}</p>}
            </>
          )}
        </Sheet>
      )}
    </>
  );
}
