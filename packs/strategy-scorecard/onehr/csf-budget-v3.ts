// OneHR CSF port: the Budget figures file, version 3 (the standard P&L), with the three optional keys:
//   "title"       : the page's own title and running head in place of the unit's name; at most 40 characters, screened.
//   "tile_labels" : a cover tile's own label (revenue, gp, pbt, pat); at most 24 characters each, screened, zero-width characters dropped.
//   "columns"     : a page by company, 2 to 5 company columns, each line's "by"; "values" stays the Total, which the companies must add up to.
// Pure: no database, no file, no clock.
// Source: OneHR @ rev-f, source_module_commit:
// V3_* constants 841-854, _k1 724, _v3_text 857, budget_v3_parse 866, _v3_columns 964, _v3_by 976, v3_column_views 983, v3_opex_from_lines 994,
// budget_v3_gap 1008, _v3_gap_one 1032, budget_key_values 1062, budget_lines_parse 769 (V1_REFUSED 720, V2_REFUSED 853), budget_k (commit_pdf 1172).
// Parity oracle: scripts/onehr-parity/csf/csf_budget_v3.py, fixture fixtures/csf-budget-v3-rev-f.json.
// Supersedes for new code: csf-budget-bridge.ts budgetLinesParse (rev-a had no version 3 and still took version 2 uploads).
// Known JS/Python gaps (kept out of the fixture): str.lower() vs
// toLowerCase() on the few characters where they differ (company names compared case-blind).
import { PyError, halfUpInt, isDict, pyRound, pySum, truthy, type Dict } from "./csf-py";
import { budgetLinesParse as bridgeLinesParse, linePair, pyJsonLoads, pySplitWs, LINES_MAX_BYTES, RECONCILE_TOL, type BudgetLines, type Pair } from "./csf-budget-bridge";

export type Refusal = (text: string) => unknown;

// ---- Python text helpers (code points, Python's whitespace) ----
const PY_WS = "\\t\\n\\v\\f\\r \\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const STRIP_RE = new RegExp(`^[${PY_WS}]+|[${PY_WS}]+$`, "g");
export const pyStrip = (s: string): string => s.replace(STRIP_RE, "");
const cps = (s: string): string[] => Array.from(s);
const plen = (s: string): number => cps(s).length;
const pcut = (s: string, n: number): string => cps(s).slice(0, n).join("");
const cpCmp = (a: string, b: string): number => {
  const x = cps(a), y = cps(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) { const d = (x[i] as string).codePointAt(0)! - (y[i] as string).codePointAt(0)!; if (d !== 0) return d; }
  return x.length - y.length;
};
const vErr = (m: string): PyError => new PyError("ValueError", m);

// ---- constants (S 718-854) ----
export type V3Kind = "total" | "item" | "block";
export const V3_FIXED: ReadonlyArray<readonly [string, string, V3Kind]> = [
  ["revenue", "Revenue", "total"], ["cost_of_sales", "Cost of sales", "item"], ["gp", "Gross profit", "total"],
  ["opex", "Operating expenses (OPEX)", "block"], ["op", "Operating profit", "total"], ["fin_cost", "Finance cost", "item"],
  ["pbt", "Profit before tax", "total"], ["tax", "Tax", "item"], ["pat", "Profit after tax", "total"],
];
export const V3_KINDS: readonly V3Kind[] = ["total", "item", "block"];
export const V3_MAX_ROWS = 24;
export const V3_MAX_NOTES = 8, V3_NOTE_MAX = 400, V3_LABEL_MAX = 60, V3_BASIS_MAX = 40;
/** A page by company: 2 to 5 company columns, each name at most 16 characters, then the page's own Total. */
export const V3_MAX_COLS = 5, V3_COL_MAX = 16;
/** The page's own title. */
export const V3_TITLE_MAX = 40;
/** The cover's four key tiles (u02; the PDF's TILE_KEYS reads this). */
export const V3_TILE_KEYS: readonly string[] = ["revenue", "gp", "pbt", "pat"];
export const V3_TILE_LABEL_MAX = 24;
/** Zero-width and soft-hyphen characters, dropped from a tile's label (S 851). */
export const V3_INVISIBLE = /[​‌‍⁠﻿­]/g;
export const V3_NOTES_CHARS = 1200;
export const V1_REFUSED = "This is the earlier figures file (version 1), which can't show how each total is reached. "
  + "Make it again in the version 3 format (the standard P&L, every line from the unit's own Finance file, costs as negative amounts) and upload that.";
