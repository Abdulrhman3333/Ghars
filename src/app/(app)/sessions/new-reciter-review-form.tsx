'use client';

import { useActionState, useState } from 'react';
import ar from '@/messages/ar.json';
import { createReciterReviewSession } from '@/lib/actions/sessions';
import { FormMessage } from '@/components/form-feedback';
import type { ActionState } from '@/types';

const initial: ActionState = {};

export function NewReciterReviewForm({
  defaultTeacherCode = '',
}: {
  defaultTeacherCode?: string;
}) {
  const [state, action, pending] = useActionState(createReciterReviewSession, initial);
  const [deliveryMode, setDeliveryMode] = useState<'direct' | 'public'>(
    defaultTeacherCode ? 'direct' : 'direct',
  );

  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="recite-page" className="field-label">
            {ar.sessions.pageToRecite}
          </label>
          <input
            id="recite-page"
            name="page"
            type="number"
            min={1}
            max={604}
            defaultValue={593}
            dir="ltr"
            required
            className="field-input"
          />
        </div>
        <div>
          <label htmlFor="deliveryMode" className="field-label">
            {ar.sessions.deliveryModeLabel}
          </label>
          <select
            id="deliveryMode"
            name="deliveryMode"
            value={deliveryMode}
            onChange={(e) => setDeliveryMode(e.target.value === 'public' ? 'public' : 'direct')}
            className="field-input"
          >
            <option value="direct">{ar.sessions.deliveryDirect}</option>
            <option value="public">{ar.sessions.deliveryPublic}</option>
          </select>
        </div>
      </div>

      {deliveryMode === 'direct' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="teacherCode" className="field-label">
              {ar.sessions.teacherCodeLabel}
            </label>
            <input
              id="teacherCode"
              name="teacherCode"
              type="text"
              inputMode="numeric"
              dir="ltr"
              autoComplete="off"
              maxLength={6}
              defaultValue={defaultTeacherCode}
              required={deliveryMode === 'direct'}
              placeholder="000000"
              className="field-input"
            />
          </div>
          <div>
            <label htmlFor="teacherAlias" className="field-label">
              {ar.sessions.personNameLabel}
            </label>
            <input
              id="teacherAlias"
              name="name"
              type="text"
              minLength={2}
              maxLength={100}
              placeholder={ar.sessions.personNamePlaceholder}
              className="field-input"
            />
          </div>
        </div>
      )}

      <FormMessage error={state.error} />
      <button type="submit" disabled={pending} className="btn-primary">
        🎙️ {ar.sessions.startReciting}
      </button>
    </form>
  );
}
