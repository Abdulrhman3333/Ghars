'use server';

import { revalidatePath } from 'next/cache';
import { SUGGESTION_MAX_LENGTH } from '@/lib/config';
import { createClient } from '@/lib/supabase/server';
import ar from '@/messages/ar.json';
import type { ActionState } from '@/types';

export async function submitSuggestion(formData: FormData): Promise<ActionState> {
  const value = formData.get('suggestion');
  const body = typeof value === 'string' ? value.trim() : '';
  if (!body || body.length > SUGGESTION_MAX_LENGTH) return { error: ar.suggestions.invalid };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: ar.suggestions.sendError };

  const { error } = await supabase.from('suggestions').insert({ body });
  if (error) return { error: ar.suggestions.sendError };

  revalidatePath('/admin/suggestions');
  return { success: ar.suggestions.sent };
}
