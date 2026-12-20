begin;
create function public.reader_mark_details(p_student uuid,p_page integer,p_exclude uuid default null)
returns table(id uuid,location text,letter_indexes smallint[],error_type_id smallint,subtype_id smallint,
  created_at timestamptz,author_label text,voice_path text,gap_index smallint,mark_note text)
language sql stable security invoker set search_path='' as $$
  select h.*,e.gap_index,e.mark_note from public.reader_history(p_student,p_page,p_exclude) h
    join public.mushaf_errors e on e.id=h.id order by h.created_at desc,h.id
$$;
revoke all on function public.reader_mark_details(uuid,integer,uuid) from public,anon;
grant execute on function public.reader_mark_details(uuid,integer,uuid) to authenticated;
commit;
