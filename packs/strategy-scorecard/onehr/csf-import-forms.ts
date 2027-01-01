// OneHR CSF port, C5b-i: the file readers of the CSF import (source_module_import 633-1373 and `_clip` 1543 at rev-a): blocks_text, the small readers (parse_figure, dates, direction,
// frequency, source clause, short title), the form recognisers (Form A, B1 card, phasing, action plans, indicators), the parts rules (_parts_kind, _ph_unit, _ph_link), parse_forms, and the
// people matchers (split_names, match_person). Pure: no database, no model, no file. The input is the extractor's blocks: {t:"p", x} or {t:"tbl", r: rows of cell text}.
// NOT here (C5b-ii/iii, see CSF-PORT.md "C5b"): extract_docx / extract_pdf (the subprocess readers), unit_people (reads the database), the AI reader, resolve, the group match, the plan writer,
// the four-step routes. Parity oracle: scripts/onehr-parity/csf/csf_c5b1.py.
import { csfPartsRule } from "./csf-score";
import { csfNormFrequency } from "./csf-periods";
import { pyRe } from "./csf-chat-text";
import { PyDate, PyError, fixedHalfEven, monthLength } from "./csf-py";
import { asciiDigits, pyHead, pyLen, pyStrip } from "./csf-pytext";

