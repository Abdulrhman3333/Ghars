import { redirect } from 'next/navigation';
import ar from '@/messages/ar.json';
import { createClient } from '@/lib/supabase/server';
import type { ErrorSubtype, ErrorType } from '@/lib/mushaf/load';
import type { Profile } from '@/types';
import { ProfileForm } from './profile-form';
import { CopyCode } from './copy-code';
import { AppearanceSection } from './appearance';
import { ToolbarCustomization } from './toolbar-customization';
import { SuggestionForm } from './suggestion-form';
import { formatArabicDate, toArabicDigits } from '@/lib/utils';

export default async function ProfilePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  // names/emails are private; my_profile() returns the OWN row (migration 0013)
  const { data: profile } = await supabase.rpc('my_profile').single<Profile>();

  if (!profile) {
    return <p className="text-danger">{ar.common.unexpected}</p>;
  }

  const [errorTypesRes, errorSubtypesRes] = await Promise.all([
    supabase.from('error_types').select('id, code, name_ar, color_hex').order('sort'),
    supabase.from('error_subtypes').select('id, error_type_id, code, name_ar, is_quick'),
  ]);
  const errorTypes = (errorTypesRes.data ?? []) as ErrorType[];

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-gold-dark">{ar.nav.settings}</h1>
        <p className="text-sm text-ink/70">{ar.profile.subtitle}</p>
      </header>

      <section className="card space-y-3 text-center">
        <p className="text-sm font-bold text-gold-dark">{ar.profile.yourCode}</p>
        <p className="font-mono text-4xl font-bold tracking-[0.3em] text-ink" dir="ltr">
          {toArabicDigits(profile.user_code)}
        </p>
        <p className="text-xs text-ink/60">{ar.profile.codeHint}</p>
        <CopyCode code={profile.user_code} />
        <p className="text-xs text-ink/50">
          {ar.profile.registeredAt}: {formatArabicDate(profile.register_date)}
        </p>
      </section>

      <ToolbarCustomization owner={profile.id} types={errorTypes} subtypes={(errorSubtypesRes.data ?? []) as ErrorSubtype[]} />

      <section className="card">
        <AppearanceSection errorTypes={errorTypes} />
      </section>

      <section className="card">
        <ProfileForm profile={profile} />
      </section>

      <SuggestionForm />
    </div>
  );
}
