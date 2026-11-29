'use client';

import { useEffect, useState } from 'react';
import ar from '@/messages/ar.json';
import type { ErrorType } from '@/lib/mushaf/load';
import {
  getDefaultAppearancePrefs,
  loadAppearancePrefs,
  saveAppearancePrefs,
  type MushafAppearancePrefs,
} from '@/lib/mushaf/appearance';

export function AppearanceSection({ errorTypes }: { errorTypes: ErrorType[] }) {
  const [prefs, setPrefs] = useState<MushafAppearancePrefs>(() =>
    getDefaultAppearancePrefs(errorTypes),
  );
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setPrefs(loadAppearancePrefs(errorTypes));
  }, [errorTypes]);

  function applyPrefs(next: MushafAppearancePrefs) {
    setPrefs(next);
    saveAppearancePrefs(next);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  }

  function moveType(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= prefs.orderedTypeCodes.length) return;
    const nextOrder = [...prefs.orderedTypeCodes];
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(target, 0, moved!);
    applyPrefs({ ...prefs, orderedTypeCodes: nextOrder });
  }

  function toggleTypeVisibility(code: string) {
    const isHidden = prefs.hiddenTypeCodes.includes(code);
    let nextHidden: string[];
    if (isHidden) {
      nextHidden = prefs.hiddenTypeCodes.filter((c) => c !== code);
    } else {
      // Keep at least one error type visible
      const visibleCount = prefs.orderedTypeCodes.length - prefs.hiddenTypeCodes.length;
      if (visibleCount <= 1) return;
      nextHidden = [...prefs.hiddenTypeCodes, code];
    }
    applyPrefs({ ...prefs, hiddenTypeCodes: nextHidden });
  }

  function togglePtt(showPttButton: boolean) {
    applyPrefs({ ...prefs, showPttButton });
  }

  function resetToDefaults() {
    applyPrefs(getDefaultAppearancePrefs(errorTypes));
  }

  const typeByCode = new Map(errorTypes.map((t) => [t.code, t]));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-gold-dark">{ar.profile.appearance.title}</h2>
          <p className="text-sm text-ink/70">{ar.profile.appearance.hint}</p>
        </div>
        <button type="button" onClick={resetToDefaults} className="btn-secondary px-3 py-1.5 text-xs">
          {ar.profile.appearance.reset}
        </button>
      </div>

      {savedNotice && (
        <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-success">
          {ar.profile.appearance.saved}
        </p>
      )}

      <div className="space-y-2">
        <h3 className="text-sm font-bold text-ink">{ar.profile.appearance.errorTypesTitle}</h3>
        <p className="text-xs text-ink/60">{ar.profile.appearance.errorTypesHint}</p>

        <ul className="divide-y divide-sand rounded-xl border border-sand bg-white">
          {prefs.orderedTypeCodes.map((code, idx) => {
            const type = typeByCode.get(code);
            if (!type) return null;
            const isHidden = prefs.hiddenTypeCodes.includes(code);
            return (
              <li
                key={code}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className="block h-3.5 w-3.5 rounded-full"
                    style={{ background: type.color_hex }}
                  />
                  <span className={`text-sm font-bold ${isHidden ? 'text-ink/40 line-through' : 'text-ink'}`}>
                    {type.code === 'harakat_errors' ? ar.mushaf.harakat : type.name_ar}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveType(idx, -1)}
                    title={ar.profile.appearance.moveUp}
                    aria-label={ar.profile.appearance.moveUp}
                    className="btn-secondary px-2 py-1 text-xs disabled:opacity-40"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={idx === prefs.orderedTypeCodes.length - 1}
                    onClick={() => moveType(idx, 1)}
                    title={ar.profile.appearance.moveDown}
                    aria-label={ar.profile.appearance.moveDown}
                    className="btn-secondary px-2 py-1 text-xs disabled:opacity-40"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    aria-pressed={!isHidden}
                    onClick={() => toggleTypeVisibility(code)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                      !isHidden
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                        : 'border-sand bg-card text-ink/60'
                    }`}
                  >
                    {!isHidden ? ar.profile.appearance.visible : ar.profile.appearance.hidden}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-2 border-t border-sand pt-4">
        <h3 className="text-sm font-bold text-ink">{ar.profile.appearance.pttTitle}</h3>
        <p className="text-xs text-ink/60">{ar.profile.appearance.pttHint}</p>
        <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-sand bg-white px-4 py-3">
          <input
            type="checkbox"
            checked={prefs.showPttButton}
            onChange={(e) => togglePtt(e.target.checked)}
            className="h-4 w-4 accent-amber-brand"
          />
          <span className="text-sm font-bold text-ink">{ar.profile.appearance.pttShow}</span>
        </label>
      </div>
    </div>
  );
}
