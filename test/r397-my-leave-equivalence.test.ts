/**
 * r397 — MY LEAVE (app/leave/page.tsx) RENDERS FASTER, AND NOT ONE FIGURE MOVED.
 *
 * The page's reads were a sequential chain of ~200 statements. r397 runs the independent ones concurrently
 * (app/leave/my-leave-data.ts) and removes per-leave-type re-reads inside the dashboard. Leave balances are
 * money-adjacent, so the proof is equivalence, not a spot check:
 *
 *   (1) For every employee and configuration below, `loadMyLeave` (the page's loader, new) returns a
 *       structure DEEP-EQUAL to `loadMyLeaveBefore` (test/fixtures/r397-leave-before.ts — the page's reads
 *       as they were, verbatim, sequential, against the pre-r397 kernel functions).
 *   (2) The statement count of one load is pinned, with its breakdown, so a reintroduced N+1 fails here.
 *
 * Configurations: an earned-accrual ANNUAL type with a prior-year carry forward, an approved and a pending
 * request (the pending one a HALF DAY), Sick with an entitlement template, Replacement Leave with the toil
 * module ON (a ledger credit and a PENDING claim), a shared leave group over two member types, a HIDDEN and
 * an ARCHIVED type with ledger rows, an anniversary-cycle type; an employee with TWO employments (rehired,
 * history on the first); an employee with nothing at all; the leave-year selector on an earlier year, on a
 * malformed value and on the current year; a non-English locale.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const nodeFs = await import('node:fs');
  const cache = new Map<string, unknown>();
  const messages = (locale: string) => {
    if (!cache.has(locale)) cache.set(locale, JSON.parse(nodeFs.readFileSync(`messages/${locale}.json`, 'utf8')));
    return cache.get(locale) as Record<string, unknown>;
  };
  return {
    getTranslations: async (arg: string | { locale?: string; namespace?: string }) =>
      createTranslator({
        locale: 'en',
        messages: messages('en'),
        namespace: (typeof arg === 'string' ? arg : arg.namespace) as never,
      }),
    getLocale: async () => 'en',
  };
});

import * as schema from '../db/schema';
import { client, type SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { decideLeave, requestLeave } from '../core/leave';
import { myEmployment } from '../core/read';
import { todayInKualaLumpur } from '../lib/hr-date';
import { setToilPolicy } from '../core/toil';
import { createEntitlementTemplate } from '../core/entitlement-template';
import { leaveEntitlementBreakdown, leaveEntitlementBreakdowns } from '../core/read';
import { leaveTypeApplySummary, leaveTypeApplySummaries } from '../core/leave';
import { loadMyLeaveBefore } from './fixtures/r397-leave-before';
import { loadMyLeave } from '../app/leave/my-leave-data';
<<<<<<< ours
import { withStagedHomeReads } from '../core/calendar-window-inputs';
=======
import { listActiveLeaveReasons } from '../core/leave-reason';
>>>>>>> theirs
import {
  adminCtx,
  closeAll,
  createAppUser,
  entitledCtx,
  migrateTestDb,
  owner,
  resetDb,
  seedBase,
  seedEntitlement,
  setModule,
  type Base,
} from './harness';

const TODAY = todayInKualaLumpur();
const YEAR = Number(TODAY.slice(0, 4));
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

let b: Base;
type Emp = { personId: string; employmentId: string; ctx: SessionContext };
const emps: Record<string, Emp> = {};

/** Every statement the app pool sends (BEGIN/COMMIT bookkeeping excluded), in order. */
async function captureQueries<T>(fn: () => Promise<T>): Promise<{ result: T; statements: string[] }> {
  const sqlClient = client as unknown as { options: { debug?: unknown } };
  const statements: string[] = [];
  sqlClient.options.debug = (_id: number, str: string) => {
    const s = str.trim().toLowerCase();
    if (/^(begin|commit|rollback|savepoint|release)/.test(s)) return;
    statements.push(str.trim());
  };
  try {
    const result = await fn();
    return { result, statements };
  } finally {
    sqlClient.options.debug = undefined;
  }
}

