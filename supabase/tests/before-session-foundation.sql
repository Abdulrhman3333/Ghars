-- Disposable runner only. These profiles come from before-retirement.sql.
do $$
declare student uuid; teacher uuid; sid uuid; clip text;
begin
  select id into strict student from public.users where email='archive-student@test.local';
  select id into strict teacher from public.users where email='archive-reviewer@test.local';
  insert into public.viewer_list(owner_id,viewer_id,state,responded_at)
    values(student,teacher,'accepted',now());
  insert into public.mushaf_sessions(reciter_id,listener_id,session_flow)
    values(student,teacher,'reciter_review') returning id into sid;
  select auth_user_id::text||'/session-audio/'||sid::text||'/test.wav' into clip from public.users where id=student;
  insert into storage.objects(bucket_id,name) values('audio',clip);
  insert into public.session_audio_recordings(session_id,reciter_id,storage_path,media_type,duration_seconds)
    values(sid,student,clip,'audio/wav',1);
end $$;
select storage_path from public.session_audio_recordings;
