// OneHR CSF port, C4b piece 8b-i: pending_parts, the batched read of what waits on each person TODAY, and what it reads that no earlier piece ported:
// source_module's _CUR_PLAN_SQL (CUR_PLAN in csf-checkin-work.ts), month_dates_group, signoff_kinds, csf_open_periods, and the platform's buceo_holders (a store method).
// Source: OneHR @ rev-a. source_module_review: pending_parts 1662; source_module: _CUR_PLAN_SQL 989, month_dates_group 1023, signoff_kinds 1052, csf_open_periods 2651;
//   the platform: buceo_holders 11369.
// Rules kept from S (privacy: WHO is reminded): owners and coordinators 3 calendar days before the owners' date and on it; a BU CEO every day from the review-by date until the month is
// approved (and not while the unit is with its coordinator for Lock and submit); a BG CEO on the sign-off date; everyone still pending again 2 calendar days before Group committee. An owner's or
// a coordinator's part goes only to someone holding that CSF role (one read a run per role: `givenHolders`). Reads are batched a month, never one a person. A GET: it writes nothing.
import { type CheckinSyncStore, coordLocks, kpisInRows } from "./csf-checkin-sync";
import { MONTH_NAMES, dshort } from "./csf-checkin-pure";
import { CUR_PLAN, coordModeUnits, unitKey } from "./csf-checkin-work";
import { csfPlanNdMap, type Row } from "./csf-checkin-view";
import { csfKpiDue } from "./csf-periods";
import { csfKpiTargetFollow } from "./csf-score";
import { type PyDate, PyError, truthy } from "./csf-py";
import { pyStrip, pySplit } from "./csf-pytext";
import { type MonthDates, mergeDates, type ReviewPlatform, type ReviewStore, unitName } from "./csf-review-notify";
import { type PendingDeps, type PendingParts, daysBack, isoD } from "./csf-review-pending";

export { CUR_PLAN };

export interface PartsStore extends ReviewStore, CheckinSyncStore {
  /** SELECT p.* FROM csf_plans p WHERE <CUR_PLAN> (no ORDER BY: table order) */
  currentPlanRows(): Row[];
  /** SELECT id, bgceo_bg FROM users WHERE bgceo_bg IS NOT NULL AND bgceo_bg!='' AND role!='admin' AND left_at IS NULL */
  bgceoUsers(): Row[];
  /** SELECT business_group, company, user_id FROM buceo_seats */
  buceoSeats(): Row[];
  /** A.buceo_holders: SELECT s.business_group sbg, s.company sco, u.* FROM buceo_seats s JOIN users u ON u.id=s.user_id: {unitKey(bg, company): the user row} */
  buceoHolders(): Map<string, Row>;
  /** SELECT * FROM csf_periods WHERE status!='approved' [AND fy IN (...)] (every year when `fys` is null) */
  periodsNotApproved(fys: readonly unknown[] | null): Row[];
  /** SELECT * FROM csf_periods cp WHERE cp.status='approved' AND cp.fy IN (...) AND EXISTS (SELECT 1 FROM csf_signoffs so WHERE so.fy=cp.fy AND so.month=cp.month AND so.status='waiting'
   *  AND so.plan_id IN (...)) ORDER BY cp.fy DESC, cp.month DESC LIMIT 4 */
  approvedWaitingPeriods(fys: readonly unknown[], planIds: readonly unknown[]): Row[];
  /** SELECT DISTINCT p.company FROM csf_plans p WHERE p.business_group=? AND p.fy=? AND <CUR_PLAN> ORDER BY p.company */
  groupUnitCompanies(bg: unknown, fy: unknown): unknown[];
  /** SELECT * FROM csf_unit_dates WHERE business_group=? AND fy=? AND month=? */
  unitDatesOfGroup(bg: unknown, fy: unknown, month: number): Row[];
  /** SELECT plan_id, status FROM csf_plan_months WHERE month=? AND plan_id IN (...) */
  planMonthStatuses(month: number, planIds: readonly unknown[]): Row[];
  /** SELECT plan_id, status FROM csf_signoffs WHERE month=? AND plan_id IN (...) */
  signoffStatuses(month: number, planIds: readonly unknown[]): Row[];
  /** SELECT k.id, k.plan_id, k.number, k.name, k.frequency, k.owner_user_id, k.is_gate, k.threshold, k.target, k.sort, mo.status, mo.actual, mo.explanation FROM csf_kpis_live k
   *  LEFT JOIN csf_months mo ON mo.kpi_id=k.id AND mo.month=? WHERE k.parent_kpi_id IS NULL AND k.plan_id IN (...) ORDER BY k.plan_id, k.sort, k.id */
  monthKpis(month: number, planIds: readonly unknown[]): Row[];
  /** SELECT a.id, a.plan_id, a.number, a.name, a.owner_user_id, a.start_on, a.status, (SELECT 1 FROM csf_action_updates u WHERE u.action_id=a.id AND u.month=?) AS upd,
   *  (SELECT 1 FROM csf_action_updates u WHERE u.action_id=a.id AND u.month<? AND u.pct_done>=100) AS met FROM csf_actions_live a WHERE a.plan_id IN (...) ORDER BY a.plan_id, a.sort, a.id */
  monthActions(month: number, planIds: readonly unknown[]): Row[];
  /** SELECT plan_id, kind, item_id FROM csf_owner_inputs WHERE month=? AND plan_id IN (...) */
  ownerInputs(month: number, planIds: readonly unknown[]): Row[];
}

