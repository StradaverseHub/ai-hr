/**
 * Board 10581fd1 (approved plan, point C): HOW LONG ONE SAVE OF A LEAVE TYPE HOLDS THE LEAVE SETTINGS, on the fictional group of 71
 * companies and 1,000 employees, with 16 entitlement tables in use.
 *
 * Leave applications and decisions ask for the same settings without waiting and are refused as busy while a Save holds them, so
 * what counts is the time from the lock to the end of the transaction: measured from the moment the lock is given to the moment the
 * Save has answered, for one step's cards as they were saved before, and for every card of every step together. The statements are
 * counted too: they grow with the cards HR changed, and never with employees, companies or tables. Every measurement is one
 * `ONE_SAVE_LOCK {json}` line. All names are invented.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const at = vi.hoisted(() => ({ locked: null as number | null, session: undefined as unknown }));
vi.mock('../core/leave-dependency-lock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../core/leave-dependency-lock')>();
  return {
    ...actual,
    lockLeaveDependencyConfigurationWaitTx: vi.fn(async (...args: Parameters<typeof actual.lockLeaveDependencyConfigurationWaitTx>) => {
      await actual.lockLeaveDependencyConfigurationWaitTx(...args);
      at.locked ??= performance.now();
    }),
  };
});

import { createEligibilityRule, createEntitlementTemplate, updateEntitlementTemplate } from '../core/entitlement-template';
import { saveLeaveTypeTab, type LeaveTypeTabCommand } from '../core/leave-type-tab-save';
import { LEAVE_TYPE_TAB_MAX_CARDS } from '../lib/leave-type-card-fields';
import * as schema from '../db/schema';
import { searchEntitlementSelection } from '../packs/leave/service';
import type { SessionContext } from '../db/client';
import type { LeaveTypeCardDrawn } from '../core/leave-type-tab-save';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { grade } from './helpers/leave-benefit-date-fixture';
import { drawnPage } from './helpers/leave-one-save-10581fd1';
import { createStoredTemplate } from './helpers/older-approval-sources';
import { observeStatements } from './helpers/statement-observer';
import { measureAgainWhenSlow } from './helpers/timing-retake';

const TABLES = 16;
/** One step's Save took 0.28 s at most on this installation's size when it was measured for PR 815. A ceiling for a shared runner. */
const HELD_MS = 900;
let b: Base, fixture: ScaleFixture, hr: SessionContext;
const lineages: string[] = [], grades: string[] = [];
const reasons: string[] = [], items: string[] = [], workflows: string[] = [];

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  hr = fixture.personas.group;
  for (let i = 0; i < TABLES; i += 1) {
    grades.push(await grade({ b }, `FG${i}`));
    const { lineageId } = await createEntitlementTemplate(hr, { leaveTypeId: b.annualLeaveTypeId, name: `Fictional Table ${i}`, serviceBands: [{ fromYears: 0, toYears: 5, days: 12 + i }, { fromYears: 5, toYears: null, days: 16 + i }], validFrom: '2020-01-01' });
    await createEligibilityRule(hr, { name: `Fictional Table ${i} rule`, templateLineageId: lineageId, criteria: { gradeIds: [grades[i]!] }, validFrom: '2020-01-01' });
    // A superseded version of each, as tables that are corrected over the years have.
    await updateEntitlementTemplate(hr, { lineageId, validFrom: '2024-01-01', serviceBands: [{ fromYears: 0, toYears: null, days: 14 + i }] });
    lineages.push(lineageId);
  }
  await owner.client`update employment e set grade_id = (${grades}::uuid[])[1 + x.n % ${TABLES}] from (select id, row_number() over (order by id) as n from employment where tenant_id = ${b.tenantId}::uuid) x where x.id = e.id`;
  await owner.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on)
    select tenant_id, id, ${b.annualLeaveTypeId}::uuid, 'accrual', 12, '2026-01-01' from employment where tenant_id = ${b.tenantId}::uuid`;
  for (const name of ['Fictional family matter', 'Fictional moving house']) reasons.push((await owner.db.insert(schema.leaveReason).values({ tenantId: b.tenantId, name }).returning({ id: schema.leaveReason.id }))[0]!.id);
  for (const [code, kind] of [['FDEDA', 'deduction'], ['FDEDB', 'deduction'], ['FENCA', 'allowance'], ['FENCB', 'allowance']] as const)
    items.push((await owner.db.insert(schema.payComponent).values({ tenantId: b.tenantId, code, name: `Fictional ${code}`, kind } as typeof schema.payComponent.$inferInsert).returning({ id: schema.payComponent.id }))[0]!.id);
  for (const name of ['Fictional HR only', 'Fictional HR alone'])
    workflows.push((await createStoredTemplate(hr, { name, description: null, levels: [{ kind: 'hr_admin' as const, employmentId: null, alternates: [] }] })).id);
  await owner.db.execute(sql`analyze`);
}, 300_000);
afterAll(closeAll);

/** 45febbb2 — the employees of the table that is saved with them: its Job Grade, without one of them, and the figures HR saw for that. */
type EmployeesOfTable = { lineageId: string; selection: Extract<LeaveTypeTabCommand, { kind: 'selection' }>['selection']; basis: string };
async function employeesOfTable(n: number): Promise<EmployeesOfTable> {
  const i = (n + 1) % TABLES, lineageId = lineages[i]!;
  const [one] = await owner.client<{ id: string }[]>`select id from employment where grade_id = ${grades[i]!}::uuid order by id limit 1`;
  const selection = { mode: 'criteria' as const, criteria: { gradeIds: [grades[i]!] }, takeOut: [one!.id] };
  return { lineageId, selection, basis: (await searchEntitlementSelection(hr, { templateLineageId: lineageId, selection, figuresOnly: true })).check!.basis };
}

/** Every card of Annual Leave, each with a change; `n` makes the next round another change. */
function everyCard(n: number, employees: EmployeesOfTable = { lineageId: lineages[(n + 1) % TABLES]!, selection: null!, basis: '' }): { step: 'basic' | 'policy' | 'application' | 'tables'; command: LeaveTypeTabCommand }[] {
  const id = b.annualLeaveTypeId, name = 'Annual Leave';
  const type = (params: Record<string, unknown>, identity = false): LeaveTypeTabCommand => ({ kind: 'type', identity, params: { id, name, a2cInBackground: true, ...params } as never });
  const [one, two] = [lineages[n % TABLES]!, lineages[(n + 1) % TABLES]!];
  return [
    { step: 'basic', command: type({ name: `Annual Leave ${n}`, color: null, icon: null }, true) },
    { step: 'basic', command: type({ approvalTemplateId: workflows[n % 2]! }) },
    { step: 'basic', command: type({ perDateApproval: n % 2 === 0 }) },
    { step: 'policy', command: type({ yearCycleOverride: n % 2 === 0 ? 'a2a' : 'c2c' }) },
    { step: 'policy', command: { kind: 'rules', params: { id, accrualMethod: n % 2 === 0 ? 'earned_monthly' : 'earned_daily', accrualDay: n % 2 === 0 ? 1 : null, startEarning: true } } },
    { step: 'policy', command: { kind: 'schedule', settings: { enabled: true, hour: n % 24, existing: true, newJoiners: true } } },
    { step: 'policy', command: { kind: 'proration', ticks: { joiners: n % 2 === 0, leavers: true } } },
    { step: 'policy', command: { kind: 'unpaidLeave', params: { id, name, allowUnpaid: { ticked: n % 2 === 0, under: 'balance' }, a2cInBackground: true }, payItemId: items[n % 2]! } },
    { step: 'policy', command: { kind: 'negativeBalance', params: { id, name, allowNegativeBalance: true, maxNegativeBalance: 1 + (n % 5), a2cInBackground: true }, payItemId: items[n % 2]! } },
    { step: 'policy', command: { kind: 'resignationPayItems', payItemIds: { encashment: items[2 + (n % 2)]!, overtaken: items[n % 2]! } } },
    { step: 'application', command: type({ minDaysPerApplication: n % 2 === 0 ? 0.5 : 1, maxConsecutiveDays: 5 + (n % 5), maxConsecutiveUnit: 'working_days', maxDaysPerLeaveYear: 10 + n, maxDaysPeriod: 'leave_year' }) },
    { step: 'application', command: type({ requiresDocument: n % 2 === 0 }) },
    { step: 'application', command: type({ mandatoryAfterDays: 1 + (n % 5), allowedMimeTypes: ['application/pdf'], maxDocBytes: 1024 * 1024 * (1 + (n % 5)), hrRemarkRequired: n % 2 === 0 }) },
    { step: 'application', command: type({ leaveReason: { setting: 'required', reasonIds: [reasons[n % 2]!] } }) },
    { step: 'application', command: type({ customMessages: { applyNotice: `Fictional notice ${n}.` } }) },
    { step: 'application', command: type({ employeeCancelApproved: true, cancelNoticeDays: n % 7, cancelAutoApprove: false, cancelNotify: n % 2 === 0 }) },
    { step: 'application', command: type({ minAdvanceDays: 1 + (n % 5), minAdvanceDayType: 'calendar_days' }) },
    { step: 'application', command: type({ backdatingLimitDays: 1 + (n % 5) }) },
    { step: 'application', command: type({ dayTypeInclusion: { restDay: n % 2 === 0 } }) },
    { step: 'application', command: type({ counting: 'working_days' }) },
    { step: 'application', command: type({ halfShiftFullDeduction: n % 2 === 0 }) },
    { step: 'tables', command: { kind: 'defaultTable', templateLineageId: one } },
    { step: 'tables', command: { kind: 'table', params: { lineageId: two, name: `Fictional Table ${(n + 1) % TABLES}`, serviceBands: [{ fromYears: 0, toYears: null, days: 10 + n }], validFrom: '2024-01-01', carry: undefined } } },
    { step: 'tables', command: { kind: 'selection', templateLineageId: employees.lineageId, selection: employees.selection, basis: employees.basis } },
  ];
}

let round = 0;
async function measure(label: string, pick: (step: string) => boolean) {
  round += 1;
  const employees = pick('tables') ? await employeesOfTable(round) : undefined;
  const commands = everyCard(round, employees).filter((card) => pick(card.step)).map((card) => card.command);
  const page = await drawnPage(hr, b.annualLeaveTypeId);
  const drawn: LeaveTypeCardDrawn[] = commands.map(() => ({ fields: Object.keys(page), values: page }));
  at.locked = null;
  const observed = await observeStatements(async () => ({ outcome: await saveLeaveTypeTab(hr, { leaveTypeId: b.annualLeaveTypeId, commands, drawn }), at: performance.now() }));
  if (!observed.result.outcome.ok) throw new Error(`${label}: ${observed.result.outcome.failures.map((f) => `${f.index} ${String(f.error)}`).join('; ')}`);
  expect(at.locked, 'the settings were locked').not.toBeNull();
  const measured = { label, cards: commands.length, heldMs: Math.round(observed.result.at - at.locked!), statements: observed.statements.length, transactions: observed.transactions };
  console.log('ONE_SAVE_LOCK ' + JSON.stringify(measured));
  expect(measured.transactions).toBe(1);
  return measured;
}

describe('10581fd1 · how long one Save holds the leave settings', () => {
  it('every card of every step together: as many as the screen has, one transaction, and a time nobody waits for', async () => {
    expect(everyCard(1)).toHaveLength(LEAVE_TYPE_TAB_MAX_CARDS);
    const steps = ['basic', 'policy', 'application', 'tables'] as const;
    const before: Record<string, number> = {};
    for (let i = 0; i < 3; i += 1) for (const step of steps) before[step] = Math.min(before[step] ?? Infinity, (await measure(`one step: ${step}`, (s) => s === step)).heldMs);
    let all: Awaited<ReturnType<typeof measure>> | null = null;
    await measureAgainWhenSlow('every step', async (within) => {
      for (let i = 0; i < 3; i += 1) {
        const one = await measure('every step', () => true);
        if (all === null || one.heldMs < all.heldMs) all = one;
      }
      within('the leave settings are held, ms', all!.heldMs, HELD_MS);
    });
    console.log('ONE_SAVE_LOCK ' + JSON.stringify({ label: 'summary', oneStep: before, everyStep: all!.heldMs }));
    // No more than the steps cost one after another: nothing is asked twice, and nothing for each employee.
    expect(all!.statements).toBeLessThanOrEqual(12 * LEAVE_TYPE_TAB_MAX_CARDS);
  }, 300_000);
});
