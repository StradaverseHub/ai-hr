// OneHR CSF port: the versioned doc edit of a version 3 Budget (the super admin's row editor and the version words), with the optional keys:
//   u01: the row editor carries the file's "title" over unchanged; a title change is one version line "Page title: X > Y".
//   u02: the row editor carries "tile_labels" over unchanged; a change is "Cover tile, <line>: X > Y" per tile.
//   u03: a page by company can't be saved from the row editor (BUDGET_BY_COMPANY_NO_EDIT, refused before anything is parsed or written);
//               the diff lists "Companies: ..." and each company's own changed lines "<line> (<company>)"; budget_line_ref maps them back to the row.
// Source: OneHR @ rev-f, source_module_docedit: budget_version 516, _num_k 601, k_input 607, BUDGET_BY_COMPANY_NO_EDIT 615,
// budget_editor_rows 619, budget_raw_from_form 662, _norm_rows 706, _match_rows 719, _budget_diff 739, budget_line_ref 778, _fmt 789,
// thousandfold_slip 797, budget_save 813, edit_view's budget_by_company 956; source_module_commit_pdf fig_text 1180.
// Parity oracle: scripts/onehr-parity/csf/csf_budget_v3.py (fixture fixtures/csf-budget-v3-rev-f.json).
// Supersedes csf-docedit.ts budgetDiff / budgetRawFromForm / budgetVersion / budgetSave (the version 2 editor at rev-a); those stay until the
// C2b oracle is re-pinned, and nothing calls them outside their tests.
import { pyRound as pyRoundLocal, truthy, type Dict } from "./csf-py";
import { Refuse } from "./csf-signing";
import { pyReprFloat } from "./csf-plan-check";
import { same } from "./csf-group-std";
import { BRIDGE, bridgeItems, pySplitWs, type BudgetLines, type Pair } from "./csf-budget-bridge";
import { deepEq, numOf, pyDumps, recordVersion, reasonOf, shortText, superOnly, unitPlan, type Me, type Plan, type RecordStore, type Ref } from "./csf-docedit";
import {
  budgetK, budgetKeyValues, budgetLinesParse, isV3, pyStrip, v3ColumnViews, v3OpexFromLines, V3_FIXED, V3_TILE_KEYS,
  type AnyLines, type Refusal, type V3Lines, type V3Row,
} from "./csf-budget-v3";

export const FORM_UNIT = "RM '000";
export const REVENUE_K_MIN = 1000;
export const BUDGET_BY_COMPANY_NO_EDIT = "This Budget is by company: change its figures with Update from a file at the top of this page (its figures "
  + "file), not here. Nothing was changed.";
const ENDASH = "–";
const commas = (s: string): string => s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** fig_text (commit_pdf S 1180): whole RM '000 with separators, a negative in brackets; an en dash when there is none. */
export function figText(v: number | null | undefined): string {
  const k = budgetK(v);
  if (k === null) return ENDASH;
  return k >= 0 ? commas(String(k)) : `(${commas(String(-k))})`;
}
/** _fmt (S 789): a figure in the change words. */
export const fmtK = (x: number | null | undefined): string => (x === null || x === undefined ? "none" : figText(x).replace("(", "−").replace(")", ""));
/** _num_k (S 601): a figure typed in RM '000 as the stored RM million (6 decimals); null when blank. */
export function numK(raw: string | null | undefined, what: string): number | null {
  const v = numOf(raw, what);
  return v === null ? null : pyRoundLocal(v / 1000.0, 6);
}
/** k_input (S 607): a stored figure as the form shows it, RM '000, decimals only when it has them; "" for none. */
export function kInput(v: number | null | undefined): string {
  if (v === null || v === undefined) return "";
  const k = pyRoundLocal(v * 1000.0, 3);
  if (k === Math.trunc(k)) return (k < 0 && Math.trunc(k) !== 0 ? "-" : "") + commas(String(Math.abs(Math.trunc(k))));
  const [ip, fp] = String(Math.abs(k)).split(".");
  return (k < 0 ? "-" : "") + commas(ip as string) + "." + (fp as string);
}

/** edit_view's budget_by_company (S 956): the row editor's note on a page by company, else "". */
export const budgetByCompanyNote = (lines: AnyLines | null | undefined): string =>
  truthy((lines as unknown as Dict | null | undefined)?.["columns"]) ? BUDGET_BY_COMPANY_NO_EDIT.replace(" Nothing was changed.", "") : "";

