'use client';

import { useActionState, useState } from 'react';
import { submitSuggestion } from '@/lib/actions/suggestions';
import { SUGGESTION_MAX_LENGTH } from '@/lib/config';
import ar from '@/messages/ar.json';
import type { ActionState } from '@/types';

export function SuggestionForm() {
  const [body, setBody] = useState('');
  const [state, action, pending] = useActionState(async (_state: ActionState, formData: FormData) => {
    const result = await submitSuggestion(formData);
    if (result.success) setBody('');
    return result;
  }, {});

  return (
    <section className="card space-y-3" aria-labelledby="suggestions-title">
      <h2 id="suggestions-title" className="text-lg font-bold text-gold-dark">{ar.suggestions.title}</h2>
      <p className="text-sm text-ink/70">{ar.suggestions.hint}</p>
      <form action={action} className="space-y-3">
        <div>
          <label htmlFor="suggestion" className="field-label">{ar.suggestions.label}</label>
          <textarea
            id="suggestion"
            name="suggestion"
            className="field-input resize-y"
            rows={4}
            maxLength={SUGGESTION_MAX_LENGTH}
            required
            readOnly={pending}
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
        </div>
        {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
        {state.success && <p role="status" className="text-sm text-ink">{state.success}</p>}
        <button type="submit" disabled={pending || !body.trim()} className="btn-primary">
          {pending ? ar.suggestions.sending : ar.suggestions.send}
        </button>
      </form>
    </section>
  );
}
