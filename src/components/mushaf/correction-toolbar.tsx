'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import ar from '@/messages/ar.json';
import type { CorrectionTool, ToolbarPreset } from '@/lib/mushaf/correction-toolbar';
import { Sheet } from '@/components/sheet';
import './mushaf.css';

const labels = ar.profile.toolbars;

export function CorrectionToolbar({
  tools, active, onSelect, onMore, moreActive, recording, children, preview,
}: {
  tools: CorrectionTool[];
  active?: CorrectionTool;
  onSelect: (tool: CorrectionTool) => void;
  onMore: () => void;
  moreActive?: boolean;
  recording?: ReactNode;
  children?: ReactNode;
  preview?: boolean;
}) {
  return (
    <nav dir="rtl" aria-label={preview ? labels.preview : labels.title}
      className={preview ? 'correction-toolbar toolbar-preview' : 'mark-tools teacher-tools correction-toolbar'}
      data-dense={tools.length > 5 || undefined}
      style={{ '--toolbar-columns': Math.max(1, tools.length) } as CSSProperties}>
      {children}
      {tools.map(tool => (
        <button key={tool.code} type="button" data-tool={tool.code}
          title={ar.flow.wordTools} aria-pressed={tool.code === active?.code}
          className="correction-tool-button"
          onClick={() => onSelect(tool)}>
          <span className="correction-tool-color" style={{ background: tool.color }} />
          {tool.label}
        </button>
      ))}
      {recording && <div className="correction-toolbar-recorder">{recording}</div>}
      <button type="button" aria-label={labels.more} aria-haspopup="dialog"
        className="correction-toolbar-more" data-active={moreActive || undefined} onClick={onMore}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
          <circle cx="4" cy="10" r="1.6"/><circle cx="10" cy="10" r="1.6"/><circle cx="16" cy="10" r="1.6"/>
        </svg>
      </button>
    </nav>
  );
}

export function CorrectionToolOptions({ tools, onSelect, close, toolbar }: {
  tools: CorrectionTool[];
  onSelect: (tool: CorrectionTool) => void;
  close: () => void;
  toolbar?: { active: ToolbarPreset; presets: ToolbarPreset[]; select: (id: string) => boolean };
}) {
  const [storageError, setStorageError] = useState(false);
  const alternate = toolbar?.presets.length === 2
    ? toolbar.presets.find(preset => preset.id !== toolbar.active.id)
    : undefined;
  return (
    <Sheet title={labels.more} onClose={close}>
      {toolbar && (
        <div className="space-y-1 text-sm font-bold">
          {alternate ? (
            <button type="button" className="btn-secondary w-full"
              onClick={() => setStorageError(!toolbar.select(alternate.id))}>
              {labels.sessionLabel} · {toolbar.active.name}
            </button>
          ) : (
            <label className="block">
              {labels.sessionLabel}
              <select className="field-input mt-1" value={toolbar.active.id}
                onChange={event => setStorageError(!toolbar.select(event.target.value))}>
                {toolbar.presets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
              </select>
            </label>
          )}
          {storageError && <p role="alert" className="text-danger">{labels.storageError}</p>}
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {tools.map(tool => (
          <button key={tool.code} type="button"
            className="flex min-h-11 items-center gap-2 rounded-lg border border-sand px-3 py-2 text-start font-bold text-gold-dark"
            onClick={() => onSelect(tool)}>
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: tool.color }} />
            {tool.label}
          </button>
        ))}
      </div>
    </Sheet>
  );
}
