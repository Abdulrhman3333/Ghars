import { notFound } from 'next/navigation';
import ar from '@/messages/ar.json';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { loadMushafPage } from '@/lib/mushaf/load';
import { loadHistory } from '@/lib/mushaf/marks';
import { isAcceptedViewer } from '@/lib/mushaf/viewer-access';
import { buildPageModel } from '@/lib/mushaf/model';
import { MushafView } from '@/components/mushaf/mushaf-view';
import { toArabicDigits } from '@/lib/utils';

export default async function WatchMushafPage({
  params,
}: {
  params: Promise<{ code: string; page: string }>;
}) {
  const { code, page: raw } = await params;
  if (!/^\d{6}$/.test(code)) notFound();
  const page = Number(raw);
  if (!Number.isInteger(page) || page < 1 || page > 604) notFound();

  const me = await getCurrentProfile();
  const supabase = await createClient();

  const { data: ownerData } = await supabase.rpc('lookup_user_by_code', { p_code: code });
  const owner = ownerData as unknown as string | null;
  if (!owner) notFound();
  if (!(await isAcceptedViewer(supabase, owner, me.id, true))) notFound();

  const loaded = await loadMushafPage(page);
  if (!loaded) notFound();

  const lines = buildPageModel(loaded.input);
  const initialMarks = await loadHistory(owner, page);

  return (
    <MushafView
      page={page}
      lines={lines}
      chapterNames={loaded.chapterNames}
      types={loaded.types}
      subtypes={loaded.subtypes}
      initialMarks={initialMarks}
      hrefBase={`/watch/${code}/`}
      sessionId={null}
      localStoreKey={`watch:${me.id}:${owner}`}
      canEdit={false}
      readingNotice={
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1">
          <h1 className="text-sm font-bold text-gold-dark">
            {ar.watch.title} <span className="font-mono" dir="ltr">{toArabicDigits(code)}</span>
          </h1>
          <p className="text-xs font-bold text-amber-brand">{ar.watch.readonlyTag}</p>
        </div>
      }
    />
  );
}
