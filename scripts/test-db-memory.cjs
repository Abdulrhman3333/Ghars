// Local-only PostgreSQL harness. Auth and Storage HTTP services are not involved.
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../supabase');
async function run() {
  let stage = 'bootstrap';
  let checks = 0;
  const db = new PGlite({extensions:{pgcrypto}});
  const options = {onNotice(n){
    if(stage.startsWith('tests/') && n.message.startsWith('ok')) checks++;
  }};
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create schema storage;
      create schema extensions;
      grant usage on schema auth, storage, extensions, public to anon,authenticated,service_role;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      create table auth.users (
        id uuid primary key,instance_id uuid,aud text,role text,email text,encrypted_password text,
        email_confirmed_at timestamptz, raw_user_meta_data jsonb, raw_app_meta_data jsonb,
        created_at timestamptz, updated_at timestamptz,confirmation_token text,recovery_token text,
        email_change text,email_change_token_new text,email_change_token_current text,
        reauthentication_token text,is_sso_user boolean,is_anonymous boolean
      );
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key,bucket_id text,name text,owner uuid,owner_id text);
      alter table storage.objects enable row level security;
      grant select,insert,update,delete on storage.objects to authenticated;
      create function storage.foldername(text) returns text[] language sql immutable as $$
        select (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1]
      $$;
      alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
      alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
    `);
    const migrations=fs.readdirSync(path.join(root,'migrations')).filter(f=>f.endsWith('.sql')).sort();
    for (const file of [...migrations.map(f=>'migrations/'+f),'seed.sql','seed/quran_snapshot.sql','tests/database.test.sql']) {
      stage=file;
      if(file==='migrations/20261215000034_roster.sql'){
        await db.exec("create schema supabase_migrations; create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]); insert into supabase_migrations.schema_migrations(version) values ('20261215000033');");
        const generate=mode=>require('node:child_process').execFileSync(process.execPath,
          [path.join(__dirname,'prepare-hosted-upgrade.mjs'),mode,'roster'],{encoding:'utf8'});
        await db.exec(generate('preview'));
        if((await db.query("select to_regclass('public.roster_books') as book")).rows[0].book) throw Error('Preview failed to roll back');
        await db.exec(generate('apply'));
        if((await db.query('select max(version) as latest from supabase_migrations.schema_migrations')).rows[0].latest!=='20261215000034') throw Error('Missing version 34');
        continue;
      }
      const results=await db.exec(fs.readFileSync(path.join(root,file),'utf8'), options);
      if(file.startsWith('tests/')){
        if(!checks || !results.at(-1)?.rows[0]?.result?.startsWith('DB TESTS PASSED')) throw Error('Missing test result');
        console.log(results.at(-1).rows,checks,'checks',migrations.length,'migrations');
      }
    }
  } catch(e) {
    console.error(stage,e.message,e.detail,e.where,e.hint);
    process.exitCode=1;
  } finally { await db.close(); }
}
run();
