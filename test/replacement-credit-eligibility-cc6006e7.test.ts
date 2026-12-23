/**
 * Board cc6006e7 (stage 1, plan point 5): WHO MAY ASK FOR A REPLACEMENT CREDIT, against a real database.
 *
 * One fictional company with the people that make the rules differ: a transfer, a leaver, a joiner after today, somebody
 * without a division, somebody without a grade, somebody whose assignment starts later, somebody on probation; and one
 * employee of another company who shares every label.
 *
 *  1. WHAT HR CHOSE BEFORE KEEPS WORKING. For every shape an older stored value has, each employee's answer from the rule as
 *     it was (`matchesReplacementEligibility`, untouched) is compared with the gate's answer now, one by one, and with a
 *     list of names written here by hand. The number on screen and "View list" are the same people.
 *  2. SAVING THE SAME FILTERS IN THE PANEL gives each active employee the same answer as before the save.
 *  3. Every filter of the panel, any value within one and all filters together; joiners, transfers and leavers by the day of
 *     the request; a fixed list that takes nobody in by itself.
 *  4. The number, the list, the button and the submission agree, and an employee outside the choice is refused when the
 *     request is sent directly.
 *  5. The panel lists one company's staff, for an administrator of that company only, and refuses what it does not offer.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import type { ReplacementRequestEligibility } from '../db/schema';
import { checkIn, checkOut } from '../core/attendance';
import { setCompensation } from '../core/comp';
import type { SelectionOp } from '../core/employee-selection';
import { hireEmployee } from '../core/org';
import {
  listReplacementRequestEmployees,
  replacementRequestOverview,
  saveReplacementRequestSelection,
  searchReplacementRequestSelection,
} from '../core/replacement-credit-settings';
import { mayAskForReplacementCreditTx, matchesReplacementEligibility, resolveEligibilityFactsTx } from '../core/replacement-eligibility';
import { ReplacementRequestNotEligibleError, replacementRequestAvailability, submitReplacementLeaveRequest } from '../core/replacement-request';
import { setRestDay } from '../core/roster';
import { setToilPolicy } from '../core/toil';
import { REQUEST_SELECTION_AXES, legacyRequestChoiceView, type RequestSelectionCriteria } from '../lib/replacement-request-selection';
import { closeAll, createAppUser, entitledCtx, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

/** Injected everywhere: the day the question is asked. */
const TODAY = '2026-07-20';
/** The rest day the request is for. */
const WORKED = '2026-07-04';

let b: Base;
let ctx: SessionContext;
let otherCompanyId = '';
const id: Record<string, string> = {};
const personOf: Record<string, string> = {};
const ids = { g1: '', g2: '', p1: '', p2: '', bu1: '', bu2: '', site1: '', site2: '' };

type Worker = {
  dept?: 'A' | 'B';
  type?: 'full_time' | 'part_time' | 'contract';
  grade?: 'g1' | 'g2';
  position?: 'p1' | 'p2';
  unit?: 'bu1' | 'bu2';
  site?: 'site1' | 'site2';
  division?: string;
  section?: string;
  region?: string;
  category?: string;
  hiredOn?: string;
  probation?: true;
};
const WORKERS: Record<string, Worker> = {
  ada: { grade: 'g1', position: 'p1', unit: 'bu1', site: 'site1', division: 'North', section: 'S1', region: 'R1', category: 'Executive' },
  ben: { type: 'contract' }, // no grade, no division, no category
  cho: { dept: 'B', grade: 'g2', position: 'p2', unit: 'bu2', site: 'site2', division: 'South', section: 'S2', region: 'R2', category: 'Staff' },
  dee: { dept: 'B', type: 'part_time', grade: 'g1', division: 'North', category: 'Staff' },
  eli: { grade: 'g1' }, // no division
  fay: {}, // moves from Finance (full time) to Operations (contract) on 1 July
  gus: { grade: 'g1', division: 'North' }, // leaves on 30 June
  hal: { grade: 'g1', division: 'North', hiredOn: '2026-08-01' }, // joins after today
  ivy: { grade: 'g1', division: 'North' }, // the assignment starts on 25 July
  jon: { division: 'South', probation: true },
};
const NAMES = Object.keys(WORKERS);
/** At work on TODAY, which is whom the number counts. */
const ACTIVE = ['ada', 'ben', 'cho', 'dee', 'eli', 'fay', 'ivy', 'jon'];

