'use client';

import { useActionState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import ar from '@/messages/ar.json';
import { returnTeacherReview, sendSession } from '@/lib/actions/sessions';
import { clearSessionMarkChanges, flushSessionMarkChanges, getSessionMarkChanges } from '@/lib/mushaf/local-marks';
import type { ActionState } from '@/types';

const initial: ActionState = {};

export function SendSessionButton({
  sessionId,
  sessionFlow = 'teacher_marks',
}: {
  sessionId: string;
  sessionFlow?: 'teacher_marks' | 'reciter_review';
}) {
  const serverAction = sessionFlow === 'reciter_review' ? returnTeacherReview : sendSession;
  const [state, action, pending] = useActionState(serverAction, initial);
  const router = useRouter();
  const syncing = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const changesRef = useRef<HTMLInputElement>(null);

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

  return (
    <form ref={formRef} action={action} onSubmit={prepareChanges} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="sessionId" value={sessionId} />
      <input ref={changesRef} type="hidden" name="changes" value="" />
      <button type="submit" disabled={pending} className="btn-primary px-4 py-2 text-xs">
        {sessionFlow === 'reciter_review' ? ar.sessions.returnReview : ar.sessions.send}
      </button>
      {state.error && <span role="alert" className="text-xs font-bold text-danger">{state.error}</span>}
    </form>
  );
}
