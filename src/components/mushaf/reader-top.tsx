'use client';
import { useEffect, useState, useRef } from 'react';
import { useSessionReader } from './correction-layout';
import { AppTopBar } from '@/components/app-shell';
import { Sheet } from '@/components/sheet';
import ar from '@/messages/ar.json';
import index from '@/lib/mushaf/page-index.json';
import versePages from '@/lib/mushaf/verse-pages.json';
import { pageInput } from '@/lib/mushaf/reading';
import { toArabicDigits as digits } from '@/lib/utils';
const f = ar.flow;
const normalize = (s: string) =>
  s
    .replace(/[\u064b-\u065f\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .trim();

export function ReaderTop({
  page,
  names,
  go,
  scope,
  playback,
  listening,
  personal,
  sessionSettings,
}: {
  page: number;
  names: Record<number, string>;
  go: (n: number) => void;
  scope: string;
  listening?: { active: boolean; toggle: () => void };
  playback?:{playing:boolean;toggle:()=>void};
  personal?:boolean;
  sessionSettings?:boolean;
}) {
  const session = useSessionReader();
  const partner = session?.partner;
  const [tab, setTab] = useState<'page' | 'surah' | 'juz' | 'verse' | null>(null);
  const [selected,setSelected] = useState(1);
  const [previous,setPrevious] = useState<number>();
  useEffect(()=>{
    try {
      const key='ghars:last:'+scope;
      const [last,before]=JSON.parse(sessionStorage.getItem(key)??'[]');
      const back=page===last?before:last;
      setPrevious(Number.isInteger(back)&&back>0&&back<=604?back:undefined);
      sessionStorage.setItem(key,JSON.stringify([page,back]));
    } catch {}
  },[scope,page]);
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<number[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function cancel() {
    if (timer.current) clearTimeout(timer.current);
  }
  useEffect(() => cancel, []);
  function open(t: typeof tab) {
    cancel();
    if(t==='verse') setSelected(current);
    setQuery('');
    setTab(t);
  }
  function jump(n: number) {
    open(null);
    go(n);
  }
  function type(v: string) {
    cancel();
    setQuery(v);
    const result = pageInput(v);
    if (result) timer.current = setTimeout(() => jump(result.page), result.delay);
  }
  const chapter = index.chapters.findIndex((n) => n >= page);
  const current = chapter < 0 ? 114 : index.chapters[chapter] === page ? chapter + 1 : chapter;
  useEffect(() => {
    try {
      const history: number[] = JSON.parse(sessionStorage.getItem('ghars:chapters:'+scope) ?? '[]');
      const updated = [current, ...history.filter((id) => id !== current)].slice(0, 3);
      sessionStorage.setItem('ghars:chapters:'+scope, JSON.stringify(updated));
      setRecent(updated);
    } catch {}
  }, [current,scope]);
  const results = Object.entries(names).filter(([, name]) => normalize(name).includes(normalize(query)));
  return (
    <>
      <AppTopBar reader settings={personal || sessionSettings ? {
        label: personal ? ar.mushaf.settings : f.readerSettings,
        onOpen: () => window.dispatchEvent(new Event(personal ? 'ghars:filters' : 'ghars:settings')),
      } : undefined}>
        {partner && <span className="min-w-0 flex-1 truncate text-gold-dark" title={partner}>{partner}</span>}
        <button disabled={page === 1} aria-label={ar.mushaf.prev} onClick={() => go(page - 1)}>
          ❮
        </button>
        <div className={`flex min-w-0 items-center justify-center ${partner ? 'shrink-0' : 'grow'}`}>
          <button type="button" className="shrink-0 px-1" aria-label={f.jump} onClick={() => open('page')}>
            {digits(page)}
          </button>
        </div>
        <button disabled={page === 604} aria-label={ar.mushaf.next} onClick={() => go(page + 1)}>
          ❯
        </button>
        {listening && <button type="button" className="icon-btn aria-pressed:bg-emerald-100"
          aria-label={ar.listening.mode} title={ar.listening.mode} aria-pressed={listening.active} onClick={listening.toggle}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 14v-2a9 9 0 0 1 18 0v2M3 14h2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H4a1 1 0 0 1-1-1v-5Zm18 0h-2a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h1a1 1 0 0 0 1-1v-5Z" />
          </svg>
        </button>}
        {playback && <button type="button" className="grid shrink-0 place-items-center text-emerald-800"
          aria-label={playback.playing ? f.pause : f.play} title={playback.playing ? f.pause : f.play}
          onClick={playback.toggle}>
          <span className="grid h-8 w-8 place-items-center rounded-full bg-emerald-50">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d={playback.playing ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M7 4v16l13-8z'}/>
            </svg>
          </span>
        </button>}
      </AppTopBar>
      {tab && (
        <Sheet title={f.jump} onClose={() => open(null)}>
          <div className="flex gap-1">
            {(['surah', 'page', 'juz','verse'] as const).map((t) => (
              <button
                key={t}
                className={'flex-1 !px-1 !text-xs ' + (tab === t ? 'btn-primary' : 'btn-secondary')}
                onClick={() => open(t)}
              >
                {f[t]}
              </button>
            ))}
          </div>
          {previous && <button className="text-sm font-bold text-amber-brand" onClick={()=>jump(previous)}>
            {f.lastPosition} · {digits(previous)}
          </button>}
          {tab==='verse' ? <form className="grid gap-3" onSubmit={e=>{
            e.preventDefault();
            const verse=Number(new FormData(e.currentTarget).get('verse'));
            jump(versePages[selected-1][verse-1]);
          }}>
            <select aria-label={f.surah} className="field-input" value={selected} onChange={e=>setSelected(+e.target.value)}>
              {Object.entries(names).map(([id,name])=><option value={id} key={id}>{name}</option>)}
            </select>
            <select key={selected} aria-label={f.verse} className="field-input" name="verse">
              {versePages[selected-1].map((_,i)=><option key={i} value={i+1}>{f.verse} {digits(i+1)}</option>)}
            </select>
            <button className="btn-primary">{f.go}</button>
          </form> : tab === 'page' ? (
            <>
              <input
                autoFocus
                key="page"
                className="field-input"
                placeholder={f.page}
                inputMode="numeric"
                value={query}
                onChange={(e) => type(e.target.value)}
              />
              {query && !pageInput(query) && <p role="alert">{f.invalid}</p>}
            </>
          ) : (
            <>
              {tab === 'surah' && (
                <input
                  key="surah"
                  className="field-input"
                  placeholder={f.search}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
              {tab === 'surah' && !query && recent.length > 1 && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{f.recent}</span>
                  {recent.map((id) => (
                    <button className="btn-secondary" key={id} onClick={() => jump(index.chapters[id - 1])}>
                      {names[id]}
                    </button>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                {tab === 'surah'
                  ? results.map(([id, name]) => (
                      <button className="menu-item" key={id} onClick={() => jump(index.chapters[+id - 1])}>
                        {name} · {digits(index.chapters[+id - 1])}
                      </button>
                    ))
                  : index.parts.map((p, i) => (
                      <button className="menu-item" key={p} onClick={() => jump(p)}>
                        {f.juz} {digits(i + 1)}
                      </button>
                    ))}
                {tab === 'surah' && !results.length && f.noMatch}
              </div>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}
