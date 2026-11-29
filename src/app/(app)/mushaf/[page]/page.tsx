import { notFound } from 'next/navigation';
import { getOptionalProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { loadMushafPage } from '@/lib/mushaf/load';
import { loadMarks } from '@/lib/mushaf/marks';
import { buildPageModel } from '@/lib/mushaf/model';
import { MushafView } from '@/components/mushaf/mushaf-view';
import type { QuickContactOption } from '@/components/mushaf/quick-mushaf-recorder';

export default async function SelfMushafPage({ params }: { params: Promise<{ page: string }> }) {
  const { page: raw } = await params;
  const page = Number(raw);
  if (!Number.isInteger(page) || page < 1 || page > 604) notFound();

  const [me, loaded] = await Promise.all([getOptionalProfile(), loadMushafPage(page)]);
  if (!loaded) notFound();

  const lines = buildPageModel(loaded.input);
  let initialMarks: Awaited<ReturnType<typeof loadMarks>> = [];
  let contacts: QuickContactOption[] = [];

  if (me) {
    const supabase = await createClient();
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
  );
}

