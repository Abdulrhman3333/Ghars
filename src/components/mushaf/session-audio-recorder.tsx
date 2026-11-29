'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import ar from '@/messages/ar.json';
import { uploadSessionRecording } from '@/lib/actions/sessions';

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
  transcript: string;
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
    transcript: '',
    elapsedSeconds: 0,
  };
  if (typeof window !== 'undefined') {
    window.__gharsActiveRecorder = fresh;
  }
  return fresh;
}

/** Converts any browser-recorded audio Blob into a 16kHz mono 16-bit PCM WAV Blob via Web Audio API. */
async function convertBlobTo16kWav(inputBlob: Blob): Promise<Blob> {
  const arrayBuffer = await inputBlob.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const decodeCtx = new AudioCtx();
  try {
    const decoded = await decodeCtx.decodeAudioData(arrayBuffer);
    const targetSr = 16000;
    const frameCount = Math.max(1, Math.ceil(decoded.duration * targetSr));
    const offline = new OfflineAudioContext(1, frameCount, targetSr);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    const samples = rendered.getChannelData(0);

    const wavBuffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(wavBuffer);
    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // 1 channel (mono)
    view.setUint32(24, targetSr, true);
    view.setUint32(28, targetSr * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, samples.length * 2, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
    return new Blob([wavBuffer], { type: 'audio/wav' });
  } finally {
    await decodeCtx.close().catch(() => undefined);
  }
}

export function SessionAudioRecorder({
  sessionId,
  page: pageProp,
  initialPage,
  chapters,
  canSubmitToTeacher = false,
}: {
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
      if (pathname.endsWith('/review')) {
        return null;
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
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [segments, setSegments] = useState<DetectedSegment[]>([]);
  const [transcript, setTranscript] = useState<string>('');
  const [segmenting, setSegmenting] = useState(false);
  const [playingVerse, setPlayingVerse] = useState<string | null>(null);
  const [surah, setSurah] = useState('');
  const [verse, setVerse] = useState('');
  const [message, setMessage] = useState('');
  const [uploading, setUploading] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const previewAudio = useRef<HTMLAudioElement | null>(null);
  const previewTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    setSupported(
      typeof MediaRecorder !== 'undefined' &&
        typeof navigator !== 'undefined' &&
        !!navigator.mediaDevices,
    );
  }, []);

  // Rehydrate from global store if user navigated between pages during an active recording or after recording
  useEffect(() => {
    const store = getOrInitStore(sessionId, effectivePage);
    setRecording(store.recording);
    setVisitedPages([...store.visitedPages]);
    if (store.audioBlob) setAudioBlob(store.audioBlob);
    if (store.audioUrl) setAudioUrl(store.audioUrl);
    if (store.segments.length > 0) {
      setSegments(store.segments);
      if (store.audioUrl) {
        broadcastLiveSegments(store.audioUrl, store.segments);
      }
    }
    if (store.transcript) setTranscript(store.transcript);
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
      if (previewTimer.current) clearInterval(previewTimer.current);
      previewAudio.current?.pause();
    },
    [],
  );

  // Hide recorder card on the `/review` sub-route while preserving any state
  if (currentPage === null) {
    return null;
  }

  function elapsedMs() {
    const store = getOrInitStore(sessionId, effectivePage);
    return Math.max(0, Math.round(Date.now() - store.startTime));
  }

  function broadcastLiveSegments(url: string, nextSegments: DetectedSegment[]) {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(
      new CustomEvent('ghars:live-segments', {
        detail: {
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
      const wavBlob = await convertBlobTo16kWav(rawBlob);
      const localUrl = URL.createObjectURL(wavBlob);
      store.audioBlob = wavBlob;
      store.audioUrl = localUrl;
      setAudioBlob(wavBlob);
      setAudioUrl(localUrl);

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
        transcript?: string;
        segments?: DetectedSegment[];
      };
      if (data.transcript) {
        store.transcript = data.transcript;
        setTranscript(data.transcript);
      }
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
      const fallbackUrl = URL.createObjectURL(rawBlob);
      store.audioBlob = rawBlob;
      store.audioUrl = fallbackUrl;
      setAudioBlob(rawBlob);
      setAudioUrl(fallbackUrl);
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
    if (store.recording) return;
    try {
      const capture = await navigator.mediaDevices.getUserMedia({ audio: true });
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

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) store.chunks.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(store.chunks, { type: recorder.mimeType || 'audio/webm' });
        store.stream?.getTracks().forEach((track) => track.stop());
        store.stream = null;
        const capturedSpeech = [...store.speechParts, store.interimSpeech]
          .map((s) => s.trim())
          .filter(Boolean)
          .join(' ');
        const pagesSnapshot = [...store.visitedPages];
        void runAutomaticVerseSegmentation(blob, pagesSnapshot, capturedSpeech);
      };

      recorder.start(250);
      store.startTime = Date.now();
      store.recording = true;
      store.elapsedSeconds = 0;
      store.audioBlob = null;
      store.audioUrl = null;
      store.segments = [];
      store.transcript = '';

      setElapsedSeconds(0);
      setAudioBlob(null);
      setAudioUrl(null);
      setSegments([]);
      setTranscript('');
      setMessage('');
      setRecording(true);

      if (timer.current) clearInterval(timer.current);
      timer.current = setInterval(() => {
        const seconds = Math.floor((Date.now() - store.startTime) / 1000);
        store.elapsedSeconds = seconds;
        setElapsedSeconds(seconds);
        if (seconds >= 1200) stopRecording();
      }, 250);
    } catch {
      setMessage(ar.sessions.audio.unsupported);
    }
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

  async function togglePlaySegment(seg: DetectedSegment) {
    if (!audioUrl) return;
    if (playingVerse === seg.verseKey) {
      previewAudio.current?.pause();
      if (previewTimer.current) clearInterval(previewTimer.current);
      previewTimer.current = null;
      setPlayingVerse(null);
      return;
    }
    if (previewTimer.current) clearInterval(previewTimer.current);
    previewAudio.current?.pause();
    const audio = new Audio(audioUrl);
    previewAudio.current = audio;
    audio.currentTime = seg.startMs / 1000;
    setPlayingVerse(seg.verseKey);
    try {
      await audio.play();
      const finishAt = seg.endMs / 1000;
      previewTimer.current = setInterval(() => {
        if (audio.currentTime >= finishAt || audio.ended) {
          audio.pause();
          if (previewTimer.current) clearInterval(previewTimer.current);
          previewTimer.current = null;
          setPlayingVerse(null);
        }
      }, 60);
    } catch {
      setPlayingVerse(null);
    }
  }

  async function upload(submitToTeacher: boolean) {
    if (!audioBlob) return;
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

    setUploading(true);
    const form = new FormData();
    form.set('sessionId', sessionId);
    form.set('durationSeconds', String(seconds));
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
    setUploading(false);
    if (result.error) {
      setMessage(result.error);
      return;
    }
    if (result.submitted) {
      setMessage(ar.sessions.audio.sentToTeacher);
      router.push('/sessions?sent=submitted');
      router.refresh();
    } else {
      setMessage(ar.sessions.audio.saved);
      router.refresh();
    }
  }

  const minutes = Math.floor(elapsedSeconds / 60);
  const seconds = elapsedSeconds % 60;
  const prevPage = Math.max(1, effectivePage - 1);
  const nextPage = Math.min(604, effectivePage + 1);

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-bold text-gold-dark">{ar.sessions.audio.title}</h2>
          <p className="text-sm text-ink/70">{ar.sessions.audio.hint}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {visitedPages.length > 1 ? (
            <span className="rounded-full bg-sand px-3 py-1 text-xs font-bold text-gold-dark">
              {ar.mushaf.pageLabel}: {visitedPages.join(' → ')}
            </span>
          ) : (
            <span className="rounded-full bg-sand px-3 py-1 text-xs font-bold text-gold-dark">
              {ar.mushaf.pageLabel}: {effectivePage}
            </span>
          )}
        </div>
      </div>

      {!supported ? (
        <p className="text-sm font-bold text-danger">{ar.sessions.audio.unsupported}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {!recording && !audioBlob && !segmenting && (
                <button type="button" className="btn-primary" onClick={startRecording}>
                  🎙️ {ar.sessions.audio.start}
                </button>
              )}
              {recording && (
                <button
                  type="button"
                  className="btn-secondary border-red-600 text-red-700"
                  onClick={stopRecording}
                >
                  ⏹ {ar.sessions.audio.stop}
                </button>
              )}
              {audioBlob && !segmenting && (
                <button type="button" className="btn-secondary" onClick={startRecording}>
                  {ar.sessions.audio.restart}
                </button>
              )}
              <span className="text-sm font-bold" dir="ltr">
                {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
              </span>
              {recording && (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-bold text-red-800">
                  <span className="h-2 w-2 animate-ping rounded-full bg-red-600" />
                  {ar.sessions.audio.continuousAcrossPages ?? 'التسجيل مستمر عند الانتقال بين الصفحات'}
                </span>
              )}
            </div>

            {/* Quick page navigation inside recorder so user can flip pages seamlessly while recording */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={effectivePage <= 1}
                onClick={() => router.push(`/mushaf/session/${sessionId}/${prevPage}`)}
                className="btn-secondary px-2.5 py-1 text-xs"
              >
                {ar.mushaf.prev}
              </button>
              <button
                type="button"
                disabled={effectivePage >= 604}
                onClick={() => router.push(`/mushaf/session/${sessionId}/${nextPage}`)}
                className="btn-secondary px-2.5 py-1 text-xs"
              >
                {ar.mushaf.next}
              </button>
            </div>
          </div>

          {segmenting && (
            <p className="animate-pulse rounded-xl bg-amber-50 px-4 py-2 text-xs font-bold text-amber-900">
              {ar.sessions.audio.segmenting}
            </p>
          )}

          {transcript && (
            <p className="rounded-xl border border-sand bg-white px-3 py-2 font-quran text-base text-ink">
              {transcript}
            </p>
          )}

          {segments.length > 0 && (
            <div className="space-y-2 rounded-xl border border-sand bg-white p-3">
              <p className="text-xs font-bold text-gold-dark">{ar.sessions.audio.segments}:</p>
              <div className="flex flex-wrap gap-2">
                {segments.map((seg) => {
                  const isPlaying = playingVerse === seg.verseKey;
                  return (
                    <button
                      key={seg.verseKey}
                      type="button"
                      onClick={() => void togglePlaySegment(seg)}
                      className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                        isPlaying
                          ? 'border-emerald-700 bg-emerald-600 text-white'
                          : 'border-sand bg-card text-gold-dark hover:border-amber-brand'
                      }`}
                    >
                      <span>{isPlaying ? '⏸' : '▶'}</span>
                      <span>
                        {ar.sessions.verse} {seg.verseKey}
                      </span>
                      {seg.text && (
                        <span className="max-w-[180px] truncate font-quran text-sm font-normal opacity-80">
                          ({seg.text})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {recording && (
            <div className="grid gap-2 rounded-xl border border-sand p-3 sm:grid-cols-[1fr_120px_auto]">
              <select
                value={surah}
                onChange={(event) => setSurah(event.target.value)}
                className="field-input"
              >
                <option value="">السورة</option>
                {chapters.map((chapter) => (
                  <option key={chapter.id} value={chapter.id}>
                    {chapter.id}. {chapter.name_arabic}
                  </option>
                ))}
              </select>
              <input
                value={verse}
                onChange={(event) => setVerse(event.target.value)}
                type="number"
                min="1"
                placeholder={ar.sessions.verse}
                className="field-input"
              />
              <button
                type="button"
                className="btn-secondary"
                disabled={!recording}
                onClick={markVerse}
              >
                {ar.sessions.audio.markVerse}
              </button>
            </div>
          )}

          {audioUrl && <audio controls src={audioUrl} className="w-full" />}

          {audioBlob && !segmenting && (
            <div className="flex flex-wrap items-center gap-2">
              {canSubmitToTeacher && (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={uploading}
                  onClick={() => void upload(true)}
                >
                  {ar.sessions.audio.uploadAndSend}
                </button>
              )}
              <button
                type="button"
                className={canSubmitToTeacher ? 'btn-secondary' : 'btn-primary'}
                disabled={uploading}
                onClick={() => void upload(false)}
              >
                {ar.sessions.audio.upload}
              </button>
            </div>
          )}
          {message && <p className="text-sm font-bold text-gold-dark">{message}</p>}
        </>
      )}
    </section>
  );
}