async function hire(name: string, w: Worker, company: { companyId: string; deptA: string; deptB: string }) {
  const hiredOn = w.hiredOn ?? '2024-01-01';
  const e = await hireEmployee(ctx, {
    person: { fullName: `${name[0].toUpperCase()}${name.slice(1)} Fictional`, primaryEmail: `${randomUUID()}@example.test` },
    companyId: company.companyId,
    departmentId: w.dept === 'B' ? company.deptB : company.deptA,
    employmentType: w.type ?? 'full_time',
    hiredOn,
    grantLeaveTypes: [],
  });
  await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: hiredOn });
  await owner.db
    .update(schema.employment)
    .set({ gradeId: w.grade ? ids[w.grade] : null, orgDivision: w.division ?? null, orgSection: w.section ?? null, orgRegion: w.region ?? null, employmentCategory: w.category ?? null, confirmationDate: w.probation ? '2026-12-31' : hiredOn })
    .where(eq(schema.employment.id, e.employmentId));
  await owner.db
    .update(schema.assignment)
    .set({ positionId: w.position ? ids[w.position] : null, businessUnitId: w.unit ? ids[w.unit] : null, locationId: w.site ? ids[w.site] : null })
    .where(eq(schema.assignment.employmentId, e.employmentId));
  id[name] = e.employmentId;
  personOf[name] = e.personId;
}

const policyRow = async () => (await owner.db.select().from(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, b.companyId)))[0];
/** The stored value exactly as the earlier page left it: the raw JSON, nothing normalised, no newer choice. */
async function storeEarlier(value: ReplacementRequestEligibility | null) {
  await owner.db.update(schema.toilPolicy).set({ requestEligibility: value, requestSelectionMode: null, requestCriteria: null }).where(eq(schema.toilPolicy.companyId, b.companyId));
  await owner.db.delete(schema.toilRequestMember);
}
const names = (list: string[]) => list.map((x) => NAMES.find((n) => id[n] === x) ?? x).sort();
/** The gate's answer for each employee, by name. */
async function gate(asOf = TODAY): Promise<Record<string, boolean>> {
  const choice = await policyRow();
  return withTenant(ctx, async (tx) => {
    const out: Record<string, boolean> = {};
    for (const n of NAMES) out[n] = await mayAskForReplacementCreditTx(tx, { employmentId: id[n], asOf, choice });
    return out;
  });
}
/** The rule as it was before this change, for each employee. */
async function asItWas(value: ReplacementRequestEligibility | null, asOf = TODAY): Promise<Record<string, boolean>> {
  return withTenant(ctx, async (tx) => {
    const out: Record<string, boolean> = {};
    for (const n of NAMES) out[n] = matchesReplacementEligibility(value, (await resolveEligibilityFactsTx(tx, id[n], asOf))!);
    return out;
  });
}
const allowed = (answers: Record<string, boolean>, among: string[] = NAMES) => among.filter((n) => answers[n]).sort();
const listed = async (today = TODAY) => names((await listReplacementRequestEmployees(ctx, { companyId: b.companyId, today })).rows.map((r) => r.employmentId));
const overview = async (today = TODAY, who = ctx) => (await replacementRequestOverview(who, { companyId: b.companyId, today }))!;
const saveFilters = (criteria: RequestSelectionCriteria, who = ctx) =>
  saveReplacementRequestSelection(who, { companyId: b.companyId, selection: { mode: 'criteria', criteria }, today: TODAY });
