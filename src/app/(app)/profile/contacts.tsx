'use client';

import { useActionState, useTransition } from 'react';
import ar from '@/messages/ar.json';
import { removePersonAlias, upsertPersonAlias } from '@/lib/actions/profile';
import { FormMessage } from '@/components/form-feedback';
import { toArabicDigits } from '@/lib/utils';
import type { ActionState } from '@/types';

export type NamedContactItem = {
  personId: string;
  name: string;
  code: string;
};

const initial: ActionState = {};

export function ContactsSection({ contacts }: { contacts: NamedContactItem[] }) {
  const [state, action, pending] = useActionState(upsertPersonAlias, initial);
  const [isRemoving, startRemove] = useTransition();

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-lg font-bold text-gold-dark">{ar.profile.contacts.title}</h2>
        <p className="text-sm text-ink/70">{ar.profile.contacts.hint}</p>
      </div>

      <form action={action} className="grid gap-2 sm:grid-cols-[1fr_10rem_auto]">
        <input
          name="name"
          type="text"
          maxLength={100}
          placeholder={ar.profile.contacts.namePlaceholder}
          required
          className="field-input"
        />
        <input
          name="code"
          type="text"
          inputMode="numeric"
          dir="ltr"
          autoComplete="off"
          maxLength={6}
          placeholder={ar.profile.contacts.codePlaceholder}
          required
          className="field-input"
        />
        <button type="submit" disabled={pending} className="btn-secondary">
          {ar.profile.contacts.save}
        </button>
      </form>

      <FormMessage error={state.error} success={state.success} />

      {contacts.length === 0 ? (
        <p className="text-sm text-ink/60">{ar.profile.contacts.empty}</p>
      ) : (
        <ul className="divide-y divide-sand rounded-xl border border-sand bg-white">
          {contacts.map((contact) => (
            <li key={contact.personId} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="flex items-baseline gap-2">
                <span className="font-bold text-ink">{contact.name}</span>
                {contact.code && (
                  <small className="font-mono text-xs text-ink/50" dir="ltr">
                    #{toArabicDigits(contact.code)}
                  </small>
                )}
              </div>
              <button
                type="button"
                disabled={isRemoving}
                onClick={() => startRemove(() => removePersonAlias(contact.personId))}
                className="text-sm font-bold text-danger hover:underline disabled:opacity-60"
              >
                {ar.profile.contacts.remove}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
