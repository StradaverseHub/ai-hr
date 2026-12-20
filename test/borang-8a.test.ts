/**
 * 8ca344bf — BORANG 8A (PERKESO monthly contribution schedule).
 *
 * ⚠️ WHAT THIS FILE CANNOT SEE, NAMED HERE BECAUSE ITS ABSENCE NEARLY FILED A WRONG FORM (r227). Every
 * assertion below is DB-FREE — it pins the rules against hand-built rows — so nothing here exercises a
 * payroll run, and until r227 nothing anywhere exercised a SECOND run of the same month against this
 * form. `createAdditionalRun` appeared zero times in this file, test/borang-a.test.ts,
 * test/kwsp-borang-a-file.test.ts, test/socso-eis-file.test.ts and test/cp39-form.test.ts. A bonus run's
 * zero-value payslip carries a full month's wage in `bases.socsoEis`, and until r372 the read SUMMED the
 * bases across the month's runs — so an extra run put the month's wage in the salary box TWICE, and a
 * fully green suite said nothing. That case now lives in test/borang-8a-report.test.ts ("an additional run
 * and the SOCSO salary column"), which is where it can run a kernel; it cannot live here, and that is the
 * point of the note.
 *
 * ⚠️ r372 FIXED THAT, SO THE SENTENCE ABOVE IS HISTORY AND IS KEPT AS HISTORY. The read now takes the
 * month's wage ONCE, from the greatest `run_seq` (localization/my/statutory-month-wage.ts, item d4f6848f);
 * every contribution amount was left exactly as it was, and nothing printed on the paper Borang 8A moved
 * at all — the salary base has no column on it. What has NOT changed is the reason this note exists: a
 * DB-free file still cannot see a second run of a month.
 *
 * WHAT THIS FILE IS FOR, IN ONE SENTENCE: the two dating rules, the page totals, and the four places the
 * form could quietly stop being the form. Everything here fails SILENTLY in production if it regresses —
 * a Borang 8A stamped with the wrong month, or with a page total that does not add up, downloads exactly
 * like a correct one and is discovered at a PERKESO counter.
 *
 * THE SPECIMEN IS NOT AN ARITHMETIC FIXTURE, and nothing below treats it as one. The reporter's attachment
 * (a completed Borang 8A produced by another vendor's DevExpress engine, not PERKESO artwork) shows
 * 202.35 against a wage that does not reconcile to it under the current PERKESO table on either a
 * SOCSO-only or a SOCSO+EIS reading. It was used for the LAYOUT and for the two dating rules — which are
 * exactly what is pinned here — and for nothing else.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Borang8AMycoidNotice, Borang8AOneLineNotice, Borang8AUnfinishedNames } from '../app/payroll/borang-8a/notices';
import { isUnfinishedPersonName } from '../lib/unfinished-name';
import {
  BORANG_8A_HEADER_KEYS,
  BORANG_8A_STATUS_PARAM_PREFIX,
  applyStatusOverrides,
  borang8AFrom,
  borang8ATextExport,
  contributionMonthLabel,
  contributionPeriodFor,
  fallsInMonth,
  formDate,
  missingBorang8AHeader,
  money,
  paginateBorang8A,
  paymentDueDateFor,
  splitRmSen,
  statusOverridesFrom,
  type Borang8ARow,
} from '../lib/borang-8a';
// 9c8dad7a — the OTHER form's rule, imported rather than restated. See the note above
// `kwspContributionPeriodFor` below: the joint assertion is worthless if this file owns both halves.
import { epfContributionPeriodFor } from '../lib/borang-a';
import { MY_REPORTS } from '../localization/my/reports';
import { BORANG_8A_COLUMNS } from '../localization/my/borang-8a';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  BORANG_8A_HEADINGS,
  BORANG_8A_HEAD_SIZE,
  BORANG_8A_NAME_CELL,
  BORANG_8A_SHEET,
  BORANG_8A_STATUS_HEAD,
  borang8AFilename,
  borang8ANameLines,
  renderBorang8APdf,
} from '../lib/borang-8a-pdf';
import { submissionDueFor } from '../core/reporting';
import { PERKESO_FILE_LINE_LENGTH } from '../lib/perkeso-socso-file';
import { REGISTERED_ROUTES } from '../lib/permissions';
import en from '../messages/en.json';

const ROOT = path.resolve(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
/**
 * Source with its PROSE removed, for the assertions that say "this file must not mention X".
 *
 * These files document exactly what they refuse to do — `shared.ts` explains that `app/` never names
 * `localization/my`, and the review screen explains that a DISABLED button is still a button. Scanning
 * the raw text would make an honest comment fail the test the comment exists to reinforce, and the only
 * fix would be to delete the explanation. Same stripper test/statutory-forms-page.test.ts uses: block
 * comments go (JSDoc and braced JSX comments alike) and only WHOLE-LINE `//` comments go, so a URL inside
 * a string survives.
 */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');

const LIB = read('lib/borang-8a.ts');
const READ_SRC = read('localization/my/borang-8a.ts');
const PDF_SRC = read('lib/borang-8a-pdf.ts');
const SHARED = read('app/payroll/borang-8a/shared.ts');
const PREVIEW = read('app/payroll/borang-8a/preview/page.tsx');
const PDF_ROUTE = read('app/payroll/borang-8a/pdf/route.ts');
const TEXT_ROUTE = read('app/payroll/borang-8a/text/route.ts');
// Comment-stripped, for the "must NOT contain" assertions only. See `code` above.
const SHARED_CODE = code('app/payroll/borang-8a/shared.ts');
const PREVIEW_CODE = code('app/payroll/borang-8a/preview/page.tsx');
const PDF_ROUTE_CODE = code('app/payroll/borang-8a/pdf/route.ts');
const TEXT_ROUTE_CODE = code('app/payroll/borang-8a/text/route.ts');

const row = (p: Partial<Borang8ARow> & { employmentId: string; contribution: number }): Borang8ARow => ({
  startDate: '',
  stopDate: '',
  status: '',
  ic: '860208105128',
  // r418 — which document `ic` is, and the stored IC field the ASSIST file reads. A citizen: the same number.
  idKind: 'ic',
  icNumber: '860208105128',
  name: 'ANG PEI YEE',
  // 18c1d92b — the upload file's fields. Defaulted here so every existing case keeps describing the
  // PRINTED form (which does not carry them) without restating five zeros it does not care about.
  socsoEmployer: 0,
  socsoEmployee: 0,
  eisEmployer: 0,
  eisEmployee: 0,
  wage: null,
  // r296 — the SKBBK leg joined them, for the same reason and with the same default.
  skbbk: 0,
  ...p,
});

/**
 * THE KWSP RULE — NOW THE REAL ONE, IMPORTED, WHICH IS WHAT THIS SEAT WAS HELD FOR.
 *
 * r193 could only write a LOCAL copy of the +1 rule here, because the EPF Borang A did not exist yet, and
 * said in as many words: "WHEN BORANG A IS BUILT, DELETE THIS AND IMPORT ITS OWN EXPORTED RULE. A test
 * that states both sides itself can only ever prove the two sides of ITSELF differ." r194 built it
 * (9c8dad7a), so the placeholder is gone and the joint assertion below now compares two rules that two
 * different modules actually use in production.
 *
 * The fact both sides encode, unchanged: the reporter's own two attachments both come off the JULY 2026
 * payroll. The SOCSO one is stamped 07/2026; the EPF one is stamped 08/2026.
 */
const kwspContributionPeriodFor = epfContributionPeriodFor;

