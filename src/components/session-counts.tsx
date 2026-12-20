'use client';
import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import {createClient} from '@/lib/supabase/client';
import {toArabicDigits} from '@/lib/utils';
import ar from '@/messages/ar.json';

type Counts={partner_id:string;pending:number;unread:number;received_unread:number;sent_unread:number};
const Context=createContext<Counts[]|null>(null);
export const useActivity=()=>useContext(Context);
export function refreshMail(){window.dispatchEvent(new Event('ghars:mail'))}

export function SessionCounts({owner,children}:{owner?:string;children:ReactNode}){
  const [rows,setRows]=useState<Counts[]|null>(null);
  useEffect(()=>{
    if(!owner)return;
    let active = true;
    let loading = false;
    let invalidated = false;
    let lastStarted = 0;
    const db = createClient();

    async function load(force = false) {
      if (!active || document.hidden) return;
      if (loading) {
        invalidated ||= force;
        return;
      }
      if (!force && Date.now() - lastStarted < 10_000) return;

      loading = true;
      invalidated = false;
      lastStarted = Date.now();
      try {
        const { data, error } = await db.from('partner_activity')
          .select('partner_id,pending,unread,received_unread,sent_unread');
        if (active && !error && data) setRows(data);
      } finally {
        loading = false;
        if (invalidated) void load(true);
      }
    }
    const refresh = () => void load();
    const afterChange = () => void load(true);
    void load();
    const timer=setInterval(refresh,30000);
    window.addEventListener('ghars:mail', afterChange);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return ()=>{
      active = false;
      clearInterval(timer);
      window.removeEventListener('ghars:mail', afterChange);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  },[owner]);
  return <Context.Provider value={rows}>{children}</Context.Provider>;
}

export function Counters({partner,box}:{partner?:string;box?:'received'|'sent'|'drafts'}){
  const rows=useActivity()?.filter(r=>!partner||r.partner_id===partner)??[];
  const actions=box&&box!=='received'?0:rows.reduce((n,r)=>n+Number(r.pending),0);
  const unread=box==='drafts'?0:rows.reduce((n,r)=>n+Number(box==='sent'?r.sent_unread:box==='received'?r.received_unread:r.unread),0);
  return <>
    {actions>0&&<span className="mail-count bg-red-700" aria-label={ar.inbox.action+' '+actions}>{toArabicDigits(actions)}</span>}
    {unread>0&&<span className="mail-count bg-blue-700" aria-label={ar.inbox.unread+' '+unread}>{toArabicDigits(unread)}</span>}
  </>;
}

export function SeenResult({session,until}:{session:string;until?:string|null}){
  useEffect(()=>{
    if(!until)return;
    let done=false;
    async function mark(){
      if(document.hidden||done)return;
      const {error}=await createClient().rpc('read_session_result',{p_session:session,p_until:until});
      if(!error){done=true;refreshMail()}
    }
    void mark();
    document.addEventListener('visibilitychange',mark);
    window.addEventListener('online',mark);
    return ()=>{
      document.removeEventListener('visibilitychange',mark);
      window.removeEventListener('online',mark);
    };
  },[session,until]);
  return null;
}
