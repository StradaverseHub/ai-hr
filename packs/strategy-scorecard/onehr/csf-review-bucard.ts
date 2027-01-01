// OneHR CSF port, C4b piece 9b-ii: the BU CEO's card for the CSF side of the dashboard (bu_card). Source: OneHR @ rev-a, source_module_review 2831-3022.
// A GET: it writes nothing. Never raises: any failure is logged through deps.logException and the card is null (the dashboard never fails over a card).
// Builds on 9b-i (csf-review-buceo.ts: buRail, buPick, inReviewItems, ceoReviews, ownEntry, ownAll, ownMore, buAllCard, oneSeat) and the review page's readers. Seams (each ported on its own or the
// platform's; the test scripts them and logs every call the same way as the oracle): CK.coord_locks, load_lines, onepager.set_proper / kpi_figures, health.load_world / unit_month / url_bu,
// final.final_link, url_for("csf_final_pop"), plus 9b-i's seams. Real here: report_is_approved, _holder_words, csf_score_text / csf_score_colour / csf_ach_problem, day_text, dshort and the three SQL reads.
import { dshort } from "./csf-checkin-pure";
import type { Row } from "./csf-checkin-view";
import { unitKey } from "./csf-checkin-work";
import { PyError, pyStr, truthy, type Dict } from "./csf-py";
import { type BuceoDeps, type BuceoScope, type BuceoStore, buAllCard, buPick, buRail, ceoReviews, inReviewItems, oneSeat, ownAll, ownEntry, ownMore } from "./csf-review-buceo";
import { holderWords } from "./csf-review-layout";
import { monthName, type ReviewPlatform, unitName } from "./csf-review-notify";
import { dayText } from "./csf-review-other";
import { reportIsApproved } from "./csf-review-state";
import { ACH_PROBLEM, csfAchProblem, csfScoreColour, csfScoreText } from "./csf-score";
import type { PyDate } from "./csf-py";

type Names = Pick<ReviewPlatform, "displayCompany" | "displayBg">;

export interface BuCardStore extends BuceoStore {
  /** SELECT month, status, approved_at FROM csf_plan_months WHERE plan_id=? */
  planMonthsOf(planId: unknown): Row[];
  /** SELECT MAX(m.submitted_at) AS at FROM csf_months m JOIN csf_kpis_live k ON k.id=m.kpi_id WHERE k.plan_id=? AND m.month=? (the one row it always returns) */
  lastSubmittedAt(planId: unknown, month: number): Row | null;
  /** _digest_row: SELECT * FROM csf_digests WHERE plan_id=? AND month=? */
  digestRow(planId: unknown, month: number): Row | null;
}

export interface BuCardScope extends BuceoScope {
  readonly bgs: readonly unknown[];
  readonly board: unknown;
}

