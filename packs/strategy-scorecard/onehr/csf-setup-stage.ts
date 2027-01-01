// CSF set-up stage and the confirm / reopen of set-up (slice C1c-1). Source: OneHR @ rev-a,
// source_module_plan_edit: _fy_running, unit_stage 139, unit_stages 146, setup_completed, setup_state, _snap_change,
// confirm_setup 243, reopen_setup 277. Reads go through a store; writes come back as a plan the caller applies.
import { csfStage, planInUse, type SetupStage } from "./csf-owner-lock";

export const REOPEN_REASON_MAX = 400;
export const SETUP_SNAP_COLS = ["completed_at", "completed_by", "completed_plan_id", "completed_plan_version", "reopened_at", "reopened_by", "reopen_reason"] as const;
export type SetupSnapCol = (typeof SETUP_SNAP_COLS)[number];
export type SetupSnap = Record<SetupSnapCol, string | number | null>;

export interface SetupRow {
  completedAt: string | null;
  completedBy: string | null; // full name of the person, from the users join
  completedPlanId: number | null;
  reopenedAt: string | null;
  reopenReason: string | null;
}

export interface SetupStageStore {
  /** csf_periods status of month 1 of the year, or null when there is no row. */
  periodStatus(fy: number): string | null;
  /** csf_setup_close.close_on / open_on of a unit, or null for no row. */
  setupDays(businessGroup: string, company: string, fy: number): { closeOn: string | null; openOn: string | null } | null;
  /** ONE read: every unit's setup days of the year. */
  allSetupDays(fy: number): Map<string, { closeOn: string | null; openOn: string | null }>;
  /** ONE read: the distinct (business group, company) of the year's plans. */
  planUnits(fy: number): Array<[string, string]>;
  setupRow(businessGroup: string, company: string, fy: number): SetupRow | null;
}

export const unitKey = (bg: string, co: string): string => JSON.stringify([bg, co]);

/** _fy_running: the year's first month is no longer "upcoming". */
export function fyRunning(store: SetupStageStore, fy: number): boolean {
  const s = store.periodStatus(fy);
  return s !== null && s !== "upcoming";
}

/** unit_stage (today is the MYT date, YYYY-MM-DD). */
export function unitStage(store: SetupStageStore, bg: string, co: string, fy: number, today: string): SetupStage {
  const d = store.setupDays(bg, co, fy);
  return csfStage(d?.closeOn, d?.openOn, fyRunning(store, fy), today);
}

/** unit_stages: every unit of the year, two reads. */
export function unitStages(store: SetupStageStore, fy: number, today: string): Map<string, SetupStage> {
  const days = store.allSetupDays(fy);
  const running = fyRunning(store, fy);
  const out = new Map<string, SetupStage>();
  for (const [bg, co] of store.planUnits(fy)) {
    const d = days.get(unitKey(bg, co));
    out.set(unitKey(bg, co), csfStage(d?.closeOn, d?.openOn, running, today));
  }
  return out;
}

/** setup_completed: a completion stamp that belongs to this plan (or to no plan yet). */
export function setupCompleted(store: SetupStageStore, plan: { id: number; businessGroup: string; company: string; fy: number }): boolean {
  const r = store.setupRow(plan.businessGroup, plan.company, plan.fy);
  return !!(r && (r.completedAt ?? "").trim() && (r.completedPlanId === null || r.completedPlanId === plan.id));
}

export interface SetupState {
  completedAt: string | null;
  completedBy: string | null;
  reopenedAt: string | null;
  reopenReason: string | null;
}

/** setup_state: a stamp that belongs to another plan reads as none. */
export function setupState(store: SetupStageStore, plan: { id: number; businessGroup: string; company: string; fy: number }): SetupState {
  const none: SetupState = { completedAt: null, completedBy: null, reopenedAt: null, reopenReason: null };
  const r = store.setupRow(plan.businessGroup, plan.company, plan.fy);
  if (!r || (r.completedPlanId !== null && r.completedPlanId !== plan.id)) return none;
  return { completedAt: r.completedAt || null, completedBy: r.completedBy || null, reopenedAt: r.reopenedAt || null, reopenReason: r.reopenReason || null };
}

