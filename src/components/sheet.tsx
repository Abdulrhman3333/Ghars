'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import ar from '@/messages/ar.json';

export function Sheet({
  title,
  children,
  onClose,
  locked = false,
  full = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  locked?: boolean;
  full?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  function dismiss() {
    if (locked) return;
    ref.current?.close();
    onClose();
  }

  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={full ? 'sheet !m-auto !h-dvh !max-h-dvh !w-full !max-w-3xl !rounded-none' : 'sheet'}
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        dismiss();
      }}
      onPointerDown={(e) => { pressedBackdrop.current = e.target === e.currentTarget; }}
      onPointerCancel={() => { pressedBackdrop.current = false; }}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.stopPropagation();
        // A tap that opened this sheet may finish with a click on its backdrop.
        const clickedBackdrop = pressedBackdrop.current && e.target === e.currentTarget;
        pressedBackdrop.current = false;
        if (clickedBackdrop) dismiss();
      }}
    >
      <div className="space-y-4 px-5 pb-6">
        <header className="sticky top-0 z-10 flex items-center justify-between bg-white pt-3 pb-2">
          <h2 className="text-lg font-bold text-gold-dark">{title}</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label={ar.mushaf.close}
            disabled={locked}
            onClick={dismiss}
          >
            ×
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
