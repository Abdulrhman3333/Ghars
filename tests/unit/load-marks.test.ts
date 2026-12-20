import {expect, it, vi} from 'vitest';
import {loadMarks} from '@/lib/mushaf/marks';

const db = vi.hoisted(() => ({
  from: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
  in: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(), range: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({createClient: async () => db}));
const scope = {kind:'self',userId:'reader'} as const;
const row = {id:'mark',location:'76:1:1',session_id:null,letter_indexes:[1],error_type_id:1};

it('keeps the reader and page filters when optional columns are missing', async () => {
  db.range.mockResolvedValueOnce({error:{code:'42703',message:'column mushaf_errors.gap_index does not exist'}})
    .mockResolvedValueOnce({data:[row]});
  expect(await loadMarks(scope,[row.location])).toMatchObject([{id:'mark',letterIndex:1}]);
  expect(db.select.mock.calls[1][0]).not.toContain('gap_index');
  expect(db.eq.mock.calls).toEqual(Array(2).fill(['reciter_id','reader']));
  expect(db.in.mock.calls).toEqual(Array(2).fill(['location',[row.location]]));
});

it('preserves additions and notes on current schemas', async () => {
  db.range.mockResolvedValueOnce({data:[{...row,letter_indexes:null,gap_index:0,mark_note:'note'}]});
  expect(await loadMarks(scope,[row.location])).toMatchObject([{gapIndex:0,note:'note'}]);
});

it('propagates permission failures without retrying a different query', async () => {
  db.range.mockClear().mockResolvedValueOnce({error:{code:'42501',message:'permission denied'}});
  await expect(loadMarks(scope,[row.location])).rejects.toMatchObject({cause:'42501'});
  expect(db.range).toHaveBeenCalledTimes(1);
});
