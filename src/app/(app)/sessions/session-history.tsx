import Link from 'next/link';
import {createClient} from '@/lib/supabase/server';
import {formatArabicDate, formatArabicTime12} from '@/lib/utils';
import ar from '@/messages/ar.json';

const tabs = ['received','sent','drafts'] as const;
type Box = typeof tabs[number];
const t = ar.inbox;

export async function SessionHistory({owner,partner,aliases,box,offset}:{
  owner:string;partner?:string;aliases:Map<string,string>;box:Box;offset:number;
}) {
  const db = await createClient();
  const start = Number.isSafeInteger(offset) && offset>0 ? offset : 0;
  const size = 20;
  const url = (key:Box, index=0) => '/sessions?box='+key+(partner?'&person='+partner:'')+(index?'&offset='+index:'');
  // Only the signed-in participant's sessions, with RLS still enforced.
  const sender = box==='received' ? 'reciter_id' : 'listener_id';
  const other = sender==='listener_id' ? 'reciter_id' : 'listener_id';
  const side = (flow:string, column:string, opposite:string) =>
    'and(session_flow.eq.'+flow+','+column+'.eq.'+owner+(partner?','+opposite+'.eq.'+partner:'')+')';
  const query = db.from('mushaf_sessions')
    .select('id,reciter_id,listener_id,state,created_at,sent_at,range_start,range_end')
    .or([side('teacher_marks',sender,other),side('reciter_review',other,sender)].join(','));
  const {data,error} = await (box==='drafts'?query.eq('state','draft'):query.neq('state','draft'))
    .order('sent_at',{ascending:false,nullsFirst:false}).order('created_at',{ascending:false})
    .order('id').range(start,start+size);
  const ids = [...new Set((data??[]).map(s=>s.reciter_id===owner?s.listener_id:s.reciter_id)
    .filter(id=>id&&!aliases.has(id)))];
  const {data:users} = ids.length ? await db.from('users').select('id,user_code').in('id',ids) : {data:[]};
  const codes = new Map(users?.map(u=>[u.id,u.user_code]));
  return <section className="space-y-4">
    <h1 className="text-2xl font-bold">{ar.sessions.title} {partner && aliases.get(partner)}</h1>
    {partner && <Link href="/sessions">{ar.people.all}</Link>}
    <nav className="grid grid-cols-3 rounded-xl bg-sand p-1 text-center font-bold">
      {tabs.map(key=><Link key={key} href={url(key)} aria-current={box===key?'page':undefined}
        className={'rounded-lg py-3 '+(box===key?'bg-white shadow-sm':'')}>{t[key]}</Link>)}
    </nav>
    {error ? <p role="alert">{ar.common.unexpected}</p> : <>
      <p className="text-sm text-ink/70">{t.legacy}</p>
      {!data.length && <p>{t.empty}</p>}
      <ol className="divide-y divide-sand">
        {data.slice(0,size).map(row=>{
          const id = row.reciter_id===owner ? row.listener_id : row.reciter_id;
          const stamp = row.sent_at ?? row.created_at;
          return <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div><strong>{aliases.get(id) ?? codes.get(id) ?? t.unknown}</strong>
              <time className="block text-sm" dateTime={stamp}>{formatArabicDate(stamp)} · {formatArabicTime12(stamp)}</time>
              {row.range_start && <bdi>{row.range_start} {row.range_end && ' – '+row.range_end}</bdi>}
            </div>
            <span>{ar.sessions.states[row.state as keyof typeof ar.sessions.states]}</span>
          </li>;
        })}
      </ol>
      {!!start && <Link className="btn-secondary" href={url(box,Math.max(0,start-size))}>{t.previous}</Link>}
      {data.length>size && <Link className="btn-secondary" href={url(box,start+size)}>{t.more}</Link>}
    </>}
  </section>;
}
