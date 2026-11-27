-- Relax session_audio_recordings minimum duration from 60 seconds to 1 second
-- so students can record a single verse, a few verses, or a full page.
-- Also allow the reciter to update range_start / range_end on a draft reciter_review session
-- when automatic verse segmentation detects the recited verse span, and support word corrections
-- across both reciter_review and teacher_marks sessions.

alter table public.session_audio_recordings
  drop constraint if exists session_audio_recordings_duration_seconds_check,
  add constraint session_audio_recordings_duration_seconds_check
    check (duration_seconds between 1 and 1200);

drop policy if exists sessions_update_reciter_draft on public.mushaf_sessions;
create policy sessions_update_reciter_draft on public.mushaf_sessions
  for update to authenticated
  using (
    reciter_id = public.current_profile_id()
    and session_flow = 'reciter_review'
    and state = 'draft'
  )
  with check (
    reciter_id = public.current_profile_id()
    and session_flow = 'reciter_review'
    and state = 'draft'
  );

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
     or not (
       (v_session.session_flow = 'reciter_review' and v_session.state = 'teacher_review')
       or (v_session.session_flow = 'teacher_marks' and v_session.state = 'draft')
     )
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

revoke all on function private.guard_session_word_correction() from public, anon, authenticated;

drop policy if exists session_word_corrections_select on public.session_word_corrections;
create policy session_word_corrections_select on public.session_word_corrections
  for select to authenticated using (
    public.is_admin()
    or (
      marker_id = public.current_profile_id()
      and exists (
        select 1 from public.mushaf_sessions s
        where s.id = session_word_corrections.session_id
          and s.listener_id = public.current_profile_id()
      )
    )
    or (
      reciter_id = public.current_profile_id()
      and exists (
        select 1 from public.mushaf_sessions s
        where s.id = session_word_corrections.session_id
          and (
            (s.session_flow = 'reciter_review' and s.state = 'returned')
            or (s.session_flow = 'teacher_marks' and s.state <> 'draft')
          )
      )
    )
  );

drop policy if exists session_word_corrections_insert on public.session_word_corrections;
create policy session_word_corrections_insert on public.session_word_corrections
  for insert to authenticated with check (
    marker_id = public.current_profile_id()
    and exists (
      select 1 from public.mushaf_sessions s
      where s.id = session_word_corrections.session_id
        and s.reciter_id = session_word_corrections.reciter_id
        and s.listener_id = public.current_profile_id()
        and (
          (s.session_flow = 'reciter_review' and s.state = 'teacher_review')
          or (s.session_flow = 'teacher_marks' and s.state = 'draft')
        )
    )
  );

drop policy if exists session_word_corrections_delete on public.session_word_corrections;
create policy session_word_corrections_delete on public.session_word_corrections
  for delete to authenticated using (
    public.is_admin()
    or (
      marker_id = public.current_profile_id()
      and exists (
        select 1 from public.mushaf_sessions s
        where s.id = session_word_corrections.session_id
          and s.listener_id = public.current_profile_id()
          and (
            (s.session_flow = 'reciter_review' and s.state = 'teacher_review')
            or (s.session_flow = 'teacher_marks' and s.state = 'draft')
          )
      )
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
          s.listener_id = public.current_profile_id()
          or (
            s.reciter_id = public.current_profile_id()
            and (
              (s.session_flow = 'reciter_review' and s.state = 'returned')
              or (s.session_flow = 'teacher_marks' and s.state <> 'draft')
            )
          )
        )
    )
  );
