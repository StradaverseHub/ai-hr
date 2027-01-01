// OneHR CSF port, slice C2b (part 2): the budget parsers and the P&L bridge. Pure: no database, no file, no clock.
// Source: OneHR @ rev-a, source_module_commit: budget_figures_parse 604, bridge_items 729, bridge_gap 744, budget_lines_parse 769,
// constants LINE_KEYS 640, LINES_* 644-649, BRIDGE 677, BRIDGE_KINDS 682, RECONCILE_TOL 683, V1_REFUSED 686, _line_pair 653, _m1 721, _fig_* 551-602.
import { PyError, isDict, pyRound, truthy, fixedHalfEven, type Dict } from "./csf-py";

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Revenue and PAT from Finance's Budget book (S 540-690).
// ---------------------------------------------------------------------------------------------------------------------------------------------
const FIG_VAL = "−?\\(?\\d{1,3}(?:,\\d{3})*\\.\\d\\)?|–";
const FIG_GROWTH = "(?:over \\+999%|n/m|new|[+−-]?\\d[\\d,]*\\.\\d%|–|−)";
const figCell = (): RegExp => new RegExp(`(${FIG_VAL})\\s*(?:(?:${FIG_VAL})\\s*·\\s*${FIG_GROWTH}|FY\\d{4} not given)?`, "g");
export const FIG_HEAD = "Business unit Revenue Target Gross profit Target PBT Target PAT Target";
export const FIG_PL = "Profit and loss by category";
export const FIG_CATS: readonly string[] = ["Revenue", "Cost of sales", "Selling & distribution", "Staff costs", "Group & intercompany charges",
  "Administrative & general", "Other operating expenses", "Depreciation & amortisation", "Other income (incl. share of associates & JVs)",
  "Finance income", "Finance cost", "Taxation"];
/** RM'000: half of page 1's RM 0.1 m step, plus the P&L's own rounding to RM'000 (S 559). */
export const FIG_TIE_K = 51;
export const FIG_WHY: Readonly<Record<string, string>> = {
  no_text: "the PDF has no text to read", no_cover: "page 1's figures table was not found",
  no_pl: "the Profit and loss by category page was not found", no_row: "the total row on page 1 could not be read",
  no_figure: "page 1 gives no budget figure", no_pl_row: "the Profit and loss page's line could not be read",
  no_tie: "page 1 and the Profit and loss page do not agree", unreadable: "the PDF could not be read",
  too_big: "the PDF is too long to read the figures from", reopened: "cleared by the Reopen: upload the file again to read them",
};

/** RM million from a page 1 cell ('1,234.5', '(0.3)'); null for '–' (S 565). */
export function figM(tok: string): number | null {
  if (tok === "–") return null;
  const neg = tok.startsWith("(") || tok.startsWith("−");
  const v = Number(tok.replace(/^[()−]+|[()−]+$/g, "").replace(/,/g, ""));
  return neg ? -v : v;
}

/** RM'000 from a P&L cell ('12,345', '(678)', '0'); null for anything else (S 574). */
export function figK(tok: string): number | null {
  const t = tok.trim();
  if (!/^\(?\d{1,3}(?:,\d{3})*\)?$/.test(t)) return null;
  const v = Number(t.replace(/^\(|\)$/g, "").replace(/,/g, ""));
  return t.startsWith("(") ? -v : v;
}

const escRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Python str.split() with no argument: split on any Python whitespace, no empty parts. */
const PY_WS = "\\t\\n\\v\\f\\r \\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
export function pySplitWs(s: string): string[] {
  return s.split(new RegExp(`[${PY_WS}]+`)).filter((x) => x.length > 0);
}
const pyStrip = (s: string): string => s.replace(new RegExp(`^[${PY_WS}]+|[${PY_WS}]+$`, "g"), "");
/** Python str.splitlines() (no keepends). */
export function pySplitlines(s: string): string[] {
  const parts = s.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
  return parts;
}

/** The FY budget cell (RM'000) of one P&L line, "blank" for '–', or null when the line is not that row (S 585). */
export function figPlValue(line: string, name: string, numbered: boolean): number | "blank" | null {
  const head = (numbered ? "\\d{1,2} " : "") + escRe(name);
  const m = new RegExp(`^${head}\\d*\\s+(.*)$`).exec(pyStrip(line));
  if (!m) return null;
  const toks = pySplitWs(m[1] ?? "");
  const i = numbered ? 2 : 1;
  if (toks.length <= i) return null;
  const t = toks[i] ?? "";
  if (t === "–") return "blank";
  return figK(t);
}

