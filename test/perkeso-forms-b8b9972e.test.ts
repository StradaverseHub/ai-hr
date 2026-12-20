/**
 * Board b8b9972e — PERKESO FORMS: the official logo on Borang 8A, 8B and the EIS (SIP) schedule, no footer of ours,
 * "Employee Registration Forms" gone, SIP 2 and SIP 2A as two independent forms, Back first on all five, and the
 * Detail Listing in place of the employee table under the preview. No database: the reads and the listings are
 * pinned against the scale fixture in test/perkeso-detail-listing-scale-b8b9972e.test.ts.
 *
 * Every name, code and number here is invented.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { AGENCY_LOGOS, PERKESO_LOGO_MIN_PX, PERKESO_LOGO_PATH, agencyLogoRefusal, pngSize } from '../lib/agency-logo';
import { KWSP_LOGO_MIN_PX, KWSP_LOGO_PATH, kwspLogoRefusal } from '../lib/kwsp-logo';
import { borang8AFrom } from '../lib/borang-8a';
import { BORANG_8A_SHEET, borang8AProvenance, renderBorang8APdf } from '../lib/borang-8a-pdf';
import { borang8BFrom } from '../lib/borang-8b';
import { BORANG_8B_SHEET, borang8BProvenance, renderBorang8BPdf } from '../lib/borang-8b-pdf';
import { sipFrom } from '../lib/sip-contribution';
import { SIP_SHEET, renderSipContributionPdf, sipContributionProvenance } from '../lib/sip-contribution-pdf';
import { SIP_2_ROWS_PER_PAGE, SIP_2_WAGE_LINE, missingSip2Header, sip2From, sip2Gender, sip2IdType, sip2OverWageLine } from '../lib/sip-2';
import { SIP_2_DECLARATION, SIP_2_FOOTER, SIP_2_HEADINGS, SIP_2_SHEET, renderSip2Pdf, sip2Filename, sip2Provenance } from '../lib/sip-2-pdf';
import { SIP_2A_ROWS_PER_PAGE, missingSip2aHeader, sip2aFrom, sip2aOverWageLine } from '../lib/sip-2a';
import { SIP_2A_DECLARATION, SIP_2A_FOOTER, SIP_2A_HEADINGS, SIP_2A_SHEET, renderSip2aPdf, sip2aFilename } from '../lib/sip-2a-pdf';
import { MY_PLANNED_FORMS, MY_REPORTS } from '../localization/my/reports';
import { borang8AListing, sipContributionListing } from '../localization/my/borang-8a-listing';
import { sip2Listing, sip2Report } from '../localization/my/sip-2';
import { sip2aListing, sip2aReport } from '../localization/my/sip-2a';

const ROOT = path.resolve(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
/** Source with block comments, JSX comments and whole-line `//` comments removed. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
const catalog = (l: string) => JSON.parse(read(`messages/${l}.json`));
const LOGO = new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/perkeso/perkeso-logo.png')));

type Drawn = { x: number; y: number; size: number; font: string; text: string };
type Sheet = { texts: Drawn[]; images: { w: number; h: number; x: number; y: number }[]; body: string };
/** Per page: every string drawn, every image placement (position and drawn size, in points) and the raw operators. */
function readPdf(buf: Buffer): Sheet[] {
  const OP = /\/(Helvetica(?:-Bold|-Oblique)?)-\d+ ([\d.]+) Tf[\s\S]{0,60}?1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm\s*<([0-9A-Fa-f]*)> Tj/g;
  const IMG = /1 0 0 1 (-?[\d.]+) (-?[\d.]+) cm\s*1 0 0 1 0 0 cm\s*([\d.]+) 0 0 ([\d.]+) 0 0 cm\s*1 0 0 1 0 0 cm\s*\/[\w-]+ Do/g;
  const pages: Sheet[] = [];
  for (const m of buf.toString('latin1').matchAll(/stream\r?\n/g)) {
    const start = m.index! + m[0].length;
    const end = buf.indexOf('endstream', start, 'latin1');
    let body: string;
    try {
      body = zlib.inflateSync(buf.subarray(start, end)).toString('latin1');
    } catch {
      continue;
    }
    if (!body.includes(' Tj')) continue;
    pages.push({
      texts: [...body.matchAll(OP)].map((t) => ({
        font: t[1],
        size: Number(t[2]),
        x: Number(t[3]),
        y: Number(t[4]),
        text: Buffer.from(t[5], 'hex').toString('latin1'),
      })),
      images: [...body.matchAll(IMG)].map((t) => ({ x: Number(t[1]), y: Number(t[2]), w: Number(t[3]), h: Number(t[4]) })),
      body,
    });
  }
  return pages;
}
/** The document's Subject and Keywords, as pdf-lib reads them back. */
const metadata = async (buf: Uint8Array) => {
  const doc = await PDFDocument.load(buf, { updateMetadata: false });
  return `${doc.getSubject() ?? ''} | ${doc.getKeywords() ?? ''}`;
};

