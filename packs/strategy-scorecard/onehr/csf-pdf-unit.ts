// OneHR CSF port: a unit's signing document: the overview, the one-page Budget, the CSF pages (csf-pdf-plan.ts) and "What was agreed". Pure: data in, bytes out.
// Source: source_module_commit_pdf `overview_pdf`, `_cover_page`, `budget_page_pdf`, `budget_rows`, `yoy`, `yoy_v3`, `agreed_rows`, `_agreed_pdf`, `_open_gaps_flows`.
// Not here yet: a branch manager's own copy.
import { BRIDGE, bridgeItems, LINE_KEYS, type BudgetLines } from "./csf-budget-bridge";
import { figText } from "./csf-budget-v3-edit";
import { BUDGET_LEGEND_COLS, BUDGET_ROUNDING, tilesWithChange, v3Fig, v3RoundsOff } from "./csf-budget-v3-cover";
import { isV3, type AnyLines, type V3Lines } from "./csf-budget-v3";
import { activeSign, DOC_LABEL, DOCS, noGceoSlot, NOT_RECORDED, planBuStep, ROLE_LABEL, ROLES, ticksOf, unitPlan } from "./csf-signing";
import { bmCard, mytDay, signerTitle, type ReadStore, type ReadWorld } from "./csf-signing-read";
import { BODY_H, BODY_W, drawTable, fitScale, leadOf, MM, Pdf, rowsHeight, tableHeight, type Cell, type Pen, type Row, type Style, type TableSpec } from "./csf-pdf-base";
import { csfPages } from "./csf-pdf-plan";
import type { Stamp } from "./csf-pdf-stamp";
import { pyRound } from "./csf-py";
import type { PrintedCsf } from "./csf-plan-print";

export interface AgreedRow { key: string; uid?: number; role: string; who: string; what: string; words: string; when: string }
/** `picture`: the signature; `signed` without a picture says so in the box. */
export interface SignerBox { role: string; sub: string; signed: boolean; picture: Uint8Array | null; stamp?: Stamp; stamps?: Stamp[] }
export interface UnitDoc {
  fy: number; group: string; unit: string; budget: AnyLines | null;
  /** co-signing members with a Budget of their own, each on its own page after the unit's */
  members: Array<{ unit: string; budget: AnyLines }>;
  /** null: the unit has no plan */
  csfs: PrintedCsf[] | null;
  agreed: AgreedRow[]; boxes: SignerBox[]; openGaps: Array<{ where: string; text: string }>;
}

const NOT_YET = "Not yet", NO_GCEO = "No BG CEO seated", NO_BUDGET = "No budget submitted for this unit", UNIT = "RM '000";
export const mytStamp = (ts: string | null | undefined): string => {
  const day = mytDay(ts), m = /[ T](\d{1,2}):(\d{2})/.exec(String(ts ?? ""));
  return day && m ? `${day} ${String((+m[1] + 8) % 24).padStart(2, "0")}:${m[2]}` : day;
};

/** agreed_rows for a unit: each signer's stored sentences in signing order. `branchRows`: the branch managers' own rows, which a unit with branches must be given. */
export function agreedRows(s: ReadStore, rw: ReadWorld, bg: string, company: string, fy: number, nameOf: (uid: number) => string, branchRows: AgreedRow[] | null = null): AgreedRow[] {
  if (branchRows === null && bmCard(s, bg, company, fy, rw) !== null) throw new Error("This unit has branch managers: their rows are needed.");
  const rows = [...(branchRows ?? [])], plan = unitPlan(rw.w, company);
  for (const role of ROLES) {
    if (role === "bu" && (plan === null || !planBuStep(s, bg, rw.w, plan))) continue;
    const scope = role === "bu" ? company : "", sign = activeSign(rw.w, scope, role, { unit: company }), ticks = ticksOf(s, bg, rw.w, scope, role);
    if (role === "gceo" && noGceoSlot(s, bg, rw.w, company)) { rows.push({ key: role, role: ROLE_LABEL[role], who: "", what: "", words: NO_GCEO, when: "" }); continue; }
    const got: AgreedRow[] = [];
    const add = (uid: number, what: string, words: string | null, at: string | null | undefined): void => {
      got.push({ key: role, uid, role: signerTitle(s, role, uid), who: nameOf(uid), what, words: (words ?? "").trim() || NOT_RECORDED, when: mytStamp(at) });
    };
    for (const doc of DOCS) if (ticks[doc]) add(ticks[doc].userId, `Agreed ${DOC_LABEL[doc]}`, ticks[doc].agreedWording, ticks[doc].agreedAt);
    if (sign) add(sign.userId, "Signed", sign.signedWording, sign.signedAt);
    rows.push(...(got.length ? got : [{ key: role, role: signerTitle(s, role, role === "bu" ? s.holderOf(bg, company)?.id ?? null : null), who: "", what: "", words: NOT_YET, when: "" }]));
  }
  return rows;
}

