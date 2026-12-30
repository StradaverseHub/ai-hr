// OneHR CSF port, C5b-ii-b: the CSF import's resolve step (source_module_import 1530-2172 at rev-d): a parsed draft plus the super admin's answers becomes the plan's rows, the questions
// still open (items) and the findings (flags). Pure: no clock, model or database. The Group branch's _group_csf is C5b-iii's, so it is an injected seam (ResolveDeps.groupCsf), exactly as the
// oracle stubs it. Parity oracle: scripts/onehr-parity/csf/csf_c5b2b.py.
import { createHash } from "node:crypto";
import { pyRe } from "./csf-chat-text";
import { PyDate, PyError, floatOfText, pyRound, pyStr, pySum, truthy } from "./csf-py";
import { pyHead, pyIntOfText, pyLen, pySplit, pyStrip } from "./csf-pytext";
import {
  allDates, clip, close, low, lines, matchPerson, norm, parseFigure, partsKind, phUnit, plain, readDirection, readFrequency, shortTitle,
  sourceClause, splitNameDef, splitNames, fig, pn,
} from "./csf-import-forms";
import type { Person } from "./csf-import-forms";
import { apNumber, apTargetValue, groupCsfNo, groupMatchKpis, kkey, kpiRenumberMap, suggestApTarget } from "./csf-import-ai";
import { YTD_BASES, csfPhasingYtds } from "./csf-score";
import { CSF_FY_START_MONTH, FREQ_DUE, FREQ_WORD, csfFyMonthEnd } from "./csf-periods";
import { csfDueMonthsWord } from "./csf-review-view";

type Obj = { [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

const ci = (src: string): RegExp => pyRe(src, true);
const cs = (src: string): RegExp => pyRe(src, false);

export const LIMITS: Readonly<Record<string, number>> = {
  csf_name: 120, kpi_name: 120, definition: 600, formula: 400, ms: 120, what: 600, steps: 600, evidence: 400, ind_name: 120, response: 400, ap_target: 160,
};
export const YTD_LABEL: Readonly<Record<string, string>> = { sum: "Add the months", average: "Average the months", latest: "The latest month" };
export const FORM_OF_GAP: Readonly<Record<string, string>> = {
  csf_none: "Form A", csf_weight_missing: "Form A", csf_weights_sum: "Form A", kpi_none: "Form A", kpi_weight_missing: "Form A, B1", kpi_weights_sum: "Form A",
  kpi_owner_missing: "Form A, B1", kpi_owner_left: "Form A, B1", kpi_phasing: "Form B2", kpi_lines_missing: "Form A, B1", kpi_target_zero: "Form A, B1",
  kpi_lines_order: "Form A, B1", ap_owner_missing: "Form B3", ap_owner_left: "Form B3", ap_dates_missing: "Form B3", ap_dates_order: "Form B3",
  ind_owner_left: "Form B4", no_plan: "Plan",
};
export const MONTH_LONG: readonly string[] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const PARTS_KIND_WORDS: Readonly<Record<string, string>> = {
  sum: "the parts add up to the KPI", average: "the KPI is the average of its parts", either: "two goals: red if either is red", rule: "scored by the file's own rule",
};

// ---- Python helpers ---------------------------------------------------------------------------
/** float(x) for what a decision or a figure can hold: a number, or text. */
function pyFloatOf(x: unknown): number {
  if (typeof x === "number") return x;
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "string") return floatOfText(x);
  throw new PyError("TypeError", "float() argument must be a string or a real number");
}

/** repr(float): the shortest round-trip digits, exponent form below 1e-4 and from 1e16 (Python's rule; JS String differs there). */
export function pyReprFloat(x: number): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x < 0 ? "-inf" : "inf";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const sign = x < 0 ? "-" : "";
  const [mant, expS] = Math.abs(x).toExponential().split("e") as [string, string];
  const exp = Number(expS);
  const digits = mant.replace(".", "");
  if (exp >= -4 && exp < 16) {
    if (exp >= 0) {
      const intPart = digits.length > exp + 1 ? digits.slice(0, exp + 1) : digits.padEnd(exp + 1, "0");
      const frac = digits.length > exp + 1 ? digits.slice(exp + 1) : "0";
      return `${sign}${intPart}.${frac}`;
    }
    return `${sign}0.${"0".repeat(-exp - 1)}${digits}`;
  }
  const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
  const e = Math.abs(exp);
  return `${sign}${m}e${exp < 0 ? "-" : "+"}${e < 10 ? "0" : ""}${e}`;
}


const or = <T>(x: T | null | undefined, d: T): T => (truthy(x) ? (x as T) : d);
const get = (d: Obj | null | undefined, k: string): any => (d && Object.hasOwn(d, k) ? d[k] : null); // eslint-disable-line @typescript-eslint/no-explicit-any
const fileCsf = (no: unknown): number => pyIntOfText(String(no).split(".")[0] as string);

function cmpKey(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return (a[i] as number) < (b[i] as number) ? -1 : 1;
  return a.length - b.length;
}

// ---- _R and _Quiet -----------------------------------------------------------------------------
export interface Rlike {
  people: Person[];
  byEid: Map<unknown, Person>;
  dec: Obj;
  items: Obj[];
  flags: Obj[];
  fmap: Map<string, string>;
  pn(no: string): string;
  item(key: string, kind: string, group: string, where: string, label: string, kw?: Obj): Obj;
  flag(code: string, kind: string, form: string, text: string, o?: { kpi?: string | null; action?: string; covers?: unknown[][] }): void;
  person(eid: unknown): Person | undefined;
}

export class R implements Rlike {
  people: Person[];
  byEid: Map<unknown, Person>;
  dec: Obj;
  items: Obj[] = [];
  flags: Obj[] = [];
  fmap = new Map<string, string>();
  constructor(people: Person[], decisions: Obj | null | undefined) {
    this.people = people;
    this.dec = truthy(decisions) ? (decisions as Obj) : {};
    this.byEid = new Map();
    for (const p of people) this.byEid.set(p.eid, p);
  }
  pn(no: string): string { return this.fmap.has(no) ? (this.fmap.get(no) as string) : no; }
  flag(code: string, kind: string, form: string, text: string, o: { kpi?: string | null; action?: string; covers?: unknown[][] } = {}): void {
    this.flags.push({ code, kind, form, text, kpi: o.kpi ?? null, action: o.action ?? "Note it", covers: (o.covers ?? []).map((c) => [...c]) });
  }
  item(key: string, kind: string, group: string, where: string, label: string, kw: Obj = {}): Obj {
    const it: Obj = { ...kw, key, kind, group, where, label, fid: "d_" + createHash("sha1").update(key, "utf8").digest("hex").slice(0, 10) };
    it.answer = Object.hasOwn(this.dec, key) ? this.dec[key] : null;
    this.items.push(it);
    return it;
  }
  person(eid: unknown): Person | undefined { return this.byEid.get(truthy(eid) ? eid : ""); }
}