const HEADER_8A = {
  employerCode: 'B3201005082P',
  mycoid: '201901000005',
  employerName: 'SYARIKAT CONTOH SDN BHD',
  employerAddress: 'NO 1 JALAN CONTOH\n50000 KUALA LUMPUR',
  contributionMonth: '07 / 2026',
  contributionPeriodKey: '2026-07',
  payrollPeriodKey: '2026-07',
  paymentDueDate: '15/08/2026',
};
const row8a = (i: number) => ({
  employmentId: `e${i}`,
  startDate: '',
  stopDate: '',
  status: '',
  ic: `90010110${String(5500 + i)}`,
  idKind: 'ic',
  icNumber: `90010110${String(5500 + i)}`,
  name: `CONTOH PEKERJA ${i}`,
  contribution: 39.75,
  eisEmployer: 7.9,
  eisEmployee: 7.9,
});
const SIP2_HEADER = {
  employerCode: 'B3201005082P',
  mycoid: '201901000005',
  companyName: 'SYARIKAT CONTOH SDN BHD',
  signatoryName: 'PENGURUS CONTOH',
  signatoryIc: '800101105555',
  signatoryPosition: 'PENGURUS',
  phone: '03-1234 5678',
  email: 'hr@contoh.test',
  periodKey: '2026-07',
};
const sip2Row = (i: number, over: Partial<Record<string, string>> = {}) => ({
  employmentId: `e${i}`,
  idType: 'MyKad',
  ic: `9001011055${String(i).padStart(2, '0')}`,
  dob: '15011990',
  name: `CONTOH PEKERJA ${i}`,
  gender: i % 2 ? 'P' : 'L',
  race: 'Melayu',
  startDate: '03072026',
  occupation: 'Eksekutif Akaun',
  overWageLine: i % 2 ? 'yes' : 'no',
  ...over,
});
const inBox = (img: { x: number; y: number; w: number; h: number }, box: { x: number; y: number; w: number; h: number }) =>
  img.x >= box.x - 0.01 && img.y >= box.y - 0.01 && img.x + img.w <= box.x + box.w + 0.01 && img.y + img.h <= box.y + box.h + 0.01;

