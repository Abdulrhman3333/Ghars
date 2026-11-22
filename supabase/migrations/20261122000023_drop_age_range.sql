-- 0023 · remove the unused age-range field from profiles and signup.

revoke select (id, auth_user_id, user_code, preferred_contact, age_range, register_date, created_at, updated_at)
  on public.users from authenticated;

create or replace view public.v_users_admin as
select id, auth_user_id, user_code, name, email, phone, preferred_contact,
       register_date, created_at, updated_at
from public.users
where public.is_admin();

revoke select on public.v_users_admin from anon;
grant select on public.v_users_admin to authenticated;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as
$$
declare
  email_name text := btrim(split_part(new.email, '@', 1));
begin
  insert into public.users (auth_user_id, name, email, phone, preferred_contact)
  values (
    new.id,
    case
      when char_length(email_name) between 2 and 100 then email_name
      else 'مستخدم غرس'
    end,
    new.email,
    nullif(new.raw_user_meta_data ->> 'phone', ''),
    case when new.raw_user_meta_data ->> 'preferred_contact'
              in ('telegram','whatsapp','zoom','google_meet','other')
         then new.raw_user_meta_data ->> 'preferred_contact' else 'other' end
  )
  on conflict (auth_user_id) do nothing;
  return new;
end;
$$;

alter table public.users drop column if exists age_range;

grant select (id, auth_user_id, user_code, preferred_contact, register_date, created_at, updated_at)
  on public.users to authenticated;