export const V2_REFUSED = "This is the earlier figures file (version 2, with EBITDA). The signing now shows the standard P&L: make the figures file again in "
  + "version 3 (every line from the unit's own Finance file, costs as negative amounts) and upload that.";

export interface V3Row { key?: string; label: string; kind: V3Kind; values: Pair; block?: "opex"; by?: Pair[] }
export interface V3Lines { v: 3; basis: string; rows: V3Row[]; notes: string[]; title?: string; tile_labels?: Record<string, string>; columns?: string[] }
export type AnyLines = V3Lines | BudgetLines;
export const isV3 = (l: unknown): l is V3Lines => isDict(l) && l["v"] === 3;

/** budget_k (commit_pdf S 1172): RM million as whole RM thousands, half away from zero; null stays null. */
export function budgetK(v: number | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  return halfUpInt(pyRound(v * 1000.0, 6));
}
const commas = (n: number): string => String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
/** _k1 (S 724): a stored figure in a message as whole RM '000, a true minus sign for a negative. */
export function k1(v: number): string {
  const k = budgetK(v) as number;
  return (k < 0 ? "−" : "") + commas(k);
}

/** _v3_text (S 857): words of 1..most characters (stripped), spaces collapsed, screened. Throws ValueError. */
export function v3Text(v: unknown, what: string, most: number, refusal: Refusal): string {
  if (typeof v !== "string" || plen(pyStrip(v)) < 1 || plen(pyStrip(v)) > most) throw vErr(`${what} needs words of up to ${most} characters.`);
  const t = pySplitWs(v).join(" ");
  if (truthy(refusal(t))) throw vErr(`${what} can't be saved as written.`);
  return t;
}

/** _v3_columns (S 964): the company columns of a page by company, or null for an ordinary page. */
export function v3Columns(c: unknown, refusal: Refusal): string[] | null {
  if (c === null || c === undefined) return null;
  if (!Array.isArray(c) || c.length < 2 || c.length > V3_MAX_COLS) throw vErr(`A page by company names 2 to ${V3_MAX_COLS} companies.`);
  const out = (c as unknown[]).map((x) => v3Text(x, "A company column's name", V3_COL_MAX, refusal));
  const low = out.map((x) => x.toLowerCase());
  if (new Set(low).size !== out.length || low.some((x) => x === "total")) {
    throw vErr("The company columns need distinct names, none of them Total (the page adds its own Total column).");
  }
  return out;
}

/** _v3_by (S 976): a line's [budget, prior] for each company column, in the columns' order. */
export function v3By(by: unknown, cols: readonly string[], lab: string): Pair[] {
  if (!Array.isArray(by) || by.length !== cols.length) {
    throw vErr(`The line "${pcut(lab, 40)}" needs its figures for each of the ${cols.length} companies (use null where there is none).`);
  }
  return (by as unknown[]).map((p, i) => linePair(p, `${pcut(lab, 40)} (${cols[i] as string})`));
}

/** v3_column_views (S 983): [name, the page as that column alone] for each company, then ["Total", the page itself]. */
export function v3ColumnViews(lines: V3Lines): Array<[string, V3Lines]> {
  const views: Array<[string, V3Lines]> = (lines.columns ?? []).map((c, j) =>
    [c, { ...lines, rows: lines.rows.map((r) => ({ ...r, values: [...(r.by as Pair[])[j] as Pair] as Pair })) }]);
  views.push(["Total", lines]);
  return views;
}

/** v3_opex_from_lines (S 994): OPEX with no figure of its own in a column is the sum of the OPEX lines there. In place. */
export function v3OpexFromLines<R extends { key?: string; block?: string; values: Pair }>(rows: R[]): R[] {
  const ox = rows.filter((r) => r.block === "opex");
  if (!ox.length) return rows;
  for (const r of rows) {
    if (r.key === "opex") {
      r.values = r.values.map((v, c) => (v !== null ? v
        : ox.some((x) => x.values[c] !== null) ? pyRound(pySum(ox.map((x) => x.values[c] ?? 0.0)), 6) : null)) as Pair;
    }
  }
  return rows;
}