type Obj = { [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Block = { t: "p"; x: string } | { t: "tbl"; r: string[][] };
export type Fig = { raw: string; v: number | null; u: string; why: string };

const DOT = (rx: RegExp): RegExp => new RegExp(rx.source.replace(/\[\^\\n\]/g, "[\\s\\S]"), rx.flags); // Python re.S: `.` takes a newline too
const ci = (src: string): RegExp => pyRe(src, true);
const cs = (src: string): RegExp => pyRe(src, false);
const gl = (rx: RegExp): RegExp => new RegExp(rx.source, rx.flags.includes("g") ? rx.flags : `${rx.flags}g`);

/** s.strip(chars) / s.rstrip(chars), by code point. */
function stripSet(t: string, chars: string, left = true): string {
  const a = [...t];
  let i = 0;
  let j = a.length;
  while (left && i < j && chars.includes(a[i] as string)) i++;
  while (j > i && chars.includes(a[j - 1] as string)) j--;
  return a.slice(i, j).join("");
}

/** source_module_import:633 all the file's words, for the screen and for "every figure must be written in the file". */
export function blocksText(blocks: readonly Block[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    if (b.t === "p") out.push(b.x);
    else for (const r of b.r) out.push(r.join(" | "));
  }
  return out.join("\n");
}

const WSRUN = cs("\\s+");
/** source_module_import:648 */
export function norm(s: unknown): string {
  const t = typeof s === "string" && s !== "" ? s : "";
  return pyStrip(t.replace(/\u00a0/g, " ").replace(gl(WSRUN), " "));
}
/** source_module_import:652 */
export const low = (s: unknown): string => norm(s).toLowerCase();
/** source_module_import:656 the non-blank normalised lines of a text. */
export function lines(s: unknown): string[] {
  return (typeof s === "string" ? s : "").split("\n").map(norm).filter((x) => x !== "");
}

export const DASHES: ReadonlySet<string> = new Set(["", "-", "–", "—", "−", "n/a", "na", "nil", "tbc", "tbd", "none", "not applicable", "tba"]);
const NUM_TOK = gl(cs("(?<![\\w.,])(\\d{1,3}(?:,\\d{3})+|\\d+)(\\.\\d+)?"));
const OPS = " ≥≤><~≈=";
const CUR_WORD = gl(ci("\\b(rm|usd|sgd|myr|idr|thb)(?=\\d)"));
const CUR_SIGN = gl(cs("(S\\$|US\\$|\\$|\\u20ac|\\u00a3)(?=\\d)"));
const APPROX = gl(ci("\\b(approx|about|around|circa)\\b"));
const PRE_APPROX = gl(ci("\\b(approx\\.?|about|around|circa|c\\.)\\s*"));
const ALNUM = /[\p{L}\p{N}]/u;
const pyNum = (text: string): number => Number(asciiDigits(text));

/** source_module_import:665 (value, unit, why) for ONE figure written in a cell: why is ok, blank or text. */
export function parseFigure(text: unknown): [number | null, string, string] {
  let t = norm(text);
  if (DASHES.has(t.toLowerCase())) return [null, "", "blank"];
  t = t.replace(CUR_WORD, "$1 ");
  t = t.replace(CUR_SIGN, "$1 ");
  const toks = [...t.matchAll(NUM_TOK)];
  if (toks.length === 0) return [null, "", /[A-Za-z]/.test(t) ? "text" : "blank"];
  if (toks.length > 1 || pyLen(t) > 40) return [null, "", "text"];
  const m = toks[0] as RegExpMatchArray;
  const at = m.index as number;
  const rest = t.slice(0, at) + " " + t.slice(at + m[0].length);
  if ((rest.replace(APPROX, "").match(/[A-Za-z]{3,}/g) ?? []).length > 2) return [null, "", "text"];
  const ip = (m[1] as string).replace(/,/g, "");
  const fp = m[2] ?? "";
  if (pyLen(ip) > 12 || pyLen(fp) > 7) return [null, "", "text"];
  let pre = t.slice(0, at);
  let post = t.slice(at + m[0].length);
  const neg = /[-−–]$/.test(pre);
  if (neg) pre = [...pre].slice(0, -1).join("");
  const val = pyNum(ip + fp) * (neg ? -1 : 1);
  pre = stripSet(pre.replace(PRE_APPROX, ""), OPS);
  post = stripSet(post, `${OPS}.,`);
  const first = [...post][0];
  const u = pyStrip(pre + (pre !== "" && post !== "" && first !== undefined && ALNUM.test(first) ? " " : "") + post);
  return [val, pyLen(u) <= 20 ? u : "", "ok"];
}

/** source_module_import:697 */
export function fig(text: unknown): Fig {
  const [v, u, why] = parseFigure(text);
  return { raw: pyHead(norm(text), 200), v, u, why };
}

/** source_module_import:702 a number as the plan editor's strict reader takes it: no exponent, at most 6 decimals. */
export function plain(v: number | null): string {
  if (v === null) return "";
  if (Number.isNaN(v)) return "nan";
  if (!Number.isFinite(v)) return v > 0 ? "inf" : "-inf";
  const neg = v < 0 || Object.is(v, -0);
  let s = (neg ? "-" : "") + fixedHalfEven(Math.abs(v), 6);
  s = s.replace(/0+$/, "").replace(/\.+$/, "");
  return s === "-0" || s === "" ? "0" : s;
}

/** source_module_import:710 */
export function close(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(1e-6, 1e-9 * Math.max(Math.abs(a), Math.abs(b)));
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const monthNo = (k: string): number => {
  if (!Object.hasOwn(MONTHS, k)) throw new PyError("KeyError", k);
  return MONTHS[k] as number;
};
const MON = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
export const DATE_PATS: ReadonlyArray<readonly [string, RegExp]> = [
  ["iso", gl(cs("\\b(\\d{4})-(\\d{2})-(\\d{2})\\b"))],
  ["dmy", gl(cs("\\b(\\d{1,2})[/.](\\d{1,2})[/.](\\d{4})\\b"))],
  ["dMy", gl(ci(`\\b(\\d{1,2})\\s+${MON}\\.?,?\\s+(\\d{4})\\b`))],
  ["Mdy", gl(ci(`\\b${MON}\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`))],
  ["My", gl(ci(`\\b${MON}\\.?[\\s\\-']*(\\d{4}|\\d{2})\\b`))],
];

/** source_module_import:725 every date written in a cell, as ISO strings in the order written. A month and year is the first day for a start and the last for an end. */
export function allDates(text: unknown, end = false): string[] {
  const t = norm(text);
  if (t === "") return [];
  const found: Array<[number, number, string, RegExpMatchArray]> = [];
  for (const [kind, rx] of DATE_PATS) for (const m of t.matchAll(rx)) found.push([m.index as number, (m.index as number) + m[0].length, kind, m]);
  found.sort((a, b) => a[0] - b[0] || -(a[1] - a[0]) + (b[1] - b[0]));
  const kept: Array<[string, RegExpMatchArray]> = [];
  let lastEnd = -1;
  for (const [s, e, kind, m] of found) {
    if (s >= lastEnd) {
      kept.push([kind, m]);
      lastEnd = e;
    }
  }
  const out: string[] = [];
  try {
    for (const [kind, m] of kept) {
      if (kind === "iso") out.push(new PyDate(pyNum(m[1] as string), pyNum(m[2] as string), pyNum(m[3] as string)).isoformat());
      else if (kind === "dmy") out.push(new PyDate(pyNum(m[3] as string), pyNum(m[2] as string), pyNum(m[1] as string)).isoformat());
      else if (kind === "dMy") out.push(new PyDate(pyNum(m[3] as string), monthNo((m[2] as string).toLowerCase().slice(0, 3)), pyNum(m[1] as string)).isoformat());
      else if (kind === "Mdy") out.push(new PyDate(pyNum(m[3] as string), monthNo((m[1] as string).toLowerCase().slice(0, 3)), pyNum(m[2] as string)).isoformat());
      else {
        const mon = monthNo((m[1] as string).toLowerCase().slice(0, 3));
        let yr = pyNum(m[2] as string);
        yr = yr < 100 ? yr + 2000 : yr;
        if (end) {
          const nxt = new PyDate(yr + (mon === 12 ? 1 : 0), (mon % 12) + 1, 1); // ValueError past year 9999 (or below 1), as date() does
          void nxt; // only the year-10000 ValueError above matters: a year below 100 is read as 20xx, so S's `nxt - 1 day` can never underflow
          out.push(new PyDate(yr, mon, monthLength(yr, mon)).isoformat());
        } else out.push(new PyDate(yr, mon, 1).isoformat());
      }
    }
  } catch (e) {
    if (e instanceof PyError && e.pyClass === "ValueError") return []; // a date that is not a real date: the cell is not read
    throw e;
  }
  return out;
}

/** source_module_import:767 the ONE date written in a cell, or null (none, or more than one: never a guess). */
export function parseDate(text: unknown, end = false): string | null {
  const d = allDates(text, end);
  return d.length === 1 ? (d[0] as string) : null;
}

/** source_module_import:773 'higher' | 'lower' | null from words such as 'Monthly - lower is better'. Both words in one text is not read. */
export function readDirection(...texts: unknown[]): string | null {
  for (const t of texts) {
    const l = low(t);
    const hi = l.includes("higher") || l.includes("more is better");
    const lo = l.includes("lower") || l.includes("less is better");
    if (hi !== lo) return lo ? "lower" : "higher";
  }
  return null;
}

/** source_module_import:783 */
export function readFrequency(text: unknown): string | null {
  return csfNormFrequency(text);
}

const SRC_SPLIT = cs("\\s*(?:\\(|;|—|–| - |,|:)\\s*");
/** source_module_import:788 the system's name from a data-source cell: its first clause, at most 80 characters; [clause, shortened]. */
export function sourceClause(text: unknown): [string, boolean] {
  const first = pyStrip(typeof text === "string" ? text : "").split("\n")[0] as string;
  const m = SRC_SPLIT.exec(first);
  const t = norm(m ? first.slice(0, m.index) : first);
  if (pyLen(t) <= 80) return [t, false];
  const h = pyHead(t, 80);
  const sp = h.lastIndexOf(" ");
  return [stripSet(sp < 0 ? h : h.slice(0, sp), " ,.;:-", false), true];
}

const TITLE_TAG = cs("^\\[[A-Za-z]\\]\\s*");
const SENT_END = cs("(?<=[.;])\\s|\\n");
/** source_module_import:799 a label for an action plan from what it will change: its first sentence, cut at a word when it is longer than the field. */
export function shortTitle(text: unknown, n = 120): string {
  const t = norm((typeof text === "string" ? text : "").replace(TITLE_TAG, ""));
  const m = SENT_END.exec(t);
  const first = stripSet(m ? t.slice(0, m.index) : t, ".;", false);
  if (pyLen(first) <= n) return first;
  const h = [...first].slice(0, n - 3).join("");
  const sp = h.lastIndexOf(" ");
  return `${stripSet(sp < 0 ? h : h.slice(0, sp), " ,.;:-", false)}...`;
}

/** source_module_import:1543 */
export function clip(s: unknown, n: number): string {
  const t = typeof s === "string" ? s : "";
  if (pyLen(t) <= n) return t;
  const h = [...t].slice(0, n - 3).join("");
  const sp = h.lastIndexOf(" ");
  return `${stripSet(sp < 0 ? h : h.slice(0, sp), " ,.;:-", false)}...`;
}

// ---- 3. Reading the forms: tables by their header words, in document order.
export const CSF_NO = ci("^\\s*(?:csf\\s*)?m?(\\d{1,2})\\s*$");
export const KPI_NO = ci("^\\s*(?:kpi\\s*)?m?(\\d{1,2})\\.(\\d{1,2})\\s*$");
export const KPI_IN = DOT(ci("^\\s*(?:kpi\\s*)?m?(\\d{1,2}\\.\\d{1,2})(?!\\w)\\s*[·\\-–—:|.)]*\\s*(.*)"));
export const KPI_IN_ANY = DOT(ci("kpi\\s*m?(\\d{1,2}\\.\\d{1,2})(?!\\w)\\s*[·\\-–—:|.)]*\\s*(.*)"));
export const CSF_IN = ci("^\\s*(?:csf\\s*)?m?\\d{1,2}\\s*[·\\-–—:|.)]*\\s*");

type Spec = ReadonlyArray<readonly [string, readonly string[]]>;
export const FA: Spec = [["csf_no", ["csf #", "csf no"]], ["csf_name", ["csf name"]], ["csf_wt", ["csf wt", "csf weight"]],
  ["kpi_no", ["kpi #", "kpi no"]], ["kpi_name", ["kpi name"]], ["kpi_wt", ["kpi wt", "kpi weight"]],
  ["formula", ["formula", "data source"]], ["baseline", ["baseline"]], ["threshold", ["threshold"]],
  ["target", ["target"]], ["stretch", ["stretch"]], ["freqdir", ["frequency", "direction"]], ["owner", ["owner"]]];
export const AP: Spec = [["n", ["ap #", "ap no"]], ["what", ["what will change", "what changes"]], ["steps", ["key steps", "sub-task"]],
  ["owner", ["owner"]], ["start", ["^start"]], ["end", ["^end"]], ["evidence", ["evidence"]], ["wt", ["^wt", "^weight"]],
  ["bw", ["b / w", "b/w"]], ["target", ["ap target"]]];
export const IND: Spec = [["name", ["leading indicator", "indicator"]], ["watch", ["watch"]], ["trigger", ["trigger"]],
  ["response", ["pre-agreed", "response"]], ["owner", ["response owner", "owner"]], ["sla", ["sla"]],
  ["escalate", ["escalate"]]];

/** source_module_import:832 {key: column index} for a header row: each column takes the first key (in spec order) whose words it holds, once. */
export function colmap(header: readonly string[], spec: Spec): Record<string, number> {
  const out: Record<string, number> = {};
  const used = new Set<string>();
  header.forEach((h, ci_) => {
    const l = low(h);
    if (l === "") return;
    for (const [key, words] of spec) {
      if (used.has(key)) continue;
      if (words.some((w) => (w.startsWith("^") ? l.startsWith(w.slice(1)) : l.includes(w)))) {
        out[key] = ci_;
        used.add(key);
        break;
      }
    }
  });
  return out;
}

/** source_module_import:849 */
export function cell(row: readonly string[], ci_: number | undefined | null): string {
  if (ci_ === undefined || ci_ === null || ci_ >= row.length) return "";
  if (ci_ < 0) {
    if (-ci_ > row.length) throw new PyError("IndexError", "list index out of range");
    return row[row.length + ci_] || "";
  }
  return row[ci_] || "";
}

/** source_module_import:855 */
export function isFormA(rows: readonly string[][]): boolean {
  if (rows.length === 0) return false;
  const cm = colmap(rows[0] as string[], FA);
  return "kpi_no" in cm && "csf_no" in cm && ("kpi_wt" in cm || "csf_wt" in cm);
}
/** source_module_import:862 */
export function isB1(rows: readonly string[][]): boolean {
  if (rows.length === 0 || (rows[0] as string[]).length === 0) return false;
  const l = (rows[0] as string[]).map(low).join(" | ");
  return l.includes("kpi #") && l.includes("csf #") && (rows[0] as string[]).length >= 4;
}
/** source_module_import:869 */
export function isPhasing(rows: readonly string[][]): boolean {
  if (rows.length === 0) return false;
  const l = (rows[0] as string[]).map(low);
  return l.includes("jan") && l.includes("dec");
}
/** source_module_import:876 */
export function isApTable(rows: readonly string[][]): boolean {
  if (rows.length === 0) return false;
  const l = (rows[0] as string[]).map(low);
  return l.length > 0 && (l[0] as string).startsWith("ap") && l.some((x) => x.includes("what"));
}
/** source_module_import:883 */
export function isIndTable(rows: readonly string[][]): boolean {
  return rows.length > 0 && (rows[0] as string[]).length > 0 && low((rows[0] as string[])[0]).startsWith("leading indicator");
}

export const B1_LABELS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["owner", ["kpi owner"]], ["contrib", ["contributor"]], ["overall", ["overall weight"]],
  ["wt", ["kpi weight"]], ["definition", ["definition"]], ["direction", ["direction"]],
  ["source", ["data source"]], ["freq", ["frequency"]], ["baseline", ["baseline"]],
  ["tts", ["threshold / target", "threshold/target"]], ["threshold", ["threshold"]], ["target", ["target"]],
  ["stretch", ["stretch"]], ["scoring", ["scoring basis"]], ["gate", ["gate"]],
];

/** source_module_import:896 {key: value text} from a card's label/value pairs (two pairs a row in the standard layout). */
export function b1Pairs(rows: readonly string[][]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows.slice(1)) {
    for (let i = 0; i < row.length - 1; i += 2) {
      const l = low(row[i]);
      if (l === "") continue;
      for (const [key, words] of B1_LABELS) {
        if (words.some((w) => l.startsWith(w)) && !(key in out)) {
          out[key] = (row[i + 1] as string) || "";
          break;
        }
      }
    }
  }
  return out;
}

const TTS_LAB = gl(ci("(threshold|target|stretch)\\s*[:=]\\s*(.*?)(?=\\s*/?\\s*(?:threshold|target|stretch)\\s*[:=]|$)"));
const TTS_SPLIT = cs("\\s+/\\s+|\\s*\\|\\s*");
/** source_module_import:911 [threshold, target, stretch] texts from one 'Threshold / Target / Stretch' cell: labelled parts, else three slash-separated; null when it is neither. */
export function tts(text: unknown): [string, string, string] | null {
  const t = norm(text);
  if (t === "") return null;
  const labelled = [...t.matchAll(TTS_LAB)];
  if (labelled.length > 0) {
    const d: Record<string, string> = {};
    for (const m of labelled) d[(m[1] as string).toLowerCase()] = stripSet(m[2] as string, " /");
    return [d.threshold ?? "", d.target ?? "", d.stretch ?? ""];
  }
  const parts = t.split(TTS_SPLIT).map((p) => pyStrip(p));
  if (parts.length === 3) return parts as [string, string, string];
  return null;
}

/** source_module_import:926 a Form B card read from its B1 table, or null when no KPI number is on it. */
export function cardFromB1(rows: readonly string[][]): Obj | null {
  const pairs = b1Pairs(rows);
  const r0 = rows[0] as string[];
  const head = r0.length > 3 ? r0.slice(3, 4).join(" ") : "";
  let m: RegExpExecArray | null = KPI_IN.exec(head) ?? KPI_IN_ANY.exec(r0.join(" "));
  if (!m) {
    for (const c of r0.slice(1)) {
      m = KPI_IN.exec(c || "");
      if (m) break;
    }
  }
  if (!m) return null;
  const csfCell = r0.length > 1 ? norm(r0[1]) : "";
  const card: Obj = {
    no: m[1], name: norm(m[2]), owner: pairs.owner ?? "", contrib: pairs.contrib ?? "",
    label: ci("^\\s*kpi\\s*\\d{1,2}\\.\\d{1,2}\\s*[·\\-–—:|.)]").test(head) ? "kpi" : "wide",
    csf_name: ci("^\\s*(csf\\s*)?m?\\d").test(csfCell) ? norm(csfCell.replace(CSF_IN, "")) : "",
    wt: "wt" in pairs ? fig(pairs.wt) : null, definition: norm(pairs.definition ?? ""),
    direction_txt: pairs.direction ?? "", source: pairs.source ?? "", freq_txt: pairs.freq ?? "",
    scoring: pairs.scoring ?? "", gate: null, phasing: null, aps: [], inds: [],
  };
  if ("gate" in pairs) card.gate = ["y", "true", "gate", "1"].some((w) => low(pairs.gate).startsWith(w));
  for (const key of ["baseline", "threshold", "target", "stretch"]) card[key] = key in pairs ? fig(pairs[key]) : null;
  if ("tts" in pairs) {
    const parts = tts(pairs.tts);
    if (parts) {
      ["threshold", "target", "stretch"].forEach((key, i) => {
        if (card[key] === null || card[key] === undefined) card[key] = fig(parts[i]);
      });
    } else {
      for (const key of ["threshold", "target", "stretch"]) {
        if (card[key] === null || card[key] === undefined) card[key] = { raw: pyHead(norm(pairs.tts), 200), v: null, u: "", why: "text" };
      }
    }
  }
  return card;
}

/** source_module_import:961 the one-plan reader, kept exactly for a target + stretch table of one measure. */
export function readPhasingLegacy(rows: readonly string[][]): Obj {
  const low0 = (rows[0] as string[]).map(low);
  const c0 = low0.indexOf("jan");
  const out: Obj = { month: null, ytd: null, basis: "", ms: [], note: "", parts: [], running: false };
  for (const row of rows.slice(1)) {
    const label = row.length ? low(row[0]) : "";
    if (label.startsWith("plan") && label.includes("cumul")) out.ytd = Array.from({ length: 12 }, (_x, i) => fig(cell(row, c0 + i)));
    else if (label.startsWith("plan")) out.month = Array.from({ length: 12 }, (_x, i) => fig(cell(row, c0 + i)));
    else if (label.startsWith("phasing basis")) out.basis = norm(row.slice(1).join(" "));
    else if (label.includes("milestone")) out.ms = row.slice(1, 5).map((x) => norm(x));
  }
  return out;
}

export const PH_STOP: ReadonlySet<string> = new Set(("plan plans draft in month monthly cumulative cumul ytd year to date minimum planning monitoring per rate the of total combined "
  + "a and for not position latest non scoring").split(" "));
export const PH_LEAD = ["plan", "draft", "minimum", "monitoring", "planning"];
export const PH_SKIP = ["phasing basis", "milestone", "actual", "variance", "baseline"];
export const PH_WATCH = ["leading indicator", "not scored", "non-scoring", "non scoring"];
const startsAny = (s: string, ws: readonly string[]): boolean => ws.some((w) => s.startsWith(w));

/** source_module_import:987 */
export function phName(label: string): string[] {
  return (label.match(/[a-z0-9]+/g) ?? []).filter((t) => !PH_STOP.has(t));
}
/** source_module_import:991 a cumulative / year-to-date / monitoring row: the twin of a monthly plan row. */
export function phIsTwin(label: string): boolean {
  if (label.includes("monitoring")) return true;
  if (/(?<!not )cumul/.test(label)) return true;
  return cs("\\bytd\\b|year[ -]to[ -]date").test(label);
}
const PH_LABEL = ci("^(?:draft\\s+)?(?:plan|minimum)\\b\\s*[—–:\\-]?\\s*(?:(?:in\\s+)?month(?:ly)?\\b)?\\s*[—–:\\-]?\\s*");
/** source_module_import:1000 a part's name as shown: the row label without its leading "Plan — in month" words. */
export function phLabel(raw: string): string {
  const s = norm(raw);
  const t = stripSet(s.replace(PH_LABEL, ""), " —–:-");
  return t || s;
}
/** source_module_import:1007 */
export function phShare(a: readonly string[], b: readonly string[]): boolean {
  const pa = new Set(a.filter((t) => pyLen(t) >= 4).map((t) => pyHead(t, 5)));
  return b.filter((t) => pyLen(t) >= 4).map((t) => pyHead(t, 5)).some((x) => pa.has(x));
}

const sameName = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** source_module_import:1012 the phasing table: {month, ytd, basis, ms, note, parts, running}. */
export function readPhasing(rows: readonly string[][]): Obj {
  const low0 = (rows[0] as string[]).map(low);
  const c0 = low0.indexOf("jan");
  const data: Array<[string, string, Fig[]]> = [];
  let basis = "";
  let ms: string[] = [];
  for (const row of rows.slice(1)) {
    const label = row.length ? low(row[0]) : "";
    if (label.startsWith("phasing basis")) {
      basis = norm(row.slice(1).join(" "));
      continue;
    }
    if (label.includes("milestone") && !startsAny(label, PH_LEAD)) {
      ms = row.slice(1, 5).map((x) => norm(x));
      continue;
    }
    if (startsAny(label, PH_SKIP)) continue;
    const figs = Array.from({ length: 12 }, (_x, i) => fig(cell(row, c0 + i)));
    if (startsAny(label, PH_LEAD) || figs.some((f) => f.why === "ok")) data.push([label, norm(row[0]), figs]);
  }
  if (data.some((d) => d[0].includes("stretch"))) return readPhasingLegacy(rows);
  const out: Obj = { month: null, ytd: null, basis, ms, note: "", parts: [], running: false };
  type Mo = [string, string, Fig[], string[], Fig[] | null, number];
  const monthly: Mo[] = [];
  const twins: Array<[number, string, Fig[], string[]]> = [];
  data.forEach(([label, raw, figs], i) => {
    const name = phName(label);
    if (phIsTwin(label) || (name.length > 0 && monthly.some((m) => sameName(m[3], name)))) twins.push([i, label, figs, name]);
    else monthly.push([label, raw, figs, name, null, i]);
  });
  if (monthly.length === 0) {
    out.running = twins.length > 0;
    const parts = twins.map((t) => ({ label: phLabel((data[t[0]] as [string, string, Fig[]])[1]), month: t[2], ytd: t[2], cum: true }));
    if (parts.length === 1) out.ytd = (parts[0] as Obj).ytd;
    else if (parts.length > 0) out.parts = parts;
    return phRoles(out);
  }
  const block = twins.length === monthly.length && twins.every((t) => monthly.every((m) => t[0] > m[5]));
  const loose: Array<[number, string, Fig[]]> = [];
  twins.forEach(([ti, label, figs, name], k) => {
    const free = monthly.filter((m) => m[4] === null);
    const same = free.filter((m) => sameName(m[3], name));
    let pick: Mo | null = same.length === 1 ? (same[0] as Mo) : null;
    if (pick === null && block) pick = (monthly[k] as Mo)[4] === null ? (monthly[k] as Mo) : null;
    if (pick === null) {
      const before = free.filter((m) => m[5] < ti);
      if (before.length > 0 && (name.length === 0 || phShare(name, (before[before.length - 1] as Mo)[3]) || label.includes("monitoring") || label.includes("planning"))) pick = before[before.length - 1] as Mo;
    }
    if (pick !== null) pick[4] = figs;
    else loose.push([ti, label, figs]);
  });
  let parts: Array<[number, Obj]> = monthly.map((m) => [m[5], { label: phLabel(m[1]), month: m[2], ytd: m[4], cum: false }]);
  parts = parts.concat(loose.map(([ti, , figs]) => [ti, { label: phLabel((data[ti] as [string, string, Fig[]])[1]), month: figs, ytd: figs, cum: true }] as [number, Obj]));
  const ordered = [...parts].sort((a, b) => a[0] - b[0]).map((p) => p[1]);
  if (ordered.length === 1) {
    const p0 = ordered[0] as Obj;
    [out.month, out.ytd] = p0.cum ? [null, p0.ytd] : [p0.month, p0.ytd];
    return out;
  }
  out.parts = ordered;
  return phRoles(out);
}

const phVals = (p: Obj): Array<number | null> => (p.month as Fig[]).map((f) => (f && f.why === "ok" ? f.v : null));

/** source_module_import:1081 mark each part scored / watch / total. */
export function phRoles(out: Obj): Obj {
  const parts = out.parts as Obj[];
  for (const p of parts) {
    const l = (p.label as string).toLowerCase();
    p.role = PH_WATCH.some((w) => l.includes(w)) ? "watch" : "scored";
    p.is_total = false;
  }
  if (parts.length < 3) return out;
  let tot = parts.filter((p) => cs("\\b(total|combined)\\b").test((p.label as string).toLowerCase()));
  if (tot.length !== 1) {
    tot = [];
    for (const p of parts) {
      const others = parts.filter((q) => q !== p && q.role !== "watch");
      const mv = phVals(p);
      let ok = true;
      let seen = false;
      for (let mi = 0; mi < 12; mi++) {
        const ov = others.map((q) => phVals(q)[mi] as number | null);
        if (mv[mi] === null && ov.every((v) => v === null)) continue;
        let s = 0;
        for (const v of ov) s += v || 0;
        if (mv[mi] === null || Math.abs((mv[mi] as number) - s) > Math.max(0.011 * others.length, 0.0005 * Math.abs(s))) {
          ok = false;
          break;
        }
        seen = true;
      }
      if (ok && seen) tot.push(p);
    }
    tot = tot.slice(0, 1);
  }
  for (const p of tot) {
    p.role = "total";
    p.is_total = true;
    out.month = p.month;
    out.ytd = p.ytd;
  }
  return out;
}

export const PH_GENERIC: ReadonlySet<string> = new Set(("share units unit revenue sales new outlets display series products product cumulative monthly month total value quantity "
  + "rm per the and of for with from to read yearly half").split(" "));

/** source_module_import:1118 a part's own words: its label's words of 3 letters or more, minus the row-kind words and the bracketed note. */
export function phWords(label: string): Set<string> {
  return new Set((label.toLowerCase().replace(/\([^)]*\)/g, " ").match(/[a-z0-9]+/g) ?? []).filter((t) => pyLen(t) >= 3 && !PH_STOP.has(t)));
}
const minus = (a: Set<string>, b: ReadonlySet<string>): Set<string> => new Set([...a].filter((x) => !b.has(x)));

