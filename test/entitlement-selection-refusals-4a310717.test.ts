/**
 * Board 4a310717 — WHAT THE SELECT ELIGIBLE EMPLOYEES PANEL REFUSES AND KEEPS, through its own server actions, called as the
 * browser calls them and as anybody could (session and translations mocked at the Next.js edge only), on the fictional group:
 *  A. a direct post is refused with nothing written: not an administrator; everybody without "All active employees"; a group with
 *     nobody in it; no name; a stopped table; a configuration that changed since, or no word of which one; two tables; companies
 *     the administrator does not manage, whether chosen or replaced;
 *  B. a saved group's hire date and years of service limits survive the real save until HR removes them;
 *  C. sixty ticks one by one are one change, and save;
 *  D. "Copy from another table" across leave types, and never of employees the administrator may not see.
 * Every name is invented.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/entitlement-tables' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` });
  }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import {
  listEntitlementSelectionSourcesAction,
  saveEntitlementSelectionAction,
  searchEntitlementSelectionAction,
} from '../app/admin/leave/entitlements/templates/selection-actions';
import type { SessionContext } from '../db/client';
import { addDaysIso as addDays } from '../lib/roster-month';
import { todayInKualaLumpur } from '../lib/hr-date';
import { splitGroupLimits } from '../lib/selection-limits';
import { withSelectionOp } from '../lib/selection-ops';
import { listEntitlementSelectionSources, searchEntitlementSelection, type SelectionOp } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { leaveTypeWith } from './helpers/entitlement-coverage-fixture';

const TODAY = todayInKualaLumpur();
const T = 'admin.entitlementSelection.';
let b: Base;
let fixture: ScaleFixture;
type Employee = { id: string; company_id: string };
let active: Employee[];
const as = (session: SessionContext) => {
  state.session = { ...session };
};

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 400, events: 50 });
  // Hire dates from 2010 to 2025, so a limit on them leaves some employees out.
  await owner.client`update employment set hired_on = '2010-01-01'::date + (right(employee_code, -3)::int * 13) where tenant_id = ${b.tenantId}::uuid and employee_code ~ '^FX-[0-9]+$'`;
  active = Array.from(
    await owner.db.execute<Employee>(sql`select id, company_id from employment where tenant_id = ${b.tenantId}::uuid and hired_on <= ${TODAY}::date
      and (terminated_on is null or terminated_on >= ${TODAY}::date) order by employee_code, id`),
  );
  as(fixture.personas.group);
}, 600_000);
afterAll(closeAll);

const plain = (name: string) => [{ name: 'New table', validFrom: '2020-01-01' }, { name, validFrom: '2020-01-01' }];
/** Everything Save Selection can write. */
const written = async () =>
  Array.from(
    await owner.db.execute<Record<string, string>>(sql`select
      (select coalesce(jsonb_agg(to_jsonb(r) order by r.id), '[]')::text from entitlement_eligibility_rule r where r.tenant_id = ${b.tenantId}::uuid) as rules,
      (select coalesce(jsonb_agg(m.rule_id::text || m.employment_id order by m.rule_id, m.employment_id), '[]')::text from entitlement_eligibility_member m where m.tenant_id = ${b.tenantId}::uuid) as members,
      (select count(*)::text from domain_event e where e.tenant_id = ${b.tenantId}::uuid and e.event_type like 'entitlement-eligibility%') as events`),
  )[0];
const stored = async (lineageId: string) =>
  Array.from(
    await owner.db.execute<{ criteria: Record<string, unknown>; mode: string; members: string[] }>(sql`select r.criteria, r.selection_mode as mode,
      array(select m.employment_id::text from entitlement_eligibility_member m where m.rule_id = r.id order by 1) as members
      from entitlement_eligibility_rule r where r.template_lineage_id = ${lineageId}::uuid and r.valid_to is null`),
  );
type Choice = { mode: 'criteria'; criteria: Record<string, unknown>; everyone?: boolean } | { mode: 'named'; ops: SelectionOp[] };
async function check(templateLineageId: string, selection: Choice) {
  const answer = await searchEntitlementSelectionAction({ templateLineageId, selection });
  if (!answer.ok) throw new Error(answer.error);
  return answer.value.check!;
}
/** As the panel saves: with the basis of its last check. */
async function save(templateLineageId: string, selection: Choice) {
  return saveEntitlementSelectionAction({ templateLineageId, ...selection, basis: (await check(templateLineageId, selection)).basis });
}

