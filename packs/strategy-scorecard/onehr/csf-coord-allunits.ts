// OneHR CSF port, C4c piece 10h: the All-units table of the Unit filter (all_units_rows) with the readers it needs (_uf_units, _CoordRead, _months_done, _all_units_period).
// Source: OneHR @ rev-a, source_module_coord 2329 (_months_done), 2443 (_uf_units), 2473 (_CoordRead), 2492 (_all_units_period), 2512 (all_units_rows). dash_card (source_module_review 2543)
// is the 9b-i piece (csf-review-buceo.ts, `dashCard`, with its own oracle cases); it is not ported twice. The pure helpers _need_why and _num_key were ported with 10a (csf-coord-draft.ts).
// A GET: it writes nothing. Not caught inside: a raising seam raises out of allUnitsRows, as in Python.
// Seams (each ported on its own or the platform's; the test scripts them and logs every call the same way as the oracle): C.csf_open_periods, source_module_coord._approved_month_moved_on (not ported yet,
// 10f), source_module_health.load_world / latest_approved / url_tracker, C.csf_plan_nd_map, CK.coord_locks, C.signoff_kinds, C.review_due_on and the clock. Real here: coordinated_plans (10c), _need_why and
// _num_key (10a), CK.kpis_in_rows (4b), C.csf_kpi_due / csf_kpi_target_follow / csf_score_text / csf_score_colour, BOARD_REVIEWER (10g), _unit_name and the three SQL reads.
// Units are keyed as the access scope keys them (CsfScope: bg and company joined by NUL), the keys coordinatedPlans takes.
import type { CsfScope } from "./csf-access";
import { kpisInRows } from "./csf-checkin-sync";
import type { Row } from "./csf-checkin-view";
import { type CoordLoadStore, coordinatedPlans } from "./csf-coord-load";
import { needWhy, numKey } from "./csf-coord-draft";
import { BOARD_REVIEWER } from "./csf-coord-board";
import { csfKpiDue } from "./csf-periods";
import { PyError, pyStr, truthy, type Dict } from "./csf-py";
import { pySplit } from "./csf-pytext";
import { MONTH_NAMES } from "./csf-checkin-pure";
import { type ReviewPlatform, unitName } from "./csf-review-notify";
import { csfKpiTargetFollow, csfScoreColour, csfScoreText } from "./csf-score";

type Names = Pick<ReviewPlatform, "displayCompany" | "displayBg">;

/** The statements all_units_rows and its readers run on their connection. */
export interface AllUnitsStore {
  /** coordinated_plans' SQL (csf-coord-load.ts: SELECT p.* FROM csf_plans p WHERE (...) AND <CUR_PLAN> ORDER BY p.business_group, p.company, p.fy DESC) */
  coordinatedPlanRows: CoordLoadStore["coordinatedPlanRows"];
  /** SELECT plan_id, month, approved_at FROM csf_plan_months WHERE status='approved' AND plan_id IN (...) */
  approvedMonthTimes(planIds: readonly number[]): Row[];
  /** SELECT DISTINCT opens_on FROM csf_periods WHERE opens_on IS NOT NULL */
  openDates(): string[];
  /** SELECT k.id, k.plan_id, k.number, k.name, k.frequency, k.threshold, k.target, k.is_gate, k.parent_kpi_id, m.status ms, m.actual ma, m.explanation mx, d.state ds FROM csf_kpis_live k
   *  LEFT JOIN csf_months m ON m.kpi_id=k.id AND m.month=? LEFT JOIN csf_report_drafts d ON d.plan_id=k.plan_id AND d.month=? AND d.kind='kpi' AND d.item_id=k.id
   *  WHERE k.parent_kpi_id IS NULL AND k.plan_id IN (...)   (no ORDER BY: query order) */
  kpiRows(month: number, planIds: readonly number[]): Row[];
  /** SELECT plan_id, status FROM csf_plan_months WHERE fy=? AND month=? AND plan_id IN (...) */
  planMonthStatuses(fy: unknown, month: number, planIds: readonly number[]): Row[];
}

/** The scope all_units_rows reads (CsfScope's own members). */
export interface AllUnitsScope {
  readonly coord: ReadonlySet<string>;
  readonly bus: ReadonlySet<string>;
  coordinates(bg: string, co: string): boolean;
  seesUnit(bg: string, co: string): boolean;
  readsHealth(bg: string, co: string): boolean;
  releasedOnly(bg: string, co: string): boolean;
}

