-- Database logic tests (state machines, RLS privacy, sessions, repeat counting, invites, hardening).
-- Everything runs in one transaction that is rolled back, so no test data is kept.
-- Run against the local Supabase stack:
--   npm run test:db
-- A failing check raises "FAILED: <label>" and stops the run.

begin;

create temp table fx (k text primary key, id uuid not null);
grant select on fx to public;

-- fixture user: auth row (the handle_new_user trigger creates the profile)
create or replace function pg_temp.mkuser(p_name text) returns uuid
language plpgsql as $$
declare
  v_auth    uuid := gen_random_uuid();
  v_profile uuid;
begin
  insert into auth.users (
    id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_user_meta_data, raw_app_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new,
    email_change_token_current, reauthentication_token, is_sso_user, is_anonymous
  ) values (
    v_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    'fx_' || replace(v_auth::text, '-', '') || '@test.local', '', now(),
    jsonb_build_object('name', p_name, 'preferred_contact', 'whatsapp'),
    '{}'::jsonb, now(), now(), '', '', '', '', '', '', false, false
  );
  select id into v_profile from public.users where auth_user_id = v_auth;
  return v_profile;
end $$;

create or replace function pg_temp.f(p_key text) returns uuid
language plpgsql as $$
declare v uuid;
begin
  select id into v from fx where k = p_key;
  if v is null then raise exception 'no fixture %', p_key; end if;
  return v;
end $$;

-- reads the auth id bypassing RLS (runs as the function owner)
create or replace function pg_temp.auth_of(p_key text) returns uuid
language plpgsql security definer as $$
declare v uuid;
begin
  select u.auth_user_id into v from public.users u where u.id = pg_temp.f(p_key);
  return v;
end $$;

create or replace function pg_temp.as_postgres() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'reset role';
end $$;

create or replace function pg_temp.as_anon() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role anon';
end $$;

-- impersonate a fixture user the way PostgREST does: JWT claims + authenticated role
create or replace function pg_temp.act(p_key text) returns void
language plpgsql as $$
declare v_auth uuid := pg_temp.auth_of(p_key);
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_auth::text, true);
  execute 'set local role authenticated';
end $$;