describe('4a310717 A: refused, with nothing written', () => {
  it('anybody who is not an HR administrator is sent away from all three actions, and the services refuse them too', async () => {
    const type = await leaveTypeWith(b, 'Permission Leave', plain('Other'));
    const lineage = type.tables['New table'];
    const before = await written();
    const { userId, tenantId } = fixture.personas.group;
    for (const roles of [['employee'], ['manager'], []]) {
      const nobody = { ...fixture.personas.group, userId, tenantId, roles } as SessionContext;
      as(nobody);
      const choice = { mode: 'criteria', criteria: {}, everyone: true } as const;
      await expect(searchEntitlementSelectionAction({ templateLineageId: lineage, selection: choice })).rejects.toThrow('NEXT_REDIRECT /');
      await expect(listEntitlementSelectionSourcesAction({ templateLineageId: lineage })).rejects.toThrow('NEXT_REDIRECT /');
      await expect(saveEntitlementSelectionAction({ templateLineageId: lineage, ...choice, basis: '' })).rejects.toThrow('NEXT_REDIRECT /');
      await expect(searchEntitlementSelection(nobody, { templateLineageId: lineage, selection: choice })).rejects.toMatchObject({ code: 'out_of_scope' });
      await expect(listEntitlementSelectionSources(nobody, { templateLineageId: lineage })).rejects.toMatchObject({ code: 'out_of_scope' });
    }
    as(fixture.personas.group);
    expect(await written()).toEqual(before);
  });

  it('everybody without the tick, nobody, no name, a stopped table, a stale or missing basis, two tables', async () => {
    const half = active.slice(0, 30).map((e) => e.id);
    const type = await leaveTypeWith(b, 'Refusals Leave', [
      { name: 'New table', validFrom: '2020-01-01' },
      { name: 'Stopped', validFrom: '2020-01-01', validTo: TODAY },
      { name: 'Taken', validFrom: '2020-01-01', rules: [{ name: 'Taken', criteria: { companyIds: [...fixture.companyIds] }, named: half, validFrom: '2020-01-01' }] },
    ]);
    const lineage = type.tables['New table'];
    const everyone: Choice = { mode: 'criteria', criteria: {}, everyone: true };
    const { basis } = await check(lineage, everyone);
    const before = await written();
    const post = (selection: Choice, over: { templateLineageId?: string; basis?: string } = {}) => saveEntitlementSelectionAction({ templateLineageId: lineage, basis, ...selection, ...over });

    expect(await post({ mode: 'criteria', criteria: {} })).toEqual({ ok: false, error: `${T}errorEmptyCriteria` });
    expect(await post({ mode: 'criteria', criteria: { companyIds: [], hiredFrom: '' }, everyone: false }), 'filters that narrow nothing').toEqual({ ok: false, error: `${T}errorEmptyCriteria` });
    const unused = fixture.companyIds.find((id) => !active.some((e) => e.company_id === id))!;
    expect(await post({ mode: 'criteria', criteria: { companyIds: [unused] } })).toEqual({ ok: false, error: `${T}errorNoMatch` });
    expect(await post({ mode: 'criteria', criteria: { hiredFrom: addDays(TODAY, 1) } }), 'only people who have not joined yet').toEqual({ ok: false, error: `${T}errorNoMatch` });
    expect(await post({ mode: 'named', ops: [] })).toEqual({ ok: false, error: `${T}errorNobodyTicked` });
    expect(await post({ mode: 'named', ops: [{ kind: 'add', employmentIds: [active[40].id] }, { kind: 'clear' }] })).toEqual({ ok: false, error: `${T}errorNobodyTicked` });
    expect(await post(everyone, { templateLineageId: type.tables.Stopped })).toEqual({ ok: false, error: `${T}errorTableStopped` });
    expect(await searchEntitlementSelectionAction({ templateLineageId: type.tables.Stopped, selection: everyone })).toEqual({ ok: false, error: `${T}errorTableStopped` });
    expect(await post(everyone, { templateLineageId: b.tenantId })).toEqual({ ok: false, error: `${T}errorTableMissing` });
    const fine: Choice = { mode: 'named', ops: [{ kind: 'add', employmentIds: [active[40].id] }] };
    for (const wrong of ['', 'another', undefined]) expect(await post(fine, { basis: wrong as string }), `basis ${wrong}`).toEqual({ ok: false, error: `${T}errorStale{"leaveType":"Fictional Refusals Leave"}`, stale: true });
    const tooMany = Array.from({ length: 41 }, (_, i): SelectionOp => ({ kind: i % 2 ? 'addFiltered' : 'removeFiltered', filter: { search: `x${i}` } }));
    expect(await post({ mode: 'named', ops: tooMany })).toEqual({ ok: false, error: `${T}errorTooManyChanges` });

    const two = await post({ mode: 'named', ops: [{ kind: 'add', employmentIds: active.slice(25, 35).map((e) => e.id) }] });
    expect(two).toMatchObject({ ok: false, conflictCount: 5 });
    // 0daeb440: how many, which table, three of the names and how many more.
    const names = Array.from(await owner.db.execute<{ name: string }>(sql`select p.full_name as name from employment e join person p on p.id = e.person_id
      where e.id = any(${`{${active.slice(25, 30).map((e) => e.id).join(',')}}`}::uuid[])`)).map((r) => r.name);
    const error = two.ok ? '' : two.error;
    expect(error).toMatch(/^admin\.entitlementSelection\.errorOverlapOne\{"count":5,"table":"Taken","names":"admin\.entitlementSelection\.errorOverlapMore/);
    expect(error).toContain('\\"count\\":2');
    expect(names.filter((name) => error.includes(name))).toHaveLength(3);
    expect((await check(lineage, { mode: 'named', ops: [{ kind: 'add', employmentIds: active.slice(25, 35).map((e) => e.id) }] })).inOther).toMatchObject({ employees: 5, tables: [{ name: 'Taken', employees: 5 }] });
    expect(await written(), 'not one of them wrote anything').toEqual(before);

    // The other table's names change in place, which leaves its rule as it was: the panel's figures are stale all the same.
    await owner.client`delete from entitlement_eligibility_member where employment_id = ${half[0]}::uuid and tenant_id = ${b.tenantId}::uuid`;
    expect(await post(fine)).toMatchObject({ ok: false, stale: true });
    expect(await save(lineage, fine)).toMatchObject({ ok: true, value: { memberCount: 1 } });
  }, 120_000);

  it('an administrator of one company: names no company, names another one, or would replace a selection that reaches others', async () => {
    const mine = fixture.singleCompanyId;
    const other = active.find((e) => e.company_id !== mine)!;
    const own = active.filter((e) => e.company_id === mine);
    const type = await leaveTypeWith(b, 'One Company Refusals Leave', [
      { name: 'New table', validFrom: '2020-01-01' },
      { name: 'Everybody', validFrom: '2020-01-01', rules: [{ name: 'Everybody', criteria: {}, validFrom: '2020-01-01' }] },
      { name: 'Today', validFrom: '2020-01-01', rules: [{ name: 'Today', criteria: { companyIds: [mine, other.company_id] }, validFrom: TODAY }] },
    ]);
    as(fixture.personas.single);
    try {
      const before = await written();
      const refusals: [string, string, Choice, string, string | null][] = [
        ['no company', 'New table', { mode: 'criteria', criteria: {}, everyone: true }, 'errorCompanyNeeded', 'company_needed'],
        ['no company, narrowed', 'New table', { mode: 'criteria', criteria: { hiredFrom: '2012-01-01' } }, 'errorCompanyNeeded', 'company_needed'],
        ['another company', 'New table', { mode: 'criteria', criteria: { companyIds: [mine, other.company_id] } }, 'errorOutOfScope', 'out_of_scope'],
        ['a group of all companies', 'Everybody', { mode: 'criteria', criteria: { companyIds: [mine] } }, 'errorOutOfScope', 'out_of_scope'],
        ['a group of two companies, changed on its first day', 'Today', { mode: 'criteria', criteria: { companyIds: [mine] } }, 'errorOutOfScope', 'out_of_scope'],
        ['an employee of another company', 'New table', { mode: 'named', ops: [{ kind: 'add', employmentIds: [other.id] }] }, 'errorNobodyTicked', null],
      ];
      for (const [what, table, choice, error, refusal] of refusals) {
        expect((await check(type.tables[table], choice)).refusal, what).toBe(refusal);
        expect(await save(type.tables[table], choice), what).toEqual({ ok: false, error: `${T}${error}` });
      }
      expect(await written()).toEqual(before);
      const fine: Choice = { mode: 'criteria', criteria: { companyIds: [mine] } };
      expect(await check(type.tables['New table'], fine)).toMatchObject({ refusal: null, chosen: own.length, inOther: { employees: own.length } });
    } finally {
      as(fixture.personas.group);
    }
  }, 120_000);
});

describe('4a310717 B: limits the panel does not offer', () => {
  it('stay with the group through a real save, and go only when HR removes them', async () => {
    const limits = { hiredFrom: '2014-01-01', minYearsOfService: 2, maxYearsOfService: 40, hiredTo: '2024-12-31' };
    const type = await leaveTypeWith(b, 'Kept Limits Leave', [
      { name: 'Long service', validFrom: '2020-01-01', rules: [{ name: 'Long service', criteria: { companyIds: fixture.companyIds.slice(0, 20), ...limits }, validFrom: '2020-01-01' }] },
      { name: 'Other', validFrom: '2020-01-01' },
    ]);
    const lineage = type.tables['Long service'];
    const offered = new Set(['companyIds', 'gradeIds', 'employmentTypes']);

    // What the panel does on opening, with one filter changed: the rest of the group travels with it.
    const opened = splitGroupLimits((await stored(lineage))[0].criteria, offered);
    expect(opened).toEqual({ filters: { companyIds: fixture.companyIds.slice(0, 20) }, kept: limits });
    const narrowed: Choice = { mode: 'criteria', criteria: { ...opened.kept, companyIds: fixture.companyIds.slice(0, 10) } };
    const checked = await check(lineage, narrowed);
    expect(checked.joining, 'nobody joins when a group is narrowed').toBe(0);
    expect(await save(lineage, narrowed)).toMatchObject({ ok: true });
    expect((await stored(lineage)).map((r) => r.criteria)).toEqual([{ companyIds: fixture.companyIds.slice(0, 10), ...limits }]);

    // Remove one limit, by HR's own hand: that one goes, the others stay.
    const again = splitGroupLimits((await stored(lineage))[0].criteria, offered);
    const { hiredFrom, ...rest } = again.kept;
    expect(hiredFrom).toBe('2014-01-01');
    const fewer: Choice = { mode: 'criteria', criteria: { ...again.filters, ...rest } };
    expect((await check(lineage, fewer)).joining, 'and the check says who joins').toBeGreaterThan(0);
    expect(await save(lineage, fewer)).toMatchObject({ ok: true });
    expect((await stored(lineage)).map((r) => r.criteria)).toEqual([{ companyIds: fixture.companyIds.slice(0, 10), ...rest }]);
  }, 120_000);

  it('a group kept by a limit alone is not "everybody", and saves without the tick', async () => {
    const type = await leaveTypeWith(b, 'One Limit Leave', plain('Other'));
    const choice: Choice = { mode: 'criteria', criteria: { minYearsOfService: 5 } };
    const checked = await check(type.tables['New table'], choice);
    expect(checked.chosen).toBeGreaterThan(0);
    expect(checked.chosen).toBeLessThan(active.length);
    expect(await save(type.tables['New table'], choice)).toMatchObject({ ok: true });
  }, 60_000);
});

describe('4a310717 C: many single ticks', () => {
  it('sixty employees ticked one by one, some unticked again, are two changes and save', async () => {
    const type = await leaveTypeWith(b, 'Sixty Ticks Leave', plain('Other'));
    const sixty = active.slice(50, 110).map((e) => e.id);
    let ops: SelectionOp[] = [];
    for (const id of sixty) ops = withSelectionOp(ops, { kind: 'add', employmentIds: [id] });
    for (const id of sixty.slice(0, 5)) ops = withSelectionOp(ops, { kind: 'remove', employmentIds: [id] });
    expect(ops.map((op) => op.kind)).toEqual(['add', 'remove']);
    const choice: Choice = { mode: 'named', ops };
    expect(await save(type.tables['New table'], choice)).toMatchObject({ ok: true, value: { memberCount: 55 } });
    expect((await stored(type.tables['New table']))[0].members).toEqual(sixty.slice(5).sort());
  }, 60_000);
});

describe('4a310717 D: copy from another table', () => {
  it('lists the running tables of every leave type in use that have a selection, and copies a group or the names', async () => {
    const mine = fixture.singleCompanyId;
    const own = active.filter((e) => e.company_id === mine).map((e) => e.id);
    const names = active.slice(120, 150).map((e) => e.id);
    const target = await leaveTypeWith(b, 'Copy Target Leave', plain('Same type, no selection'));
    const source = await leaveTypeWith(b, 'Copy Source Leave', [
      { name: 'By filters', validFrom: '2020-01-01', rules: [{ name: 'By filters', criteria: { companyIds: [mine], hiredFrom: '2011-01-01' }, validFrom: '2020-01-01' }] },
      { name: 'By name', validFrom: '2020-01-01', rules: [{ name: 'By name', criteria: { companyIds: [...fixture.companyIds] }, named: names, validFrom: '2020-01-01' }] },
      { name: 'By name, one company', validFrom: '2020-01-01', rules: [{ name: 'Own', criteria: { companyIds: [mine] }, named: own, validFrom: '2020-01-01' }] },
      { name: 'Stopped', validFrom: '2020-01-01', validTo: TODAY, rules: [{ name: 'Stopped', criteria: {}, validFrom: '2020-01-01' }] },
      { name: 'No selection', validFrom: '2020-01-01' },
    ]);
    const retired = await leaveTypeWith(b, 'Copy Retired Leave', [{ name: 'Old', validFrom: '2020-01-01', rules: [{ name: 'Old', criteria: {}, validFrom: '2020-01-01' }] }]);
    await owner.client`update leave_type set archived_at = now() where id = ${retired.id}::uuid`;
    const lineage = target.tables['New table'];
    const list = async () => {
      const answer = await listEntitlementSelectionSourcesAction({ templateLineageId: lineage });
      if (!answer.ok) throw new Error(answer.error);
      return answer.value;
    };
    const all = await list();
    expect(all.filter((x) => x.leaveType === 'Fictional Copy Source Leave')).toEqual([
      { lineageId: source.tables['By filters'], name: 'By filters', leaveType: 'Fictional Copy Source Leave', sameLeaveType: false, mode: 'criteria', criteria: { companyIds: [mine], hiredFrom: '2011-01-01' }, employees: null, outsideScope: false, takesOut: false },
      { lineageId: source.tables['By name'], name: 'By name', leaveType: 'Fictional Copy Source Leave', sameLeaveType: false, mode: 'named', criteria: null, employees: 30, outsideScope: false, takesOut: false },
      { lineageId: source.tables['By name, one company'], name: 'By name, one company', leaveType: 'Fictional Copy Source Leave', sameLeaveType: false, mode: 'named', criteria: null, employees: own.length, outsideScope: false, takesOut: false },
    ]);
    expect(all.some((x) => x.leaveType === 'Fictional Copy Retired Leave'), 'an archived leave type is not offered').toBe(false);
    expect(all.some((x) => x.lineageId === lineage), 'nor the table itself').toBe(false);

    const copied: Choice = { mode: 'named', ops: [{ kind: 'clear' }, { kind: 'addFromTable', templateLineageId: source.tables['By name'] }, { kind: 'remove', employmentIds: [names[0]] }] };
    expect((await check(lineage, copied)).chosen).toBe(29);
    expect(await save(lineage, copied)).toMatchObject({ ok: true, value: { memberCount: 29 } });
    expect((await stored(lineage))[0].members).toEqual(names.slice(1).sort());

    // One company's administrator: how many of their own are named, that others are too, and no copy of it.
    as(fixture.personas.single);
    try {
      const seen = (await list()).filter((x) => x.leaveType === 'Fictional Copy Source Leave');
      expect(seen.map((x) => [x.name, x.employees, x.outsideScope])).toEqual([
        ['By filters', null, false],
        ['By name', names.filter((id) => own.includes(id)).length, true],
        ['By name, one company', own.length, false],
      ]);
      const other = target.tables['Same type, no selection'];
      const from = (table: string): Choice => ({ mode: 'named', ops: [{ kind: 'addFromTable', templateLineageId: source.tables[table] }] });
      expect(await searchEntitlementSelectionAction({ templateLineageId: other, selection: from('By name') })).toEqual({ ok: false, error: `${T}errorOutOfScope` });
      const { basis } = await check(other, { mode: 'named', ops: [] });
      expect(await saveEntitlementSelectionAction({ templateLineageId: other, ...from('By name'), basis })).toEqual({ ok: false, error: `${T}errorOutOfScope` });
      expect(await stored(other)).toEqual([]);
      expect(await searchEntitlementSelectionAction({ templateLineageId: other, selection: from('By name, one company') })).toMatchObject({ ok: true, value: { check: { chosen: own.length } } });
    } finally {
      as(fixture.personas.group);
    }
  }, 120_000);

  it('a copy is refused by the replacement credit owner, which does not know tables', async () => {
    const { cleanSelectionOps } = await import('../core/employee-selection');
    expect(() => cleanSelectionOps([{ kind: 'addFromTable', templateLineageId: b.tenantId }])).toThrow(/not recognised/);
  });
});
