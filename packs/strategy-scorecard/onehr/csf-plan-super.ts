// OneHR CSF port: what only the super admin does to a plan's lines, at every stage.
// Source: OneHR, source_module_admin (removal_gate, new_plan_locked, do_group_save's before/after check), source_module_import (target_state) and
// source_module_plan_edit (_need). Pure: the caller passes the facts, and a string back is the refusal to show. A plan writer asks `removalGate`
// inside its transaction, before any row changes, whichever page or chat it is called from.
import type { GroupOp } from "./csf-group-std";
import type { PlanEditFacts } from "./csf-owner-lock";
import { TARGET_FIELDS, targetMayChange, targetWhy } from "./csf-target-signed";

export const SUPER_LINES = "Only the super admin adds, removes or puts back a KPI or a CSF.";
export const SUPER_CSF = "Only the super admin changes a CSF.";
export const SUPER_REMOVES_AP = "Only the super admin removes an action plan.";
export const SUPER_REMOVES_IND = "Only the super admin removes a leading indicator.";
export const SUPER_CLEARS_AP_OWNER = "Only the super admin leaves an action plan with no owner: pick who owns it.";
export const SUPER_NEW_PLAN = "Only the super admin starts a new plan, because it adds KPIs.";
export const SUPER_REPLACES_DRAFT = "Only the super admin replaces a draft plan with an import, because it removes the action plans already there.";
export const SIGNED_NOT_REPLACED = "This plan is signed: a file can't replace it.";

export type PlanLineAction =
  | "csf_add" | "csf_save" | "csf_delete" | "kpi_add" | "kpi_save" | "kpi_delete"
  | "ap_add" | "ap_save" | "ap_delete" | "ap_months" | "ind_add" | "ind_save" | "ind_delete" | "put_back";

export interface RemovalFacts {
  /** The person is a super admin, or nobody is acting (a script). */
  isSuper: boolean;
  /** put_back: the kind of the removed line on THIS plan, null when there is none. */
  removedKind: "csf" | "kpi" | "ap" | "ind" | null;
  /** ap_save: the owner posted (blank = none), and whether the stored action plan of THIS plan has one. */
  postedOwner: string | null | undefined;
  apHasOwner: boolean;
}

/** removal_gate: the refusal, or null to go on. Adding an action plan or a leading indicator isn't refused here: planEditCan decides those. */
export function removalGate(action: PlanLineAction, f: RemovalFacts): string | null {
  if (f.isSuper) return null;
  switch (action) {
    case "csf_add": case "kpi_add": case "csf_delete": case "kpi_delete": return SUPER_LINES;
    case "put_back": return f.removedKind === "csf" || f.removedKind === "kpi" ? SUPER_LINES : null;
    case "csf_save": return SUPER_CSF;
    case "ap_delete": return SUPER_REMOVES_AP;
    case "ind_delete": return SUPER_REMOVES_IND;
    case "ap_save": return f.apHasOwner && (f.postedOwner ?? "").trim() === "" ? SUPER_CLEARS_AP_OWNER : null;
    default: return null;
  }
}

/** Starting a plan (new_plan_locked) or bringing a file in over a draft: the super admin's at every stage. */
export function planStartGate(start: "new" | "replace_draft", isSuper: boolean): string | null {
  if (isSuper) return null;
  return start === "new" ? SUPER_NEW_PLAN : SUPER_REPLACES_DRAFT;
}

/** clear_draft's own guard, for everyone: a file never replaces what was signed, nor KPI parts that already hold a month's actual figure.
 *  `held` is source parts_with_actuals: "KPI <number> <name>" of each such part, in the plan's order. */
export function clearDraftGate(status: string | null, held: readonly string[]): string | null {
  if (status === "signed" || status === "frozen") return SIGNED_NOT_REPLACED;
  if (held.length === 0) return null;
  const more = held.length > 6 ? ` and ${held.length - 6} more` : "";
  return `These KPI parts already hold a month's figures, and bringing the file in again would remove them: ${held.slice(0, 6).join(", ")}${more}.`;
}

/** do_group_save: what one save of the Group CSF does to the year's DRAFT plans. A save that would remove or add a KPI there is the super
 *  admin's; the caller passes every draft plan's ops and saves nothing on a refusal. */
export function groupSaveGate(draftOps: ReadonlyArray<readonly GroupOp[]>, isSuper: boolean): string | null {
  if (isSuper) return null;
  const count = (op: GroupOp["op"]): number => draftOps.reduce((n, ops) => n + ops.filter((o) => o.op === op).length, 0);
  const kpis = (n: number): string => `${n} KPI${n === 1 ? "" : "s"}`;
  const gone = count("kpi_remove");
  if (gone) return `Saving this would remove ${kpis(gone)} from draft plans under the Group CSF. Only the super admin removes a KPI, so nothing was saved.`;
  const added = count("kpi_insert");
  if (added) return `Saving this would add ${kpis(added)} to draft plans under the Group CSF. Only the super admin adds a KPI, so nothing was saved.`;
  return null;
}

/** _need: the words when planEditCan says no. `kpiNumber` is the KPI's number, null for another kind of line. */
export function planEditRefusal(what: string, field: string | null, f: PlanEditFacts, kpiNumber: string | null): string {
  if (what === "ap_remove") return SUPER_REMOVES_AP;
  if (kpiNumber !== null && (what === "kpi_target" || (field !== null && TARGET_FIELDS.has(field))) && !targetMayChange(f)) return `KPI ${kpiNumber}: ${targetWhy(f)}`;
  return field === null ? "You can't change that on this plan." : `You can't change the ${field.replaceAll("_", " ")} on this plan.`;
}

/** The drawer's buttons for one person: a button shows only when its flag is true. */
export function planLineButtons(isSuper: boolean): { addCsf: boolean; addKpi: boolean; removeCsf: boolean; removeKpi: boolean; removeActionPlan: boolean; removeIndicator: boolean } {
  return { addCsf: isSuper, addKpi: isSuper, removeCsf: isSuper, removeKpi: isSuper, removeActionPlan: isSuper, removeIndicator: isSuper };
}
