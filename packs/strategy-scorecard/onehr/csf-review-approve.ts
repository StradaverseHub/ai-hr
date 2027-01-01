// OneHR CSF port, C4b piece 6: the two approvals of a unit's month. Source: OneHR @ rev-a, source_module_review 1249-1570 (approve_month, REPORT_BOXES, _report_view, _section_empty,
// report_empty_sections, approve_report, _report_box_save).
// Rules kept from S: step one approves the FIGURES (every KPI that is in becomes approved; a KPI that is not in is named, and refused unless the BU CEO ticked "approve with these shown as not
// in"; the unit-month row is written only from in_review, so a second approval is refused); step two approves the REPORT: only the unit's BU CEO seat (the coordinator is refused), only once the
// figures are approved and the report is not, and not while a required section is empty; the report's boxes are saved by the BU CEO or the unit's coordinator, each box under its own word ceiling
// (refused, never trimmed). The approved text is written only over a row with no approved text, so a second approval is refused.
// Seams (each logged the same way in the oracle): ensure_in_review / sync_plan_month / month_state / ensure_report_open (ported earlier), load_lines (3b), the KPI refresh after an exclusion
// (CK.refresh_after_exclusion), signoff_kind, log_activity, can_act and the scope's coordinates, is_admin, the report's sections and one-pager build (source_module_final / source_module_onepager), the
// snapshot store, the part writers (save_part, edit_problems), mark_ready_for_signoff and queue_copies (the email pieces), audit_step, proper_name. Mail is piece 7.
import { Refuse, words } from "./csf-checkin-pure";
import type { Row } from "./csf-checkin-view";
import { PyError, rowKey, truthy } from "./csf-py";
import { pySplit, pyStrip } from "./csf-pytext";
import { csfPlanNdWhy } from "./csf-periods";
import { pyJsonDumps, storyText } from "./csf-review-digest";
import { kpiRef, whenText, withMissingNamed, type ReviewRv } from "./csf-review-layout";
import { needReportOpen, needState, ownerDisplay, type StatePlatform } from "./csf-review-state";
import { syncPeriodStatus, type ThreadStore } from "./csf-review-thread";

export interface ReportBoxSpec { label: string; part: string; words: number | null; most: number | null; longest: number | null }
export const REPORT_BOXES: Readonly<Record<string, ReportBoxSpec>> = {
  summary: { label: "Executive summary", part: "summary", words: 300, most: null, longest: null },
  key_highlight: { label: "Key highlight", part: "key_highlight", words: 40, most: null, longest: 40 },
  why_it_matters: { label: "Why it matters", part: "why_it_matters", words: 40, most: null, longest: 40 },
  new_solution: { label: "New solution", part: "fix", words: 60, most: null, longest: null },
  lesson: { label: "Lesson", part: "lesson", words: 120, most: 1, longest: 120 },
  big_idea: { label: "Big idea", part: "big_idea", words: 150, most: 1, longest: 150 },
  milestones: { label: "Big idea milestones", part: "milestones", words: null, most: 5, longest: 30 },
  asks: { label: "Asks of EXCO", part: "asks", words: null, most: 8, longest: null },
  watch: { label: "Next month, we watch", part: "watch", words: null, most: 8, longest: null },
};

