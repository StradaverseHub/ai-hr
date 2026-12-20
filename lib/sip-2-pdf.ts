/**
 * Board b8b9972e — draw BORANG SIP 2 (Borang Pendaftaran Pekerja), US Letter LANDSCAPE, with pdf-lib.
 *
 * ── MEASURED OFF PERKESO'S OWN BLANK (1 Dec 2026) ─────────────────────────────────────────────────────
 * PERKESO publishes SIP 2 as a one-page PDF (Ghostscript 9.06, 29 Dec 2017, a Letter page rotated to landscape,
 * 792 × 612pt). Its rules, boxes and bars are a 300 ppi raster in five strips, and its text is real text. Every
 * figure in `SIP_2_SHEET` was MEASURED: the text runs with poppler's bounding-box text export (their sizes from their widths
 * in Helvetica), the rules and boxes off a 144/288 ppi rasterisation of the page. The figures are in TOP-DOWN
 * points (the way both report them); `Y()` turns them into pdf-lib's bottom-up space.
 *
 * WHAT IS NOT REPRODUCED: nothing the form has is left off. What is ADDED: "Lembaran n/N" at the top right, because
 * a month with more than ten new employees runs to more than one sheet (the 8A's rule), and the 92 × 92 PERKESO
 * logo from PERKESO's own Borang 8A file (assets/perkeso/perkeso-logo.png) in place of the raster logo on this
 * form, fitted to the box this form's logo occupies with its proportions kept. Fidelity `agency-layout`.
 *
 * ── AN ABSENT FACT IS AN EMPTY BOX ────────────────────────────────────────────────────────────────────
 * Every box whose value the records do not hold is drawn empty (lib/sip-2.ts). Tandatangan, Tarikh and No. Faks
 * are always the employer's to complete.
 *
 * SIP 2A has its own sheet and renderer (lib/sip-2a-pdf.ts). Only the drawing primitives (`comb`, `fitSize` and
 * the logo embed, from the 8A's renderer) are shared — never the layout.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { comb, embedPerkesoLogo, fitSize, type BoxRun } from './borang-8a-pdf';
import { SIP_2_ROWS_PER_PAGE, type Sip2Form } from './sip-2';

/** US Letter, landscape (PERKESO's page rotated: 792 × 612). */
const W = 792;
const H = 612;
/** Top-down → pdf-lib's bottom-up. */
const Y = (td: number) => H - td;

