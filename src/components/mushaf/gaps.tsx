'use client';
import {useState} from 'react';
import {clusterize} from '@/lib/mushaf/clusters';
import type {MarkRow} from '@/lib/mushaf/plan';
import {toArabicDigits} from '@/lib/utils';
import ar from '@/messages/ar.json';

const f=ar.flow;
export function GapPicker({text,marks,save}:{text:string;marks:MarkRow[];save?:(index:number,note?:string)=>void}) {
  const [index,setIndex]=useState(marks[0]?.gapIndex??0);
  const active=marks.find(r=>r.gapIndex===index && !r.readonly);
  return <div className="space-y-3">
    {save && <p className="text-sm">{f.gapHint}</p>}
    <div dir="rtl" className="flex flex-wrap items-center justify-center gap-y-2">
      {clusterize(text).map((letter,i)=>{
        const marked=marks.some(r=>r.gapIndex===i);
        const label=i===0?f.beforeWord:f.beforeLetter+' '+toArabicDigits(i+1);
        return <span key={i} className="inline-flex items-center">
          {(save||marked) && <button type="button" aria-label={label} disabled={!save}
            aria-pressed={save?index===i:undefined} onClick={()=>setIndex(i)}
            className="grid h-12 w-8 place-items-center rounded-lg aria-pressed:bg-blue-100 aria-pressed:ring-1">
            <span className={marked?'h-7 w-1.5 rounded-sm bg-blue-700/20':'h-6 border-s-2 border-dashed border-blue-500'}/>
          </button>}
          <span className="font-quran text-3xl">{letter}</span>
        </span>;
      })}
    </div>
    {save && <form key={index+':'+active?.id} className="space-y-3" onSubmit={e=>{
      e.preventDefault();
      save(index,String(new FormData(e.currentTarget).get('note')??'').trim());
    }}>
      <label className="block text-sm">{f.markNote}
        <input className="field-input" name="note" maxLength={1000} defaultValue={active?.note??''}/>
      </label>
      <div className="flex justify-center gap-3">
        <button className="btn-primary">{active?f.editGap:ar.people.save}</button>
        {active && <button className="btn-secondary text-danger" type="button" onClick={()=>save(index)}>{f.remove}</button>}
      </div>
    </form>}
  </div>;
}