describe('the PERKESO logo comes only from PERKESO\'s own file, through one agency-logo reader', () => {
  it('is the image PERKESO embeds in its own blank Borang 8A, committed unchanged and recorded in the README', () => {
    const sha = createHash('sha256').update(LOGO).digest('hex');
    expect(sha).toBe('4e1a74e079b3f2841e2522823768ea2c24ae64fc396a4efc38a79c544721884a');
    expect(pngSize(LOGO)).toEqual({ width: 92, height: 92 });
    expect(agencyLogoRefusal(LOGO, PERKESO_LOGO_MIN_PX)).toBeNull();
    const readme = read('assets/perkeso/README.md');
    for (const s of [
      sha,
      '816d2fbfe99b972398c801fb7c060c47c3fe2cbe9b7510328fcccb0ada4d58de',
      'https://www.perkeso.gov.my/images/borang/Borang%208A/Borang8A.pdf',
      '1 December 2026',
      '92 px',
      'assets/perkeso/perkeso-logo.png',
    ]) {
      expect(readme, s).toContain(s);
    }
    // The vendor sample's logo is not the source; the official PDFs themselves are not committed.
    expect(fs.readdirSync(path.join(ROOT, 'assets/perkeso')).sort()).toEqual(['README.md', 'perkeso-logo.png']);
  });

  it('one reader, a per-agency table: PERKESO at 92 px, KWSP unchanged at 180 px and its path', () => {
    expect(PERKESO_LOGO_PATH).toBe(path.join('assets', 'perkeso', 'perkeso-logo.png'));
    expect(PERKESO_LOGO_MIN_PX).toBe(92);
    expect(AGENCY_LOGOS.kwsp).toMatchObject({ path: KWSP_LOGO_PATH, minPx: KWSP_LOGO_MIN_PX });
    expect(KWSP_LOGO_MIN_PX).toBe(180);
    // The same bytes, judged by each agency's own minimum: KWSP refuses a 92 px mark it would print too small.
    expect(kwspLogoRefusal(LOGO)).toMatch(/at least 180 px/);
    expect(agencyLogoRefusal(LOGO, 93)).toMatch(/at least 93 px/);
    // The full structure check is the shared one: truncated and damaged files never reach pdf-lib.
    expect(agencyLogoRefusal(LOGO.slice(0, 60), 92)).toBe('the PNG file is truncated');
    const flipped = new Uint8Array(LOGO);
    flipped[40] ^= 0xff;
    expect(agencyLogoRefusal(flipped, 92)).toMatch(/damaged/);
    expect(agencyLogoRefusal(new Uint8Array(30), 92)).toBe('not a PNG file');
    expect(code('lib/kwsp-logo.ts')).toContain("from './agency-logo'");
    expect(code('lib/kwsp-logo.ts')).not.toMatch(/readFileSync|inflateSync/);
  });

  it('is read by the five PERKESO PDF routes and handed to renderers that never touch the disk', () => {
    for (const [route, call] of [
      ['app/payroll/borang-8a/pdf/route.ts', 'renderBorang8APdf(loaded.form, { logo: readPerkesoLogo() })'],
      ['app/payroll/borang-8b/pdf/route.ts', 'renderBorang8BPdf(loaded.form, { logo: readPerkesoLogo() })'],
      ['app/payroll/sip-contribution/pdf/route.ts', 'renderSipContributionPdf(loaded.form, { logo: readPerkesoLogo() })'],
      ['app/payroll/sip-2/pdf/route.ts', 'renderSip2Pdf(loaded.form, { logo: readPerkesoLogo() })'],
      ['app/payroll/sip-2a/pdf/route.ts', 'renderSip2aPdf(loaded.form, { logo: readPerkesoLogo() })'],
    ] as const) {
      const src = code(route);
      expect(src, route).toContain("import { readPerkesoLogo } from '@/lib/agency-logo';");
      expect(src, route).toContain(call);
      expect(src, route).not.toContain('kwsp-logo');
    }
    for (const lib of ['lib/borang-8a-pdf.ts', 'lib/borang-8b-pdf.ts', 'lib/sip-contribution-pdf.ts', 'lib/sip-2-pdf.ts', 'lib/sip-2a-pdf.ts']) {
      expect(code(lib), lib).not.toMatch(/node:fs|readFileSync|agency-logo|kwsp-logo/);
    }
  });
});

