/**
 * Board 45febbb2 (D5) — AN ENTITLEMENT TABLE AND ITS EMPLOYEES IN ONE SAVE, as the drawer posts them: the card of the table and the card
 * of its Employee Selection, through `saveLeaveTypeTabAction` against a real database.
 *   · both are written in one transaction, one event for each, and one recalculation starts after the commit;
 *   · a refusal of either writes neither, and the answer names the card, in the words the employees' panel always had;
 *   · another administrator's change of any table's employees after HR opened the drawer refuses the card, before the first write;
 *   · a table saved without its employees being touched writes no selection row, no event of one and no exclusion;
 *   · the employees count from today also where the settings start later, and from its first day for a table that has not started;
 *   · a forged post reaches no table of another leave type or tenant, and nobody without the HR Admin role saves anything.
 * Mocks as in test/leave-one-save-10581fd1-db.test.ts. Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, ended: false, recalculations: [] as { leaveTypeId: string; trigger: string; saved: unknown }[], onRecalculation: null as null | (() => Promise<unknown>) }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { readFileSync: readText } = await import('node:fs');
  const messages = JSON.parse(readText('messages/en.json', 'utf8'));
  const translate = (namespace?: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never });
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translate(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => {
  const { AuthRequiredError } = await import('../lib/auth-errors');
  const session = async () => { if (state.ended) throw new AuthRequiredError(); return state.session; };
  return { ...(await importOriginal<typeof import('../lib/session')>()), getSession: session, getBrowserCommandSession: session };
});
// The module that defines it. What is stored at that moment is read, so that a recalculation inside the Save would be seen.
vi.mock('../core/leave-cohort-job', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../core/leave-cohort-job')>();
  return {
    ...actual,
    createLeaveRecalcJob: vi.fn(async (...args: Parameters<typeof actual.createLeaveRecalcJob>) => {
      state.recalculations.push({ leaveTypeId: args[1].leaveTypeId, trigger: args[1].trigger, saved: await state.onRecalculation?.() });
      return actual.createLeaveRecalcJob(...args);
    }),
  };
});

import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { createEntitlementTemplate } from '../core/entitlement-template';
import { hireEmployee } from '../core/org';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { formatDmy } from '../lib/date-display';
import { todayInKualaLumpur } from '../lib/hr-date';
import { saveEntitlementTableSelection, searchEntitlementSelection } from '../packs/leave/service';
import { adminCtx, closeAll, createAppUser, entitledCtx, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { cardsOf, drawnPage, from } from './helpers/leave-one-save-10581fd1';
import { observeStatements } from './helpers/statement-observer';

const day = (days: number) => new Date(Date.parse(`${todayInKualaLumpur()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
let b: Base, hr: SessionContext;
/** Six fictional employees: four of department A, two of department B. */
let inA: string[], inB: string[];
let type: string, north: string, south: string;
type Choice = { mode: 'criteria'; criteria: Record<string, unknown>; everyone?: boolean; putBack?: unknown; takeOut?: unknown } | { mode: 'named'; ops: unknown[] };

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  hr = await entitledCtx(b);
  Object.assign(state, { session: hr, ended: false, recalculations: [], onRecalculation: null });
  const hire = async (n: number, departmentId: string) =>
    (await hireEmployee(adminCtx(b), { person: { fullName: `Fictional Employee ${n}`, primaryEmail: `fic_${randomUUID().slice(0, 8)}@fixture.test` }, companyId: b.companyId, departmentId, employmentType: 'full_time', hiredOn: '2024-01-01' })).employmentId;
  inA = [await hire(1, b.deptA), await hire(2, b.deptA), await hire(3, b.deptA), await hire(4, b.deptA)];
  inB = [await hire(5, b.deptB), await hire(6, b.deptB)];
  type = await addType();
  north = await table(type, 'Fictional North');
  south = await table(type, 'Fictional South');
  await saveEntitlementTableSelection(hr, { templateLineageId: north, selection: { mode: 'criteria', criteria: { departmentIds: [b.deptA] } } });
  await saveEntitlementTableSelection(hr, { templateLineageId: south, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: [inB[0]!] }] } });
});

