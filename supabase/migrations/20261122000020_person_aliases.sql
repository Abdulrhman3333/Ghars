-- 0020 · named recitation partners and optional session ranges.
-- Names in person_aliases are private to the account that created them.

create table public.person_aliases (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.users(id) on delete cascade,
  person_id   uuid not null references public.users(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 2 and 100),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner_id, person_id),
  check (owner_id <> person_id)
);

create index person_aliases_owner_idx on public.person_aliases(owner_id);

create trigger person_aliases_set_updated_at
  before update on public.person_aliases
  for each row execute function public.set_updated_at();

alter table public.person_aliases enable row level security;

create policy person_aliases_select_own on public.person_aliases
  for select to authenticated
  using (owner_id = public.current_profile_id());

create policy person_aliases_insert_own on public.person_aliases
  for insert to authenticated
  with check (owner_id = public.current_profile_id());

create policy person_aliases_update_own on public.person_aliases
  for update to authenticated
  using (owner_id = public.current_profile_id())
  with check (owner_id = public.current_profile_id());

create policy person_aliases_delete_own on public.person_aliases
  for delete to authenticated
  using (owner_id = public.current_profile_id());
