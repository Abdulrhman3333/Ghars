import Link from 'next/link';
import { requireAdmin } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { formatArabicTime, toArabicDigits } from '@/lib/utils';
import ar from '@/messages/ar.json';
import { CopySuggestion } from './copy-suggestion';

const PAGE_SIZE = 25;

export default async function AdminSuggestionsPage({ searchParams }: {
  searchParams: Promise<{ page?: string }>;
}) {
  await requireAdmin();
  const { page: rawPage } = await searchParams;
  const page = typeof rawPage === 'string' && /^[1-9]\d{0,6}$/.test(rawPage) ? Number(rawPage) : 1;
  const offset = (page - 1) * PAGE_SIZE;
  const supabase = await createClient();
  const { data, error } = await supabase.from('suggestions')
    .select('id, body, created_at, sender:users(user_code)')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(offset, offset + PAGE_SIZE)
    .returns<{ id: string; body: string; created_at: string; sender: { user_code: string } | null }[]>();
  const suggestions = (data ?? []).slice(0, PAGE_SIZE);

  return (
    <div className="space-y-5">
      <header className="space-y-2">
        <Link href="/admin" className="text-sm text-gold-dark underline">{ar.admin.title}</Link>
        <h1 className="text-2xl font-bold text-gold-dark">{ar.admin.sections.suggestions.title}</h1>
      </header>
      {error && <p role="alert" className="card text-danger">{ar.suggestions.loadError}</p>}
      {!error && !suggestions.length && <p className="card text-ink/70">{ar.suggestions.empty}</p>}
      {suggestions.length > 0 && (
        <ul className="space-y-3">
          {suggestions.map((suggestion) => (
            <li key={suggestion.id} className="card space-y-3">
              <div className="flex flex-wrap justify-between gap-2 text-sm text-ink/70">
                <span>{suggestion.sender
                  ? <>{ar.suggestions.sender} <bdi>{toArabicDigits(suggestion.sender.user_code)}</bdi></>
                  : ar.suggestions.deletedSender}
                </span>
                <time dateTime={suggestion.created_at}>{formatArabicTime(suggestion.created_at)}</time>
              </div>
              <p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere] text-start">{suggestion.body}</p>
              <CopySuggestion body={suggestion.body} />
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {page > 1 && <Link className="btn-secondary" href={`/admin/suggestions?page=${page - 1}`}>{ar.suggestions.newer}</Link>}
        {(data?.length ?? 0) > PAGE_SIZE && (
          <Link className="btn-secondary" href={`/admin/suggestions?page=${page + 1}`}>{ar.suggestions.older}</Link>
        )}
      </div>
    </div>
  );
}
