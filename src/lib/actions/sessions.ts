'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import ar from '@/messages/ar.json';
import { createClient } from '@/lib/supabase/server';
import { userCodeSchema } from '@/lib/validation/auth';
import type { ActionState } from '@/types';

/** Starts a draft session for a reciter addressed by public code, then opens the marking view. */
export async function createSession(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.common.unexpected };

  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me) return { error: ar.common.unexpected };

  const personId = z.string().uuid().safeParse(formData.get('personId'));
  let reciterId: string | null = personId.success ? personId.data : null;
  if (!reciterId) {
    const parsed = userCodeSchema.safeParse(formData.get('code') ?? '');
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? ar.common.unexpected };
    const { data, error: lookupError } = await supabase.rpc('lookup_user_by_code', {
      p_code: parsed.data,
    });
    if (lookupError) return { error: ar.common.unexpected };
    reciterId = data as string | null;
  }
  if (!reciterId) return { error: ar.sessions.notFound };
  if (reciterId === me.id) return { error: ar.sessions.selfError };

  const name = z.string().trim().min(2).max(100).safeParse(formData.get('name') ?? '');
  if (name.success) {
    await supabase
      .from('person_aliases')
      .upsert(
        { owner_id: me.id, person_id: reciterId, name: name.data },
        { onConflict: 'owner_id,person_id' },
      );
  }

  let rangeStart: string | null = null;
  let rangeEnd: string | null = null;
  const startSurah = z.coerce.number().int().min(1).max(114).safeParse(formData.get('startSurah'));
  const startVerse = z.coerce.number().int().min(1).safeParse(formData.get('startVerse'));
  const endSurah = z.coerce.number().int().min(1).max(114).safeParse(formData.get('endSurah'));
  const endVerse = z.coerce.number().int().min(1).safeParse(formData.get('endVerse'));
  const allRangeFields = [startSurah, startVerse, endSurah, endVerse].every((field) => field.success);
  const noRangeFields = [formData.get('startSurah'), formData.get('startVerse'), formData.get('endSurah'), formData.get('endVerse')]
    .every((field) => field === null || String(field).trim() === '');

  if (!noRangeFields) {
    if (!allRangeFields) return { error: ar.sessions.rangeInvalid };
    const startKey = `${startSurah.data}:${startVerse.data}`;
    const endKey = `${endSurah.data}:${endVerse.data}`;
    const [startVerseRow, endVerseRow] = await Promise.all([
      supabase.from('quran_verses').select('verse_key').eq('verse_key', startKey).maybeSingle(),
      supabase.from('quran_verses').select('verse_key').eq('verse_key', endKey).maybeSingle(),
    ]);
    if (!startVerseRow.data || !endVerseRow.data) return { error: ar.sessions.rangeInvalid };

    const [startWords, endWords] = await Promise.all([
      supabase.from('quran_words').select('location').eq('verse_key', startKey).order('word_position').limit(1),
      supabase.from('quran_words').select('location').eq('verse_key', endKey).order('word_position', { ascending: false }).limit(1),
    ]);
    rangeStart = startWords.data?.[0]?.location ?? null;
    rangeEnd = endWords.data?.[0]?.location ?? null;
    if (!rangeStart || !rangeEnd) return { error: ar.sessions.rangeInvalid };

    const rangeStartParts = rangeStart.split(':').map(Number);
    const rangeEndParts = rangeEnd.split(':').map(Number);
    if (
      rangeStartParts[0] * 1000 + rangeStartParts[1] >
      rangeEndParts[0] * 1000 + rangeEndParts[1]
    ) return { error: ar.sessions.rangeInvalid };
  }

  const { data: session, error } = await supabase
    .from('mushaf_sessions')
    .insert({
      reciter_id: reciterId,
      listener_id: me.id,
      range_start: rangeStart,
      range_end: rangeEnd,
    })
    .select('id')
    .single();
  if (error || !session) return { error: ar.common.unexpected };

  redirect(`/mushaf/session/${session.id}/1`);
}

