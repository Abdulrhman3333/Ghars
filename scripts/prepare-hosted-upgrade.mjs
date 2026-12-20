// Generate SQL only. No credentials, network calls or writes to Supabase.
import { readFileSync } from 'node:fs';
const rosterOnly = process.argv[3] === 'roster';
if (process.argv[3] && !rosterOnly) throw new Error('Unknown upgrade target');
const versions = rosterOnly ? ['20261215000034_roster'] : [
  '20261214000031_retire_exams',
  '20261215000032_reading_and_correction',
  '20261215000033_circles',
];
const mode = process.argv[2] ?? 'preview';
if (!['preview','apply'].includes(mode)) throw new Error('Expected preview or apply');
const statements = versions.map(name => {
  const sql = readFileSync(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8');
  return sql.replace(/^begin;\s*$/im, '').replace(/commit;\s*$/i, '');
});
if (rosterOnly) console.log(`begin;
set local lock_timeout = '5s';
do $guard$
begin
  if (select max(version) from supabase_migrations.schema_migrations) is distinct from '20261215000033'
    or to_regclass('public.circle_students') is null
    or to_regclass('public.roster_books') is not null
    or to_regclass('public.roster_requests') is not null
  then raise exception 'Expected Ghars migration 33 without existing roster tables.'; end if;
end $guard$;`);
else console.log(`begin;
set local lock_timeout = '5s';
do $guard$
begin
  if to_regclass('public.exams') is null or to_regclass('public.reading_positions') is not null
    or to_regclass('public.circles') is not null or to_regprocedure('private.can_edit_session_review(uuid,uuid)') is null
    or not exists (select from public.quran_words where page=582)
    or exists (select from supabase_migrations.schema_migrations where version >= '20261214000031')
  then raise exception 'Unexpected Ghars baseline. Inspect schema and migration history.'; end if;
end $guard$;
`);
for (const [index, sql] of statements.entries()) {
  const name = versions[index];
  const version = name.slice(0,14);
  console.log(sql);
  console.log("insert into supabase_migrations.schema_migrations(version,name,statements) values ('" +
    version + "','" + name.slice(15) + "',array[$ghars_sql$" + sql + "$ghars_sql$]);");
}
console.log("select count(*) as pages from (select distinct page from public.quran_words) p;");
console.log(mode === 'apply' ? 'commit;' : 'rollback;');