/** The statements S runs on its connection (datetime('now') is UTC, as the database stores it). */
export interface ApproveStore extends Pick<ThreadStore, "currentPlanIds" | "approvedCount" | "approvePeriod"> {
  /** SELECT * FROM csf_digests WHERE plan_id=? AND month=? */
  digestRow(planId: unknown, month: number): Row | null;
  /** INSERT INTO csf_plan_months(plan_id, fy, month, status, in_review_at, approved_by, approved_at, missing_kpis) VALUES (?,?,?, 'approved', datetime('now'), ?, datetime('now'), ?)
   * ON CONFLICT(plan_id, month) DO UPDATE SET status='approved', approved_by=excluded.approved_by, approved_at=excluded.approved_at, missing_kpis=excluded.missing_kpis
   * WHERE csf_plan_months.status='in_review': the row count */
  approveUnitMonth(planId: unknown, fy: unknown, month: number, userId: unknown, missing: string | null): number;
  /** UPDATE csf_months SET actual=NULL, ytd=NULL, rag=NULL, score=NULL WHERE month=? AND status='submitted' AND kpi_id IN (...) */
  clearNotDueFigures(month: number, kpiIds: readonly unknown[]): void;
  /** UPDATE csf_months SET status='approved', approved_by=?, approved_at=datetime('now') WHERE month=? AND status='submitted'
   * AND kpi_id IN (SELECT id FROM csf_kpis_live WHERE plan_id=? AND parent_kpi_id IS NULL) */
  approveSubmittedMonths(month: number, userId: unknown, planId: unknown): void;
  /** SELECT missing_kpis FROM csf_plan_months WHERE plan_id=? AND month=? */
  missingKpisOf(planId: unknown, month: number): Row | null;
  /** INSERT INTO csf_digests(plan_id, month, source, approved_text, approved_by, approved_at, report_approved_at, report_approved_by) VALUES (?,?, 'manual', ?, ?, datetime('now'), datetime('now'), ?)
   * ON CONFLICT(plan_id, month) DO UPDATE SET approved_text=excluded.approved_text, approved_by=excluded.approved_by, approved_at=excluded.approved_at,
   * report_approved_at=excluded.report_approved_at, report_approved_by=excluded.report_approved_by WHERE csf_digests.approved_text IS NULL: the row count */
  approveReportRow(planId: unknown, month: number, story: string, userId: unknown): number;
  /** UPDATE csf_digests SET report_approved_json=COALESCE(report_edited_json, report_json) WHERE plan_id=? AND month=? */
  copyReportApproved(planId: unknown, month: number): void;
  /** SELECT datetime('now') */
  nowText(): string;
  /** UPDATE csf_digests SET box_edits_json=? WHERE plan_id=? AND month=? AND approved_text IS NULL */
  saveBoxEdits(json: string, planId: unknown, month: number): void;
}

export type ApprovePlatform = Pick<StatePlatform, "properName" | "isAdmin">;

export interface ApproveDeps {
  platform: ApprovePlatform;
  /** ensure_in_review(db, plan, month, iso): the month's state after the sync and commit */
  ensureInReview(plan: Row, month: number, iso: string): string;
  /** CK.sync_plan_month(db, plan_id, month, iso) */
  syncPlanMonth(planId: unknown, month: number, iso: string): void;
  /** month_state(db, plan, month, iso)[0] */
  monthState(plan: Row, month: number, iso: string): string;
  /** load_lines(db, plan, month, iso, state) */
  loadLines(plan: Row, month: number, iso: string, state: string): ReviewRv & Row;
  /** CK.refresh_after_exclusion(db, plan_id, numbers, month) */
  refreshAfterExclusion(planId: unknown, numbers: readonly unknown[], month: number): void;
  /** C.signoff_kind(db, business_group, company): 'single' | 'units' | ... */
  signoffKind(bg: unknown, company: unknown): string;
  /** C.log_activity(db, plan_id, fy, month, action, role, user_id) */
  logActivity(planId: unknown, fy: unknown, month: number, action: string, role: string, userId: unknown): void;
  /** ensure_report_open(db, plan, month, iso) */
  ensureReportOpen(plan: Row, month: number, iso: string): string;
  /** can_act(db, u, scope, plan) */
  canAct(u: Row | null, scope: unknown, plan: Row): boolean;
  /** scope.coordinates(bg, company) */
  coordinates(scope: unknown, bg: unknown, company: unknown): boolean;
  /** source_module_onepager.PROBLEMS_KEY */
  problemsKey: string;
  /** source_module_final.sections_of(dg, "approved") */
  sectionsOf(dg: Row | null, which: string): Row;
  /** source_module_onepager.set_proper(A.proper_name) */
  setProper(): void;
  /** source_module_onepager.build(db, plan, month, rv, problems) */
  opBuild(plan: Row, month: number, rv: Row, problems: unknown): Row;
  /** source_module_final.store_snapshot(db, plan_id, month, data) */
  storeSnapshot(planId: unknown, month: number, data: Row): void;
  /** mark_ready_for_signoff(db, u, plan, month): whether the BG CEO was told */
  markReadyForSignoff(u: Row, plan: Row, month: number): unknown;
  /** queue_copies(db, u, plan, month, iso): the copies queued and skipped */
  queueCopies(u: Row, plan: Row, month: number, iso: string): unknown;
  /** source_module_coord.audit_step(db, plan_id, 'month', 0, month, user_id, role, action, detail, None, outcome) */
  auditStep(planId: unknown, month: number, userId: unknown, role: string, action: string, detail: string, outcome: string): void;
  /** source_module_final.save_part(db, u, plan, month, iso, part, text, most=, longest=) */
  savePart(u: Row, plan: Row, month: number, iso: string, part: string, text: string, most: number | null, longest: number | null): unknown;
  /** source_module_onepager.edit_problems(db, u, plan, month, iso, "fix", ref=, text=) */
  editProblems(u: Row, plan: Row, month: number, iso: string, ref: string, text: string): unknown;
}

