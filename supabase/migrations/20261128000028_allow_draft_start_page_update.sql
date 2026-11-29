-- Allow updating start_page on a draft session when automatic whole-Quran verse segmentation
-- detects the exact Mushaf page where the student's recitation started.

create or replace function public.guard_session_update() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.reciter_id is distinct from old.reciter_id
     or new.delivery_mode is distinct from old.delivery_mode
     or new.session_flow is distinct from old.session_flow then
    raise exception 'session: identity is immutable';
  end if;

  if new.start_page is distinct from old.start_page and old.state <> 'draft' then
    raise exception 'session: start page can only be updated while in draft';
  end if;

  if new.listener_id is distinct from old.listener_id
     and not (
       old.delivery_mode = 'public'
       and old.listener_id is null
       and new.listener_id = public.current_profile_id()
       and old.state = 'awaiting_teacher_review'
       and new.state = 'teacher_review'
       and private.is_certified_teacher(new.listener_id)
     ) then
    raise exception 'session: listener can only be assigned by an eligible public-session claim';
  end if;

  if new.state is distinct from old.state and not exists (
    select 1
    from public.session_allowed_transitions
    where from_state = old.state
      and to_state = new.state
  ) then
    raise exception 'session: invalid state transition % -> %', old.state, new.state;
  end if;

  return new;
end;
$$;
