'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import ar from '@/messages/ar.json';
import { logout } from '@/lib/actions/auth';
import { Sheet } from './sheet';
import { Counters } from './session-counts';

const destinations = [
  ['/', ar.nav.mushaf, 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14'],
  [
    '/people',
    ar.nav.people,
    'M5 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0M2 21v-1a7 6 0 0 1 14 0v1M17 5a4 4 0 0 1 0 7m1 3q4 1 4 6',
  ],
  [
    '/sessions',
    ar.nav.sessions,
    'M18 8a6 6 0 1 0-12 0c0 6-3 7-3 9h18c0-2-3-3-3-9M10 21h4',
  ],
] as const;

export function AppMenuButton() {
  return (
    <button type="button" className="icon-btn" aria-label={ar.nav.menu} aria-haspopup="dialog"
      onClick={() => window.dispatchEvent(new Event('ghars:open-drawer'))}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M3 6h18M7 12h14M3 18h18" />
      </svg>
    </button>
  );
}

function SettingsIcon() {
  return (
    <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 3h4l.6 2.3 1.4.8 2.3-.6 2 3.5-1.7 1.6v1.8l1.7 1.7-2 3.5-2.3-.6-1.4.8L14 20h-4l-.6-2.2-1.4-.8-2.3.6-2-3.5 1.7-1.7v-1.8L3.7 9l2-3.5 2.3.6 1.4-.8L10 3Z" />
      <circle cx="12" cy="11.5" r="2.6" />
    </svg>
  );
}

export function AppTopBar({ children, reader = false, settings }: {
  children: React.ReactNode;
  reader?: boolean;
  settings?: { label: string; onOpen: () => void } | { href: string; label?: string };
}) {
  return (
    <header className={reader ? 'app-top reader-top' : 'app-top'} data-app-top>
      <AppMenuButton />
      <div className="app-top-content">{children}</div>
      {settings && 'onOpen' in settings ? (
        <button type="button" className="icon-btn" aria-label={settings.label} title={settings.label}
          aria-haspopup="dialog" onClick={settings.onOpen}>
          <SettingsIcon />
        </button>
      ) : (
        <Link className="icon-btn" href={settings?.href ?? '/profile'} prefetch={false}
          aria-label={settings?.label ?? ar.nav.settings} title={settings?.label ?? ar.nav.settings}>
          <SettingsIcon />
        </Link>
      )}
    </header>
  );
}

export function AppShell({
  children,
  isAdmin,
  isSignedIn = true,
  auth = false,
}: {
  children: React.ReactNode;
  isAdmin: boolean;
  isSignedIn?: boolean;
  auth?: boolean;
}) {
  const path = usePathname();
  const reader = path === '/' || path.startsWith('/mushaf/') || /^\/watch\/[^/]+\/\d+$/.test(path);
  const [open, setOpen] = useState(false);
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    setQuiet(false);
    setOpen(false);
  }, [path]);
  useEffect(() => {
    const show = () => setOpen(true);
    const toggle = () => setQuiet((q) => !q);
    window.addEventListener('ghars:open-drawer', show);
    window.addEventListener('ghars:toggle-chrome', toggle);
    return () => {
      window.removeEventListener('ghars:open-drawer', show);
      window.removeEventListener('ghars:toggle-chrome', toggle);
    };
  }, []);
  return (
    <div className={reader ? 'reader-shell' + (quiet ? ' quiet' : '') : auth ? 'app-shell auth-shell' : 'app-shell'}>
      {!reader && (
        <AppTopBar settings={isSignedIn ? undefined : { href: '/?settings=1', label: ar.mushaf.settings }}>
          <Link className="font-quran text-2xl font-bold" href="/" prefetch={false}>
            {ar.brand.name}
          </Link>
        </AppTopBar>
      )}
      <main className={reader ? 'mx-auto max-w-[820px]' : auth ? 'auth-content' : 'mx-auto max-w-4xl px-4 py-5'}>
        {children}
      </main>
      {!reader && !auth && (
        <nav className="app-tabs" aria-label={ar.nav.menu}>
          {destinations.map(([href, label, d]) => (
            <Link href={href} key={href} aria-current={path === href ? 'page' : undefined}>
              <svg
                width="21"
                height="21"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
                strokeLinecap="round"
              >
                <path d={d} />
              </svg>
              <span>{label}{href==='/sessions'&&<Counters/>}</span>
            </Link>
          ))}
        </nav>
      )}
      {open && (
        <Sheet title={isSignedIn ? ar.brand.name : ar.nav.guestBlockedTitle} onClose={() => setOpen(false)}>
          {isSignedIn ? (
            <>
              <nav className="grid grid-cols-3 gap-1 text-center text-sm">
                {destinations.map(([href, label]) => (
                  <Link key={href} onClick={() => setOpen(false)} className="menu-item !px-1" href={href} prefetch={false}>{label}{href==='/sessions'&&<Counters/>}</Link>
                ))}
              </nav>
              <nav className="grid grid-flow-col auto-cols-fr gap-2 border-t border-sand pt-4">
                <Link onClick={() => setOpen(false)} className="menu-item" href="/profile" prefetch={false}>{ar.nav.settings}</Link>
                {isAdmin && <Link onClick={() => setOpen(false)} className="menu-item" href="/admin" prefetch={false}>{ar.nav.admin}</Link>}
              </nav>
              <form action={logout}>
                <button className="btn-secondary w-full">{ar.nav.logout}</button>
              </form>
            </>
          ) : (
            <>
              <p>{ar.nav.guestBlockedDesc}</p>
              <Link className="menu-item block" href="/" prefetch={false} onClick={() => setOpen(false)}>{ar.nav.mushaf}</Link>
              <Link className="btn-primary w-full" href="/login" prefetch={false} onClick={() => setOpen(false)}>
                {ar.nav.login}
              </Link>
              <Link className="btn-secondary w-full" href="/register" prefetch={false} onClick={() => setOpen(false)}>
                {ar.nav.register}
              </Link>
            </>
          )}
        </Sheet>
      )}
    </div>
  );
}