/** The health world's scope: a coordinator's own (_CoordRead) or a BU CEO's real one. */
export interface HealthScope {
  seesUnit(bg: string, co: string): boolean;
  readsHealth(bg: string, co: string): boolean;
  releasedOnly(bg: string, co: string): boolean;
}

export interface AllUnitsDeps {
  /** A._today_myt().isoformat() (read only when no date is passed) */
  todayIso(): string;
  /** C.csf_open_periods(db, iso, fys) */
  csfOpenPeriods(iso: string, fys: readonly unknown[]): Row[];
  /** source_module_coord._approved_month_moved_on(approved_at, opens, iso) */
  approvedMonthMovedOn(approvedAt: unknown, opens: readonly string[], iso: string): boolean;
  /** source_module_health.load_world(db, scope, fy=fy): {units: [{id, plan_nd, ...}]}. plan_nd MUST be a plain object keyed by the KPI id's TEXT then the month's text ({"101": {"6": why}}), as csfPlanNdMap answers: a Map or a number-keyed read would silently find nothing. */
  loadWorld(scope: HealthScope, fy: unknown): { units: Dict[] };
  /** source_module_health.latest_approved(unit): [month, {score: [value, ...], colour?}] or null */
  latestApproved(unit: Dict): [unknown, Dict] | null;
  /** C.csf_plan_nd_map(db, plan_ids=...): {kpi id: {month: why}}, keyed by the id's text */
  planNdMap(planIds: readonly unknown[]): Record<string, unknown>;
  /** CK.coord_locks(db, plan ids) */
  coordLocks(planIds: readonly unknown[]): Map<number, Set<number>>;
  /** C.signoff_kinds(db, plans): {plan id: kind} */
  signoffKinds(plans: readonly Row[]): Map<number, string>;
  /** C.review_due_on(db, bg, company, fy, month) */
  reviewDueOn(bg: unknown, company: unknown, fy: unknown, month: number): unknown;
  /** source_module_health.url_tracker(plan id, fy, month) */
  urlTracker(planId: unknown, fy: unknown, month: number): string;
}

export const UF_RANK: Readonly<Record<string, number>> = { red: 0, amber: 1, green: 2 };

/** _uf_units: the units a Unit filter lists: the coordinated units, or a BU CEO's seat units. */
export function ufUnits(scope: AllUnitsScope, role: string): ReadonlySet<string> {
  return role === "ceo" ? scope.bus : scope.coord;
}

/** _CoordRead: the health world's scope for the All-units YTD: the units this person COORDINATES (load_world reads sees_unit, which a coordinator does not hold). */
export class CoordRead implements HealthScope {
  constructor(private readonly s: AllUnitsScope) {}
  seesUnit(bg: string, co: string): boolean {
    return this.s.coordinates(bg, co);
  }
  readsHealth(bg: string, co: string): boolean {
    return this.s.coordinates(bg, co);
  }
  releasedOnly(bg: string, co: string): boolean {
    return this.s.releasedOnly(bg, co);
  }
}

const cell = (pid: unknown, month: unknown): string => `${pyStr(pid)}:${pyStr(month)}`;

/** _months_done: the plans' months that are DONE for their coordinator: approved, and a check-in window has opened since. Two reads whatever the number of plans. */
export function monthsDone(store: Pick<AllUnitsStore, "approvedMonthTimes" | "openDates">, deps: Pick<AllUnitsDeps, "approvedMonthMovedOn">, pids: readonly number[], iso: string): Set<string> {
  if (pids.length === 0) return new Set();
  const approved = store.approvedMonthTimes(pids);
  const opens = [...store.openDates()].sort();
  const out = new Set<string>();
  for (const r of approved) if (deps.approvedMonthMovedOn(r.approved_at, opens, iso)) out.add(cell(r.plan_id, r.month));
  return out;
}