function v3GapOne(lines: V3Lines): string | null {
  const cols: ReadonlyArray<readonly [0 | 1, string]> = [[0, "the budget"], [1, "the earlier year"]];
  for (const [col, cname] of cols) {
    let run: number | null = null, frm: string | null = null, comp = 0.0, ncomp = 0;
    for (const r of lines.rows) {
      const v = r.values[col];
      if (r.block === "opex") { comp = comp + (v ?? 0.0); ncomp += 1; continue; }
      if (r.kind === "block") {
        if (ncomp && v !== null && Math.abs(comp - v) > RECONCILE_TOL + 1e-9) {
          return `Not saved: these figures don't add up. In ${cname}, the OPEX lines come to ${k1(comp)}, but ${r.label} is ${k1(v)} (${k1(Math.abs(comp - v))} apart; figures in RM '000). `
            + "Correct the figures and save again.";
        }
        const tot = v !== null ? v : ncomp ? comp : null;
        run = run === null || tot === null ? null : run + tot;
        comp = 0.0; ncomp = 0;
      } else if (r.kind === "total") {
        if (v === null) continue;
        if (run !== null && Math.abs(run - v) > RECONCILE_TOL + 1e-9) {
          return `Not saved: these figures don't add up. In ${cname}, the lines from ${frm} down to ${r.label} come to ${k1(run)}, but ${r.label} is ${k1(v)} (${k1(Math.abs(run - v))} apart; figures in RM '000). `
            + "Costs are negative amounts. Correct the figures and save again.";
        }
        run = v; frm = r.label;
      } else if (truthy(r.key)) {
        run = run === null || v === null ? null : run + v;
      } else if (run !== null) {
        run += v ?? 0.0;
      }
    }
  }
  return null;
}

/** budget_v3_gap (S 1008): null when every subtotal adds up in both columns; on a page by company, every company's column too and each line's
 *  Total is its companies' sum. Else the plain words naming the first gap. */
export function budgetV3Gap(lines: V3Lines): string | null {
  if (truthy(lines.columns)) {
    for (const [c, view] of v3ColumnViews(lines).slice(0, -1)) {
      const g = v3GapOne(view);
      if (g) return g.split("In the budget").join(`In ${c}'s budget`).split("In the earlier year").join(`In ${c}'s earlier year`);
    }
    for (const r of lines.rows) {
      for (const [col, cname] of [[0, "budget"], [1, "earlier year"]] as const) {
        const parts = (r.by as Pair[]).map((p) => p[col]);
        if (parts.every((v) => v === null) && r.values[col] === null) continue;
        const tot = r.values[col], got = pyRound(pySum(parts.map((v) => v ?? 0.0)), 6);
        if (tot === null || Math.abs(tot - got) > RECONCILE_TOL + 1e-9) {
          return `Not saved: these figures don't add up. In the ${cname}, ${r.label}'s companies come to ${k1(got)}, but its Total is ${tot === null ? "none" : k1(tot)} (figures in RM '000). `
            + "Correct the figures and save again.";
        }
      }
    }
  }
  return v3GapOne(lines);
}

const get = (d: Dict, k: string): unknown => (Object.prototype.hasOwnProperty.call(d, k) ? d[k] : null);
const blankText = (x: unknown): boolean => x === null || (typeof x === "string" && !pyStrip(x));

export type V3Result = readonly [V3Lines | null, string | null];
/** budget_v3_parse (S 866): (lines, null) of a version 3 figures file (already a dict), or (null, the plain reason). `upload`: every subtotal must
 *  add up (budgetV3Gap). `refusal` is OneHR A.ai_draft.stored_text_refusal, injected. */
