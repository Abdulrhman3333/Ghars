'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import ar from '@/messages/ar.json';
import { recordingFormat } from '@/lib/mushaf/audio-format';
import { createClient } from '@/lib/supabase/server';
import type { ActionState } from '@/types';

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
  const location = z
    .string()
    .regex(/^\d{1,3}:\d{1,3}:\d{1,3}$/)
    .safeParse(formData.get('location'));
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

  const format = recordingFormat(audio.type, 'audio/webm');
  if (!format) return { error: ar.sessions.audio.invalid };
  const { mimeType: cleanType, extension } = format;

  const gap = z.coerce.number().int().min(0).max(80).nullable().safeParse(formData.get('gapIndex'));
  if(!gap.success) return {error:ar.sessions.audio.invalid};
  const previous = supabase.from('session_word_corrections').select('id, storage_path')
    .eq('session_id',sessionId.data).eq('marker_id',me.id).eq('location',location.data);
  const {data:existing}=await (gap.data===null?previous.is('gap_index',null):previous.eq('gap_index',gap.data));

  const correctionId=z.string().uuid().catch(()=>crypto.randomUUID()).parse(formData.get('uploadId'));
  const prior=existing?.find(row=>row.id===correctionId);
  if(prior){
    const {data}=await supabase.storage.from('audio').createSignedUrl(prior.storage_path,3600);
    return {correction:{id:prior.id,location:location.data,audioUrl:data?.signedUrl??'',durationSeconds}};
  }
  const storagePath = `${user.id}/session-corrections/${sessionId.data}/${correctionId}.${extension}`;
  const { error: uploadError } = await supabase.storage.from('audio').upload(storagePath, audio, {
    contentType: cleanType,
    upsert: false,
  });
  if (uploadError && String((uploadError as {statusCode?:string}).statusCode)!=='409') return { error: ar.sessions.audio.saveFailed };

  const { data: inserted, error: insertError } = await supabase
    .from('session_word_corrections')
    .insert({
      id: correctionId,
      session_id: sessionId.data,
      reciter_id: session.reciter_id,
      marker_id: me.id,
      location: location.data,
      gap_index:gap.data,
      storage_path: storagePath,
      media_type: cleanType,
      duration_seconds: durationSeconds,
    })
    .select('id, location, duration_seconds')
    .single();

  if (insertError || !inserted) {
    return { error: ar.sessions.audio.saveFailed };
  }

  if (existing && existing.length > 0) {
    await supabase
      .from('session_word_corrections')
      .delete()
      .in(
        'id',
        existing.map((row) => row.id),
      );
    await supabase.storage.from('audio').remove(existing.map((row) => row.storage_path));
  }

  const signed = await supabase.storage.from('audio').createSignedUrl(storagePath, 3600);
  revalidatePath(`/mushaf/session/${sessionId.data}/${session.start_page ?? 1}`);

  return {
    correction: {
      id: inserted.id,
      location: inserted.location,
      audioUrl: signed.data?.signedUrl ?? '',
      durationSeconds: inserted.duration_seconds,
    },
  };
}

export async function deleteWordCorrection(sessionId:string,location:string,gapIndex:number|null):Promise<ActionState>{
  const db=await createClient();
  const {data:me}=await db.rpc('current_profile_id');
  if(!me || !z.string().uuid().safeParse(sessionId).success)return {error:ar.mushaf.sessionReadonly};
  const query=db.from('session_word_corrections').delete().eq('marker_id',me)
    .eq('session_id',sessionId).eq('location',location);
  const {data,error}=await (gapIndex===null?query.is('gap_index',null):query.eq('gap_index',gapIndex))
    .select('storage_path');
  if(error||!data?.length)return {error:ar.mushaf.sessionReadonly};
  await db.storage.from('audio').remove(data.map(r=>r.storage_path));
  revalidatePath('/mushaf/session/'+sessionId,'layout');
  return {success:ar.people.saved};
}