-- the statement must fail; if it succeeds the check fails
create or replace function pg_temp.expect_fail(p_sql text, p_label text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    raise notice 'ok (rejected as expected): %', p_label;
    return;
  end;
  raise exception 'FAILED: expected an error but none was raised: %', p_label;
end $$;

create or replace function pg_temp.ok_if(p_ok boolean, p_label text) returns void
language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'FAILED: %', p_label;
  end if;
  raise notice 'ok: %', p_label;
end $$;

-- ============ fixtures ============
do $$
begin
  perform pg_temp.as_postgres();
  insert into fx values
    ('S',  pg_temp.mkuser('طالب')),
    ('T',  pg_temp.mkuser('معلم')),
    ('E',  pg_temp.mkuser('لجنة')),
    ('A',  pg_temp.mkuser('مدير')),
    ('X',  pg_temp.mkuser('غريب')),
    ('S2', pg_temp.mkuser('طالب ٢')),
    ('S3', pg_temp.mkuser('طالب ٣')),
    ('T2', pg_temp.mkuser('معلم ٢')),
    ('L',  pg_temp.mkuser('مستمع')),
    ('R',  pg_temp.mkuser('قارئ')),
    ('S4', pg_temp.mkuser('مدعو')),
    ('S5', pg_temp.mkuser('جديد'));

  insert into public.user_roles (user_id, role) values
    (pg_temp.f('E'), 'corrector'),
    (pg_temp.f('A'), 'admin');

end $$;

-- ============ 1. profiles and identity ============
do $$
declare v text; v_name text;
begin
  perform pg_temp.as_postgres();
  select user_code, name into v, v_name from public.users where id = pg_temp.f('S');
  perform pg_temp.ok_if(v ~ '^[0-9]{6}$', 'profile created by trigger with a 6-digit user_code');
  perform pg_temp.ok_if(
    v_name = (select split_part(email, '@', 1) from auth.users where id = pg_temp.auth_of('S')),
    'profile defaults to the local part of the signup email');

  perform pg_temp.act('S');
  perform pg_temp.expect_fail(
    format('update public.users set user_code = %L where id = %L', '000001', pg_temp.f('S')),
    'user_code cannot be changed');
  perform pg_temp.expect_fail(
    format('update public.users set email = %L where id = %L', 'other@example.com', pg_temp.f('S')),
    'email cannot be changed on the profile');
  perform pg_temp.as_postgres();
end $$;

-- ============ 2. privacy and row-level security ============
do $$
declare n int;
begin
  perform pg_temp.act('X');
  select count(id) into n from public.users where id = pg_temp.f('S');
  perform pg_temp.ok_if(n = 0, 'stranger cannot read another profile (email/phone privacy)');
  select count(*) into n from public.quran_words where location = '2:255:1';
  perform pg_temp.ok_if(n = 1, 'signed-in user can read the Quran snapshot');
  perform pg_temp.expect_fail(
    format('insert into public.user_roles (user_id, role) values (%L, %L)', pg_temp.f('X'), 'admin'),
    'user cannot grant itself the admin role');

  perform pg_temp.act('T');
  select count(id) into n from public.users where id = pg_temp.f('S');
  perform pg_temp.ok_if(n = 0, 'an unrelated reviewer cannot see another profile');

  perform pg_temp.as_anon();
  select count(*) into n from public.quran_words;
  perform pg_temp.ok_if(n > 1000, 'anonymous visitors can read the public Quran snapshot (cached Mushaf reads)');
  select count(*) into n from public.error_types;
  perform pg_temp.ok_if(n > 0, 'anonymous visitors can read the error taxonomy (cached Mushaf toolbar)');
  select count(*) into n from public.users;
  perform pg_temp.ok_if(n = 0, 'anonymous visitors cannot read profiles');
  perform pg_temp.as_postgres();
end $$;

-- The archive is an offline snapshot and must never be available to API users.
do $$
begin
  perform pg_temp.as_postgres();
  perform pg_temp.ok_if(to_regclass('public.exams') is null and to_regclass('public.progress') is null,
    'legacy exam objects are retired');
  perform pg_temp.ok_if(to_regclass('ghars_archive.exams') is not null
    and not has_schema_privilege('authenticated','ghars_archive','usage')
    and not has_schema_privilege('anon','ghars_archive','usage'), 'archives are private');
  perform pg_temp.expect_fail(format('insert into public.user_roles (user_id,role) values (%L,%L)',
    pg_temp.f('T'),'examiner'), 'examiner role retired');
  perform pg_temp.ok_if(not private.is_certified_teacher(pg_temp.f('T')),
    'direct recipient does not need public eligibility');
end $$;
-- ============ 5. mushaf sessions, errors, acceptance, repeat counting ============
do $$
declare
  v_talq smallint; v_madd smallint;
  v_s1 uuid; v_s2 uuid; v_s3 uuid; v_s4 uuid; v_s5 uuid; v_s6 uuid;
  v_state text; n int; v_cnt bigint;
begin
  perform pg_temp.as_postgres();
  select id into v_talq from public.error_types where code = 'talqeen';
  select es.id into v_madd from public.error_subtypes es
    join public.error_types et on et.id = es.error_type_id
    where et.code = 'tajweed' and es.code = 'madd';

  -- listener opens a session and marks a word
  perform pg_temp.act('L');
  insert into public.mushaf_sessions (reciter_id, listener_id)
    values (pg_temp.f('R'), pg_temp.f('L')) returning id into v_s1;
  -- A complete recitation can have zero mistakes. Tested separately below.
  insert into public.mushaf_errors (session_id, reciter_id, marker_id, location, error_type_id)
    values (v_s1, pg_temp.f('R'), pg_temp.f('L'), '2:255:1', v_talq);
  perform pg_temp.expect_fail(
    format('insert into public.mushaf_errors (session_id, reciter_id, marker_id, location, error_type_id, subtype_id) values (%L,%L,%L,%L,%s,%s)',
           v_s1, pg_temp.f('R'), pg_temp.f('L'), '2:255:2', v_talq, v_madd),
    'a sub-type must belong to its error type');

  -- bismillah is not markable
  perform pg_temp.act('R');
  perform pg_temp.expect_fail(
    format('insert into public.mushaf_errors (reciter_id, marker_id, location, error_type_id) values (%L,%L,%L,%s)',
           pg_temp.f('R'), pg_temp.f('R'), '1:1:1', v_talq),
    'bismillah (1:1) is not markable');

  -- the listener sends; the draft is then locked
  perform pg_temp.act('L');
  select public.send_session(v_s1) into v_state;
  perform pg_temp.ok_if(v_state = 'awaiting_reciter_approval', 'listener sends a session for approval');
  perform pg_temp.expect_fail(
    format('insert into public.mushaf_errors (session_id, reciter_id, marker_id, location, error_type_id) values (%L,%L,%L,%L,%s)',
           v_s1, pg_temp.f('R'), pg_temp.f('L'), '2:255:3', v_talq),
    'marks cannot be added after sending');
  perform pg_temp.expect_fail(format('select public.respond_to_session(%L, true)', v_s1),
    'listener cannot accept its own session');

  -- the reciter may review marks once the listener has sent the session
  perform pg_temp.act('R');
  select count(*) into n from public.mushaf_errors where session_id = v_s1;
  perform pg_temp.ok_if(n = 1, 'reciter can review marks while deciding whether to accept');
  select public.respond_to_session(v_s1, true) into v_state;
  perform pg_temp.ok_if(v_state = 'accepted', 'reciter accepts the session');
  select count(*) into n from public.mushaf_errors where session_id = v_s1;
  perform pg_temp.ok_if(n = 1, 'reciter sees marks once accepted');
  perform pg_temp.expect_fail(format('select public.respond_to_session(%L, false)', v_s1),
    'a session cannot be answered twice');

  -- second accepted session with the same word and type → repeat count 2
  perform pg_temp.act('L');
  insert into public.mushaf_sessions (reciter_id, listener_id)
    values (pg_temp.f('R'), pg_temp.f('L')) returning id into v_s2;
  insert into public.mushaf_errors (session_id, reciter_id, marker_id, location, error_type_id)
    values (v_s2, pg_temp.f('R'), pg_temp.f('L'), '2:255:1', v_talq);
  select public.send_session(v_s2) into v_state;
  perform pg_temp.act('R');
  select public.respond_to_session(v_s2, true) into v_state;

  -- third session rejected with the same word → must not count
  perform pg_temp.act('L');
  insert into public.mushaf_sessions (reciter_id, listener_id)
    values (pg_temp.f('R'), pg_temp.f('L')) returning id into v_s3;
  insert into public.mushaf_errors (session_id, reciter_id, marker_id, location, error_type_id)
    values (v_s3, pg_temp.f('R'), pg_temp.f('L'), '2:255:1', v_talq);
  select public.send_session(v_s3) into v_state;
  perform pg_temp.act('R');
  select public.respond_to_session(v_s3, false) into v_state;
  perform pg_temp.ok_if(v_state = 'rejected', 'reciter rejects a session');

  perform pg_temp.as_postgres();
  select repeat_count into v_cnt from public.v_error_repeat_counts
    where reciter_id = pg_temp.f('R') and location = '2:255:1' and error_type_id = v_talq;
  perform pg_temp.ok_if(v_cnt = 2, 'repeat count counts accepted sessions only (expected 2)');

  -- pending marks remain available for the reciter's review (second session)
  perform pg_temp.act('L');
  insert into public.mushaf_sessions (reciter_id, listener_id)
    values (pg_temp.f('R'), pg_temp.f('L')) returning id into v_s4;
  insert into public.mushaf_errors (session_id, reciter_id, marker_id, location, error_type_id)
    values (v_s4, pg_temp.f('R'), pg_temp.f('L'), '2:255:4', v_talq);
  select public.send_session(v_s4) into v_state;
  perform pg_temp.act('R');
  select count(*) into n from public.mushaf_errors where session_id = v_s4;
  perform pg_temp.ok_if(n = 1, 'pending marks are visible to the reciter (second session)');

  -- drafts are the listener's private work: the reciter must not see them
  perform pg_temp.act('L');
  insert into public.mushaf_sessions (reciter_id, listener_id)
    values (pg_temp.f('R'), pg_temp.f('L')) returning id into v_s6;
  perform pg_temp.act('R');
  select count(*) into n from public.mushaf_sessions
    where reciter_id = pg_temp.f('R') and state = 'draft';
  perform pg_temp.ok_if(n = 0, 'reciter cannot see the listener draft sessions');

  -- auto-accept: the reciter trusts the listener, so the session is accepted at once
  perform pg_temp.act('R');
  insert into public.auto_accept_list (reciter_id, listener_id) values (pg_temp.f('R'), pg_temp.f('L'));
  perform pg_temp.act('L');
  insert into public.mushaf_sessions (reciter_id, listener_id)
    values (pg_temp.f('R'), pg_temp.f('L')) returning id into v_s5;
  insert into public.mushaf_errors (session_id, reciter_id, marker_id, location, error_type_id)
    values (v_s5, pg_temp.f('R'), pg_temp.f('L'), '2:255:5', v_talq);
  select public.send_session(v_s5) into v_state;
  perform pg_temp.ok_if(v_state = 'accepted', 'auto-accept trusted listener is accepted immediately');

  -- contact details: the session partner row is visible, but names stay private
  perform pg_temp.act('L');
  select count(id) into n from public.users where id = pg_temp.f('R');
  perform pg_temp.ok_if(n = 1, 'session partners can see each other (non-draft session)');
  perform pg_temp.act('X');
  select count(id) into n from public.users where id = pg_temp.f('R');
  perform pg_temp.ok_if(n = 0, 'strangers cannot see the reciter contact details');
  perform pg_temp.as_postgres();
end $$;

-- ============ 5b. reciter-submitted sessions and word-linked corrections ============
do $$
declare
  v_talq smallint;
  v_direct uuid;
  v_public uuid;
  v_state text;
  v_code text;
  n int;
begin
  perform pg_temp.as_postgres();
  select id into v_talq from public.error_types where code = 'talqeen';

  perform pg_temp.act('S');
  perform pg_temp.expect_fail(
    format('insert into public.mushaf_sessions (reciter_id,listener_id,session_flow) values (%L,%L,%L)',
      pg_temp.f('S'),pg_temp.f('S'),'reciter_review'), 'cannot send to self');
  insert into public.mushaf_sessions (
    reciter_id, listener_id, delivery_mode, session_flow, start_page
  ) values (
    pg_temp.f('S'), pg_temp.f('T'), 'direct', 'reciter_review', 255
  ) returning id into v_direct;
  insert into public.session_audio_recordings (
    session_id, reciter_id, storage_path, media_type, duration_seconds
  ) values (
    v_direct, pg_temp.f('S'),
    pg_temp.auth_of('S')::text || '/session-audio/' || v_direct::text || '/recitation.webm',
    'audio/webm', 8
  );
  update public.mushaf_sessions
  set range_start = '89:1:1', range_end = '89:3:2'
  where id = v_direct;
  perform pg_temp.act('T');
  select count(*) into n from public.mushaf_sessions where id = v_direct;
  perform pg_temp.ok_if(n = 0, 'direct reviewer cannot see a reciter draft before submission');
  select count(*) into n from public.session_audio_recordings where session_id = v_direct;
  perform pg_temp.ok_if(n = 0, 'direct reviewer cannot hear audio before submission');

  perform pg_temp.act('S');
  select public.submit_recitation_session(v_direct) into v_state;
  perform pg_temp.ok_if(v_state = 'awaiting_teacher_review', 'reciter can submit a recorded direct session');

  perform pg_temp.act('T');
  select start_page into n from public.mushaf_sessions where id = v_direct;
  perform pg_temp.ok_if(n = 255, 'session keeps the page where recitation began');
  select public.start_session_review(v_direct) into v_state;
  perform pg_temp.ok_if(v_state = 'teacher_review', 'ordinary direct recipient can begin review');
  insert into public.mushaf_errors (
    session_id, reciter_id, marker_id, location, error_type_id
  ) values (
    v_direct, pg_temp.f('S'), pg_temp.f('T'), '2:255:6', v_talq
  );
  insert into public.session_word_corrections (
    session_id, reciter_id, marker_id, location, storage_path, media_type, duration_seconds, note
  ) values (
    v_direct, pg_temp.f('S'), pg_temp.f('T'), '2:255:6',
    pg_temp.auth_of('T')::text || '/session-corrections/' || v_direct::text || '/word-1.webm',
    'audio/webm', 8, 'انتبه إلى نطق الكلمة'
  );
  select count(*) into n
  from public.session_word_corrections
  where session_id = v_direct;
  perform pg_temp.ok_if(n = 1, 'teacher can save a voice correction linked to one word');

  -- The reciter does not see teacher feedback until the review is returned.
  perform pg_temp.act('S');
  select count(*) into n from public.session_word_corrections where session_id = v_direct;
  perform pg_temp.ok_if(n = 0, 'word corrections stay hidden while the teacher is reviewing');
  select count(*) into n from public.mushaf_errors where session_id = v_direct;
  perform pg_temp.ok_if(n = 0, 'review marks stay hidden until the teacher returns the session');
  perform pg_temp.expect_fail(
    format('select public.return_session_to_reciter(%L)', v_direct),
    'reciter cannot return a session as if they were the teacher'
  );

  perform pg_temp.act('T');
  select public.return_session_to_reciter(v_direct) into v_state;
  perform pg_temp.ok_if(v_state = 'returned', 'teacher can return the reviewed session');
  perform pg_temp.act('S');
  select count(*) into n from public.session_word_corrections where session_id = v_direct;
  perform pg_temp.ok_if(n = 1, 'reciter can hear word corrections after the session is returned');
  select count(*) into n from public.mushaf_errors where session_id = v_direct;
  perform pg_temp.ok_if(n = 1, 'reciter can see teacher marks after the session is returned');

  -- The viewer invitation alone never shares audio.
  insert into public.viewer_list (owner_id,viewer_id) values (pg_temp.f('S'),pg_temp.f('S4'));
  perform pg_temp.act('S4');
  perform public.accept_viewer_invite((select id from public.viewer_list
    where owner_id = pg_temp.f('S') and viewer_id = pg_temp.f('S4')));
  select count(*) into n from public.session_audio_recordings where session_id = v_direct;
  perform pg_temp.ok_if(n = 0, 'viewer audio is off by default');
  perform pg_temp.act('S');
  update public.viewer_list set can_listen = true where viewer_id = pg_temp.f('S4');
  perform pg_temp.act('S4');
  select count(*) into n from public.session_audio_recordings where session_id = v_direct;
  perform pg_temp.ok_if(n = 1, 'explicit grant shares the completed recording');
  perform pg_temp.act('S');
  delete from public.viewer_list where viewer_id = pg_temp.f('S4');
  perform pg_temp.act('S4');
  select count(*) into n from public.session_audio_recordings where session_id = v_direct;
  perform pg_temp.ok_if(n = 0, 'deleting the grant revokes recording access');

  -- Public work is visible only in the certified-teacher queue and one
  -- eligible teacher claims it atomically.
  perform pg_temp.as_postgres();
  insert into public.user_roles(user_id,role) values (pg_temp.f('L'),'corrector');

  perform pg_temp.act('S');
  insert into public.mushaf_sessions (
    reciter_id, listener_id, delivery_mode, session_flow, start_page
  ) values (
    pg_temp.f('S'), null, 'public', 'reciter_review', 2
  ) returning id into v_public;
  insert into public.session_audio_recordings (
    session_id, reciter_id, storage_path, media_type, duration_seconds
  ) values (
    v_public, pg_temp.f('S'),
    pg_temp.auth_of('S')::text || '/session-audio/' || v_public::text || '/public-recitation.webm',
    'audio/webm', 60
  );
  select public.submit_recitation_session(v_public) into v_state;

  perform pg_temp.act('T2');
  select count(*) into n from public.mushaf_sessions where id = v_public;
  perform pg_temp.ok_if(n = 0, 'non-certified users cannot browse public sessions');
  perform pg_temp.expect_fail(
    format('select public.start_session_review(%L)', v_public),
    'non-certified users cannot claim public sessions'
  );

  perform pg_temp.act('L');
  select count(*) into n from public.mushaf_sessions where id = v_public;
  perform pg_temp.ok_if(n = 1, 'certified teachers can see the unclaimed public queue');
  select user_code into v_code from public.users where id = pg_temp.f('S');
  perform pg_temp.ok_if(v_code is not null, 'eligible public reviewers see the submitter code, not their name');
  perform pg_temp.expect_fail(
    format('select name from public.users where id = %L', pg_temp.f('S')),
    'eligible public reviewers still cannot read submitter names'
  );
  select public.start_session_review(v_public) into v_state;
  perform pg_temp.ok_if(v_state = 'teacher_review', 'certified teacher can claim a public session');

  perform pg_temp.act('E');
  perform pg_temp.expect_fail(format('select public.start_session_review(%L)',v_public),
    'another approved corrector cannot claim a session twice');
  select count(*) into n from public.mushaf_sessions where id = v_public;
  perform pg_temp.ok_if(n = 0, 'claimed public session leaves the shared queue');
  perform pg_temp.as_postgres();
end $$;

-- ============ 7. common errors ============
do $$
declare v_cat smallint; v_id uuid; n int;
begin
  perform pg_temp.as_postgres();
  select id into v_cat from public.common_error_categories order by sort limit 1;

  perform pg_temp.act('S');
  insert into public.common_errors (category_id, correct_text, incorrect_text, submitted_by)
    values (v_cat, 'وَطُورِ', 'وَطُورِي', pg_temp.f('S')) returning id into v_id;
  perform pg_temp.expect_fail(
    format('insert into public.common_errors (category_id, correct_text, incorrect_text, submitted_by, state) values (%s,%L,%L,%L,%L)',
           v_cat, 'a', 'b', pg_temp.f('S'), 'approved'),
    'a submission cannot be created already approved');

  perform pg_temp.act('X');
  select count(*) into n from public.common_errors where id = v_id;
  perform pg_temp.ok_if(n = 0, 'pending submissions are private to the submitter');

  perform pg_temp.act('A');
  update public.common_errors set state = 'approved', reviewed_by = pg_temp.f('A') where id = v_id;
  perform pg_temp.act('X');
  select count(*) into n from public.common_errors where id = v_id;
  perform pg_temp.ok_if(n = 1, 'approved submissions are visible to all learners');
  perform pg_temp.as_postgres();
end $$;

-- ============ 9. names privacy, my_profile, admin view, chat, signup auto-confirm ============
do $$
declare n int; v_name text; v_json jsonb; v_state text;
begin
  -- names/emails/phones are readable by their owner and admins only (migration 0013)
  perform pg_temp.act('S');
  perform pg_temp.expect_fail(
    format('select name from public.users where id = %L', pg_temp.f('S')),
    'users cannot select the name column, not even their own row');
  perform pg_temp.expect_fail(
    format('select email from public.users where id = %L', pg_temp.f('T')),
    'users cannot select the email column of anyone');

  -- self profile comes from the definer function
  select public.my_profile() into v_json;
  perform pg_temp.ok_if(v_json->>'name' = split_part(v_json->>'email', '@', 1)
    and v_json->>'user_code' is not null,
    'my_profile() returns the signed-in user''s full profile');

  -- the admin view hides everything from non-admins and shows names to admins
  select count(id) into n from public.v_users_admin;
  perform pg_temp.ok_if(n = 0, 'v_users_admin is empty for regular users');
  perform pg_temp.act('A');
  select count(name) into n from public.v_users_admin where id = pg_temp.f('S');
  perform pg_temp.ok_if(n = 1, 'admins read names through v_users_admin');

  -- Direct participants can chat after submission.
  perform pg_temp.act('S');
  insert into public.chat_messages (sender_id, recipient_id, body)
    values (pg_temp.f('S'), pg_temp.f('T'), 'سلام عليكم معلم');
  perform pg_temp.expect_fail(
    format('insert into public.chat_messages (sender_id, recipient_id, body) values (%L, %L, %L)',
           pg_temp.f('S'), pg_temp.f('X'), 'hi'),
    'cannot chat with an unrelated user');
  perform pg_temp.expect_fail(
    format('insert into public.chat_messages (sender_id, recipient_id, body) values (%L, %L, %L)',
           pg_temp.f('X'), pg_temp.f('S'), 'hi'),
    'a stranger cannot initiate chat either');

  -- the teacher reads it; bodies are immutable; the receipt can be set once
  perform pg_temp.act('T');
  select count(id) into n from public.chat_messages where sender_id = pg_temp.f('S');
  perform pg_temp.ok_if(n = 1, 'the assigned teacher receives the chat message');
  perform pg_temp.expect_fail(
    format('update public.chat_messages set body = %L where sender_id = %L', 'edited', pg_temp.f('S')),
    'chat message bodies are immutable');
  update public.chat_messages set read_at = now() where sender_id = pg_temp.f('S');
  get diagnostics n = row_count;
  perform pg_temp.ok_if(n = 1, 'the recipient can mark a message read');
  update public.chat_messages set read_at = now() where sender_id = pg_temp.f('S');
  get diagnostics n = row_count;
  perform pg_temp.ok_if(n = 0, 'read_at can only be set once');

  -- signup needs no email confirmation: the trigger confirms on insert
  perform pg_temp.as_postgres();
  v_state := gen_random_uuid()::text;
  insert into auth.users (
    id, instance_id, aud, role, email, encrypted_password, raw_user_meta_data,
    raw_app_meta_data, created_at, updated_at, confirmation_token,
    is_sso_user, is_anonymous
  ) values (
    v_state::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    'fx_confirm_' || substr(v_state, 1, 8) || '@test.local', 'x',
    jsonb_build_object('name', 'تأكيد فوري'), '{}'::jsonb,
    now(), now(), 'pending-token', false, false
  );
  select (email_confirmed_at is not null)::int, confirmation_token into n, v_name
    from auth.users where id = v_state::uuid;
  perform pg_temp.ok_if(n = 1, 'signup is confirmed immediately (no email round-trip)');
  perform pg_temp.ok_if(v_name = '', 'confirmation token is cleared on signup');
end $$;

-- ============ 8. function privileges and RLS coverage ============
do $$
declare n int;
begin
  perform pg_temp.as_postgres();
  perform pg_temp.ok_if(not has_function_privilege('authenticated', 'public.notify(uuid,text,jsonb)', 'EXECUTE'),
    'signed-in users cannot call notify() directly');
  perform pg_temp.ok_if(not has_function_privilege('anon', 'public.is_admin()', 'EXECUTE'),
    'anon cannot call is_admin()');
  perform pg_temp.ok_if(has_function_privilege('authenticated', 'public.is_admin()', 'EXECUTE'),
    'signed-in users can call is_admin() (used by RLS)');
  perform pg_temp.ok_if(has_function_privilege('authenticated', 'public.submit_recitation_session(uuid)', 'EXECUTE'),
    'signed-in users can submit their own recitation session');
  perform pg_temp.ok_if(has_function_privilege('authenticated', 'public.start_session_review(uuid)', 'EXECUTE'),
    'signed-in users can start a session review');
  perform pg_temp.ok_if(has_function_privilege('authenticated', 'public.return_session_to_reciter(uuid)', 'EXECUTE'),
    'signed-in users can return a reviewed session');
  perform pg_temp.ok_if(not has_function_privilege('anon', 'public.submit_recitation_session(uuid)', 'EXECUTE'),
    'anonymous users cannot submit a recitation session');
  perform pg_temp.ok_if(not has_function_privilege('anon', 'private.is_certified_teacher(uuid)', 'EXECUTE'),
    'anonymous users cannot call the teacher eligibility helper');
  perform pg_temp.ok_if(not has_table_privilege('anon', 'public.session_word_corrections', 'SELECT,INSERT,UPDATE,DELETE'),
    'anonymous users have no access to session word corrections');
  perform pg_temp.ok_if(has_table_privilege('authenticated', 'public.session_word_corrections', 'SELECT,INSERT,DELETE')
    and not has_table_privilege('authenticated', 'public.session_word_corrections', 'UPDATE'),
    'authenticated users receive only the intended word-correction table privileges');
  perform pg_temp.ok_if(has_function_privilege('authenticated', 'public.my_profile()', 'EXECUTE'),
    'signed-in users can call my_profile()');
  perform pg_temp.ok_if(not has_function_privilege('anon', 'public.my_profile()', 'EXECUTE'),
    'anon cannot call my_profile()');
  perform pg_temp.ok_if(has_function_privilege('authenticated', 'public.can_chat_with(uuid)', 'EXECUTE'),
    'signed-in users can call can_chat_with()');
  perform pg_temp.ok_if(not has_function_privilege('anon', 'public.can_chat_with(uuid)', 'EXECUTE'),
    'anon cannot call can_chat_with()');
  select count(*) into n from pg_tables where schemaname = 'public' and not rowsecurity;
  perform pg_temp.ok_if(n = 0, 'row-level security is enabled on every public table');
end $$;

-- ============ 9. viewer list ============
do $$
declare
  n int;
  v_row uuid;
begin
  -- R adds a fresh self-mark at a dedicated location; the whole test hinges on it
  perform pg_temp.act('R');
  insert into public.mushaf_errors (reciter_id, marker_id, location, error_type_id)
    select pg_temp.f('R'), pg_temp.f('R'), '2:30:1', id
    from public.error_types where code = 'talqeen';

  -- the owner invites an existing account; nobody can extend someone else's list
  insert into public.viewer_list (owner_id, viewer_id, can_view_errors, can_view_sessions)
    values (pg_temp.f('R'), pg_temp.f('X'), true, true)
    returning id into v_row;
  perform pg_temp.ok_if(v_row is not null, 'owner can invite an existing account');
  perform pg_temp.act('X');
  perform pg_temp.expect_fail(
    format('insert into public.viewer_list (owner_id, viewer_id) values (%L, %L)',
      pg_temp.f('R'), pg_temp.f('T2')),
    'only the owner can add to his own viewer list');

  -- pending: the viewer cannot read the owner's marks yet
  select count(*) into n
    from public.mushaf_errors where reciter_id = pg_temp.f('R') and location = '2:30:1';
  perform pg_temp.ok_if(n = 0, 'a pending viewer cannot read the owner''s marks');

  -- only the invited viewer can accept; the owner cannot accept on his behalf
  perform pg_temp.act('R');
  perform pg_temp.expect_fail(
    format('select public.accept_viewer_invite(%L)', v_row),
    'the owner cannot accept the invite for the viewer');
  perform pg_temp.act('X');
  perform public.accept_viewer_invite(v_row);

  -- accepted: the viewer reads the owner's self-marks
  select count(*) into n
    from public.mushaf_errors where reciter_id = pg_temp.f('R') and location = '2:30:1';
  perform pg_temp.ok_if(n = 1, 'an accepted viewer reads the owner''s self-marks');


  perform pg_temp.act('R');
  update public.viewer_list set can_view_errors = false where id = v_row;
  perform pg_temp.act('X');
  select count(*) into n from public.mushaf_errors where reciter_id = pg_temp.f('R') and location = '2:30:1';
  perform pg_temp.ok_if(n = 0, 'owner can revoke error access');
  update public.viewer_list set can_listen = true where id = v_row;
  get diagnostics n = row_count;
  perform pg_temp.ok_if(n = 0, 'viewer cannot grant their own audio access');
  perform pg_temp.act('R');
  update public.viewer_list set can_view_errors = true where id = v_row;
  perform pg_temp.act('X');
  select count(*) into n from public.mushaf_sessions
    where reciter_id = pg_temp.f('R') and state <> 'draft';
  perform pg_temp.ok_if(n > 0, 'an accepted viewer sees the owner''s sent sessions');
  select count(*) into n from public.mushaf_sessions where state = 'draft';
  perform pg_temp.ok_if(n = 0, 'draft sessions stay invisible to the viewer');

  -- marks of OTHER reciters are never exposed (the owner was only a listener there)
  select count(*) into n from public.mushaf_errors where reciter_id = pg_temp.f('S');
  perform pg_temp.ok_if(n = 0, 'marks of other reciters stay invisible to the viewer');

  -- the viewer may leave (the owner can remove him too): both delete as themselves
  perform pg_temp.act('X');
  delete from public.viewer_list where id = v_row;
  select count(*) into n from public.viewer_list where owner_id = pg_temp.f('R');
  perform pg_temp.ok_if(n = 0, 'the viewer can leave the list himself');
  perform pg_temp.as_postgres();
end $$;

-- ============ 10. peer reviews, corrector role, and draft start_page update ============
do $$
declare
  v_talq smallint;
  v_sess uuid;
  v_pr uuid;
  n int;
begin
  perform pg_temp.as_postgres();
  select id into v_talq from public.error_types where code = 'talqeen';

  -- Admin grants 'corrector' role to X; X becomes eligible to review reciter_review sessions
  insert into public.user_roles (user_id, role) values (pg_temp.f('X'), 'corrector')
  on conflict do nothing;
  perform pg_temp.ok_if(private.is_certified_teacher(pg_temp.f('X')),
    'corrector role grants teacher review eligibility');

  -- Student S creates a draft reciter_review session on page 582, then updates start_page to 595 while in draft
  perform pg_temp.act('S');
  insert into public.mushaf_sessions (
    reciter_id, listener_id, delivery_mode, session_flow, start_page
  ) values (
    pg_temp.f('S'), pg_temp.f('T'), 'direct', 'reciter_review', 582
  ) returning id into v_sess;

  update public.mushaf_sessions set start_page = 595 where id = v_sess;
  select start_page into n from public.mushaf_sessions where id = v_sess;
  perform pg_temp.ok_if(n = 595, 'draft session start_page can be updated when whole-Quran segmentation detects the page');

  insert into public.session_audio_recordings (
    session_id, reciter_id, storage_path, media_type, duration_seconds
  ) values (
    v_sess, pg_temp.f('S'),
    pg_temp.auth_of('S')::text || '/session-audio/' || v_sess::text || '/rec.webm',
    'audio/webm', 10
  );
  perform public.submit_recitation_session(v_sess);

  insert into public.viewer_list(owner_id,viewer_id,can_escalate)
    values(pg_temp.f('S'),pg_temp.f('T'),true);
  perform pg_temp.act('T');
  perform public.accept_viewer_invite((select id from public.viewer_list
    where owner_id=pg_temp.f('S') and viewer_id=pg_temp.f('T')));
  perform public.start_session_review(v_sess);
  perform public.finish_correction(v_sess,'[]','ملاحظات عامة على التلاوة');
  insert into public.session_peer_reviews (
    session_id, step_order, requester_id, reviewer_id, status, notes
  ) values (
    v_sess, 1, pg_temp.f('T'), pg_temp.f('X'), 'pending', 'أرجو مراجعة التجويد'
  ) returning id into v_pr;

  -- Peer reviewer X can see the session, add a mark, and approve the peer review
  perform pg_temp.act('X');
  select count(*) into n from public.mushaf_sessions where id = v_sess;
  perform pg_temp.ok_if(n = 1, 'peer reviewer can read the escalated session');
  insert into public.mushaf_errors (
    session_id, reciter_id, marker_id, location, error_type_id
  ) values (
    v_sess, pg_temp.f('S'), pg_temp.f('X'), '91:7:1', v_talq
  );
  update public.session_peer_reviews
  set status = 'approved', notes = 'تم التدقيق، ممتاز', completed_at = now()
  where id = v_pr;

  select count(*) into n from public.session_peer_reviews where id = v_pr and status = 'approved';
  perform pg_temp.ok_if(n = 1, 'peer reviewer can approve and complete the review step');
  perform pg_temp.as_postgres();
end $$;

-- 11. Personal navigation, private recordings and atomic correction delivery.
do $$
declare
  sid uuid;
  step_id uuid;
  kind smallint;
  changes jsonb;
  outcome text;
  n int;
begin
  perform pg_temp.act('S');
  insert into public.reading_positions(page) values (582);
  update public.reading_positions set page=583 where owner_id=pg_temp.f('S');
  perform pg_temp.expect_fail('update public.reading_positions set page=605','page must be in the Mushaf');
  insert into public.mushaf_sessions(reciter_id,session_flow,delivery_mode,start_page,private_saved)
    values(pg_temp.f('S'),'reciter_review','public',582,true) returning id into sid;
  insert into public.session_audio_recordings(session_id,reciter_id,storage_path,media_type,duration_seconds)
    values(sid,pg_temp.f('S'),pg_temp.auth_of('S')::text||'/session-audio/'||sid::text||'/private.webm','audio/webm',9);
  perform pg_temp.expect_fail(format('select public.submit_recitation_session(%L)',sid),'private audio stays out of queue');
  perform pg_temp.act('E');
  select count(*) into n from public.reading_positions where owner_id=pg_temp.f('S');
  perform pg_temp.ok_if(n=0,'corrector cannot read personal position');
  select count(*) into n from public.mushaf_sessions where id=sid;
  perform pg_temp.ok_if(n=0,'corrector cannot view a private draft');

  perform pg_temp.act('T');
  insert into public.mushaf_sessions(reciter_id,listener_id,start_page)
    values(pg_temp.f('S'),pg_temp.f('T'),582) returning id into sid;
  select id into kind from public.error_types where code='tajweed';
  changes:=jsonb_build_array(jsonb_build_object('location','78:1:2','removeIds','[]'::jsonb,
    'insert',jsonb_build_object('typeId',kind,'letterIndex',0)));
  perform pg_temp.expect_fail(format('select public.finish_correction(%L,%L,%L,%L)',sid,changes,'test',pg_temp.f('S')),
    'reciter cannot be assigned as peer');
  select count(*) into n from public.mushaf_errors where session_id=sid;
  perform pg_temp.ok_if(n=0,'invalid review leaves no partial correction');
  outcome:=public.finish_correction(sid,changes,'ملاحظات',pg_temp.f('X'));
  perform pg_temp.ok_if(outcome in ('accepted','awaiting_reciter_approval'),'student receives result immediately');
  perform pg_temp.expect_fail(format('select public.finish_correction(%L,%L,null)',sid,changes),'double submit rejected');
  perform pg_temp.act('S');
  select count(*) into n from public.mushaf_sessions where id=sid and general_notes='ملاحظات';
  perform pg_temp.ok_if(n=1,'student can read the general notes');
  perform pg_temp.act('X');
  select id into step_id from public.session_peer_reviews where session_id=sid and reviewer_id=pg_temp.f('X');
  outcome:=public.finish_correction(sid,'[]','تمت المراجعة',null,step_id);
  perform pg_temp.ok_if(outcome='peer_completed','the assigned peer can finish a review');
  perform pg_temp.as_postgres();
end $$;

-- Retired roster rows must remain stored without being accessible from old clients.
do $$
declare group_id uuid; pupil uuid; book uuid:=gen_random_uuid();
begin
  perform pg_temp.as_postgres();
  insert into public.circles(owner_id,name) values(pg_temp.f('T'),'legacy') returning id into group_id;
  insert into public.circle_students(circle_id,name) values(group_id,'legacy pupil') returning id into pupil;
  insert into public.roster_books(id,owner_id,student_id,page,marks) values(book,pg_temp.f('T'),pupil,582,'[]');
  perform pg_temp.act('T');
  perform pg_temp.expect_fail('select * from public.circles','retired circle list inaccessible');
  perform pg_temp.expect_fail('select * from public.roster_books','retired books inaccessible');
  perform pg_temp.expect_fail('select * from public.my_roster_requests()','retired invitations inaccessible');
  perform pg_temp.ok_if(not has_any_column_privilege('authenticated','public.circle_students','update')
    and not has_function_privilege('authenticated','public.accept_roster_request(uuid)','execute'),
    'no residual column grant or linking RPC');
  perform pg_temp.as_postgres();
  perform pg_temp.ok_if(exists(select from public.circle_students s join public.roster_books b
    on b.student_id=s.id where s.id=pupil and s.person_id is null and b.id=book),'unlinked history preserved');
end $$;

-- Phase 1: independent grants, resume positions, no-error sessions and parallel reviews.
do $$
declare
  student uuid:=pg_temp.f('S2'); teacher uuid:=pg_temp.f('T2');
  peer uuid:=pg_temp.f('X'); other_peer uuid:=pg_temp.f('S5');
  sid uuid; invitation uuid; request_id uuid; mark_id uuid; voice_id uuid;
  clip text; kind smallint; n int;
begin
  perform pg_temp.act('T2');
  insert into public.person_aliases(owner_id,person_id,name,pinned,preferred_flow)
    values(teacher,student,'private name',true,'teacher_marks');
  insert into public.partner_positions(partner_id,page) values(student,484);
  insert into public.mushaf_sessions(reciter_id,listener_id) values(student,teacher) returning id into sid;
  update public.mushaf_sessions set title='review',range_start='78:1:1',range_end='78:2:1',range_source='manual' where id=sid;
  perform pg_temp.expect_fail(format('update public.mushaf_sessions set range_end=%L where id=%L','2:255:1',sid),'range cannot run backwards');
  insert into public.session_positions(session_id,page) values(sid,582);
  insert into public.session_flags(session_id,location) values(sid,'78:1:1');
  perform pg_temp.expect_fail(format('select public.finish_with_reviewers(%L,%L,null,array[%L::uuid])',sid,'[]',peer),
    'saving a contact cannot authorize escalation');
  perform pg_temp.ok_if(exists(select from public.mushaf_sessions where id=sid and state='draft' and title='review'),
    'denied escalation rolls back delivery');
  perform pg_temp.act('S2');
  perform pg_temp.ok_if(not exists(select from public.person_aliases where owner_id=teacher)
    and not exists(select from public.partner_positions where owner_id=teacher)
    and not exists(select from public.session_positions where session_id=sid),'private alias and resume positions');
  insert into public.viewer_list(owner_id,viewer_id,can_escalate) values(student,teacher,true) returning id into invitation;
  perform pg_temp.act('T2');
  perform public.accept_viewer_invite(invitation);
  perform pg_temp.ok_if(exists(select from public.viewer_list where id=invitation
    and not can_view_sessions and not can_view_errors and not can_listen),'new grants off by default');
  perform pg_temp.ok_if(public.finish_with_reviewers(sid,'[]',null,array[peer,peer,other_peer])='awaiting_reciter_approval',
    'zero mistakes allowed and batch submitted');
  select count(*) into n from public.session_peer_reviews where session_id=sid;
  perform pg_temp.ok_if(n=2,'one request per reviewer');
  perform pg_temp.expect_fail(format('insert into public.session_peer_reviews(session_id,requester_id,reviewer_id) values(%L,%L,%L)',
    sid,teacher,peer),'duplicate peer blocked even through direct insert');
  perform pg_temp.act('S2');
  perform public.respond_to_session(sid,true);
  perform pg_temp.ok_if(not exists(select from public.session_flags where session_id=sid),'private flag not delivered');
  perform pg_temp.act('X');
  select id into strict request_id from public.session_peer_reviews where session_id=sid;
  select id into strict kind from public.error_types where code='addition';
  perform pg_temp.expect_fail(format('insert into public.mushaf_errors(session_id,reciter_id,marker_id,location,error_type_id,gap_index)
    values(%L,%L,%L,%L,%s,80)',sid,student,peer,'78:1:1',kind),'gap beyond base letters rejected');
  insert into public.mushaf_errors(session_id,reciter_id,marker_id,location,error_type_id,gap_index,adopted_at)
    values(sid,student,peer,'78:1:1',kind,1,now()) returning id into mark_id;
  perform pg_temp.ok_if(exists(select from public.mushaf_errors where id=mark_id and adopted_at is null),
    'valid letter gap cannot forge approval');
  clip:=pg_temp.auth_of('X')::text||'/session-corrections/'||sid::text||'/gap.webm';
  insert into storage.objects(id,bucket_id,name) values(gen_random_uuid(),'audio',clip);
  insert into public.session_word_corrections(session_id,reciter_id,marker_id,location,gap_index,storage_path,media_type,duration_seconds)
    values(sid,student,peer,'78:1:1',0,clip,'audio/webm',3) returning id into voice_id;
  perform pg_temp.act('S5');
  delete from public.mushaf_errors where id=mark_id;
  perform pg_temp.ok_if(not exists(select from public.mushaf_errors where id=mark_id)
    and not exists(select from storage.objects where name=clip),'parallel reviewer cannot read a peer draft or audio');
  perform pg_temp.act('X');
  perform pg_temp.ok_if(exists(select from public.mushaf_errors where id=mark_id),'parallel reviewer cannot delete peer mark');
  perform public.finish_correction(sid,'[]','peer notes',null,request_id);
  perform pg_temp.expect_fail(format('select public.adopt_review_items(%L,array[%L::uuid],null)',request_id,mark_id),
    'reviewer cannot publish own mark');
  perform pg_temp.act('S2');
  perform pg_temp.ok_if(not exists(select from public.session_peer_reviews where session_id=sid)
    and not exists(select from public.mushaf_errors where id=mark_id)
    and not exists(select from storage.objects where name=clip),'reciter cannot read unapproved feedback');
  perform pg_temp.act('T2');
  perform pg_temp.ok_if(exists(select from public.mushaf_errors where id=mark_id)
    and exists(select from storage.objects where name=clip),'primary listener receives completed peer feedback');
  perform public.adopt_review_items(request_id,array[mark_id],array[voice_id]);
  perform pg_temp.act('S2');
  perform pg_temp.ok_if(exists(select from public.mushaf_errors where id=mark_id and marker_id=peer)
    and exists(select from storage.objects where name=clip),'adopted feedback retains author and audio');
  insert into public.viewer_list(owner_id,viewer_id,can_view_errors) values(student,pg_temp.f('S3'),true) returning id into invitation;
  perform pg_temp.act('S3');
  perform public.accept_viewer_invite(invitation);
  perform pg_temp.ok_if(exists(select from public.mushaf_errors where id=mark_id)
    and not exists(select from public.mushaf_sessions where id=sid)
    and not exists(select from storage.objects where name=clip),'marks only, no history or audio');
  perform pg_temp.act('S2');
  update public.viewer_list set can_view_errors=false,can_view_sessions=true where id=invitation;
  perform pg_temp.act('S3');
  perform pg_temp.ok_if(not exists(select from public.mushaf_errors where id=mark_id)
    and exists(select from public.mushaf_sessions where id=sid),'history only, no marks');
  perform pg_temp.act('T2');
  insert into public.auto_accept_list(reciter_id,listener_id) values(teacher,student);
  perform pg_temp.act('S2');
  insert into public.mushaf_sessions(reciter_id,listener_id,session_flow)
    values(student,teacher,'reciter_review') returning id into sid;
  perform pg_temp.expect_fail(format('insert into public.session_audio_recordings(session_id,reciter_id,storage_path,media_type,duration_seconds)
    values(%L,%L,%L,%L,4)',sid,student,clip,'audio/webm'),'cannot attach another user clip');
  insert into public.session_audio_recordings(session_id,reciter_id,storage_path,media_type,duration_seconds)
    values(sid,student,pg_temp.auth_of('S2')::text||'/session-audio/'||sid::text||'/test.webm','audio/webm',4);
  perform pg_temp.ok_if(public.submit_recitation_session(sid)='teacher_review','direct auto-accept starts review without returning it');
  insert into public.mushaf_sessions(reciter_id,listener_id,session_flow)
    values(student,other_peer,'reciter_review') returning id into sid;
  insert into public.session_audio_recordings(session_id,reciter_id,storage_path,media_type,duration_seconds)
    values(sid,student,pg_temp.auth_of('S2')::text||'/session-audio/'||sid::text||'/test.webm','audio/webm',4);
  perform pg_temp.ok_if(public.submit_recitation_session(sid)='awaiting_teacher_review','auto-accept is per recipient');
  perform pg_temp.expect_fail(format('select public.decline_recitation(%L)',sid),'sender cannot decline their own recording');
  perform pg_temp.act('S5');
  perform public.decline_recitation(sid);
  perform pg_temp.ok_if(not exists(select from public.session_audio_recordings where session_id=sid),
    'declining ends listener audio access');
  perform pg_temp.expect_fail(format('select public.start_session_review(%L)',sid),'rejected review cannot be started');
  perform pg_temp.as_postgres();
end $$;

-- Contacts are directional. Saving a name does not bypass invitation acceptance.
do $$
declare
  me uuid:=pg_temp.f('S4'); partner uuid:=pg_temp.f('T2'); second_person uuid:=pg_temp.f('L');
  code1 text; code2 text; request uuid:=gen_random_uuid(); first_id uuid; result record;
begin
  select user_code into code1 from public.users where id=partner;
  select user_code into code2 from public.users where id=second_person;
  perform pg_temp.act('S4');
  perform public.save_contact(code1,'first',false,null,true,false,false,false,true);
  perform public.save_contact(code2,'second',false,null,false,false,false,false,false);
  perform pg_temp.expect_fail(format('select public.save_contact(%L,%L,false,null,false,false,false,false,false)',code1,'duplicate'),'duplicate code blocked');
  perform pg_temp.ok_if(exists(select from public.viewer_list where owner_id=me and viewer_id=partner
    and state='pending' and can_view_errors and not can_listen and not can_view_sessions),'independent grants pending');
  perform pg_temp.ok_if(exists(select from public.auto_accept_list where reciter_id=me and listener_id=partner),'per-contact acceptance');
  select * into strict result from public.open_contact_session(partner,'teacher_marks',request,false);
  first_id:=result.sid;
  perform pg_temp.ok_if(first_id=request and not result.resume and result.first_page=582,'first teacher draft');
  select * into strict result from public.open_contact_session(partner,null,gen_random_uuid(),false);
  perform pg_temp.ok_if(result.sid=first_id and result.resume,'existing draft offered');
  request:=gen_random_uuid();
  perform public.open_contact_session(partner,null,request,true);
  perform public.open_contact_session(partner,null,request,true);
  perform pg_temp.ok_if((select count(*) from public.mushaf_sessions where listener_id=me and reciter_id=partner)=2,'new draft idempotent');
  select * into strict result from public.open_contact_session(second_person,'reciter_review',gen_random_uuid(),false);
  perform pg_temp.ok_if(exists(select from public.mushaf_sessions where id=result.sid and reciter_id=me
    and listener_id=second_person and session_flow='reciter_review'),'student starts direct recording');
  perform pg_temp.ok_if((select count(distinct preferred_flow) from public.person_aliases where owner_id=me)=2,'flow remembered per partner');
  perform pg_temp.act('T2');
  perform pg_temp.ok_if(not exists(select from public.person_aliases where owner_id=me),'private contact names');
  insert into public.viewer_list(owner_id,viewer_id,can_listen) values(partner,me,true);
  perform pg_temp.act('S4');
  perform public.save_contact(code1,'renamed',true,'reciter_review',false,false,false,false,false);
  perform pg_temp.ok_if(exists(select from public.viewer_list where owner_id=partner and viewer_id=me and can_listen),
    'editing permissions preserves the other direction');
  perform pg_temp.ok_if(not exists(select from public.viewer_list where owner_id=me and viewer_id=partner)
    and not exists(select from public.auto_accept_list where reciter_id=me and listener_id=partner),'owner revokes grants');
  delete from public.person_aliases where owner_id=me and person_id=partner;
  perform pg_temp.ok_if(exists(select from public.mushaf_sessions where id=first_id),'removing alias retains draft');
  perform pg_temp.as_postgres();
end $$;

-- Each teacher owns their bookmark. Reading history is independent of session-list access.
do $$
declare
  pupil uuid:=pg_temp.mkuser('reader fixture');
  teacher uuid:=pg_temp.f('T'); first_id uuid; second_id uuid; invitation uuid; result record;
  typ smallint; code text;
begin
  select id into typ from public.error_types t where t.code='talqeen';
  select user_code into code from public.users where id=pupil;
  perform pg_temp.act('T');
  perform public.save_contact(code,'reader',false,null,false,false,false,false,false);
  select sid into first_id from public.open_contact_session(pupil,'teacher_marks',gen_random_uuid(),false);
  perform public.remember_session_page(first_id,484::smallint);
  select * into result from public.open_contact_session(pupil,null,gen_random_uuid(),false);
  perform pg_temp.ok_if(result.resume and result.first_page=484,'draft resumes on visited page');
  insert into public.mushaf_errors(session_id,reciter_id,marker_id,location,error_type_id)
    values(first_id,pupil,teacher,'78:1:1',typ);
  perform public.send_session(first_id);
  perform pg_temp.as_postgres();
  insert into public.viewer_list(owner_id,viewer_id,state,can_view_errors)
    values(pupil,teacher,'accepted',true) returning id into invitation;
  perform pg_temp.act('T');
  perform pg_temp.ok_if(not exists(select from public.reader_history(pupil,582)),'unaccepted marks excluded');
  perform pg_temp.as_postgres();
  update public.mushaf_sessions set state='accepted' where id=first_id;
  perform pg_temp.act('T2');
  insert into public.mushaf_sessions(reciter_id,listener_id) values(pupil,pg_temp.f('T2')) returning id into second_id;
  perform public.remember_session_page(second_id,220::smallint);
  perform pg_temp.ok_if(not exists(select from public.reader_history(pupil,582)),'no grant no history');
  perform pg_temp.expect_fail(format('select public.remember_session_page(%L,1::smallint)',first_id),'other session cannot advance position');
  perform pg_temp.act('T');
  select * into result from public.open_contact_session(pupil,null,gen_random_uuid(),false);
  perform pg_temp.ok_if(result.first_page=484 and not result.resume,'teacher positions independent');
  perform pg_temp.ok_if((select count(*) from public.reader_history(pupil,582))=1 and
    not exists(select from public.reader_history(pupil,582,first_id)),'published marks except current session');
  delete from public.viewer_list where id=invitation;
  perform pg_temp.ok_if(not exists(select from public.reader_history(pupil,582)),'revoked history hidden even from previous listener');
  perform pg_temp.as_postgres();
end $$;

do $$
declare
  sid uuid; student uuid:=pg_temp.f('S'); teacher uuid:=pg_temp.f('T');
  kind smallint; changes jsonb;
begin
  perform pg_temp.act('T');
  select id into kind from public.error_types where code='addition';
  insert into public.mushaf_sessions(reciter_id,listener_id) values(student,teacher) returning id into sid;
  perform pg_temp.expect_fail(format('insert into public.mushaf_errors(session_id,reciter_id,marker_id,location,error_type_id,gap_index)
    values(%L,%L,%L,%L,%s,0)',sid,student,teacher,'1:1:1',kind),'gap blocked on bismillah');
  perform pg_temp.expect_fail(format('insert into public.mushaf_errors(session_id,reciter_id,marker_id,location,error_type_id,gap_index)
    values(%L,%L,%L,%L,%s,2)',sid,student,teacher,'78:1:1',kind),'diacritics do not create extra gaps');
  changes:=jsonb_build_array(
    jsonb_build_object('location','78:1:1','removeIds','[]'::jsonb,
      'insert',jsonb_build_object('typeId',kind,'gapIndex',0)),
    jsonb_build_object('location','78:1:1','removeIds','[]'::jsonb,
      'insert',jsonb_build_object('typeId',kind,'gapIndex',1,'note','inside')));
  perform public.finish_correction(sid,changes,null);
  perform pg_temp.act('S');
  perform pg_temp.ok_if((select count(distinct gap_index) from public.mushaf_errors where session_id=sid)=2,
    'reciter receives before-word and internal additions');
  perform pg_temp.ok_if(exists(select from public.mushaf_errors where session_id=sid and gap_index=1 and mark_note='inside'),
    'gap note remains attached to the correct position');
  perform pg_temp.as_postgres();
end $$;

do $$
declare
  sid uuid; rid uuid:=gen_random_uuid(); path text; parts jsonb;
begin
  perform pg_temp.act('S');
  insert into public.mushaf_sessions(reciter_id,listener_id,session_flow)
    values(pg_temp.f('S'),pg_temp.f('T'),'reciter_review') returning id into sid;
  path:=pg_temp.auth_of('S')::text||'/session-audio/'||sid||'/'||rid||'.webm';
  parts:='[{"verseKey":"78:1","startMs":0,"endMs":900}]';
  perform pg_temp.expect_fail(format('select public.attach_recitation(%L,%L,%L,%L,3,%L)',
    sid,rid,path,'audio/webm',parts||parts),'duplicate segment rolls back recording');
  perform pg_temp.ok_if(not exists(select from public.session_audio_recordings where id=rid),'no partial attachment');
  perform public.attach_recitation(sid,rid,path,'audio/webm',3,parts);
  perform public.attach_recitation(sid,rid,path,'audio/webm',3,parts);
  perform pg_temp.ok_if((select count(*) from public.session_verse_segments where recording_id=rid)=1,
    'upload retries keep one recording and segment');
  perform pg_temp.act('T');
  perform pg_temp.expect_fail(format('select public.attach_recitation(%L,%L,%L,%L,3,%L)',
    sid,rid,path,'audio/webm',parts),'listener cannot upload as student');
  perform pg_temp.act('S');
  rid:=gen_random_uuid();
  path:=pg_temp.auth_of('S')::text||'/session-audio/'||sid||'/'||rid||'.webm';
  parts:='[{"verseKey":"78:1","startMs":0,"endMs":900,"imitation":{"reader":"husary","listened":true}},
           {"verseKey":"78:2","startMs":900,"endMs":2900,"imitation":{"reader":"husary","listened":false}}]';
  perform public.attach_recitation(sid,rid,path,'audio/webm',3,parts);
  perform public.deliver_session(sid,'{"from":"78:1","to":"78:2","source":"recording"}','[]',null,rid);
  perform pg_temp.act('T');
  perform pg_temp.ok_if((select array_agg(listened_before order by start_ms) = array[true,false]
    from public.session_verse_segments where recording_id=rid and reference_reader='husary'),
    'listener sees imitation status per verse on the submitted take');
  perform pg_temp.ok_if((select count(*) from public.session_audio_recordings where session_id=sid)=1
    and exists(select from public.session_audio_recordings where id=rid),'listener only sees the selected take');
  perform public.start_session_review(sid);
  perform pg_temp.ok_if(public.deliver_session(sid,'{"from":"78:1","to":"78:2","source":"recording","notes":"reviewed"}')='returned',
    'teacher returns an imitation session using the existing correction flow');
  perform pg_temp.act('S');
  perform pg_temp.ok_if(exists(select from public.mushaf_sessions where id=sid and state='returned' and general_notes='reviewed'),
    'student sees the returned imitation session');
  perform pg_temp.as_postgres();
end $$;

-- The same session id survives submission, discarding a reply, then returning feedback.
do $$
declare sid uuid; rid uuid:=gen_random_uuid(); student uuid:=pg_temp.f('S3'); teacher uuid:=pg_temp.f('T2');
  meta jsonb:='{"from":"78:40","to":"79:2","source":"manual","title":"range","notes":"feedback"}';
begin
  perform pg_temp.act('T2');
  insert into public.mushaf_sessions(listener_id,reciter_id) values(teacher,student) returning id into sid;
  perform pg_temp.ok_if(public.save_session_settings(sid,'{"title":"new"}',2),'settings saved');
  perform pg_temp.ok_if(not public.save_session_settings(sid,'{"title":"older"}',1),'stale autosave rejected');
  perform pg_temp.expect_fail(format('select public.deliver_session(%L,%L)',sid,meta||'{"to":"78:1"}'::jsonb),'reversed range rejected');
  perform pg_temp.ok_if(public.deliver_session(sid,meta) in ('accepted','awaiting_reciter_approval'),'clean cross-chapter session sent');
  perform pg_temp.expect_fail(format('select public.deliver_session(%L,%L)',sid,meta),'repeated send denied');
  perform pg_temp.act('S3');
  perform pg_temp.ok_if(exists(select from public.mushaf_sessions where id=sid and title='range'
    and general_notes='feedback' and range_start='78:40:1' and range_end like '79:2:%'),'student receives teacher settings');
  insert into public.mushaf_sessions(listener_id,reciter_id,session_flow) values(teacher,student,'reciter_review') returning id into sid;
  perform pg_temp.expect_fail(format('select public.deliver_session(%L,%L)',sid,meta),'student cannot send without recording');
  perform public.attach_recitation(sid,rid,pg_temp.auth_of('S3')::text||'/session-audio/'||sid||'/'||rid||'.webm','audio/webm',5,'[]');
  perform public.deliver_session(sid,meta,'[]',null,rid);
  perform pg_temp.act('T2');
  perform public.start_session_review(sid);
  perform public.save_session_settings(sid,'{"notes":"private"}',1);
  perform pg_temp.act('S3');
  perform pg_temp.ok_if(not exists(select from public.session_positions where session_id=sid and owner_id=teacher),'student cannot see draft reply');
  perform pg_temp.expect_fail(format('select public.discard_session_draft(%L)',sid),'sender cannot discard teacher reply');
  perform pg_temp.act('T2');
  perform public.discard_session_draft(sid);
  perform pg_temp.ok_if(exists(select from public.session_audio_recordings where id=rid) and not exists(
    select from public.session_positions where session_id=sid and owner_id=teacher),'discard reply retains original recording');
  perform pg_temp.ok_if(public.deliver_session(sid,meta)='returned','reply returned on original id');
  insert into public.mushaf_sessions(listener_id,reciter_id) values(teacher,student) returning id into sid;
  perform public.discard_session_draft(sid);
  perform pg_temp.ok_if(not exists(select from public.mushaf_sessions where id=sid),'author deletes unsent draft');
  perform pg_temp.as_postgres();
end $$;

-- Stable cursor with tied timestamps and concurrent arrivals.
do $$
declare
  learner uuid:=pg_temp.mkuser('mail student'); teacher uuid:=pg_temp.mkuser('mail teacher');
  sid uuid; newer uuid; last_id uuid; last_time timestamptz; page_ids uuid[]; collected uuid[]:='{}';
  stamp timestamptz:='2026-01-01 12:00:00+00'; n integer;
begin
  insert into fx values('mail student',learner),('mail teacher',teacher);
  insert into public.mushaf_sessions(reciter_id,listener_id,state,sent_at,session_flow,title)
    select learner,teacher,'awaiting_teacher_review',stamp,'reciter_review','demo '||i from generate_series(1,45) i;
  perform pg_temp.act('mail teacher');
  insert into public.person_aliases(owner_id,person_id,name) values(teacher,learner,'test learner');
  for n in 1..3 loop
    select array_agg(entry_id order by stamp_key desc,entry_id desc) into page_ids
      from (select m.entry_id,m.stamp stamp_key from public.mail_page('received',learner,'test learner','action',last_time,last_id) m
        order by m.stamp desc,m.entry_id desc limit 20) x;
    collected:=collected||page_ids;
    last_id:=page_ids[cardinality(page_ids)];last_time:=stamp;
    if n=1 then
      perform pg_temp.as_postgres();
      insert into public.mushaf_sessions(reciter_id,listener_id,state,sent_at,session_flow)
        values(learner,teacher,'awaiting_teacher_review',stamp+interval '1 minute','reciter_review') returning id into newer;
      perform pg_temp.act('mail teacher');
    end if;
  end loop;
  perform pg_temp.ok_if(cardinality(collected)=45 and (select count(distinct x) from unnest(collected) x)=45
    and not newer=any(collected),'45 tied entries paginated without skips or duplicates');
  perform pg_temp.ok_if((select pending from public.partner_activity where partner_id=learner)=46,'all actions counted beyond page one');
  perform public.start_session_review(newer);
  perform public.read_session_result(newer,now());
  perform pg_temp.ok_if((select pending from public.partner_activity where partner_id=learner)=46,'opening does not clear action');
  perform public.return_session_to_reciter(newer);
  perform pg_temp.ok_if((select pending from public.partner_activity where partner_id=learner)=45,'return clears one action');
  perform pg_temp.ok_if(exists(select from public.mail_page('received',learner,'','returned') where session_id=newer),
    'returned item stays received for teacher');
  perform pg_temp.act('mail student');
  perform pg_temp.ok_if(exists(select from public.mail_page('sent',teacher,'','unread') where session_id=newer)
    and not exists(select from public.mail_page('received',teacher)),'returned item stays sent and unread for student');
  perform pg_temp.ok_if((select sent_unread from public.partner_activity where partner_id=teacher)=1,'sent unread badge matches');
  perform public.read_session_result(newer,now());
  perform pg_temp.ok_if(not exists(select from public.mail_page('sent',teacher,'','unread')),'read receipt clears unread only');
  perform pg_temp.act('X');
  perform pg_temp.ok_if(not exists(select from public.session_mail where session_id=newer),'mail limited to participants');
  perform pg_temp.as_postgres();
end $$;

do $$
declare
  sid uuid; teacher uuid:=pg_temp.f('T'); pupil uuid:=pg_temp.f('S'); codes text[];
  meta jsonb:='{"from":"78:1","to":"78:4","source":"manual","title":"parallel"}';
  step uuid; mark1 uuid; mark2 uuid; kind smallint; forbidden text;
begin
  select array_agg(user_code::text) into codes from public.users where id in(pg_temp.f('S3'),pg_temp.f('S4'),pg_temp.f('S5'));
  select user_code into forbidden from public.users where id=pupil;
  select id into kind from public.error_types where code='talqeen';
  perform pg_temp.act('T');
  insert into public.mushaf_sessions(listener_id,reciter_id) values(teacher,pupil) returning id into sid;
  perform pg_temp.ok_if((select count(*) from public.review_recipients(sid,codes||codes||forbidden))=3,
    'recipient preview excludes student and repeated codes');
  perform pg_temp.expect_fail(format('select public.deliver_to_reviewers(%L,%L,%L,%L)',sid,meta,'[]',codes||forbidden),
    'one forbidden recipient rejects the entire send');
  perform pg_temp.act('S');
  update public.viewer_list set can_escalate=false where owner_id=pupil and viewer_id=teacher;
  perform pg_temp.act('T');
  perform pg_temp.expect_fail(format('select public.deliver_to_reviewers(%L,%L,%L,%L)',sid,meta,'[]',codes),
    'consent must still be valid at send time');
  perform pg_temp.ok_if(exists(select from public.mushaf_sessions where id=sid and state='draft' and title is null)
    and not exists(select from public.session_peer_reviews where session_id=sid),'no partial delivery');
  perform pg_temp.act('S');
  update public.viewer_list set can_escalate=true where owner_id=pupil and viewer_id=teacher;
  perform pg_temp.act('T');
  perform public.deliver_to_reviewers(sid,meta,'[]',codes||codes);
  perform pg_temp.ok_if((select count(*) from public.session_peer_reviews where session_id=sid)=3,'exactly three assignments');
  perform pg_temp.act('S');
  if exists(select from public.mushaf_sessions where id=sid and state='awaiting_reciter_approval') then
    perform public.respond_to_session(sid,true);
  end if;
  perform public.read_session_result(sid,now());
  perform pg_temp.act('S3');
  select id into strict step from public.session_peer_reviews where session_id=sid;
  insert into public.mushaf_errors(session_id,reciter_id,marker_id,location,error_type_id)
    values(sid,pupil,pg_temp.f('S3'),'78:1:1',kind) returning id into mark1;
  insert into public.mushaf_errors(session_id,reciter_id,marker_id,location,error_type_id)
    values(sid,pupil,pg_temp.f('S3'),'78:1:2',kind) returning id into mark2;
  perform public.finish_correction(sid,'[]','private reviewer notes',null,step);
  perform pg_temp.act('S4');
  perform pg_temp.ok_if(not exists(select from public.mushaf_errors where id=mark1)
    and not exists(select from public.session_peer_reviews where id=step),'completed review private from parallel peers');
  perform public.finish_correction(sid,'[]','approved',null,(select id from public.session_peer_reviews where session_id=sid));
  perform pg_temp.act('T');
  perform pg_temp.ok_if((select count(*) from public.session_peer_reviews where session_id=sid and status='pending')=1,'third review remains pending');
  perform public.adopt_review_items(step,array[mark1],null);
  perform public.adopt_review_items(step,array[mark1],null);
  perform pg_temp.act('S');
  perform pg_temp.ok_if(exists(select from public.mushaf_errors where id=mark1 and marker_id=pg_temp.f('S3'))
    and not exists(select from public.mushaf_errors where id=mark2),'student sees only selected mark and original author');
  perform pg_temp.ok_if(exists(select from public.session_mail where session_id=sid and unread)
    and (select count(*) from public.notifications nt where payload->>'session_id'=sid::text and nt.kind='session_reviewed')=1,
    'adoption notifies once and reopens unread result');
  perform pg_temp.as_postgres();
end $$;

-- Suggestions are collected privately in the admin inbox.
do $$
begin
  perform pg_temp.as_anon();
  perform pg_temp.expect_fail('insert into public.suggestions (body) values (''guest'')', 'guest cannot submit suggestions');
  perform pg_temp.expect_fail('select body from public.suggestions', 'guest cannot read suggestions');

  perform pg_temp.act('S');
  insert into public.suggestions (body) values ('إضافة خيار جديد للمصحف');
  perform pg_temp.ok_if(not exists (select from public.suggestions), 'sender cannot read inbox');
  perform pg_temp.expect_fail('insert into public.suggestions (body) values (E'' \n\t '')', 'blank suggestion rejected');
  perform pg_temp.expect_fail('insert into public.suggestions (body) values (repeat(''a'', 2001))', 'oversized suggestion rejected');
  perform pg_temp.expect_fail(
    format('insert into public.suggestions (author_id, body) values (%L, ''test'')', pg_temp.f('A')),
    'sender cannot override suggestion author');

  perform pg_temp.act('E');
  perform pg_temp.ok_if(not exists (select from public.suggestions), 'corrector cannot read inbox');
  perform pg_temp.act('A');
  perform pg_temp.ok_if(exists (
    select from public.suggestions where author_id = pg_temp.f('S') and body = 'إضافة خيار جديد للمصحف'
  ), 'admin sees suggestion attributed to its sender');
  perform pg_temp.as_postgres();
end $$;

rollback;

select 'DB TESTS PASSED (all changes rolled back)' as result;