describe('the no-offset rule', () => {
  /**
   * The case a copied `+1` breaks most visibly is December, because it also rolls the YEAR — a Borang 8A
   * for December 2026 stamped 01/2027 is filed against the wrong year, not just the wrong month.
   */
  it.each([
    ['2026-01', '2026-01'],
    ['2026-07', '2026-07'],
    ['2026-11', '2026-11'],
    ['2026-12', '2026-12'],
    ['2027-01', '2027-01'],
  ])('a %s payroll produces a %s contribution month, with no shift', (payroll, expected) => {
    expect(contributionPeriodFor(payroll)).toBe(expected);
  });

  it('refuses a period that is not YYYY-MM rather than reading it as a batch key', () => {
    // "2026-13" would otherwise sail through and produce a plausible-looking EMPTY form.
    for (const bad of ['2026-13', '2026-00', '202607', '2026-7', '', 'abcd-ef']) {
      expect(() => contributionPeriodFor(bad), bad).toThrow();
    }
  });

  it('labels the month the way the specimen does', () => {
    expect(contributionMonthLabel('2026-07')).toBe('07 / 2026');
    expect(contributionMonthLabel('2026-12')).toBe('12 / 2026');
  });

  /**
   * THE JOINT ASSERTION. It fails if the two rules ever agree — which is precisely what a copy-paste from
   * the KWSP module into this one would cause.
   */
  it.each(['2026-01', '2026-07', '2026-11', '2026-12'])(
    'the EPF and SOCSO contribution months for %s differ by exactly one month, and never agree',
    (payroll) => {
      const socso = contributionPeriodFor(payroll);
      const epf = kwspContributionPeriodFor(payroll);
      expect(socso, `SOCSO and EPF must not stamp the same month for ${payroll}`).not.toBe(epf);
      const months = (p: string) => Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7));
      expect(months(epf) - months(socso)).toBe(1);
    },
  );

  /**
   * SOURCE SHAPE, across BOTH halves — because a defect in the contract between two files passes a unit
   * test of either half. The read must derive its period ONLY through `contributionPeriodFor`, and neither
   * file may contain a month shift for any reason.
   */
  it('has no month arithmetic in either half, and the read derives its period through the rule', () => {
    expect(READ_SRC).toContain('contributionPeriodFor(params.periodKey)');
    const SHIFT = /\b(month|mm|m)\s*[+-]\s*1\b|setMonth\(|addMonths|get(UTC)?Month\(\)\s*[+-]/i;
    // r408 — THE DEADLINE IS THE ONE PLACE A DATE LANDS IN THE NEXT MONTH (the 15th of the following month,
    // PERKESO 2025 booklet). It is cut out of the scan BY NAME, and the cut must be found and substantial —
    // a renamed function would otherwise make this exemption swallow nothing, or everything (r373).
    const a = LIB.indexOf('export function paymentDueDateFor(');
    const b = LIB.indexOf('\n}\n', a);
    expect(a, 'paymentDueDateFor not found').toBeGreaterThanOrEqual(0);
    expect(b, 'paymentDueDateFor has no end').toBeGreaterThan(a);
    const deadline = LIB.slice(a, b);
    expect(deadline.length, 'the exempted slice is the deadline function and nothing else').toBeGreaterThan(200);
    expect(deadline.length).toBeLessThan(800);
    const rest = LIB.slice(0, a) + LIB.slice(b);
    expect(SHIFT.test(rest), 'lib/borang-8a.ts must contain no month shift outside the deadline').toBe(false);
    expect(SHIFT.test(READ_SRC), 'localization/my/borang-8a.ts must contain no month shift').toBe(false);
    // …and the form carries BOTH keys, so a divergence would be visible on the document itself rather
    // than only in a test.
    expect(READ_SRC).toContain('contributionPeriodKey: periodKey');
    expect(READ_SRC).toContain('payrollPeriodKey: params.periodKey');
  });
});

describe('the payment deadline', () => {
  /**
   * r408 (item e74af58c) — THE 15TH OF THE FOLLOWING MONTH. PERKESO's 2025 employer booklet ("Tempoh
   * Pembayaran Caruman"): "caruman bulan Januari 2025 hendaklah dibayar tidak lewat daripada 15 Februari
   * 2025". THIS PIN WAS WRONG until r408: it asserted the last day of the contribution month, which was the
   * temporary relief of Pekeliling Majikan Bil. 4/2020 for April–September 2020 contributions only, copied
   * off a vendor's filled specimen.
   */
  it.each([
    ['2025-01', '15/02/2025'], // the booklet's own worked example
    ['2026-07', '15/08/2026'],
    ['2026-02', '15/03/2026'],
    ['2026-11', '15/12/2026'],
    ['2026-12', '15/01/2027'], // ACROSS A YEAR END — the month AND the year roll
    ['2027-01', '15/02/2027'],
  ])('%s is due on %s — the 15th of the month after the contribution month', (period, due) => {
    expect(paymentDueDateFor(period)).toBe(due);
  });

  it('is never the last day of the contribution month (the 2020 relief), and never moves the form’s month', () => {
    for (const p of ['2026-01', '2026-04', '2026-07', '2026-12']) {
      const due = paymentDueDateFor(p);
      expect(due.slice(0, 2), p).toBe('15');
      // The form is still STAMPED with the contribution month itself: only the deadline is in the next one.
      expect(contributionPeriodFor(p)).toBe(p);
      expect(contributionMonthLabel(p)).toBe(`${p.slice(5, 7)} / ${p.slice(0, 4)}`);
    }
  });

  it('agrees with the shelf: the catalog declares day 15, and the shelf’s own date is the form’s date', () => {
    const day = MY_REPORTS.find((r) => r.id === 'my.borang-8a')!.submission!.dueDayOfNextMonth;
    expect(day).toBe(15);
    for (const p of ['2026-07', '2026-12']) {
      const iso = submissionDueFor(p, day, '2026-01-01').dueBy!;
      expect(`${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`, p).toBe(paymentDueDateFor(p));
    }
  });
});

describe('column (1) — the start and stop dates', () => {
  it('formats as ddmmyyyy with no separators, the specimen’s own (hhbbtttt)', () => {
    expect(formDate('2026-07-14')).toBe('14072026');
    expect(formDate('2026-01-01')).toBe('01012026');
  });

  it('is blank rather than wrong for an absent or malformed date', () => {
    for (const bad of [null, undefined, '', '2026-07', 'not-a-date']) expect(formDate(bad)).toBe('');
  });

  /** Filled ONLY inside the contribution month — a joining date printed every month reads as a new joiner. */
  it('is filled only when the event falls inside the contribution month', () => {
    expect(fallsInMonth('2026-07-14', '2026-07')).toBe(true);
    expect(fallsInMonth('2026-06-30', '2026-07')).toBe(false);
    expect(fallsInMonth('2026-08-01', '2026-07')).toBe(false);
    expect(fallsInMonth(null, '2026-07')).toBe(false);
  });
});

describe('column (5) — the RM / SEN split', () => {
  it.each([
    [202.35, '202', '35'],
    [0, '0', '00'],
    [1234.5, '1,234', '50'],
    [9.05, '9', '05'],
    [1000000, '1,000,000', '00'],
  ])('%s prints as RM %s and SEN %s', (amount, rm, sen) => {
    expect(splitRmSen(amount as number)).toEqual({ rm, sen });
  });

  // Rounding happens ONCE, at the cent — 0.1 + 0.2 must not print as 0.30000000000000004's neighbours.
  it('rounds at the cent rather than accumulating float error', () => {
    expect(splitRmSen(0.1 + 0.2)).toEqual({ rm: '0', sen: '30' });
    expect(money(0.1 + 0.2)).toBe('0.30');
  });
});

describe('pagination, and the total a PERKESO clerk reconciles', () => {
  const make = (n: number) =>
    Array.from({ length: n }, (_, i) => row({ employmentId: `e${i}`, contribution: 10 + i, name: `EMP ${i}` }));

  /** The build note's own case: the page totals must sum to Amaun Caruman at 1, 2 AND 3 pages. */
  it.each([
    [5, 1],
    [20, 1],
    [21, 2],
    [40, 2],
    [41, 3],
  ])('%i employees make %i sheet(s), whose totals sum to the form total', (count, sheets) => {
    const rows = make(count as number);
    const form = borang8AFrom({ header: HEADER, rows });
    expect(form.pages.length).toBe(sheets);
    expect(form.employees).toBe(count);
    const summed = form.pages.reduce((a, p) => a + p.pageTotal, 0);
    expect(Math.round(summed * 100)).toBe(Math.round(form.total * 100));
    // Every sheet knows its own place in the run, for the "Lembaran n/N" line.
    expect(form.pages.map((p) => `${p.sheet}/${p.of}`)).toEqual(
      Array.from({ length: sheets as number }, (_, i) => `${i + 1}/${sheets}`),
    );
  });

  /** A page total is summed from the rows ON THAT PAGE, never apportioned from the whole. */
  it('totals each sheet from its own rows', () => {
    const pages = paginateBorang8A(make(3), 2);
    expect(pages.map((p) => p.pageTotal)).toEqual([21, 12]); // (10+11), (12)
  });

  /** "Lembaran 1/0" is not a thing, and a form with no sheet cannot be filed or filed away. */
  it('produces one empty sheet rather than none for an empty schedule', () => {
    const pages = paginateBorang8A([]);
    expect(pages.length).toBe(1);
    expect(pages[0]).toMatchObject({ sheet: 1, of: 1, rows: [], pageTotal: 0 });
  });
});

