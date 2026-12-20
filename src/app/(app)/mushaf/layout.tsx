import { NewSessionForm } from '../sessions/new-session-form';
import { getOptionalProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { ReaderDock } from '@/components/mushaf/reader-dock';

export default async function ReaderLayout({ children }: { children: React.ReactNode }) {
  const me = await getOptionalProfile();
  if (!me)
    return (
      <>
        {children}
        <ReaderDock contacts={[]} />
      </>
    );

  const db = await createClient();
  const [aliases, chapters, markers] = await Promise.all([
    db.from('person_aliases').select('person_id, name').eq('owner_id', me.id).order('name'),
    db.from('chapters').select('id, name_arabic').order('id'),
    db.from('my_reviewers').select('marker_id, user_code'),
  ]);
  const contacts = (aliases.data ?? []).map((person) => ({
    personId: person.person_id as string,
    name: person.name as string,
  }));
  const reviewers = (markers.data ?? [])
    .filter(
      (marker) => marker.marker_id !== me.id && !contacts.some((c) => c.personId === marker.marker_id),
    )
    .map((marker) => ({ personId: marker.marker_id as string, name: '#' + marker.user_code }));

  return (
    <>
      {children}
      <ReaderDock key={me.id} owner={me.id} contacts={contacts} reviewers={reviewers}>
        <NewSessionForm owner={me.id} chapters={chapters.data ?? []} contacts={aliases.data ?? []} />
      </ReaderDock>
    </>
  );
}
