-- Allow users to see the public user_code of accounts they have named in person_aliases.
-- Column-level privileges already restrict public.users selects to (id, user_code).

drop policy if exists users_select_related on public.users;
create policy users_select_related on public.users
  for select to authenticated using (
    exists (
      select 1 from public.progress p
      where (p.student_id = public.current_profile_id() and p.teacher_id = users.id)
         or (p.teacher_id = public.current_profile_id() and p.student_id = users.id)
    )
    or exists (
      select 1 from public.mushaf_sessions s
      where s.state <> 'draft'
        and (
          (s.reciter_id = public.current_profile_id() and s.listener_id = users.id)
          or (s.listener_id = public.current_profile_id() and s.reciter_id = users.id)
        )
    )
    or exists (
      select 1 from public.mushaf_sessions s
      where s.reciter_id = users.id
        and s.delivery_mode = 'public'
        and s.listener_id is null
        and s.state = 'awaiting_teacher_review'
        and private.is_certified_teacher(public.current_profile_id())
    )
    or exists (
      select 1 from public.exams e
      where e.examiner_id = public.current_profile_id()
        and e.student_id = users.id
    )
    or exists (
      select 1 from public.auto_accept_list a
      where (a.reciter_id = public.current_profile_id() and a.listener_id = users.id)
         or (a.listener_id = public.current_profile_id() and a.reciter_id = users.id)
    )
    or exists (
      select 1 from public.viewer_list v
      where (v.owner_id = public.current_profile_id() and v.viewer_id = users.id)
         or (v.viewer_id = public.current_profile_id() and v.owner_id = users.id)
    )
    or exists (
      select 1 from public.person_aliases pa
      where pa.owner_id = public.current_profile_id()
        and pa.person_id = users.id
    )
  );
