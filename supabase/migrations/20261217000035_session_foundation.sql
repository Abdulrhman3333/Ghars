-- Extend existing accounts and sessions in place. No implicit access from a saved alias.
begin;
set local lock_timeout='5s';
alter table public.person_aliases
  add column pinned boolean not null default false,
  add column preferred_flow text check (preferred_flow in ('teacher_marks','reciter_review'));

create table public.partner_positions (
  owner_id uuid not null default public.current_profile_id() references public.users on delete cascade,
  partner_id uuid not null references public.users on delete cascade,
  page smallint not null check (page between 1 and 604),
  primary key(owner_id,partner_id), check(owner_id<>partner_id)
);
alter table public.partner_positions enable row level security;
revoke all on public.partner_positions from public,anon,authenticated;
grant select,insert,update,delete on public.partner_positions to authenticated;
create policy own_positions on public.partner_positions for all to authenticated
  using(owner_id=public.current_profile_id()) with check(owner_id=public.current_profile_id());

alter table public.mushaf_sessions
  add column title text check (length(btrim(title)) between 1 and 120),
  add column range_source text check (range_source in ('manual','recording','marks','pages')),
  add constraint ordered_session_range check (
    (range_source is null or (range_start is not null and range_end is not null))
    and (range_start is null or range_end is null or
      string_to_array(range_start,':')::int[] <= string_to_array(range_end,':')::int[])) not valid;
create index session_reciter_feed on public.mushaf_sessions(reciter_id,state,sent_at desc,id desc);
create index session_listener_feed on public.mushaf_sessions(listener_id,state,sent_at desc,id desc);
revoke update on public.mushaf_sessions from authenticated;
grant update(title,range_start,range_end,range_source,start_page,general_notes) on public.mushaf_sessions to authenticated;
create policy edit_teacher_draft on public.mushaf_sessions for update to authenticated
  using (listener_id=public.current_profile_id() and state='draft' and session_flow='teacher_marks')
  with check (listener_id=public.current_profile_id() and state='draft' and session_flow='teacher_marks');
drop policy sessions_delete_draft on public.mushaf_sessions;
create policy sessions_delete_draft on public.mushaf_sessions for delete to authenticated
  using (public.is_admin() or (state='draft' and public.current_profile_id() =
    case when session_flow='teacher_marks' then listener_id else reciter_id end));

-- Separate private resume/seen state for each participant, including parallel reviewers.
create table public.session_positions (
  session_id uuid references public.mushaf_sessions on delete cascade,
  owner_id uuid default public.current_profile_id() references public.users on delete cascade,
  page smallint check(page between 1 and 604),
  seen_at timestamptz,
  primary key(session_id,owner_id)
);
alter table public.session_positions enable row level security;
revoke all on public.session_positions from public,anon,authenticated;
grant select,insert,update,delete on public.session_positions to authenticated;
create policy own_session_position on public.session_positions for all to authenticated
  using(owner_id=public.current_profile_id())
  with check(owner_id=public.current_profile_id() and exists (
    select from public.mushaf_sessions s where s.id=session_positions.session_id
      and (owner_id in (s.reciter_id,s.listener_id) or private.is_session_reviewer(s.id,owner_id))
  ));

-- Old invitations included history. New permissions are opt-in independently.
alter table public.viewer_list
  add column can_view_sessions boolean not null default true,
  add column can_escalate boolean not null default false;
alter table public.viewer_list alter column can_view_sessions set default false,
  alter column can_view_errors set default false;
grant update(can_view_sessions,can_escalate) on public.viewer_list to authenticated;
drop policy sessions_select on public.mushaf_sessions;
create policy sessions_select on public.mushaf_sessions for select to authenticated using (
  public.is_admin() or private.is_session_reviewer(id,public.current_profile_id())
  or (listener_id=public.current_profile_id() and (state<>'draft' or session_flow='teacher_marks'))
  or (reciter_id=public.current_profile_id() and (state<>'draft' or session_flow='reciter_review'))
  or (delivery_mode='public' and listener_id is null and state='awaiting_teacher_review'
    and private.is_certified_teacher(public.current_profile_id()))
  or (state<>'draft' and exists (select from public.viewer_list v
    where v.owner_id=reciter_id and v.viewer_id=public.current_profile_id()
      and v.state='accepted' and v.can_view_sessions))
);

