// OneHR CSF port: a plan's words as they print: each CSF with its KPIs and their action plans, every value already text. Pure.
// Source: source_module_print `plan_print_data`, `print_ap_words`, `full_ap_name`, `_months`, `_ap_order`, `group_unit_foot`.
// Not here: the Group standard's own definition for a CSF that has none (the standard is not in ai-hr), and a unit's spelling from the unit library.
import { fnum, MONTH_NAMES } from "./csf-checkin-pure";
import { apTargetLine } from "./csf-coord-rows";
import { csfDueText, GROUP_LINE_FOOT } from "./csf-group-std";
import { norm } from "./csf-import-forms";
import { kpiOwnerRole } from "./csf-owner-role";
import { csfPlanNdMonths, MONTH_ABBR } from "./csf-periods";
import { _csfNum } from "./csf-plan-check";
import { csfDueMonthsWord } from "./csf-review-view";

/** The plan's rows as the database holds them; figures as text, so none is rounded on the way. */
export interface FactorRow { id: number; number: number; name: string; definition: string | null; weight: string | null; owner: number | null; co_owner: number | null; group_std_fy: number | null; sort: number }
export interface KpiRow {
  id: number; factor: number; number: string; name: string; unit: string | null; direction: string; is_gate: boolean; baseline: string | null; threshold: string | null; target: string | null; stretch: string | null;
  weight: string | null; owner: number | null; owner_role: string | null; frequency: string; ytd_basis: string; parts_kind: string | null; due_on: string | null; group_std_ord: number | null; group_unit_own: boolean | null; group_unit_weight: string | null; sort: number;
  /** the plan of months 1 to 12 */
  months: Array<string | null>;
}
export interface ActionRow { id: number; factor: number; kpi: number | null; number: string | null; name: string; what_changes: string | null; done: string | null; target_text: string | null; start: string | null; end: string | null; owner: number | null; sort: number }
export interface PlanRows { fy: number; factors: FactorRow[]; kpis: KpiRow[]; actions: ActionRow[] }

export interface PrintedAction { no: string; name: string; target: string; done: string; owner: string; when: string }
export interface PrintedKpi { no: string; name: string; gate: boolean; baseline: string; weight: string; unit: string; better: string; threshold: string; target: string; stretch: string; owner: string; when: string }
/** A KPI with its action plans; the last block may hold the action plans of no KPI (`kpi` null). */
export interface PrintedBlock { kpi: PrintedKpi | null; actions: PrintedAction[] }
export interface PrintedCsf { number: string; name: string; weight: string; owners: string[]; definition: string; groupFoot: string; kpis: number; blocks: PrintedBlock[] }

