// Performance Core slice F: intake (who a viewer reaches, their roles), wired through slice C's service. Synthetic only.
import { describe, expect, it } from 'vitest';
import type { IntakeGrant, IntakeSnapshot } from '../packs/performance/onehr/core-intake';
import { createIntake, employeeIdIndex, employmentOfCode } from '../packs/performance/onehr/core-intake';
import type { CoreScope } from '../packs/performance/onehr/core-permissions';
import type { CoreReadStore, CoreViewer, ReachBasis } from '../packs/performance/onehr/core-read-service';
import * as svc from '../packs/performance/onehr/core-read-service';
import { canCorrectKpiRecord } from '../packs/performance/onehr/core-kpi-record';
import { CORE_VIEW_OPTIONS } from '../packs/performance/onehr/core-views-runtime';

const T = 'tenant-1';
// Two business groups: BG1 (units U1, U2; U2 has a sub-unit U2a) and BG2 (unit U3).
const companies = [
  { tenantId: T, id: 'BG1', name: 'Group One', parentId: null },
  { tenantId: T, id: 'U1', name: 'Unit One', parentId: 'BG1' },
  { tenantId: T, id: 'U2', name: 'Unit Two', parentId: 'BG1' },
  { tenantId: T, id: 'U2a', name: 'Unit Two A', parentId: 'U2' },
  { tenantId: T, id: 'BG2', name: 'Group Two', parentId: null },
  { tenantId: T, id: 'U3', name: 'Unit Three', parentId: 'BG2' },
  { tenantId: 'tenant-2', id: 'X1', name: 'Other tenant', parentId: null },
];
const emp = (id: string, companyId: string, o: { code?: string | null; terminated?: boolean; tenantId?: string; personId?: string } = {}) => ({
  tenantId: o.tenantId ?? T, id, personId: o.personId ?? `person-${id}`, employeeCode: o.code === undefined ? `ZZ-${id}` : o.code, name: `Person ${id}`, companyId,
  departmentId: null, departmentName: `Dept ${companyId}`, terminated: o.terminated ?? false,
});

/** LM manages A, B (A in BG2: cross-group); HOD is A's and C's HOD; CAL is a Group Chief AND D's HOD; BUC holds U1's
 *  BU CEO seat; BGC holds BG1's BG CEO seat; GC1 is a calibration group with C and E. GONE is terminated; X is tenant-2. */
function snap(o: Partial<IntakeSnapshot> = {}): IntakeSnapshot {
  return {
    tenantId: T,
    companies,
    employments: [
      emp('LM', 'U1'), emp('A', 'U3'), emp('B', 'U1'), emp('C', 'U2'), emp('D', 'U2a'), emp('E', 'U1'),
      emp('HOD', 'U2'), emp('CAL', 'U1'), emp('BUC', 'U1'), emp('BGC', 'BG1'), emp('ADM', 'U1'),
      emp('GONE', 'U1', { terminated: true }), emp('X', 'X1', { tenantId: 'tenant-2' }),
    ],
    lmLines: [
      { tenantId: T, subordinateId: 'A', managerId: 'LM' }, { tenantId: T, subordinateId: 'B', managerId: 'LM' },
      { tenantId: T, subordinateId: 'GONE', managerId: 'LM' }, { tenantId: 'tenant-2', subordinateId: 'X', managerId: 'LM' },
    ],
    hodLinks: [
      { tenantId: T, subjectId: 'A', hodId: 'HOD' }, { tenantId: T, subjectId: 'C', hodId: 'HOD' },
      { tenantId: T, subjectId: 'D', hodId: 'CAL' },
    ],
    seats: [
      { tenantId: T, seatType: 'bu_ceo', companyId: 'U1', calibrationGroupId: null, holderId: 'BUC' },
      { tenantId: T, seatType: 'bg_ceo', companyId: 'BG1', calibrationGroupId: null, holderId: 'BGC' },
      { tenantId: T, seatType: 'group_chief', companyId: null, calibrationGroupId: 'GC1', holderId: 'CAL' },
    ],
    groupMembers: [
      { tenantId: T, groupId: 'GC1', employmentId: 'C' }, { tenantId: T, groupId: 'GC1', employmentId: 'E' },
      { tenantId: T, groupId: 'GC1', employmentId: 'GONE' },
    ],
    ...o,
  };
}
const ids = (rows: { employmentId: string }[]) => rows.map((r) => r.employmentId).sort();
/** As the service asks: an admin's reach when the viewer comes with a grant, a leader's otherwise. */
const reach = (viewer: string, scope: CoreScope, grants: IntakeGrant[] = [], s = snap(), basis: ReachBasis = grants.length ? 'admin' : 'leader') => ids(createIntake(s).peopleInReach(viewer, scope, grants, basis));