/** _all_units_period: [the period the All-units card and grid are on, {fy: [one plan a unit]}]: the first of `pers` not done for EVERY unit of its year, else the first with a unit; [null, byFy] when none. */
export function allUnitsPeriod(store: AllUnitsStore, deps: AllUnitsDeps, plans: readonly Row[], pers: readonly Row[], iso: string): [Row | null, Map<unknown, Row[]>] {
  const byFy = new Map<unknown, Row[]>();
  const seen = new Set<string>();
  for (const p of plans) {
    const key = JSON.stringify([p.fy, p.business_group, p.company]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!byFy.has(p.fy)) byFy.set(p.fy, []);
    byFy.get(p.fy)!.push(p);
  }
  const ids = [...new Set([...byFy.values()].flatMap((ps) => ps.map((p) => p.id as number)))].sort((a, b) => a - b);
  const done = monthsDone(store, deps, ids, iso);
  const per = pers.find((x) => truthy(byFy.get(x.fy)) && byFy.get(x.fy)!.length > 0 && byFy.get(x.fy)!.some((p) => !done.has(cell(p.id, x.month))))
    ?? pers.find((x) => truthy(byFy.get(x.fy)) && byFy.get(x.fy)!.length > 0) ?? null;
  return [per, byFy];
}

const tidy = (t: unknown): string => pySplit(truthy(t) ? pyStr(t) : "").join(" ");

/** a Python tuple key of (int, int, str) triples: lexicographic, a shorter prefix first */
function cmpKey(a: Array<[number, number, string]>, b: Array<[number, number, string]>): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (x[0] !== y[0]) return x[0] - y[0];
    if (x[1] !== y[1]) return x[1] - y[1];
    if (x[2] !== y[2]) return x[2] < y[2] ? -1 : 1;
  }
  return a.length - b.length;
}

/** `iso > (value or "9")`: only text compares with text (a number is a TypeError, as in Python) */
function laterThan(iso: string, v: unknown, dflt: string): boolean {
  const w = truthy(v) ? v : dflt;
  if (typeof w !== "string") throw new PyError("TypeError", "'>' not supported between instances of 'str' and a non-str");
  return iso > w;
}

/**
 * all_units_rows: every coordinated unit's row of the All-units table for the open month, in a fixed number of queries: {fy, month, mname, period, rows, n, n_need, n_done, n_review, role, reviewer,
 * world} or null when no month is open. role "ceo" is the BU CEO's (piece 4b): the unit months it lists as with them to review, and its seat units.
 */