const addType = async (tenantId = b.tenantId) =>
  (await owner.db.insert(schema.leaveType).values({ tenantId, code: `FIC_${randomUUID().slice(0, 8).toUpperCase()}`, name: `Fictional ${randomUUID().slice(0, 6)}`, paid: true, counting: 'working_days', accrualMethod: 'grant_on_hire_prorated' })
    .returning({ id: schema.leaveType.id }))[0]!.id;
const table = async (leaveTypeId: string, name: string, validFrom = '2020-01-01') =>
  (await createEntitlementTemplate(hr, { leaveTypeId, name, serviceBands: [{ fromYears: 0, toYears: null, days: 14 }], validFrom })).lineageId;
const cards = async () => cardsOf(type, (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, type)))[0]!.name);
/** The basis of the figures HR sees for this choice. */
const basisOf = async (lineageId: string, selection: Choice) => (await searchEntitlementSelection(hr, { templateLineageId: lineageId, selection, figuresOnly: true })).check!.basis;
const employees = (lineageId: string, selection: Choice | string, basis: string): LeaveTypeTabCard =>
  ({ kind: 'selection', entries: [['lineageId', lineageId], ['selection', typeof selection === 'string' ? selection : JSON.stringify(selection)], ['basis', basis]] });
const save = (leaveTypeId: string, ...sent: LeaveTypeTabCard[]) => saveLeaveTypeTabAction({ leaveTypeId, cards: sent });
/** Everything stored of these leave types' tables and who is in them, byte for byte. */
const everything = async () => (await owner.db.execute<{ j: string }>(sql`select concat_ws(' | ',
  (select jsonb_agg(to_jsonb(e) order by e.id)::text from entitlement_template e), (select jsonb_agg(to_jsonb(r) order by r.id)::text from entitlement_eligibility_rule r),
  (select jsonb_agg(to_jsonb(m) order by m.rule_id, m.employment_id)::text from entitlement_eligibility_member m),
  (select jsonb_agg(to_jsonb(x) order by x.rule_id, x.employment_id)::text from entitlement_eligibility_exclusion x),
  (select jsonb_agg(to_jsonb(t) order by t.id)::text from leave_type t)) as j`))[0]!.j;
const versions = (lineageId: string) => owner.db.select().from(schema.entitlementTemplate).where(eq(schema.entitlementTemplate.lineageId, lineageId)).orderBy(asc(schema.entitlementTemplate.validFrom));
/** Who HR took out of a table, and from when. */
const out = async (lineageId: string) => Array.from(await owner.db.execute<{ id: string; from: string }>(sql`select x.employment_id as id, x.valid_from::text as "from" from entitlement_eligibility_exclusion x
  join entitlement_eligibility_rule r on r.id = x.rule_id where r.template_lineage_id = ${lineageId}::uuid and r.valid_to is null order by 1`)).map((r) => [r.id, r.from]);
const lastEvent = async () => Number((await owner.db.execute<{ n: string }>(sql`select coalesce(max(sequence), 0)::text as n from public.domain_event`))[0]!.n);
const eventsSince = async (at: number) => (await owner.db.select({ type: schema.domainEvent.eventType }).from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.tenantId, b.tenantId), gt(schema.domainEvent.sequence, at))).orderBy(asc(schema.domainEvent.sequence))).map((e) => e.type).filter((name) => /^entitlement-/.test(name));
const A = (): Choice => ({ mode: 'criteria', criteria: { departmentIds: [b.deptA] } });
const CHANGED = /^The entitlement tables of .+ were changed while this panel was open\./;

