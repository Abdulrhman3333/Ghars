import Link from 'next/link';
import { notFound } from 'next/navigation';
import ar from '@/messages/ar.json';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { clusterize } from '@/lib/mushaf/clusters';
import { isAcceptedViewer } from '@/lib/mushaf/viewer-access';
import { formatArabicDate, formatArabicTime12, toArabicDigits } from '@/lib/utils';
import { VerseAudioButtons } from '@/components/mushaf/verse-audio-buttons';

type SessionRow = {
  id: string;
  state:
    | 'draft'
    | 'awaiting_reciter_approval'
    | 'accepted'
    | 'rejected'
    | 'awaiting_teacher_review'
    | 'teacher_review'
    | 'returned';
  reciter_id: string;
  listener_id: string | null;
  session_date: string;
  range_start: string | null;
  range_end: string | null;
  general_notes: string | null;
};

type PeerReviewRow = {
  id: string;
  step_order: number;
  requester_id: string;
  reviewer_id: string;
  status: 'pending' | 'approved' | 'annotated_returned' | 'escalated';
  notes: string | null;
  created_at: string;
};

type ErrorRow = {
  location: string;
  letter_indexes: number[] | null;
  error_type_id: number;
  subtype_id: number | null;
};

type WordRow = { location: string; verse_key: string; page: number; text_uthmani: string };
type SegmentRow = { verse_key: string; start_ms: number; end_ms: number };

