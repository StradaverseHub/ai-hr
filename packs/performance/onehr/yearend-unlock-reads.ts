// Year-End slice 4e: the unlock's reads of a BU calibration group, as rules over the groups index (`buildBuGroups`), not over a world's tables. They were in the
// test world runner; a rule belongs here so every store wires the same one. Twins (OneHR app.py @ cc994df2): `bu_group` L11918, `_bg_closed` L17490,
// `_pot_scope_population` L103327 (tier "buceo" with a group key), `bu_group_member_sql` / `_bu_group_member_on` L12657, `_bu_left_tier_sql` L12619.
import type { BuGroup, BuGroupIndex, GroupUser } from './yearend-calibration-group-service';
import type { LockPerson } from './yearend-calibration-lock-service';
import { buLabel, roundUnitOpen, type R2Ports } from './yearend-tbox-round2-model';

const BU_GROUP_PREFIX = 'grp:';
const dept = (u: GroupUser): string => String(u.department ?? '').trim();
const unitKey = (company: string, department: string): string => `${company}\u0000${department}`;

/** `bu_group(db, gid)` as the R1 store's `groupUnits`: the active group's business group and units (named people's units, "everyone left" units, else its own company), or null. */
export function groupUnitsOf(idx: BuGroupIndex, gid: number | string): { business_group: string; units: string[] } | null {
  const g = idx.all.get(Number(gid));
  return g ? { business_group: g.business_group, units: [...g.units] } : null;
}

/** `bu_group_member_sql`: whether `u` is in group `g`: named, or its department ticked (not left out, nobody names them), or its unit's "everyone left" with no other tier holding them. The calibrator is never in it unless the group is kept. */
export function buGroupMember(idx: BuGroupIndex, g: BuGroup, u: GroupUser): boolean {
  if (g.calibrator_id === u.id && !g.selfIn) return false;
  const bg = u.business_group ?? ''; const co = u.company ?? '';
  const namedBy = (x: BuGroup): boolean => x.people.has(u.id) && (x.calibrator_id !== u.id || x.selfIn);
  const named = [...idx.all.values()].some(namedBy);
  if (g.people.has(u.id)) return true;
  if (g.business_group !== bg) return false;
  if (g.depts.has(unitKey(co, dept(u))) && !g.out.has(u.id) && !named) return true;
  // the left tier: no active calibrator names them and none holds their department in their own unit
  const held = [...idx.all.values()].some((x) => x.business_group === bg && x.depts.has(unitKey(co, dept(u))));
  return g.left.has(co) && !named && !held;
}

/** `_pot_scope_population` for a calibration group of a unit (tier "buceo" with a group key): `business_group=? AND bu_group_member_sql() AND role!='admin' AND calibration_population_sql()`, ordered by id here (Python orders by full_name: the Unlock reads the people as a set of ids, so the order is not observable there; a consumer that SHOWS the list must sort by full_name, see EQUIVALENT_C reads-pop-sorted). `inPop` is the participation predicate of `calibration_population_sql` (leavers, demo accounts, Grade H, minimum grade, unit out, offline, removed, the user role that opens the review) with NO BG CEO box clause: the caller builds it from `inPopulation(u, facts, { bgceoBox: false })`. `role != 'admin'` is SQL's: a NULL role is out too. */
export function potScopePopulationOf(idx: BuGroupIndex, users: readonly (GroupUser & { role?: string | null })[], bg: string | null, gid: number, inPop: (u: GroupUser & { role?: string | null }) => boolean): LockPerson[] {
  const g = idx.all.get(gid);
  if (!g) return [];
  return users.filter((u) => u.business_group === bg && u.role != null && u.role !== 'admin' && buGroupMember(idx, g, u) && inPop(u))
    .map((u) => ({ id: u.id, full_name: null, company: u.company ?? null })).sort((a, b) => a.id - b.id);
}

/** What `_bg_closed` reads besides the groups and the rounds: the unit lock rows and the BG CEO's sessions, all at ONE id (the caller's period id, for both axes). */
export interface BgClosedReads {
  /** talent_box_bu_locks WHERE (period_id=id OR cycle_id=id) AND business_group AND company. */
  buLock(id: number, bg: string, company: string): boolean;
  /** pm_calibration_sessions ('pm') / calibration_sessions ('pot') WHERE cycle_id=id AND tier='bgceo' AND scope_key=bg AND locked_at IS NOT NULL. */
  bgSessionLocked(axis: 'pm' | 'pot', id: number, bg: string): boolean;
}

/** `_bg_closed(db, "both", pid, bg, key)` for the unlock's higher-rank refusal: the sentence, or null. Lock rows, both session tables and Round 2 rows are all read at `pid`, as `_unlock_higher` passes `yid`. A group key is closed once every unit it reaches is closed (the first message). */
export function createBgClosedBoth(ports: R2Ports, reads: BgClosedReads, idx: () => BuGroupIndex): (pid: number, bg: string | null, key: string) => Promise<string | null> {
  const unit = (pid: number, bg: string, company: string): string | null => {
    let hit = !!company && reads.buLock(pid, bg, company);
    hit = hit || !!company && roundUnitOpen(ports, pid, bg, company);
    for (const ax of hit ? [] : (['pm', 'pot'] as const)) if (reads.bgSessionLocked(ax, pid, bg)) { hit = true; break; }
    if (!hit) return null;
    const label = company ? buLabel(ports, bg, company) || ports.displayBg(bg) : ports.displayBg(bg);
    return `Your BG CEO has locked ${label} on the Talent Box, so its calibration is closed — their decision is final.`;
  };
  return async (pid, bg, key) => {
    if (!pid || !bg) return null;
    if (key.startsWith(BU_GROUP_PREFIX)) {
      const g = idx().all.get(Number(key.slice(BU_GROUP_PREFIX.length)));
      if (!g) return null;
      const msgs = g.units.map((c) => unit(pid, bg, c));
      return msgs.length && msgs.every((m) => m) ? msgs[0] : null;
    }
    return unit(pid, bg, key);
  };
}