describe('Borang 8A and 8B: the logo where PERKESO prints it, the corner marks, no footer of ours', () => {
  const box = BORANG_8A_SHEET.logo;
  it('measures the logo box and the corner marks off PERKESO\'s own page 1', () => {
    expect(box).toEqual({ x: 68.64, y: 770.16, w: 46.08, h: 46.08 });
    // Top left: left of the masthead, above the header frame.
    expect(box.y).toBeGreaterThan(BORANG_8A_SHEET.header.top);
    expect(box.x + box.w).toBeLessThan(182.9);
    expect(BORANG_8A_SHEET.cornerMarks.lines).toHaveLength(8);
    // 8B: the reporter's own Borang8B_final.pdf places the same box and the same marks.
    expect(BORANG_8B_SHEET.logo).toEqual(box);
    expect(BORANG_8B_SHEET.cornerMarks).toEqual(BORANG_8A_SHEET.cornerMarks);
  });

  it('Borang 8A: draws PERKESO\'s logo on EVERY sheet, in its box, in proportion; without it the sheet is otherwise identical', async () => {
    const form = borang8AFrom({ header: HEADER_8A, rows: Array.from({ length: 45 }, (_, i) => row8a(i)) });
    expect(form.pages).toHaveLength(3);
    const pdf = await renderBorang8APdf(form, { logo: LOGO });
    const withLogo = readPdf(Buffer.from(pdf));
    const without = readPdf(Buffer.from(await renderBorang8APdf(form)));
    expect(withLogo).toHaveLength(3);
    for (const [n, sheet] of withLogo.entries()) {
      expect(sheet.images, `sheet ${n + 1}`).toHaveLength(1);
      const img = sheet.images[0];
      expect(img.w / img.h).toBeCloseTo(1, 3);
      expect(inBox(img, box), `sheet ${n + 1} logo in its box`).toBe(true);
      // PERKESO's own print size: the whole box.
      expect(img.w).toBeCloseTo(46.08, 2);
      expect(sheet.texts).toEqual(without[n].texts);
      expect(without[n].images).toEqual([]);
      // The four corner marks, 2.16pt strokes, on every sheet, with or without the logo.
      for (const s of [sheet, without[n]]) {
        expect(s.body).toContain('25.2 798.79 m');
        expect(s.body).toContain('569.64 25.41 m');
        expect((s.body.match(/2\.16 w/g) ?? []).length).toBe(8);
      }
    }
    // Embedded ONCE for the whole form.
    expect(Buffer.from(pdf).toString('latin1').match(/\/Subtype\s*\/Image/g)).toHaveLength(1);
  });

  it('Borang 8A and 8B: no small print of ours at the foot; the PDF says what it is in its Subject and Keywords', async () => {
    const OURS = /Susun atur kami|Our own drawing|Our own layout|bukan borang rasmi|not the agency/i;
    const a = await renderBorang8APdf(borang8AFrom({ header: HEADER_8A, rows: [row8a(1)] }), { logo: LOGO });
    const b = await renderBorang8BPdf(borang8BFrom({ ...HEADER_8A, signatoryName: 'PENGURUS', signatoryPhone: '03-1234' }), { logo: LOGO });
    for (const [label, pdf, provenance] of [
      ['8A', a, borang8AProvenance({ contributionMonth: '07 / 2026', payrollPeriodKey: '2026-07' })],
      ['8B', b, borang8BProvenance({ contributionMonth: '07 / 2026' })],
    ] as const) {
      const [sheet] = readPdf(Buffer.from(pdf));
      expect(sheet.texts.map((t) => t.text).join(' | '), label).not.toMatch(OURS);
      // Nothing drawn below the corner marks' row at the foot (the old provenance lines sat at y 33 and lower).
      expect(sheet.texts.filter((t) => t.y < 40), label).toEqual([]);
      expect(provenance).toMatch(/not a PERKESO-printed form/);
      expect(await metadata(pdf), label).toContain(provenance);
      expect(await metadata(pdf), label).toContain('PERKESO');
      expect(sheet.images, label).toHaveLength(1);
      expect(inBox(sheet.images[0], box), label).toBe(true);
    }
    // The OCR form ids stay off the page.
    for (const f of ['lib/borang-8a-pdf.ts', 'lib/borang-8b-pdf.ts']) expect(code(f)).not.toMatch(/2346249101|7459249910|3659249109|2076249910/);
  });

  it('the EIS (SIP) schedule: the logo top left with the masthead to its right, rows per page unchanged, no footer', async () => {
    const rows = Array.from({ length: 31 }, (_, i) => ({ employmentId: `e${i}`, employerCode: 'B3201005082P', ic: `9001011055${i}`, name: `CONTOH ${i}`, contributionMonth: '072026', contribution: 15.8 }));
    const form = sipFrom({ header: { employerCode: 'B3201005082P', employerName: 'SYARIKAT CONTOH SDN BHD', contributionMonth: '072026', contributionPeriodKey: '2026-07', payrollPeriodKey: '2026-07' }, rows });
    const pdf = await renderSipContributionPdf(form, { logo: LOGO });
    const sheets = readPdf(Buffer.from(pdf));
    expect(sheets).toHaveLength(2);
    for (const sheet of sheets) {
      expect(sheet.images).toHaveLength(1);
      const L = SIP_SHEET.logo;
      expect(inBox(sheet.images[0], { x: L.x, y: L.y, w: L.w, h: L.h })).toBe(true);
      const masthead = sheet.texts.find((t) => t.text === 'PERTUBUHAN KESELAMATAN SOSIAL')!;
      expect(masthead.x, 'the masthead is right of the logo').toBeGreaterThan(sheet.images[0].x + sheet.images[0].w);
      // The logo stays clear of the employer block below it.
      expect(sheet.images[0].y).toBeGreaterThan(SIP_SHEET.employer.top);
      expect(sheet.texts.map((t) => t.text).join(' | ')).not.toMatch(/Our own layout|Susun atur kami/);
    }
    expect(sipContributionProvenance(form)).toMatch(/not a PERKESO-printed form/);
    expect(MY_REPORTS.find((r) => r.id === 'my.sip-contribution')!.fidelity).toBe('figures');
  });
});

