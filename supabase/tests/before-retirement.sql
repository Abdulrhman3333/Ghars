-- Only used by the disposable Docker runner immediately before migration 31.
do $$
declare
  learner uuid;
  reviewer uuid;
  p uuid;
begin
  insert into auth.users(id,email,is_anonymous,raw_user_meta_data)
    values (gen_random_uuid(),'archive-student@test.local',false,'{}'),
           (gen_random_uuid(),'archive-reviewer@test.local',false,'{}');
  select id into strict learner from public.users where email='archive-student@test.local';
  select id into strict reviewer from public.users where email='archive-reviewer@test.local';
  insert into public.user_roles(user_id,role) values (reviewer,'examiner');
  insert into public.progress(student_id,teacher_id,juz_number,state)
    values(learner,reviewer,30,'passed') returning id into p;
  insert into public.progress_state_history(progress_id,from_state,to_state,actor_id)
    values(p,'exam_scheduled','passed',reviewer);
  insert into public.exams(progress_id,student_id,juz_number,nominated_by,examiner_id,state,result,notes)
    values(p,learner,30,reviewer,reviewer,'completed','pass','archive-fixture');
  insert into public.invites(teacher_id,token) values(reviewer,'archive-fixture');
  perform public.notify(learner,'exam_result','{"source":"archive-fixture"}');
end $$;