const saveTicks = (ops: SelectionOp[], today = TODAY) => saveReplacementRequestSelection(ctx, { companyId: b.companyId, selection: { mode: 'named', ops }, today });
const search = (filter: unknown, ops: unknown = [], who = ctx, companyId = b.companyId) =>
  searchReplacementRequestSelection(who, { companyId, filter, ops, today: TODAY });

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  ctx = await entitledCtx(b);
  const t = { tenantId: b.tenantId };
  const inCompany = { ...t, companyId: b.companyId };
  for (const g of ['g1', 'g2'] as const) ids[g] = (await owner.db.insert(schema.jobGrade).values({ ...t, code: g.toUpperCase(), name: `Grade ${g}` }).returning({ id: schema.jobGrade.id }))[0].id;
  for (const p of ['p1', 'p2'] as const) ids[p] = (await owner.db.insert(schema.position).values({ ...inCompany, title: `Position ${p}` }).returning({ id: schema.position.id }))[0].id;
  for (const u of ['bu1', 'bu2'] as const) ids[u] = (await owner.db.insert(schema.businessUnit).values({ ...inCompany, code: u.toUpperCase(), name: `Unit ${u}` }).returning({ id: schema.businessUnit.id }))[0].id;
  for (const s of ['site1', 'site2'] as const) ids[s] = (await owner.db.insert(schema.location).values({ ...inCompany, code: s.toUpperCase(), name: `Fictional ${s}` }).returning({ id: schema.location.id }))[0].id;
  for (const [name, w] of Object.entries(WORKERS)) await hire(name, w, b);

  const [other] = await owner.db.insert(schema.company).values({ ...t, legalName: 'Second Fictional Company' }).returning({ id: schema.company.id });
  otherCompanyId = other.id;
  const [dept] = await owner.db.insert(schema.department).values({ ...t, companyId: other.id, name: 'Finance' }).returning({ id: schema.department.id });
  // The same grade and labels as ada, in another company.
  await hire('kit', { grade: 'g1', division: 'North', section: 'S1', region: 'R1', category: 'Executive' }, { companyId: other.id, deptA: dept.id, deptB: dept.id });

  await owner.db.update(schema.assignment).set({ validTo: '2026-06-30' }).where(eq(schema.assignment.employmentId, id.fay));
  await owner.db.insert(schema.assignment).values({ ...t, employmentId: id.fay, departmentId: b.deptB, employmentType: 'contract', validFrom: '2026-07-01' });
  await owner.db.update(schema.assignment).set({ validFrom: '2026-07-25' }).where(eq(schema.assignment.employmentId, id.ivy));
  await owner.db.update(schema.employment).set({ terminatedOn: '2026-06-30' }).where(eq(schema.employment.id, id.gus));
}, 240_000);
afterAll(closeAll);
beforeEach(async () => {
  await owner.db.delete(schema.toilRequestMember);
  await setToilPolicy(ctx, {
    companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false,
    autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true, requestEligibility: null,
  });
});

/** Every shape an older stored value has, and who may ask on TODAY, written by hand from the people above. */
const EARLIER: [string, () => ReplacementRequestEligibility | null, string[]][] = [
  ['nothing stored: everyone', () => null, ACTIVE],
  ['an empty object: everyone', () => ({}), ACTIVE],
  ['blank lists only: everyone', () => ({ departmentIds: [], gradeIds: [''], employmentIds: [] }), ACTIVE],
  ['a department', () => ({ departmentIds: [b.deptA] }), ['ada', 'ben', 'eli', 'jon']],
  ['two departments', () => ({ departmentIds: [b.deptA, b.deptB] }), ['ada', 'ben', 'cho', 'dee', 'eli', 'fay', 'jon']],
  ['a division leaves out people with none', () => ({ divisions: ['North'] }), ['ada', 'dee', 'ivy']],
  ['a grade leaves out people with none', () => ({ gradeIds: [ids.g1] }), ['ada', 'dee', 'eli', 'ivy']],
  ['an employment type', () => ({ employmentTypes: ['contract'] }), ['ben', 'fay']],
  ['a position', () => ({ positionIds: [ids.p2] }), ['cho']],
  ['an employee category', () => ({ employmentCategories: ['Staff'] }), ['cho', 'dee']],
  ['filters together', () => ({ departmentIds: [b.deptA], gradeIds: [ids.g1], employmentTypes: ['full_time'] }), ['ada', 'eli']],
  ['this company, and a division', () => ({ companyIds: [b.companyId], divisions: ['South'] }), ['cho', 'jon']],
  ['another company only: nobody', () => ({ companyIds: [otherCompanyId] }), []],
  ['people by name only', () => ({ employmentIds: [id.ben, id.cho] }), ['ben', 'cho']],
  ['filters, and also people by name', () => ({ departmentIds: [b.deptB], gradeIds: [ids.g1], employmentIds: [id.ben] }), ['ben', 'dee']],
  ['another company, and also people by name', () => ({ companyIds: [otherCompanyId], employmentIds: [id.eli] }), ['eli']],
  ['a value that no longer exists', () => ({ departmentIds: [randomUUID()] }), []],
];