export function budgetV3Parse(d: Dict, upload: boolean, refusal: Refusal): V3Result {
  let out: V3Row[];
  let basis: string, notes: string[], title: string, tileLabels: Record<string, string>, cols: string[] | null;
  try {
    const rows = get(d, "rows");
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > V3_MAX_ROWS) throw vErr(`A figures file needs its lines, at most ${V3_MAX_ROWS}.`);
    const fixed = new Map(V3_FIXED.map(([k, lab, kind]) => [k, [lab, kind] as const]));
    cols = v3Columns(get(d, "columns"), refusal);
    out = [];
    const seen: string[] = [];
    for (const r of rows as unknown[]) {
      if (!isDict(r)) throw vErr("That is not a figures file of this version.");
      const key = get(r, "key");
      if (key !== null) {
        if (typeof key !== "string" || !fixed.has(key)) throw vErr(`The line "${pcut(typeof key === "string" ? key : pyStrOf(key), 40)}" is not one this page shows.`);
        const fx = fixed.get(key) as readonly [string, V3Kind];
        if (seen.includes(key)) throw vErr(`${fx[0]} is there twice.`);
        seen.push(key);
        let lab = fx[0];
        const own = get(r, "label");
        if (own !== null && own !== "") lab = v3Text(own, "A line's name", V3_LABEL_MAX, refusal);
        out.push({ key, label: lab, kind: fx[1], values: linePair(get(r, "values"), lab) });
        if (cols) (out[out.length - 1] as V3Row).by = v3By(get(r, "by"), cols, lab);
        continue;
      }
      const lab = v3Text(get(r, "label"), "A line's name", V3_LABEL_MAX, refusal);
      if ((Object.prototype.hasOwnProperty.call(r, "kind") ? r["kind"] : "item") !== "item") throw vErr(`The line "${pcut(lab, 40)}" must be a line of the file, not a subtotal.`);
      const blk = get(r, "block");
      if (blk !== null && blk !== "opex") throw vErr(`The line "${pcut(lab, 40)}" names a block this page doesn't have.`);
      const pair = linePair(get(r, "values"), lab);
      const by = cols ? v3By(get(r, "by"), cols, lab) : null;
      if (pair[0] === null && pair[1] === null && !(by ?? []).some((p) => p.some((v) => v !== null))) continue;
      const item: V3Row = { label: lab, kind: "item", values: pair };
      if (by && by.length) item.by = by;
      if (truthy(blk)) item.block = "opex";
      out.push(item);
    }
    const order = V3_FIXED.map(([k]) => k);
    if (seen.length !== order.length || seen.some((k, i) => k !== order[i])) {
      const missing = order.filter((k) => !seen.includes(k)).map((k) => (fixed.get(k) as readonly [string, V3Kind])[0]);
      throw vErr(missing.length ? `${missing[0]} is missing: every fixed line must be there (with no figures where the file has none).`
        : "The fixed lines are not in the standard P&L order.");
    }
    if ((out[0] as V3Row).key !== "revenue" || (out[out.length - 1] as V3Row).key !== "pat") {
      throw vErr("The page runs from Revenue down to Profit after tax: no line above Revenue or below Profit after tax.");
    }
    const gi = out.findIndex((r) => r.key === "gp"), oi = out.findIndex((r) => r.key === "opex");
    out.forEach((r, i) => {
      if (r.block === "opex" && !(gi < i && i < oi && out.slice(i, oi).every((x) => x.block === "opex"))) {
        throw vErr(`The OPEX line "${pcut(r.label, 40)}" must sit with the other OPEX lines, straight above Operating expenses (OPEX).`);
      }
    });
    if (!out.some((r) => r.values.some((v) => v !== null))) throw vErr("The figures file has no figures.");
    const b0 = get(d, "basis");
    basis = b0 !== null && b0 !== "" ? v3Text(b0, "The earlier year's heading", V3_BASIS_MAX, refusal) : "";
    const n0 = truthy(get(d, "notes")) ? get(d, "notes") : [];
    if (!Array.isArray(n0) || n0.length > V3_MAX_NOTES) throw vErr(`At most ${V3_MAX_NOTES} notes are allowed.`);
    notes = (n0 as unknown[]).map((n) => v3Text(n, "A note", V3_NOTE_MAX, refusal));
    if (notes.reduce((s, n) => s + plen(n), 0) > V3_NOTES_CHARS) throw vErr(`The notes come to more than ${V3_NOTES_CHARS} characters, more than one page holds. Shorten them.`);
    // u01: the page's own title; a file without one is stored exactly as before
    const t0 = get(d, "title");
    title = !blankText(t0) ? v3Text(t0, "The page's title", V3_TITLE_MAX, refusal) : "";
    // u02: a cover tile's own label; a file without any is stored exactly as before
    const tl0 = get(d, "tile_labels");
    if (tl0 !== null && !isDict(tl0)) throw vErr("tile_labels must name the tiles, as in {\"gp\": \"Gross Profit (adjusted)\"}.");
    const tlk = Object.keys((tl0 as Dict | null) ?? {});
    const bad = tlk.filter((k) => !V3_TILE_KEYS.includes(k)).map((k) => pcut(k, 20)).sort(cpCmp);
    if (bad.length) throw vErr(`tile_labels names a tile the cover doesn't have (${bad.join(", ")}): use ${V3_TILE_KEYS.join(", ")}.`);
    const tl: Dict = {};
    for (const k of tlk) { const v = (tl0 as Dict)[k]; tl[k] = typeof v === "string" ? v.replace(V3_INVISIBLE, "") : v; }
    tileLabels = {};
    for (const k of V3_TILE_KEYS) if (Object.prototype.hasOwnProperty.call(tl, k) && !blankText(tl[k])) tileLabels[k] = v3Text(tl[k], "A tile's label", V3_TILE_LABEL_MAX, refusal);
  } catch (e) {
    if (e instanceof PyError && e.pyClass === "ValueError") return [null, e.message.replace(/^ValueError: /, "")];
    throw e;
  }
  v3OpexFromLines(out);
  const lines: V3Lines = { v: 3, basis, rows: out, notes };
  if (title) lines.title = title;
  if (Object.keys(tileLabels).length) lines.tile_labels = tileLabels;
  if (cols) {
    // u03: each company's OPEX as its own lines' sum, the same rule as the Total's
    lines.columns = cols;
    v3ColumnViews(lines).slice(0, -1).forEach(([, view], j) => {
      v3OpexFromLines(view.rows);
      out.forEach((r, i) => { (r.by as Pair[])[j] = (view.rows[i] as V3Row).values; });
    });
  }
  if (upload) {
    const gap = budgetV3Gap(lines);
    if (gap) return [null, gap];
  }
  return [lines, null];
}