/** Starts a student-initiated recitation session (`reciter_review`), either direct to a teacher or to the public queue. */
export async function createReciterReviewSession(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.common.unexpected };

  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me) return { error: ar.common.unexpected };

  const pageParsed = z.coerce.number().int().min(1).max(604).safeParse(formData.get('page') ?? 1);
  const startPage = pageParsed.success ? pageParsed.data : 1;

  const deliveryModeRaw = String(formData.get('deliveryMode') ?? 'direct');
  const deliveryMode: 'direct' | 'public' = deliveryModeRaw === 'public' ? 'public' : 'direct';

  let listenerId: string | null = null;
  if (deliveryMode === 'direct') {
    const teacherIdParsed = z.string().uuid().safeParse(formData.get('teacherId'));
    if (teacherIdParsed.success) {
      listenerId = teacherIdParsed.data;
    } else {
      const codeParsed = userCodeSchema.safeParse(formData.get('teacherCode') ?? '');
      if (!codeParsed.success) {
        return { error: codeParsed.error.issues[0]?.message ?? ar.common.unexpected };
      }
      const { data: lookedUpId, error: lookupError } = await supabase.rpc('lookup_user_by_code', {
        p_code: codeParsed.data,
      });
      if (lookupError) return { error: ar.common.unexpected };
      listenerId = (lookedUpId as string | null) ?? null;
    }
    if (!listenerId) return { error: ar.sessions.notFound };
    if (listenerId === me.id) return { error: ar.sessions.selfError };

    const name = z.string().trim().min(2).max(100).safeParse(formData.get('name') ?? '');
    if (name.success) {
      await supabase
        .from('person_aliases')
        .upsert(
          { owner_id: me.id, person_id: listenerId, name: name.data },
          { onConflict: 'owner_id,person_id' },
        );
    }
  }

  const { data: session, error } = await supabase
    .from('mushaf_sessions')
    .insert({
      reciter_id: me.id,
      listener_id: listenerId,
      delivery_mode: deliveryMode,
      session_flow: 'reciter_review',
      start_page: startPage,
    })
    .select('id')
    .single();

  if (error || !session) {
    return { error: ar.sessions.teacherNotCertified };
  }

  redirect(`/mushaf/session/${session.id}/${startPage}`);
}

const localChangeSchema = z.object({
  id: z.string().uuid(),
  location: z.string().regex(/^\d{1,3}:\d{1,3}:\d{1,3}$/),
  removeIds: z.array(z.string().uuid()).max(20),
  insert: z.object({
    typeId: z.number().int().positive(),
    subtypeId: z.number().int().positive().nullable(),
    letterIndex: z.number().int().min(0).max(80).nullable(),
  }).nullable(),
  insertId: z.string().uuid().nullable(),
  createdAt: z.number().int().nonnegative(),
});