const HEADER: Record<string, string> = {
  employerCode: 'B3201005082P',
  mycoid: '',
  employerName: 'ENGENIOUS SOLUTIONS SDN BHD',
  employerAddress: 'Line one\nLine two\n50000 Kuala Lumpur, Wilayah Persekutuan',
  contributionMonth: '07 / 2026',
  contributionPeriodKey: '2026-07',
  payrollPeriodKey: '2026-07',
  paymentDueDate: '15/08/2026',
};

describe('the header contract between the read and the renderer', () => {
  /**
   * PINNED ACROSS BOTH HALVES, because that is where this class of defect lives: the read puts the header
   * on `meta.formHeader` and the renderer reads it back, and a unit test of either half passes throughout
   * while the key names drift apart.
   */
  it('names the same keys on both sides', () => {
    for (const k of BORANG_8A_HEADER_KEYS) {
      expect(READ_SRC, `the read must fill ${k}`).toContain(`${k}:`);
    }
    // MyCoID is REUSED from ssm_registration_no rather than given a column of its own — one number, one home.
    expect(READ_SRC).toContain('companyStatutoryMy.ssmRegistrationNo');
    expect(READ_SRC).toContain('companyStatutoryMy.socsoEmployerCode');
    expect(code('localization/my/borang-8a.ts')).not.toContain('mycoidNo');
  });

  /**
   * ⚠️ THIS REVERSES HALF OF WHAT THIS TEST FIRST ASSERTED, AND THE REVERSAL IS THE FINDING.
   *
   * `borang8AFrom` originally THREW on an incomplete header, which is the right instinct in the wrong
   * place. Rendering the review screen against a company that had never filled in its SOCSO employer code
   * produced a 500 — on the one screen whose entire job is to tell an operator what is missing. Found by
   * rendering it on a dev server; tsc, the suite and the route's own status were all green.
   *
   * The half that is still true — a Borang 8A missing its employer code must NOT be produced — is kept,
   * and moved to where it belongs: the gaps are REPORTED by `missingBorang8AHeader` and the LOADER refuses
   * the download. Reporting on a render path, refusing on a produce path.
   */
  it('reports an incomplete header instead of throwing on a render path', () => {
    for (const k of ['employerCode', 'employerName', 'contributionMonth', 'paymentDueDate']) {
      const broken = { ...HEADER, [k]: '' };
      expect(missingBorang8AHeader(broken), k).toEqual([k]);
      expect(() => borang8AFrom({ header: broken, rows: [] }), k).not.toThrow();
    }
    expect(missingBorang8AHeader(undefined).length).toBeGreaterThan(0);
    expect(() => borang8AFrom({ header: undefined, rows: [] })).not.toThrow();
    // …and a complete header reports nothing, or the gate would block every download forever.
    expect(missingBorang8AHeader(HEADER)).toEqual([]);
  });

  /** MyCoID is blank in the reporter's own specimen, so an empty value is a legitimate answer for it. */
  it('accepts a blank MyCoID, because the specimen leaves it blank', () => {
    expect(missingBorang8AHeader({ ...HEADER, mycoid: '' })).toEqual([]);
    expect(missingBorang8AHeader({ ...HEADER, employerAddress: '' })).toEqual([]);
  });

  it('splits the employer address back into lines', () => {
    const form = borang8AFrom({ header: HEADER, rows: [] });
    expect(form.employerAddress).toEqual(['Line one', 'Line two', '50000 Kuala Lumpur, Wilayah Persekutuan']);
  });
});

describe('the typed STATUS column', () => {
  /**
   * ⚠️ READ BY VALUE, NEVER BY PRESENCE — the trap that once shipped a pay-affecting setting nobody could
   * turn off. Every row on the review screen submits its status box whether or not anything was typed into
   * it, so `params.has(key)` is TRUE for all 33 people and would stamp a status on every line of the form.
   */
  it('ignores the boxes that were submitted empty, which is every untouched row', () => {
    const q = new URLSearchParams();
    q.set(`${BORANG_8A_STATUS_PARAM_PREFIX}a`, '');
    q.set(`${BORANG_8A_STATUS_PARAM_PREFIX}b`, '   ');
    q.set(`${BORANG_8A_STATUS_PARAM_PREFIX}c`, 's');
    q.set('companyId', 'not-a-status');
    const overrides = statusOverridesFrom(q);
    expect([...overrides]).toEqual([['c', 'S']]);
  });

  it('r408 verify D3 — accepts only PERKESO’s own codes (M, B, H, S, T); anything else is not printed', () => {
    const q = new URLSearchParams();
    for (const [id, v] of [['a', 'BARU'], ['b', 'X'], ['c', 'X'.repeat(50)], ['d', 't'], ['e', ' M ']]) {
      q.set(`${BORANG_8A_STATUS_PARAM_PREFIX}${id}`, v);
    }
    expect([...statusOverridesFrom(q)]).toEqual([['d', 'T'], ['e', 'M']]);
  });

  /**
   * r408 — THIS USED TO PIN "the read never derives a status" (`status: ''`). PERKESO's code list IS on
   * page 2 of the agency's blank, so the read derives B / H / M now (see the derivation cases below) and a
   * typed S or T still overlays only the row it names.
   */
  it('overlays only the rows it names, over whatever the read derived', () => {
    const rows = [row({ employmentId: 'a', contribution: 1, status: 'B' }), row({ employmentId: 'b', contribution: 2 })];
    const out = applyStatusOverrides(rows, new Map([['b', 'T']]));
    expect(out.map((r) => r.status)).toEqual(['B', 'T']);
    expect(READ_SRC).toContain('status: borang8AStatusFor(a, periodKey)');
    expect(code('localization/my/borang-8a.ts')).not.toContain("status: ''");
  });

  // Board b8b9972e — the status boxes moved from the table under the preview to the Detail Listing.
  it('is what the Detail Listing submits, under the prefix the loader reads', () => {
    expect(read('app/payroll/perkeso-listing/listing.tsx')).toContain('`${BORANG_8A_STATUS_PARAM_PREFIX}${r.employmentId}`');
    expect(SHARED).toContain('statusOverridesFrom(p.query)');
  });
});