// ---- the budget's rows ----
const signed1 = (c: number): string => (c === 0 ? "0.0%" : `${c > 0 ? "+" : "\u2212"}${Math.abs(c).toFixed(1)}%`);
/** yoy: a dash with no figure either year; n.m. over 100%, on a base under RM 100,000 or when the sign flips. */
export function yoy(b: number | null, p: number | null): string {
  if (b === null || p === null) return "–";
  if (Math.abs(p) < 0.1 || (b !== 0 && b > 0 !== p > 0)) return "n.m.";
  const c = pyRound((b - p) / Math.abs(p) * 100, 1) + 0;
  return Math.abs(c) > 100 ? "n.m." : signed1(c);
}
/** yoy_v3: nil is no figure; a cost by its own growth. */
export const yoyV3 = (b: number | null, p: number | null, cost: boolean): string => (!b || !p ? "–" : cost && b < 0 && p < 0 ? yoy(-b, -p) : yoy(b, p));

const V1_LABELS: Record<string, string> = { gp: "Gross profit (GP)", opex: "Operating expenses (OPEX)", pbt: "Profit before tax (PBT)", pat: "Profit after tax (PAT)" };
export interface BudgetRow { label: string; budget: string; prior: string; change: string; role: string; key: string }
export function budgetRows(lines: AnyLines): BudgetRow[] {
  if (isV3(lines)) return lines.rows.map((r) => {
    const [b, p] = r.values;
    return { label: r.label, budget: v3Fig(b), prior: v3Fig(p), change: yoyV3(b, p, r.kind !== "total"), role: r.kind === "item" ? "item" : "sub", key: r.key ?? "" };
  });
  const old = lines as BudgetLines, staff = BRIDGE.find(([k]) => k === "staff_cost")?.[1];
  const items = old.v === 2 ? bridgeItems(old).map(([, label, role, v]) => ({ label, role, v }))
    : [...LINE_KEYS.filter(([k]) => k in old.lines).map(([k, l]) => ({ label: V1_LABELS[k] ?? l, role: "plain", v: old.lines[k] })), ...(old.extra ?? []).map((e) => ({ label: e.label, role: "plain", v: e.values }))];
  return items.filter(({ v }) => v[0] !== null || v[1] !== null).map(({ label, role, v: [b, p] }) => {
    const sign = role === "less" || (role === "memo" && label === staff) ? -1 : 1, show = (x: number | null): string => figText(x === null ? null : sign * x);
    return { label, budget: show(b), prior: show(p), change: yoy(b, p), role, key: "" };
  });
}

// ---- drawing ----
const navy = (size: number, lead?: number): Style => ({ size, lead, bold: true, ink: "navy" });
const full = (w: number, ink: "navy" | "line", x1 = BODY_W) => ({ x0: 0, x1, w, ink });
const headRow = (names: string[], size: number, right = false): Row => ({ pad: 3, below: full(1.5, "navy"), cells: names.map((text, i) => ({ text, st: navy(size, size * 1.22), right: right && i > 0 })) });

