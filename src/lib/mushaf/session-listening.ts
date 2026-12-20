import { createClient } from '@/lib/supabase/client';
import { estimateWordTimesInIsland } from './segment-verses';

type Clip = { startMs: number; endMs: number };

// Keep only one amplitude value per 10 ms after decoding the recording.
async function recordingLevels(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error();
  const decoder = new OfflineAudioContext(1, 1, 16000);
  const buffer = await decoder.decodeAudioData(await response.arrayBuffer());
  signal.throwIfAborted();
  const samples = buffer.getChannelData(0);
  const frame = Math.round(buffer.sampleRate / 100);
  const levels: number[] = [];
  for (let i = 0; i < samples.length; i += frame) {
    let energy = 0;
    const end = Math.min(i + frame, samples.length);
    for (let j = i; j < end; j++) energy += samples[j] ** 2;
    levels.push(Math.sqrt(energy / (end - i)));
  }
  return levels;
}

export async function sessionListening(id: string, signal: AbortSignal) {
  const db = createClient();
  const [{ data: session }, { data: auth }] = await Promise.all([
    db.from('mushaf_sessions').select('selected_recording,reciter_id').eq('id', id).single(),
    db.auth.getUser(),
  ]);
  const profile = auth.user ? (await db.from('users').select('id').eq('auth_user_id', auth.user.id).maybeSingle()).data : null;
  if (!session?.selected_recording) return;
  const recordingId = session.selected_recording;
  const [recording, segments] = await Promise.all([
    db.from('session_audio_recordings').select('storage_path').eq('session_id', id).eq('id', recordingId).single(),
    db.from('session_verse_segments').select('verse_key,start_ms,end_ms').eq('recording_id', recordingId),
  ]);
  if (!recording.data || !segments.data?.length) return;
  const { data } = await db.storage.from('audio').createSignedUrl(recording.data.storage_path, 3600);
  if (!data) return;
  const url = data.signedUrl;
  const verses = new Map<string, Clip>();
  for (const row of segments.data) {
    if (row.end_ms > row.start_ms) verses.set(row.verse_key, { startMs: row.start_ms, endMs: row.end_ms });
  }
  let levels: Promise<number[]> | undefined;
  const clips = new Map<string, Clip>();
  async function wordClip(location: string, verse: string) {
    const cached = clips.get(location);
    if (cached) return cached;
    const range = verses.get(verse);
    if (!range) throw new Error();
    levels ??= recordingLevels(url, signal).catch(error => {
      levels = undefined;
      throw error;
    });
    const [rms, { data: words }] = await Promise.all([
      levels,
      db.from('quran_words').select('location,text_uthmani').eq('verse_key', verse).order('word_position'),
    ]);
    const end = Math.min(range.endMs, rms.length * 10);
    if (!words?.length || end - range.startMs < words.length * 40) throw new Error();
    const times = estimateWordTimesInIsland(words.map(w => w.text_uthmani), range.startMs / 1000, end / 1000, rms, 0);
    times.forEach((time, index) => clips.set(words[index].location, {
      startMs: Math.round(time.start * 1000), endMs: Math.round(time.end * 1000),
    }));
    const clip = clips.get(location);
    if (!clip) throw new Error();
    return clip;
  }
  return { url, verses, wordClip, own: !!profile && session.reciter_id === profile.id };
}
