begin;
-- Direction never changes when the listener returns a recitation.
alter table public.mushaf_sessions add column feedback_at timestamptz;
create or replace view public.session_mail with (security_invoker=true) as
with me as (select public.current_profile_id() id), entries as (
  select s.id entry_id,s.id session_id,
    case when s.state='draft' then 'drafts'
      when s.listener_id is null and s.reciter_id<>me.id then 'queue'
      when (s.session_flow='teacher_marks' and s.listener_id=me.id)
        or (s.session_flow='reciter_review' and s.reciter_id=me.id) then 'sent' else 'received' end box,
    case when s.reciter_id=me.id then s.listener_id else s.reciter_id end partner_id,
    coalesce(s.sent_at,s.created_at) stamp,s.state status,false peer,
    coalesce((s.listener_id=me.id and s.state in ('awaiting_teacher_review','teacher_review'))
      or (s.reciter_id=me.id and s.state='awaiting_reciter_approval'),false) needs_action,
    case when s.reciter_id=me.id and s.state in ('accepted','returned')
      then greatest(s.feedback_at,s.responded_at,s.sent_at) end result_at
  from public.mushaf_sessions s cross join me
  where me.id in (s.reciter_id,s.listener_id) or
    (s.listener_id is null and s.state='awaiting_teacher_review' and private.is_certified_teacher(me.id))
  union all
  select p.id,p.session_id,case when p.requester_id=me.id then 'sent' else 'received' end,
    case when p.requester_id=me.id then p.reviewer_id else p.requester_id end,
    p.created_at,p.status,true,p.reviewer_id=me.id and p.status='pending',
    case when p.requester_id=me.id then p.completed_at end
  from public.session_peer_reviews p cross join me
  where me.id in (p.requester_id,p.reviewer_id)
)
select e.*,s.title,s.range_start,s.range_end,s.private_saved,coalesce(pos.page,s.start_page) page,
  a.name alias,u.user_code::text code,
  coalesce(e.result_at>coalesce(pos.seen_at,'-infinity'::timestamptz),false) unread,
  s.reciter_id=me.id as mine
from entries e cross join me
join public.mushaf_sessions s on s.id=e.session_id
left join public.person_aliases a on a.owner_id=me.id and a.person_id=e.partner_id
left join public.users u on u.id=e.partner_id
left join public.session_positions pos on pos.owner_id=me.id and pos.session_id=e.session_id;

-- Only the primary listener may resolve recipients for an editable session.
create function public.review_recipients(p_session uuid,p_codes text[])
returns table(code text,person uuid) language sql stable security definer set search_path='' as $$
  select distinct u.user_code::text,u.id from public.mushaf_sessions s
  join public.viewer_list v on v.owner_id=s.reciter_id and v.viewer_id=s.listener_id
  join public.users u on u.user_code=any(p_codes)
  where s.id=p_session and s.listener_id=public.current_profile_id()
    and v.state='accepted' and v.can_escalate and u.id not in (s.reciter_id,s.listener_id)
    and private.can_edit_session_review(s.id,s.listener_id)
$$;

create function public.deliver_to_reviewers(p_session uuid,p_settings jsonb,p_changes jsonb,p_codes text[])
returns text language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_profile_id(); s public.mushaf_sessions%rowtype;
  recipients uuid[]; expected int; outcome text; person_id uuid; seq int:=0;
begin
  select * into strict s from public.mushaf_sessions where id=p_session for update;
  if me is null or s.listener_id is distinct from me then raise exception 'unavailable'; end if;
  perform from public.viewer_list where owner_id=s.reciter_id and viewer_id=me
    and state='accepted' and can_escalate for share;
  if not found then raise exception 'reciter consent required'; end if;
  select count(distinct code) into expected from unnest(p_codes) code;
  select array_agg(distinct person order by person) into recipients from public.review_recipients(p_session,p_codes);
  if expected=0 or array_position(p_codes,null) is not null or cardinality(recipients) is distinct from expected
    then raise exception 'invalid peer'; end if;
  outcome:=public.deliver_session(p_session,p_settings,p_changes);
  foreach person_id in array recipients loop
    seq:=seq+1;
    insert into public.session_peer_reviews(session_id,step_order,requester_id,reviewer_id)
      values(p_session,seq,me,person_id);
    perform public.notify(person_id,'session_for_review',jsonb_build_object('session_id',p_session));
  end loop;
  return outcome;
end $$;

create or replace function public.adopt_review_items(p_review uuid,p_marks uuid[],p_voices uuid[]) returns void
language plpgsql security definer set search_path='' as $$
declare r public.session_peer_reviews%rowtype; marks int; voices int; student uuid; published timestamptz;
begin
  select p.* into strict r from public.session_peer_reviews p join public.mushaf_sessions s on s.id=p.session_id
    where p.id=p_review and s.listener_id=public.current_profile_id() and p.requester_id=s.listener_id
      and p.status in ('approved','annotated_returned') and s.state in ('accepted','returned','awaiting_reciter_approval')
    for update of s;
  published:=clock_timestamp();
  if exists(select from unnest(p_marks) k where not exists(select from public.mushaf_errors e
    where e.id=k and e.session_id=r.session_id and e.marker_id=r.reviewer_id))
    or exists(select from unnest(p_voices) k where not exists(select from public.session_word_corrections c
    where c.id=k and c.session_id=r.session_id and c.marker_id=r.reviewer_id))
    then raise exception 'foreign review item'; end if;
  update public.mushaf_errors set adopted_at=published
    where session_id=r.session_id and marker_id=r.reviewer_id and id=any(p_marks) and adopted_at is null;
  get diagnostics marks=row_count;
  update public.session_word_corrections set adopted_at=published
    where session_id=r.session_id and marker_id=r.reviewer_id and id=any(p_voices) and adopted_at is null;
  get diagnostics voices=row_count;
  if marks+voices>0 then
    update public.mushaf_sessions set feedback_at=published where id=r.session_id returning reciter_id into student;
    perform public.notify(student,'session_reviewed',jsonb_build_object('session_id',r.session_id));
  end if;
end $$;

create function private.peer_returned() returns trigger language plpgsql security definer set search_path='' as $$
begin
  new.completed_at:=clock_timestamp();
  perform public.notify(new.requester_id,'peer_returned',jsonb_build_object('session_id',new.session_id,'review_id',new.id));
  return new;
end $$;
create trigger notify_peer_return before update of status on public.session_peer_reviews
  for each row when(old.status='pending' and new.status<>'pending') execute function private.peer_returned();
revoke all on function public.review_recipients(uuid,text[]),public.deliver_to_reviewers(uuid,jsonb,jsonb,text[]) from public,anon;
grant execute on function public.review_recipients(uuid,text[]),public.deliver_to_reviewers(uuid,jsonb,jsonb,text[]) to authenticated;
commit;