/** A Refuse that carries what S hangs on it: the numbers of the KPIs not in, or the boxes still empty. */
export class RefuseNamed extends Refuse {
  missing?: unknown[];
  empty?: string[];
}

const FORM_YES: readonly unknown[] = ["1", "on", "true", "yes"];

/** approve_month: STEP ONE. Returns [the missing lines, whether the calendar's month moved]. `report` (when given) gets "kind". inTxn: the caller holds the transaction (the BU CEO's Lock <Month>). */
export function approveMonth(store: ApproveStore, deps: ApproveDeps, u: Row, plan: Row, month: number, form: Row, iso: string, report: Row | null = null, inTxn = false): [Row[], boolean] {
  let state: string;
  if (inTxn) {
    deps.syncPlanMonth(plan.id, month, iso);
    state = deps.monthState(plan, month, iso);
  } else {
    state = deps.ensureInReview(plan, month, iso);
  }
  needState(state, "approving");
  const rv = deps.loadLines(plan, month, iso, state);
  const missing = rv.missing as Row[];
  const withMissing = FORM_YES.includes(form.with_missing);
  if (missing.length > 0 && !withMissing) {
    const list = missing.map((ln) => {
      const ref = kpiRef(ln);
      const who = rowKey(ln, "state") === "sent_back" ? "sent back" : "still with " + concatStr(rowKey(ln, "with_whom"));
      return `${ref} (${who})`;
    }).join("; ");
    const e = new RefuseNamed(`Not approved: ${list} ${missing.length === 1 ? "is" : "are"} not in. Wait for ${missing.length === 1 ? "it" : "them"}, or tick "Approve with these shown as not in".`);
    e.missing = missing.map((ln) => ln.number);
    throw e;
  }
  const missingCsv = missing.map((ln) => ln.number as string).join(",");
  if (!store.approveUnitMonth(plan.id, plan.fy, month, u.id, missingCsv !== "" ? missingCsv : null)) throw new Refuse("This month was approved a moment ago.");
  const lines = (rv.lines ?? []) as Row[];
  const pndIds = lines.filter((ln) => truthy(ln.not_due) && !truthy(ln.target_follow) && truthy(csfPlanNdWhy(ln.plan_nd ?? null, month))).map((ln) => ln.id);
  if (pndIds.length > 0) store.clearNotDueFigures(month, pndIds);
  store.approveSubmittedMonths(month, u.id, plan.id);
  deps.refreshAfterExclusion(plan.id, missing.map((ln) => ln.number), month);
  const moved = syncPeriodStatus(store, plan.fy, month);
  deps.logActivity(plan.id, plan.fy, month, "approved", deps.signoffKind(plan.business_group, plan.company) === "single" ? "bg_ceo" : "bu_ceo", u.id);
  if (report !== null) report.kind = deps.signoffKind(plan.business_group, plan.company);
  return [missing, moved];
}