describe('45febbb2 · a table and its employees in one Save', () => {
  it('writes both together: one transaction, one event for each, one recalculation after the commit, and says how many are in the table', async () => {
    const c = await cards(), page = await drawnPage(hr, type);
    const choice = { ...A(), takeOut: [inA[1]!] } as Choice;
    const basis = await basisOf(north, choice), at = await lastEvent();
    state.onRecalculation = async () => [(await versions(north)).at(-1)!.name, (await out(north)).length];
    const observed = await observeStatements(() => save(type, from(page, employees(north, choice, basis)), from(page, c.table(north, { name: 'Fictional North New', days: 16, from: '2020-01-01' }))));
    expect(observed.result).toEqual({ ok: true, saved: 2, drawn: expect.any(Object), at: expect.any(Number), selection: { lineageId: north, employees: 3, startsOn: null } });
    expect(await versions(north)).toMatchObject([{ name: 'Fictional North New', serviceBands: [{ days: 16 }], validTo: null }]);
    expect(await out(north)).toEqual([[inA[1], todayInKualaLumpur()]]);
    // The table first, whatever order they are sent in: its employees are judged on the table as it is saved.
    expect(await eventsSince(at)).toEqual(['entitlement-template.updated', 'entitlement-eligibility.selection-saved']);
    expect(state.recalculations).toEqual([{ leaveTypeId: type, trigger: 'entitlement_template_updated', saved: ['Fictional North New', 1] }]);
    expect(observed.transactions, 'the Save, and the recalculation it starts').toBe(2);
    console.log('ONE_SAVE_BUDGET ' + JSON.stringify({ cards: 'table and employees', statements: observed.statements.length, ms: Math.round(observed.ms) }));
  });

  it('the employees alone start one recalculation too, and a list of names is saved the same way', async () => {
    const choice: Choice = { mode: 'named', ops: [{ kind: 'add', employmentIds: [inB[1]!] }] };
    expect(await save(type, employees(south, choice, await basisOf(south, choice)))).toEqual({ ok: true, saved: 1, selection: { lineageId: south, employees: 2, startsOn: null } });
    expect(state.recalculations.map((r) => r.trigger)).toEqual(['entitlement_selection_saved']);
  });

  it('a table saved without touching its employees writes no selection row, and no event of one', async () => {
    const choice = { ...A(), takeOut: [inA[0]!] } as Choice;
    await save(type, employees(north, choice, await basisOf(north, choice)));
    const rows = async () => [await owner.db.select().from(schema.entitlementEligibilityRule).orderBy(asc(schema.entitlementEligibilityRule.id)), await out(north)];
    const before = await rows(), at = await lastEvent(), c = await cards();
    expect(await save(type, from(await drawnPage(hr, type), c.table(north, { name: 'Fictional North', days: 20, from: day(20) })))).toMatchObject({ ok: true, saved: 1 });
    expect(await rows()).toEqual(before);
    expect(await eventsSince(at), 'settings that start later are a new version of the table').toEqual(['entitlement-template.superseded']);
  });

  it('the settings start later, the employees count from today; of a table that has not started, from its first day', async () => {
    const c = await cards(), choice = { ...A(), takeOut: [inA[2]!] } as Choice;
    const answer = await save(type, from(await drawnPage(hr, type), c.table(north, { name: 'Fictional North', days: 20, from: day(20) })), employees(north, choice, await basisOf(north, choice)));
    expect(answer).toMatchObject({ ok: true, selection: { employees: 3, startsOn: null } });
    expect((await versions(north)).map((v) => v.validFrom)).toEqual(['2020-01-01', day(20)]);
    expect(await out(north)).toEqual([[inA[2], todayInKualaLumpur()]]);

    const later = await table(type, 'Fictional Later', day(30));
    const b2: Choice = { mode: 'criteria', criteria: { departmentIds: [b.deptB] }, takeOut: [inB[0]!] };
    expect(await save(type, employees(later, b2, await basisOf(later, b2)))).toMatchObject({ ok: true, selection: { lineageId: later, employees: 1, startsOn: day(30) } });
    expect(await out(later)).toEqual([[inB[0], day(30)]]);
  });
});

