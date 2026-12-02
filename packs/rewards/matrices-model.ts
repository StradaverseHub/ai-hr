/** Board 5cbc73b6 — Matrices and salary structure: browser-safe shapes, the shipped defaults (v42 MMX0, BMX0, PPF0),
 *  validation and the one salary-range resolution rule (company, else business unit, else group). Integer basis
 *  points throughout: a merit percentage of 4.5 % is 450; one bonus month or a branch factor of 1.00 is 10000. */
import { z } from 'zod';
import { ARCHITECTURE_GRADES } from '../job-architecture/model';
import { performances, talents } from './model';

export const MERIT_POSITIONS = ['below', 'in', 'above'] as const;
export const BRANCH_SEGMENTS = ['Sales', 'Non-sales', 'Non-exec'] as const;
/** Grades that carry a salary range and a bonus row on the Matrices page (JG H to JG 22; JG 23 has no range). */
export const MATRIX_GRADES = ARCHITECTURE_GRADES.filter(g => g !== '23');
export type MeritMatrix = Record<typeof talents[number], [number, number, number]>;
export type MonthsRow = [number, number, number, number, number];

/** v42 MMX0 (the engine's defaultPolicy merit matrix). */
export const DEFAULT_MERIT_MATRIX: MeritMatrix = { SSTAR: [1000, 800, 800], STAR: [800, 600, 600], SCORE: [600, 450, 300], IMPRO: [0, 0, 0], PIP: [0, 0, 0] };
/** v42 BMX0: months by grade × UA BE ME AE OU. */
export function defaultBonusMonths(grade: string): MonthsRow {
  const m = (v: number[]) => v.map(x => Math.round(x * 10000)) as MonthsRow;
  if (grade === 'H') return m([0, .5, 1, 1.5, 2]);
  if (['12', '13', '14', '15'].includes(grade)) return m([0, .5, 1.5, 2.25, 3]);
  if (['16', '17', '18', '19'].includes(grade)) return m([0, .5, 2.5, 3.5, 4.5]);
  if (['20', '21'].includes(grade)) return m([0, .5, 3, 4, 5]);
  return m([0, .5, 4, 5, 6]);
}
/** v42 PPF0: branch factors by segment × branch rating UA BE ME AE OU. */
export const DEFAULT_BRANCH_FACTORS: Record<typeof BRANCH_SEGMENTS[number], MonthsRow> = {
  Sales: [0, 3000, 5000, 6500, 8000], 'Non-sales': [2500, 4000, 5000, 6000, 7000], 'Non-exec': [4000, 5500, 9000, 6000, 7500],
};

const bp = z.number().int().min(0).max(10000);
export const meritMatrixSchema = z.object(Object.fromEntries(talents.map(t => [t, z.tuple([bp, bp, bp])])) as Record<typeof talents[number], z.ZodTuple<[typeof bp, typeof bp, typeof bp]>>).strict();
export class RewardMatrixError extends Error { constructor(public code: 'invalid' | 'forbidden' | 'changed', message: string) { super(message); this.name = 'RewardMatrixError'; } }

/** Merit matrix (board e87723c4): every talent row and range position present, 0 % to 100 %, one decimal place
 *  (basis points in steps of 10). Earlier 7970 revisions may hold two decimals; they stay readable, and a new save
 *  must use one. */
export function validateMeritMatrix(raw: unknown): MeritMatrix {
  const parsed = meritMatrixSchema.safeParse(raw);
  if (!parsed.success || Object.values(parsed.data as MeritMatrix).some(row => row.some(v => v % 10 !== 0)))
    throw new RewardMatrixError('invalid', 'Enter a percentage of 0 or more (up to 100) with no more than one decimal place in every cell.');
  return parsed.data as MeritMatrix;
}
/** e87723c4 — the rows that do not run Below Min ≥ In Range ≥ Above Max. A warning only: the matrix can still be saved. */
export function meritRowWarnings(matrix: MeritMatrix): { talent: typeof talents[number]; position: 'in' | 'above'; value: number; previous: number }[] {
  return talents.flatMap(talent => {
    const [below, within, above] = matrix[talent];
    return [...(within > below ? [{ talent, position: 'in' as const, value: within, previous: below }] : []),
      ...(above > within ? [{ talent, position: 'above' as const, value: above, previous: within }] : [])];
  });
}
/** e87723c4 — the cells that differ between two merit matrices (Compare versions). */
export function meritMatrixDifferences(a: MeritMatrix, b: MeritMatrix): { talent: typeof talents[number]; position: typeof MERIT_POSITIONS[number]; before: number; after: number }[] {
  return talents.flatMap(talent => MERIT_POSITIONS.flatMap((position, i) => a[talent][i] === b[talent][i] ? [] : [{ talent, position, before: a[talent][i], after: b[talent][i] }]));
}
/** "4.5" (a typed or imported percentage) → 450 basis points; anything else (blank, negative, two decimals, text) → NaN,
 *  which validateMeritMatrix refuses. */
