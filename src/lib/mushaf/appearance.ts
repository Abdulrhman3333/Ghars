import type { ErrorType } from './load';

export type MushafAppearancePrefs = {
  /** Ordered list of error type codes for the letter and advanced error pickers */
  orderedTypeCodes: string[];
  /** Whether to show the Push-to-Talk (🎙️) button in sessions */
  showPttButton: boolean;
};

export const APPEARANCE_STORAGE_KEY = 'ghars-mushaf-appearance-v1';

export const DEFAULT_PRIORITY_CODES = ['tanbeeh', 'talqeen', 'harakat_errors', 'tajweed'];

export function getDefaultAppearancePrefs(types: ErrorType[]): MushafAppearancePrefs {
  const knownCodes = types.map((t) => t.code);
  const priorityFirst = [
    ...DEFAULT_PRIORITY_CODES.filter((c) => knownCodes.includes(c)),
    ...knownCodes.filter((c) => !DEFAULT_PRIORITY_CODES.includes(c)),
  ];
  return {
    orderedTypeCodes: priorityFirst,
    showPttButton: true,
  };
}

export function loadAppearancePrefs(types: ErrorType[]): MushafAppearancePrefs {
  const defaults = getDefaultAppearancePrefs(types);
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<MushafAppearancePrefs>;
    const knownSet = new Set(types.map((t) => t.code));

    const savedOrder = Array.isArray(parsed.orderedTypeCodes)
      ? parsed.orderedTypeCodes.filter((c): c is string => typeof c === 'string' && knownSet.has(c))
      : [];
    const missingCodes = defaults.orderedTypeCodes.filter((c) => !savedOrder.includes(c));
    const orderedTypeCodes = [...savedOrder, ...missingCodes];

    const showPttButton =
      typeof parsed.showPttButton === 'boolean' ? parsed.showPttButton : defaults.showPttButton;

    return {
      orderedTypeCodes,
      showPttButton,
    };
  } catch {
    return defaults;
  }
}

export function saveAppearancePrefs(prefs: MushafAppearancePrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent('ghars:appearance-changed', { detail: prefs }));
  } catch {
    // ignore storage quota errors
  }
}