/** A Group KPI's questions and findings are not asked: items answer None, flags vanish; it still reads the same people and numbering. */
export class Quiet implements Rlike {
  people: Person[];
  byEid: Map<unknown, Person>;
  dec: Obj = {};
  items: Obj[] = [];
  flags: Obj[] = [];
  fmap: Map<string, string>;
  constructor(r: Rlike) { this.people = r.people; this.byEid = r.byEid; this.fmap = r.fmap; }
  pn(no: string): string { return this.fmap.has(no) ? (this.fmap.get(no) as string) : no; }
  item(): Obj { return { answer: null }; }
  flag(): void { /* nothing */ }
  person(eid: unknown): Person | undefined { return this.byEid.get(truthy(eid) ? eid : ""); }
}

export const peopleOf = (r: Rlike): Person[] => r.people;

// ---- small readers -----------------------------------------------------------------------------
/** _fmt: a figure the way it is written on a form: RM210m, 94%, 52 days. */
export function fmt(v: number | null, u: unknown = ""): string {
  const us = truthy(u) ? (u as string) : "";
  const m = cs("^(RM|USD|SGD|MYR|US\\$|S\\$|\\$)\\s*(.*)$").exec(us);
  if (m) return (m[1] as string) + plain(v) + pyStrip(m[2] as string);
  if (u === "%" || u === "x") return plain(v) + (u as string);
  return plain(v) + (truthy(u) ? " " + (u as string) : "");
}

export function wfig(f: Obj | null | undefined): Obj | null | undefined {
  if (truthy(f) && (f as Obj).why === "ok" && !(0 <= (f as Obj).v && (f as Obj).v <= 100)) return { ...(f as Obj), v: null, why: "text" };
  return f;
}

export function textField(r: Rlike, key: string, where: string, label: string, value: unknown, limit: number, group = "fix"): string {
  const v = (truthy(value) ? value : "") as string;
  if (pyLen(v) <= limit) return v;
  r.item(key, "text", group, where, label, { check: "text", limit, initial: v, hint: `The file's words run to ${pyLen(v)} characters; the plan field takes ${limit}.` });
  r.flag("too_long", "look", "Form A, B1", `${where}: ${label.toLowerCase()} runs to ${pyLen(v)} characters; the plan takes ${limit}`, {
    kpi: where.startsWith("KPI ") ? [...where].slice(4).join("") : null, action: "Shorten it",
  });
  const ans = get(r.dec, key);
  return ans !== null && ans !== undefined ? ans : clip(v, limit);
}

export function pickFig(r: Rlike, k: Obj, field: string, label: string): [number | null, string] {
  const no = k.no as string;
  let sa = get(or(k.a, {}), field) as Obj | null;
  let sb = get(or(k.b, {}), field) as Obj | null;
  if (field === "wt") { sa = (wfig(sa) ?? null) as Obj | null; sb = (wfig(sb) ?? null) as Obj | null; }
  const va = truthy(sa) && (sa as Obj).why === "ok" ? ((sa as Obj).v as number) : null;
  const vb = truthy(sb) && (sb as Obj).why === "ok" ? ((sb as Obj).v as number) : null;
  const ua = (truthy(sa) ? get(sa, "u") : "") as string, ub = (truthy(sb) ? get(sb, "u") : "") as string;
  if (va !== null && vb !== null && !close(va, vb)) {
    const key = `fig:${no}:${field}`;
    r.item(key, "choice", "fig", "KPI " + no, `${label} of KPI ${no}`, { options: [["a", "Form A: " + fmt(va, ua)], ["b", "Card B1: " + fmt(vb, ub)]] });
    r.flag("figure_diff", "look", "Form A, B1", `KPI ${no} ${label.toLowerCase()} reads ${fmt(va, ua)} on Form A and ${fmt(vb, ub)} on its card`, { kpi: no, action: "Pick one" });
    return get(r.dec, key) === "b" ? [vb, ub] : [va, ua];
  }
  if (va !== null) return [va, ua];
  if (vb !== null) return [vb, ub];
  const raw = [sa, sb].filter((s) => truthy(s) && (s as Obj).why === "text").map((s) => (s as Obj).raw as string);
  const ai = get(or(k.ai, {}), field);
  if (ai !== null && ai !== undefined) {
    const key = `ai:${no}:${field}`;
    r.item(key, "text", "read", "KPI " + no, `${label} of KPI ${no}`, {
      check: "num", initial: plain(ai), hint: `AI+ read this from the file (“${clip(raw.join(" / "), 90)}”). Confirm it, change it, or clear it.`,
    });
    r.flag("ai_read", "look", "Form A, B1", `KPI ${no}: AI+ read the ${label.toLowerCase()} as ${plain(ai)} from “${clip(raw.join(" / "), 60)}”`, { kpi: no, action: "Confirm it" });
    const ans = get(r.dec, key);
    if (ans === null || ans === undefined) return [ai, ""];
    try { return [ans !== "" ? pyFloatOf(ans) : null, ""]; } catch (e) { if (e instanceof PyError && e.pyClass === "ValueError") return [ai, ""]; throw e; }
  }
  if (raw.length && field === "baseline") {
    r.flag("unreadable", "look", "Form A, B1", `KPI ${no}: the baseline is not a single figure (the file says “${clip(raw[0], 60)}”) and is left empty`, { kpi: no, action: "Ask the BU" });
    return [null, ""];
  }
  if (raw.length) {
    const key = `num:${no}:${field}`;
    r.item(key, "text", "read", "KPI " + no, `${label} of KPI ${no}`, {
      check: "num", initial: "", hint: "The file says: " + pyHead(raw.join(" / "), 200), ...(field === "wt" ? { lo: 0, hi: 100 } : {}),
    });
    const needed = field === "threshold" || field === "target" || field === "wt";
    r.flag("unreadable", needed ? "block" : "look", "Form A, B1", `KPI ${no}: the ${label.toLowerCase()} is not a single figure (the file says “${clip(raw[0], 70)}”)`, {
      kpi: no, action: "Enter it",
      covers: field === "threshold" || field === "target" ? [["kpi_lines_missing", "KPI " + r.pn(no)]] : field === "wt" ? [["kpi_weight_missing", "KPI " + r.pn(no)]] : [],
    });
    const ans = get(r.dec, key);
    if (ans !== null && ans !== undefined && ans !== "") {
      try { return [pyFloatOf(ans), ""]; } catch (e) { if (!(e instanceof PyError && e.pyClass === "ValueError")) throw e; }
    }
  }
  return [null, ""];
}

