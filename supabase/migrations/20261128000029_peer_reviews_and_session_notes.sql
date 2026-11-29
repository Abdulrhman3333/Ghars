-- Multi-teacher peer review, escalation chains, and main session notes/observations.

alter table public.mushaf_sessions
  add column if not exists general_notes text
    check (general_notes is null or char_length(btrim(general_notes)) between 1 and 4000);

create table if not exists public.session_peer_reviews (
  id             uuid primary key default gen_random_uuid(),
  session_id     uuid not null references public.mushaf_sessions(id) on delete cascade,
  step_order     smallint not null default 1 check (step_order >= 1),
  requester_id   uuid not null references public.users(id) on delete cascade,
  reviewer_id    uuid not null references public.users(id) on delete cascade,
  status         text not null default 'pending'
    check (status in ('pending', 'approved', 'annotated_returned', 'escalated')),
  notes          text check (notes is null or char_length(btrim(notes)) between 1 and 4000),
  created_at     timestamptz not null default now(),
  completed_at   timestamptz,
  check (requester_id <> reviewer_id)
);

create index if not exists session_peer_reviews_session_idx
  on public.session_peer_reviews(session_id, step_order);
create index if not exists session_peer_reviews_reviewer_idx
  on public.session_peer_reviews(reviewer_id, status);

alter table public.session_peer_reviews enable row level security;
revoke all on table public.session_peer_reviews from anon, authenticated;
grant select, insert, update on table public.session_peer_reviews to authenticated;

-- Helper: returns true if the user is either the session's listener or a peer reviewer in the chain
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
  )
  or exists (
    select 1
    from public.session_peer_reviews pr
    where pr.session_id = p_session_id
      and (pr.reviewer_id = p_user_id or pr.requester_id = p_user_id)
  );
$$;

-- Helper: returns true if the user is currently allowed to add/remove marks or voice corrections on the session
create or replace function private.can_edit_session_review(p_session_id uuid, p_user_id uuid)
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
      and (
        (s.session_flow = 'teacher_marks' and s.state = 'draft')
        or (s.session_flow = 'reciter_review' and s.state = 'teacher_review')
      )
  )
  or exists (
    select 1
    from public.session_peer_reviews pr
    where pr.session_id = p_session_id
      and pr.reviewer_id = p_user_id
      and pr.status = 'pending'
  );
$$;

revoke all on function private.is_session_reviewer(uuid, uuid) from public, anon;
revoke all on function private.can_edit_session_review(uuid, uuid) from public, anon;
grant execute on function private.is_session_reviewer(uuid, uuid) to authenticated;
grant execute on function private.can_edit_session_review(uuid, uuid) to authenticated;

-- RLS on session_peer_reviews
drop policy if exists session_peer_reviews_select on public.session_peer_reviews;
create policy session_peer_reviews_select on public.session_peer_reviews
  for select to authenticated using (
    public.is_admin()
    or requester_id = public.current_profile_id()
    or reviewer_id = public.current_profile_id()
    or exists (
      select 1 from public.mushaf_sessions s
      where s.id = session_peer_reviews.session_id
        and (s.reciter_id = public.current_profile_id() or s.listener_id = public.current_profile_id())
    )
  );

drop policy if exists session_peer_reviews_insert on public.session_peer_reviews;
create policy session_peer_reviews_insert on public.session_peer_reviews
  for insert to authenticated with check (
    requester_id = public.current_profile_id()
    and reviewer_id <> public.current_profile_id()
    and private.is_session_reviewer(session_id, public.current_profile_id())
  );

drop policy if exists session_peer_reviews_update on public.session_peer_reviews;
create policy session_peer_reviews_update on public.session_peer_reviews
  for update to authenticated
  using (reviewer_id = public.current_profile_id())
  with check (reviewer_id = public.current_profile_id());