async function leaveType(values: Partial<typeof schema.leaveType.$inferInsert>): Promise<string> {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({
      tenantId: b.tenantId,
      code: `R397_${randomUUID().slice(0, 8).toUpperCase()}`,
      name: `Type ${randomUUID().slice(0, 6)}`,
      paid: true,
      counting: 'calendar_days',
      visibleToEmployee: true,
      allowNegativeBalance: true,
      ...values,
    })
    .returning({ id: schema.leaveType.id });
  return row.id;
}

const ledger = (
  employmentId: string,
  leaveTypeId: string,
  entryType: 'accrual' | 'debit' | 'adjustment' | 'in_lieu_accrual',
  days: number,
  effectiveOn: string,
) =>
  owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId,
    employmentId,
    leaveTypeId,
    entryType,
    days: days.toFixed(2),
    effectiveOn,
  });

async function employeeCtx(personId: string): Promise<SessionContext> {
  const base = await entitledCtx(b, ['employee']);
  return {
    tenantId: b.tenantId,
    userId: await createAppUser(b.tenantId, personId, 'employee'),
    personId,
    roles: ['employee'],
    entitlements: base.entitlements,
  };
}

async function hire(name: string, hiredOn: string, personId?: string) {
  const e = await hireEmployee(adminCtx(b), {
    person: personId ? { id: personId } : { fullName: name, primaryEmail: `r397_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn,
  } as Parameters<typeof hireEmployee>[1]);
  return e;
}

const types: Record<string, string> = {};
/** Days of the rich employee's approved Annual request (today+14 to +15), as booked. */
let approvedDays = 0;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  await setToilPolicy(adminCtx(b), {
    companyId: b.companyId,
    enabled: true,
    accrualBasis: 'hours_worked',
    expiryDays: 90,
    onExpiry: 'convert_to_pay',
    allowFirstScheduleEligible: true,
    autoAccrueOnApproval: false,
    carryForwardAtYearEnd: false,
    employeeRequestEnabled: true,
  });

  // ── The catalogue ────────────────────────────────────────────────────────────────────────────────
  types.annual = b.annualLeaveTypeId;
  await owner.db.update(schema.leaveType).set({ role: 'annual', essPlacement: 'primary', durations: ['full_day', 'half_day_am', 'half_day_pm'] }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  types.sick = await leaveType({ code: 'SICK', name: 'Sick Leave', essPlacement: 'primary' });
  // setToilPolicy already ensured the tenant's Replacement Leave type (core/toil.ts ensureReplacementLeaveType).
  const [repl] = await owner.db
    .select({ id: schema.leaveType.id })
    .from(schema.leaveType)
    .where(and(eq(schema.leaveType.tenantId, b.tenantId), sql`lower(${schema.leaveType.code}) = 'replacement'`));
  types.repl = repl.id;
  await owner.db.update(schema.leaveType).set({ role: 'replacement', visibleToEmployee: true }).where(eq(schema.leaveType.id, repl.id));
  types.sg1 = await leaveType({ code: 'CPL', name: 'Compassionate Leave' });
  types.sg2 = await leaveType({ code: 'MRG', name: 'Marriage Leave' });
  // bcf3c0ce (owner-approved plan) retired Employee Visibility: a type stored visible_to_employee = false is shown
  // like any other, so the fixture no longer carries a 'hidden' type (it would be an eleventh card, not a hidden one).
  types.archived = await leaveType({ code: 'OLD', name: 'Retired Leave', archivedAt: new Date(`${YEAR - 1}-06-01T00:00:00Z`) } as never);
  types.a2a = await leaveType({ code: 'STUDY', name: 'Study Leave', yearCycleOverride: 'a2a' });
  types.unpaid = await leaveType({ code: 'UNPAID', name: 'Unpaid Leave', paid: false });
  // A type that BORROWS Annual Leave's balance (Balance Deduction Source): its pending days reserve Annual's.
  types.borrower = await leaveType({ code: 'EMERG', name: 'Emergency Leave', balanceSourceTypeId: b.annualLeaveTypeId });
  // A type with ONE table and NO rule (the sole-table path) and one whose only rule points at another company
  // (no_eligibility_match, which reads the eligibility explanation) — the resolver's two short-circuit shapes.
  types.sole = await leaveType({ code: 'HOSP', name: 'Hospitalisation Leave' });
  types.nomatch = await leaveType({ code: 'MAT', name: 'Maternity Leave' });
  await createEntitlementTemplate(adminCtx(b), {
    leaveTypeId: types.sole,
    name: 'Hospitalisation table',
    serviceBands: [{ fromYears: 0, toYears: null, days: 60 }],
    validFrom: `${YEAR - 3}-01-01`,
  });
  const [otherCo] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Other Sdn Bhd' }).returning({ id: schema.company.id });
  await seedEntitlement(adminCtx(b), { leaveTypeId: types.nomatch, annualDays: 60, companyId: otherCo.id, validFrom: `${YEAR - 3}-01-01` });
  await seedEntitlement(adminCtx(b), { leaveTypeId: types.sick, annualDays: 14, validFrom: `${YEAR - 3}-01-01` });
  await seedEntitlement(adminCtx(b), { leaveTypeId: types.annual, annualDays: 14, validFrom: `${YEAR - 3}-01-01` });
  const [grp] = await owner.db
    .insert(schema.leaveSharedGroup)
    .values({ tenantId: b.tenantId, name: 'Special Leave', totalLimitDays: '5.00', maxDaysPerApplication: '3.00', essPlacement: 'secondary' } as never)
    .returning({ id: schema.leaveSharedGroup.id });
  await owner.db.insert(schema.leaveSharedGroupMember).values([
    { tenantId: b.tenantId, groupId: grp.id, leaveTypeId: types.sg1 },
    { tenantId: b.tenantId, groupId: grp.id, leaveTypeId: types.sg2 },
  ]);

  // ── Rich: every kind of row ──────────────────────────────────────────────────────────────────────
  const rich = await hire('Rich Employee', `${YEAR - 3}-01-15`);
  // cc6006e7: with no salary on record a Replacement Credit is held and the request is not offered.
  await setCompensation(adminCtx(b), { employmentId: rich.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: `${YEAR - 3}-01-15` });
  emps.rich = { ...rich, ctx: await employeeCtx(rich.personId) };
  const r = rich.employmentId;
  await ledger(r, types.annual, 'accrual', 12, `${YEAR - 1}-01-01`);
  await ledger(r, types.annual, 'debit', -4, `${YEAR - 1}-03-10`);
  await ledger(r, types.annual, 'adjustment', 3, `${YEAR}-01-01`); // carry forward from last year
  await ledger(r, types.annual, 'accrual', 14, `${YEAR}-01-01`);
  await ledger(r, types.sick, 'accrual', 14, `${YEAR}-01-01`);
  await ledger(r, types.repl, 'in_lieu_accrual', 2, addDays(TODAY, -10));
  await ledger(r, types.sg1, 'accrual', 3, `${YEAR}-01-01`);
  await ledger(r, types.sg2, 'accrual', 3, `${YEAR}-01-01`);
  await ledger(r, types.archived, 'accrual', 2, `${YEAR - 1}-01-01`);
  await ledger(r, types.a2a, 'accrual', 4, `${YEAR - 1}-01-15`);
  await ledger(r, types.sole, 'accrual', 60, `${YEAR}-01-01`);
  await ledger(r, types.nomatch, 'accrual', 1, `${YEAR}-01-01`);
  await ledger(r, types.annual, 'accrual', 1.5, `${YEAR}-02-01`); // a later grant inside the cycle
  // An approved full day (admin files it — no backdating gate), a pending HALF DAY, a pending shared-group day.
  const appr = await requestLeave(adminCtx(b), { employmentId: r, leaveTypeId: types.annual, startDate: addDays(TODAY, 14), endDate: addDays(TODAY, 15), today: TODAY });
  await decideLeave(adminCtx(b), { leaveRequestId: appr.leaveRequestId, decision: 'approved' });
  approvedDays = Number(appr.days);
  await requestLeave(adminCtx(b), { employmentId: r, leaveTypeId: types.annual, startDate: addDays(TODAY, 30), endDate: addDays(TODAY, 30), durationType: 'half_day_am', today: TODAY });
  await requestLeave(adminCtx(b), { employmentId: r, leaveTypeId: types.sg1, startDate: addDays(TODAY, 40), endDate: addDays(TODAY, 40), today: TODAY });
  // A pending request on the BORROWER: it reserves Annual Leave's balance.
  await requestLeave(adminCtx(b), { employmentId: r, leaveTypeId: types.borrower, startDate: addDays(TODAY, 60), endDate: addDays(TODAY, 61), today: TODAY });
  const rej = await requestLeave(adminCtx(b), { employmentId: r, leaveTypeId: types.sick, startDate: addDays(TODAY, 50), endDate: addDays(TODAY, 50), today: TODAY });
  await decideLeave(adminCtx(b), { leaveRequestId: rej.leaveRequestId, decision: 'rejected', rejectReason: 'Clash' });
  // A PENDING replacement claim.
  await owner.db.insert(schema.replacementLeaveRequest).values({
    tenantId: b.tenantId,
    employmentId: r,
    unit: 'day',
    totalDays: '1.00',
    submittedOn: addDays(TODAY, -2),
    status: 'pending',
  } as never);

  // ── Rehired: two employments, history on the terminated first one ────────────────────────────────
  const first = await hire('Rehired Employee', `${YEAR - 4}-02-01`);
  await ledger(first.employmentId, types.annual, 'accrual', 10, `${YEAR - 3}-01-01`);
  const old = await requestLeave(adminCtx(b), { employmentId: first.employmentId, leaveTypeId: types.annual, startDate: addDays(TODAY, 3), endDate: addDays(TODAY, 3), today: TODAY });
  await decideLeave(adminCtx(b), { leaveRequestId: old.leaveRequestId, decision: 'approved' });
  await owner.db.update(schema.employment).set({ terminatedOn: `${YEAR - 1}-12-31` }).where(eq(schema.employment.id, first.employmentId));
  const second = await hire('Rehired Employee', `${YEAR}-01-01`, first.personId);
  await ledger(second.employmentId, types.annual, 'accrual', 7, `${YEAR}-01-01`);
  await requestLeave(adminCtx(b), { employmentId: second.employmentId, leaveTypeId: types.sick, startDate: addDays(TODAY, 5), endDate: addDays(TODAY, 6), today: TODAY });
  emps.rehired = { ...second, personId: first.personId, ctx: await employeeCtx(first.personId) };

  // ── Empty: nothing at all ────────────────────────────────────────────────────────────────────────
  const empty = await hire('Empty Employee', addDays(TODAY, -3));
  emps.empty = { ...empty, ctx: await employeeCtx(empty.personId) };
}, 240_000);

afterAll(async () => {
  await closeAll();
});

type Case = { name: string; emp: string; sp: Record<string, string | string[]>; locale: string };
const CASES: Case[] = [
  { name: 'rich · no year', emp: 'rich', sp: {}, locale: 'en' },
  { name: 'rich · earlier leave year', emp: 'rich', sp: { leaveYear: String(YEAR - 1) }, locale: 'en' },
  { name: 'rich · current leave year written out', emp: 'rich', sp: { leaveYear: String(YEAR) }, locale: 'en' },
  { name: 'rich · malformed leave year', emp: 'rich', sp: { leaveYear: '20x6' }, locale: 'en' },
  { name: 'rich · a year with no rows', emp: 'rich', sp: { leaveYear: String(YEAR - 9) }, locale: 'en' },
  { name: 'rich · apply deep link with a filtered history', emp: 'rich', sp: { apply: '1', hStatus: 'approved', hType: [types.annual ?? ''] }, locale: 'en' },
  { name: 'rich · Malay', emp: 'rich', sp: {}, locale: 'ms' },
  { name: 'rehired · two employments', emp: 'rehired', sp: {}, locale: 'en' },
  { name: 'rehired · earlier leave year', emp: 'rehired', sp: { leaveYear: String(YEAR - 1) }, locale: 'en' },
  { name: 'empty · nothing at all', emp: 'empty', sp: {}, locale: 'en' },
];

async function inputs(c: Case) {
  const e = emps[c.emp];
  const me = await myEmployment(e.ctx);
  expect(me, `${c.name}: the employee resolves`).not.toBeNull();
  // `hType` is filled in after the catalogue exists.
  const sp: Case['sp'] = { ...c.sp, ...(c.sp.hType ? { hType: [types.annual] } : {}) };
  // The page hands over its whole address; the loader reads the leave year from it.
  return { session: e.ctx, scopeIds: [b.companyId], me: me!, sp: sp as { leaveYear?: string }, locale: c.locale, today: TODAY };
}

describe('r397 · the My Leave loader returns exactly what the sequential reads returned', () => {
  for (const c of CASES) {
    it(c.name, async () => {
      const p = await inputs(c);
      const before = await loadMyLeaveBefore(p);
      // c507f512 revision 5 — two answers the page did not have before: the days beside each leave type of the apply form,
      // and the credits behind Replacement Leave. They stand beside the figures, which are compared as they were.
      // 8c6b510b — a third: the reasons of the apply form, which the page read for itself after the loader.
      const { offerFacts, replacementCredits, leaveReasons, ...after } = await loadMyLeave(p);
      expect(after).toEqual(before);
      expect(leaveReasons).toEqual(await listActiveLeaveReasons(p.session));
      expect([...offerFacts.keys()].sort(), 'every type the person may apply for').toEqual(before.eligibleLeaveTypes.map((lt) => lt.id).sort());
      for (const [leaveTypeId, facts] of offerFacts) {
        const single = await leaveTypeApplySummary(p.session, { employmentId: p.me.employmentId, leaveTypeId });
        expect(facts.available, leaveTypeId).toBe(single.available);
      }
      const repl = offerFacts.has(types.repl) ? await leaveTypeApplySummary(p.session, { employmentId: p.me.employmentId, leaveTypeId: types.repl }) : null;
      if (repl && replacementCredits) expect(replacementCredits.credits.reduce((sum, c) => sum + c.remaining, replacementCredits.otherDays) - repl.pending).toBeCloseTo(repl.available, 2);
      // Non-vacuity: the rich cases really carry the configurations they claim to.
      if (c.emp === 'rich' && !c.sp.leaveYear) {
        expect(before.dashboard!.cards.length).toBeGreaterThanOrEqual(5);
        expect(before.replacementLedger, 'a Replacement Leave card ⇒ its ledger was read').not.toBeNull();
        expect(before.replacementRequests.some((q) => q.status === 'pending')).toBe(true);
        expect(before.sharedGroupBalances.length).toBe(1);
        expect(before.upcoming.length).toBeGreaterThanOrEqual(3);
        // 2 days of Replacement Leave with no credit on the register behind them, and a claim nobody has decided.
        expect(replacementCredits).toEqual({ leaveTypeId: types.repl, credits: [], otherDays: 2, waitingDays: 1 });
      }
    }, 60_000);
  }
});

describe('r397 · the batched per-type reads answer what the single reads answer, item for item', () => {
  it('leaveEntitlementBreakdowns = leaveEntitlementBreakdown for every type × several dates, both employments', async () => {
    const all = Object.values(types);
    const dates = [TODAY, `${YEAR}-12-31`, `${YEAR - 1}-12-31`, `${YEAR - 1}-06-30`, addDays(TODAY, 45)];
    for (const e of [emps.rich, emps.rehired, emps.empty]) {
      const items = all.flatMap((leaveTypeId) => dates.map((asOf) => ({ leaveTypeId, asOf })));
      const batched = await leaveEntitlementBreakdowns(e.ctx, e.employmentId, items, 'en');
      const single = [];
      for (const i of items) single.push(await leaveEntitlementBreakdown(e.ctx, e.employmentId, i.leaveTypeId, i.asOf, 'en'));
      expect(batched).toEqual(single);
      if (e === emps.rich) {
        // Non-vacuity: the comparison crossed every entitlement shape the resolver short-circuits on.
        const statuses = new Set(single.map((x) => x?.entitlementStatus));
        expect(statuses.has('no_eligibility_match'), [...statuses].join()).toBe(true);
        expect(single.some((x) => x?.entitlementTemplateName === 'Hospitalisation table'), 'the sole-table path').toBe(true);
        expect(single.some((x) => x != null && x.balance !== 0)).toBe(true);
      }
    }
  }, 120_000);

  it('leaveTypeApplySummaries = leaveTypeApplySummary for every type, borrower and source included', async () => {
    const all = Object.values(types);
    for (const e of [emps.rich, emps.rehired, emps.empty]) {
      const batched = await leaveTypeApplySummaries(e.ctx, e.employmentId, all);
      for (const leaveTypeId of all) {
        expect(batched.get(leaveTypeId), leaveTypeId).toEqual(await leaveTypeApplySummary(e.ctx, { employmentId: e.employmentId, leaveTypeId }));
      }
      expect(batched.size).toBe(all.length);
    }
    // Non-vacuity: the borrower's pending days reserve ANNUAL's balance, and both report it.
    const rich = await leaveTypeApplySummaries(emps.rich.ctx, emps.rich.employmentId, [types.annual, types.borrower, types.repl]);
    expect(rich.get(types.annual)!.pending).toBeGreaterThan(0.5); // the half day + the two borrower days
    expect(rich.get(types.borrower)!.pending).toBe(rich.get(types.annual)!.pending);
    expect(rich.get(types.annual)!.balance).not.toBe(0);
    expect(rich.get(types.repl)!.expiringSoon).not.toBeNull();
  }, 120_000);
});

describe('r397 · statement budget for one My Leave load', () => {
  // The base counts below hold while the fixture's dated rows sit inside this leave year. Two dated facts add reads,
  // and each is added here explicitly, derived from the fixture's own dates:
  //  · ROWS AFTER THE LEAVE YEAR. A card whose Balance includes ledger rows dated after its leave year itemises them
  //    (balanceIncludesLater). The product reads them for every such card in ONE transaction (core/my-leave.ts
  //    ledgerAfterCycles); the pre-r397 reference reads them once per card. The approved Annual day is such a row once
  //    it starts after this leave year (from 18 December), for Annual and for Emergency Leave, which borrows Annual's
  //    balance. The `laterRows` variants add a grant to Annual next year and an adjustment to Sick Leave the year
  //    after, so this path is measured on every day: three cards, one read.
  //  · CALENDAR YEARS. Working-day counting resolves the approved request's dates against the holiday calendar, read
  //    per calendar year the dates span (core/calendar-window-inputs.ts: a company/holiday-group row and the holiday
  //    rows per year, three statements for this fixture's one company and calendar period). A request across
  //    31 December (on 17 December) spans one extra year, once per calendar pass, and Upcoming Leave is the one pass.
  const approved = { start: addDays(TODAY, 14), end: addDays(TODAY, 15) };
  const extraYears = Number(approved.end.slice(0, 4)) - Number(approved.start.slice(0, 4));
  const approvedAfterYear = approved.start > `${YEAR}-12-31`;
  const STATEMENTS_PER_TX = 2, STATEMENTS_PER_EXTRA_YEAR = 3;
  // c507f512 revision 5: the days beside every leave type of the apply form are ONE more transaction of seven statements,
  // whatever the number of types. The credits behind Replacement Leave are the card's own rows, so they add nothing here.
  const BEFORE_TX = 34, AFTER_TX = 17;
  // 7ee0135e revision 3: working out what an entitlement table gives also asks whether the employee's leave follows a benefit
  // effective date: one row, by the index of the live dates (countingLeaveBenefitDatesTx, core/leave-benefit-date-row.ts).
  // Measured by statement on this fixture:
  //  · product: ONE for the whole load, inside the dashboard's own batch (core/my-leave.ts leaveEntitlementBreakdowns), whatever
  //    the number of leave types. It is one for each day a leave year ends on, and every card with a table here shares one.
  //    The seven statements of the apply form's transaction above are still seven: they read balances, not tables.
  //  · reference: one for each card whose leave type has a table, each in the card's own transaction. Five here: Annual, Sick and
  //    Hospitalisation Leave, Emergency Leave, which shows Annual's table, and Maternity Leave, whose only table is another
  //    company's: a table that does not apply today may still have been the earlier Job Grade's (a date still to come), so
  //    "no table applies" is known only after the date was asked for.
  const BENEFIT_DATE_READS = { reference: 5, product: 1 };
  it.each([
    // The reference path uses the current readers. c507f512 took the replacement-request questions and the history of
    // applications off both sides (the list streams beside this load, with its own budget in
    // test/my-leave-request-read-budget-c507f512.test.ts), so both numbers fell.
    {counting:'calendar_days',laterRows:false,beforeStatements:196,afterStatements:126,calendarReads:0},
    {counting:'working_days',laterRows:false,beforeStatements:205,afterStatements:135,calendarReads:1},
    {counting:'calendar_days',laterRows:true,beforeStatements:196,afterStatements:126,calendarReads:0},
    {counting:'working_days',laterRows:true,beforeStatements:205,afterStatements:135,calendarReads:1},
  ] as const)('$counting, rows after the leave year added: $laterRows — exact statement and transaction budgets retain batched calendar context', async budget => {
    const [original]=await owner.db.select({counting:schema.leaveType.counting}).from(schema.leaveType).where(eq(schema.leaveType.id,types.annual));
    await owner.db.update(schema.leaveType).set({counting:budget.counting}).where(eq(schema.leaveType.id,types.annual));
    const added: { id: string }[] = budget.laterRows
      ? await owner.db.insert(schema.leaveLedger).values([
          { tenantId: b.tenantId, employmentId: emps.rich.employmentId, leaveTypeId: types.annual, entryType: 'accrual', days: '1.00', effectiveOn: `${YEAR + 1}-01-01` },
          { tenantId: b.tenantId, employmentId: emps.rich.employmentId, leaveTypeId: types.sick, entryType: 'adjustment', days: '-1.00', effectiveOn: `${YEAR + 2}-02-01` },
        ]).returning({ id: schema.leaveLedger.id })
      : [];
    try {
    const p = await inputs(CASES[0]);
    // 8c6b510b: the shared groups' balance is read by the present reader on both sides; the reference keeps its statements.
    const before = await captureQueries(() => withStagedHomeReads(() => loadMyLeaveBefore(p)));
    const after = await captureQueries(() => loadMyLeave(p));
    const tally = (xs: string[]) => {
      const m = new Map<string, number>();
      for (const s of xs) {
        const k = s.replace(/\s+/g, ' ').slice(0, 160);
        m.set(k, (m.get(k) ?? 0) + 1);
      }
      return [...m.entries()].sort((a, z) => z[1] - a[1]).map(([k, n]) => `${n}\t${k}`).join('\n');
    };
    if (process.env.R397_PROFILE_OUT) {
      fs.writeFileSync(`${process.env.R397_PROFILE_OUT}/before.txt`, `${before.statements.length}\n${tally(before.statements)}\n`);
      fs.writeFileSync(`${process.env.R397_PROFILE_OUT}/after.txt`, `${after.statements.length}\n${tally(after.statements)}\n`);
    }
    const { offerFacts, replacementCredits: _credits, ...figures } = after.result;
    expect(figures).toEqual(before.result);
    expect(offerFacts.size).toBe(before.result.eligibleLeaveTypes.length);
    const txCount = (xs: string[]) => xs.filter((x) => x.startsWith("select set_config('app.tenant_id'")).length;
    // The rich fixture retains its ten dashboard cards, group, replacement ledger and Upcoming rows.
    // Calendar-day requests need no schedule/holiday lookup for cancellable dates. Working-day
    // requests use one canonical calendar read for the Upcoming pass.
    // The new dated assignment contributes exactly one period read to each calendar resolution.
    // Keep both paths exact, with unchanged transaction counts and deep-equal returned data.
    const replacementReads = (xs: string[]) => xs.filter(statement => /from "replacement_holiday"(?:\s|$)/.test(statement)).length;
    expect(replacementReads(before.statements), 'Upcoming resolves the canonical employee calendar once').toBe(budget.calendarReads);
    expect(replacementReads(after.statements), 'Upcoming resolves the canonical employee calendar once').toBe(budget.calendarReads);
    const datedReads=(xs:string[])=>xs.filter(statement=>/from \"employment_holiday_calendar\"(?:\s|$)/.test(statement)).length;
    expect(datedReads(before.statements)).toBe(budget.calendarReads);
    expect(datedReads(after.statements)).toBe(budget.calendarReads);
    const benefitDateReads = (xs: string[]) => xs.filter((statement) => statement.includes('from "employment_leave_benefit_date"')).length;
    expect({ reference: benefitDateReads(before.statements), product: benefitDateReads(after.statements) }).toEqual(BENEFIT_DATE_READS);
    // Which cards itemise rows after the leave year, and what, from the fixture's own rows.
    const annualLater = budget.laterRows || approvedAfterYear
      ? { span: 'next', granted: budget.laterRows ? 1 : 0, booked: approvedAfterYear ? approvedDays : 0, itemised: true }
      : null;
    const expectedLater: Record<string, unknown> = {
      ANNUAL: annualLater,
      EMERG: annualLater, // borrows Annual's balance, so itemises Annual's rows
      SICK: budget.laterRows ? { span: 'later', granted: 0, booked: 0, itemised: false } : null,
    };
    const laterCards = Object.values(expectedLater).filter((v) => v != null).length;
    const cards = (after.result.dashboard?.cards ?? []) as { code: string | null; balanceIncludesLater: unknown }[];
    for (const card of cards) expect(card.balanceIncludesLater, `${card.code}: rows after the leave year`).toEqual(expectedLater[card.code ?? ''] ?? null);
    expect(cards.filter((card) => card.balanceIncludesLater != null)).toHaveLength(laterCards);
    const calendarYears = budget.counting === 'working_days' ? extraYears * STATEMENTS_PER_EXTRA_YEAR : 0;
    // Reference: one transaction per itemising card. Product: ONE transaction for every itemising card, however many.
    // Both make one calendar pass, which pays for the extra years. One assertion, so a change shows all four numbers.
    const laterRead = laterCards > 0 ? 1 : 0;
    expect({
      reference: { transactions: txCount(before.statements), statements: before.statements.length },
      product: { transactions: txCount(after.statements), statements: after.statements.length },
    }).toEqual({
      reference: { transactions: BEFORE_TX + laterCards, statements: budget.beforeStatements + STATEMENTS_PER_TX * laterCards + calendarYears },
      product: { transactions: AFTER_TX + laterRead, statements: budget.afterStatements + STATEMENTS_PER_TX * laterRead + calendarYears },
    });
    } finally {
      await owner.db.update(schema.leaveType).set({counting:original.counting}).where(eq(schema.leaveType.id,types.annual));
      if (added.length > 0) await owner.db.delete(schema.leaveLedger).where(inArray(schema.leaveLedger.id, added.map((row) => row.id)));
    }
  }, 60_000);
});
