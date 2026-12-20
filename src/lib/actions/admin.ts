'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

const uuid = z.string().uuid();

/** Grants or revokes corrector/admin. Writes are checked by RLS (user_roles admin policies). */
export async function setRole(formData: FormData): Promise<void> {
  const userId = uuid.safeParse(formData.get('userId'));
  const role = z.enum(['admin', 'corrector']).safeParse(formData.get('role'));
  const grant = formData.get('grant') === 'true';
  if (!userId.success || !role.success) redirect('/admin/users?error=invalid');

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: me } = await supabase.from('users').select('id').eq('auth_user_id', user!.id).single();

  const { error } = grant
    ? await supabase
        .from('user_roles')
        .insert({ user_id: userId.data, role: role.data, granted_by: me?.id })
    : await supabase.from('user_roles').delete().eq('user_id', userId.data).eq('role', role.data);
  revalidatePath('/admin/users');
  redirect(error ? '/admin/users?error=role' : '/admin/users?saved=role');
}

export async function addSubtype(formData: FormData): Promise<void> {
  const parsed = z
    .object({
      errorTypeId: z.coerce.number().int().positive(),
      code: z
        .string()
        .trim()
        .regex(/^[a-z_]{2,40}$/),
      nameAr: z.string().trim().min(2).max(100),
    })
    .safeParse({
      errorTypeId: formData.get('errorTypeId'),
      code: formData.get('code'),
      nameAr: formData.get('nameAr'),
    });
  if (!parsed.success) redirect('/admin/taxonomy?error=invalid');

  const supabase = await createClient();
  const { error } = await supabase.from('error_subtypes').insert({
    error_type_id: parsed.data.errorTypeId,
    code: parsed.data.code,
    name_ar: parsed.data.nameAr,
  });
  revalidatePath('/admin/taxonomy');
  redirect(error ? '/admin/taxonomy?error=save' : '/admin/taxonomy?saved=1');
}
