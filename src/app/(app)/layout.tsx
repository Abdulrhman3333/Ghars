import { createClient } from '@/lib/supabase/server';
import { AppShell } from '@/components/app-shell';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: roles } = user
    ? await supabase.from('user_roles').select('role')
    : { data: [] as { role: string }[] };
  const isCommittee = (roles ?? []).some((r) => r.role === 'examiner' || r.role === 'admin');
  const isAdmin = (roles ?? []).some((r) => r.role === 'admin');

  return (
    <AppShell isCommittee={isCommittee} isAdmin={isAdmin} isSignedIn={!!user}>
      {children}
    </AppShell>
  );
}
