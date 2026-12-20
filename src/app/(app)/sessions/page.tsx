import { FormMessage } from '@/components/form-feedback';
import Link from 'next/link';
import ar from '@/messages/ar.json';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { NewSessionForm } from './new-session-form';
import { Inbox } from './inbox';
import {usesLegacySessions} from '@/lib/session-schema';
import {SessionHistory} from './session-history';

export default async function SessionsPage({searchParams}:{
  searchParams:Promise<{person?:string;box?:string;next?:string;sent?:string;error?:string;offset?:string}>
}){
  const {sent,error,next,person,box,offset}=await searchParams;
  const me=await getCurrentProfile();
  const db=await createClient();
  const partner=typeof person==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(person)?person:undefined;
  const [chapterRows,aliasRows,roles]=await Promise.all([
    db.from('chapters').select('id,name_arabic').order('id'),
    db.from('person_aliases').select('person_id,name').eq('owner_id',me.id).order('name'),
    db.from('user_roles').select('role').eq('user_id',me.id)
  ]);
  const chapters=chapterRows.data??[];
  const aliases=aliasRows.data??[];
  const names=Object.fromEntries(chapters.map(c=>[c.id,c.name_arabic]));
  const aliasOf=new Map(aliases.map(a=>[a.person_id,a.name]));
  const initial=box==='drafts'||box==='sent'?box:'received';
  if(await usesLegacySessions()) return <SessionHistory owner={me.id} partner={partner} aliases={aliasOf}
    box={initial} offset={Number(offset)}/>;
  if (next === '1') return (
    <section className="card mx-auto max-w-lg space-y-4">
      <h1 className="text-xl font-bold text-gold-dark">{ar.flow.nextStudent}</h1>
      {sent === 'accepted' && <FormMessage success={ar.sessions.sentAccepted} />}
      {sent === 'pending' && <FormMessage success={ar.sessions.sentPending} />}
      <NewSessionForm owner={me.id} chapters={chapters} contacts={aliases} />
      <Link className="btn-secondary w-full" href="/sessions">{ar.nav.sessions}</Link>
    </section>
  );
  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-gold-dark">{ar.sessions.title}</h1>
          <Link href="/people" className="btn-secondary">{ar.inbox.newSession}</Link>
        </div>
        {partner && <Link href="/sessions" className="font-bold text-amber-brand">{aliasOf.get(partner)} · {ar.people.all}</Link>}
      </header>

      {sent === 'saved' && <FormMessage success={ar.flow.saved} />}
      {sent === 'accepted' && <FormMessage success={ar.sessions.sentAccepted} />}
      {sent === 'pending' && <FormMessage success={ar.sessions.sentPending} />}
      {sent === 'submitted' && <FormMessage success={ar.sessions.submittedForReview} />}
      {sent === 'returned' && <FormMessage success={ar.sessions.returnedSuccess} />}
      {sent === 'peer_sent' && <FormMessage success={ar.sessions.peerSentSuccess} />}
      {sent === 'peer_completed' && <FormMessage success={ar.sessions.peerApprovedSuccess} />}
      {error === 'not_eligible' && <FormMessage error={ar.sessions.teacherNotCertified} />}
      {error === 'review' && <FormMessage error={ar.common.unexpected} />}

      <Inbox key={partner??me.id} owner={me.id} names={names} partner={partner}
        initial={initial} queue={!!roles.data?.some(r=>r.role==='corrector')}/>
    </div>
  );
}
