'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { DEFAULT_TOOLBARS, RECITATION_TOOLBAR, normalizeToolbarTools, type ToolbarPreset } from './correction-toolbar';

const changed = 'ghars:correction-toolbars';
const emptySnapshot = () => '';

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener('storage', listener);
  };
}

function useSavedValue(key: string) {
  return useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
  }, emptySnapshot);
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    window.dispatchEvent(new Event(changed));
    return true;
  } catch {
    return false;
  }
}

function readToolbarPresets(raw: string): ToolbarPreset[] {
  try {
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved)) return [];
    const presets = new Map<string, ToolbarPreset>();
    for (const entry of saved) {
      if (typeof entry?.id !== 'string' || !entry.id.startsWith('custom:') ||
          typeof entry.name !== 'string' || !Array.isArray(entry.tools)) continue;
      const name = entry.name.trim().slice(0, 60);
      const tools = normalizeToolbarTools(entry.tools);
      if (name && tools.length) presets.set(entry.id, { id: entry.id, name, tools });
    }
    return [...presets.values()];
  } catch {
    return [];
  }
}

export function useCorrectionToolbars(owner: string, sessionId?: string) {
  const key = 'ghars:toolbars:' + owner;
  const defaultKey = key + ':default';
  const sessionKey = sessionId ? key + ':session:' + sessionId : '';
  const rawPresets = useSavedValue(key);
  const savedDefault = useSavedValue(defaultKey);
  const savedSession = useSavedValue(sessionKey);
  const custom = useMemo(() => readToolbarPresets(rawPresets), [rawPresets]);
  const presets = useMemo(() => [...DEFAULT_TOOLBARS, ...custom], [custom]);
  const defaultPreset = presets.find(preset => preset.id === savedDefault) ?? RECITATION_TOOLBAR;
  const active = presets.find(preset => preset.id === savedSession) ?? defaultPreset;

  return {
    presets, active, defaultPreset,
    savePresets: (next: ToolbarPreset[]) => save(key, JSON.stringify(next)),
    selectDefault: (id: string) => save(defaultKey, id),
    select: (id: string) => !!sessionKey && save(sessionKey, id),
  };
}