describe('the plain-text twin', () => {
  const form = borang8AFrom({
    header: HEADER,
    rows: [row({ employmentId: 'a', contribution: 202.35, startDate: '14072026', status: 'B' })],
  });
  const text = borang8ATextExport(form);

  it('carries the header, the row and the two totals', () => {
    expect(text).toContain('B3201005082P');
    expect(text).toContain('ENGENIOUS SOLUTIONS SDN BHD');
    expect(text).toContain('07 / 2026');
    expect(text).toContain('15/08/2026');
    expect(text).toContain('ANG PEI YEE');
    expect(text).toContain('202.35');
    expect(text).toContain('Jumlah muka surat ini');
    expect(text).toContain('Lembaran 1/1');
  });

  /** It says what it is. A page that looks like a government form and is not one is the whole risk. */
  it('says on its face that it is not PERKESO artwork', () => {
    expect(text).toMatch(/NOT PERKESO ARTWORK/i);
    // Board b8b9972e — the drawn page no longer prints it at its foot; the PDF says it in its Subject instead.
    expect(PDF_SRC).toContain("not a PERKESO-printed form");
    expect(PDF_SRC).toContain('doc.setSubject(borang8AProvenance(form))');
  });

  /**
   * r408 (item e74af58c) — "PERKESO PUBLISHES NO BLANK FORM" WAS FALSE, and it was printed on every sheet.
   * PERKESO publishes the blank 8A (and 8B) on its website. The sentence is gone from the printed footer,
   * the text twin and the comments that asserted it; its message key is RETIRED, not deleted.
   */
  it('no longer claims PERKESO publishes no blank form — on the page, in the text, or in the comments', () => {
    const CLAIM = /PERKESO publishes no|PERKESO does not publish|publishes no blank (Borang 8A|page for this form)/i;
    expect(text).not.toMatch(CLAIM);
    for (const f of ['lib/borang-8a.ts', 'lib/borang-8a-pdf.ts', 'localization/my/borang-8a.ts', 'localization/my/reports.ts', 'app/payroll/statutory-forms/page.tsx']) {
      // Lines that QUOTE the retired claim to correct it carry "r408"; nothing else may say it.
      const asserting = read(f).split('\n').filter((l) => CLAIM.test(l) && !/r408|was false|used to|FALSE/i.test(l));
      expect(asserting, f).toEqual([]);
    }
  });

  it('names the blocks that are left blank on purpose', () => {
    for (const b of ['Kaedah Pembayaran', 'Tandatangan', 'Kegunaan Ejen Pemungut']) expect(text).toContain(b);
    // …and the drawn page leaves the same ones empty rather than pre-filling them.
    for (const b of ['Kaedah Pembayaran', 'Tandatangan', 'Kegunaan Ejen Pemungut']) expect(PDF_SRC).toContain(b);
    // 16f2aac1 added three more manual fields; every one is the operator's or the agent's, never ours.
    for (const b of ['Nama', 'No. Slip Bayaran', 'Cop']) expect(text).toContain(b);
  });

  /**
   * 16f2aac1 — THE REPORTER'S NINE CORRECTIONS, pinned as the STRINGS THEY ASKED FOR rather than loosened.
   *
   * Every one is wording or position; not one is a figure, which is why the two dating rules above are
   * untouched and still pass. These assertions exist because the form's whole value is that it reads like
   * the agency's page: a heading that quietly reverts to a shortened form is invisible in every other
   * check, since the PDF still renders, still totals, and still answers 200.
   */
  it('prints the nine corrections, in the reporter’s own words', () => {
    // 1 — the legal reference, above the title.
    expect(PDF_SRC).toContain('PERATURAN-PERATURAN (AM) KESELAMATAN SOSIAL PEKERJA 1971 (PER. 44A)');
    expect(text).toContain('PERATURAN-PERATURAN (AM) KESELAMATAN SOSIAL PEKERJA 1971 (PER. 44A)');
    // 2 — one title line, the month and year in their own boxes under bulan / tahun.
    expect(PDF_SRC).toContain("'CARUMAN GAJI BULAN'");
    expect(PDF_SRC).toContain("T('BORANG 8A'");
    for (const cap of ["'bulan'", "'tahun'"]) expect(PDF_SRC).toContain(cap);
    expect(text).toContain('CARUMAN GAJI BULAN 07 / 2026');
    // 3 — the four-field row, relabelled, with the contribution month no longer in it.
    for (const l of ['No. Kod Majikan', 'No. MyCoID / No. Pendaftaran Perniagaan', 'Amaun Caruman (RM)']) {
      expect(PDF_SRC).toContain(l);
      expect(text).toContain(l);
    }
    // 4 — Lembaran and Bil. Pekerja up beside the employer's name and address.
    for (const l of ['Nama dan Alamat Majikan', 'Lembaran', 'Bil. Pekerja']) expect(PDF_SRC).toContain(l);
    // 5 — the deadline sentence, verbatim. The DATE is unchanged and is asserted elsewhere.
    const sentence = 'Amaun caruman di atas hendaklah dibayar kepada PERKESO/EJEN PEMUNGUT tidak lewat daripada';
    expect(PDF_SRC).toContain(sentence);
    expect(text).toContain(sentence);
    // 6 — the collecting agent's box, with both of its fields.
    for (const l of ['Kegunaan Ejen Pemungut', 'Cop', 'No. Slip Bayaran']) expect(PDF_SRC).toContain(l);
    // 7 and 8 — the merged date column and the two full column names, in the agency's own lines (r408).
    expect(BORANG_8A_HEADINGS.map((h) => h.lines.map((l) => l.text).join(' '))).toEqual([
      'TARIKH MULA/BERHENTI KERJA (hhbbtttt) (1)',
      '(2)',
      'NO. KAD PENGENALAN (3)',
      'NAMA PEKERJA (MENGIKUT KAD PENGENALAN) (4)',
      'CARUMAN (5)',
    ]);
    expect(BORANG_8A_STATUS_HEAD.text).toBe('STATUS');
    // 9 — the payment block, in the reporter's order, with the signature box split into three.
    expect(PDF_SRC).toContain('Kaedah Pembayaran (Sila tandakan (x))');
    expect(text).toContain('Kaedah Pembayaran (Sila tandakan (x))');
    const opts = BORANG_8A_SHEET.ticks.map((t) => t.label.replace(/\s*\.+$/, '').replace(/\s+/g, ' '));
    expect(opts).toEqual(['Tunai', 'Kiriman Wang', 'Cek', 'Lain-lain']);
    for (const f of ['Tandatangan', 'Nama', 'No. Tel &', 'No. Cek / Kiriman Wang']) expect(PDF_SRC).toContain(f);
  });

  /**
   * THE SHORTENED HEADINGS MUST NOT COME BACK. They were shortened once, deliberately, because the full
   * wording overflowed its column and printed "(1) Tarikh Berhenti(2) Status" as a single run — and 16f2aac1
   * is the reporter telling us the shortening was the wrong trade. `wrapTo` is what makes the full wording
   * safe now, so a future "it doesn't fit, trim it" would silently undo this whole round.
   */
  it('never falls back to the shortened column headings', () => {
    for (const old of ["'(3) No. K/P'", "'(4) Nama Pekerja'", "'(1) Mula Kerja'", "'(1) Berhenti Kerja'"]) {
      expect(code('lib/borang-8a-pdf.ts'), old).not.toContain(old);
    }
    expect(BORANG_8A_COLUMNS.find((c) => c.key === 'ic')!.label).toBe('(3) No. Kad Pengenalan');
    expect(BORANG_8A_COLUMNS.find((c) => c.key === 'name')!.label).toBe('(4) Nama Pekerja (Mengikut Kad Pengenalan)');
  });

  /**
   * THE OVERFLOW BUG, PINNED MECHANICALLY RATHER THAN BY EYE — re-pinned in r408 against the AGENCY'S
   * columns. pdf-lib does not clip text, so a heading wider than its column prints into its neighbour ("(1)
   * Tarikh Berhenti(2) Status" did, once). Every heading line is measured at the real Helvetica-Bold metrics
   * against the column it is centred in, at the agency's 6pt.
   */
  it('sets every column heading inside its own agency column, at the real font metrics', async () => {
    const doc = await PDFDocument.create();
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    let measured = 0;
    for (const h of BORANG_8A_HEADINGS) {
      for (const l of h.lines) {
        const w = bold.widthOfTextAtSize(l.text, BORANG_8A_HEAD_SIZE);
        expect(w, `${h.key}: "${l.text}"`).toBeLessThanOrEqual(h.col.w - 2);
        // …and on a baseline inside the heading band, above the first employee row.
        expect(l.y, `${h.key}: "${l.text}"`).toBeGreaterThan(BORANG_8A_SHEET.headBottom);
        expect(l.y + BORANG_8A_HEAD_SIZE).toBeLessThan(BORANG_8A_SHEET.table.top);
        measured += 1;
      }
    }
    expect(measured, 'the scan must actually measure the headings').toBeGreaterThan(10);
  });

  /**
   * THE AMOUNT HEADING — the one that spans two cells. r407's version of this ruled an RM/SEN divider
   * through CARUMAN; the agency's page has NO divider in the heading band at all, only the split rule under
   * "CARUMAN (5)". So: CARUMAN and (5) sit above the split rule, RM and SEN below it, and the per-row digit
   * boxes start below the heading band — nothing is ruled through a word.
   */
  it('keeps CARUMAN (5) above the split rule and RM / SEN below it, with no rule through either', async () => {
    const doc = await PDFDocument.create();
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const S = BORANG_8A_SHEET;
    const amount = BORANG_8A_HEADINGS.find((h) => h.key === 'amount')!;
    for (const l of amount.lines) expect(l.y, l.text).toBeGreaterThan(S.amountSplit + 1);
    // RM and SEN (7pt) sit between the heading band's foot and the split rule.
    expect(548.6).toBeGreaterThan(S.headBottom);
    expect(548.6 + 7 * 0.72).toBeLessThan(S.amountSplit);
    // CARUMAN is centred on the amount column and inside it.
    const w = bold.widthOfTextAtSize('CARUMAN', BORANG_8A_HEAD_SIZE);
    expect((amount.col.x + amount.col.w / 2) - w / 2).toBeGreaterThan(S.columns.amount);
    // The only verticals in the heading band are the five column edges.
    expect(PDF_SRC).toContain('for (const x of [C.status, C.ic, C.name, C.amount]) vline(x, S.rows.bottom, tb.top);');
    expect(PDF_SRC).toContain('hline(S.amountSplit, C.amount, C.end);');
  });

  /**
   * THE EMPLOYER'S LEGAL NAME IS BOUNDED, like every other payroll-derived string on the page.
   *
   * It was the one that was not: drawn with a bare `T` while the address lines directly beneath it in the
   * same cell were clipped — and correction 4 is what gave it something to collide with, by moving
   * Lembaran and Bil. Pekerja UP onto its row. `co.legalName` is unbounded, and the cell is 320pt wide, so
   * "PERBADANAN PEMBANGUNAN PERTANIAN NEGERI SEMBILAN SDN BHD" (357.3pt at 10pt bold) crossed the `d1`
   * rule and put 'BHD' beside the sheet number. Seen only by rasterising the page with a real registered
   * name on it; the reporter's own specimen is 27 characters and fits with room to spare.
   */
  it('holds the employer’s legal name inside its own cell, however long the name is', async () => {
    const doc = await PDFDocument.create();
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const { w, size } = BORANG_8A_NAME_CELL;
    const names = [
      'ENGENIOUS SOLUTIONS SDN BHD',
      'MALAYSIAN TECHNOLOGY DEVELOPMENT CORPORATION SDN BHD',
      'PERBADANAN PEMBANGUNAN PERTANIAN NEGERI SEMBILAN SDN BHD',
      // The pathological pair: one unbreakable word, and a name too long for even two lines.
      'X'.repeat(120),
      `${'PERBADANAN PEMBANGUNAN '.repeat(6)}SDN BHD`,
      '',
    ];
    for (const n of names) {
      const lines = borang8ANameLines(n, bold);
      expect(lines.length, `"${n.slice(0, 24)}…": at most two lines, so the address still fits`).toBeLessThanOrEqual(2);
      for (const l of lines) {
        expect(bold.widthOfTextAtSize(l, size), `"${l}"`).toBeLessThanOrEqual(w);
      }
    }
    // A name that DOES fit is never broken or truncated: the reporter's own specimen prints whole.
    expect(borang8ANameLines('ENGENIOUS SOLUTIONS SDN BHD', bold)).toEqual(['ENGENIOUS SOLUTIONS SDN BHD']);
    // …and the draw goes through the bounded lines rather than round them, which is what the defect was.
    expect(PDF_SRC).toContain('for (const l of borang8ANameLines(form.employerName, bold))');
    expect(PDF_SRC).not.toContain('T(form.employerName');
  });

  it('paginates like the drawn form, sheet totals and all', () => {
    const many = borang8AFrom({
      header: HEADER,
      rows: Array.from({ length: 25 }, (_, i) => row({ employmentId: `e${i}`, contribution: 1 })),
    });
    const t = borang8ATextExport(many);
    expect(t).toContain('Lembaran 1/2');
    expect(t).toContain('Lembaran 2/2');
    expect(t.match(/Jumlah muka surat ini/g)!.length).toBe(2);
  });
});

