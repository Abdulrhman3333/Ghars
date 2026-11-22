-- Session foundations for reciter-submitted reviews.
-- The existing listener-marked flow remains available for sessions already in the app.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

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
  );
$$;

revoke all on function private.is_certified_teacher(uuid) from public, anon;
grant execute on function private.is_certified_teacher(uuid) to authenticated;

alter table public.mushaf_sessions
  alter column listener_id drop not null,
  add column start_page smallint not null default 1
    check (start_page between 1 and 604),
  add column delivery_mode text not null default 'direct'
    check (delivery_mode in ('direct', 'public')),
  add column session_flow text not null default 'teacher_marks'
    check (session_flow in ('teacher_marks', 'reciter_review'));

alter table public.mushaf_sessions
  drop constraint if exists mushaf_sessions_state_check,
  add constraint mushaf_sessions_state_check
    check (state in (
      'draft',
      'awaiting_reciter_approval',
      'accepted',
      'rejected',
      'awaiting_teacher_review',
      'teacher_review',
      'returned'
    )),
  add constraint mushaf_sessions_delivery_target_check
    check (delivery_mode = 'public' or listener_id is not null),
  add constraint mushaf_sessions_flow_delivery_check
    check (
      (session_flow = 'reciter_review' or delivery_mode = 'direct')
      and (delivery_mode <> 'public' or session_flow = 'reciter_review')
    );

insert into public.session_allowed_transitions (from_state, to_state) values
  ('draft', 'awaiting_teacher_review'),
  ('awaiting_teacher_review', 'teacher_review'),
  ('teacher_review', 'returned')
on conflict do nothing;

create or replace function public.guard_session_update() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.reciter_id is distinct from old.reciter_id
     or new.delivery_mode is distinct from old.delivery_mode
     or new.session_flow is distinct from old.session_flow
     or new.start_page is distinct from old.start_page then
    raise exception 'session: identity and start page are immutable';
  end if;

  if new.listener_id is distinct from old.listener_id
     and not (
       old.delivery_mode = 'public'
       and old.listener_id is null
       and new.listener_id = public.current_profile_id()
       and old.state = 'awaiting_teacher_review'
       and new.state = 'teacher_review'
       and private.is_certified_teacher(new.listener_id)
     ) then
    raise exception 'session: listener can only be assigned by an eligible public-session claim';
  end if;

  if new.state is distinct from old.state and not exists (
    select 1
    from public.session_allowed_transitions
    where from_state = old.state
      and to_state = new.state
  ) then
    raise exception 'session: invalid state transition % -> %', old.state, new.state;
  end if;

  return new;
end;
$$;

-- Teacher-marked drafts are private to the listener. New reciter-review drafts
-- are visible to their reciter so they can record and submit them.
drop policy if exists sessions_select on public.mushaf_sessions;
create policy sessions_select on public.mushaf_sessions
  for select to authenticated using (
    (reciter_id = public.current_profile_id()
      and (state <> 'draft' or session_flow = 'reciter_review'))
    or (
      listener_id = public.current_profile_id()
      and (session_flow = 'teacher_marks' or state <> 'draft')
    )
    or public.is_admin()
    or (
      delivery_mode = 'public'
      and listener_id is null
      and state = 'awaiting_teacher_review'
      and private.is_certified_teacher(public.current_profile_id())
    )
    or (
      state <> 'draft'
      and exists (
        select 1 from public.viewer_list v
        where v.viewer_id = public.current_profile_id()
          and v.state = 'accepted'
          and v.owner_id = mushaf_sessions.reciter_id
      )
    )
  );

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
          and private.is_certified_teacher(listener_id)
        )
      )
    )
  );

drop policy if exists session_audio_select on public.session_audio_recordings;
create policy session_audio_select on public.session_audio_recordings
  for select to authenticated using (
    public.is_admin()
    or exists (
      select 1 from public.mushaf_sessions s
      where s.id = session_audio_recordings.session_id
        and (
          s.reciter_id = public.current_profile_id()
          or (
            s.listener_id = public.current_profile_id()
            and (s.session_flow = 'teacher_marks' or s.state <> 'draft')
          )
        )
    )
  );

