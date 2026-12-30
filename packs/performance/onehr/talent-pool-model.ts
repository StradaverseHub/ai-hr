/** The talent pool list (OneHR `list_payload` and the list half of static/talent.js): order, counts and filters. Pure: client-safe. */
import type { PMBand, PotentialBand } from './model';

export const TALENT_POOL_STATUSES = ['Super Star', 'Star'] as const;
export type TalentPoolStatus = (typeof TALENT_POOL_STATUSES)[number];
/** The list is short enough to read whole below this many people, so the filters appear from here on. */
export const TALENT_POOL_FILTERS_FROM = 8;

export type TalentPoolPerson = {
  id: number; name: string; title: string; grade: string; department: string; unit: string; businessGroup: string;
  status: TalentPoolStatus; performance: PMBand | null; potential: PotentialBand | null;
};
export type TalentPoolList = { year: number | null; releasedOn: string | null; byUnit: boolean; people: TalentPoolPerson[] };
export type TalentPoolFilters = { status: TalentPoolStatus | ''; words: string; unit: string; department: string; grade: string };
export const NO_FILTERS: TalentPoolFilters = { status: '', words: '', unit: '', department: '', grade: '' };

/** Super Stars first, then by name. */
export const talentPoolOrder = <T extends Pick<TalentPoolPerson, 'id' | 'name' | 'status'>>(people: readonly T[]): T[] =>
  [...people].sort((a, b) => {
    const rank = TALENT_POOL_STATUSES.indexOf(a.status) - TALENT_POOL_STATUSES.indexOf(b.status);
    const [x, y] = [a.name.toLowerCase(), b.name.toLowerCase()];
    return rank || (x < y ? -1 : x > y ? 1 : 0) || a.id - b.id;
  });

export const talentPoolCount = (people: readonly TalentPoolPerson[], status: TalentPoolStatus | ''): number =>
  status ? people.filter((p) => p.status === status).length : people.length;

export function talentPoolRows(people: readonly TalentPoolPerson[], f: TalentPoolFilters): TalentPoolPerson[] {
  const words = f.words.trim().toLowerCase();
  return people.filter((p) => (!f.status || p.status === f.status) && (!f.unit || p.unit === f.unit)
    && (!f.department || p.department === f.department) && (!f.grade || p.grade === f.grade)
    && (!words || p.name.toLowerCase().includes(words) || p.title.toLowerCase().includes(words)));
}

/** What one filter offers: each value in the list once, numbers in number order. */
export const talentPoolChoices = (people: readonly TalentPoolPerson[], key: 'unit' | 'department' | 'grade'): string[] =>
  [...new Set(people.map((p) => p[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

export type TalentPoolYear = { cycleId: number; year: number; releasedAt: string | null; waiting: number[] };

/** The Year-End the pool shows (OneHR `_pool_cycle`): the newest in which everyone with both final bands is released to
 * leaders; with none complete, the oldest with any release. `complete` is asked newest first and only while needed. */
export async function talentPoolYear(years: readonly TalentPoolYear[], complete: (y: TalentPoolYear) => Promise<boolean>): Promise<TalentPoolYear | null> {
  const newest = [...years].sort((a, b) => b.year - a.year || b.cycleId - a.cycleId);
  if (newest.length < 2) return newest[0] ?? null;
  for (const y of newest) if (!y.waiting.length || await complete(y)) return y;
  return newest[newest.length - 1];
}
