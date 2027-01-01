// OneHR CSF port, C4b piece 9b-i: the BU CEO's builders of the dashboard card (_seat_plans, _in_review_items, dash_card, bu_rail, _bu_approved_holds, _bu_pick, _bu_log, _OneSeat, ceo_reviews) and the
// grey own-work lines (own_entry, _own_all, _plural, own_more, bu_all_card). Source: OneHR @ rev-a, source_module_review 2516-2829. bu_card (2831-3022) is piece 9b-ii.
// Reads only: nothing here writes. Python's own errors are kept where a seam can feed them (a None date is a TypeError or an AttributeError, a missing key a KeyError), as the oracle records them.
// A unit is its unitKey (JSON [business group, company]); a scope's `bus` is a set of those. Seams (each ported on its own or the platform's; the test scripts them and logs every call the same way as the
// oracle): is_admin, the clock, the logger, csf_on / ensure_ready / csf_door / csf_scope, ability_on, month_state, _all_in, current_plan, month_dates, review_due_on, signoff_kind, released_to_exco,
// signoff_state, load_log, csf_holds, coord_mode_units, csf_open_periods, csf_plan_nd_map, source_module_coord._approved_month_moved_on and source_module_health.url_tracker.
import { dshort, monthStartEnd } from "./csf-checkin-pure";
import type { Row } from "./csf-checkin-view";
import { unitKey } from "./csf-checkin-work";
import { PyDate, PyError, truthy, type Dict } from "./csf-py";
import { csfKpiDue } from "./csf-periods";
import { type MonthDates, type ReviewPlatform, monthName, unitName } from "./csf-review-notify";
import { logCounts } from "./csf-review-layout";
import { LOG_KIND_LABEL } from "./csf-review-thread";
import { csfKpiTargetFollow } from "./csf-score";

type Names = Pick<ReviewPlatform, "displayCompany" | "displayBg">;

/** The statements S runs on its connection (the seams' own SQL is theirs). */
export interface BuceoStore {
  /** SELECT p.* FROM csf_plans p WHERE p.business_group=? AND p.company=? AND <_CUR_PLAN> ORDER BY p.fy DESC */
  seatPlansOf(bg: unknown, company: unknown): Row[];
  /** SELECT * FROM csf_periods WHERE fy=? AND status!='approved' ORDER BY month DESC */
  periodsNotApproved(fy: unknown): Row[];
  /** SELECT approved_at FROM csf_plan_months WHERE plan_id=? AND month=? AND status='approved' (null when no row) */
  approvedRowOf(planId: unknown, month: number): Row | null;
  /** SELECT DISTINCT opens_on FROM csf_periods WHERE opens_on IS NOT NULL */
  openDates(): string[];
  /** SELECT MAX(month) FROM csf_plan_months WHERE plan_id=? AND status='approved' (null when none) */
  lastApprovedMonth(planId: unknown): number | null;
  /** SELECT k.*, m.status AS m_status FROM csf_kpis_live k LEFT JOIN csf_months m ON m.kpi_id=k.id AND m.month=? WHERE k.owner_user_id=? AND k.parent_kpi_id IS NULL AND k.plan_id IN (...) ORDER BY k.plan_id, k.id */
  ownKpis(month: number, ownerId: unknown, planIds: readonly unknown[]): Row[];
  /** SELECT * FROM csf_plans WHERE id IN (...) */
  plansByIds(ids: readonly unknown[]): Row[];
  /** CK.get_period: SELECT * FROM csf_periods WHERE fy=? AND month=? */
  period(fy: unknown, month: number): Row | null;
  /** SELECT a.*, p.business_group AS p_bg, p.company AS p_co FROM csf_actions_live a JOIN csf_plans p ON p.id=a.plan_id WHERE a.owner_user_id=? AND a.plan_id IN (...) ORDER BY a.plan_id, a.sort, a.id */
  ownActions(ownerId: unknown, planIds: readonly unknown[]): Row[];
  /** SELECT action_id FROM csf_action_updates WHERE month=? AND submitted_at IS NOT NULL AND action_id IN (...) */
  sentActionIds(month: number, actionIds: readonly unknown[]): unknown[];
  /** SELECT i.plan_id FROM csf_indicators_live i WHERE i.owner_user_id=? AND i.plan_id IN (...) ORDER BY i.plan_id, i.sort, i.id */
  ownIndicators(ownerId: unknown, planIds: readonly unknown[]): Row[];
  /** SELECT p.id, p.business_group, p.company, COUNT(*) AS n FROM csf_kpis_live k JOIN csf_plans p ON p.id=k.plan_id WHERE k.owner_user_id=? AND k.parent_kpi_id IS NULL AND p.fy=? AND <_CUR_PLAN_SQL>
   *  AND p.id NOT IN (...) GROUP BY p.id ORDER BY p.business_group, p.company */
  elsewhereKpiPlans(ownerId: unknown, fy: unknown, shownIds: readonly unknown[]): Row[];
}

