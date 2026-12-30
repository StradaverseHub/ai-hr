// OneHR CSF port, C4b piece 9c-i: the BG CEO's rail helpers (_days_late, _bg_sub, bg_month_rows), the /csf list of reviews (home_reviews) and the check-in page's extras
// (checkin_extras). Source: OneHR @ rev-a, source_module_review 3030-3112 and 3310-3355. bg_card (3115-3307) is piece 9c-ii.
// Dates are ISO calendar dates (YYYY-MM-DD or YYYYMMDD), as PyDate.fromIso reads them; Python 3.11 also takes ISO week dates, which no CSF date field holds (not ported, not in the oracle).
// Reads only: nothing here writes. Seams (each ported on its own or the platform's; the test scripts them and logs every call the same way as the oracle): the month's state and the reader's
// state, the group's month dates, the coordinator-mode units, released_to_exco, review_due_on, signoff_kind, signoff_waiting, the scope, month_hidden, label_comment, owner_open_items,
// proper_name, the clock, and source_module_final.report_approved_months.
import { dshort } from "./csf-checkin-pure";
import type { Row } from "./csf-checkin-view";
import { unitKey } from "./csf-checkin-work";
import { PyDate, PyError, truthy, type Dict } from "./csf-py";
import { type MonthDates, type ReviewPlatform, monthName, unitName } from "./csf-review-notify";

export interface BgRailStore {
  /** SELECT p.* FROM csf_plans p WHERE p.business_group=? AND <_CUR_PLAN> ORDER BY p.fy DESC, p.company */
  currentPlansOfGroup(bg: unknown): Row[];
  /** SELECT MAX(month) FROM csf_periods WHERE fy=? AND status!='upcoming' (null when none) */
  latestOpenedMonth(fy: unknown): number | null;
  /** SELECT DISTINCT plan_id FROM csf_report_files WHERE month=? AND removed_at IS NULL AND plan_id IN (...) */
  planIdsWithReportFile(month: number, planIds: readonly number[]): number[];
  /** SELECT DISTINCT k.plan_id FROM csf_months m JOIN csf_kpis_live k ON k.id=m.kpi_id WHERE m.month=? AND m.status IN ('submitted','approved') AND k.plan_id IN (...) */
  planIdsWithFiguresIn(month: number, planIds: readonly number[]): number[];
  /** SELECT plan_id, status, signed_at FROM csf_signoffs WHERE month=? AND plan_id IN (...) */
  signoffRowsOf(month: number, planIds: readonly number[]): Row[];
  /** SELECT plan_id, MAX(at) FROM csf_bg_returns WHERE month=? AND plan_id IN (...) GROUP BY plan_id: [plan_id, last at] */
  lastReturnAt(month: number, planIds: readonly number[]): Array<[number, unknown]>;
  /** SELECT plan_id, month, approved_at FROM csf_plan_months WHERE status='approved' AND plan_id IN (...) */
  approvedPlanMonths(planIds: readonly number[]): Row[];
  /** SELECT p.* FROM csf_plans p WHERE <_CUR_PLAN> ORDER BY p.fy DESC, p.business_group, p.company */
  currentPlans(): Row[];
  /** SELECT month, status FROM csf_plan_months WHERE plan_id=? AND status IN ('in_review','approved') ORDER BY month DESC LIMIT 4 */
  reviewMonthsOf(planId: unknown): Row[];
  /** SELECT c.*, u2.job_title AS title FROM csf_comments c LEFT JOIN users u2 ON u2.id=c.author_user_id WHERE c.month=? AND c.kpi_id IN (...) ORDER BY c.id */
  commentsOf(month: number, kpiIds: readonly unknown[]): Row[];
  /** SELECT id, business_group, company FROM csf_plans WHERE id IN (...) */
  planUnits(planIds: readonly unknown[]): Row[];
}

export interface BgRailDeps {
  /** C.signoff_kind(db, bg, company) */
  signoffKind(bg: unknown, company: unknown): string;
  /** signoff_waiting(db, u, fy): the unit-months waiting for this BG CEO */
  signoffWaiting(u: Row, fy: unknown): Dict[];
  /** C.month_dates_group(db, bg, fy, month): {unitKey: dates}, in the order of the source */
  monthDatesGroup(bg: unknown, fy: unknown, month: number): Map<string, MonthDates>;
  /** C.coord_mode_units(db) */
  coordModeUnits(): Map<string, unknown[]>;
  /** month_state(db, plan, month, iso)[0] */
  monthState(plan: Row, month: number, iso: string): string;
  /** reader_state(db, plan, month, state, approved=None) */
  readerState(plan: Row, month: number, state: string, approved: ReadonlyMap<number, readonly number[]> | null): string;
  /** C.released_to_exco(db, plan, month) */
  releasedToExco(plan: Row, month: number): boolean;
  /** C.review_due_on(db, bg, company, fy, month) */
  reviewDueOn(bg: unknown, company: unknown, fy: unknown, month: number): unknown;
  /** source_module_final.report_approved_months(db, plan ids) */
  reportApprovedMonths(planIds: readonly number[]): Map<number, number[]>;
  /** month_hidden(scope, plan, state, db, month) */
  monthHidden(plan: Row, state: string, month: number): boolean;
  /** label_comment(c, viewer id, owner title, viewer_is_ceo, coord id(s)) */
  labelComment(c: Row, viewerId: unknown, ownerTitle: string, viewerIsCeo: boolean, coordId: unknown): string;
  /** A.proper_name(s) */
  properName(s: string): string;
  /** owner_open_items(db, user id, fy) */
  ownerOpenItems(userId: unknown, fy: unknown): Row[];
  /** A._today_myt().isoformat() */
  todayIso(): string;
}