export function meritPercentBp(value: unknown): number {
  const s = String(value ?? '').trim().replace(/%$/, '').trim();
  return /^\d{1,3}(\.\d)?$/.test(s) ? Math.round(Number(s) * 10) * 10 : Number.NaN;
}
/** The merit workbook (Download template / Import from Excel): one row per talent rating, in %. */
export const MERIT_WORKBOOK_COLUMNS = ['Talent rating', 'Below Min', 'In Range', 'Above Max'] as const;
export function meritWorkbookRows(matrix: MeritMatrix): Record<typeof MERIT_WORKBOOK_COLUMNS[number], string>[] {
  return talents.map(talent => ({ 'Talent rating': talent, 'Below Min': (matrix[talent][0] / 100).toFixed(1), 'In Range': (matrix[talent][1] / 100).toFixed(1), 'Above Max': (matrix[talent][2] / 100).toFixed(1) }));
}
/** Reads an imported merit sheet (header row first, as `workbookRows` returns it): each talent rating exactly once,
 *  three percentages each. Returns the matrix (unvalidated cells are NaN) and the problems, by talent or column. */
export function meritMatrixFromWorkbook(rows: readonly Record<string, string>[]): { matrix: MeritMatrix; problems: string[] } {
  const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, ' ');
  const problems: string[] = [];
  const key = (row: Record<string, string>, name: string) => Object.keys(row).find(k => norm(k) === norm(name));
  if (!rows.length || MERIT_WORKBOOK_COLUMNS.some(c => !key(rows[0], c))) return { matrix: Object.fromEntries(talents.map(t => [t, [Number.NaN, Number.NaN, Number.NaN]])) as unknown as MeritMatrix, problems: ['columns'] };
  const found = new Map<string, [number, number, number]>();
  for (const row of rows) {
    const talent = String(row[key(row, 'Talent rating')!] ?? '').trim().toUpperCase();
    if (!talent && MERIT_WORKBOOK_COLUMNS.slice(1).every(c => !String(row[key(row, c)!] ?? '').trim())) continue;
    if (!(talents as readonly string[]).includes(talent)) { problems.push(`talent:${talent || '?'}`); continue; }
    if (found.has(talent)) { problems.push(`duplicate:${talent}`); continue; }
    const cells = MERIT_WORKBOOK_COLUMNS.slice(1).map(c => meritPercentBp(row[key(row, c)!])) as [number, number, number];
    if (cells.some(v => !Number.isFinite(v) || v > 10000)) problems.push(`value:${talent}`);
    found.set(talent, cells);
  }
  for (const t of talents) if (!found.has(t)) problems.push(`missing:${t}`);
  return { matrix: Object.fromEntries(talents.map(t => [t, found.get(t) ?? [Number.NaN, Number.NaN, Number.NaN]])) as unknown as MeritMatrix, problems };
}
/** Bonus months: UA is 0, months rise from UA to OU, two decimal places (multiples of 0.01 month). */
export function bonusMonthsIssues(rows: Record<string, readonly number[]>): string[] {
  const issues: string[] = [];
  for (const grade of MATRIX_GRADES) {
    const r = rows[grade];
    if (!r || r.length !== 5 || r.some(v => !Number.isInteger(v) || v < 0 || v > 1_000_000 || v % 100 !== 0)) { issues.push(`${grade}:missing`); continue; }
    if (r[0] !== 0) issues.push(`${grade}:ua`);
    if (r.some((v, i) => i > 0 && v < r[i - 1])) issues.push(`${grade}:order`);
  }
  return issues;
}
/** Branch factors: the three segments, five factors each, 0 to 10.00, two decimal places. */
export function branchFactorIssues(rows: Record<string, readonly number[]>): string[] {
  return BRANCH_SEGMENTS.flatMap(seg => { const r = rows[seg]; return !r || r.length !== 5 || r.some(v => !Number.isInteger(v) || v < 0 || v > 100_000 || v % 100 !== 0) ? [`${seg}:invalid`] : []; });
}

