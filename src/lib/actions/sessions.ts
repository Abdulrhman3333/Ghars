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

/** Sends a draft session to its reciter (or auto-accepts it when the reciter trusts the listener). */
export async function sendSession(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = z.string().uuid().safeParse(formData.get('sessionId'));
  if (!parsed.success) return { error: ar.common.unexpected };

  const supabase = await createClient();
  const rawChanges = formData.get('changes');
  if (typeof rawChanges === 'string' && rawChanges.trim()) {
    const changeSchema = z.object({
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
    let changes: z.infer<typeof changeSchema>[] = [];
    try {
      const parsedChanges = z.array(changeSchema).max(3000).safeParse(JSON.parse(rawChanges));
      if (!parsedChanges.success) return { error: ar.common.unexpected };
      changes = parsedChanges.data;
    } catch {
      return { error: ar.common.unexpected };
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { error: ar.common.unexpected };
    const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
    if (!me) return { error: ar.common.unexpected };

    const { data: session } = await supabase
      .from('mushaf_sessions')
      .select('id, reciter_id, listener_id, state')
      .eq('id', parsed.data)
      .single();
    if (!session
      || session.listener_id !== me.id
      || session.state !== 'draft') {
      return { error: ar.common.unexpected };
    }

    const removedIds = new Set(changes.flatMap((change) => change.removeIds));
    const removeIds = [...removedIds];
    const insertIdSet = new Set(changes.map((change) => change.insertId).filter((id): id is string => id !== null));
    const cancelledInsertIds = new Set([...removedIds].filter((id) => insertIdSet.has(id)));
    if (removeIds.length > 0) {
      const { error: deleteError } = await supabase
        .from('mushaf_errors')
        .delete()
        .in('id', removeIds);
      if (deleteError) return { error: ar.common.unexpected };
    }

    const inserts = changes
      .filter((change) => change.insert !== null
        && (change.insertId === null || !cancelledInsertIds.has(change.insertId)))
      .map((change) => ({
        session_id: parsed.data,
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
  }

  const { data, error } = await supabase.rpc('send_session', { p_session_id: parsed.data });
  if (error) {
    return { error: /no marks/i.test(error.message) ? ar.sessions.emptySession : ar.common.unexpected };
  }

  revalidatePath('/sessions');
  return { success: data === 'accepted' ? 'accepted' : 'pending' };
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

/** Uploads a 1–20 minute student recording and its verse timestamps. */
export async function uploadSessionRecording(formData: FormData): Promise<ActionState> {
  const sessionId = z.string().uuid().safeParse(formData.get('sessionId'));
  const durationSeconds = z.coerce.number().int().min(60).max(1200).safeParse(formData.get('durationSeconds'));
  const audio = formData.get('audio');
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
    .select('id, reciter_id')
    .eq('id', sessionId.data)
    .single();
  if (!session || session.reciter_id !== me.id) return { error: ar.sessions.audio.reciterOnly };

  const allowedTypes = ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/ogg', 'audio/webm'];
  if (!allowedTypes.includes(audio.type)) return { error: ar.sessions.audio.invalid };

  const extension = audio.type === 'audio/mpeg'
    ? 'mp3'
    : audio.type === 'audio/wav'
      ? 'wav'
      : audio.type === 'audio/ogg'
        ? 'ogg'
        : audio.type === 'audio/mp4' || audio.type === 'audio/x-m4a'
          ? 'm4a'
          : 'webm';
  const recordingId = crypto.randomUUID();
  const storagePath = `${user.id}/session-audio/${sessionId.data}/${recordingId}.${extension}`;
  const { error: uploadError } = await supabase.storage.from('audio').upload(storagePath, audio, {
    contentType: audio.type,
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
      media_type: audio.type,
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
  }

  revalidatePath(`/mushaf/session/${sessionId.data}/1`);
  revalidatePath(`/mushaf/session/${sessionId.data}/review`);
  return {};
}
