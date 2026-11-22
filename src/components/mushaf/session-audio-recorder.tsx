'use client';

import { useEffect, useRef, useState } from 'react';
import ar from '@/messages/ar.json';
import { uploadSessionRecording } from '@/lib/actions/sessions';

type Segment = { verseKey: string; startMs: number; endMs: number };

export function SessionAudioRecorder({
  sessionId,
  chapters,
}: {
  sessionId: string;
  chapters: Array<{ id: number; name_arabic: string }>;
}) {
  const [supported, setSupported] = useState(true);
  const [recording, setRecording] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [surah, setSurah] = useState('');
  const [verse, setVerse] = useState('');
  const [message, setMessage] = useState('');
  const [uploading, setUploading] = useState(false);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTime = useRef(0);

  useEffect(() => {
    setSupported(typeof MediaRecorder !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.mediaDevices);
  }, []);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    stream.current?.getTracks().forEach((track) => track.stop());
  }, []);

  function elapsedMs() {
    return Math.max(0, Math.round((Date.now() - startTime.current)));
  }

  async function startRecording() {
    if (!supported) return;
    try {
      const capture = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = capture;
      chunks.current = [];
      const preferred = [
        'audio/webm;codecs=opus',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = preferred ? new MediaRecorder(capture, { mimeType: preferred }) : new MediaRecorder(capture);
      mediaRecorder.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks.current, { type: recorder.mimeType || 'audio/webm' });
        setAudioBlob(blob);
        stream.current?.getTracks().forEach((track) => track.stop());
        stream.current = null;
      };
      recorder.start(1000);
      startTime.current = Date.now();
      setElapsedSeconds(0);
      setAudioBlob(null);
      setSegments([]);
      setMessage('');
      setRecording(true);
      timer.current = setInterval(() => {
        const seconds = Math.floor((Date.now() - startTime.current) / 1000);
        setElapsedSeconds(seconds);
        if (seconds >= 1200) stopRecording();
      }, 250);
    } catch {
      setMessage(ar.sessions.audio.unsupported);
    }
  }

  function stopRecording() {
    if (!recording) return;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    const seconds = Math.floor((Date.now() - startTime.current) / 1000);
    setElapsedSeconds(seconds);
    if (seconds < 60) setMessage(ar.sessions.audio.tooShort);
    else if (seconds > 1200) setMessage(ar.sessions.audio.tooLong);
    mediaRecorder.current?.stop();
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
      return [...previous, { verseKey, startMs: now, endMs: 0 }];
    });
  }

  async function upload() {
    if (!audioBlob) return;
    const seconds = elapsedSeconds;
    if (seconds < 60) {
      setMessage(ar.sessions.audio.tooShort);
      return;
    }
    if (seconds > 1200) {
      setMessage(ar.sessions.audio.tooLong);
      return;
    }
    const finalized = segments
      .map((segment) => ({
        ...segment,
        endMs: segment.endMs > 0 ? segment.endMs : seconds * 1000,
      }))
      .filter((segment, index, all) => segment.endMs > segment.startMs
        && all.findIndex((item) => item.verseKey === segment.verseKey) === index);
    if (!finalized.length) {
      setMessage(ar.sessions.audio.noneSegments);
      return;
    }
    setUploading(true);
    const form = new FormData();
    form.set('sessionId', sessionId);
    form.set('durationSeconds', String(seconds));
    form.set('segments', JSON.stringify(finalized));
    form.set('audio', audioBlob, `recitation.${audioBlob.type.includes('mp4') ? 'm4a' : audioBlob.type.includes('ogg') ? 'ogg' : audioBlob.type.includes('mpeg') ? 'mp3' : 'webm'}`);
    const result = await uploadSessionRecording(form);
    setUploading(false);
    setMessage(result.error ?? ar.sessions.audio.saved);
  }

  const minutes = Math.floor(elapsedSeconds / 60);
  const seconds = elapsedSeconds % 60;

  return (
    <section className="card space-y-3">
      <h2 className="font-bold text-gold-dark">{ar.sessions.audio.title}</h2>
      <p className="text-sm text-ink/70">{ar.sessions.audio.hint}</p>
      {!supported ? (
        <p className="text-sm font-bold text-danger">{ar.sessions.audio.unsupported}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {!recording && !audioBlob && (
              <button type="button" className="btn-primary" onClick={startRecording}>
                {ar.sessions.audio.start}
              </button>
            )}
            {recording && (
              <button type="button" className="btn-secondary" onClick={stopRecording}>
                {ar.sessions.audio.stop}
              </button>
            )}
            {audioBlob && (
              <button type="button" className="btn-secondary" onClick={startRecording}>
                {ar.sessions.audio.restart}
              </button>
            )}
            <span className="text-sm font-bold" dir="ltr">
              {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
            </span>
          </div>

          {(recording || audioBlob) && (
            <div className="grid gap-2 rounded-xl border border-sand p-3 sm:grid-cols-[1fr_120px_auto]">
              <select value={surah} onChange={(event) => setSurah(event.target.value)} className="field-input">
                <option value="">السورة</option>
                {chapters.map((chapter) => (
                  <option key={chapter.id} value={chapter.id}>{chapter.id}. {chapter.name_arabic}</option>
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
              <button type="button" className="btn-secondary" disabled={!recording} onClick={markVerse}>
                {ar.sessions.audio.markVerse}
              </button>
            </div>
          )}

          {segments.length > 0 && (
            <p className="text-xs text-ink/70">
              {ar.sessions.audio.segments}: {segments.map((segment) => segment.verseKey).join('، ')}
            </p>
          )}
          {audioBlob && (
            <audio controls src={URL.createObjectURL(audioBlob)} className="w-full" />
          )}
          {audioBlob && (
            <button type="button" className="btn-primary" disabled={uploading} onClick={upload}>
              {ar.sessions.audio.upload}
            </button>
          )}
          {message && <p className="text-sm font-bold text-gold-dark">{message}</p>}
        </>
      )}
    </section>
  );
}
