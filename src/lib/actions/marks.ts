'use server';

import { z } from 'zod';
import ar from '@/messages/ar.json';
import { createClient } from '@/lib/supabase/server';

const planSchema = z.object({
  sessionId: z.string().uuid().nullable(),
  location: z.string().regex(/^\d{1,3}:\d{1,3}:\d{1,3}$/),
  removeIds: z.array(z.string().uuid()).max(20),
  insert: z
    .object({
      typeId: z.number().int().positive(),
      subtypeId: z.number().int().positive().nullable(),
      letterIndex: z.number().int().min(0).max(80).nullable(),
    })
    .nullable(),
});

export type MarkPlan = z.infer<typeof planSchema>;

export type SavedMark = {
  id: string;
  location: string;
  letter_indexes: number[] | null;
  error_type_id: number;
  subtype_id: number | null;
};

export type MarkResult = { error?: string; row?: SavedMark };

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

/**
 * Batch-saves buffered personal Mushaf mark changes (`session_id = null`) to `mushaf_errors`
 * so the user's personal Mushaf notebook stays permanently saved without per-click DB round-trips.
 */
export async function savePersonalMarks(
  rawChanges: unknown, owner: string,
): Promise<{ error?: string; savedCount?: number }> {
  const parsed = z.array(localChangeSchema).max(3000).safeParse(rawChanges);
  if (!parsed.success) return { error: ar.mushaf.saveFailed };
  const changes = parsed.data;
  if (changes.length === 0) return { savedCount: 0 };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.mushaf.saveFailed };

  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me || me.id !== owner) return { error: ar.mushaf.saveFailed };

  const removedIds = new Set(changes.flatMap((change) => change.removeIds));
  const insertIdSet = new Set(
    changes.map((change) => change.insertId).filter((id): id is string => id !== null),
  );
  const cancelledInsertIds = new Set([...removedIds].filter((id) => insertIdSet.has(id)));
  const dbRemoveIds = [...removedIds];

  if (dbRemoveIds.length > 0) {
    const { error: deleteError } = await supabase
      .from('mushaf_errors')
      .delete()
      .in('id', dbRemoveIds)
      .is('session_id', null)
      .eq('reciter_id', me.id);
    if (deleteError) return { error: ar.mushaf.saveFailed };
  }

  const inserts = changes
    .filter(
      (change) =>
        !change.location.startsWith('1:1:') &&
        change.insert !== null &&
        (change.insertId === null || !cancelledInsertIds.has(change.insertId)),
    )
    .map((change) => ({
      id: change.insertId ?? change.id,
      session_id: null,
      reciter_id: me.id,
      marker_id: me.id,
      location: change.location,
      letter_indexes: change.insert!.letterIndex === null ? null : [change.insert!.letterIndex],
      error_type_id: change.insert!.typeId,
      subtype_id: change.insert!.subtypeId,
      ...(change.insert!.gapIndex != null ? {
        gap_index: change.insert!.gapIndex,
        mark_note: change.insert!.note || null,
      } : {}),
    }));

  if (inserts.length > 0) {
    const { error: insertError } = await supabase.from('mushaf_errors').upsert(inserts,{onConflict:'id',ignoreDuplicates:true});
    if (insertError) return { error: ar.mushaf.saveFailed };
  }

  return { savedCount: inserts.length + dbRemoveIds.length };
}

export async function applyMark(input: MarkPlan): Promise<MarkResult> {
  const parsed = planSchema.safeParse(input);
  if (!parsed.success) return { error: ar.mushaf.saveFailed };
  const plan = parsed.data;

  if (plan.location.startsWith('1:1:')) return { error: ar.mushaf.bismillahBlocked };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.mushaf.saveFailed };

  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me) return { error: ar.mushaf.saveFailed };

  let reciterId = me.id;
  if (plan.sessionId) {
    const { data: session } = await supabase
      .from('mushaf_sessions')
      .select('reciter_id, state, session_flow')
      .eq('id', plan.sessionId)
      .single();
    const canMark =
      session &&
      ((session.session_flow === 'teacher_marks' && session.state === 'draft') ||
        (session.session_flow === 'reciter_review' && session.state === 'teacher_review'));
    if (!canMark) return { error: ar.mushaf.sessionReadonly };
    reciterId = session.reciter_id;
  }

  if (plan.removeIds.length) {
    const { error } = await supabase.from('mushaf_errors').delete().in('id', plan.removeIds);
    if (error) return { error: ar.mushaf.saveFailed };
  }

  if (!plan.insert) return {};

  const { data, error } = await supabase
    .from('mushaf_errors')
    .insert({
      session_id: plan.sessionId,
      reciter_id: reciterId,
      marker_id: me.id,
      location: plan.location,
      letter_indexes: plan.insert.letterIndex === null ? null : [plan.insert.letterIndex],
      error_type_id: plan.insert.typeId,
      subtype_id: plan.insert.subtypeId,
    })
    .select('id, location, letter_indexes, error_type_id, subtype_id')
    .single();

  if (error || !data) return { error: ar.mushaf.saveFailed };
  return { row: data as SavedMark };
}
