'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import ar from '@/messages/ar.json';
import { DEFAULT_MUSHAF_PAGE } from '@/lib/config';
import { recordingFormat } from '@/lib/mushaf/audio-format';
import { createClient } from '@/lib/supabase/server';
import { userCodeSchema } from '@/lib/validation/auth';
import type { ActionState } from '@/types';

const recordingDuration = z.coerce.number().int().min(1).max(1200);
const maxRecordingBytes = 50 * 1024 * 1024;

const segmentSchema = z
  .object({
    verseKey: z.string().regex(/^\d{1,3}:\d{1,3}$/),
    startMs: z.number().int().min(0),
    endMs: z.number().int().positive(),
    imitation: z.object({
      reader: z.enum(['husary', 'minshawy']),
      listened: z.boolean(),
    }).optional(),
  })
  .refine((segment) => segment.endMs > segment.startMs);
const segmentsSchema = z.array(segmentSchema).max(300);

/** Uploads a student recording and its verse timestamps, and optionally submits a `reciter_review` session to the teacher. */
export async function uploadSessionRecording(
  formData: FormData,
): Promise<ActionState & { submitted?: boolean }> {
  const sessionId = z.string().uuid().safeParse(formData.get('sessionId'));
  const durationSeconds = recordingDuration.safeParse(formData.get('durationSeconds'));
  const audio = formData.get('audio');
  const submitAfter = formData.get('submitToTeacher') === 'true';
  if (!sessionId.success || !durationSeconds.success || !(audio instanceof File) || audio.size === 0) {
    return { error: ar.sessions.audio.invalid };
  }
  if (audio.size > maxRecordingBytes) return { error: ar.sessions.audio.tooLarge };

  let segments: z.infer<typeof segmentsSchema> = [];
  const rawSegments = formData.get('segments');
  if (typeof rawSegments === 'string' && rawSegments.trim()) {
    try {
      const parsedSegments = segmentsSchema.safeParse(JSON.parse(rawSegments));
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
    .select('id, reciter_id, state, session_flow, start_page, selected_recording')
    .eq('id', sessionId.data)
    .single();
  if (!session || session.reciter_id !== me.id) return { error: ar.sessions.audio.reciterOnly };

  const format = recordingFormat(audio.type, 'audio/wav');
  if (!format) return { error: ar.sessions.audio.invalid };
  const { mimeType: cleanType, extension } = format;
  const recordingId = z.string().uuid().catch(() => crypto.randomUUID()).parse(formData.get('uploadId'));
  const { data: prior } = await supabase.from('session_audio_recordings').select('id')
    .eq('id', recordingId).eq('session_id', session.id).maybeSingle();
  if (prior && session.selected_recording !== recordingId) return { error: ar.sessions.audio.saveFailed };
  if (session.session_flow !== 'reciter_review' || session.state !== 'draft') {
    if (prior && submitAfter && session.session_flow === 'reciter_review') return { submitted: true };
    return { error: ar.sessions.audio.saveFailed };
  }
  const storagePath = `${user.id}/session-audio/${sessionId.data}/${recordingId}.${extension}`;
  if (!prior) {
    const { error: uploadError } = await supabase.storage.from('audio').upload(storagePath, audio, {
      contentType: cleanType,
      upsert: false,
    });
    if (uploadError && !['409', 'Duplicate'].includes(String((uploadError as { statusCode?: string }).statusCode))) {
      return { error: ar.sessions.audio.saveFailed };
    }
    const { error: attachError } = await supabase.rpc('attach_recitation', {
      p_session: session.id,
      p_id: recordingId,
      p_path: storagePath,
      p_mime: cleanType,
      p_seconds: durationSeconds.data,
      p_segments: segments,
    });
    if (attachError) return { error: ar.sessions.audio.saveFailed };
  }

  if (segments.length > 0) {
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
            range_source:'recording',
            range_start: rangeStart,
            range_end: rangeEnd,
            ...(detectedPage && detectedPage >= 1 && detectedPage <= 604
              ? { start_page: detectedPage }
              : {}),
          })
          .eq('id', sessionId.data);
      }
    }
  } else if (!prior && formData.get('privateSave') !== 'true') {
    // If the user clicked "Instant Send" before the ~1.5s preview completed, trigger Modal GPU asynchronously in the background
    const modalWorkerUrl = process.env.MODAL_WORKER_URL?.trim();
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (modalWorkerUrl && supabaseUrl && serviceRoleKey) {
      const fallbackPage = session.start_page ?? DEFAULT_MUSHAF_PAGE;
      const rawPages = String(formData.get('pages') ?? fallbackPage);
      const pages = rawPages
        .split(',')
        .map((p) => Number(p.trim()))
        .filter((p) => Number.isInteger(p) && p >= 1 && p <= 604);
      const signed = await supabase.storage.from('audio').createSignedUrl(storagePath, 3600);
      if (signed.data?.signedUrl) {
        void fetch(modalWorkerUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            async: true,
            recording_id: recordingId,
            session_id: sessionId.data,
            audio_url: signed.data.signedUrl,
            pages: pages.length > 0 ? pages : [fallbackPage],
            supabase_url: supabaseUrl,
            supabase_service_key: serviceRoleKey,
          }),
        }).catch(() => undefined);
      }
    }
  }

  let submitted = false;
  if (submitAfter && session.session_flow === 'reciter_review' && session.state === 'draft') {
    const settings=formData.get('settings');
    const { error: submitError } = settings
      ? await supabase.rpc('deliver_session',{p_session:session.id,p_settings:JSON.parse(String(settings)),p_recording:recordingId})
      : await supabase.rpc('submit_recitation_session', {
      p_session_id: sessionId.data,
    });
    if (submitError) {
      return { error: ar.common.unexpected };
    }
    submitted = true;
  }

  revalidatePath('/sessions');
  revalidatePath(`/mushaf/session/${sessionId.data}/${session.start_page ?? 1}`);
  return { submitted };
}

