// OneHR CSF port, C4c piece 10c: the coordinator's load layer (cluster A of source_module_coord) and source_module.csf_not_due_pop.
// Source: OneHR @ rev-a, source_module_coord: FILTER_KEYS 55, tab_arg 58, coord_plan 76, coordinated_plans 84, has_coordinator 95, load_drafts 107, _unit_scope 161,
// load_table 168, load_owner_table 190, owner_send_gaps 229, _threads 235, reply_to_ceo 247, _owner_titles 261, _rows 389; source_module csf_not_due_pop 2115.
// (_now_sql, _set_state, _final_row, _set_source and _find were ported with 10d, _csf with 10b, file_letters and the draft overlay with 10a: this file calls them.)
// Rules kept from S: a table load is a GET and writes nothing; the unit's table is the check-in's own loader (loadWork with the coordinator's scope) so a card is worked out the same for
// the coordinator and the owner; `_rows` builds one dict per item and works every flag out from the owner's own functions; a sub-measure is locked with its parent KPI; a KPI not due this
// month (or whose target is to follow) takes a remark only. reply_to_ceo is the shared comment writer's caller: it refuses when the BU CEO has said nothing on the KPI.
// Parity oracle: scripts/onehr-parity/csf/csf_c4c10c.py.
// SEAMS (`LoadDeps`, scripted identically in the oracle and the test): A.proper_name, the review module's month_state / owner_names / load_comments / label_comment / _kpi_of_plan /
// add_comment, C.log_activity, source_module_health.tracker_edit_parts, source_module_evread.attach_marks, and 10b's row_view / plan_layout. The check-in's functions, clusters B and I and the
// SQL are real. Every read is one store call with its SQL beside it.
import type { CsfScope } from "./csf-access";
import { CsfScope as Scope } from "./csf-access";
import { MONTH_NAMES, Refuse, apField, kpiNeeds, apNeeds, indNeeds, isCarry, kpiRemarkRequired, missingField, needFields } from "./csf-checkin-pure";
import { type Row, csfNotDuePicks, csfTargetFollowPicks } from "./csf-checkin-view";
import { type CheckinWorkStore, type User, type WorkDeps, buildItems, hasWork, loadWork } from "./csf-checkin-work";
import { type CoordStore, kpiDue, notDueWords, unitCoordinators } from "./csf-coord-admin";
import { colOf } from "./csf-coord-save";
import { type DraftRow, type Files, FIGURE_FIELDS, bucket, doneAndGap, draftAlt, draftValues, figureSame, fileLetters, fromView, fromWords, hasValue, isDraftRow, needs, overlay, srcMap } from "./csf-coord-draft";
import { pageLabel } from "./csf-coord-page";
import { FREQ_WORD, csfFyMonthEnd, csfKpiDue, csfNextDueMonth, csfPlanNdWhy } from "./csf-periods";
import { type Dict, isDict, pyStr, rowKey, truthy } from "./csf-py";
import { kpiOwnerRole } from "./csf-owner-role";
import { pySplit } from "./csf-pytext";
import { TARGET_FOLLOW_TITLE, TARGET_FOLLOW_WORDS, csfKpiTargetFollow } from "./csf-score";
import type { OtherPlatform } from "./csf-review-other";

const nul = (x: unknown): unknown => (x === undefined ? null : x);
const ix = (d: unknown, k: string): unknown => nul(rowKey(d, k));
/** dict.get(key) on a dict (null when absent) */
const get = (d: unknown, k: string): unknown => (isDict(d) && Object.hasOwn(d, k) ? nul(d[k]) : null);
const or = (x: unknown, y: unknown): unknown => (truthy(x) ? x : y);
const joinWords = (x: unknown): string => pySplit(pyStr(or(x, ""))).join(" ");

// ---- tab_arg ----
/** FILTER_KEYS: the simple check-in has no row tabs: one list in plan order. */
export const FILTER_KEYS: readonly string[] = ["all"];