/** budget_page_pdf's title rule (commit_pdf S 1696, u01): a v3 file's own title names the page and its running head, never a group book's page. */
export function budgetPageName(lines: AnyLines | null | undefined, name: string, head: string, asGroup: boolean): [string, string] {
  if (truthy(lines) && isV3(lines) && truthy(lines.title) && !asGroup) return [lines.title as string, lines.title as string];
  return [name, head];
}

export interface EditorRow { key: string; label: string; kind: string; block: string; values: Pair }
/** budget_editor_rows (S 619): the rows the Budget tab starts from, in page order. */
export function budgetEditorRows(lines: AnyLines | null | undefined): EditorRow[] {
  if (truthy(lines) && isV3(lines)) return lines.rows.map((r) => ({ key: r.key || "", label: r.label, kind: r.kind, block: r.block || "", values: [...r.values] as Pair }));
  const fixed = new Map(V3_FIXED.map(([k, lab, kind]) => [k, [lab, kind] as const]));
  const order = V3_FIXED.map(([k]) => k);
  if (truthy(lines) && (lines as unknown as Dict)["v"] === 2) {
    const out: EditorRow[] = [], done = new Set<string>();
    const ensure = (upto: number): void => {
      for (const k of order.slice(0, upto)) if (!done.has(k)) { const f = fixed.get(k)!; out.push({ key: k, label: f[0], kind: f[1], block: "", values: [null, null] }); done.add(k); }
    };
    const where: Record<string, number> = { other_income: 4, dna: 4, fin_income: 5 };
    for (const [k, lab, role, vals] of bridgeItems(lines as BudgetLines)) {
      if (done.has("pat")) break;
      if (role === "memo" || k === "ebitda") continue;
      const v = [...vals, null, null].slice(0, 2).map((x) => (x !== null && role === "less" && x !== 0 ? -x : x)) as Pair;
      if (fixed.has(k)) { ensure(order.indexOf(k)); const f = fixed.get(k)!; out.push({ key: k, label: f[0], kind: f[1], block: "", values: v }); done.add(k); }
      else if (!(v[0] === null && v[1] === null)) { ensure(where[k] ?? 0); out.push({ key: "", label: lab, kind: "item", block: "", values: v }); }
    }
    ensure(order.length);
    return out;
  }
  const old = budgetKeyValues(lines ?? null);
  const neg = ["cost_of_sales", "opex", "fin_cost", "tax"];
  return V3_FIXED.map(([key, lab, kind]) => ({ key, label: lab, kind, block: "",
    values: (truthy(old[key]) ? old[key] as Pair : [null, null]).map((v) => (v !== null && neg.includes(key) && v !== 0 ? -v : v)) as Pair }));
}

/** The posted row editor: Flask's request.form (get, getlist). */
export interface FormLike { get(k: string): string | null | undefined; getlist(k: string): string[] }
const isDigitText = (s: string): boolean => s.length > 0 && /^\p{Nd}+$/u.test(s);   // str.isdigit(); other Numeric_Type=Digit characters are a documented gap
/** budget_raw_from_form (S 662): the version 3 JSON the row editor stands for. `notes`, `title` (u01) and `tile_labels` (u02) are the stored
 *  file's, carried over unchanged. */
