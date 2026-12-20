-- Keep archive and retirement atomic even when the runner executes statements individually.
begin;
set local lock_timeout = '5s';
-- A failed earlier run may have created the empty schema before reaching the lock.
create schema if not exists ghars_archive;
revoke all on schema ghars_archive from public, anon, authenticated, service_role;
lock table public.user_roles, public.notifications, public.invites, public.exams,
  public.progress, public.progress_state_history, public.exam_allowed_transitions,
  public.progress_allowed_transitions in access exclusive mode;

-- Independent snapshots survive deletion of a live account. Abort on count mismatch.
do $archive$
declare
  source_name text;
  predicate text;
  expected bigint;
  copied bigint;
begin
  foreach source_name in array array['progress','progress_state_history','exams',
    'progress_allowed_transitions','exam_allowed_transitions','invites','user_roles','notifications']
  loop
    predicate := case source_name
      when 'user_roles' then $p$role = 'examiner'$p$
      when 'notifications' then $p$kind in ('exam_scheduled','exam_result','exam_nomination',
        'juz_passed','student_assigned','teacher_assigned','invite_accepted')$p$
      else 'true' end;
    execute format('select count(*) from public.%I where %s',source_name,predicate) into expected;
    execute format('create table ghars_archive.%I as select * from public.%I where %s',
      source_name,source_name,predicate);
    execute format('alter table ghars_archive.%I enable row level security',source_name);
    execute format('select count(*) from ghars_archive.%I',source_name) into copied;
    if copied <> expected then raise exception 'Archive mismatch for %', source_name; end if;
    raise notice 'Archived % rows from %', copied, source_name;
  end loop;
end $archive$;
revoke all on all tables in schema ghars_archive from public, anon, authenticated, service_role;

delete from public.notifications n using ghars_archive.notifications a where n.id = a.id;
delete from public.user_roles where role = 'examiner';
alter table public.user_roles drop constraint user_roles_role_check,
  add constraint user_roles_role_check check (role in ('admin','corrector'));

create or replace function public.grant_role_by_email(p_email text, p_role text) returns void
language plpgsql security definer set search_path = public as
$$
declare
  v_target uuid;
begin
  if p_role not in ('admin', 'corrector') then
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

-- Keep the old helper signature for the session trigger and queue policies.
create or replace function private.is_certified_teacher(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select from public.user_roles where user_id = p_user_id and role = 'corrector');
$$;

create or replace function public.can_chat_with(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select from public.mushaf_sessions s where s.state <> 'draft'
    and ((s.reciter_id = public.current_profile_id() and s.listener_id = p_user)
      or (s.listener_id = public.current_profile_id() and s.reciter_id = p_user)));
$$;

