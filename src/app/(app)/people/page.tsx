import ar from '@/messages/ar.json';
import { usesLegacySessions } from '@/lib/session-schema';
import Link from 'next/link';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { Directory, type Person } from './directory';

export default async function People() {
  const profile = await getCurrentProfile();
  const supabase = await createClient();
  if (await usesLegacySessions()) {
    const {data,error} = await supabase.from('person_aliases').select('person_id,name')
      .eq('owner_id',profile.id).order('name');
    if (error) return <p role="alert">{ar.common.unexpected}</p>;
    return <section className="space-y-3">
      <h1 className="text-xl font-bold">{ar.nav.people}</h1>
      <p role="status" className="text-sm">{ar.people.legacy}</p>
      <ol className="list-inside list-decimal divide-y divide-sand">
        {data.map(person=><li key={person.person_id} className="py-3">
          <Link className="font-bold" href={'/sessions?person='+person.person_id}>{person.name}</Link>
        </li>)}
      </ol>
      {!data.length && <p>{ar.profile.contacts.empty}</p>}
    </section>;
  }
  const [linksRes, aliasesRes, ownedRes, receivedRes, activity] = await Promise.all([
    supabase.from('auto_accept_list').select('listener_id').eq('reciter_id', profile.id),
    supabase.from('person_aliases').select('person_id,name,pinned').eq('owner_id', profile.id).order('name'),
    supabase
      .from('viewer_list')
      .select('*')
      .eq('owner_id', profile.id)
      .order('created_at'),
    supabase
      .from('viewer_list')
      .select('*')
      .eq('viewer_id', profile.id)
      .order('created_at'),
    supabase.from('partner_activity').select('*'),
  ]);
  if ([linksRes,aliasesRes,ownedRes,receivedRes,activity].some(r=>r.error))
    return <p role="alert">{ar.people.migration}</p>;

  const listenerIds = (linksRes.data ?? []).map((l: { listener_id: string }) => l.listener_id);
  const aliasRows = (aliasesRes.data ?? []) as Array<{ person_id: string; name: string; pinned:boolean }>;
  const aliasByPersonId = new Map(aliasRows.map((a) => [a.person_id, a]));

  const allUserIds = [
    ...new Set([
      ...listenerIds,
      ...aliasRows.map((a) => a.person_id),
      ...(ownedRes.data ?? []).map((r: { viewer_id: string }) => r.viewer_id),
      ...(receivedRes.data ?? []).map((r: { owner_id: string }) => r.owner_id),
    ]),
  ];

  const { data: relatedUsers, error: lookupError } = allUserIds.length
    ? await supabase.from('users').select('id, user_code').in('id', allUserIds)
    : { data: [] as { id: string; user_code: string }[], error: null };
  if (lookupError) return <p role="alert">{ar.common.unexpected}</p>;
  const codeByUserId = new Map((relatedUsers ?? []).map((u) => [u.id, u.user_code]));

  const events = new Map((activity.data??[]).map(r=>[r.partner_id,r]));
  const grants = new Map((ownedRes.data??[]).map(r=>[r.viewer_id,r]));
  const access = new Map((receivedRes.data??[]).map(r=>[r.owner_id,r]));
  const auto = new Set(listenerIds);
  const people: Person[] = allUserIds.map(id=>{
    const a = aliasByPersonId.get(id);
    const code = codeByUserId.get(id)??"";
    const grant = grants.get(id);
    const incoming = access.get(id);
    const event = events.get(id);
    return {
      id, name:a?.name || (code ? '#'+code : ar.inbox.unknown), code, pinned:a?.pinned??false,
      unsaved:!a, grantId:grant?.id, awaiting:grant?.state==='pending',
      invitation:incoming ? {
        id:incoming.id, pending:incoming.state==='pending',
        errors:!!incoming.can_view_errors, sessions:!!incoming.can_view_sessions,
        audio:!!incoming.can_listen, escalate:!!incoming.can_escalate,
      } : undefined,
      pending:Number(event?.pending??0), last:event?.last_activity??'',
      watch:incoming?.state==='accepted' && incoming.can_view_errors,
      shared:incoming?.state==='accepted' && incoming.can_view_sessions,
      errors:!!grant?.can_view_errors, sessions:!!grant?.can_view_sessions,
      audio:!!grant?.can_listen, escalate:!!grant?.can_escalate, auto:auto.has(id),
    };
  }).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.last.localeCompare(a.last)||a.name.localeCompare(b.name,'ar'));
  return <div className="space-y-4">
    <Directory people={people} owner={profile.id}/>
  </div>;
}
