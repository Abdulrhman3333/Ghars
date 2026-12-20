'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

function field(formData: FormData, key: string) {
  const v = formData.get(key);
  return typeof v === 'string' ? v : '';
}

/** Owner removes a viewer, or the viewer declines/leaves — RLS allows either side. */
export async function removeViewer(formData: FormData): Promise<void> {
  const parsed = z.string().uuid().safeParse(field(formData, 'id'));
  if (!parsed.success) return;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user.id).single();
  if (!me) return;

  await supabase
    .from('viewer_list')
    .delete()
    .eq('id', parsed.data)
    .or(`owner_id.eq.${me.id},viewer_id.eq.${me.id}`);

  revalidatePath('/people');
}

/** Viewer accepts a pending invitation (security-definer RPC). */
export async function acceptViewerInvite(formData: FormData): Promise<void> {
  const parsed = z.string().uuid().safeParse(field(formData, 'id'));
  if (!parsed.success) return;

  const supabase = await createClient();
  await supabase.rpc('accept_viewer_invite', { p_id: parsed.data });

  revalidatePath('/people');
}