const show = (x: string | number | null | undefined): string => {
  if (x === null || x === undefined || String(x).trim() === "") return "(none)";
  return String(x).slice(0, 120);
};

/** _snap_change: the audit words of what changed between two snapshots of the set-up row. */
export function snapChange(before: Partial<SetupSnap>, after: Partial<SetupSnap>): string {
  const parts: string[] = [];
  for (const c of SETUP_SNAP_COLS) {
    const b = before[c] ?? null;
    const a = after[c] ?? null;
    if (b !== a) parts.push(`${c}: ${show(b)} -> ${show(a)}`);
  }
  return parts.length ? parts.join("; ") : "no field changed";
}

export interface SetupPlan {
  id: number;
  businessGroup: string;
  company: string;
  fy: number;
  status: string;
  version: number;
}
export interface SetupWritePlan {
  message: string;
  set: Partial<SetupSnap>;
  audit: { kind: "csf_setup_confirm" | "csf_setup_reopen"; text: string };
}
export type SetupOutcome = { refused: string } | { write: SetupWritePlan };

export interface ConfirmFacts {
  planAmendable: boolean;
  /** coordinator, or a super admin acting on the KPI fields item. */
  canConfirm: boolean;
  stage: SetupStage;
  alreadyCompleted: boolean;
  /** plan_check's count and lines for the plan (only read once the earlier refusals pass). */
  check: () => { count: number; lines: number };
  userId: number;
  nowUtc: string;
  before: Partial<SetupSnap>;
}

/** confirm_setup: refusals in the source's order, else the write. */
export function confirmSetup(plan: SetupPlan, f: ConfirmFacts): SetupOutcome {
  if (!planInUse(plan.status, f.planAmendable)) return { refused: "This is not the plan the unit works to." };
  if (f.alreadyCompleted) return { refused: "Set-up is already completed." };
  if (!f.canConfirm) return { refused: "Only this unit's coordinator can confirm set-up." };
  if (f.stage === "signing") return { refused: "Set-up has not opened for this unit yet." };
  if (f.stage !== "setup") return { refused: "Set-up is closed for this unit." };
  const chk = f.check();
  if (chk.count) return { refused: `${chk.lines} to fix before you can confirm.` };
  const set: Partial<SetupSnap> = {
    completed_at: f.nowUtc, completed_by: f.userId, completed_plan_id: plan.id, completed_plan_version: plan.version,
    reopened_at: null, reopened_by: null, reopen_reason: null,
  };
  const after: Partial<SetupSnap> = { ...f.before, ...set };
  return { write: { message: "Set-up completed.", set, audit: { kind: "csf_setup_confirm", text: `Set-up completed on the ${plan.status} plan v${plan.version}; ${snapChange(f.before, after)}` } } };
}

export interface ReopenFacts {
  planAmendable: boolean;
  /** is_super or (admin_can_item(u, "csf.plan") and the scope sees the unit). */
  allowed: boolean;
  completed: boolean;
  userId: number;
  nowUtc: string;
  before: Partial<SetupSnap>;
}

/** reopen_setup: refusals in the source's order, else the write. */
export function reopenSetup(plan: SetupPlan, reasonIn: string | null, f: ReopenFacts): SetupOutcome {
  const reason = (reasonIn || "").trim();
  if (!reason) return { refused: "Give a reason." };
  if ([...reason].length > REOPEN_REASON_MAX) return { refused: `The reason is over ${REOPEN_REASON_MAX} characters.` };
  if (!f.allowed) return { refused: "Only the super admin or a CSF plan admin can do that." };
  if (!planInUse(plan.status, f.planAmendable)) return { refused: "This is not the plan the unit works to." };
  if (!f.completed) return { refused: "Set-up is not completed." };
  const set: Partial<SetupSnap> = {
    completed_at: null, completed_by: null, completed_plan_id: null, completed_plan_version: null,
    reopened_at: f.nowUtc, reopened_by: f.userId, reopen_reason: reason,
  };
  const after: Partial<SetupSnap> = { ...f.before, ...set };
  return { write: { message: "Set-up reopened.", set, audit: { kind: "csf_setup_reopen", text: `Set-up reopened; ${snapChange(f.before, after)}` } } };
}
