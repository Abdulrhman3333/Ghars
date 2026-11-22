'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import ar from '@/messages/ar.json';
import { logout } from '@/lib/actions/auth';

type Props = {
  children: React.ReactNode;
  isCommittee: boolean;
  isAdmin: boolean;
};

export function AppShell({ children, isCommittee, isAdmin }: Props) {
  const pathname = usePathname();
  const isHome = pathname === '/home';

  return (
    <div className="min-h-dvh">
      <header className="border-b border-sand bg-card/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-3">
          <Link href="/home" className="font-quran text-2xl font-bold text-gold-dark">
            {ar.brand.name}
          </Link>
          {!isHome && (
            <nav className="flex flex-wrap items-center justify-end gap-3 text-sm font-bold">
              <Link href="/home" className="text-ink/80 hover:text-amber-brand">{ar.nav.home}</Link>
              <Link href="/mushaf/1" className="text-ink/80 hover:text-amber-brand">{ar.nav.mushaf}</Link>
              <Link href="/sessions" className="text-ink/80 hover:text-amber-brand">{ar.nav.sessions}</Link>
              {isCommittee && (
                <Link href="/committee" className="text-ink/80 hover:text-amber-brand">{ar.nav.committee}</Link>
              )}
              {isAdmin && (
                <Link href="/admin" className="text-ink/80 hover:text-amber-brand">{ar.nav.admin}</Link>
              )}
              <Link href="/profile" className="text-ink/80 hover:text-amber-brand">{ar.nav.profile}</Link>
              <form action={logout}>
                <button type="submit" className="text-amber-brand hover:underline">{ar.nav.logout}</button>
              </form>
            </nav>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-5 py-8">{children}</main>
    </div>
  );
}