export function budgetRawFromForm(form: FormLike, notes: readonly string[] | null = null, title: string | null = null, tileLabels: Record<string, string> | null = null): string {
  const rows: Array<{ label: string; kind: string; values: Pair; key?: string; block?: string }> = [];
  for (const idx of form.getlist("r_idx")) {
    if (!isDigitText(idx)) throw new Refuse("That is not a Budget row.");
    const key = pyStrip(form.get(`r_key_${idx}`) || "");
    const lab = pySplitWs(form.get(`r_label_${idx}`) || "").join(" ");
    const blk = pyStrip(form.get(`r_block_${idx}`) || "");
    const what = lab || "A line";
    const vals: Pair = [numK(form.get(`r_b_${idx}`), `${what} (budget)`), numK(form.get(`r_p_${idx}`), `${what} (earlier year)`)];
    if (!key && !lab && vals[0] === null && vals[1] === null) continue;
    const row: { label: string; kind: string; values: Pair; key?: string; block?: string } = { label: lab, kind: "item", values: vals };
    if (key) { row.key = key; row.kind = V3_FIXED.find(([k]) => k === key)?.[2] ?? "item"; }
    else if (blk) row.block = blk;
    rows.push(row);
  }
  if (rows.some((r) => r.block === "opex")) for (const r of rows) if (r.key === "opex") r.values = [null, null];
  v3OpexFromLines(rows);
  for (const r of rows) {
    if (r.key !== "revenue") continue;
    (["budget", "earlier year"] as const).forEach((col, i) => {
      const rv = r.values[i];
      if (rv !== null && rv !== undefined && rv !== 0 && Math.abs(rv) * 1000.0 < REVENUE_K_MIN) {
        throw new Refuse(`Revenue (${col}) reads ${kInput(rv)} thousand. The figures are in RM '000: type 1,000 for RM 1 million.`);
      }
    });
  }
  const out: Dict = { v: 3, basis: pySplitWs(form.get("basis") || "").join(" "), rows, notes: [...(notes ?? [])] };
  if (title) out["title"] = title;
  if (tileLabels && Object.keys(tileLabels).length) out["tile_labels"] = { ...tileLabels };
  return dumpsFloats(out);
}
/** json.dumps's form of a float: repr, except NaN / Infinity / -Infinity (float() takes "nan", "inf", "1e400"; the parse then refuses them). */
const pyFloatJson = (v: number): string => (Number.isNaN(v) ? "NaN" : v === Infinity ? "Infinity" : v === -Infinity ? "-Infinity" : pyReprFloat(v));
/** json.dumps of the row editor's file: every figure is a Python float there (_num_k), so it prints as repr(float) ("100.0", "1e-06"). */
function dumpsFloats(out: Dict): string {
  const floats: number[] = [];
  const tok = (v: number | null): string | null => (v === null ? null : `\u0001${floats.push(v) - 1}\u0001`);
  const rows = (out["rows"] as Array<{ values: Pair }>).map((r) => ({ ...r, values: r.values.map(tok) }));
  return pyDumps({ ...out, rows }).replace(/"\\u0001(\d+)\\u0001"/g, (_m, i: string) => pyFloatJson(floats[Number(i)] as number));
}

/** [key or null, label, values, block] (S 706). */
export type NormRow = readonly [string | null, string, Pair, string];
/** _norm_rows (S 706): a stored file of any version in page order. */
export function normRows(lines: AnyLines | null | undefined): NormRow[] {
  if (!truthy(lines)) return [];
  if (isV3(lines)) return lines.rows.map((r): NormRow => [truthy(r.key) ? r.key as string : null, r.label, [...r.values] as Pair, r.block || ""]);
  const l = lines as BudgetLines;
  const names = new Map(BRIDGE.map(([k, lab]) => [k, lab] as const));
  const out: NormRow[] = Object.entries(truthy(l.lines) ? l.lines : {}).map(([k, v]): NormRow => [k, names.get(k) ?? k, [...v] as Pair, ""]);
  return [...out, ...(truthy(l.extra) ? l.extra : []).map((e): NormRow => [null, e.label, [...e.values] as Pair, ""])];
}
/** _match_rows (S 719): rows paired by fixed key, else by label (n-th with n-th); old-only rows after, in order. */
export function matchRows(old: readonly NormRow[], nw: readonly NormRow[]): Array<[string, NormRow | null, NormRow | null]> {
  const oKey = new Map<string, NormRow>();
  for (const r of old) if (r[0]) oKey.set(r[0], r);
  const seen = new Map<string, number>(), used = new Set<NormRow>(), out: Array<[string, NormRow | null, NormRow | null]> = [];
  for (const r of nw) {
    let m: NormRow | null;
    if (r[0]) { m = oKey.get(r[0]) ?? null; if (m) used.add(m); }
    else {
      const n = (seen.get(r[1]) ?? 0) + 1; seen.set(r[1], n);
      const cands = old.filter((x) => !x[0] && x[1] === r[1]);
      m = cands.length >= n ? cands[n - 1] as NormRow : null;
      if (m) used.add(m);
    }
    out.push([r[1], m, r]);
  }
  for (const r of old) if (!used.has(r)) out.push([r[1], r, null]);
  return out;
}

