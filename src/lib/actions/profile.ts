'use server';

import { revalidatePath } from 'next/cache';
import ar from '@/messages/ar.json';
import { createClient } from '@/lib/supabase/server';
import { profileSchema } from '@/lib/validation/auth';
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

export async function removeAutoAccept(listenerId: string): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me) return;

  await supabase.from('auto_accept_list').delete().eq('reciter_id', me.id).eq('listener_id', listenerId);

  revalidatePath('/people');
}