export interface BuceoScope { readonly bus: ReadonlySet<string> }

export interface BuceoDeps {
  /** A.is_admin(u) */
  isAdmin(u: Row): boolean;
  /** A._today_myt().isoformat() */
  todayIso(): string;
  /** A.app.logger.exception(msg) */
  logException(msg: string): void;
  /** C.csf_on() */
  csfOn(): boolean;
  /** C.ensure_ready(db) */
  ensureReady(): void;
  /** C.csf_door(u, db) */
  csfDoor(u: Row): boolean;
  /** C.csf_scope(u, db) */
  csfScope(u: Row): BuceoScope;
  /** ability_on(db, u) */
  abilityOn(u: Row): boolean;
  /** month_state(db, plan, month, iso)[0] */
  monthState(plan: Row, month: number, iso: string): string;
  /** _all_in(db, plan id, month) */
  allIn(planId: unknown, month: number): [boolean, number, number];
  /** current_plan(db, plan id) */
  currentPlan(planId: unknown): Row | null;
  /** C.month_dates(db, bg, company, fy, month) */
  monthDates(bg: unknown, company: unknown, fy: unknown, month: number): MonthDates | null;
  /** C.review_due_on(db, bg, company, fy, month) */
  reviewDueOn(bg: unknown, company: unknown, fy: unknown, month: number): unknown;
  /** C.signoff_kind(db, bg, company) */
  signoffKind(bg: unknown, company: unknown): string;
  /** C.released_to_exco(db, plan, month) */
  releasedToExco(plan: Row, month: number): boolean;
  /** signoff_state(db, plan, month) */
  signoffState(plan: Row, month: number): Dict;
  /** load_log(db, plan id) */
  loadLog(planId: unknown): Row[];
  /** C.csf_holds(db, user id, role) */
  csfHolds(userId: unknown, role: string): boolean;
  /** C.coord_mode_units(db) */
  coordModeUnits(): Map<string, unknown[]>;
  /** C.csf_open_periods(db, iso, [fy]) */
  csfOpenPeriods(iso: string, fys: readonly unknown[]): Row[];
  /** C.csf_plan_nd_map(db, plan_ids=...): {kpi id: {month: why}}, keyed by the id's text */
  planNdMap(planIds: readonly unknown[]): Record<string, unknown>;
  /** source_module_coord._approved_month_moved_on(approved_at, opens, iso) */
  approvedMonthMovedOn(approvedAt: unknown, opens: readonly string[], iso: string): boolean;
  /** source_module_health.url_tracker(plan id, fy, month) */
  urlTracker(planId: unknown, fy: unknown, month: number): string;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const TYPEERR = "'>' not supported between instances of 'str' and 'NoneType'";

/** d[k]: a missing key is a KeyError, a None dict a TypeError. */
function keyIn(d: unknown, k: string): unknown {
  if (d === null || d === undefined) throw new PyError("TypeError", "'NoneType' object is not subscriptable");
  const o = d as Dict;
  if (!(k in o)) throw new PyError("KeyError", k);
  return o[k];
}

/** `a > b` over a str and what a seam gave: only a str compares (None is a TypeError). */
function gt(a: string, b: unknown): boolean {
  if (typeof b !== "string") throw new PyError("TypeError", TYPEERR);
  return a > b;
}
function ge(a: string, b: unknown): boolean {
  if (typeof b !== "string") throw new PyError("TypeError", TYPEERR);
  return a >= b;
}

/** "%d": a number is cut to its integer part, anything else is a TypeError. */
function dFmt(x: unknown): string {
  if (typeof x !== "number") throw new PyError("TypeError", "%d format: a real number is required");
  return String(Math.trunc(x));
}

/** int(x) as _own_more reads a plan id: a number is cut, a numeric text read, anything else is a ValueError. */
function pyInt(x: unknown): number {
  if (typeof x === "number") return Math.trunc(x);
  if (typeof x === "string" && /^\s*[+-]?\d+\s*$/.test(x)) return Number.parseInt(x, 10);
  throw new PyError("ValueError", "invalid literal for int()");
}

const keysOf = (bus: ReadonlySet<string>): Array<[string, string]> =>
  [...bus].map((k) => JSON.parse(k) as [string, string]).sort((a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]));