async function applyPendingMarkChanges(
  supabase: Awaited<ReturnType<typeof createClient>>,
  sessionId: string,
  rawChanges: FormDataEntryValue | null,
  expectedFlow?: 'teacher_marks' | 'reciter_review',
  expectedState?: 'draft' | 'teacher_review',
): Promise<{ error?: string }> {
  if (typeof rawChanges !== 'string' || !rawChanges.trim()) return {};
  let changes: z.infer<typeof localChangeSchema>[] = [];
  try {
    const parsedChanges = z.array(localChangeSchema).max(3000).safeParse(JSON.parse(rawChanges));
    if (!parsedChanges.success) return { error: ar.common.unexpected };
    changes = parsedChanges.data;
  } catch {
    return { error: ar.common.unexpected };
  }
  if (changes.length === 0) return {};

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.common.unexpected };
  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me) return { error: ar.common.unexpected };

  const { data: session } = await supabase
    .from('mushaf_sessions')
    .select('id, reciter_id, listener_id, state, session_flow')
    .eq('id', sessionId)
    .single();
  if (!session) {
    return { error: ar.common.unexpected };
  }

  const isPrimaryListener =
    session.listener_id === me.id &&
    (!expectedFlow || session.session_flow === expectedFlow) &&
    (!expectedState || session.state === expectedState);

  let isPendingPeerReviewer = false;
  if (!isPrimaryListener) {
    const { data: peerRow } = await supabase
      .from('session_peer_reviews')
      .select('id')
      .eq('session_id', sessionId)
      .eq('reviewer_id', me.id)
      .eq('status', 'pending')
      .limit(1)
      .maybeSingle();
    isPendingPeerReviewer = !!peerRow;
  }

  if (!isPrimaryListener && !isPendingPeerReviewer) {
    return { error: ar.common.unexpected };
  }

  const removedIds = new Set(changes.flatMap((change) => change.removeIds));
  const insertIdSet = new Set(changes.map((change) => change.insertId).filter((id): id is string => id !== null));
  const cancelledInsertIds = new Set([...removedIds].filter((id) => insertIdSet.has(id)));
  const dbRemoveIds = [...removedIds].filter((id) => !insertIdSet.has(id));
  if (dbRemoveIds.length > 0) {
    const { error: deleteError } = await supabase
      .from('mushaf_errors')
      .delete()
      .in('id', dbRemoveIds);
    if (deleteError) return { error: ar.common.unexpected };
  }

  const inserts = changes
    .filter((change) => change.insert !== null
      && (change.insertId === null || !cancelledInsertIds.has(change.insertId)))
    .map((change) => ({
      session_id: sessionId,
      reciter_id: session.reciter_id,
      marker_id: me.id,
      location: change.location,
      letter_indexes: change.insert!.letterIndex === null ? null : [change.insert!.letterIndex],
      error_type_id: change.insert!.typeId,
      subtype_id: change.insert!.subtypeId,
    }));
  if (inserts.length > 0) {
    const { error: insertError } = await supabase
      .from('mushaf_errors')
      .insert(inserts);
    if (insertError) return { error: ar.common.unexpected };
  }
  return {};
}

async function resolvePeerReviewerId(
  supabase: Awaited<ReturnType<typeof createClient>>,
  formData: FormData,
  meId: string,
): Promise<{ peerId: string | null; error?: string }> {
  const peerPersonId = z.string().uuid().safeParse(formData.get('peerPersonId'));
  if (peerPersonId.success) {
    if (peerPersonId.data === meId) return { peerId: null, error: ar.sessions.selfError };
    return { peerId: peerPersonId.data };
  }
  const codeParsed = userCodeSchema.safeParse(formData.get('peerCode') ?? '');
  if (!codeParsed.success) {
    return { peerId: null, error: codeParsed.error.issues[0]?.message ?? ar.common.unexpected };
  }
  const { data: lookedUpId, error: lookupError } = await supabase.rpc('lookup_user_by_code', {
    p_code: codeParsed.data,
  });
  if (lookupError || !lookedUpId) return { peerId: null, error: ar.sessions.notFound };
  if (lookedUpId === meId) return { peerId: null, error: ar.sessions.selfError };
  return { peerId: lookedUpId as string };
}

async function insertPeerReviewStep(
  supabase: Awaited<ReturnType<typeof createClient>>,
  sessionId: string,
  requesterId: string,
  reviewerId: string,
  notes: string | null,
): Promise<{ error?: string }> {
  const { data: latestStep } = await supabase
    .from('session_peer_reviews')
    .select('step_order')
    .eq('session_id', sessionId)
    .order('step_order', { ascending: false })
    .limit(1)
    .maybeSingle();
  const nextStep = (latestStep?.step_order ?? 0) + 1;

  const { error } = await supabase.from('session_peer_reviews').insert({
    session_id: sessionId,
    step_order: nextStep,
    requester_id: requesterId,
    reviewer_id: reviewerId,
    status: 'pending',
    notes,
  });
  if (error) return { error: ar.common.unexpected };
  return {};
}