function concatStr(v: unknown): string {
  if (typeof v !== "string") throw new PyError("TypeError", "can only concatenate str");
  return v;
}

/** _report_view: [digest row, the report's sections as the page shows them, the month's lines, the one-pager build with the problem list]. */
export function reportView(store: ApproveStore, deps: ApproveDeps, plan: Row, month: number, iso: string): [Row | null, Row, Row & ReviewRv, Row] {
  const dg = store.digestRow(plan.id, month);
  const sec = deps.sectionsOf(dg, "approved");
  const rv = deps.loadLines(plan, month, iso, "approved");
  deps.setProper();
  if (!Object.hasOwn(sec, deps.problemsKey)) throw new PyError("KeyError", deps.problemsKey);
  const data = deps.opBuild(plan, month, rv, sec[deps.problemsKey]);
  return [dg, sec, rv, data];
}

/** _section_empty: a text or a list of items (a dict's "text", else the item as text) with nothing but spaces. */
export function sectionEmpty(v: unknown): boolean {
  if (typeof v === "string") return pyStrip(v) === "";
  const items = truthy(v) ? (v as unknown[]) : [];
  return !items.some((it) => {
    let t: unknown;
    if (it !== null && typeof it === "object" && !Array.isArray(it)) {
      t = (it as Row).text ?? null;
      if (typeof t !== "string") throw new PyError("AttributeError", "strip");
    } else {
      t = truthy(it) ? String(it) : "";
    }
    return pyStrip(t as string) !== "";
  });
}

export interface EmptySection { box: string; ref: string; label: string }

/** report_empty_sections: the required sections of the report that are still empty, in page order. Read-only. */
export function reportEmptySections(store: ApproveStore, deps: ApproveDeps, plan: Row, month: number, iso: string): EmptySection[] {
  const [dg, sec, , data] = reportView(store, deps, plan, month, iso);
  const out: EmptySection[] = [];
  if (pyStrip(storyText(dg)) === "") out.push({ box: "summary", ref: "", label: REPORT_BOXES.summary!.label });
  if (sectionEmpty(sec.key_highlight)) out.push({ box: "key_highlight", ref: "", label: REPORT_BOXES.key_highlight!.label });
  if (sectionEmpty(sec.why_it_matters)) out.push({ box: "why_it_matters", ref: "", label: REPORT_BOXES.why_it_matters!.label });
  if (!Object.hasOwn(data, "problems")) throw new PyError("KeyError", "problems");
  const problems = (data.problems as Row).shown as Row[];
  for (const p of problems) {
    if (pyStrip(truthy(p.fix) ? (p.fix as string) : "") === "") out.push({ box: "new_solution", ref: p.ref as string, label: `New solution for ${String(p.pid)}` });
  }
  if (sectionEmpty(sec.lesson)) out.push({ box: "lesson", ref: "", label: REPORT_BOXES.lesson!.label });
  return out;
}

