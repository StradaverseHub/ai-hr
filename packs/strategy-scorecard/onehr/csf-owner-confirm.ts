// OneHR CSF port, slice C1c-2: co-owners, owner-to-confirm and the Group owner sync (decide functions only, no SQL).
// Source: OneHR @ rev-a: source_module_plan_edit (MAX_COOWNERS 1270, can_set_coowners 1300, set_coowners 1321,
// kpi_owner_to_coowner 509-531, owner_confirm_can 1905, _numkey 1931, _ids 1935, _oc_live 1939, owners_to_confirm 1985, owner_next_after 2047,
// _coowner_confirm 2066, owner_confirm_apply 2095), source_module (csf_group_owner_sync 3435).
// Every database read is a fact the caller passes in; a writer returns a refusal or the rows to write.
// csf-owner-lock does not export MAX_COOWNERS, so it is defined here (5).
import { KPI_OWNER_COOWNER_FULL, SETUP_OWNER_SETS_COOWNERS, type SetupStage } from "./csf-owner-lock";

export const MAX_COOWNERS = 5;

export type CoKind = "kpi" | "ap";
export interface Refusal { refused: string }
export const refusal = (m: string): Refusal => ({ refused: m });

export interface CanSetCoownersFacts {
  signedIn: boolean;
  lineExists: boolean;
  planInUse: boolean;
  isGroupKpi: boolean;
  /** A.is_super(me) and _admin_acts(db, me, plan, ADMIN_ITEM_OF[...]) */
  superActs: boolean;
  stage: SetupStage;
  isCoordinator: boolean;
  /** csf_setup_open(plan) and the person primarily owns the line (_owns) */
  setupOpenAndOwns: boolean;
}

/** can_set_coowners (1300): the one rule for who may change a line's co-owners. */
export function canSetCoowners(kind: string, f: CanSetCoownersFacts): boolean {
  if ((kind !== "kpi" && kind !== "ap") || !f.signedIn || !f.lineExists) return false;
  if (!f.planInUse) return false;
  if (kind === "kpi" && f.isGroupKpi) return false;
  if (f.superActs) return true;
  if (f.stage === "signing") return false;
  if (f.isCoordinator) return true;
  return SETUP_OWNER_SETS_COOWNERS && f.setupOpenAndOwns;
}

export interface SetCoownersIn {
  kind: string;
  isGroupKpi: boolean;
  ownerChange: boolean;
  canSet: boolean;
  userIds: readonly number[];
  lineOwner: number | null;
  /** current co-owners, in stored order (set_at, user_id) */
  current: readonly number[];
  /** ids that are active non-admin people (users.left_at null, role != admin) */
  activePeople: ReadonlySet<number>;
  /** AD._owner_group_check for a new person: the refusal text, or null when in a unit of the plan. Runs inside the per-person loop (S source_module_admin:247). */
  unitRefusal?: (uid: number) => string | null;
}
export type SetCoownersDecision =
  | Refusal
  | { unitCheck: number[]; added: number[]; removed: number[]; noChange: false }
  | { noChange: true };

/** set_coowners (1321) up to its writes. unitCheck = the new people the caller runs AD._owner_group_check on (in order); the caller refuses on its failure. */
export function decideSetCoowners(i: SetCoownersIn): SetCoownersDecision {
  if (i.kind !== "kpi" && i.kind !== "ap") return refusal("That line can't have co-owners.");
  if (i.kind === "kpi" && i.isGroupKpi) return refusal("A Group CSF KPI's owner is set by Group: it takes no co-owners here.");
  if (!i.ownerChange && !i.canSet) return refusal("You can't change the co-owners of this line.");
  const ids: number[] = [];
  for (const x of i.userIds) {
    if (ids.includes(x)) return refusal("The same person is on the co-owners twice.");
    ids.push(x);
  }
  if (ids.length > MAX_COOWNERS) return refusal(`At most ${MAX_COOWNERS} co-owners on a ${i.kind === "kpi" ? "KPI" : "action plan"}.`);
  if (i.lineOwner !== null && ids.includes(i.lineOwner)) return refusal("The owner can't also be a co-owner.");
  const unitCheck: number[] = [];
  for (const uid of ids) {
    const isNew = !i.current.includes(uid);
    if (!i.activePeople.has(uid) && isNew) return refusal("A co-owner has to be an active person: pick from the list.");
    if (isNew) {
      // S set_coowners 1346-1351: the unit check runs per person, interleaved with the active check, so an earlier person's unit refusal wins over a later one's active refusal.
      const why = i.unitRefusal?.(uid) ?? null;
      if (why !== null) return refusal(why);
      unitCheck.push(uid);
    }
  }
  const added = ids.filter((x) => !i.current.includes(x));
  const removed = i.current.filter((x) => !ids.includes(x));
  if (added.length === 0 && removed.length === 0) return { noChange: true };
  return { unitCheck, added, removed, noChange: false };
}

