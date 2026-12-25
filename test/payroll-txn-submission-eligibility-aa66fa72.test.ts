/** Board aa66fa72, stage 1 (migration 10690) — who a Transaction Submission configuration covers, against the real database.
 * Fictional people, companies and values only; every day is fixed, never today.
 *
 * It proves:
 *  (a) the database rule (app.payroll_txn_criteria_employments) answers exactly what the shared employee filters answer
 *      (core/org-criteria.ts, `resolveOrgCriteriaTargets`), for every field the form offers, for every value, for fields
 *      together, and on several days, with all the rules asked in one statement;
 *  (b) the month: someone who leaves in it stays covered and is covered with the details of their last day, a transfer in the
 *      month moves with the last day of the month, a later joiner and an earlier leaver are said to be not employed;
 *  (c) what the submitter's lookup (app.payroll_txn_config_employees) returns: only employees of the one configuration and
 *      company, nobody when nobody matches, nothing about an employment that was reverted, and no more facts than before. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { resolveOrgCriteriaTargetsBatch, type OrgCriteria } from '../core/org-criteria';
import { ELIGIBILITY_FIELDS, eligibilityCriteria, searchSubmitterEmployees, submissionEligibility } from '../packs/payroll/service';
import { PERIOD, codeOf, giveSubmissionAccess, submissionWorld, type SubmissionLogin, type SubmissionWorld } from './helpers/payroll-submission-config';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';

let w: SubmissionWorld;
let companyB: string;
beforeAll(async () => { await migrateTestDb(); await resetDb(); w = await submissionWorld(); companyB = await w.company('Fictional Eligibility B Sdn Bhd'); });
afterAll(closeAll);

type Place = { departmentId: string; employmentType?: 'full_time' | 'part_time' | 'contract' | 'intern'; businessUnitId?: string; positionId?: string; costCenterId?: string; locationId?: string;
  validFrom?: string; validTo?: string | null; supersededAt?: Date };
type Hired = { id: string; code: string; name: string; personId: string };
let seq = 0;
/** One employment with its dated assignment rows, written as they are stored. */
async function hire(p: { name?: string; companyId?: string; personId?: string; code?: string; hiredOn?: string; places?: Place[] } & Record<string, unknown> = {}): Promise<Hired> {
  const { name = `Fictional Eligibility ${++seq}`, companyId = w.companyA, places = [], personId, code = `EL-${String(++seq).padStart(4, '0')}`, hiredOn = '2024-01-01', ...columns } = p;
  const person = personId ?? (await owner.db.insert(schema.person).values({ tenantId: w.base.tenantId, fullName: name, primaryEmail: `${randomUUID()}@fixture.test` })
    .returning({ id: schema.person.id }))[0].id;
  const [e] = await owner.db.insert(schema.employment).values({ tenantId: w.base.tenantId, companyId, personId: person, employeeCode: code, hiredOn, ...columns } as typeof schema.employment.$inferInsert)
    .returning({ id: schema.employment.id });
  for (const { employmentType = 'full_time', validFrom = hiredOn, ...x } of places) {
    await owner.db.insert(schema.assignment).values({ tenantId: w.base.tenantId, employmentId: e.id, employmentType, validFrom, ...x });
  }
  return { id: e.id, code, name, personId: person };
}

/** What the database rule answers, for every rule in one statement: the employed employments of each. */
async function ruled(s: SessionContext, rules: { companies: string[]; criteria: unknown }[], first: string, last = first): Promise<{ all: string[]; employed: string[] }[]> {
  const ids = rules.map(() => randomUUID());
  const rows = await withTenant(s, (tx) => tx.execute<{ rule_id: string; employment_id: string; employed: boolean }>(sql`
    select rule_id, employment_id, employed from app.payroll_txn_criteria_employments(${JSON.stringify(rules.map((r, i) => ({ id: ids[i], ...r })))}::jsonb, ${first}::date, ${last}::date, null)
    order by employment_id`));
  return ids.map((id) => ({ all: rows.filter((r) => r.rule_id === id).map((r) => r.employment_id), employed: rows.filter((r) => r.rule_id === id && r.employed).map((r) => r.employment_id) }));
}

