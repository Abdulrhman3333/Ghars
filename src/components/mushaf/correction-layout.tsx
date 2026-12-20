'use client';

import { createContext, useContext } from 'react';
import { useSelectedLayoutSegment } from 'next/navigation';

const SessionReader = createContext<{ partner: string } | null>(null);
export const useSessionReader = () => useContext(SessionReader);

export function CorrectionLayout({ partner, header, action, children }: {
  partner: string;
  header: React.ReactNode;
  action: React.ReactNode;
  children: React.ReactNode;
}) {
  const segment = useSelectedLayoutSegment();
  const compact = segment !== 'review';
  return (
    <SessionReader.Provider value={compact ? { partner } : null}>
      {!compact && header}
      {action}
      {children}
    </SessionReader.Provider>
  );
}
