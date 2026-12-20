import ar from '@/messages/ar.json';
import type { ErrorSubtype, ErrorType } from './load';

const labels = ar.mushaf.errorPalette;
const colors: Record<string, string> = {
  tanbeeh: '#22c55e',
  talqeen: '#f43f3f',
  harakat_errors: '#ea580c',
  tajweed: '#3b82f6',
  madd_errors: '#2563eb',
  ghunnah_errors: '#0d9488',
  makhraj_errors: '#7c3aed',
  rulings_errors: '#dc2626',
  waqf_errors: '#be123c',
  general_errors: '#475569',
  addition: '#1d4ed8',
};

export function errorColor(type: ErrorType, subtype?: ErrorSubtype) {
  if (subtype?.code === 'qalqalah' || subtype?.code === 'qalqalah_leave_weak') return '#047857';
  return colors[type.code] ?? type.color_hex;
}

const categories = [
  'tanbeeh', 'talqeen', 'harakat_errors', 'tajweed', 'madd_errors',
  'ghunnah_errors', 'makhraj_errors', 'rulings_errors', 'waqf_errors', 'general_errors',
] as const;

const shortcuts = [
  ['ghunnah', 'ghunnah_errors'],
  ['tafkhim', 'makhraj_errors', 'tafkhim_murraqaq'],
  ['tarqiq', 'makhraj_errors', 'tarqiq_mufakhham'],
  ['qalqalah', 'tajweed', 'qalqalah', 'makhraj_errors', 'qalqalah_leave_weak'],
  ['madd', 'madd_errors'],
  ['makhraj', 'makhraj_errors'],
  ['waqf', 'waqf_errors'],
  ['iqlab', 'rulings_errors', 'leave_iqlaab'],
  ['sakt', 'rulings_errors', 'leave_sakt'],
] as const;

export type ErrorChoice = { label: string; color: string; typeId: number; subtypeId: number | null };
export type ErrorShortcutCode = (typeof shortcuts)[number][0];
export const errorShortcutCodes: readonly string[] = shortcuts.map(([code]) => code);

export function errorPalette(types: ErrorType[], subtypes: ErrorSubtype[]) {
  function resolve(code: string, label: string, subtypeCode?: string, requireSubtype = true): ErrorChoice | undefined {
    const type = types.find(type => type.code === code);
    if (!type) return;
    const subtype = subtypes.find(item => item.error_type_id === type.id && item.code === subtypeCode);
    if (subtypeCode && !subtype && requireSubtype) return;
    return { label, color: errorColor(type, subtype), typeId: type.id, subtypeId: subtype?.id ?? null };
  }

  return {
    categories: categories.flatMap(code => resolve(
      code, labels[code], code === 'harakat_errors' ? 'vowel_form' : undefined, false,
    ) ?? []),
    shortcuts: shortcuts.flatMap(([key, code, subtype, fallbackCode, fallbackSubtype]) => {
      const choice = resolve(code, labels[key], subtype)
        ?? (fallbackCode ? resolve(fallbackCode, labels[key], fallbackSubtype) : undefined);
      return choice ? [{ ...choice, code: key }] : [];
    }),
  };
}