/** tab_arg: the tab a request came from, from the first of its form / query dicts that names a known one; else 'all'. */
export function tabArg(...sources: Array<Dict | null>): string {
  for (const src of sources) {
    const raw = src === null ? "" : get(src, "f");
    const v = (truthy(raw) ? pyStr(raw) : "").trim();
    if (FILTER_KEYS.includes(v)) return v;
  }
  return "all";
}

// ---- source_module.csf_not_due_pop ----
/** csf_not_due_pop: the words after the bold "Next due" in the popover a click on the "Not due this month" chip opens. */
export function csfNotDuePop(freq: unknown, month: number, monthNames: readonly string[], fy: unknown = null, planNd: unknown = null): string {
  if (csfKpiDue(freq, month) && csfPlanNdWhy(planNd, month) === "unscored") return "never: it weighs 0 on this plan";
  if (csfKpiDue(freq, month) && truthy(csfPlanNdWhy(planNd, month))) {
    const nxt = csfNextDueMonth(freq, month, planNd);
    if (!nxt) return "once a month has a target";
    if (!truthy(fy)) return `${monthNames[nxt - 1]} (the next month with a target)`;
    const d = csfFyMonthEnd(Math.trunc(Number(fy)), nxt);
    return `${monthNames[d.m - 1]} ${d.y} (the next month with a target)`;
  }
  const nxt = csfNextDueMonth(freq, month, planNd);
  const f = (truthy(freq) ? pyStr(freq) : "").trim().toLowerCase();
  const word = Object.hasOwn(FREQ_WORD, f) ? (FREQ_WORD[f] as string) : f;
  const tail = word ? ` (${word.toLowerCase()})` : "";
  if (!nxt && csfNextDueMonth(freq, month)) return "once it has a plan for the month";
  if (!nxt) return `after this plan year${tail}`;
  if (!truthy(fy)) return `${monthNames[nxt - 1]}${tail}`;
  const d = csfFyMonthEnd(Math.trunc(Number(fy)), nxt);
  return `${monthNames[d.m - 1]} ${d.y}${tail}`;
}

// ---- the store and the seams ----
export interface CoordLoadStore extends CheckinWorkStore, Pick<CoordStore, "coordinatorUserIds"> {
  /** SELECT p.* FROM csf_plans p WHERE p.id=? AND <CUR_PLAN> (RV.current_plan) */
  currentPlanRow(planId: unknown): Row | null;
  /** SELECT p.* FROM csf_plans p WHERE (<(p.business_group=? AND p.company=?) OR ...>) AND <CUR_PLAN> ORDER BY p.business_group, p.company, p.fy DESC  (args: every unit's bg, company) */
  coordinatedPlanRows(units: ReadonlyArray<readonly [string, string]>): Row[];
  /** SELECT * FROM csf_report_drafts WHERE plan_id=? AND month=?  (query order) */
  draftRows(planId: unknown, month: number): Row[];
  /** SELECT id FROM <csf_kpis | csf_actions | csf_indicators>_live WHERE plan_id=?  (query order) */
  liveIds(table: string, planId: unknown): number[];
  /** SELECT id, job_title FROM users WHERE id IN (...)  (ids sorted) */
  jobTitles(ids: readonly number[]): Row[];
  /** SELECT id, name, ext, removed_at, status FROM csf_report_files WHERE plan_id=? AND month=?  (query order) */
  reportFiles(planId: unknown, month: number): Row[];
  /** SELECT * FROM csf_report_reads WHERE plan_id=? AND month=? AND status='done' ORDER BY id DESC LIMIT 1 */
  latestRead(planId: unknown, month: number): Row | null;
  /** SELECT number, name, weight FROM csf_factors_live WHERE plan_id=? ORDER BY sort, number */
  factorRows(planId: unknown): Row[];
  /** SELECT id, number, name FROM csf_kpis_live WHERE id IN (...)  (ids sorted) */
  keyNames(ids: readonly number[]): Row[];
  /** SELECT 1 FROM csf_comments WHERE kpi_id=? AND month=? AND kind IN ('comment','sent_back') */
  hasCeoComment(kid: unknown, month: number): boolean;
}