drop policy if exists session_segments_select on public.session_verse_segments;
create policy session_segments_select on public.session_verse_segments
  for select to authenticated using (
    public.is_admin()
    or exists (
      select 1
      from public.session_audio_recordings r
      join public.mushaf_sessions s on s.id = r.session_id
      where r.id = session_verse_segments.recording_id
        and (
          s.reciter_id = public.current_profile_id()
          or (
            s.listener_id = public.current_profile_id()
            and (s.session_flow = 'teacher_marks' or s.state <> 'draft')
          )
        )
    )
  );

-- Keep the existing restricted profile-column grants; this policy only permits
-- eligible reviewers to see a public-queue submitter's public user_code.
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
  );

-- Marking remains available in legacy listener drafts; the new teacher marks
-- only after a reciter has submitted and the teacher has started review.
create or replace function public.guard_error_insert() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.mushaf_sessions%rowtype;
begin
  if new.location like '1:1:%' then
    raise exception 'bismillah is not markable';
  end if;

  if new.session_id is not null then
    select * into s from public.mushaf_sessions where id = new.session_id;
    if not found then
      raise exception 'session not found';
    end if;
    if not (
      (s.session_flow = 'teacher_marks' and s.state = 'draft')
      or (s.session_flow = 'reciter_review' and s.state = 'teacher_review')
    ) then
      raise exception 'errors can only be added during an editable review';
    end if;
    if new.marker_id is distinct from s.listener_id
       or new.reciter_id is distinct from s.reciter_id then
      raise exception 'error does not match the session participants';
    end if;
  end if;
  return new;
end;
$$;

drop policy if exists errors_insert on public.mushaf_errors;
create policy errors_insert on public.mushaf_errors
  for insert to authenticated with check (
    marker_id = public.current_profile_id()
    and (
      (session_id is null and reciter_id = public.current_profile_id())
      or exists (
        select 1 from public.mushaf_sessions s
        where s.id = mushaf_errors.session_id
          and s.listener_id = public.current_profile_id()
          and (
            (s.session_flow = 'teacher_marks' and s.state = 'draft')
            or (s.session_flow = 'reciter_review' and s.state = 'teacher_review')
          )
      )
    )
  );

