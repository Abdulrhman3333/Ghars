-- Keep the old roster and unlinked pupils intact, including private correction books.
-- Retire both direct table access and the two security-definer entry points.
begin;
set local lock_timeout = '5s';
revoke all on public.circles, public.circle_students, public.roster_requests, public.roster_books
  from public, anon, authenticated;
revoke all on function public.my_roster_requests(), public.accept_roster_request(uuid)
  from public, anon, authenticated;

-- Report aggregate counts only. No names, new accounts or automatic links.
do $$
declare pupils bigint; books bigint;
begin
  select count(distinct s.id), count(b.id) into pupils, books
    from public.circle_students s left join public.roster_books b on b.student_id=s.id
    where s.person_id is null;
  raise notice 'Retained unlinked pupils: %, private books: %', pupils, books;
end $$;
commit;
