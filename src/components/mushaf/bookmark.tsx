'use client';

import { useEffect, useState } from 'react';
import ar from '@/messages/ar.json';

// Serialize page commits across App Router remounts, including a quick change of student.
let pending = Promise.resolve();
export function Bookmark({page,session,owner}:{page:number;session:string;owner:string}) {
  const [failed,setFailed] = useState(false);
  useEffect(()=>{
    let active=true;
    function save(){
      pending=pending.then(async()=>{
        const res=await fetch('/api/reading-position',{
          method:'POST',keepalive:true,headers:{'Content-Type':'application/json'},
          body:JSON.stringify({session,owner,page}),
        });
        if(active) setFailed(!res.ok);
      }).catch(()=>{if(active)setFailed(true)});
    }
    save();
    window.addEventListener('online',save);
    return ()=>{active=false;window.removeEventListener('online',save)};
  },[page,session,owner]);
  return failed ? <p role="alert" className="text-center text-xs text-danger">{ar.flow.positionFailed}</p> : null;
}