describe('slice F: exact Employee ID index', () => {
  const index = employeeIdIndex([
    { id: 'e1', employeeCode: 'ZZ001' }, { id: 'e2', employeeCode: 'zz001' }, { id: 'e3', employeeCode: 'ZZ0012' },
    { id: 'e4', employeeCode: 'D77' }, { id: 'e5', employeeCode: 'D77' }, { id: 'e6', employeeCode: null }, { id: 'e7', employeeCode: '' },
  ]);
  it('matches exactly: case-sensitive, no trim, never a prefix', () => {
    expect(employmentOfCode(index, 'ZZ001')).toBe('e1');
    expect(employmentOfCode(index, 'zz001')).toBe('e2');
    expect(employmentOfCode(index, 'ZZ00')).toBeNull();
    expect(employmentOfCode(index, ' ZZ001')).toBeNull();
    expect(employmentOfCode(index, 'ZZ0012')).toBe('e3');
  });
  it('a code on two employments resolves to nobody and is listed', () => {
    expect(employmentOfCode(index, 'D77')).toBeNull();
    expect([...index.duplicates]).toEqual(['D77']);
    expect(employmentOfCode(index, '')).toBeNull();
  });
  it('the same employment listed twice is not a duplicate', () => {
    const i2 = employeeIdIndex([{ id: 'e1', employeeCode: 'A1' }, { id: 'e1', employeeCode: 'A1' }]);
    expect(employmentOfCode(i2, 'A1')).toBe('e1');
  });
});