export interface LoadDeps {
  /** the check-in's own seams: scope, display names */
  work: WorkDeps;
  /** the Refuse-class and clock */
  todayMyt: OtherPlatform["todayMyt"];
  /** A.proper_name(text) */
  properName(text: string): string;
  /** RV.month_state(db, plan, month, iso)[0] */
  monthState(plan: Row, month: number, iso: string): string;
  /** RV.owner_names(db, ids): {id: name} (read live; a missing id has no key); `ids` as given, duplicates and nulls too */
  ownerNames(ids: readonly unknown[]): Record<string, string>;
  /** RV.load_comments(db, plan_id, month): {kpi id: [comment rows]} */
  loadComments(planId: unknown, month: number): Map<unknown, Row[]>;
  /** RV.label_comment(c, viewer id, owner title, viewer is the BU CEO, coordinator ids) */
  labelComment(c: Row, uid: unknown, ownerTitle: unknown, viewerIsCeo: boolean, coords: readonly unknown[]): string;
  /** RV._kpi_of_plan(db, plan_id, kid) */
  kpiOfPlan(planId: unknown, kid: unknown): Row | null;
  /** RV.add_comment(db, u, plan, kpi, month, kind, form, iso): the new comment id */
  addComment(u: User, plan: Row, kpi: Row, month: number, kind: string, form: Dict, iso: string): number;
  /** C.log_activity(db, plan_id, fy, month, kind, role, actor_id, item_kind=, item_id=) */
  logActivity(planId: unknown, fy: unknown, month: number, kind: string, role: string, actorId: unknown, itemKind: string, itemId: unknown): void;
  /** source_module_health.tracker_edit_parts(db, raw, view, month, live=False) */
  trackerEditParts(raw: Dict, view: Dict, month: number, live: boolean): unknown;
  /** source_module_evread.attach_marks(db, rows, owner, fy) */
  attachMarks(rows: Dict[], owner: boolean, fy: unknown): void;
  /** 10b's row_view(r, month name) */
  rowView(r: Dict, mname: string): unknown;
  /** 10b's plan_layout(rows, factors, ghosts): [layout, cur] */
  planLayout(rows: Dict[], factors: Dict[], ghosts: Map<unknown, Dict>): [Dict[], unknown];
  /** CK.kpi_view(db, it, month, COORD, actual=...): the KPI's view over a drafted figure (10a's overlay seam) */
  kpiView(it: Row, month: number, actual: unknown): Dict;
}

export { Refuse };
export const draftKey = (kind: unknown, iid: unknown): string => `${pyStr(kind)}:${pyStr(iid)}`;

// ---- who coordinates what ----
/** coord_plan: the current frozen plan `pid` if it is this person's unit to coordinate, else null (a 404: nothing leaks). */
export function coordPlan(store: CoordLoadStore, scope: CsfScope, pid: unknown): Row | null {
  const plan = store.currentPlanRow(pid);
  if (plan === null || !scope.coordinates(plan.business_group as string, plan.company as string)) return null;
  return plan;
}

/** coordinated_plans: the current frozen plans of the units this person coordinates (or of `units`), newest year first, in unit order. */
export function coordinatedPlans(store: Pick<CoordLoadStore, "coordinatedPlanRows">, scope: CsfScope, units: ReadonlyArray<readonly [string, string]> | null = null): Row[] {
  const us = [...(units ?? [...scope.coord].map((k) => k.split("\u0000") as [string, string]))];
  us.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  if (us.length === 0) return [];
  return store.coordinatedPlanRows(us);
}

/** has_coordinator: whether the unit has any CSF coordinator (coordinator mode). */
export function hasCoordinator(store: CoordLoadStore, bg: unknown, company: unknown): boolean {
  return unitCoordinators(store as unknown as CoordStore, bg, company).length > 0;
}

