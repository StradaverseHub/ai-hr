// OneHR CSF port: the drawing base of the signing document (A4 landscape, header rule, "page x of N"). Pure: data in, bytes out.
// Source: source_module_commit_pdf `_doc`, `_fit_role`, `_fit_sub` and the printout's frame, on pdf-lib with the payslip's font faces.
import { drawStamp, type Stamp } from "./csf-pdf-stamp";
import { PDFDocument, StandardFonts, rgb, type Color, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { embedPayslipFaces, payslipFaceScripts, type PayslipFace } from "../../../lib/payslip-pdf-fonts";

export const MM = 72 / 25.4;
export const PAGE_W = 297 * MM, PAGE_H = 210 * MM, MARGIN = 14 * MM, MARGIN_T = 19 * MM, MARGIN_B = 15 * MM;
export const BODY_W = PAGE_W - 2 * MARGIN, BODY_H = PAGE_H - MARGIN_T - MARGIN_B;
const hex = (h: string): Color => rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4), 16) / 255);
export const INKS = { navy: hex("252A59"), red: hex("D61923"), ink: hex("1F2330"), muted: hex("6B7286"), line: hex("C9CEDE"), amber: hex("B7791F"), grey: hex("4B5164"), shade: hex("F1F2F6"), white: hex("FFFFFF") };
export type Ink = keyof typeof INKS;
export interface Style { size: number; lead?: number; bold?: boolean; italic?: boolean; ink?: Ink }
export const leadOf = (st: Style): number => st.lead ?? st.size * 1.22;