/** Python str() of a JSON value, for the line-key message (a non-string key). */
function pyStrOf(x: unknown): string {
  if (x === true) return "True";
  if (x === false) return "False";
  if (typeof x === "number") return Number.isInteger(x) ? String(x) : String(x);
  if (Array.isArray(x) || isDict(x)) return JSON.stringify(x).replace(/"/g, "'").replace(/,/g, ", ").replace(/:/g, ": ");
  return String(x);
}

/** Is the file's top-level "v" an int as Python's json.loads reads it (digits only: no fraction, no exponent; never true / false)? */
function topVIsInt(text: string): boolean {
  const ints = new WeakMap<object, boolean>();
  let pre = "", inStr = false;     // the same NaN / Infinity forms pyJsonLoads accepts, as numbers, so JSON.parse reads the same file
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (inStr) { pre += c; if (c === "\\") { pre += text[i + 1] ?? ""; i++; } else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; pre += c; continue; }
    if (text.startsWith("NaN", i)) { pre += "0.5"; i += 2; continue; }
    if (text.startsWith("-Infinity", i)) { pre += "-1e999"; i += 8; continue; }
    if (text.startsWith("Infinity", i)) { pre += "1e999"; i += 7; continue; }
    pre += c;
  }
  try {
    const d: unknown = JSON.parse(pre, function (this: object, k: string, v: unknown, ctx?: { source?: string }) {
      if (k === "v" && typeof v === "number") ints.set(this, /^-?\d+$/.test(ctx?.source ?? ""));
      return v;
    } as (this: unknown, k: string, v: unknown) => unknown);
    return isDict(d) && ints.get(d) === true;
  } catch {
    return false;
  }
}

export type ParseResult = readonly [AnyLines | null, string | null];
/** budget_lines_parse at rev-f (S 769): version 3 goes to budgetV3Parse; versions 1 and 2 are still READ (what is on file and in history) but
 *  an upload refuses them (V1_REFUSED / V2_REFUSED). */
export function budgetLinesParse(raw: string | Uint8Array, upload: boolean, refusal: Refusal): ParseResult {
  let d: unknown, text: string;
  try {
    const len = typeof raw === "string" ? plen(raw) : raw.length;
    if (len > LINES_MAX_BYTES) return [null, "That file is too large for a figures file."];
    text = typeof raw === "string" ? raw : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);   // keep a BOM: Python's decode keeps U+FEFF and json.loads refuses it
    d = pyJsonLoads(text);
  } catch {
    return [null, "That is not a figures file: it must be JSON made by the figures script."];
  }
  const vInt = topVIsInt(text);     // type(d.get("v")) is int: "3.0" reads 3 in JS but is a float in Python
  if (isDict(d) && vInt && d["v"] === 3) return budgetV3Parse(d, upload, refusal);
  if (!isDict(d) || !vInt || (d["v"] !== 1 && d["v"] !== 2) || !isDict(d["lines"])) {
    return [null, "That is not a figures file of this version."];
  }
  if (upload) return [null, d["v"] === 1 ? V1_REFUSED : V2_REFUSED];
  return bridgeLinesParse(raw, false, refusal);
}

/** budget_key_values (S 1062): {fixed key: [budget, prior]} of any version; {} for none. */
export function budgetKeyValues(lines: AnyLines | null | undefined): Record<string, Pair> {
  if (!truthy(lines)) return {};
  const l = lines as AnyLines;
  if (isV3(l)) {
    const o: Record<string, Pair> = {};
    for (const r of l.rows) if (truthy(r.key)) o[r.key as string] = [...r.values] as Pair;
    return o;
  }
  const o: Record<string, Pair> = {};
  for (const [k, v] of Object.entries(truthy(l.lines) ? l.lines : {})) o[k] = [...v] as Pair;
  return o;
}