export type FigResult = readonly [number | null, number | null, string | null];

/** (revenue_m, pat_m, null) from a Budget book's page texts, or (null, null, reason key of FIG_WHY). `group` = Finance's group book (S 604). */
export function budgetFiguresParse(pages: ReadonlyArray<readonly [number, string]>, group: boolean): FigResult {
  const cover = pages.find(([, t]) => t.includes(FIG_HEAD))?.[1];
  if (cover === undefined) return [null, null, "no_cover"];
  const pls = pages.filter(([, t]) => t.includes(FIG_PL)).map(([, t]) => t);
  if (pls.length === 0) return [null, null, "no_pl"];
  const pl = pls.find((t) => pySplitlines(t).some((ln) => figPlValue(ln, "Revenue", true) !== null)) ?? (pls[0] as string);
  let block = cover.slice(cover.indexOf(FIG_HEAD) + FIG_HEAD.length);
  for (const end of ["Under PAT:", "Figures confirmed by"]) {
    const at = block.indexOf(end);
    if (at >= 0) block = block.slice(0, at);
  }
  if (group) {
    const marks = [...block.matchAll(/^.*\bgroup\b/gm)];
    const last = marks[marks.length - 1];
    if (last === undefined) return [null, null, "no_row"];
    block = block.slice((last.index ?? 0) + last[0].length);
  }
  const cells = [...block.matchAll(figCell())].map((m) => m[1] as string);
  if (cells.length !== 4) return [null, null, "no_row"];
  const rev = figM(cells[0] as string);
  const pat = figM(cells[3] as string);
  if (rev === null && pat === null) return [null, null, "no_figure"];
  const lines = pySplitlines(pl);
  const row = (name: string, numbered: boolean): number | "blank" | null => {
    for (const ln of lines) {
      const v = figPlValue(ln, name, numbered);
      if (v !== null) return v;
    }
    return null;
  };
  const plRev = row("Revenue", true);
  let plPat = row("Profit after tax", false);
  let tiePat = FIG_TIE_K;
  if (plPat === null || plPat === "blank") {
    const cats = FIG_CATS.map((n) => row(n, true));
    if (cats.some((c) => c === null)) plPat = null;
    else {
      const nums = cats.filter((c): c is number => c !== "blank" && c !== null);
      plPat = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) : "blank";
      tiePat = FIG_TIE_K - 1 + nums.length;
    }
  }
  const ties = (m: number | null, k: number | "blank" | null, tol: number): boolean => {
    if (m === null) return k === null || k === "blank";
    return typeof k === "number" && Math.abs(pyRound(m * 1000, 0) - k) <= tol;
  };
  if ((plRev === null && rev !== null) || (plPat === null && pat !== null)) return [null, null, "no_pl_row"];
  if (!ties(rev, plRev, FIG_TIE_K) || !ties(pat, plPat, tiePat)) return [null, null, "no_tie"];
  return [rev, pat, null];
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The one-page budget lines and the P&L bridge (S 640-835).
// ---------------------------------------------------------------------------------------------------------------------------------------------
export const LINE_KEYS: ReadonlyArray<readonly [string, string]> = [["revenue", "Revenue"], ["gp", "Gross profit"], ["opex", "Operating expenses"],
  ["ebitda", "EBITDA"], ["fin_cost", "Finance cost"], ["pbt", "Profit before tax"], ["pat", "PAT"], ["staff_cost", "Staff cost"]];
export const LINES_REQUIRED: readonly string[] = ["revenue", "pat"];
export const SUBTOTALS_REQUIRED: readonly string[] = ["gp", "ebitda", "pbt"];
export const LINES_MAX_BYTES = 20000;
export const LINES_MAX_EXTRA = 8;
export const LINES_LIMIT = 1.0e7;
export type BridgeRole = "top" | "less" | "add" | "memo" | "sub";
export const BRIDGE: ReadonlyArray<readonly [string, string, BridgeRole]> = [
  ["revenue", "Revenue", "top"], ["cost_of_sales", "Cost of sales", "less"], ["gp", "Gross profit (GP)", "sub"],
  ["opex", "Operating expenses (OPEX)", "less"], ["staff_cost", "of which: Staff cost", "memo"], ["other_income", "Other income", "add"],
  ["ebitda", "EBITDA", "sub"], ["dna", "Depreciation and amortisation", "less"], ["fin_income", "Finance income", "add"],
  ["fin_cost", "Finance cost", "less"], ["pbt", "Profit before tax (PBT)", "sub"], ["tax", "Tax", "less"], ["pat", "Profit after tax (PAT)", "sub"],
];
export const BRIDGE_KINDS: readonly string[] = ["memo", "add", "less"];
/** RM million: half of the page's printed 0.1 step (S 683). */
export const RECONCILE_TOL = 0.05;
export const V1_REFUSED = "This is the earlier figures file (version 1), which can't show how each total is reached. "
  + "Make it again in the version 2 format (Revenue down to Profit after tax, every subtotal stated, costs as positive amounts) and upload that.";

