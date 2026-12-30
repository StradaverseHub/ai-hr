/**
 * The Leadership Principle report as a PDF, after the pattern of `lib/ea-pdf.ts`. It draws the report the page draws and works out no
 * figure of its own: a rater's name is on the paper only where the reader was handed one.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { LpBand, LpPerson, LpRanked, LpReport } from '@/packs/performance/onehr/leadership-principles-model';
import { bestFaceFor, embedPayslipFaces, payslipFaceScripts } from './payslip-pdf-fonts';

export type LpPdfLabels = {
  title: string; generated: string; strongest: string; weakest: string; rankNote: string; noRank: string; people: string;
  principle: string; score: string; share: string; band: string; withheld: string; notesTitle: string; notes: string[];
  bands: Record<LpBand, string>;
  outOf: (score: string, max: string) => string; percent: (pct: number) => string;
  withheldNote: (p: LpPerson) => string; raters: (p: LpPerson) => string; page: (page: number, pages: number) => string;
};

const A4: [number, number] = [595.28, 841.89];
const L = 42, R = A4[0] - 42, TOP = A4[1] - 48, BOTTOM = 52;
const INK = rgb(0.09, 0.09, 0.11), MUTED = rgb(0.42, 0.42, 0.47), RULE = rgb(0.82, 0.82, 0.86);
/** The right edges of the three figure columns. */
const SCORE = R - 120, SHARE = R - 62, BAND = R;

const fold = (s: string) => s.replace(/[–—−]/g, '-').replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/[\r\n\t]+/g, ' ');

