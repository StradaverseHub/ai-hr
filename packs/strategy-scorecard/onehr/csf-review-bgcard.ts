// OneHR CSF port, C4b piece 9c-ii: the BG CEO's card for the CSF side of the dashboard (bg_card). Source: OneHR @ rev-a, source_module_review 3028 (BG_STEPS) and 3115-3308.
// A GET: it writes nothing. Never raises: any failure is logged through deps.logException and the card is null (the dashboard never fails over a card).
// Reads the rows of bg_month_rows (9c-i) and, through seams (each ported on its own or the platform's; the test scripts them and logs every call the same way as the oracle): the CSF switch and
// door, the scope, the admin check, can_signoff, load_lines, onepager.kpi_figures, health.load_world / unit_month / url_bg_for / url_bu, final.load_sections / asks_shown / final_link.
// Real here: the rail, the next step, the unit rows, the "under 80% two months" list, the asks, the latest report, and the three SQL reads (digests, open decisions, sign-offs).
import { dshort } from "./csf-checkin-pure";
import type { Row } from "./csf-checkin-view";
import { PyError, pyRound, pyStr, rowget, truthy, type Dict, type PyDate } from "./csf-py";
import { pyStrip } from "./csf-pytext";
import { type BgRailDeps, type BgRailStore, bgMonthRows, bgSub, daysLate } from "./csf-review-bg";
import { monthName, type ReviewPlatform } from "./csf-review-notify";
import { dayText } from "./csf-review-other";
import { ACH_PROBLEM, csfAchProblem, csfAchText, csfAchTint, csfScoreColour, csfScoreText } from "./csf-score";

export const BG_STEPS = ["Drop in the report", "Verify and send", "BU CEO review", "Your sign-off", "Copies out"] as const;

export interface BgCardStore extends BgRailStore {
  /** SELECT plan_id, month, report_json, report_edited_json, report_approved_json, approved_at FROM csf_digests WHERE plan_id IN (...) */
  digestsOf(planIds: readonly number[]): Row[];
  /** SELECT l.plan_id, l.kind, l.text, l.due_on, l.raised_month, k.number AS kpi_number FROM csf_log l LEFT JOIN csf_kpis_live k ON k.id=l.kpi_id WHERE l.status='open' AND l.kind='decision'
   *  AND l.plan_id IN (...) ORDER BY COALESCE(l.due_on,'9999'), l.id */
  openDecisionsOf(planIds: readonly number[]): Row[];
  /** SELECT plan_id, month, status, signed_at FROM csf_signoffs WHERE plan_id IN (...) */
  signoffsOfPlans(planIds: readonly number[]): Row[];
}

export interface CardScope {
  roles: readonly string[];
  bgs: readonly string[];
}

export interface BgCardDeps extends BgRailDeps {
  /** C.csf_on() */
  csfOn(): boolean;
  /** C.ensure_ready(db) (may throw) */
  ensureReady(): void;
  /** C.csf_door(u, db) */
  csfDoor(u: Row): boolean;
  /** C.csf_scope(u, db) */
  csfScope(u: Row): CardScope;
  /** A.is_admin(u) */
  isAdmin(u: Row): boolean;
  /** can_signoff(db, u, plan) */
  canSignoff(u: Row, plan: Row): boolean;
  /** load_lines(db, plan, month, iso, "approved") */
  loadLines(plan: Row, month: number, iso: string): { lines: Dict[] };
  /** OP.set_proper(A.proper_name): hands the one-pager the platform's name screen */
  setProper(properName: (s: string) => string): void;
  /** OP.kpi_figures(db, plan, month, review): {line id: {due, ach_m, series: [{m, ach}]}} */
  kpiFigures(plan: Row, month: number, review: { lines: Dict[] }): Record<number, Dict>;
  /** HL.load_world(db, scope, fy=, bg=): {units: [{id, approved: [months]}]} */
  loadWorld(scope: CardScope, fy: number, bg: string): { units: Dict[] };
  /** HL.unit_month(unit, month): {score: [score, ...]} */
  unitMonth(unit: Dict, month: number): { score: unknown[] };
  /** HL.url_bg_for(scope, bg) */
  urlBgFor(scope: CardScope, bg: string): string;
  /** HL.url_bu(plan id, month or None) */
  urlBu(planId: unknown, month: number | null): string;
  /** FN.load_sections(report_approved_json or None) */
  loadSections(approvedJson: unknown): unknown;
  /** FN.asks_shown(digest or None, sections, None, open decisions, "approved") */
  asksShown(digest: Row | null, sections: unknown, logOpen: Dict[]): Dict[];
  /** FN.final_link(db, scope, plan, month, iso) (may throw) */
  finalLink(scope: CardScope, plan: Row, month: number, iso: string): string;
  /** A.app.logger.exception(message) */
  logException(message: string): void;
  /** A._today_myt() */
  todayMyt(): PyDate;
}