-- Only expose completed recordings with audio consent, even without history access.
insert into public.session_allowed_transitions(from_state,to_state)
  values('awaiting_teacher_review','rejected') on conflict do nothing;
create function public.decline_recitation(p_session uuid) returns void
language plpgsql security definer set search_path='' as $$
declare student uuid;
begin
  update public.mushaf_sessions set state='rejected', responded_at=now()
    where id=p_session and delivery_mode='direct' and session_flow='reciter_review'
      and listener_id=public.current_profile_id() and state='awaiting_teacher_review'
    returning reciter_id into student;
  if not found then raise exception 'request unavailable'; end if;
  perform public.notify(student,'session_response',jsonb_build_object('session_id',p_session,'accepted',false));
end $$;
revoke all on function public.decline_recitation(uuid) from public,anon;
grant execute on function public.decline_recitation(uuid) to authenticated;
create policy hide_declined_audio on public.session_audio_recordings as restrictive for select to authenticated
  using (public.is_admin() or reciter_id=public.current_profile_id() or not exists (
    select from public.mushaf_sessions s where s.id=session_audio_recordings.session_id and s.state='rejected'));
create policy recording_path_matches_owner on public.session_audio_recordings
  as restrictive for insert to authenticated with check (
    starts_with(storage_path,auth.uid()::text||'/session-audio/'||session_id::text||'/')
  );
create function private.can_hear_recording(sid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.mushaf_sessions s join public.viewer_list v on v.owner_id=s.reciter_id
    where s.id=sid and s.state in ('accepted','returned') and v.state='accepted'
      and v.viewer_id=public.current_profile_id() and v.can_listen)
$$;
revoke all on function private.can_hear_recording(uuid) from public,anon;
grant execute on function private.can_hear_recording(uuid) to authenticated;
drop policy audio_granted_viewer on public.session_audio_recordings;
create policy audio_granted_viewer on public.session_audio_recordings for select to authenticated
  using (private.can_hear_recording(session_id));
drop policy audio_granted_viewer_storage on storage.objects;
create policy audio_granted_viewer_storage on storage.objects for select to authenticated
  using (bucket_id='audio' and exists(select from public.session_audio_recordings r
    where r.storage_path=storage.objects.name and private.can_hear_recording(r.session_id)));

-- A zero gap is before the word. A positive gap follows that many base letters.
insert into public.error_types(code,name_ar,color_hex,sort)
values('addition','زيادة','#2563eb',5) on conflict(code) do nothing;
alter table public.mushaf_errors add column gap_index smallint,
  add column mark_note text check(length(btrim(mark_note)) between 1 and 1000);
alter table public.session_word_corrections add column gap_index smallint;
create function private.validate_word_target() returns trigger language plpgsql set search_path='' as $$
declare letters int;
begin
  if new.location like '1:1:%' then raise exception 'unmarkable word'; end if;
  -- Arabic combining marks, Quran annotations and ZWJ stay attached to their base.
  select length(regexp_replace(text_uthmani,
    U&'[\0610-\061A\064B-\065F\0670\06D6-\06DC\06DF-\06E4\06E7\06E8\06EA-\06ED\200D]','','g'))
    into letters from public.quran_words where location=new.location;
  if new.gap_index is not null and (new.gap_index<0 or new.gap_index>=letters) then
    raise exception 'invalid gap';
  end if;
  if tg_table_name='mushaf_errors' then
    if (new.gap_index is not null) <> exists(select from public.error_types where id=new.error_type_id and code='addition')
      or (new.gap_index is not null and new.letter_indexes is not null) then raise exception 'invalid addition'; end if;
    if new.letter_indexes is not null and (cardinality(new.letter_indexes)=0 or exists(
      select from unnest(new.letter_indexes) i where i is null or i<0 or i>=letters
    )) then raise exception 'invalid letter'; end if;
  end if;
  return new;
end $$;
create trigger check_mark_target before insert on public.mushaf_errors
  for each row execute function private.validate_word_target();
create trigger check_audio_target before insert on public.session_word_corrections
  for each row execute function private.validate_word_target();