export interface BuCardDeps extends Omit<BuceoDeps, "csfScope"> {
  csfScope(u: Row): BuCardScope;
  /** load_lines(db, plan, month, iso, state) */
  loadLines(plan: Row, month: number, iso: string, state: string): { lines: Dict[]; score?: unknown };
  /** OP.set_proper(A.proper_name) */
  setProper(properName: (s: string) => string): void;
  properName(s: string): string;
  /** OP.kpi_figures(db, plan, month, review) */
  kpiFigures(plan: Row, month: number, review: { lines: Dict[] }): Record<number, Dict>;
  /** CK.coord_locks(db, [plan id]): {plan id: set of locked months} */
  coordLocks(planIds: readonly unknown[]): Map<number, Set<number>>;
  /** HL.load_world(db, scope, plan_id=): {units: [{id}]} */
  loadWorld(scope: BuCardScope, planId: unknown): { units: Dict[] };
  /** HL.unit_month(unit, month): {score} */
  unitMonth(unit: Dict, month: number): { score: unknown[] | null };
  /** HL.url_bu(plan id, month) */
  urlBu(planId: unknown, month: number): string;
  /** FN.final_link(db, scope, plan, month, iso) (may throw) */
  finalLink(scope: BuCardScope, plan: Row, month: number, iso: string): string;
  /** url_for("csf_final_pop", pid=, fy=, month=) */
  urlFinalPop(pid: unknown, fy: unknown, month: number): string;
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

/** a BU CEO's pick of a seat: the (bg, company) pair, as the scope keys it */
const seatKeyOf = (x: unknown): string => {
  if (!Array.isArray(x)) throw new PyError("TypeError", "unhashable type");
  return unitKey(x[0], x[1]);
};
const orStr = (v: unknown, d: string): unknown => (truthy(v) ? v : d);
const val = (sc: unknown): unknown => (sc !== null && sc !== undefined ? (sc as unknown[])[0] : null);

/** bu_card: the BU CEO's simplified home for the CSF side of the dashboard, or null. `base` of S (dash_card's answer) is unused by S's body and so is not taken. */
export function buCard(store: BuCardStore, platform: Names, deps: BuCardDeps, u: Row | null, uf: Dict | null = null): Dict | null {
  if (!deps.csfOn() || u === null || deps.isAdmin(u)) return null;
  try {
    deps.ensureReady();
    if (!deps.csfDoor(u)) return null;
    const scope = deps.csfScope(u);
    if (scope.bus.size === 0 || !deps.abilityOn(u)) return null;
    const iso = deps.todayIso();
    const bdeps = deps as unknown as BuceoDeps;
    let reviews: Dict[];
    let pick: [Row | null, number, string] | null;
    if (uf !== null && uf.role === "ceo") {
      // Python: `uf["pick"] == "all" or uf["unit"] not in scope.bus`: the pick is read first (a missing key raises), the unit only for another pick;
      // unit_filter sets unit None for "all", and None is not in the seats, so it too goes to the all-units card
      const pickAll = need(uf, "pick") === "all";
      const unitV = pickAll ? null : need(uf, "unit");
      const seatKey = pickAll || unitV === null ? "" : seatKeyOf(unitV);
      if (pickAll || unitV === null || !scope.bus.has(seatKey)) {
        return buAllCard(uf, ceoReviews(store, platform, bdeps, scope, uf, iso), ownAll(store, bdeps, u, uf, iso),
          ownMore(store, platform, bdeps, u, need(uf, "fy"), need(uf, "month") as number, (need(uf, "rows") as Dict[]).map((r) => need(r, "pid"))));
      }
      const seat = oneSeat(scope, seatKey);
      reviews = inReviewItems(store, platform, bdeps, seat, iso);
      pick = buPick(store, bdeps, seat, iso, reviews);
    } else {
      uf = null;
      reviews = inReviewItems(store, platform, bdeps, scope, iso);
      pick = buPick(store, bdeps, scope, iso, reviews);
    }
    if (pick === null || pick[0] === null) return null;
    const [plan, month, state] = pick as [Row, number, string];
    const fy = plan.fy;
    const pid = plan.id;
    const rstep = deps.monthState(plan, month, iso) === "approved" && !reportIsApproved(store.digestRow(pid, month)) ? "report" : "";
    const per = store.period(fy, month);
    if (per === null) return null;
    deps.setProper((s) => deps.properName(s));
    const mname = monthName(month);
    const coord = truthy(deps.coordModeUnits().get(unitKey(plan.business_group, plan.company)));
    const [, nIn, nTotal] = deps.allIn(pid, month);
    const pm = new Map<number, Row>();
    for (const r of store.planMonthsOf(pid)) pm.set(r.month as number, r);
    const approved = [...pm.entries()].filter(([, r]) => r.status === "approved").map(([m]) => m).sort((a, b) => a - b);
    const sentRow = store.lastSubmittedAt(pid, month);
    const dayOf = (v: unknown): string => pyStr(dayText(v, { todayMyt: () => deps.todayMyt() }));
    const sentOn = sentRow !== null && truthy(sentRow.at) ? dayOf(sentRow.at) : "";
    const pmHere = pm.get(month);
    const approvedOn = state === "approved" && pmHere !== undefined && truthy(pmHere.approved_at) ? dayOf(pmHere.approved_at) : "";
    const rail = buRail(bdeps, plan, month, per, state, iso, coord, sentOn, approvedOn, nIn, nTotal, rstep) as unknown as Dict[];
    const url = `/csf/review/${pyStr(pid)}/${pyStr(fy)}/${month}`;
    if (state === "in_review" || state === "approved") {
      rail[2]!.url = url;
      rail[2]!.title = `Open the ${mname} review`;
    }
    const rdo = deps.reviewDueOn(plan.business_group, plan.company, fy, month);
    const reviewOn = truthy(rdo) ? rdo : per.review_due;
    const late = state === "in_review" && after(iso, reviewOn);
    const lastAp = approved.length > 0 ? approved[approved.length - 1]! : null;
    let report: Dict | null = null;
    if (lastAp !== null && lastAp !== 0) {
      const link = deps.finalLink(scope, plan, lastAp, iso);
      if (truthy(link)) report = { url: link, mname: monthName(lastAp) };
    }
    // ---- the month's lines: the review page's own load_lines
    const rv = deps.loadLines(plan, month, iso, state);
    const live = state === "in_review" || state === "approved";
    const figs: Record<number, Dict> = live ? deps.kpiFigures(plan, month, rv) : {};
    let nUnder = 0;
    let nBack = 0;
    if (live) {
      for (const ln of need(rv, "lines") as Dict[]) {
        const f = figs[need(ln, "id") as number];
        const fg: Dict = truthy(f) ? f! : {};
        if (truthy(fg.due) && csfAchProblem(fg.ach_m)) nUnder += 1;
        if (need(ln, "state") === "sent_back") nBack += 1;
      }
    }
    // ---- 'Held back by'
    const held: Dict[] = [];
    if (state === "open") {
      const locked = (deps.coordLocks([pid]).get(pid as number) ?? new Set<number>()).has(month);
      for (const ln of need(rv, "lines") as Dict[]) {
        const tag = `KPI ${pyStr(need(ln, "number"))}`;
        const st = need(ln, "state");
        if (st !== "not_in" && st !== "sent_back") continue;
        const mine = !coord && need(ln, "owner_id") === u.id;
        const holder = orStr(holderWords(ln, coord), "the KPI owner");
        if (st === "not_in") held.push({ tag, name: need(ln, "name"), mine, cls: "amber", who: mine ? "Waiting on you" : `Waiting on ${pyStr(holder)}` });
        else held.push({ tag, name: need(ln, "name"), mine, cls: "red", who: mine ? "Sent back to you" : `Sent back to ${pyStr(holder)}` });
      }
      if (coord && held.length === 0 && !locked) held.push({ tag: "Coordinator", name: `Verify and send ${mname}`, mine: false, cls: "amber", who: "Waiting on the coordinator" });
      held.sort((a, b) => Number(!a.mine) - Number(!b.mine) || Number(a.cls !== "red") - Number(b.cls !== "red"));
    }
    const [ownLine, ownUrl, ownTitle] = ownEntry(bdeps, u, fy, month, [[plan, need(rv, "lines") as Dict[]]]);
    const ownExtra = ownMore(store, platform, bdeps, u, fy, month, [pid]);
    // ---- the score
    const W = deps.loadWorld(scope, pid);
    const U = W.units.find((x) => x.id === pid);
    const scores = new Map<number, unknown>();
    if (U !== undefined) for (const m of approved) scores.set(m, need(deps.unitMonth(U, m), "score"));
    const chip = (text: string, v: unknown, title: string): Dict => ({ text, cls: v !== null ? csfScoreColour(v) || "" : "", title });
    const draft = state === "in_review" ? need(rv, "score") : null;
    let scoreChip: Dict;
    if (state === "in_review") {
      const v = val(draft);
      scoreChip = chip(v !== null ? `Draft ${csfScoreText(v)}` : "Score –", v, v !== null ? `The draft score of ${mname}, until you approve it` : "Not complete yet");
    } else if (state === "approved") {
      const v = val(scores.get(month));
      scoreChip = chip(v !== null ? `Score ${csfScoreText(v)}` : "Score –", v, `The approved score of ${mname}`);
    } else {
      scoreChip = { text: "Score –", cls: "", title: "No score until every KPI is in" };
    }
    // ---- the report card
    const mdRaw = deps.monthDates(plan.business_group, plan.company, fy, month);
    const md: Dict = truthy(mdRaw) ? (mdRaw as unknown as Dict) : {};
    const released = state === "approved" && deps.releasedToExco(plan, month);
    const so = state === "approved" ? deps.signoffState(plan, month) : null;
    const rpt: Dict = {};
    let line: string;
    if (state === "open") {
      rpt.chip = "Not ready";
      rpt.cls = "amber";
      if (coord) {
        const sendBy = truthy(md.send_on) ? md.send_on : per.notes_due;
        line = `It reaches you when every KPI is in and the coordinator sends it${truthy(sendBy) ? ` (by ${dshort(sendBy)})` : ""}.`;
      } else {
        line = `It reaches you when every KPI is in, or on ${dshort(per.digest_on)}.`;
      }
    } else if (state === "in_review") {
      rpt.chip = "Ready";
      rpt.cls = "green";
      if (nIn >= nTotal) {
        line = `Every KPI is in and the ${coord ? "coordinator" : "KPI owners"} sent ${mname}${sentOn ? ` on ${sentOn}` : ""}. It is with you to draft, read and approve.`;
      } else {
        line = `${mname} reached you${truthy(per.digest_on) ? ` on ${dshort(per.digest_on)}` : ""} with ${nIn} of ${nTotal} KPIs in. It is with you to draft, read and approve.`;
      }
    } else if (released) {
      rpt.chip = "Signed off";
      rpt.cls = "green";
      const signedOn = so !== null && truthy(so.signed_at) ? dayOf(so.signed_at) : "";
      line = `Approved by you${approvedOn ? ` ${approvedOn}` : ""}${truthy(md.mmm_on) ? `, taken at the management meeting ${dshort(md.mmm_on)}` : ""}${signedOn ? `, signed by your BG CEO ${signedOn}` : ""}. Copies went to Group committee.`;
    } else {
      rpt.chip = "Approved";
      rpt.cls = "green";
      const kind = truthy(so) ? need(so, "kind") : "none";
      line = `Approved by you${approvedOn ? ` ${approvedOn}` : ""}. ${kind === "units" ? "Copies go to Group committee once your BG CEO signs it off." : "Copies go to Group committee."}`;
    }
    const facts: Dict[] = live ? [{ v: `${nIn} of ${nTotal}`, l: "KPIs in", cls: "" }, { v: String(nUnder), l: `under ${ACH_PROBLEM}%`, cls: nUnder ? "red" : "", res: true }, { v: String(nBack), l: "sent back", cls: nBack ? "red" : "" }] : [];
    Object.assign(rpt, { line, held, facts, draft_on: state === "in_review" });
    // ---- History
    const hist: Dict[] = [];
    for (let m = released ? month : month - 1; m > 0; m -= 1) {
      const sc = m !== month ? scores.get(m) : released ? scores.get(m) : null;
      if (approved.includes(m)) {
        const v = val(sc);
        const at = need(pm.get(m), "approved_at");
        hist.push({
          name: `${monthName(m)} report`, sub: truthy(at) ? `Approved ${dayOf(at)}` : "Approved", score: v !== null ? csfScoreText(v) : "–", cls: v !== null ? csfScoreColour(v) || "" : "", has: true, month: m, mname: monthName(m),
          popurl: deps.urlFinalPop(pid, fy, m), track: deps.urlBu(pid, m), title: `${unitName(platform, plan)} – FY${pyStr(fy)} / ${monthName(m)}`,
        });
      } else {
        hist.push({ name: `${monthName(m)} report`, sub: "No report: not complete", score: "–", cls: "", has: false });
      }
    }
    const health = lastAp !== null && lastAp !== 0 ? deps.urlBu(pid, lastAp) : deps.urlBu(pid, month);
    // ---- the title line and the 'Next:' of the rail
    const step = rail.find((s) => ["here", "late", "now", "next"].includes(s.state as string));
    const nxt = step !== undefined ? `Next: ${pyStr(step.name)} · ${pyStr(step.sub)}` : "";
    const nInTxt = `${nIn} of ${nTotal} KPIs in`;
    let nextStep: Dict;
    if (rstep === "report") nextStep = { name: `Write the ${mname} report`, sub: step !== undefined ? step.sub : "Figures approved · write the report" };
    else if (state === "in_review") nextStep = { name: `Review ${mname}`, sub: step !== undefined ? step.sub : "" };
    else nextStep = { name: `Nothing needs you for ${mname}`, sub: nxt ? nxt.replace("Next: ", "") : "" };
    let headMu: string;
    if (state === "in_review") headMu = `${unitName(platform, plan)} · ${late ? `review was due ${dshort(reviewOn)}` : `approve by ${dshort(reviewOn)}`}`;
    else if (state === "open") headMu = `${unitName(platform, plan)} · with ${coord ? "the coordinators" : "the KPI owners"}`;
    else headMu = `${unitName(platform, plan)} · approved${approvedOn ? ` ${approvedOn}` : ""}`;
    const headEnd = state !== "approved" ? nInTxt : "";
    return {
      fy, pid, month, mname, state, unit: unitName(platform, plan), url, late, rail, uf, head_mu: headMu, head_end: headEnd, next: nxt, own: ownLine, score_chip: scoreChip, rpt, hist,
      review_url: live || rstep ? url : "", report, step: rstep, next_step: nextStep, month_report: state === "approved" ? deps.finalLink(scope, plan, month, iso) : "",
      button: rstep ? "Draft" : state === "in_review" ? `Review ${mname}` : "", others: reviews.slice(1, 4), log_url: `${url}#rv-log-card`, health, own_url: ownUrl, own_title: ownTitle, own_more: ownExtra,
      health_only: !(truthy(scope.bgs.length) || truthy(scope.board)),
    };
  } catch {
    // the dashboard never fails over the CSF card; the reason is logged
    try {
      deps.logException("csf bu ceo dashboard card");
    } catch {
      /* the log itself failed: nothing to do */
    }
    return null;
  }
}