const SLOT_H = 58 * MM, SLOT_GAP = 7 * MM, SIG_X = 38 * MM;
/** The signer boxes: the signature, a line, the role, then "name · date" (shrunk, then on two lines). The left of each box is kept for its stamp. */
async function drawBoxes(pen: Pen, top: number, boxes: SignerBox[]): Promise<void> {
  const pdf = pen.pdf, n = boxes.length, w = n > 3 ? (BODY_W - SLOT_GAP * (n - 1)) / n : 85 * MM, y = (mm: number): number => top + SLOT_H - mm * MM;
  for (const [i, b] of boxes.entries()) {
    const x = i * (w + SLOT_GAP), img = await pdf.picture(b.picture);
    if (img) pen.image(img, x + SIG_X, y(49), w - SIG_X - 2 * MM, 30 * MM);
    else if (b.signed) {
      const none = "(signature image not available)", st: Style = { size: 8.5, italic: true, ink: "amber" };
      while (st.size > 4 && none.split(" ").some((t) => pdf.width(t, st) > w - SIG_X)) st.size -= 0.25;
      pdf.wrap(none, st, w - SIG_X).forEach((l, k) => pen.text(l, x + SIG_X, y(31) + k * leadOf(st), st));
    }
    if (b.stamp) await pen.stamp(x + 18.5 * MM, y(35), 16.5 * MM, b.stamp);
    if (b.stamps?.length) {
      // every signature the group needs keeps a place, in as many rows as give the largest stamp
      const n = b.stamps.length, high = 37 * MM, fit = (rows: number) => Math.min(w / Math.ceil(n / rows), high / rows);
      const rows = [2, 3, 4].reduce((best, r) => (fit(r) > fit(best) ? r : best), 1), each = fit(rows), across = Math.ceil(n / rows);
      for (const [k, st] of b.stamps.entries()) await pen.stamp(x + (k % across + 0.5) * each, y(55) + (Math.floor(k / across) + 0.5) * each, Math.min(16.5 * MM, each / 2 - 0.6 * MM), st);
    }
    pen.rule(x, x + w, y(17), 0.5, "ink");
    pen.text(pdf.clip(b.role, navy(10.5), w), x, y(11.5), navy(10.5));
    const st: Style = { size: 9, ink: "muted" };
    while (st.size > 7 && pdf.width(b.sub, st) > w) st.size -= 0.25;
    if (pdf.width(b.sub, st) <= w) { pen.text(b.sub, x, y(6.5), st); continue; }
    const cut = b.sub.lastIndexOf(" · "), two = cut > 0 ? [b.sub.slice(0, cut), b.sub.slice(cut + 3)] : pdf.wrap(b.sub, { ...st, size: 8 }, w).slice(0, 2);
    two.forEach((t, k) => { const z: Style = { size: 8, ink: "muted" }; while (z.size > 5 && pdf.width(t, z) > w) z.size -= 0.25; pen.text(pdf.clip(t, z, w), x, y(k ? 3.6 : 7.8), z); });
  }
}

const titleLines = (pdf: Pdf, title: string, sub: string, size: number, subSize: number, width: number): Array<[string, Style]> =>
  ([[title, navy(size, size * 1.12)], [sub, { size: subSize, lead: subSize * 1.2, bold: true }]] as Array<[string, Style]>).filter(([t]) => t).flatMap(([t, st]) => pdf.wrap(t, st, width).map((l): [string, Style] => [l, st]));
/** Title lines at the top of a page; returns the y under them. */
function drawTitle(pen: Pen, title: string, sub: string, size: number, subSize: number, width: number): number {
  let y = 0;
  for (const [l, st] of titleLines(pen.pdf, title, sub, size, subSize, width)) { pen.text(l, 0, y + st.size * 0.95, st); y += leadOf(st); }
  return y + 2 * MM;
}
const onePage = (): never => { throw new Error("A page that must stay whole did not fit."); };