/** source_module_import:1123 [kind, score_rule] for a KPI's parts, from the file's scoring words. Changes parts' roles in place (leading indicators become watch parts). */
export function partsKind(parts: Obj[], scoring: unknown): [string, string] {
  const words = norm(scoring);
  const l = words.toLowerCase();
  for (const clause of l.split(cs("[;\\n]|\\.\\s"))) {
    if (/leading indicator|not scored|non[- ]scoring/.test(clause)) {
      const cw = new Set(clause.match(/[a-z0-9]+/g) ?? []);
      const c6 = new Set([...cw].map((c) => pyHead(c, 6)));
      const hit = parts.filter((p) => p.role === "scored" && [...minus(phWords(p.label as string), PH_GENERIC)].some((w) => c6.has(pyHead(w, 6))));
      if (hit.length > 0 && hit.length < parts.filter((p) => p.role === "scored").length) for (const p of hit) p.role = "watch";
    }
  }
  const scored = parts.filter((p) => p.role === "scored");
  if (words !== "" && csfPartsRule(words)[0] !== "average") return ["rule", words];
  if (parts.some((p) => p.role === "total")) return ["sum", ""];
  if (scored.length === 2 && !parts.some((p) => p.role === "watch")) return ["either", ""];
  return ["average", ""];
}

