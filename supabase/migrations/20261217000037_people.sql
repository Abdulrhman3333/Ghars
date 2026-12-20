begin;
-- Compute the count before the REST row limit. Only include direct partners and peer requests.
create view public.partner_activity with (security_invoker=true) as
select partner_id, max(activity) as last_activity, count(*) filter(where needs_action) as pending
from (
  select case when listener_id=public.current_profile_id() then reciter_id else listener_id end partner_id,
    coalesce(responded_at,sent_at,created_at) activity,
    (listener_id=public.current_profile_id() and state in ('awaiting_teacher_review','teacher_review'))
    or (reciter_id=public.current_profile_id() and state='awaiting_reciter_approval') needs_action
  from public.mushaf_sessions where public.current_profile_id() in (reciter_id,listener_id)
  union all
  select case when reviewer_id=public.current_profile_id() then requester_id else reviewer_id end,
    coalesce(completed_at,created_at),reviewer_id=public.current_profile_id() and status='pending'
  from public.session_peer_reviews where public.current_profile_id() in (requester_id,reviewer_id)
) events where partner_id is not null group by partner_id;
revoke all on public.partner_activity from public,anon;
grant select on public.partner_activity to authenticated;

-- Changes to the private alias and the owner's grants succeed or fail together.
create function public.save_contact(p_code text,p_name text,p_edit boolean,p_flow text,
  p_errors boolean,p_history boolean,p_audio boolean,p_escalate boolean,p_auto boolean)
returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_profile_id(); person uuid;
begin
  if me is null then raise exception 'unauthorized'; end if;
  person:=public.lookup_user_by_code(p_code);
  if person is null then raise exception 'unknown_contact'; end if;
  if person=me then raise exception 'self_contact'; end if;
  if p_edit then
    update public.person_aliases set name=btrim(p_name),preferred_flow=p_flow
      where owner_id=me and person_id=person;
    if not found then raise exception 'unknown_contact'; end if;
  else
    insert into public.person_aliases(owner_id,person_id,name) values(me,person,btrim(p_name));
  end if;
  -- Adding a name must never revoke a pre-existing independent grant.
  if p_errors or p_history or p_audio or p_escalate then
    insert into public.viewer_list as v(owner_id,viewer_id,can_view_errors,can_view_sessions,can_listen,can_escalate)
      values(me,person,p_errors,p_history,p_audio,p_escalate)
    on conflict(owner_id,viewer_id) do update set
      can_view_errors=p_errors or (not p_edit and v.can_view_errors),
      can_view_sessions=p_history or (not p_edit and v.can_view_sessions),
      can_listen=p_audio or (not p_edit and v.can_listen),
      can_escalate=p_escalate or (not p_edit and v.can_escalate);
  elsif p_edit then
    delete from public.viewer_list where owner_id=me and viewer_id=person;
  end if;
  if p_auto then
    insert into public.auto_accept_list(reciter_id,listener_id) values(me,person) on conflict do nothing;
  elsif p_edit then
    delete from public.auto_accept_list where reciter_id=me and listener_id=person;
  end if;
end $$;

-- Lock the alias before checking drafts. Replays of a new-session request reuse its UUID.
create function public.open_contact_session(p_person uuid,p_flow text,p_request uuid,p_new boolean)
returns table(sid uuid,first_page int,resume boolean)
language plpgsql security invoker set search_path='' as $$
declare me uuid:=public.current_profile_id(); student uuid; teacher uuid; saved text;
begin
  select preferred_flow into strict saved from public.person_aliases
    where owner_id=me and person_id=p_person for update;
  p_flow:=coalesce(p_flow,saved);
  if p_flow is null or p_flow not in ('teacher_marks','reciter_review') then raise exception 'choose_flow'; end if;
  student:=case when p_flow='teacher_marks' then p_person else me end;
  teacher:=case when p_flow='teacher_marks' then me else p_person end;
  select s.id,coalesce(pos.page,s.start_page) into sid,first_page
    from public.mushaf_sessions s left join public.session_positions pos on pos.session_id=s.id and pos.owner_id=me
    where s.state='draft' and s.listener_id=teacher and s.reciter_id=student and s.session_flow=p_flow
      and (not p_new or s.id=p_request)
    order by s.created_at desc limit 1;
  if saved is distinct from p_flow then
    update public.person_aliases set preferred_flow=p_flow where owner_id=me and person_id=p_person;
  end if;
  if sid is not null then
    resume:=sid<>p_request;
  else
    first_page:=coalesce((select page from public.partner_positions where owner_id=me and partner_id=p_person),582);
    insert into public.mushaf_sessions(id,session_flow,reciter_id,listener_id,start_page)
      values(p_request,p_flow,student,teacher,first_page);
    sid:=p_request;
    resume:=false;
  end if;
  return next;
end $$;
revoke all on function public.save_contact(text,text,boolean,text,boolean,boolean,boolean,boolean,boolean),
  public.open_contact_session(uuid,text,uuid,boolean) from public,anon;
grant execute on function public.save_contact(text,text,boolean,text,boolean,boolean,boolean,boolean,boolean),
  public.open_contact_session(uuid,text,uuid,boolean) to authenticated;
commit;