/** load_drafts: {(kind, item_id): row} of a unit-month's table state, keyed draftKey(kind, id). ONE query. */
export function loadDrafts(store: CoordLoadStore, planId: unknown, month: number): Map<string, Row> {
  return new Map(store.draftRows(planId, month).map((r) => [draftKey(r.kind, r.item_id), r]));
}

/** _unit_scope: the scope of the whole unit's work: every KPI (sub-measures too), action plan and indicator of the plan. */
export function unitScope(store: CoordLoadStore, planId: unknown): CsfScope {
  return new Scope({ owned: store.liveIds("csf_kpis", planId), actionIds: store.liveIds("csf_actions", planId), indicatorIds: store.liveIds("csf_indicators", planId), roles: ["csf_coordinator"] });
}

/** _owner_titles: {user id: proper job title} of the people named. */
export function ownerTitles(store: CoordLoadStore, deps: Pick<LoadDeps, "properName">, ids: readonly unknown[]): Map<unknown, string> {
  const uniq = [...new Set(ids.filter((i) => truthy(i)))] as number[];
  uniq.sort((a, b) => a - b);
  if (uniq.length === 0) return new Map();
  return new Map(store.jobTitles(uniq).map((r) => [r.id, deps.properName(truthy(r.job_title) ? pyStr(r.job_title) : "")]));
}

