/**
 * Board 45febbb2 — HR UNTICKS EMPLOYEES OF A GROUP (`takeOut`, core/entitlement-selection.ts), on the fictional group of 71 companies and
 * 1,000 employments. That every employee's table is the resolver's, before and after such a save and such a creation, is judged employee
 * by employee in test/entitlement-selection-check-4a310717.test.ts and test/entitlement-table-create-1472380d.test.ts. Here:
 *  A. an unticked employee stays out through a change of their details, a wider group, and a new version of the selection and of the table;
 *     somebody new who matches is in; a tick brings one back and nobody else; without a default table the figures count them as left
 *     without one; the history names them;
 *  B. what is refused, with nothing written: more than 500, the default table, an employee both taken out and put back, no ids, everybody
 *     of the group; an id the group does not match writes nothing; an administrator of one company reaches their own employees only;
 *  C. the preview: everybody the filters match stays on the list without their tick, the numbers of Select All and Deselect All, and a
 *     read of the figures alone that holds nobody's name.
 * Every name is invented.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTemplateEntitlementResolver, updateEntitlementTemplate } from '../core/entitlement-template';
import { withTenant, type SessionContext } from '../db/client';
import { createEntitlementTableWithSelection, saveEntitlementTableSelection, searchEntitlementSelection, type GroupChanges } from '../packs/leave/service';
import { cleanSelectionOps, type SelectionOp } from '../core/employee-selection';
import type { OrgCriteria } from '../core/org-criteria';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { COVERAGE_DAY, addCoverageDetails, leaveTypeWith, type CoverageDetails, type CoverageType } from './helpers/entitlement-coverage-fixture';

const today = COVERAGE_DAY;
let b: Base;
let fixture: ScaleFixture;
let d: CoverageDetails;
const ctxOf = (persona: 'group' | 'single'): SessionContext => ({ ...fixture.personas[persona] });

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  d = await addCoverageDetails(b, fixture.companyIds);
}, 600_000);
afterAll(closeAll);

/** Active employees of a Job Grade (in one company), by the owner's reading. */
const ofGrade = async (gradeId: string, companyId?: string): Promise<string[]> =>
  Array.from(
    await owner.db.execute<{ id: string }>(sql`select e.id from employment e where e.tenant_id = ${b.tenantId}::uuid and e.grade_id = ${gradeId}::uuid
      and e.hired_on <= ${today}::date and (e.terminated_on is null or e.terminated_on >= ${today}::date) ${companyId ? sql`and e.company_id = ${companyId}::uuid` : sql``} order by e.id`),
  ).map((r) => r.id);
const gradeOf = (id: string, gradeId: string) => owner.client`update employment set grade_id = ${gradeId}::uuid where id = ${id}::uuid`;
async function tablesOf(type: CoverageType, ids: readonly string[], asOf = today): Promise<(string | null)[]> {
  const resolver = await withTenant(ctxOf('group'), (tx) => buildTemplateEntitlementResolver(tx, { employmentIds: [...ids], leaveTypeIds: [type.id], asOf }));
  return ids.map((id) => resolver.winnerFor(id, type.id)?.templateName ?? null);
}
type Group = { mode: 'criteria'; criteria: OrgCriteria; everyone?: boolean } & GroupChanges;
const group = (criteria: OrgCriteria, more: GroupChanges = {}): Group => ({ mode: 'criteria', criteria, ...more });
const read = (persona: 'group' | 'single', templateLineageId: string, selection: unknown, more: Record<string, unknown> = {}) =>
  searchEntitlementSelection(ctxOf(persona), { templateLineageId, selection, today, ...more });
async function save(persona: 'group' | 'single', templateLineageId: string, selection: Group) {
  const { check } = await read(persona, templateLineageId, selection);
  return { check: check!, saved: await saveEntitlementTableSelection(ctxOf(persona), { templateLineageId, selection, basis: check!.basis, today }) };
}
/** Every row of this leave type's selections, byte for byte. */
const stored = async (type: CoverageType) =>
  (await owner.db.execute<{ j: string }>(sql`with r as (select x.* from entitlement_eligibility_rule x where x.template_lineage_id in (select lineage_id from entitlement_template where leave_type_id = ${type.id}::uuid))
    select concat_ws(' | ', (select jsonb_agg(to_jsonb(r) order by r.id)::text from r),
      (select jsonb_agg(to_jsonb(x) order by x.rule_id, x.employment_id)::text from entitlement_eligibility_exclusion x join r on r.id = x.rule_id),
      (select count(*)::text from entitlement_template where leave_type_id = ${type.id}::uuid)) as j`))[0]!.j;
