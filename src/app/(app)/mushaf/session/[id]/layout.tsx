import { CorrectionLayout } from '@/components/mushaf/correction-layout';
import {SessionInfo} from '../../../sessions/session-words';
import {SeenResult} from '@/components/session-counts';
import { notFound } from 'next/navigation';
import ar from '@/messages/ar.json';
import { AppTopBar } from '@/components/app-shell';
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
    .select(
      'id, state, session_flow, listener_id, reciter_id, range_start, range_end, start_page, private_saved, general_notes, title, feedback_at, sent_at, responded_at, range_source, selected_recording',
    )
    .eq('id', id)
    .single();
  if (!session) notFound();

  const { data: peerReviews } = await supabase
    .from('session_peer_reviews')
    .select('id, requester_id, reviewer_id, status, completed_at')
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
    isReciter && !session.private_saved && sessionFlow === 'reciter_review' && session.state === 'draft';

  const [chaptersRes, aliasesRes, draftRes, segmentsRes, marksRes, consent] = await Promise.all([
    canRecordRecitation || isPrimaryEditable
      ? supabase.from('chapters').select('id, name_arabic').order('id')
      : Promise.resolve({ data: [] as Array<{ id: number; name_arabic: string }> }),
    editable || isReciter
      ? supabase.from('person_aliases').select('person_id, name').eq('owner_id', me.id).order('name')
      : Promise.resolve({ data: [] as Array<{ person_id: string; name: string }> }),
    supabase.from('session_positions').select('settings,revision').eq('owner_id',me.id).eq('session_id',id).maybeSingle(),
    session.selected_recording ? supabase.from('session_verse_segments').select('verse_key')
      .eq('recording_id',session.selected_recording).order('start_ms') : {data:[]},
    isPrimaryEditable ? supabase.from('mushaf_errors').select('location').eq('session_id',id).eq('marker_id',me.id) : {data:[]},
    isPrimaryEditable ? supabase.from('viewer_list').select('can_escalate')
      .eq('owner_id',session.reciter_id).eq('viewer_id',me.id).eq('state','accepted').maybeSingle() : {data:null},
  ]);

  let contacts: SessionContactOption[] = [];
  const aliasRows = (aliasesRes.data ?? []) as Array<{ person_id: string; name: string }>;
  if (aliasRows.length > 0) {
    const personIds = aliasRows.map((a) => a.person_id);
    const { data: usersData } = await supabase.from('users').select('id, user_code').in('id', personIds);
    const codeById = new Map((usersData ?? []).map((u) => [u.id, u.user_code]));
    contacts = aliasRows.map((a) => ({
      personId: a.person_id,
      name: a.name,
      code: codeById.get(a.person_id) ?? '',
    }));
  }

  const partnerId = isReciter ? session.listener_id : session.reciter_id;
  const partner = contacts.find((c) => c.personId === partnerId);
  const live = isPrimaryEditable && sessionFlow === 'teacher_marks';
  const other = (editable || isReciter) && partnerId && !partner
    ? (await supabase.from('users').select('user_code').eq('id', partnerId).maybeSingle()).data
    : null;
  const ctx = isPrimaryEditable || canRecordRecitation ? {
    canEscalate:consent.data?.can_escalate===true,student:canRecordRecitation,reply:isPrimaryEditable && sessionFlow==='reciter_review',
    partner:partner?.personId,
    names:Object.fromEntries((chaptersRes.data??[]).map(c=>[c.id,c.name_arabic])),
    initial:draftRes.data?.settings ?? {
      title:session.title??'',notes:isPrimaryEditable && sessionFlow==='reciter_review'?'':session.general_notes??'',
      manual:!!session.range_start && !!session.range_end && (!session.range_source || session.range_source==='manual'),
      from:session.range_start?.split(':').slice(0,2).join(':')??'78:1',
      to:session.range_end?.split(':').slice(0,2).join(':')??'78:1',pages:[],
    },
    revision:Number(draftRes.data?.revision??0),
    recording:(segmentsRes.data??[]).map(r=>r.verse_key),
    base:(marksRes.data??[]).map(r=>r.location),
  }:undefined;
  const partnerName = (editable || isReciter) && partnerId
    ? partner?.name ?? other?.user_code ?? ar.sessions.draftLabel
    : '';
  const guided=isReciter && ['accepted','returned'].includes(session.state);
  const until=guided
    ? [session.feedback_at,session.responded_at,session.sent_at].filter(Boolean).sort().at(-1)
    : peerReviews?.filter(r=>r.requester_id===me.id && r.completed_at).map(r=>r.completed_at).sort().at(-1);
  return (
    <div className="session-reader">
      {!(editable || canRecordRecitation) &&
        <SessionInfo id={id} title={session.title} notes={session.general_notes}/>}
      {until && <SeenResult session={id} until={until}/>}
      <CorrectionLayout partner={partnerName} header={<AppTopBar reader>
        {partnerName && <span className="max-w-[35%] truncate">{partnerName}</span>}
      </AppTopBar>} action={
        (editable || canRecordRecitation) && (
          <SendSessionButton key={id} ctx={ctx}
            studentId={live ? session.reciter_id : undefined}
            sessionId={id}
            owner={me.id}
            initialGeneralNotes={(session as { general_notes?: string | null }).general_notes ?? ''}
            contacts={contacts.filter(
              (c) => c.personId !== session.reciter_id && c.personId !== session.listener_id,
            )}
            activePeerReviewId={myPendingPeerReview?.id ?? null}
          />
        )
      }>
      {canRecordRecitation && (
        <SessionAudioRecorder
          settingsPanel
          key={id}
          owner={me.id}
          sessionId={id}
          initialPage={session.start_page ?? 1}
          chapters={(chaptersRes.data ?? []) as Array<{ id: number; name_arabic: string }>}
          canSubmitToTeacher={sessionFlow === 'reciter_review' && session.state === 'draft'}
        />
      )}
      {children}
      </CorrectionLayout>
    </div>
  );
}