// ---- _rows ----
/** _rows: one dict per item for the template and the send check (see the Python docstring for every field). */
export function rows(store: CoordLoadStore, deps: LoadDeps, work: { kpis: Dict[]; aps: Dict[]; inds: Dict[] }, drafts: ReadonlyMap<string, Row>, month: number, files: Files | null = null,
  letters: ReadonlyMap<unknown, string> | null = null, owner = false, readDone = false): Dict[] {
  const fl0: Files = files ?? new Map();
  const lt: ReadonlyMap<unknown, string> = letters ?? new Map();
  const ownerIds: unknown[] = [];
  for (const k of ["kpis", "aps", "inds"] as const) for (const it of work[k]) ownerIds.push(ix(it, "owner_user_id"));
  for (const d of drafts.values()) ownerIds.push(ix(d, "pushed_to"));
  const titles = ownerTitles(store, deps, ownerIds);
  const onames = deps.ownerNames(ownerIds);
  const onameOf = (id: unknown): string => (id !== null && Object.hasOwn(onames, String(id)) ? (onames[String(id)] as string) : "");
  const out: Dict[] = [];
  const kids = new Map<unknown, Dict>(work.kpis.map((k) => [k.id, k]));
  const ordered = work.kpis.filter((k) => !truthy(k.parent_kpi_id));
  const outK: Dict[] = [];
  for (const k of ordered) {
    outK.push(k);
    outK.push(...work.kpis.filter((c) => truthy(c.parent_kpi_id) && c.parent_kpi_id === k.id));
  }
  outK.push(...work.kpis.filter((c) => truthy(c.parent_kpi_id) && !kids.has(c.parent_kpi_id)));
  const OPEN = (s: unknown): boolean => s === "open" || s === "sent_back";
  for (const [kind, items] of [["kpi", outK], ["ap", work.aps], ["ind", work.inds]] as Array<[string, Dict[]]>) {
    for (const item of items) {
      let it: Dict = item;
      const dr = drafts.get(draftKey(kind, it.id)) ?? null;
      if (kind === "kpi" && kids.has(it.parent_kpi_id) && ["sent", "approved", "approved_without"].includes(kids.get(it.parent_kpi_id)!.state as string)) {
        it.state = kids.get(it.parent_kpi_id)!.state;
        it.editable = false;
      }
      const st = it.state;
      let dstate: unknown = dr !== null ? dr.state : "draft";
      if (st === "sent" || st === "approved" || st === "approved_without") dstate = "sent";
      let vals = draftValues(dr);
      const ndp = kind === "kpi" ? get(it, "plan_nd") : null;
      const tfKpi = kind === "kpi" && kpiDue(get(it, "frequency"), month) && csfKpiTargetFollow(it);
      const ndKpi = kind === "kpi" && (tfKpi || !kpiDue(get(it, "frequency"), month, ndp));
      if (ndKpi && Object.hasOwn(vals, "actual")) vals = Object.fromEntries(Object.entries(vals).filter(([c]) => c !== "actual"));
      const raw = it;
      const savedRemark = ndKpi && it.row !== null && joinWords(colOf(it.row, "explanation")).length > 0;
      if (OPEN(st) && dstate === "draft" && Object.keys(vals).length > 0 && !hasValue(kind, it) && !savedRemark) {
        it = overlay({ kpiView: (x, m, a) => deps.kpiView(x, m, a) }, kind, it, vals, month) ?? it;
      }
      const hv = hasValue(kind, it);
      const gaps = OPEN(st) ? (it.gaps as string[]) : [];
      const done = dstate === "confirmed" || dstate === "owner_done" || dstate === "sent";
      let label: unknown;
      let name: unknown;
      if (kind === "kpi") [label, name] = [it.number, it.name];
      else if (kind === "ap") [label, name] = [truthy(it.number) ? it.number : "AP", it.name];
      else [label, name] = ["Indicator", it.name];
      let check: unknown = dr !== null ? dr.check_status : null;
      const ndWords = ndKpi ? (tfKpi ? TARGET_FOLLOW_WORDS : notDueWords(get(it, "frequency"), month, ndp)) : "";
      if (check === "not_in_report" && ndWords) check = null;
      const drafted = isDraftRow(it.row);
      const alt = dstate === "draft" && !ndKpi ? draftAlt(dr) : null;
      let ai: Dict | null = null;
      let hint: Dict | null = null;
      if (dr !== null && Object.keys(vals).length > 0 && dstate !== "pushed" && (drafted || figureSame(kind, it.row, vals))) {
        ai = { src: srcMap(vals, fl0), main: null };
        if (truthy(dr.file_id)) {
          const fl = fl0.get(dr.file_id) ?? { name: "", ext: null };
          ai.main = { label: pageLabel(fl.ext, dr.page), quote: or(dr.quote, ""), file: fl.name };
        }
      } else if (dr !== null && Object.keys(vals).length > 0 && dstate !== "pushed" && hv && truthy(dr.file_id) && !drafted) {
        const fl = fl0.get(dr.file_id) ?? { name: "", ext: null };
        const fields = FIGURE_FIELDS[kind] as readonly string[];
        const c = fields.find((f) => get(vals, f) !== null);
        const fig = c === undefined ? null : vals[c];
        if (fig !== null && fig !== undefined) hint = { value: fig, label: pageLabel(fl.ext, dr.page), quote: or(dr.quote, ""), file: fl.name };
      }
      const clash = hint !== null && dstate === "draft" && OPEN(st) && truthy(it.editable) && !truthy(alt) && !owner;
      let altView: Dict | null = null;
      if (truthy(alt)) {
        const a = alt as Dict;
        altView = { field: or(get(a, "field"), (FIGURE_FIELDS[kind] as readonly string[])[0]), cands: [] };
        (a.cands as Dict[]).slice(0, 2).forEach((cd, i) => {
          const f = fl0.get(get(cd, "file_id")) ?? { name: "", ext: null };
          (altView!.cands as Dict[]).push({ i, value: get(cd, "value"), label: pageLabel(f.ext, get(cd, "page")), quote: or(get(cd, "quote"), ""), file: f.name, l: lt.get(get(cd, "file_id")) ?? "" });
        });
      }
      const metFold = kind === "ap" && isCarry(raw.row) && st === "open" && dstate === "draft";
      const r: Dict = {
        key: it.key, kind, id: it.id, label, name, item: it, state: st, dstate, met_fold: metFold,
        sub: kind === "kpi" && truthy(it.parent_kpi_id),
        required: !(kind === "kpi" && truthy(it.parent_kpi_id)) && !(owner && st === "approved_without") && !metFold,
        editable: truthy(it.editable) && dstate !== "pushed", has_value: hv, gaps, draft: dr,
        owner: titles.get(it.owner_user_id) ?? "", pushed_to_title: dr !== null && truthy(dr.pushed_to) ? (titles.get(dr.pushed_to) ?? "") : "",
        owner_label: onameOf(it.owner_user_id) || (kind === "kpi" ? kpiOwnerRole(it) : ""), pushed_to_label: dr !== null && truthy(dr.pushed_to) ? onameOf(dr.pushed_to) : "",
        check, reason: or(dr !== null && !done ? dr.check_reason : null, ""), ai, alt: altView, hint,
        drafted, raw, clash: clash ? hint : null,
      };
      r.ready = truthy(it.editable) && hv && gaps.length === 0 && (dstate === "draft" || dstate === "confirmed" || dstate === "owner_done") && !truthy(altView);
      const view = it.view as Dict;
      r.needs_notes = kind === "kpi" && dstate !== "pushed" && truthy(view.needs_notes);
      r.remark_needed = kind === "kpi" && dstate !== "pushed" && kpiRemarkRequired(view);
      r.off_cause = r.needs_notes ? get(view, "off_cause") : null;
      const pairs: Array<[string, string]> = gaps.length > 0 && hv && OPEN(st)
        ? (kind === "kpi" ? kpiNeeds(it, it.row, view) : kind === "ap" ? apNeeds(it, it.row) : indNeeds(it, it.row)) : [];
      r.need_words = pairs.length > 0 ? `Still needed: ${pairs.map((p) => p[1]).join(", ")}` : "";
      if (pairs.length > 0) r.fields = needFields(kind, it, it.row, get(it, "view") as Dict | null);
      else if (!hv && OPEN(st)) {
        const apF = apField(it);
        r.fields = [kind === "kpi" ? missingField(view) : kind === "ap" ? apF : "reading"];
      } else r.fields = [];
      r.parts_ed = null;
      if (kind === "kpi" && truthy(get(view, "parts")) && !ndKpi && !truthy(it.parent_kpi_id)) r.parts_ed = deps.trackerEditParts(raw, view, month, false);
      r.not_due = ndWords;
      r.target_follow = tfKpi;
      r.nd_lead = tfKpi ? TARGET_FOLLOW_WORDS : "Not due";
      r.nd_title = tfKpi ? TARGET_FOLLOW_TITLE : ndWords;
      r.nd_pop = tfKpi || !ndWords ? "" : csfNotDuePop(get(it, "frequency"), month, MONTH_NAMES, get(it, "fy"), ndp);
      r.optional = truthy(ndWords) && !hv && (dstate === "draft" || dstate === "confirmed") && OPEN(st) && !truthy(altView);
      r.remark = r.optional && it.row !== null && !isDraftRow(it.row) ? or(colOf(it.row, "explanation"), "") : "";
      r.picks = truthy(ndWords) ? (tfKpi ? [...csfTargetFollowPicks()] : [...csfNotDuePicks(get(it, "frequency"), month, MONTH_NAMES, ndp)]) : [];
      r.remark_in = !!r.optional;
      r.remark_saved = !!r.optional && pySplit(r.remark as string).length > 0;
      r.remark_ai = !!r.optional && drafted && !r.remark_saved && !!r.required && joinWords(get(vals, "explanation")).length > 0;
      r.remark_found = !!r.remark_ai && check === "ok" && !owner && dstate === "draft";
      if (r.optional) {
        r.need_words = "";
        r.ready = false;
        r.reason = "";
        r.gaps = [];
        r.fields = [];
      }
      if (done) r.cat = "done";
      else if (dstate === "pushed") r.cat = "none";
      else if (r.optional) r.cat = r.remark_in || r.remark_found ? "done" : "look";
      else if (check === "not_in_report") r.cat = "none";
      else if (check === "needs_look" || truthy(altView)) r.cat = "look";
      else if (!hv) r.cat = "none";
      else if (gaps.length > 0) r.cat = "look";
      else r.cat = "";
      if (kind === "kpi" && st === "sent_back" && !done) {
        r.cat = "look";
        r.reason = owner ? "Your BU CEO sent this back. Read the note under it, change what needs changing and send it again."
          : "Your BU CEO sent this back. Read the note under it, change what needs changing and confirm it again.";
      }
      r.from = fromWords({ todayMyt: deps.todayMyt }, r, it, fl0);
      r.csf_no = get(it, "csf_no");
      r.parent_kid = kind === "kpi" ? it.parent_kpi_id : get(it, "kpi_id");
      doneAndGap(r, st, check, altView, ai, owner, readDone);
      r.from_view = fromView(r, it, dr, alt, fl0, lt);
      r.bucket = bucket(r);
      [r.needs, r.needs_tone] = needs(r);
      r.needs_ai = needs(r, "pushed_to_title")[0];
      out.push(r);
    }
  }
  return out;
}

