// CSF plan check (slice C1c-1). Source: OneHR @ rev-a.
//   source_module_plan_edit: plan_check 762, _weight_rules, kpi_tie, _digits, month_of_fn 1548.
//   source_module: csf_plan_check 3580, csf_plan_open 3805, csf_plan_setup 3814, csf_plan_gaps 3821.
// Pure functions first. Every read goes through a small store (one batched read per population); no SQL here.
import { PyError, PyFloat, fixedHalfEven, floatOfText, num, pyG, pyRound, pySum } from "./csf-py";
import { csfKpiDue } from "./csf-periods";
import { csfGateStretchProblem } from "./csf-score";
import { pyStrip } from "./csf-pytext";

// ---------------------------------------------------------------- plan_edit helpers

/** plan_edit's `_num`: float(str(v).replace("%", "").strip()); null on a bad value (nan and inf pass, as in Python). */
export function peNum(v: unknown): number | null {
  if (v === null || v === undefined || typeof v === "boolean") return null;
  if (typeof v === "number") return v;
  if (v instanceof PyFloat) return v.v;
  if (typeof v === "string") {
    try {
      return floatOfText(v.replace(/%/g, ""));
    } catch (e) {
      if (e instanceof PyError) return null;
      throw e;
    }
  }
  return null; // TypeError in Python, also None
}

const orZero = (x: number | null): number => (x === null || x === 0 ? 0 : x);

/** repr(float) of Python for a finite number (shortest round trip; scientific below 1e-4 and from 1e16). */
export function pyReprFloat(x: number): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x < 0 ? "-inf" : "inf";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const sign = x < 0 ? "-" : "";
  const [mant, expText] = Math.abs(x).toExponential().split("e");
  const e = Number(expText);
  const digits = mant.replace(".", "");
  if (e >= -4 && e < 16) {
    let body: string;
    if (e >= digits.length - 1) body = digits + "0".repeat(e - (digits.length - 1)) + ".0";
    else if (e >= 0) body = digits.slice(0, e + 1) + "." + digits.slice(e + 1);
    else body = "0." + "0".repeat(-e - 1) + digits;
    return sign + body;
  }
  const m = digits.length > 1 ? digits[0] + "." + digits.slice(1) : digits;
  return `${sign}${m}e${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`;
}

/** _digits: the tolerance 0.5 * 10 ** -(number of characters after the point of repr, trailing zeros cut). The scientific quirk is kept. */
export function digits(x: unknown): number {
  const v = peFloat(x);
  if (!Number.isFinite(v)) return 0.5;
  const s = pyReprFloat(v);
  const i = s.indexOf(".");
  const n = i >= 0 ? s.slice(i + 1).replace(/0+$/, "").length : 0;
  return 0.5 * Number("1e-" + n);
}

function peFloat(x: unknown): number {
  if (typeof x === "number") return x;
  if (x instanceof PyFloat) return x.v;
  throw new PyError("TypeError", "float() argument");
}

