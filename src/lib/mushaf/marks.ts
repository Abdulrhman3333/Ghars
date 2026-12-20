import 'server-only';
import { createClient } from '@/lib/supabase/server';
import type { MarkRow } from '@/components/mushaf/mushaf-view';

type Scope =
  | { kind: 'self' | 'of'; userId: string }
  | { kind: 'session'; sessionId: string; editable: boolean; reviewerId?: string };

export async function loadHistory(student:string,page:number,exclude?:string):Promise<MarkRow[]> {
  const db=await createClient();
  const rows:MarkRow[]=[];
  for(let offset=0;;offset+=500){
    const {data,error}=await db.rpc('reader_mark_details',{
      p_student:student,p_page:page,p_exclude:exclude??null,
    }).range(offset,offset+499);
    if(error || !data) throw new Error('Cannot load reading history');
    for(const r of data){
      for(const index of r.letter_indexes?.length?r.letter_indexes:[null]){
        rows.push({id:r.id,location:r.location,letterIndex:index,typeId:r.error_type_id,
          subtypeId:r.subtype_id,date:r.created_at,readonly:true,historical:true,
          author:r.author_label,voice:r.voice_path,gapIndex:r.gap_index,note:r.mark_note});
      }
    }
    if(data.length<500) return rows;
  }
}

/**
 * scope kinds:
 * - 'self'  — my own marks (Mushaf personal view)
 * - 'of'    — another user's marks, read-only (viewer list access; RLS gates visibility)
 * - 'session' — the marks of one session (listener/reciter/viewer session view)
 * RLS decides visibility; these filters only narrow the result to the current page.
 */
export async function loadMarks(scope: Scope, locations: string[]): Promise<MarkRow[]> {
  const supabase = await createClient();
  const rows: MarkRow[] = [];
  // A frequently reviewed page can exceed the REST response limit.
  const batchSize = 500;
  const base = 'id, location, letter_indexes, error_type_id, subtype_id, session_id, marker_id, created_at';
  const extended = `${base}, gap_index, mark_note` as const;
  let legacy = false;
  for (let offset = 0; ; offset += batchSize) {
    const fetchPage = (columns: typeof base | typeof extended) => {
      const table = supabase.from('mushaf_errors');
      const query = (columns === base ? table.select(base) : table.select(extended))
        .in('location', locations);
      const scoped =
        scope.kind === 'session'
          ? query.eq('session_id', scope.sessionId)
          : query.eq('reciter_id', scope.userId);
      return scoped
        .order('created_at', { ascending: false })
        .order('id')
        .range(offset, offset + batchSize - 1);
    };
    let result = await fetchPage(legacy ? base : extended);
    // Deployments before migration 35 have neither of the optional fields.
    if (!legacy && result.error && ['42703', 'PGRST204'].includes(result.error.code)
        && /\b(gap_index|mark_note)\b/.test(result.error.message)) {
      legacy = true;
      result = await fetchPage(base);
    }
    const { data, error } = result;
    if (error || !data) throw new Error('Unable to load Mushaf marks', { cause: error?.code });
    for (const r of data) {
      const readonly =
        scope.kind === 'session'
          ? !scope.editable || (!!scope.reviewerId && scope.reviewerId !== r.marker_id)
          : r.session_id !== null;
      const indexes = r.letter_indexes?.length ? r.letter_indexes : [null];
      for (const idx of indexes) {
        rows.push({
          id: r.id,
          location: r.location,
          letterIndex: idx,
          gapIndex: 'gap_index' in r ? r.gap_index : undefined,
          note: 'mark_note' in r ? r.mark_note : undefined,
          typeId: r.error_type_id,
          subtypeId: r.subtype_id,
          markerId: r.marker_id,
          date: r.created_at,
          readonly,
        });
      }
    }
    if (data.length < batchSize) break;
  }
  return rows;
}
