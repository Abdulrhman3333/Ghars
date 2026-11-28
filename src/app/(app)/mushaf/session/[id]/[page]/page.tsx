import { notFound } from 'next/navigation';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { loadMushafPage } from '@/lib/mushaf/load';
import { loadMarks } from '@/lib/mushaf/marks';
import { buildPageModel } from '@/lib/mushaf/model';
import { MushafView, type VerseSegmentAudio, type WordCorrectionAudio } from '@/components/mushaf/mushaf-view';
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
    .select('id, state, session_flow, listener_id, reciter_id')
    .eq('id', id)
    .single();
  if (!session) notFound();
  // participants open this view; an accepted viewer on the reciter's list may too (read-only)
  const viewer =
    session.listener_id !== me.id &&
    session.reciter_id !== me.id &&
    (await isAcceptedViewer(supabase, session.reciter_id, me.id));
  if (!viewer && session.listener_id !== me.id && session.reciter_id !== me.id) notFound();

  const loaded = await loadMushafPage(page);
  if (!loaded) notFound();

  const sessionFlow = (session.session_flow ?? 'teacher_marks') as 'teacher_marks' | 'reciter_review';
  // only the listener can mark, while a teacher_marks session is draft OR while a reciter_review session is in teacher_review
  const editable =
    session.listener_id === me.id &&
    ((sessionFlow === 'teacher_marks' && session.state === 'draft') ||
      (sessionFlow === 'reciter_review' && session.state === 'teacher_review'));

  const lines = buildPageModel(loaded.input);
  const initialMarks = await loadMarks(
    { kind: 'session', sessionId: id, editable },
    loaded.locations,
  );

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
        .eq('recording_id', recording.id),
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
    .select('location, storage_path')
    .eq('session_id', id)
    .in('location', loaded.locations);

  const initialWordCorrections: WordCorrectionAudio[] = [];
  if (correctionRows && correctionRows.length > 0) {
    const signedList = await Promise.all(
      correctionRows.map(async (row) => {
        const res = await supabase.storage.from('audio').createSignedUrl(row.storage_path, 3600);
        return {
          location: row.location,
          audioUrl: res.data?.signedUrl ?? '',
        };
      }),
    );
    for (const item of signedList) {
      if (item.audioUrl) initialWordCorrections.push(item);
    }
  }

  return (
    <MushafView
      page={page}
      lines={lines}
      chapterNames={loaded.chapterNames}
      types={loaded.types}
      subtypes={loaded.subtypes}
      initialMarks={initialMarks}
      hrefBase={`/mushaf/session/${id}/`}
      sessionId={id}
      canEdit={editable}
      studentAudioUrl={studentAudioUrl}
      verseSegments={verseSegments}
      initialWordCorrections={initialWordCorrections}
    />
  );
}