export function allUnitsRows(store: AllUnitsStore, platform: Names, deps: AllUnitsDeps, _u: Row | null, scope: AllUnitsScope, iso: string | null = null, role = "coord"): Dict | null {
  const today = truthy(iso) ? (iso as string) : deps.todayIso();
  const units = [...ufUnits(scope, role)].map((k) => k.split("\u0000") as [string, string]);
  const plans = coordinatedPlans(store as unknown as CoordLoadStore, scope as unknown as CsfScope, units);
  if (plans.length === 0) return null;
  const pers = deps.csfOpenPeriods(today, [...new Set(plans.map((p) => p.fy as number))].sort((a, b) => a - b));
  if (pers.length === 0) return null;
  const [per, byFy] = allUnitsPeriod(store, deps, plans, pers, today);
  if (per === null) return null;
  const fy = per.fy;
  const month = per.month as number;
  const mine = byFy.get(fy)!;
  const pids = mine.map((p) => p.id as number);
  const mon = MONTH_NAMES[month - 1] as string;
  const world = new Map<number, Dict>();
  for (const U of deps.loadWorld(role === "ceo" ? scope : new CoordRead(scope), fy).units) if (pids.includes(U.id as number)) world.set(U.id as number, U);
  const agg = new Map<number, { n: number; kin: number; owner: number; back: number; sent: number; need: Dict[] }>();
  const kprows = new Map<number, Row[]>();
  for (const r of store.kpiRows(month, pids)) {
    const pid = r.plan_id as number;
    if (!agg.has(pid)) agg.set(pid, { n: 0, kin: 0, owner: 0, back: 0, sent: 0, need: [] });
    const a = agg.get(pid)!;
    if (!kprows.has(pid)) kprows.set(pid, []);
    kprows.get(pid)!.push({ id: r.id, frequency: r.frequency, is_gate: r.is_gate, threshold: r.threshold, target: r.target, status: r.ms, explanation: r.mx });
    const wu = world.get(pid);
    const pn = wu !== undefined && "plan_nd" in wu ? wu.plan_nd : {};
    if (pn === null || typeof pn !== "object") throw new PyError("AttributeError", "'NoneType' object has no attribute 'get'");
    const ndp = (pn as Dict)[String(r.id)];
    const tf = csfKpiDue(r.frequency, month) && csfKpiTargetFollow(r);
    const nd = tf || !csfKpiDue(r.frequency, month, ndp ?? null);
    a.n += 1;
    const sent = r.ms === "submitted" || r.ms === "approved" || r.ms === "approved_without";
    const pushed = !sent && r.ds === "pushed";
    const remark = nd && r.ma === null && tidy(r.mx) !== "";
    if (sent) a.sent += 1;
    const kinNow = sent || r.ds === "confirmed" || r.ds === "owner_done" || (!pushed && (tf || remark));
    if (kinNow) a.kin += 1;
    if (pushed) a.owner += 1;
    if (r.ms === "sent_back") a.back += 1;
    const why = needWhy(r, sent, pushed, nd, kinNow, mon);
    if (why) a.need.push({ kpi: r.id, number: truthy(r.number) ? r.number : "", name: tidy(r.name), why });
  }
  const pms = new Map<unknown, unknown>(store.planMonthStatuses(fy, month, pids).map((r) => [r.plan_id, r.status]));
  const kinds = deps.signoffKinds(mine);
  const ytd = new Map<number, [string, string]>();
  for (const [pid, U] of world) {
    const la = deps.latestApproved(U);
    if (truthy(la)) {
      const sc = (la![1] as Dict).score;
      if (sc === null || sc === undefined || typeof sc !== "object") throw new PyError("TypeError", "'NoneType' object is not subscriptable");
      const v = (sc as unknown[])[0];
      if (v !== null && v !== undefined) {
        const colour = (la![1] as Dict).colour;
        ytd.set(pid, [csfScoreText(v), truthy(colour) ? (colour as string) : csfScoreColour(v) || ""]);
      }
    }
  }
  const late = laterThan(today, per.notes_due, "9");
  let locks = new Map<number, Set<number>>();
  let ndm: Record<string, unknown> = {};
  if (role === "ceo") {
    locks = deps.coordLocks(pids);
    ndm = deps.planNdMap(pids);
  }
  const rows: Dict[] = [];
  for (const p of mine) {
    const pid = p.id as number;
    const a = agg.get(pid) ?? { n: 0, kin: 0, owner: 0, back: 0, sent: 0, need: [] };
    let ps = pms.get(pid) ?? null;
    const kind = kinds.get(pid);
    const rvw = kind !== undefined && Object.hasOwn(BOARD_REVIEWER, kind) ? (BOARD_REVIEWER[kind] as string) : "BU CEO";
    let review = false;
    let state: string;
    let cls: string;
    let word: string;
    let wait: string;
    let tone: string;
    if (role === "ceo") {   // the BU CEO's words; the live draft is "draft · n of m in" until a coordinator (or the BU CEO) locks it
      const nxt = kind !== undefined && Object.hasOwn(BOARD_REVIEWER, kind) ? (BOARD_REVIEWER[kind] as string) : null;
      if (ps === "approved" || per.status === "approved") {
        ps = "approved";
      } else if (ps !== "in_review") {
        const lk = locks.get(pid);
        if (lk !== undefined) {
          ps = lk.has(month) ? "in_review" : null;
        } else {
          const [sentN, nAll] = kpisInRows(kprows.get(pid) ?? [], month, ndm);
          ps = laterOrEqual(today, per.digest_on) || (nAll > 0 && sentN >= nAll) ? "in_review" : null;
        }
      }
      if (ps === "approved") {
        [state, cls, word, wait, tone] = ["Approved", "green", "approved", nxt !== null && nxt !== "BU CEO" ? `With the ${nxt}` : "Nothing", "green"];
      } else if (ps === "in_review" && rvw !== "BU CEO") {   // signed off by the BG CEO alone: not the BU CEO's to review
        [state, cls, word, wait, tone] = ["Submitted", "blue", "submitted", `${rvw} review`, "green"];
      } else if (ps === "in_review") {
        review = true;
        const dueV = deps.reviewDueOn(p.business_group, p.company, fy, month);
        const due = truthy(dueV) ? dueV : per.review_due;
        [state, cls, word, wait, tone] = ["With you to review", "blue", "to review", "You: review", truthy(due) && today > pyDue(due) ? "red" : "amber"];
      } else {
        [state, cls, word, wait, tone] = ["Draft", "navy", `draft · ${a.kin} of ${a.n} in`, "Coordinator", "green"];
      }
    } else if (ps === "approved") {
      [state, cls, word, wait, tone] = ["Approved", "green", "approved", "Nothing", "green"];
    } else if (ps === "in_review" || (a.n > 0 && a.sent === a.n)) {
      [state, cls, word, wait, tone] = ["Submitted", "blue", "submitted", `${rvw} review`, "green"];
    } else if (a.n === 0) {   // no KPI due this month: nothing to fill, the month still needs its lock and submit
      [state, cls, word, wait, tone] = ["Ready to submit", "amber", "no KPI due", "You: Lock", late ? "red" : "amber"];
    } else if (a.kin === a.n) {
      [state, cls, word, wait, tone] = ["Ready to submit", "amber", "ready", "You: Lock", late ? "red" : "amber"];
    } else {
      const left = a.n - a.kin;
      const mineLeft = left - a.owner;
      if (mineLeft > 0) {
        wait = `You: ${mineLeft} KPI${mineLeft === 1 ? "" : "s"}`;
        word = `${left} KPI${left === 1 ? "" : "s"} left`;
      } else {
        wait = `KPI owner input: ${a.owner}`;
        word = `${a.owner} input${a.owner === 1 ? "" : "s"}`;
      }
      [state, cls, tone] = ["Filling in", "navy", late || a.back > 0 ? "red" : "amber"];
    }
    const name = unitName(platform, p);
    const y = ytd.get(pid);
    const ourl = deps.urlTracker(pid, fy, month);
    let need: Dict[] = [];   // what in this unit needs something, KPIs in number order (each opens its drawer); none once submitted or approved
    if (state === "Filling in" || state === "Ready to submit") {
      need = [...a.need].sort((x, z) => cmpKey(numKey(x.number), numKey(z.number)) || (x.kpi as number) - (z.kpi as number))
        .map((x) => ({ ...x, label: ["KPI", x.number, x.name].filter((t) => truthy(t)).join(" "), url: `${ourl}?kpi=${pyStr(x.kpi)}` }));
    }
    if (state === "Ready to submit") need.push({ kpi: null, label: mon, why: "ready to lock and submit", url: ourl });
    rows.push({
      pid, name, bg: platform.displayBg(p.business_group) || p.business_group, bg_key: p.business_group, co_key: p.company, state, cls, word, kin: a.kin, n: a.n, left: a.n - a.kin, wait, tone,
      ytd: y ? y[0] : "", ytd_cls: y ? y[1] : "", done: role !== "ceo" ? state === "Submitted" || state === "Approved" : state === "Approved", reviewer: rvw, review,
      locked: ps === "in_review" || ps === "approved", url: `/dashboard?view=csf&unit=${pyStr(pid)}`, need, open_url: ourl, table_url: `/csf/coordinator/${pyStr(pid)}/${pyStr(fy)}/${month}`,
    });
  }
  rows.sort((x, z) => Number(!x.review) - Number(!z.review) || (UF_RANK[x.tone as string] as number) - (UF_RANK[z.tone as string] as number) || (z.left as number) - (x.left as number)
    || cmpStr((x.name as string).toLowerCase(), (z.name as string).toLowerCase()));
  const reviewers = [...new Set(rows.map((r) => r.reviewer as string))].sort();
  return {
    fy, month, mname: mon, period: per, rows, n: rows.length, n_need: rows.reduce((s, r) => s + (r.need as Dict[]).length, 0), n_done: rows.filter((r) => r.done).length,
    n_review: rows.filter((r) => r.review).length, role, reviewer: reviewers.length === 1 ? reviewers[0]! : null, world,
  };
}

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `iso >= (value or "9")` over the digest date */
function laterOrEqual(iso: string, v: unknown): boolean {
  const w = truthy(v) ? v : "9";
  if (typeof w !== "string") throw new PyError("TypeError", "'>=' not supported between instances of 'str' and a non-str");
  return iso >= w;
}

/** `iso > due` where due is the review date (a text; anything else is a TypeError) */
function pyDue(due: unknown): string {
  if (typeof due !== "string") throw new PyError("TypeError", "'>' not supported between instances of 'str' and a non-str");
  return due;
}