/** A first page that stays whole: title, the facts of a unit's divider, the Budget tiles, one CSF table, and the signature boxes at its foot. */
export interface Cover {
  head: string; right: string; title: string; fy: number; budget: AnyLines | null; change: boolean;
  facts?: Array<[string, string]>; section: string; table(w: number): TableSpec | null; boxes: SignerBox[];
}
export async function coverPage(pdf: Pdf, c: Cover): Promise<void> {
  const tiles = tilesWithChange(c.budget, c.fy), room = BODY_H - SLOT_H - MM;
  const cols = (texts: string[], st: Style): Cell[] => texts.map((text) => ({ text, st }));
  const small: Style = { size: 8, lead: 10, bold: true, ink: "muted" };
  const facts = (w: number): TableSpec | null => {
    if (!c.facts?.length) return null;
    const n = Math.max(4, c.facts.length), row = (texts: string[], st: Style) => cols([...texts, ...Array<string>(n - texts.length).fill("")], st);
    return { widths: Array<number>(n).fill(w / n), side: 6, head: { pad: 2, above: full(0.5, "line", w), cells: row(c.facts.map(([l]) => l.toUpperCase()), small) },
      rows: [{ pad: 2, below: full(0.5, "line", w), cells: row(c.facts.map(([, v]) => v), { size: 11, lead: 13.5 }) }] };
  };
  const tile = (w: number): TableSpec | null => !tiles.length ? null : { widths: tiles.map(() => w / tiles.length), side: 0, head: { pad: 2, above: full(0.5, "line", w), cells: cols(tiles.map((t) => t.label.toUpperCase()), small) },
    rows: [{ pad: 1, below: c.change ? undefined : full(0.5, "line", w), cells: cols(tiles.map((t) => t.value), navy(17, 20)) },
      ...(c.change ? [{ pad: 2, below: full(0.5, "line", w), cells: cols(tiles.map((t) => t.delta ?? ""), { size: 8, lead: 10, ink: "muted" as const }) }] : [])] };
  const height = (s: number): number => {
    const w = BODY_W / s, f = facts(w), t = tile(w), table = c.table(w), title = titleLines(pdf, c.title, "", 20, 12, w).reduce((a, [, st]) => a + leadOf(st), 2 * MM);
    return title + (f ? tableHeight(pdf, f) + 2.5 * MM : 0) + 15 + (t ? tableHeight(pdf, t) : 0) + 3.5 * MM + (table ? 15 + tableHeight(pdf, table) : 0);
  };
  const s = fitScale(room, height), w = BODY_W / s, pen = pdf.page(c.head, c.right), body = pen.scaled(s), f = facts(w), t = tile(w), table = c.table(w);
  let y = drawTitle(body, c.title, "", 20, 12, w);
  if (f) y = drawTable(body, y, f, onePage).y + 2.5 * MM;
  body.text(`FY${c.fy} Budget Key Highlights (${UNIT})`, 0, y + 10, navy(10.5)); y += 15;
  if (t) y = drawTable(body, y, t, onePage).y;
  y += 3.5 * MM;
  if (table) { body.text(c.section, 0, y + 10, navy(10.5)); drawTable(body, y + 15, table, onePage); }
  await drawBoxes(pen, BODY_H - SLOT_H, c.boxes);
}
/** One unit's CSFs, one a row. */
export function csfTable(csfs: PrintedCsf[], w: number): TableSpec | null {
  const cols = (texts: string[]): Cell[] => texts.map((text) => ({ text, st: { size: 10, lead: 12.5 } }));
  return !csfs.length ? null : { widths: [20, 189, 30, 30].map((x) => (x / 269) * w), side: 6, head: { ...headRow(["CSF", "Name", "Weight", "KPIs"], 8.5), pad: 1.6, below: full(1.5, "navy", w) },
    rows: csfs.map((f) => ({ pad: 1.6, below: full(0.5, "line", w), cells: cols([f.number, f.name, f.weight, String(f.kpis)]) })) };
}