// ---- the tables ----
export interface CoordTableOut {
  work: Dict;
  tot: Dict;
  drafts: Map<string, Row>;
  period: Row | null;
  plan: Row;
  month: number;
  files: Map<unknown, Row>;
  read: Row | null;
  rows: Dict[];
  factors: Dict[];
  letters: Map<unknown, string>;
  threads: Map<unknown, Dict[]>;
  can_reply: boolean;
}

/** _threads: {kpi_id: [comment dicts with `who`]} of the BU CEO's thread on the unit's KPIs this month, for the coordinator; empty while the BU CEO has said nothing. */
export function threads(store: CoordLoadStore, deps: LoadDeps, u: User, plan: Row, month: number, rowsIn: Dict[]): Map<unknown, Dict[]> {
  const comments = deps.loadComments(plan.id, month);
  if (comments.size === 0) return new Map();
  const owner = new Map<unknown, unknown>(rowsIn.filter((r) => r.kind === "kpi").map((r) => [r.id, r.owner]));
  const coordIds = unitCoordinators(store as unknown as CoordStore, plan.business_group, plan.company);
  const coords = coordIds.length > 0 ? coordIds : [u.id];
  return new Map([...comments].map(([kid, cs]) => [kid, cs.map((c) => ({ ...c, who: deps.labelComment(c, u.id, owner.get(kid) ?? null, false, coords) }))]));
}