/** _seat_plans: the seat's current plans, a unit at a time (sorted), newest year first. */
export function seatPlans(store: BuceoStore, scope: BuceoScope): Row[] {
  const rows: Row[] = [];
  for (const [bg, co] of keysOf(scope.bus)) rows.push(...store.seatPlansOf(bg, co));
  return rows;
}

/** _in_review_items: the unit-months of this seat that are in review, closes first (earliest review-by date, then unit, year, month). */
export function inReviewItems(store: BuceoStore, platform: Names, deps: BuceoDeps, scope: BuceoScope, iso: string): Dict[] {
  const items: Dict[] = [];
  for (const plan of seatPlans(store, scope)) {
    for (const per of store.periodsNotApproved(plan.fy)) {
      const month = per.month as number;
      if (deps.monthState(plan, month, iso) !== "in_review") continue;
      const [, nIn, nTotal] = deps.allIn(plan.id, month);
      const pd = deps.monthDates(plan.business_group, plan.company, plan.fy, month);
      const dueOn = deps.reviewDueOn(plan.business_group, plan.company, plan.fy, month);
      const unit = unitName(platform, plan);
      const mname = monthName(month);
      const due = dshort(dueOn);
      const late = gt(iso, dueOn);
      const mmm = dshort(keyIn(pd, "mmm_on"));
      items.push({ unit, month, mname, fy: plan.fy, in: nIn, total: nTotal, due, due_on: dueOn, late, mmm, pid: plan.id, url: `/csf/review/${String(plan.id)}/${String(plan.fy)}/${String(month)}` });
    }
  }
  items.sort((x, y) => cmp(truthy(x.due_on) ? (x.due_on as string) : "9999-12-31", truthy(y.due_on) ? (y.due_on as string) : "9999-12-31")
    || cmp(x.unit as string, y.unit as string) || (x.fy as number) - (y.fy as number) || (x.month as number) - (y.month as number));
  return items;
}

/** dash_card: the BU CEO's card for the dashboard (what the CSF / My review switch and Ask OneHR read), or null. A GET: it writes nothing; it never raises (the reason is logged). */
export function dashCard(store: BuceoStore, platform: Names, deps: BuceoDeps, u: Row | null): Dict | null {
  if (!deps.csfOn() || u === null || deps.isAdmin(u)) return null;
  try {
    deps.ensureReady();
    if (!deps.csfDoor(u)) return null;
    const scope = deps.csfScope(u);
    if (scope.bus.size === 0 || !deps.abilityOn(u)) return null;
    const items = inReviewItems(store, platform, deps, scope, deps.todayIso());
    if (items.length === 0) return null;
    const main = items[0]!;
    return { main, others: items.slice(1, 4), title: `${String(main.mname)} is ready for your review` };
  } catch {
    try {
      deps.logException("csf review dashboard card");
    } catch {
      // the logger itself failed: the card still never fails
    }
    return null;
  }
}

export interface RailStep { name: string; sub: string; state: string; url?: string; title?: string }

