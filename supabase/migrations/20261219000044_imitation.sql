begin;

-- The comparison belongs to the submitted take, not to the session's other drafts.
alter table public.session_verse_segments
  add column reference_reader text check (reference_reader in ('husary','minshawy')),
  add column listened_before boolean,
  add constraint imitation_fields_together check ((reference_reader is null) = (listened_before is null));

create or replace function public.attach_recitation(p_session uuid,p_id uuid,p_path text,p_mime text,p_seconds integer,p_segments jsonb)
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
  insert into public.session_verse_segments(recording_id,verse_key,start_ms,end_ms,reference_reader,listened_before)
    select p_id,item->>'verseKey',(item->>'startMs')::int,(item->>'endMs')::int,
      item#>>'{imitation,reader}',(item#>>'{imitation,listened}')::boolean
    from jsonb_array_elements(p_segments) item;
end $$;
commit;