-- Temporary flags are never part of published errors or recordings.
create table public.session_flags (
  session_id uuid references public.mushaf_sessions on delete cascade,
  marker_id uuid default public.current_profile_id() references public.users on delete cascade,
  location text references public.quran_words(location) check(location not like '1:1:%'),
  primary key(session_id,marker_id,location)
);
alter table public.session_flags enable row level security;
revoke all on public.session_flags from public,anon,authenticated;
grant select,insert,delete on public.session_flags to authenticated;
create policy own_flags on public.session_flags for all to authenticated
  using (marker_id=public.current_profile_id())
  with check(marker_id=public.current_profile_id() and private.can_edit_session_review(session_id,marker_id));

-- Past step chains may repeat a reviewer. Preserve them; serialize new assignments per session.
create index peer_session_reviewer on public.session_peer_reviews(session_id,reviewer_id,status);
create function private.guard_peer_assignment() returns trigger
language plpgsql security definer set search_path='' as $$
declare s public.mushaf_sessions%rowtype;
begin
  if tg_op='UPDATE' then
    if old.status<>'pending' or new.status not in ('approved','annotated_returned')
      or new.completed_at is null then raise exception 'invalid review transition'; end if;
    return new;
  end if;
  select * into strict s from public.mushaf_sessions where id=new.session_id for update;
  if s.state not in ('accepted','awaiting_reciter_approval','returned')
    or s.listener_id is distinct from new.requester_id
    or new.requester_id is distinct from public.current_profile_id()
    or new.reviewer_id in (s.reciter_id,s.listener_id) or new.status<>'pending'
    or new.completed_at is not null or exists(select from public.session_peer_reviews p
      where p.session_id=s.id and p.reviewer_id=new.reviewer_id)
    then raise exception 'invalid peer assignment'; end if;
  perform from public.viewer_list where owner_id=s.reciter_id and viewer_id=s.listener_id
    and state='accepted' and can_escalate for share;
  if not found then raise exception 'reciter consent required'; end if;
  return new;
end $$;
create trigger check_peer_assignment before insert or update on public.session_peer_reviews
  for each row execute function private.guard_peer_assignment();
drop policy session_peer_reviews_select on public.session_peer_reviews;
create policy session_peer_reviews_select on public.session_peer_reviews for select to authenticated
  using(public.is_admin() or reviewer_id=public.current_profile_id()
    or requester_id=public.current_profile_id());

-- Approval belongs to the primary listener. Never trust an approval supplied at insert.
alter table public.mushaf_errors add column adopted_at timestamptz;
alter table public.session_word_corrections add column adopted_at timestamptz;
create function private.clear_adoption() returns trigger language plpgsql security definer set search_path='' as $$
begin
  new.adopted_at:=null;
  if new.session_id is not null then
    perform from public.mushaf_sessions where id=new.session_id for share;
    perform from public.session_peer_reviews where session_id=new.session_id
      and reviewer_id=new.marker_id for share;
  end if;
  return new;
end $$;
create trigger before_mark_insert before insert on public.mushaf_errors
  for each row execute function private.clear_adoption();
create trigger before_voice_insert before insert on public.session_word_corrections
  for each row execute function private.clear_adoption();

create function public.adopt_review_items(p_review uuid,p_marks uuid[],p_voices uuid[]) returns void
language plpgsql security definer set search_path='' as $$
declare r public.session_peer_reviews%rowtype;
begin
  select p.* into strict r from public.session_peer_reviews p join public.mushaf_sessions s on s.id=p.session_id
    where p.id=p_review and s.listener_id=public.current_profile_id()
      and p.status in ('approved','annotated_returned') and s.state in ('accepted','returned','awaiting_reciter_approval');
  update public.mushaf_errors set adopted_at=now()
    where session_id=r.session_id and marker_id=r.reviewer_id and id=any(p_marks) and adopted_at is null;
  update public.session_word_corrections set adopted_at=now()
    where session_id=r.session_id and marker_id=r.reviewer_id and id=any(p_voices) and adopted_at is null;
end $$;
revoke all on function public.adopt_review_items(uuid,uuid[],uuid[]) from public,anon;
grant execute on function public.adopt_review_items(uuid,uuid[],uuid[]) to authenticated;

