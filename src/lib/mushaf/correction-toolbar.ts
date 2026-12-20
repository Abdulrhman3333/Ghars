import ar from '@/messages/ar.json';
import type { ErrorSubtype, ErrorType } from './load';
import { errorColor, errorPalette, errorShortcutCodes, type ErrorShortcutCode } from './error-palette';

const labels = ar.profile.toolbars;
export const MAX_TOOLBAR_TOOLS = 7;

const catalog = {
  talqeen: { type: 'talqeen', label: ar.flow.talqeen },
  tanbeeh: { type: 'tanbeeh', label: ar.flow.tanbeeh },
  harakat_errors: { type: 'harakat_errors', subtype: 'vowel_form', label: ar.flow.harakat_errors },
  tajweed: { type: 'tajweed', label: ar.flow.tajweed },
  addition: { type: 'addition', label: ar.flow.addition },
} satisfies Record<string, { type: string; subtype?: string; label: string }>;

export type ToolbarToolCode = keyof typeof catalog | ErrorShortcutCode;
export type ToolbarPreset = { id: string; name: string; tools: ToolbarToolCode[] };
export type CorrectionTool = {
  code: ToolbarToolCode; label: string; color: string; typeId: number; subtypeId: number | null;
};

export const RECITATION_TOOLBAR: ToolbarPreset = {
  id: 'recitation', name: labels.recitation,
  tools: ['talqeen', 'tanbeeh', 'harakat_errors', 'tajweed', 'addition'],
};
export const DEFAULT_TOOLBARS: readonly ToolbarPreset[] = [
  RECITATION_TOOLBAR,
  { id: 'tajweed', name: labels.tajweed, tools: ['harakat_errors', 'ghunnah', 'tafkhim', 'tarqiq', 'qalqalah', 'madd', 'makhraj'] },
];

export function correctionTools(types: ErrorType[], subtypes: ErrorSubtype[]): CorrectionTool[] {
  const shortcuts = errorPalette(types, subtypes).shortcuts;
  const primary = (Object.keys(catalog) as Array<keyof typeof catalog>).flatMap(code => {
    const item: { type: string; subtype?: string; label: string } = catalog[code];
    const type = types.find(type => type.code === item.type);
    if (!type) return [];
    const subtype = item.subtype && subtypes.find(subtype =>
      subtype.error_type_id === type.id && subtype.code === item.subtype);
    return [{
      code, label: item.label, color: errorColor(type, subtype || undefined),
      typeId: type.id, subtypeId: subtype ? subtype.id : null,
    }];
  });
  return [...primary, ...shortcuts];
}

export function toolbarLayout(preset: ToolbarPreset, tools: CorrectionTool[]) {
  const byCode = new Map(tools.map(tool => [tool.code, tool]));
  const selected = preset.tools.flatMap(code => {
    const tool = byCode.get(code);
    return tool ? [tool] : [];
  });
  const visible = selected.length ? selected : tools.slice(0, 1);
  return { visible, more: tools.filter(tool => !visible.includes(tool)) };
}

export function normalizeToolbarTools(values: readonly unknown[]): ToolbarToolCode[] {
  return [...new Set(values.filter((value): value is ToolbarToolCode =>
    typeof value === 'string' && (Object.hasOwn(catalog, value) || errorShortcutCodes.includes(value))))].slice(0, MAX_TOOLBAR_TOOLS);
}
