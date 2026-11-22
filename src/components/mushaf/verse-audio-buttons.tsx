'use client';

import { useEffect, useRef, useState } from 'react';
import ar from '@/messages/ar.json';

export function VerseAudioButtons({
  verseKey,
  studentUrl,
  startMs,
  endMs,
}: {
  verseKey: string;
  studentUrl: string | null;
  startMs: number | null;
  endMs: number | null;
}) {
  const studentAudio = useRef<HTMLAudioElement | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [playingStudent, setPlayingStudent] = useState(false);
  const [playingCorrect, setPlayingCorrect] = useState(false);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    studentAudio.current?.pause();
  }, []);

  async function playStudent() {
    if (!studentUrl || startMs === null || endMs === null) return;
    if (studentAudio.current) studentAudio.current.pause();
    const audio = new Audio(studentUrl);
    studentAudio.current = audio;
    audio.currentTime = startMs / 1000;
    setPlayingStudent(true);
    await audio.play();
    const finishAt = endMs / 1000;
    timer.current = setInterval(() => {
      if (audio.currentTime >= finishAt) {
        audio.pause();
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
        setPlayingStudent(false);
      }
    }, 100);
  }

  function stopStudent() {
    studentAudio.current?.pause();
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setPlayingStudent(false);
  }

  const [surah, verse] = verseKey.split(':').map((value) => Number(value));
  const paddedSurah = String(surah).padStart(3, '0');
  const paddedVerse = String(verse).padStart(3, '0');
  const correctUrl = `https://everyayah.com/data/Alafasy_128kbps/${paddedSurah}${paddedVerse}.mp3`;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {studentUrl && startMs !== null && endMs !== null ? (
        <button
          type="button"
          className="text-xs font-bold text-amber-brand hover:underline"
          onClick={playingStudent ? stopStudent : playStudent}
        >
          {playingStudent ? ar.sessions.audio.correctStop : ar.sessions.audio.studentPlay}
        </button>
      ) : (
        <span className="text-xs text-ink/60">{ar.sessions.audio.noStudentAudio}</span>
      )}
      {playingCorrect ? (
        <button
          type="button"
          className="text-xs font-bold text-amber-brand hover:underline"
          onClick={() => setPlayingCorrect(false)}
        >
          {ar.sessions.audio.correctStop}
        </button>
      ) : (
        <button
          type="button"
          className="text-xs font-bold text-amber-brand hover:underline"
          onClick={() => setPlayingCorrect(true)}
        >
          {ar.sessions.audio.correctPlay}
        </button>
      )}
      {playingCorrect && (
        <audio
          controls
          autoPlay
          src={correctUrl}
          onEnded={() => setPlayingCorrect(false)}
          className="w-full max-w-xs"
        />
      )}
    </div>
  );
}
