'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import ar from '@/messages/ar.json';
import { completePeerReview, returnTeacherReview, sendSession } from '@/lib/actions/sessions';
import { clearSessionMarkChanges, flushSessionMarkChanges, getSessionMarkChanges } from '@/lib/mushaf/local-marks';
import { toArabicDigits } from '@/lib/utils';
import type { ActionState } from '@/types';

export type SessionContactOption = {
  personId: string;
  name: string;
  code: string;
};

const initial: ActionState = {};

export function SendSessionButton({
  sessionId,
  sessionFlow = 'teacher_marks',
  initialGeneralNotes = '',
  contacts = [],
  activePeerReviewId = null,
}: {
  sessionId: string;
  sessionFlow?: 'teacher_marks' | 'reciter_review';
  initialGeneralNotes?: string | null;
  contacts?: SessionContactOption[];
  activePeerReviewId?: string | null;
}) {
  const isPeerMode = !!activePeerReviewId;
  const serverAction = isPeerMode
    ? completePeerReview
    : sessionFlow === 'reciter_review'
      ? returnTeacherReview
      : sendSession;
  const [state, action, pending] = useActionState(serverAction, initial);
  const router = useRouter();
  const syncing = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const changesRef = useRef<HTMLInputElement>(null);

  const [expanded, setExpanded] = useState(false);
  const [finishTarget, setFinishTarget] = useState<'student' | 'peer' | 'both'>('student');
  const [peerDecision, setPeerDecision] = useState<'approved' | 'annotated_returned' | 'escalated'>('approved');
  const [peerPersonId, setPeerPersonId] = useState('');
  const [peerCode, setPeerCode] = useState('');
  const [notes, setNotes] = useState(initialGeneralNotes ?? '');

  useEffect(() => {
    if (state.error || state.success) syncing.current = false;
    if (!state.success) return;
    void clearSessionMarkChanges(sessionId).finally(() => {
      router.push(`/sessions?sent=${state.success}`);
      router.refresh();
    });
  }, [router, sessionId, state.success]);

  async function prepareChanges(event: React.FormEvent<HTMLFormElement>) {
    if (syncing.current) return;
    event.preventDefault();
    await flushSessionMarkChanges(sessionId);
    const changes = await getSessionMarkChanges(sessionId);
    if (changesRef.current) changesRef.current.value = JSON.stringify(changes);
    syncing.current = true;
    formRef.current?.requestSubmit();
  }

  const needsPeerPicker =
    (!isPeerMode && (finishTarget === 'peer' || finishTarget === 'both')) ||
    (isPeerMode && peerDecision === 'escalated');

  return (
    <div className="space-y-2">
      <form ref={formRef} action={action} onSubmit={prepareChanges} className="space-y-3">
        <input type="hidden" name="sessionId" value={sessionId} />
        {activePeerReviewId && <input type="hidden" name="peerReviewId" value={activePeerReviewId} />}
        <input ref={changesRef} type="hidden" name="changes" value="" />
        <input type="hidden" name="finishTarget" value={finishTarget} />
        <input type="hidden" name="decision" value={peerDecision} />
        <input type="hidden" name="generalNotes" value={notes} />
        <input type="hidden" name="notes" value={notes} />
        <input type="hidden" name="peerPersonId" value={peerPersonId} />
        <input type="hidden" name="peerCode" value={peerCode} />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            data-session-send="true"
            disabled={pending}
            className="btn-primary px-4 py-2 text-xs"
          >
            {isPeerMode
              ? peerDecision === 'approved'
                ? ar.sessions.peerApproveBtn
                : peerDecision === 'annotated_returned'
                  ? ar.sessions.peerAnnotateReturnBtn
                  : ar.sessions.peerEscalateBtn
              : sessionFlow === 'reciter_review'
                ? ar.sessions.returnReview
                : ar.sessions.send}
          </button>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="btn-secondary px-3 py-2 text-xs"
          >
            {expanded ? ar.mushaf.close : `${ar.sessions.generalNotesLabel} / ${ar.sessions.peerReviewTitle}`}
          </button>

          {state.error && (
            <span role="alert" className="text-xs font-bold text-danger">
              {state.error}
            </span>
          )}
        </div>

        {expanded && (
          <div className="card space-y-3 border-amber-brand/40 p-3 text-xs">
            <div className="space-y-1">
              <label className="block font-bold text-gold-dark">
                {ar.sessions.generalNotesLabel}
              </label>
              <textarea
                rows={2}
                maxLength={4000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={ar.sessions.generalNotesPlaceholder}
                className="field-input w-full text-xs"
              />
            </div>

            {!isPeerMode ? (
              <div className="space-y-1.5">
                <p className="font-bold text-gold-dark">{ar.sessions.finishTargetLabel}</p>
                <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:gap-3">
                  <label className="flex cursor-pointer items-center gap-1.5 font-bold">
                    <input
                      type="radio"
                      checked={finishTarget === 'student'}
                      onChange={() => setFinishTarget('student')}
                    />
                    <span>{ar.sessions.finishToStudent}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 font-bold">
                    <input
                      type="radio"
                      checked={finishTarget === 'peer'}
                      onChange={() => setFinishTarget('peer')}
                    />
                    <span>{ar.sessions.finishToPeer}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 font-bold">
                    <input
                      type="radio"
                      checked={finishTarget === 'both'}
                      onChange={() => setFinishTarget('both')}
                    />
                    <span>{ar.sessions.finishToBoth}</span>
                  </label>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className="font-bold text-gold-dark">{ar.sessions.peerReviewTitle}</p>
                <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:gap-3">
                  <label className="flex cursor-pointer items-center gap-1.5 font-bold">
                    <input
                      type="radio"
                      checked={peerDecision === 'approved'}
                      onChange={() => setPeerDecision('approved')}
                    />
                    <span>{ar.sessions.peerApproveBtn}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 font-bold">
                    <input
                      type="radio"
                      checked={peerDecision === 'annotated_returned'}
                      onChange={() => setPeerDecision('annotated_returned')}
                    />
                    <span>{ar.sessions.peerAnnotateReturnBtn}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 font-bold">
                    <input
                      type="radio"
                      checked={peerDecision === 'escalated'}
                      onChange={() => setPeerDecision('escalated')}
                    />
                    <span>{ar.sessions.peerEscalateBtn}</span>
                  </label>
                </div>
              </div>
            )}

            {needsPeerPicker && (
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  maxLength={6}
                  value={peerCode}
                  onChange={(e) => {
                    setPeerCode(e.target.value);
                    if (e.target.value.trim()) setPeerPersonId('');
                  }}
                  placeholder={ar.sessions.peerTeacherCodePlaceholder}
                  className="field-input text-xs"
                />
                {contacts.length > 0 && (
                  <select
                    value={peerPersonId}
                    onChange={(e) => {
                      setPeerPersonId(e.target.value);
                      if (e.target.value) setPeerCode('');
                    }}
                    className="field-input text-xs"
                  >
                    <option value="">{ar.profile.autoAccept.pickFromContacts}</option>
                    {contacts.map((c) => (
                      <option key={c.personId} value={c.personId}>
                        {c.name} {c.code ? `(#${toArabicDigits(c.code)})` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>
        )}
      </form>
    </div>
  );
}
