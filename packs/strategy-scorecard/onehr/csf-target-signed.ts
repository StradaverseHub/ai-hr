// OneHR CSF port: the full-year target as it was signed.
// Source: OneHR, source_module_plan_edit (target_locked, target_may_change, target_why, drawer_ctx's target_note), source_module_admin
// (frozen_kpi_guard, _freeze_body, do_kpi_add) and source_module (backfill_target_signed). Pure.
//
// `target_signed` on a KPI row says what was signed, so no later edit, undo or import moves it: 1 = signed with a target, 0 = blank when signed,
// null = never worked out, read as signed. It is written at the freeze, cleared when the plan goes back to draft, and read here only.
import type { SetupStage } from "./csf-owner-lock";
import { same } from "./csf-group-std";

/** The three fields that say what the year's figure means. */
export const TARGET_FIELDS: ReadonlySet<string> = new Set(["target", "unit", "ytd_basis"]);
export const TARGET_LOCKED_NOTE = "Signed: only the super admin changes the year target, unit and year reading.";
export const TARGET_CLOSED_NOTE = "Only the super admin changes the year target, unit and year reading now.";
export const TARGET_GROUP_NOTE = "Year target is set by Group CSF admin.";

export type SignedStamp = 0 | 1 | null;

export interface SignedTargetFacts {
  planStatus: string;
  /** csf_kpis.target_signed of the KPI row. */
  targetSigned: SignedStamp;
}

/** target_locked: the plan is frozen and the target wasn't blank when it was signed. */
export function targetLocked(f: SignedTargetFacts): boolean {
  return f.planStatus === "frozen" && f.targetSigned !== 0;
}

/** target_may_change: the super admin always; the unit's coordinator in set-up when it was blank at signing; nobody else. A plan that isn't
 *  frozen is not this rule's. */
export function targetMayChange(f: SignedTargetFacts & { signedIn: boolean; isSuper: boolean; phase: SetupStage; isCoordinator: boolean }): boolean {
  if (f.planStatus !== "frozen") return true;
  if (!f.signedIn) return false;
  return f.isSuper || (!targetLocked(f) && f.phase === "setup" && f.isCoordinator);
}

/** target_why: the words for why the three are read only. */
export function targetWhy(f: SignedTargetFacts): string {
  return targetLocked(f) ? TARGET_LOCKED_NOTE : TARGET_CLOSED_NOTE;
}

/** The drawer's note beside the year target; "" when this person can change it. */
export function targetNote(f: SignedTargetFacts, a: { canTarget: boolean; canKpiFields: boolean; isGroupKpi: boolean }): string {
  if (a.canTarget) return "";
  return f.planStatus === "frozen" && a.canKpiFields && !a.isGroupKpi ? targetWhy(f) : TARGET_GROUP_NOTE;
}

export interface TargetValues { target: unknown; unit: unknown; ytd_basis: unknown }

/** frozen_kpi_guard's target part: a KPI save on a frozen plan. The refusal, or null. A Group KPI's figures are Group's own rule, not this one.
 *  `sameUnit` is the unit library's reading: a renamed unit is the same unit. */
export function frozenTargetGuard(
  a: { number: string; isGroupKpi: boolean; mayChange: boolean; stored: TargetValues; posted: TargetValues; stamp: SignedTargetFacts },
  sameUnit: (a: unknown, b: unknown) => boolean,
): string | null {
  if (a.isGroupKpi || a.mayChange) return null;
  const moved: string[] = [];
  if (!same(a.posted.target, a.stored.target)) moved.push("full-year target");
  if (!sameUnit(a.posted.unit, a.stored.unit)) moved.push("unit");
  if (!same(a.posted.ytd_basis, a.stored.ytd_basis)) moved.push("year to date reading");
  return moved.length ? `KPI ${a.number}: the ${moved.join(" and ")} can't be changed. ${targetWhy(a.stamp)}` : null;
}

/** The stamp every KPI row of a plan takes at the freeze, and a KPI a file adds to a frozen plan. */
export function stampAtFreeze(target: unknown): 0 | 1 {
  return target === null || target === undefined ? 0 : 1;
}

/** A KPI added on the page to a frozen plan was not signed. */
export const STAMP_ADDED_LATER = 0;

export interface BackfillLine {
  /** The KPI's target today, and the plan's freeze time. */
  target: unknown;
  frozenAt: string | null;
  /** A Quick update was made on the plan at or after the freeze: it isn't in the Changes list. */
  quickUpdateSince: boolean;
  /** changes_json of the KPI's own Changes rows made on the frozen plan at or after the freeze, oldest first. */
  changesSince: readonly string[];
}

/** backfill_target_signed, one line: what a plan signed before the stamp existed was signed with. The first change of the target since says
 *  what it was; null when it can't be worked out, which stays locked. Only a frozen plan's null stamps are ever filled. */
export function backfillStamp(line: BackfillLine): SignedStamp {
  if (!line.frozenAt || line.quickUpdateSince) return null;
  let target = line.target;
  for (const raw of line.changesSince) {
    let change: unknown;
    try {
      change = JSON.parse(raw);
    } catch {
      return null;
    }
    if (change === null || typeof change !== "object" || Array.isArray(change)) return null;
    if (!Object.prototype.hasOwnProperty.call(change, "target")) continue;
    const pair = (change as Record<string, unknown>).target;
    if (!Array.isArray(pair) || pair.length === 0) return null;
    target = pair[0];
    break;
  }
  return target === null || target === undefined || target === "" ? 0 : 1;
}
