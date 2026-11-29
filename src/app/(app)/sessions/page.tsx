import Link from 'next/link';
import ar from '@/messages/ar.json';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { respondToSession, startTeacherReview } from '@/lib/actions/sessions';
import { formatArabicDate, formatArabicTime12, toArabicDigits } from '@/lib/utils';
import { NewSessionForm } from './new-session-form';
import { NewReciterReviewForm } from './new-reciter-review-form';
import { PaginatedSessionGroup } from './paginated-group';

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
  session_flow: 'teacher_marks' | 'reciter_review';
  delivery_mode: 'direct' | 'public';
  start_page: number;
  reciter_id: string;
  listener_id: string | null;
  session_date: string;
  range_start: string | null;
  range_end: string | null;
};

type PeerReviewItem = {
  id: string;
  session_id: string;
  step_order: number;
  requester_id: string;
  reviewer_id: string;
  status: 'pending' | 'approved' | 'annotated_returned' | 'escalated';
  created_at: string;
};

type PersonAlias = { id: string; person_id: string; name: string };

export default async function SessionsPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const { sent, error } = await searchParams;
  const me = await getCurrentProfile();
  const supabase = await createClient();

  const [sessionsRes, chaptersRes, aliasesRes, activeProgressRes, peerReviewsRes, rolesRes, teacherCountRes] =
    await Promise.all([
      supabase
        .from('mushaf_sessions')
        .select('id, state, session_flow, delivery_mode, start_page, reciter_id, listener_id, session_date, range_start, range_end')
        .order('session_date', { ascending: false })
        .limit(250)
        .returns<SessionRow[]>(),
      supabase.from('chapters').select('id, name_arabic').order('id'),
      supabase
        .from('person_aliases')
        .select('id, person_id, name')
        .eq('owner_id', me.id)
        .order('name')
        .returns<PersonAlias[]>(),
      supabase
        .from('progress')
        .select('teacher_id')
        .eq('student_id', me.id)
        .not('teacher_id', 'is', null)
        .limit(1)
        .maybeSingle(),
      supabase
        .from('session_peer_reviews')
        .select('id, session_id, step_order, requester_id, reviewer_id, status, created_at')
        .or(`reviewer_id.eq.${me.id},requester_id.eq.${me.id}`)
        .order('created_at', { ascending: false })
        .returns<PeerReviewItem[]>(),
      supabase.from('user_roles').select('role').eq('user_id', me.id),
      supabase
        .from('progress')
        .select('id', { count: 'exact', head: true })
        .or(`and(student_id.eq.${me.id},state.eq.passed),teacher_id.eq.${me.id}`),
    ]);

  const sessions = sessionsRes.data ?? [];
  const chapters = chaptersRes.data ?? [];
  const aliases = aliasesRes.data ?? [];
  const aliasOf = new Map(aliases.map((a) => [a.person_id, a.name]));
  const activeProgress = activeProgressRes.data;
  const peerReviews = peerReviewsRes.data ?? [];
  const myRoles = (rolesRes.data ?? []).map((r: { role: string }) => r.role);
  const isCorrectorEligible =
    myRoles.some((r) => r === 'admin' || r === 'examiner' || r === 'corrector') ||
    (teacherCountRes.count ?? 0) > 0;

  // the partner's code is visible only once a session has left its draft state (RLS) or via person_aliases
  const otherIds = [
    ...new Set([
      ...(activeProgress?.teacher_id ? [activeProgress.teacher_id] : []),
      ...aliases.map((a) => a.person_id),
      ...peerReviews.flatMap((pr) => [pr.requester_id, pr.reviewer_id]),
      ...sessions
        .filter((s) => s.state !== 'draft')
        .flatMap((s) => [s.reciter_id, s.listener_id])
        .filter((id): id is string => id !== null && id !== me.id),
    ]),
  ];
  const { data: others } = otherIds.length
    ? await supabase.from('users').select('id, user_code').in('id', otherIds)
    : { data: [] as { id: string; user_code: string }[] };
  const codeOf = new Map((others ?? []).map((u) => [u.id, u.user_code]));
  const defaultTeacherCode = activeProgress?.teacher_id
    ? codeOf.get(activeProgress.teacher_id) ?? ''
    : '';

  const sessionById = new Map(sessions.map((s) => [s.id, s]));

  // 1. General Public Queue (visible only to corrector-eligible teachers, disappears as soon as claimed)
  const generalPublicReceived = sessions.filter(
    (s) =>
      s.reciter_id !== me.id &&
      s.session_flow === 'reciter_review' &&
      s.delivery_mode === 'public' &&
      s.listener_id === null &&
      s.state === 'awaiting_teacher_review',
  );

  // 2. Direct / Claimed sessions awaiting or in my review
  const toReview = sessions.filter(
    (s) =>
      s.reciter_id !== me.id &&
      s.session_flow === 'reciter_review' &&
      s.listener_id === me.id &&
      (s.state === 'awaiting_teacher_review' || s.state === 'teacher_review'),
  );

  const incoming = sessions.filter(
    (s) => s.reciter_id === me.id && s.state === 'awaiting_reciter_approval',
  );
  const received = sessions.filter(
    (s) =>
      s.reciter_id === me.id &&
      (s.state === 'accepted' ||
        s.state === 'rejected' ||
        s.state === 'returned' ||
        s.state === 'awaiting_teacher_review' ||
        s.state === 'teacher_review'),
  );
  const sentByMe = sessions.filter(
    (s) =>
      (s.listener_id === me.id && s.state !== 'draft' && s.state !== 'teacher_review') ||
      (s.reciter_id === me.id && s.session_flow === 'reciter_review' && s.state !== 'draft'),
  );
  const drafts = sessions.filter(
    (s) =>
      s.state === 'draft' &&
      ((s.session_flow === 'teacher_marks' && s.listener_id === me.id) ||
        (s.session_flow === 'reciter_review' && s.reciter_id === me.id)),
  );

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-gold-dark">{ar.sessions.title}</h1>
        <p className="text-sm text-ink/70">{ar.sessions.subtitle}</p>
      </header>

      {sent === 'accepted' && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-bold text-success">{ar.sessions.sentAccepted}</p>}
      {sent === 'pending' && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-bold text-success">{ar.sessions.sentPending}</p>}
      {sent === 'submitted' && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-bold text-success">{ar.sessions.submittedForReview}</p>}
      {sent === 'returned' && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-bold text-success">{ar.sessions.returnedSuccess}</p>}
      {sent === 'peer_sent' && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-bold text-success">{ar.sessions.peerSentSuccess}</p>}
      {sent === 'peer_completed' && <p className="rounded-xl bg-emerald-50 px-4 py-2 text-sm font-bold text-success">{ar.sessions.peerApprovedSuccess}</p>}
      {error === 'not_eligible' && <p className="rounded-xl bg-red-50 px-4 py-2 text-sm font-bold text-danger">{ar.sessions.teacherNotCertified}</p>}
      {error === 'review' && <p className="rounded-xl bg-red-50 px-4 py-2 text-sm font-bold text-danger">{ar.common.unexpected}</p>}

      {/* Student-initiated recitation with automatic verse segmentation */}
      <section className="card space-y-3 border-amber-brand/40">
        <h2 className="font-bold text-gold-dark">{ar.sessions.studentReciteTitle}</h2>
        <p className="text-sm text-ink/70">{ar.sessions.studentReciteHint}</p>
        <NewReciterReviewForm
          defaultTeacherCode={defaultTeacherCode}
          contacts={aliases.map((a) => ({
            personId: a.person_id,
            name: a.name,
            code: codeOf.get(a.person_id) ?? '',
          }))}
        />
      </section>

      <section className="card space-y-3">
        <h2 className="font-bold text-gold-dark">{ar.sessions.newTitle}</h2>
        <p className="text-sm text-ink/70">{ar.sessions.newHint}</p>
        <NewSessionForm chapters={(chapters ?? []) as Array<{ id: number; name_arabic: string }>} />
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-ink/80">{ar.sessions.peopleTitle}</h2>
        {aliases.length === 0 ? (
          <p className="text-sm text-ink/60">{ar.sessions.peopleEmpty}</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {aliases.map((person) => {
              const personSessions = sessions
                .filter((session) =>
                  session.reciter_id === person.person_id || session.listener_id === person.person_id,
                )
                .slice(0, 3);
              return (
                <li key={person.id} className="card space-y-3">
                  <NewSessionForm
                    chapters={(chapters ?? []) as Array<{ id: number; name_arabic: string }>}
                    personId={person.person_id}
                    personName={person.name}
                    personCode={codeOf.get(person.person_id) ?? ''}
                  />
                  {personSessions.length > 0 && (
                    <div className="border-t border-sand pt-3">
                      <p className="mb-2 text-xs font-bold text-ink/70">{ar.sessions.previousSessions}</p>
                      <ul className="space-y-1">
                        {personSessions.map((session) => (
                          <li key={session.id}>
                            <Link
                              href={`/mushaf/session/${session.id}/review`}
                              className="text-xs font-bold text-amber-brand hover:underline"
                            >
                              {formatArabicDate(session.session_date)} · {ar.sessions.states[session.state]}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {isCorrectorEligible && (
        <PaginatedSessionGroup
          title={ar.sessions.generalReceivedTitle}
          totalCount={generalPublicReceived.length}
        >
          {generalPublicReceived.map((s) => (
            <Item
              key={s.id}
              date={s.session_date}
              who={renderPersonLabel(ar.sessions.from, s.reciter_id, aliasOf, codeOf)}
              rangeStart={s.range_start}
              rangeEnd={s.range_end}
              reviewHref={`/mushaf/session/${s.id}/review`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <form action={startTeacherReview}>
                  <input type="hidden" name="sessionId" value={s.id} />
                  <button type="submit" className="btn-primary px-3 py-1.5 text-xs">
                    {ar.sessions.startReview}
                  </button>
                </form>
                <StateBadge state={s.state} />
              </div>
            </Item>
          ))}
        </PaginatedSessionGroup>
      )}

      {peerReviews.length > 0 && (
        <PaginatedSessionGroup
          title={ar.sessions.peerReviewTitle}
          totalCount={peerReviews.length}
        >
          {peerReviews.map((pr) => {
            const s = sessionById.get(pr.session_id);
            const isAssignedToMe = pr.reviewer_id === me.id;
            const counterpartId = isAssignedToMe ? pr.requester_id : pr.reviewer_id;
            const prefix = isAssignedToMe ? ar.sessions.from : ar.sessions.to;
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
              <Item
                key={pr.id}
                date={pr.created_at}
                who={renderPersonLabel(prefix, counterpartId, aliasOf, codeOf)}
                rangeStart={s?.range_start}
                rangeEnd={s?.range_end}
                reviewHref={`/mushaf/session/${pr.session_id}/review`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/mushaf/session/${pr.session_id}/${s?.start_page ?? 582}`}
                    className="btn-primary px-3 py-1.5 text-xs"
                  >
                    {isAssignedToMe && pr.status === 'pending'
                      ? ar.sessions.startReview
                      : ar.sessions.openPage}
                  </Link>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${badgeTone}`}>
                    {badgeLabel}
                  </span>
                </div>
              </Item>
            );
          })}
        </PaginatedSessionGroup>
      )}

      {toReview.length > 0 && (
        <PaginatedSessionGroup title={ar.sessions.toReviewTitle} totalCount={toReview.length}>
          {toReview.map((s) => (
            <Item
              key={s.id}
              date={s.session_date}
              who={renderPersonLabel(ar.sessions.from, s.reciter_id, aliasOf, codeOf)}
              rangeStart={s.range_start}
              rangeEnd={s.range_end}
              reviewHref={`/mushaf/session/${s.id}/review`}
            >
              <div className="flex flex-wrap items-center gap-2">
                {s.state === 'awaiting_teacher_review' ? (
                  <form action={startTeacherReview}>
                    <input type="hidden" name="sessionId" value={s.id} />
                    <button type="submit" className="btn-primary px-3 py-1.5 text-xs">
                      {ar.sessions.startReview}
                    </button>
                  </form>
                ) : (
                  <Link
                    href={`/mushaf/session/${s.id}/${s.start_page ?? 1}`}
                    className="btn-primary px-3 py-1.5 text-xs"
                  >
                    {ar.sessions.continueReview}
                  </Link>
                )}
                <StateBadge state={s.state} />
              </div>
            </Item>
          ))}
        </PaginatedSessionGroup>
      )}

      {incoming.length > 0 && (
        <PaginatedSessionGroup title={ar.sessions.incoming} totalCount={incoming.length}>
          {incoming.map((s) => (
            <Item
              key={s.id}
              date={s.session_date}
              who={renderPersonLabel(ar.sessions.from, s.listener_id, aliasOf, codeOf)}
              reviewHref={`/mushaf/session/${s.id}/review`}
            >
              <div className="flex flex-wrap gap-2">
                <Link href={`/mushaf/session/${s.id}/${s.start_page ?? 1}`} className="btn-secondary px-3 py-1.5 text-xs">
                  {ar.sessions.audio.recordFromList}
                </Link>
                <form action={respondToSession} className="flex gap-2">
                  <input type="hidden" name="sessionId" value={s.id} />
                  <button name="accept" value="true" className="btn-primary px-3 py-1.5 text-xs">{ar.sessions.accept}</button>
                  <button name="accept" value="false" className="btn-secondary px-3 py-1.5 text-xs">{ar.sessions.reject}</button>
                </form>
              </div>
            </Item>
          ))}
        </PaginatedSessionGroup>
      )}

      <PaginatedSessionGroup title={ar.sessions.drafts} totalCount={drafts.length}>
        {drafts.map((s) => (
          <Item
            key={s.id}
            date={s.session_date}
            who={
              s.session_flow === 'reciter_review'
                ? renderPersonLabel(ar.sessions.to, s.listener_id, aliasOf, codeOf, ar.sessions.draftLabel)
                : renderPersonLabel(ar.sessions.to, s.reciter_id, aliasOf, codeOf, ar.sessions.draftLabel)
            }
            rangeStart={s.range_start}
            rangeEnd={s.range_end}
            reviewHref={`/mushaf/session/${s.id}/review`}
          >
            <Link href={`/mushaf/session/${s.id}/${s.start_page ?? 1}`} className="text-sm font-bold text-amber-brand hover:underline">
              {ar.sessions.continue}
            </Link>
          </Item>
        ))}
      </PaginatedSessionGroup>

      <PaginatedSessionGroup title={ar.sessions.sent} totalCount={sentByMe.length}>
        {sentByMe.map((s) => (
          <Item
            key={s.id}
            date={s.session_date}
            who={
              s.reciter_id === me.id
                ? renderPersonLabel(
                    ar.sessions.to,
                    s.listener_id,
                    aliasOf,
                    codeOf,
                    ar.sessions.deliveryPublic,
                  )
                : renderPersonLabel(ar.sessions.to, s.reciter_id, aliasOf, codeOf)
            }
            rangeStart={s.range_start}
            rangeEnd={s.range_end}
            reviewHref={`/mushaf/session/${s.id}/review`}
          >
            <StateBadge state={s.state} />
          </Item>
        ))}
      </PaginatedSessionGroup>

      <PaginatedSessionGroup title={ar.sessions.received} totalCount={received.length}>
        {received.map((s) => (
          <Item
            key={s.id}
            date={s.session_date}
            who={
              s.listener_id
                ? renderPersonLabel(ar.sessions.from, s.listener_id, aliasOf, codeOf)
                : ar.sessions.deliveryPublic
            }
            rangeStart={s.range_start}
            rangeEnd={s.range_end}
            reviewHref={`/mushaf/session/${s.id}/review`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/mushaf/session/${s.id}/${s.start_page ?? 1}`} className="btn-secondary px-3 py-1.5 text-xs">
                {s.session_flow === 'reciter_review' ? ar.sessions.openPage : ar.sessions.audio.recordFromList}
              </Link>
              <StateBadge state={s.state} />
            </div>
          </Item>
        ))}
      </PaginatedSessionGroup>
    </div>
  );
}

function renderPersonLabel(
  prefix: string,
  personId: string | null,
  aliasOf: Map<string, string>,
  codeOf: Map<string, string>,
  fallbackLabel = '',
): React.ReactNode {
  if (!personId) return fallbackLabel;
  const name = aliasOf.get(personId);
  const code = codeOf.get(personId);
  if (name) {
    return (
      <span className="inline-flex items-baseline gap-1.5">
        <span>
          {prefix}: {name}
        </span>
        {code && (
          <small className="font-mono text-xs font-normal text-ink/50" dir="ltr">
            #{toArabicDigits(code)}
          </small>
        )}
      </span>
    );
  }
  if (code) {
    return `${prefix}: ${toArabicDigits(code)}`;
  }
  return fallbackLabel || prefix;
}

function Item({
  date,
  who,
  children,
  reviewHref,
  rangeStart,
  rangeEnd,
}: {
  date: string;
  who: React.ReactNode;
  children?: React.ReactNode;
  /** when set, the who/date block links to the session's error review page */
  reviewHref?: string;
  rangeStart?: string | null;
  rangeEnd?: string | null;
}) {
  const block = (
    <>
      <p className="font-bold text-ink">{who}</p>
      <p className="text-xs text-ink/60">
        {formatArabicDate(date)} · {formatArabicTime12(date)}
      </p>
      {(rangeStart || rangeEnd) && (
        <p className="mt-1 text-xs text-ink/60">
          {ar.sessions.rangeTitle}: {rangeLocation(rangeStart)} — {rangeLocation(rangeEnd)}
        </p>
      )}
    </>
  );
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div>
        {reviewHref ? (
          <Link href={reviewHref} className="block hover:text-amber-brand hover:underline">
            {block}
          </Link>
        ) : (
          block
        )}
      </div>
      {children}
    </li>
  );
}

function StateBadge({ state }: { state: SessionRow['state'] }) {
  const tone =
    state === 'accepted' || state === 'returned'
      ? 'bg-emerald-100 text-success'
      : state === 'rejected'
        ? 'bg-red-100 text-danger'
        : 'bg-sand text-gold-dark';
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${tone}`}>{ar.sessions.states[state]}</span>;
}

function rangeLocation(location: string | null | undefined) {
  if (!location) return '—';
  const [surah, verse] = location.split(':');
  return `${surah}:${verse}`;
}