const PH_UNIT = cs("\\(([A-Za-z%$][A-Za-z0-9%$ /]{0,9})\\)");
/** source_module_import:1151 a part's unit: the bracketed unit in its label, else the unit its figures carry, else the KPI's. */
export function phUnit(p: Obj, kpiUnit: string): string {
  const m = PH_UNIT.exec(p.label as string);
  if (m && !cs("\\d").test(m[1] as string)) return pyStrip(m[1] as string);
  for (const f of (p.month as Fig[] | null) || []) if (f && f.why === "ok" && f.u) return pyHead(f.u, 20);
  return kpiUnit;
}

/** source_module_import:1162 the one part an action plan's "what will change" words name, or null (none, or more than one: never a guess). */
export function phLink(what: unknown, parts: Obj[]): Obj | null {
  const lw = ` ${(typeof what === "string" ? what : "").toLowerCase().replace(/[^a-z0-9%]+/g, " ")} `;
  const cand = parts.filter((p) => p.role !== "total");
  if (cand.length === 0) return null;
  const phrase = (p: Obj): boolean => {
    const lab = pyStrip((p.label as string).toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9%]+/g, " "));
    return lab !== "" && lw.includes(` ${lab} `);
  };
  let hits = cand.filter(phrase);
  if (hits.length === 1) return hits[0] as Obj;
  if (hits.length > 0) return null;
  const seen = new Map<string, number>();
  for (const p of cand) for (const w of minus(phWords(p.label as string), PH_GENERIC)) seen.set(w, (seen.get(w) ?? 0) + 1);
  const own = new Map<Obj, Set<string>>(cand.map((p) => [p, new Set([...minus(phWords(p.label as string), PH_GENERIC)].filter((w) => seen.get(w) === 1))]));
  hits = cand.filter((p) => [...(own.get(p) as Set<string>)].some((w) => lw.includes(` ${w} `)));
  return hits.length === 1 ? (hits[0] as Obj) : null;
}