describe('slice F: peopleInReach', () => {
  it('reports: the live administrative lines, across business groups, no leaver, no other tenant', () => {
    expect(reach('LM', 'reports')).toEqual(['A', 'B']);
  });
  it('department: the HOD links; a calibrator-HOD reaches none (hod_has_role)', () => {
    expect(reach('HOD', 'department')).toEqual(['A', 'C']);
    expect(reach('CAL', 'department')).toEqual([]);
    // Falsify: without the Group Chief seat CAL's HOD link counts again.
    const noSeat = snap({ seats: snap().seats.filter((s) => s.holderId !== 'CAL') });
    expect(reach('CAL', 'department', [], noSeat)).toEqual(['D']);
  });
  it('calibration_group: the live members of the groups the Group Chief leads', () => {
    expect(reach('CAL', 'calibration_group')).toEqual(['C', 'E']);
    expect(reach('HOD', 'calibration_group')).toEqual([]);
  });
  it('unit: the BU CEO seat unit only (not its sub-units, not other units); never themself', () => {
    expect(reach('BUC', 'unit')).toEqual(['B', 'CAL', 'E', 'LM', 'ADM'].sort());
  });
  it('business_group: the BG CEO reaches the group and every unit directly under it (main\'s node rule), not a sub-unit or BG2', () => {
    expect(reach('BGC', 'business_group')).toEqual(['ADM', 'B', 'BUC', 'C', 'CAL', 'E', 'HOD', 'LM']);
  });
  it('business_group: a BG CEO seat on a middle company covers the units under it, not its own staff or the group above', () => {
    const middle = snap({ seats: [{ tenantId: T, seatType: 'bg_ceo', companyId: 'U2', calibrationGroupId: null, holderId: 'BGC' }] });
    expect(reach('BGC', 'business_group', [], middle)).toEqual(['D']);
    const i = createIntake(middle);
    expect(i.leaderRelationOf('BGC', 'D', [])).toBe('bgceo');
    for (const other of ['B', 'C']) expect(i.leaderRelationOf('BGC', other, []), other).toBeNull(); // U1 beside it, U2 itself
  });
  it('a person\'s other employment is themself: in no list of theirs, whatever the reach', () => {
    const two = snap();
    const s = snap({
      employments: [...two.employments, emp('BUC2', 'U1', { personId: 'person-BUC' }), emp('LM2', 'U1', { personId: 'person-LM' }), emp('ADM2', 'U3', { personId: 'person-ADM' })],
      lmLines: [...two.lmLines, { tenantId: T, subordinateId: 'LM2', managerId: 'LM' }],
    });
    expect(reach('BUC', 'unit', [], s)).toEqual(['ADM', 'B', 'CAL', 'E', 'LM', 'LM2']);
    expect(reach('LM', 'reports', [], s)).toEqual(['A', 'B']);
    const all = reach('ADM', 'tenant', [{ role: 'super_admin', companyId: null }], s);
    expect(all).toContain('LM2');
    expect(all).not.toContain('ADM2');
    expect(createIntake(s).leaderRelationOf('BUC', 'BUC2', [])).toBeNull();
  });
  it('tenant: only a tenant-wide super_admin grant', () => {
    expect(reach('ADM', 'tenant', [{ role: 'super_admin', companyId: null }])).toHaveLength(10);
    expect(reach('ADM', 'tenant', [{ role: 'super_admin', companyId: 'BG1' }])).toEqual([]);
    expect(reach('ADM', 'tenant', [{ role: 'hr_admin', companyId: null }])).toEqual([]);
    expect(reach('ADM', 'tenant')).toEqual([]);
  });
  it('BG admin (a grant on a group node) and BU admin (a unit and the units under it), view only', () => {
    expect(reach('ADM', 'business_group', [{ role: 'hr_admin', companyId: 'BG2' }])).toEqual(['A']);
    expect(reach('ADM', 'unit', [{ role: 'performance_comp_partner', companyId: 'U2' }])).toEqual(['C', 'D', 'HOD']);
    // A role outside the Group People admin set gives nothing.
    expect(reach('ADM', 'unit', [{ role: 'employee', companyId: 'U2' }])).toEqual([]);
  });
  it('a seat and an admin grant never mix: each basis answers for its own people only', () => {
    const units: IntakeGrant[] = [{ role: 'hr_admin', companyId: 'U2' }], groups: IntakeGrant[] = [{ role: 'hr_admin', companyId: 'BG2' }];
    expect(reach('BUC', 'unit', units, snap(), 'admin')).toEqual(['C', 'D', 'HOD']);
    expect(reach('BUC', 'unit', units, snap(), 'leader')).toEqual(reach('BUC', 'unit'));
    expect(reach('BGC', 'business_group', groups, snap(), 'admin')).toEqual(['A']);
    expect(reach('BGC', 'business_group', groups, snap(), 'leader')).toEqual(reach('BGC', 'business_group'));
    expect(reach('ADM', 'tenant', [{ role: 'super_admin', companyId: null }], snap(), 'leader')).toEqual([]);
  });
  it('self: the viewer only; a leaver or another tenant\'s person reaches nobody', () => {
    expect(reach('B', 'self')).toEqual(['B']);
    expect(reach('GONE', 'reports')).toEqual([]);
    expect(reach('X', 'self')).toEqual([]);
  });
});

