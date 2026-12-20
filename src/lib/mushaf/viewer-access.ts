import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

/** True when `viewerId` has an ACCEPTED entry on `ownerId`'s viewer list (read-only access). */
export async function isAcceptedViewer(
  supabase: SupabaseClient,
  ownerId: string,
  viewerId: string,
  errorsOnly = false,
): Promise<boolean> {
  const { data } = await supabase
    .from('viewer_list')
    .select('*')
    .eq('owner_id', ownerId)
    .eq('viewer_id', viewerId)
    .eq('state', 'accepted')
    .maybeSingle();
  return !!data && (data.can_view_errors !== false || (!errorsOnly && (data.can_listen === true || data.can_view_sessions === true)));
}