describe('the drawn page actually renders', () => {
  /**
   * pdf-lib is only exercised at REQUEST time, so a bad coordinate, a missing glyph or an unembedded font
   * is a 500 on the download and on nothing else — tsc and every other test here stay green. Rendering it
   * in-process is the cheapest possible proof that the route does not crash.
   */
  it('produces a real PDF for one sheet and for two', async () => {
    for (const [count, sheets] of [
      [1, 1],
      [25, 2],
    ] as const) {
      const form = borang8AFrom({
        header: HEADER,
        rows: Array.from({ length: count }, (_, i) =>
          row({ employmentId: `e${i}`, contribution: 202.35, name: `EMPLOYEE NUMBER ${i}`, status: 'BARU' }),
        ),
      });
      expect(form.pages.length).toBe(sheets);
      const bytes = await renderBorang8APdf(form);
      expect(Buffer.from(bytes.slice(0, 5)).toString('latin1')).toBe('%PDF-');
      expect(bytes.byteLength).toBeGreaterThan(1000);
    }
  });

  /** A non-Latin-1 legal name degrades to '?' rather than throwing — the documented ea-pdf limitation. */
  it('does not crash on a name Helvetica cannot encode', async () => {
    const form = borang8AFrom({ header: HEADER, rows: [row({ employmentId: 'a', contribution: 1, name: '陳大文' })] });
    await expect(renderBorang8APdf(form)).resolves.toBeInstanceOf(Uint8Array);
  });

  it('names the file after the employer code and the CONTRIBUTION month', () => {
    const form = borang8AFrom({ header: HEADER, rows: [] });
    expect(borang8AFilename(form, 'pdf')).toBe('borang-8a-B3201005082P-202607.pdf');
    expect(borang8AFilename(form, 'txt')).toBe('borang-8a-B3201005082P-202607.txt');
  });
});

describe('the catalog entry', () => {
  it('is a generatable report on the PERKESO shelf, at the position the planned entry held', () => {
    const def = MY_REPORTS.find((r) => r.id === 'my.borang-8a')!;
    expect(def.shelfOrder).toBe(2);
    expect(def.periodKind).toBe('month');
    expect(def.cadence).toBe('monthly');
    expect(typeof def.generate).toBe('function');
    expect(def.descriptionKey).toBe('desc_borang_8a');
    expect((en.payroll.statutoryForms as Record<string, string>).desc_borang_8a).toBeTruthy();
  });

  /** The schedule's own columns, in the specimen's numbering — so the screen and the drawn page agree. */
  it('declares the specimen’s own five numbered columns', () => {
    expect(BORANG_8A_COLUMNS.map((c) => c.key)).toEqual([
      'startDate',
      'stopDate',
      'status',
      'ic',
      'name',
      'contribution',
    ]);
    for (const c of BORANG_8A_COLUMNS) expect(c.label, c.key).toMatch(/^\(\d\)/);
  });

  /**
   * THE AMOUNT IS TAKEN, NOT RECALCULATED, and it is SOCSO alone. Folding EIS in would inflate every line
   * against the payroll it is meant to reconcile to; EIS is its own PERKESO filing.
   */
  it('takes SOCSO employee + employer off the run, and folds in neither EIS nor SKBBK', () => {
    expect(READ_SRC).toContain('num(st.socsoEmployee) + num(st.socsoEmployer)');
    expect(READ_SRC).toContain('contribution: a.socso');
    expect(code('localization/my/borang-8a.ts')).not.toContain('contribution: a.socso + a.eis');
    // Both excluded figures are SHOWN beside the form total rather than silently dropped, so a divergence
    // is visible before filing — which is what the build note asked for.
    expect(READ_SRC).toContain('EIS — filed separately');
    expect(READ_SRC).toContain('SKBBK — not on this form');
  });
});