export function inferBasis(pm: readonly (number | null)[] | null, cum: readonly (number | null)[] | null): string | null {
  if (!truthy(cum) || (cum as unknown[]).some((x) => x === null) || (pm as unknown[]).some((x) => x === null)) return null;
  const c = cum as number[], p = pm as number[];
  const sums: number[] = [], avgs: number[] = [];
  let run = 0;
  p.forEach((v, i) => { run += v; sums.push(run); avgs.push(run / (i + 1)); });
  for (const [name, ref] of [["sum", sums], ["average", avgs], ["latest", p]] as [string, number[]][]) {
    const n = Math.min(c.length, ref.length);
    let all = true;
    for (let i = 0; i < n; i++) if (!close(c[i] as number, ref[i] as number)) { all = false; break; }
    if (all) return name;
  }
  return null;
}

// ---- the owner ---------------------------------------------------------------------------------
export function owner(r: Rlike, k: Obj, people: Person[]): [string, string[]] {
  const no = k.no as string;
  const a = or(k.a, {}) as Obj, b = or(k.b, {}) as Obj;
  const na = splitNames(get(a, "owner"), people), nb = splitNames(get(b, "owner"), people);
  const prim = na.length ? (na[0] as string) : nb.length ? (nb[0] as string) : "";
  const contribNames = [...(na.length ? na.slice(1) : nb.slice(1)), ...splitNames(get(b, "contrib"), people).filter((x) => truthy(x))];
  const ma = na.length ? matchPerson(people, na[0]) : null;
  const mb = nb.length ? matchPerson(people, nb[0]) : null;
  const key = "own:" + no;
  const mp = na.length ? ma : mb;
  let need = false, why = "";
  if (na.length && nb.length && pn(na[0]) !== pn(nb[0]) && !(ma![0] === "one" && mb![0] === "one" && (ma![1] as Person).id === (mb![1] as Person).id)) {
    // _pn is the names' own tidy: the same function the figure and name readers use
    need = true; why = "differ";
    r.flag("owner_differs", "look", "Form A, B1", `KPI ${no}: Form A names “${clip(na[0], 40)}” as owner and its card names “${clip(nb[0], 40)}”. Form A is the source; the BU confirms`, { kpi: no, action: "Confirm owners" });
  }
  if (!prim) {
    need = true; why = "none";
    r.flag("owner_missing", "block", "Form A, B1", `KPI ${no}: the file names no owner`, { kpi: no, action: "Pick the owner", covers: [["kpi_owner_missing", "KPI " + r.pn(no)]] });
  } else if ((mp as unknown[])[0] !== "one") {
    need = true; why = why || "unmatched";
    r.flag("owner_unmatched", "block", "Form A, B1", `KPI ${no}: the owner “${clip(prim, 40)}” isn't one person in this unit`, { kpi: no, action: "Pick the owner", covers: [["kpi_owner_missing", "KPI " + r.pn(no)]] });
  }
  const initial = ma && ma[0] === "one" ? (ma[1] as Person).eid : na.length ? "" : mb && mb[0] === "one" ? (mb[1] as Person).eid : "";
  let eid: unknown;
  if (need) {
    const hints: Obj = {
      differ: na.length && nb.length ? `Form A: “${na[0]}”; the card: “${nb[0]}”.` : "",
      none: "The file names nobody as owner.",
      unmatched: `The file says “${clip(prim, 60)}”; nobody in the unit matches it exactly (or two people do).`,
    };
    r.item(key, "person", "owner", "KPI " + no, "Owner of KPI " + no, { initial, hint: Object.hasOwn(hints, why) ? hints[why] : "" });
    const ans = get(r.dec, key);
    eid = ans !== null && ans !== undefined ? ans : initial;
  } else eid = ((mp as unknown[])[1] as Person).eid;
  eid = r.person(eid) ? eid : "";
  const many = na.length ? na.slice(1) : nb.slice(1);
  if (many.length) {
    r.flag("owner_many", "look", "Form A", `KPI ${no} names more than one owner (${(na.length ? na : nb).slice(0, 4).map((x) => clip(x, 30)).join(", ")}): the first is the owner, the rest are contributors`, { kpi: no, action: "Confirm owners" });
  }
  const contrib: string[] = [], lost: string[] = [];
  for (const nm of contribNames) {
    const [st, p] = matchPerson(people, nm);
    if (st === "one") {
      const pe = (p as Person).eid as string;
      if (pe !== eid && !contrib.includes(pe)) contrib.push(pe);
    } else lost.push(nm);
  }
  if (lost.length) {
    r.flag("contributor_unmatched", "look", "Form B1", `KPI ${no}: ${lost.length} contributor${lost.length === 1 ? "" : "s"} left out, not one person in this unit (${lost.slice(0, 3).map((x) => clip(x, 30)).join(", ")})`, { kpi: no, action: "Note it" });
  }
  return [eid as string, contrib.slice(0, 10)];
}