function commas(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function fixed2(v: number, withCommas: boolean): string {
  if (Number.isNaN(v)) return "nan";
  if (!Number.isFinite(v)) return v < 0 ? "-inf" : "inf";
  const neg = v < 0 || Object.is(v, -0);
  const [i, f] = fixedHalfEven(Math.abs(v), 2).split(".");
  return (neg ? "-" : "") + (withCommas ? commas(i) : i) + "." + f;
}

function stripZeros(s: string): string {
  if (!s.includes(".")) return s;
  return s.replace(/0+$/, "").replace(/\.$/, "");
}

/** _fmt: "{:,.2f}" with the zeros cut; "" for None. */
export function fmt(v: number | null): string {
  return v === null ? "" : stripZeros(fixed2(v, true));
}
/** _fmtw: "%.2f" with the zeros cut. */
export function fmtw(v: number): string {
  return stripZeros(fixed2(v, false));
}

export const NO_TARGETS = "No month has a target";
export const WEIGHT_TOLERANCE = 0.01;

export function kpiRange(freq: unknown): number[] {
  const out: number[] = [];
  for (let m = 1; m <= 12; m++) if (csfKpiDue(freq, m)) out.push(m);
  return out;
}
export function kpiDueOf(freq: unknown, months: ReadonlyMap<number, number | null>): number[] {
  return kpiRange(freq).filter((m) => (months.get(m) ?? null) !== null);
}

export interface TieFix {
  month: number;
  value: number;
}
export interface Problem {
  code: string;
  text: string;
  fix?: TieFix | null;
  months?: number[];
}

/** kpi_tie: do the monthly figures tie to the target on the basis? Returns [ok, text, fix]. */
export function kpiTie(
  basis: string | null,
  target: number | null,
  months: ReadonlyMap<number, number | null>,
  due: readonly number[],
  fixed: ReadonlySet<number> = new Set(),
): [boolean, string, TieFix | null] {
  if (target === null) return [true, "", null];
  const missing = due.filter((m) => (months.get(m) ?? null) === null);
  const vals = due.filter((m) => (months.get(m) ?? null) !== null).map((m) => months.get(m) as number);
  const tol = digits(target);
  const free = due.filter((m) => !fixed.has(m));
  const land = free.length ? free[free.length - 1] : null;
  const at = (m: number): number => orZero(months.get(m) ?? null);
  if (basis === "sum") {
    const total = pySum(vals);
    const ok = missing.length === 0 && Math.abs(total - target) <= tol;
    const fix = ok || land === null ? null : { month: land, value: pyRound(target - (total - at(land)), 6) };
    return [ok, `${fmt(total)} of ${fmt(target)}`, fix];
  }
  if (basis === "latest") {
    const last = due.length ? (months.get(due[due.length - 1]) ?? null) : null;
    const ok = last !== null && Math.abs(last - target) <= tol;
    const fix = ok || !due.length || fixed.has(due[due.length - 1]) ? null : { month: due[due.length - 1], value: target };
    return [ok, `last ${last !== null ? fmt(last) : "-"}`, fix];
  }
  const mean = vals.length ? pySum(vals) / vals.length : null;
  const ok = missing.length === 0 && mean !== null && Math.abs(mean - target) <= tol;
  let fix: TieFix | null = null;
  if (!ok && land !== null && missing.length === 0) fix = { month: land, value: pyRound(target * due.length - (pySum(vals) - at(land)), 6) };
  return [ok, `avg ${mean !== null ? fmt(mean) : "-"}`, fix];
}

/** kpi_weights_off: null when the weights total 100 within the tolerance, else the words. */
export function kpiWeightsOff(ws: readonly unknown[]): string | null {
  const t = pySum(ws.map((w) => orZero(peNum(w))));
  return Math.abs(t - 100) <= WEIGHT_TOLERANCE ? null : `Weights total ${fmtw(t)}%`;
}

/** month_of_fn: a date's month in the plan's year (before the year: 1, after: 12); null for unreadable text. */
export function monthOfFn(fy: number): (d: unknown) => number | null {
  return (d) => {
    const s = d === null || d === undefined ? "None" : String(d);
    const ys = s.slice(0, 4).trim();
    const ms = s.slice(5, 7).trim();
    const INT = /^[+-]?\d+(?:_\d+)*$/;
    if (!INT.test(ys) || !INT.test(ms)) return null;
    const y = Number(ys.replace(/_/g, ""));
    const m = Number(ms.replace(/_/g, ""));
    return y < fy ? 1 : y > fy ? 12 : Math.max(1, Math.min(12, m));
  };
}

// ---------------------------------------------------------------- plan_check

export interface PcKpi {
  id: number;
  factorId: number | null;
  ownerUserId: number | null;
  groupStdOrd: number | null;
  isGate: boolean;
  target: number | null;
  frequency: unknown;
  ytdBasis: string | null;
  weight: unknown;
}
export interface PcAp {
  id: number;
  factorId: number | null;
  ownerUserId: number | null;
  startOn: string | null;
  endOn: string | null;
  measureKind: string | null;
  targetValue: number | null;
  ytdBasis: string | null;
  kpiId: number | null;
  weight: unknown;
}
export interface PcFactor {
  id: number;
  number: number;
  weight: unknown;
  isGroupCommon: boolean;
}
export interface PlanCheckData {
  kpis: PcKpi[]; // top-level, ORDER BY id
  phasing: Map<number, Map<number, number | null>>; // kpi id -> month -> plan_month
  aps: PcAp[]; // ORDER BY id
  apMonths: Map<number, Map<number, [number | null, unknown]>>; // ap id -> month -> (plan_month, milestone)
  factors: PcFactor[]; // ORDER BY number
}
export interface PlanCheckStore {
  load(planId: number): PlanCheckData;
  /** AD.unit_approved_months, one read. */
  approvedMonths(planId: number): ReadonlySet<number>;
  /** csf_month_editable(...)[0] for a signed-in user; leave undefined to run without a user (locked months only). */
  monthEditable?(kind: "kpi" | "ap", lineId: number, month: number, locked: ReadonlySet<number>): boolean;
}
export interface PlanCheckResult {
  kpi: Map<number, Problem[]>;
  ap: Map<number, Problem[]>;
  csf: Map<number, Problem[]>;
  plan: Map<number, Problem[]>;
  lines: number;
  count: number;
}

function push(m: Map<number, Problem[]>, id: number, p: Problem): void {
  const l = m.get(id);
  if (l) l.push(p);
  else m.set(id, [p]);
}

/** _weight_rules: the weight sums, written into `out`. */
export function weightRules(d: PlanCheckData, out: PlanCheckResult): void {
  const groupF = new Set(d.factors.filter((f) => f.isGroupCommon).map((f) => f.id));
  const kpiF = new Map(d.kpis.map((k) => [k.id, k.factorId] as const));
  const byKpi = new Map<number, number[]>();
  for (const a of d.aps) {
    if (a.kpiId === null) continue;
    const f = kpiF.get(a.kpiId);
    if (f !== undefined && f !== null && groupF.has(f)) continue;
    const l = byKpi.get(a.kpiId) ?? [];
    l.push(orZero(peNum(a.weight)));
    byKpi.set(a.kpiId, l);
  }
  for (const [kid, ws] of byKpi) {
    const t = pySum(ws);
    if (Math.abs(t - 100) > WEIGHT_TOLERANCE) push(out.kpi, kid, { code: "ap_weights", text: `Action plan weights add up to ${fmtw(t)}, not 100` });
  }
  const byF = new Map<number, number[]>();
  for (const k of d.kpis) {
    if (k.factorId === null) continue;
    const l = byF.get(k.factorId) ?? [];
    l.push(orZero(peNum(k.weight)));
    byF.set(k.factorId, l);
  }
  for (const f of d.factors) {
    const ws = byF.get(f.id);
    if (!ws || ws.length === 0 || groupF.has(f.id)) continue;
    if (kpiWeightsOff(ws) !== null) out.csf.set(f.id, [{ code: "kpi_weights", text: `KPI weights add up to ${fmtw(pySum(ws))}, not 100` }]);
  }
  if (d.factors.length) {
    const t = pySum(d.factors.map((f) => orZero(peNum(f.weight))));
    if (Math.abs(t - 100) > WEIGHT_TOLERANCE) out.plan.set(0, [{ code: "csf_weights", text: `CSF weights add up to ${fmtw(t)}, not 100` }]);
  }
}

/** plan_check: the gaps of a plan's editable lines (owners, targets, ties, dates, milestones, weights). */
export function planCheck(store: PlanCheckStore, planId: number, monthOf: ((d: unknown) => number | null) | null = null): PlanCheckResult {
  const d = store.load(planId);
  const locked = store.approvedMonths(planId);
  const fixedOf = (kind: "kpi" | "ap", id: number, months: readonly number[]): Set<number> =>
    new Set(months.filter((m) => (store.monthEditable ? !store.monthEditable(kind, id, m, locked) : locked.has(m))));
  const out: PlanCheckResult = { kpi: new Map(), ap: new Map(), csf: new Map(), plan: new Map(), lines: 0, count: 0 };
  const groupF = new Set(d.factors.filter((f) => f.isGroupCommon).map((f) => f.id));
  const apCount = new Map<number, number>();
  for (const a of d.aps) if (a.kpiId !== null) apCount.set(a.kpiId, (apCount.get(a.kpiId) ?? 0) + 1);

  for (const k of d.kpis) {
    const probs: Problem[] = [];
    const group = k.groupStdOrd !== null;
    if (k.ownerUserId === null && !group && !(k.factorId !== null && groupF.has(k.factorId))) probs.push({ code: "owner", text: "No owner" });
    if (!k.isGate && !group) {
      const ms = d.phasing.get(k.id) ?? new Map<number, number | null>();
      const due = kpiDueOf(k.frequency, ms);
      if (k.target !== null && due.length === 0) probs.push({ code: "no_targets", text: NO_TARGETS });
      else if (k.target !== null) {
        const [ok, txt, fix] = kpiTie(k.ytdBasis, k.target, ms, due, fixedOf("kpi", k.id, due));
        if (!ok) {
          if (k.ytdBasis === null) throw new PyError("TypeError", "can only concatenate str (not NoneType) to str");
          probs.push({ code: "tie_" + k.ytdBasis, text: txt, fix });
        }
      }
    }
    if ((apCount.get(k.id) ?? 0) < 1) probs.push({ code: "no_ap", text: "No action plan" });
    if (probs.length) out.kpi.set(k.id, probs);
  }

  for (const a of d.aps) {
    const probs: Problem[] = [];
    if (a.ownerUserId === null && !(a.factorId !== null && groupF.has(a.factorId))) probs.push({ code: "owner", text: "No owner" });
    const sm = monthOf && a.startOn ? monthOf(a.startOn) : null;
    const em = monthOf && a.endOn ? monthOf(a.endOn) : null;
    const ms = d.apMonths.get(a.id) ?? new Map<number, [number | null, unknown]>();
    if (!a.startOn || !a.endOn) probs.push({ code: "no_dates", text: "No start or end date" });
    if (sm && em) {
      const span: number[] = [];
      for (let m = sm; m <= em; m++) span.push(m);
      if (a.measureKind === "measured") {
        const miss = span.filter((m) => (ms.get(m)?.[0] ?? null) === null);
        if (miss.length) probs.push({ code: "missing_months", text: `${miss.length} month${miss.length === 1 ? "" : "s"} with no target`, months: miss });
        else if (a.targetValue !== null) {
          const basis = a.ytdBasis || "sum";
          const vals = new Map<number, number | null>(span.map((m) => [m, ms.get(m)?.[0] ?? null] as const));
          const [ok, txt, fix] = kpiTie(basis, a.targetValue, vals, span, fixedOf("ap", a.id, span));
          if (!ok) probs.push({ code: "tie_" + basis, text: txt, fix });
        }
      } else {
        const nums = span.map((m) => peNum(ms.get(m)?.[1] ?? null));
        if (nums.length && nums[nums.length - 1] !== 100) probs.push({ code: "milestone_end", text: "The end month must be 100%" });
        else if (nums.slice(1).some((b, i) => b !== null && nums[i] !== null && b < (nums[i] as number))) probs.push({ code: "milestone_down", text: "A milestone never goes down" });
      }
    }
    if (probs.length) out.ap.set(a.id, probs);
  }

  weightRules(d, out);
  const n = (m: Map<number, Problem[]>): number => m.size;
  out.lines = n(out.kpi) + n(out.ap) + n(out.csf) + n(out.plan);
  let c = 0;
  for (const m of [out.kpi, out.ap, out.csf, out.plan]) for (const l of m.values()) c += l.length;
  out.count = c;
  return out;
}

// ---------------------------------------------------------------- csf_plan_check (the Form A readiness list)

export const CARD_KIND = "look";
export const CARD_CODES: readonly string[] = [
  "kpi_definition_missing", "kpi_source_missing", "kpi_owner_missing", "kpi_owner_left", "kpi_phasing", "ap_weights_sum", "ap_no_kpi",
  "ap_owner_missing", "ap_owner_left", "ap_dates_missing", "ap_dates_order", "ind_owner_left", "owner_to_confirm",
];
export const GROUP_SETUP_KIND = "look";
export const GROUP_SETUP_CODES: readonly string[] = ["kpi_owner_seat", "group_baseline_missing", "group_baseline_unchecked"];
export const SETUP_CODES: ReadonlySet<string> = new Set([...CARD_CODES, ...GROUP_SETUP_CODES]);

export interface PlanCheckGroup {
  id: string;
  title: string;
  line: string;
}
export const PLAN_CHECK_GROUPS: readonly PlanCheckGroup[] = [
  { id: "numbering", title: "Numbering", line: "CSFs run 1, 2, 3 and each CSF's KPIs carry its number, with no gap." },
  { id: "weights", title: "Weights", line: "CSFs add up to 100, each CSF's KPIs add up to 100, and no KPI sits at 0." },
  { id: "figures", title: "One figure per cell", line: "Every KPI has a unit and a baseline, and its figures are in order and not years." },
  { id: "cards", title: "A card per KPI", line: "A definition, a source, 12 months phased, action plans that add up to 100, and owners still here." },
  { id: "group", title: "Group CSF", line: "The Group CSF is last and matches the Group standard; its owner and baselines are set up afterwards." },
];

export interface CheckItem {
  group: string;
  kind: "block" | "look";
  code: string;
  where: string;
  text: string;
}

export interface CsfPlanRow {
  id: number;
  businessGroup: string;
  company: string;
  fy: number;
  status: string;
  signedBuAt: string | null;
  signedGceoAt: string | null;
  signedEcAt: string | null;
}
export interface CsfFactor {
  id: number;
  number: number;
  name: string;
  weight: unknown;
  groupStdFy: number | null;
}
export interface CsfKpi {
  id: number;
  factorId: number | null;
  number: string;
  name: string;
  direction: string | null;
  isGate: boolean;
  threshold: unknown;
  target: unknown;
  stretch: unknown;
  weight: unknown;
  ownerUserId: number | null;
  unit: string | null;
  baseline: unknown;
  definition: string | null;
  sourceSystem: string | null;
  groupStdOrd: number | null;
  baselineCheckedAt: string | null;
  /** csf_kpis.group_unit_weight (u10): the plan's own weight for a Group KPI, set only by the super admin's data step. */
  groupUnitWeight: unknown;
  /** csf_kpis.group_unit_own (u10). */
  groupUnitOwn: number | null;
  /** csf_kpis.owner_role_text (u15): the words shown while nobody is named. */
  ownerRoleText: string | null;
}
export interface CsfAp {
  id: number;
  factorId: number | null;
  number: string | null;
  name: string | null;
  ownerUserId: number | null;
  startOn: string | null;
  endOn: string | null;
  kpiId: number | null;
  weight: unknown;
}
export interface CsfInd {
  id: number;
  name: string;
  ownerUserId: number | null;
  escalateToUserId: number | null;
}
export interface OwnerToConfirm {
  slot: "ind" | "contrib" | string;
  name: string | null;
  number: string | null;
}
export interface CsfPlanCheckData {
  plan: CsfPlanRow | null;
  facs: CsfFactor[]; // ORDER BY sort, number
  kpis: CsfKpi[]; // top-level, ORDER BY sort, number
  aps: CsfAp[]; // ORDER BY sort, id
  inds: CsfInd[]; // ORDER BY sort, id
  /** kpi id -> months with a plan figure (a KPI with parts also carries its scored / total parts' months). */
  phased: Map<number, Set<number>>;
  /** Of the owners the plan names (KPI, action plan, indicator), the ones still in post: ONE read. */
  activeUserIds: Set<number>;
  /** PE._oc_live rows, only when the csf_owner_suggest table exists. */
  ownerToConfirm: OwnerToConfirm[];
}
export interface GroupStd {
  skpis: unknown;
  std: unknown;
}
export interface CsfPlanCheckStore {
  load(planId: number): CsfPlanCheckData;
  /** csf_group_std(db, fy): null when Group has set no standard for the year. */
  groupStd(fy: number): GroupStd | null;
  commitAgreed(businessGroup: string, company: string, fy: number): boolean;
  /** _group_std_diffs: the words of each difference between the plan's Group CSF and the standard. */
  groupStdDiffs(planId: number, fy: number, std: unknown, skpis: unknown): string[];
  /** csf_group_owner_of: the unit's BU CEO seat holder, or null. */
  groupOwnerOf(businessGroup: string, company: string): number | null;
}

/** csf_group_eligible: a draft with no signature. */
export function csfGroupEligible(status: string, bu: unknown, gceo: unknown, ec: unknown): boolean {
  return status === "draft" && !(bu || gceo || ec);
}

/** _year_like: a whole figure from 2020 to 2040. */
export function yearLike(v: number | null): boolean {
  if (v === null) return false;
  const r = pyRound(v, 0);
  return Math.abs(v - r) < 1e-9 && r >= 2020 && r <= 2040;
}
/** _year_unit: the unit is itself a year or date. */
export function yearUnit(unit: string | null): boolean {
  const u = (unit || "").toLowerCase();
  return u.includes("year") || u.includes("date") || u.includes("yyyy");
}

const pyIsDigit = (p: string): boolean => /^[0-9]+$/.test(p); // str.isdigit for the ASCII text the plan holds

/** The KPI number sort key of the source: [int(p) if p.isdigit() else 0 ...] + [str]. Comparing an int with a str is a TypeError, as in Python. */
function numberKey(x: string): Array<number | string> {
  return [...String(x).split(".").map((p) => (pyIsDigit(p) ? Number(p) : 0)), String(x)];
}
function cmpKeys(a: Array<number | string>, b: Array<number | string>): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i];
    const y = b[i];
    if (typeof x !== typeof y) throw new PyError("TypeError", "'<' not supported between instances of 'int' and 'str'");
    if (x < y) return -1;
    if (x > y) return 1;
  }
  return a.length - b.length;
}