const codeOf = (work: Promise<unknown>) => work.then(() => 'saved', (e: unknown) => (e as { code?: string }).code ?? String(e));

describe('45febbb2 A: an unticked employee stays out until HR ticks them again', () => {
  it('through a change of their details, a wider group and new versions; a new matching employee is in', async () => {
    const type = await leaveTypeWith(b, 'Unticked Leave', [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] }, { name: 'Other' }]);
    const lineage = type.tables.Executives;
    const executives = await ofGrade(d.executive);
    const [first, second, third] = executives;
    const [clerk] = await ofGrade(d.clerk);
    expect(await tablesOf(type, [first, second, third, clerk])).toEqual(['Executives', 'Executives', 'Executives', null]);

    const one = await save('group', lineage, group({ gradeIds: [d.executive] }, { takeOut: [second, first] }));
    expect(one.check).toMatchObject({ chosen: executives.length - 2, leaving: { employees: 2, to: [{ table: null, employees: 2 }] }, withoutTable: { leaving: 0, joining: 2 }, takenOut: { staying: 2, puttingBack: 0 } });
    expect(one.saved).toMatchObject({ templateLineageId: lineage, employees: executives.length - 2, editMode: 'supersede', validFrom: today });
    expect(await tablesOf(type, [first, second, third])).toEqual([null, null, 'Executives']);
    expect(await tablesOf(type, [first, second], '2026-11-30'), 'no earlier day changes').toEqual(['Executives', 'Executives']);
    const [event] = Array.from(
      await owner.db.execute<{ ids: string[] }>(sql`select payload -> 'takenOutEmploymentIds' as ids from domain_event where event_type = 'entitlement-eligibility.selection-saved'
        and payload ->> 'templateLineageId' = ${lineage} order by sequence desc limit 1`),
    );
    expect(event.ids).toEqual([first, second].sort());

    // Out, and back into the group by their own details: HR decides, not a detail. Somebody new who matches is in by themselves.
    await gradeOf(first, d.clerk);
    await gradeOf(first, d.executive);
    await gradeOf(clerk, d.executive);
    expect(await tablesOf(type, [first, clerk])).toEqual([null, 'Executives']);
    await gradeOf(clerk, d.clerk);

    // A wider group, saved in place now that its first day is today, and a new version of the table itself.
    const wide = await save('group', lineage, group({ gradeIds: [d.executive, d.clerk] }));
    expect(wide.check.takenOut).toEqual({ staying: 2, puttingBack: 0 });
    await updateEntitlementTemplate(ctxOf('group'), { lineageId: lineage, serviceBands: [{ fromYears: 0, toYears: null, days: 21 }], validFrom: '2027-01-01', today });
    expect(await tablesOf(type, [first, second, clerk])).toEqual([null, null, 'Executives']);
    expect(await tablesOf(type, [first, second, clerk], '2027-01-02')).toEqual([null, null, 'Executives']);

    // Ticked again: this one is in, the other stays out.
    const back = await save('group', lineage, group({ gradeIds: [d.executive, d.clerk] }, { putBack: [first] }));
    expect(back.check).toMatchObject({ joining: 1, takenOut: { staying: 1, puttingBack: 1 } });
    expect(await tablesOf(type, [first, second])).toEqual(['Executives', null]);
  }, 300_000);

  it('a new version keeps who was unticked in the one before it', async () => {
    const type = await leaveTypeWith(b, 'Two Versions Leave', [{ name: 'Clerks', rules: [{ name: 'Clerks', criteria: { gradeIds: [d.clerk] } }] }, { name: 'Other' }]);
    const [first, second] = await ofGrade(d.clerk);
    await save('group', type.tables.Clerks, group({ gradeIds: [d.clerk] }, { takeOut: [first] }));
    // As if that was saved some weeks ago: the next save starts a new version.
    await owner.client`update entitlement_eligibility_rule set valid_from = '2026-11-01' where template_lineage_id = ${type.tables.Clerks}::uuid and valid_to is null`;
    const next = await save('group', type.tables.Clerks, group({ gradeIds: [d.clerk], hiredFrom: '1990-01-01' }, { takeOut: [second] }));
    expect(next.saved.validFrom).toBe(today);
    expect(await tablesOf(type, [first, second])).toEqual([null, null]);
    expect(next.check.takenOut).toEqual({ staying: 2, puttingBack: 0 });
  }, 300_000);

  it('the group turned into a list of names: whoever is out gets no tick with it', async () => {
    const type = await leaveTypeWith(b, 'Group To Names Leave', [{ name: 'Clerks', rules: [{ name: 'Clerks', criteria: { gradeIds: [d.clerk] } }] }, { name: 'Other' }]);
    const lineage = type.tables.Clerks;
    const clerks = await ofGrade(d.clerk);
    await save('group', lineage, group({ gradeIds: [d.clerk] }, { takeOut: [clerks[0], clerks[3]] }));
    const ops: SelectionOp[] = [{ kind: 'addFiltered', filter: { criteria: { gradeIds: [d.clerk] } } }, { kind: 'removeTakenOut', except: [clerks[3]] }, { kind: 'remove', employmentIds: [clerks[1]] }];
    const { check } = await read('group', lineage, { mode: 'named', ops });
    expect(check).toMatchObject({ chosen: clerks.length - 2, joining: 1, leaving: { employees: 1 } });
    const saved = await saveEntitlementTableSelection(ctxOf('group'), { templateLineageId: lineage, selection: { mode: 'named', ops }, basis: check!.basis, today });
    expect(saved.memberCount).toBe(clerks.length - 2);
    expect(await tablesOf(type, clerks.slice(0, 4)), 'the one HR ticked again is in').toEqual([null, null, 'Clerks', 'Clerks']);
    expect(() => cleanSelectionOps([{ kind: 'removeTakenOut', except: [] }]), 'a selection inside one company has nothing of the kind').toThrow();
  }, 300_000);
});

