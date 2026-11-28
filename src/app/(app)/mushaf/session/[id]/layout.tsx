import { notFound } from 'next/navigation';
import ar from '@/messages/ar.json';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { loadMushafPage } from '@/lib/mushaf/load';
import { loadMarks } from '@/lib/mushaf/marks';
import { buildPageModel } from '@/lib/mushaf/model';
import { MushafView, type VerseSegmentAudio, type WordCorrectionAudio } from '@/components/mushaf/mushaf-view';
import { SendSessionButton } from '../../../sessions/send-session-button';
import { isAcceptedViewer } from '@/lib/mushaf/viewer-access';
import { SessionAudioRecorder } from '@/components/mushaf/session-audio-recorder';

export default async function SessionMushafLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const me = await getCurrentProfile();
  const supabase = await createClient();
  const { data: session } = await supabase
    .from('mushaf_sessions')
    .select('id, state, session_flow, listener_id, reciter_id, range_start, range_end, start_page')
    .eq('id', id)
    .single();
  if (!session) notFound();

  const viewer =
    session.listener_id !== me.id &&
    session.reciter_id !== me.id &&
    (await isAcceptedViewer(supabase, session.reciter_id, me.id));
  if (!viewer && session.listener_id !== me.id && session.reciter_id !== me.id) notFound();

  const sessionFlow = (session.session_flow ?? 'teacher_marks') as 'teacher_marks' | 'reciter_review';
  const editable =
    session.listener_id === me.id &&
    ((sessionFlow === 'teacher_marks' && session.state === 'draft') ||
      (sessionFlow === 'reciter_review' && session.state === 'teacher_review'));
  const isReciter = session.reciter_id === me.id;
  const canRecordRecitation =
    isReciter && (sessionFlow === 'teacher_marks' || session.state === 'draft');

  const { data: chapters } = canRecordRecitation
    ? await supabase.from('chapters').select('id, name_arabic').order('id')
    : { data: [] as Array<{ id: number; name_arabic: string }> };

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gold-dark">{ar.mushaf.sessionTitle}</h1>
          {(session.range_start || session.range_end) && (
            <p className="mt-1 text-xs text-ink/60">
              {ar.sessions.rangeTitle}: {rangeLocation(session.range_start)} — {rangeLocation(session.range_end)}
            </p>
          )}
        </div>
        {editable && <SendSessionButton sessionId={id} sessionFlow={sessionFlow} />}
      </header>
      {canRecordRecitation && (
        <SessionAudioRecorder
          sessionId={id}
          initialPage={session.start_page ?? 1}
          chapters={(chapters ?? []) as Array<{ id: number; name_arabic: string }>}
          canSubmitToTeacher={sessionFlow === 'reciter_review' && session.state === 'draft'}
        />
      )}
      {children}
    </div>
  );
}

function rangeLocation(location: string | null | undefined) {
  if (!location) return '—';
  const [surah, verse] = location.split(':');
  return `${surah}:${verse}`;
}