describe('the shelf: Employee Registration Forms gone, SIP 2 and SIP 2A as two forms that never cross', () => {
  it('plans neither card any more, and registers two separate entries with their own read, preview and listing', () => {
    const planned = MY_PLANNED_FORMS.map((p) => p.id);
    expect(planned).not.toContain('perkeso.employee-registration');
    expect(planned).not.toContain('perkeso.sip-2');
    const s2 = MY_REPORTS.find((r) => r.id === 'my.sip-2')!;
    const s2a = MY_REPORTS.find((r) => r.id === 'my.sip-2a')!;
    expect(s2).toMatchObject({ cadence: 'event', scope: 'period', periodKind: 'month', fidelity: 'agency-layout', outputs: ['pdf', 'print'], shelfOrder: 5, preview: { action: '/payroll/sip-2/preview' }, descriptionKey: 'desc_sip_2' });
    expect(s2a).toMatchObject({ cadence: 'event', scope: 'period', periodKind: 'month', fidelity: 'agency-layout', outputs: ['pdf', 'print'], shelfOrder: 6, preview: { action: '/payroll/sip-2a/preview' }, descriptionKey: 'desc_sip_2a' });
    for (const r of [s2, s2a]) {
      expect(r.runSelection).toBeUndefined();
      expect(r.submission).toEqual({ body: 'perkeso', agency: 'PERKESO', channel: 'PERKESO ASSIST', dueDayOfNextMonth: null });
    }
    expect(s2.label).toBe('Borang SIP 2 — Borang Pendaftaran Pekerja (PERKESO)');
    expect(s2a.label).toBe('Borang SIP 2A — Borang Pemberitahuan Pekerja (PERKESO)');
    // Their own generators and listings — never each other's.
    expect(s2.generate).toBe(sip2Report);
    expect(s2a.generate).toBe(sip2aReport);
    expect(s2.listing).toBe(sip2Listing);
    expect(s2a.listing).toBe(sip2aListing);
    expect(s2.generate).not.toBe(s2a.generate);
    expect(MY_REPORTS.find((r) => r.id === 'my.borang-8a')!.listing).toBe(borang8AListing);
    expect(MY_REPORTS.find((r) => r.id === 'my.sip-contribution')!.listing).toBe(sipContributionListing);
    // 8B has no employee lines, so no Detail Listing; the combined return is untouched.
    expect(MY_REPORTS.find((r) => r.id === 'my.borang-8b')!.listing).toBeUndefined();
    expect(MY_REPORTS.find((r) => r.id === 'my.socso-eis')!.listing).toBeUndefined();
  });

  it('keeps the two forms apart in code: models, reads, renderers and routes never import the other form', () => {
    expect(code('lib/sip-2.ts')).not.toMatch(/sip-2a/);
    expect(code('lib/sip-2-pdf.ts')).not.toMatch(/sip-2a/);
    expect(code('lib/sip-2a.ts')).not.toMatch(/from '\.\/sip-2'/);
    expect(code('lib/sip-2a-pdf.ts')).not.toMatch(/from '\.\/sip-2'|from '\.\/sip-2-pdf'/);
    expect(code('localization/my/sip-2.ts')).not.toMatch(/sip-2a/);
    expect(code('localization/my/sip-2a.ts')).not.toMatch(/lib\/sip-2'/);
    expect(code('app/payroll/sip-2/pdf/route.ts')).not.toMatch(/sip-2a|Sip2a/);
    expect(code('app/payroll/sip-2a/pdf/route.ts')).toMatch(/renderSip2aPdf/);
    expect(code('app/payroll/sip-2a/pdf/route.ts')).not.toMatch(/renderSip2Pdf|loadSip2\(/);
    expect(code('app/payroll/sip-registration/shared.ts')).toContain("reportPreview(s, { companyId: p.companyId, reportId, periodKey: p.periodKey })");
    expect(code('app/payroll/sip-2/preview/page.tsx')).toContain("which: 'sip2'");
    expect(code('app/payroll/sip-2a/preview/page.tsx')).toContain("which: 'sip2a'");
  });

  it('retires the four card keys in every locale, and every new key exists in every locale', () => {
    const en = catalog('en');
    for (const l of LOCALES) {
      const c = catalog(l);
      for (const k of ['planned_perkeso_employee_registration', 'planned_perkeso_employee_registration_hint', 'planned_perkeso_sip_2', 'planned_perkeso_sip_2_hint']) {
        expect(c.payroll.statutoryForms[k], `${l} ${k}`).toMatch(/^\[retired b8b9972e — /);
      }
      for (const k of ['desc_sip_2', 'desc_sip_2a']) expect(c.payroll.statutoryForms[k], `${l} ${k}`).toBeTruthy();
      for (const ns of ['sipRegistration', 'perkesoListing'] as const) {
        expect(Object.keys(c.payroll[ns]).sort(), `${l} ${ns}`).toEqual(Object.keys(en.payroll[ns]).sort());
      }
      for (const ns of ['borang8a', 'sipContribution'] as const) {
        expect(c.payroll[ns].detailListing, `${l} ${ns}`).toBeTruthy();
        expect(c.payroll[ns].detailListingHint, `${l} ${ns}`).toBeTruthy();
      }
    }
    // Every key the new screens render resolves.
    for (const [file, ns] of [
      ['app/payroll/sip-registration/preview.tsx', 'sipRegistration'],
      ['app/payroll/perkeso-listing/listing.tsx', 'perkesoListing'],
    ] as const) {
      for (const m of code(file).matchAll(/\bt\('([a-zA-Z0-9_]+)'/g)) expect(en.payroll[ns][m[1]], `${ns}.${m[1]}`).toBeTruthy();
    }
    for (const k of ['title2', 'title2a', 'notArtwork2', 'notArtwork2a', 'who2', 'who2a']) expect(en.payroll.sipRegistration[k], k).toBeTruthy();
    for (const k of ['title8a', 'titleSip', 'titleSip2', 'titleSip2a']) expect(en.payroll.perkesoListing[k], k).toBeTruthy();
  });

  it('registers the six new pages in the access matrix, the destinations and the read budgets', () => {
    const perms = read('lib/permissions.ts');
    const dest = read('lib/product-context/destinations.ts');
    const budgets = JSON.parse(read('test/read-cost-ratchets/read-budget-registry.json'));
    for (const p of ['/payroll/sip-2/preview', '/payroll/sip-2a/preview', '/payroll/borang-8a/listing', '/payroll/sip-contribution/listing', '/payroll/sip-2/listing', '/payroll/sip-2a/listing']) {
      expect(perms, p).toContain(`'${p}',`);
      expect(dest, p).toContain(`['${p}','admin','payroll']`);
      expect(fs.existsSync(path.join(ROOT, `app${p}/page.tsx`)), p).toBe(true);
      expect(fs.existsSync(path.join(ROOT, `app${p}/loading.tsx`)), p).toBe(true);
      expect(budgets[`app${p}/page.tsx`], p).toBe('test/perkeso-detail-listing-scale-b8b9972e.test.ts');
      expect(code(`app${p}/page.tsx`), p).toContain('await scopedAdmin()');
    }
  });
});

describe('Borang SIP 2: its own model and drawing, measured off PERKESO\'s 2017 file', () => {
  it('maps the records to the form\'s boxes, and leaves a box empty rather than invent it', () => {
    expect(sip2IdType('ic')).toBe('MyKad');
    expect(sip2IdType('mypr')).toBe('MyPR');
    expect(sip2IdType('passport')).toBe('Pasport');
    expect(sip2IdType(null)).toBe('');
    expect(sip2Gender('male')).toBe('L');
    expect(sip2Gender('female')).toBe('P');
    expect(sip2Gender('undisclosed')).toBe('');
    expect(SIP_2_WAGE_LINE).toBe(4000);
    expect(sip2OverWageLine(4000)).toBe('no');
    expect(sip2OverWageLine(4000.01)).toBe('yes');
    expect(sip2OverWageLine(null)).toBe('');
    expect(missingSip2Header({ ...SIP2_HEADER, employerCode: ' ' })).toEqual(['employerCode']);
    expect(missingSip2Header(SIP2_HEADER)).toEqual([]);
    const form = sip2From({ header: SIP2_HEADER, rows: Array.from({ length: 23 }, (_, i) => sip2Row(i)) });
    expect(SIP_2_ROWS_PER_PAGE).toBe(10);
    expect(form.pages.map((p) => [p.sheet, p.of, p.rows.length])).toEqual([[1, 3, 10], [2, 3, 10], [3, 3, 3]]);
    expect(sip2From({ header: SIP2_HEADER, rows: [] }).pages).toEqual([{ sheet: 1, of: 1, rows: [] }]);
    expect(sip2Filename(form)).toBe('sip-2-B3201005082P-202607.pdf');
  });

  it('draws PERKESO\'s titles, all nine columns, the section 16 declaration and the footer, on landscape Letter', async () => {
    const pdf = await renderSip2Pdf(sip2From({ header: SIP2_HEADER, rows: Array.from({ length: 12 }, (_, i) => sip2Row(i)) }), { logo: LOGO });
    const sheets = readPdf(Buffer.from(pdf));
    expect(sheets).toHaveLength(2);
    expect((await PDFDocument.load(pdf)).getPage(0).getSize()).toEqual({ width: 792, height: 612 });
    const [sheet] = sheets;
    const text = sheet.texts.map((t) => t.text);
    for (const s of ['BORANG SIP 2', 'BORANG PENDAFTARAN PEKERJA', 'PERATURAN-PERATURAN SISTEM INSURANS PEKERJAAN (PENDAFTARAN DAN CARUMAN) 2017', '(Peraturan 4)',
      'NO KOD MAJIKAN / MyCoID', 'BORANG SIP 2- PENDAFTARAN PEKERJA', 'A.  BUTIRAN PEKERJA', 'B.  PENGESAHAN MAJIKAN / WAKIL MAJIKAN', SIP_2_DECLARATION, SIP_2_FOOTER,
      'Lembaran 1/2', 'Jantina', 'Bangsa', 'Tarikh Mula Kerja', 'Pekerjaan', 'RM4,000.00', '(5)', '(6)', '(7)', 'Tarikh :']) {
      expect(text, s).toContain(s);
    }
    expect(SIP_2_DECLARATION).toContain('seksyen 16 Akta');
    for (const h of SIP_2_HEADINGS) expect(h.lines.length, h.key).toBeGreaterThan(0);
    // The person's values, from the row; the declaration's values, from the header.
    for (const s of ['CONTOH PEKERJA 0', 'MyKad', 'L', 'Melayu', 'Eksekutif Akaun', 'PENGURUS CONTOH', 'SYARIKAT CONTOH SDN BHD', '800101105555', 'hr@contoh.test']) {
      expect(text, s).toContain(s);
    }
    // One digit per box for the IC, the date of birth and the start date.
    expect(text.filter((t) => t === '9').length).toBeGreaterThan(10);
    // The tick only where the wage is over the line: rows 1, 3, 5, 7, 9 on sheet 1.
    expect(text.filter((t) => t === '/').length).toBe(5);
    // PERKESO's logo, in this form's own logo box.
    const L = SIP_2_SHEET.logo;
    expect(sheet.images).toHaveLength(1);
    expect(inBox(sheet.images[0], { x: L.x, y: 612 - L.top - L.h, w: L.w, h: L.h })).toBe(true);
    expect(sip2Provenance({ periodKey: '2026-07' })).toMatch(/not a PERKESO-printed form/);
  });

  it('prints an empty box, never a guess, for what the records do not hold', async () => {
    const pdf = await renderSip2Pdf(
      sip2From({ header: { ...SIP2_HEADER, signatoryIc: '', email: '' }, rows: [sip2Row(1, { ic: '', idType: '', dob: '', gender: '', race: '', occupation: '', overWageLine: '' })] }),
    );
    const [sheet] = readPdf(Buffer.from(pdf));
    const text = sheet.texts.map((t) => t.text);
    expect(text).toContain('CONTOH PEKERJA 1');
    for (const s of ['MyKad', 'Melayu', 'Eksekutif Akaun', '/']) expect(text, s).not.toContain(s);
    expect(sheet.images).toEqual([]);
  });
});

describe('Borang SIP 2A: its own model and drawing — fewer columns, the section 17 declaration', () => {
  it('has no gender, race or start date, and its own declaration', async () => {
    expect(SIP_2A_ROWS_PER_PAGE).toBe(10);
    expect(SIP_2A_DECLARATION).toContain('seksyen 17 Akta');
    expect(SIP_2A_DECLARATION).not.toBe(SIP_2_DECLARATION);
    expect(SIP_2A_FOOTER).toBe(SIP_2_FOOTER);
    expect(SIP_2A_SHEET.columns).toEqual([31.5, 78.5, 262, 443, 612, 759]);
    expect(SIP_2A_HEADINGS.map((h) => h.key)).toEqual(['idType', 'ic', 'name', 'occupation', 'wage']);
    expect(missingSip2aHeader({ ...SIP2_HEADER, companyName: '' })).toEqual(['companyName']);
    expect(sip2aOverWageLine(5000)).toBe('yes');
    const form = sip2aFrom({ header: SIP2_HEADER, rows: Array.from({ length: 3 }, (_, i) => sip2Row(i)) });
    expect(Object.keys(form.pages[0].rows[0]).sort()).toEqual(['dob', 'employmentId', 'ic', 'idType', 'name', 'occupation', 'overWageLine']);
    expect(sip2aFilename(form)).toBe('sip-2a-B3201005082P-202607.pdf');
    const pdf = await renderSip2aPdf(form, { logo: LOGO });
    const [sheet] = readPdf(Buffer.from(pdf));
    const text = sheet.texts.map((t) => t.text);
    for (const s of ['BORANG SIP 2A', 'BORANG PEMBERITAHUAN PEKERJA', 'BORANG SIP 2A - PENDAFTARAN PEKERJA', SIP_2A_DECLARATION, SIP_2A_FOOTER, 'Pekerjaan', '(8)', '(9)', 'Lembaran 1/1']) {
      expect(text, s).toContain(s);
    }
    for (const s of ['Jantina', 'Bangsa', 'Tarikh Mula Kerja', '(5)', '(6)', '(7)', 'BORANG PENDAFTARAN PEKERJA', SIP_2_DECLARATION, 'Melayu']) {
      expect(text, s).not.toContain(s);
    }
    expect(sheet.images).toHaveLength(1);
  });
});

describe('Back first on all five, and the Detail Listing instead of the table under the form', () => {
  it('every PERKESO preview puts Back first, to the criteria step, labelled "Back"', () => {
    for (const f of ['app/payroll/borang-8a/preview/page.tsx', 'app/payroll/borang-8b/preview/page.tsx', 'app/payroll/sip-contribution/preview/page.tsx', 'app/payroll/sip-registration/preview.tsx']) {
      const src = code(f);
      expect(src, f).toContain('backPlacement="leading"');
      expect(src, f).toContain("tf('viewer_back')");
      expect(src, f).not.toContain("t('viewerBack')");
      expect(src, f).toContain('criteriaReturnHref(');
    }
  });

  it('the 8A and SIP previews no longer print the employee table; they link to the Detail Listing with the same query', () => {
    for (const [f, listing] of [
      ['app/payroll/borang-8a/preview/page.tsx', 'const listingHref = `/payroll/borang-8a/listing?${documentQuery}`;'],
      ['app/payroll/sip-contribution/preview/page.tsx', 'const listingHref = `/payroll/sip-contribution/listing?${documentQuery}`;'],
    ] as const) {
      const src = code(f);
      expect(src, f).toContain(listing);
      expect(src, f).toContain('data-detail-listing');
      expect(src, f).not.toContain('<table');
      expect(src, f).not.toContain("t('scheduleTitle')");
      // The reconciliation strip stays.
      expect(src, f).toContain("t('reconTitle')");
    }
    expect(code('app/payroll/sip-registration/preview.tsx')).toContain('const listingHref = `${f.base}/listing?${documentQuery}`;');
    // 8B has no employee lines: no Detail Listing.
    expect(code('app/payroll/borang-8b/preview/page.tsx')).not.toContain('listing');
  });

  it('one listing screen for the four forms, on the shared StatutoryDetailListing, paged by key, Back to the preview', () => {
    const src = code('app/payroll/perkeso-listing/listing.tsx');
    expect(src).toContain('<StatutoryDetailListing<ReportListingRow>');
    expect(src).toContain('back={{ href: previewHref, label: t(\'back\') }}');
    expect(src).toContain('parseKeysetPageQuery(');
    expect(src).toContain('keysetPageState(');
    expect(src).toContain('reportListing(s, {');
    expect(src).not.toMatch(/paginateRows|parsePageQuery\(/);
    for (const [page, form] of [
      ['app/payroll/borang-8a/listing/page.tsx', "form: '8a'"],
      ['app/payroll/sip-contribution/listing/page.tsx', "form: 'sip'"],
      ['app/payroll/sip-2/listing/page.tsx', "form: 'sip2'"],
      ['app/payroll/sip-2a/listing/page.tsx', "form: 'sip2a'"],
    ] as const) {
      expect(code(page), page).toContain(form);
    }
    // The pack reads page in SQL through the forms' own derivation.
    const reads = code('localization/my/borang-8a-listing.ts');
    expect(reads).toContain('borang8AReportIn(tx,');
    expect(reads).toContain('{ employmentIds: page.ids }');
    expect(code('localization/my/perkeso-keyset.ts')).toContain('keysetSlice(');
    expect(code('localization/my/borang-8a.ts')).toContain('return withTenant(ctx, (tx) => borang8AReportIn(tx, params));');
  });
});
