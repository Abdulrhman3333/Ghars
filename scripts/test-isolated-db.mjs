import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const root = new URL('../supabase/', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
// Minimal Supabase contracts for a disposable, offline PostgreSQL test only.
const setup = `
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema extensions;
create schema auth;
create schema storage;
grant usage on schema auth,storage,extensions to authenticated,anon,service_role;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create table auth.users (
 id uuid primary key, instance_id uuid, aud text, role text, email text unique,
 encrypted_password text, email_confirmed_at timestamptz, raw_user_meta_data jsonb,
 raw_app_meta_data jsonb, created_at timestamptz, updated_at timestamptz,
 confirmation_token text, recovery_token text, email_change text, email_change_token_new text,
 email_change_token_current text, reauthentication_token text, is_sso_user boolean, is_anonymous boolean
);
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,owner uuid,owner_id text);
alter table storage.objects enable row level security;
grant select,insert,update,delete on storage.objects to authenticated;
create function storage.foldername(text) returns text[] language sql immutable as $$
 select (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1]
$$;
`;
const migrations = readdirSync(new URL('migrations/',root)).filter(f=>f.endsWith('.sql')).sort();
const phases = [['bootstrap',setup]];
for (const file of migrations) {
  const retiring = file.endsWith('_retire_exams.sql');
  if (retiring) phases.push(['legacy fixture',read('tests/before-retirement.sql')]);
  phases.push([file,read('migrations/'+file)]);
  if (retiring) phases.push(['archive check',read('tests/after-retirement.sql')]);
}
for (const file of ['seed.sql','seed/quran_snapshot.sql','seed/demo.sql','tests/database.test.sql']) {
  phases.push([file,read(file)]);
}
const split = phases.findIndex(([name])=>name.endsWith('_circles.sql'));
if(split<0) throw new Error('Missing migration 33');
const batch = entries => entries.map(([name,body])=>'\\echo '+name+'\n'+body).join('\n');
function docker(args,input) {
 const r=spawnSync('docker',args,{input,encoding:'utf8',maxBuffer:16*1024*1024});
 if(r.error) throw r.error;
 if(r.status!==0) throw new Error((r.stdout||'').slice(-600)+'\n'+r.stderr.slice(-2200));
 return r.stdout.trim();
}
const id=docker(['run','--pull=never','--rm','-d','--network=none','-e','POSTGRES_PASSWORD='+randomUUID(),'postgres:16']);
if(!/^[a-f0-9]{64}$/.test(id)) throw new Error('Unexpected container ID');
try {
 for(let i=0;i<60;i++){
  await sleep(1000);
  try { docker(['exec',id,'pg_isready','-h','127.0.0.1','-U','postgres']);break; }
  catch(err){if(i===59)throw err;}
 }
 const query=(db,sql)=>docker(['exec','-i',id,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d',db],sql);
 query('postgres',batch(phases.slice(0,split)));
 // Rehearse a version-32 backup with synthetic users only. No host volumes or credentials.
 const path=query('postgres',read('tests/before-session-foundation.sql'));
 if(!/^[a-f0-9-]{36}\/session-audio\/[a-f0-9-]{36}\/test.wav$/.test(path)) throw Error('Invalid fixture path');
 const wave=Buffer.alloc(16044);
 wave.write('RIFF'); wave.writeUInt32LE(wave.length-8,4); wave.write('WAVEfmt ',8);
 wave.writeUInt32LE(16,16); wave.writeUInt16LE(1,20); wave.writeUInt16LE(1,22);
 wave.writeUInt32LE(8000,24); wave.writeUInt32LE(16000,28); wave.writeUInt16LE(2,32);
 wave.writeUInt16LE(16,34); wave.write('data',36); wave.writeUInt32LE(16000,40);
 const digest=createHash('sha256').update(wave).digest('hex');
 docker(['exec',id,'mkdir','-p','/tmp/audio/'+path.slice(0,path.lastIndexOf('/')),'/tmp/restored']);
 docker(['exec','-i',id,'tee','/tmp/audio/'+path],wave);
 docker(['exec',id,'tar','-cf','/tmp/audio.tar','-C','/tmp/audio','.']);
 docker(['exec',id,'pg_dump','-U','postgres','-Fc','-f','/tmp/backup.dump','postgres']);
 docker(['exec',id,'createdb','-U','postgres','restored']);
 docker(['exec',id,'pg_restore','-U','postgres','-e','-d','restored','/tmp/backup.dump']);
 docker(['exec',id,'tar','-xf','/tmp/audio.tar','-C','/tmp/restored']);
 const counts='select (select count(*) from public.users),(select count(*) from public.mushaf_sessions),(select count(*) from public.session_audio_recordings),(select count(*) from storage.objects)';
 const before=query('postgres',counts);
 const seed=phases.findIndex(([name])=>name==='seed.sql');
 const retireCircles=phases.findIndex(([name])=>name.endsWith('_retire_circles.sql'));
 if(retireCircles<=split || retireCircles>=seed) throw Error('Missing circle retirement');
 query('restored',batch(phases.slice(split,retireCircles)));
 query('restored',`with legacy as (
   insert into public.circles(owner_id,name) select listener_id,'legacy' from public.mushaf_sessions returning id,owner_id
 ), pupil as (
   insert into public.circle_students(circle_id,name) select id,'unlinked' from legacy returning id,circle_id
 )
 insert into public.roster_books(id,student_id,owner_id,page,marks)
 select gen_random_uuid(),pupil.id,legacy.owner_id,582,'[]' from legacy join pupil on pupil.circle_id=legacy.id`);
 query('restored',batch(phases.slice(retireCircles,seed)));
 if(query('restored',`select count(*) from public.circle_students s join public.roster_books b on s.id=b.student_id
   where s.person_id is null and s.name='unlinked' and b.page=582`)!=='1') throw Error('Lost legacy pupil or book');
 if(before!==query('restored',counts)) throw Error('Row count mismatch');
 const restored=query('restored',`select r.storage_path from public.session_audio_recordings r
   join storage.objects o on o.name=r.storage_path and o.bucket_id='audio'
   join public.mushaf_sessions s on s.id=r.session_id and s.reciter_id=r.reciter_id
   join public.viewer_list v on v.owner_id=s.reciter_id and v.viewer_id=s.listener_id
   where v.can_view_sessions and v.can_view_errors and not v.can_escalate and not v.can_listen`);
 if(restored!==path || !docker(['exec',id,'sha256sum','/tmp/restored/'+path]).startsWith(digest))
   throw Error('Recording or legacy permission mismatch');
 console.log('Restore + upgrade passed. Users | sessions | recordings | objects:',before,'WAV SHA-256 verified');
 const result=query('restored',batch(phases.slice(seed)));
 console.log(result.slice(-550));
 if(!result.includes('DB TESTS PASSED')) throw new Error('Missing test completion marker');
 // Hold the first transaction's session lock while a second reviewer returns feedback.
 const sid=randomUUID();
 const profile=key=>"(select id from public.users where email='demo-"+key+"@ghars-demo.local')";
 query('restored',`
   insert into public.viewer_list(owner_id,viewer_id,state,can_escalate)
     values(${profile('x08')},${profile('t1')},'accepted',true);
   insert into public.mushaf_sessions(id,reciter_id,listener_id)
     values('${sid}',${profile('x08')},${profile('t1')});
   select set_config('request.jwt.claim.sub',(select auth_user_id::text from public.users where id=${profile('t1')}),false);
   select public.deliver_to_reviewers('${sid}','{"from":"78:1","to":"78:2","source":"manual"}','[]',
     array(select user_code::text from public.users where id in (${profile('x10')},${profile('x11')},${profile('x12')}))); `);
 const submit=async (key,hold)=>promisify(execFile)('docker',['exec',id,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','restored','-c',`
   begin;
   set local application_name='ghars-parallel-${key}';
   select set_config('request.jwt.claim.sub',(select auth_user_id::text from public.users where id=${profile(key)}),true);
   set local role authenticated;
   select public.finish_correction('${sid}','[]','${key}',null,
     (select id from public.session_peer_reviews where session_id='${sid}'));
   ${hold?'select pg_sleep(2);':''}
   commit;`],{windowsHide:true,timeout:15000});
 const first=submit('x10',true);
 const second=(async()=>{
   for(let n=0;n<15;n++){
     if(query('restored',"select count(*) from pg_stat_activity where application_name='ghars-parallel-x10' and wait_event='PgSleep'")==='1'){
       return submit('x11',false);
     }
     await sleep(50);
   }
   throw Error('First reviewer did not hold the test lock');
 })();
 await Promise.all([first,second]);
 if(query('restored',`select count(distinct notes),count(*) filter(where status='pending')
   from public.session_peer_reviews where session_id='${sid}'`)!=='2|1')throw Error('Parallel return mismatch');
 console.log('Parallel reviews passed: two independent replies and one pending');
} finally {docker(['stop','-t','5',id]);}
