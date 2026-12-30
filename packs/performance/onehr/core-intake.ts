/**
 * Performance Core slice F — intake: who a viewer reaches, and the roles they hold, from ai-hr's HR master (Personnel)
 * and slice A's seat model. Pure: `core-intake-store.ts` loads one snapshot (one batched query per table, tenant
 * filtered) and this file resolves every reach and relation from it, so a population read is never a query a person.
 *
 * Mirrors OneHR at cc994df2 (app.py):
 *  - `leader_role_of` (43466): the relation order admin > bgceo > group > buceo > hod > lm; never for oneself.
 *  - `hod_has_role` (13300) through slice A's `hodHasRole`: a calibrator or CEO holds no HOD role (OneHR rule), so
 *    a calibrator-HOD reaches no department and is never anyone's 'hod'.
 *  - `is_buceo_of` (13339) / `buceo_seats` (11351): the BU CEO leads the people of their seat's unit; any of their seats.
 *  - `is_bgceo_of` (13356): the BG CEO leads everyone in their business group.
 *  - `calibration_group_of` (22860) + `pm_calibration_groups.calibrator_id`: the Group Chief leads their group's members.
 *  - `bg_scope` (13360): super admin = everything; a BG admin = their business group; a company sub-admin = their
 *    companies. Mapped from ai-hr's `role_assignment` grants the way `app.onehr_admin` (0529_onehr_native.sql) reads
 *    them: hr_admin / super_admin / performance_comp_partner; only a tenant-wide super_admin is the super admin, a grant
 *    on a group node a BG admin, a grant on a unit a BU admin of it and the units under it; a tenant-wide grant of any
 *    other role gives nothing (no OneHR equivalent). Admin reach is view only (the table in core-permissions.ts gives no admin write but the super
 *    admin's correction).
 *  - `_hod_candidate_error`, with no same-group rule for leaders: a line manager or HOD may sit in any
 *    business group, so neither reach is cut to the viewer's own group.
 *  - Identity is the exact Employee ID (OneHR rule): case-sensitive, no trim, never a prefix.
 *
 * Deviations, each named in CORE-DEF.md "Slice F":
 *  - OneHR's admin login is a separate account whose callers are already scoped, so `leader_role_of` answers 'admin'
 *    for anyone. ai-hr's admin is also an employee, so 'admin' is answered only for a person inside one of their
 *    grants; outside it the leader relations apply.
 *  - OneHR's BU calibration groups (`bu_groups_of_person`, 11619) have no ai-hr table yet: no 'calibrator' seat comes
 *    from the HR master, and `calib_unit_of` reads the unit on file (OneHR's `calib_unit_live()` off).
 */
import type { SeatPerson, SeatWorld } from './core-seats';
import { hodHasRole, leaderRolesOf } from './core-seats';
import type { CoreRole, CoreScope, LeaderRelation } from './core-permissions';
import { coreRolesOf } from './core-permissions';
import type { CorePerson, ReachBasis } from './core-read-service';

// ---- The snapshot: what the store loads, one query per table ------------------------------------------------------

export interface IntakeCompany { tenantId: string; id: string; name: string; parentId: string | null }
export interface IntakeEmployment {
  /** `personId`: one person may hold two employments, and neither is ever 'someone else' to them. */
  tenantId: string; id: string; personId: string; employeeCode: string | null; name: string; companyId: string;
  departmentId: string | null; departmentName: string | null; terminated: boolean;
}
/** A live administrative reporting line: OneHR `users.manager_id`. */
export interface IntakeLine { tenantId: string; subordinateId: string; managerId: string }
/** A live HOD link: OneHR `users.hod_id` (ai-hr `performance_onehr_hod_assignment`). */
export interface IntakeHodLink { tenantId: string; subjectId: string; hodId: string }
export type IntakeSeatType = 'bu_ceo' | 'bg_ceo' | 'group_chief';
/** A live leader seat (ai-hr `performance_onehr_leader_seat`): a unit's or group's company, or a calibration group. */
export interface IntakeSeat { tenantId: string; seatType: IntakeSeatType; companyId: string | null; calibrationGroupId: string | null; holderId: string }
/** A live member of a live calibration group: OneHR `pm_calibration_members`. */
export interface IntakeGroupMember { tenantId: string; groupId: string; employmentId: string }
/** A session grant (`SessionContext.grants`, db/client.ts): ai-hr `role_assignment`. */
export interface IntakeGrant { role: string; companyId: string | null }