-- Independent history, mark and audio access. Bypass session RLS here only to test publication.
create function private.can_read_item(sid uuid,student uuid,author_id uuid,adopted boolean,voice boolean)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare me uuid:=public.current_profile_id(); s public.mushaf_sessions%rowtype;
begin
  if me is null then return false; end if;
  if author_id=me or public.is_admin() then return true; end if;
  if sid is not null then
    select * into strict s from public.mushaf_sessions where id=sid;
    if s.listener_id=me then
      return exists(select from public.session_peer_reviews p where p.session_id=sid
        and p.reviewer_id=author_id and p.status<>'pending');
    end if;
    if s.state not in ('accepted','returned','awaiting_reciter_approval') then return false; end if;
    if author_id<>s.listener_id and not adopted then return false; end if;
    if student=me then return true; end if;
    if private.is_session_reviewer(sid,me) then return author_id=s.listener_id; end if;
    if s.state='awaiting_reciter_approval' then return false; end if;
  end if;
  return exists(select from public.viewer_list v where v.owner_id=student
    and v.viewer_id=me and v.state='accepted' and case when voice then v.can_listen else v.can_view_errors end);
end $$;
revoke all on function private.can_read_item(uuid,uuid,uuid,boolean,boolean) from public,anon;
grant execute on function private.can_read_item(uuid,uuid,uuid,boolean,boolean) to authenticated;
drop policy errors_select on public.mushaf_errors;
create policy errors_select on public.mushaf_errors for select to authenticated
  using(private.can_read_item(session_id,reciter_id,marker_id,adopted_at is not null,false));
drop policy errors_delete on public.mushaf_errors;
create policy errors_delete on public.mushaf_errors for delete to authenticated using (
  public.is_admin() or (marker_id=public.current_profile_id() and
    (session_id is null or private.can_edit_session_review(session_id,marker_id)))
  or (reciter_id=public.current_profile_id() and exists(select from public.mushaf_sessions s
    where s.id=mushaf_errors.session_id and s.state='accepted' and s.session_flow='teacher_marks'))
);
drop policy session_word_corrections_select on public.session_word_corrections;
create policy session_word_corrections_select on public.session_word_corrections for select to authenticated
  using(private.can_read_item(session_id,reciter_id,marker_id,adopted_at is not null,true));
drop policy session_word_correction_audio_select on storage.objects;
create policy session_word_correction_audio_select on storage.objects for select to authenticated
  using(bucket_id='audio' and exists(select from public.session_word_corrections c
    where c.storage_path=storage.objects.name));
create policy protect_finished_voices on storage.objects as restrictive for delete to authenticated
  using(bucket_id<>'audio' or public.is_admin() or not exists(select from public.session_word_corrections c
    where c.storage_path=storage.objects.name and not private.can_edit_session_review(c.session_id,c.marker_id)));

-- Statistics must use the same visibility rules as the reader.
alter function public.get_frequent_errors(uuid) security invoker;

create or replace function public.send_session(p_session_id uuid) returns text
language plpgsql security definer set search_path = '' as
$$
declare
  s      public.mushaf_sessions%rowtype;
  v_me   uuid := public.current_profile_id();
  v_state text;
begin
  select * into s from public.mushaf_sessions where id = p_session_id for update;
  if not found then
    raise exception 'session not found';
  end if;
  if s.listener_id is distinct from v_me then
    raise exception 'only the listener can send this session';
  end if;
  if s.state <> 'draft' then
    raise exception 'session was already sent';
  end if;
  if v_me is null or s.session_flow <> 'teacher_marks' then
    raise exception 'only a teacher marks draft can be sent';
  end if;

  if exists (select 1 from public.auto_accept_list a
             where a.reciter_id = s.reciter_id and a.listener_id = s.listener_id) then
    v_state := 'accepted';
    update public.mushaf_sessions
    set state = 'accepted', sent_at = now(), responded_at = now()
    where id = s.id;
    perform public.notify(s.reciter_id, 'session_auto_accepted',
      jsonb_build_object('session_id', s.id));
  else
    v_state := 'awaiting_reciter_approval';
    update public.mushaf_sessions
    set state = 'awaiting_reciter_approval', sent_at = now()
    where id = s.id;
    perform public.notify(s.reciter_id, 'session_received',
      jsonb_build_object('session_id', s.id));
  end if;
  return v_state;
end;
$$;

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

  if v_session.delivery_mode='direct' and exists (select from public.auto_accept_list
    where reciter_id=v_session.listener_id and listener_id=v_me) then
    update public.mushaf_sessions set state='teacher_review' where id=p_session_id;
    return 'teacher_review';
  end if;
  return 'awaiting_teacher_review';
end;
$$;

create or replace function public.finish_correction(p_session uuid,p_changes jsonb,p_notes text,
  p_peer uuid default null,p_step uuid default null) returns text