describe('the three surfaces cannot disagree, and the readiness gate is not a UI courtesy', () => {
  /** ONE loader: same scope check, same period validation, same gate, same status merge. */
  it('routes every surface through the shared loader', () => {
    for (const [name, src] of [
      ['preview', PREVIEW],
      ['pdf route', PDF_ROUTE],
      ['text route', TEXT_ROUTE],
    ] as const) {
      expect(src, `${name} must use the shared loader`).toContain('loadBorang8A');
    }
    // Neither route reimplements the readiness decision.
    for (const src of [PDF_ROUTE, TEXT_ROUTE]) expect(src).toContain("loaded.reason === 'not-found'");
  });

  /**
   * A URL IS NOT A SCREEN. Hiding the download button while the route still answered 200 would let a
   * bookmarked link file a Borang 8A with somebody's IC box empty. The gate lives in the loader, and only
   * the review screen — which exists to NAME who is missing — opts out of it.
   */
  it('refuses to produce the document while anyone is missing an IC, or the company its employer code', () => {
    expect(SHARED).toContain('const headerMissing = missingBorang8AHeader(result.meta.formHeader)');
    expect(SHARED).toContain('if ((missing.length > 0 || headerMissing.length > 0) && !p.includeIncomplete)');
    expect(PREVIEW).toContain('includeIncomplete: true');
    expect(PDF_ROUTE_CODE).not.toContain('includeIncomplete');
    expect(TEXT_ROUTE_CODE).not.toContain('includeIncomplete');
    // …and the screen renders NO download buttons at all in that state — not disabled ones, which are
    // still buttons and still get clicked at.
    expect(PREVIEW).toContain('const ready = missing.length === 0 && headerMissing.length === 0');
    // The employer-level gap gets its OWN banner: it is fixed once, under Organization, and merging it
    // into the per-employee list would send an operator to the wrong screen.
    expect(PREVIEW).toContain("t('headerMissingTitle')");
    expect(PREVIEW).toContain("t('headerMissingHint')");
    expect(PREVIEW).toContain("t('downloadsBlocked')");
    expect(PREVIEW_CODE).not.toContain('disabled');
  });

  /** Fails closed TWICE, and answers one bare 404 for every way of being refused. */
  it('fails closed on admin AND on company scope, and cannot be used to enumerate either', () => {
    expect(SHARED).toContain('scopedAdmin()');
    expect(SHARED).toContain('scopeIds.includes(p.companyId)');
    expect(SHARED_CODE).not.toContain('isAdmin(');
    for (const src of [PDF_ROUTE_CODE, TEXT_ROUTE_CODE]) {
      expect(src).toContain("new Response('Not found', { status: 404 })");
      expect(src).not.toContain('status: 403');
    }
  });

  /**
   * ADR-0080 D1 — `app/` reaches the pack ONLY through the registry-backed core seam. The country-pack
   * drift ratchet enforces this globally; asserting it here as well puts the reason next to the code.
   */
  it('reaches the pack through core/reporting, never by importing localization/my', () => {
    for (const [name, src] of [
      ['shared', SHARED_CODE],
      ['preview', PREVIEW_CODE],
      ['pdf route', PDF_ROUTE_CODE],
      ['text route', TEXT_ROUTE_CODE],
    ] as const) {
      expect(src, `${name} must not import the pack`).not.toContain('localization/my');
    }
    expect(SHARED).toContain("from '@/core/reporting'");
    expect(SHARED).toContain("reportId: BORANG_8A_REPORT_ID");
  });

  /**
   * The ONE guarded page this feature adds is registered in the function-access matrix; the two downloads
   * are route handlers and correctly are not. Getting this backwards fails the suite in BOTH directions —
   * a guarded page.tsx with no column, and a registered route with no page on disk.
   */
  it('registers the review screen and only the review screen', () => {
    expect(REGISTERED_ROUTES.has('/payroll/borang-8a/preview')).toBe(true);
    expect(REGISTERED_ROUTES.has('/payroll/borang-8a/pdf')).toBe(false);
    expect(REGISTERED_ROUTES.has('/payroll/borang-8a/text')).toBe(false);
    expect(fs.existsSync(path.join(ROOT, 'app/payroll/borang-8a/preview/page.tsx'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'app/payroll/borang-8a/pdf/route.ts'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'app/payroll/borang-8a/text/route.ts'))).toBe(true);
    // NOT under app/payroll/statutory-forms/, whose [formId] segment a static sibling would shadow.
    expect(fs.existsSync(path.join(ROOT, 'app/payroll/statutory-forms/borang-8a'))).toBe(false);
  });

  /**
   * A read-only render appends NO domain event — the same deliberate skip the EA, payslip and CP22 routes
   * make. "Record generation" on the [formId] screen stays the one deliberate act that writes an artefact.
   */
  it('records nothing, because rendering a form is a read', () => {
    for (const src of [PDF_ROUTE_CODE, TEXT_ROUTE_CODE, SHARED_CODE]) {
      expect(src).not.toContain('appendEvent');
      expect(src).not.toContain('recordReport');
      expect(src).not.toContain('recordFileReport');
    }
  });
});