export interface IntakeSnapshot {
  tenantId: string;
  companies: readonly IntakeCompany[];
  employments: readonly IntakeEmployment[];
  lmLines: readonly IntakeLine[];
  hodLinks: readonly IntakeHodLink[];
  seats: readonly IntakeSeat[];
  groupMembers: readonly IntakeGroupMember[];
}

/** The role a company of an admin's OneHR scope is read as (`onehrGrants`); not a Core role. */
export const SCOPE_ROLE = 'onehr_scope';
/**
 * The roles read as a Group People admin. A request's grants come from `onehrGrants`, which leaves only the super admin's
 * grant and `SCOPE_ROLE`: a Core company grant gives nothing in OneHR.
 */
export const ADMIN_GRANT_ROLES: ReadonlySet<string> = new Set(['super_admin', 'hr_admin', 'performance_comp_partner', SCOPE_ROLE]);

// ---- The exact Employee ID index ---------------------------------------------------------------------------------

export interface EmployeeIdIndex { byCode: ReadonlyMap<string, string>; duplicates: ReadonlySet<string> }

/**
 * Employee ID -> employment id, matched EXACTLY: no trim, no case fold, no prefix (OneHR rule: "Employee ID is
 * case-sensitive"; "Never select or delete people by an ID-prefix LIKE"). A code on two live employments is held as a
 * duplicate and resolves to nobody, never to the first one found.
 */
export function employeeIdIndex(rows: readonly { id: string; employeeCode: string | null }[]): EmployeeIdIndex {
  const byCode = new Map<string, string>();
  const duplicates = new Set<string>();
  for (const r of rows) {
    if (r.employeeCode === null || r.employeeCode === '') continue;
    if (byCode.has(r.employeeCode) && byCode.get(r.employeeCode) !== r.id) duplicates.add(r.employeeCode);
    else byCode.set(r.employeeCode, r.id);
  }
  for (const d of duplicates) byCode.delete(d);
  return { byCode, duplicates };
}

export function employmentOfCode(index: EmployeeIdIndex, code: string): string | null {
  return index.byCode.get(code) ?? null;
}

// ---- The resolver -------------------------------------------------------------------------------------------------

export type AdminGrant = { kind: 'super_admin' } | { kind: 'bg_admin'; businessGroups: ReadonlySet<string> } | { kind: 'bu_admin'; companies: ReadonlySet<string> };

export interface Intake {
  readonly tenantId: string;
  /** The business-group node of a company: the top of its company tree, or itself when it has no parent. */
  businessGroupOf(companyId: string): string;
  seatWorld(): SeatWorld;
  adminGrantsOf(grants: readonly IntakeGrant[]): AdminGrant[];
  viewerRolesOf(viewerId: string, grants: readonly IntakeGrant[]): CoreRole[];
  leaderRelationOf(viewerId: string, subjectId: string, grants: readonly IntakeGrant[]): LeaderRelation | null;
  /** Every relation that holds, strongest first; `leaderRelationOf` is the first of them. */
  leaderRelationsOf(viewerId: string, subjectId: string, grants: readonly IntakeGrant[]): LeaderRelation[];
  /** The companies an admin grant covers at `reach`: the one rule for `peopleInReach` and for a reader that asks SQL by company. */
  adminCompanyIds(reach: CoreScope, grants: readonly IntakeGrant[]): Set<string>;
  peopleInReach(viewerId: string, reach: CoreScope, grants: readonly IntakeGrant[], basis: ReachBasis): CorePerson[];
}