/** Sends a draft session to its reciter (or to a peer teacher, or both). */
export async function sendSession(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = z.string().uuid().safeParse(formData.get('sessionId'));
  if (!parsed.success) return { error: ar.common.unexpected };

  const target = String(formData.get('finishTarget') ?? 'student'); // 'student' | 'peer' | 'both'
  const rawNotes = String(formData.get('generalNotes') ?? '').trim();
  const generalNotes = rawNotes.length > 0 ? rawNotes.slice(0, 4000) : null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.common.unexpected };
  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me) return { error: ar.common.unexpected };

  let peerId: string | null = null;
  if (target === 'peer' || target === 'both') {
    const resolved = await resolvePeerReviewerId(supabase, formData, me.id);
    if (resolved.error || !resolved.peerId) return { error: resolved.error ?? ar.sessions.notFound };
    peerId = resolved.peerId;
  }

  const applied = await applyPendingMarkChanges(
    supabase,
    parsed.data,
    formData.get('changes'),
    'teacher_marks',
    'draft',
  );
  if (applied.error) return applied;

  if (generalNotes !== null) {
    await supabase
      .from('mushaf_sessions')
      .update({ general_notes: generalNotes })
      .eq('id', parsed.data);
  }

  if (peerId) {
    const peerRes = await insertPeerReviewStep(supabase, parsed.data, me.id, peerId, generalNotes);
    if (peerRes.error) return peerRes;
  }

  if (target === 'peer') {
    revalidatePath('/sessions');
    revalidatePath(`/mushaf/session/${parsed.data}/review`);
    return { success: 'peer_sent' };
  }

  const { data, error } = await supabase.rpc('send_session', { p_session_id: parsed.data });
  if (error) {
    return { error: /no marks/i.test(error.message) ? ar.sessions.emptySession : ar.common.unexpected };
  }

  revalidatePath('/sessions');
  return { success: data === 'accepted' ? 'accepted' : 'pending' };
}

/** Returns a teacher-reviewed `reciter_review` session (with marks, notes, and optional peer escalation) to the student or peer teacher. */
export async function returnTeacherReview(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = z.string().uuid().safeParse(formData.get('sessionId'));
  if (!parsed.success) return { error: ar.common.unexpected };

  const target = String(formData.get('finishTarget') ?? 'student'); // 'student' | 'peer' | 'both'
  const rawNotes = String(formData.get('generalNotes') ?? '').trim();
  const generalNotes = rawNotes.length > 0 ? rawNotes.slice(0, 4000) : null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.common.unexpected };
  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me) return { error: ar.common.unexpected };

  let peerId: string | null = null;
  if (target === 'peer' || target === 'both') {
    const resolved = await resolvePeerReviewerId(supabase, formData, me.id);
    if (resolved.error || !resolved.peerId) return { error: resolved.error ?? ar.sessions.notFound };
    peerId = resolved.peerId;
  }

  const applied = await applyPendingMarkChanges(
    supabase,
    parsed.data,
    formData.get('changes'),
    'reciter_review',
    'teacher_review',
  );
  if (applied.error) return applied;

  if (generalNotes !== null) {
    await supabase
      .from('mushaf_sessions')
      .update({ general_notes: generalNotes })
      .eq('id', parsed.data);
  }

  if (peerId) {
    const peerRes = await insertPeerReviewStep(supabase, parsed.data, me.id, peerId, generalNotes);
    if (peerRes.error) return peerRes;
  }

  if (target === 'peer') {
    revalidatePath('/sessions');
    revalidatePath(`/mushaf/session/${parsed.data}/review`);
    return { success: 'peer_sent' };
  }

  const { error } = await supabase.rpc('return_session_to_reciter', { p_session_id: parsed.data });
  if (error) return { error: ar.common.unexpected };

  revalidatePath('/sessions');
  revalidatePath(`/mushaf/session/${parsed.data}/review`);
  return { success: 'returned' };
}

/**
 * Completes a peer review step: a reviewing teacher can approve ('approved'),
 * return with additional annotations/notes ('annotated_returned'), or escalate to another teacher ('escalated').
 */