/** d[k] of a Python dict: a missing key is a KeyError. */
function need(d: unknown, k: string): unknown {
  if (d === null || d === undefined || typeof d !== "object") throw new PyError("TypeError", "not subscriptable");
  const o = d as Dict;
  if (!(k in o)) throw new PyError("KeyError", k);
  return o[k];
}

/** str > date: comparing text with a missing date is a TypeError in Python. */
function after(iso: string, d: unknown): boolean {
  if (typeof d !== "string") throw new PyError("TypeError", "'>' not supported between instances of 'str' and a non-str");
  return iso > d;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const key2 = (a: unknown, b: unknown): string => JSON.stringify([a, b]);
const plural = (n: number): string => (n === 1 ? "" : "s");

/** bg_card: the BG CEO's card for the CSF side of the dashboard, or null (not their card, or it failed: the failure is logged). */
export function bgCard(store: BgCardStore, platform: Pick<ReviewPlatform, "displayCompany" | "displayBg">, deps: BgCardDeps, u: Row | null): Dict | null {
  if (!deps.csfOn() || u === null || deps.isAdmin(u)) return null;
  try {
    deps.ensureReady();
    if (!deps.csfDoor(u) || truthy(rowget(u, "left_at"))) return null;
    const bgRaw = rowget(u, "bgceo_bg");
    const bg = pyStrip(truthy(bgRaw) ? pyStr(bgRaw) : "");
    if (!bg) return null;
    const scope = deps.csfScope(u);
    if (!scope.roles.includes("bg_ceo") || !scope.bgs.includes(bg)) return null;
    const B = bgMonthRows(store, platform, deps, u, bg);
    if (B === null || !Object.values(B.kinds).includes("units")) return null;
    deps.setProper((s) => deps.properName(s));
    const { fy, plans, iso, waiting, month, md_by: mdBy, signoff_on: signoffOn, rows, so_rows: soRows, back_at: backAt, approved_at: approvedAt } = B;
    const mname = monthName(month);
    const pids = plans.map((p) => p.id as number);
    const nUnits = rows.length;
    const nRel = rows.filter((r) => r.step === 4).length;
    const main: Dict | null = waiting.length > 0 ? waiting[0]! : null;
    const dayOf = (v: unknown): string => pyStr(dayText(v, { todayMyt: () => deps.todayMyt() }));
    const approvedAtOf = (pid: unknown, m: number): unknown => approvedAt.get(key2(pid, m));
    const rail: Dict[] = [];
    BG_STEPS.forEach((nm, i) => {
      const at = rows.filter((r) => r.step === i);
      const n = at.length;
      let sub: string;
      let red: boolean;
      let st: string;
      if (i === 4) {
        sub = "Group committee, on your sign-off";
        red = false;
        st = n > 0 ? "done" : "next";
      } else {
        [sub, red] = bgSub(at.map((r) => [r.name as string, r.date as string | null] as const), iso);
        if (n === 0) st = "next";
        else if (i === 3) st = after(iso, signoffOn) ? "late" : "here";
        else st = red ? "late" : "now";
      }
      const step: Dict = { name: nm, sub, state: st, n, red };
      if (i === 3 && n > 0) {
        step.cur = true;
        if (main !== null) {
          step.url = need(main, "url");
          step.title = `Open ${pyStr(need(main, "unit"))}'s ${pyStr(need(main, "mname"))} report to sign off`;
        }
      }
      rail.push(step);
    });
    // ---- the world: scores of every approved month (the BG CEO reads approved months, signed or not)
    const W = deps.loadWorld(scope, fy, bg);
    const Um = new Map<unknown, Dict>(W.units.map((x) => [x.id, x]));
    const healthUrl = deps.urlBgFor(scope, bg);
    const approvedOf = (x: Dict | undefined): number[] => (x === undefined ? [] : (x.approved as number[]));
    const uscore = (pid: unknown, m: number): unknown => {
      const x = Um.get(pid);
      return x !== undefined && approvedOf(x).includes(m) ? deps.unitMonth(x, m).score[0] : null;
    };
    const lastOf = (x: Dict | undefined): number | null => (x !== undefined && approvedOf(x).length > 0 ? Math.max(...approvedOf(x)) : null);
    const cache = new Map<string, [{ lines: Dict[] }, Record<number, Dict>]>();
    const figsOf = (p: Row, m: number): [{ lines: Dict[] }, Record<number, Dict>] => {
      const k = key2(p.id, m);
      if (!cache.has(k)) {
        const rv = deps.loadLines(p, m, iso);
        cache.set(k, [rv, deps.kpiFigures(p, m, rv)]);
      }
      return cache.get(k)!;
    };
    const digests = new Map<string, Row>();
    for (const r of store.digestsOf(pids)) digests.set(key2(r.plan_id, r.month), r);
    const decisions = new Map<unknown, Dict[]>();
    for (const r of store.openDecisionsOf(pids)) {
      if (!decisions.has(r.plan_id)) decisions.set(r.plan_id, []);
      decisions.get(r.plan_id)!.push({ ...r });
    }
    const asksOf = (p: Row, m: number): Dict[] => {
      const dg = digests.get(key2(p.id, m)) ?? null;
      const sec = deps.loadSections(dg !== null ? dg.report_approved_json : null);
      const logOpen = (decisions.get(p.id) ?? []).filter((d) => (truthy(d.raised_month) ? (d.raised_month as number) : 0) <= m);
      return deps.asksShown(dg, sec, logOpen);
    };
    const figOf = (figs: Record<number, Dict>, id: unknown): Dict => {
      const f = figs[id as number];
      return truthy(f) ? f! : {};
    };
    // ---- Your next step
    let nxt: Dict = { eyebrow: "Your next step", title: `Nothing needs you for ${mname}`, sub: "", item: null, others: [], calm: true, can_sign: false, back_url: "", url: "", health: healthUrl };
    if (main !== null) {
      const mp = rows.find((r) => r.id === need(main, "plan_id"))?.plan as Row | undefined;
      if (mp === undefined) throw new PyError("StopIteration", "");
      const mainMonth = need(main, "month") as number;
      const can = deps.canSignoff(u, mp);
      const [rv, figs] = figsOf(mp, mainMonth);
      const nUnder = rv.lines.filter((ln) => truthy(figOf(figs, need(ln, "id")).due) && csfAchProblem(figOf(figs, need(ln, "id")).ach_m)).length;
      const nAsks = asksOf(mp, mainMonth).length;
      const sc = uscore(mp.id, mainMonth);
      const parts = (sc !== null ? [`${csfScoreText(sc)} score`] : []).concat(nUnder > 0 ? [`${nUnder} KPI${plural(nUnder)} under ${ACH_PROBLEM}%`] : [], nAsks > 0 ? [`${nAsks} ask${plural(nAsks)} of EXCO`] : []);
      const pmAt = approvedAtOf(mp.id, mainMonth);
      const othersUnits = rows.filter((r) => r.id !== mp.id && r.kind === "units");
      const pend = othersUnits.find((r) => (r.step as number) < 3) ?? (othersUnits.length > 0 ? othersUnits[0]! : null);
      const sub = `Its BU CEO approved it ${truthy(pmAt) ? dayOf(pmAt) : "earlier"}. Your sign-off sends the copies to Group committee. If a KPI is wrong, send that KPI back to the BU CEO with a note${pend !== null ? `; ${pyStr(pend.name)} won't hold ${pyStr(need(main, "unit"))} back` : ""}.`;
      const others: Dict[] = [];
      for (const w of waiting.slice(1)) {
        const wp = rows.find((r) => r.id === need(w, "plan_id"))?.plan as Row | undefined;
        if (wp === undefined) throw new PyError("StopIteration", "");
        const osc = uscore(wp.id, need(w, "month") as number);
        others.push({
          name: pyStr(need(w, "unit")) + (need(w, "month") === mainMonth ? "" : ` · ${pyStr(need(w, "mname"))}`),
          sub: `ready ${dayOf(need(w, "ready_at"))}`,
          url: need(w, "url"),
          chip: csfScoreText(osc) || "–",
          cls: csfScoreColour(osc) || "",
        });
      }
      const mainSignoff = need(main, "signoff_on");
      nxt = {
        eyebrow: `Your next step · by ${dshort(truthy(mainSignoff) ? mainSignoff : signoffOn)}`,
        title: `Sign off ${pyStr(need(main, "unit"))}'s ${pyStr(need(main, "mname"))} report`,
        sub,
        item: { name: `${pyStr(need(main, "unit"))} · ${pyStr(need(main, "mname"))}`, sub: parts.join(" · "), chip: csfScoreText(sc) || "–", cls: csfScoreColour(sc) || "" },
        others,
        calm: false,
        can_sign: can,
        url: need(main, "url"),
        back_url: `${pyStr(need(main, "url"))}#rv-bgback`,
        health: healthUrl,
      };
    }
    // ---- Your units: a row a unit (no group score)
    const urows: Dict[] = [];
    for (const r of rows) {
      const p = r.plan as Row;
      const pid = r.id as number;
      const so = soRows[pid];
      let late = false;
      let words: string;
      if (r.step === 3) {
        words = `Waiting for your sign-off · by ${dshort(signoffOn)}`;
        late = true;
      } else if (r.step === 4) {
        words = r.kind === "units" && so !== undefined && truthy(so.signed_at) ? `Signed off ${dayOf(so.signed_at)}` : "Sent to Group committee";
      } else if (r.step === 2) {
        if (so !== undefined && so.status === "sent_back") {
          words = "Sent back to the BU CEO" + (truthy(backAt[pid]) ? ` · ${dayOf(backAt[pid])}` : "");
        } else {
          late = truthy(r.date) && after(iso, r.date);
          words = `${mname} with the BU CEO · ` + (late ? `${daysLate(iso, r.date as string)} day${plural(daysLate(iso, r.date as string))} late` : `review by ${dshort(r.date)}`);
        }
      } else {
        // open: with the coordinator (send by its send date) or with the owners (answer by theirs)
        const mdHere = mdBy.get(key2(p.business_group, p.company));
        const mdU = truthy(mdHere) ? (mdHere as Dict) : (mdBy.values().next().value as Dict);
        const d = r.coord ? need(mdU, "send_on") : need(mdU, "owners_by");
        late = truthy(d) && after(iso, d);
        words = `${mname} with ${r.coord ? "the coordinator" : "the owners"} · ${r.coord ? "due" : "answer by"} ${dshort(d)}`;
      }
      const x = Um.get(pid);
      const last = lastOf(x);
      const sc = truthy(last) ? uscore(pid, last as number) : null;
      urows.push({
        name: r.name,
        sub: words,
        red: late,
        url: deps.urlBu(pid, last),
        chip: !truthy(last) ? "No month yet" : csfScoreText(sc) || "–",
        cls: truthy(last) ? csfScoreColour(sc) || "" : "",
        title: truthy(last) ? `Latest approved month: ${monthName(last as number)}` : "",
      });
    }
    // ---- Under 80% two months running (a unit's latest approved month and the month before it, both approved)
    const watch: Dict[] = [];
    const asks: Dict[] = [];
    for (const r of rows) {
      const p = r.plan as Row;
      const x = Um.get(r.id);
      if (x === undefined || approvedOf(x).length === 0) continue;
      const last = Math.max(...approvedOf(x));
      if (approvedOf(x).includes(last - 1)) {
        const [rv, figs] = figsOf(p, last);
        for (const ln of rv.lines) {
          const by = new Map<unknown, Dict>();
          for (const s of (figOf(figs, need(ln, "id")).series ?? []) as Dict[]) by.set(need(s, "m"), s);
          const a1 = by.get(last);
          const a0 = by.get(last - 1);
          if (truthy(a1) && truthy(a0) && need(a1, "ach") !== null && need(a0, "ach") !== null && csfAchProblem(need(a1, "ach")) && csfAchProblem(need(a0, "ach"))) {
            const ach1 = need(a1, "ach") as number;
            watch.push({
              tag: `KPI ${pyStr(need(ln, "number"))}`,
              name: need(ln, "name"),
              sub: `${pyStr(r.name)} · ${pyStr(need(ln, "owner_label"))}`,
              two: `${monthName(last - 1).slice(0, 3)} ${csfAchText(need(a0, "ach"))} · ${monthName(last).slice(0, 3)} ${csfAchText(ach1)}`,
              chip: csfAchText(ach1),
              cls: csfAchTint(ach1),
              _v: pyRound(ach1, 4),
            });
          }
        }
      }
      for (const a of asksOf(p, last)) {
        let link: string;
        try {
          link = deps.finalLink(scope, p, last, iso);
        } catch {
          link = "";
        }
        asks.push({ unit: r.name, mname: monthName(last), text: need(a, "text"), url: link, _m: last });
      }
    }
    watch.sort((a, b) => (a._v as number) - (b._v as number) || cmp(a.sub as string, b.sub as string) || cmp(a.tag as string, b.tag as string));
    asks.sort((a, b) => (b._m as number) - (a._m as number) || cmp(a.unit as string, b.unit as string));
    // ---- The latest report (card 3 and the units drawer): each unit's latest approved month, counts only (no group score)
    const signed = new Map<string, Row>();
    for (const r of store.signoffsOfPlans(pids)) signed.set(key2(r.plan_id, r.month), r);
    const repRows: Dict[] = [];
    let repM = 0;
    for (const r of rows) {
      const last = lastOf(Um.get(r.id));
      repM = Math.max(repM, last ?? 0);
      if (last === null || last === 0) continue;
      const sc = uscore(r.id, last);
      const sg = signed.get(key2(r.id, last));
      const done = (sg !== undefined && sg.status !== "sent_back" && truthy(sg.signed_at)) || (r.step === 4 && last === month);
      const nW = watch.filter((w) => (w.sub as string).startsWith(`${pyStr(r.name)} · `)).length;
      const nA = asks.filter((a) => a.unit === r.name).length;
      const apAt = approvedAtOf(r.id, last);
      const bits = [done && sg !== undefined && truthy(sg.signed_at) ? `Signed off ${dayOf(sg.signed_at)}` : truthy(apAt) ? `Approved ${dayOf(apAt)}` : "Approved"];
      bits.push(`${nW} under ${ACH_PROBLEM}% two months`);
      if (nA > 0) bits.push(`${nA} EXCO request${plural(nA)}`);
      repRows.push({
        name: r.name, month: last, mname: monthName(last), sub: bits.join(" · "), chip: csfScoreText(sc) || "–", cls: csfScoreColour(sc) || "", url: deps.urlBu(r.id, last), done, n_watch: nW, n_asks: nA,
      });
    }
    let rep: Dict | null = null;
    if (repM !== 0) {
      const cur = repRows.filter((x) => x.month === repM);
      rep = {
        month: repM, mname: monthName(repM), rows: cur, all: [...repRows].sort((a, b) => (b.month as number) - (a.month as number) || cmp(a.name as string, b.name as string)), n_units: nUnits,
        n_done: cur.filter((x) => x.done).length, n_watch: watch.length, n_asks: asks.length, all_done: cur.length > 0 && cur.every((x) => x.done) && cur.length === nUnits,
      };
    }
    return {
      fy, bg, group: platform.displayBg(bg) || bg, month, rep, mname, head_end: `${nRel} of ${nUnits} units signed off`, rail, n_units: nUnits, n_released: nRel, next: nxt, units: urows, watch, asks, health: healthUrl,
      waiting, n_wait: waiting.length, main, signoff_on: signoffOn, steps: rows.map((r) => r.step),
    };
  } catch {
    // the dashboard never fails over the CSF card; the reason is logged
    try {
      deps.logException("csf bg ceo dashboard card");
    } catch {
      /* the log itself failed: nothing to do */
    }
    return null;
  }
}