const AP_N = ci("^ap\\b");
/** source_module_import:1183 */
export function readAps(rows: readonly string[][]): Obj[] {
  const cm = colmap(rows[0] as string[], AP);
  const out: Obj[] = [];
  for (const row of rows.slice(1)) {
    const n = norm(cell(row, cm.n ?? 0));
    if (!AP_N.test(n)) continue;
    const rec: Obj = {};
    for (const k of ["what", "steps", "owner", "start", "end", "evidence", "bw", "target"]) rec[k] = cell(row, cm[k]);
    rec.n = n;
    rec.wt = fig(cell(row, cm.wt));
    if (!["what", "steps", "owner", "start", "end", "evidence"].some((k) => norm(rec[k]) !== "")) continue; // the template's empty row
    out.push(rec);
  }
  return out;
}

/** source_module_import:1199 */
export function readInds(rows: readonly string[][]): Obj[] {
  const cm = colmap(rows[0] as string[], IND);
  const out: Obj[] = [];
  for (const row of rows.slice(1)) {
    const name = cell(row, cm.name ?? 0);
    if (norm(name) === "") continue;
    out.push({ name, watch: cell(row, cm.watch), trigger: cell(row, cm.trigger), response: cell(row, cm.response), owner: cell(row, cm.owner), sla: cell(row, cm.sla), escalate: cell(row, cm.escalate) });
  }
  return out;
}

