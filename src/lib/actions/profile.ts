'use server';

import { revalidatePath } from 'next/cache';
import ar from '@/messages/ar.json';
import { createClient } from '@/lib/supabase/server';
import { profileSchema, userCodeSchema } from '@/lib/validation/auth';
import type { ActionState } from '@/types';

function field(formData: FormData, key: string) {
  const v = formData.get(key);
  return typeof v === 'string' ? v : '';
}

export async function updateProfile(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = profileSchema.safeParse({
    name: field(formData, 'name'),
    phone: field(formData, 'phone'),
    preferred_contact: field(formData, 'preferred_contact'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? ar.common.unexpected };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.common.unexpected };

  const { error } = await supabase
    .from('users')
    .update({
      name: parsed.data.name,
      phone: parsed.data.phone || null,
      preferred_contact: parsed.data.preferred_contact,
    })
    .eq('auth_user_id', user.id);

  if (error) return { error: ar.common.unexpected };

  revalidatePath('/profile');
  return { success: ar.profile.saved };
}

export async function addAutoAccept(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.common.unexpected };

  const { data: me } = await supabase
    .from('users')
    .select('id')
    .eq('auth_user_id', user.id)
    .single();
  if (!me) return { error: ar.common.unexpected };

  let listenerId: string | null = null;
  const rawPersonId = field(formData, 'personId').trim();
  if (/^[0-9a-f-]{36}$/i.test(rawPersonId)) {
    listenerId = rawPersonId;
  } else {
    const parsed = userCodeSchema.safeParse(field(formData, 'code'));
    if (!parsed.success) {
      return { error: parsed.error.issues[0]?.message ?? ar.common.unexpected };
    }
    const { data: lookedUpId, error: lookupError } = await supabase.rpc('lookup_user_by_code', {
      p_code: parsed.data,
    });
    if (lookupError) return { error: ar.common.unexpected };
    listenerId = (lookedUpId as string | null) ?? null;
  }

  if (!listenerId) return { error: ar.profile.autoAccept.notFound };
  if (listenerId === me.id) return { error: ar.profile.autoAccept.selfError };

  const { error } = await supabase
    .from('auto_accept_list')
    .insert({ reciter_id: me.id, listener_id: listenerId });

  // 23505 = already in the list: treat as success
  if (error && error.code !== '23505') return { error: ar.common.unexpected };

  revalidatePath('/profile');
  return { success: ar.profile.autoAccept.added };
}

export async function removeAutoAccept(listenerId: string): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const { data: me } = await supabase
    .from('users')
    .select('id')
    .eq('auth_user_id', user.id)
    .single();
  if (!me) return;

  await supabase
    .from('auto_accept_list')
    .delete()
    .eq('reciter_id', me.id)
    .eq('listener_id', listenerId);

  revalidatePath('/profile');
}

export async function upsertPersonAlias(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const nameRaw = field(formData, 'name').trim();
  if (nameRaw.length < 2 || nameRaw.length > 100) {
    return { error: ar.profile.contacts.nameInvalid };
  }
  const codeParsed = userCodeSchema.safeParse(field(formData, 'code'));
  if (!codeParsed.success) {
    return { error: codeParsed.error.issues[0]?.message ?? ar.common.unexpected };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: ar.common.unexpected };

  const { data: me } = await supabase
    .from('users')
    .select('id')
    .eq('auth_user_id', user.id)
    .single();
  if (!me) return { error: ar.common.unexpected };

  const { data: personId, error: lookupError } = await supabase.rpc('lookup_user_by_code', {
    p_code: codeParsed.data,
  });
  if (lookupError) return { error: ar.common.unexpected };
  if (!personId) return { error: ar.profile.contacts.notFound };
  if (personId === me.id) return { error: ar.profile.contacts.selfError };

  const { error } = await supabase
    .from('person_aliases')
    .upsert(
      { owner_id: me.id, person_id: personId as string, name: nameRaw },
      { onConflict: 'owner_id,person_id' },
    );
  if (error) return { error: ar.common.unexpected };

  revalidatePath('/profile');
  revalidatePath('/sessions');
  return { success: ar.profile.contacts.saved };
}

export async function removePersonAlias(personId: string): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const { data: me } = await supabase
    .from('users')
    .select('id')
    .eq('auth_user_id', user.id)
    .single();
  if (!me) return;

  await supabase
    .from('person_aliases')
    .delete()
    .eq('owner_id', me.id)
    .eq('person_id', personId);

  revalidatePath('/profile');
  revalidatePath('/sessions');
}