const V3_FIT = [[10.5, 3], [9.6, 1.6], [9, 1.6], [8.5, 1.2], [8, 1]] as const;
const COLS = [125, 50, 50, 50].map((x) => (x / 275) * BODY_W);
/** _budget_cols_story: a budget by company: a pair of columns each, then the shaded Total. One page, set smaller until it fits. */
function budgetByCompany(from: Pen, top: number, v3: V3Lines, columns: string[], fy: number): void {
  const pdf = from.pdf, names = [...columns, "Total"], nn = 2 * names.length, share = Math.min(25, 205 / nn) / 275;
  const fst: Style = { size: 6.8, italic: true, ink: "muted" }, foot = [...(v3.notes ?? []), BUDGET_LEGEND_COLS, ...(v3RoundsOff(v3) ? [BUDGET_ROUNDING] : [])].join(" ");
  const lay = ([size, pad]: readonly [number, number], width: number) => {
    const w = share * width, x0 = width - w * nn, figs = { x0, x1: width, w: 0.6, ink: "navy" as const };
    const rows = v3.rows.map((r) => ({ label: r.label, sub: r.kind !== "item", figs: [...(r.by ?? []), r.values].flatMap(([b, p]) => [v3Fig(b), v3Fig(p)]) }));
    // one figure size for the page: the widest figure stays on one line
    const widest = (s: number): number => Math.max(0, ...rows.flatMap((r) => r.figs.map((t) => pdf.width(t, navy(s)))));
    let fig = Math.min(size, 9);
    while (fig > 6.5 && widest(fig) > w - 9) fig -= 0.25;
    const headSt = navy(Math.min(size, 8)), nameSt = navy(Math.min(size, 8.5)), band = names.map((n) => pdf.wrap(n, nameSt, 2 * w - 9));
    const cell = (text: string, st: Style): Cell => ({ text, st, right: true, padR: 3 });
    const table: TableSpec = { widths: [x0, ...Array<number>(nn).fill(w)], side: 6,
      head: { pad, below: full(1.5, "navy", width), cells: [{ text: UNIT, st: headSt }, ...names.flatMap(() => [cell(`FY${fy} Budget`, headSt), cell(v3.basis || `FY${fy - 1} Forecast`, headSt)])] },
      rows: rows.map((r, i): Row => ({ pad, above: r.sub && i > 0 ? figs : undefined, below: i === rows.length - 1 ? figs : undefined,
        cells: [{ text: r.label, st: r.sub ? navy(size) : { size }, indent: r.sub ? 0 : 7 * MM }, ...r.figs.map((t) => cell(t, r.sub ? navy(fig) : { size: fig }))] })) };
    const notes = pdf.wrap(foot, fst, width), bandH = 2 * pad + Math.max(...band.map((b) => b.length)) * leadOf(nameSt), tableH = tableHeight(pdf, table);
    return { w, x0, figs, band, nameSt, pad, table, bandH, tableH, notes, height: bandH + tableH + 3 * MM + 2 + notes.length * leadOf(fst) };
  };
  const room = BODY_H - top, last = V3_FIT[V3_FIT.length - 1], size = V3_FIT.find((f) => lay(f, BODY_W).height <= room) ?? last;
  const s = fitScale(room, (k) => lay(size, BODY_W / k).height), t = lay(size, BODY_W / s), pen = from.scaled(s);
  let y = top / s;
  pen.box(t.x0 + (nn - 2) * t.w, y, 2 * t.w, t.bandH + t.tableH, "shade");
  t.band.forEach((lines, j) => {
    const x = t.x0 + 2 * j * t.w;
    lines.forEach((n, i) => pen.text(n, x + t.w - pdf.width(n, t.nameSt) / 2, y + t.pad + i * leadOf(t.nameSt) + t.nameSt.size * 0.95, t.nameSt));
    pen.rule(x + 6, x + 2 * t.w - 3, y + t.bandH, 0.6, "navy");
  });
  y = drawTable(pen, y + t.bandH, t.table, onePage).y;
  pen.rule(t.figs.x0, t.figs.x1, y + 1.6, 0.6, "navy");
  y += 3 * MM + 2;
  for (const n of t.notes) { pen.text(n, 0, y + fst.size * 0.95, fst); y += leadOf(fst); }
}
/** `asGroup`: a one-unit group's page is headed by the group's name, whatever the figures file calls itself. */
export function budgetPage(pdf: Pdf, d: Pick<UnitDoc, "fy" | "group" | "unit" | "budget">, asGroup = false): void {
  const l = d.budget, v3 = l && isV3(l) ? l : null, name = (!asGroup && v3?.title) || d.unit;
  const next = (): Pen => pdf.page(`${d.group} · FY${d.fy} Budget and CSF Plan`, name);
  let pen = next(), y = drawTitle(pen, "Budget", `FY${d.fy} ${name}`, 26, 19, BODY_W) + 3 * MM;
  if (!l) { pen.text(NO_BUDGET, 0, y + 12, { size: 12, ink: "muted" }); return; }
  if (v3?.columns?.length) { budgetByCompany(pen, y, v3, v3.columns, d.fy); return; }
  const figs = { x0: COLS[0], x1: COLS[0] + COLS[1] + COLS[2], w: 0.6, ink: "navy" as const };
  const spec = ([size, pad]: readonly [number, number]): TableSpec => {
    const rows = budgetRows(l).map((r, i): Row => {
      const sub = r.role === "sub" || r.role === "top", memo = r.role === "memo";
      const st: Style = sub ? navy(size, size * 1.22) : memo ? { size: 9.5, italic: true, ink: "muted" } : { size };
      const indent = sub || r.role === "plain" ? 0 : (memo ? 13 : 7) * MM;
      return { pad, above: r.role === "sub" && (i > 0 || !v3) ? (v3 ? figs : full(0.6, "navy")) : undefined, below: r.key === "pat" ? figs : r.role === "plain" ? full(0.5, "line") : undefined,
        cells: [{ text: r.label, st, indent }, ...[r.budget, r.prior, r.change].map((text) => ({ text, st, right: true }))] };
    });
    if (l.v === 2 && rows.length) rows[rows.length - 1].below = full(1.5, "navy");
    return { widths: COLS, side: 6, rows, head: headRow([UNIT, `FY${d.fy} Budget`, v3?.basis || `FY${d.fy - 1} Forecast`, "YoY change"], 8.5, true) };
  };
  const foot = v3 ? [...(v3.notes ?? []), "– no line or nil. YoY n.m.: over ±100%, base under RM 100k or sign change.", ...(v3RoundsOff(v3) ? [BUDGET_ROUNDING] : [])].join(" ")
    : l.v === 2 ? "Costs in brackets. Staff cost is part of operating expenses, shown for information. YoY change: n.m. not meaningful (over ±100%, a base under RM 100,000, or a change of sign)."
      : "Lines as filed in the earlier figures file, which does not show how each total is reached.";
  const fst: Style = v3 ? { size: 6.8, italic: true, ink: "muted" } : { size: 8.5, lead: 10.5, ink: "muted" }, notes = pdf.wrap(foot, fst, BODY_W), after = 3 * MM + 2 + notes.length * leadOf(fst);
  const t = V3_FIT.slice(0, v3 ? undefined : 1).map(spec), start = y;
  const at = drawTable(pen, y, t.find((x) => start + tableHeight(pdf, x) + after <= BODY_H) ?? t[t.length - 1], next);
  pen = at.pen; y = at.y;
  if (v3?.rows[v3.rows.length - 1]?.key === "pat") pen.rule(figs.x0, figs.x1, y + 1.6, 0.6, "navy");
  if (y + after > BODY_H) { pen = next(); y = 0; }
  y += 3 * MM + 2;
  for (const n of notes) { pen.text(n, 0, y + fst.size * 0.95, fst); y += leadOf(fst); }
}

