import { AppShell } from '@/components/app-shell';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell auth isAdmin={false} isSignedIn={false}>
      <div className="card">{children}</div>
    </AppShell>
  );
}
