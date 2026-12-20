begin;
-- The reviewer's unfinished notes never appear in the student's original submission.
alter table public.session_positions add column settings jsonb check(jsonb_typeof(settings)='object' and octet_length(settings::text)<=24000),
  add column revision bigint not null default 0;
create function public.save_session_settings(p_session uuid,p_settings jsonb,p_revision bigint)
returns boolean language plpgsql security invoker set search_path='' as $$
declare me uuid:=public.current_profile_id();
begin
  if not exists(select from public.mushaf_sessions s where s.id=p_session and
    (private.can_edit_session_review(s.id,me) or
      (s.reciter_id=me and s.session_flow='reciter_review' and s.state='draft')))
    then raise exception 'inactive session'; end if;
  insert into public.session_positions as pos(session_id,owner_id,settings,revision)
    values(p_session,me,p_settings,p_revision)
    on conflict(session_id,owner_id) do update set settings=excluded.settings,revision=excluded.revision
    where pos.revision<excluded.revision or (pos.revision=excluded.revision and pos.settings=excluded.settings);
  return found;
end $$;

-- A single row lock covers the range, title, marks, result and optional review assignment.
create function public.deliver_session(p_session uuid,p_settings jsonb,p_changes jsonb default '[]',
  p_peer uuid default null,p_recording uuid default null) returns text
language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_profile_id(); s public.mushaf_sessions%rowtype;
  first_word text; last_word text; outcome text; student boolean;
begin
  select * into strict s from public.mushaf_sessions where id=p_session for update;
  student:=s.session_flow='reciter_review' and s.state='draft' and s.reciter_id=me;
  if me is null or not (student or (s.listener_id is not distinct from me and
    ((s.session_flow='teacher_marks' and s.state='draft') or (s.session_flow='reciter_review' and s.state='teacher_review'))))
    then raise exception 'delivery unavailable'; end if;
  if student and (p_recording is null or p_recording is distinct from s.selected_recording)
    then raise exception 'recording changed'; end if;
  select location into strict first_word from public.quran_words where verse_key=p_settings->>'from' order by word_position limit 1;
  select location into strict last_word from public.quran_words where verse_key=p_settings->>'to' order by word_position desc limit 1;
  update public.mushaf_sessions set title=nullif(btrim(p_settings->>'title'),''),
    range_start=first_word,range_end=last_word,range_source=p_settings->>'source',
    general_notes=nullif(btrim(p_settings->>'notes'),'') where id=p_session;
  if student then
    outcome:=public.submit_recitation_session(p_session);
  else
    outcome:=public.finish_correction(p_session,p_changes,p_settings->>'notes',p_peer);
  end if;
  update public.session_positions set settings=null where session_id=p_session and owner_id=me;
  return outcome;
end $$;

create function public.discard_session_draft(p_session uuid) returns text[]
language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_profile_id(); s public.mushaf_sessions%rowtype; paths text[];
begin
  select * into strict s from public.mushaf_sessions where id=p_session for update;
  if me is null then raise exception 'unauthorized'; end if;
  select array_agg(storage_path) into paths from public.session_word_corrections where session_id=p_session and marker_id=me;
  if s.state='draft' and me=(case when s.session_flow='teacher_marks' then s.listener_id else s.reciter_id end) then
    select paths||array_agg(storage_path) into paths from public.session_audio_recordings where session_id=p_session and reciter_id=me;
    delete from public.mushaf_sessions where id=p_session;
  elsif s.state='teacher_review' and me=s.listener_id then
    delete from public.session_word_corrections where session_id=p_session and marker_id=me;
    delete from public.mushaf_errors where session_id=p_session and marker_id=me;
    delete from public.session_flags where session_id=p_session and marker_id=me;
    delete from public.session_positions where session_id=p_session and owner_id=me;
  else raise exception 'not a draft'; end if;
  return coalesce(paths,'{}');
end $$;
revoke all on function public.save_session_settings(uuid,jsonb,bigint), public.deliver_session(uuid,jsonb,jsonb,uuid,uuid),
  public.discard_session_draft(uuid) from public,anon;
grant execute on function public.save_session_settings(uuid,jsonb,bigint), public.deliver_session(uuid,jsonb,jsonb,uuid,uuid),
  public.discard_session_draft(uuid) to authenticated;
commit;
