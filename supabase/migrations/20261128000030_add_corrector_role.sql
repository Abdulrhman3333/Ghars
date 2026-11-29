-- Add 'corrector' role for general public queue reviewers, and include it in private.is_certified_teacher.

alter table public.user_roles
  drop constraint if exists user_roles_role_check,
  add constraint user_roles_role_check
    check (role in ('admin', 'examiner', 'corrector'));

create or replace function public.grant_role_by_email(p_email text, p_role text) returns void
language plpgsql security definer set search_path = public as
$$
declare
  v_target uuid;
begin
  if p_role not in ('admin', 'examiner', 'corrector') then
    raise exception 'unknown role %', p_role;
  end if;
  if exists (select 1 from public.user_roles where role = 'admin')
     and not public.is_admin() then
    raise exception 'only an admin can grant roles';
  end if;
  select id into v_target from public.users where email = p_email;
  if v_target is null then
    raise exception 'no user with email %', p_email;
  end if;
  insert into public.user_roles (user_id, role, granted_by)
  values (v_target, p_role, public.current_profile_id())
  on conflict (user_id, role) do nothing;
end;
$$;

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
      and r.role in ('admin', 'examiner', 'corrector')
  );
$$;

revoke all on function private.is_certified_teacher(uuid) from public, anon;
grant execute on function private.is_certified_teacher(uuid) to authenticated;
