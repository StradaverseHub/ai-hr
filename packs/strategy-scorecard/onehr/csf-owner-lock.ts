// OneHR CSF port, slice C1b: the plan-edit access table, the KPI owner lock and the month lock.
// Source: OneHR @ rev-a, source_module_plan_edit (plan_edit_can 417, kpi_owner_locked 472, kpi_owner_admin 478,
// kpi_owner_change_gate 484, csf_month_locked 589, csf_month_editable 616, _stage 160). Pure: every database read is a precomputed fact
// the caller passes in (the stage, whether the person coordinates the unit, owns the line, acts as an admin), so the table is one function.
import { PyDate } from "./csf-py";
import { csfFyMonthEnd } from "./csf-periods";
import { TARGET_FIELDS, targetMayChange, type SignedStamp } from "./csf-target-signed";

export const WHATS = ["csf_fields", "kpi_fields", "kpi_target", "kpi_months", "kpi_add", "kpi_remove", "ap_fields", "ap_months", "ap_add", "ap_move", "ap_remove"] as const;
export type PlanEditWhat = (typeof WHATS)[number];
export const ADMIN_ITEM_OF: Readonly<Record<PlanEditWhat, "csf.plan_kpi" | "csf.plan_ap">> = {
  csf_fields: "csf.plan_kpi", kpi_fields: "csf.plan_kpi", kpi_target: "csf.plan_kpi", kpi_months: "csf.plan_kpi", kpi_add: "csf.plan_kpi", kpi_remove: "csf.plan_kpi",
  ap_fields: "csf.plan_ap", ap_months: "csf.plan_ap", ap_add: "csf.plan_ap", ap_move: "csf.plan_ap", ap_remove: "csf.plan_ap",
};
/** What a role may do on a plan's lines in each stage; the super admin may do everything. What is in no set is the super admin's alone:
 *  the CSF's own fields, adding or removing a KPI, and removing an action plan. `ap_move` takes an action plan off one KPI to put it on
 *  another: a move needs it on the KPI it leaves and `ap_add` on the KPI it joins. */
const LINE_RIGHTS: ReadonlySet<string> = new Set<PlanEditWhat>(["kpi_fields", "kpi_target", "kpi_months", "ap_fields", "ap_months", "ap_add", "ap_move"]);
export const ROLE_RIGHTS: Readonly<Record<"coordinator" | "kpi_owner", Readonly<Partial<Record<SetupStage, ReadonlySet<string>>>>>> = {
  coordinator: { setup: LINE_RIGHTS, checkin: LINE_RIGHTS },
  kpi_owner: { setup: LINE_RIGHTS },
};
/** FINAL: in set-up a KPI's primary owner may set that KPI's co-owners. */
export const SETUP_OWNER_SETS_COOWNERS = true;
/** FINAL: after launch the coordinator may change an action plan's weight. */
export const CHECKIN_COORD_AP_WEIGHT = true;
/** Fields a KPI's primary owner never edits. */
export const KPI_OWNER_NO_FIELDS: ReadonlySet<string> = new Set(["weight", "owner", "is_gate", "contributors"]);
/** Fields no user edits, the coordinator included. */
export const KPI_USER_NO_FIELDS: ReadonlySet<string> = new Set(["is_gate", "contributors"]);
export const KPI_OWNER_REASONS: ReadonlyArray<readonly [string, string]> = [["left", "Holder resigned / left"], ["other", "Other valid reason"]];
export const KPI_OWNER_REASON_TEXT: Readonly<Record<string, string>> = { left: "The person holding it has resigned or left", other: "Set out in the note" };
export const KPI_OWNER_NOTE_MAX = 400;
export const KPI_OWNER_LOCKED_NOTE = "After set-up, only Group CSF admin changes the KPI owner, with a reason (for example, the holder has left).";
export const KPI_OWNER_ADMIN_NOTE = "After set-up, a KPI owner changes only for a valid reason: Confirm asks why.";
export const KPI_OWNER_KEEP_LABEL = "Keep the previous owner as a co-owner";
export const KPI_OWNER_COOWNER_FULL = (n: number): string => `This KPI already has ${n} co-owners: remove one first, or untick Keep the previous owner as a co-owner.`;
export const LOGGED_OWNER_FIELDS: readonly string[] = ["target", "unit", "ytd_basis"];

