begin;
-- Retain old takes privately. Only the selected take is shared on submission.
alter table public.mushaf_sessions add column selected_recording uuid;
create function private.recording_selected(sid uuid,rid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.mushaf_sessions s where s.id=sid
    and (s.selected_recording is null or s.selected_recording=rid))
$$;
revoke all on function private.recording_selected(uuid,uuid) from public,anon;
grant execute on function private.recording_selected(uuid,uuid) to authenticated;
create policy only_selected_take on public.session_audio_recordings as restrictive for select to authenticated
  using (reciter_id=public.current_profile_id() or private.recording_selected(session_id,id));
create policy student_draft_recording on public.session_audio_recordings as restrictive for insert to authenticated
  with check(exists(select from public.mushaf_sessions s where s.id=session_id
    and s.session_flow='reciter_review' and s.state='draft' and s.reciter_id=public.current_profile_id()));

create function private.select_take() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    update public.mushaf_sessions set selected_recording=new.id
      where id=new.session_id and state='draft' and session_flow='reciter_review';
  elsif tg_op='DELETE' then
    update public.mushaf_sessions set selected_recording=null
      where id=old.session_id and selected_recording=old.id and state='draft';
  end if;
  return null;
end $$;
create trigger choose_take after insert or delete on public.session_audio_recordings
  for each row execute function private.select_take();
create function private.guard_selected_take() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.state='draft' and new.state='awaiting_teacher_review' and
     not exists(select from public.session_audio_recordings r where r.session_id=new.id and r.id=new.selected_recording)
    then raise exception 'no selected recording'; end if;
  return new;
end $$;
update public.mushaf_sessions s set selected_recording=(
  select id from public.session_audio_recordings where session_id=s.id order by created_at desc,id desc limit 1
) where state='draft' and session_flow='reciter_review';
create trigger verify_take before update of state on public.mushaf_sessions
  for each row execute function private.guard_selected_take();
-- Commit the recording and its verse boundaries together. Retries use the same id.
create function public.attach_recitation(p_session uuid,p_id uuid,p_path text,p_mime text,p_seconds integer,p_segments jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare me uuid:=public.current_profile_id();
begin
  perform from public.mushaf_sessions where id=p_session and reciter_id=me and state='draft'
    and session_flow='reciter_review' for update;
  if not found then raise exception 'draft unavailable'; end if;
  if not starts_with(p_path,auth.uid()::text||'/session-audio/'||p_session::text||'/'||p_id::text||'.')
    or jsonb_array_length(p_segments)>300 then raise exception 'invalid recording'; end if;
  if exists(select from public.session_audio_recordings where id=p_id and session_id=p_session and storage_path=p_path)
    then return; end if;
  insert into public.session_audio_recordings(id,session_id,reciter_id,storage_path,media_type,duration_seconds)
    values(p_id,p_session,me,p_path,p_mime,p_seconds);
  insert into public.session_verse_segments(recording_id,verse_key,start_ms,end_ms)
    select p_id,item->>'verseKey',(item->>'startMs')::int,(item->>'endMs')::int
    from jsonb_array_elements(p_segments) item;
end $$;
revoke all on function public.attach_recitation(uuid,uuid,text,text,integer,jsonb) from public,anon;
grant execute on function public.attach_recitation(uuid,uuid,text,text,integer,jsonb) to authenticated;
commit;
