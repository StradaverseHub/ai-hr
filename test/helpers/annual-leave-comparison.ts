/**
 * Board 54667f1a, part 1: ONE STORY OF ANNUAL LEAVE, TOLD BY THE REAL ENGINES, FOR A COMPARISON.
 *
 * Other leave types may earn over the year now, through the code that until then served Annual Leave alone. The promise is that
 * Annual Leave changes in nothing: not a figure, not a message a run gives back, not a statement sent to the database. This story
 * walks Annual Leave, in every earning method, leave cycle and limit, through the previews, Generate Entitlement, the credit run,
 * a changed table, a changed method, a changed employee, the turn of the year and the balances HR reads, and writes down what
 * each step answered and how many statements it sent.
 *
 * test/fixtures/annual-leave-before-54667f1a.json is what it wrote on 3ac52d87a2, the commit before this item. It is never
 * regenerated: it uses only what existed then, so this file compiles and runs on both. Ids become names, times are left out, and
 * lists are sorted, so two runs of the same code write the same. The file keeps the ledger in full and a fingerprint of every
 * other answer, which is long. All names are invented.
 */
import { createHash } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { vi } from 'vitest';
import { setLeaveTypeRules } from '../../core/admin';
import { accrueEarnedLeave, reprojectEntitlementForEmployment } from '../../core/leave';
import { previewLeaveGeneration, runLeaveGeneration } from '../../core/leave-generation';
import { leaveEntitlementBreakdown, leaveEntitlementBreakdowns } from '../../core/read';
import * as schema from '../../db/schema';
import { owner, type Base } from '../harness';
import { observeStatements } from './statement-observer';
import { everyone, untilMonthWorld } from './until-month-world';

type TypeValues = Partial<typeof schema.leaveType.$inferInsert>;
type Method = 'grant_on_hire_prorated' | 'earned_monthly' | 'earned_daily' | 'earned_yearly_end';
const BANDS = [{ from: 0, to: 0.49, result: 0 }, { from: 0.5, to: 1, result: 1 }];

/** What Annual Leave is set to, and the method HR moves it to in August. */
export const STORIES: { name: string; values: TypeValues; then: Method; by?: 'sole table' }[] = [
  { name: 'up front, calendar year, carries 5', values: { accrualMethod: 'grant_on_hire_prorated', yearCycleOverride: 'c2c', carryForwardMax: '5' }, then: 'earned_monthly' },
  { name: 'up front, never set, by code', values: { accrualMethod: null, role: null }, then: 'earned_daily' },
  { name: 'monthly on the 1st, up to 9 days', values: { accrualMethod: 'earned_monthly', accrualDay: 1, yearCycleOverride: 'c2c', maxBalanceDays: '9', carryForwardMax: '3' }, then: 'grant_on_hire_prorated' },
  { name: 'monthly on the last day, anniversary year', values: { accrualMethod: 'earned_monthly', accrualDay: 31, yearCycleOverride: 'a2a' }, then: 'earned_daily' },
  { name: 'monthly, anniversary to calendar', values: { accrualMethod: 'earned_monthly', accrualDay: 15, yearCycleOverride: 'a2c', carryForwardMax: '4' }, then: 'earned_yearly_end' },
  { name: 'daily, rounded, one table only', values: { accrualMethod: 'earned_daily', yearCycleOverride: 'c2c', roundingMethod: 'custom', roundingBands: BANDS }, then: 'earned_monthly', by: 'sole table' },
  { name: 'daily, anniversary year', values: { accrualMethod: 'earned_daily', yearCycleOverride: 'a2a', carryForwardMax: '2' }, then: 'grant_on_hire_prorated' },
  { name: 'year end', values: { accrualMethod: 'earned_yearly_end', yearCycleOverride: 'c2c', carryForwardMax: '6' }, then: 'earned_monthly' },
  { name: 'quarterly, no longer offered', values: { accrualMethod: 'earned_quarterly', yearCycleOverride: 'c2c' }, then: 'grant_on_hire_prorated' },
  { name: 'on each joining anniversary, no longer offered', values: { accrualMethod: 'earned_yearly', yearCycleOverride: 'a2a' }, then: 'earned_yearly_end' },
];

/** Everybody in the story: the name, the joining date and the last day. */
export const PEOPLE: readonly [name: string, hiredOn: string, lastDay: string | null][] = [
  ['Long Service', '2019-06-01', null], ['Joiner', '2026-05-20', null], ['Leap Day', '2024-02-29', null],
  ['Left In September', '2022-03-01', '2026-09-15'], ['Leaves Next Year', '2023-11-10', '2027-01-31'],
];

export type Step = { step: string; statements: number; answer: string; since?: Since; received?: Received };