-- Allow peer reviewers in the chain to read the session, its audio, its segments, its marks, and its word corrections
drop policy if exists sessions_select on public.mushaf_sessions;
create policy sessions_select on public.mushaf_sessions
  for select to authenticated using (
    (reciter_id = public.current_profile_id()
      and (state <> 'draft' or session_flow = 'reciter_review'))
    or (
      listener_id = public.current_profile_id()
      and (session_flow = 'teacher_marks' or state <> 'draft')
    )
    or private.is_session_reviewer(id, public.current_profile_id())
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

drop policy if exists session_audio_select on public.session_audio_recordings;
create policy session_audio_select on public.session_audio_recordings
  for select to authenticated using (
    public.is_admin()
    or private.is_session_reviewer(session_id, public.current_profile_id())
    or exists (
      select 1 from public.mushaf_sessions s
      where s.id = session_audio_recordings.session_id
        and s.reciter_id = public.current_profile_id()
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
          or private.is_session_reviewer(s.id, public.current_profile_id())
        )
    )
  );

-- Update guard_error_insert and mushaf_errors policies so active peer reviewers can add/remove marks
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
    if not private.can_edit_session_review(new.session_id, new.marker_id) then
      raise exception 'errors can only be added during an editable review';
    end if;
    if new.reciter_id is distinct from s.reciter_id then
      raise exception 'error does not match the session reciter';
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
      or private.can_edit_session_review(session_id, public.current_profile_id())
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
      session_id is not null
      and private.can_edit_session_review(session_id, public.current_profile_id())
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
    or (session_id is not null and private.is_session_reviewer(session_id, public.current_profile_id()))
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
            and (s.session_flow = 'reciter_marks' or s.session_flow = 'teacher_marks' or s.state = 'returned')
        )
      )
    )
    or public.is_admin()
  );

-- Update word corrections guard and policies so peer reviewers can also record & hear word corrections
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
     or v_session.reciter_id is distinct from new.reciter_id
     or new.marker_id is distinct from public.current_profile_id()
     or not private.can_edit_session_review(new.session_id, new.marker_id) then
    raise exception 'word corrections can only be recorded by an active reviewer';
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

drop policy if exists session_word_corrections_select on public.session_word_corrections;
create policy session_word_corrections_select on public.session_word_corrections
  for select to authenticated using (
    public.is_admin()
    or private.is_session_reviewer(session_id, public.current_profile_id())
    or (
      reciter_id = public.current_profile_id()
      and exists (
        select 1 from public.mushaf_sessions s
        where s.id = session_word_corrections.session_id
          and (s.state = 'returned' or s.state = 'accepted' or s.state = 'awaiting_reciter_approval')
      )
    )
  );

drop policy if exists session_word_corrections_insert on public.session_word_corrections;
create policy session_word_corrections_insert on public.session_word_corrections
  for insert to authenticated with check (
    marker_id = public.current_profile_id()
    and private.can_edit_session_review(session_id, public.current_profile_id())
  );

drop policy if exists session_word_corrections_delete on public.session_word_corrections;
create policy session_word_corrections_delete on public.session_word_corrections
  for delete to authenticated using (
    public.is_admin()
    or (
      marker_id = public.current_profile_id()
      and private.can_edit_session_review(session_id, public.current_profile_id())
    )
  );

drop policy if exists session_word_correction_audio_select on storage.objects;
create policy session_word_correction_audio_select on storage.objects
  for select to authenticated using (
    bucket_id = 'audio'
    and exists (
      select 1
      from public.session_word_corrections c
      join public.mushaf_sessions s on s.id = c.session_id
      where c.storage_path = storage.objects.name
        and (
          private.is_session_reviewer(s.id, public.current_profile_id())
          or (
            s.reciter_id = public.current_profile_id()
            and (s.state = 'returned' or s.state = 'accepted' or s.state = 'awaiting_reciter_approval')
          )
        )
    )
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
            or private.is_session_reviewer(s.id, public.current_profile_id())
          )
      )
    )
  );

-- Allow participants in peer reviews to see each other's public user_code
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
