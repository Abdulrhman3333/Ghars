import { createClient } from '@/lib/supabase/server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { DEFAULT_MUSHAF_PAGE } from '@/lib/config';
import { getOptionalProfile } from '@/lib/auth';

export default async function LandingPage({ searchParams }: {
  searchParams: Promise<{ settings?: string }>;
}) {
  const me = await getOptionalProfile();
  let page = Number((await cookies()).get('ghars-page-' + (me?.id ?? 'guest'))?.value);
  if (me && !page) {
    const db = await createClient();
    const { data } = await db.from('reading_positions').select('page').eq('owner_id', me.id).maybeSingle();
    page = data?.page ?? DEFAULT_MUSHAF_PAGE;
  }
  const target = Number.isInteger(page) && page >= 1 && page <= 604 ? page : DEFAULT_MUSHAF_PAGE;
  const settings = (await searchParams).settings === '1' ? '?settings=1' : '';
  redirect('/mushaf/' + target + settings);
}