export type DiffLine = [string, Pair | null, Pair | null];
const STD_LABEL = new Map(V3_FIXED.map(([k, lab]) => [k, lab] as const));
const colsOf = (l: AnyLines | null | undefined): string[] => ((truthy(l) ? (l as unknown as Dict)["columns"] : null) as string[] | null) || [];
/** _budget_diff (S 739): [label, old pair, new pair] of what differs; a words-only line (heading, companies, title, tile) has no pairs. */
export function budgetDiff(old: AnyLines | null | undefined, nw: AnyLines | null | undefined): DiffLine[] {
  const o = old as Dict | null | undefined, n = nw as Dict | null | undefined;
  if (truthy(o) && o!["v"] !== (n ?? {})["v"]) {
    const out: DiffLine[] = matchRows(normRows(old), normRows(nw)).map(([lab, a, b]) => [lab, a && a[2], b && b[2]]);
    if (truthy((n ?? {})["columns"])) out.push([`Companies: none > ${(n!["columns"] as string[]).join(", ")}`, null, null]);
    return out;
  }
  const out: DiffLine[] = [];
  for (const [lab, a, b] of matchRows(normRows(old), normRows(nw))) {
    if (a === null || b === null || !deepEq(a[2], b[2]) || a[3] !== b[3]) out.push([lab, a && a[2], b && b[2]]);
  }
  if (truthy(o) && (o!["basis"] ?? null) !== ((n as Dict)["basis"] ?? null)) {
    out.push([`Earlier year heading: ${truthy(o!["basis"]) ? o!["basis"] : "none"} > ${truthy((n as Dict)["basis"]) ? (n as Dict)["basis"] : "none"}`, null, null]);
  }
  const oc = colsOf(old), nc = colsOf(nw);
  if (!deepEq(oc, nc)) out.push([`Companies: ${oc.join(", ") || "none"} > ${nc.join(", ") || "none"}`, null, null]);
  const ov = new Map(oc.length ? v3ColumnViews(old as V3Lines).slice(0, -1) : []);
  const nv = new Map(nc.length ? v3ColumnViews(nw as V3Lines).slice(0, -1) : []);
  for (const c of [...new Set([...oc, ...nc])]) {
    for (const [lab, a, b] of matchRows(normRows(ov.get(c)), normRows(nv.get(c)))) {
      if ((a === null || !a[2].some((v) => v !== null)) && (b === null || !b[2].some((v) => v !== null))) continue;
      if (a === null || b === null || !deepEq(a[2], b[2])) out.push([`${lab} (${c})`, a && a[2], b && b[2]]);
    }
  }
  const ot = (o ?? {})["title"] ?? null, nt = (n ?? {})["title"] ?? null;
  if (ot !== nt) out.push([`Page title: ${truthy(ot) ? ot : "the unit's name"} > ${truthy(nt) ? nt : "the unit's name"}`, null, null]);
  const otl = ((o ?? {})["tile_labels"] || {}) as Record<string, string>, ntl = ((n ?? {})["tile_labels"] || {}) as Record<string, string>;
  if (!deepEq(otl, ntl)) {
    for (const k of V3_TILE_KEYS) {
      if ((otl[k] ?? null) !== (ntl[k] ?? null)) out.push([`Cover tile, ${STD_LABEL.get(k)}: ${otl[k] || "standard"} > ${ntl[k] || "standard"}`, null, null]);
    }
  }
  return out;
}

/** budget_line_ref (S 778): the line map's ref of a change line: a whole row's own label, else its label less a company's " (Name)". */
export function budgetLineRef(lab: string, old: AnyLines | null | undefined, nw: AnyLines | null | undefined): string {
  const rows = (d: AnyLines | null | undefined): V3Row[] => ((truthy(d) ? (d as unknown as Dict)["rows"] : null) as V3Row[] | null) || [];
  if ([old, nw].some((d) => rows(d).some((r) => lab === r.label))) return lab;
  for (const c of [...colsOf(old), ...colsOf(nw)]) {
    if (lab.endsWith(` (${c})`)) return Array.from(lab).slice(0, Array.from(lab).length - Array.from(c).length - 3).join("");
  }
  return lab;
}

