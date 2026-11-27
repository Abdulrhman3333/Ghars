'use client';

import { useEffect, useRef, useState } from 'react';
import ar from '@/messages/ar.json';

export function VerseAudioButtons({
  verseKey,
  studentUrl,
  startMs,
  endMs,
  teacherWordUrl = null,
}: {
  verseKey: string;
  studentUrl: string | null;
  startMs: number | null;
  endMs: number | null;
  teacherWordUrl?: string | null;
}) {
  const studentAudio = useRef<HTMLAudioElement | null>(null);
  const teacherAudio = useRef<HTMLAudioElement | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [playingStudent, setPlayingStudent] = useState(false);
  const [playingTeacher, setPlayingTeacher] = useState(false);
  const [playingCorrect, setPlayingCorrect] = useState(false);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    studentAudio.current?.pause();
    teacherAudio.current?.pause();
  }, []);

  async function playStudent() {
    if (!studentUrl || startMs === null || endMs === null) return;
    stopTeacher();
    setPlayingCorrect(false);
    if (studentAudio.current) studentAudio.current.pause();
    const audio = new Audio(studentUrl);
    studentAudio.current = audio;
    audio.currentTime = startMs / 1000;
    setPlayingStudent(true);
    await audio.play();
    const finishAt = endMs / 1000;
    timer.current = setInterval(() => {
      if (audio.currentTime >= finishAt || audio.ended) {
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

  async function playTeacher() {
    if (!teacherWordUrl) return;
    stopStudent();
    setPlayingCorrect(false);
    if (teacherAudio.current) teacherAudio.current.pause();
    const audio = new Audio(teacherWordUrl);
    teacherAudio.current = audio;
    setPlayingTeacher(true);
    audio.onended = () => setPlayingTeacher(false);
    await audio.play();
  }

  function stopTeacher() {
    teacherAudio.current?.pause();
    setPlayingTeacher(false);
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
          className="rounded-lg border border-amber-brand/40 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-brand hover:bg-amber-100"
          onClick={playingStudent ? stopStudent : playStudent}
        >
          {playingStudent ? `⏸ ${ar.sessions.audio.studentStop}` : `▶ ${ar.sessions.audio.studentPlay}`}
        </button>
      ) : (
        <span className="text-xs text-ink/60">{ar.sessions.audio.noStudentAudio}</span>
      )}

      {teacherWordUrl && (
        <button
          type="button"
          className="rounded-lg border border-emerald-600/40 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
          onClick={playingTeacher ? stopTeacher : playTeacher}
        >
          {playingTeacher ? `⏸ ${ar.sessions.audio.teacherWordStop}` : `🔊 ${ar.sessions.audio.teacherWordPlay}`}
        </button>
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
          onClick={() => {
            stopStudent();
            stopTeacher();
            setPlayingCorrect(true);
          }}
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
