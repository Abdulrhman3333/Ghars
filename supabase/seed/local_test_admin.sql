-- Local-only E2E setup. Never apply this seed to a hosted Supabase project.
select public.grant_role_by_email('demo-t1@ghars-demo.local', 'admin');
