'use client';

import { useActionState } from 'react';
import ar from '@/messages/ar.json';
import { createSession } from '@/lib/actions/sessions';
import { FormMessage } from '@/components/form-feedback';
import type { ActionState } from '@/types';

const initial: ActionState = {};

type Chapter = { id: number; name_arabic: string };

export function NewSessionForm({
  chapters,
  personId,
  personName,
}: {
  chapters: Chapter[];
  personId?: string;
  personName?: string;
}) {
  const [state, action, pending] = useActionState(createSession, initial);

  return (
    <form action={action} className="space-y-3">
      {personId ? (
        <input type="hidden" name="personId" value={personId} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="code" className="field-label">{ar.sessions.codeLabel}</label>
              <input
                id="code"
                name="code"
                type="text"
                inputMode="numeric"
                dir="ltr"
                autoComplete="off"
                maxLength={6}
                required
                placeholder="000000"
                className="field-input"
              />
            </div>
            <div>
              <label htmlFor="name" className="field-label">{ar.sessions.personNameLabel}</label>
              <input
                id="name"
                name="name"
                type="text"
                minLength={2}
                maxLength={100}
                placeholder={ar.sessions.personNamePlaceholder}
                className="field-input"
              />
            </div>
          </div>
        </>
      )}
      {personId && personName && (
        <p className="font-bold text-gold-dark">{personName}</p>
      )}

      <fieldset className="grid gap-3 rounded-xl border border-sand p-3 sm:grid-cols-2">
        <legend className="px-1 text-sm font-bold text-gold-dark">{ar.sessions.rangeTitle}</legend>
        <RangeFields prefix="start" chapters={chapters} />
        <RangeFields prefix="end" chapters={chapters} />
      </fieldset>
      <FormMessage error={state.error} />
      <button type="submit" disabled={pending} className="btn-primary">
        {ar.sessions.start}
      </button>
    </form>
  );
}

function RangeFields({ prefix, chapters }: { prefix: 'start' | 'end'; chapters: Chapter[] }) {
  const title = prefix === 'start' ? ar.sessions.rangeStart : ar.sessions.rangeEnd;
  return (
    <div className="space-y-2">
      <p className="text-xs font-bold text-ink/70">{title}</p>
      <div className="grid grid-cols-2 gap-2">
        <select name={`${prefix}Surah`} className="field-input" defaultValue="">
          <option value="">{ar.sessions.surahOptional}</option>
          {chapters.map((chapter) => (
            <option key={chapter.id} value={chapter.id}>
              {chapter.id}. {chapter.name_arabic}
            </option>
          ))}
        </select>
        <input
          name={`${prefix}Verse`}
          type="number"
          min="1"
          inputMode="numeric"
          placeholder={ar.sessions.verseOptional}
          className="field-input"
        />
      </div>
    </div>
  );
}