const NAME_DEF = cs("\\s+[—–-]\\s+|:\\s+");
/** source_module_import:1212 [name, definition] from one "Name — definition" cell. */
export function splitNameDef(text: unknown): [string, string] {
  const t = norm(text);
  const m = NAME_DEF.exec(t);
  if (m) {
    const a = t.slice(0, m.index);
    if (a !== "" && pyLen(a) <= 120) return [pyStrip(a), pyStrip(t.slice(m.index + m[0].length))];
  }
  return [t, ""];
}

const YEAR = cs("(20\\d{2})");
const asInt = (s: string): number => pyNum(s);

/** source_module_import:1220 the draft read from a file's blocks, by rule only: {csfs, kpis, unit_text, fy_text, orphans, n_tables}. Nothing here guesses. */
export function parseForms(blocks: readonly Block[]): Obj {
  const draft: Obj = { unit_text: "", fy_text: "", csfs: [], kpis: [], n_tables: 0, card_csf_names: {} };
  const csfs = new Map<number, Obj>();
  const kpis: Obj[] = [];
  const byNo = new Map<string, Obj>();
  let card: Obj | null = null;
  for (const b of blocks) {
    if (b.t !== "tbl") continue;
    const rows = b.r;
    draft.n_tables += 1;
    if (rows.length === 0) continue;
    const r0 = rows[0] as string[];
    if (!draft.unit_text && low(cell(r0, 0)) === "business unit") {
      draft.unit_text = norm(cell(r0, 1));
      const fy = YEAR.exec(r0.slice(2).join(" "));
      draft.fy_text = fy ? fy[1] : "";
    }
    if (isFormA(rows)) {
      const cm = colmap(r0, FA);
      let cur: number | null = null;
      for (const row of rows.slice(1)) {
        const first = low(cell(row, 0));
        if (first.startsWith("check") || first.startsWith("total")) continue;
        const m = CSF_NO.exec(norm(cell(row, cm.csf_no)));
        if (m) {
          const n = asInt(m[1] as string);
          cur = n;
          if (!csfs.has(n)) csfs.set(n, { no: n, name: norm(cell(row, cm.csf_name)), wt: fig(cell(row, cm.csf_wt)), order: csfs.size });
        }
        const km = KPI_NO.exec(norm(cell(row, cm.kpi_no)));
        if (!km) continue;
        const k1 = asInt(km[1] as string);
        const no = `${k1}.${asInt(km[2] as string)}`;
        const fd = cell(row, cm.freqdir);
        const rec: Obj = {
          no, csf: csfs.has(k1) ? k1 : (cur || k1), order: kpis.length, ai: {}, b: null,
          a: {
            name_def: norm(cell(row, cm.kpi_name)), wt: fig(cell(row, cm.kpi_wt)), formula: norm(cell(row, cm.formula)), freqdir: fd,
            baseline: fig(cell(row, cm.baseline)), threshold: fig(cell(row, cm.threshold)), target: fig(cell(row, cm.target)), stretch: fig(cell(row, cm.stretch)),
            owner: cell(row, cm.owner), cols: Object.keys(cm).sort(),
          },
        };
        if (byNo.has(no)) {
          (draft.dupes ??= []).push(no); // a KPI listed twice: the first line stands, and it is said so
          continue;
        }
        byNo.set(no, rec);
        kpis.push(rec);
      }
      continue;
    }
    if (isB1(rows)) {
      const c = cardFromB1(rows);
      card = c;
      if (!c) (draft.unread_cards ??= []).push(clip(norm(r0.slice(3, 4).join(" ") || r0.slice(1).join(" ")), 30));
      if (c) {
        let rec = byNo.get(c.no as string);
        if (rec === undefined) {
          const n = asInt((c.no as string).split(".")[0] as string);
          rec = { no: c.no, csf: n, order: kpis.length, ai: {}, a: null, b: null };
          byNo.set(c.no as string, rec);
          kpis.push(rec);
          if (!csfs.has(n)) csfs.set(n, { no: n, name: "", wt: fig(""), order: csfs.size, from_card: true });
        }
        if (c.csf_name) {
          const key = String(asInt((c.no as string).split(".")[0] as string));
          if (!(key in draft.card_csf_names)) draft.card_csf_names[key] = c.csf_name; // what a CSF with no Form A line is called on its cards
        }
        if (rec.b === null) rec.b = c;
        else card = rec.b as Obj; // a second card for the same KPI: the first stands, the later tables join it
      }
      continue;
    }
    if (card === null) continue;
    if (isPhasing(rows)) {
      if (card.phasing === null) card.phasing = readPhasing(rows);
    } else if (isApTable(rows)) {
      const key = (x: Obj): string => JSON.stringify([low(x.what), norm(x.start), norm(x.end)]);
      const have = new Set((card.aps as Obj[]).map(key));
      for (const ap of readAps(rows)) if (!have.has(key(ap))) (card.aps as Obj[]).push(ap); // a card the file repeats must not bring its action plans in twice
    } else if (isIndTable(rows)) {
      (card.inds as Obj[]).push(...readInds(rows));
    } else if (r0.length === 2 && low(r0[0]).startsWith("monthly plan") && card.phasing === null) {
      card.phasing = { month: null, ytd: null, basis: "", ms: [], note: norm(r0[1]) };
    }
  }
  const noKey = (no: string): number[] => no.split(".").map(asInt);
  const cmp = (a: number[], b: number[]): number => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number); return a.length - b.length; };
  draft.csfs = [...csfs.values()].sort((a, b) => (a.no as number) - (b.no as number) || (a.order as number) - (b.order as number));
  draft.kpis = [...kpis].sort((a, b) => cmp(noKey(a.no as string), noKey(b.no as string)));
  return draft;
}