export const DASH = "—";
const and = (xs: string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
/** _fig: thousands commas, every decimal it was given (up to 6), no trailing zeros; "" when missing. */
export function fig(v: unknown): string {
  const x = _csfNum(v);
  if (x === null) return "";
  const t = x.toLocaleString("en-US", { maximumFractionDigits: 6 });
  return t === "-0" ? "0" : t;
}
const figUnit = (v: unknown, unit: string): string => { const s = fig(v); return !s ? "" : unit === "%" ? `${s}%` : `${s} ${unit}`.trim(); };
const percent = (v: unknown): string => { const w = _csfNum(v) === null ? "" : fnum(_csfNum(v)); return w ? `${w}%` : DASH; };

/** _months: "Jul – Dec 2026", "Aug 2026 – Feb 2027", "Jul 2026" for one month, "" with no date. */
export function monthsWord(start: string | null, end: string | null): string {
  const at = (v: string | null) => { const m = /^(\d{4})-(\d\d)-\d\d/.exec(v ?? ""); return m && MONTH_ABBR[+m[2] - 1] ? { y: m[1], m: MONTH_ABBR[+m[2] - 1] } : null; };
  const s = at(start), e = at(end);
  if (s && e) return s.y !== e.y ? `${s.m} ${s.y} – ${e.m} ${e.y}` : s.m === e.m ? `${s.m} ${s.y}` : `${s.m} – ${e.m} ${e.y}`;
  return s ? `From ${s.m} ${s.y}` : e ? `To ${e.m} ${e.y}` : "";
}

const untagged = (what: string | null): string => (what ?? "").replace(/^\s*\[[A-Za-z]\]\s*/, "");
const stemOf = (t: string): string => t.replace(/[.…]+$/, "").replace(/[ ,;:-]+$/, "");
/** full_ap_name: a name that was cut ("...") runs to the end of its sentence in What will change. */
function fullName(name: string, what: string | null): string {
  const nm = name.trim(), text = norm(untagged(what)), stem = stemOf(nm);
  if (!/(\.\.\.|…)$/.test(nm) || !what || !stem || !text.startsWith(stem)) return nm;
  const rest = text.slice(stem.length), stop = rest.search(/\.(?=\s|$)|\n/);
  const whole = (stem + (stop < 0 ? rest : rest.slice(0, stop))).replace(/[ ,;:-]+$/, "");
  return whole.length > stem.length ? whole : nm;
}
/** print_ap_words: the whole of What will change when it begins with the action plan's name, else the name. */
export function actionWords(name: string, what: string | null): string {
  const nm = fullName(name, what), text = norm(untagged(what)), stem = stemOf(norm(nm));
  return stem && text.startsWith(stem) && text.length > stem.length ? text : nm;
}

/** The foot line of the Group's CSF; with the unit's own KPIs in it, which are whose (group_unit_foot). */
function groupFoot(kpis: KpiRow[]): string {
  const no = (keep: (k: KpiRow) => boolean): string[] => kpis.filter(keep).map((k) => k.number), std = (k: KpiRow): boolean => k.group_std_ord !== null;
  const unit = no((k) => !std(k));
  if (unit.length === 0) return GROUP_LINE_FOOT;
  const group = no(std), own = no((k) => std(k) && k.group_unit_own === true), zero = no((k) => std(k) && k.group_unit_weight !== null && _csfNum(k.weight) === 0), one = (xs: string[], a: string, b: string): string => (xs.length === 1 ? a : b);
  return [
    group.length ? `Group KPI${one(group, "", "s")} ${and(group)}: the monthly plan is Group's straight line to the due date.` : "",
    `KPI${one(unit, "", "s")} ${and(unit)} ${one(unit, "is", "are")} the unit's own.`,
    own.length ? `KPI${one(own, "", "s")} ${and(own)} ${one(own, "carries", "carry")} this unit's own threshold, target, stretch and owner.` : "",
    zero.length ? `KPI${one(zero, "", "s")} ${and(zero)} ${one(zero, "weighs", "weigh")} 0: not scored.` : "",
  ].filter(Boolean).join(" ");
}

const byNumber = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** The plan in print order: CSFs by sort and number, KPIs the same, a KPI's action plans by their own number. */
export function printedPlan(p: PlanRows, nameOf: (person: number) => string): PrintedCsf[] {
  const name = (id: number | null): string => (id === null ? "" : nameOf(id).trim());
  const action = (a: ActionRow, no = a.number || "AP"): PrintedAction => {
    const target = apTargetLine(a.target_text, a.end);
    return { no, name: actionWords(a.name, a.what_changes), done: (a.done ?? "").trim(), target: target ? `Target: ${target}` : "", owner: name(a.owner), when: monthsWord(a.start, a.end) };
  };
  const kpi = (k: KpiRow): PrintedKpi => {
    const unit = (k.unit ?? "").trim(), base = figUnit(k.baseline, unit);
    const nd = csfPlanNdMonths({ ...k, plan_id: 0, parent_kpi_id: null }, k.months.map(_csfNum));
    return {
      no: `KPI ${k.number}`, name: k.name, gate: k.is_gate, baseline: base ? `Baseline ${p.fy - 1}: ${base}` : "Baseline: not given", weight: percent(k.weight), unit: unit || DASH,
      better: k.is_gate && _csfNum(k.stretch) === null ? "Pass / fail" : k.direction === "lower" ? "Lower" : "Higher",
      threshold: fig(k.threshold) || DASH, target: fig(k.target) || DASH, stretch: fig(k.stretch) || DASH,
      owner: name(k.owner) || kpiOwnerRole({ owner_user_id: k.owner, owner_role_text: k.owner_role }),
      when: k.due_on ? csfDueText(k.due_on) : csfDueMonthsWord(k.frequency, nd, MONTH_NAMES, p.fy),
    };
  };
  const trailing = (a: ActionRow): number => Number(/(\d+)\s*$/.exec(a.number || "AP")?.[1] ?? 0);
  return [...p.factors].sort((a, b) => a.sort - b.sort || a.number - b.number).map((f): PrintedCsf => {
    const kpis = p.kpis.filter((k) => k.factor === f.id).sort((a, b) => a.sort - b.sort || byNumber(a.number, b.number));
    const mine = p.actions.filter((a) => a.factor === f.id), loose = mine.filter((a) => !kpis.some((k) => k.id === a.kpi)).sort((a, b) => a.sort - b.sort || a.id - b.id);
    const blocks: PrintedBlock[] = kpis.map((k) => ({ kpi: kpi(k), actions: mine.filter((a) => a.kpi === k.id).sort((a, b) => trailing(a) - trailing(b) || a.sort - b.sort || a.id - b.id).map((a) => action(a)) }));
    if (loose.length) blocks.push({ kpi: null, actions: loose.map((a, i) => action(a, `AP ${f.number} · ${i + 1}`)) });
    // the owner's seat empty for now: the co-owner's name alone
    const second = f.co_owner !== null && f.co_owner !== f.owner ? name(f.co_owner) : "", owners = [name(f.owner), second].filter(Boolean);
    return { number: String(f.number), name: f.name, weight: percent(f.weight), owners: owners.length ? owners : [DASH], definition: (f.definition ?? "").trim(), groupFoot: f.group_std_fy !== null ? groupFoot(kpis) : "", kpis: kpis.length, blocks };
  });
}