export type SalaryRange = { minimumCents: number; midpointCents: number; maximumCents: number };
export const salaryRangeSchema = z.object({ minimumCents: z.number().int().positive().max(100_000_000_000), midpointCents: z.number().int().positive().max(100_000_000_000), maximumCents: z.number().int().positive().max(100_000_000_000) }).strict();
/** A company or business-unit structure: only the grades it sets (each with all three values). */
export const salaryOverrideSchema = z.object({ rows: z.record(z.string(), salaryRangeSchema).refine(rows => Object.keys(rows).every(g => (MATRIX_GRADES as readonly string[]).includes(g)), 'Unknown grade') }).strict();
export type SalaryOverride = { rows: Record<string, SalaryRange> };
/** min < mid < max for every grade it sets, and midpoints rising with the grade (v42 stErrors). */
export function salaryStructureIssues(rows: Record<string, SalaryRange | undefined>): string[] {
  const issues: string[] = [];
  let previous: { grade: string; mid: number } | null = null;
  for (const grade of MATRIX_GRADES) {
    const r = rows[grade];
    if (!r) continue;
    if (!(r.minimumCents > 0 && r.minimumCents < r.midpointCents && r.midpointCents < r.maximumCents)) { issues.push(`${grade}:order`); continue; }
    if (previous && r.midpointCents <= previous.mid) issues.push(`${grade}:midpoint`);
    previous = { grade, mid: r.midpointCents };
  }
  return issues;
}
export function validateSalaryOverride(raw: unknown): SalaryOverride {
  const parsed = salaryOverrideSchema.safeParse(raw);
  if (!parsed.success) throw new RewardMatrixError('invalid', 'Enter minimum, midpoint and maximum for each grade the structure sets.');
  if (!Object.keys(parsed.data.rows).length) throw new RewardMatrixError('invalid', 'Set at least one grade, or remove the structure.');
  const issues = salaryStructureIssues(parsed.data.rows);
  if (issues.length) throw new RewardMatrixError('invalid', `Check grade ${issues[0].split(':')[0]}: minimum must be below midpoint and midpoint below maximum, with midpoints rising by grade.`);
  return parsed.data as SalaryOverride;
}

/** The one resolution rule for a person's range (v42 rgOf): their company's range, else their business unit's, else
 *  the group's. Used by the Data Centre structure editor and handed to the engine's ranges by the review owner. */
export function resolveRewardSalaryRange(grade: string, structures: { company?: SalaryOverride | null; businessUnit?: SalaryOverride | null; group: Record<string, SalaryRange | undefined> }):
  { range: SalaryRange; source: 'company' | 'businessUnit' | 'group' } | null {
  const own = structures.company?.rows[grade];
  if (own) return { range: own, source: 'company' };
  const unit = structures.businessUnit?.rows[grade];
  if (unit) return { range: unit, source: 'businessUnit' };
  const group = structures.group[grade];
  return group ? { range: group, source: 'group' } : null;
}
/** The engine's `policy.ranges` for one company and business unit, resolved grade by grade. */
export function resolvedRewardRanges(structures: Parameters<typeof resolveRewardSalaryRange>[1]): Record<string, [number, number, number]> {
  return Object.fromEntries(MATRIX_GRADES.flatMap(grade => { const r = resolveRewardSalaryRange(grade, structures); return r ? [[grade, [r.range.minimumCents, r.range.midpointCents, r.range.maximumCents] as [number, number, number]]] : []; }));
}
export const BONUS_COLUMNS = performances;
