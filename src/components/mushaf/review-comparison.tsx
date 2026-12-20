'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {createClient} from '@/lib/supabase/client';
import {refreshMail} from '@/components/session-counts';
import {toArabicDigits} from '@/lib/utils';
import ar from '@/messages/ar.json';

const t=ar.peers;
type Item={id:string;location:string;word:string;description:string;adopted:boolean;audio?:string};
export type ReviewColumn={
  id:string;name:string;notes:string|null;status:keyof Pick<typeof ar.inbox,'approved'|'pending'|'annotated_returned'|'escalated'>;
  items:Item[];
};

function Column({review,allowed}:{review:ReviewColumn;allowed:boolean}){
  const router=useRouter();
  const [selected,setSelected]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const pending=review.status==='pending';
  const editable=allowed&&!pending&&review.status!=='escalated';
  async function adopt(){
    const items=review.items.filter(r=>selected.includes(r.id)&&!r.adopted);
    if(!items.length||busy)return;
    setBusy(true);setMessage('');
    try{
      const {error}=await createClient().rpc('adopt_review_items',{
        p_review:review.id,p_marks:items.filter(r=>r.audio===undefined).map(r=>r.id),
        p_voices:items.filter(r=>!!r.audio).map(r=>r.id),
      });
      if(error)throw error;
      setSelected([]);setMessage(t.done);refreshMail();router.refresh();
    }catch{setMessage(ar.common.unexpected)}
    finally{setBusy(false)}
  }
  return <section className="min-w-0 space-y-3 rounded-xl border border-sand p-3">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <strong>{review.name}</strong>
      <span className={pending?'text-amber-800':'text-emerald-800'}>{ar.inbox[review.status]}</span>
    </header>
    {review.notes&&<p className="whitespace-pre-wrap break-words text-sm">{review.notes}</p>}
    {!pending&&!review.items.length&&<p className="text-sm">{t.none}</p>}
    {review.items.map(item=><div key={item.id} className="border-t border-sand pt-2">
      <label className="flex items-start gap-2 text-sm">
        {editable&&!item.adopted&&item.audio!==''&&<input type="checkbox" disabled={busy}
          checked={selected.includes(item.id)} onChange={e=>setSelected(e.target.checked
            ? [...selected,item.id]:selected.filter(id=>id!==item.id))}/>}
        <span className="min-w-0 break-words">
          <bdi className="font-mono text-xs">{toArabicDigits(item.location)}</bdi>
          <strong className="mx-2 font-quran text-xl">{item.word}</strong>
          {item.description}
          {item.adopted&&<span className="mx-2 text-emerald-800">✓ {t.approved}</span>}
        </span>
      </label>
      {item.audio?<audio className="mt-2 h-9 w-full" controls preload="none" src={item.audio}
        onPlay={e=>document.querySelectorAll('audio').forEach(a=>{if(a!==e.currentTarget)a.pause()})}/>
        :item.audio===''?<p className="text-danger">{t.noVoice}</p>:null}
    </div>)}
    {editable&&selected.length>0&&<button disabled={busy} className="btn-primary w-full" onClick={adopt}>
      {t.select} ({toArabicDigits(selected.length)})
    </button>}
    {message&&<p role="status" className="text-sm">{message}</p>}
  </section>;
}

export function ReviewComparison({reviews,allowed}:{reviews:ReviewColumn[];allowed:boolean}){
  const router=useRouter();
  return <section className="card space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold">{t.compare}</h2>
      <button className="btn-secondary" onClick={()=>router.refresh()}>{t.refresh}</button>
    </div>
    <p className="text-sm">{allowed?t.private:t.closed}</p>
    <div className="grid items-start gap-3 md:grid-cols-2">
      {reviews.map(r=><Column key={r.id} review={r} allowed={allowed}/>)}
    </div>
  </section>;
}