describe('45febbb2 · a refusal of one writes neither', () => {
  it('the table is refused: its employees stay as they are, and only the table is named', async () => {
    const c = await cards(), choice = { ...A(), takeOut: [inA[0]!] } as Choice, basis = await basisOf(north, choice);
    const before = await everything(), at = await lastEvent();
    const answer = await save(type, c.table(north, { name: 'Fictional North', days: 16, from: '2019-01-01' }), employees(north, choice, basis));
    expect(answer).toEqual({ ok: false, errors: [{ index: 0, code: 'start_too_early', error: `This entitlement table has been in force since ${formatDmy('2020-01-01')}. Choose that date, or a later one to start a new version.` }] });
    expect(await everything()).toBe(before);
    expect(await eventsSince(at)).toEqual([]);
    expect(state.recalculations).toEqual([]);
  });

  it('the employees are refused: nobody left, in two tables, too many, or what is no choice; the table stays as it is', async () => {
    const c = await cards();
    const before = await everything(), at = await lastEvent();
    const settings = c.table(north, { name: 'Fictional Renamed', days: 16, from: '2020-01-01' });
    const basis = await basisOf(north, A());
    const cases: [string, Choice | string, { code: string; error: RegExp }][] = [
      ['everybody unticked', { ...A(), takeOut: inA } as Choice, { code: 'selection', error: /nobody matches this group/ }],
      ['somebody of another table', { mode: 'criteria', criteria: { departmentIds: [b.deptA, b.deptB] } }, { code: 'overlap', error: /already in Fictional South: Fictional Employee 5/ }],
      ['501 unticked', { ...A(), takeOut: Array.from({ length: 501 }, () => randomUUID()) } as Choice, { code: 'selection', error: /^No more than 500 employees .* By name/ }],
      ['no names', { mode: 'named', ops: [{ kind: 'clear' }] }, { code: 'selection', error: /Tick at least one employee/ }],
      ['no filter and no tick for everybody', { mode: 'criteria', criteria: {} }, { code: 'selection', error: /Choose at least one filter/ }],
      ['no ids', { ...A(), takeOut: ['x'] } as Choice, { code: 'selection', error: /could not be read/ }],
    ];
    for (const [what, choice, { code, error }] of cases) {
      const answer = await save(type, settings, employees(north, choice, basis));
      expect(answer, what).toMatchObject({ ok: false, errors: [{ index: 1, code }] });
      if (!answer.ok) { expect(answer.errors, what).toHaveLength(1); expect(answer.errors[0]!.error, what).toMatch(error); }
      expect(await everything(), what).toBe(before);
    }
    for (const broken of ['', 'x', '[]', '{}', '{"mode":"all"}']) {
      const answer = await save(type, settings, employees(north, broken, basis));
      expect(answer.ok, broken).toBe(false);
      expect(JSON.stringify(answer)).not.toMatch(/Failed query|undefined|Unexpected/);
    }
    expect(await everything()).toBe(before);
    expect(await eventsSince(at)).toEqual([]);
    expect(state.recalculations).toEqual([]);
  });

  it('another administrator changed who is in a table in between, this one or the one beside it: refused before anything is written', async () => {
    const c = await cards(), page = await drawnPage(hr, type), choice = { ...A(), takeOut: [inA[0]!] } as Choice;
    for (const change of [
      () => saveEntitlementTableSelection(hr, { templateLineageId: south, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: [inB[1]!] }] } }),
      () => saveEntitlementTableSelection(hr, { templateLineageId: north, selection: { mode: 'criteria', criteria: { departmentIds: [b.deptA] }, takeOut: [inA[3]!] } as never }),
    ]) {
      const basis = await basisOf(north, choice);
      await change();
      const before = await everything();
      const answer = await save(type, from(page, c.table(north, { name: 'Fictional North', days: 16, from: '2020-01-01' })), employees(north, choice, basis));
      expect(answer).toMatchObject({ ok: false, errors: [{ index: 1, code: 'stale', error: expect.stringMatching(CHANGED) }] });
      expect(await everything()).toBe(before);
    }
    for (const basis of ['', 'x']) expect(await save(type, employees(north, choice, basis)), 'a card that does not say what HR saw').toMatchObject({ ok: false, errors: [{ index: 0, code: 'stale' }] });
    // The other way round: somebody changed the table's settings. Its employees are not saved without it.
    const basis = await basisOf(north, choice);
    expect(await save(type, from(page, c.table(north, { name: 'Fictional North', days: 30, from: '2020-01-01' })))).toMatchObject({ ok: true });
    const before = await everything();
    expect(await save(type, from(page, c.table(north, { name: 'Fictional North', days: 16, from: '2020-01-01' })), employees(north, choice, basis))).toMatchObject({ ok: false, errors: [{ index: 0, code: 'changed' }] });
    expect(await everything()).toBe(before);
  });

  it('two Saves of the same table\'s employees at the same moment: one is saved, the other is told', async () => {
    const one = { ...A(), takeOut: [inA[0]!] } as Choice, other = { ...A(), takeOut: [inA[1]!] } as Choice;
    const basis = await basisOf(north, one);
    const answers = await Promise.all([save(type, employees(north, one, basis)), save(type, employees(north, other, basis))]);
    expect(answers.map((a) => a.ok).sort()).toEqual([false, true]);
    expect(answers.find((a) => !a.ok)).toMatchObject({ errors: [{ index: 0, code: 'stale' }] });
    expect(await out(north)).toEqual([[answers[0]!.ok ? inA[0] : inA[1], todayInKualaLumpur()]]);
  });
});