describe('the review screen’s own words', () => {
  it('resolves every key it renders', () => {
    const ns = en.payroll.borang8a as Record<string, string>;
    for (const m of PREVIEW.matchAll(/\bt\('([a-zA-Z0-9_]+)'/g)) {
      expect(ns[m[1]], `payroll.borang8a.${m[1]}`).toBeTruthy();
    }
    // The shelf's own new keys, resolved through lookup maps that check C cannot see.
    const sf = en.payroll.statutoryForms as Record<string, string>;
    for (const k of ['fidelity_agency_layout', 'fidelity_agency_layout_hint', 'borang8aReview', 'borang8aReviewTitle']) {
      expect(sf[k], k).toBeTruthy();
    }
  });

  /**
   * A message carrying `{placeholders}` rendered through a plain `t('…')` with no arguments throws
   * FORMATTING_ERROR at RENDER time and paints the raw key path on screen — while the route still answers
   * 200 and every static guard stays green. So: every key this screen renders WITHOUT arguments must be
   * brace-free, and every key it renders WITH them must carry braces (or the argument is being thrown at
   * a message that has nowhere to put it, which is the same defect from the other side).
   */
  it('never renders a braced message without arguments, or an argument without a brace', () => {
    const ns = en.payroll.borang8a as Record<string, string>;
    const withArgs = new Set<string>();
    for (const m of PREVIEW.matchAll(/\bt\('([a-zA-Z0-9_]+)',\s*\{/g)) withArgs.add(m[1]);
    const bare = new Set<string>();
    for (const m of PREVIEW.matchAll(/\bt\('([a-zA-Z0-9_]+)'\s*\)/g)) bare.add(m[1]);

    const bracedButBare = [...bare].filter((k) => /[{}]/.test(ns[k] ?? ''));
    expect(bracedButBare, 'these are rendered with no arguments and must not contain {placeholders}').toEqual([]);
    const argsButUnbraced = [...withArgs].filter((k) => !/\{/.test(ns[k] ?? ''));
    expect(argsButUnbraced, 'these are given arguments the message has nowhere to put').toEqual([]);
    expect(withArgs.size, 'the interpolated keys must actually be found by this scan').toBeGreaterThan(3);

    // The two shelf keys the [formId] screen renders bare — outside this namespace, so scanned by hand.
    for (const k of ['borang8aReview', 'borang8aReviewTitle', 'desc_borang_8a', 'fidelity_agency_layout', 'fidelity_agency_layout_hint']) {
      expect(/[{}]/.test((en.payroll.statutoryForms as Record<string, string>)[k]), k).toBe(false);
    }
  });

  /**
   * The status chip must not claim more than the form is. `agency-layout` says the LAYOUT is the agency's;
   * it must never read as the agency's own page, nor as validated or accepted anywhere.
   *
   * ⚠️ r218 SPLIT THIS IN TWO, and the split is the point. The chip is SHARED by every `agency-layout`
   * form, so it may only say what is true of ALL of them — that WE hold no blank to print onto, which
   * `public/forms` proves. "The agency publishes none" is a claim about a government body: true and
   * sourced for PERKESO and KWSP, where it lives in their own modules and in the assertion below, and
   * NOT established for LHDN. r218's first build put it on the shared chip while promoting my.cp39 into
   * this status, which extended an unsourced claim to a third agency on two surfaces at once. The
   * negative assertion is what stops that happening again.
   */
  it('describes the new status honestly', () => {
    const hint = (en.payroll.statutoryForms as Record<string, string>).fidelity_agency_layout_hint;
    expect(hint).not.toMatch(/\bofficial\b|\bvalidated\b|ready to file|approved by|government/i);
    // What is true of every form in this status, and checkable: OUR shelf is empty.
    expect(hint).toMatch(/we hold no blank/i);
    // …and the shared chip does not speak for any agency's publishing decisions.
    expect(hint).not.toMatch(/agency publishes|publishes no blank/i);
    // r408 — the per-form claim "PERKESO publishes no blank Borang 8A" was FALSE. Its key is RETIRED (never
    // deleted), and the sentence that replaced it on the screen makes no claim about PERKESO's publishing.
    const ns = en.payroll.borang8a as Record<string, string>;
    expect(ns.notArtwork).toMatch(/^\[retired r408 — /);
    expect(ns.notArtworkDrawn).toBeTruthy();
    expect(ns.notArtworkDrawn).not.toMatch(/publishes no|does not publish/i);
    expect(PREVIEW_CODE).toContain("t('notArtworkDrawn')");
    expect(PREVIEW_CODE).not.toContain("t('notArtwork')");
  });
});

/**
 * 5dbce839 — THE MYCOID BOX GOES OUT EMPTY, AND THE SCREEN HAS TO SAY SO.
 *
 * `company_statutory_my.ssm_registration_no` is NULL for the reporter's company, so positions 13-32 of
 * every record in the PERKESO upload file carry twenty spaces, where the file they successfully filed
 * carries "34111U". The specification marks the field Mandatory = N, so this must NOT become a refusal —
 * `missingBorang8AHeader` excludes mycoid on purpose and that stays. The fix is to stop handing over a
 * quietly empty box.
 *
 * BOTH HALVES ARE A RENDER, NOT A SOURCE SCAN, and that is why the notice is its own module. A source
 * check can see that a conditional exists; it cannot see which way round the condition is, so it would
 * pass just as happily on a notice that appears when the number IS set. These two cases render the real
 * component with the real English words and read the markup.
 */
describe('5dbce839 — the MyCoID notice on the Borang 8A preview', () => {
  const ns = en.payroll.borang8a as Record<string, string>;
  const render = (mycoid: string | null | undefined) =>
    renderToStaticMarkup(
      createElement(Borang8AMycoidNotice, { mycoid, title: ns.mycoidNoticeTitle, body: ns.mycoidNoticeBody }),
    );

  it('APPEARS when the MyCoID / business registration number is blank', () => {
    for (const blank of ['', '   ', null, undefined]) {
      const html = render(blank);
      expect(html, `mycoid ${JSON.stringify(blank)}`).toContain(ns.mycoidNoticeTitle);
      expect(html, `mycoid ${JSON.stringify(blank)}`).toContain(ns.mycoidNoticeBody);
    }
  });

  it('does NOT appear when the number is set', () => {
    // The reporter's own number, and an arbitrary one — neither produces any markup at all.
    for (const set of ['34111U', '202301001234']) {
      expect(render(set), `mycoid ${set}`).toBe('');
    }
  });

  /** A NOTICE, NEVER A GATE: the specification says the field is optional, so nothing may hide a button. */
  it('says the file is still produced, and names where to set the number', () => {
    expect(ns.mycoidNoticeBody).toMatch(/not mandatory/i);
    expect(ns.mycoidNoticeBody).toMatch(/Statutory identity/);
    // The download gate is unchanged — mycoid is still out of the blocking set.
    expect(missingBorang8AHeader({ employerCode: 'E1100007357Y', employerName: 'ISEDECOR BINA SDN BHD' })).not.toContain(
      'mycoid',
    );
    expect(PREVIEW).toContain('const ready = missing.length === 0 && headerMissing.length === 0');
  });

  /** The component is rendered by the screen, with the two keys, or it is a module nobody reaches. */
  it('is rendered on the preview screen beside the download buttons', () => {
    // r218 renamed the module when it gained a second notice; the assertion is that the SCREEN imports
    // this component, not what else travels with it on the line.
    expect(PREVIEW).toMatch(/import \{[^}]*\bBorang8AMycoidNotice\b[^}]*\} from '\.\.\/notices'/);
    expect(PREVIEW).toContain("<Borang8AMycoidNotice mycoid={form.mycoid}");
    expect(PREVIEW).toContain("title={t('mycoidNoticeTitle')}");
    expect(PREVIEW).toContain("body={t('mycoidNoticeBody')}");
  });
});

/**
 * r218 — NAMES THAT ARE NOT YET NAMES, ON THE FILE THE PORTAL ACTUALLY RECEIVES.
 *
 * The upload file was generated from the customer's own January 2026 run to close the approved plan's
 * first step. Format: perfect — nineteen records, every one 278 characters, CRLF between and none after
 * the last. Content: FOURTEEN of the nineteen carried `TEST0001` … `TEST0014` in field 4, and a
 * fifteenth read `ISMAIL` where their own filed file says `MOHD RIDHUAN BIN ISMAIL`. PERKESO's field 4
 * is "Name as per IC or passport". A placeholder pads exactly like a person, so nothing about the file
 * itself can tell the operator — which is what this notice is for.
 *
 * SAME STANDING AS THE MYCOID NOTICE ABOVE: advisory, never blocking, never printed on the document, and
 * both halves proved by RENDERING rather than by scanning the source, because a source scan cannot see
 * which way round a condition is. The rule lives in lib/unfinished-name.ts, shared with the CP39's
 * identical warning, so the two screens cannot come to disagree about whether a name is finished.
 */
describe('r218 — the unfinished-name notice on the Borang 8A preview', () => {
  const ns = en.payroll.borang8a as Record<string, string>;
  const render = (people: { ic: string; name: string }[]) =>
    renderToStaticMarkup(
      createElement(Borang8AUnfinishedNames, { people, title: ns.unfinishedNameTitle, hint: ns.unfinishedNameHint }),
    );

  it('APPEARS, and names the person by identity number, when a name is a placeholder or blank', () => {
    const html = render([
      { ic: '930508055412', name: 'TEST0001' },
      { ic: '870313035407', name: '' },
    ]);
    expect(html).toContain(ns.unfinishedNameTitle);
    expect(html).toContain(ns.unfinishedNameHint);
    // The identity number is the half that is certainly theirs — a placeholder name finds nobody.
    expect(html).toContain('930508055412');
    expect(html).toContain('870313035407');
    expect(html).toContain('TEST0001');
  });

  it('does NOT appear when every name is a name', () => {
    expect(render([])).toBe('');
  });

  /** The narrowness is the whole safety of the rule: it accuses a staff record in front of whoever keyed it. */
  it('leaves real names that merely begin with those letters alone', () => {
    for (const name of ['TESTA BINTI OSMAN', 'Testani a/p Raju', 'MOHD RIDHUAN BIN ISMAIL']) {
      expect(isUnfinishedPersonName(name), name).toBe(false);
    }
    for (const name of ['TEST', 'TEST0001', 'test_1', 'Test User', '', '   ']) {
      expect(isUnfinishedPersonName(name), JSON.stringify(name)).toBe(true);
    }
  });

  /** A NOTICE, NEVER A GATE — and the words must say so, because an operator who cannot file is worse off. */
  it('says the download still works and that the fix is on the staff record', () => {
    expect(ns.unfinishedNameHint).toMatch(/staff record/i);
    expect(ns.unfinishedNameHint).toMatch(/stops the download|does not stop/i);
    expect(ns.unfinishedNameHint).toMatch(/never shortens or invents/i);
  });

  it('is rendered on the preview screen, filtered by the shared rule', () => {
    expect(PREVIEW).toMatch(/import \{[^}]*\bBorang8AUnfinishedNames\b[^}]*\} from '\.\.\/notices'/);
    expect(PREVIEW).toContain("import { isUnfinishedPersonName } from '@/lib/unfinished-name'");
    expect(PREVIEW).toContain('<Borang8AUnfinishedNames');
    expect(PREVIEW).toContain('.filter((r) => isUnfinishedPersonName(r.name))');
    expect(PREVIEW).toContain("title={t('unfinishedNameTitle')}");
  });
});
/**
 * 64c09b0e — THE FILE IS ONE LINE PER EMPLOYEE, AND THE SCREEN SAYS SO BEFORE THE FILE IS OPENED.
 *
 * TWO ITEMS, ONE NON-DEFECT, AND A REQUEST THAT WOULD HAVE MOVED MONEY. 18c1d92b reported records "split
 * across two lines"; 64c09b0e reported it again and asked us to re-configure the format — 13-18 as a staff
 * number, and 215-238 renamed so that SOCSO's employer and employee shares became a "wage class" and a
 * "contribution component" with the employer/employee pair on 227-238. PERKESO's own specification (v1.0,
 * 22 July 2022) and the reporter's own filed BRG8A.txt both say those four boxes are SOCSO employer, SOCSO
 * employee, EIS employer, EIS employee. Following the request would have credited every SOCSO amount to
 * EIS in a file that still measured 278 characters and whose totals still added up.
 *
 * Both items arrived as screenshots of a text editor with WORD WRAP ON. That is the whole story, and this
 * notice is where it gets said — beside the button, before the file is opened, rather than in a reply
 * after the operator has already concluded the file is broken.
 *
 * BOTH HALVES ARE A RENDER, for the reason the two notices above are: a source scan can see that a
 * conditional exists but not which way round it is, so it would pass just as happily on a notice that
 * appeared only when the downloads were blocked.
 */
describe('64c09b0e — the one-long-line notice on the Borang 8A preview', () => {
  const ns = en.payroll.borang8a as Record<string, string>;
  /** The screen interpolates the writer's own record length; this stands in for next-intl's formatting. */
  const body = ns.oneLineNoticeBody.replace('{length}', String(PERKESO_FILE_LINE_LENGTH));
  const render = (ready: boolean) =>
    renderToStaticMarkup(createElement(Borang8AOneLineNotice, { ready, title: ns.oneLineNoticeTitle, body }));

  it('APPEARS when there is a file to download', () => {
    const html = render(true);
    expect(html).toContain(ns.oneLineNoticeTitle);
    expect(html).toContain(body);
    // The number in it is the writer's, not a typed 278 that could drift away from the file.
    expect(html).toContain(String(PERKESO_FILE_LINE_LENGTH));
  });

  it('does NOT appear while the downloads are being withheld', () => {
    // No file, no editor, nothing to fold — and the sentence that matters there is downloadsBlocked.
    expect(render(false)).toBe('');
  });

  /**
   * THE WORDS HAVE TO SAY THE RIGHT THING OR THE NOTICE IS WORSE THAN NOTHING (AGENTS 28). It must name
   * the cause — word wrap — and must NOT tell the operator anything is wrong with the file, because
   * nothing is: this is what a correct 278-character record looks like in a wrapping editor.
   */
  it('names word wrap as the cause and never says the file is faulty, in every locale', () => {
    for (const l of ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const) {
      const nsL = (JSON.parse(read(`messages/${l}.json`)) as { payroll: { borang8a: Record<string, string> } })
        .payroll.borang8a;
      expect(nsL.oneLineNoticeTitle, l).toBeTruthy();
      expect(nsL.oneLineNoticeBody, l).toBeTruthy();
      // The record length arrives as the argument, never typed into the sentence in any locale.
      expect(nsL.oneLineNoticeBody, l).toContain('{length}');
      expect(nsL.oneLineNoticeBody, l).not.toContain(String(PERKESO_FILE_LINE_LENGTH));
    }
    // English carries the reasoning in full; the other five are checked for shape above.
    expect(ns.oneLineNoticeBody).toMatch(/word wrap/i);
    expect(ns.oneLineNoticeBody).toMatch(/not a break in the file/i);
    expect(ns.oneLineNoticeBody).not.toMatch(/\berror\b|\bwrong\b|\binvalid\b|\bcorrupt/i);
  });

  it('is rendered on the preview screen, and takes its length from the writer', () => {
    expect(PREVIEW).toMatch(/import \{[^}]*\bBorang8AOneLineNotice\b[^}]*\} from '\.\.\/notices'/);
    expect(PREVIEW).toContain("import { PERKESO_FILE_LINE_LENGTH } from '@/lib/perkeso-socso-file'");
    expect(PREVIEW).toContain('<Borang8AOneLineNotice');
    expect(PREVIEW).toContain('ready={ready}');
    expect(PREVIEW).toContain("title={t('oneLineNoticeTitle')}");
    expect(PREVIEW).toContain("body={t('oneLineNoticeBody', { length: PERKESO_FILE_LINE_LENGTH })}");
  });

  /**
   * ⚠️ THE DOWNLOAD FORM WAS NOT RESTRUCTURED WHILE THE NOTICE WAS ADDED, and this is the case that says
   * so. The form is method="get": a `formAction` carrying `?report=1` is DISCARDED by the browser, and a
   * hidden input is submitted by every button in the form. Only the report button's own name/value works.
   * Pinned here as well as in test/perkeso-socso-file.test.ts because this is the round that edited the
   * lines around it (r215's lesson, re-pinned by 64c09b0e).
   */
  // Board b8b9972e — the download FORM went with the table it sat under (now the Detail Listing). The downloads are
  // the viewer's links, and the report is its own link with `report=1` after the form's parameters — never a
  // hidden input. Every one of them carries the same document query.
  it('offers the downloads and the report as links carrying the one document query', () => {
    expect(PREVIEW).toContain('href: `/payroll/borang-8a/file?${documentQuery}&report=1`');
    expect(PREVIEW).not.toContain('/payroll/borang-8a/file?report');
    expect(PREVIEW).not.toMatch(/<input[^>]*name="report"/);
    for (const route of ['pdf', 'text', 'file']) expect(PREVIEW).toContain(`href: \`/payroll/borang-8a/${route}?\${documentQuery}\``);
  });
});