// ---- 4. People: an exact name, Employee ID, or a job title held by exactly one person of the unit. Never a fuzzy match.
const TITLES = ci("^(mr|mrs|ms|miss|dr|dato'?|datuk|datin|tan sri|puan|encik|ir|prof)\\.?\\s+");
/** source_module_import:1316 */
export function pn(s: unknown): string {
  const t = norm(s).toLowerCase().replace(TITLES, "");
  return pyStrip(t.replace(/[^a-z0-9 ]/g, ""));
}

export type Person = { id: number; eid: string | null; name: string; title: string };
const NAME_SPLIT = cs("\\s*(?:;|/|\\+|&|\\band\\b)\\s*");
const ROLE_CUT = cs("\\s+[\\u2013\\u2014-]\\s+|\\s*\\(");
/** source_module_import:1330 the people named in an owner or contributors cell, in order. */
export function splitNames(text: unknown, people: readonly Person[] | null = null): string[] {
  const out: string[] = [];
  for (const raw of (typeof text === "string" ? text : "").split("\n")) {
    const line = norm(raw);
    if (line === "" || DASHES.has(line.toLowerCase())) continue;
    if (people !== null && matchPerson(people, line)[0] !== "none") {
      out.push(line);
      continue;
    }
    for (const part0 of line.split(NAME_SPLIT)) {
      const m = ROLE_CUT.exec(part0);
      const part = norm(m ? part0.slice(0, m.index) : part0);
      if (part !== "" && !DASHES.has(part.toLowerCase())) out.push(part);
    }
  }
  const seen = new Set<string>();
  const uniq: string[] = [];
  for (const p of out) {
    if (!seen.has(p.toLowerCase())) {
      seen.add(p.toLowerCase());
      uniq.push(p);
    }
  }
  return uniq;
}

/** source_module_import:1355 ['one', person] | ['none', null] | ['many', n]: exact normalised full name, exact Employee ID, else a job title exactly one person holds. */
export function matchPerson(people: readonly Person[], name: unknown): ["one", Person] | ["none", null] | ["many", number] {
  const key = pn(name);
  if (key === "") return ["none", null];
  let hits = people.filter((p) => pn(p.name) === key);
  if (hits.length === 0) hits = people.filter((p) => (p.eid || "").toLowerCase() === norm(name).toLowerCase());
  if (hits.length === 0) hits = people.filter((p) => pn(p.title) === key);
  if (hits.length === 1) return ["one", hits[0] as Person];
  return hits.length > 0 ? ["many", hits.length] : ["none", null];
}
