'use client';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { QuickMushafRecorder, type QuickContactOption } from './quick-mushaf-recorder';
import { Sheet } from '@/components/sheet';
import { all, type Filter } from '@/lib/mushaf/reading';
import { createClient } from '@/lib/supabase/client';
import ar from '@/messages/ar.json';
const f = ar.flow;
export function ReaderDock({
  owner,
  contacts,
  reviewers = [],
  children,
}: {
  children?: React.ReactNode;
  owner?: string;
  contacts: QuickContactOption[];
  reviewers?: QuickContactOption[];
}) {
  const path = usePathname();
  const page = Number(path.match(/^\/mushaf\/(\d+)$/)?.[1]);
  const [options,setOptions]=useState(false);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<Filter | null>(null);
  const [filter, setFilter] = useState(all);
  const [correcting, setCorrecting] = useState(false);

  const [busy, setBusy] = useState(false);
  const key = 'ghars:filter:' + (owner??'guest');
  useEffect(()=>{
    const show=()=>{setSearch('');setDraft(filter);setOptions(false)};
    window.addEventListener('ghars:filters',show);
    return ()=>window.removeEventListener('ghars:filters',show);
  },[filter]);
  useEffect(() => {
    if (page)
      document.cookie =
        'ghars-page-' + (owner ?? 'guest') + '=' + page + '; Path=/; Max-Age=31536000; SameSite=Lax';
    if (page && owner) {
      const db = createClient();
      const timer = setTimeout(() => {
        void db
          .from('reading_positions')
          .upsert({ owner_id: owner, page })
          .then(() => undefined);
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [page, owner]);
  useEffect(() => {
    setCorrecting(false);
    setSearch('');
    let saved: Filter = all;
    try {
      saved = JSON.parse(sessionStorage.getItem(key) || 'null') || all;
    } catch {}
    setFilter(saved);
    const url = new URL(window.location.href);
    if (page && url.searchParams.get('settings') === '1') {
      setDraft(saved);
      url.searchParams.delete('settings');
      window.history.replaceState(null, '', url);
    } else {
      setDraft(null);
    }
  }, [page, key]);
  function apply(next: Filter) {
    sessionStorage.setItem(key, JSON.stringify(next));
    setFilter(next);
    setDraft(null);
    window.dispatchEvent(new Event('ghars:filter'));
  }
  if (!page || (!options && !busy && !draft && !correcting)) return null;
  return <>
    {(options || busy) && owner && <div className="reader-dock reader-options text-sm font-bold" data-busy={busy}>
      <div className="contents">
        <QuickMushafRecorder currentPage={page} owner={owner} contacts={contacts} onBusy={setBusy} />
      </div>
      {owner && !busy && <button aria-label={ar.mushaf.close} onClick={()=>setOptions(false)}>×</button>}
      {owner && !busy && (
        <button onClick={() => setCorrecting(true)}>{f.live}</button>
      )}
    </div>}
      {correcting && (
        <Sheet title={f.live} onClose={() => setCorrecting(false)}>
          {children}
        </Sheet>
      )}
      {draft && (
        <Sheet title={f.filter} onClose={() => setDraft(null)}>
          <div className="flex gap-2">
            {[1,7].map(days => <button key={days} className="btn-secondary flex-1" onClick={() => {
              const date = new Date();
              const to = date.toLocaleDateString('sv-SE');
              date.setDate(date.getDate() - days + 1);
              setDraft({...draft, from:date.toLocaleDateString('sv-SE'),to});
            }}>{days === 1 ? f.today : f.week}</button>)}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(['from', 'to'] as const).map((k) => (
              <label className="min-w-0" key={k}>
                {k === 'from' ? f.fromDate : f.toDate}
                <input
                  className="field-input min-w-0"
                  type="date"
                  value={draft[k]}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          {draft.to && draft.from > draft.to && <p role="alert">{f.dates}</p>}
          {contacts.length + reviewers.length > 4 && <input className="field-input" type="search"
            aria-label={f.filterTeacher} placeholder={f.filterTeacher} value={search} onChange={e=>setSearch(e.target.value)}/>}
          {owner && <div className="max-h-[25dvh] space-y-2 overflow-y-auto">
            {[{ personId: owner!, name: f.me }, ...contacts, ...reviewers].filter(c=>c.name.includes(search.trim())).map((c) => (
              <label className="flex items-center gap-3 py-2" key={c.personId}>
                <input
                  type="checkbox"
                  checked={draft.people.includes(c.personId)}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      people: e.target.checked
                        ? [...draft.people, c.personId]
                        : draft.people.filter((id) => id !== c.personId),
                    })
                  }
                />
                {c.name}
              </label>
            ))}
          </div>}
          <button
            className="btn-primary w-full"
            disabled={!!draft.to && draft.from > draft.to}
            onClick={() => apply(draft)}
          >
            {f.apply}
          </button>
          <button className="btn-secondary w-full" onClick={() => apply(all)}>
            {f.all}
          </button>
          <button className="btn-secondary w-full" onClick={()=>{
            setDraft(null);
            if(owner)setOptions(true);
            else window.dispatchEvent(new Event('ghars:open-drawer'));
          }}>{owner ? ar.mushaf.recordingTools : ar.mushaf.guestSend}</button>
        </Sheet>
      )}
    </>;
}
