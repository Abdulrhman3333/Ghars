'use client';
import {useEffect,useState,useRef,useCallback} from 'react';
import Link from 'next/link';
import {Counters,refreshMail,useActivity} from '@/components/session-counts';
import {createClient} from '@/lib/supabase/client';
import {startTeacherReview} from '@/lib/actions/sessions';
import {draftStore} from '@/lib/mushaf/recordings';
import {draftKey} from '@/lib/mushaf/session-range';
import {getFlags,flagKey} from '@/lib/mushaf/reading';
import {clearSessionMarkChanges,localWordClip} from '@/lib/mushaf/local-marks';
import {keepVoice} from '@/lib/mushaf/voice';
import {formatArabicDate,formatArabicTime12,toArabicDigits,toAsciiDigits} from '@/lib/utils';
import ar from '@/messages/ar.json';

const t=ar.inbox;
const labels={...ar.sessions.states,pending:t.pending,approved:t.approved,
  annotated_returned:t.annotated_returned,escalated:t.escalated};
const tabs=['received','sent','drafts'] as const;
type Tab=typeof tabs[number];
type Entry={entry_id:string;session_id:string;box:Tab|'queue';alias:string|null;code:string|null;
  title:string|null;range_start:string|null;range_end:string|null;stamp:string;page:number;
  needs_action:boolean;unread:boolean;mine:boolean;peer:boolean;private_saved:boolean;status:keyof typeof labels};
const batch=20;

export function Inbox({owner,partner,queue,initial='received',names}:{
  owner:string;partner?:string;queue:boolean;initial?:Tab;names:Record<number,string>;
}){
  const [tab,setTab]=useState(initial);
  const [publicOnly,setPublic]=useState(false);
  const [search,setSearch]=useState('');
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState('');
  const [local,setLocal]=useState<number>();
  useEffect(()=>{
    const timer=setTimeout(()=>setQuery(toAsciiDigits(search.trim())),250);
    return ()=>clearTimeout(timer);
  },[search]);
  useEffect(()=>{
    if(tab==='drafts'&&!partner)void draftStore(owner).then(d=>setLocal(d?.pages[0])).catch(()=>{});
  },[tab,owner,partner]);
  const box=publicOnly?'queue':tab;
  return <section className="space-y-3">
    <nav className="grid grid-cols-3 gap-1 rounded-xl bg-sand p-1 text-sm font-bold">
      {tabs.map(key=><button key={key} aria-pressed={tab===key}
        className="min-h-11 rounded-lg aria-pressed:bg-white aria-pressed:text-emerald-900 aria-pressed:shadow-sm"
        onClick={()=>{setTab(key);setFilter('');setPublic(false);
          const url=new URL(location.href);url.searchParams.set('box',key);url.searchParams.delete('sent');
          window.history.replaceState(null,'',url);
        }}>{t[key]}<Counters box={key} partner={partner}/></button>)}
    </nav>
    <div className="flex gap-2">
      <input className="field-input min-w-0 flex-1" aria-label={t.search} type="search" placeholder={t.search}
        value={search} onChange={e=>setSearch(e.target.value)}/>
      {box!=='drafts'&&box!=='queue'&&<select className="field-input !w-1/3" aria-label={t.status}
        value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="">{t.all}</option>
        {box==='received'&&<option value="action">{t.action}</option>}
        <option value="unread">{t.unread}</option>
        {Object.entries(labels).filter(([key])=>key!=='draft').map(([key,value])=>
          <option key={key} value={key}>{value}</option>)}
      </select>}
    </div>
    {queue&&tab==='received'&&!partner&&<label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={publicOnly} onChange={e=>{setFilter('');setPublic(e.target.checked)}}/>{t.queue}
    </label>}
    {tab==='drafts'&&local&&!partner&&!query&&<Link className="menu-item" href={'/mushaf/'+local}>{t.draftLocal}</Link>}
    <Feed key={JSON.stringify([box,partner,query,filter])} owner={owner} partner={partner} names={names}
      box={box} query={query} filter={filter} hasLocal={!!local&&tab==='drafts'&&!partner&&!query}/>
  </section>;
}