/** THE AGENCY'S PAGE, MEASURED (top-down points). Exported so the tests measure the drawn page against it. */
export const SIP_2_SHEET = {
  /** The logo box: PERKESO's raster logo on this form spans x 35.5–82.0, y 36.0–85.5. */
  logo: { x: 35.5, top: 36, w: 46.5, h: 49.5 },
  title: { text: 'BORANG SIP 2', x: 289.9, base: 29.5, size: 8 },
  subtitle: { text: 'BORANG PENDAFTARAN PEKERJA', x: 251.0, base: 40.5, size: 8 },
  rule: { text: 'PERATURAN-PERATURAN SISTEM INSURANS PEKERJAAN (PENDAFTARAN DAN CARUMAN) 2017', x: 154.3, base: 49.8, size: 7 },
  regulation: { text: '(Peraturan 4)', cx: 318.5, base: 60.0, size: 7 },
  /** The blue "NO KOD MAJIKAN / MyCoID" bar and its 20 boxes under it. */
  codeBar: { x1: 495, x2: 759, top: 54.5, bottom: 69.5, text: 'NO KOD MAJIKAN / MyCoID', textX: 573.4, base: 65.3 },
  codeBoxes: { x: 494.88, pitch: 13.212, n: 20, top: 74, h: 14.4 },
  /** The blue form-title bar and the "A. BUTIRAN PEKERJA" band. */
  titleBar: { x1: 88.5, x2: 393, top: 70, bottom: 85, text: 'BORANG SIP 2- PENDAFTARAN PEKERJA', textX: 95.6, base: 82.8 },
  bandA: { x1: 31.5, x2: 759, top: 87, bottom: 109, text: 'A.  BUTIRAN PEKERJA', textX: 38.4, base: 102 },
  /** The table: heading band from 109 to 169.25, then ten 25.975pt employee blocks to 429. */
  table: { x1: 31.5, x2: 759, top: 109, headBottom: 169.25, rows: 10, pitch: 25.975 },
  /** Column edges, left to right: (1) | (2)+(3) | (4) | (5) | (6) | (7) | (8) | (9). */
  columns: [31.5, 78.5, 262, 442.5, 476.8, 508, 612.8, 694, 759] as const,
  /** Within a block: the 14 identity boxes along its top half, the 8 date-of-birth boxes along its bottom half. */
  icBoxes: { x: 78.5, pitch: 13.07, n: 14, dy: 0, h: 13 },
  dobBoxes: { x: 157.2, pitch: 13.04, n: 8, dy: 13, h: 12.975 },
  startBoxes: { x: 508.4, pitch: 13.06, n: 8, dy: 0, h: 13 },
  /** "(3) Tarikh Lahir" and "Hari Bulan Tahun", from each block's top. */
  dobLabel: { x: 98.8, numX: 81.8, dy: 22, size: 8 },
  startLabels: [
    { text: 'Hari', x: 517.8 },
    { text: 'Bulan', x: 543.5 },
    { text: 'Tahun', x: 575.2 },
  ],
  startLabelDy: 21.5,
  /** The column numbers, on the heading band's foot. */
  numbers: [
    { text: '(1)', x: 47.4 },
    { text: '(2)', x: 152.6 },
    { text: '(4)', x: 338.2 },
    { text: '(5)', x: 455.9 },
    { text: '(6)', x: 485.5 },
    { text: '(7)', x: 556.0 },
    { text: '(8)', x: 646.0 },
    { text: '(9)', x: 721.8 },
  ],
  numberBase: 168.3,
  bandB: { x1: 31.5, x2: 759, top: 436, bottom: 453.5, text: 'B.  PENGESAHAN MAJIKAN / WAKIL MAJIKAN', textX: 37.9, base: 449.5 },
  declaration: { x: 32.4, base: 463.3, size: 8 },
  /** Part B's lines: label x, baseline, and where the value starts. */
  sign: { x: 32.4, base: 483.5, text: 'Tandatangan: _______________________________' },
  date: { label: { x: 551.0, base: 483.5 }, dd: { x: 589.4, n: 2 }, mm: { x: 623.25, n: 2 }, yyyy: { x: 655.75, n: 4 }, pitch: 13.2, top: 477, h: 13 },
  fields: {
    name: { label: 'Nama Majikan/Nama Wakil Majikan:', x: 32.4, base: 511.5, valueX: 165 },
    company: { label: 'Nama Perusahaan:', x: 32.4, base: 527.5, valueX: 105 },
    kppn: { label: 'No. KPPN:', x: 32.4, base: 543.5, valueX: 75 },
    position: { label: 'Jawatan:', x: 364.9, base: 543.5, valueX: 400 },
    phone: { label: 'No. Telefon Pejabat/No. Telefon Bimbit:', x: 32.4, base: 559.5, valueX: 177 },
    fax: { label: 'No. Faks:', x: 362.0, base: 559.5, valueX: 400 },
    email: { label: 'E-mel :', x: 552.0, base: 559.5, valueX: 581 },
  },
  footer: { x: 160.9, base: 591.3, size: 8 },
  lembaran: { xRight: 759, base: 29.5, size: 8 },
} as const;

/** The sheet's ruled blocks equal the pagination's, or people would fall off the page. */
if (SIP_2_SHEET.table.rows !== SIP_2_ROWS_PER_PAGE) throw new Error('SIP 2: rows per page must equal the ruled blocks');

/** PERKESO's own wording, verbatim. Exported so the tests pin it. */
export const SIP_2_DECLARATION =
  'Saya mengesahkan bahawa tiada seorang pun pekerja perusahaan ini sebagaimana yang dinyatakan dalam seksyen 16 Akta telah tertinggal daripada senarai di atas.';
