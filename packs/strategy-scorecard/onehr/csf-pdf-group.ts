// The signed copy of the group: the overview with every unit's CSFs, then each unit's own pages, then "What was agreed".
// A group with one unit has no divider page: its overview carries that unit's CSFs and signature boxes.
import { isV3, type AnyLines } from "./csf-budget-v3";
import { BODY_H, BODY_W, fitScale, MM, Pdf, type Cell, type Row, type Style, type TableSpec } from "./csf-pdf-base";
import { csfPages } from "./csf-pdf-plan";
import { agreedPage, budgetPage, coverPage, csfTable, type AgreedRow, type SignerBox } from "./csf-pdf-unit";
import type { PrintedCsf } from "./csf-plan-print";

export interface GroupUnit {
  unit: string; short: string; budget: AnyLines | null; members: Array<{ unit: string; budget: AnyLines | null }>; csfs: PrintedCsf[] | null;
  /** The divider's: who signs for the unit, and its boxes. */
  seats: Array<[string, string]>; boxes: SignerBox[];
}
export interface GroupDoc {
  fy: number; group: string;
  /** The group's own figures; a one-unit group with none reads its unit's. Never a sum. */
  budget: AnyLines | null;
  units: GroupUnit[]; agreed: AgreedRow[]; boxes: SignerBox[]; openGaps: Array<{ unit: string; where: string; text: string }>;
}

export interface MatrixCell { weight: string; kpis: number; by: Array<[string, number]>; own: string }
export interface MatrixTable { heads: Array<{ name: string; group: boolean }>; rows: Array<{ units: GroupUnit[]; cells: MatrixCell[]; sub: string }>; ownAll: boolean }

const norm = (t: string): string => t.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
/** _same_csf: the same name, the same CSF in other words, or another one. */
function sameCsf(a: string, b: string): "same" | "own" | null {
  const x = norm(a), y = norm(b);
  if (x === y) return "same";
  return x && y && (x.startsWith(y.slice(0, 12)) || y.startsWith(x.slice(0, 12))) ? "own" : null;
}
/** The count most units have, the first of them on a tie. */
const mode = (by: Array<[string, number]>): number => {
  const all = by.map(([, n]) => n), of = (n: number) => all.filter((x) => x === n).length;
  return all.reduce((best, n) => (of(n) > of(best) ? n : best), all[0] ?? 0);
};

/** cover_matrix: units with as many CSFs share a table; units whose names and weights all agree share one row. */
export function coverMatrix(units: GroupUnit[]): MatrixTable[] {
  const shapes: GroupUnit[][] = [], count = (u: GroupUnit) => u.csfs?.length ?? 0;
  for (const u of units) {
    const shape = shapes.find((s) => count(s[0]) === count(u));
    if (shape) shape.push(u); else shapes.push([u]);
  }
  return shapes.map((shape): MatrixTable => {
    if (!count(shape[0])) return { heads: [], rows: shape.map((u) => ({ units: [u], cells: [], sub: "No CSF Plan yet" })), ownAll: false };
    const names = new Map<string, GroupUnit[]>();
    for (const u of shape) { const k = (u.csfs ?? []).map((c) => norm(c.name)).join("|"); names.set(k, [...(names.get(k) ?? []), u]); }
    const best = [...names.values()].reduce((a, b) => (b.length > a.length ? b : a)), ownAll = best.length < 2 && shape.length > 1, ref = best[0].csfs ?? [];
    const heads = ref.map((c) => ({ name: ownAll && !c.groupFoot ? `CSF ${c.number}` : `CSF ${c.number} · ${c.name}`, group: Boolean(c.groupFoot) }));
    const rows = new Map<string, MatrixTable["rows"][number]>();
    for (const u of shape) {
      let other = false;
      const cells = (u.csfs ?? []).map((c, i): MatrixCell => {
        const k = ownAll && !c.groupFoot ? "same" : sameCsf(c.name, ref[i].name);
        if (k === null) other = true;
        return { weight: c.weight, kpis: c.kpis, by: [[u.short, c.kpis]], own: k !== "same" || (ownAll && !c.groupFoot) ? c.name : "" };
      });
      const key = cells.map((x) => `${x.weight}:${norm(x.own)}`).join("|"), row = rows.get(key);
      if (!row) { rows.set(key, { units: [u], cells, sub: other ? "Own CSFs" : "" }); continue; }
      row.units.push(u);
      row.cells.forEach((x, i) => { x.by = [...x.by, ...cells[i].by]; x.kpis = mode(x.by); });
    }
    return { heads, rows: [...rows.values()], ownAll };
  });
}

