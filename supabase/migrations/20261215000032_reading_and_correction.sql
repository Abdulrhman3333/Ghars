-- Personal reading position is independent of session navigation.
create table public.reading_positions (
  owner_id uuid primary key default public.current_profile_id() references public.users(id) on delete cascade,
  page smallint not null check (page between 1 and 604)
);
alter table public.reading_positions enable row level security;
revoke all on public.reading_positions from public,anon,authenticated;
grant select,insert,update on public.reading_positions to authenticated;
create policy reading_self on public.reading_positions for all to authenticated
  using (owner_id=public.current_profile_id()) with check (owner_id=public.current_profile_id());

-- A private recording must never enter the shared queue.
alter table public.mushaf_sessions add column private_saved boolean not null default false,
  add constraint private_recording_is_draft check (not private_saved or
    (session_flow='reciter_review' and state='draft' and listener_id is null));

insert into public.error_types(code,name_ar,color_hex,sort)
values ('tajweed','تجويد','#7756b1',3) on conflict(code) do nothing;
insert into public.error_subtypes(error_type_id,code,name_ar,sort)
select t.id,v.code,v.label,v.rank from public.error_types t cross join (values
  ('focus_hamz','تحقيق الهمز',-10),('focus_ghunna_heavy','تفخيم الغنة',-9),
  ('focus_hams','الهمس',-8),('qalqalah','القلقلة',-7),
  ('focus_waqf','الوقف والابتداء',-6),('focus_makhraj','المخارج والصفات',-5),
  ('focus_ghunna_long','زيادة مقدار الغنة',-4),('focus_ghunna_short','نقص مقدار الغنة',-3),
  ('focus_madd_long','زيادة مقدار المد',-2),('focus_vowels','عدم إتمام الحركات',-1)
) v(code,label,rank) where t.code='tajweed'
on conflict(error_type_id,code) do update set name_ar=excluded.name_ar,sort=excluded.sort;

-- A single transaction covers mark edits, notes, the student result and optional peer assignment.
create function public.finish_correction(p_session uuid,p_changes jsonb,p_notes text,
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
  if p_peer is not null and (p_peer in (me,s.reciter_id,s.listener_id) or exists (
    select from public.session_peer_reviews where session_id=p_session and reviewer_id=p_peer
  )) then raise exception 'invalid peer'; end if;
  if jsonb_array_length(p_changes)>3000 then raise exception 'too many changes'; end if;
  for c in select value from jsonb_array_elements(p_changes) loop
    delete from public.mushaf_errors where session_id=p_session and marker_id=me
      and location=c->>'location' and id in (select value::uuid from jsonb_array_elements_text(c->'removeIds'));
    item:=c->'insert';
    if jsonb_typeof(item)='object' then
      if (item->>'letterIndex')::integer not between 0 and 80 then raise exception 'invalid letter'; end if;
      insert into public.mushaf_errors(id,session_id,reciter_id,marker_id,location,letter_indexes,error_type_id,subtype_id)
      values (coalesce((c->>'insertId')::uuid,gen_random_uuid()),p_session,s.reciter_id,me,c->>'location',
        case when item->>'letterIndex' is not null then array[(item->>'letterIndex')::smallint] end,
        (item->>'typeId')::smallint,(item->>'subtypeId')::smallint);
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
      status=case when p_peer is not null then 'escalated'
        when jsonb_array_length(p_changes)>0 then 'annotated_returned' else 'approved' end where id=p_step;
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
revoke all on function public.finish_correction(uuid,jsonb,text,uuid,uuid) from public,anon;
grant execute on function public.finish_correction(uuid,jsonb,text,uuid,uuid) to authenticated;

create or replace view public.v_error_repeat_counts
with (security_invoker = on) as
select e.reciter_id,
       e.location,
       e.error_type_id,
       count(distinct e.session_id) as repeat_count
from public.mushaf_errors e
join public.mushaf_sessions s on s.id = e.session_id
where s.state in ('accepted','returned')
group by e.reciter_id, e.location, e.error_type_id;

create or replace function public.get_frequent_errors(p_user uuid default null)
returns table (
  error_type_id smallint,
  subtype_id    smallint,
  total         bigint
)
language plpgsql security definer set search_path = public as
$$
declare
  v_target uuid := coalesce(p_user, public.current_profile_id());
begin
  if v_target is distinct from public.current_profile_id() and not public.is_admin() then
    raise exception 'you can only view your own error statistics';
  end if;
  return query
  select e.error_type_id, e.subtype_id, count(*)::bigint
  from public.mushaf_errors e
  left join public.mushaf_sessions s on s.id = e.session_id
  where e.reciter_id = v_target
    and (e.session_id is null or s.state in ('accepted','returned'))
  group by e.error_type_id, e.subtype_id
  order by count(*) desc;
end;
$$;

-- The filter includes reviewers who were addressed by code without saving a contact.
create view public.my_reviewers with (security_invoker=on) as
select distinct e.marker_id,u.user_code
from public.mushaf_errors e join public.users u on u.id=e.marker_id
where e.reciter_id=public.current_profile_id() and e.marker_id<>e.reciter_id;
revoke all on public.my_reviewers from public,anon;
grant select on public.my_reviewers to authenticated;
