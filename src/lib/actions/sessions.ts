'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import ar from '@/messages/ar.json';
import { DEFAULT_MUSHAF_PAGE } from '@/lib/config';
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

  const name = z
    .string()
    .trim()
    .min(2)
    .max(100)
    .safeParse(formData.get('name') ?? '');
  if (name.success) {
    await supabase
      .from('person_aliases')
      .upsert(
        { owner_id: me.id, person_id: reciterId, name: name.data },
        { onConflict: 'owner_id,person_id' },
      );
  }

  const lastPage = z.coerce.number().int().min(1).max(604).safeParse(formData.get('lastPage'));
  let startPage = personId.success && lastPage.success ? lastPage.data : DEFAULT_MUSHAF_PAGE;
  const {data: position} = await supabase.from('partner_positions').select('page')
    .eq('owner_id',me.id).eq('partner_id',reciterId).maybeSingle();
  if (position) startPage = position.page;
  let rangeStart: string | null = null;
  let rangeEnd: string | null = null;
  const startSurah = z.coerce.number().int().min(1).max(114).safeParse(formData.get('startSurah'));
  const startVerse = z.coerce.number().int().min(1).safeParse(formData.get('startVerse'));
  const endSurah = z.coerce.number().int().min(1).max(114).safeParse(formData.get('endSurah'));
  const endVerse = z.coerce.number().int().min(1).safeParse(formData.get('endVerse'));
  const allRangeFields = [startSurah, startVerse, endSurah, endVerse].every((field) => field.success);
  const noRangeFields = [
    formData.get('startSurah'),
    formData.get('startVerse'),
    formData.get('endSurah'),
    formData.get('endVerse'),
  ].every((field) => field === null || String(field).trim() === '');

  if (!noRangeFields) {
    if (!allRangeFields) return { error: ar.sessions.rangeInvalid };
    const startKey = `${startSurah.data}:${startVerse.data}`;
    const endKey = `${endSurah.data}:${endVerse.data}`;
    const [startVerseRow, endVerseRow] = await Promise.all([
      supabase.from('quran_verses').select('verse_key, page').eq('verse_key', startKey).maybeSingle(),
      supabase.from('quran_verses').select('verse_key').eq('verse_key', endKey).maybeSingle(),
    ]);
    if (!startVerseRow.data || !endVerseRow.data) return { error: ar.sessions.rangeInvalid };

    startPage = startVerseRow.data.page;
    const [startWords, endWords] = await Promise.all([
      supabase
        .from('quran_words')
        .select('location')
        .eq('verse_key', startKey)
        .order('word_position')
        .limit(1),
      supabase
        .from('quran_words')
        .select('location')
        .eq('verse_key', endKey)
        .order('word_position', { ascending: false })
        .limit(1),
    ]);
    rangeStart = startWords.data?.[0]?.location ?? null;
    rangeEnd = endWords.data?.[0]?.location ?? null;
    if (!rangeStart || !rangeEnd) return { error: ar.sessions.rangeInvalid };

    const rangeStartParts = rangeStart.split(':').map(Number);
    const rangeEndParts = rangeEnd.split(':').map(Number);
    if (rangeStartParts[0] * 1000 + rangeStartParts[1] > rangeEndParts[0] * 1000 + rangeEndParts[1])
      return { error: ar.sessions.rangeInvalid };
  }

  const { data: session, error } = await supabase
    .from('mushaf_sessions')
    .insert({
      reciter_id: reciterId,
      listener_id: me.id,
      start_page: startPage,
      range_start: rangeStart,
      range_end: rangeEnd,
    })
    .select('id')
    .single();
  if (error || !session) return { error: ar.common.unexpected };

  redirect(`/mushaf/session/${session.id}/${startPage}`);
}

const localChangeSchema = z.object({
  id: z.string().uuid(),
  location: z.string().regex(/^\d{1,3}:\d{1,3}:\d{1,3}$/),
  removeIds: z.array(z.string().uuid()).max(20),
  insert: z
    .object({
      typeId: z.number().int().positive(),
      subtypeId: z.number().int().positive().nullable(),
      letterIndex: z.number().int().min(0).max(80).nullable(),
      gapIndex: z.number().int().min(0).max(80).optional(),
      note: z.string().trim().max(1000).optional(),
    })
    .nullable(),
  insertId: z.string().uuid().nullable(),
  createdAt: z.number().int().nonnegative(),
});

export async function finishCorrection(formData: FormData): Promise<ActionState> {
  const id = z.string().uuid().safeParse(formData.get('sessionId'));
  const step = z.string().uuid().nullable().safeParse(formData.get('peerReviewId'));
  if (!id.success || !step.success) return { error: ar.common.unexpected };
  let changes;
  try {
    changes = z
      .array(localChangeSchema)
      .max(3000)
      .parse(JSON.parse(String(formData.get('changes'))));
  } catch {
    return { error: ar.common.unexpected };
  }
  const supabase = await createClient();
  const { data: me } = await supabase.rpc('current_profile_id');
  if (!me) return { error: ar.common.unexpected };
  const metadata=formData.get('settings');
  const both=formData.get('finishTarget')==='both';
  const codes=z.array(userCodeSchema).min(1).safeParse(formData.getAll('peerCode'));
  if(both && (!metadata || step.data || !codes.success))return {error:ar.peers.failed};
  const args={p_session:id.data,p_changes:changes};
  const {data,error}=metadata && !step.data
    ? await supabase.rpc(both?'deliver_to_reviewers':'deliver_session',{
        ...args,p_settings:JSON.parse(String(metadata)),
        ...(both && codes.success?{p_codes:codes.data}:{}),
      })
    : await supabase.rpc('finish_correction',{
        ...args,p_peer:null,p_step:step.data,p_notes:String(formData.get('notes')??'').trim().slice(0,4000),
      });
  if(error && both)return {error:error.message.includes('consent')?ar.peers.revoked:ar.peers.failed};
  if (error)
    return { error: /no marks/i.test(error.message) ? ar.sessions.emptySession : ar.common.unexpected };
  revalidatePath('/sessions');
  return { success: data === 'awaiting_reciter_approval' ? 'pending' : data };
}

export async function startTeacherReview(formData: FormData): Promise<void> {
  const id = z.string().uuid().safeParse(formData.get('sessionId'));
  if (!id.success) redirect('/sessions?error=review');

  const supabase = await createClient();
  if (formData.get('decision')==='decline') {
    const {error}=await supabase.rpc('decline_recitation',{p_session:id.data});
    revalidatePath('/sessions');
    redirect(error?'/sessions?error=review':'/sessions');
  }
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
