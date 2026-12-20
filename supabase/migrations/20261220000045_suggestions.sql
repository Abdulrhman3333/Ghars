create table public.suggestions (
  id uuid primary key default gen_random_uuid(),
  author_id uuid default public.current_profile_id() references public.users(id) on delete set null,
  body text not null check (char_length(body) <= 2000 and body ~ '[^[:space:]]'),
  created_at timestamptz not null default now()
);

create index suggestions_inbox_idx on public.suggestions (created_at desc, id desc);
create index suggestions_author_idx on public.suggestions (author_id);

alter table public.suggestions enable row level security;
revoke all on public.suggestions from public, anon, authenticated;
grant insert (body), select on public.suggestions to authenticated;

create policy suggestions_submit on public.suggestions
  for insert to authenticated with check (author_id = (select public.current_profile_id()));

create policy suggestions_read_admin on public.suggestions
  for select to authenticated using ((select public.is_admin()));
