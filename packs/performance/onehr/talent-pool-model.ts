/** The talent pool list (OneHR `list_payload` and the list half of static/talent.js): order, counts and filters. Pure: client-safe. */
import type { PMBand, PotentialBand } from './model';
import type { Kind, Part } from './idp27-plan-model';

export const TALENT_POOL_STATUSES = ['Super Star', 'Star'] as const;
export type TalentPoolStatus = (typeof TALENT_POOL_STATUSES)[number];
/** Each status's words, by key under `onehr.talentPool`. */
export const TALENT_POOL_STATUS_WORD = { 'Super Star': 'superStar', Star: 'star' } as const satisfies Record<TalentPoolStatus, string>;
/** The list is short enough to read whole below this many people, so the filters appear from here on. */
export const TALENT_POOL_FILTERS_FROM = 8;

export type TalentPoolPerson = {
  id: number; name: string; title: string; grade: string; department: string; unit: string; businessGroup: string;
  status: TalentPoolStatus; performance: PMBand | null; potential: PotentialBand | null;
};
export type TalentPoolList = { year: number | null; releasedOn: string | null; byUnit: boolean; people: TalentPoolPerson[]; hasBox: boolean;
  /** In this list with nothing in next year's development plan. Null until that Early Year starts. */
  noPlan: number[] | null;
};

export const TALENT_POOL_VIEWS = ['year', 'plan', 'kpis'] as const;
export type TalentPoolView = (typeof TALENT_POOL_VIEWS)[number];
export type TalentPoolKpi = { title: string; weightBp: number; unit: string; target: number | null };
export type TalentPoolPlanItem = {
  part: Part; kind: Kind; title: string | null; person: string | null; details: string | null; from: string | null; to: string | null;
  frequency: string | null; metric: string | null;
};
/** What the database returns for one person (`app.onehr_talent_pool_person`), all of it already released to this reader. */
export type TalentPoolFacts = {
  year: number; manager: string | null; joinedOn: string | null;
  strengths: { competency: string[]; principle: string[] }; gaps: { competency: string[]; principle: string[] };
  /** `too_few`: colleagues answered, but not enough of them to show without pointing at one. */
  three60: 'shown' | 'too_few' | 'not_released';
  plan: { state: 'set' | 'draft' | 'not_set' | 'none'; items: TalentPoolPlanItem[] };
  nextKpis: { state: 'final' | 'draft' | 'none'; lines: TalentPoolKpi[] };
  yearKpis: (TalentPoolKpi & { result: number | null })[] | null;
};
/** Years since they joined, to one decimal (OneHR `_years_since`). */
export const talentPoolYears = (joinedOn: string | null, today: string): number | null =>
  joinedOn ? Math.round((Date.parse(today) - Date.parse(joinedOn)) / 86_400_000 / 365.25 * 10) / 10 : null;
export type TalentPoolRecord = { person: TalentPoolPerson } & TalentPoolFacts;

export type TalentPoolFilters = { status: TalentPoolStatus | ''; words: string; unit: string; department: string; grade: string; noPlan: boolean };
export const NO_FILTERS: TalentPoolFilters = { status: '', words: '', unit: '', department: '', grade: '', noPlan: false };

/** Super Stars first, then by name. */
export const talentPoolOrder = <T extends Pick<TalentPoolPerson, 'id' | 'name' | 'status'>>(people: readonly T[]): T[] =>
  [...people].sort((a, b) => {
    const rank = TALENT_POOL_STATUSES.indexOf(a.status) - TALENT_POOL_STATUSES.indexOf(b.status);
    const [x, y] = [a.name.toLowerCase(), b.name.toLowerCase()];
    return rank || (x < y ? -1 : x > y ? 1 : 0) || a.id - b.id;
  });

export const talentPoolCount = (people: readonly TalentPoolPerson[], status: TalentPoolStatus | ''): number =>
  status ? people.filter((p) => p.status === status).length : people.length;

export function talentPoolRows(people: readonly TalentPoolPerson[], f: TalentPoolFilters, noPlan: readonly number[]): TalentPoolPerson[] {
  const words = f.words.trim().toLowerCase();
  return people.filter((p) => (!f.status || p.status === f.status) && (!f.unit || p.unit === f.unit)
    && (!f.department || p.department === f.department) && (!f.grade || p.grade === f.grade) && (!f.noPlan || noPlan.includes(p.id))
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

// ---- the year box (OneHR `year_box`): one released year's nine boxes, read only ----
const PERFORMANCE_LEVEL = { UA: 1, BE: 1, ME: 2, AE: 3, OU: 3 } as const satisfies Record<PMBand, number>;
const POTENTIAL_LEVEL = { Low: 1, Mid: 2, High: 3 } as const satisfies Record<PotentialBand, number>;
export const YEAR_BOX_LEVELS = [1, 2, 3] as const;
/** A box is "potential,performance", 1 to 3 each. */
export const YEAR_BOX_KEYS: readonly string[] = YEAR_BOX_LEVELS.flatMap((pot) => YEAR_BOX_LEVELS.map((perf) => `${pot},${perf}`));
/** How many names a box shows before "and N more". */
export const YEAR_BOX_NAMES = 21;

export type YearBoxPerson = {
  id: number; name: string; title: string; department: string; unit: string; status: string;
  performance: PMBand | null; potential: PotentialBand | null;
  /** In the talent pool now, so the name opens their page. */
  inPool: boolean;
};
export type YearBoxAsk = { year: number | null; unit: string | null; box: string | null };
export type YearBox = {
  year: number; poolYear: number; years: number[]; units: string[]; unit: string | null; box: string | null; releasedOn: string | null;
  /** From Group People's records of an earlier year. */
  kept: boolean;
  placed: number; total: number;
  /** Has a status but not both bands, so no box holds them. */
  bare: number;
  boxes: { key: string; people: YearBoxPerson[] }[];
};

export const yearBoxKey = (p: Pick<YearBoxPerson, 'performance' | 'potential'>): string | null =>
  p.performance && p.potential ? `${POTENTIAL_LEVEL[p.potential]},${PERFORMANCE_LEVEL[p.performance]}` : null;

/** The nine boxes of these people, each by name. */
export function yearBoxes(people: readonly YearBoxPerson[]): Pick<YearBox, 'boxes' | 'placed' | 'bare'> {
  const sorted = [...people].sort((a, b) => {
    const [x, y] = [a.name.toLowerCase(), b.name.toLowerCase()];
    return (x < y ? -1 : x > y ? 1 : 0) || a.id - b.id;
  });
  const boxes = YEAR_BOX_KEYS.map((key) => ({ key, people: sorted.filter((p) => yearBoxKey(p) === key) }));
  const placed = boxes.reduce((n, b) => n + b.people.length, 0);
  return { boxes, placed, bare: people.length - placed };
}