describe('what HR chose before keeps working, employee by employee', () => {
  it.each(EARLIER)('%s', async (_name, value, expected) => {
    const stored = value();
    await storeEarlier(stored);
    const before = await asItWas(stored);
    expect(await gate(), 'the gate answers every employee as before').toEqual(before);
    expect(allowed(before, ACTIVE), 'the people named by hand').toEqual([...expected].sort());
    expect(await listed(), 'View list').toEqual([...expected].sort());
    const o = await overview();
    expect([o.mayAsk, o.active, o.selection.source]).toEqual([expected.length, ACTIVE.length, 'earlier']);
  });

  it('the answer is the day\'s: a transfer, a later assignment, a joiner and a leaver', async () => {
    const stored = { departmentIds: [b.deptA] };
    await storeEarlier(stored);
    for (const [day, expected] of [
      ['2026-06-15', ['ada', 'ben', 'eli', 'fay', 'gus', 'jon']],
      ['2026-07-20', ['ada', 'ben', 'eli', 'jon']],
      ['2026-08-05', ['ada', 'ben', 'eli', 'hal', 'ivy', 'jon']],
    ] as const) {
      expect(await gate(day), day).toEqual(await asItWas(stored, day));
      expect(await listed(day), day).toEqual([...expected]);
    }
  });

  it('opening the page and the panel converts nothing', async () => {
    const stored = { departmentIds: [b.deptB], gradeIds: [ids.g1], employmentIds: [id.ben] };
    await storeEarlier(stored);
    const before = await policyRow();
    const { selection } = await overview();
    expect(selection).toMatchObject({ source: 'earlier', mode: 'criteria', criteria: { departmentIds: [b.deptB], gradeIds: [ids.g1] }, namedCount: 1, filtersAndNamed: true, otherCompanyOnly: false });
    await search({ criteria: selection.criteria }, [{ kind: 'clear' }, { kind: 'addFiltered', filter: { criteria: selection.criteria } }]);
    await listReplacementRequestEmployees(ctx, { companyId: b.companyId, today: TODAY });
    expect(await policyRow()).toEqual(before);
    await storeEarlier({ companyIds: [otherCompanyId], divisions: ['North'] });
    expect((await overview()).selection).toMatchObject({ otherCompanyOnly: true, criteria: { orgDivision: ['North'] } });
  });

  it('an ordinary save of the settings leaves the older value and its answers alone', async () => {
    const stored = { divisions: ['North'] };
    await storeEarlier(stored);
    const before = await gate();
    await setToilPolicy(ctx, { companyId: b.companyId, accrualBasis: 'hours_worked', expiryDays: 30, onExpiry: 'lapse', allowFirstScheduleEligible: false, carryForwardAtYearEnd: true, employeeRequestEnabled: true });
    expect(await policyRow()).toMatchObject({ requestEligibility: stored, requestSelectionMode: null, expiryDays: 30 });
    expect(await gate()).toEqual(before);
  });
});