export default async function SessionReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const me = await getCurrentProfile();
  const supabase = await createClient();

  const { data: sessionData } = await supabase
    .from('mushaf_sessions')
    .select('id, state, reciter_id, listener_id, session_date, range_start, range_end, general_notes')
    .eq('id', id)
    .single();
  const session = sessionData as unknown as SessionRow | null;
  if (!session) notFound();

  const { data: peerReviewData } = await supabase
    .from('session_peer_reviews')
    .select('id, step_order, requester_id, reviewer_id, status, notes, created_at')
    .eq('session_id', id)
    .order('step_order')
    .returns<PeerReviewRow[]>();
  const peerReviews = peerReviewData ?? [];
  const isPeerParticipant = peerReviews.some(
    (pr) => pr.reviewer_id === me.id || pr.requester_id === me.id,
  );

  // the two participants or a peer reviewer can open the review; an accepted viewer on the reciter's list may review read-only too
  const viewer =
    session.listener_id !== me.id &&
    session.reciter_id !== me.id &&
    !isPeerParticipant &&
    (await isAcceptedViewer(supabase, session.reciter_id, me.id));
  if (!viewer && !isPeerParticipant && session.listener_id !== me.id && session.reciter_id !== me.id) {
    notFound();
  }

  const isReciter = session.reciter_id === me.id;

  /* partner's user_code is readable only once the session has left draft (RLS) */
  const otherId = isReciter ? session.listener_id : session.reciter_id;
  const { data: other } =
    session.state !== 'draft' && otherId
      ? await supabase.from('users').select('user_code').eq('id', otherId).single()
      : { data: null as { user_code: string } | null };
  const { data: alias } = otherId
    ? await supabase
        .from('person_aliases')
        .select('name')
        .eq('owner_id', me.id)
        .eq('person_id', otherId)
        .maybeSingle()
    : { data: null as { name: string } | null };

  const [typeRes, subtypeRes] = await Promise.all([
    supabase.from('error_types').select('id, name_ar, color_hex').order('sort'),
    supabase.from('error_subtypes').select('id, error_type_id, name_ar').order('sort'),
  ]);
  const typeById = new Map(((typeRes.data ?? []) as Array<{ id: number; name_ar: string; color_hex: string }>).map((t) => [t.id, t]));
  const subtypeById = new Map(((subtypeRes.data ?? []) as Array<{ id: number; error_type_id: number; name_ar: string }>).map((s) => [s.id, s]));

  const { data: errors } = await supabase
    .from('mushaf_errors')
    .select('location, letter_indexes, error_type_id, subtype_id')
    .eq('session_id', id)
    .returns<ErrorRow[]>();

  const { data: recording } = await supabase
    .from('session_audio_recordings')
    .select('id, storage_path')
    .eq('session_id', id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: segmentRows } = recording
    ? await supabase
        .from('session_verse_segments')
        .select('verse_key, start_ms, end_ms')
        .eq('recording_id', recording.id)
        .returns<SegmentRow[]>()
    : { data: [] as SegmentRow[] };
  const signedAudio = recording
    ? await supabase.storage.from('audio').createSignedUrl(recording.storage_path, 3600)
    : null;
  const studentAudioUrl = signedAudio?.data?.signedUrl ?? null;
  const segmentByVerse = new Map(
    (segmentRows ?? []).map((segment) => [segment.verse_key, segment]),
  );

  const { data: correctionRows } = await supabase
    .from('session_word_corrections')
    .select('location, storage_path')
    .eq('session_id', id);
  const teacherWordUrlByLoc = new Map<string, string>();
  if (correctionRows && correctionRows.length > 0) {
    const signedCorrections = await Promise.all(
      correctionRows.map(async (row) => {
        const res = await supabase.storage.from('audio').createSignedUrl(row.storage_path, 3600);
        return { location: row.location, url: res.data?.signedUrl ?? '' };
      }),
    );
    for (const item of signedCorrections) {
      if (item.url) teacherWordUrlByLoc.set(item.location, item.url);
    }
  }

  const locs = [...new Set((errors ?? []).map((e) => e.location))];
  const { data: words } = locs.length
    ? await supabase
        .from('quran_words')
        .select('location, verse_key, page, text_uthmani')
        .in('location', locs)
        .returns<WordRow[]>()
    : { data: [] as WordRow[] | null };
  const { data: chapters } = await supabase.from('chapters').select('id, name_arabic');
  const chapterName = new Map(((chapters ?? []) as Array<{ id: number; name_arabic: string }>).map((c) => [c.id, c.name_arabic]));

  const wordByLoc = new Map(((words ?? []) as WordRow[]).map((w) => [w.location, w]));
  const entries = (errors ?? [])
    .map((e) => ({ e, w: wordByLoc.get(e.location) ?? null }))
    .filter((x): x is { e: ErrorRow; w: WordRow } => x.w !== null)
    .sort((a, b) => {
      const [ca, va] = a.w.verse_key.split(':').map(Number);
      const [cb, vb] = b.w.verse_key.split(':').map(Number);
      return (
        ca - cb ||
        va - vb ||
        a.w.page - b.w.page ||
        (a.e.letter_indexes?.[0] ?? -1) - (b.e.letter_indexes?.[0] ?? -1)
      );
    });

  /* summary: how many errors of each kind */
  const counts = new Map<number, number>();
  for (const e of errors ?? []) counts.set(e.error_type_id, (counts.get(e.error_type_id) ?? 0) + 1);

  const tone =
    session.state === 'accepted' || session.state === 'returned'
      ? 'bg-emerald-100 text-success'
      : session.state === 'rejected'
        ? 'bg-red-100 text-danger'
        : 'bg-sand text-gold-dark';

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold text-gold-dark">{ar.sessions.reviewTitle}</h1>
        <p className="text-sm text-ink/70">
          {formatArabicDate(session.session_date)} · {formatArabicTime12(session.session_date)}
          <span className={`mr-2 inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${tone}`}>
            {ar.sessions.states[session.state]}
          </span>
          {session.state !== 'draft' && (other as { user_code: string } | null)?.user_code && (
            <span className="mr-2 inline-flex items-baseline gap-1">
              <span>
                {isReciter ? ar.sessions.from : ar.sessions.to}:{' '}
                {alias?.name ?? toArabicDigits((other as { user_code: string }).user_code)}
              </span>
              {alias?.name && (
                <small className="font-mono text-xs text-ink/50" dir="ltr">
                  #{toArabicDigits((other as { user_code: string }).user_code)}
                </small>
              )}
            </span>
          )}
        </p>
        {(session.range_start || session.range_end) && (
          <p className="text-xs text-ink/60">
            {ar.sessions.rangeTitle}: {rangeLocation(session.range_start)} — {rangeLocation(session.range_end)}
          </p>
        )}
      </header>

      {session.general_notes && (
        <section className="card space-y-1.5 border-amber-brand/40 p-4">
          <h2 className="text-sm font-bold text-gold-dark">{ar.sessions.generalNotesLabel}:</h2>
          <p className="whitespace-pre-line text-sm leading-relaxed text-ink">{session.general_notes}</p>
        </section>
      )}

      {peerReviews.length > 0 && (
        <section className="card space-y-3 p-4">
          <h2 className="text-sm font-bold text-gold-dark">{ar.sessions.peerReviewTitle}:</h2>
          <ul className="divide-y divide-sand">
            {peerReviews.map((pr) => {
              const badgeLabel =
                pr.status === 'approved'
                  ? ar.sessions.peerApprovedBadge
                  : pr.status === 'annotated_returned'
                    ? ar.sessions.peerReturnedBadge
                    : pr.status === 'escalated'
                      ? ar.sessions.peerEscalatedBadge
                      : ar.sessions.peerPendingBadge;
              const badgeTone =
                pr.status === 'approved'
                  ? 'bg-emerald-100 text-success'
                  : pr.status === 'annotated_returned'
                    ? 'bg-amber-100 text-amber-900'
                    : 'bg-sand text-gold-dark';
              return (
                <li key={pr.id} className="space-y-1 py-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-ink">
                      #{toArabicDigits(pr.step_order)}
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 font-bold ${badgeTone}`}>
                      {badgeLabel}
                    </span>
                  </div>
                  {pr.notes && (
                    <p className="whitespace-pre-line text-ink/80">{pr.notes}</p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {counts.size > 0 && (
        <section className="card flex flex-wrap items-center gap-2 p-4">
          <h2 className="text-sm font-bold text-gold-dark">{ar.sessions.errorKinds}:</h2>
          {[...counts.entries()].map(([typeId, n]) => {
            const t = typeById.get(typeId);
            if (!t) return null;
            return (
              <span key={typeId} className="flex items-center gap-1 rounded-lg border border-sand bg-white px-2 py-1 text-xs font-bold text-gold-dark">
                <span className="block h-3 w-3 rounded-full" style={{ background: t.color_hex }} />
                {t.name_ar} ({toArabicDigits(n)})
              </span>
            );
          })}
        </section>
      )}

      {entries.length === 0 ? (
        <p className="card p-6 text-center text-sm font-bold text-ink/60">{ar.sessions.reviewEmpty}</p>
      ) : (
        <ul className="divide-y divide-sand rounded-xl border border-sand bg-white">
          {entries.map(({ e, w }, i) => {
            const type = typeById.get(e.error_type_id);
            const subtype = e.subtype_id ? subtypeById.get(e.subtype_id) : null;
            const [chapterId, verseNumber] = w.verse_key.split(':').map(Number);
            const segment = segmentByVerse.get(w.verse_key);
            return (
              <li key={i} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="mb-1 text-xs text-ink/60">
                    {chapterName.get(chapterId)} — {ar.sessions.verse} {toArabicDigits(verseNumber)}
                  </p>
                  <WordWithMarks word={w} letterIndexes={e.letter_indexes} color={type?.color_hex ?? ''} />
                </div>
                <div className="flex flex-col items-start gap-1">
                  {type && (
                    <span className="flex items-center gap-1 rounded-lg border border-sand bg-white px-2 py-1 text-xs font-bold text-gold-dark">
                      <span className="block h-3 w-3 rounded-full" style={{ background: type.color_hex }} />
                      {type.name_ar}
                    </span>
                  )}
                  {subtype && <span className="text-xs text-ink/70">{subtype.name_ar}</span>}
                  <VerseAudioButtons
                    verseKey={w.verse_key}
                    studentUrl={studentAudioUrl}
                    startMs={segment?.start_ms ?? null}
                    endMs={segment?.end_ms ?? null}
                    teacherWordUrl={teacherWordUrlByLoc.get(w.location) ?? null}
                  />
                  <Link href={`/mushaf/session/${session.id}/${w.page}`} className="text-xs font-bold text-amber-brand hover:underline">
                    {ar.sessions.openPage} {toArabicDigits(w.page)}
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <p className="text-center text-xs text-ink/60">{ar.sessions.reviewHint}</p>
    </div>
  );
}

/** The marked word: whole word colored, or only the marked letters (letter clusters). */
function WordWithMarks({
  word,
  letterIndexes,
  color,
}: {
  word: WordRow;
  letterIndexes: number[] | null;
  color: string;
}) {
  const clusters = clusterize(word.text_uthmani);
  const whole = letterIndexes === null;
  const marked = new Set(letterIndexes ?? []);
  return (
    <span dir="rtl" className="font-quran text-2xl leading-relaxed">
      {clusters.map((cl, i) =>
        whole || marked.has(i) ? (
          <b key={i} style={{ color }}>
            {cl}
          </b>
        ) : (
          <span key={i}>{cl}</span>
        ),
      )}
    </span>
  );
}

function rangeLocation(location: string | null | undefined) {
  if (!location) return '—';
  const [surah, verse] = location.split(':');
  return `${surah}:${verse}`;
}