/** What a preview and a run answer since board fed8129b, beside all they answered then: one status for each employee (`person`), and
 *  the employees counted by it (`people`). A run also counts them by what came of it since 470dbc9d (`results`). Taken off by name and
 *  kept apart for the test to look at, so the recording still speaks for everything else a run answers: any other field that came,
 *  went or changed is a difference. */
export type Since = { people: unknown; statuses: unknown[]; results?: unknown };
/** What the balances say since board 80f9d462, beside all they said then: for each employee, when the days are received
 *  (`derivation.earned.received`), for the sentence in Leave Details. Taken off by name and kept apart as well. */
export type Received = Record<string, unknown>;
type Balance = { derivation?: { earned?: { received?: unknown } } };
function apart(answer: unknown): { then: unknown; since?: Since; received?: Received } {
  if (typeof answer !== 'object' || answer === null) return { then: answer };
  const run = answer as { people?: unknown; employees?: unknown; results?: unknown };
  if (!('people' in run) || !Array.isArray(run.employees)) {
    const balances = Object.entries(answer as Record<string, Balance | null>);
    if (balances.length === 0 || !balances.every(([, one]) => one?.derivation?.earned && 'received' in one.derivation.earned)) return { then: answer };
    const said: Received = {};
    const then = Object.fromEntries(balances.map(([name, one]) => {
      const { received, ...earned } = one!.derivation!.earned!;
      said[name] = received;
      return [name, { ...one, derivation: { ...one!.derivation, earned } }];
    }));
    return { then, received: said };
  }
  const { people, results, ...then } = run;
  const statuses: unknown[] = [];
  const employees = (run.employees as Record<string, unknown>[]).map(({ person, ...e }) => { statuses.push(person); return e; });
  return { then: { ...then, employees }, since: { people, statuses, ...('results' in run ? { results } : {}) } };
}