function Feed({box,partner,query,filter,owner,names,hasLocal}:{box:Entry['box'];partner?:string;
  query:string;filter:string;owner:string;names:Record<number,string>;hasLocal:boolean}){
  const [rows,setRows]=useState<Entry[]>([]);
  const [more,setMore]=useState(false);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState(false);
  const [busy,setBusy]=useState(false);
  const [updated,setUpdated]=useState(false);
  const sentinel=useRef<HTMLButtonElement>(null);
  const cursor=useRef<Entry|undefined>(undefined);
  const sequence=useRef(0);
  const activity=useActivity();
  const load=useCallback(async(mode:'first'|'more'|'check')=>{
    const request=++sequence.current;
    const last=mode==='more'?cursor.current:undefined;
    if(mode!=='check'){setLoading(true);setError(false)}
    try{
      const {data,error}=await createClient().rpc('mail_page',{p_box:box,p_partner:partner??null,
        p_query:query,p_filter:filter,p_before:last?.stamp??null,p_entry:last?.entry_id??null});
      if(request!==sequence.current)return;
      if(error||!data)throw error;
      const page=(data as Entry[]).slice(0,batch);
      setRows(current=>last?[...new Map([...current,...page].map(e=>[e.entry_id,e])).values()]:page);
      cursor.current=page.at(-1);
      setMore(data.length>batch);setUpdated(false);setError(false);
    }catch{if(request===sequence.current)setError(true)}
    finally{if(request===sequence.current)setLoading(false)}
  },[box,partner,query,filter]);
  useEffect(()=>{void load('first');return ()=>{sequence.current++}},[load]);
  const signature=JSON.stringify(activity?.slice().sort((a,b)=>a.partner_id.localeCompare(b.partner_id)));
  const previous=useRef(signature);
  useEffect(()=>{
    if(previous.current===signature||loading)return;
    const first=previous.current==='null';
    previous.current=signature;
    if(first)return;
    if(rows.length>batch)setUpdated(true);
    else void load('check');
  },[signature,loading,rows.length,load]);
  useEffect(()=>{
    if(box!=='queue')return;
    const timer=setInterval(()=>{
      if(!document.hidden&&!loading){
        if(rows.length>batch)setUpdated(true);
        else void load('check');
      }
    },30000);
    return ()=>clearInterval(timer);
  },[box,loading,rows.length,load]);
  useEffect(()=>{
    if(!more||loading||error||!sentinel.current||!('IntersectionObserver' in window))return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(e=>e.isIntersecting)){observer.disconnect();void load('more')}
    },{rootMargin:'120px'});
    observer.observe(sentinel.current);
    return ()=>observer.disconnect();
  },[more,loading,error,load,rows.length]);

  async function act(row:Entry,accept?:boolean){
    if(busy)return;
    const id=row.session_id;
    if(accept===undefined&&!confirm(ar.flow.draftConfirm))return;
    setBusy(true);
    try{
      const db=createClient();
      if(accept!==undefined){
        const result=await db.rpc('respond_to_session',{p_session_id:id,p_accept:accept});
        if(result.error)throw result.error;
      }else{
        const result=await db.rpc('discard_session_draft',{p_session:id});
        if(result.error)throw result.error;
        if(result.data?.length)await db.storage.from('audio').remove(result.data);
        const key='review:'+owner+':'+id;
        await Promise.allSettled([clearSessionMarkChanges(key),keepVoice(key,null),
          draftStore('session:'+owner+':'+id,null),...getFlags(key).map(r=>localWordClip(key,r.location,null))]);
        localStorage.removeItem(flagKey(key));
        localStorage.removeItem(draftKey(owner,id));
      }
      refreshMail();await load('first');
    }catch{setError(true)}
    finally{setBusy(false)}
  }
  function verse(loc:string){
    const [chapter,n]=loc.split(':');
    return (names[+chapter]??chapter)+' '+toArabicDigits(n);
  }
  return <>
    {updated&&<button className="btn-secondary w-full" onClick={()=>load('first')}>{t.newer} · {t.refresh}</button>}
    {rows.length>0&&<ul className="divide-y divide-sand rounded-xl border border-sand bg-white">
      {rows.map(row=>{
        const id=row.session_id;
        const base='/mushaf/session/'+id;
        const reader=base+'/'+(row.page || 582);
        const pending=row.needs_action;
        const waiting=['teacher_review','awaiting_teacher_review','awaiting_reciter_approval','pending'].includes(row.status);
        const tone=pending?'bg-red-50 text-red-800':row.unread?'bg-blue-50 text-blue-800':
          waiting?'bg-amber-50 text-amber-900':row.status==='draft'||row.status==='rejected'?'bg-slate-100 text-slate-700':'bg-emerald-50 text-emerald-900';
        const label=row.private_saved?t.private:row.alias||(row.code?toArabicDigits(row.code):ar.flow.public);
        return <li key={row.entry_id} className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div className="min-w-0 flex-auto space-y-1">
            <strong className="break-words">{row.peer&&ar.sessions.peerReviewTitle+' · '}{label}</strong>
            {row.title&&<p className="break-words text-sm">{row.title}</p>}
            {row.range_start&&row.range_end&&<p className="text-sm">{verse(row.range_start)} – {verse(row.range_end)}</p>}
            <time dateTime={row.stamp} className="block text-xs text-ink/70">{formatArabicDate(row.stamp)} · {formatArabicTime12(row.stamp)}</time>
            <span className={'inline-block rounded-full px-2 py-1 text-xs font-bold '+tone}>
              {pending?t.action+' · ':row.unread?t.unread+' · ':''}{labels[row.status]}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {box==='drafts'?<>
              <Link className="btn-primary" href={reader}>{ar.sessions.continue}</Link>
              <button disabled={busy} className="text-danger" onClick={()=>act(row)}>{t.remove}</button>
            </>:row.status==='awaiting_teacher_review'&&(pending||box==='queue')?
              <form action={startTeacherReview} className="flex items-center gap-2">
                <input type="hidden" name="sessionId" value={id}/>
                <button className="btn-primary">{ar.sessions.startReview}</button>
                {box!=='queue'&&<button className="btn-secondary" name="decision" value="decline">{ar.sessions.reject}</button>}
              </form>
            :pending&&row.status==='awaiting_reciter_approval'?<>
              <Link className="btn-secondary" href={reader}>{t.open}</Link>
              <button className="btn-primary" disabled={busy} onClick={()=>act(row,true)}>{ar.sessions.accept}</button>
              <button className="text-danger" disabled={busy} onClick={()=>act(row,false)}>{ar.sessions.reject}</button>
            </>:pending?<Link className="btn-primary" href={reader}>{ar.sessions.continueReview}</Link>
            :<Link className="btn-secondary" prefetch={false} href={reader}>{t.open}</Link>}
          </div>
        </li>;
      })}
    </ul>}
    {loading?<p role="status">{t.loading}</p>:error?<div role="alert">{t.error} <button className="btn-secondary" onClick={()=>load('first')}>{ar.flow.retry}</button></div>
    :more?<button className="btn-secondary w-full" ref={sentinel} onClick={()=>load('more')}>{t.more}</button>
    :!rows.length&&!hasLocal?<p className="card text-center">{filter||query||partner?t.none:t.empty}</p>:null}
  </>;
}