/** thousandfold_slip (S 797): [label, new, old] of the first line that dropped about 1,000 times against the file, else null. */
export function thousandfoldSlip(old: AnyLines | null | undefined, nw: AnyLines | null | undefined): [string, string, string] | null {
  if (!truthy(old) || !truthy(nw)) return null;
  for (const [lab, a, b] of matchRows(normRows(old), normRows(nw))) {
    if (a === null || b === null) continue;
    for (const i of [0, 1] as const) {
      const ov = a[2][i], nv = b[2][i];
      if (ov !== null && nv !== null && nv !== 0 && Math.abs(ov) >= 1.0 && Math.abs(nv) * 500 < Math.abs(ov)) return [lab, kInput(nv), kInput(ov)];
    }
  }
  return null;
}

const pairWords = (x: Pair | null): string => (x ?? [null, null]).map(fmtK).join("/");
const lineWords = ([lab, a, b]: DiffLine): string => (a === null && b === null ? lab : `${lab} ${pairWords(a)} > ${pairWords(b)}`);
const cut480 = (label: string): string => {
  if (label.length <= 480) return label;   // Python len counts code points; the cut point is searched the same way below
  const cp = Array.from(label);
  if (cp.length <= 480) return label;
  const head = cp.slice(0, 440).join("");
  const at = head.lastIndexOf("; ");
  return (at < 0 ? cp.slice(0, -1).join("") : Array.from(label.slice(0, at)).join("")) + "; and more";
};

export const B_FIELDS = ["original_name", "size", "pages", "sha256", "rev_m", "pat_m", "figures_note"] as const;
export type BudgetSnapV3 = Record<string, unknown> & { figures: AnyLines | null };
/** budget_snapshot (S 500): the Budget row's fields and its parsed figures; null with no row. */
export function budgetSnapshot(row: Dict | null, refusal: Refusal): BudgetSnapV3 | null {
  if (!row) return null;
  const d: Dict = {};
  for (const f of B_FIELDS) d[f] = row[f] ?? null;
  d["figures"] = truthy(row["figures_json"]) ? budgetLinesParse(row["figures_json"] as string, false, refusal)[0] : null;
  return d as BudgetSnapV3;
}
/** The words of budget_version (S 516): {label, refs, auditParts}, or null when nothing changed. Pure. */
export function budgetVersionTexts(before: BudgetSnapV3 | null, after: BudgetSnapV3 | null, title: string | null = null): { label: string; refs: Ref[]; auditParts: string[] } | null {
  const b = (before ?? {}) as Dict, a = (after ?? {}) as Dict;
  const parts: string[] = [], refs: Ref[] = [];
  for (const f of B_FIELDS) {
    if (!same(b[f] ?? null, a[f] ?? null)) { parts.push(`Budget ${f.split("_").join(" ")} ${shortText(b[f] ?? null)} > ${shortText(a[f] ?? null)}`); refs.push({ kind: "budget", ref: f }); }
  }
  const bf = truthy(b["figures"]) ? b["figures"] as AnyLines : null, af = truthy(a["figures"]) ? a["figures"] as AnyLines : null;
  if (!deepEq(bf, af)) {
    if (af) {
      budgetDiff((b["figures"] ?? null) as AnyLines | null, af).forEach((d, i) => {
        parts.push((i === 0 ? "Figures (RM '000): " : "") + lineWords(d));
        refs.push({ kind: "budget_line", ref: budgetLineRef(d[0], (b["figures"] ?? null) as AnyLines | null, af) });
      });
      const bn = ((truthy(b["figures"]) ? (b["figures"] as unknown as Dict)["notes"] : null) || []) as string[], an = ((af as unknown as Dict)["notes"] || []) as string[];
      if (!deepEq(bn, an)) { parts.push(`Footnote notes changed (${bn.length} note(s) before, ${an.length} now)`); refs.push({ kind: "budget", ref: "notes" }); }
    } else { parts.push("one-page figures cleared"); refs.push({ kind: "budget", ref: "figures" }); }
  }
  if (!parts.length) return null;
  return { label: cut480([...(title ? [title] : []), ...parts].join("; ")), refs, auditParts: [...(title ? [title] : []), ...parts] };
}

