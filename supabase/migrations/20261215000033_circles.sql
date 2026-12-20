begin;
create table public.circles (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null default public.current_profile_id() references public.users on delete cascade,
 name text not null check (length(trim(name)) between 1 and 80),
 partner_id uuid references public.users on delete set null check (partner_id <> owner_id),
 unique(owner_id,name)
);
create table public.circle_students (
 id uuid primary key default gen_random_uuid(),
 circle_id uuid not null references public.circles on delete cascade,
 name text not null check (length(trim(name)) between 1 and 100),
 person_id uuid references public.users on delete set null,
 unique(circle_id,person_id)
);
alter table public.circles enable row level security;
alter table public.circle_students enable row level security;
revoke all on public.circles, public.circle_students from public, anon, authenticated;
grant select,insert,delete on public.circles,public.circle_students to authenticated;
grant update(name,partner_id) on public.circles to authenticated;
grant update(name,person_id) on public.circle_students to authenticated;
create policy manage_circle on public.circles for all to authenticated
 using(owner_id=public.current_profile_id()) with check(owner_id=public.current_profile_id());
create policy partner_read on public.circles for select to authenticated using(partner_id=public.current_profile_id());
create policy roster_read on public.circle_students for select to authenticated
 using(exists(select from public.circles c where c.id=circle_id));
create policy roster_manage on public.circle_students for all to authenticated
 using(exists(select from public.circles c where c.id=circle_id and c.owner_id=public.current_profile_id()))
 with check(exists(select from public.circles c where c.id=circle_id and c.owner_id=public.current_profile_id()));
drop policy if exists sessions_select on public.mushaf_sessions;
create policy sessions_select on public.mushaf_sessions
  for select to authenticated using (
    (reciter_id = public.current_profile_id()
      and (state <> 'draft' or session_flow = 'reciter_review'))
    or (
      listener_id = public.current_profile_id()
      and (session_flow = 'teacher_marks' or state <> 'draft')
    )
    or private.is_session_reviewer(id, public.current_profile_id())
    or public.is_admin()
    or (
      delivery_mode = 'public'
      and listener_id is null
      and state = 'awaiting_teacher_review'
      and private.is_certified_teacher(public.current_profile_id())
    )
    or (
      state in ('accepted','returned')
      and exists (
        select 1 from public.viewer_list v
        where v.viewer_id = public.current_profile_id()
          and v.state = 'accepted'
          and (v.can_view_errors or v.can_listen) and v.owner_id = mushaf_sessions.reciter_id
      )
    )
  );


commit;