describe('saving the older choice again with the panel changes no active employee\'s answer', () => {
  // Filters only. People by name are the next case; a choice that names other companies, or filters and people together, is
  // one the panel cannot hold, so saving there is a new choice (the note on screen says so).
  it.each(EARLIER.filter(([name]) => !/by name|another company/.test(name)))('%s', async (_name, value) => {
    const stored = value();
    await storeEarlier(stored);
    const before = await gate();
    // What the panel opens on is what it saves when HR presses Save Selection at once.
    const opened = legacyRequestChoiceView(stored, b.companyId);
    expect(opened.mode).toBe('criteria');
    await saveFilters(opened.criteria);
    expect(await policyRow()).toMatchObject({ requestSelectionMode: 'criteria', requestEligibility: stored });
    const after = await gate();
    for (const n of ACTIVE) expect(after[n], n).toBe(before[n]);
    // People who have left or not joined yet never asked and are not let in.
    expect([after.gus, after.hal]).toEqual([false, false]);
  });

  it('people by name only: the panel opens on them ticked, and saves them as the fixed list', async () => {
    await storeEarlier({ employmentIds: [id.ben, id.cho] });
    const before = await gate();
    expect((await overview()).selection).toMatchObject({ mode: 'named', namedCount: 2 });
    const page = await search({});
    expect(names(page.rows.filter((r) => r.selected).map((r) => r.employmentId))).toEqual(['ben', 'cho']);
    expect(await saveTicks([])).toEqual({ mode: 'named', memberCount: 2 });
    const after = await gate();
    for (const n of ACTIVE) expect(after[n], n).toBe(before[n]);
  });
});

describe('everyone matching these filters', () => {
  const filters = (): [keyof RequestSelectionCriteria, string, string[]][] => [
    ['businessUnitIds', ids.bu1, ['ada']],
    ['departmentIds', b.deptB, ['cho', 'dee', 'fay']],
    ['orgDivision', 'North', ['ada', 'dee', 'ivy']],
    ['orgSection', 'S2', ['cho']],
    ['gradeIds', ids.g1, ['ada', 'dee', 'eli', 'ivy']],
    ['positionIds', ids.p1, ['ada']],
    ['employmentTypes', 'part_time', ['dee']],
    ['employmentCategory', 'Staff', ['cho', 'dee']],
    ['employmentStatuses', 'probation', ['jon']],
    ['orgRegion', 'R1', ['ada']],
    ['workLocationIds', ids.site2, ['cho']],
  ];

  it('each of the eleven filters answers by itself, for the gate, the number and the panel alike', async () => {
    expect(filters().map(([axis]) => axis)).toEqual([...REQUEST_SELECTION_AXES]);
    for (const [axis, value, expected] of filters()) {
      await saveFilters({ [axis]: [value] });
      expect(allowed(await gate()), axis).toEqual(expected);
      expect((await overview()).mayAsk, axis).toBe(expected.length);
      expect(names((await search({ criteria: { [axis]: [value] } })).rows.map((r) => r.employmentId)), axis).toEqual(expected);
    }
  });

  it('any value within one filter, and every filter together', async () => {
    await saveFilters({ gradeIds: [ids.g1, ids.g2], orgDivision: ['North', 'South'] });
    expect(allowed(await gate())).toEqual(['ada', 'cho', 'dee', 'ivy']);
    await saveFilters({ gradeIds: [ids.g1, ids.g2], orgDivision: ['North', 'South'], employmentTypes: ['full_time'] });
    expect(allowed(await gate())).toEqual(['ada', 'cho']);
    await saveFilters({});
    expect(allowed(await gate())).toEqual([...ACTIVE].sort());
  });

  it('includes whoever joins later, and answers a transfer by the day the request is sent', async () => {
    await saveFilters({ departmentIds: [b.deptA] });
    expect((await gate('2026-07-31')).hal).toBe(false);
    expect((await gate('2026-08-01')).hal).toBe(true);
    expect([(await gate('2026-06-30')).fay, (await gate('2026-07-01')).fay]).toEqual([true, false]);
    expect([(await gate('2026-06-30')).gus, (await gate('2026-07-01')).gus]).toEqual([true, false]);
  });
});

