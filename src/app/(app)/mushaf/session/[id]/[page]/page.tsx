import { notFound } from 'next/navigation';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { loadMushafPage } from '@/lib/mushaf/load';
import { loadMarks, loadHistory } from '@/lib/mushaf/marks';
import { Bookmark } from '@/components/mushaf/bookmark';
import { buildPageModel } from '@/lib/mushaf/model';
import {
  MushafView,
  type VerseSegmentAudio,
  type WordCorrectionAudio,
} from '@/components/mushaf/mushaf-view';
import { isAcceptedViewer } from '@/lib/mushaf/viewer-access';

export default async function SessionMushafPage({
  params,
}: {
  params: Promise<{ id: string; page: string }>;
}) {
  const { id, page: raw } = await params;
  const page = Number(raw);
  if (!Number.isInteger(page) || page < 1 || page > 604) notFound();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const me = await getCurrentProfile();
  const supabase = await createClient();
  const { data: session } = await supabase
    .from('mushaf_sessions')
    .select('id, state, session_flow, listener_id, reciter_id, private_saved')
    .eq('id', id)
    .single();
  if (!session) notFound();

  const { data: peerReviews } = await supabase
    .from('session_peer_reviews')
    .select('id, requester_id, reviewer_id, status')
    .eq('session_id', id);

  const myPendingPeerReview = (peerReviews ?? []).find(
    (pr) => pr.reviewer_id === me.id && pr.status === 'pending',
  );
  const isPeerParticipant = (peerReviews ?? []).some(
    (pr) => pr.reviewer_id === me.id || pr.requester_id === me.id,
  );

  // participants open this view; an accepted viewer on the reciter's list or a peer reviewer may too
  const viewer =
    session.listener_id !== me.id &&
    session.reciter_id !== me.id &&
    !isPeerParticipant &&
    (await isAcceptedViewer(supabase, session.reciter_id, me.id));
  if (!viewer && !isPeerParticipant && session.listener_id !== me.id && session.reciter_id !== me.id) {
    notFound();
  }

  const loaded = await loadMushafPage(page);
  if (!loaded) notFound();

  const sessionFlow = (session.session_flow ?? 'teacher_marks') as 'teacher_marks' | 'reciter_review';
  // the primary listener can mark while draft/teacher_review, OR an active peer reviewer can mark while their review is pending
  const editable =
    (session.listener_id === me.id &&
      ((sessionFlow === 'teacher_marks' && session.state === 'draft') ||
        (sessionFlow === 'reciter_review' && session.state === 'teacher_review'))) ||
    !!myPendingPeerReview;

  const lines = buildPageModel(loaded.input);
  const primary = editable && session.listener_id===me.id;
  const [initialMarks, history] = await Promise.all([
    loadMarks({ kind:'session',sessionId:id,editable,reviewerId:me.id },loaded.locations),
    primary ? loadHistory(session.reciter_id,page,id).catch(() => null) : [],
  ]);

  // Load latest student recording and verse segments
  const { data: recording } = await supabase
    .from('session_audio_recordings')
    .select('id, storage_path')
    .eq('session_id', id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  let studentAudioUrl: string | null = null;
  let verseSegments: VerseSegmentAudio[] = [];
  if (recording) {
    const [signedAudio, segmentRows] = await Promise.all([
      supabase.storage.from('audio').createSignedUrl(recording.storage_path, 3600),
      supabase
        .from('session_verse_segments')
        .select('verse_key, start_ms, end_ms')
        .eq('recording_id', recording.id)
        .in('verse_key', loaded.input.verses.map(v=>v.verse_key)),
    ]);
    studentAudioUrl = signedAudio.data?.signedUrl ?? null;
    const pageVerseKeys = new Set(loaded.input.verses.map((v) => v.verse_key));
    verseSegments = (segmentRows.data ?? [])
      .filter((s) => pageVerseKeys.has(s.verse_key))
      .map((s) => ({
        verseKey: s.verse_key,
        startMs: s.start_ms,
        endMs: s.end_ms,
      }));
  }

  // Load teacher word corrections for words on this page
  const { data: correctionRows } = await supabase
    .from('session_word_corrections')
    .select('location, storage_path, gap_index, marker_id')
    .eq('session_id', id)
    .in('location', loaded.locations);

  const initialWordCorrections: WordCorrectionAudio[] = [];
  if (correctionRows && correctionRows.length > 0) {
    const paths = [...new Set(correctionRows.map(row => row.storage_path))];
    const { data } = await supabase.storage.from('audio').createSignedUrls(paths, 3600);
    // Match by path even when Storage omits an inaccessible object.
    const urls = new Map(data?.filter(item => !item.error).map(item => [item.path, item.signedUrl]));
    for (const row of correctionRows) {
      const audioUrl = urls.get(row.storage_path);
      if (audioUrl) initialWordCorrections.push({
        location: row.location, gapIndex: row.gap_index, markerId: row.marker_id, audioUrl,
      });
    }
  }

  return (
    <>
    {(editable || (session.state==='draft' && session.reciter_id===me.id)) &&
      <Bookmark page={page} session={id} owner={me.id}/>}
    <MushafView
      sessionSettings
      history={primary && history ? history : undefined}
      historyUnavailable={history === null}
      page={page}
      lines={lines}
      chapterNames={loaded.chapterNames}
      types={loaded.types}
      subtypes={loaded.subtypes}
      initialMarks={initialMarks}
      hrefBase={`/mushaf/session/${id}/`}
      sessionId={id}
      localStoreKey={`review:${me.id}:${id}`}
      canEdit={editable}
      studentAudioUrl={studentAudioUrl}
      verseSegments={verseSegments}
      initialWordCorrections={initialWordCorrections}
    />
    </>
  );
}
