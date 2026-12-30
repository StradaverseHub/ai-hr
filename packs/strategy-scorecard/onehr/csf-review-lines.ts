// OneHR CSF port, C4b piece 3b: a unit's month as the reviewer reads it (load_lines). Source: OneHR @ rev-a, source_module_review 258-352.
// Rules kept from S: every top-level KPI of the plan in this month with what was stored for it (year to date, RAG, score as the check-in's Submit worked them out), its
// state (in / sent_back / not_in), its owner's words, the fired triggers and the action plans over a month late; only a KPI that is IN has a figure here. A KPI not due this
// month, or whose target the BU has not set yet, takes a remark only (settled, no figure, RAG or score): a target-to-follow KPI stays in the unit's weighting, unscored, so the
// score is partial. The unit's weighted score is csf_bu_score's: a number ONLY when every due KPI is in and scored.
// Platform seams: proper_name (StatePlatform) and the unit display (fval).
import { csfBuScore, csfAchRound, csfKpiTargetFollow, csfPartsSharePlan, csfPartsShareAchievement, csfPhasingYtds, csfScoreBasisWords, csfScoreColour, csfScoreText, TARGET_FOLLOW_WORDS, type BuScore } from "./csf-score";
import { csfExcludedFor, csfKpiDue, csfNotDueOnly } from "./csf-periods";
import { MONTH_NAMES, RAG_LABEL, fval, monthStartEnd, varianceWords } from "./csf-checkin-pure";
import { csfExclusionWords, csfNotDueWords, csfPlanNdMap, csfWithoutMonths, getPeriod, kpiApLateness, kpiTriggers, type Row } from "./csf-checkin-view";
import { type CheckinWorkStore, coordModeUnits, evidenceFiles, unitKey } from "./csf-checkin-work";
import { type StatePlatform, ownerDisplay } from "./csf-review-state";
import { csfDueMonthsWord } from "./csf-review-view";
import { kpiOwnerRole } from "./csf-owner-role";
import { truthy } from "./csf-py";
import { pyStrip } from "./csf-pytext";

export interface ReviewLinesStore extends CheckinWorkStore {
  /** SELECT k.*, f.number AS csf_no, f.name AS csf_name, f.weight AS csf_weight, u.job_title AS owner_title, u.full_name AS owner_name FROM csf_kpis_live k
   * JOIN csf_factors_live f ON f.id=k.factor_id LEFT JOIN users u ON u.id=k.owner_user_id WHERE k.plan_id=? AND k.parent_kpi_id IS NULL ORDER BY f.sort, f.number, k.sort, k.id */
  reviewKpiRows(planId: unknown): Row[];
}

export interface LinesPlatform extends StatePlatform {
  /** U.unit_display, the unit word fval prints after a figure. */
  unitDisplay(u: string): string | null;
}

export interface ReviewLines {
  lines: Row[];
  score: BuScore;
  basis: string;
  colour: string | null;
  n_in: number;
  n_total: number;
  missing: Row[];
}