describe('only the employees ticked', () => {
  it('is a fixed list: ticks, a filter\'s ticks and unticks, kept on reopening, and nobody who joins later', async () => {
    const north: SelectionOp = { kind: 'addFiltered', filter: { criteria: { orgDivision: ['North'] } } };
    expect(await saveTicks([north, { kind: 'remove', employmentIds: [id.dee] }, { kind: 'add', employmentIds: [id.ben] }])).toEqual({ mode: 'named', memberCount: 3 });
    expect(allowed(await gate())).toEqual(['ada', 'ben', 'ivy']);
    expect(await listed()).toEqual(['ada', 'ben', 'ivy']);
    const reopened = await search({});
    expect([reopened.selected, names(reopened.rows.filter((r) => r.selected).map((r) => r.employmentId))]).toEqual([3, ['ada', 'ben', 'ivy']]);
    // hal joins the same division on 1 August and is not added; a ticked employee who moves stays on the list.
    expect(allowed(await gate('2026-08-05'))).toEqual(['ada', 'ben', 'ivy']);
    await saveTicks([{ kind: 'remove', employmentIds: [id.ada] }]);
    expect(allowed(await gate())).toEqual(['ben', 'ivy']);
    expect((await owner.db.select().from(schema.toilRequestMember)).length).toBe(2);
  });

  it('an empty list is refused and the choice in force stays', async () => {
    await saveTicks([{ kind: 'add', employmentIds: [id.ben] }]);
    await expect(saveTicks([{ kind: 'clear' }])).rejects.toMatchObject({ code: 'empty_named' });
    // Only people who are not this company's, or who have left: the same as nobody.
    await expect(saveTicks([{ kind: 'clear' }, { kind: 'add', employmentIds: [id.kit, id.gus] }])).rejects.toMatchObject({ code: 'empty_named' });
    expect(allowed(await gate())).toEqual(['ben']);
  });

  it('going back to filters drops the list, and no filter means everyone', async () => {
    await saveTicks([{ kind: 'add', employmentIds: [id.ben] }]);
    await saveFilters({});
    expect(await owner.db.select().from(schema.toilRequestMember)).toEqual([]);
    expect(allowed(await gate())).toEqual([...ACTIVE].sort());
  });
});

describe('the number, the button and the submission agree', () => {
  const own = async (name: string): Promise<SessionContext> => ({
    tenantId: b.tenantId, userId: await createAppUser(b.tenantId, personOf[name], 'employee'), personId: personOf[name], roles: ['employee'],
    grants: [{ role: 'employee', companyId: b.companyId }], entitlements: harnessSnapshot(b.tenantId),
  });

  it.each([
    ['an older choice', () => storeEarlier({ divisions: ['North'], employmentIds: [id.ben] }), ['ada', 'ben', 'dee', 'ivy']],
    ['filters', () => saveFilters({ orgDivision: ['North'] }), ['ada', 'dee', 'ivy']],
    ['ticks', () => saveTicks([{ kind: 'add', employmentIds: [id.eli, id.jon] }]), ['eli', 'jon']],
  ] as const)('%s: the button is offered to exactly the people counted', async (_name, store, expected) => {
    await store();
    const offered: string[] = [];
    for (const n of ACTIVE) {
      const a = await replacementRequestAvailability(ctx, id[n], TODAY);
      if (a.allowed) offered.push(n);
      else expect(a.reason, n).toBe('not_eligible');
    }
    expect(offered.sort()).toEqual([...expected]);
    expect((await overview()).mayAsk).toBe(expected.length);
    expect(await listed()).toEqual([...expected]);
  });

  it.each([
    // All eleven at once: each of them has to be readable by the employee it is about.
    ['filters', () => saveFilters({
      businessUnitIds: [ids.bu1], departmentIds: [b.deptA], orgDivision: ['North'], orgSection: ['S1'], gradeIds: [ids.g1], positionIds: [ids.p1],
      employmentTypes: ['full_time'], employmentCategory: ['Executive'], employmentStatuses: ['active'], orgRegion: ['R1'], workLocationIds: [ids.site1],
    }), 'ada', 'eli'],
    ['ticks', () => saveTicks([{ kind: 'add', employmentIds: [id.cho] }]), 'cho', 'jon'],
  ] as const)('%s, in the employee\'s own session: inside, the request is accepted; outside, a request sent directly is refused and nothing is written', async (_name, store, inside, outside) => {
    await store();
    const send = (who: SessionContext, name: string) =>
      submitReplacementLeaveRequest(who, { employmentId: id[name], unit: 'day', lines: [{ workedDate: WORKED, days: 1 }], today: TODAY });
    const [insider, outsider] = [await own(inside), await own(outside)];
    // Both worked the whole rest day, so the choice of who may ask is the only difference.
    for (const n of [inside, outside]) {
      await setRestDay(ctx, { employmentId: id[n], shiftDate: WORKED });
      await checkIn(ctx, { employmentId: id[n], date: WORKED, time: '08:00:00' });
      await checkOut(ctx, { employmentId: id[n], date: WORKED, time: '17:00:00' });
    }
    expect((await replacementRequestAvailability(outsider, id[outside], TODAY))).toEqual({ allowed: false, reason: 'not_eligible' });
    await expect(send(outsider, outside)).rejects.toThrow(ReplacementRequestNotEligibleError);
    expect(await owner.db.select().from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.employmentId, id[outside]))).toEqual([]);
    expect((await replacementRequestAvailability(insider, id[inside], TODAY)).allowed).toBe(true);
    expect((await send(insider, inside)).totalDays).toBe(1);
  });
});

