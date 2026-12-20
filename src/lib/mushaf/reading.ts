import type { MarkRow } from './plan';
import { toAsciiDigits } from '@/lib/utils';
export function pageInput(raw: string) {
  const digits = toAsciiDigits(raw.trim()).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 1776));
  const page = Number(digits);
  if (!/^\d{1,3}$/.test(digits) || page < 1 || page > 604) return null;
  return { page, delay: digits.length === 3 || page * 10 > 604 ? 0 : 700 };
}
export type Filter = { from: string; to: string; people: string[] };
export const all: Filter = { from: '', to: '', people: [] };
export function matches(mark: MarkRow, filter: Filter, owner: string) {
  if (filter.people.length && !filter.people.includes(mark.markerId ?? owner)) return false;
  if (!filter.from && !filter.to) return true;
  const date = mark.date ? new Date(mark.date) : new Date();
  const day = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
  return (!filter.from || day >= filter.from) && (!filter.to || day <= filter.to);
}
export const flagKey = (session: string) => 'ghars:flags:' + session;
export type Flag = { location: string; page: number; text: string };
export function getFlags(session: string): Flag[] {
  try {
    return JSON.parse(localStorage.getItem(flagKey(session)) || '[]');
  } catch {
    return [];
  }
}
