-- 0021 · verse-linked student recordings.
-- A recording is one private audio file. Segment timestamps divide it by verse.

create table public.session_audio_recordings (
  id               uuid primary key default gen_random_uuid(),
  session_id       uuid not null references public.mushaf_sessions(id) on delete cascade,
  reciter_id       uuid not null references public.users(id) on delete cascade,
  storage_path     text not null unique,
  media_type       text not null,
  duration_seconds integer not null check (duration_seconds between 60 and 1200),
  created_at       timestamptz not null default now(),
  check (char_length(storage_path) between 1 and 500)
);

create table public.session_verse_segments (
  id            uuid primary key default gen_random_uuid(),
  recording_id  uuid not null references public.session_audio_recordings(id) on delete cascade,
  verse_key     text not null references public.quran_verses(verse_key),
  start_ms      integer not null check (start_ms >= 0),
  end_ms        integer not null check (end_ms > start_ms),
  created_at    timestamptz not null default now(),
  unique (recording_id, verse_key)
);

create index session_audio_session_idx on public.session_audio_recordings(session_id, created_at desc);
create index session_verse_segment_recording_idx on public.session_verse_segments(recording_id);

alter table public.session_audio_recordings enable row level security;
alter table public.session_verse_segments enable row level security;

create policy session_audio_select on public.session_audio_recordings
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.mushaf_sessions s
      where s.id = session_audio_recordings.session_id
        and (s.reciter_id = public.current_profile_id()
          or s.listener_id = public.current_profile_id())
    )
  );

create policy session_audio_insert_reciter on public.session_audio_recordings
  for insert to authenticated
  with check (
    reciter_id = public.current_profile_id()
    and exists (
      select 1 from public.mushaf_sessions s
      where s.id = session_id
        and s.reciter_id = public.current_profile_id()
    )
  );

create policy session_audio_delete_reciter on public.session_audio_recordings
  for delete to authenticated
  using (
    reciter_id = public.current_profile_id()
    or public.is_admin()
  );

create policy session_segments_select on public.session_verse_segments
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.session_audio_recordings r
      join public.mushaf_sessions s on s.id = r.session_id
      where r.id = session_verse_segments.recording_id
        and (s.reciter_id = public.current_profile_id()
          or s.listener_id = public.current_profile_id())
    )
  );

create policy session_segments_insert_reciter on public.session_verse_segments
  for insert to authenticated
  with check (
    exists (
      select 1 from public.session_audio_recordings r
      join public.mushaf_sessions s on s.id = r.session_id
      where r.id = recording_id
        and r.reciter_id = public.current_profile_id()
        and s.reciter_id = public.current_profile_id()
    )
  );

create policy session_segments_delete_reciter on public.session_verse_segments
  for delete to authenticated
  using (
    exists (
      select 1 from public.session_audio_recordings r
      where r.id = session_verse_segments.recording_id
        and r.reciter_id = public.current_profile_id()
    )
    or public.is_admin()
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'audio',
  'audio',
  false,
  52428800,
  array['audio/mpeg','audio/mp4','audio/x-m4a','audio/wav','audio/ogg','audio/webm']
)
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy session_audio_insert_storage on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'audio'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy session_audio_select_storage on storage.objects
  for select to authenticated
  using (
    bucket_id = 'audio'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_admin()
      or exists (
        select 1 from public.session_audio_recordings r
        join public.mushaf_sessions s on s.id = r.session_id
        where r.storage_path = storage.objects.name
          and (s.reciter_id = public.current_profile_id()
            or s.listener_id = public.current_profile_id())
      )
    )
  );

create policy session_audio_delete_storage on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'audio'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_admin()
    )
  );