// ---- a KPI's parts -----------------------------------------------------------------------------
export function resParts(r: Rlike, out: Obj, no: string, fparts: Obj[], b: Obj, ph: Obj | null, basis: string): void {
  out.phasing_basis = clip(norm(or(get(ph, "basis"), "")), 600);
  out.parts = []; out.parts_kind = null; out.score_rule = "";
  if (fparts.length < 2) return;
  const [kind, rule] = partsKind(fparts, or(get(b, "scoring"), ""));
  out.parts_kind = kind; out.score_rule = clip(rule, 600);
  for (const x of fparts) {
    const vals = (truthy(x.month) ? (x.month as Obj[]) : new Array(12).fill(null)).map((f) => (truthy(f) && f.why === "ok" ? f.v : null));
    const twin = truthy(get(x, "ytd")) && !truthy(get(x, "cum")) ? (x.ytd as Obj[]).map((f) => (truthy(f) && f.why === "ok" ? f.v : null)) : null;
    const pb = truthy(get(x, "cum")) ? "latest" : inferBasis(vals, twin) ?? basis;
    const name = clip(norm(x.label), LIMITS.kpi_name as number) || "Part";
    out.parts.push({
      label: name, role: x.role, unit: phUnit(x, out.unit), direction: readDirection(x.label) || out.direction, pm: vals,
      ytd: truthy(twin) && (twin as unknown[]).some((v) => v !== null) ? twin : csfPhasingYtds(vals, pb), basis: pb,
    });
  }
  r.flag("parts_read", "look", "Form B2", `KPI ${no}: ${out.parts.length} parts read (${(out.parts as Obj[]).map((p) => clip(p.label, 30) + (p.role === "scored" ? "" : ` (${p.role})`)).join(", ")}); ${PARTS_KIND_WORDS[kind]}`, { kpi: no, action: "Note it" });
}

