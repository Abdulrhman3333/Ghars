import Link from 'next/link';
import ar from '@/messages/ar.json';
import { DEFAULT_MUSHAF_PAGE } from '@/lib/config';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

type Card = { title: string; desc: string; href?: string };

export default async function HomePage() {
  const me = await getCurrentProfile();
  const supabase = await createClient();

  const [profileRes, passedRes] = await Promise.all([
    supabase.rpc('my_profile'),
    supabase
      .from('progress')
      .select('id', { count: 'exact', head: true })
      .eq('student_id', me.id)
      .eq('state', 'passed'),
  ]);
  const profile = profileRes.data;
  const passedCount = passedRes.count;
  const isCertified = (passedCount ?? 0) > 0;

  const active: Card[] = [
    { ...ar.home.mushaf, href: `/mushaf/${DEFAULT_MUSHAF_PAGE}` },
    { ...ar.home.sessions, href: '/sessions' },
    { ...ar.home.settings, href: '/profile' },
  ];
  if (isCertified) {
    active.push({ ...ar.home.publicSessions, href: '/sessions?public=1' });
  }

  return (
    <div className="space-y-8">
      <section>
        <h1 className="text-2xl font-bold text-gold-dark">
          {ar.home.welcome}، {profile?.name ?? me.user_code}
        </h1>
      </section>

      <section className="space-y-4">
        <h2 className="text-lg font-bold text-ink/80">{ar.home.sections}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {active.map((c) => (
            <Link key={c.title} href={c.href!} className="card transition hover:border-gold">
              <h3 className="font-bold text-gold-dark">{c.title}</h3>
              <p className="mt-1 text-sm text-ink/70">{c.desc}</p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