const kpiWords = (x: MatrixCell, many: boolean): string =>
  `${x.kpis} ${x.kpis === 1 ? "KPI" : "KPIs"}${many ? " each" : ""}${many ? x.by.filter(([, n]) => n !== x.kpis).map(([u, n]) => ` · ${u} ${n}`).join("") : ""}`;

/** The matrix as one table: each shape under its own head row. */
function matrixTable(tables: MatrixTable[], w: number): TableSpec | null {
  if (!tables.length) return null;
  const columns = Math.max(1, ...tables.map((t) => t.heads.length)), first = (tables.every((t) => t.ownAll) ? 38 : 76) * MM;
  const weights = Array.from({ length: columns }, (_, i) => (tables[0].heads[i]?.group ? 1.4 : 1)), total = weights.reduce((a, b) => a + b, 0);
  const widths = [first, ...weights.map((x) => ((w - first) * x) / total)];
  const line = (width: number, ink: "navy" | "line") => ({ x0: 0, x1: w, w: width, ink });
  const head = (t: MatrixTable): Row => ({ pad: 1.6, below: line(1.5, "navy"), cells: Array.from({ length: columns + 1 }, (_, i): Cell => {
    const h = i ? t.heads[i - 1] : undefined;
    return { text: i === 0 ? "Business unit" : h?.name ?? "", st: { size: 8.5, lead: 10.5, bold: true, ink: "navy" }, ...(h?.group ? { then: { text: "Group standard", st: { size: 7, ink: "muted" } as Style } } : {}) };
  }) });
  const rows: Row[] = [];
  for (const [at, t] of tables.entries()) {
    if (at) rows.push(head(t));
    for (const r of t.rows) {
      const unit: Cell = { text: r.units.map((u) => u.short).join(" · "), st: { size: 10, lead: 12.5, bold: true, ink: "navy" },
        then: { text: [r.units.map((u) => u.unit).join(" · "), r.sub].filter(Boolean).join(" · "), st: { size: 8, lead: 10, ink: "muted" } } };
      const cells = Array.from({ length: columns }, (_, i): Cell => {
        const x = r.cells[i];
        if (!x) return { text: "", st: { size: 9 } };
        const figures = `${x.weight}  ${kpiWords(x, r.units.length > 1)}`;
        return x.own ? { text: x.own, st: { size: 8, lead: 10, italic: true }, then: { text: figures, st: { size: 9, lead: 11, bold: true } } } : { text: figures, st: { size: 10, lead: 12.5, bold: true } };
      });
      rows.push({ pad: 1.6, below: line(0.75, "line"), cells: [unit, ...cells] });
    }
  }
  return { widths, side: 6, head: head(tables[0]), rows };
}

export async function groupPagesPdf(d: GroupDoc): Promise<Uint8Array> {
  const title = `FY${d.fy} Group Budget and CSF Plan`;
  const pdf = await Pdf.open(`${title} - ${d.group}`, d), lone = d.units.length === 1 ? d.units[0] : null, matrix = lone ? [] : coverMatrix(d.units);
  const head = `${d.group} · FY${d.fy} Budget and CSF Plan`;
  pdf.footLabel = (h) => (h === `${d.group} · FY${d.fy} CSF Plan` ? `FY${d.fy} CSF Plan` : title);
  await coverPage(pdf, { head, right: "", title: d.group, fy: d.fy, budget: d.budget, change: true, section: `FY${d.fy} CSF Plan`,
    table: (w) => (lone ? csfTable(lone.csfs ?? [], w) : matrixTable(matrix, w)), boxes: d.boxes });
  for (const u of d.units) {
    const plan = (to: Pdf) => csfPages(to, u.csfs, () => to.page(`${d.group} · FY${d.fy} CSF Plan`, lone ? d.group : u.unit));
    if (!lone) {
      const count = await Pdf.open("pages", u);
      plan(count);
      await coverPage(pdf, { head, right: u.unit, title: u.unit, fy: d.fy, budget: u.budget, change: false, facts: [...u.seats, ["Pages", String(count.doc.getPageCount())]],
        section: `FY${d.fy} CSF Plan`, table: (w) => csfTable(u.csfs ?? [], w), boxes: u.boxes });
    }
    // a one-unit group's budget page is the group's: the group's own figures where it has them
    const own = lone ? d.budget : u.budget;
    budgetPage(pdf, { fy: d.fy, group: d.group, unit: lone ? d.group : u.unit, budget: own }, Boolean(lone) && own !== null && isV3(own));
    for (const m of u.members) budgetPage(pdf, { fy: d.fy, group: d.group, unit: m.unit, budget: m.budget });
    plan(pdf);
  }
  await agreedPage(pdf, { fy: d.fy, group: d.group, unit: d.group, agreed: d.agreed, boxes: d.boxes, openGaps: d.openGaps });
  return pdf.bytes();
}
