// OneHR CSF port, C4b piece 3c: the rest of a unit's month as the reviewer reads it (other_lines) and day_text. Source: OneHR @ rev-a, source_module_review
// other_lines 381-424, day_text 1070-1084, CO_RAG_TINT_AP / CO_RAG_TINT_IND 79-80.
// Rules kept from S: the month's action plans and leading indicators the unit SENT (a saved draft is not shown), each with its From, its box colour (an action plan by its status
// through the check-in's own reading, an indicator by where its reading stands against its watch and trigger levels), the figure and unit the read-only box shows, the owner's
// words and, for an action plan, its evidence files and its plan to date ("of 2,700 planned"). Two batched reads and one plan-year context, never a query a plan.
// Platform seams: the unit display (fval) and today's date in MYT (day_text leaves the year off for this year's dates).
import { apReading } from "./csf-checkin-pure";
import { dshort, fplain, fval, indicatorTrigger } from "./csf-checkin-pure";
import { monthEndIso, type Row } from "./csf-checkin-view";
import { type CheckinWorkStore, evidenceFiles } from "./csf-checkin-work";
import { type ApHealthStore, apPlanCtx, apPlannedWords } from "./csf-health-ap";
import { fromCell } from "./csf-review-view";
import { PyDate, PyError, pyStr, truthy } from "./csf-py";
import { pyLen, pyStrip } from "./csf-pytext";

/** An action plan's box by its status: the check-in's own map (source_module_coord.RAG_TINT_AP). */
export const CO_RAG_TINT_AP: Readonly<Record<string, string>> = { done: "blue", on_track: "green", at_risk: "amber", late: "red" };
/** An indicator's box by where its reading stands. */
export const CO_RAG_TINT_IND: Readonly<Record<string, string>> = { ok: "green", watch: "amber", fired: "red" };

const tintOf = (m: Readonly<Record<string, string>>, k: unknown): string => (typeof k === "string" && Object.hasOwn(m, k) ? (m[k] as string) : "");

export interface OtherLinesStore extends CheckinWorkStore, ApHealthStore {
  /** SELECT u.id FROM csf_action_updates u JOIN csf_actions_live a ON a.id=u.action_id WHERE a.plan_id=? AND u.month=? AND u.submitted_at IS NOT NULL (first column) */
  sentApUpdateIds(planId: unknown, month: number): unknown[];
  /** SELECT id FROM csf_actions_live WHERE plan_id=? (first column) */
  actionIdsOfPlan(planId: unknown): number[];
  /** SELECT a.id, a.plan_id, a.number, a.name, a.kpi_id, a.factor_id, a.start_on, a.end_on, u.status, u.pct_done, u.actual, u.carried_from, u.note, u.source, u.source_file_id,
   * u.source_page, <AP_MEASURE_COLS>, u.id AS upd_id, u.source_evidence_id AS src_ev FROM csf_actions_live a JOIN csf_action_updates u ON u.action_id=a.id AND u.month=?
   * WHERE a.plan_id=? AND u.submitted_at IS NOT NULL ORDER BY a.sort, a.id */
  sentApRows(month: number, planId: unknown): Row[];
  /** SELECT i.id, i.name, i.unit, i.kpi_id, i.factor_id, i.watch_level, i.trigger_level, i.direction, r.reading, r.trigger_fired, r.response_taken, r.source, r.source_file_id,
   * r.source_page FROM csf_indicators_live i JOIN csf_indicator_readings r ON r.indicator_id=i.id AND r.month=? WHERE i.plan_id=? AND r.submitted_at IS NOT NULL ORDER BY i.sort, i.id */
  sentIndicatorRows(month: number, planId: unknown): Row[];
}

/** What a reader selects to draw a measured action plan (CK.AP_MEASURE_COLS). */
export const AP_MEASURE_COLS = "a.measure_kind, a.target_value, a.stretch_value, a.target_unit, a.direction";

export interface OtherPlatform {
  /** U.unit_display, the unit word fval prints after a figure. */
  unitDisplay(u: string): string | null;
  /** app._today_myt(): today in Malaysia. */
  todayMyt(): PyDate;
}

/** str.strip(" ·"): a space or the middle dot. */
const stripDots = (s: string): string => s.replace(/^[ ·]+/, "").replace(/[ ·]+$/, "");

