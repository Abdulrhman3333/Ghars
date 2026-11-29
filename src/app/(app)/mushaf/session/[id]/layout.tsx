import { notFound } from 'next/navigation';
import ar from '@/messages/ar.json';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { SendSessionButton, type SessionContactOption } from '../../../sessions/send-session-button';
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
    .select('id, state, session_flow, listener_id, reciter_id, range_start, range_end, start_page, general_notes')
    .eq('id', id)
    .single();
  if (!session) notFound();

  const { data: peerReviews } = await supabase
    .from('session_peer_reviews')
    .select('id, requester_id, reviewer_id, status')
    .eq('session_id', id)
    .order('step_order', { ascending: false });

  const myPendingPeerReview = (peerReviews ?? []).find(
    (pr) => pr.reviewer_id === me.id && pr.status === 'pending',
  );
  const isPeerParticipant = (peerReviews ?? []).some(
    (pr) => pr.reviewer_id === me.id || pr.requester_id === me.id,
  );

  const viewer =
    session.listener_id !== me.id &&
    session.reciter_id !== me.id &&
    !isPeerParticipant &&
    (await isAcceptedViewer(supabase, session.reciter_id, me.id));
  if (!viewer && !isPeerParticipant && session.listener_id !== me.id && session.reciter_id !== me.id) {
    notFound();
  }

  const sessionFlow = (session.session_flow ?? 'teacher_marks') as 'teacher_marks' | 'reciter_review';
  const isPrimaryEditable =
    session.listener_id === me.id &&
    ((sessionFlow === 'teacher_marks' && session.state === 'draft') ||
      (sessionFlow === 'reciter_review' && session.state === 'teacher_review'));
  const editable = isPrimaryEditable || !!myPendingPeerReview;

  const isReciter = session.reciter_id === me.id;
  const canRecordRecitation =
    isReciter && (sessionFlow === 'teacher_marks' || session.state === 'draft');

  const [chaptersRes, aliasesRes] = await Promise.all([
    canRecordRecitation
      ? supabase.from('chapters').select('id, name_arabic').order('id')
      : Promise.resolve({ data: [] as Array<{ id: number; name_arabic: string }> }),
    editable
      ? supabase
          .from('person_aliases')
          .select('person_id, name')
          .eq('owner_id', me.id)
          .order('name')
      : Promise.resolve({ data: [] as Array<{ person_id: string; name: string }> }),
  ]);

  let contacts: SessionContactOption[] = [];
  const aliasRows = (aliasesRes.data ?? []) as Array<{ person_id: string; name: string }>;
  if (aliasRows.length > 0) {
    const personIds = aliasRows.map((a) => a.person_id);
    const { data: usersData } = await supabase
      .from('users')
      .select('id, user_code')
      .in('id', personIds);
    const codeById = new Map((usersData ?? []).map((u) => [u.id, u.user_code]));
    contacts = aliasRows.map((a) => ({
      personId: a.person_id,
      name: a.name,
      code: codeById.get(a.person_id) ?? '',
    }));
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gold-dark">{ar.mushaf.sessionTitle}</h1>
          {(session.range_start || session.range_end) && (
            <p className="mt-1 text-xs text-ink/60">
              {ar.sessions.rangeTitle}: {rangeLocation(session.range_start)} — {rangeLocation(session.range_end)}
            </p>
          )}
        </div>
        {editable && (
          <SendSessionButton
            sessionId={id}
            sessionFlow={sessionFlow}
            initialGeneralNotes={(session as { general_notes?: string | null }).general_notes ?? ''}
            contacts={contacts}
            activePeerReviewId={myPendingPeerReview?.id ?? null}
          />
        )}
      </header>
      {canRecordRecitation && (
        <SessionAudioRecorder
          sessionId={id}
          initialPage={session.start_page ?? 1}
          chapters={(chaptersRes.data ?? []) as Array<{ id: number; name_arabic: string }>}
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
