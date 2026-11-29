'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import ar from '@/messages/ar.json';
import { logout } from '@/lib/actions/auth';
import { DEFAULT_MUSHAF_PAGE } from '@/lib/config';

type Props = {
  children: React.ReactNode;
  isCommittee: boolean;
  isAdmin: boolean;
  isSignedIn?: boolean;
};

export function AppShell({ children, isCommittee, isAdmin, isSignedIn = true }: Props) {
  const pathname = usePathname();
  const isHome = pathname === '/home';
  const isMushafRoute = pathname === '/' || pathname.startsWith('/mushaf/');
  const [topBarVisible, setTopBarVisible] = useState(!isMushafRoute);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [unsavedCount, setUnsavedCount] = useState(0);

  const prevRouteRef = useRef<string | null>(null);

  useEffect(() => {
    const prev = prevRouteRef.current;
    prevRouteRef.current = pathname;
    if (prev === null) {
      setTopBarVisible(!isMushafRoute);
      setDrawerOpen(false);
      return;
    }
    const wasMushaf = prev === '/' || prev.startsWith('/mushaf/');
    if (wasMushaf !== isMushafRoute) {
      setTopBarVisible(!isMushafRoute);
    }
    setDrawerOpen(false);
  }, [pathname, isMushafRoute]);

  useEffect(() => {
    function onToggleChrome() {
      setTopBarVisible((prev) => !prev);
    }
    function onOpenDrawer() {
      setTopBarVisible(true);
      setDrawerOpen(true);
    }
    function onUnsavedCount(event: Event) {
      const custom = event as CustomEvent<{ count: number }>;
      if (custom.detail && typeof custom.detail.count === 'number') {
        setUnsavedCount(custom.detail.count);
      }
    }
    window.addEventListener('ghars:toggle-chrome', onToggleChrome);
    window.addEventListener('ghars:open-drawer', onOpenDrawer);
    window.addEventListener('ghars:unsaved-count', onUnsavedCount);
    return () => {
      window.removeEventListener('ghars:toggle-chrome', onToggleChrome);
      window.removeEventListener('ghars:open-drawer', onOpenDrawer);
      window.removeEventListener('ghars:unsaved-count', onUnsavedCount);
    };
  }, []);

  function triggerSaveFromDrawer() {
    window.dispatchEvent(new CustomEvent('ghars:request-save'));
  }

  return (
    <div className="min-h-dvh">
      {/* Floating right-side drawer button when the top header bar is hidden on Mushaf pages */}
      {!topBarVisible && !drawerOpen && (
        <button
          type="button"
          aria-label={ar.nav.menu}
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen(true)}
          className="fixed top-3 right-3 z-30 flex h-10 w-10 items-center justify-center rounded-xl border border-sand bg-card/95 text-xl font-bold text-gold-dark shadow-md backdrop-blur transition hover:border-amber-brand"
        >
          ☰
        </button>
      )}

      {/* Top header bar: always shown on non-Mushaf routes, or toggled when tapping middle of Mushaf */}
      {topBarVisible && (
        <header className="sticky top-0 z-30 border-b border-sand bg-card/95 backdrop-blur transition-all">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label={ar.nav.menu}
                aria-expanded={drawerOpen}
                onClick={() => setDrawerOpen(true)}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-sand bg-white text-xl font-bold text-gold-dark shadow-sm transition hover:border-amber-brand"
              >
                ☰
              </button>
              <Link
                href={isSignedIn ? '/home' : `/mushaf/${DEFAULT_MUSHAF_PAGE}`}
                className="font-quran text-2xl font-bold text-gold-dark"
              >
                {ar.brand.name}
              </Link>
            </div>

            {!isHome && isSignedIn && (
              <nav className="hidden flex-wrap items-center justify-end gap-3 text-sm font-bold sm:flex">
                <Link href="/home" className="text-ink/80 hover:text-amber-brand">{ar.nav.home}</Link>
                <Link href={`/mushaf/${DEFAULT_MUSHAF_PAGE}`} className="text-ink/80 hover:text-amber-brand">{ar.nav.mushaf}</Link>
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

            {!isSignedIn && (
              <div className="flex items-center gap-2 text-xs font-bold">
                <Link href="/login" className="btn-secondary px-3 py-1.5">{ar.nav.login}</Link>
                <Link href="/register" className="btn-primary px-3 py-1.5">{ar.nav.register}</Link>
              </div>
            )}
          </div>
        </header>
      )}

      {/* Right Side Drawer (RTL: slides from right edge) */}
      {drawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={ar.nav.menu}
          className="fixed inset-0 z-50 flex justify-start bg-black/40 backdrop-blur-xs"
          onClick={() => setDrawerOpen(false)}
        >
          <aside
            className="flex h-full w-80 max-w-[85vw] flex-col justify-between border-l border-sand bg-card p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-6 overflow-y-auto">
              <div className="flex items-center justify-between border-b border-sand pb-3">
                <span className="font-quran text-2xl font-bold text-gold-dark">{ar.brand.name}</span>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="btn-secondary px-3 py-1 text-xs"
                >
                  {ar.mushaf.close}
                </button>
              </div>

              {!isSignedIn ? (
                <div className="space-y-4 rounded-2xl border border-amber-brand/40 bg-white p-4 text-right">
                  <p className="text-sm font-bold text-gold-dark">
                    {ar.nav.guestBlockedTitle}
                  </p>
                  <p className="text-xs leading-relaxed text-ink/70">
                    {ar.nav.guestBlockedDesc}
                  </p>
                </div>
              ) : (
                <nav className="flex flex-col gap-2 text-sm font-bold">
                  <Link
                    href={`/mushaf/${DEFAULT_MUSHAF_PAGE}`}
                    onClick={() => setDrawerOpen(false)}
                    className="rounded-xl border border-sand bg-white px-4 py-3 text-gold-dark transition hover:border-amber-brand"
                  >
                    {ar.nav.mushaf}
                  </Link>
                  <Link
                    href="/sessions"
                    onClick={() => setDrawerOpen(false)}
                    className="rounded-xl border border-sand bg-white px-4 py-3 text-gold-dark transition hover:border-amber-brand"
                  >
                    {ar.nav.sessions}
                  </Link>
                  <Link
                    href="/profile"
                    onClick={() => setDrawerOpen(false)}
                    className="rounded-xl border border-sand bg-white px-4 py-3 text-gold-dark transition hover:border-amber-brand"
                  >
                    {ar.nav.settings}
                  </Link>
                  <Link
                    href="/home"
                    onClick={() => setDrawerOpen(false)}
                    className="rounded-xl border border-sand bg-white px-4 py-3 text-ink/80 transition hover:border-amber-brand"
                  >
                    {ar.nav.home}
                  </Link>
                  {isCommittee && (
                    <Link
                      href="/committee"
                      onClick={() => setDrawerOpen(false)}
                      className="rounded-xl border border-sand bg-white px-4 py-3 text-ink/80 transition hover:border-amber-brand"
                    >
                      {ar.nav.committee}
                    </Link>
                  )}
                  {isAdmin && (
                    <Link
                      href="/admin"
                      onClick={() => setDrawerOpen(false)}
                      className="rounded-xl border border-sand bg-white px-4 py-3 text-ink/80 transition hover:border-amber-brand"
                    >
                      {ar.nav.admin}
                    </Link>
                  )}
                </nav>
              )}
            </div>

            <div className="space-y-3 border-t border-sand pt-4">
              {isSignedIn && unsavedCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    triggerSaveFromDrawer();
                    setDrawerOpen(false);
                  }}
                  className="btn-primary w-full py-2.5 text-sm"
                >
                  {ar.mushaf.saveSession} ({unsavedCount})
                </button>
              )}

              {!isSignedIn ? (
                <div className="flex flex-col gap-2">
                  <Link
                    href="/register"
                    onClick={() => setDrawerOpen(false)}
                    className="btn-primary w-full py-2.5 text-center text-sm"
                  >
                    {ar.nav.register}
                  </Link>
                  <Link
                    href="/login"
                    onClick={() => setDrawerOpen(false)}
                    className="btn-secondary w-full py-2.5 text-center text-sm"
                  >
                    {ar.nav.login}
                  </Link>
                </div>
              ) : (
                <form action={logout}>
                  <button
                    type="submit"
                    className="btn-secondary w-full py-2 text-sm text-amber-brand"
                  >
                    {ar.nav.logout}
                  </button>
                </form>
              )}
            </div>
          </aside>
        </div>
      )}

      <main className="mx-auto max-w-4xl px-5 py-6">{children}</main>
    </div>
  );
}