export interface PartsPlatform extends ReviewPlatform {
  /** C.csf_given_holders(db, role, uids): the ids of `uids` holding that CSF role (csfGivenHolders, csf-access.ts; one read a run per role) */
  givenHolders(role: string, uids: number[]): Set<number>;
}

const PN_AP_DONE: readonly string[] = ["done", "closed", "dropped", "cancelled"];

/** month_dates_group: {unitKey(bg, company): month_dates} for every unit of the group that has a current plan in the year, batched; empty when csf_periods has no such month. */
export function monthDatesGroup(store: PartsStore, bg: unknown, fy: unknown, month: number): Map<string, MonthDates> {
  const out = new Map<string, MonthDates>();
  const period = store.periodRow(fy, month);
  if (period === null) return out;
  const units = store.groupUnitCompanies(bg, fy);
  const rows = new Map<unknown, Row>();
  for (const r of store.unitDatesOfGroup(bg, fy, month)) rows.set(r.company, r);
  const group = store.groupDatesRow(bg, fy, month);
  for (const c of units) out.set(unitKey(bg, c), mergeDates(period, rows.get(c) ?? null, group));
  return out;
}

/** signoff_kinds: {plan id: "none" | "single" | "units"} for many plans at once, from two reads (the BG CEOs by group, every held BU CEO seat). */
export function signoffKinds(store: PartsStore, plansIn: Iterable<Row>): Map<number, "none" | "single" | "units"> {
  const plans = [...plansIn];
  const out = new Map<number, "none" | "single" | "units">();
  if (plans.length === 0) return out;
  const bgceos = new Map<unknown, Set<unknown>>();
  for (const r of store.bgceoUsers()) {
    if (!bgceos.has(r.bgceo_bg)) bgceos.set(r.bgceo_bg, new Set());
    bgceos.get(r.bgceo_bg)!.add(r.id);
  }
  const holders = new Map<string, unknown>();
  for (const r of store.buceoSeats()) holders.set(unitKey(r.business_group, r.company), r.user_id);
  for (const p of plans) {
    const ids = bgceos.get(p.business_group);
    if (ids === undefined || ids.size === 0) out.set(p.id as number, "none");
    else {
      const holder = holders.get(unitKey(p.business_group, p.company));
      out.set(p.id as number, holder !== undefined && holder !== null && ids.has(holder) ? "single" : "units");
    }
  }
  return out;
}