export async function completePeerReview(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const sessionId = z.string().uuid().safeParse(formData.get('sessionId'));
  const peerReviewId = z.string().uuid().safeParse(formData.get('peerReviewId'));
  if (!sessionId.success || !peerReviewId.success) return { error: ar.common.unexpected };

  const decisionRaw = String(formData.get('decision') ?? 'approved');
  const decision: 'approved' | 'annotated_returned' | 'escalated' =
    decisionRaw === 'annotated_returned'
      ? 'annotated_returned'
      : decisionRaw === 'escalated'
        ? 'escalated'
        : 'approved';
  const rawNotes = String(formData.get('notes') ?? '').trim();
  const notes = rawNotes.length > 0 ? rawNotes.slice(0, 4000) : null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.common.unexpected };
  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me) return { error: ar.common.unexpected };

  let nextPeerId: string | null = null;
  if (decision === 'escalated') {
    const resolved = await resolvePeerReviewerId(supabase, formData, me.id);
    if (resolved.error || !resolved.peerId) return { error: resolved.error ?? ar.sessions.notFound };
    nextPeerId = resolved.peerId;
  }

  const applied = await applyPendingMarkChanges(
    supabase,
    sessionId.data,
    formData.get('changes'),
  );
  if (applied.error) return applied;

  const { error: updateErr } = await supabase
    .from('session_peer_reviews')
    .update({
      status: decision,
      notes,
      completed_at: new Date().toISOString(),
    })
    .eq('id', peerReviewId.data)
    .eq('reviewer_id', me.id);
  if (updateErr) return { error: ar.common.unexpected };

  if (decision === 'escalated' && nextPeerId) {
    const escRes = await insertPeerReviewStep(supabase, sessionId.data, me.id, nextPeerId, notes);
    if (escRes.error) return escRes;
  }

  revalidatePath('/sessions');
  revalidatePath(`/mushaf/session/${sessionId.data}/review`);
  return { success: decision === 'escalated' ? 'peer_sent' : 'peer_completed' };
}

/** Claims / begins teacher review on a `reciter_review` session and redirects to its start page. */
export async function startTeacherReview(formData: FormData): Promise<void> {
  const id = z.string().uuid().safeParse(formData.get('sessionId'));
  if (!id.success) redirect('/sessions?error=review');

  const supabase = await createClient();
  const { error } = await supabase.rpc('start_session_review', { p_session_id: id.data });
  if (error) {
    redirect('/sessions?error=not_eligible');
  }

  const { data: session } = await supabase
    .from('mushaf_sessions')
    .select('start_page')
    .eq('id', id.data)
    .single();
  const startPage = session?.start_page ?? 1;

  revalidatePath('/sessions');
  redirect(`/mushaf/session/${id.data}/${startPage}`);
}

export async function respondToSession(formData: FormData): Promise<void> {
  const id = z.string().uuid().safeParse(formData.get('sessionId'));
  if (!id.success) return;
  const accept = formData.get('accept') === 'true';

  const supabase = await createClient();
  await supabase.rpc('respond_to_session', { p_session_id: id.data, p_accept: accept });
  revalidatePath('/sessions');
}

type SegmentInput = { verseKey: string; startMs: number; endMs: number };

const segmentSchema = z.object({
  verseKey: z.string().regex(/^\d{1,3}:\d{1,3}$/),
  startMs: z.number().int().min(0),
  endMs: z.number().int().positive(),
}).refine((segment) => segment.endMs > segment.startMs);