/** Tells one story on an empty database. The caller restores the clock. `hired` runs once everybody is there, before the first step. */
export async function tellStory(b: Base, story: (typeof STORIES)[number], hired: () => Promise<unknown> = async () => {}): Promise<Step[]> {
  const at = (day: string) => vi.setSystemTime(new Date(`${day}T12:00:00+08:00`));
  const w = untilMonthWorld(b), names = new Map<string, string>([[b.tenantId, 'account'], [b.companyId, 'company'], [b.deptA, 'department'], [w.annual, 'annual']]);
  const steps: Step[] = [];
  const plain = (value: unknown): unknown => {
    if (value instanceof Date) return 'a time';
    if (typeof value === 'number') return Math.round(value * 1e6) / 1e6;
    if (typeof value === 'string') {
      return value
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => names.get(id) ?? 'an id')
        .replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d[\d:.]*(Z|[+-]\d\d(:?\d\d)?)?/g, 'a time')
        .replace(/um_[0-9a-f]+@t\.local/g, 'an address')
        // seedEntitlement (test/harness.ts) gives every table a name of its own.
        .replace(/\bfixture [0-9a-f]{8} /g, 'fixture ');
    }
    if (value instanceof Map) return plain([...value.entries()]);
    if (value instanceof Set) return plain([...value]);
    if (Array.isArray(value)) return value.map(plain).sort((x, y) => (JSON.stringify(x) ?? '').localeCompare(JSON.stringify(y) ?? '', 'en'));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [String(plain(k)), plain(v)] as const).filter(([, v]) => v !== undefined).sort(([x], [y]) => (x < y ? -1 : 1)));
    }
    return value;
  };
  const step = async (name: string, day: string, work: () => Promise<unknown>) => {
    at(day);
    const seen = await observeStatements(() => work().catch((e: unknown) => ({ refused: e instanceof Error ? `${e.name}: ${e.message}` : String(e) })));
    const { then, since, received } = apart(seen.result);
    steps.push({ step: `${day} ${name}`, statements: seen.statements.length, answer: JSON.stringify(plain(then)) ?? 'undefined', since, received });
  };

  at('2026-01-05');
  const table = await w.monthlyAnnual(12, { role: 'annual', ...story.values }, story.by ?? 'rule');
  names.set(table.lineageId, 'table');
  const ids: string[] = [];
  for (const [name, hiredOn, terminatedOn] of PEOPLE) {
    const id = await w.hire(`Fictional ${name}`, hiredOn, terminatedOn);
    names.set(id, name);
    const [row] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, id));
    names.set(row!.personId, `${name}, the person`);
    ids.push(id);
  }
  await hired();
  const preview = (year: number, over = {}) => () => previewLeaveGeneration(w.ctx, everyone(undefined, { year, ...over }));
  const generate = (year: number, over = {}) => () => runLeaveGeneration(w.ctx, everyone(undefined, { year, ...over }));
  const credit = (asOf: string, dryRun = false) => () => accrueEarnedLeave(w.ctx, { asOf, dryRun });
  const each = async (work: (id: string) => Promise<unknown>) => {
    const out: Record<string, unknown> = {};
    for (const id of ids) out[names.get(id)!] = await work(id);
    return out;
  };
  const recalculate = () => each((employmentId) => reprojectEntitlementForEmployment(w.ctx, { employmentId, trigger: 'comparison' }));
  const balances = (asOf: string) => () => each((id) => leaveEntitlementBreakdown(w.ctx, id, w.annual, asOf, 'en', { derivation: true }));

  await step('balances before anything is given', '2026-03-10', balances('2026-03-10'));
  await step('preview of the year', '2026-03-10', preview(2026));
  await step('Generate Entitlement', '2026-03-10', generate(2026));
  await step('Generate Entitlement again', '2026-03-10', generate(2026));
  await step('balances', '2026-03-10', balances('2026-03-10'));
  await step('credit run, rehearsed', '2026-06-30', credit('2026-06-30', true));
  await step('credit run', '2026-06-30', credit('2026-06-30'));
  await step('credit run again', '2026-06-30', credit('2026-06-30'));
  await step('preview until April', '2026-06-30', preview(2026, { untilMonth: 4 }));
  await owner.db.update(schema.entitlementTemplate).set({ serviceBands: [{ fromYears: 0, toYears: null, days: 16 }] }).where(eq(schema.entitlementTemplate.lineageId, table.lineageId));
  await step('recalculation after the table went up', '2026-07-05', recalculate);
  await step('credit run after the table went up', '2026-07-31', credit('2026-07-31'));
  await step(`method changed to ${story.then}`, '2026-08-10', () => setLeaveTypeRules(w.ctx, { id: w.annual, accrualMethod: story.then, accrualDay: story.then === 'earned_monthly' ? 1 : null }));
  await step('balances after the method changed', '2026-08-10', balances('2026-08-10'));
  await step('Generate Entitlement after the method changed', '2026-08-11', generate(2026));
  await step('credit run after the method changed', '2026-08-31', credit('2026-08-31'));
  await owner.db.update(schema.entitlementTemplate).set({ serviceBands: [{ fromYears: 0, toYears: 5, days: 10 }, { fromYears: 5, toYears: null, days: 14 }] }).where(eq(schema.entitlementTemplate.lineageId, table.lineageId));
  await step('recalculation after the table went down', '2026-10-01', recalculate);
  await step('credit run at the end of the year', '2026-12-31', credit('2026-12-31'));
  await step('balances at the end of the year', '2026-12-31', balances('2026-12-31'));
  await step('preview of the next year', '2027-01-05', preview(2027));
  await step('Generate Entitlement for the next year', '2027-01-05', generate(2027));
  await step('credit run in the next year', '2027-02-28', credit('2027-02-28'));
  await step('preview of the past year', '2027-02-28', preview(2026));
  await step('balances in the next year', '2027-02-28', balances('2027-02-28'));
  await step('balances in the next year, read together', '2027-02-28', () => each((id) => leaveEntitlementBreakdowns(w.ctx, id, [{ leaveTypeId: w.annual, asOf: '2027-02-28' }, { leaveTypeId: w.annual, asOf: '2026-12-31' }])));
  const ledger = await owner.db.select({ who: schema.leaveLedger.employmentId, days: schema.leaveLedger.days, on: schema.leaveLedger.effectiveOn, type: schema.leaveLedger.entryType, reason: schema.leaveLedger.reason })
    .from(schema.leaveLedger).orderBy(asc(schema.leaveLedger.effectiveOn));
  steps.push({ step: LEDGER, statements: 0, answer: JSON.stringify(plain(ledger.map((r) => `${names.get(r.who)}: ${r.days} on ${r.on} ${r.type} ${r.reason ?? ''}`))) });
  const events = await owner.db.select({ type: schema.domainEvent.eventType, payload: schema.domainEvent.payload }).from(schema.domainEvent);
  steps.push({ step: EVENTS, statements: 0, answer: JSON.stringify(plain(events.filter((e) => /^leave/.test(e.type)))) });
  return steps;
}

/** What the file keeps of one step. */
export type Kept = [story: string, step: string, statements: number, answer: string];
export const LEDGER = 'every ledger row';
export const EVENTS = 'every event of a run or a recalculation';
export const kept = (story: string, s: Step): Kept =>
  [story, s.step, s.statements, s.step === LEDGER ? s.answer : createHash('sha256').update(s.answer).digest('hex').slice(0, 20)];