language plpgsql security definer set search_path='' as $$
declare
  me uuid:=public.current_profile_id();
  s public.mushaf_sessions%rowtype;
  c jsonb;
  item jsonb;
  outcome text;
begin
  select * into s from public.mushaf_sessions where id=p_session for update;
  if not found or me is null or not private.can_edit_session_review(p_session,me) then
    raise exception 'review unavailable';
  end if;
  if p_step is null then
    if s.listener_id is distinct from me or not (
      (s.session_flow='teacher_marks' and s.state='draft') or
      (s.session_flow='reciter_review' and s.state='teacher_review')
    ) then raise exception 'not primary reviewer'; end if;
  else
    perform 1 from public.session_peer_reviews where id=p_step and session_id=p_session
      and reviewer_id=me and status='pending' for update;
    if not found then raise exception 'peer step unavailable'; end if;
  end if;
  if p_peer is not null and (p_step is not null or p_peer in (me,s.reciter_id,s.listener_id) or exists (
    select from public.session_peer_reviews where session_id=p_session and reviewer_id=p_peer
  )) then raise exception 'invalid peer'; end if;
  if jsonb_array_length(p_changes)>3000 then raise exception 'too many changes'; end if;
  for c in select value from jsonb_array_elements(p_changes) loop
    delete from public.mushaf_errors where session_id=p_session and marker_id=me
      and location=c->>'location' and id in (select value::uuid from jsonb_array_elements_text(c->'removeIds'));
    item:=c->'insert';
    if jsonb_typeof(item)='object' then
      if (item->>'letterIndex')::integer not between 0 and 80 then raise exception 'invalid letter'; end if;
      insert into public.mushaf_errors(id,session_id,reciter_id,marker_id,location,letter_indexes,error_type_id,subtype_id,gap_index,mark_note)
      values (coalesce((c->>'insertId')::uuid,gen_random_uuid()),p_session,s.reciter_id,me,c->>'location',
        case when item->>'letterIndex' is not null then array[(item->>'letterIndex')::smallint] end,
        (item->>'typeId')::smallint,(item->>'subtypeId')::smallint,
        (item->>'gapIndex')::smallint,nullif(btrim(item->>'note'),''));
    end if;
  end loop;
  if p_step is null then
    update public.mushaf_sessions set general_notes=nullif(btrim(p_notes),'') where id=p_session;
    if s.session_flow='teacher_marks' then
      outcome:=public.send_session(p_session);
    else
      outcome:=public.return_session_to_reciter(p_session);
    end if;
  else
    update public.session_peer_reviews set notes=nullif(btrim(p_notes),''),completed_at=now(),
      status=case when exists(select from public.mushaf_errors where session_id=p_session and marker_id=me)
        or exists(select from public.session_word_corrections where session_id=p_session and marker_id=me)
        then 'annotated_returned' else 'approved' end where id=p_step;
    outcome:='peer_completed';
  end if;
  if p_peer is not null then
    insert into public.session_peer_reviews(session_id,step_order,requester_id,reviewer_id)
      select p_session,coalesce(max(step_order),0)+1,me,p_peer from public.session_peer_reviews where session_id=p_session;
    perform public.notify(p_peer,'session_for_review',jsonb_build_object('session_id',p_session));
  end if;
  return outcome;
end;
$$;

-- Keep the original single-peer API working. Batch calls deliver the result only once.
create function public.finish_with_reviewers(p_session uuid,p_changes jsonb,p_notes text,p_reviewers uuid[])
returns text language plpgsql security definer set search_path='' as $$
declare outcome text; peer uuid; seq int;
begin
  outcome:=public.finish_correction(p_session,p_changes,p_notes);
  select coalesce(max(step_order),0) into seq from public.session_peer_reviews where session_id=p_session;
  for peer in select distinct id from unnest(p_reviewers) id order by id loop
    seq:=seq+1;
    insert into public.session_peer_reviews(session_id,step_order,requester_id,reviewer_id)
      values(p_session,seq,public.current_profile_id(),peer);
    perform public.notify(peer,'session_for_review',jsonb_build_object('session_id',p_session));
  end loop;
  return outcome;
end $$;
revoke all on function public.finish_with_reviewers(uuid,jsonb,text,uuid[]) from public,anon;
grant execute on function public.finish_with_reviewers(uuid,jsonb,text,uuid[]) to authenticated;
commit;