export type SetupStage = "signing" | "setup" | "checkin";

/** THE stage decision (_stage). Dates are YYYY-MM-DD text (MYT); the comparison is the source's string comparison. */
export function csfStage(closeOn: string | null | undefined, openOn: string | null | undefined, running: boolean, today: string): SetupStage {
  const cut = (x: string | null | undefined): string => (x || "").trim().slice(0, 10); // str(x or "").strip()[:10]
  const close = cut(closeOn);
  const open = cut(openOn);
  const over = close ? today > close : running;
  if (over) return "checkin";
  if (open && open <= today) return "setup";
  return running ? "checkin" : "signing";
}

/** plan_in_use: a frozen plan only while it is the amendable version; a draft or signed plan always. */
export function planInUse(status: string, amendable: boolean): boolean {
  return status === "frozen" ? amendable : status === "draft" || status === "signed";
}

export interface PlanEditFacts {
  /** A person is signed in (plan_edit_can returns False without one). */
  signedIn: boolean;
  planInUse: boolean;
  /** _admin_acts for ADMIN_ITEM_OF[what]: super or the admin item ticked, AND the person's CSF scope sees the plan's unit. */
  adminActs: boolean;
  isSuper: boolean;
  /** users.role == "admin" (kpi_owner_admin's own test). */
  isAdminRole: boolean;
  /** setup_stage of the plan's unit. */
  phase: SetupStage;
  /** _is_coordinator: holds the coord role AND coordinates this plan's unit. */
  isCoordinator: boolean;
  /** _owns: the line's owner is this person AND they hold the owner role. */
  owns: boolean;
  /** For a kpi_fields owner change: the KPI row, null when there is none. */
  kpi: { ownerUserId: number | null } | null;
  /** The plan's status, and csf_kpis.target_signed of the KPI (null when it has no stamp, or the line isn't a KPI). */
  planStatus: string;
  targetSigned: SignedStamp;
}

/** kpi_owner_locked: a held KPI owner is under the after-set-up lock in the check-in stage only. */
export function kpiOwnerLocked(kpi: { ownerUserId: number | null } | null, phase: SetupStage): boolean {
  return kpi !== null && kpi.ownerUserId !== null && phase === "checkin";
}

/** kpi_owner_admin: an admin account (users.role == admin) acting on csf.plan_kpi for a unit in its CSF scope. */
export function kpiOwnerAdmin(isAdminRole: boolean, adminActsPlanKpi: boolean): boolean {
  return isAdminRole && adminActsPlanKpi;
}

/** plan_edit_can: THE access table. No tick is read, so a stored CSF roles-tab row never grants more than this. */
export function planEditCan(what: string, field: string | null, f: PlanEditFacts): boolean {
  if (!(WHATS as readonly string[]).includes(what) || !f.signedIn) return false;
  if (!f.planInUse) return false;
  const sup = f.adminActs && f.isSuper;
  if (what === "kpi_fields" && field === "owner" && kpiOwnerLocked(f.kpi, f.phase)) return kpiOwnerAdmin(f.isAdminRole, f.adminActs);
  if (sup) return true;
  const phase = f.phase;
  if (phase === "signing") return false;
  // a signed target, its unit and its year reading: the super admin alone; one blank when signed: the coordinator until set-up ends
  if ((what === "kpi_target" || (what === "kpi_fields" && field !== null && TARGET_FIELDS.has(field))) && !targetMayChange(f)) return false;
  if ((what === "kpi_fields" || what === "ap_fields") && field !== null) {
    if (what === "kpi_fields" && KPI_USER_NO_FIELDS.has(field)) return false;
    if (what === "kpi_fields" && field === "weight" && phase !== "setup") return false;
    if (what === "ap_fields" && field === "weight" && phase !== "setup" && !CHECKIN_COORD_AP_WEIGHT) return false;
  }
  if (!ROLE_RIGHTS[f.isCoordinator ? "coordinator" : "kpi_owner"][phase]?.has(what)) return false;
  if (f.isCoordinator) return true;
  if (!f.owns) return false;
  if (what === "kpi_fields" && field !== null && KPI_OWNER_NO_FIELDS.has(field)) return false;
  return true;
}

