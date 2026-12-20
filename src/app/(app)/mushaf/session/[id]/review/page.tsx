import { notFound, redirect } from 'next/navigation';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

// Keep old links working by opening the session in the Mushaf reader.
export default async function SessionReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  await getCurrentProfile();
  const db = await createClient();
  const { data } = await db.from('mushaf_sessions').select('start_page').eq('id', id).maybeSingle();
  if (!data) notFound();
  const page = Number.isInteger(data.start_page) && data.start_page >= 1 && data.start_page <= 604
    ? data.start_page : 1;
  redirect(`/mushaf/session/${id}/${page}`);
}
