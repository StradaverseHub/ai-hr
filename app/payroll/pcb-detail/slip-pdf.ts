/**
 * ad7bc503 — DRAW THE PCB / MTD CALCULATION DETAIL, A4 PORTRAIT, WITH pdf-lib.
 *
 * Mirrors lib/tp1-pdf.ts, which is the house pattern for a document we draw from scratch: pdf-lib (pure
 * JS, no WASM and no native binding, so no Next bundler friction), WinAnsi folding, wrap-to-column, and a
 * `need()` that opens a new page and repeats the column headings.
 *
 * ⚠️ IT DECIDES NOTHING. Every string below arrives resolved — every caption translated, every figure
 * formatted, every absence already worded. This file chooses positions and nothing else. That is the same
 * split the screen has (`core/pcb-explain.ts` builds the rows, the view paints them) and it exists for the
 * same reason: the mapping from a stored box to a line of the agency's form is the thing that can be
 * wrong, and a mapping inside a renderer can only be checked by reading a PDF.
 *
 * ⚠️ WHICH IS ALSO WHY THERE IS NO `money()` HERE AND NO 0.00 ANYWHERE. The reporter's reference prints
 * 0.00 down every unclaimed line; this document prints WORDS where nothing was recorded, because a
 * printed zero asserts the money does not exist and we cannot stand behind that (CLAUDE.md §8, and the
 * approved plan promises it in writing). A renderer that turned an empty cell into "0.00", or into a
 * blank ruled box, would undo that decision in the one artefact that leaves the building — so it never
 * sees a number it could default, only a string it must draw.
 *
 * ⚠️ AND IT IS NOT THE OFFICIAL FORM. Every rule and heading is ours, drawn to be readable beside the
 * agency's own calculation slip; nothing is overlaid on agency artwork. The provenance band at the foot
 * says so in plain words, in the reader's language and in English, and it is supplied rather than
 * hardcoded here — the same posture lib/tp1-pdf.ts and lib/borang-a-pdf.ts take.
 */
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { embedPayslipFaces } from '../../../lib/payslip-pdf-fonts';

/** Keep real mathematical notation; normalise the alternate summation glyph to the requested Sigma. */
export const pcbPdfText = (s: string) => (s ?? '').replace(/∑/g, 'Σ');

/** A4 portrait, in points. Exported for the long-name fixture check (84c6bd0d). */
export const PCB_PDF_PAGE_WIDTH = 595.28;
const W = PCB_PDF_PAGE_WIDTH;
const H = 841.89;
const M = 34;
const RIGHT = W - M;
const FLOOR = M + 60;
/** Up to three right-aligned figure columns, measured from the right margin inwards. */
const COL_W = 96;
const LINE_W = 26;

/** One drawn row. `cells` is right-aligned into the section's own columns, in the same order. */
export type PcbSlipPdfRow = {
  /** The form's own line marker. Language-neutral; blank for a line the form gives none. */
  line: string;
  label: string;
  cells: string[];
  /** A lettered sub-line: indented, smaller, and its marker is not the primary ink. */
  sub?: boolean;
  /** A total or a heading-weight line. */
  strong?: boolean;
};

/**
 * 84c6bd0d — one row of a FOUR-COLUMN section (the LHDN slip's Steps 1 to 5): either a step band spanning the
 * width, or four cells — label, formula with values, result, other information — each a list of paragraphs
 * wrapped inside its OWN column. Nothing here is a figure the renderer could default; every string arrives
 * resolved, exactly as for the ruled rows above.
 */
export type PcbSlipPdfGridRow =
  | { band: string; additional?: boolean; cells?: undefined; strong?: undefined }
  | { band?: undefined; additional?: undefined; cells: [string[], string[], string[], string[]]; strong?: boolean };

export type PcbSlipPdfSection = {
  heading: string;
  /** Right-aligned column headings, drawn once per page the section occupies. Empty ⇒ no heading strip. */
  columns: string[];
  /** Optional heading for the left description column. */
  labelColumn?: string;
  rows: PcbSlipPdfRow[];
  note?: string;
  /** 84c6bd0d — a four-column table drawn INSTEAD of `rows`, with its headings repeated on every page. */
  grid?: { headings: [string, string, string, string]; rows: PcbSlipPdfGridRow[] };
};