/** What the built-in font draws beyond Latin-1 (Windows-1252). */
const CP1252 = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
const plain = (ch: string): boolean => { const c = ch.codePointAt(0) ?? 0; return (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || CP1252.has(ch); };
/** One line of printable text: the long minus reads as a dash, control characters and invisible marks go. */
export const fold = (t: string): string => t.normalize("NFC").replace(/\u2212/g, "–").replace(/[\u2010\u2011]/g, "-").replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ");

function stringsIn(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (v !== null && typeof v === "object" && !(v instanceof Uint8Array)) for (const x of Object.values(v)) stringsIn(x, out);
  return out;
}

export class Pdf {
  /** The words before "page x of N", chosen by a page's header. */
  footLabel: (head: string) => string = () => "";
  private readonly labels = new Map<PDFPage, string>();
  private constructor(readonly doc: PDFDocument, private readonly std: PDFFont[], private readonly faces: PayslipFace[]) {}
  /** `data`: everything the document will draw, so only the font faces it needs are embedded. */
  static async open(title: string, data: unknown): Promise<Pdf> {
    const doc = await PDFDocument.create();
    doc.setTitle(title);
    const std = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold), await doc.embedFont(StandardFonts.HelveticaOblique)];
    const odd = stringsIn(data).map((s) => [...fold(s)].filter((c) => !plain(c)).join(""));
    return new Pdf(doc, std, await embedPayslipFaces(doc, payslipFaceScripts(odd)));
  }
  /** The text cut into runs of one font each; a character no face has prints as "?". */
  runs(text: string, st: Style): Array<[string, PDFFont]> {
    const out: Array<[string, PDFFont]> = [];
    for (const ch of fold(text)) {
      const face = plain(ch) ? null : this.faces.find((f) => f.chars.has(ch.codePointAt(0) ?? 0)) ?? null;
      const font = face ? (st.bold ? face.bold : face.regular) : this.std[st.bold ? 1 : st.italic ? 2 : 0];
      const c = plain(ch) || face ? ch : "?";
      const last = out[out.length - 1];
      if (last && last[1] === font) last[0] += c; else out.push([c, font]);
    }
    return out;
  }
  width(text: string, st: Style): number { return this.runs(text, st).reduce((w, [t, f]) => w + f.widthOfTextAtSize(t, st.size), 0); }
  /** Word wrap; a word wider than the line (or a script without spaces) breaks between characters. */
  wrap(text: string, st: Style, width: number): string[] {
    const out: string[] = [];
    let line = "";
    for (const word of fold(text).split(/ +/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (this.width(next, st) <= width) { line = next; continue; }
      if (line) out.push(line);
      line = "";
      for (const ch of word) {
        if (line && this.width(line + ch, st) > width) { out.push(line); line = ch; } else line += ch;
      }
    }
    if (line || out.length === 0) out.push(line);
    return out;
  }
  /** Whole when it fits, else words (then letters) dropped from the end and an ellipsis added. */
  clip(text: string, st: Style, width: number): string {
    let t = fold(text).trim();
    if (this.width(t, st) <= width) return t;
    while (t.includes(" ") && this.width(`${t}…`, st) > width) t = t.slice(0, t.lastIndexOf(" ")).replace(/[ ,;:&-]+$/, "");
    while (t.length > 1 && this.width(`${t}…`, st) > width) t = [...t].slice(0, -1).join("");
    return `${t}…`;
  }
  async picture(bytes: Uint8Array | null | undefined): Promise<PDFImage | null> {
    if (!bytes) return null;
    try { return bytes[0] === 0x89 ? await this.doc.embedPng(bytes) : await this.doc.embedJpg(bytes); } catch { return null; }
  }
  page(head: string, right: string): Pen {
    const pen = new Pen(this, this.doc.addPage([PAGE_W, PAGE_H]));
    this.labels.set(pen.page, this.footLabel(head));
    const top = -6.5 * MM, st: Style = { size: 8.5, bold: true, ink: "navy" };
    pen.page.drawRectangle({ x: MARGIN, y: PAGE_H - 12.2 * MM, width: 2.4 * MM, height: 2.4 * MM, color: INKS.red });
    const r = this.clip(right, st, BODY_W * 0.45);
    pen.text(this.clip(head, st, BODY_W * 0.5), 4.2 * MM, top, st);
    pen.text(r, BODY_W - this.width(r, st), top, st);
    pen.rule(0, BODY_W, top + 2.4 * MM, 0.8, "navy");
    return pen;
  }
  /** Stamps "page x of N" on every page, after the last one is drawn. */
  async bytes(): Promise<Uint8Array> {
    const pages = this.doc.getPages(), st: Style = { size: 8, ink: "muted" };
    pages.forEach((p, i) => { const label = this.labels.get(p), t = `${label ? `${label} · ` : ""}page ${i + 1} of ${pages.length}`; new Pen(this, p).text(t, BODY_W - this.width(t, st), BODY_H + 5 * MM, st); });
    return this.doc.save();
  }
}

/** Draws on one page's body: x from the left margin, y DOWN from the body's top, both times `s` (a body set wider and shrunk to the page). */
export class Pen {
  constructor(readonly pdf: Pdf, readonly page: PDFPage, readonly s = 1) {}
  scaled(s: number): Pen { return new Pen(this.pdf, this.page, s); }
  private at(x: number, y: number): { x: number; y: number } { return { x: MARGIN + x * this.s, y: PAGE_H - MARGIN_T - y * this.s }; }
  /** `y` is the baseline. */
  text(t: string, x: number, y: number, st: Style): void {
    let dx = x;
    for (const [run, font] of this.pdf.runs(t, st)) {
      this.page.drawText(run, { ...this.at(dx, y), size: st.size * this.s, font, color: INKS[st.ink ?? "ink"] });
      dx += font.widthOfTextAtSize(run, st.size);
    }
  }
  rule(x0: number, x1: number, y: number, thickness: number, ink: Ink): void { this.page.drawLine({ start: this.at(x0, y), end: this.at(x1, y), thickness: thickness * this.s, color: INKS[ink] }); }
  /** `y` is the box's top; `ink` fills it, `line` outlines it. */
  box(x: number, y: number, w: number, h: number, ink: Ink | null, line?: { w: number; ink: Ink }): void {
    this.page.drawRectangle({ ...this.at(x, y + h), width: w * this.s, height: h * this.s, ...(ink ? { color: INKS[ink] } : {}), ...(line ? { borderColor: INKS[line.ink], borderWidth: line.w * this.s } : {}) });
  }
  /** A round stamp by its centre and radius. */
  async stamp(x: number, y: number, r: number, stamp: Stamp): Promise<void> {
    const at = this.at(x, y);
    await drawStamp(this.pdf.doc, this.page, at.x, at.y, r * this.s, stamp);
  }
  /** Fitted in the box, shape kept, centred. */
  image(img: PDFImage, x: number, y: number, w: number, h: number): void {
    const k = Math.min(w / img.width, h / img.height), iw = img.width * k, ih = img.height * k;
    this.page.drawImage(img, { ...this.at(x + (w - iw) / 2, y + (h + ih) / 2), width: iw * this.s, height: ih * this.s });
  }
}