drop policy if exists users_select_related on public.users;
create policy users_select_related on public.users
  for select to authenticated using (
    exists (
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
      select 1 from public.session_peer_reviews pr
      join public.mushaf_sessions s on s.id = pr.session_id
      where (
        pr.requester_id = public.current_profile_id()
        or pr.reviewer_id = public.current_profile_id()
        or s.listener_id = public.current_profile_id()
        or s.reciter_id = public.current_profile_id()
      )
      and (
        users.id = pr.requester_id
        or users.id = pr.reviewer_id
        or users.id = s.reciter_id
        or users.id = s.listener_id
      )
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

-- Restrict retired objects explicitly. A new dependency must stop this migration.
drop function public.get_lineage_tree(uuid), public.auto_assign_teacher(),
  public.accept_invite(text), public.nominate_for_exam(uuid);
drop view public.v_teacher_eligibility, public.v_lineage_edges;
drop table public.invites, public.progress_state_history, public.exams,
  public.progress, public.exam_allowed_transitions, public.progress_allowed_transitions restrict;
drop function public.guard_progress_update(), public.after_progress_withdraw(),
  public.after_progress_pass(), public.guard_exam_update(), public.sync_progress_from_exam(),
  public.is_examiner();

-- The named recipient must not see a recording before submission.
create or replace function private.is_session_reviewer(p_session_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.mushaf_sessions s
    where s.id = p_session_id
      and s.listener_id = p_user_id
      and (s.session_flow = 'teacher_marks' or s.state <> 'draft')
  )
  or exists (
    select 1
    from public.session_peer_reviews pr
    join public.mushaf_sessions s on s.id = pr.session_id
    where pr.session_id = p_session_id and s.state <> 'draft'
      and (pr.reviewer_id = p_user_id or pr.requester_id = p_user_id)
  );
$$;

drop policy if exists sessions_insert_listener on public.mushaf_sessions;
create policy sessions_insert_listener on public.mushaf_sessions
  for insert to authenticated with check (
    (
      session_flow = 'teacher_marks'
      and delivery_mode = 'direct'
      and listener_id = public.current_profile_id()
      and state = 'draft'
      and reciter_id <> public.current_profile_id()
    )
    or (
      session_flow = 'reciter_review'
      and reciter_id = public.current_profile_id()
      and state = 'draft'
      and (
        (delivery_mode = 'public' and listener_id is null)
        or (
          delivery_mode = 'direct'
          and listener_id is not null
          and listener_id <> reciter_id
        )
      )
    )
  );

create or replace function public.submit_recitation_session(p_session_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.mushaf_sessions%rowtype;
  v_me uuid := public.current_profile_id();
begin
  if v_me is null then
    raise exception 'authentication required';
  end if;

  select * into v_session
  from public.mushaf_sessions s
  where s.id = p_session_id
  for update;
  if not found then
    raise exception 'session not found';
  end if;
  if v_session.session_flow <> 'reciter_review'
     or v_session.reciter_id is distinct from v_me
     or v_session.state <> 'draft' then
    raise exception 'only the reciter can submit a new draft';
  end if;
  if not exists (
    select 1 from public.session_audio_recordings r
    where r.session_id = v_session.id
      and r.reciter_id = v_me
  ) then
    raise exception 'a recitation recording is required';
  end if;

  if v_session.delivery_mode = 'direct' then
    if v_session.listener_id is null
       or v_session.listener_id = v_me then
      raise exception 'the selected reviewer is not eligible';
    end if;
    update public.mushaf_sessions
    set state = 'awaiting_teacher_review', sent_at = now()
    where id = v_session.id;
    perform public.notify(
      v_session.listener_id,
      'session_for_review',
      jsonb_build_object('session_id', v_session.id)
    );
  else
    if v_session.listener_id is not null then
      raise exception 'public session has already been claimed';
    end if;
    update public.mushaf_sessions
    set state = 'awaiting_teacher_review', sent_at = now()
    where id = v_session.id;
  end if;

  return 'awaiting_teacher_review';
end;
$$;

create or replace function public.start_session_review(p_session_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.mushaf_sessions%rowtype;
  v_me uuid := public.current_profile_id();
begin
  if v_me is null then
    raise exception 'authentication required';
  end if;

  select * into v_session
  from public.mushaf_sessions s
  where s.id = p_session_id
  for update;
  if not found
     or v_session.session_flow <> 'reciter_review'
     or v_session.state <> 'awaiting_teacher_review' then
    raise exception 'session is not awaiting review';
  end if;

  if v_session.delivery_mode = 'direct' then
    if v_session.listener_id is distinct from v_me then
      raise exception 'only the assigned reviewer can review this session';
    end if;
    update public.mushaf_sessions
    set state = 'teacher_review'
    where id = v_session.id;
  else
    if v_session.reciter_id = v_me or not private.is_certified_teacher(v_me)
       or (v_session.listener_id is not null and v_session.listener_id is distinct from v_me) then
      raise exception 'only an eligible teacher can claim this public session';
    end if;
    update public.mushaf_sessions
    set listener_id = v_me, state = 'teacher_review'
    where id = v_session.id;
  end if;

  return 'teacher_review';
end;
$$;


-- Preserve existing accepted viewer grants. Audio requires separate owner consent.
alter table public.viewer_list
  add column can_view_errors boolean not null default true,
  add column can_listen boolean not null default false;
drop policy viewer_insert on public.viewer_list;
create policy viewer_insert on public.viewer_list for insert to authenticated
  with check (owner_id = public.current_profile_id() and viewer_id <> owner_id
    and state = 'pending' and responded_at is null);
revoke update on public.viewer_list from authenticated;
grant update (can_view_errors, can_listen) on public.viewer_list to authenticated;
create policy viewer_permissions on public.viewer_list for update to authenticated
  using (owner_id = public.current_profile_id()) with check (owner_id = public.current_profile_id());

-- Constrain updates to the review outcome, never allow changing the linked session.
revoke update on public.session_peer_reviews from authenticated;
grant update (status, notes, completed_at) on public.session_peer_reviews to authenticated;
drop policy if exists errors_select on public.mushaf_errors;
create policy errors_select on public.mushaf_errors
  for select to authenticated using (
    (
      reciter_id = public.current_profile_id()
      and (
        session_id is null
        or exists (
          select 1 from public.mushaf_sessions s
          where s.id = mushaf_errors.session_id
            and s.state <> 'draft'
            and (s.session_flow = 'teacher_marks' or s.state = 'returned')
        )
      )
    )
    or (session_id is not null and private.is_session_reviewer(session_id, public.current_profile_id()))
    or (
      exists (
        select 1 from public.viewer_list v
        where v.viewer_id = public.current_profile_id()
          and v.state = 'accepted' and v.can_view_errors
          and v.owner_id = mushaf_errors.reciter_id
      )
      and (
        session_id is null
        or exists (
          select 1 from public.mushaf_sessions s
          where s.id = mushaf_errors.session_id
            and s.state <> 'draft'
            and (s.session_flow = 'teacher_marks' or s.state = 'returned')
        )
      )
    )
    or public.is_admin()
  );

-- Only completed recordings can be shared with an accepted viewer.

create policy audio_granted_viewer on public.session_audio_recordings
  for select to authenticated using (
    exists (select from public.viewer_list v join public.mushaf_sessions s on s.reciter_id = v.owner_id
      where v.viewer_id = public.current_profile_id() and v.state = 'accepted' and v.can_listen
        and s.id = session_audio_recordings.session_id and s.state in ('accepted','returned'))
  );

create policy audio_granted_viewer_storage on storage.objects
  for select to authenticated using (
    bucket_id = 'audio' and exists (
      select from public.session_audio_recordings r
      join public.mushaf_sessions s on s.id = r.session_id
      join public.viewer_list v on v.owner_id = s.reciter_id
      where r.storage_path = storage.objects.name and s.state in ('accepted','returned')
        and v.viewer_id = public.current_profile_id() and v.state = 'accepted' and v.can_listen
    )
  );

commit;
