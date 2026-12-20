do $$
begin
  if not exists (
    select 1 from ghars_archive.exams e
    join ghars_archive.progress p on p.id=e.progress_id
    join ghars_archive.progress_state_history h on h.progress_id=p.id
    join ghars_archive.user_roles r on r.user_id=e.examiner_id and r.role='examiner'
    join ghars_archive.invites i on i.teacher_id=r.user_id
    where e.notes='archive-fixture' and i.token='archive-fixture'
      and e.result='pass' and h.to_state='passed' and p.state='passed'
      and p.juz_number=30 and not private.is_certified_teacher(r.user_id)
      and not private.is_certified_teacher(p.student_id)
  ) or not exists (
    select from ghars_archive.notifications where payload->>'source'='archive-fixture'
  ) then raise exception 'Legacy data not archived correctly'; end if;
end $$;