export type OwnerGateResult = { refused: string } | { reason: string } | null;
export type FormLike = Readonly<Record<string, string | null | undefined>>;

/** kpi_owner_change_gate: null when the lock does not apply, else a refusal, else the words for the Changes row and the audit.
 *  `storedTextRefusal` is the stored-text screen (OneHR A.ai_draft.stored_text_refusal), injected. */
export function kpiOwnerChangeGate(
  a: { kpi: { ownerUserId: number | null } | null; newOwnerId: number | null; phase: SetupStage; ownerAdmin: boolean; form: FormLike },
  storedTextRefusal: (note: string) => unknown,
): OwnerGateResult {
  if (a.kpi === null || a.newOwnerId === a.kpi.ownerUserId || !kpiOwnerLocked(a.kpi, a.phase)) return null;
  if (!a.ownerAdmin) return { refused: KPI_OWNER_LOCKED_NOTE };
  const py = (k: string): string => (a.form[k] || "").trim();
  const code = py("owner_reason");
  if (!Object.prototype.hasOwnProperty.call(a.form, "owner_reason")) {
    return { refused: "After set-up a KPI owner changes in the plan drawer, which asks why. Open the KPI there." };
  }
  const words = KPI_OWNER_REASONS.find(([c]) => c === code);
  if (!words) return { refused: `Pick why the KPI owner changes: ${KPI_OWNER_REASONS.map(([, w]) => w).join(" or ")}.` };
  const note = py("reason");
  if (!note) return { refused: "Add a note on why the KPI owner changes." };
  const n = [...note].length;
  if (n > KPI_OWNER_NOTE_MAX) return { refused: `The note is ${n} characters: keep it to ${KPI_OWNER_NOTE_MAX}.` };
  if (storedTextRefusal(note)) return { refused: "The note can't be saved as written: say it plainly." };
  return { reason: `${words[1]}: ${note}` };
}

export const NOTE_APPROVED = "Approved by the BU CEO: can't be changed";
export const NOTE_PAST = "Past month: can't be changed";
export const NOTE_FILLED = "Result entered: can't be changed";
export const NOTE_OUTSIDE_KPI = "Not a due month for this KPI";
export const NOTE_OUTSIDE_AP = "Outside the action plan's start and end";
export const NOTE_SIGNING = "Set-up has not opened yet";

/** csf_month_locked: the BU CEO approved this month for the unit; read only for everyone, admins included. */
export function csfMonthLocked(approvedMonths: ReadonlySet<number>, month: number): boolean {
  return approvedMonths.has(month);
}

/** csf_month_editable: (ok, note) for one month's target of one line. `superActs` is is_super AND _admin_acts for the line's months item. */
export function csfMonthEditable(a: { approved: ReadonlySet<number>; superActs: boolean; phase: SetupStage; hasResult: boolean; fy: number; month: number; today: PyDate }): [boolean, string] {
  if (csfMonthLocked(a.approved, a.month)) return [false, NOTE_APPROVED];
  if (a.superActs) return [true, ""];
  if (a.phase === "signing") return [false, NOTE_SIGNING];
  if (a.phase === "setup") return a.hasResult ? [false, NOTE_FILLED] : [true, ""];
  if (csfFyMonthEnd(a.fy, a.month).key() < a.today.withDay(1).key()) return [false, NOTE_PAST];
  if (a.hasResult) return [false, NOTE_FILLED];
  return [true, ""];
}
