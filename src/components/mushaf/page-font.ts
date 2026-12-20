'use client';

import { useEffect, useState } from 'react';

const FONT_BASE = 'https://verses.quran.foundation/fonts/quran/hafs/v2/woff2';
const MAX_CACHED_FONTS = 7;
const fontFaces = new Map<number, FontFace>();

// QCF v2 verse endings are omitted from the word snapshot.
export const OPENING_VERSE_GLYPHS: Partial<Record<number, readonly string[]>> = {
  1: ['ﱅ', 'ﱊ', 'ﱍ', 'ﱑ', 'ﱖ', 'ﱚ', 'ﱤ'],
  2: ['ﱂ', 'ﱌ', 'ﱕ', 'ﱢ', 'ﱬ'],
};

export async function loadPageFont(page: number): Promise<string> {
  const family = `QCFV2 P${page}`;
  if (!fontFaces.has(page)) {
    const face = new FontFace(family, `url(${FONT_BASE}/p${page}.woff2) format('woff2')`);
    await face.load();
    document.fonts.add(face);
    fontFaces.set(page, face);
    while (fontFaces.size > MAX_CACHED_FONTS) {
      const oldest = fontFaces.keys().next().value;
      if (oldest === undefined || oldest === page) break;
      document.fonts.delete(fontFaces.get(oldest)!);
      fontFaces.delete(oldest);
    }
  }
  return family;
}

export function usePageFont(page: number) {
  const [fontFor, setFontFor] = useState<number | null>(null);
  const [basmalaFont, setBasmalaFont] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFontFor(null);
    loadPageFont(page)
      .then(() => !cancelled && setFontFor(page))
      .catch(() => !cancelled && setFontFor(null));
    if (page === 2) {
      loadPageFont(1)
        .then(family => !cancelled && setBasmalaFont(family))
        .catch(() => !cancelled && setBasmalaFont(null));
    }
    return () => { cancelled = true; };
  }, [page]);

  return { fontReady: fontFor === page, basmalaFont };
}
