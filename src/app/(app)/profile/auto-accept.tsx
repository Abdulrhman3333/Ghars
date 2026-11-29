'use client';

import { useActionState, useState, useTransition } from 'react';
import ar from '@/messages/ar.json';
import { addAutoAccept, removeAutoAccept } from '@/lib/actions/profile';
import { FormMessage } from '@/components/form-feedback';
import { toArabicDigits } from '@/lib/utils';
import type { ActionState } from '@/types';
import type { NamedContactItem } from './contacts';

export type AutoAcceptItem = { id: string; code: string; name?: string };

const initial: ActionState = {};

export function AutoAcceptSection({
  items,
  contacts = [],
}: {
  items: AutoAcceptItem[];
  contacts?: NamedContactItem[];
}) {
  const [state, action, pending] = useActionState(addAutoAccept, initial);
  const [isRemoving, startRemove] = useTransition();
  const [selectedPersonId, setSelectedPersonId] = useState('');
  const [codeValue, setCodeValue] = useState('');

  const availableContacts = contacts.filter(
    (c) => !items.some((item) => item.id === c.personId),
  );

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-lg font-bold text-gold-dark">{ar.profile.autoAccept.title}</h2>
        <p className="text-sm text-ink/70">{ar.profile.autoAccept.hint}</p>
      </div>

      <form action={action} className="space-y-2">
        <div className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="code" className="sr-only">{ar.profile.autoAccept.placeholder}</label>
          <input
            id="code"
            name="code"
            type="text"
            inputMode="numeric"
            dir="ltr"
            autoComplete="off"
            maxLength={6}
            value={codeValue}
            onChange={(e) => {
              setCodeValue(e.target.value);
              if (e.target.value.trim()) setSelectedPersonId('');
            }}
            placeholder={ar.profile.autoAccept.placeholder}
            required={!selectedPersonId}
            className="field-input sm:max-w-xs"
          />

          {availableContacts.length > 0 && (
            <select
              name="personId"
              value={selectedPersonId}
              onChange={(e) => {
                setSelectedPersonId(e.target.value);
                if (e.target.value) setCodeValue('');
              }}
              aria-label={ar.profile.autoAccept.pickFromContacts}
              className="field-input sm:max-w-xs"
            >
              <option value="">{ar.profile.autoAccept.pickFromContacts}</option>
              {availableContacts.map((c) => (
                <option key={c.personId} value={c.personId}>
                  {c.name} {c.code ? `(#${toArabicDigits(c.code)})` : ''}
                </option>
              ))}
            </select>
          )}

          <button type="submit" disabled={pending} className="btn-secondary">
            {ar.profile.autoAccept.add}
          </button>
        </div>
      </form>

      <FormMessage error={state.error} success={state.success} />

      {items.length === 0 ? (
        <p className="text-sm text-ink/60">{ar.profile.autoAccept.empty}</p>
      ) : (
        <ul className="divide-y divide-sand rounded-xl border border-sand bg-white">
          {items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="flex items-baseline gap-2">
                {item.name ? (
                  <>
                    <span className="font-bold text-ink">{item.name}</span>
                    <small className="font-mono text-xs text-ink/50" dir="ltr">
                      #{toArabicDigits(item.code)}
                    </small>
                  </>
                ) : (
                  <p className="font-mono text-lg font-bold text-ink" dir="ltr">
                    {toArabicDigits(item.code)}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={isRemoving}
                onClick={() => startRemove(() => removeAutoAccept(item.id))}
                className="text-sm font-bold text-danger hover:underline disabled:opacity-60"
              >
                {ar.profile.autoAccept.remove}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
