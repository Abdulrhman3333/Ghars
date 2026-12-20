'use client';
import { useEffect, useState } from 'react';
export function FormMessage({ error, success }: { error?: string; success?: string }) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    setVisible(true);
    const timeout = setTimeout(() => setVisible(false), error ? 7500 : 3200);
    return () => clearTimeout(timeout);
  }, [error, success]);
  if (!visible || !(error || success)) return null;
  return (
    <p className="gh-toast" role={error ? 'alert' : 'status'} onClick={() => setVisible(false)}>
      {error || success}
    </p>
  );
}
