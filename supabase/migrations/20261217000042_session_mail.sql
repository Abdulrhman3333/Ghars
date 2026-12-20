begin;
-- Direction never changes when the listener returns a recitation.
create view public.session_mail with (security_invoker=true) as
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
      then coalesce(s.responded_at,s.sent_at) end result_at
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
revoke all on public.session_mail from public,anon;
grant select on public.session_mail to authenticated;

create or replace view public.partner_activity with (security_invoker=true) as
select partner_id,max(greatest(stamp,result_at)) last_activity,
  count(*) filter(where needs_action) pending,
  count(*) filter(where unread) unread,
  count(*) filter(where unread and box='received') received_unread,
  count(*) filter(where unread and box='sent') sent_unread
from public.session_mail where box<>'queue' and partner_id is not null group by partner_id;

create function public.mail_page(p_box text,p_partner uuid default null,p_query text default '',
  p_filter text default '',p_before timestamptz default null,p_entry uuid default null)
returns setof public.session_mail language sql stable security invoker set search_path='' as $$
  select m.* from public.session_mail m where m.box=p_box
    and (p_partner is null or m.partner_id=p_partner)
    and (p_query='' or strpos(coalesce(m.alias,''),p_query)>0 or strpos(coalesce(m.code,''),p_query)>0
      or strpos(coalesce(m.title,''),p_query)>0)
    and (p_filter='' or p_filter=m.status or (p_filter='action' and m.needs_action)
      or (p_filter='unread' and m.unread))
    and (p_before is null or (m.stamp,m.entry_id)<(p_before,p_entry))
  order by m.stamp desc,m.entry_id desc limit 21
$$;
-- Mark only feedback already rendered. Prefetching a page cannot acknowledge a result.
create function public.read_session_result(p_session uuid,p_until timestamptz)
returns void language sql security invoker set search_path='' as $$
  insert into public.session_positions as pos(session_id,owner_id,seen_at)
    select p_session,public.current_profile_id(),max(result_at) from public.session_mail
    where session_id=p_session and result_at<=p_until and unread having count(*)>0
  on conflict(session_id,owner_id) do update set seen_at=greatest(pos.seen_at,excluded.seen_at)
$$;
revoke all on function public.mail_page(text,uuid,text,text,timestamptz,uuid),public.read_session_result(uuid,timestamptz) from public,anon;
grant execute on function public.mail_page(text,uuid,text,text,timestamptz,uuid),public.read_session_result(uuid,timestamptz) to authenticated;
commit;