describe('slice F: roles and leader_role_of', () => {
  const i = createIntake(snap());
  it('roles come from seats, lines and grants', () => {
    expect(i.viewerRolesOf('LM', [])).toEqual(['line_manager', 'employee']);
    expect(i.viewerRolesOf('HOD', [])).toEqual(['hod', 'employee']);
    expect(i.viewerRolesOf('CAL', [])).toEqual(['group_chief', 'employee']);
    expect(i.viewerRolesOf('BUC', [])).toEqual(['bu_ceo', 'employee']);
    expect(i.viewerRolesOf('BGC', [])).toEqual(['bg_ceo', 'employee']);
    expect(i.viewerRolesOf('B', [])).toEqual(['employee']);
    expect(i.viewerRolesOf('ADM', [{ role: 'super_admin', companyId: null }])).toEqual(['super_admin', 'employee']);
    expect(i.viewerRolesOf('ADM', [{ role: 'hr_admin', companyId: 'BG1' }, { role: 'hr_admin', companyId: 'U3' }])).toEqual(['bg_admin', 'bu_admin', 'employee']);
    expect(i.viewerRolesOf('GONE', [])).toEqual([]);
  });
  it('relation order: admin > bgceo > group > buceo > hod > lm; never oneself', () => {
    expect(i.leaderRelationOf('LM', 'A', [])).toBe('lm');
    expect(i.leaderRelationOf('HOD', 'A', [])).toBe('hod');
    expect(i.leaderRelationOf('CAL', 'D', [])).toBeNull();          // a Group Chief's HOD link gives no 'hod'
    expect(i.leaderRelationOf('CAL', 'C', [])).toBe('group');
    expect(i.leaderRelationOf('BUC', 'E', [])).toBe('buceo');
    expect(i.leaderRelationOf('BGC', 'C', [])).toBe('bgceo');
    expect(i.leaderRelationOf('ADM', 'C', [{ role: 'hr_admin', companyId: 'U2' }])).toBe('admin');
    expect(i.leaderRelationOf('ADM', 'A', [{ role: 'hr_admin', companyId: 'U2' }])).toBeNull(); // outside the grant
    expect(i.leaderRelationOf('LM', 'LM', [{ role: 'super_admin', companyId: null }])).toBeNull();
    expect(i.leaderRelationOf('B', 'A', [])).toBeNull();
  });
  it('an HOD who is also the line manager reads as hod; a BU CEO who is also the line manager as buceo', () => {
    const s = snap({ lmLines: [...snap().lmLines, { tenantId: T, subordinateId: 'C', managerId: 'HOD' }, { tenantId: T, subordinateId: 'E', managerId: 'BUC' }] });
    const j = createIntake(s);
    expect(j.leaderRelationOf('HOD', 'C', [])).toBe('hod');
    expect(j.leaderRelationOf('BUC', 'E', [])).toBe('buceo');
  });
});

describe('slice F: the views work through the real service with intake wired', () => {
  const intake = createIntake(snap());
  const store = (grants: IntakeGrant[]): CoreReadStore => ({
    peopleInReach: async (v, r, basis) => intake.peopleInReach(v, r, grants, basis),
    kpiRecords: async (list) => list.map((employmentId) => ({ employmentId, year: 2027, lines: [], plan: null })),
    history: async () => [],
  });
  const viewer = (id: string, grants: IntakeGrant[] = []): CoreViewer => ({ employmentId: id, roles: intake.viewerRolesOf(id, grants) });

  it('My team lists the line manager\'s reports', async () => {
    const team = await svc.myTeam(store([]), viewer('LM'), CORE_VIEW_OPTIONS);
    expect(team.map((p) => p.employmentId).sort()).toEqual(['A', 'B']);
  });
  it('Leader lists each seat\'s reach', async () => {
    const lv = await svc.leaderView(store([]), viewer('BGC'), CORE_VIEW_OPTIONS);
    expect(lv.map((r) => r.reach)).toContain('business_group');
    expect(lv.find((r) => r.reach === 'business_group')!.people).toHaveLength(8);
  });
  it('a BU CEO who is BU admin of another unit: the list holds the admin unit, Leader the seat unit, bands gated by each', async () => {
    const grants: IntakeGrant[] = [{ role: 'hr_admin', companyId: 'U2' }];
    const history = (released: boolean): CoreReadStore => ({
      ...store(grants),
      history: async (list) => list.map((employmentId) => ({ employmentId, cycleLabel: '2026 Year-End', kind: 'pm' as const, band: 'ME', stage: 'Final', scoreValid: true, kpiTotal: null, releasedToPerson: false, releasedToLeaders: released })),
    });
    const both = viewer('BUC', grants);
    expect(both.roles).toEqual(expect.arrayContaining(['bu_admin', 'bu_ceo']));
    const list = await svc.adminKpiList(history(false), both, CORE_VIEW_OPTIONS);
    expect(list.map((p) => p.employmentId).sort()).toEqual(['C', 'D', 'HOD']);
    expect(list.every((p) => p.history.length === 1)).toBe(true);
    const seat = async (released: boolean) => (await svc.leaderView(history(released), both, CORE_VIEW_OPTIONS)).find((r) => r.reach === 'unit')!.people;
    expect((await seat(false)).map((p) => p.employmentId).sort()).toEqual(['ADM', 'B', 'CAL', 'E', 'LM']);
    expect((await seat(false)).flatMap((p) => p.history)).toEqual([]);
    expect((await seat(true)).every((p) => p.history.length === 1)).toBe(true);
  });
  it('the admin list answers for a super, BG and BU admin, and refuses a plain employee', async () => {
    expect(await svc.adminKpiList(store([{ role: 'super_admin', companyId: null }]), viewer('ADM', [{ role: 'super_admin', companyId: null }]), CORE_VIEW_OPTIONS)).toHaveLength(10);
    const bg = [{ role: 'hr_admin', companyId: 'BG2' }];
    expect((await svc.adminKpiList(store(bg), viewer('ADM', bg), CORE_VIEW_OPTIONS)).map((p) => p.employmentId)).toEqual(['A']);
    await expect(svc.adminKpiList(store([]), viewer('B'), CORE_VIEW_OPTIONS)).rejects.toThrow();
  });
});

