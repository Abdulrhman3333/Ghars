'use client';

import { useEffect, useMemo, useState } from 'react';
import { CorrectionToolbar, CorrectionToolOptions } from '@/components/mushaf/correction-toolbar';
import { loadAppearancePrefs } from '@/lib/mushaf/appearance';
import {
  MAX_TOOLBAR_TOOLS, RECITATION_TOOLBAR, correctionTools,
  type ToolbarPreset, type ToolbarToolCode,
} from '@/lib/mushaf/correction-toolbar';
import { useCorrectionToolbars } from '@/lib/mushaf/correction-toolbar-storage';
import type { ErrorSubtype, ErrorType } from '@/lib/mushaf/load';
import ar from '@/messages/ar.json';

const text = ar.profile.toolbars;

export function ToolbarCustomization({ owner, types, subtypes }: {
  owner: string; types: ErrorType[]; subtypes: ErrorSubtype[];
}) {
  const { presets, defaultPreset, savePresets, selectDefault } = useCorrectionToolbars(owner);
  const [draft, setDraft] = useState<ToolbarPreset>(RECITATION_TOOLBAR);
  const [selectedId, setSelectedId] = useState(RECITATION_TOOLBAR.id);
  const [showOverflow, setShowOverflow] = useState(false);
  const [showRecorder, setShowRecorder] = useState(true);
  const [activeCode, setActiveCode] = useState<ToolbarToolCode>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const options = useMemo(() => correctionTools(types, subtypes), [types, subtypes]);
  const custom = presets.filter(preset => preset.id.startsWith('custom:'));
  const byCode = new Map(options.map(tool => [tool.code, tool]));
  const ordered = draft.tools.flatMap(code => {
    const tool = byCode.get(code);
    return tool ? [tool] : [];
  });
  const available = options.filter(tool => !draft.tools.includes(tool.code));
  const canSave = !!draft.name.trim() && ordered.length > 0;

  useEffect(() => {
    const refresh = () => setShowRecorder(loadAppearancePrefs(types).showPttButton);
    refresh();
    window.addEventListener('ghars:appearance-changed', refresh);
    return () => window.removeEventListener('ghars:appearance-changed', refresh);
  }, [types]);

  function edit(preset: ToolbarPreset) {
    setDraft(preset);
    setSelectedId(preset.id);
    setActiveCode(undefined);
    setNotice('');
    setError('');
  }

  function save() {
    if (!canSave) return;
    const id = draft.id.startsWith('custom:') ? draft.id : 'custom:' + crypto.randomUUID();
    const value = { id, name: draft.name.trim(), tools: ordered.map(tool => tool.code) };
    const next = custom.some(preset => preset.id === id)
      ? custom.map(preset => preset.id === id ? value : preset) : [...custom, value];
    if (!savePresets(next)) { setError(text.storageError); return; }
    edit(value);
    setNotice(text.saved);
  }

  function remove() {
    if (!confirm(text.confirmDelete)) return;
    if (!savePresets(custom.filter(preset => preset.id !== draft.id))) { setError(text.storageError); return; }
    edit(RECITATION_TOOLBAR);
  }

  function move(index: number, direction: -1 | 1) {
    const tools = ordered.map(tool => tool.code);
    const target = index + direction;
    if (target < 0 || target >= tools.length) return;
    [tools[index], tools[target]] = [tools[target]!, tools[index]!];
    setDraft({ ...draft, tools });
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="text-lg font-bold text-gold-dark">{text.title}</h2>
        <p className="text-sm text-ink/70">{text.hint}</p>
      </div>
      <label className="block text-sm font-bold">
        {text.defaultLabel}
        <select className="field-input mt-1" value={defaultPreset.id} onChange={event => {
          const saved = selectDefault(event.target.value);
          setNotice(saved ? text.saved : '');
          setError(saved ? '' : text.storageError);
        }}>
          {presets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-32 flex-1 text-sm font-bold">
          {text.presets}
          <select className="field-input mt-1" value={selectedId} onChange={event => {
            const preset = presets.find(item => item.id === event.target.value);
            if (preset) edit(preset);
          }}>
            {!selectedId && <option value="">{text.new}</option>}
            {presets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </select>
        </label>
        <button type="button" className="btn-secondary" onClick={() => edit({ id: '', name: '', tools: [] })}>
          {text.new}
        </button>
      </div>

      <div className="mx-auto w-full max-w-[390px] overflow-hidden rounded-xl border border-sand bg-parchment p-1">
        <p className="px-2 pt-1 text-center text-xs font-bold text-gold-dark">{text.preview}</p>
        <div className={showRecorder && ordered.length > 5 ? 'pt-12' : 'pt-2'}>
          <CorrectionToolbar preview tools={ordered}
            active={ordered.find(tool => tool.code === activeCode)}
            moreActive={available.some(tool => tool.code === activeCode)}
            onSelect={tool => setActiveCode(tool.code)} onMore={() => setShowOverflow(true)}
            recording={showRecorder && <span aria-hidden="true" className="icon-btn bg-emerald-50">
              <svg width="20" height="20" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor" fill="none">
                <rect x="9" y="2" width="6" height="13" rx="3"/>
                <path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6"/>
              </svg>
            </span>}
          />
        </div>
      </div>
      {showOverflow && <CorrectionToolOptions tools={available} close={() => setShowOverflow(false)}
        onSelect={tool => { setActiveCode(tool.code); setShowOverflow(false); }}/>}

      <label className="block text-sm font-bold">
        {text.name}
        <input className="field-input mt-1" value={draft.name} maxLength={60}
          onChange={event => setDraft({ ...draft, name: event.target.value })}/>
      </label>
      <div className="space-y-2">
        <h3 className="text-sm font-bold">{text.selected}</h3>
        <p className="text-xs text-ink/70">{text.limit}</p>
        <ol className="divide-y divide-sand rounded-xl border border-sand">
          {ordered.map((tool, index) => (
            <li key={tool.code} className="flex flex-wrap items-center gap-1 px-2 py-1">
              <span className="min-w-24 flex-1 text-sm font-bold">{tool.label}</span>
              <button type="button" className="icon-btn text-lg disabled:opacity-35"
                aria-label={text.earlier + ' · ' + tool.label} disabled={!index} onClick={() => move(index, -1)}>→</button>
              <button type="button" className="icon-btn text-lg disabled:opacity-35"
                aria-label={text.later + ' · ' + tool.label} disabled={index === ordered.length - 1} onClick={() => move(index, 1)}>←</button>
              <button type="button" className="icon-btn text-lg"
                aria-label={text.remove + ' · ' + tool.label}
                onClick={() => setDraft({ ...draft, tools: draft.tools.filter(code => code !== tool.code) })}>×</button>
            </li>
          ))}
        </ol>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-bold">{text.available}</h3>
        <div className="flex flex-wrap gap-2">
          {available.map(tool =>
            <button type="button" key={tool.code} className="btn-secondary text-sm disabled:opacity-40"
              disabled={ordered.length >= MAX_TOOLBAR_TOOLS}
              onClick={() => setDraft({ ...draft, tools: [...ordered.map(item => item.code), tool.code] })}>
              + {tool.label}
            </button>)}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={!canSave} onClick={save}>
          {draft.id && !draft.id.startsWith('custom:') ? text.copy : text.save}
        </button>
        {draft.id.startsWith('custom:') &&
          <button type="button" className="text-sm font-bold text-danger" onClick={remove}>{text.delete}</button>}
        {notice && <p role="status" className="text-sm text-success">{notice}</p>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
    </section>
  );
}
