-- Allow certified teachers, examiners, admins, or users already assigned as a teacher
-- in `progress` to review and correct reciter_review sessions.

create or replace function private.is_certified_teacher(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.progress p
    where p.student_id = p_user_id
      and p.state = 'passed'
  )
  or exists (
    select 1
    from public.progress p
    where p.teacher_id = p_user_id
  )
  or exists (
    select 1
    from public.user_roles r
    where r.user_id = p_user_id
      and r.role in ('admin', 'examiner')
  );
$$;

revoke all on function private.is_certified_teacher(uuid) from public, anon;
grant execute on function private.is_certified_teacher(uuid) to authenticated;