describe('the panel lists one company, for an administrator who manages it', () => {
  async function administratorOf(companyId: string): Promise<SessionContext> {
    const [u] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId: null }).returning({ id: schema.appUser.id });
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: u.id, companyId, role: 'hr_admin' });
    return { tenantId: b.tenantId, userId: u.id, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId }], entitlements: harnessSnapshot(b.tenantId) };
  }

  it('shows this company\'s active staff with department, grade and employment type, and never anyone from another company', async () => {
    const page = await search({});
    expect(names(page.rows.map((r) => r.employmentId))).toEqual([...ACTIVE].sort());
    expect(page.matching).toBe(ACTIVE.length);
    expect(page.rows.find((r) => r.employmentId === id.fay)).toMatchObject({ department: 'Operations', employmentType: 'contract', jobGrade: null });
    expect(page.rows.find((r) => r.employmentId === id.ada)).toMatchObject({ department: 'Finance', employmentType: 'full_time', jobGrade: 'Grade g1' });
    // The same labels in another company, by filter and by name.
    expect(names((await search({ criteria: { gradeIds: [ids.g1], orgDivision: ['North'], orgSection: ['S1'] } })).rows.map((r) => r.employmentId))).toEqual(['ada']);
    expect((await search({ search: 'Kit' })).rows).toEqual([]);
    const [{ code }] = await owner.db.select({ code: schema.employment.employeeCode }).from(schema.employment).where(eq(schema.employment.id, id.cho));
    expect(names((await search({ search: code! })).rows.map((r) => r.employmentId)), 'by employee ID').toEqual(['cho']);
    // Ticking somebody of another company next to one of this company keeps only this company's.
    expect(await saveTicks([{ kind: 'add', employmentIds: [id.kit, id.ada] }])).toEqual({ mode: 'named', memberCount: 1 });
  });

  it('an administrator of another company cannot read, list, count or change it, and one of this company can', async () => {
    await saveFilters({ orgDivision: ['North'] });
    const before = await policyRow();
    const outsider = await administratorOf(otherCompanyId);
    const refusal = /Choose a company you manage/;
    await expect(search({}, [], outsider)).rejects.toThrow(refusal);
    await expect(overview(TODAY, outsider)).rejects.toThrow(refusal);
    await expect(listReplacementRequestEmployees(outsider, { companyId: b.companyId, today: TODAY })).rejects.toThrow(refusal);
    await expect(saveFilters({}, outsider)).rejects.toThrow(refusal);
    expect(await policyRow()).toEqual(before);
    const insider = await administratorOf(b.companyId);
    expect((await search({}, [], insider)).matching).toBe(ACTIVE.length);
    expect((await overview(TODAY, insider)).mayAsk).toBe(3);
    await saveFilters({ orgDivision: ['South'] }, insider);
    expect(allowed(await gate())).toEqual(['cho', 'jon']);
  });

  it('a manager and an employee are refused every call', async () => {
    for (const role of ['manager', 'employee'] as const) {
      const who: SessionContext = { ...ctx, roles: [role], grants: [{ role, companyId: b.companyId }] };
      for (const call of [() => search({}, [], who), () => overview(TODAY, who), () => listReplacementRequestEmployees(who, { companyId: b.companyId }), () => saveFilters({}, who)])
        await expect(call(), role).rejects.toThrow(/HR administrator/);
    }
  });

  it.each([
    ['Company', () => ({ companyIds: [b.companyId] })],
    ['a personal characteristic', () => ({ genders: ['female'] })],
    ['a name that is no filter', () => ({ anything: ['x'] })],
    ['text where an id belongs', () => ({ departmentIds: ['Finance'] })],
    ['an unknown employment type', () => ({ employmentTypes: ['robot'] })],
    ['an unknown status', () => ({ employmentStatuses: ['asleep'] })],
    ['a value that is not a list', () => ({ orgDivision: 'North' })],
    ['a list that is too long', () => ({ orgDivision: Array.from({ length: 501 }, (_, i) => `D${i}`) })],
  ])('%s is refused, never dropped: fewer filters would let more people ask', async (_name, criteria) => {
    await saveTicks([{ kind: 'add', employmentIds: [id.ben] }]);
    const forged = criteria() as unknown as RequestSelectionCriteria;
    await expect(saveFilters(forged)).rejects.toMatchObject({ code: 'invalid' });
    await expect(search({ criteria: forged })).rejects.toMatchObject({ code: 'invalid' });
    await expect(saveTicks([{ kind: 'addFiltered', filter: { criteria: forged as never } }])).rejects.toMatchObject({ code: 'invalid' });
    expect(allowed(await gate())).toEqual(['ben']);
  });

  it('pages by name without repeating or missing anyone, and the ticks count is exact', async () => {
    // The last case of the file: its sixty people stay in the second company.
    const companyId = otherCompanyId;
    const [dept] = await owner.db.select({ id: schema.department.id }).from(schema.department).where(eq(schema.department.companyId, companyId));
    const people = await owner.db.insert(schema.person).values(Array.from({ length: 60 }, (_, i) => ({ tenantId: b.tenantId, fullName: `Same Name ${i % 3}`, primaryEmail: `${randomUUID()}@example.test` }))).returning({ id: schema.person.id });
    const rows = await owner.db.insert(schema.employment).values(people.map((p, i) => ({ tenantId: b.tenantId, personId: p.id, companyId, employeeCode: `PG-${i}`, hiredOn: '2024-01-01' }))).returning({ id: schema.employment.id });
    await owner.db.insert(schema.assignment).values(rows.map((r) => ({ tenantId: b.tenantId, employmentId: r.id, departmentId: dept.id, employmentType: 'full_time' as const, validFrom: '2024-01-01' })));
    const everyone: unknown[] = [{ kind: 'clear' }, { kind: 'addFiltered', filter: { criteria: {} } }];
    const first = await search({}, everyone, ctx, companyId);
    expect([first.rows.length, first.more, first.matching, first.selected]).toEqual([50, true, 61, 61]);
    const last = first.rows.at(-1)!;
    const second = await searchReplacementRequestSelection(ctx, { companyId, filter: {}, ops: everyone, after: { name: last.name, id: last.employmentId }, today: TODAY });
    expect([second.rows.length, second.more]).toEqual([11, false]);
    expect(new Set([...first.rows, ...second.rows].map((r) => r.employmentId)).size).toBe(61);
  });
});