describe('aa66fa72 (a): the database rule is the shared employee filters', () => {
  /** Every offered field, with values that do discriminate in the population below. */
  let values: Record<string, unknown[]>;
  let population: string[];
  const ORG = { orgDivision: 'Division', orgBranch: 'Branch', orgRegion: 'Region', orgLine: 'Line', orgSection: 'Section', orgTeam: 'Team', orgBase: 'Base', employmentCategory: 'Category' } as const;
  const DAYS = ['2026-11-30', '2026-12-31', '2027-02-28'];

  beforeAll(async () => {
    const t = w.base.tenantId, companies = [w.companyA, companyB];
    const two = async (make: (companyId: string, n: number) => Promise<string>) => Promise.all([make(companies[0], 1), make(companies[0], 2), make(companies[1], 3)]);
    const departments = await two(async (companyId, n) => (await owner.db.insert(schema.department).values({ tenantId: t, companyId, name: `Fictional Department ${n}` }).returning({ id: schema.department.id }))[0].id);
    const positions = await two(async (companyId, n) => (await owner.db.insert(schema.position).values({ tenantId: t, companyId, title: `Fictional Position ${n}` }).returning({ id: schema.position.id }))[0].id);
    const units = await two(async (companyId, n) => (await owner.db.insert(schema.businessUnit).values({ tenantId: t, companyId, code: `ELBU${n}`, name: `Fictional Unit ${n}` }).returning({ id: schema.businessUnit.id }))[0].id);
    const centres = await two(async (companyId, n) => (await owner.db.insert(schema.costCenter).values({ tenantId: t, companyId, code: `ELCC${n}`, name: `Fictional Centre ${n}` }).returning({ id: schema.costCenter.id }))[0].id);
    const locations = await two(async (companyId, n) => (await owner.db.insert(schema.location).values({ tenantId: t, companyId, code: `ELLO${n}`, name: `Fictional Location ${n}` }).returning({ id: schema.location.id }))[0].id);
    const grades: string[] = [];
    for (const n of [1, 2, 3]) grades.push((await owner.db.insert(schema.jobGrade).values({ tenantId: t, code: `ELG${n}`, name: `Fictional Grade ${n}`, rank: n }).returning({ id: schema.jobGrade.id }))[0].id);
    const TYPES = ['full_time', 'part_time', 'contract', 'intern'] as const;
    /** The situations the status, confirmation and service fields tell apart. Nobody leaves on one of DAYS (that day is part b). */
    const SITUATIONS: Record<string, unknown>[] = [
      {}, { confirmationDate: '2024-07-01' }, { finalConfirmationDate: '2027-01-15', confirmationDate: '2024-07-01' }, { probationEndDate: '2026-12-15' }, { provisionalEndOn: '2027-06-30' },
      { resignationDate: '2027-01-10' }, { lastWorkingDate: '2027-04-30', confirmationDate: '2024-07-01' }, { resignationDate: '2026-10-31' }, { terminatedOn: '2026-10-31' }, { terminatedOn: '2027-01-31' },
      { blacklistedAt: '2026-06-01' }, { hiredOn: '2026-12-05' }, { hiredOn: '2027-01-04' }, { hiredOn: '2021-12-01' }, { hiredOn: '2016-02-28', confirmationDate: '2016-08-28' }, { hiredOn: '2020-02-29' },
    ];
    population = [];
    for (let i = 0; i < 48; i++) {
      const c = i % 3 === 2 ? 1 : 0, pick = <T,>(list: T[], by: number): T => (c === 1 ? list[2] : list[Math.floor(i / by) % 2]);
      const situation = SITUATIONS[i % SITUATIONS.length], hiredOn = String(situation.hiredOn ?? `20${22 + (i % 4)}-03-0${1 + (i % 9)}`);
      const place: Place = { departmentId: pick(departments, 1), employmentType: TYPES[i % 4], validFrom: hiredOn,
        ...(i % 5 ? { businessUnitId: pick(units, 2) } : {}), ...(i % 4 ? { positionId: pick(positions, 3) } : {}), ...(i % 6 ? { costCenterId: pick(centres, 4) } : {}), ...(i % 7 ? { locationId: pick(locations, 5) } : {}) };
      const org = Object.fromEntries(Object.entries(ORG).flatMap(([field, word], f) => ((i + f) % 5 === 0 ? [] : [[field, `${word} ${1 + ((i >> (f % 4)) % 3)}`]])));
      const places: Place[] = i % 8 === 3
        // Moved in the period: one row ends, the next begins, and a corrected row that no longer counts.
        ? [{ ...place, validTo: '2026-12-10' }, { ...place, departmentId: departments[c === 1 ? 2 : 1], employmentType: TYPES[(i + 1) % 4], costCenterId: undefined, validFrom: '2026-12-11' },
          { ...place, positionId: positions[c === 1 ? 2 : 0], employmentType: 'intern', supersededAt: new Date('2026-01-01T00:00:00Z') }]
        // Moved before the period: the fields of the row that ended count for nothing, nor do they mix with the present one's.
        : i % 8 === 6 ? [{ departmentId: departments[c === 1 ? 2 : 0], employmentType: TYPES[(i + 2) % 4], locationId: locations[c === 1 ? 2 : 1], validFrom: hiredOn, validTo: '2026-06-01' }, { ...place, validFrom: '2026-06-01' }]
        // Nobody recorded where this one works.
        : i % 16 === 9 ? [] : [place];
      population.push((await hire({ companyId: companies[c], ...(i % 3 ? { gradeId: grades[i % grades.length] } : {}), ...org, ...situation, hiredOn, places })).id);
    }
    values = { departmentIds: departments, positionIds: positions, businessUnitIds: units, costCenterIds: centres, workLocationIds: locations, gradeIds: grades, employmentTypes: [...TYPES],
      ...Object.fromEntries(Object.entries(ORG).map(([field, word]) => [field, [1, 2, 3].map((n) => `${word} ${n}`)])),
      employmentStatuses: ['probation', 'active', 'active_serving_notice', 'resigned', 'blacklisted'], confirmationStatuses: ['confirmed', 'probation'],
      hiredFrom: ['2024-03-01', '2026-12-05'], hiredTo: ['2020-02-29', '2025-03-04'], minYearsOfService: [0, 1, 3, 10], maxYearsOfService: [0, 2, 6] };
  });

  const isList = (field: string) => !['hiredFrom', 'hiredTo', 'minYearsOfService', 'maxYearsOfService'].includes(field);
  /** Both answers for each criteria, on each day: the rule's in one statement a day, the shared filters' in one statement. */
  async function compare(cases: { label: string; criteria: Record<string, unknown> }[]): Promise<{ label: string; day: string; expected: string[]; answered: string[] }[]> {
    const companies = [w.companyA, companyB], out: { label: string; day: string; expected: string[]; answered: string[] }[] = [];
    // The form's own reading of the posted fields, so that a field it would refuse or drop could not pass here.
    const criteria = cases.map((c) => eligibilityCriteria(c.criteria));
    for (const day of DAYS) {
      const answered = await ruled(w.admin, criteria.map((c) => ({ companies, criteria: c })), day);
      const expected = await withTenant(w.admin, (tx) => resolveOrgCriteriaTargetsBatch(tx, criteria.map((c) => ({ criteria: { ...c, companyIds: companies } as OrgCriteria, asOf: day }))));
      cases.forEach((c, i) => out.push({ label: c.label, day, expected: [...expected[i]].sort(), answered: [...answered[i].employed].sort() }));
    }
    return out;
  }

  it('covers every offered field, and each of its values selects some and leaves some', async () => {
    expect(Object.keys(values).sort()).toEqual([...ELIGIBILITY_FIELDS].sort());
    const cases = Object.entries(values).flatMap(([field, list]) => list.map((value) => ({ label: `${field} ${String(value)}`, criteria: { [field]: isList(field) ? [value] : value } })));
    const all = await compare(cases);
    for (const x of all) expect({ what: `${x.label} on ${x.day}`, ids: x.answered }).toEqual({ what: `${x.label} on ${x.day}`, ids: x.expected });
    // The comparison proves something: every field has a value that leaves some of the employed people out and keeps others.
    const employed = (await compare([{ label: 'everybody', criteria: {} }]))[0];
    expect(employed.answered).toEqual(employed.expected);
    expect(employed.expected.length).toBeGreaterThan(30);
    for (const field of Object.keys(values)) {
      expect({ field, tells: all.some((x) => x.label.startsWith(`${field} `) && x.day === DAYS[0] && x.expected.length > 0 && x.expected.length < employed.expected.length) }).toEqual({ field, tells: true });
    }
  });

  it('agrees on several values of one field and on fields together, which must hold on the same day', async () => {
    const fields = Object.keys(values), cases: { label: string; criteria: Record<string, unknown> }[] = [];
    for (const field of fields.filter(isList)) cases.push({ label: `all of ${field}`, criteria: { [field]: values[field] } }, { label: `two of ${field}`, criteria: { [field]: values[field].slice(0, 2) } });
    for (let i = 0; i < fields.length; i++) for (const step of [1, 4, 7]) {
      const a = fields[i], b = fields[(i + step) % fields.length], c = fields[(i + 2 * step + 1) % fields.length];
      const of = (field: string, n: number) => (isList(field) ? values[field].slice(n % 2, (n % 2) + 2) : values[field][n % values[field].length]);
      cases.push({ label: `${a} and ${b}`, criteria: { [a]: of(a, i), [b]: of(b, i + 1) } }, { label: `${a}, ${b} and ${c}`, criteria: { [a]: of(a, i), [b]: of(b, i + 1), [c]: of(c, i + 2) } });
    }
    const all = await compare(cases);
    for (const x of all) expect({ what: `${x.label} on ${x.day}`, ids: x.answered }).toEqual({ what: `${x.label} on ${x.day}`, ids: x.expected });
    expect(all.filter((x) => x.label.includes(' and ') && x.expected.length > 0).length).toBeGreaterThan(40);
  });

  it('answers only for the companies named, only for the people asked about, and nobody for a rule without a company', async () => {
    const [b, none, both] = await ruled(w.admin, [{ companies: [companyB], criteria: {} }, { companies: [], criteria: {} }, { companies: [w.companyA, companyB], criteria: {} }], DAYS[0]);
    const inB = new Set((await owner.db.select({ id: schema.employment.id }).from(schema.employment).where(eq(schema.employment.companyId, companyB))).map((e) => e.id));
    expect(b.all.length).toBeGreaterThan(5);
    expect(b.all.every((id) => inB.has(id))).toBe(true);
    expect(both.all.length).toBeGreaterThan(b.all.length);
    expect(none.all).toEqual([]);
    const asked = await withTenant(w.admin, (tx) => tx.execute<{ employment_id: string }>(sql`select employment_id from app.payroll_txn_criteria_employments(
      ${JSON.stringify([{ id: randomUUID(), companies: [w.companyA, companyB], criteria: {} }])}::jsonb, ${DAYS[0]}::date, ${DAYS[0]}::date, ${`{${population[0]}}`}::uuid[])`));
    expect(asked.map((r) => r.employment_id)).toEqual([population[0]]);
    // The number beside the form is the same question, asked today, limited to companies the administrator runs payroll for.
    expect((await submissionEligibility(w.admin, { companyIds: [companyB], criteria: {}, today: DAYS[0] })).count).toBe(b.employed.length);
  });

  it('refuses a field that is not offered, or a value of the wrong kind, and never drops one', async () => {
    for (const bad of [{ genders: ['female'] }, { races: ['x'] }, { companyIds: [companyB] }, { employmentStatuses: ['on_leave'] }, { employmentTypes: ['casual'] }, { departmentIds: ['not-an-id'] },
      { hiredFrom: '2026-02-30' }, { minYearsOfService: 1.5 }, { minYearsOfService: -1 }, { orgDivision: 'Division 1' }, { orgDivision: [''] }, ['departmentIds'], 'everyone']) {
      expect({ bad, code: await codeOf(Promise.resolve().then(() => eligibilityCriteria(bad))) }).toEqual({ bad, code: 'configCriteria' });
    }
    // An emptied field is no limit; it is not kept as one.
    expect(eligibilityCriteria({ departmentIds: [], hiredFrom: '', minYearsOfService: null })).toEqual({});
  });
});

