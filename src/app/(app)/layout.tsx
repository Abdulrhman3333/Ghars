import { createClient } from '@/lib/supabase/server';
import { AppShell } from '@/components/app-shell';
import { SessionCounts } from '@/components/session-counts';
import { usesLegacySessions } from '@/lib/session-schema';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const [{ data: roles }, legacy] = user
    ? await Promise.all([supabase.from('user_roles').select('role'), usesLegacySessions()])
    : [{ data: [] as { role: string }[] }, false] as const;
  const isAdmin = (roles ?? []).some((r) => r.role === 'admin');

  return (
    <SessionCounts key={user?.id} owner={legacy ? undefined : user?.id}>
    <AppShell isAdmin={isAdmin} isSignedIn={!!user}>
      {children}
    </AppShell>
    </SessionCounts>
  );
}
