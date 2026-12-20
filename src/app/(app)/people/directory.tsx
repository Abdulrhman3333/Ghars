'use client';

import { useRef, useState, useTransition } from 'react';
import {useActivity} from '@/components/session-counts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Sheet } from '@/components/sheet';
import { createClient } from '@/lib/supabase/client';
import { toArabicDigits, toAsciiDigits } from '@/lib/utils';
import { userCodeSchema } from '@/lib/validation/auth';
import ar from '@/messages/ar.json';

const t = ar.people;
const flows = ['teacher_marks', 'reciter_review'] as const;
type Flow = typeof flows[number];
const independentPermissions = ['escalate', 'auto'] as const;
export type Person = {
  id: string; name: string; code: string; pinned: boolean;
  unsaved?:boolean; grantId?:string; awaiting?:boolean;
  invitation?:{id:string;pending:boolean;errors:boolean;sessions:boolean;audio:boolean;escalate:boolean};
  pending: number; last: string; watch: boolean; shared: boolean;
} & Record<'errors' | 'sessions' | 'audio' | typeof independentPermissions[number], boolean>;
type Panel = 'add' | 'menu' | 'edit' | 'choose' | 'draft' | 'remove';

export function Directory({ people, owner }: { people: Person[]; owner: string }) {
  const router = useRouter();
  const [query,setQuery] = useState('');
  const [panel,setPanel] = useState<Panel | null>(null);
  const [person,setPerson] = useState<Person>();
  const [shareChoice, setShareChoice] = useState<boolean>();
  const [draft,setDraft] = useState<{ url: string; flow: Flow }>();
  const [error,setError] = useState('');
  const [busy,transition] = useTransition();
  const lock = useRef(false);
  const token = useRef('');
  const search = toAsciiDigits(query.trim());
  const activity=useActivity();
  const currentSharing = [!!person?.errors, !!person?.sessions, !!person?.audio] as const;
  const hasSharing = currentSharing.some(Boolean);
  const hasFullSharing = currentSharing.every(Boolean);
  const addingContact = !person || !!person.unsaved;
  const partialSharing = shareChoice === undefined && hasSharing && !hasFullSharing;
  const shareChecked = shareChoice ?? (hasFullSharing || (addingContact && !hasSharing));
  const byId=new Map(activity?.map(row=>[row.partner_id,row]));
  const rows = people.map(p=>{
    const counts=byId.get(p.id);
    return {...p,pending:activity?Number(counts?.pending??0):p.pending,
      unread:Number(counts?.unread??0),sentUnread:Number(counts?.sent_unread??0)};
  }).filter(p => toAsciiDigits(p.name).includes(search) || p.code.includes(search));
  function show(next: Panel | null, selected?: Person, sharing?: boolean) {
    setError('');
    setPanel(next);
    setPerson(selected);
    setShareChoice(sharing);
  }
  function run(work: () => Promise<void>) {
    if (busy || lock.current) return;
    lock.current = true;
    setError('');
    transition(async () => {
      try { await work(); }
      catch { setError(ar.common.unexpected); }
      finally { lock.current = false; }
    });
  }
  function refresh() {
    show(null);
    router.refresh();
  }
  function start(p: Person, flow: Flow, fresh = false) {
    run(async () => {
      if (!fresh) token.current = crypto.randomUUID();
      const { data, error } = await createClient().rpc('open_contact_session', {
        p_person:p.id, p_flow:flow, p_request:token.current, p_new:fresh,
      }).single<{sid:string;first_page:number;resume:boolean}>();
      if (error || !data) throw error;
      const url = '/mushaf/session/' + data.sid + '/' + data.first_page;
      if (data.resume) {
        setDraft({ url, flow });
        show('draft', p);
      } else router.push(url);
    });
  }
  function save(form: FormData) {
    const code = userCodeSchema.safeParse(form.get('code'));
    if (!code.success) return setError(ar.profile.autoAccept.invalidCode);
    const name = String(form.get('name')).trim();
    if (name.length < 2) return setError(ar.profile.contacts.nameInvalid);
    const [shareErrors, shareSessions, shareAudio] = partialSharing
      ? currentSharing : [shareChecked, shareChecked, shareChecked];
    run(async () => {
      const { error } = await createClient().rpc('save_contact',{
        p_code:code.data, p_name:name, p_edit:!!person && !person.unsaved, p_flow:null,
        p_errors:shareErrors, p_history:shareSessions, p_audio:shareAudio,
        p_escalate:form.has('escalate'), p_auto:form.has('auto'),
      });
      if (error) {
        setError(error.code === '23505' ? t.duplicate : error.message === 'self_contact'
          ? ar.profile.contacts.selfError : error.message === 'unknown_contact'
          ? ar.profile.contacts.notFound : ar.common.unexpected);
        return;
      }
      setQuery('');
      refresh();
    });
  }
  function respond(p:Person, action:'accept'|'leave'|'revoke'|'auto') {
    run(async () => {
      const db=createClient();
      const result = action==='accept'
        ? await db.rpc('accept_viewer_invite',{p_id:p.invitation!.id})
        : action==='auto'
          ? await db.from('auto_accept_list').delete().eq('reciter_id',owner).eq('listener_id',p.id)
          : await db.from('viewer_list').delete()
            .eq('id',action==='leave'?p.invitation!.id:p.grantId!)
            .eq(action==='leave'?'viewer_id':'owner_id',owner);
      if(result.error) throw result.error;
      refresh();
    });
  }
  function change(p: Person, remove=false) {
    run(async () => {
      const table = createClient().from('person_aliases');
      const action = remove ? table.delete() : table.update({pinned:!p.pinned});
      const {error} = await action.eq('owner_id',owner).eq('person_id',p.id).select('id').single();
      if (error) throw error;
      refresh();
    });
  }
  const message = error && <p role="alert" className="text-sm text-danger">{error}</p>;
  return <>
    <header className="flex items-center justify-between gap-2">
      <h1 className="text-xl font-bold text-gold-dark">{ar.nav.people}</h1>
      <button className="btn-primary" onClick={()=>show('add')}>＋ {t.add}</button>
    </header>
    <input type="search" className="field-input" placeholder={t.search} aria-label={t.search}
      value={query} onChange={e=>setQuery(e.target.value)}/>
    {!panel && message}
    <ol className="divide-y divide-sand rounded-xl border border-sand bg-white">
      {!rows.length && <li className="p-4 text-sm">{people.length ? t.empty : ar.profile.contacts.empty}</li>}
      {rows.map((p,i)=><li key={p.id} className="flex h-13 items-center gap-1 px-2 text-sm sm:gap-3">
        <span className="text-xs text-ink/60">{toArabicDigits(i+1)}</span>
        <button className="min-w-0 flex-1 truncate py-3 text-start font-bold" onClick={()=>show('menu',p)}>
          {p.pinned && <span className="text-amber-brand">★ </span>}{p.name}
        </button>
        {p.pending>0 && <Link href={'/sessions?person='+p.id} aria-label={t.pending+' '+p.pending}
          className="rounded-full bg-red-700 px-2 text-xs font-bold leading-6 text-white">{toArabicDigits(p.pending)}</Link>}
        {p.unread>0&&<Link className="mail-count bg-blue-700" aria-label={ar.inbox.unread+' '+p.unread}
          href={'/sessions?person='+p.id+'&box='+(p.sentUnread?'sent':'received')}>{toArabicDigits(p.unread)}</Link>}
        {p.invitation?.pending && <button className="rounded-lg bg-amber-50 px-2 py-1 text-xs font-bold text-amber-900"
          onClick={()=>show('menu',p)}>{t.incoming}</button>}
        {!p.unsaved && <button disabled={busy} className="rounded-lg bg-emerald-50 px-2 py-2 font-bold text-emerald-900"
          onClick={()=>show('choose',p)}>{t.start}</button>}
        {p.watch && p.code && <Link href={'/watch/'+p.code+'/582'} className="p-2" aria-label={t.watch+' '+p.name}>
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"/>
          </svg>
        </Link>}
        <button className="h-11 w-8 text-xl" aria-label={t.more+' '+p.name} onClick={()=>show('menu',p)}>⋮</button>
      </li>)}
    </ol>
    {panel && <Sheet key={panel} title={person ? (panel==='menu'?t.more+' · ':'')+person.name+(!person.unsaved && person.code?' · '+toArabicDigits(person.code):'') : t.add}
      onClose={()=>show(null)} locked={busy}>
      {message}
      {panel==='menu' && person && <div className="grid gap-1">
        <Link className="menu-item" href={'/sessions?person='+person.id}>{t.history}</Link>
        {person.shared && person.code && <Link className="menu-item" href={'/watch/'+person.code}>{t.shared}</Link>}
        {person.invitation && <section className="space-y-2 rounded-xl bg-amber-50 p-3">
          <h3 className="font-bold">{person.invitation.pending?t.invited:t.received}</h3>
          <ul className="list-inside list-disc text-sm">
            {(['errors','sessions','audio','escalate'] as const).map(k=>
              person.invitation?.[k] && <li key={k}>{t.incomingRights[k]}</li>)}
          </ul>
          <div className="flex items-center gap-4">
            {person.invitation.pending && <button className="btn-primary" disabled={busy}
              onClick={()=>respond(person,'accept')}>{ar.profile.viewers.accept}</button>}
            <button className="min-h-11 text-danger" disabled={busy} onClick={()=>respond(person,'leave')}>
              {person.invitation.pending?ar.profile.viewers.decline:ar.profile.viewers.leave}
            </button>
          </div>
        </section>}
        {person.awaiting && <p className="px-3 text-sm text-amber-900">{t.awaiting}</p>}
        {person.code && <button className="menu-item" onClick={()=>show('edit',person)}>{person.unsaved?t.add:t.edit}</button>}
        {person.code && !person.unsaved && !hasFullSharing &&
          <button className="menu-item" onClick={() => show('edit', person, true)}>{t.grantSharing}</button>}
        {(!person.unsaved && person.code) ? <>
          <button className="menu-item" onClick={()=>change(person)}>{person.pinned?t.unpin:t.pin}</button>
          <button className="menu-item text-danger" onClick={()=>show('remove',person)}>{t.remove}</button>
        </> : <>
          {person.grantId && <button className="menu-item text-danger" disabled={busy} onClick={()=>respond(person,'revoke')}>{t.revoke}</button>}
          {person.auto && <button className="menu-item text-danger" disabled={busy} onClick={()=>respond(person,'auto')}>{t.stopAuto}</button>}
        </>}
      </div>}
      {panel==='remove' && person && <>
        <p>{t.confirm}</p>
        <button className="btn-secondary w-full text-danger" disabled={busy} onClick={()=>change(person,true)}>{t.remove}</button>
      </>}
      {panel==='choose' && person && <>
        <h2 className="font-bold">{t.sessionWith.replace('{name}', person.name)}</h2>
        {flows.map(flow=><button key={flow} className="menu-item block w-full text-start" disabled={busy}
          onClick={()=>start(person,flow)}>
          <strong>{flow==='teacher_marks' ? t.correctRecitation : t.recordRecitation}</strong>
        </button>)}
      </>}
      {panel==='draft' && person && draft && <>
        <Link className="btn-primary w-full" href={draft.url}>{t.resume}</Link>
        <button disabled={busy} className="btn-secondary w-full" onClick={()=>start(person,draft.flow,true)}>{t.fresh}</button>
      </>}
      {(panel==='add'||panel==='edit') && <form className="space-y-3"
        onSubmit={e=>{e.preventDefault();save(new FormData(e.currentTarget))}}>
        <label className="block">{t.code}
          <input name="code" className="field-input" dir="ltr" inputMode="numeric" required maxLength={6}
            readOnly={!!person} defaultValue={person?.code}/>
        </label>
        <label className="block">{t.name}
          <input name="name" className="field-input" required minLength={2} maxLength={100} defaultValue={person?.unsaved?"":person?.name}/>
        </label>
        <fieldset><legend className="font-bold">{t.share}</legend>
          <label className="flex items-center gap-2 py-2 text-sm">
            <input type="checkbox" checked={shareChecked} disabled={!!person?.unsaved && hasSharing}
              ref={input => { if (input) input.indeterminate = partialSharing; }}
              onChange={event => setShareChoice(event.target.checked)}/>
            {t.shareHistory}
          </label>
          {partialSharing && <p className="text-xs text-ink/70">{t.partialHistory}</p>}
          {independentPermissions.map(k=><label key={k} className="flex items-center gap-2 py-2 text-sm">
            <input type="checkbox" name={k} disabled={!!person?.unsaved && person[k]} defaultChecked={person?.[k]}/>{t[k]}
          </label>)}
          <p className="text-xs text-ink/70">{t.notice}</p>
        </fieldset>
        <button disabled={busy} className="btn-primary w-full">{t.save}</button>
      </form>}
    </Sheet>}
  </>;
}