/** A paragraph of a cell; `lead` opens its first line in another style, `tag` closes its last one in a small frame. */
export interface Part { text: string; st: Style; lead?: { text: string; st: Style }; tag?: { text: string; st: Style } }
/** `span`: how many columns it covers; `padR`: its own space on the right. */
export interface Cell extends Part { right?: boolean; indent?: number; padR?: number; span?: number; then?: Part | Part[] }
export interface Rule { x0: number; x1: number; w: number; ink: Ink }
export interface Row { cells: Cell[]; pad: number; fill?: Ink; above?: Rule; below?: Rule }
/** `under`: the first row always starts under the heading where the table begins, running on when it is taller than the room. */
export interface TableSpec { widths: number[]; side: number; head: Row; rows: Row[]; under?: boolean }

interface Line { st: Style; segs: Array<{ text: string; st: Style; x: number }>; tag?: { text: string; st: Style; x: number; w: number } }
function partLines(pdf: Pdf, p: Part, room: number): Line[] {
  let out: Line[];
  if (p.lead) {
    // two styles on one line: word by word
    out = [{ st: p.st, segs: [] }];
    let x = 0;
    for (const [text, st] of [[p.lead.text, p.lead.st], [p.text, p.st]] as const) for (const word of fold(text).split(/ +/).filter(Boolean)) for (const [i, bit] of pdf.wrap(word, st, room).entries()) {
      const w = pdf.width(bit, st), space = x > 0 && i === 0 ? pdf.width(" ", st) : 0;
      if (x > 0 && x + space + w > room) { out.push({ st: p.st, segs: [] }); x = 0; }
      const line = out[out.length - 1], last = line.segs[line.segs.length - 1], gap = x > 0 ? space : 0;
      if (last && last.st === st && gap > 0) last.text += ` ${bit}`; else line.segs.push({ text: bit, st, x: x + gap });
      x += gap + w;
    }
  } else out = pdf.wrap(p.text, p.st, room).map((text) => ({ st: p.st, segs: [{ text, st: p.st, x: 0 }] }));
  if (p.tag) {
    const w = pdf.width(p.tag.text, p.tag.st) + 8, end = out[out.length - 1].segs.reduce((m, g) => Math.max(m, g.x + pdf.width(g.text, g.st)), 0);
    if (end + 5 + w > room) out.push({ st: p.st, segs: [], tag: { ...p.tag, x: 0, w } }); else out[out.length - 1].tag = { ...p.tag, x: end + 5, w };
  }
  return out;
}
const thenOf = (c: Cell): Part[] => (Array.isArray(c.then) ? c.then : c.then ? [c.then] : []);
function linesOf(pdf: Pdf, c: Cell, room: number): Line[] {
  const more = thenOf(c);
  return [...(c.text || more.length === 0 ? partLines(pdf, c, room) : []), ...more.filter((p) => p.text).flatMap((p) => partLines(pdf, p, room))];
}
interface Laid { x: number; room: number; right: boolean; lines: Line[] }
const laid = (pdf: Pdf, t: TableSpec, r: Row): { cells: Laid[]; height: number } => {
  let col = 0, left = 0;
  const cells = r.cells.map((c): Laid => {
    const w = t.widths.slice(col, col + (c.span ?? 1)).reduce((a, b) => a + b, 0), x = left + t.side + (c.indent ?? 0), room = left + w - (c.padR ?? t.side) - x;
    col += c.span ?? 1; left += w;
    return { x, room, right: c.right === true, lines: linesOf(pdf, c, room) };
  });
  return { cells, height: heightOf(r, cells) };
};
const heightOf = (r: Row, cells: Laid[]): number => 2 * r.pad + Math.max(...cells.map((c) => c.lines.reduce((h, l) => h + leadOf(l.st), 0)));
export const rowsHeight = (pdf: Pdf, t: TableSpec, rows: Row[]): number => rows.reduce((h, r) => h + laid(pdf, t, r).height, 0);
export const tableHeight = (pdf: Pdf, t: TableSpec): number => rowsHeight(pdf, t, [t.head, ...t.rows]);