const AGREED_SIZES = [[9, 11, 2.5], [8.5, 10.2, 2], [8, 9.6, 1.6], [7.6, 9, 1.2]] as const;
export async function agreedPage(pdf: Pdf, d: Pick<UnitDoc, "fy" | "group" | "unit" | "agreed" | "boxes"> & { openGaps: Array<{ unit?: string; where: string; text: string }> }): Promise<void> {
  const next = (): Pen => pdf.page(`${d.group} · FY${d.fy} What was agreed`, d.unit);
  const same = (a: AgreedRow | undefined, b: AgreedRow): boolean => a !== undefined && a.key === b.key && a.uid === b.uid;
  const spec = ([size, lead, pad]: readonly [number, number, number], w: number): TableSpec => ({
    widths: [82, 30, 123, 34].map((x) => (x / 269) * w), side: 5, head: { ...headRow(["Signer", "Step", "What was agreed, as it was shown", "When (MYT)"], 8), pad, below: full(1.5, "navy", w) },
    rows: d.agreed.map((r, i): Row => {
      const st: Style = { size, lead }, none = [NOT_RECORDED, NOT_YET, NO_GCEO].includes(r.words), first = !same(d.agreed[i - 1], r), after = d.agreed[i + 1];
      return { pad, below: after && same(after, r) ? undefined : full(0.75, "line", w),
        cells: [first ? { text: r.role, st: navy(size, lead), then: { text: r.who, st } } : { text: "", st }, { text: r.what, st }, { text: r.words, st: none ? { ...st, ink: "muted" } : st }, { text: r.when, st }] };
    }),
  });
  let pen = next();
  const y0 = drawTitle(pen, "What was agreed", `FY${d.fy} ${d.unit}`, 20, 12, BODY_W) + 2 * MM, room = BODY_H - y0 - SLOT_H - 5 * MM;
  const size = AGREED_SIZES.find((z) => tableHeight(pdf, spec(z, BODY_W)) <= room) ?? AGREED_SIZES[AGREED_SIZES.length - 1];
  const s = fitScale(room, (k) => tableHeight(pdf, spec(size, BODY_W / k)));
  let y = drawTable(pen.scaled(s), y0 / s, spec(size, BODY_W / s), onePage).y * s + 5 * MM;
  await drawBoxes(pen, y, d.boxes);
  y += SLOT_H;
  const n = d.openGaps.length;
  if (!n) return;
  const byUnit = d.openGaps.some((g) => g.unit !== undefined), b: Style = { size: 9.5, lead: 12 };
  const gaps: TableSpec = { widths: (byUnit ? [60, 60, 149] : [70, 199]).map((x) => (x / 269) * BODY_W), side: 5, head: { ...headRow([...(byUnit ? ["Unit"] : []), "Where", "What is open"], 8.5), pad: 4 },
    rows: d.openGaps.map((g) => ({ pad: 4, below: full(0.5, "line"), cells: [...(byUnit ? [g.unit ?? ""] : []), g.where, g.text].map((text) => ({ text, st: b })) })) };
  if (y + 7 * MM + 38 + rowsHeight(pdf, gaps, [gaps.head, ...gaps.rows]) > BODY_H) { pen = next(); y = 0; } else y += 7 * MM;
  pen.text("Open when frozen", 0, y + 13, navy(13));
  pen.text(`Frozen with ${n} item${n === 1 ? "" : "s"} still open. ${n === 1 ? "It is" : "They are"} filled with a versioned edit; every signature stands.`, 0, y + 28, { ...b, ink: "muted" });
  drawTable(pen, y + 38, gaps, next);
}

/** One unit's whole document, in signing order, numbered through. */
export async function unitPagesPdf(d: UnitDoc): Promise<Uint8Array> {
  const pdf = await Pdf.open(`FY${d.fy} Budget and CSF Plan - ${d.unit}`, d);
  await coverPage(pdf, { head: `${d.group} · FY${d.fy} Budget and CSF Plan`, right: d.unit, title: d.unit, fy: d.fy, budget: d.budget, change: true,
    section: `FY${d.fy} CSF Plan`, table: (w) => csfTable(d.csfs ?? [], w), boxes: d.boxes });
  for (const b of [d, ...d.members]) budgetPage(pdf, { ...d, unit: b.unit, budget: b.budget });
  csfPages(pdf, d.csfs, () => pdf.page(`${d.group} · FY${d.fy} CSF Plan`, d.unit));
  await agreedPage(pdf, d);
  return pdf.bytes();
}