export const SIP_2_FOOTER =
  'Tandatangan tidak diperlukan sekiranya borang ini dihantar melalui medium elektronik tertakluk kepada pengesahan oleh PERKESO';

/** The heading band's labels, centred in their column unless `left` is given. Exported so each line is measured. */
const C = SIP_2_SHEET.columns;
export const SIP_2_HEADINGS: { key: string; x1: number; x2: number; left?: number; lines: { text: string; base: number }[] }[] = [
  { key: 'idType', x1: C[0], x2: C[1], lines: [{ text: 'Jenis', base: 120 }, { text: 'Kad', base: 129 }, { text: 'Pengenalan', base: 138 }] },
  { key: 'ic', x1: C[1], x2: C[2], lines: [{ text: 'No.Kad Pengenalan', base: 120 }] },
  { key: 'name', x1: C[2], x2: C[3], lines: [{ text: 'Nama Pekerja (seperti dalam Kad Pengenalan)', base: 120 }] },
  { key: 'gender', x1: C[3], x2: C[4], lines: [{ text: 'Jantina', base: 120 }, { text: '(L/P)', base: 129 }] },
  { key: 'race', x1: C[4], x2: C[5], lines: [{ text: 'Bangsa', base: 120 }] },
  { key: 'start', x1: C[5], x2: C[6], lines: [{ text: 'Tarikh Mula Kerja', base: 120 }] },
  { key: 'occupation', x1: C[6], x2: C[7], lines: [{ text: 'Pekerjaan', base: 120 }] },
  {
    key: 'wage',
    x1: C[7],
    x2: C[8],
    left: C[7] + 4,
    lines: [
      { text: 'Sila tandakan', base: 120 },
      { text: '(/) pekerja yang', base: 128 },
      { text: 'bergaji melebihi', base: 136 },
      { text: 'RM4,000.00', base: 144 },
      { text: 'sebulan', base: 152 },
    ],
  },
];
export const SIP_2_HEAD_SIZE = 7;

const BLUE = rgb(0, 0, 1);
const RULE = rgb(0.15, 0.32, 0.55);
const INK = rgb(0, 0, 0);
const WHITE = rgb(1, 1, 1);

/** WinAnsi-safe: typography folded, anything else outside Latin-1 as '?' (the 8A's documented rule). */
const safe = (s: string) =>
  (s ?? '')
    .replace(/[–—−]/g, '-')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');

/** A run of boxes given top-down, as the 8A's bottom-up `BoxRun`. */
const run = (x: number, pitch: number, n: number, top: number, h: number): BoxRun => ({ x, pitch, n, y: Y(top + h), h });

/** Board b8b9972e — what the PDF says about itself (its Subject). */
export function sip2Provenance(form: Pick<Sip2Form, 'periodKey'>): string {
  return (
    `Drawn by AI HR to the layout of PERKESO's Borang SIP 2 (2017); not a PERKESO-printed form. ` +
    `Details are taken from the employee records; nothing is filled in that the records do not hold. Bulan ${form.periodKey}.`
  );
}

/**
 * Draw the form. `opts.logo` is PERKESO's logo as PNG bytes (lib/agency-logo.ts `readPerkesoLogo()`), or
 * absent/null — the sheet is then the same, with the logo box empty.
 */