describe('aa66fa72 (b) and (c): the payroll month, and what a submitter is told', () => {
  let clerk: SubmissionLogin, item: string, deptX: string, deptY: string, configX: string, configAll: string;
  beforeAll(async () => {
    clerk = await w.login('Fictional Eligibility Clerk');
    item = await w.payItem('EL_ALLOW');
    const department = async (name: string) => (await owner.db.insert(schema.department).values({ tenantId: w.base.tenantId, companyId: w.companyA, name }).returning({ id: schema.department.id }))[0].id;
    deptX = await department('Fictional Month X'); deptY = await department('Fictional Month Y');
    configX = (await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [item], criteria: { departmentIds: [deptX] } })).id;
    configAll = (await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [item] })).id;
  });
  /** The person as the configuration of Department X answers for the month: true or false = employed in it, null = not in it. */
  const inX = async (e: Hired, period = PERIOD): Promise<boolean | null> => {
    const [row] = await searchSubmitterEmployees(clerk, { configId: configX, companyId: w.companyA, payPeriod: period, term: e.code });
    return row ? row.employedInPeriod : null;
  };

  it('a transfer in the month counts with the last day of the month', async () => {
    const leftX = await hire({ places: [{ departmentId: deptX, validTo: '2026-11-15' }, { departmentId: deptY, validFrom: '2026-11-16' }] });
    const cameToX = await hire({ places: [{ departmentId: deptY, validTo: '2026-11-15' }, { departmentId: deptX, validFrom: '2026-11-16' }] });
    const cameOnTheLastDay = await hire({ places: [{ departmentId: deptY, validTo: '2026-11-29' }, { departmentId: deptX, validFrom: '2026-11-30' }] });
    const movesNextMonth = await hire({ places: [{ departmentId: deptX, validTo: '2026-11-30' }, { departmentId: deptY, validFrom: '2026-12-01' }] });
    expect(await Promise.all([leftX, cameToX, cameOnTheLastDay, movesNextMonth].map((e) => inX(e)))).toEqual([null, true, true, true]);
    expect(await Promise.all([leftX, cameToX, cameOnTheLastDay, movesNextMonth].map((e) => inX(e, '2026-10')))).toEqual([true, null, null, true]);
    expect(await Promise.all([leftX, cameToX, cameOnTheLastDay, movesNextMonth].map((e) => inX(e, '2026-12')))).toEqual([null, true, true, null]);
  });

  it('someone who leaves in the month stays covered, with the details of their last day', async () => {
    const leaver = await hire({ terminatedOn: '2026-11-12', places: [{ departmentId: deptX, validTo: '2026-11-12' }] });
    const resignedInMonth = await hire({ resignationDate: '2026-11-20', places: [{ departmentId: deptX }] });
    const movedThenLeft = await hire({ terminatedOn: '2026-11-25', places: [{ departmentId: deptX, validTo: '2026-11-09' }, { departmentId: deptY, validFrom: '2026-11-10' }] });
    expect(await Promise.all([leaver, resignedInMonth, movedThenLeft].map((e) => inX(e)))).toEqual([true, true, null]);
    // The month after, the one whose employment ended is still an employee of X, and is said to be not employed in the month.
    expect(await inX(leaver, '2026-12')).toBe(false);
    // Active only: serving out their last month they are still answered for that month, and no longer in the next.
    const active = (await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [item], criteria: { employmentStatuses: ['active', 'active_serving_notice'], departmentIds: [deptX] } })).id;
    const months = async (e: Hired) => Promise.all(['2026-10', '2026-11', '2026-12'].map(async (payPeriod) => (await searchSubmitterEmployees(clerk, { configId: active, companyId: w.companyA, payPeriod, term: e.code })).length));
    expect(await months(leaver)).toEqual([1, 1, 0]);
    expect(await months(resignedInMonth)).toEqual([1, 1, 0]);
  });

  it('a later joiner and an earlier leaver are found and said to be not employed in the month; each joins the month they start', async () => {
    const joiner = await hire({ hiredOn: '2026-12-01', places: [{ departmentId: deptX }] });
    const lastDay = await hire({ hiredOn: '2026-11-30', places: [{ departmentId: deptX }] });
    const gone = await hire({ terminatedOn: '2026-10-31', places: [{ departmentId: deptX }] });
    expect(await Promise.all([joiner, lastDay, gone].map((e) => inX(e)))).toEqual([false, true, false]);
    expect(await inX(joiner, '2026-12')).toBe(true);
    // Not limited by department, the answer is the same: "not employed" is said, never hidden as "does not exist".
    expect((await searchSubmitterEmployees(clerk, { configId: configAll, companyId: w.companyA, payPeriod: PERIOD, term: joiner.code })).map((e) => e.employedInPeriod)).toEqual([false]);
  });

  it('a rehired person is answered by period: only the one that is in the configuration', async () => {
    const first = await hire({ name: 'Fictional Eligibility Rehired', code: 'EL-REHIRE', terminatedOn: '2026-11-08', places: [{ departmentId: deptY, validTo: '2026-11-08' }] });
    const second = await hire({ personId: first.personId, code: 'EL-REHIRE', hiredOn: '2026-11-16', places: [{ departmentId: deptX }] });
    const found = await searchSubmitterEmployees(clerk, { configId: configX, companyId: w.companyA, payPeriod: PERIOD, term: 'EL-REHIRE' });
    expect(found.map((e) => [e.employmentId, e.employedInPeriod])).toEqual([[second.id, true]]);
    expect((await searchSubmitterEmployees(clerk, { configId: configAll, companyId: w.companyA, payPeriod: PERIOD, term: 'EL-REHIRE' })).map((e) => e.employmentId).sort()).toEqual([first.id, second.id].sort());
  });

  it('an employment reverted with its import is not offered', async () => {
    const kept = await hire({ places: [{ departmentId: deptX }] }), reverted = await hire({ name: 'Fictional Eligibility Reverted', places: [{ departmentId: deptX }] });
    expect(await inX(reverted)).toBe(true);
    await owner.client`update employment set voided_at = now(), voided_by = ${w.base.adminUserId}::uuid, void_reason = 'fixture revert', voided_import_attempt_id = ${randomUUID()}::uuid,
      voided_employee_code = employee_code, employee_code = null where id = ${reverted.id}::uuid`;
    const names = async (configId: string) => (await searchSubmitterEmployees(clerk, { configId, companyId: w.companyA, payPeriod: PERIOD, term: 'Eligibility Reverted' })).length;
    expect([await names(configX), await names(configAll), await inX(kept)]).toEqual([0, 0, true]);
  });

  it('tells a submitter nothing outside the one configuration and company, and no new facts', async () => {
    const x = await hire({ places: [{ departmentId: deptX }] }), y = await hire({ places: [{ departmentId: deptY }] }), nowhere = await hire();
    const elsewhere = await hire({ companyId: companyB });
    expect(await Promise.all([x, y, nowhere, elsewhere].map((e) => inX(e)))).toEqual([true, null, null, null]);
    const [row] = await searchSubmitterEmployees(clerk, { configId: configX, companyId: w.companyA, payPeriod: PERIOD, term: x.code });
    expect(row).toEqual({ employmentId: x.id, employeeCode: x.code, name: x.name, employedInPeriod: true, rows: 0, self: false });
    // Nobody matches the words: nobody is answered (an empty list of matches is not "no limit").
    expect(await searchSubmitterEmployees(clerk, { configId: configAll, companyId: w.companyA, payPeriod: PERIOD, term: 'no such employee' })).toEqual([]);
    expect(await searchSubmitterEmployees(clerk, { configId: configAll, companyId: w.companyA, payPeriod: PERIOD, term: '%%' })).toEqual([]);
    // One letter is not a search, and another company or somebody else's configuration answers nothing.
    expect(await searchSubmitterEmployees(clerk, { configId: configAll, companyId: w.companyA, payPeriod: PERIOD, term: 'F' })).toEqual([]);
    expect(await searchSubmitterEmployees(clerk, { configId: configAll, companyId: companyB, payPeriod: PERIOD, term: elsewhere.code })).toEqual([]);
    const other = await w.login('Fictional Eligibility Other');
    expect(await searchSubmitterEmployees(other, { configId: configAll, companyId: w.companyA, payPeriod: PERIOD, term: x.code })).toEqual([]);
  });

  it('the database itself: columns, the empty question, and the pages of the whole list', async () => {
    type Row = { employment_id: string; employee_code: string | null; employed_in_period: boolean };
    const ask = (s: SessionContext, p: { config?: string; codes?: string[]; ids?: string[]; after?: string | null; limit?: number }) => withTenant(s, (tx) => tx.execute<Row>(sql`
      select * from app.payroll_txn_config_employees(${p.config ?? configX}::uuid, ${w.companyA}::uuid, ${PERIOD}, null,
        ${p.codes ? sql`${`{${p.codes.join(',')}}`}::text[]` : sql`null::text[]`}, ${p.ids ? sql`${`{${p.ids.join(',')}}`}::uuid[]` : sql`null::uuid[]`}, ${p.after ?? null}::uuid, ${p.limit ?? 50})`));
    expect((await ask(clerk, { codes: [] })).length).toBe(0);
    expect((await ask(clerk, { ids: [] })).length).toBe(0);
    expect((await ask(clerk, { codes: ['EL-NOBODY'] })).length).toBe(0);
    // The whole list of a configuration (stage 2 shows it): the employed only, in Employee ID order, page by page.
    const whole = await ask(clerk, {});
    expect(whole.length).toBeGreaterThan(5);
    expect(whole.every((r) => r.employed_in_period)).toBe(true);
    const codes = whole.map((r) => r.employee_code ?? '');
    expect(codes).toEqual([...codes].sort());
    const paged: Row[] = [];
    for (let after: string | null = null, n = 0; n < 60; n++) {
      const page: Row[] = await ask(clerk, { after, limit: 3 });
      paged.push(...page);
      if (page.length < 3) break;
      after = page[page.length - 1].employment_id;
    }
    expect(paged.map((r) => r.employment_id)).toEqual(whole.map((r) => r.employment_id));
    expect(Object.keys(whole[0]).sort()).toEqual(['display_name', 'employed_in_period', 'employee_code', 'employment_id', 'period_end', 'period_order', 'period_start', 'person_id']);
    // The administrator has no access row, so the submitter's lookup answers them nothing.
    expect((await ask(w.admin, {})).length).toBe(0);
    // The open rule function reads with the caller's own rights: a submitter who asks it directly sees no colleague.
    const [direct] = await ruled(clerk, [{ companies: [w.companyA, companyB], criteria: {} }], '2026-11-01', '2026-11-30');
    expect(direct.all.filter((id) => id !== clerk.employmentId)).toEqual([]);
  });
});
