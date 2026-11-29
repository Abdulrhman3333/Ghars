'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import ar from '@/messages/ar.json';
import { createAndSubmitQuickRecitationSession } from '@/lib/actions/sessions';
import { toArabicDigits } from '@/lib/utils';
import type { DetectedSegment } from './session-audio-recorder';

export type QuickContactOption = {
  personId: string;
  name: string;
  code: string;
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
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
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

export function QuickMushafRecorder({
  currentPage,
  isGuest = false,
  contacts = [],
}: {
  currentPage: number;
  isGuest?: boolean;
  contacts?: QuickContactOption[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [segmenting, setSegmenting] = useState(false);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [segments, setSegments] = useState<DetectedSegment[]>([]);
  const [detectedPage, setDetectedPage] = useState<number>(currentPage);
  const [transcript, setTranscript] = useState('');
  const [deliveryMode, setDeliveryMode] = useState<'public' | 'direct'>('public');
  const [selectedPersonId, setSelectedPersonId] = useState('');
  const [teacherCode, setTeacherCode] = useState('');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startTimeRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const speechRef = useRef<BrowserSpeechRecognition | null>(null);
  const speechPartsRef = useRef<string[]>([]);
  const interimRef = useRef('');

  useEffect(
    () => () => {
      if (timerRef.current) clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      try {
        speechRef.current?.stop();
      } catch {
        // ignore
      }
    },
    [],
  );

  function startSpeechRecognition() {
    if (typeof window === 'undefined') return;
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return;
    try {
      const rec = new SpeechRec();
      rec.lang = 'ar-SA';
      rec.continuous = true;
      rec.interimResults = true;
      speechPartsRef.current = [];
      interimRef.current = '';
      rec.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res?.[0]?.transcript?.trim() ?? '';
          if (!text) continue;
          if (res.isFinal) {
            speechPartsRef.current.push(text);
          } else {
            interim += ' ' + text;
          }
        }
        interimRef.current = interim.trim();
      };
      rec.onerror = () => undefined;
      rec.start();
      speechRef.current = rec;
    } catch {
      speechRef.current = null;
    }
  }

  async function startRecording() {
    if (isGuest) {
      window.dispatchEvent(new CustomEvent('ghars:open-drawer'));
      return;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError(ar.sessions.audio.unsupported);
      return;
    }
    setOpen(true);
    setError(null);
    setMessage(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const preferred = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(
        (t) => MediaRecorder.isTypeSupported(t),
      );
      const recorder = preferred
        ? new MediaRecorder(stream, { mimeType: preferred })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      startSpeechRecognition();

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const raw = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const capturedText = [...speechPartsRef.current, interimRef.current]
          .map((s) => s.trim())
          .filter(Boolean)
          .join(' ');
        void segmentRecording(raw, capturedText);
      };

      recorder.start(250);
      startTimeRef.current = Date.now();
      setElapsedSeconds(0);
      setAudioBlob(null);
      setAudioUrl(null);
      setSegments([]);
      setTranscript('');
      setRecording(true);

      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => {
        const sec = Math.floor((Date.now() - startTimeRef.current) / 1000);
        setElapsedSeconds(sec);
        if (sec >= 1200) stopRecording();
      }, 250);
    } catch {
      setError(ar.sessions.audio.unsupported);
    }
  }

  function stopRecording() {
    if (!recording) return;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    const sec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
    setElapsedSeconds(sec);
    setRecording(false);
    try {
      speechRef.current?.stop();
    } catch {
      // ignore
    }
    speechRef.current = null;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  }

  async function segmentRecording(rawBlob: Blob, clientSpeechTranscript: string) {
    setSegmenting(true);
    setMessage(ar.sessions.audio.segmenting);
    try {
      const wavBlob = await convertBlobTo16kWav(rawBlob);
      const localUrl = URL.createObjectURL(wavBlob);
      setAudioBlob(wavBlob);
      setAudioUrl(localUrl);

      const form = new FormData();
      form.set('page', String(currentPage));
      form.set('pages', String(currentPage));
      if (clientSpeechTranscript) {
        form.set('clientTranscript', clientSpeechTranscript);
      }
      form.set('audio', wavBlob, 'quick-recitation.wav');

      const res = await fetch('/api/segment-verses', {
        method: 'POST',
        body: form,
      });
      if (!res.ok) {
        setError(ar.sessions.audio.segmentFailed);
        setMessage(null);
        return;
      }
      const data = (await res.json()) as {
        page?: number;
        detectedStartPage?: number;
        transcript?: string;
        segments?: DetectedSegment[];
      };
      if (data.transcript) setTranscript(data.transcript);
      if (Array.isArray(data.segments) && data.segments.length > 0) {
        setSegments(data.segments);
        const startPage =
          data.detectedStartPage ?? data.segments[0]?.pageNumber ?? data.page ?? currentPage;
        setDetectedPage(startPage);
        window.dispatchEvent(
          new CustomEvent('ghars:live-segments', {
            detail: {
              audioUrl: localUrl,
              segments: data.segments.map((s) => ({
                verseKey: s.verseKey,
                startMs: s.startMs,
                endMs: s.endMs,
              })),
            },
          }),
        );
        setMessage(ar.sessions.audio.segmentedSuccess);
      } else {
        setError(ar.sessions.audio.segmentFailed);
        setMessage(null);
      }
    } catch {
      const fallbackUrl = URL.createObjectURL(rawBlob);
      setAudioBlob(rawBlob);
      setAudioUrl(fallbackUrl);
      setError(ar.sessions.audio.segmentFailed);
      setMessage(null);
    } finally {
      setSegmenting(false);
    }
  }

  async function handleSendSession() {
    if (!audioBlob) return;
    setSending(true);
    setError(null);
    try {
      const form = new FormData();
      form.set('durationSeconds', String(Math.max(1, elapsedSeconds)));
      form.set('detectedPage', String(detectedPage));
      form.set('deliveryMode', deliveryMode);
      if (deliveryMode === 'direct') {
        if (selectedPersonId) {
          form.set('teacherId', selectedPersonId);
        } else {
          form.set('teacherCode', teacherCode.trim());
        }
      }
      form.set(
        'segments',
        JSON.stringify(
          segments.map((s) => ({
            verseKey: s.verseKey,
            startMs: s.startMs,
            endMs: s.endMs,
          })),
        ),
      );
      form.set('audio', audioBlob, 'recitation.wav');

      const res = await createAndSubmitQuickRecitationSession(form);
      if (res.error) {
        setError(res.error);
        return;
      }
      setOpen(false);
      router.push('/sessions?sent=submitted');
      router.refresh();
    } finally {
      setSending(false);
    }
  }

  const minutes = Math.floor(elapsedSeconds / 60);
  const seconds = elapsedSeconds % 60;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (isGuest) {
            window.dispatchEvent(new CustomEvent('ghars:open-drawer'));
            return;
          }
          if (recording) {
            stopRecording();
          } else if (open) {
            setOpen(false);
          } else {
            void startRecording();
          }
        }}
        className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
          recording
            ? 'animate-pulse border-red-600 bg-red-600 text-white'
            : 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
        }`}
      >
        <span>🎙️</span>
        <span>
          {recording
            ? `${ar.sessions.audio.stop} (${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')})`
            : ar.sessions.audio.recordFromList}
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center"
          onClick={() => !recording && !segmenting && setOpen(false)}
        >
          <div
            className="card max-h-[85dvh] w-full max-w-lg space-y-4 overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-sand pb-3">
              <div>
                <h2 className="font-bold text-gold-dark">{ar.sessions.audio.title}</h2>
                <p className="text-xs text-ink/70">{ar.sessions.audio.hint}</p>
              </div>
              <button
                type="button"
                disabled={recording || segmenting}
                onClick={() => setOpen(false)}
                className="btn-secondary px-3 py-1 text-xs"
              >
                {ar.mushaf.close}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              {recording ? (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="btn-secondary border-red-600 text-red-700"
                >
                  ⏹ {ar.sessions.audio.stop}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={segmenting}
                  onClick={() => void startRecording()}
                  className="btn-secondary"
                >
                  🎙️ {audioBlob ? ar.sessions.audio.restart : ar.sessions.audio.start}
                </button>
              )}
              <span className="font-mono text-sm font-bold" dir="ltr">
                {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
              </span>
            </div>

            {segmenting && (
              <p className="animate-pulse rounded-xl bg-amber-50 px-4 py-2 text-xs font-bold text-amber-900">
                {ar.sessions.audio.segmenting}
              </p>
            )}

            {message && !error && (
              <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-success">
                {message}
              </p>
            )}

            {error && (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-danger">
                {error}
              </p>
            )}

            {segments.length > 0 && (
              <div className="space-y-2 rounded-xl border border-sand bg-white p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-gold-dark">{ar.sessions.audio.segments}:</span>
                  <span className="rounded-full bg-sand px-2.5 py-0.5 font-bold text-gold-dark">
                    {ar.mushaf.pageLabel}: {toArabicDigits(detectedPage)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {segments.map((seg) => (
                    <span
                      key={seg.verseKey}
                      className="rounded-lg border border-sand bg-card px-2 py-1 font-bold text-gold-dark"
                    >
                      {ar.sessions.verse} {toArabicDigits(seg.verseKey)}
                    </span>
                  ))}
                </div>
                {transcript && (
                  <p className="pt-1 font-quran text-sm text-ink/80">{transcript}</p>
                )}
              </div>
            )}

            {audioUrl && <audio controls src={audioUrl} className="w-full" />}

            {audioBlob && !segmenting && (
              <div className="space-y-3 border-t border-sand pt-3">
                <div className="space-y-2">
                  <p className="text-xs font-bold text-gold-dark">{ar.sessions.deliveryModeLabel}</p>
                  <div className="flex flex-wrap gap-3 text-xs font-bold">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        name="quickDeliveryMode"
                        checked={deliveryMode === 'public'}
                        onChange={() => setDeliveryMode('public')}
                      />
                      <span>{ar.sessions.deliveryPublic}</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        name="quickDeliveryMode"
                        checked={deliveryMode === 'direct'}
                        onChange={() => setDeliveryMode('direct')}
                      />
                      <span>{ar.sessions.deliveryDirect}</span>
                    </label>
                  </div>
                </div>

                {deliveryMode === 'direct' && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      maxLength={6}
                      value={teacherCode}
                      onChange={(e) => {
                        setTeacherCode(e.target.value);
                        if (e.target.value.trim()) setSelectedPersonId('');
                      }}
                      placeholder={ar.sessions.teacherCodeLabel}
                      className="field-input text-xs"
                    />
                    {contacts.length > 0 && (
                      <select
                        value={selectedPersonId}
                        onChange={(e) => {
                          setSelectedPersonId(e.target.value);
                          if (e.target.value) setTeacherCode('');
                        }}
                        className="field-input text-xs"
                      >
                        <option value="">{ar.profile.autoAccept.pickFromContacts}</option>
                        {contacts.map((c) => (
                          <option key={c.personId} value={c.personId}>
                            {c.name} {c.code ? `(#${toArabicDigits(c.code)})` : ''}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void handleSendSession()}
                  className="btn-primary w-full py-2.5 text-xs"
                >
                  {sending ? ar.mushaf.saving : ar.sessions.audio.uploadAndSend}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