const cmp = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0);

/** csf_open_periods: the months a check-in can be on today, in the ONE order every reader picks from (still open, then closed-not-approved, each closes-first). */
export function csfOpenPeriods(store: PartsStore, iso: string, fys: readonly unknown[] | null, limit = 4): Row[] {
  if (fys !== null && fys.length === 0) return [];
  const rows = store.periodsNotApproved(fys);
  const opened = rows.filter((r) => {
    if (r.status === "open" || r.status === "in_review") return true;
    if (r.opens_on === null || r.opens_on === undefined) throw new PyError("TypeError", "'>=' not supported between instances of 'str' and 'NoneType'");
    return iso >= (r.opens_on as string);
  });
  opened.sort((a, b) => cmp(b.fy as number, a.fy as number) || cmp(b.month as number, a.month as number));
  const cut = truthy(limit) ? opened.slice(0, limit) : opened;
  const nd = (r: Row): string => (truthy(r.notes_due) ? (r.notes_due as string) : "");
  return [...cut].sort((a, b) => cmp(iso <= nd(a) ? 0 : 1, iso <= nd(b) ? 0 : 1) || cmp(nd(a), nd(b)) || cmp(a.fy as number, b.fy as number) || cmp(a.month as number, b.month as number));
}

type Part = { owner: Array<Record<string, unknown>>; coord: Array<Record<string, unknown>>; buceo: Array<Record<string, unknown>>; bgceo: Array<Record<string, unknown>> };