describe('45febbb2 · a forged post', () => {
  it('reaches no table of another leave type or tenant', async () => {
    const other = await addType(), theirs = await table(other, 'Fictional Other');
    const everybody: Choice = { mode: 'criteria', criteria: {}, everyone: true };
    const basis = await basisOf(theirs, everybody), before = await everything();
    const gone = { ok: false, errors: [{ index: 0, code: 'selection', error: 'That entitlement table no longer exists.' }] };
    expect(await save(type, employees(theirs, everybody, basis))).toEqual(gone);
    const elsewhere = await seedBase();
    const foreign = await createEntitlementTemplate(adminCtx(elsewhere), { leaveTypeId: elsewhere.annualLeaveTypeId, name: 'Fictional Foreign', serviceBands: [{ fromYears: 0, toYears: null, days: 8 }], validFrom: '2020-01-01' });
    expect(await save(type, employees(foreign.lineageId, everybody, basis))).toEqual(gone);
    expect(await save(type, employees('x', everybody, basis))).toMatchObject({ ok: false, errors: [{ index: 0 }] });
    expect((await owner.db.select().from(schema.entitlementEligibilityRule).where(eq(schema.entitlementEligibilityRule.templateLineageId, theirs)))).toEqual([]);
    expect(before.length).toBeGreaterThan(0);
    expect(state.recalculations).toEqual([]);
  });

  it('is refused for an employee and for a manager', async () => {
    const choice = { ...A(), takeOut: [inA[0]!] } as Choice, basis = await basisOf(north, choice), before = await everything();
    for (const role of ['employee', 'manager'] as const) {
      const [person] = Array.from(await owner.db.execute<{ id: string }>(sql`select person_id as id from employment where id = ${inA[role === 'employee' ? 2 : 3]!}::uuid`));
      state.session = { tenantId: b.tenantId, personId: person!.id, roles: [role], userId: await createAppUser(b.tenantId, person!.id, role), entitlements: harnessSnapshot(b.tenantId) } satisfies SessionContext;
      await expect(save(type, employees(north, choice, basis))).rejects.toThrow();
      expect(await everything()).toBe(before);
    }
  });
});
