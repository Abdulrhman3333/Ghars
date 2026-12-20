'use client';

import { useEffect, useState } from 'react';
import { Sheet } from '@/components/sheet';
import type { ErrorSubtype } from '@/lib/mushaf/load';
import ar from '@/messages/ar.json';

const f = ar.flow;
type Props = {
  owner: string;
  options: ErrorSubtype[];
  select: (item: ErrorSubtype) => void;
  close: () => void;
  advanced: () => void;
  general: () => void;
};

export function TajweedPicker({ owner, options, select, close, advanced, general }: Props) {
  const [search, setSearch] = useState('');
  const [pins, setPins] = useState<number[]>([]);
  const [recent, setRecent] = useState<number[]>([]);
  const key = 'ghars:taxonomy:' + owner;

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '{}');
      if (Array.isArray(saved.pins)) setPins(saved.pins);
      if (Array.isArray(saved.recent)) setRecent(saved.recent);
    } catch {
      /* preferences are optional */
    }
  }, [key]);

  function remember(nextPins: number[], nextRecent: number[]) {
    try {
      localStorage.setItem(key, JSON.stringify({ pins: nextPins, recent: nextRecent }));
    } catch {
      /* private browsing may disable local storage */
    }
  }

  function pin(id: number) {
    const next = pins.includes(id) ? pins.filter((k) => k !== id) : [id, ...pins].slice(0, 7);
    setPins(next);
    remember(next, recent);
  }

  const byId = new Map(options.map((t) => [t.id, t]));
  const ordered = [...new Set([...pins, ...recent, ...byId.keys()])];
  const matches = ordered
    .map((id) => byId.get(id))
    .filter(
      (t): t is ErrorSubtype =>
        !!t &&
        t.name_ar
          .normalize('NFD')
          .replace(/\p{M}/gu, '')
          .includes(search.trim().normalize('NFD').replace(/\p{M}/gu, '')),
    );

  return (
    <Sheet title={f.tajweed} onClose={close}>
      <button className="btn-primary w-full" onClick={general}>{f.generalTajweed}</button>
      <input
        className="field-input"
        placeholder={f.searchError}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="grid gap-2 sm:grid-cols-2">
        {matches.map((item) => (
          <div key={item.id} className="flex items-center rounded-xl bg-parchment">
            <button
              className="grow px-3 py-3 text-start font-bold text-gold-dark"
              onClick={() => {
                remember(pins, [item.id, ...recent.filter((id) => id !== item.id)].slice(0, 3));
                select(item);
              }}
            >
              {item.name_ar}
            </button>
            <button
              aria-label={f.favorite + ' ' + item.name_ar}
              aria-pressed={pins.includes(item.id)}
              className="icon-btn text-lg"
              onClick={() => pin(item.id)}
            >
              {pins.includes(item.id) ? '★' : '☆'}
            </button>
          </div>
        ))}
      </div>
      <button className="btn-secondary w-full" onClick={advanced}>
        {f.moreErrors}
      </button>
    </Sheet>
  );
}
