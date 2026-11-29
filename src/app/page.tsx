import { notFound } from 'next/navigation';
import { DEFAULT_MUSHAF_PAGE } from '@/lib/config';
import { getOptionalProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { loadMushafPage } from '@/lib/mushaf/load';
import { loadMarks } from '@/lib/mushaf/marks';
import { buildPageModel } from '@/lib/mushaf/model';
import { AppShell } from '@/components/app-shell';
import { MushafView } from '@/components/mushaf/mushaf-view';
import type { QuickContactOption } from '@/components/mushaf/quick-mushaf-recorder';

export default async function LandingPage() {
  const page = DEFAULT_MUSHAF_PAGE;
  const supabase = await createClient();
  const [me, loaded] = await Promise.all([getOptionalProfile(), loadMushafPage(page)]);
  if (!loaded) notFound();

  const { data: roles } = me
    ? await supabase.from('user_roles').select('role')
    : { data: [] as { role: string }[] };
  const isCommittee = (roles ?? []).some((r) => r.role === 'examiner' || r.role === 'admin');
  const isAdmin = (roles ?? []).some((r) => r.role === 'admin');

  const lines = buildPageModel(loaded.input);
  let initialMarks: Awaited<ReturnType<typeof loadMarks>> = [];
  let contacts: QuickContactOption[] = [];

  if (me) {
    const [marksRes, aliasesRes] = await Promise.all([
      loadMarks({ kind: 'self', userId: me.id }, loaded.locations),
      supabase
        .from('person_aliases')
        .select('person_id, name')
        .eq('owner_id', me.id)
        .order('name'),
    ]);
    initialMarks = marksRes;
    const aliasRows = (aliasesRes.data ?? []) as Array<{ person_id: string; name: string }>;
    const personIds = aliasRows.map((a) => a.person_id);
    const { data: usersData } = personIds.length
      ? await supabase.from('users').select('id, user_code').in('id', personIds)
      : { data: [] as Array<{ id: string; user_code: string }> };
    const codeById = new Map((usersData ?? []).map((u) => [u.id, u.user_code]));
    contacts = aliasRows.map((a) => ({
      personId: a.person_id,
      name: a.name,
      code: codeById.get(a.person_id) ?? '',
    }));
  }

  return (
    <AppShell isCommittee={isCommittee} isAdmin={isAdmin} isSignedIn={!!me}>
      <MushafView
        page={page}
        lines={lines}
        chapterNames={loaded.chapterNames}
        types={loaded.types}
        subtypes={loaded.subtypes}
        initialMarks={initialMarks}
        hrefBase="/mushaf/"
        sessionId={null}
        canEdit
        isGuest={!me}
        localStoreKey={me ? `self:${me.id}` : 'guest'}
        contacts={contacts}
      />
    </AppShell>
  );
}