/**
 * 5dbce839 — THE TWO .TXT DOWNLOADS MUST NOT BE CONFUSABLE.
 *
 * The screen offers two files whose names both end in .txt: a readable transcription for keying by hand
 * (`borang-8a-<code>-<period>.txt`) and the fixed-width PERKESO file (`perkeso-socso-<code>-<period>.txt`).
 * The reporter's request describes a two-line record that does not exist in either file — the likeliest
 * explanation, given the labels were "Download as text" and "Download upload file", is that they uploaded
 * the readable one. Both labels now say which is which in the label itself, in every locale.
 */
describe('5dbce839 — one .txt is for reading, one is for uploading, in every locale', () => {
  const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
  const nsOf = (l: string) =>
    (JSON.parse(read(`messages/${l}.json`)) as { payroll: { borang8a: Record<string, string> } }).payroll.borang8a;

  /**
   * THE ONE TOKEN THAT SURVIVES TRANSLATION. "ASSIST" is the portal's name and is left untranslated in all
   * six locales, so it is the thing a reader in any language can look for. It belongs on the upload button
   * and nowhere near the readable one — which is the whole distinction, in one grep.
   */
  it.each(LOCALES)('%s names the ASSIST portal on the upload button and NOT on the readable one', (l) => {
    const ns = nsOf(l);
    expect(ns.downloadFile, `${l} downloadFile`).toContain('ASSIST');
    expect(ns.downloadFileTitle, `${l} downloadFileTitle`).toContain('ASSIST');
    expect(ns.downloadText, `${l} downloadText`).not.toContain('ASSIST');
    // …and the two labels are not merely different by a word neither of them explains.
    expect(ns.downloadText).not.toBe(ns.downloadFile);
    expect(ns.downloadTextTitle).not.toBe(ns.downloadFileTitle);
  });

  it('says in English which one is read and which one is uploaded', () => {
    const ns = en.payroll.borang8a as Record<string, string>;
    expect(ns.downloadText).toMatch(/readable/i);
    expect(ns.downloadText).toMatch(/not for upload/i);
    expect(ns.downloadTextTitle).toMatch(/READ/);
    expect(ns.downloadTextTitle).toMatch(/NOT the file the portal accepts/i);
    expect(ns.downloadFile).toMatch(/upload file/i);
    expect(ns.downloadFileTitle).toMatch(/THE FILE YOU UPLOAD/);
    expect(ns.downloadFileTitle).toContain('278 characters');
  });

  /**
   * ⚠️ THE BUTTON MECHANISM IS UNTOUCHED, AND MUST BE. This form is method="get", so the browser rebuilds
   * the query string from the fields and DISCARDS one written on the action URL: `formAction=".../file?
   * report=1"` would silently hand over the file. A hidden input is the opposite trap — every button in
   * the form submits it. Only a submit button's own name/value is sent by that button alone.
   * test/perkeso-socso-file.test.ts pins both halves; this repeats the half that lives on this screen,
   * beside the labels this round reworded, because rewording a button is exactly when somebody
   * "tidies up" the attribute soup underneath it.
   */
  // Board b8b9972e — the downloads are the viewer's links now (the form under the table is gone), same labels.
  it('rewords the labels without touching how the report is asked for', () => {
    expect(PREVIEW).toContain('href: `/payroll/borang-8a/file?${documentQuery}&report=1`');
    expect(PREVIEW).not.toContain('/payroll/borang-8a/file?report');
    expect(PREVIEW_CODE).not.toMatch(/<input[^>]*name="report"/);
    expect(PREVIEW).toContain("label: t('downloadText')");
    expect(PREVIEW).toContain("label: t('downloadFile')");
  });
});