/** bu_rail: the month's steps for csf/_rail.html, in ONE place (every date is the unit's own: month_dates and review_due_on, never `per` straight when the unit has its own). */
export function buRail(deps: BuceoDeps, plan: Row, month: number, per: Dict, state: string, iso: string, coord: boolean, sentOn: string, approvedOn: string, _nIn: number, _nTotal: number, rstep = ""): RailStep[] {
  const own = deps.monthDates(plan.business_group, plan.company, plan.fy, month);
  const md: Dict = truthy(own) ? (own as Dict) : {
    drop_on: keyIn(per, "numbers_due"), owners_by: keyIn(per, "notes_due"), send_on: keyIn(per, "notes_due"), review_on: keyIn(per, "review_due"), mmm_on: keyIn(per, "mmm_on"),
    signoff_on: keyIn(per, "group_view_on"), exco_on: keyIn(per, "group_view_on"),
  };
  const due = deps.reviewDueOn(plan.business_group, plan.company, plan.fy, month);
  const reviewOn = truthy(due) ? due : keyIn(md, "review_on");
  const kind = deps.signoffKind(plan.business_group, plan.company);
  const d = (x: unknown): string => dshort(x);
  const sent = state === "in_review" || state === "approved";
  const names = coord ? ["Drop in the report", "Verify and send"] : ["The owners' numbers", "The owners' notes"];
  const who = coord ? "Coordinator" : "KPI owners";
  const notesOn = coord ? keyIn(md, "send_on") : keyIn(md, "owners_by");
  const reviewLate = state === "in_review" && gt(iso, reviewOn);
  const spec: Array<[string, string, string]> = [];
  const dropSub = `${who} · by ${d(keyIn(md, "drop_on"))}`;
  spec.push([names[0]!, dropSub, sent ? "done" : (gt(iso, keyIn(md, "drop_on")) ? "late" : "now")]);
  const notesSub = sent && truthy(sentOn) ? `${who} · sent ${sentOn}` : `${who} · by ${d(notesOn)}`;
  spec.push([names[1]!, notesSub, sent ? "done" : (gt(iso, notesOn) ? "late" : "next")]);
  const reviewName = kind === "single" ? "Your review and sign-off" : "Your review";
  const reviewSub = rstep === "report" ? "Figures approved · write the report"
    : state === "approved" && truthy(approvedOn) ? `Approved ${approvedOn}`
    : `${reviewLate ? "Was due" : "Approve by"} ${d(reviewOn)}`;
  const reviewState = rstep === "report" ? "here" : state === "approved" ? "done" : (reviewLate ? "late" : (state === "in_review" ? "here" : "next"));
  spec.push([reviewName, reviewSub, reviewState]);
  const mmmSub = d(keyIn(md, "mmm_on"));
  spec.push(["Management meeting", mmmSub, state === "approved" ? (gt(iso, keyIn(md, "mmm_on")) ? "done" : "now") : "next"]);
  if (kind === "units") {
    const so = deps.signoffState(plan, month);
    const released = deps.releasedToExco(plan, month);
    const signed = keyIn(so, "status") === "signed" || released;
    const sub = keyIn(so, "status") === "sent_back" ? "Sent back by your BG CEO" : d(keyIn(md, "signoff_on"));
    spec.push(["BG CEO sign-off", sub, signed ? "done" : (gt(iso, keyIn(md, "signoff_on")) ? "late" : "next")]);
    spec.push(["Copies out", released ? "Group committee, sent on BG CEO sign-off" : "Group committee, on BG CEO sign-off", released ? "done" : "next"]);
  } else {
    const sentOut = state === "approved" && rstep !== "report";
    spec.push(["Copies out", sentOut ? "Group committee, sent on approval" : "Group committee, on approval", sentOut ? "done" : "next"]);
  }
  return spec.map(([name, sub, st]) => ({ name, sub, state: st }));
}

/** _bu_approved_holds: true while an approved unit-month still holds the BU CEO's card, until a check-in window opens after its approval (the coordinator card's own rule). */
export function buApprovedHolds(store: BuceoStore, deps: BuceoDeps, plan: Row, month: number, iso: string): boolean {
  const r = store.approvedRowOf(plan.id, month);
  if (r === null) return false;
  const opens = [...store.openDates()].sort(cmp);
  return !deps.approvedMonthMovedOn(r.approved_at, opens, iso);
}