describe('45febbb2 B: what is refused writes nothing', () => {
  it('too many, the default table, both at once, no ids, and nobody left', async () => {
    const type = await leaveTypeWith(b, 'Refused Leave', [
      { name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] },
      { name: 'Everyone else', isDefault: true, rules: [{ name: 'Clerks', criteria: { gradeIds: [d.clerk] } }] },
    ]);
    const executives = await ofGrade(d.executive);
    const all = fixture.employmentIds;
    expect(all.length).toBeGreaterThan(501);
    const before = await stored(type);
    const basis = (await read('group', type.tables.Executives, group({ gradeIds: [d.executive] }))).check!.basis;
    const cases: [string, string, unknown, string][] = [
      ['more than 500', 'Executives', { takeOut: all.slice(0, 501) }, 'too_many_taken_out'],
      ['the default table', 'Everyone else', { takeOut: executives.slice(0, 1) }, 'default_keeps_all'],
      ['taken out and put back at once', 'Executives', { takeOut: [executives[0]], putBack: [executives[0]] }, 'invalid'],
      ['no id', 'Executives', { takeOut: ['x'] }, 'invalid'],
      ['no list', 'Executives', { takeOut: 'all' }, 'invalid'],
    ];
    for (const [what, table, changes, code] of cases) {
      const selection = { mode: 'criteria', criteria: { gradeIds: [table === 'Executives' ? d.executive : d.clerk] }, ...(changes as object) } as Group;
      expect(await codeOf(read('group', type.tables[table], selection)), `${what}, asked`).toBe(code);
      expect(await codeOf(saveEntitlementTableSelection(ctxOf('group'), { templateLineageId: type.tables[table], selection, basis, today })), `${what}, saved`).toBe(code);
    }
    expect(executives.length).toBeLessThan(500);
    expect(await codeOf(saveEntitlementTableSelection(ctxOf('group'), { templateLineageId: type.tables.Executives, selection: group({ gradeIds: [d.executive] }, { takeOut: executives }), basis, today })), 'nobody left').toBe('no_match');
    const draft = { leaveTypeId: type.id, name: 'New', validFrom: today, selection: { mode: 'criteria', criteria: { gradeIds: [d.executive] }, takeOut: all.slice(0, 501) }, settled: [] };
    expect(await codeOf(createEntitlementTableWithSelection(ctxOf('group'), { ...draft, serviceBands: [{ fromYears: 0, toYears: null, days: 9 }], basis, today }))).toBe('too_many_taken_out');
    expect(await stored(type)).toBe(before);
  }, 300_000);

  it('an id the group does not match writes nothing, so that employee is in the group as soon as they match it', async () => {
    const type = await leaveTypeWith(b, 'Not Matched Leave', [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] }, { name: 'Other' }]);
    const [clerk] = await ofGrade(d.clerk);
    const { check } = await save('group', type.tables.Executives, group({ gradeIds: [d.executive] }, { takeOut: [clerk] }));
    expect(check.takenOut, 'nobody is taken out').toBeUndefined();
    await gradeOf(clerk, d.executive);
    expect(await tablesOf(type, [clerk])).toEqual(['Executives']);
    await gradeOf(clerk, d.clerk);
  }, 120_000);

  it('an administrator of one company takes out their own employees, nobody of another company, and no table of others', async () => {
    const own: OrgCriteria = { companyIds: [fixture.singleCompanyId] };
    const type = await leaveTypeWith(b, 'One Company Unticks', [{ name: 'Own company', rules: [{ name: 'Own company', criteria: own }] }, { name: 'Everybody', rules: [{ name: 'Everybody', criteria: { gradeIds: [d.executive] } }] }]);
    const rows = (await read('single', type.tables['Own company'], group(own), { view: 'group', size: 500 })).rows;
    expect(rows.length).toBeGreaterThan(5);
    const mine = rows.filter((r) => r.other === null).map((r) => r.employmentId);
    const others = (await ofGrade(d.executive)).filter((id) => !rows.some((r) => r.employmentId === id));
    const before = await stored(type);
    expect(await codeOf(saveEntitlementTableSelection(ctxOf('single'), { templateLineageId: type.tables.Everybody, selection: group({ gradeIds: [d.executive] }, { takeOut: [mine[0]] }), today }))).toBe('out_of_scope');
    expect(await stored(type)).toBe(before);
    // Of two ids, only the employee of their own company is taken out. Everybody in the other table too is left out first.
    const overlapping = rows.filter((r) => r.other !== null).map((r) => r.employmentId);
    await save('single', type.tables['Own company'], group(own, { takeOut: [...overlapping, mine[0], others[0]] }));
    const out = Array.from(await owner.db.execute<{ id: string }>(sql`select x.employment_id as id from entitlement_eligibility_exclusion x join entitlement_eligibility_rule r on r.id = x.rule_id
      where r.template_lineage_id = ${type.tables['Own company']}::uuid order by 1`)).map((r) => r.id);
    expect(out).toEqual([...overlapping, mine[0]].sort());
  }, 300_000);
});

