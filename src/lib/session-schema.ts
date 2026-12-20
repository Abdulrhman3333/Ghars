import 'server-only';
import {cache} from 'react';
import {createClient} from '@/lib/supabase/server';

// Request-scoped only. Never use a permission or network failure as a downgrade signal.
export const usesLegacySessions = cache(async () => {
  const db = await createClient();
  const {error} = await db.from('partner_activity').select('partner_id').limit(0);
  return error?.code === 'PGRST205' || error?.code === '42P01';
});