/** reply_to_ceo: the coordinator answers their BU CEO's comment or send-back note on a KPI (THE shared comment writer, kind 'reply'); returns the comment id. The caller commits. */
export function replyToCeo(store: CoordLoadStore, deps: LoadDeps, u: User, plan: Row, month: number, kid: unknown, form: Dict, iso: string): number {
  const kpi = deps.kpiOfPlan(plan.id, kid);
  if (kpi === null) throw new Refuse("That KPI is not in this unit's plan.");
  if (!store.hasCeoComment(kid, month)) throw new Refuse(`Your BU CEO has not commented on KPI ${pyStr(kpi.number)}, so there is nothing to answer.`);
  const cid = deps.addComment(u, plan, kpi, month, "reply", form, iso);
  deps.logActivity(plan.id, plan.fy, month, "replied", "coordinator", u.id, "kpi", kid);
  return cid;
}

/** load_table: the unit's month as the coordinator works it. A GET: it writes nothing. */
export function loadTable(store: CoordLoadStore, deps: LoadDeps, u: User, plan: Row, month: number, iso: string): CoordTableOut {
  const scope = unitScope(store, plan.id);
  const work = loadWork(store, deps.work, u, plan.fy, month, iso, scope, true);
  const tot: Dict = work.period !== null ? { ...buildItems(store, u, work, plan.fy, month) } : { total: 0 };
  const drafts = loadDrafts(store, plan.id, month);
  const files = new Map<unknown, Row>(store.reportFiles(plan.id, month).map((r) => [r.id, r]));
  const read = store.latestRead(plan.id, month);
  const letters = fileLetters(files);
  const rowList = rows(store, deps, work, drafts, month, files, letters, false, read !== null);
  const factors = store.factorRows(plan.id).map((r) => ({ ...r }));
  const th = threads(store, deps, u, plan, month, rowList);
  for (const r of rowList) r.thread = r.kind === "kpi" ? (th.get(r.id) ?? []) : [];
  deps.attachMarks(rowList, false, null);
  return {
    work: work as unknown as Dict, tot, drafts, period: work.period, plan, month, files, read, rows: rowList, factors, letters, threads: th,
    can_reply: th.size > 0 && deps.monthState(plan, month, iso) === "in_review",
  };
}