describe('slice F: the companies an admin grant covers (what the paged KPI list asks SQL for)', () => {
  const intake = createIntake(snap());
  const covers = (scope: CoreScope, grants: IntakeGrant[]) => [...intake.adminCompanyIds(scope, grants)].sort();
  const CASES: [string, CoreScope, IntakeGrant[], string[]][] = [
    ['the super admin: every company of the tenant, no other tenant', 'tenant', [{ role: 'super_admin', companyId: null }], ['BG1', 'BG2', 'U1', 'U2', 'U2a', 'U3']],
    ['a BG admin: the whole tree under the group', 'business_group', [{ role: 'hr_admin', companyId: 'BG1' }], ['BG1', 'U1', 'U2', 'U2a']],
    ['a BU admin: the unit and the units under it', 'unit', [{ role: 'hr_admin', companyId: 'U2' }], ['U2', 'U2a']],
    ['a performance partner of a unit reads as its BU admin', 'unit', [{ role: 'performance_comp_partner', companyId: 'U3' }], ['U3']],
    ['a tenant-wide hr_admin: nothing', 'tenant', [{ role: 'hr_admin', companyId: null }], []],
    ['no grant: nothing', 'tenant', [], []],
    ['a grant answers at its own reach only', 'tenant', [{ role: 'hr_admin', companyId: 'BG1' }], []],
    ['an admin reach is never a reporting line', 'reports', [{ role: 'super_admin', companyId: null }], []],
  ];
  it.each(CASES)('%s', (_name, scope, grants, expected) => {
    expect(covers(scope, grants)).toEqual(expected);
    // The same companies as the people the full reader lists (the viewer has no employment outside U1).
    const listed = new Set(snap().employments.filter((e) => reach('ADM', scope, grants, snap(), 'admin').includes(e.id)).map((e) => e.companyId));
    expect([...listed].every((c) => expected.includes(c))).toBe(true);
  });
});

describe('slice F: a tenant-wide grant that is not the super admin gives nothing (least access)', () => {
  const intake = createIntake(snap());
  const store: CoreReadStore = {
    peopleInReach: async (v, r, basis) => intake.peopleInReach(v, r, wide, basis),
    kpiRecords: async (list) => list.map((employmentId) => ({ employmentId, year: 2027, lines: [], plan: null })),
    history: async () => [],
  };
  const wide: IntakeGrant[] = [{ role: 'hr_admin', companyId: null }, { role: 'performance_comp_partner', companyId: null }];
  it('no admin role, no admin reach, no rows, no correction', async () => {
    expect(intake.adminGrantsOf(wide)).toEqual([]);
    const roles = intake.viewerRolesOf('ADM', wide);
    expect(roles).toEqual(['employee']);
    expect(canCorrectKpiRecord(roles)).toBe(false);
    for (const scope of ['tenant', 'business_group', 'unit'] as const) expect(reach('ADM', scope, wide)).toEqual([]);
    expect(intake.leaderRelationOf('ADM', 'C', wide)).toBeNull();
    await expect(svc.adminKpiList(store, { employmentId: 'ADM', roles }, CORE_VIEW_OPTIONS)).rejects.toThrow();
  });
  it('falsified: the same person with a grant on a group node is a BG admin', () => {
    expect(intake.viewerRolesOf('ADM', [{ role: 'hr_admin', companyId: 'BG1' }])).toContain('bg_admin');
  });
});