export function createIntake(snap: IntakeSnapshot): Intake {
  // Tenant guard: a row of another tenant is never read, whatever the store returned (RLS is the first wall).
  const mine = <T extends { tenantId: string }>(rows: readonly T[]): T[] => rows.filter((r) => r.tenantId === snap.tenantId);
  const companies = new Map(mine(snap.companies).map((c) => [c.id, c]));
  const employments = new Map(mine(snap.employments).filter((e) => !e.terminated && companies.has(e.companyId)).map((e) => [e.id, e]));
  const live = (id: string) => employments.has(id);
  const lmLines = mine(snap.lmLines).filter((l) => live(l.subordinateId) && live(l.managerId));
  const hodLinks = mine(snap.hodLinks).filter((l) => live(l.subjectId) && live(l.hodId));
  const seats = mine(snap.seats).filter((s) => live(s.holderId));
  const members = mine(snap.groupMembers).filter((m) => live(m.employmentId));

  /** The root of the company's tree (a unit under a unit still belongs to the group at the top); a cycle stops the walk. */
  const businessGroupOf = (companyId: string): string => {
    let id = companyId;
    const seen = new Set<string>();
    for (let parent = companies.get(id)?.parentId; parent && companies.has(parent) && !seen.has(parent); parent = companies.get(id)?.parentId) {
      seen.add(id);
      id = parent;
    }
    return id;
  };
  const children = new Map<string, string[]>();
  for (const c of companies.values()) if (c.parentId) (children.get(c.parentId) ?? children.set(c.parentId, []).get(c.parentId)!).push(c.id);
  /** A company and every company under it, by `company.parent_company_id` (not the published organisation mapping: CORE-DEF.md). */
  const subtree = (root: string): Set<string> => {
    const out = new Set<string>();
    const todo = [root];
    while (todo.length) {
      const id = todo.pop()!;
      if (out.has(id) || !companies.has(id)) continue;
      out.add(id);
      todo.push(...(children.get(id) ?? []));
    }
    return out;
  };

  const hodOf = new Map<string, string>();
  for (const l of hodLinks) hodOf.set(l.subjectId, l.hodId);
  const managerOf = new Map<string, Set<string>>();
  for (const l of lmLines) (managerOf.get(l.subordinateId) ?? managerOf.set(l.subordinateId, new Set()).get(l.subordinateId)!).add(l.managerId);

  let world: SeatWorld | null = null;
  const seatWorld = (): SeatWorld => {
    if (world) return world;
    const bgCeoOf = new Map<string, string>();
    for (const s of seats) if (s.seatType === 'bg_ceo' && s.companyId && companies.has(s.companyId)) bgCeoOf.set(s.holderId, s.companyId);
    const people: SeatPerson[] = [...employments.values()].map((e) => ({
      id: e.id, isAdmin: false, hodId: hodOf.get(e.id) ?? null, bgCeoOf: bgCeoOf.get(e.id) ?? null, buCeoBg: null, buCeoCompany: null,
    }));
    world = {
      people,
      buCeoSeats: seats.filter((s) => s.seatType === 'bu_ceo' && s.companyId && companies.has(s.companyId))
        .map((s) => ({ businessGroup: businessGroupOf(s.companyId!), company: s.companyId!, holderId: s.holderId })),
      buCalibrationGroups: [],
      groupChiefGroups: seats.filter((s) => s.seatType === 'group_chief' && s.calibrationGroupId)
        .map((s) => ({ id: s.calibrationGroupId!, calibratorId: s.holderId })),
    };
    return world;
  };

  const adminGrantsOf = (grants: readonly IntakeGrant[]): AdminGrant[] => {
    const admin = grants.filter((g) => ADMIN_GRANT_ROLES.has(g.role));
    if (admin.some((g) => g.role === 'super_admin' && g.companyId === null)) return [{ kind: 'super_admin' }];
    const bgs = new Set<string>();
    const units = new Set<string>();
    for (const g of admin) {
      // A tenant-wide grant that is not the super admin (no company) matches no OneHR admin, so it gives NO Core admin
      // reach: least access where OneHR has no equivalent (standing rule, CORE-ACCESS.md).
      if (g.companyId === null) continue;
      if (companies.has(g.companyId)) {
        if (!companies.get(g.companyId)!.parentId) bgs.add(g.companyId);
        else for (const id of subtree(g.companyId)) units.add(id);
      }
    }
    const out: AdminGrant[] = [];
    if (bgs.size) out.push({ kind: 'bg_admin', businessGroups: bgs });
    if (units.size) out.push({ kind: 'bu_admin', companies: units });
    return out;
  };

  const adminCompanyIds = (reach: CoreScope, grants: readonly IntakeGrant[]): Set<string> => {
    const admin = adminGrantsOf(grants);
    const covers = (companyId: string): boolean => {
      switch (reach) {
        case 'tenant': return admin.some((g) => g.kind === 'super_admin');
        case 'business_group': return admin.some((g) => g.kind === 'bg_admin' && g.businessGroups.has(businessGroupOf(companyId)));
        case 'unit': return admin.some((g) => g.kind === 'bu_admin' && g.companies.has(companyId));
        default: return false; // no admin reach is a reporting line, a department or a calibration group
      }
    };
    return new Set([...companies.keys()].filter(covers));
  };

  const inAdminScope = (a: readonly AdminGrant[], subject: IntakeEmployment): boolean => a.some((g) =>
    g.kind === 'super_admin' || (g.kind === 'bg_admin' && g.businessGroups.has(businessGroupOf(subject.companyId)))
    || (g.kind === 'bu_admin' && g.companies.has(subject.companyId)));

  const groupsLedBy = (viewerId: string): Set<string> =>
    new Set(seats.filter((s) => s.seatType === 'group_chief' && s.holderId === viewerId && s.calibrationGroupId).map((s) => s.calibrationGroupId!));
  const buCeoUnits = (viewerId: string): Set<string> =>
    new Set(seats.filter((s) => s.seatType === 'bu_ceo' && s.holderId === viewerId && s.companyId).map((s) => s.companyId!));
  /** The companies a BG CEO seat covers: those whose node is its own company (`app.onehr_business_group_node`, 0663: the
   *  parent, or itself without one), as `app.onehr_leader_role` (0667) answers. One level down, never the tree above. */
  const bgCeoCompanies = (viewerId: string): Set<string> => {
    const seated = new Set(seats.filter((s) => s.seatType === 'bg_ceo' && s.holderId === viewerId && s.companyId).map((s) => s.companyId));
    return new Set([...companies.values()].filter((c) => seated.has(c.parentId ?? c.id)).map((c) => c.id));
  };

  const viewerRolesOf = (viewerId: string, grants: readonly IntakeGrant[]): CoreRole[] => {
    if (!live(viewerId)) return [];
    const adminGrants = adminGrantsOf(grants).map((g) => g.kind);
    return coreRolesOf({ leaderRoles: leaderRolesOf(seatWorld(), viewerId), managesSomeone: lmLines.some((l) => l.managerId === viewerId), adminGrants });
  };

  /** What a viewer holds, worked out once per read (never once a person). */
  interface ViewerCtx { id: string; personId: string | null; admin: AdminGrant[]; bgCompanies: Set<string>; groupsLed: Set<string>; units: Set<string>; hodRole: boolean }
  const memberGroups = new Map<string, Set<string>>();
  for (const m of members) (memberGroups.get(m.employmentId) ?? memberGroups.set(m.employmentId, new Set()).get(m.employmentId)!).add(m.groupId);
  const viewerCtx = (viewerId: string, grants: readonly IntakeGrant[]): ViewerCtx => ({
    id: viewerId, personId: employments.get(viewerId)?.personId ?? null, admin: adminGrantsOf(grants), bgCompanies: bgCeoCompanies(viewerId), groupsLed: groupsLedBy(viewerId),
    units: buCeoUnits(viewerId), hodRole: hodHasRole(seatWorld(), viewerId),
  });

  /** OneHR `leader_role_of` (43466), in its order: admin, bgceo, group, buceo, hod (hod_has_role), lm. */
  const relationsFor = (v: ViewerCtx, subject: IntakeEmployment): LeaderRelation[] => {
    if (!live(v.id) || v.personId === subject.personId) return []; // themself, under any of their employments
    const out: LeaderRelation[] = [];
    if (inAdminScope(v.admin, subject)) out.push('admin');
    if (v.bgCompanies.has(subject.companyId)) out.push('bgceo');
    const groups = memberGroups.get(subject.id);
    if (groups && [...groups].some((g) => v.groupsLed.has(g))) out.push('group');
    if (v.units.has(subject.companyId)) out.push('buceo');
    if (hodOf.get(subject.id) === v.id && v.hodRole) out.push('hod');
    if (managerOf.get(subject.id)?.has(v.id)) out.push('lm');
    return out;
  };
  const relationFor = (v: ViewerCtx, subject: IntakeEmployment): LeaderRelation | null => relationsFor(v, subject)[0] ?? null;

  const leaderRelationsOf = (viewerId: string, subjectId: string, grants: readonly IntakeGrant[]): LeaderRelation[] => {
    const subject = employments.get(subjectId);
    return subject ? relationsFor(viewerCtx(viewerId, grants), subject) : [];
  };
  const leaderRelationOf = (viewerId: string, subjectId: string, grants: readonly IntakeGrant[]): LeaderRelation | null => {
    const subject = employments.get(subjectId);
    return subject ? relationFor(viewerCtx(viewerId, grants), subject) : null;
  };

  const person = (e: IntakeEmployment, v: ViewerCtx | null): CorePerson => ({
    employmentId: e.id, employeeNo: e.employeeCode ?? '', name: e.name,
    businessGroup: companies.get(businessGroupOf(e.companyId))?.name ?? null,
    company: companies.get(e.companyId)?.name ?? null, department: e.departmentName,
    leaderRelation: v ? relationFor(v, e) : null,
  });

  /** The people of one reach, for one basis: a leader's seats or an admin's grant, never both together. */
  const peopleInReach = (viewerId: string, reach: CoreScope, grants: readonly IntakeGrant[], basis: ReachBasis): CorePerson[] => {
    const me = employments.get(viewerId);
    if (!me) return [];
    if (reach === 'self') return [person(me, null)];
    const v = viewerCtx(viewerId, grants);
    const ids = new Set<string>();
    switch (reach) {
      case 'reports':
        for (const l of lmLines) if (l.managerId === viewerId) ids.add(l.subordinateId);
        break;
      case 'department':
        // OneHR hod_has_role: a calibrator or CEO reaches no department, whoever's HOD link names them.
        if (v.hodRole) for (const l of hodLinks) if (l.hodId === viewerId) ids.add(l.subjectId);
        break;
      case 'calibration_group': {
        for (const m of members) if (v.groupsLed.has(m.groupId)) ids.add(m.employmentId);
        break;
      }
      case 'unit':
      case 'business_group':
      case 'tenant': {
        const leads = reach === 'unit' ? v.units : reach === 'business_group' ? v.bgCompanies : new Set<string>();
        const covered = basis === 'admin' ? adminCompanyIds(reach, grants) : leads;
        for (const e of employments.values()) if (covered.has(e.companyId)) ids.add(e.id);
        break;
      }
    }
    return [...ids].map((id) => employments.get(id)!).filter((e) => e.personId !== me.personId).map((e) => person(e, v))
      .sort((a, b) => a.name.localeCompare(b.name) || a.employmentId.localeCompare(b.employmentId));
  };

  return { tenantId: snap.tenantId, businessGroupOf, seatWorld, adminGrantsOf, viewerRolesOf, leaderRelationOf, leaderRelationsOf, adminCompanyIds, peopleInReach };
}
