'use client';

import { useState } from 'react';
import ar from '@/messages/ar.json';

export function CopySuggestion({ body }: { body: string }) {
  const [result, setResult] = useState<'copied' | 'copyError'>();

  async function copy() {
    try {
      await navigator.clipboard.writeText(body);
      setResult('copied');
    } catch {
      setResult('copyError');
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={copy} className="btn-secondary text-sm">{ar.suggestions.copy}</button>
      {result && <span role="status" className="text-sm text-ink/70">{ar.suggestions[result]}</span>}
    </div>
  );
}