export interface HomeScope {
  seesUnits: boolean;
  everything: boolean;
  seesUnit(bg: unknown, company: unknown): boolean;
}

const MS_DAY = 86400000;
const keyIn = (d: unknown, k: string): unknown => {
  if (d === null || d === undefined) throw new PyError("TypeError", "'NoneType' object is not subscriptable");
  const o = d as Dict;
  if (!(k in o)) throw new PyError("KeyError", k);
  return o[k];
};

/** _days_late: whole days from `d` to `iso` (both ISO dates; anything else is a ValueError). */
export function daysLate(iso: string, d: string): number {
  const a = PyDate.fromIso(iso);
  const b = PyDate.fromIso(d);
  return Math.round((Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(b.y, b.m - 1, b.d)) / MS_DAY);
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** _bg_sub: (words, late) of one rail step from [(unit name, ISO date)]. */
export function bgSub(itemsIn: ReadonlyArray<readonly [string, string | null]>, iso: string): [string, boolean] {
  if (itemsIn.length === 0) return ["None at this step", false];
  const items = [...itemsIn].sort((x, y) => cmp(x[1] || "9999", y[1] || "9999") || cmp(x[0], y[0]));
  if (items.length === 1) {
    const [name, d] = items[0]!;
    if (truthy(d) && iso > d!) {
      const n = daysLate(iso, d!);
      return [`${name} · ${n} day${n === 1 ? "" : "s"} late`, true];
    }
    return [truthy(d) ? `${name} · by ${dshort(d)}` : name, false];
  }
  const ds = items.map((x) => x[1]).filter((x): x is string => truthy(x));
  const late = ds.some((d) => iso > d);
  const earliest = ds.reduce((m, d) => (d < m ? d : m), ds[0] ?? "");
  const words = `${items.length} units` + (ds.length > 0 ? ` · by ${dshort(earliest)}` : "") + (late ? " · late" : "");
  return [words, late];
}

export interface BgMonthRows {
  fy: number;
  plans: Row[];
  kinds: Record<number, string>;
  iso: string;
  waiting: Dict[];
  month: number;
  md_by: Map<string, MonthDates>;
  signoff_on: unknown;
  rows: Dict[];
  so_rows: Record<number, Row>;
  back_at: Record<number, unknown>;
  approved_at: Map<string, unknown>;
}

/** bg_month_rows: every current unit of a BG CEO's group at its step for the month, or null (no current plan, no month opened, no month dates). */
export function bgMonthRows(store: BgRailStore, platform: Pick<ReviewPlatform, "displayCompany" | "displayBg">, deps: BgRailDeps, u: Row, bg: unknown): BgMonthRows | null {
  const all = store.currentPlansOfGroup(bg);
  if (all.length === 0) return null;
  const fy = Math.max(...all.map((p) => p.fy as number));
  const plans = all.filter((p) => p.fy === fy).map((p) => ({ p, k: unitName(platform, p).toLowerCase() })).sort((a, b) => cmp(a.k, b.k)).map((x) => x.p);
  const kinds: Record<number, string> = {};
  for (const p of plans) kinds[p.id as number] = deps.signoffKind(p.business_group, p.company);
  const iso = deps.todayIso();
  const waiting = [...deps.signoffWaiting(u, fy)].sort((a, b) => (a.month as number) - (b.month as number) || cmp(truthy(a.ready_at) ? (a.ready_at as string) : "", truthy(b.ready_at) ? (b.ready_at as string) : "") || cmp(a.unit as string, b.unit as string));
  const month = waiting.length > 0 ? waiting[0]!.month : store.latestOpenedMonth(fy);
  if (!truthy(month)) return null;
  const m = month as number;
  const pids = plans.map((p) => p.id as number);
  const mdBy = deps.monthDatesGroup(bg, fy, m);
  if (mdBy.size === 0) return null;
  const coords = deps.coordModeUnits();
  const files = new Set(store.planIdsWithReportFile(m, pids));
  const figsIn = new Set(store.planIdsWithFiguresIn(m, pids));
  const soRows: Record<number, Row> = {};
  for (const r of store.signoffRowsOf(m, pids)) soRows[r.plan_id as number] = r;
  const backAt: Record<number, unknown> = {};
  for (const [pid, at] of store.lastReturnAt(m, pids)) backAt[pid] = at;
  const approvedAt = new Map<string, unknown>();
  for (const r of store.approvedPlanMonths(pids)) approvedAt.set(JSON.stringify([r.plan_id, r.month]), r.approved_at);
  const first = mdBy.values().next().value as MonthDates;
  const signoffOn = keyIn(first, "signoff_on");
  const rows: Dict[] = [];
  for (const p of plans) {
    const key = unitKey(p.business_group, p.company);
    const mdHere = mdBy.get(key);
    const md = truthy(mdHere) ? (mdHere as MonthDates) : first;
    const coord = (coords.get(key)?.length ?? 0) > 0;
    const state = deps.readerState(p, m, deps.monthState(p, m, iso), null);
    let step: number;
    let rel = false;
    if (state === "approved") {
      rel = deps.releasedToExco(p, m);
      step = rel ? 4 : 3;
    } else if (state === "in_review") {
      step = 2;
    } else {
      step = (coord ? files.has(p.id as number) : figsIn.has(p.id as number)) ? 1 : 0;
    }
    let d: unknown;
    if (step === 0) d = keyIn(md, "drop_on");
    else if (step === 1) d = coord ? keyIn(md, "send_on") : keyIn(md, "owners_by");
    else if (step === 2) {
      const due = deps.reviewDueOn(p.business_group, p.company, fy, m);
      d = truthy(due) ? due : keyIn(md, "review_on");
    } else if (step === 3) d = signoffOn;
    else d = null;
    rows.push({ plan: p, id: p.id, name: unitName(platform, p), kind: kinds[p.id as number], coord, state, step, date: d, released: rel });
  }
  return { fy, plans, kinds, iso, waiting, month: m, md_by: mdBy, signoff_on: signoffOn, rows, so_rows: soRows, back_at: backAt, approved_at: approvedAt };
}

/** home_reviews: the unit-months a BU CEO or a BG CEO can open to review or read (in review, then approved), newest first, at most 8. */
export function homeReviews(store: BgRailStore, platform: Pick<ReviewPlatform, "displayCompany" | "displayBg">, deps: BgRailDeps, scope: HomeScope): Dict[] {
  if (!scope.seesUnits || scope.everything) return [];
  const plans = store.currentPlans().filter((p) => scope.seesUnit(p.business_group, p.company));
  const approved = deps.reportApprovedMonths(plans.map((p) => p.id as number));
  const out: Dict[] = [];
  for (const plan of plans) {
    for (const pm of store.reviewMonthsOf(plan.id)) {
      const month = pm.month as number;
      const state = deps.readerState(plan, month, pm.status as string, approved);
      const hidden = deps.monthHidden(plan, state, month);
      out.push({ unit: unitName(platform, plan), fy: plan.fy, month, mname: monthName(month), state, hidden, url: hidden ? "" : `/csf/review/${String(plan.id)}/${String(plan.fy)}/${String(month)}` });
    }
  }
  out.sort((a, b) => Number(a.state !== "in_review") - Number(b.state !== "in_review") || (b.fy as number) - (a.fy as number) || (b.month as number) - (a.month as number));
  return out.slice(0, 8);
}

export interface CheckinExtras { threads: Record<number, Dict[]>; can_reply: boolean; log: Row[]; kpis: Dict[] }

/** checkin_extras: the BU CEO's thread on each of the owner's KPIs for the month (a reply box while it is in review) and the open log items they own. */
export function checkinExtras(store: BgRailStore, deps: BgRailDeps, u: Row, work: { kpis: Dict[] }, fy: unknown, month: number): CheckinExtras {
  const kpis = work.kpis;
  const threads: Record<number, Dict[]> = {};
  if (kpis.length > 0) {
    const cm = new Map<unknown, Row[]>();
    for (const r of store.commentsOf(month, kpis.map((k) => k.id))) {
      if (!cm.has(r.kpi_id)) cm.set(r.kpi_id, []);
      cm.get(r.kpi_id)!.push({ ...r });
    }
    const coords = deps.coordModeUnits();
    const pids = [...new Set(kpis.map((k) => k.pid as number))].sort((a, b) => a - b);
    const units = new Map<unknown, Row>();
    if (coords.size > 0) for (const r of store.planUnits(pids)) units.set(r.id, r);
    for (const k of kpis) {
      const list = cm.get(k.id);
      if (list !== undefined && list.length > 0) {
        const unit = units.get(k.pid);
        const cid = unit !== undefined ? (coords.get(unitKey(unit.business_group, unit.company)) ?? null) : null;
        threads[k.id as number] = list.map((c) => ({ ...c, who: deps.labelComment(c, u.id, deps.properName(truthy(c.title) ? (c.title as string) : ""), false, cid) }));
      }
    }
  }
  const inReview = kpis.some((k) => k.pm === "in_review" && k.window === "open");
  return { threads, can_reply: inReview, log: deps.ownerOpenItems(u.id, fy), kpis: kpis.filter((k) => (k.id as number) in threads) };
}
