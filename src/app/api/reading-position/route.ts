import {z} from 'zod';
import {createClient} from '@/lib/supabase/server';

const payload=z.object({session:z.string().uuid(),owner:z.string().uuid(),page:z.number().int().min(1).max(604)});
export async function POST(request:Request){
  if(!request.headers.get('content-type')?.startsWith('application/json')) return new Response(null,{status:415});
  const parsed=payload.safeParse(await request.json().catch(()=>null));
  if(!parsed.success) return new Response(null,{status:400});
  const db=await createClient();
  const {data:me}=await db.rpc('current_profile_id');
  if(me!==parsed.data.owner) return new Response(null,{status:403});
  const {error}=await db.rpc('remember_session_page',{p_session:parsed.data.session,p_page:parsed.data.page});
  return new Response(null,{status:error?403:204});
}