const cut = (s: string | null): string => (s ?? "").trim();

/** csf_plan_check: every finding of the plan, `block` ones stop the signing, `look` ones are set-up items. */
export function csfPlanCheck(store: CsfPlanCheckStore, planId: number): CheckItem[] {
  const out: CheckItem[] = [];
  const item = (group: string, kind: "block" | "look", code: string, where: string, text: string): void => {
    out.push({ group, kind, code, where, text });
  };
  const d = store.load(planId);
  const plan = d.plan;
  if (plan === null) return [{ group: "numbering", kind: "block", code: "no_plan", where: "Plan", text: "this plan does not exist" }];
  const { facs, kpis, aps, inds, phased, activeUserIds: active } = d;

  // --- numbering
  if (!facs.length) item("numbering", "block", "csf_none", "Form A", "add the plan's CSFs");
  const nums = facs.map((f) => f.number).sort((a, b) => a - b);
  if (nums.some((n, i) => n !== i + 1)) item("numbering", "block", "csf_numbering", "Form A", `the CSF numbers run ${nums.join(", ")}, not 1 to ${facs.length} with no gap`);
  for (const f of facs) {
    const fk = kpis.filter((k) => k.factorId === f.id);
    if (!fk.length) continue;
    const want = fk.map((_, i) => `${f.number}.${i + 1}`);
    const have = fk.map((k) => k.number).sort((a, b) => cmpKeys(numberKey(a), numberKey(b)));
    if (have.length !== want.length || have.some((h, i) => h !== want[i])) item("numbering", "block", "kpi_numbering", `CSF ${f.number}`, `the KPI numbers run ${have.join(", ")}, not ${want.join(", ")} with no gap`);
  }

  // --- weights
  let tot = 0;
  let allW = true;
  for (const f of facs) {
    const w = peNum(f.weight);
    if (w === null) {
      allW = false;
      item("weights", "block", "csf_weight_missing", `CSF ${f.number}`, "the CSF's weight is missing");
    } else {
      tot += w;
      if (Math.abs(w - pyRound(w, 0)) > 1e-9) item("weights", "look", "csf_weight_fraction", `CSF ${f.number}`, `the weight ${pyG(w)} is not a whole number`);
    }
  }
  if (facs.length && allW && Math.abs(tot - 100) > 1e-6) item("weights", "block", "csf_weights_sum", "Form A", `the CSF weights add up to ${pyG(tot)}, not 100`);
  for (const f of facs) {
    const fk = kpis.filter((k) => k.factorId === f.id);
    const where = `CSF ${f.number}`;
    if (!fk.length) {
      item("weights", "block", "kpi_none", where, "the CSF has no KPI");
      continue;
    }
    const ws = fk.map((k) => peNum(k.weight));
    if (ws.some((x) => x === null)) item("weights", "block", "kpi_weight_missing", where, "a KPI's weight is missing");
    else if (Math.abs(pySum(ws as number[]) - 100) > 1e-6) item("weights", "block", "kpi_weights_sum", where, `the KPI weights add up to ${pyG(pySum(ws as number[]))}, not 100`);
  }
  for (const k of kpis) {
    const w = peNum(k.weight);
    if (w !== null && w === 0 && !(k.groupStdOrd !== null && k.groupUnitWeight !== null && k.groupUnitWeight !== undefined && num(k.groupUnitWeight) === 0)) item("weights", "block", "kpi_weight_zero", `KPI ${k.number}`, "a KPI at 0 weight: delete it instead");
    else if (w !== null && Math.abs(w - pyRound(w, 0)) > 1e-9) item("weights", "look", "kpi_weight_fraction", `KPI ${k.number}`, `the weight ${pyG(w)} is not a whole number`);
  }

  // --- one figure per cell
  for (const k of kpis) {
    const where = `KPI ${k.number}`;
    if (!cut(k.unit)) item("figures", "block", "kpi_unit_missing", where, "no unit");
    const t = peNum(k.threshold);
    const g = peNum(k.target);
    const s = peNum(k.stretch);
    if (k.isGate) {
      if (g === null) item("figures", "block", "kpi_lines_missing", where, "the gate's target is missing");
      else {
        const prob = csfGateStretchProblem(k.direction, g, s);
        if (prob) item("figures", "block", "kpi_lines_order", where, prob);
      }
    } else if (t === null || g === null) item("figures", "block", "kpi_lines_missing", where, "threshold and target are not both there");
    else if (g === 0) item("figures", "block", "kpi_target_zero", where, "the target is 0 (a KPI that is not a gate needs a target above or below 0)");
    else if (!((k.direction || "higher") !== "lower" ? t <= g && (s === null || g <= s) : t >= g && (s === null || g >= s)))
      item("figures", "block", "kpi_lines_order", where, `threshold, target${s === null ? "" : " and stretch"} are not in order for ${k.direction === "lower" ? "lower" : "higher"}-is-better`);
    if (k.groupStdOrd === null && peNum(k.baseline) === null) item("figures", "look", "kpi_baseline_missing", where, "no baseline");
    if (!yearUnit(k.unit)) {
      const cells: Array<[string, unknown]> = [["baseline", k.baseline], ["threshold", k.threshold], ["target", k.target], ["stretch", k.stretch]];
      for (const [label, v] of cells) {
        const n = peNum(v);
        if (yearLike(n)) item("figures", "look", "kpi_year_like", where, `the ${label} ${pyRound(n as number, 0)} looks like a year, not a figure`);
      }
    }
  }

  // --- a card per KPI
  const byKpi = new Map<number, CsfAp[]>();
  for (const a of aps) if (a.kpiId) byKpi.set(a.kpiId, [...(byKpi.get(a.kpiId) ?? []), a]);
  for (const k of kpis) {
    const where = `KPI ${k.number}`;
    if (!cut(k.definition)) item("cards", CARD_KIND, "kpi_definition_missing", where, "no definition");
    if (!cut(k.sourceSystem)) item("cards", "look", "kpi_source_missing", where, "no data source");
    if (!k.ownerUserId) item("cards", CARD_KIND, "kpi_owner_missing", where, "no owner");
    else if (!active.has(k.ownerUserId)) item("cards", CARD_KIND, "kpi_owner_left", where, "the owner has left");
    const have = phased.get(k.id) ?? new Set<number>();
    const missing: number[] = [];
    if (k.groupStdOrd === null) for (let m = 1; m <= 12; m++) if (!have.has(m)) missing.push(m);
    if (missing.length) item("cards", CARD_KIND, "kpi_phasing", where, `not phased for month${missing.length === 1 ? "" : "s"} ${missing.join(", ")}`);
    const mine = byKpi.get(k.id) ?? [];
    const ws = mine.map((a) => peNum(a.weight));
    if (mine.length && ws.every((w) => w !== null) && Math.abs(pySum(ws as number[]) - 100) > 1e-6) item("cards", CARD_KIND, "ap_weights_sum", where, `action plan weights add up to ${pyG(pySum(ws as number[]))}, not 100`);
  }
  for (const a of aps) {
    const where = `Action plan ${a.number || a.name}`;
    if (!a.kpiId) item("cards", CARD_KIND, "ap_no_kpi", where, "link it to a KPI");
    if (!a.ownerUserId) item("cards", CARD_KIND, "ap_owner_missing", where, "no owner");
    else if (!active.has(a.ownerUserId)) item("cards", CARD_KIND, "ap_owner_left", where, "the owner has left");
    if (!a.startOn || !a.endOn) item("cards", CARD_KIND, "ap_dates_missing", where, "the start or end date is missing");
    else if (a.startOn > a.endOn) item("cards", CARD_KIND, "ap_dates_order", where, "the start is after the end");
  }
  for (const i of inds) if (i.ownerUserId && !active.has(i.ownerUserId)) item("cards", CARD_KIND, "ind_owner_left", `Indicator ${i.name}`, "the owner has left");
  for (const r of d.ownerToConfirm) {
    if (r.slot === "ind") item("cards", CARD_KIND, "owner_to_confirm", `Indicator ${r.name}`, "an owner to confirm from the submitted copy");
    else if (r.slot === "contrib") item("cards", CARD_KIND, "owner_to_confirm", `KPI ${r.number}`, "a co-owner to confirm from the submitted copy");
  }

  // --- the Group CSF
  const got = store.groupStd(plan.fy);
  if (got) {
    const eligible = csfGroupEligible(plan.status, plan.signedBuAt, plan.signedGceoAt, plan.signedEcAt) && !store.commitAgreed(plan.businessGroup, plan.company, plan.fy);
    const gf = facs.filter((f) => f.groupStdFy === plan.fy);
    if (!gf.length) {
      if (eligible) item("group", "block", "group_missing", "Form A", "the Group CSF is missing");
      else item("group", "look", "group_older", "Form A", "made with an earlier Group standard: it has no Group CSF");
    } else {
      const g0 = gf[0];
      if (g0.number !== Math.max(...facs.map((f) => f.number))) item("group", "block", "group_not_last", `CSF ${g0.number}`, "the Group CSF must be the last CSF");
      const diffs = store.groupStdDiffs(planId, plan.fy, got.std, got.skpis);
      if (diffs.length) {
        if (eligible) item("group", "block", "group_differs", `CSF ${g0.number}`, `differs from the Group standard: ${diffs.join("; ")}`);
        else item("group", "look", "group_older", `CSF ${g0.number}`, `made with an earlier Group standard: ${diffs.join("; ")}`);
      }
      const seat = store.groupOwnerOf(plan.businessGroup, plan.company);
      for (const k of kpis) {
        if (k.factorId !== g0.id || k.groupStdOrd === null) continue;
        const where = `KPI ${k.number}`;
        const roleOnly = k.ownerUserId === null && pyStrip(k.ownerRoleText ?? "") !== "";
        if (k.groupUnitOwn === 1 || roleOnly) { /* the plan's own owner (group_unit_own), or a role shown while nobody is named (u15), stands: no seat finding */ }
        else if (!seat) item("group", GROUP_SETUP_KIND, "kpi_owner_seat", where, "the unit has no BU CEO seat holder");
        else if ((k.ownerUserId || 0) !== seat) item("group", GROUP_SETUP_KIND, "kpi_owner_seat", where, "the owner is not the unit's BU CEO seat holder");
        if (peNum(k.baseline) === null) item("group", GROUP_SETUP_KIND, "group_baseline_missing", where, "no baseline");
        else if (!k.baselineCheckedAt) item("group", GROUP_SETUP_KIND, "group_baseline_unchecked", where, "the baseline is not yet checked against the unit baselines");
      }
    }
  }
  return out;
}

export interface GapLine {
  code: string;
  where: string;
  text: string;
}
const gapOf = (i: CheckItem): GapLine => ({ code: i.code, where: i.where, text: i.text });

/** csf_plan_gaps: the blocks only. */
export function csfPlanGaps(store: CsfPlanCheckStore, planId: number): GapLine[] {
  return csfPlanCheck(store, planId).filter((i) => i.kind === "block").map(gapOf);
}
/** csf_plan_open: the blocks of a passed or fresh check. */
export function csfPlanOpen(store: CsfPlanCheckStore, planId: number, check: CheckItem[] | null = null): GapLine[] {
  return (check ?? csfPlanCheck(store, planId)).filter((i) => i.kind === "block").map(gapOf);
}
/** csf_plan_setup: the set-up items (looks whose code is a set-up code). */
export function csfPlanSetup(store: CsfPlanCheckStore, planId: number, check: CheckItem[] | null = null): GapLine[] {
  return (check ?? csfPlanCheck(store, planId)).filter((i) => i.kind !== "block" && SETUP_CODES.has(i.code)).map(gapOf);
}

// `num` is the module's other `_num`; kept imported so a reader sees the two are different functions.
export const _csfNum = num;