const numOrText = (a: unknown, b: unknown): number => (typeof a === "number" && typeof b === "number" ? a - b : pyStr(a) < pyStr(b) ? -1 : pyStr(a) > pyStr(b) ? 1 : 0);

export interface OwnerTableOut {
  work: Dict;
  tot: Dict;
  rows: Dict[];
  layout: Dict[];
  cur: unknown;
  period: Row | null;
  units: string[];
}

/** load_owner_table: the KPI OWNER's month as the same rows the coordinator works; null when the month has no period or nothing of theirs in it. A GET: it writes nothing. */
export function loadOwnerTable(store: CoordLoadStore, deps: LoadDeps, u: User, fy: unknown, month: number, iso: string): OwnerTableOut | null {
  const work = loadWork(store, deps.work, u, fy, month, iso);
  if (work.period === null || !hasWork(work)) return null;
  const tot: Dict = { ...buildItems(store, u, work, fy, month) };
  const rowList = rows(store, deps, work, new Map(), month, new Map(), new Map(), true);
  const mname = MONTH_NAMES[month - 1];
  for (const r of rowList) r.v = deps.rowView(r, mname as string);
  deps.attachMarks(rowList, true, fy);
  const held = new Set(rowList.filter((r) => r.kind === "kpi").map((r) => r.id));
  const want = [...new Set(rowList.filter((r) => r.kind !== "kpi" && truthy(r.parent_kid) && !held.has(r.parent_kid)).map((r) => r.parent_kid))].sort(numOrText) as number[];
  const kn = new Map<unknown, Dict>(want.length > 0 ? store.keyNames(want).map((x) => [x.id, { number: x.number, name: x.name }]) : []);
  const pids = [...new Set(rowList.map((r) => (r.item as Dict).pid))].sort(numOrText);
  const layout: Dict[] = [];
  let cur: unknown = null;
  const units: string[] = [];
  for (const pid of pids) {
    const prow = rowList.filter((r) => (r.item as Dict).pid === pid);
    const factors = store.factorRows(pid).map((x) => ({ ...x }));
    const ghosts = new Map([...kn].filter(([k]) => prow.some((r) => r.parent_kid === k)));
    const [lay, c0] = deps.planLayout(prow, factors, ghosts);
    const unit = (prow[0]!.item as Dict).org as string;
    units.push(unit);
    for (const c of lay) {
      c.ck = `${c.n !== null && c.n !== undefined ? pyStr(c.n) : "ind"}${pids.length > 1 ? `-${Math.trunc(pid as number)}` : ""}`;
      if (pids.length > 1) c.name = truthy(c.name) ? `${pyStr(c.name)} · ${unit}` : unit;
    }
    layout.push(...lay);
    if (cur === null) cur = c0;
  }
  return { work: work as unknown as Dict, tot, rows: rowList, layout, cur, period: work.period, units: [...new Set(units)].sort() };
}

/** owner_send_gaps: what stops the owner's Send, one plain sentence per gap, in plan order; [] when the month may go. */
export function ownerSendGaps(rowList: Dict[]): string[] {
  const out: string[] = [];
  for (const r of rowList) if (truthy((r.item as Dict).editable)) out.push(...((r.item as Dict).gaps as string[]));
  return out;
}

export type { DraftRow };
