// OneHR CSF port: the CSF pages of the signing document: one CSF to a page while it fits, its KPIs with their action plans in one table. Pure drawing.
// Source: source_module_print `_csf_flowables`, `fit_csf_raw`, `_pack`, `gate_foot`, `_bar_right`, `_bar_two`.
import { BODY_H, BODY_W, drawTable, leadOf, MM, tableHeight, type Cell, type Part, type Pdf, type Pen, type Row, type Style, type TableSpec } from "./csf-pdf-base";
import { DASH, type PrintedBlock, type PrintedCsf } from "./csf-plan-print";
import { pyRound } from "./csf-py";

const WIDTHS = [8.5, 27, 6, 7.5, 6.5, 8, 6.5, 6.5, 12, 11.5].map((x) => (x / 100) * BODY_W);
const HEAD = ["No.", "KPI and its action plans", "Weight", "Unit", "Better", "Threshold", "Target", "Stretch", "Owner", "When"];
const NUMBERS = [2, 5, 6, 7], SIDE = 4;
/** The steps tried in turn: scale of the type, then how close the rows sit (0 full, 1 closer, 2 closest). */
const STEPS = [[1, 0], [1, 1], [0.95, 1], [0.9, 1], [0.85, 1], [0.8, 1], [0.8, 2]] as const;
type Step = readonly [number, number];
const ROOM = BODY_H - 4;
const at = (size: number, s: number, floor: number): number => Math.max(floor, pyRound(size * s, 2));
const GATE_FOOT = "Gate: scores 0 or 100 each month against the year-to-date plan; with a stretch, up to 120 at the stretch.";
const NO_KPI = "Not linked to a KPI";

/** The heading bar: the CSF's name on the left, weight and owner on the right; two owners take the room the name leaves, then smaller type, then wrap. */
function bar(pdf: Pdf, c: PrintedCsf, n: number, s: number) {
  const left: Style = { size: at(15, s, 11), lead: at(15, s, 11) * 1.2, bold: true, ink: "white" }, title = n === 0 ? `CSF ${c.number} · ${c.name}` : `CSF ${c.number} (continued)`;
  const right = n === 0 ? `Weight ${c.weight} · ${c.owners.length === 2 ? "Owners" : "Owner"}: ${c.owners.join(" and ") || DASH}` : "";
  let size = at(11, s, 9), rightW = 99 * MM;
  if (n === 0 && c.owners.length === 2) {
    const room = BODY_W - pdf.width(title, left) - 16 - 14, need = (): number => pdf.width(right, { size, bold: true }) + 17;
    while (need() > room && size - 0.5 >= 8) size -= 0.5;
    rightW = Math.min(room >= rightW ? Math.max(rightW, need()) : need(), BODY_W * 0.75);
  }
  const rst: Style = { size, lead: size * 1.23, bold: true, ink: "white" };
  const a = pdf.wrap(title, left, BODY_W - rightW - 16), b = right ? pdf.wrap(right, rst, rightW - 16) : [], height = 12 * s + Math.max(a.length * leadOf(left), b.length * leadOf(rst));
  const draw = (pen: Pen): void => {
    pen.box(0, 0, BODY_W, height, "navy");
    a.forEach((t, i) => pen.text(t, 8, (height - a.length * leadOf(left)) / 2 + i * leadOf(left) + left.size * 0.95, left));
    b.forEach((t, i) => pen.text(t, BODY_W - 8 - pdf.width(t, rst), (height - b.length * leadOf(rst)) / 2 + i * leadOf(rst) + size * 0.95, rst));
  };
  return { height, draw };
}