/** day_text: a stored date ('2027-04-30') or UTC time as the day people read in OneHR, MYT: 'Fri 30 Apr' (the year is added when it is not this year). A value that is not a date passes through. */
export function dayText(v: unknown, p: Pick<OtherPlatform, "todayMyt">): unknown {
  if (!truthy(v)) return "";
  const t = pyStrip(pyStr(v)).replaceAll("T", " ");
  let d: PyDate;
  try {
    if (pyLen(t) <= 10) {
      d = PyDate.fromIso(t);
    } else {
      // strptime(t[:19], "%Y-%m-%d %H:%M:%S") + 8 hours; the format's space is any run of whitespace, and the whole text must be used
      const m = /^([0-9]{4})-(1[0-2]|0[1-9]|[1-9])-(3[0-1]|[1-2][0-9]|0[1-9]|[1-9]| [1-9])\s+(2[0-3]|[0-1][0-9]|[0-9]):([0-5][0-9]|[0-9]):(6[0-1]|[0-5][0-9]|[0-9])$/.exec(Array.from(t).slice(0, 19).join(""));
      if (!m || Number(m[6]) > 59) throw new PyError("ValueError", "time data does not match format");
      const day = new PyDate(Number(m[1]), Number(m[2]), Number(String(m[3]).trim()));
      d = Number(m[4]) + 8 >= 24 ? day.addDays(1) : day;
    }
  } catch (e) {
    if (e instanceof PyError && e.pyClass === "ValueError") return v;
    throw e;
  }
  const out = dshort(d);
  return d.y === p.todayMyt().y ? out : `${out} ${d.y}`;
}

export type PageLabel = (ext: unknown, n: unknown) => string;

/** other_lines: the month's action plans and leading indicators the unit sent, each with its From: [{kind, label, name, stands, from, kpi_id, factor_id, tint, num, unit, note, ...}]. */
export function otherLines(store: OtherLinesStore, p: OtherPlatform, plan: Row, month: number, files: ReadonlyMap<number, Row>, pageLabel?: PageLabel): Row[] {
  const out: Row[] = [];
  const meIso = monthEndIso(store, plan.fy, month);
  const apf = evidenceFiles(store, "ap", store.sentApUpdateIds(plan.id, month)); // the action plans' evidence files, one batched read
  const [apPeriods, apStored] = apPlanCtx(store, plan.fy, store.actionIdsOfPlan(plan.id)); // once, not a query a plan
  for (const r of store.sentApRows(month, plan.id)) {
    const rd = apReading(r, r, meIso, month, apPlannedWords(r, month, apPeriods, apStored, (u) => p.unitDisplay(u))); // worked out from the % done (a measured plan: its figure) and the due date for THIS month
    const st = rd.st;
    const stands = rd.stands;
    out.push({
      kind: "Action plan", label: truthy(r.number) ? r.number : "AP", name: r.name, stands: stripDots(stands), id: r.id, dkind: "ap",
      from: fromCell(r.source, r.source_file_id, r.source_page, files, pageLabel), src_ev: r.src_ev, src_page: r.source_page, src_source: r.source,
      kpi_id: r.kpi_id, factor_id: r.factor_id, tint: tintOf(CO_RAG_TINT_AP, st), st_word: rd.st_word, // the status chip beside the plain box
      num: rd.num, unit: rd.unit, note: pyStrip(truthy(r.note) ? String(r.note) : ""),
      l2: truthy(r.end_on) ? `Due ${pyStr(dayText(r.end_on, p))}` : "Action plan", tip: stripDots(stands),
      evs: (apf[String(r.upd_id)] ?? []).map((f) => ({ id: f.id, name: f.name, screen: f.screen })),
    });
  }
  const WORD: Record<string, string> = { fired: "Fired", watch: "Watch", ok: "Clear" };
  const TIP: Record<string, string> = { ok: "Inside the watch level", watch: "Past the watch level", fired: "Past the trigger level" };
  for (const r of store.sentIndicatorRows(month, plan.id)) {
    const stands = (r.reading !== null ? fval(r.reading, r.unit, (u) => p.unitDisplay(u)) : "") + (truthy(r.trigger_fired) ? " · trigger fired" : "");
    const st = indicatorTrigger(r, r.reading, truthy(r.trigger_fired))[1];
    out.push({
      kind: "Leading indicator", label: "Indicator", name: r.name, stands: stripDots(stands), id: r.id, dkind: "ind",
      from: fromCell(r.source, r.source_file_id, r.source_page, files, pageLabel),
      kpi_id: r.kpi_id, factor_id: r.factor_id, tint: tintOf(CO_RAG_TINT_IND, st), st_word: st !== null && Object.hasOwn(WORD, st) ? (WORD[st] as string) : "",
      num: fplain(r.reading), unit: truthy(r.unit) ? r.unit : "count", note: pyStrip(truthy(r.response_taken) ? String(r.response_taken) : ""),
      l2: "Leading indicator", tip: st !== null && Object.hasOwn(TIP, st) ? (TIP[st] as string) : "",
    });
  }
  return out;
}
