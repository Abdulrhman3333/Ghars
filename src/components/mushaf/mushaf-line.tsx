'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { clusterize } from '@/lib/mushaf/clusters';
import type { Line, LineItem, WordItem } from '@/lib/mushaf/model';
import ar from '@/messages/ar.json';
import { OPENING_VERSE_GLYPHS } from './page-font';

const BASMALA_TEXT = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ';
// The four words of ayah 1:1 in the page 1 QCF font.
const BASMALA_GLYPHS = 'ﱁﱂﱃﱄ';

// QCF encodes a whole word as one glyph. Estimate colour boundaries from
// joined RTL text without ever substituting that text into the fitted line.
export function MarkedGlyph({ item, letters }: { item: WordItem; letters: Map<number, string> }) {
  const glyph = useRef<HTMLSpanElement>(null);
  const [edges, setEdges] = useState<number[]>([]);
  useLayoutEffect(() => {
    const probe = document.createElement('span');
    probe.style.cssText = 'position: absolute; visibility: hidden; white-space: pre; font: 64px var(--font-quran), serif';
    probe.dir = 'rtl';
    const text = document.createTextNode(item.text);
    probe.append(text);
    glyph.current!.append(probe);
    try {
      const range = document.createRange();
      range.setStart(text, 0);
      const width = probe.getBoundingClientRect().width;
      let offset = 0;
      const clusters = clusterize(item.text);
      setEdges(clusters.map((cluster, i) => {
        offset += cluster.length;
        range.setEnd(text, offset);
        return width ? 100 * range.getBoundingClientRect().width / width : 100 * (i + 1) / clusters.length;
      }));
    } finally {
      probe.remove();
    }
  }, [item.text]);

  const stops = edges.map((end, i) =>
    (letters.get(i) || 'currentColor') + ' ' + (edges[i - 1] ?? 0) + '% ' + end + '%'
  );
  return (
    <span ref={glyph} className="marked-glyph" style={{
      backgroundImage: stops.length ? 'linear-gradient(to left, ' + stops.join(', ') + ')' : undefined,
    }}>
      {item.codeV2}
    </span>
  );
}

export function MushafLine({ number, line, chapterNames, page, basmalaFont, renderItem }: {
  number: number;
  line: Line;
  chapterNames: Record<number, string>;
  page: number;
  basmalaFont: string | null;
  renderItem: (item: LineItem, index: number) => ReactNode;
}) {
  if (line.kind === 'header') {
    return (
      <div className="hrow" data-line={number}>
        <span className="hrow-name">{ar.mushaf.chapterHeading.replace('{name}', () => chapterNames[line.chapterId] ?? '')}</span>
      </div>
    );
  }
  if (line.kind === 'basmala') {
    return (
      <div className={OPENING_VERSE_GLYPHS[page] ? 'mline' : 'hrow'} data-line={number}>
        {page === 2 && basmalaFont ? (
          <span aria-label={BASMALA_TEXT} role="img" style={{ fontFamily: `'${basmalaFont}'` }}>
            {BASMALA_GLYPHS}
          </span>
        ) : (
          <span className="font-quran text-ink">{BASMALA_TEXT}</span>
        )}
      </div>
    );
  }
  return (
    <div data-line={number} className={`mline${line.flush ? ' flush' : ''}`}>
      {line.markers.map((m) => (
        <span
          key={m}
          data-fit="no"
          className={`mark mark-${m}`}
          title={ar.mushaf.markers[m]}
        >
          {m === 'sajda' ? '۩' : m === 'hizb' ? '۞' : ''}
        </span>
      ))}
      {line.items.map((item, i) => renderItem(item, i))}
    </div>
  );
}