/** _bu_pick: [plan, month, state] the card is on: the first month in review, else the open month that closes first of the first unit that has one (an approved earlier month holds the card first), else the unit's latest approved month; null when nothing is opened. */
export function buPick(store: BuceoStore, deps: BuceoDeps, scope: BuceoScope, iso: string, reviews: readonly Dict[]): [Row | null, number, string] | null {
  if (reviews.length > 0) return [deps.currentPlan(reviews[0]!.pid), reviews[0]!.month as number, "in_review"];
  const seen = new Set<string>();
  for (const plan of seatPlans(store, scope)) {
    const key = unitKey(plan.business_group, plan.company);
    if (seen.has(key)) continue;
    seen.add(key);
    const last = store.lastApprovedMonth(plan.id);
    for (const per of deps.csfOpenPeriods(iso, [plan.fy])) {
      if (ge(iso, per.opens_on) && deps.monthState(plan, per.month as number, iso) === "open") {
        if (truthy(last) && (last as number) < (per.month as number) && buApprovedHolds(store, deps, plan, last as number, iso)) return [plan, last as number, "approved"];
        return [plan, per.month as number, "open"];
      }
    }
    if (truthy(last)) return [plan, last as number, "approved"];
  }
  return null;
}

/** _bu_log: "Action and decision log": the unit's log, open first by due date, then the latest ten closed; chip Late / This week / Open / Closed, and the header counts. */
export function buLog(deps: BuceoDeps, plan: Row, iso: string): { items: Dict[]; head: string } {
  const log = deps.loadLog(plan.id);
  const [opn, week] = logCounts(log, iso);
  const late = log.filter((l) => keyIn(l, "status") === "open" && truthy(keyIn(l, "due_on")) && (keyIn(l, "due_on") as string) < iso).length;
  const end = PyDate.fromIso(iso).addDays(6).isoformat();
  const items: Dict[] = [];
  let closed = 0;
  for (const l of log) {
    const who = truthy(l.owner_label) ? (l.owner_label as string) : "No owner";
    let chip: string;
    let cls: string;
    if (keyIn(l, "status") === "open") {
      if (truthy(keyIn(l, "due_on")) && (l.due_on as string) < iso) [chip, cls] = ["Late", "red"];
      else if (truthy(l.due_on) && (l.due_on as string) <= end) [chip, cls] = ["This week", "amber"];
      else [chip, cls] = ["Open", ""];
    } else {
      closed += 1;
      if (closed > 10) continue; // the latest ten closed ones; the log has the rest
      [chip, cls] = ["Closed", "green"];
    }
    const name = keyIn(l, "text");
    const kind = keyIn(l, "kind") as string;
    const sub = `${Object.prototype.hasOwnProperty.call(LOG_KIND_LABEL, kind) ? LOG_KIND_LABEL[kind] : kind} · ${who} · ${truthy(keyIn(l, "due_on")) ? `due ${dshort(l.due_on)}` : "no date"}`;
    items.push({ name, sub, chip, cls });
  }
  const head = opn ? `${opn} open${week ? ` · ${week} this week` : ""}${late ? ` · ${late} late` : ""}` : "Nothing open";
  return { items, head };
}