export async function renderSip2Pdf(form: Sip2Form, opts: { logo?: Uint8Array | null } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Borang SIP 2 — ${form.companyName} — ${form.periodKey}`);
  doc.setProducer('AI HR');
  doc.setSubject(sip2Provenance(form));
  doc.setKeywords(['PERKESO', 'SIP 2', 'Borang Pendaftaran Pekerja', `bulan ${form.periodKey}`]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const logo = await embedPerkesoLogo(doc, opts.logo, 'Borang SIP 2');
  const S = SIP_2_SHEET;

  for (const pageData of form.pages) {
    const page = doc.addPage([W, H]);
    const T = (s: string, x: number, base: number, size: number, f: PDFFont = font, color = INK) =>
      page.drawText(safe(s), { x, y: Y(base), size, font: f, color });
    /** Text inside [x1, x2], shrunk to fit (never cut). */
    const cell = (s: string, x1: number, x2: number, base: number, size: number, align: 'l' | 'c' = 'l', f: PDFFont = font) => {
      const v = safe(s).trim();
      if (!v) return;
      const sz = fitSize(v, x2 - x1 - 6, size, f);
      const w = f.widthOfTextAtSize(v, sz);
      page.drawText(v, { x: align === 'c' ? (x1 + x2 - w) / 2 : x1 + 3, y: Y(base), size: sz, font: f, color: INK });
    };
    const hline = (td: number, x1: number, x2: number, color = RULE) =>
      page.drawLine({ start: { x: x1, y: Y(td) }, end: { x: x2, y: Y(td) }, thickness: 0.75, color });
    const vline = (x: number, td1: number, td2: number) =>
      page.drawLine({ start: { x, y: Y(td1) }, end: { x, y: Y(td2) }, thickness: 0.75, color: RULE });
    const bar = (b: { x1: number; x2: number; top: number; bottom: number }) =>
      page.drawRectangle({ x: b.x1, y: Y(b.bottom), width: b.x2 - b.x1, height: b.bottom - b.top, color: BLUE });

    // ── Masthead ──────────────────────────────────────────────────────────────────────────────────────
    if (logo) {
      const fit = logo.scaleToFit(S.logo.w, S.logo.h);
      page.drawImage(logo, {
        x: S.logo.x + (S.logo.w - fit.width) / 2,
        y: Y(S.logo.top + S.logo.h) + (S.logo.h - fit.height) / 2,
        width: fit.width,
        height: fit.height,
      });
    }
    T(S.title.text, S.title.x, S.title.base, S.title.size, bold);
    T(S.subtitle.text, S.subtitle.x, S.subtitle.base, S.subtitle.size);
    T(S.rule.text, S.rule.x, S.rule.base, S.rule.size);
    T(S.regulation.text, S.regulation.cx - font.widthOfTextAtSize(S.regulation.text, S.regulation.size) / 2, S.regulation.base, S.regulation.size);
    {
      const l = `Lembaran ${pageData.sheet}/${pageData.of}`;
      T(l, S.lembaran.xRight - font.widthOfTextAtSize(l, S.lembaran.size), S.lembaran.base, S.lembaran.size);
    }
    bar(S.codeBar);
    T(S.codeBar.text, S.codeBar.textX, S.codeBar.base, 8, bold, WHITE);
    const code = run(S.codeBoxes.x, S.codeBoxes.pitch, S.codeBoxes.n, S.codeBoxes.top, S.codeBoxes.h);
    boxesIn(page, code);
    comb(page, form.employerCode, code, 8.5, font, 'left');
    bar(S.titleBar);
    T(S.titleBar.text, S.titleBar.textX, S.titleBar.base, 10, bold, WHITE);
    bar(S.bandA);
    T(S.bandA.text, S.bandA.textX, S.bandA.base, 10, bold, WHITE);

    // ── Part A: the heading band and the ten blocks ───────────────────────────────────────────────────
    const tb = S.table;
    const bottom = tb.headBottom + tb.rows * tb.pitch;
    for (const x of C) vline(x, tb.top, bottom);
    hline(tb.headBottom, tb.x1, tb.x2);
    for (const h of SIP_2_HEADINGS) {
      for (const l of h.lines) {
        const x = h.left ?? (h.x1 + h.x2) / 2 - font.widthOfTextAtSize(l.text, SIP_2_HEAD_SIZE) / 2;
        T(l.text, x, l.base, SIP_2_HEAD_SIZE);
      }
    }
    for (const n of S.numbers) T(n.text, n.x, S.numberBase, 8);

    for (let i = 0; i < tb.rows; i += 1) {
      const top = tb.headBottom + i * tb.pitch;
      const foot = top + tb.pitch;
      hline(foot, tb.x1, tb.x2);
      const ic = run(S.icBoxes.x, S.icBoxes.pitch, S.icBoxes.n, top + S.icBoxes.dy, S.icBoxes.h);
      const dob = run(S.dobBoxes.x, S.dobBoxes.pitch, S.dobBoxes.n, top + S.dobBoxes.dy, S.dobBoxes.h);
      const start = run(S.startBoxes.x, S.startBoxes.pitch, S.startBoxes.n, top + S.startBoxes.dy, S.startBoxes.h);
      boxesIn(page, ic);
      boxesIn(page, dob);
      boxesIn(page, start);
      if (i === 0) T('(3)', S.dobLabel.numX, top + S.dobLabel.dy, S.dobLabel.size);
      T('Tarikh Lahir', S.dobLabel.x, top + S.dobLabel.dy, S.dobLabel.size);
      for (const l of S.startLabels) T(l.text, l.x, top + S.startLabelDy, 6.5, italic);

      const r = pageData.rows[i];
      if (!r) continue; // an unused block asserts nothing
      const mid = top + tb.pitch / 2 + 3;
      cell(r.idType, C[0], C[1], mid, 7.5, 'c');
      comb(page, r.ic.replace(/[\s-]/g, ''), ic, 8.5, font, 'left');
      comb(page, r.dob, dob, 8.5, font, 'left');
      cell(r.name, C[2], C[3], mid, 8);
      cell(r.gender, C[3], C[4], mid, 8, 'c');
      cell(r.race, C[4], C[5], mid, 7, 'c');
      comb(page, r.startDate, start, 8.5, font, 'left');
      cell(r.occupation, C[6], C[7], mid, 7.5);
      if (r.overWageLine === 'yes') cell('/', C[7], C[8], mid + 1, 12, 'c', bold);
    }

    // ── Part B: the employer's declaration ────────────────────────────────────────────────────────────
    bar(S.bandB);
    T(S.bandB.text, S.bandB.textX, S.bandB.base, 10, bold, WHITE);
    T(SIP_2_DECLARATION, S.declaration.x, S.declaration.base, S.declaration.size);
    T(S.sign.text, S.sign.x, S.sign.base, 8);
    T('Tarikh :', S.date.label.x, S.date.label.base, 8);
    for (const part of [S.date.dd, S.date.mm, S.date.yyyy]) boxesIn(page, run(part.x, S.date.pitch, part.n, S.date.top, S.date.h));
    const F = S.fields;
    const value = (v: string, x: number, base: number, maxX: number) => {
      const t = safe(v).trim();
      if (t) page.drawText(t, { x, y: Y(base), size: fitSize(t, maxX - x, 8, font), font, color: INK });
    };
    for (const f of [F.name, F.company, F.kppn, F.position, F.phone, F.fax, F.email]) T(f.label, f.x, f.base, 8);
    value(form.signatoryName, F.name.valueX, F.name.base, 540);
    value(form.companyName, F.company.valueX, F.company.base, 540);
    value(form.signatoryIc, F.kppn.valueX, F.kppn.base, 355);
    value(form.signatoryPosition, F.position.valueX, F.position.base, 759);
    value(form.phone, F.phone.valueX, F.phone.base, 355);
    // No. Faks: no fax number is held — the box stays the employer's.
    value(form.email, F.email.valueX, F.email.base, 759);
    T(SIP_2_FOOTER, S.footer.x, S.footer.base, S.footer.size);
  }

  return doc.save();
}

/** The agency's boxes in its rule colour. */
function boxesIn(page: PDFPage, r: BoxRun) {
  for (let i = 0; i < r.n; i += 1) {
    page.drawRectangle({ x: r.x + i * r.pitch, y: r.y, width: r.pitch, height: r.h, borderColor: RULE, borderWidth: 0.75 });
  }
}

/** Filename: employer code + the month. */
export function sip2Filename(form: Sip2Form): string {
  const code = (form.employerCode || 'EMP').replace(/[^A-Za-z0-9]+/g, '');
  return `sip-2-${code}-${form.periodKey.replace('-', '')}.pdf`;
}