/** pending_parts: {user id: parts} of what waits on each person TODAY; `uid` keeps only that person's part (the recheck). A GET: it writes nothing. */
export function pendingParts(store: PartsStore, platform: PartsPlatform, today: PyDate, uid?: unknown): Map<number, PendingParts> {
  const iso = today.isoformat();
  const out = new Map<number, Part>();
  const part = (u: number, key: keyof Part): Array<Record<string, unknown>> => {
    let e = out.get(u);
    if (e === undefined) {
      e = { owner: [], coord: [], buceo: [], bgceo: [] };
      out.set(u, e);
    }
    return e[key];
  };

  const plans = store.currentPlanRows();
  if (plans.length === 0) return new Map();
  const byFy = new Map<unknown, Row[]>();
  for (const p of plans) {
    if (!byFy.has(p.fy)) byFy.set(p.fy, []);
    byFy.get(p.fy)!.push(p);
  }
  const modes = coordModeUnits(store);
  const kinds = signoffKinds(store, plans);
  const bgceos = new Map<unknown, number[]>();
  for (const r of store.bgceoUsers()) {
    if (!bgceos.has(r.bgceo_bg)) bgceos.set(r.bgceo_bg, []);
    bgceos.get(r.bgceo_bg)!.push(r.id as number);
  }
  const periods = [...csfOpenPeriods(store, iso, [...byFy.keys()], 4)];
  // a month turns 'approved' once every unit is, BEFORE the BG CEO signs: csf_open_periods drops it, so the sign-off and pre-EXCO parts also read the approved months whose sign-off is still waiting
  const curIds = plans.map((p) => p.id);
  periods.push(...store.approvedWaitingPeriods([...byFy.keys()], curIds));
  const holders = store.buceoHolders();   // every held BU CEO seat, one read a run
  for (const per of periods) {
    const fy = per.fy;
    const m = per.month as number;
    const fplans = byFy.get(fy) ?? [];
    const pids = fplans.map((p) => p.id);
    if (pids.length === 0) continue;
    const dates = new Map<string, MonthDates>();
    for (const bg of [...new Set(fplans.map((p) => p.business_group as string))].sort()) {
      for (const [k, v] of monthDatesGroup(store, bg, fy, m)) dates.set(k, v);
    }
    const pmst = new Map<unknown, unknown>(store.planMonthStatuses(m, pids).map((r) => [r.plan_id, r.status]));
    const signed = new Map<unknown, unknown>(store.signoffStatuses(m, pids).map((r) => [r.plan_id, r.status]));
    const nd = csfPlanNdMap(store, pids);
    const locks = coordLocks(store, pids);   // a coordinator unit's month is not with its BU CEO until Lock and submit
    const kpis = store.monthKpis(m, pids);
    const aps = store.monthActions(m, pids);
    const ois = new Set(store.ownerInputs(m, pids).map((r) => `${String(r.plan_id)}|${String(r.kind)}|${String(r.item_id)}`));
    const mend = String(truthy(per.month_end) ? per.month_end : "9999-12-31").slice(0, 10);   // the period's own month end (a financial year need not be the calendar year)
    const kpBy = new Map<unknown, Row[]>();
    const apBy = new Map<unknown, Row[]>();
    for (const k of kpis) {
      if (!kpBy.has(k.plan_id)) kpBy.set(k.plan_id, []);
      kpBy.get(k.plan_id)!.push(k);
    }
    for (const a of aps) {
      if (!apBy.has(a.plan_id)) apBy.set(a.plan_id, []);
      apBy.get(a.plan_id)!.push(a);
    }
    const mname = MONTH_NAMES[m - 1];
    const bgTally = new Map<unknown, Array<[string, "waiting" | "not_approved"]>>();
    for (const p of fplans) {
      const key = unitKey(p.business_group, p.company);
      const d = dates.get(key);
      if (d === undefined || !truthy(d)) continue;
      const status = pmst.has(p.id) ? pmst.get(p.id) : "open";
      const excoD = isoD(d.exco_on);
      const excoDay = excoD !== null && iso === daysBack(excoD, 2).isoformat();
      if (kinds.get(p.id as number) === "units" && (iso === String(truthy(d.signoff_on) ? d.signoff_on : "").slice(0, 10) || excoDay)) {
        if (!bgTally.has(p.business_group)) bgTally.set(p.business_group, []);
        const t = bgTally.get(p.business_group)!;
        if (status === "approved" && signed.get(p.id) === "waiting") t.push([unitName(platform, p), "waiting"]);
        else if (status !== "approved") t.push([unitName(platform, p), "not_approved"]);
      }
      if (status === "approved") continue;
      const unit = unitName(platform, p);
      const ob = isoD(d.owners_by);
      const lineDay = excoDay || (ob !== null && (iso === daysBack(ob, 3).isoformat() || iso === ob.isoformat()));
      if (lineDay) {
        const coords = modes.get(key) ?? [];   // the unit's coordinators (several a unit)
        const mine = new Map<number, string[]>();
        let nDue = 0;
        let nOpen = 0;
        let nSoft = 0;   // due KPIs with only a remark in (no figure, not sent): never "ready to lock"
        for (const k of kpBy.get(p.id) ?? []) {
          if (csfKpiTargetFollow(k) || !csfKpiDue(k.frequency, m, nd[String(k.id)] ?? null)) continue;
          nDue += 1;
          const sent = k.status === "submitted" || k.status === "approved" || (k.actual !== null && k.actual !== undefined);
          const filled = sent || pyStrip(truthy(k.explanation) ? String(k.explanation) : "") !== "";
          if (filled) {
            if (!sent) nSoft += 1;
            continue;
          }
          nOpen += 1;
          if (truthy(k.owner_user_id) && (coords.length === 0 || !ois.has(`${String(p.id)}|kpi|${String(k.id)}`)) && !coords.includes(k.owner_user_id)) {
            const o = k.owner_user_id as number;
            if (!mine.has(o)) mine.set(o, []);
            mine.get(o)!.push(`KPI ${truthy(k.number) ? String(k.number) : ""} ${truthy(k.name) ? String(k.name) : ""}`);
          }
        }
        for (const a of apBy.get(p.id) ?? []) {
          if (PN_AP_DONE.includes(truthy(a.status) ? (a.status as string) : "") || String(truthy(a.start_on) ? a.start_on : "") > mend || truthy(a.met)) continue;
          nDue += 1;
          if (truthy(a.upd)) continue;
          nOpen += 1;
          if (truthy(a.owner_user_id) && (coords.length === 0 || !ois.has(`${String(p.id)}|ap|${String(a.id)}`)) && !coords.includes(a.owner_user_id)) {
            const o = a.owner_user_id as number;
            if (!mine.has(o)) mine.set(o, []);
            mine.get(o)!.push(`Action plan ${truthy(a.number) ? String(a.number) : ""} ${truthy(a.name) ? String(a.name) : ""}`);
          }
        }
        const lk = locks.get(p.id as number);
        const handed = status === "in_review" || (lk !== undefined && lk.has(m));   // locked and submitted: owners' and coordinators' parts are done
        if (!handed) {
          for (const [u, lines] of mine) part(u, "owner").push({ unit, key, month: mname, lines: lines.map((x) => pySplit(x).join(" ")) });
          if (nOpen) {
            for (const cu of coords) part(cu as number, "coord").push({ unit, key, month: mname, open: nOpen, due: nDue });
          } else if (nDue && !nSoft && lk !== undefined) {
            for (const cu of coords) part(cu as number, "coord").push({ unit, key, month: mname, ready: true });   // every due line has its figure in, not yet locked and submitted
          }
        }
      }
      const rv = isoD(d.review_on);
      const lk2 = locks.get(p.id as number);
      const withCoord = lk2 !== undefined && !lk2.has(m) && status !== "in_review";   // not locked and submitted yet: the BU CEO cannot act
      if (((rv !== null && iso >= rv.isoformat()) || excoDay) && !withCoord) {
        const holder = holders.get(key);
        if (holder !== undefined) {
          const [nIn, nTotal] = kpisInRows(kpBy.get(p.id) ?? [], m, nd);   // the month's KPIs and not-due map, read once above
          part(holder.id as number, "buceo").push({ unit, key, month: mname, in: nIn, total: nTotal, late: rv !== null && iso > rv.isoformat(), due: rv !== null ? dshort(rv.isoformat()) : "" });
        }
      }
    }
    for (const [bg, rows] of bgTally) {
      const waiting = rows.filter(([, s]) => s === "waiting").map(([u]) => u);
      const notap = rows.filter(([, s]) => s === "not_approved").length;
      if (rows.length === 0) continue;
      for (const u of bgceos.get(bg) ?? []) part(u, "bgceo").push({ group: platform.displayBg(bg), month: mname, waiting: waiting.length, units: waiting, not_approved: notap });
    }
  }
  // role AND link: an owner's or a coordinator's part goes only to someone holding that CSF role, so no email points at a page that would refuse them.
  // ONE read a run for each role; a person left with nothing gets no email.
  for (const key of ["owner", "coord"] as const) {
    const has = [...out].filter(([, d]) => d[key].length > 0).map(([u]) => u);
    const ok = platform.givenHolders(key, has);
    for (const u of has) if (!ok.has(u)) out.get(u)![key] = [];
  }
  const kept = new Map<number, Part>([...out].filter(([, d]) => d.owner.length + d.coord.length + d.buceo.length + d.bgceo.length > 0));
  if (uid !== undefined && uid !== null) return kept.has(uid as number) ? new Map([[uid as number, kept.get(uid as number)!]]) : new Map();
  return kept;
}

/** The `PendingDeps` seam of csf-review-pending.ts, over this store (8b-ii's pendingSend, csfPendingAuto, pendingRecheck and pendingDatesMoved take it). */
export function pendingDepsOf(store: PartsStore, platform: PartsPlatform): PendingDeps {
  return { pendingParts: (today, uid) => pendingParts(store, platform, today, uid) };
}