export interface OwnerConfirmCanFacts {
  isSuper: boolean;
  stage: SetupStage;
  planInUse: boolean;
  canPickOwner: boolean;
  /** can_set_coowners for the contributor's KPI (false when the line is absent) */
  canSetCoownersOnLine: boolean;
  /** A.is_super(u) and _admin_acts(db, u, plan, "csf.plan_kpi") */
  superActsPlanKpi: boolean;
}

/** owner_confirm_can (1905): set-up only for anyone but the super admin; kpi / ap = can_pick_owner; contrib = can_set_coowners; indicator = super admin alone. */
export function ownerConfirmCan(slot: string, f: OwnerConfirmCanFacts): boolean {
  if (!(f.isSuper || f.stage === "setup")) return false;
  if (!f.planInUse) return false;
  if (slot === "kpi" || slot === "ap") return f.canPickOwner;
  if (slot === "contrib") return f.canSetCoownersOnLine;
  return f.superActsPlanKpi;
}

/** _numkey (1931): "1.2.10" -> [1,2,10]; a non-numeric part counts 0. */
export function numKey(x: string | null | undefined): number[] {
  return String(x ?? "").split(".").map((p) => (/^\d+$/.test(p) ? parseInt(p, 10) : 0));
}

/** _ids (1935): "3, 5,x" -> [3, 5] (digit-only parts). */
export function idsOf(text: string | null | undefined): number[] {
  return (text ?? "").split(",").filter((x) => x.trim() !== "" && /^\d+$/.test(x.trim())).map((x) => parseInt(x.trim(), 10));
}

export interface SuggestRow { id: number; slot: string; lineId: number; status: string; candUids: string | null }
export interface LiveKpi { number: string; ownerUserId: number | null; groupStdOrd: number | null }
export interface LiveAp { number: string | null; ownerUserId: number | null }
export interface LiveInd { ownerUserId: number | null; sort: number | null }
export interface LiveItem { row: SuggestRow; label: string; sort: [number, number[]] }

/** _oc_live (1939): the drop rule. A line gone or owned drops an owner row; a contributor row drops for a Group KPI, a set-aside row, or a person already co-owner / owner. */
export function ocLive(
  rows: readonly SuggestRow[], kpis: ReadonlyMap<number, LiveKpi>, aps: ReadonlyMap<number, LiveAp>, inds: ReadonlyMap<number, LiveInd>,
  coowners: ReadonlyMap<number, ReadonlySet<number>>,
): LiveItem[] {
  const out: LiveItem[] = [];
  for (const r of rows) {
    let label: string;
    let sort: [number, number[]];
    if (r.slot === "kpi") {
      const ln = kpis.get(r.lineId);
      if (!ln || ln.ownerUserId) continue;
      label = `KPI ${ln.number}`;
      sort = [0, numKey(ln.number)];
    } else if (r.slot === "ap") {
      const ln = aps.get(r.lineId);
      if (!ln || ln.ownerUserId) continue;
      label = `AP ${ln.number ?? ""}`;
      sort = [1, numKey(ln.number)];
    } else if (r.slot === "ind") {
      const ln = inds.get(r.lineId);
      if (!ln || ln.ownerUserId) continue;
      label = "Indicator";
      sort = [2, [ln.sort ?? 0, r.lineId]];
    } else {
      const ln = kpis.get(r.lineId);
      if (!ln || r.status === "not_this" || ln.groupStdOrd !== null) continue;
      const have = new Set(coowners.get(r.lineId) ?? []);
      if (ln.ownerUserId !== null) have.add(ln.ownerUserId);
      if (idsOf(r.candUids).some((u) => have.has(u))) continue;
      label = `Contributor, KPI ${ln.number}`;
      sort = [3, numKey(ln.number)];
    }
    out.push({ row: r, label, sort });
  }
  return out;
}