/** Uploads a student recording and its verse timestamps, and optionally submits a `reciter_review` session to the teacher. */
export async function uploadSessionRecording(formData: FormData): Promise<ActionState & { submitted?: boolean }> {
  const sessionId = z.string().uuid().safeParse(formData.get('sessionId'));
  const durationSeconds = z.coerce.number().int().min(1).max(1200).safeParse(formData.get('durationSeconds'));
  const audio = formData.get('audio');
  const submitAfter = formData.get('submitToTeacher') === 'true';
  if (!sessionId.success || !durationSeconds.success || !(audio instanceof File) || audio.size === 0) {
    return { error: ar.sessions.audio.invalid };
  }
  if (audio.size > 50 * 1024 * 1024) return { error: ar.sessions.audio.tooLarge };

  let segments: SegmentInput[] = [];
  const rawSegments = formData.get('segments');
  if (typeof rawSegments === 'string' && rawSegments.trim()) {
    try {
      const parsedSegments = z.array(segmentSchema).max(300).safeParse(JSON.parse(rawSegments));
      if (!parsedSegments.success) return { error: ar.sessions.audio.invalidSegments };
      segments = parsedSegments.data;
    } catch {
      return { error: ar.sessions.audio.invalidSegments };
    }
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.sessions.audio.saveFailed };

  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me) return { error: ar.sessions.audio.saveFailed };

  const { data: session } = await supabase
    .from('mushaf_sessions')
    .select('id, reciter_id, state, session_flow, start_page')
    .eq('id', sessionId.data)
    .single();
  if (!session || session.reciter_id !== me.id) return { error: ar.sessions.audio.reciterOnly };

  const allowedTypes = ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/ogg', 'audio/webm'];
  const cleanType = audio.type.split(';')[0]?.trim() || 'audio/wav';
  if (!allowedTypes.includes(cleanType)) return { error: ar.sessions.audio.invalid };

  const extension = cleanType === 'audio/mpeg'
    ? 'mp3'
    : cleanType === 'audio/wav'
      ? 'wav'
      : cleanType === 'audio/ogg'
        ? 'ogg'
        : cleanType === 'audio/mp4' || cleanType === 'audio/x-m4a'
          ? 'm4a'
          : 'webm';
  const recordingId = crypto.randomUUID();
  const storagePath = `${user.id}/session-audio/${sessionId.data}/${recordingId}.${extension}`;
  const { error: uploadError } = await supabase.storage.from('audio').upload(storagePath, audio, {
    contentType: cleanType,
    upsert: false,
  });
  if (uploadError) return { error: ar.sessions.audio.saveFailed };

  const { data: recording, error: recordingError } = await supabase
    .from('session_audio_recordings')
    .insert({
      id: recordingId,
      session_id: sessionId.data,
      reciter_id: me.id,
      storage_path: storagePath,
      media_type: cleanType,
      duration_seconds: durationSeconds.data,
    })
    .select('id')
    .single();
  if (recordingError || !recording) {
    await supabase.storage.from('audio').remove([storagePath]);
    return { error: ar.sessions.audio.saveFailed };
  }

  if (segments.length > 0) {
    const { error: segmentsError } = await supabase.from('session_verse_segments').insert(
      segments.map((segment) => ({
        recording_id: recording.id,
        verse_key: segment.verseKey,
        start_ms: segment.startMs,
        end_ms: segment.endMs,
      })),
    );
    if (segmentsError) {
      await supabase.from('session_audio_recordings').delete().eq('id', recording.id);
      await supabase.storage.from('audio').remove([storagePath]);
      return { error: ar.sessions.audio.invalidSegments };
    }

    // Automatically link the session range_start, range_end, and detected start_page to the first and last detected verse
    if (session.session_flow === 'reciter_review' && session.state === 'draft') {
      const firstVerseKey = segments[0].verseKey;
      const lastVerseKey = segments[segments.length - 1].verseKey;
      const [startWords, endWords] = await Promise.all([
        supabase
          .from('quran_words')
          .select('location, page')
          .eq('verse_key', firstVerseKey)
          .order('word_position')
          .limit(1),
        supabase
          .from('quran_words')
          .select('location')
          .eq('verse_key', lastVerseKey)
          .order('word_position', { ascending: false })
          .limit(1),
      ]);
      const rangeStart = startWords.data?.[0]?.location ?? null;
      const detectedPage = startWords.data?.[0]?.page ?? null;
      const rangeEnd = endWords.data?.[0]?.location ?? null;
      if (rangeStart && rangeEnd) {
        await supabase
          .from('mushaf_sessions')
          .update({
            range_start: rangeStart,
            range_end: rangeEnd,
            ...(detectedPage && detectedPage >= 1 && detectedPage <= 604
              ? { start_page: detectedPage }
              : {}),
          })
          .eq('id', sessionId.data);
      }
    }
  }

  let submitted = false;
  if (submitAfter && session.session_flow === 'reciter_review' && session.state === 'draft') {
    const { error: submitError } = await supabase.rpc('submit_recitation_session', {
      p_session_id: sessionId.data,
    });
    if (submitError) {
      return { error: ar.common.unexpected };
    }
    submitted = true;
  }

  revalidatePath('/sessions');
  revalidatePath(`/mushaf/session/${sessionId.data}/${session.start_page ?? 1}`);
  revalidatePath(`/mushaf/session/${sessionId.data}/review`);
  return { submitted };
}