/** _OneSeat: a BU CEO's scope narrowed to the one seat unit picked in the Unit filter: `bus` is that unit only (if it is a seat), everything else is the person's own scope (methods run on it). */
export function oneSeat<S extends BuceoScope>(scope: S, key: string): S {
  const bus = new Set([key].filter((k) => scope.bus.has(k)));
  return new Proxy(scope, {
    get(target, name) {
      if (name === "bus") return bus;
      if (name === "_s") return target;
      if (typeof name === "symbol") return Reflect.get(target, name);
      if (!(name in target)) throw new PyError("AttributeError", `'${target.constructor.name}' object has no attribute '${name}'`);
      const v = (target as unknown as Dict)[name];
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

export interface CeoUf { fy: unknown; month: unknown; rows: Array<Dict> }

/** ceo_reviews: the unit-months a BU CEO of several seats has to review, closes first: every month in_review_items lists, less the open month's units whose sign-off is not the BU CEO's. */
export function ceoReviews(store: BuceoStore, platform: Names, deps: BuceoDeps, scope: BuceoScope, uf: Dict, iso: string): Dict[] {
  const mine = new Set((keyIn(uf, "rows") as Dict[]).filter((r) => truthy(keyIn(r, "review"))).map((r) => keyIn(r, "pid")));
  return inReviewItems(store, platform, deps, scope, iso).filter((it) => {
    const [fy, month] = [keyIn(uf, "fy"), keyIn(uf, "month")]; // the tuple (fy, month) reads both keys
    return it.fy !== fy || it.month !== month || mine.has(it.pid);
  });
}

/** xs[i] on a list: past its end is an IndexError. */
function at<T>(xs: readonly T[], i: number): T {
  if (i >= xs.length) throw new PyError("IndexError", "tuple index out of range");
  return xs[i]!;
}

const ownWord = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** own_entry: the BU CEO home's grey own-work line: [line, url, title] from [(plan, lines)] of the units on show; ["", "", ""] when they own none there or hold no Owner CSF role. */
export function ownEntry(deps: BuceoDeps, u: Row, fy: unknown, month: number, byPlan: ReadonlyArray<readonly [Row, ReadonlyArray<Dict>]>): [string, string, string] {
  if (!deps.csfHolds(u.id, "owner")) return ["", "", ""];
  let own = 0;
  let asked = 0;
  const minePlans: Row[] = [];
  for (const [plan, lines] of byPlan) {
    const mine = lines.filter((ln) => keyIn(ln, "owner_id") === u.id);
    if (mine.length > 0) minePlans.push(plan);
    own += mine.length;
    asked += mine.filter((ln) => keyIn(ln, "state") === "not_in" || ln.state === "sent_back").length;
  }
  if (own === 0) return ["", "", ""];
  const line = `Your ${own} KPI${ownWord(own, "", "s")}: ${asked ? `${asked} figure${ownWord(asked, "", "s")} asked` : "all in"}`;
  const modes = deps.coordModeUnits();
  if (minePlans.some((p) => !modes.has(unitKey(p.business_group, p.company)))) return [line, `/csf/checkin/${dFmt(fy)}/${dFmt(month)}`, "Open your KPIs in the check-in"];
  return [line, deps.urlTracker(minePlans[0]!.id, fy, month), "Open your KPIs in the unit's tracker"];
}

/** _own_all: own_entry over "All my units": the top-level KPIs `u` owns in the seat units on show and each one's state (in / sent_back / not_in), in one query plus one not-due read. */
export function ownAll(store: BuceoStore, deps: BuceoDeps, u: Row, uf: Dict, _iso: string): [string, string, string] { void _iso;
  const pids = (keyIn(uf, "rows") as Dict[]).map((r) => keyIn(r, "pid"));
  if (pids.length === 0 || !deps.csfHolds(u.id, "owner")) return ["", "", ""];
  const month = keyIn(uf, "month") as number;
  const ks = store.ownKpis(month, u.id, pids);
  if (ks.length === 0) return ["", "", ""];
  const have = [...new Set(ks.map((k) => k.plan_id))];
  const plans = new Map(store.plansByIds(have).map((r) => [r.id, r] as const));
  const nd = deps.planNdMap(have);
  const by = new Map<unknown, Dict[]>();
  for (const k of ks) {
    const m = k.m_status as string | null;
    let st = m === "submitted" || m === "approved" ? "in" : m === "sent_back" ? "sent_back" : "not_in";
    if (st !== "sent_back" && (!csfKpiDue(k.frequency, month, truthy(nd[String(k.id)]) ? nd[String(k.id)] : {}) || csfKpiTargetFollow(k))) st = "in";
    if (!by.has(k.plan_id)) by.set(k.plan_id, []);
    by.get(k.plan_id)!.push({ owner_id: k.owner_user_id, state: st });
  }
  return ownEntry(deps, u, keyIn(uf, "fy"), month, pids.filter((pid) => by.has(pid) && plans.has(pid)).map((pid) => [plans.get(pid)!, by.get(pid)!] as const));
}

/** _plural: "1 update", "2 updates". */
export function plural(n: number, word: string): string {
  return `${dFmt(n)} ${word}${n === 1 ? "" : "s"}`;
}

export interface OwnPill { id: string; text: string; url: string; title: string }

/** own_more: the BU CEO home's other grey pills after the KPI one: action plans, indicators and KPIs in other units they own, one pill a kind only when there is something of it. */
export function ownMore(store: BuceoStore, platform: Names, deps: BuceoDeps, u: Row | null, fy: unknown, month: number, shownIn: readonly unknown[] | null | undefined): OwnPill[] {
  const shown = [...new Set(shownIn ?? [])].filter((x) => x !== null && x !== undefined).map(pyInt);
  if (shown.length === 0 || u === null || !deps.csfHolds(u.id, "owner")) return [];
  const modes = deps.coordModeUnits();
  const out: OwnPill[] = [];
  const link = (plans: readonly Row[], what: string): [string, string] => {
    if (plans.some((p) => !modes.has(unitKey(p.business_group, p.company)))) return [`/csf/checkin/${dFmt(fy)}/${dFmt(month)}`, `Open your ${what} in the check-in`];
    return [deps.urlTracker(plans[0]!.id, fy, month), `Open your ${what} in the unit's tracker`];
  };
  const per = store.period(fy, month);
  const mend = per !== null ? monthStartEnd(per)[1].isoformat() : null;
  let aps = store.ownActions(u.id, shown);
  if (mend !== null) aps = aps.filter((a) => (truthy(a.start_on) ? (a.start_on as string) : "") <= mend); // not started yet: not on the month's form
  if (aps.length > 0) {
    const sent = new Set(store.sentActionIds(month, aps.map((a) => a.id)));
    const asked = aps.filter((a) => !sent.has(a.id)).length;
    const [url, title] = link(aps.map((a) => ({ id: a.plan_id, business_group: a.p_bg, company: a.p_co })), "action plans");
    out.push({ id: "csf-bu-own-ap", text: `Your ${plural(aps.length, "action plan")}: ${asked ? `${plural(asked, "update")} asked` : "all in"}`, url, title });
  }
  const inds = store.ownIndicators(u.id, shown);
  if (inds.length > 0) out.push({ id: "csf-bu-own-ind", text: `Your ${plural(inds.length, "indicator")}`, url: deps.urlTracker(inds[0]!.plan_id, fy, month), title: "Open your indicators in the unit's tracker" });
  const els = store.elsewhereKpiPlans(u.id, fy, shown);
  if (els.length > 0) {
    const n = els.reduce((s, r) => s + (r.n as number), 0);
    const where = els.length === 1 ? unitName(platform, els[0]!) : `${els.length} other units`;
    const [url, title] = link(els, "KPIs");
    out.push({ id: "csf-bu-own-else", text: `${plural(n, "KPI")} in ${where}`, url,
      title: els.length === 1 ? `${title} (not on show here)` : `${title}: ${els.map((r) => unitName(platform, r)).join(", ")}` });
  }
  return out;
}

/** bu_all_card: the BU CEO's dashboard card on "All my units": the open month's line, a row a seat unit and Review (n), which opens the FIRST unit waiting. Built from uf: nothing is read here. */
export function buAllCard(uf: Dict, reviews: readonly Dict[] | null = null, own: readonly [string, string, string] = ["", "", ""], more: readonly unknown[] | null = []): Dict {
  const per = { ...(keyIn(uf, "period") as Dict) };
  const rows = keyIn(uf, "rows") as Dict[];
  let nReview: number;
  let reviewUrl: string;
  if (reviews === null) {
    // the open month's rows only
    const first = rows.find((r) => truthy(keyIn(r, "review")));
    nReview = keyIn(uf, "n_review") as number;
    reviewUrl = first !== undefined ? `/csf/review/${dFmt(first.pid)}/${dFmt(keyIn(uf, "fy"))}/${dFmt(keyIn(uf, "month"))}` : "";
  } else {
    nReview = reviews.length;
    reviewUrl = reviews.length > 0 ? (reviews[0]!.url as string) : "";
  }
  const bits = [(keyIn(uf, "mname") as string).slice(0, 3)];
  if (truthy(per.review_due)) bits.push(`review by ${dshort(per.review_due)}`);
  if (nReview) bits.push(`${nReview} to review`);
  bits.push(`${dFmt(keyIn(uf, "n_done"))} of ${dFmt(keyIn(uf, "n"))} approved`);
  return {
    all: true, uf, fy: keyIn(uf, "fy"), mname: keyIn(uf, "mname"), line: bits.join(" · "), rows, n_review: nReview, review_url: reviewUrl,
    grid_url: rows.length > 0 ? `/csf/tracker/${dFmt(rows[0]!.pid)}?unit=all` : "", url: "", month: keyIn(uf, "month"), state: "all",
    own: at(own, 0), own_url: at(own, 1), own_title: at(own, 2), own_more: [...(more ?? [])],
  };
}