/** Python list comparison: element by element, a shorter prefix sorts first. */
export function cmpKey(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

export interface ConfirmRow { id: number; slot: string; lineId: number; pos: number; total: number; next: { id: number; slot: string; lineId: number } | null }

/** The order, pos / total and next that owners_to_confirm (1985) gives the live rows. */
export function orderConfirmRows(items: readonly LiveItem[]): ConfirmRow[] {
  const s = [...items].sort((x, y) => x.sort[0] - y.sort[0] || cmpKey(x.sort[1], y.sort[1]) || x.row.id - y.row.id);
  return s.map((x, n) => {
    const nx = s[n + 1];
    return {
      id: x.row.id, slot: x.row.slot, lineId: x.row.lineId, pos: n + 1, total: s.length,
      next: nx ? { id: nx.row.id, slot: nx.row.slot, lineId: nx.row.lineId } : null,
    };
  });
}

/** owner_next_after (2047): the first row after `sid` in `before` still in `after`, else the first row left that is not it, else null. */
export function ownerNextAfter(before: readonly ConfirmRow[], after: readonly ConfirmRow[], sid: number): ConfirmRow | null {
  const left = new Map(after.map((x) => [x.id, x]));
  const ids = before.map((x) => x.id);
  const at = ids.indexOf(sid);
  const start = at >= 0 ? at + 1 : 0;
  const hit = ids.slice(start).map((i) => left.get(i)).find((x) => x !== undefined && x.id !== sid);
  return hit ?? after.find((x) => x.id !== sid) ?? null;
}

export interface ConfirmIn {
  suggestExists: boolean;
  suggest: { slot: string; status: string; lineId: number } | null;
  /** the row from owners_to_confirm for this suggestion, or null */
  row: { can: boolean; cands: ReadonlyArray<{ uid: number; eid: string; inUnits: boolean }> } | null;
  /** group_std_ord of the (unarchived) KPI behind a contributor row, null if none / not group */
  contribKpiGroupOrd: number | null;
  do: string;
  eid: string;
  /** the Employee ID resolved in the plan's owner units for `change` (null when none) */
  changeUid: number | null;
}
export type ConfirmDecision = Refusal | { kind: "not_this" } | { kind: "write"; uid: number; status: "confirmed" | "changed" };

/** owner_confirm_apply (2095) up to its first write; the first guarded UPDATE, the version and the audit are the caller's, in S's order. */
export function decideOwnerConfirm(i: ConfirmIn): ConfirmDecision {
  if (!i.suggestExists) return refusal("There is nothing to confirm on this plan.");
  const r = i.suggest;
  if (r === null) return refusal("That owner to confirm is not on this plan.");
  if (r.status !== "open" && r.status !== "not_this") return refusal("That owner was confirmed already.");
  if (r.slot === "contrib" && r.status === "not_this") return refusal("That suggestion is set aside already.");
  if (i.row === null) {
    if (r.slot === "contrib" && i.contribKpiGroupOrd !== null) return refusal("A Group KPI takes no co-owner.");
    return refusal("That line has its owner now: nothing to confirm.");
  }
  if (!i.row.can) {
    if (r.slot === "kpi" || r.slot === "ap") return refusal("Only the unit's CSF coordinator or the super admin confirms this owner.");
    if (r.slot === "contrib") return refusal(i.contribKpiGroupOrd !== null ? "A Group KPI takes no co-owner." : "Only the unit's CSF coordinator or the super admin confirms a co-owner.");
    return refusal("Only the super admin confirms an indicator owner.");
  }
  if (i.do === "not_this") {
    if (r.status === "not_this") return refusal("That suggestion is set aside already.");
    return { kind: "not_this" };
  }
  if (i.do !== "confirm" && i.do !== "change") return refusal("That is not something this step does.");
  let uid: number;
  if (i.do === "confirm") {
    const pick = i.row.cands.find((c) => c.eid === i.eid);
    if (!pick) return refusal("Pick one of the suggested people, or use Change.");
    if (!pick.inUnits) return refusal("The suggested person is not in this unit or a unit linked to it. The super admin links their unit under Owners can come from, or use Change.");
    uid = pick.uid;
  } else {
    if (i.changeUid === null) return refusal("Pick the person from the list.");
    uid = i.changeUid;
  }
  return { kind: "write", uid, status: i.do === "confirm" ? "confirmed" : "changed" };
}

/** _coowner_confirm (2066) pre-checks: the KPI must be on the plan, the person not already a co-owner, the KPI not at MAX_COOWNERS. */
export function decideCoownerConfirmChecks(kpiOnPlan: boolean, current: readonly number[], uid: number, rowLine: string): Refusal | null {
  if (!kpiOnPlan) return refusal("That KPI is not on this plan.");
  if (current.includes(uid)) return refusal("That person is a co-owner already.");
  if (current.length >= MAX_COOWNERS) {
    return refusal(`${rowLine.replace("Contributor, ", "")} already has ${MAX_COOWNERS} co-owners, the most it can have. Remove one first; this suggestion stays open.`);
  }
  return null;
}

/** csf_group_owner_sync (source_module 3435): which plans and rows the sync reaches. `holder` is the seat holder (null = empty); a row moves when its owner
 * differs from the holder with null counted as 0 (COALESCE). Plans: the unit's, with fy at or after the current CSF year. */
export function groupOwnerSyncMoves(
  holder: number | null,
  plans: ReadonlyArray<{ id: number; fy: number }>,
  currentFy: number,
  kpis: ReadonlyArray<{ id: number; planId: number; ownerUserId: number | null; groupStdOrd: number | null; groupUnitOwn: number | null; ownerRoleText: string | null; archivedAt: string | null }>,
  factors: ReadonlyArray<{ id: number; planId: number; ownerUserId: number | null; groupStdFy: number | null }>,
): { kpiIds: number[]; factorIds: number[]; n: number } {
  const ok = new Set(plans.filter((p) => p.fy >= currentFy).map((p) => p.id));
  const differs = (o: number | null): boolean => (o ?? 0) !== (holder ?? 0);
  // SQL: NOT (owner_user_id IS NULL AND TRIM(COALESCE(owner_role_text, '')) != ''); SQLite's TRIM takes spaces only (u15)
  const roleOnly = (k: { ownerUserId: number | null; ownerRoleText: string | null }): boolean => k.ownerUserId === null && /[^ ]/.test(k.ownerRoleText ?? "");
  const kpiIds = kpis.filter((k) => ok.has(k.planId) && k.groupStdOrd !== null && (k.archivedAt ?? null) === null && (k.groupUnitOwn ?? 0) === 0 && !roleOnly(k) && differs(k.ownerUserId)).map((k) => k.id);
  const factorIds = factors.filter((f) => ok.has(f.planId) && f.groupStdFy !== null && differs(f.ownerUserId)).map((f) => f.id);
  return { kpiIds, factorIds, n: kpiIds.length + factorIds.length };
}

export interface OwnerToCoownerIn {
  oldId: number | null;
  newId: number | null;
  /** form.owner_to_coowner (absent counts "1") */
  optionValue: string | null | undefined;
  /** the KPI's co-owners, in stored order */
  current: readonly number[];
  /** the old owner is an active non-admin person */
  oldPersonActive: boolean;
  /** the old owner passes AD._owner_group_check (a failure drops the "keep as co-owner" move, it never refuses) */
  oldPersonInUnit: boolean;
}
export type OwnerToCoownerDecision = null | Refusal | { ids: number[]; move: boolean };

/** kpi_owner_to_coowner (source_module_plan_edit 509-531) up to its set_coowners call: null = nothing to do; otherwise the caller runs decideSetCoowners
 * on `ids` with ownerChange true and lineOwner = newId, and the message "The previous owner is now a co-owner." is for `move`. */
export function decideOwnerToCoowner(i: OwnerToCoownerIn): OwnerToCoownerDecision {
  if (!i.oldId || !i.newId || i.newId === i.oldId) return null;
  const ids = i.current.filter((x) => x !== i.newId);
  let move = (i.optionValue || "1").trim() !== "0" && !ids.includes(i.oldId) && i.oldPersonActive;
  if (move && !i.oldPersonInUnit) move = false;
  if (move) {
    if (ids.length >= MAX_COOWNERS) return refusal(KPI_OWNER_COOWNER_FULL(MAX_COOWNERS));
    ids.push(i.oldId);
  }
  if (ids.length === i.current.length && ids.every((x, n) => x === i.current[n])) return null;
  return { ids, move };
}