export type WordCorrectionInfo = {
  id: string;
  location: string;
  audioUrl: string;
  durationSeconds: number;
};

/** Push-to-Talk: uploads a short teacher voice recording linked to a specific highlighted word (`location`). */
export async function uploadWordCorrection(
  formData: FormData,
): Promise<{ error?: string; correction?: WordCorrectionInfo }> {
  const sessionId = z.string().uuid().safeParse(formData.get('sessionId'));
  const location = z.string().regex(/^\d{1,3}:\d{1,3}:\d{1,3}$/).safeParse(formData.get('location'));
  const durationRaw = Number(formData.get('durationSeconds') ?? 1);
  const durationSeconds = Math.min(60, Math.max(1, Math.round(durationRaw || 1)));
  const audio = formData.get('audio');

  if (!sessionId.success || !location.success || !(audio instanceof File) || audio.size === 0) {
    return { error: ar.sessions.audio.invalid };
  }
  if (location.data.startsWith('1:1:')) {
    return { error: ar.mushaf.bismillahBlocked };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.sessions.audio.saveFailed };

  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me) return { error: ar.sessions.audio.saveFailed };

  const { data: session } = await supabase
    .from('mushaf_sessions')
    .select('id, reciter_id, listener_id, state, session_flow, start_page')
    .eq('id', sessionId.data)
    .single();
  let editableReview =
    !!session &&
    session.listener_id === me.id &&
    ((session.session_flow === 'reciter_review' && session.state === 'teacher_review') ||
      (session.session_flow === 'teacher_marks' && session.state === 'draft'));

  if (session && !editableReview) {
    const { data: peerRow } = await supabase
      .from('session_peer_reviews')
      .select('id')
      .eq('session_id', sessionId.data)
      .eq('reviewer_id', me.id)
      .eq('status', 'pending')
      .limit(1)
      .maybeSingle();
    editableReview = !!peerRow;
  }

  if (!session || !editableReview) {
    return { error: ar.mushaf.sessionReadonly };
  }

  const allowedTypes = ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/ogg', 'audio/webm'];
  const cleanType = audio.type.split(';')[0]?.trim() || 'audio/webm';
  if (!allowedTypes.includes(cleanType)) return { error: ar.sessions.audio.invalid };

  const extension = cleanType === 'audio/mpeg'
    ? 'mp3'
    : cleanType === 'audio/wav'
      ? 'wav'
      : cleanType === 'audio/ogg'
        ? 'ogg'
        : cleanType === 'audio/mp4' || cleanType === 'audio/x-m4a'
          ? 'm4a'
          : 'webm';

  // Remove any previous correction on this word in this session so the latest PTT replaces it cleanly
  const { data: existing } = await supabase
    .from('session_word_corrections')
    .select('id, storage_path')
    .eq('session_id', sessionId.data)
    .eq('location', location.data);
  if (existing && existing.length > 0) {
    await supabase
      .from('session_word_corrections')
      .delete()
      .in('id', existing.map((row) => row.id));
    await supabase.storage
      .from('audio')
      .remove(existing.map((row) => row.storage_path));
  }

  const correctionId = crypto.randomUUID();
  const storagePath = `${user.id}/session-corrections/${sessionId.data}/${correctionId}.${extension}`;
  const { error: uploadError } = await supabase.storage.from('audio').upload(storagePath, audio, {
    contentType: cleanType,
    upsert: false,
  });
  if (uploadError) return { error: ar.sessions.audio.saveFailed };

  const { data: inserted, error: insertError } = await supabase
    .from('session_word_corrections')
    .insert({
      id: correctionId,
      session_id: sessionId.data,
      reciter_id: session.reciter_id,
      marker_id: me.id,
      location: location.data,
      storage_path: storagePath,
      media_type: cleanType,
      duration_seconds: durationSeconds,
    })
    .select('id, location, duration_seconds')
    .single();

  if (insertError || !inserted) {
    await supabase.storage.from('audio').remove([storagePath]);
    return { error: ar.sessions.audio.saveFailed };
  }

  const signed = await supabase.storage.from('audio').createSignedUrl(storagePath, 3600);
  revalidatePath(`/mushaf/session/${sessionId.data}/${session.start_page ?? 1}`);
  revalidatePath(`/mushaf/session/${sessionId.data}/review`);

  return {
    correction: {
      id: inserted.id,
      location: inserted.location,
      audioUrl: signed.data?.signedUrl ?? '',
      durationSeconds: inserted.duration_seconds,
    },
  };
}