// ---- one KPI -----------------------------------------------------------------------------------
export function resKpi(r: Rlike, k: Obj, people: Person[], csf: unknown, g: Obj | null = null): Obj {
  void csf;
  const no = k.no as string;
  const a = or(k.a, {}) as Obj, b = or(k.b, {}) as Obj;
  const where = "KPI " + no;
  const q: Rlike = truthy(g) ? new Quiet(r) : r;
  const [aName, aDef] = splitNameDef(get(a, "name_def"));
  let name: string, definition: string;
  if (truthy(g)) { name = (g as Obj).name; definition = or(get(g, "definition"), ""); }
  else {
    name = textField(r, `txt:${no}:name`, where, "Name of KPI " + no, norm(get(b, "name")) || aName || "KPI " + no, LIMITS.kpi_name as number);
    definition = textField(r, `txt:${no}:definition`, where, "Definition of KPI " + no, norm(get(b, "definition")) || aDef, LIMITS.definition as number);
  }
  const formula = textField(r, `txt:${no}:formula`, where, "Formula of KPI " + no, or(get(a, "formula"), ""), LIMITS.formula as number);
  const out: Obj = { number: r.pn(no), file_no: no, name, definition, formula, aps: [], inds: [], ai_fields: [], gate: false };
  const units: [boolean, string][] = [];
  for (const [f, lab] of [["baseline", "Baseline"], ["threshold", "Threshold"], ["target", "Target"], ["stretch", "Stretch"]] as [string, string][]) {
    const [v, u] = pickFig(f === "baseline" ? r : q, k, f, lab);
    out[f] = v;
    if (u) units.push([f !== "target", u]);
    if (v !== null && ![a, b].some((s) => get(get(s, f), "why") === "ok") && Object.hasOwn(or(k.ai, {}), f)) out.ai_fields.push(f);
  }
  const [w] = pickFig(q, k, "wt", "Weight");
  out.weight = w;
  units.sort((x, y) => (x[0] === y[0] ? (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0) : x[0] ? 1 : -1));
  out.unit = (units.length ? (units[0] as [boolean, string])[1] : "") || "";
  // direction
  const da = readDirection(get(a, "freqdir"));
  const db = readDirection(get(b, "direction_txt"), get(b, "scoring"));
  let direction: string | null;
  const lab2: Obj = { higher: "Higher is better", lower: "Lower is better" };
  if (da && db && da !== db) {
    const key = `fig:${no}:direction`;
    q.item(key, "choice", "fig", where, "Direction of KPI " + no, { options: [["a", "Form A: " + lab2[da]], ["b", "Card B1: " + lab2[db]]] });
    q.flag("figure_diff", "look", "Form A, B1", `KPI ${no}: Form A says ${(lab2[da] as string).toLowerCase()}, its card says ${(lab2[db] as string).toLowerCase()}`, { kpi: no, action: "Pick one" });
    direction = get(q.dec, key) === "b" ? db : da;
  } else {
    direction = da || db;
    const aid = get(or(k.ai, {}), "direction");
    if (truthy(aid) && !direction) {
      const key = "aidir:" + no;
      q.item(key, "choice", "read", where, "Direction of KPI " + no, {
        initial: aid, options: [["higher", "Higher is better"], ["lower", "Lower is better"]],
        hint: `AI+ read “${aid === "lower" ? "lower is better" : "higher is better"}” from the file's words. Confirm it or pick the other.`,
      });
      q.flag("ai_read", "look", "Form A, B1", `KPI ${no}: AI+ read the direction as ${aid} is better`, { kpi: no, action: "Confirm it" });
      direction = or(get(q.dec, key), aid);
      out.ai_fields.push("direction");
    }
    if (!direction) {
      const key = "dir:" + no;
      q.item(key, "choice", "read", where, "Direction of KPI " + no, { options: [["higher", "Higher is better"], ["lower", "Lower is better"]] });
      q.flag("direction_unread", "look", "Form A, B1", `KPI ${no}: the file doesn't say whether higher or lower is better`, { kpi: no, action: "Pick one" });
      direction = or(get(q.dec, key), "higher");
    }
  }
  out.direction = direction;
  const gateWords = [or(get(a, "freqdir"), ""), or(get(b, "direction_txt"), ""), or(get(b, "scoring"), "")].join(" ").toLowerCase();
  out.gate = truthy(get(b, "gate")) || cs("\\bgate\\b").test(gateWords);
  out.frequency = "monthly";
  const fileFreq = readFrequency(get(a, "freqdir")) || readFrequency(get(b, "freq_txt"));
  // the monthly plan
  const ph = (truthy(get(b, "phasing")) ? b.phasing : get(b, "phasing")) as Obj | null;
  const pm: (number | null)[] = new Array(12).fill(null);
  let cum: (number | null)[] | null = null;
  if (truthy(ph) && truthy(get(ph, "month"))) {
    const bad: string[] = [];
    (ph as Obj).month.forEach((f: Obj, i: number) => {
      if (f.why === "ok") { if (i >= 12) throw new PyError("IndexError", "list assignment index out of range"); pm[i] = f.v; }
      else if (f.why === "text") { if (i >= 12) throw new PyError("IndexError", "tuple index out of range"); bad.push((MONTH_LONG[i] as string).slice(0, 3)); }
    });
    if (bad.length) q.flag("phasing_unreadable", "look", "Form B2", `KPI ${no}: the plan for ${bad.join(", ")} isn't a single figure and is left empty`, { kpi: no, action: "Ask the BU" });
    if (truthy(get(ph, "ytd"))) cum = (ph as Obj).ytd.map((f: Obj) => (f.why === "ok" ? f.v : null));
  } else if (truthy(ph) && truthy(get(ph, "note"))) {
    q.flag("phasing_prose", "block", "Form B2", `KPI ${no}: the card gives the monthly plan in words, not figures`, { kpi: no, action: "Ask the BU", covers: [["kpi_phasing", "KPI " + r.pn(no)]] });
  } else if (truthy(b) && !truthy(ph)) {
    q.flag("phasing_missing", "block", "Form B2", `KPI ${no}: the card has no monthly plan table`, { kpi: no, action: "Ask the BU", covers: [["kpi_phasing", "KPI " + r.pn(no)]] });
  }
  const fparts: Obj[] = truthy(g) ? [] : (or(get(ph, "parts"), []) as Obj[]).map((x) => ({ ...x }));
  const pvals: number[] = [];
  for (const x of fparts) for (const f of (truthy(x.month) ? x.month : []) as Obj[]) if (truthy(f) && f.why === "ok") pvals.push(f.v);
  let basis: string | null = truthy(get(ph, "running")) && fparts.length ? "latest" : inferBasis(pm, cum);
  if (basis === null) {
    basis = "sum";
    if (pm.some((v) => v !== null) || pvals.length) {
      const key = "ytd:" + no;
      q.item(key, "choice", "read", where, "Year to date of KPI " + no, { options: YTD_BASES.map((x) => [x, YTD_LABEL[x]]) });
      q.flag("basis_unread", "look", "Form B2", `KPI ${no}: the file doesn't say how the year to date builds (add, average or latest month)`, { kpi: no, action: "Pick one" });
      basis = or(get(q.dec, key), "sum");
    }
  }
  out.ytd_basis = basis;
  const fmonths = FREQ_DUE.get(fileFreq || "") as readonly number[] | undefined;
  const monthsNd = (keep: (m: number) => boolean): Obj => { const o: Obj = {}; for (let m = 1; m <= 12; m++) if (keep(m)) o[m] = "none"; return o; };
  const freqWord = (): string => (Object.hasOwn(FREQ_WORD, fileFreq as string) ? (FREQ_WORD as Obj)[fileFreq as string] : (fileFreq as string));
  if (fmonths && fmonths.length && !truthy(g) && !fparts.length && !out.gate && out.target !== null && pm.every((v): boolean => { return v === null; })) {
    const t = out.target as number;
    const rt = pyReprFloat(pyFloatOf(t));
    const dec = rt.includes(".") ? (rt.split(".")[1] as string).replace(/0+$/, "").length : 0;
    const each = basis === "sum" ? pyRound(t / fmonths.length, dec) : t;
    for (const m of fmonths) pm[m - 1] = each;
    if (basis === "sum") pm[(fmonths[fmonths.length - 1] as number) - 1] = pyRound(t - each * (fmonths.length - 1), Math.max(dec, 6));
    q.flag("phasing_from_frequency", "look", "Form A", `KPI ${no}: the file says ${freqWord()} and gives no monthly plan, so its target is in ${csfDueMonthsWord("monthly", monthsNd((m) => !fmonths.includes(m)), MONTH_LONG)}`, { kpi: no, action: "Check the months" });
  } else if (fmonths && fmonths.length && !truthy(g) && !fparts.length && !out.gate) {
    const zeros: number[] = [];
    for (let m = 1; m <= 12; m++) if (!fmonths.includes(m) && pm[m - 1] !== null && pyFloatOf(pm[m - 1]) === 0) zeros.push(m);
    if (zeros.length) {
      for (const m of zeros) pm[m - 1] = null;
      q.flag("phasing_from_frequency", "look", "Form A", `KPI ${no}: the file says ${freqWord()}, so its 0 months (${csfDueMonthsWord("monthly", monthsNd((m) => !zeros.includes(m)), MONTH_LONG)}) are left empty: a month with no target is not due`, { kpi: no, action: "Check the months" });
    }
  }
  out.pm = pm;
  if (basis === "sum" && pm.every((v) => v !== null) && out.target !== null && !out.gate) {
    const tot = pySum(pm as number[]);
    if (Math.abs(tot - (out.target as number)) > Math.max(0.01, 0.0005 * Math.abs(out.target as number))) {
      q.flag("phasing_sum", "look", "Form B2", `KPI ${no}: the monthly plan adds up to ${plain(tot)}, not the target ${plain(out.target)}`, { kpi: no, action: "Ask the BU" });
    }
  }
  resParts(r, out, no, fparts, b, ph, basis as string);
  const ms: Obj = {};
  let clipped = false;
  const msList = or(get(ph, "ms"), []) as string[];
  [3, 6, 9, 12].forEach((m, i) => {
    const t = i < msList.length ? msList[i] : "";
    if (truthy(t)) {
      if (pyLen(t as string) > (LIMITS.ms as number)) clipped = true;
      ms[m] = clip(t, LIMITS.ms as number);
    }
  });
  if (clipped) r.flag("milestone_clipped", "look", "Form B2", `KPI ${no}: a quarterly milestone is longer than the field takes and is cut at a word`, { kpi: no, action: "Note it" });
  out.ms = ms;
  const src = pyStrip(or(get(b, "source"), ""));
  if (src) {
    const [clause, cut] = sourceClause(src);
    out.source_system = clause;
    if (cut) r.flag("source_cut", "look", "Form B1", `KPI ${no}: the data source is cut to its first clause (80 characters)`, { kpi: no });
  } else {
    out.source_system = "";
    r.flag("source_missing", "look", "Form B1", `KPI ${no} has no data source`, { kpi: no, action: "Ask the BU" });
  }
  const ai = or(k.ai, {}) as Obj;
  out.arrives = or(get(ai, "arrives"), "typed");
  out.automatable = or(get(ai, "automatable"), "no");
  if (truthy(get(ai, "arrives"))) out.ai_fields.push("arrives");
  if (truthy(get(ai, "automatable"))) out.ai_fields.push("automatable");
  [out.owner, out.contrib] = owner(q, k, r.people);
  // action plans
  (or(get(b, "aps"), []) as Obj[]).forEach((ap, i0) => {
    const i = i0 + 1;
    const awhere = `KPI ${no} AP ${i}`;
    const whatRaw = lines(ap.what).join("\n");
    const kind = ci("^\\s*\\[w\\]").test(whatRaw) || ["w", "working"].includes(low(get(ap, "bw"))) ? "working" : "build";
    const what = whatRaw.replace(cs("^\\s*\\[[A-Za-z]\\]\\s*"), "");
    let title = shortTitle(what);
    if (!title) title = `Action plan ${i} of KPI ${no}`;
    const whatT = textField(r, `aptxt:${no}:${i}:what`, awhere, `What will change, KPI ${no} AP ${i}`, what, LIMITS.what as number);
    const stepsT = textField(r, `aptxt:${no}:${i}:steps`, awhere, `Key steps, KPI ${no} AP ${i}`, lines(ap.steps).join("\n"), LIMITS.steps as number);
    const evT = textField(r, `aptxt:${no}:${i}:evidence`, awhere, `Evidence of done, KPI ${no} AP ${i}`, lines(ap.evidence).join("\n"), LIMITS.evidence as number);
    const tgtRaw = apTargetValue(norm(get(ap, "target")));
    let target: string;
    if (tgtRaw) target = textField(r, `aptxt:${no}:${i}:target`, awhere, `Target, KPI ${no} AP ${i}`, tgtRaw, LIMITS.ap_target as number);
    else {
      const sug = suggestApTarget(what);
      target = "";
      if (sug) {
        const tkey = `aptgt:${no}:${i}`;
        r.item(tkey, "text", "fix", awhere, `Target, KPI ${no} action plan ${i} (suggested)`, {
          check: "text", limit: LIMITS.ap_target, initial: sug,
          hint: `Read from the plan's own words: “${clip(norm(what), 140)}”. Keep it, change it, or clear it (then it reads “complete by” its end month).`,
        });
        r.flag("ap_target_suggested", "look", "Form B3", `KPI ${no} AP ${i}: a target is suggested from its words (${clip(sug, 60)})`, { kpi: no, action: "Keep, change or clear it" });
        const ans = get(r.dec, tkey);
        target = ans !== null && ans !== undefined ? ans : "";
      }
    }
    const names = splitNames(ap.owner, r.people);
    const [st, p] = names.length ? matchPerson(peopleOf(r), names[0]) : ["none", null];
    const okey = `apown:${no}:${i}`;
    let apOwner: string;
    if (st !== "one") {
      r.item(okey, "person", "owner", awhere, `Owner of KPI ${no} action plan ${i}`, {
        initial: "", hint: names.length ? `The file says “${clip(names[0], 60)}”; nobody in the unit matches it exactly (or two people do).` : "The file names nobody as owner.",
      });
      r.flag("ap_owner_unmatched", "block", "Form B3", names.length ? `KPI ${no} AP ${i}: the owner “${clip(names[0], 40)}” isn't one person in this unit` : `KPI ${no} AP ${i}: the file names no owner`, {
        kpi: no, action: "Pick the owner", covers: [["ap_owner_missing", ["AP", no, i]]],
      });
      const ans = get(r.dec, okey);
      apOwner = truthy(ans) && r.person(ans) ? ans : "";
    } else apOwner = (p as Person).eid as string;
    const starts = allDates(ap.start, false), ends = allDates(ap.end, true);
    let start: string | null = starts.length ? starts.reduce((x, y) => (y < x ? y : x)) : null;
    let end: string | null = ends.length ? ends.reduce((x, y) => (y > x ? y : x)) : null;
    if (starts.length > 1 || ends.length > 1) {
      r.flag("ap_dates_span", "look", "Form B3", `KPI ${no} AP ${i}: its dates list one for each step; the plan runs from the earliest start to the latest end`, { kpi: no, action: "Note it" });
    }
    for (const [which, iso, rawv] of [["start", start, ap.start], ["end", end, ap.end]] as [string, string | null, unknown][]) {
      if (iso === null && norm(rawv)) {
        const dkey = `apdate:${no}:${i}:${which}`;
        r.item(dkey, "text", "read", awhere, `${which.charAt(0).toUpperCase()}${which.slice(1)} date, KPI ${no} action plan ${i}`, { check: "date", initial: "", hint: "The file says: " + clip(norm(rawv), 120) });
        r.flag("ap_date_unread", "block", "Form B3", `KPI ${no} AP ${i}: the ${which} date isn't a date (the file says “${clip(norm(rawv), 50)}”)`, {
          kpi: no, action: "Enter it", covers: [["ap_dates_missing", ["AP", no, i]]],
        });
        const ans = get(r.dec, dkey);
        const got = truthy(ans) ? (ans as string) : null;
        if (which === "start") start = got; else end = got;
      }
    }
    if (truthy(start) && truthy(end) && (start as string) > (end as string)) {
      r.flag("ap_dates_order", "look", "Form B3", `KPI ${no} AP ${i}: the start is after the end; the end is left empty`, { kpi: no });
      end = null;
    }
    const wf = wfig(get(ap, "wt")) as Obj | null | undefined;
    out.aps.push({
      name: clip(title, 120), what: whatT, steps: stepsT, evidence: evT, target, owner: apOwner, start: start || "", end: end || "",
      weight: truthy(wf) && (wf as Obj).why === "ok" ? (wf as Obj).v : null, kind, skip: false, label: awhere, kpi: no, idx: i,
    });
  });
  // leading indicators
  const unreadInds: string[] = [];
  (or(get(b, "inds"), []) as Obj[]).forEach((ind, j0) => {
    const j = j0 + 1;
    const iwhere = `KPI ${no} indicator ${j}`;
    const iname = textField(r, `indtxt:${no}:${j}:name`, iwhere, `Name, KPI ${no} indicator ${j}`, norm(ind.name), LIMITS.ind_name as number);
    const resp = textField(r, `indtxt:${no}:${j}:response`, iwhere, `Response, KPI ${no} indicator ${j}`, lines(ind.response).join("\n"), LIMITS.response as number);
    const [wv, wu, ww] = parseFigure(ind.watch);
    const [tv, tu, tw] = parseFigure(ind.trigger);
    if (ww === "text" || tw === "text") unreadInds.push(iname);
    const lw = low(ind.watch), lt = low(ind.trigger);
    const directionI = ci("≥|>=|at least|above|\\bmin").test(lw) || ci("<|≤|below|under").test(lt) ? "higher"
      : ci("≤|<=|at most|below|\\bmax").test(lw) || ci(">|≥|above|over").test(lt) ? "lower" : "higher";
    const m = cs("\\d+").exec(or(get(ind, "sla"), "") as string);
    const sla = m && 1 <= pyIntOfText(m[0]) && pyIntOfText(m[0]) <= 90 ? pyIntOfText(m[0]) : null;
    const own = splitNames(ind.owner, r.people), esc = splitNames(ind.escalate, r.people);
    const mo = own.length ? matchPerson(peopleOf(r), own[0]) : ["none", null];
    const me = esc.length ? matchPerson(peopleOf(r), esc[0]) : ["none", null];
    const unitTok = pySplit(wu || tu || "")[0] ?? "";
    out.inds.push({
      name: iname, response: resp, watch: wv, trigger: tv, unit: [...unitTok].slice(0, 6).join(""), direction: directionI, sla,
      owner: mo[0] === "one" ? (mo[1] as Person).eid : "", escalate: me[0] === "one" ? (me[1] as Person).eid : "",
    });
    if ((own.length && mo[0] !== "one") || (esc.length && me[0] !== "one")) {
      r.flag("indicator_person", "look", "Form B4", `KPI ${no} indicator ${j}: an owner or escalation person isn't one person in this unit and is left empty`, { kpi: no, action: "Ask the BU" });
    }
  });
  if (unreadInds.length) {
    r.flag("indicator_levels", "look", "Form B4", `KPI ${no}: ${unreadInds.length} leading indicator${unreadInds.length === 1 ? "" : "s"} give a watch level or a trigger in words, not one figure; the plan keeps figures only`, { kpi: no, action: "Ask the BU" });
  }
  return out;
}

