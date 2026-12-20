'use client';

import { ayahAudioUrl, useMushafListening, wordAudioUrl } from '@/lib/mushaf/listening';
import ar from '@/messages/ar.json';

export function VerseAudioButtons({
  verseKey, wordLocation, studentUrl, startMs, endMs, teacherWordUrl,
}: {
  verseKey: string;
  wordLocation: string;
  studentUrl: string | null;
  startMs: number | null;
  endMs: number | null;
  teacherWordUrl?: string | null;
}) {
  const { playing, failed, toggle } = useMushafListening(wordLocation);
  const options = [
    { id: 'teacher', label: ar.sessions.audio.teacherWordPlay, url: teacherWordUrl },
    { id: 'student', label: ar.sessions.audio.studentPlay,
      url: startMs !== null && endMs !== null ? studentUrl : null },
    { id: 'word', label: ar.listening.word, url: wordAudioUrl(wordLocation) },
    { id: 'ayah', label: ar.listening.ayah, url: ayahAudioUrl(verseKey) },
  ];

  return (
    <div className="flex flex-wrap items-center gap-2">
      {options.map(({ id, label, url }) => url && (
        <button key={id} type="button" className="btn-secondary text-xs"
          aria-pressed={playing === id}
          onClick={() => void toggle(id, url, id === 'student' ? startMs! : undefined,
            id === 'student' ? endMs! : undefined)}>
          {playing === id ? '⏸ ' : '▶ '}{label}
        </button>
      ))}
      <small className="w-full">{ar.listening.credit}</small>
      {failed && <p role="status">{ar.flow.playFailed}</p>}
    </div>
  );
}