/**
 * One-click flow from the Mushaf page: creates a draft `reciter_review` session, uploads the
 * student's recorded audio & auto-detected verse segments, updates `start_page` to the detected page,
 * and submits the session to the chosen teacher (or the general public queue).
 */
export async function createAndSubmitQuickRecitationSession(
  formData: FormData,
): Promise<ActionState & { sessionId?: string; detectedPage?: number }> {
  const durationSeconds = z.coerce.number().int().min(1).max(1200).safeParse(formData.get('durationSeconds'));
  const detectedPageParsed = z.coerce.number().int().min(1).max(604).safeParse(formData.get('detectedPage') ?? 582);
  const startPage = detectedPageParsed.success ? detectedPageParsed.data : 582;
  const deliveryModeRaw = String(formData.get('deliveryMode') ?? 'public');
  const deliveryMode: 'direct' | 'public' = deliveryModeRaw === 'direct' ? 'direct' : 'public';
  const audio = formData.get('audio');

  if (!durationSeconds.success || !(audio instanceof File) || audio.size === 0) {
    return { error: ar.sessions.audio.invalid };
  }
  if (audio.size > 50 * 1024 * 1024) return { error: ar.sessions.audio.tooLarge };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.sessions.audio.saveFailed };

  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me) return { error: ar.sessions.audio.saveFailed };

  let listenerId: string | null = null;
  if (deliveryMode === 'direct') {
    const teacherIdParsed = z.string().uuid().safeParse(formData.get('teacherId'));
    if (teacherIdParsed.success) {
      listenerId = teacherIdParsed.data;
    } else {
      const codeParsed = userCodeSchema.safeParse(formData.get('teacherCode') ?? '');
      if (!codeParsed.success) {
        return { error: codeParsed.error.issues[0]?.message ?? ar.common.unexpected };
      }
      const { data: lookedUpId, error: lookupError } = await supabase.rpc('lookup_user_by_code', {
        p_code: codeParsed.data,
      });
      if (lookupError) return { error: ar.common.unexpected };
      listenerId = (lookedUpId as string | null) ?? null;
    }
    if (!listenerId) return { error: ar.sessions.notFound };
    if (listenerId === me.id) return { error: ar.sessions.selfError };
  }

  const { data: session, error: sessionError } = await supabase
    .from('mushaf_sessions')
    .insert({
      reciter_id: me.id,
      listener_id: listenerId,
      delivery_mode: deliveryMode,
      session_flow: 'reciter_review',
      start_page: startPage,
    })
    .select('id')
    .single();

  if (sessionError || !session) {
    return { error: ar.sessions.teacherNotCertified };
  }

  const uploadForm = new FormData();
  uploadForm.set('sessionId', session.id);
  uploadForm.set('durationSeconds', String(durationSeconds.data));
  uploadForm.set('segments', String(formData.get('segments') ?? '[]'));
  uploadForm.set('submitToTeacher', 'true');
  uploadForm.set('audio', audio);

  const uploadRes = await uploadSessionRecording(uploadForm);
  if (uploadRes.error) {
    return { error: uploadRes.error };
  }

  return {
    success: ar.sessions.audio.sentToTeacher,
    sessionId: session.id,
    detectedPage: startPage,
  };
}