/** load_lines: every top-level KPI of the plan in `month`, with the unit's weighted score. `iso` and `state` are S's own arguments, which it does not read. */
export function loadLines(store: ReviewLinesStore, p: LinesPlatform, plan: Row, month: number, _iso?: unknown, _state?: unknown): ReviewLines { void _iso; void _state;
  const pid = plan.id;
  const ks = store.reviewKpiRows(pid);
  const kids = ks.map((k) => k.id as number);
  const rows = new Map<unknown, Row>();
  const ph = new Map<unknown, Map<number, unknown>>();
  const without = csfWithoutMonths(store, [pid])[String(pid)] ?? null; // months approved without a KPI leave its later year to date
  const ndMap = csfPlanNdMap(store, [pid], [], { [String(pid)]: without ?? {} }); // months not due because of the plan: one batched read
  if (kids.length > 0) {
    for (const r of store.monthRows(kids, month)) rows.set(r.kpi_id, r);
    for (const r of store.phasingOf(kids)) {
      if (!ph.has(r.kpi_id)) ph.set(r.kpi_id, new Map());
      ph.get(r.kpi_id)!.set(r.month as number, r.plan_month);
    }
  }
  const per = getPeriod(store, plan.fy, month);
  const mend = per ? monthStartEnd(per)[1] : null;
  const evf = evidenceFiles(store, "kpi", [...rows.values()].filter((r) => truthy(r.submitted_at)).map((r) => r.id)); // a saved draft's are private to its author
  // report-first check-in: in a unit with a CSF coordinator a KPI that is not in is with the coordinator
  const holder = truthy(coordModeUnits(store).get(unitKey(plan.business_group, plan.company))) ? "the CSF coordinator" : "its owner";
  const lines: Row[] = [];
  const factors = new Map<unknown, { weight: unknown; kpis: Row[] }>();
  for (const k of ks) {
    const row = rows.get(k.id) ?? null;
    let st = "not_in";
    if (row !== null && (row.status === "submitted" || row.status === "approved")) st = "in";
    else if (row !== null && row.status === "sent_back") st = "sent_back";
    // a KPI not due this month takes a remark only: settled, never "not in", no RAG or score, and it is left out of the unit's score (csf_bu_score)
    const ndp = ndMap[String(k.id)] ?? {};
    let nd = !csfKpiDue(k.frequency, month, ndp) && st !== "sent_back";
    // "Target to follow": the same remark-only line, but NOT left out of the unit's score, which stays partial
    const tf = !nd && st !== "sent_back" && csfKpiTargetFollow(k);
    nd = nd || tf;
    if (nd) st = "in";
    const excl = csfExcludedFor(without, k.number, month, k.frequency, "actual", ndp); // the actual to date leaves out the not-due months too ...
    const ndOnly = csfNotDueOnly(without, k.number, month, k.frequency, ndp);
    const phm = ph.get(k.id);
    const planYtd = csfPhasingYtds(
      Array.from({ length: 12 }, (_, i) => phm?.get(i + 1) ?? null), k.ytd_basis, csfExcludedFor(without, k.number, month, k.frequency, "plan", ndp),
    )[month - 1] ?? null; // ... the plan to date leaves out only those approved without and those with nothing planned
    const role = kpiOwnerRole(k); // a role shown while nobody is named
    const ln: Row = {
      id: k.id, number: k.number, name: k.name, unit: k.unit, csf_no: k.csf_no, csf_name: k.csf_name, csf_weight: k.csf_weight, factor_id: k.factor_id,
      owner_id: k.owner_user_id, owner_title: p.properName(truthy(k.owner_title) ? (k.owner_title as string) : "") || role || "KPI owner",
      owner_name: truthy(k.owner_name) ? k.owner_name : "", owner_role: role, owner_label: ownerDisplay(p, k.owner_name, role || "KPI owner"), state: st, weight: k.weight, gate: truthy(k.is_gate),
      rag: null, rag_label: "", ytd: null, plan_ytd: planYtd, plan_text: fval(planYtd, k.unit, (u) => p.unitDisplay(u)), ytd_text: "",
      variance: "", score: null, score_text: "", explanation: "",
      note: (row !== null ? row.sent_back_note : null) || "", late: row !== null && truthy(row.late),
      triggers: [], late_aps: [], direction: k.direction, excluded_note: csfExclusionWords(excl, k.ytd_basis, MONTH_NAMES, ndOnly),
      not_due: nd ? (tf ? TARGET_FOLLOW_WORDS : csfNotDueWords(k.frequency, month, MONTH_NAMES, ndp)) : "", target_follow: tf, plan_nd: ndp,
      actual: row !== null ? row.actual : null, row_status: row !== null ? row.status : null,
      with_whom: holder, source: row !== null ? row.source : null,
      src_file: row !== null ? row.source_file_id : null, src_page: row !== null ? row.source_page : null,
      src_ev: row !== null && "source_evidence_id" in row ? row.source_evidence_id : null, // the owner's own evidence file the figure was taken from (AI+ read it)
      // the KPI's optional evidence files (up to 3): [{id, name, screen}], each turned into a link only for a reader who may open it
      evs: row !== null ? (evf[String(row.id)] ?? []).map((f) => ({ id: f.id, name: f.name, screen: f.screen })) : [],
      // the leader view's lines under the name (target, definition, how often): plain words from the plan, nothing worked out here
      target_text: fval(k.target, k.unit, (u) => p.unitDisplay(u)) || "", definition: truthy(k.definition) ? pyStrip(k.definition as string) : "",
      freq_word: csfDueMonthsWord(k.frequency, ndp, MONTH_NAMES, plan.fy), // the months with a target, never a frequency word
      share: truthy(k.parent_kpi_id) ? null : csfPartsSharePlan(k), // a KPI with parts scored as a share of plan: its figure and year to date are a % of plan
    };
    if (nd) {
      ln.actual = null; // an old figure in a not-due month is ignored
      if (row !== null && (row.status === "submitted" || row.status === "approved")) ln.explanation = truthy(row.explanation) ? row.explanation : "";
    } else if (st === "in" && row !== null) {
      ln.rag = row.rag;
      ln.rag_label = RAG_LABEL[row.rag as string] ?? "";
      ln.ytd = row.ytd;
      if (truthy(ln.share)) {
        const a = csfAchRound(csfPartsShareAchievement(row.ytd, ln.share));
        ln.ytd_text = a !== null ? `${a}% of plan` : "";
      } else {
        ln.ytd_text = fval(row.ytd, k.unit, (u) => p.unitDisplay(u));
        ln.variance = varianceWords(row.ytd, planYtd, k.direction);
      }
      ln.score = row.score;
      ln.score_text = csfScoreText(row.score);
      ln.explanation = truthy(row.explanation) ? row.explanation : "";
      if (mend !== null) {
        ln.triggers = kpiTriggers(store, k.id, month, -1)[1];
        ln.late_aps = kpiApLateness(store, k.id, month, mend, -1)[1];
      }
    }
    lines.push(ln);
    if (!factors.has(k.factor_id)) factors.set(k.factor_id, { weight: k.csf_weight, kpis: [] });
    factors.get(k.factor_id)!.kpis.push({ weight: k.weight, score: st === "in" ? ln.score : null, not_due: nd && !tf }); // a target-to-follow KPI stays in the weighting, unscored
  }
  const score = csfBuScore([...factors.values()]); // over the KPIs due this month, their weights re-scaled to 100%
  return {
    lines, score, basis: csfScoreBasisWords(score), colour: csfScoreColour(score.value), n_in: lines.filter((ln) => ln.state === "in").length, n_total: lines.length,
    missing: lines.filter((ln) => ln.state !== "in"),
  };
}