/** Draws the table from `y`; a row that does not fit starts the next page under the heading again, and a row taller than a page runs on. Returns the pen and y after it. */
export function drawTable(pen: Pen, y: number, t: TableSpec, next: () => Pen): { pen: Pen; y: number } {
  const pdf = pen.pdf, bottom = (): number => BODY_H / pen.s + 0.01;
  const headH = laid(pdf, t, t.head).height;
  const put = (r: Row): void => {
    let { cells, height } = laid(pdf, t, r);
    const stays = r === t.head || (t.under === true && r === t.rows[0]);
    if (!stays && y + height > bottom() && y > headH + 0.01) { pen = next(); y = 0; put(t.head); }
    if (r.above) pen.rule(r.above.x0, r.above.x1, y, r.above.w, r.above.ink);
    for (;;) {
      if (r.fill) pen.box(0, y, t.widths.reduce((a, b) => a + b, 0), Math.min(height, bottom() - y), r.fill);
      const rest = cells.map((c): Laid => {
        let ly = y + r.pad, n = 0;
        for (const l of c.lines) {
          if (n > 0 && ly + leadOf(l.st) + r.pad > bottom()) break;
          for (const g of l.segs) pen.text(g.text, c.right ? c.x + c.room - pdf.width(g.text, g.st) : c.x + g.x, ly + l.st.size * 0.95, g.st);
          if (l.tag) {
            const h = l.tag.st.size * 1.3;
            pen.box(c.x + l.tag.x, ly + (leadOf(l.st) - h) / 2, l.tag.w, h, null, { w: 0.6, ink: l.tag.st.ink ?? "ink" });
            pen.text(l.tag.text, c.x + l.tag.x + 4, ly + (leadOf(l.st) - h) / 2 + l.tag.st.size, l.tag.st);
          }
          ly += leadOf(l.st); n++;
        }
        return { ...c, lines: c.lines.slice(n) };
      });
      if (r === t.head || rest.every((c) => c.lines.length === 0)) break;
      cells = rest;
      pen = next(); y = 0; put(t.head);
      height = heightOf(r, cells);
    }
    y += height;
    if (r.below) pen.rule(r.below.x0, r.below.x1, y, r.below.w, r.below.ink);
  };
  put(t.head);
  for (const r of t.rows) put(r);
  return { pen, y };
}

/** The largest scale (1 down) at which a body laid out at width / scale is no taller than the room it gets. */
export function fitScale(room: number, heightAt: (s: number) => number): number {
  let s = 1;
  while (s > 0.2 && heightAt(s) * s > room) s -= 0.02;
  return s;
}