function table(pdf: Pdf, blocks: PrintedBlock[], [s, compact]: Step): TableSpec {
  const size = at(10, s, 8), sub = at(9, s, 7.5), lead = size * (compact === 2 ? 1.12 : 1.22), subLead = sub * (compact === 2 ? 1.12 : 1.2), pad = compact === 2 ? 1.5 : Math.max(1.5, (compact ? 2 : 3) * s);
  const body: Style = { size, lead }, strong: Style = { ...body, bold: true, ink: "navy" }, padR = 9 * s, indent = 14 * s - SIDE;
  const below = { x0: 0, x1: BODY_W, w: 0.4, ink: "line" as const };
  // a figure stays on one line: one wider than its column is set smaller, to 6.5 pt at the least
  const figure = (text: string, col: number): Cell => {
    const room = WIDTHS[col] - SIDE - padR - 0.5, w = pdf.width(text, strong), fit = text.includes(" ") || w <= room ? size : Math.max(6.5, Math.floor(((size * room) / w) * 4) / 4);
    return { text, st: { ...strong, size: fit, lead: (fit * lead) / size }, right: true, padR };
  };
  const rows = blocks.flatMap(({ kpi: k, actions }): Row[] => [
    k ? { pad, fill: "shade", below, cells: [
      { text: k.no, st: strong }, { text: k.name, st: strong, ...(k.gate ? { tag: { text: "Gate", st: { size: at(8, s, 7), bold: true, ink: "navy" as const } } } : {}), then: { text: k.baseline, st: { size: sub, lead: subLead, italic: true, ink: "grey" } } },
      figure(k.weight, 2), { text: k.unit, st: strong }, { text: k.better, st: strong }, figure(k.threshold, 5), figure(k.target, 6), figure(k.stretch, 7), { text: k.owner, st: strong }, { text: k.when, st: strong },
    ] } : { pad, fill: "shade", below, cells: [{ text: NO_KPI, st: strong, span: 10 }] },
    ...actions.map((a): Row => {
      const target: Style = { size: sub, lead: subLead, bold: true }, muted: Style = { size: sub, lead: subLead, ink: "muted" }, done = a.done ? `Done when: ${a.done}` : "";
      const then: Part[] = compact && a.target && done ? [{ text: `· ${done}`, st: muted, lead: { text: a.target, st: target } }] : [{ text: a.target, st: target }, { text: done, st: muted }];
      return { pad, below, cells: [{ text: a.no, st: { ...body, bold: true, ink: "grey" }, indent }, { text: a.name, st: body, span: 7, indent, then }, { text: a.owner, st: body }, { text: a.when, st: body }] };
    }),
  ]);
  const head = at(8.5, s, 7.5), hst: Style = { size: head, lead: head * 1.24, bold: true, ink: "navy" };
  return { widths: WIDTHS, side: SIDE, under: true, rows, head: { pad, below: { ...below, w: 1.5, ink: "navy" }, cells: HEAD.map((text, i) => ({ text, st: hst, ...(NUMBERS.includes(i) ? { right: true, padR } : {}) })) } };
}

/** One page of a CSF: the bar, on its first page the definition, the table, the foot line. The same parts are measured and drawn. */
function sheet(pdf: Pdf, c: PrintedCsf, n: number, blocks: PrintedBlock[], step: Step) {
  const s = step[0], gap = 2 * s * MM, top = bar(pdf, c, n, s), dst: Style = { size: at(10, s, 8), lead: at(10, s, 8) * 1.24, ink: "grey" }, fst: Style = { size: at(9, s, 7.5), ink: "muted" };
  const def = n === 0 && c.definition ? pdf.wrap(c.definition, dst, BODY_W) : [], foot = [blocks.some((b) => b.kpi?.gate) ? GATE_FOOT : "", c.groupFoot].filter(Boolean).join(" ");
  const notes = foot ? pdf.wrap(foot, fst, BODY_W) : [], footH = notes.length ? gap + notes.length * leadOf(fst) : 0, t = table(pdf, blocks, step);
  const start = top.height + gap + (def.length ? def.length * leadOf(dst) + gap : 0);
  const draw = (next: () => Pen): void => {
    let pen = next();
    top.draw(pen);
    def.forEach((l, i) => pen.text(l, 0, top.height + gap + i * leadOf(dst) + dst.size * 0.95, dst));
    let y: number;
    ({ pen, y } = drawTable(pen, start, t, next));
    if (y + footH > BODY_H) { pen = next(); y = 0; }
    notes.forEach((l, i) => pen.text(l, 0, y + gap + i * leadOf(fst) + fst.size * 0.95, fst));
  };
  return { height: start + tableHeight(pdf, t) + footH, draw };
}

/** The blocks packed into pages at one step; a KPI is never parted from its action plans. */
function pack(pdf: Pdf, c: PrintedCsf, step: Step): PrintedBlock[][] {
  const out: PrintedBlock[][] = [];
  let cur: PrintedBlock[] = [];
  for (const b of c.blocks) {
    if (cur.length && sheet(pdf, c, out.length, [...cur, b], step).height > ROOM) { out.push(cur); cur = [b]; } else cur = [...cur, b];
  }
  return [...out, cur];
}

/** Every CSF from its own page: whole on one at the first step that fits, else on the fewest pages, in the largest type that needs no more. */
export function csfPages(pdf: Pdf, csfs: PrintedCsf[] | null, next: () => Pen): void {
  if (!csfs?.length) { next().text(csfs ? "This plan has no CSFs yet" : "This unit has no CSF Plan", 0, 12, { size: 12, ink: "muted" }); return; }
  for (const c of csfs) {
    let step: Step | undefined = STEPS.find((x) => sheet(pdf, c, 0, c.blocks, x).height <= ROOM), pages = [c.blocks];
    if (!step) {
      const fewest = pack(pdf, c, STEPS[STEPS.length - 1]).length;
      step = STEPS.find((x) => (pages = pack(pdf, c, x)).length <= fewest) ?? STEPS[STEPS.length - 1];
    }
    for (const [n, blocks] of pages.entries()) sheet(pdf, c, n, blocks, step).draw(next);
  }
}
