'use client';
import {useEffect,useState} from 'react';
import {createClient} from '@/lib/supabase/client';
import {previewRecipients,reviewerCodes} from '@/lib/mushaf/reviewers';
import {toArabicDigits} from '@/lib/utils';
import ar from '@/messages/ar.json';
import type {SessionContactOption} from './send-session-button';

const t=ar.peers;
export function ReviewerPicker({contacts,id,onChange}:{
  contacts:SessionContactOption[]; id:string; onChange:(codes:string[])=>void;
}){
  const [selected,setSelected]=useState<string[]>([]);
  const [raw,setRaw]=useState('');
  const [invalid,setInvalid]=useState<string[]>([]);
  const [count,setCount]=useState(0);
  const [failed,setFailed]=useState(false);
  const [checking,setChecking]=useState(false);
  const [retry,setRetry]=useState(0);
  function reset(){
    onChange([]);setChecking(true);setFailed(false);setInvalid([]);setCount(0);
  }
  useEffect(()=>{
    const codes=reviewerCodes(selected,raw);
    if(!codes.length){setChecking(false);return}
    let stale=false;
    const timer=setTimeout(async()=>{
      try{
        const formatted=codes.filter(code=>/^\d{6}$/.test(code));
        const {data,error}=formatted.length?await createClient().rpc('review_recipients',{
          p_session:id,p_codes:formatted,
        }):{data:[],error:null};
        if(stale)return;
        if(error||!data)throw error;
        const result=previewRecipients(codes,data);
        setInvalid(result.invalid);setCount(result.valid.length);
        if(!result.invalid.length)onChange(result.valid);
      }catch{if(!stale)setFailed(true)}
      finally{if(!stale)setChecking(false)}
    },250);
    return ()=>{stale=true;clearTimeout(timer)};
  },[raw,selected,retry,id,onChange]);
  return <div className="space-y-2">
    <select className="field-input" value="" aria-label={t.choose}
      onChange={e=>{reset();setSelected([...selected,e.target.value])}}>
      <option disabled value="">{t.choose}</option>
      {contacts.filter(c=>c.code&&!selected.includes(c.code)).map(c=>
        <option key={c.personId} value={c.code}>{c.name} · {toArabicDigits(c.code)}</option>)}
    </select>
    <div className="flex flex-wrap gap-2">{selected.map(code=>
      <button type="button" className="rounded-full bg-emerald-50 px-3 py-2 text-sm" key={code}
        onClick={()=>{reset();setSelected(selected.filter(k=>k!==code))}}>
        {contacts.find(c=>c.code===code)?.name} ×
      </button>)}</div>
    <label className="block text-sm">{t.codes}
      <textarea className="field-input" dir="auto" rows={2} value={raw} placeholder={t.hint}
        onChange={e=>{reset();setRaw(e.target.value)}}/>
    </label>
    <p role="status" className="text-sm font-bold">{checking?t.checking:t.count+' · '+toArabicDigits(count)}</p>
    {invalid.length>0&&<p role="alert" className="break-words text-danger">{t.invalid} · {invalid.join('، ')}</p>}
    {failed&&<button className="btn-secondary" onClick={()=>{reset();setRetry(retry+1)}}>{t.retry}</button>}
  </div>;
}