export type PcbSlipPdfData = {
  title: string;
  /** One line under the title — who and which payroll month this document is about. */
  subtitle: string;
  sections: PcbSlipPdfSection[];
  /** The band at the foot: what this document is and what it is not. Supplied, never composed here. */
  provenance: string[];
};

/**
 * 84c6bd0d — every piece of text the renderer draws, with the box it was allowed to occupy. Supplied only by
 * tests (the long-name fixture check): a draw whose `x + width` passes `maxX`, or whose `x` is left of
 * `minX`, is text drawn over its neighbour or off the page — "clipped" in the reporter's words.
 */
export type PcbPdfTextProbe = (op: { text: string; x: number; width: number; minX: number; maxX: number; page: number }) => void;

/** The four columns' widths, as fractions of the text width: label, formula, result, other information. */
const GRID_FRACTIONS = [0.24, 0.35, 0.14, 0.27] as const;
const GRID_PAD = 4;

export async function renderPcbDetailPdf(data: PcbSlipPdfData, probe?: PcbPdfTextProbe): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(data.title);
  doc.setProducer('AI HR');
  const [face] = await embedPayslipFaces(doc, ['latin']);
  // A statutory formula must never silently change notation when an asset is missing.
  if (!face || !['Σ', '−'].every((symbol) => face.chars.has(symbol.codePointAt(0)!))) {
    throw new Error('PCB PDF mathematical font is unavailable');
  }
  const font = face.regular;
  const bold = face.bold;

  const ink = rgb(0.09, 0.09, 0.11);
  const muted = rgb(0.42, 0.42, 0.47);
  const rule = rgb(0.6, 0.6, 0.65);

  // Glyph coverage comes from the actual embedded face, not an ASCII approximation.
  const safe = (s: string) => Array.from(pcbPdfText(s), (ch) =>
    face.chars.has(ch.codePointAt(0)!) ? ch : '?').join('');

  let page: PDFPage = doc.addPage([W, H]);
  let pageNo = 1;
  let y = H - M;

  /** Draw `s` at `x`, reporting the box it was allowed (default: the page's text width) to the probe. */
  const text = (s: string, x: number, size: number, f = font, color = ink, box: [number, number] = [M, RIGHT]) => {
    const v = safe(s);
    probe?.({ text: v, x, width: f.widthOfTextAtSize(v, size), minX: box[0], maxX: box[1], page: pageNo });
    page.drawText(v, { x, y, size, font: f, color });
  };
  const textR = (s: string, xr: number, size: number, f = font, color = ink, box: [number, number] = [M, RIGHT]) =>
    text(s, xr - f.widthOfTextAtSize(safe(s), size), size, f, color, box);

  // pdf-lib's text neither wraps nor truncates: an unwrapped agency description runs straight across the
  // figure columns and over the numbers. Every label is wrapped to its own width and every line drawn.
  // 84c6bd0d — and a single word wider than its column (a long name with no spaces, a long substituted
  // figure run) is broken by character rather than left to run over the next column.
  const wrapTo = (s: string, maxW: number, size: number, f: PDFFont): string[] => {
    const out: string[] = [];
    let cur = '';
    const fits = (v: string) => f.widthOfTextAtSize(v, size) <= maxW;
    for (const word of safe(s).split(/\s+/)) {
      let w = word;
      while (w && !fits(w)) {
        // Carry what still fits on the current line, then break the word itself at the column edge.
        let cut = 1;
        while (cut < w.length && fits(w.slice(0, cut + 1))) cut += 1;
        if (cur) {
          out.push(cur);
          cur = '';
        }
        out.push(w.slice(0, cut));
        w = w.slice(cut);
      }
      if (!w) continue;
      const trial = cur ? `${cur} ${w}` : w;
      if (!fits(trial) && cur) {
        out.push(cur);
        cur = w;
      } else cur = trial;
    }
    if (cur) out.push(cur);
    return out.length ? out : [''];
  };

  let columns: string[] = [];
  let labelColumn: string | undefined;
  /** Where the section's row labels start, so the label heading sits over the labels it names. */
  let labelX = M + 4;
  /** The figure-column headings, repeated at the top of every page the section continues onto. */
  // 84c6bd0d — each heading wraps inside its own column, so a long Malay heading never runs into the next.
  const columnHeadings = () => {
    if (columns.length === 0) return;
    const labelRight = RIGHT - COL_W * columns.length;
    const labelLines = labelColumn ? wrapTo(labelColumn, labelRight - labelX - 6, 6.5, bold) : [];
    const colLines = columns.map((c) => wrapTo(c, COL_W - 6, 6.5, bold));
    const tallest = Math.max(1, labelLines.length, ...colLines.map((l) => l.length));
    for (let k = 0; k < tallest; k += 1) {
      if (labelLines[k]) text(labelLines[k], labelX, 6.5, bold, muted, [labelX, labelRight]);
      for (const [i, l] of colLines.entries()) {
        if (!l[k]) continue;
        const right = RIGHT - COL_W * (columns.length - 1 - i);
        textR(l[k], right, 6.5, bold, muted, [right - COL_W + 2, right]);
      }
      if (k < tallest - 1) y -= 8;
    }
    y -= 5;
    page.drawLine({ start: { x: M, y }, end: { x: RIGHT, y }, thickness: 0.9, color: rule });
    y -= 11;
  };
  /** 84c6bd0d — the four-column table's headings, when the current section is one. */
  let gridHeadings: readonly string[] | null = null;
  const gridX = (() => {
    const xs: number[] = [M];
    for (const fr of GRID_FRACTIONS) xs.push(xs[xs.length - 1] + (RIGHT - M) * fr);
    return xs;
  })();
  const drawGridHeadings = () => {
    if (!gridHeadings) return;
    const lines = gridHeadings.map((h, i) => wrapTo(h, gridX[i + 1] - gridX[i] - 2 * GRID_PAD, 6.5, bold));
    const tallest = Math.max(...lines.map((l) => l.length));
    for (let k = 0; k < tallest; k += 1) {
      for (const [i, l] of lines.entries()) {
        if (!l[k]) continue;
        const box: [number, number] = [gridX[i] + GRID_PAD, gridX[i + 1] - GRID_PAD];
        if (i === 2) textR(l[k], box[1], 6.5, bold, muted, box);
        else text(l[k], box[0], 6.5, bold, muted, box);
      }
      y -= 8;
    }
    y += 3;
    page.drawLine({ start: { x: M, y }, end: { x: RIGHT, y }, thickness: 0.9, color: rule });
    y -= 10;
  };
  const need = (h: number, repeat = true) => {
    if (y - h >= FLOOR) return;
    page = doc.addPage([W, H]);
    pageNo += 1;
    y = H - M;
    if (repeat) {
      columnHeadings();
      drawGridHeadings();
    }
  };

  // ── Masthead ──────────────────────────────────────────────────────────────────────────────────────
  // 84c6bd0d — wrapped to the page, so a long employee or company name never runs off the sheet.
  const centred = (s: string, size: number, f = font, color = ink) => {
    for (const l of wrapTo(s, RIGHT - M, size, f)) {
      text(l, (W - f.widthOfTextAtSize(l, size)) / 2, size, f, color);
      y -= size + 4;
    }
  };
  centred(data.title, 11, bold);
  centred(data.subtitle, 8, font, muted);
  y -= 8;

  /**
   * 84c6bd0d — THE FOUR-COLUMN TABLE. Every cell paragraph is wrapped inside its own column (the result
   * column right-aligned), the row is as tall as its tallest cell, and a row never splits across a page:
   * the headings repeat at the top of the next page instead. A step band spans the width, tinted for the
   * marked additional-remuneration steps.
   */
  const drawGrid = (rows: readonly PcbSlipPdfGridRow[]) => {
    const size = 7;
    const lineH = size + 2.2;
    for (const row of rows) {
      if (row.band !== undefined) {
        const lines = wrapTo(row.band, RIGHT - M - 2 * GRID_PAD, 7.5, bold);
        const h = lines.length * 9.5 + 6;
        need(h + lineH * 2);
        page.drawRectangle({
          x: M,
          y: y - h + 9,
          width: RIGHT - M,
          height: h,
          color: row.additional ? rgb(0.99, 0.94, 0.91) : rgb(0.94, 0.94, 0.95),
        });
        for (const l of lines) {
          text(l, M + GRID_PAD, 7.5, bold, row.additional ? rgb(0.76, 0.25, 0.05) : ink);
          y -= 9.5;
        }
        y -= 6;
        continue;
      }
      const cells = row.cells;
      if (!cells) continue;
      const f = row.strong ? bold : font;
      const cellLines = cells.map((paras, i) =>
        paras.flatMap((para) => wrapTo(para, gridX[i + 1] - gridX[i] - 2 * GRID_PAD, size, i === 3 ? font : f)),
      );
      const tallest = Math.max(1, ...cellLines.map((l) => l.length));
      need(tallest * lineH + 4);
      const top = y;
      for (const [i, lines] of cellLines.entries()) {
        y = top;
        const box: [number, number] = [gridX[i] + GRID_PAD, gridX[i + 1] - GRID_PAD];
        for (const l of lines) {
          if (i === 2) textR(l, box[1], size, f, ink, box);
          else text(l, box[0], size, i === 3 ? font : f, i === 3 ? muted : ink, box);
          y -= lineH;
        }
      }
      y = top - tallest * lineH - 1;
      page.drawLine({ start: { x: M, y: y + lineH - 3 }, end: { x: RIGHT, y: y + lineH - 3 }, thickness: 0.3, color: rule });
      y -= 3;
    }
  };

  for (const sec of data.sections) {
    columns = sec.columns;
    labelColumn = sec.labelColumn;
    gridHeadings = null;
    const markerW = Math.max(LINE_W, ...sec.rows.map((row) => bold.widthOfTextAtSize(safe(row.line), 8) + 8));
    labelX = M + markerW;
    // A section heading with no room beneath it for its own first row is a heading stranded at a page
    // foot; 60 points is the strip plus a first wrapped label.
    need(60, false);
    // 84c6bd0d — a heading longer than the page wraps, and its tinted strip grows with it.
    const headingLines = wrapTo(sec.heading, RIGHT - M - 8, 9, bold);
    page.drawRectangle({ x: M, y: y - 4 - 11 * (headingLines.length - 1), width: RIGHT - M, height: 15 + 11 * (headingLines.length - 1), color: rgb(0.85, 0.9, 0.95) });
    for (const l of headingLines) {
      text(l, M + 4, 9, bold);
      y -= 11;
    }
    y -= 11;
    if (sec.grid) {
      gridHeadings = sec.grid.headings;
      drawGridHeadings();
      drawGrid(sec.grid.rows);
    }
    columnHeadings();

    const labelW = RIGHT - M - markerW - COL_W * columns.length - 8;
    for (const row of sec.rows) {
      const size = row.sub ? 7.5 : 8;
      const labelX0 = M + markerW + (row.sub ? 14 : 0);
      const lines = wrapTo(row.label, row.sub ? labelW - 14 : labelW, size, font);
      // 84c6bd0d — a figure cell wider than its column (a long "not recorded" wording, a long text value)
      // wraps INSIDE the column instead of being drawn leftwards over the label beside it.
      const cellLines = row.cells.map((cell) => (cell === '' ? [] : wrapTo(cell, COL_W - 6, size, row.strong ? bold : font)));
      const tallest = Math.max(lines.length, ...cellLines.map((c) => c.length));
      need(tallest * (size + 2) + 4);
      for (let i = 0; i < tallest; i += 1) {
        if (i === 0 && row.line) text(row.line, M, size, bold, row.sub ? muted : ink, [M, labelX0]);
        if (lines[i] !== undefined) text(lines[i], labelX0, size, row.strong ? bold : font, ink, [labelX0, labelX0 + (row.sub ? labelW - 14 : labelW)]);
        // The figures sit on the FIRST label line, so a three-line agency description never pushes them
        // away from the line marker they belong to.
        for (const [c, cl] of cellLines.entries()) {
          if (cl[i] === undefined) continue;
          const right = RIGHT - COL_W * (row.cells.length - 1 - c);
          textR(cl[i], right, size, row.strong ? bold : font, ink, [right - COL_W + 2, right]);
        }
        y -= size + 2;
      }
    }
    if (sec.note) {
      const lines = wrapTo(sec.note, RIGHT - M - 4, 7, font);
      need(lines.length * 9 + 6, false);
      y -= 3;
      for (const l of lines) {
        text(l, M + 4, 7, font, muted);
        y -= 9;
      }
    }
    y -= 10;
  }

  // ── Provenance ────────────────────────────────────────────────────────────────────────────────────
  need(14 * data.provenance.length + 14, false);
  y -= 4;
  page.drawLine({ start: { x: M, y }, end: { x: RIGHT, y }, thickness: 0.7, color: rule });
  y -= 11;
  for (const p of data.provenance) {
    for (const l of wrapTo(p, RIGHT - M, 6.5, font)) {
      text(l, M, 6.5, font, muted);
      y -= 8;
    }
  }

  return doc.save();
}