describe('45febbb2 C: the preview', () => {
  it('keeps everybody of the group on the list, and counts whom Select All and Deselect All concern', async () => {
    const type = await leaveTypeWith(b, 'Preview Leave', [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] }, { name: 'Other' }]);
    const executives = await ofGrade(d.executive);
    const takeOut = executives.slice(0, 7);
    const ask = (more: Record<string, unknown> = {}) => read('group', type.tables.Executives, group({ gradeIds: [d.executive] }, { takeOut }), { view: 'group', size: 500, ...more });
    const page = await ask();
    expect(page.matching).toBe(executives.length);
    expect(page.rows.filter((r) => !r.selected).map((r) => r.employmentId).sort()).toEqual([...takeOut].sort());
    expect(page.rows.every((r) => r.inGroup)).toBe(true);
    expect(page.ticks).toEqual({ selected: executives.length - 7, selectable: 7 });
    // With a search, only the people found; another list of names does not change the two numbers.
    const found = await ask({ filter: { search: 'Tan' } });
    expect(found.rows.length).toBeGreaterThan(0);
    expect(found.ticks).toEqual({ selected: found.rows.filter((r) => r.selected).length, selectable: found.rows.filter((r) => !r.selected).length });
    expect((await ask({ view: 'takenOut' })).ticks).toEqual(page.ticks);
    expect((await ask({ view: 'takenOut' })).rows.map((r) => r.employmentId).sort()).toEqual([...takeOut].sort());

    // By name: the ones of another table are no part of Select All.
    const clerks = await ofGrade(d.clerk);
    const two = await leaveTypeWith(b, 'Preview By Name', [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] }, { name: 'Chosen', rules: [{ name: 'Chosen', criteria: { companyIds: [...fixture.companyIds] }, named: clerks.slice(0, 4) }] }]);
    const byName = await read('group', two.tables.Chosen, { mode: 'named', ops: [] }, { filter: { criteria: { gradeIds: [d.clerk, d.executive] } }, size: 500 });
    expect(byName.ticks).toEqual({ selected: 4, selectable: clerks.length - 4 });
    expect(byName.rows.some((r) => r.inGroup)).toBe(false);
  }, 300_000);

  it('the figures alone are the same figures, and hold nobody\'s name', async () => {
    const type = await leaveTypeWith(b, 'Figures Leave', [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] }, { name: 'Other' }]);
    const selection = group({ gradeIds: [d.executive] }, { takeOut: (await ofGrade(d.executive)).slice(0, 3) });
    const named = await read('group', type.tables.Executives, selection, { view: 'group' });
    const figures = await read('group', type.tables.Executives, selection, { view: 'group', figuresOnly: true });
    expect(named.rows.length).toBe(50);
    expect(figures).toEqual({ ...named, rows: [], more: false });
  }, 120_000);
});
