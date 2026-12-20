'use client';

import { useActionState, useEffect, useState } from 'react';
import ar from '@/messages/ar.json';
import { createSession } from '@/lib/actions/sessions';
import { FormMessage } from '@/components/form-feedback';
import type { ActionState } from '@/types';

const initial: ActionState = {};

type Chapter = { id: number; name_arabic: string };

export function NewSessionForm({
  owner, chapters,
  contacts = [],
}: {
  owner: string;
  chapters: Chapter[];
  contacts?: { person_id: string; name: string }[];
}) {
  const [manual, setManual] = useState(false);
  const [query, setQuery] = useState('');
  const [history, setHistory] = useState<Record<string, {page:number; time:number}>>({});
  useEffect(() => {
    try {
      const data = JSON.parse(localStorage.getItem('ghars:students:' + owner) || '{}');
      if (data && typeof data === 'object') setHistory(data);
    } catch {}
  }, [owner]);
  const byCode = manual || !contacts.length;
  const visible = contacts.filter(c => c.name.includes(query.trim()))
    .sort((a,b) => (history[b.person_id]?.time ?? 0) - (history[a.person_id]?.time ?? 0));

  const [state, action, pending] = useActionState(async (prev: ActionState, form: FormData) => {
    const student = String(form.get('personId') ?? '');
    if (history[student]) form.set('lastPage', String(history[student].page));
    return createSession(prev, form);
  }, initial);
  const [rangeOpen, setRangeOpen] = useState(false);

  return (
    <form action={action} className="space-y-3">
      {!!contacts.length && (
        <button type="button" className="font-bold text-amber-brand" onClick={() => setManual(!manual)}>
          {manual ? ar.people.contact : ar.flow.manualStudent}
        </button>
      )}
      {byCode && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="code" className="field-label">
                {ar.sessions.codeLabel}
              </label>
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
              <label htmlFor="name" className="field-label">
                {ar.sessions.personNameLabel}
              </label>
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
      <div>
        <button
          type="button"
          onClick={() => setRangeOpen((prev) => !prev)}
          className="text-xs font-bold text-amber-brand hover:underline"
        >
          {rangeOpen ? `− ${ar.sessions.rangeTitle}` : `+ ${ar.sessions.rangeTitle}`}
        </button>
      </div>

      {rangeOpen && (
        <fieldset className="grid gap-3 rounded-xl border border-sand p-3 sm:grid-cols-2">
          <legend className="px-1 text-sm font-bold text-gold-dark">{ar.sessions.rangeTitle}</legend>
          <RangeFields prefix="start" chapters={chapters} />
          <RangeFields prefix="end" chapters={chapters} />
        </fieldset>
      )}
      <FormMessage error={state.error} />
      {byCode ? (
        <button type="submit" disabled={pending} className="btn-primary w-full">{ar.sessions.start}</button>
      ) : (
        <>
          <input type="search" className="field-input" aria-label={ar.flow.searchStudent}
            placeholder={ar.flow.searchStudent} value={query} onChange={e => setQuery(e.target.value)} />
          {!visible.length && <p>{ar.flow.noStudent}</p>}
          <div className="max-h-[42dvh] divide-y divide-sand overflow-y-auto">
            {visible.map(({person_id, name}, i) => (
              <button key={person_id} type="submit" name="personId" value={person_id} disabled={pending}
                className="flex min-h-12 w-full items-center justify-between gap-2 rounded-lg px-2 text-start hover:bg-emerald-50">
                <strong>{name}</strong>
                {history[person_id] && <small className="text-amber-brand">
                  {i === 0 && !query && ar.flow.lastStudent + ' · '}{ar.flow.page} {history[person_id].page}
                </small>}
              </button>
            ))}
          </div>

        </>
      )}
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