export async function removeRecitationTake(session:string,id:string):Promise<ActionState>{
  const db=await createClient();
  const {data:me}=await db.rpc('current_profile_id');
  if(!me)return {error:ar.sessions.audio.reciterOnly};
  const {data:row}=await db.from('mushaf_sessions').select('state,session_flow')
    .eq('id',session).eq('reciter_id',me).maybeSingle();
  if(row?.state!=='draft'||row.session_flow!=='reciter_review')return {error:ar.mushaf.sessionReadonly};
  const {data,error}=await db.from('session_audio_recordings').delete()
    .eq('id',id).eq('session_id',session).eq('reciter_id',me).select('storage_path');
  if(error)return {error:ar.sessions.audio.saveFailed};
  if(data?.length)await db.storage.from('audio').remove(data.map(r=>r.storage_path));
  revalidatePath('/mushaf/session/'+session,'layout');
  return {success:ar.people.saved};
}

/**
 * One-click flow from the Mushaf page: creates a draft `reciter_review` session, uploads the
 * student's recorded audio & auto-detected verse segments, updates `start_page` to the detected page,
 * and submits the session to the chosen teacher (or the general public queue).
 */
export async function createAndSubmitQuickRecitationSession(
  formData: FormData,
): Promise<ActionState & { teacherId?: string; sessionId?: string; detectedPage?: number }> {
  const durationSeconds = recordingDuration.safeParse(formData.get('durationSeconds'));
  const detectedPageParsed = z.coerce
    .number()
    .int()
    .min(1)
    .max(604)
    .safeParse(formData.get('detectedPage') ?? DEFAULT_MUSHAF_PAGE);
  const startPage = detectedPageParsed.success ? detectedPageParsed.data : DEFAULT_MUSHAF_PAGE;
  const deliveryModeRaw = String(formData.get('deliveryMode') ?? 'public');
  const deliveryMode: 'direct' | 'public' = deliveryModeRaw === 'direct' ? 'direct' : 'public';
  const audio = formData.get('audio');

  if (!durationSeconds.success || !(audio instanceof File) || audio.size === 0) {
    return { error: ar.sessions.audio.invalid };
  }
  if (audio.size > maxRecordingBytes) return { error: ar.sessions.audio.tooLarge };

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

  const request=z.string().uuid().safeParse(formData.get('requestId')??crypto.randomUUID());
  if(!request.success)return {error:ar.sessions.audio.invalid};
  const { data: session, error: sessionError } = await supabase
    .from('mushaf_sessions')
    .insert({
      id:request.data, reciter_id: me.id,
      listener_id: listenerId,
      delivery_mode: deliveryMode,
      session_flow: 'reciter_review',
      start_page: startPage,
      private_saved: formData.get('privateSave') === 'true',
    })
    .select('id')
    .single();

  if(sessionError?.code==='23505'){
    const {data:existing}=await supabase.from('mushaf_sessions')
      .select('listener_id,delivery_mode,private_saved,session_flow,state')
      .eq('id',request.data).eq('reciter_id',me.id).maybeSingle();
    if(!existing || existing.session_flow!=='reciter_review' ||
      existing.delivery_mode!==deliveryMode || existing.private_saved!==(formData.get('privateSave')==='true') ||
      (deliveryMode==='direct' && existing.listener_id!==listenerId))return {error:ar.sessions.audio.invalid};
  }else if(sessionError || !session)return {error:ar.sessions.teacherNotCertified};

  const uploadForm = new FormData();
  uploadForm.set('sessionId',request.data);
  uploadForm.set('uploadId',request.data);
  uploadForm.set('durationSeconds', String(durationSeconds.data));
  uploadForm.set('segments', String(formData.get('segments') ?? '[]'));
  const privateSave = formData.get('privateSave') === 'true';
  uploadForm.set('privateSave', String(privateSave));
  uploadForm.set('pages', String(formData.get('pages') ?? startPage));
  uploadForm.set('submitToTeacher', String(!privateSave));
  uploadForm.set('audio', audio);

  const uploadRes = await uploadSessionRecording(uploadForm);
  if (uploadRes.error) {
    return { error: uploadRes.error };
  }

  const alias = z.string().trim().min(2).max(100).safeParse(formData.get('name'));
  if (listenerId && !privateSave && alias.success) {
    await supabase
      .from('person_aliases')
      .upsert(
        { owner_id: me.id, person_id: listenerId, name: alias.data },
        { onConflict: 'owner_id,person_id', ignoreDuplicates: true },
      );
    revalidatePath('/people');
  }
  return {
    success: ar.sessions.audio.sentToTeacher,
    sessionId: request.data,
    teacherId: alias.success && listenerId ? listenerId : undefined,
    detectedPage: startPage,
  };
}

/** RLS restricts deletion to the current author while the review is editable. */