export interface BudgetStoreV3 extends RecordStore {
  budgetRow(bg: string, company: string, fy: unknown): Dict | null;
  /** _book_plan (S 553): the plan a book belongs to (a co-signing member's page is in its plan unit's document). */
  bookPlan(bg: string, company: string, fy: unknown): Plan | null;
  storedTextRefusal(text: string): unknown;
}
/** budget_version (S 516): ONE version (kind "budget") for a Budget write against `before`; its number, or null when nothing changed. */
export function budgetVersion(store: BudgetStoreV3, me: Me, bg: string, company: string, fy: unknown, before: BudgetSnapV3 | null, source: string,
  o: { reason?: string | null; title?: string | null; signing?: boolean | null } = {}): number | null {
  const after = budgetSnapshot(store.budgetRow(bg, company, fy), (t) => store.storedTextRefusal(t));
  const t = budgetVersionTexts(before, after, o.title ?? null);
  if (t === null) return null;
  return recordVersion(store, unitPlan(store.bookPlan(bg, company, fy), bg, company, fy), me,
    { kind: "budget", label: t.label, refs: t.refs, reason: o.reason, source, before, after, auditParts: t.auditParts, signing: o.signing });
}

export interface BudgetSaveStoreV3 extends RecordStore {
  planAmendable(plan: Plan): boolean;
  planCompanyOf(bg: string, company: string, fy: unknown): string | null;
  budgetDocRow(bg: string, pc: string, fy: unknown): { id: number; figures_json: string | null } | null;
  writeBudgetFigures(id: number, lines: AnyLines): void;
  storedTextRefusal(text: string): unknown;
}
/** budget_save (S 813): the super admin's edit of a unit's one-page Budget after signing. Refuses with nothing written unless super, with a
 *  reason, in the signing, on the version in use, with a Budget on file that is NOT by company, as figures that parse and add up,
 *  that changed, and without a thousandfold slip. Returns [version, words]. */
export function budgetSave(store: BudgetSaveStoreV3, me: Me, plan: Plan, form: FormLike, reason: string): [number, string] {
  superOnly(me);
  const why = reasonOf(reason, (t) => store.storedTextRefusal(t));
  if (!store.inSigningOf(plan)) throw new Refuse("This plan is not in the signing: edit it on the plan page.");
  if (plan["status"] === "frozen" && !store.planAmendable(plan)) throw new Refuse("This is an older frozen version: it is read only. Edit the version in use.");
  const bg = plan.business_group, fy = plan.fy;
  const pc = store.planCompanyOf(bg, plan.company, fy) || plan.company;
  const row = store.budgetDocRow(bg, pc, fy);
  if (!row) throw new Refuse("This unit has no Budget on file to edit: upload its Budget first.");
  const refusal = (t: string): unknown => store.storedTextRefusal(t);
  const old = truthy(row.figures_json) ? budgetLinesParse(row.figures_json as string, false, refusal)[0] : null;
  const v3 = isV3(old);
  if (truthy(old) && truthy((old as unknown as Dict)["columns"])) throw new Refuse(BUDGET_BY_COMPANY_NO_EDIT);
  const [lines, whyNot] = budgetLinesParse(budgetRawFromForm(form, v3 ? old.notes : null, v3 ? old.title ?? null : null, v3 ? old.tile_labels ?? null : null), true, refusal);
  if (lines === null) throw new Refuse(whyNot ?? "");
  const diff = budgetDiff(old, lines);
  if (!diff.length) throw new Refuse("Nothing changed: the figures are the same as on file.");
  const slip = thousandfoldSlip(old, lines);
  if (slip) throw new Refuse(`${slip[0]} reads ${slip[1]} thousand against ${slip[2]} on file, about 1,000 times smaller. The figures are in RM '000: type 1,000 for RM 1 million.`);
  store.writeBudgetFigures(row.id, lines);
  const parts = diff.map(lineWords);
  const label = cut480(`Budget (RM '000): ${parts.join("; ")}`);
  const n = recordVersion(store, plan, me, { kind: "budget", label, refs: diff.map(([lab]) => ({ kind: "budget_line", ref: lab })), reason: why, source: "edit_page",
    before: old, after: lines, auditParts: parts.map((p, i) => (i === 0 ? `Budget ${p} (budget/earlier forecast, RM '000)` : p)) });
  return [n, `Budget saved as ${store.versionNamesOf(plan.business_group, plan.company, fy).label(n)}.`];
}