export async function renderLeadershipPrinciplesPdf(d: LpReport, t: LpPdfLabels): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(t.title);
  doc.setProducer('AI HR');
  const regular = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const strings: string[] = [];
  const collect = (v: unknown): void => { if (typeof v === 'string') strings.push(fold(v)); else if (v && typeof v === 'object') Object.values(v).forEach(collect); };
  collect(d); collect(t);
  for (const p of d.people) collect([t.raters(p), t.withheldNote(p)]);
  collect([t.outOf('0', '0'), t.percent(0), t.page(1, 1)]);
  const faces = await embedPayslipFaces(doc, payslipFaceScripts(strings));
  const known = new Map<PDFFont, Set<number>>();

  /** The words as they can be drawn and the font that draws them. A character no face holds prints as a question mark. */
  const set = (s: string, heavy: boolean) => {
    const value = fold(s), face = bestFaceFor(value, faces), font = face ? (heavy ? face.bold : face.regular) : heavy ? bold : regular;
    if (!known.has(font)) known.set(font, new Set(font.getCharacterSet()));
    return { font, value: [...value].map((c) => (known.get(font)!.has(c.codePointAt(0)!) ? c : '?')).join('') };
  };
  let page: PDFPage = doc.addPage(A4), y = TOP;
  const room = (height: number) => { if (y - height < BOTTOM) { page = doc.addPage(A4); y = TOP; } };
  const text = (s: string, x: number, size: number, o: { heavy?: boolean; muted?: boolean; right?: boolean } = {}) => {
    const { font, value } = set(s, !!o.heavy);
    page.drawText(value, { x: o.right ? x - font.widthOfTextAtSize(value, size) : x, y, size, font, color: o.muted ? MUTED : INK });
  };
  /** Broken at spaces, or inside a word wider than the line. */
  const wrap = (s: string, size: number, width: number, heavy = false): string[] => {
    const { font, value } = set(s, heavy), wide = (x: string) => font.widthOfTextAtSize(x, size) > width, lines: string[] = [];
    let line = '';
    for (const word of value.split(' ')) {
      const joined = line ? `${line} ${word}` : word;
      if (!wide(joined)) { line = joined; continue; }
      if (line) lines.push(line);
      line = '';
      for (const c of word) { if (line && wide(line + c)) { lines.push(line); line = c; } else line += c; }
    }
    return line ? [...lines, line] : lines;
  };
  const paragraph = (s: string, size: number, o: { heavy?: boolean; muted?: boolean; x?: number; width?: number } = {}) => {
    for (const line of wrap(s, size, o.width ?? R - L, o.heavy)) { room(size + 4); text(line, o.x ?? L, size, o); y -= size + 4; }
  };
  const rule = () => page.drawLine({ start: { x: L, y: y + 4 }, end: { x: R, y: y + 4 }, thickness: 0.6, color: RULE });

  paragraph(t.title, 17, { heavy: true });
  paragraph(t.generated, 9, { muted: true });
  y -= 10;

  const ranking = (title: string, items: LpRanked[]) => {
    room(70);
    paragraph(title, 11, { heavy: true });
    for (const x of items) {
      const lines = wrap(`${x.rank}. ${x.name}${x.tagline ? ` - ${x.tagline}` : ''}`, 9, SCORE - 75 - L);
      room(lines.length * 13);
      lines.forEach((line, i) => {
        text(line, L, 9);
        if (!i) { text(t.outOf(x.mean.toFixed(2), x.max.toFixed(2)), SCORE, 9, { right: true }); text(t.percent(x.pct), SHARE, 9, { right: true, muted: true }); }
        y -= 13;
      });
    }
    y -= 8;
  };
  if (d.scored) {
    paragraph(t.rankNote, 9, { muted: true });
    y -= 4;
    ranking(t.strongest, d.strongest);
    ranking(t.weakest, d.weakest);
  } else { paragraph(t.noRank, 9, { muted: true }); y -= 8; }

  room(80);
  paragraph(t.people, 12, { heavy: true });
  y -= 6;
  for (const p of d.people) {
    // A person's block stays on one page.
    const facts = wrap([p.code, p.grade, p.title, p.department, p.company].filter(Boolean).join(' · '), 8.5, R - L);
    const raters = wrap(t.raters(p), 8.5, R - L), names = wrap(p.name, 10.5, SCORE - 75 - L, true);
    const own = p.principles.map((x) => ({ x, lines: wrap(x.name, 9, SCORE - 75 - L) }));
    const note = p.result ? [] : wrap(t.withheldNote(p), 9, R - L);
    room(names.length * 14 + (facts.length + raters.length) * 12 + own.reduce((n, o) => n + o.lines.length * 13, p.result ? 13 : note.length * 13) + 14);
    rule();
    y -= 9;
    names.forEach((line, i) => {
      text(line, L, 10.5, { heavy: true });
      if (!i && p.result) {
        text(t.outOf(p.result.score.toFixed(2), p.result.max.toFixed(2)), SCORE, 10.5, { right: true, heavy: true });
        text(t.bands[p.result.band], BAND, 10.5, { right: true, heavy: true });
      } else if (!i) text(t.withheld, BAND, 10.5, { right: true, muted: true });
      y -= 13;
    });
    for (const line of facts) { text(line, L, 8.5, { muted: true }); y -= 12; }
    if (p.result) {
      text(t.principle, L, 8, { muted: true });
      text(t.score, SCORE, 8, { right: true, muted: true }); text(t.share, SHARE, 8, { right: true, muted: true }); text(t.band, BAND, 8, { right: true, muted: true });
      y -= 13;
      for (const { x, lines } of own) lines.forEach((line, i) => {
        text(line, L, 9);
        if (!i) {
          text(t.outOf(x.score.toFixed(2), x.max.toFixed(2)), SCORE, 9, { right: true });
          text(t.percent(x.pct), SHARE, 9, { right: true });
          text(t.bands[x.band], BAND, 9, { right: true });
        }
        y -= 13;
      });
    } else for (const line of note) { text(line, L, 9); y -= 13; }
    for (const line of raters) { text(line, L, 8.5, { muted: true }); y -= 12; }
    y -= 5;
  }

  y -= 6;
  room(70);
  paragraph(t.notesTitle, 10, { heavy: true });
  for (const note of t.notes) { paragraph(note, 8.5, { muted: true }); y -= 3; }

  const pages = doc.getPages();
  pages.forEach((sheet, i) => { page = sheet; y = 30; text(t.title, L, 8, { muted: true }); text(t.page(i + 1, pages.length), R, 8, { right: true, muted: true }); });
  return doc.save();
}
