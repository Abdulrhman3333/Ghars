'use client';

import { Children, useState } from 'react';
import ar from '@/messages/ar.json';
import { toArabicDigits } from '@/lib/utils';

export function PaginatedSessionGroup({
  title,
  totalCount,
  children,
}: {
  title: string;
  totalCount: number;
  children: React.ReactNode;
}) {
  const [visibleCount, setVisibleCount] = useState(3);
  const items = Children.toArray(children).filter(Boolean);
  const total = totalCount ?? items.length;
  const visibleItems = items.slice(0, visibleCount);
  const hasMore = items.length > visibleCount;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-ink/80">{title}</h2>
        <span className="rounded-full bg-sand px-3 py-0.5 text-xs font-bold text-gold-dark">
          {ar.sessions.totalCountLabel}: {toArabicDigits(total)}
        </span>
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-ink/60">{ar.sessions.empty}</p>
      ) : (
        <div className="space-y-2">
          <ul className="divide-y divide-sand rounded-xl border border-sand bg-white">
            {visibleItems}
          </ul>
          {hasMore && (
            <button
              type="button"
              onClick={() => setVisibleCount((c) => c + 10)}
              className="btn-secondary w-full py-2 text-xs font-bold"
            >
              {ar.sessions.showTenMore} ({toArabicDigits(Math.min(10, items.length - visibleCount))})
            </button>
          )}
        </div>
      )}
    </section>
  );
}
