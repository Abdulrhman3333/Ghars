import { expect, it, vi } from 'vitest';
import { DEFAULT_MUSHAF_PAGE } from '@/lib/config';
import { loadMarks } from '@/lib/mushaf/marks';

const query = vi.hoisted(() => ({
  select: vi.fn().mockReturnThis(),
  in: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  range: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ from: () => query }),
}));

const location = '78:1:2';
const mark = { location, error_type_id: 'type', subtype_id: null, letter_indexes: null };

it('starts a first visit on An-Naba', () => {
  expect(DEFAULT_MUSHAF_PAGE).toBe(582);
});

it('keeps repeated corrections on the same word across sessions and expands letter marks', async () => {
  query.range.mockResolvedValueOnce({
    data: [
      { ...mark, id: 'one', session_id: 'first' },
      { ...mark, id: 'two', session_id: 'second', letter_indexes: [0, 2] },
    ],
  });
  const rows = await loadMarks({ kind: 'self', userId: 'reader' }, [location]);
  expect(query.in).toHaveBeenLastCalledWith('location', [location]);
  expect(query.eq).toHaveBeenLastCalledWith('reciter_id', 'reader');
  expect(rows.map((r) => [r.id, r.letterIndex, r.readonly])).toEqual([
    ['one', null, true],
    ['two', 0, true],
    ['two', 2, true],
  ]);
});

it.each([true, false])('scopes session marks with editable=%s', async (editable) => {
  query.range.mockResolvedValueOnce({ data: [{ ...mark, id: 'one', session_id: 'first' }] });
  const rows = await loadMarks({ kind: 'session', sessionId: 'first', editable }, [location]);
  expect(query.eq).toHaveBeenLastCalledWith('session_id', 'first');
  expect(rows[0].readonly).toBe(!editable);
});

it('does not truncate historical results at a page boundary', async () => {
  query.range
    .mockResolvedValueOnce({
      data: Array.from({ length: 500 }, (_, i) => ({ ...mark, id: String(i), session_id: 's' })),
    })
    .mockResolvedValueOnce({ data: [{ ...mark, id: 'last', session_id: 's' }] });
  const rows = await loadMarks({ kind: 'self', userId: 'reader' }, [location]);
  expect(rows).toHaveLength(501);
  expect(rows.at(-1)?.id).toBe('last');
  expect(query.range).toHaveBeenLastCalledWith(500, 999);
});

it('makes another reviewer’s corrections read-only', async () => {
  query.range.mockResolvedValueOnce({
    data: [{ ...mark, id: 'mark', marker_id: 'original', session_id: 's' }],
  });
  const rows = await loadMarks({ kind: 'session', sessionId: 's', editable: true, reviewerId: 'peer' }, [
    location,
  ]);
  expect(rows[0].readonly).toBe(true);
});