export type Pair = [number | null, number | null];
export interface ExtraLine { label: string; values: Pair; after?: string; kind?: string }
export interface BudgetLines { v: number; lines: Record<string, Pair>; extra: ExtraLine[] }

/** [budget, prior] as two numbers or null; anything else is refused with a plain reason (S 653). Throws PyError("ValueError"). */
export function linePair(v: unknown, what: string): Pair {
  if (!Array.isArray(v) || v.length !== 2) {
    throw new PyError("ValueError", `${what} needs two values: the budget and the earlier forecast (use null where there is none).`);
  }
  const out: Array<number | null> = [];
  for (const x of v as unknown[]) {
    if (x === null) out.push(null);
    else if (typeof x !== "number" || Number.isNaN(x) || Math.abs(x) > LINES_LIMIT) {
      throw new PyError("ValueError", `${what} has a value that is not a usable number.`);
    } else out.push(pyRound(x, 3));
  }
  return [out[0] as number | null, out[1] as number | null];
}

/** A figure in a message: "{:,.Nf}" with a true minus sign (S 721). */
export function m1(v: number, places = 1): string {
  const [ip, fp] = fixedHalfEven(Math.abs(v), places).split(".");
  const grouped = (ip ?? "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const neg = v < 0 || Object.is(v, -0);
  const s = (neg ? "-" : "") + grouped + (fp !== undefined ? `.${fp}` : "");
  return s.replace(/-/g, "\u2212");
}

export type BridgeItem = readonly [string, string, string, Pair];

/** The bridge lines a version 2 file has, each extra line right after the line it names (S 729). */
export function bridgeItems(lines: BudgetLines): BridgeItem[] {
  const ln = lines.lines;
  const extra = lines.extra || [];
  const out: BridgeItem[] = [];
  for (const [k, lab, role] of BRIDGE) {
    const pair = ln[k];
    if (pair !== undefined) out.push([k, lab, role, pair]);
    const here: readonly string[] = k === "opex" ? [] : k === "staff_cost" ? ["opex", "staff_cost"] : [k];
    for (const e of extra) {
      if (e.after !== undefined && here.includes(e.after)) out.push(["", e.label, e.kind && e.kind !== "" ? e.kind : "memo", e.values]);
    }
  }
  return out;
}

/** null when every subtotal of a version 2 file adds up in both columns; else the plain words naming the first gap (S 744). */
export function bridgeGap(lines: BudgetLines): string | null {
  const items = bridgeItems(lines);
  const cols: ReadonlyArray<readonly [0 | 1, string]> = [[0, "the budget"], [1, "the earlier-year forecast"]];
  for (const [col, cname] of cols) {
    let run: number | null = null;
    let frm: string | null = null;
    for (const [, lab, role, vals] of items) {
      const v = vals[col];
      if (role === "top") {
        run = v;
        frm = lab;
      } else if (role === "sub") {
        if (v === null) continue;
        if (run !== null && Math.abs(run - v) > RECONCILE_TOL + 1e-9) {
          const gap = Math.abs(run - v);
          const pl = gap < 0.1 ? 2 : 1;
          return `Not saved: these figures don't add up. In ${cname}, the lines from ${frm} down to ${lab} come to ${m1(run, pl)}, but ${lab} is ${m1(v, pl)} (${m1(gap, pl)} apart). `
            + "Costs are filed as positive amounts. Correct the figures file and upload it again.";
        }
        run = v;
        frm = lab;
      } else if (run !== null && v !== null && (role === "less" || role === "add")) {
        run = role === "less" ? run - v : run + v;
      }
    }
  }
  return null;
}

export type LinesResult = readonly [BudgetLines | null, string | null];

/** Python's json.loads also takes the bare tokens NaN, Infinity and -Infinity (outside strings); JSON.parse does not. */
export function pyJsonLoads(text: string): unknown {
  let out = "", inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (inStr) {
      out += c;
      if (c === "\\") { out += text[i + 1] ?? ""; i++; } else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (text.startsWith("NaN", i)) { out += '"\\u0000NaN"'; i += 2; continue; }
    if (text.startsWith("-Infinity", i)) { out += "-1e999"; i += 8; continue; }
    if (text.startsWith("Infinity", i)) { out += "1e999"; i += 7; continue; }
    out += c;
  }
  return JSON.parse(out, (_k, v: unknown) => (v === "\u0000NaN" ? Number.NaN : v));
}
/** (lines, reason): the validated one-page budget from a figures file (text), or (null, plain reason) (S 769). `storedTextRefusal` is
 *  OneHR A.ai_draft.stored_text_refusal, injected. `upload` refuses version 1 and checks the bridge. */
export function budgetLinesParse(raw: string | Uint8Array, upload: boolean, storedTextRefusal: (text: string) => unknown): LinesResult {
  let d: unknown;
  try {
    // bytes: the byte length, then UTF-8 decode; text: Python's len() counts characters (code points), not bytes (S 779-783)
    const len = typeof raw === "string" ? [...raw].length : raw.length;
    if (len > LINES_MAX_BYTES) return [null, "That file is too large for a figures file."];
    d = pyJsonLoads(typeof raw === "string" ? raw : new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    return [null, "That is not a figures file: it must be JSON made by the figures script."];
  }
  if (!isDict(d) || typeof d.v !== "number" || !Number.isInteger(d.v) || (d.v !== 1 && d.v !== 2) || !isDict(d.lines)) {
    return [null, "That is not a figures file of this version."];
  }
  const ver = d.v;
  if (ver === 1 && upload) return [null, V1_REFUSED];
  const names = new Map<string, string>(ver === 1 ? LINE_KEYS.map(([k, lab]) => [k, lab] as [string, string]) : BRIDGE.map(([k, lab]) => [k, lab] as [string, string]));
  const lines: Record<string, Pair> = {};
  const ex: ExtraLine[] = [];
  try {
    for (const [k, v] of Object.entries(d.lines as Dict)) {
      const nm = names.get(k);
      if (nm === undefined) throw new PyError("ValueError", `The line "${k.slice(0, 40)}" is not one this page shows.`);
      const pair = linePair(v, nm);
      if (pair[0] === null && pair[1] === null) continue;
      lines[k] = pair;
    }
    const required = ver === 2 ? [...LINES_REQUIRED, ...SUBTOTALS_REQUIRED] : [...LINES_REQUIRED];
    for (const k of required) {
      const p = lines[k];
      if (p === undefined || p[0] === null) throw new PyError("ValueError", `${names.get(k)} is missing: the budget figure is required.`);
    }
    const extraRaw = truthy(d.extra) ? d.extra : [];
    if (!Array.isArray(extraRaw) || extraRaw.length > LINES_MAX_EXTRA) throw new PyError("ValueError", `At most ${LINES_MAX_EXTRA} extra lines are allowed.`);
    for (const e of extraRaw as unknown[]) {
      const lab0 = isDict(e) ? e.label : undefined;
      if (!isDict(e) || typeof lab0 !== "string" || ![...pyStrip(lab0)].length || [...pyStrip(lab0)].length > 60) {
        throw new PyError("ValueError", "An extra line needs a label of up to 60 characters.");
      }
      const lab = pySplitWs(lab0).join(" ");
      if (truthy(storedTextRefusal(lab))) throw new PyError("ValueError", "An extra line's label can't be saved as written.");
      const pair = linePair(e.values === undefined ? null : e.values, lab);
      if (pair[0] === null && pair[1] === null) continue;
      const item: ExtraLine = { label: lab, values: pair };
      if (ver === 2) {
        const after = "after" in e ? e.after : "pat";
        const kind = "kind" in e ? e.kind : "memo";
        if (typeof after !== "string" || !names.has(after)) throw new PyError("ValueError", `The extra line "${[...lab].slice(0, 40).join("")}" must name the line it goes after.`);
        if (typeof kind !== "string" || !BRIDGE_KINDS.includes(kind)) throw new PyError("ValueError", `The extra line "${[...lab].slice(0, 40).join("")}" must be memo, add or less.`);
        item.after = after;
        item.kind = kind;
      }
      ex.push(item);
    }
  } catch (err) {
    if (err instanceof PyError && err.pyClass === "ValueError") return [null, err.message.replace(/^ValueError: /, "")];
    throw err;
  }
  const out: BudgetLines = { v: ver, lines, extra: ex };
  if (ver === 2 && upload) {
    const gap = bridgeGap(out);
    if (gap) return [null, gap];
  }
  return [out, null];
}