/** approve_report: STEP TWO. Returns the words for the audit row. `report` gets "kind", "ready" (units) and "copies". */
export function approveReport(store: ApproveStore, deps: ApproveDeps, u: Row, plan: Row, month: number, iso: string, scope: unknown, report: Row | null = null): string {
  const state = deps.ensureReportOpen(plan, month, iso);
  needReportOpen(state, "approving the report");
  if (!deps.canAct(u, scope, plan)) throw new Refuse("Only the BU CEO of this unit approves the report.");
  const empty = reportEmptySections(store, deps, plan, month, iso);
  if (empty.length > 0) {
    const e = new RefuseNamed(`Not approved: ${empty[0]!.label} is empty. Fill it in, then approve the report.`);
    e.empty = empty.map((x) => x.box + (x.ref ? ":" + x.ref : ""));
    throw e;
  }
  const [dg, , rv, data] = reportView(store, deps, plan, month, iso);
  const stored = store.missingKpisOf(plan.id, month);
  const nums = new Set(((stored !== null && truthy(stored.missing_kpis) ? (stored.missing_kpis as string) : "")).split(",").filter((x) => x !== ""));
  const story = withMissingNamed(storyText(dg), (rv.missing as Row[]).filter((ln) => nums.has(ln.number as string)));
  if (!store.approveReportRow(plan.id, month, story, u.id)) throw new Refuse("The report was approved a moment ago.");
  store.copyReportApproved(plan.id, month);
  deps.storeSnapshot(plan.id, month, data);
  const kind = deps.signoffKind(plan.business_group, plan.company);
  let copies: unknown;
  if (kind === "units") {
    copies = { queued: 0, skipped: 0 };
    const ready = deps.markReadyForSignoff(u, plan, month);
    if (report !== null) report.ready = ready;
  } else {
    copies = deps.queueCopies(u, plan, month, iso);
  }
  if (report !== null) {
    report.copies = copies;
    report.kind = kind;
  }
  deps.auditStep(plan.id, month, u.id, "bu_ceo", "report_approve", "", "approved");
  return "approved the report";
}

/** _report_box_save: save ONE box of the report; returns the JSON the page shows. */
export function reportBoxSave(store: ApproveStore, deps: ApproveDeps, u: Row | null, plan: Row, month: number, iso: string, scope: unknown, box: string, textIn: unknown, ref = ""): Row {
  let role: string;
  if (deps.canAct(u, scope, plan)) role = "bu_ceo";
  else if (u !== null && !deps.platform.isAdmin(u) && deps.coordinates(scope, plan.business_group, plan.company)) role = "coordinator";
  else throw new Refuse("Only the BU CEO or this unit's coordinator writes the report.");
  const spec = Object.hasOwn(REPORT_BOXES, box) ? REPORT_BOXES[box]! : null;
  if (spec === null) throw new Refuse("That box is not on the report.");
  const user = u as Row;
  const state = deps.ensureReportOpen(plan, month, iso);
  needReportOpen(state, `the ${spec.label.toLowerCase()}`);
  let text = pyStrip(truthy(textIn) ? (textIn as string) : "");
  if (spec.words !== null && words(text) > spec.words) throw new Refuse(`${spec.label} runs to ${words(text)} words; the most is ${spec.words}. Shorten it.`);
  let said: unknown;
  if (spec.part === "fix") {
    if (!ref) throw new Refuse("Say which problem the new solution is for.");
    text = pySplit(text).join(" ");
    said = deps.editProblems(user, plan, month, iso, ref, text);
  } else {
    if (box === "summary" && !text) throw new Refuse("The executive summary cannot be empty.");
    said = deps.savePart(user, plan, month, iso, spec.part, text, spec.most, spec.longest);
  }
  const at = store.nowText();
  const dg = store.digestRow(plan.id, month);
  let edits: Row = {};
  try {
    if (dg !== null && truthy(dg.box_edits_json)) {
      const parsed: unknown = JSON.parse(dg.box_edits_json as string);
      edits = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Row) : {};
    }
  } catch {
    edits = {};
  }
  const key = box + (ref ? ":" + ref : "");
  edits[key] = { uid: user.id, role, at };
  store.saveBoxEdits(pyJsonDumps(edits), plan.id, month);
  deps.auditStep(plan.id, month, user.id, role, "report_box", key, "saved");
  const left = reportEmptySections(store, deps, plan, month, iso);
  return {
    ok: true,
    saved: { box, ref, label: spec.label, text },
    who: ownerDisplay(deps.platform, user.full_name, role === "bu_ceo" ? "BU CEO" : "Coordinator"),
    role,
    at: whenText(at),
    next: left.length > 0 ? left[0] : null,
    said,
  };
}