// ---- resolve -----------------------------------------------------------------------------------
export interface ResolveDeps {
  /** _group_csf(r, people, grp, csf_row, gno, gmatch, gunmatched, gplan, n_csf_rows, fy) -> [the Group CSF as a plan row, the group block]. C5b-iii's. */
  groupCsf(r: Rlike, people: Person[], grp: Obj, csfRow: Obj | undefined, gno: number | null, gmatch: Map<number, Obj>, gunmatched: Obj[], gplan: number, nCsfRows: number, fy: unknown): [Obj, Obj | null];
}

export function resolve(people: Person[], draft: Obj, decisions: Obj | null | undefined, fy: unknown, grp: Obj | null, deps: ResolveDeps): [Obj, Obj[], Obj[]] {
  const r = new R(people, decisions);
  const csfRows = new Map<number, Obj>();
  for (const c of draft.csfs as Obj[]) csfRows.set(c.no, c);
  const keyed = (draft.kpis as Obj[]).map((k) => [kkey(k.no), k] as [number[], Obj]);
  keyed.sort((x, y) => cmpKey(x[0], y[0]));
  const kpis = keyed.map((x) => x[1]);
  for (const k of kpis) {
    const n = fileCsf(k.no);
    if (!csfRows.has(n)) csfRows.set(n, { no: n, name: "", wt: fig(""), order: 99, from_card: true });
  }
  // a JSON draft's keys are text, so String(n)
  const cardNames = or(get(draft, "card_csf_names"), {}) as Obj;
  for (const [n, c] of csfRows) {
    if (!norm(get(c, "name")) && truthy(get(cardNames, String(n)))) c.card_name = cardNames[String(n)];
  }
  const useGrp = truthy(grp);
  const asRecord = (): Record<string, Obj> => { const o: Record<string, Obj> = {}; for (const [n, c] of csfRows) o[String(n)] = c; return o; };
  const gno = useGrp ? groupCsfNo(asRecord()) : null;
  let gmatch = new Map<number, Obj>();
  let gunmatched: Obj[] = [];
  if (gno !== null) [gmatch, gunmatched] = groupMatchKpis(kpis.filter((k) => fileCsf(k.no) === gno), (grp as Obj).kpis);
  const sortedNos = [...csfRows.keys()].sort((x, y) => x - y);
  const ownNos = sortedNos.filter((n) => n !== gno && ((1 <= n && n <= 12) || !useGrp));
  const cmap = new Map<number, number>();
  if (useGrp) ownNos.forEach((n, i) => cmap.set(n, i + 1)); else for (const n of csfRows.keys()) cmap.set(n, n);
  const cm = (n: number): number => (cmap.has(n) ? (cmap.get(n) as number) : n);
  const gplan = ownNos.length + 1;
  const keptKpis = kpis.filter((k) => fileCsf(k.no) !== gno);
  r.fmap = kpiRenumberMap(keptKpis.map((k) => k.no));
  if (useGrp) {
    const nf = new Map<string, string>();
    for (const [no, pn] of r.fmap) { const [h, t] = pn.split("."); nf.set(no, `${cm(pyIntOfText(h as string))}.${t}`); }
    r.fmap = nf;
    for (const [o, k] of gmatch) r.fmap.set(k.no, `${gplan}.${o}`);
    keptKpis.push(...gmatch.values());
  }
  for (const no of [...new Set((or(get(draft, "dupes"), []) as string[]))].sort((x, y) => cmpKey(kkey(x), kkey(y)))) {
    r.flag("kpi_twice", "look", "Form A", `KPI ${no} is listed twice on Form A; the first line is used`, { kpi: no, action: "Ask the BU" });
  }
  for (const lab of or(get(draft, "unread_cards"), []) as string[]) {
    r.flag("card_unread", "look", "Form B", `A Form B card headed “${lab}” has a number OneHR could not read (a letter after it, or none): it is left out`, { action: "Ask the BU" });
  }
  if (truthy(fy) && truthy(get(draft, "fy_text")) && String(fy) !== String(draft.fy_text)) {
    r.flag("fy_differs", "look", "Form A", `The file's own financial year is FY${draft.fy_text}; you chose FY${fy}. The plan is made for FY${fy}`, { action: "Note it" });
  }
  const csfs: Obj[] = [];
  for (const n of sortedNos) {
    const c = csfRows.get(n) as Obj;
    if (n === gno) continue;
    if (!(1 <= n && n <= 12)) { r.flag("csf_number", "look", "Form A", `CSF ${n} is outside 1 to 12 and is left out`, { action: "Note it" }); continue; }
    let name = norm(get(c, "name")) || `CSF ${n}`;
    if (truthy(get(c, "from_card"))) r.flag("csf_not_on_form_a", "look", "Form A", `CSF ${n} is on a card but not on Form A: it has no name or weight`, { action: "Ask the BU" });
    name = textField(r, `csftxt:${n}:name`, `CSF ${n}`, `CSF ${n} name`, name, LIMITS.csf_name as number);
    const w = wfig(or(get(c, "wt"), fig("") as Obj)) as Obj;
    let wv: number | null = w.why === "ok" ? w.v : null;
    if (w.why === "text") {
      const key = `csfwt:${n}`;
      r.item(key, "text", "read", `CSF ${n}`, `Weight of CSF ${n}`, { check: "num", initial: "", lo: 0, hi: 100, hint: "The file says: " + pyHead(w.raw, 200) });
      r.flag("unreadable", "block", "Form A", `CSF ${n}: the weight is not a single percentage (the file says “${clip(w.raw, 60)}”)`, { action: "Enter it", covers: [["csf_weight_missing", `CSF ${cm(n)}`]] });
      const ans = get(r.dec, key);
      wv = ans !== null && ans !== undefined && ans !== "" ? pyFloatOf(ans) : null;
    }
    csfs.push({ number: cm(n), file_no: n, name, weight: wv, kpis: [], aps: [] });
  }
  const byCsf = new Map<number, Obj>(csfs.map((c) => [c.file_no, c]));
  for (const k of kpis) {
    const n = fileCsf(k.no);
    if (n === gno) continue;
    const c = byCsf.get(n);
    if (!c) continue;
    c.kpis.push(resKpi(r, k, people, c));
  }
  let group: Obj | null = null;
  if (useGrp) {
    const [gc, gr] = deps.groupCsf(r, people, grp as Obj, gno === null ? undefined : csfRows.get(gno), gno, gmatch, gunmatched, gplan, csfRows.size, fy);
    group = gr;
    csfs.push(gc);
  }
  for (const c of csfs) {
    c.n_aps = (c.kpis as Obj[]).reduce((s, kp) => s + (kp.aps as Obj[]).length, 0);
    for (const kp of c.kpis as Obj[]) {
      let n = 0;
      for (const ap of kp.aps as Obj[]) if (!ap.skip) { n += 1; ap.number = apNumber(kp.number, n); }
    }
  }
  const apnum = new Map<string, unknown>();
  for (const c of csfs) for (const kp of c.kpis as Obj[]) for (const ap of kp.aps as Obj[]) apnum.set(`${ap.kpi}\u0000${ap.idx}`, get(ap, "number"));
  for (const fl of r.flags) {
    const keep: unknown[][] = [];
    for (const [code, where] of fl.covers as [string, unknown][]) {
      if (Array.isArray(where)) {
        const num = apnum.get(`${where[1]}\u0000${where[2]}`);
        if (!truthy(num)) continue;
        keep.push([code, "Action plan " + num]);
      } else keep.push([code, where]);
    }
    fl.covers = keep;
  }
  for (const k of keptKpis) {
    if (!truthy(k.b)) r.flag("no_card", "look", "Form B", `KPI ${k.no} has no Form B card: no monthly plan, action plans or data source`, { kpi: k.no, action: "Ask the BU" });
    else if (!truthy(k.a)) r.flag("no_form_a_line", "look", "Form A", `KPI ${k.no} is on a card but not on Form A: it has no weight`, { kpi: k.no, action: "Ask the BU" });
  }
  if (truthy(fy)) {
    let fyStart: PyDate | null = null, fyEnd: PyDate | null = null;
    try {
      let yi: number;
      if (typeof fy === "number") yi = Math.trunc(fy);
      else if (typeof fy === "boolean") yi = Number(fy);
      else if (typeof fy === "string") yi = pyIntOfText(fy);
      else throw new PyError("TypeError", "int() argument must be a string or a real number");
      if (yi > 2147483647 || yi < -2147483648) throw new PyError("OverflowError", "signed integer is out of range");
      fyStart = new PyDate(yi, CSF_FY_START_MONTH, 1);
      fyEnd = csfFyMonthEnd(yi, 12);
    } catch (e) {
      if (!(e instanceof PyError && (e.pyClass === "ValueError" || e.pyClass === "TypeError"))) throw e;
      fyStart = fyEnd = null;
    }
    if (fyStart && fyEnd) {
      const early = new Map<number, number>(), late = new Map<number, number>();
      for (const c of csfs) for (const kp of c.kpis as Obj[]) for (const ap of kp.aps as Obj[]) {
        if (truthy(get(ap, "skip"))) continue;
        for (const iso of [get(ap, "start"), get(ap, "end")]) {
          if (truthy(iso) && cs("^\\d{4}-\\d{2}-\\d{2}$").test(iso)) {
            const d = PyDate.fromIso(iso);
            if (d.key() < fyStart.key()) early.set(d.y, (early.get(d.y) ?? 0) + 1);
            else if (d.key() > fyEnd.key()) late.set(d.y, (late.get(d.y) ?? 0) + 1);
          }
        }
      }
      for (const [yrs, how] of [[early, `before FY${pyStr(fy)} starts`], [late, `after FY${pyStr(fy)} ends`]] as [Map<number, number>, string][]) {
        for (const yr of [...yrs.keys()].sort((x, y) => x - y)) {
          const n = yrs.get(yr) as number;
          r.flag("ap_dates_outside_fy", "look", "Form B3", `${n} action-plan date${n === 1 ? "" : "s"} ${n === 1 ? "is" : "are"} in ${yr}, ${how}`, { action: "Check the dates" });
        }
      }
    }
  }
  return [{ csfs, group }, r.items, r.flags];
}
