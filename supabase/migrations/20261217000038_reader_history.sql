begin;
-- History permissions do not imply access to the parent session or its private notes.
create function public.reader_history(p_student uuid,p_page integer,p_exclude uuid default null)
returns table(id uuid,location text,letter_indexes smallint[],error_type_id smallint,subtype_id smallint,
  created_at timestamptz,author_label text,voice_path text)
language sql stable security definer set search_path='' as $$
  select e.id,e.location,e.letter_indexes,e.error_type_id,e.subtype_id,e.created_at,
    coalesce(a.name,u.user_code::text),voice.storage_path
  from public.viewer_list v
  join public.mushaf_errors e on e.reciter_id=v.owner_id
  join public.quran_words w on w.location=e.location and w.page=p_page
  left join public.mushaf_sessions s on s.id=e.session_id
  left join public.person_aliases a on a.owner_id=v.viewer_id and a.person_id=e.marker_id
  left join public.users u on u.id=e.marker_id and (u.id=v.viewer_id or u.id=v.owner_id)
  left join lateral (
    select c.storage_path from public.session_word_corrections c
    where v.can_listen and c.session_id=e.session_id and c.location=e.location
      and c.marker_id=e.marker_id and c.gap_index is not distinct from e.gap_index
      and (c.marker_id=s.listener_id or c.adopted_at is not null)
    order by c.created_at desc limit 1
  ) voice on true
  where v.viewer_id=public.current_profile_id() and v.owner_id=p_student
    and v.state='accepted' and v.can_view_errors
    and (e.session_id is null or (s.id is distinct from p_exclude and s.state in ('accepted','returned')
      and (e.marker_id=s.listener_id or e.adopted_at is not null)))
  order by e.created_at desc,e.id
$$;
revoke all on function public.reader_history(uuid,integer,uuid) from public,anon;
grant execute on function public.reader_history(uuid,integer,uuid) to authenticated;

-- Only an active review or the author's recording draft advances a bookmark.
create function public.remember_session_page(p_session uuid,p_page smallint) returns void
language plpgsql security invoker set search_path='' as $$
declare me uuid:=public.current_profile_id(); s public.mushaf_sessions%rowtype;
begin
  select * into strict s from public.mushaf_sessions where id=p_session;
  if not (private.can_edit_session_review(s.id,me) or
    (s.session_flow='reciter_review' and s.state='draft' and s.reciter_id=me))
    then raise exception 'inactive session'; end if;
  insert into public.session_positions(session_id,owner_id,page) values(s.id,me,p_page)
    on conflict(session_id,owner_id) do update set page=excluded.page;
  if s.listener_id=me then
    insert into public.partner_positions(owner_id,partner_id,page) values(me,s.reciter_id,p_page)
      on conflict(owner_id,partner_id) do update set page=excluded.page;
  end if;
end $$;
revoke all on function public.remember_session_page(uuid,smallint) from public,anon;
grant execute on function public.remember_session_page(uuid,smallint) to authenticated;
commit;