drop policy if exists errors_delete on public.mushaf_errors;
create policy errors_delete on public.mushaf_errors
  for delete to authenticated using (
    public.is_admin()
    or (
      session_id is null
      and reciter_id = public.current_profile_id()
    )
    or (
      marker_id = public.current_profile_id()
      and exists (
        select 1 from public.mushaf_sessions s
        where s.id = mushaf_errors.session_id
          and s.listener_id = public.current_profile_id()
          and (
            (s.session_flow = 'teacher_marks' and s.state = 'draft')
            or (s.session_flow = 'reciter_review' and s.state = 'teacher_review')
          )
      )
    )
    or (
      reciter_id = public.current_profile_id()
      and exists (
        select 1 from public.mushaf_sessions s
        where s.id = mushaf_errors.session_id
          and s.session_flow = 'teacher_marks'
          and s.state = 'accepted'
      )
    )
  );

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
    or exists (
      select 1 from public.mushaf_sessions s
      where s.id = mushaf_errors.session_id
        and s.listener_id = public.current_profile_id()
    )
    or (
      exists (
        select 1 from public.viewer_list v
        where v.viewer_id = public.current_profile_id()
          and v.state = 'accepted'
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

-- New sessions must be recorded before submission; lock audio and verse
-- boundaries once the reciter sends the session.
drop policy if exists session_audio_insert_reciter on public.session_audio_recordings;
create policy session_audio_insert_reciter on public.session_audio_recordings
  for insert to authenticated with check (
    reciter_id = public.current_profile_id()
    and exists (
        select 1 from public.mushaf_sessions s
        where s.id = session_audio_recordings.session_id
        and s.reciter_id = public.current_profile_id()
        and (s.session_flow = 'teacher_marks' or s.state = 'draft')
    )
  );

drop policy if exists session_audio_delete_reciter on public.session_audio_recordings;
create policy session_audio_delete_reciter on public.session_audio_recordings
  for delete to authenticated using (
    public.is_admin()
    or (
      reciter_id = public.current_profile_id()
      and exists (
        select 1 from public.mushaf_sessions s
        where s.id = session_audio_recordings.session_id
          and (s.session_flow = 'teacher_marks' or s.state = 'draft')
      )
    )
  );

drop policy if exists session_segments_insert_reciter on public.session_verse_segments;
create policy session_segments_insert_reciter on public.session_verse_segments
  for insert to authenticated with check (
    exists (
      select 1 from public.session_audio_recordings r
      join public.mushaf_sessions s on s.id = r.session_id
      where r.id = session_verse_segments.recording_id
        and r.reciter_id = public.current_profile_id()
        and s.reciter_id = public.current_profile_id()
        and (s.session_flow = 'teacher_marks' or s.state = 'draft')
    )
  );

drop policy if exists session_segments_delete_reciter on public.session_verse_segments;
create policy session_segments_delete_reciter on public.session_verse_segments
  for delete to authenticated using (
    public.is_admin()
    or exists (
      select 1 from public.session_audio_recordings r
      join public.mushaf_sessions s on s.id = r.session_id
      where r.id = session_verse_segments.recording_id
        and r.reciter_id = public.current_profile_id()
        and (s.session_flow = 'teacher_marks' or s.state = 'draft')
    )
  );

create table public.session_word_corrections (
  id               uuid primary key default gen_random_uuid(),
  session_id       uuid not null references public.mushaf_sessions(id) on delete cascade,
  reciter_id       uuid not null references public.users(id) on delete cascade,
  marker_id        uuid not null references public.users(id),
  location         text not null references public.quran_words(location),
  storage_path     text not null unique check (char_length(storage_path) between 1 and 500),
  media_type       text not null check (
    media_type in ('audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/ogg', 'audio/webm')
  ),
  duration_seconds smallint not null check (duration_seconds between 1 and 60),
  note             text check (note is null or char_length(btrim(note)) between 1 and 1000),
  created_at       timestamptz not null default now()
);

create index session_word_corrections_session_idx
  on public.session_word_corrections(session_id, location, created_at);

alter table public.session_word_corrections enable row level security;
revoke all on table public.session_word_corrections from anon, authenticated;
grant select, insert, delete on table public.session_word_corrections to authenticated;

create or replace function private.guard_session_word_correction() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.mushaf_sessions%rowtype;
  v_prefix text;
begin
  select * into v_session
  from public.mushaf_sessions s
  where s.id = new.session_id;

  if not found
     or v_session.session_flow <> 'reciter_review'
     or v_session.state <> 'teacher_review'
     or v_session.listener_id is distinct from new.marker_id
     or v_session.reciter_id is distinct from new.reciter_id
     or new.marker_id is distinct from public.current_profile_id() then
    raise exception 'word corrections can only be recorded by the active teacher';
  end if;

  if new.location like '1:1:%' then
    raise exception 'bismillah cannot have a word correction';
  end if;

  v_prefix := auth.uid()::text || '/session-corrections/' || new.session_id::text || '/';
  if left(new.storage_path, char_length(v_prefix)) <> v_prefix then
    raise exception 'word correction audio must be stored in the teacher''s session folder';
  end if;

  return new;
end;
$$;

create trigger session_word_corrections_guard
  before insert on public.session_word_corrections
  for each row execute function private.guard_session_word_correction();
revoke all on function private.guard_session_word_correction() from public, anon, authenticated;

create policy session_word_corrections_select on public.session_word_corrections
  for select to authenticated using (
    public.is_admin()
    or (
      marker_id = public.current_profile_id()
      and exists (
        select 1 from public.mushaf_sessions s
        where s.id = session_word_corrections.session_id
          and s.listener_id = public.current_profile_id()
          and s.session_flow = 'reciter_review'
      )
    )
    or (
      reciter_id = public.current_profile_id()
      and exists (
        select 1 from public.mushaf_sessions s
        where s.id = session_word_corrections.session_id
          and s.state = 'returned'
      )
    )
  );

create policy session_word_corrections_insert on public.session_word_corrections
  for insert to authenticated with check (
    marker_id = public.current_profile_id()
    and exists (
      select 1 from public.mushaf_sessions s
      where s.id = session_word_corrections.session_id
        and s.reciter_id = session_word_corrections.reciter_id
        and s.listener_id = public.current_profile_id()
        and s.session_flow = 'reciter_review'
        and s.state = 'teacher_review'
    )
  );

create policy session_word_corrections_delete on public.session_word_corrections
  for delete to authenticated using (
    public.is_admin()
    or (
      marker_id = public.current_profile_id()
      and exists (
        select 1 from public.mushaf_sessions s
        where s.id = session_word_corrections.session_id
          and s.listener_id = public.current_profile_id()
          and s.state = 'teacher_review'
      )
    )
  );

create policy session_word_correction_audio_select on storage.objects
  for select to authenticated using (
    bucket_id = 'audio'
    and exists (
      select 1
      from public.session_word_corrections c
      join public.mushaf_sessions s on s.id = c.session_id
      where c.storage_path = storage.objects.name
        and (
          s.listener_id = public.current_profile_id()
          or (s.reciter_id = public.current_profile_id() and s.state = 'returned')
        )
    )
  );

create policy session_word_correction_audio_insert on storage.objects
  for insert to authenticated with check (
    bucket_id = 'audio'
    and (storage.foldername(name))[1] = auth.uid()::text
    and (storage.foldername(name))[2] = 'session-corrections'
  );

drop policy if exists session_audio_select_storage on storage.objects;
create policy session_audio_select_storage on storage.objects
  for select to authenticated using (
    bucket_id = 'audio'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_admin()
      or exists (
        select 1
        from public.session_audio_recordings r
        join public.mushaf_sessions s on s.id = r.session_id
        where r.storage_path = storage.objects.name
          and (
            s.reciter_id = public.current_profile_id()
            or (
              s.listener_id = public.current_profile_id()
              and (s.session_flow = 'teacher_marks' or s.state <> 'draft')
            )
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
       or not private.is_certified_teacher(v_session.listener_id) then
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
    if v_session.listener_id is distinct from v_me
       or not private.is_certified_teacher(v_me) then
      raise exception 'only the assigned eligible teacher can review this session';
    end if;
    update public.mushaf_sessions
    set state = 'teacher_review'
    where id = v_session.id;
  else
    if not private.is_certified_teacher(v_me)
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

create or replace function public.return_session_to_reciter(p_session_id uuid)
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
     or v_session.listener_id is distinct from v_me
     or v_session.state <> 'teacher_review' then
    raise exception 'only the active teacher can return this session';
  end if;

  update public.mushaf_sessions
  set state = 'returned', responded_at = now()
  where id = v_session.id;
  perform public.notify(
    v_session.reciter_id,
    'session_reviewed',
    jsonb_build_object('session_id', v_session.id)
  );

  return 'returned';
end;
$$;

revoke execute on function public.submit_recitation_session(uuid) from public, anon;
revoke execute on function public.start_session_review(uuid) from public, anon;
revoke execute on function public.return_session_to_reciter(uuid) from public, anon;
grant execute on function public.submit_recitation_session(uuid) to authenticated;
grant execute on function public.start_session_review(uuid) to authenticated;
grant execute on function public.return_session_to_reciter(uuid) to authenticated;

-- Do not allow participants to delete audio files after a submitted session or
-- a returned word correction has become part of its review record.
drop policy if exists session_audio_delete_storage on storage.objects;
drop policy if exists audio_delete on storage.objects;
create policy audio_delete on storage.objects
  for delete to authenticated using (
    bucket_id = 'audio'
    and (
      public.is_admin()
      or (
        (storage.foldername(name))[1] = auth.uid()::text
        and not exists (
          select 1
          from public.session_audio_recordings r
          join public.mushaf_sessions s on s.id = r.session_id
          where r.storage_path = storage.objects.name
            and s.session_flow = 'reciter_review'
            and s.state <> 'draft'
        )
        and not exists (
          select 1
          from public.session_word_corrections c
          join public.mushaf_sessions s on s.id = c.session_id
          where c.storage_path = storage.objects.name
            and s.state = 'returned'
        )
      )
    )
  );
