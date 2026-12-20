begin;
-- Existing roster_manage checks both the old and the destination circle.
grant update(circle_id) on public.circle_students to authenticated;
revoke update(person_id) on public.circle_students from authenticated;

create table public.roster_books (
 id uuid primary key,
 student_id uuid not null references public.circle_students(id) on delete cascade,
 owner_id uuid not null default public.current_profile_id() references public.users on delete cascade,
 page integer not null check(page between 1 and 604),
 marks jsonb not null check(jsonb_typeof(marks)='array' and pg_column_size(marks)<1000000),
 created_at timestamptz not null default now()
);
create index roster_books_student on public.roster_books(student_id,created_at desc);
alter table public.roster_books enable row level security;
revoke all on public.roster_books from public,anon,authenticated;
grant select,insert on public.roster_books to authenticated;
create policy private_books on public.roster_books for select to authenticated
 using(owner_id=public.current_profile_id());
create policy save_book on public.roster_books for insert to authenticated
 with check(owner_id=public.current_profile_id() and exists(
 select from public.circle_students s join public.circles c on c.id=s.circle_id
 where s.id=student_id and c.owner_id=public.current_profile_id() and s.person_id is null));

create table public.roster_requests (
 student_id uuid primary key references public.circle_students on delete cascade,
 target uuid not null references public.users on delete cascade,
 requester uuid not null default public.current_profile_id() references public.users on delete cascade
);
alter table public.roster_requests enable row level security;
revoke all on public.roster_requests from public,anon,authenticated;
grant select,insert,delete on public.roster_requests to authenticated;
create policy participants on public.roster_requests for select to authenticated using(public.current_profile_id() in (target,requester));
create policy cancel_request on public.roster_requests for delete to authenticated using(public.current_profile_id() in (target,requester));
create policy send_request on public.roster_requests for insert to authenticated
 with check(requester=public.current_profile_id() and target<>requester and exists(
 select from public.circle_students s join public.circles c on c.id=s.circle_id
 where s.id=student_id and c.owner_id=requester and s.person_id is null));

create function public.my_roster_requests() returns table(student_id uuid,student_name text,circle_name text,requester_code text)
language sql stable security definer set search_path='' as $$
 select r.student_id,s.name,c.name,u.user_code::text from public.roster_requests r
 join public.circle_students s on s.id=r.student_id join public.circles c on c.id=s.circle_id
 join public.users u on u.id=r.requester where r.target=public.current_profile_id() and c.owner_id=r.requester;
$$;
create function public.accept_roster_request(p_student uuid) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_profile_id(); sender uuid;
begin
 delete from public.roster_requests where student_id=p_student and target=me returning requester into sender;
 update public.circle_students s set person_id=me from public.circles c
 where s.id=p_student and c.id=s.circle_id and c.owner_id=sender and s.person_id is null;
 if not found then raise exception 'invalid request'; end if;
end $$;
revoke all on function public.accept_roster_request(uuid),public.my_roster_requests() from public,anon;
grant execute on function public.accept_roster_request(uuid),public.my_roster_requests() to authenticated;
commit;
