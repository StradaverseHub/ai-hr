/**
 * Board 6bffcfc9 — Borang A and BBCD: the draft preview, the Validation warnings panel and the Detail Listing. No
 * database: the read is pinned in test/kwsp-borang-a-outputs-pin-6bffcfc9.test.ts and the listing at group scale in
 * test/kwsp-detail-listing-scale-6bffcfc9.test.ts. Here:
 *   1. `kwspValidationRows` — levels, order, Employee ID, actions, and one line per gap;
 *   2. every sentence the upload file's readiness list can write is classified (none falls to `file_other`);
 *   3. the DRAFT: a band on every sheet at one, two and three sheets, a blank No. Ahli, "(tiada)", draft metadata —
 *      and nothing of the sort without `draft`; the BBCD draft too;
 *   4. the routes: the draft routes are inline only and always banded; the downloads never ask for incomplete rows;
 *   5. the previews, rendered as a server render with the loader stubbed: not ready ⇒ the viewer frames the draft
 *      with no download and no "Open in new tab"; ready ⇒ the download route inline and the downloads; the panel and
 *      the Detail Listing button are there both ways, carrying the selection;
 *   6. every new message key in all six catalogs, translated.
 * All names and numbers are fictional.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createElement } from 'react';
import { PDFDocument } from 'pdf-lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const stub = vi.hoisted(() => ({
  load: undefined as unknown,
  viewer: [] as Record<string, unknown>[],
  panel: [] as Record<string, unknown>[],
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string) => translator(arg) };
});
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` });
  },
  notFound: () => {
    throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
  },
}));
vi.mock('@/lib/scope', () => ({ scopedAdmin: async () => ({ s: { tenantId: 't' }, scopeIds: [COMPANY] }) }));
vi.mock('@/core/read', () => ({ listCompanies: async () => [{ id: COMPANY, name: 'Contoh Teknologi Sdn Bhd', archivedAt: null }] }));
vi.mock('@/packs/payroll/service', () => ({
  listFilableRunsForPeriod: async () => [{ runSeq: 1, runType: 'regular', cycleName: null, status: 'processed' }],
}));
vi.mock('@/components/statutory-pdf-viewer', () => ({
  StatutoryPdfViewer: (props: Record<string, unknown>) => {
    stub.viewer.push(props);
    return null;
  },
}));
vi.mock('@/components/kwsp-validation-panel', () => ({
  KwspValidationPanel: (props: Record<string, unknown>) => {
    stub.panel.push(props);
    return null;
  },
}));
vi.mock('../app/payroll/borang-a/shared', () => ({
  BORANG_A_REPORT_ID: 'my.borang-a',
  loadBorangA: async () => stub.load,
}));
vi.mock('../app/payroll/borang-bbcd/shared', async () => {
  const { borangBbcdFrom, missingBbcdSignatory } = await import('../lib/borang-bbcd');
  return {
    BORANG_BBCD_REPORT_ID: 'my.borang-bbcd',
    loadBorangBbcd: async () => {
      const l = stub.load as { ok: boolean; form: Parameters<typeof borangBbcdFrom>[0] };
      if (!l.ok) return l;
      const bbcd = borangBbcdFrom(l.form);
      return { ...l, bbcd, signatoryMissing: missingBbcdSignatory(bbcd) };
    },
  };
});

const COMPANY = '33333333-3333-4333-8333-333333333333';

import { borangAFrom, type BorangARow } from '../lib/borang-a';
import { KWSP_DRAFT_BAND, renderBorangAPdf } from '../lib/borang-a-pdf';
import { borangBbcdFrom } from '../lib/borang-bbcd';
import { renderBorangBbcdPdf } from '../lib/borang-bbcd-pdf';
import { borangAFileReadiness } from '../lib/kwsp-borang-a-file';
import {
  KWSP_LISTING_FILTERS,
  companyStatutoryHref,
  fileEmployerIssueCode,
  fileIssueCode,
  kwspValidationRows,
  personStatutoryHref,
  type KwspIssueCode,
} from '../lib/kwsp-validation';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import BorangAPreviewPage from '../app/payroll/borang-a/preview/page';
import BorangBbcdPreviewPage from '../app/payroll/borang-bbcd/preview/page';

const ROOT = path.resolve(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
const catalog = (l: string) => JSON.parse(read(`messages/${l}.json`)) as { payroll: Record<string, Record<string, string>> };

const row = (p: Partial<BorangARow> & { employmentId: string }): BorangARow => ({
  memberNo: '17955667',
  ic: '860208105128',
  idKind: 'ic',
  icNumber: '860208105128',
  name: 'CONTOH PEKERJA',
  staffNo: 'FX-0001',
  wage: 6200,
  employer: 744,
  employee: 682,
  wageRecorded: true,
  ...p,
});
const header = {
  employerRef: '019632261',
  employerName: 'CONTOH TEKNOLOGI SDN BHD',
  employerAddress: 'Level 12, Menara Contoh\n50450 Kuala Lumpur, Wilayah Persekutuan',
  contributionMonth: '08 / 2026',
  contributionMonthCode: '0826',
  contributionPeriodKey: '2026-08',
  payrollPeriodKey: '2026-07',
  printedOn: '12/08/2026',
  repName: 'CONTOH WAKIL',
  repIc: '910416145530',
  repPosition: 'PENGURUS',
  repPhone: '0123000000',
  repEmail: 'wakil@fixture.test',
};

/** Every string drawn, per content stream (one per sheet). */
function drawn(pdf: Uint8Array): string[][] {
  const buf = Buffer.from(pdf);
  const out: string[][] = [];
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
    out.push([...body.matchAll(/<([0-9A-Fa-f]*)> Tj/g)].map((t) => Buffer.from(t[1], 'hex').toString('latin1')));
  }
  return out;
}

describe('1 · kwspValidationRows', () => {
  const rows = [
    row({ employmentId: 'eA', name: 'AMIN', staffNo: 'FX-0001' }),
    row({ employmentId: 'eB', name: 'BALA', staffNo: 'FX-0002', memberNo: '' }),
    row({ employmentId: 'eC', name: 'CHONG', staffNo: '', memberNo: 'EPF9203030' }),
    row({ employmentId: 'eD', name: 'DEVI', staffNo: 'FX-0004', wageRecorded: false, wage: 0 }),
  ];
  const missing = [
    { employmentId: 'eB', name: 'BALA', staffNo: 'FX-0002', missing: ['EPF member no.'], gaps: [{ code: 'epf_member_missing' }] },
    {
      employmentId: 'eD',
      name: 'DEVI',
      staffNo: 'FX-0004',
      missing: ['EPF wage basis', 'IC'],
      gaps: [{ code: 'epf_wage_not_recorded' }, { code: 'identity_missing', detail: 'ic' }],
    },
  ];
  const fileReadiness = borangAFileReadiness({ employerRef: 'xx', rows: rows.map((r) => ({ ...r, ic: r.icNumber })) });
  const v = kwspValidationRows({
    companyId: COMPANY,
    missing,
    headerMissing: ['employerRef'],
    repMissing: ['repPhone'],
    fileReadiness,
    leftOff: [{ employmentId: 'eZ', staffNo: 'FX-0099', name: 'ZAINAB' }],
    rows,
  });

  it('puts must-fix before check, the company before people, and people in the form’s order', () => {
    expect(v.status).toBe('errors');
    expect(v.issues.map((i) => [i.level, i.employmentId, i.code])).toEqual([
      ['error', null, 'employer_ref_missing'],
      ['error', 'eB', 'epf_member_missing'],
      ['error', 'eD', 'epf_wage_not_recorded'],
      ['error', 'eD', 'identity_missing'],
      ['warning', null, 'file_ref_not_numeric'],
      ['warning', 'eC', 'file_member_not_digits'],
    ]);
    expect(v.errorCount).toBe(4);
    expect(v.warningCount).toBe(2);
    expect(v.errorPeople).toBe(2);
    expect(v.warningPeople).toBe(1);
  });

  it('names the Employee ID, and says so when there is none', () => {
    const byId = new Map(v.issues.map((i) => [`${i.employmentId}|${i.code}`, i]));
    expect(byId.get('eB|epf_member_missing')!.staffNo).toBe('FX-0002');
    // A person the file list names alone takes the Employee ID from the form's rows.
    expect(byId.get('eC|file_member_not_digits')!.staffNo).toBe('');
    expect(byId.get('eC|file_member_not_digits')!.values).toEqual({ value: 'EPF9203030' });
    expect(byId.get('eD|identity_missing')!.detail).toBe('ic');
  });

  it('links a record gap to the person’s Bank & Statutory tab, a company gap to its statutory page, and a wage gap nowhere', () => {
    const byId = new Map(v.issues.map((i) => [`${i.employmentId}|${i.code}`, i]));
    expect(byId.get('eB|epf_member_missing')!.actionHref).toBe(personStatutoryHref('eB'));
    expect(personStatutoryHref('eB')).toBe('/admin/personnel/eB?tab=bankStatutory');
    expect(byId.get('null|employer_ref_missing')!.actionHref).toBe(companyStatutoryHref(COMPANY));
    expect(companyStatutoryHref(COMPANY)).toBe(`/admin/organization/${COMPANY}/statutory`);
    // The remedy for a wage on a processed run is the payroll owner's decision: no link to "edit" it.
    expect(byId.get('eD|epf_wage_not_recorded')!.actionHref).toBeNull();
  });

  it('shows a gap the file list shares with the form once, as the form gap', () => {
    // BALA has no member number: the form gap and the file's "no EPF member number" are one line.
    expect(v.issues.filter((i) => i.employmentId === 'eB').map((i) => i.code)).toEqual(['epf_member_missing']);
    // DEVI's unrecorded wage is on both lists too.
    expect(v.issues.filter((i) => i.employmentId === 'eD').map((i) => i.code)).toEqual(['epf_wage_not_recorded', 'identity_missing']);
    // A missing reference is the header gap, not a second file line.
    expect(fileEmployerIssueCode('The company has no EPF employer reference number on file.').code).toBeNull();
  });

  it('keeps the people left off and the representative advisory, and reads ready / warnings / errors', () => {
    expect(v.leftOff).toEqual([{ employmentId: 'eZ', staffNo: 'FX-0099', name: 'ZAINAB' }]);
    expect(v.repMissing).toEqual(['repPhone']);
    const clean = [row({ employmentId: 'eA' })];
    const ok = kwspValidationRows({
      companyId: COMPANY,
      missing: [],
      headerMissing: [],
      fileReadiness: borangAFileReadiness({ employerRef: '019632261', rows: clean }),
      rows: clean,
    });
    expect(ok.status).toBe('ready');
    expect(ok.issues).toEqual([]);
    const fileOnly = [row({ employmentId: 'eC', memberNo: 'EPF1' })];
    const warn = kwspValidationRows({
      companyId: COMPANY,
      missing: [],
      headerMissing: [],
      fileReadiness: borangAFileReadiness({ employerRef: '019632261', rows: fileOnly }),
      rows: fileOnly,
    });
    expect(warn.status).toBe('warnings');
  });

  it('offers the five quick filters of the Detail Listing', () => {
    expect([...KWSP_LISTING_FILTERS]).toEqual(['all', 'error', 'warning', 'ready', 'off']);
  });
});

describe('2 · every upload-file sentence is classified', () => {
  it('maps each branch of borangAFileReadiness to its own code', () => {
    const cases: [Partial<BorangARow>, KwspIssueCode][] = [
      [{ memberNo: '   ' }, 'file_member_blank'],
      [{ memberNo: 'EPF123' }, 'file_member_not_digits'],
      [{ memberNo: '12345678901234567890' }, 'file_member_too_long'],
      [{ icNumber: '', idKind: 'passport' }, 'file_ic_passport_only'],
      [{ icNumber: '', idKind: '' }, 'file_ic_missing'],
      [{ icNumber: '8602081051' }, 'file_ic_length'],
      [{ wageRecorded: false }, 'epf_wage_not_recorded'],
    ];
    for (const [p, expected] of cases) {
      const r = row({ employmentId: 'e1', ...p });
      const f = borangAFileReadiness({ employerRef: '019632261', rows: [{ ...r, ic: r.icNumber }] });
      expect(f.employees.length, JSON.stringify(p)).toBe(1);
      expect(fileIssueCode(f.employees[0].problem).code, f.employees[0].problem).toBe(expected);
    }
    expect(fileIssueCode('identity card number has 10 digits, not 12').values).toEqual({ digits: 10, width: 12 });
    for (const [ref, expected] of [
      ['xx', 'file_ref_not_numeric'],
      ['1234567890123456789012345', 'file_ref_too_long'],
    ] as const) {
      const f = borangAFileReadiness({ employerRef: ref, rows: [] });
      expect(fileEmployerIssueCode(f.employer[0]).code, f.employer[0]).toBe(expected);
    }
    expect(fileIssueCode('something nobody wrote yet').code).toBe('file_other');
  });
});

describe('3 · the draft', () => {
  const withGaps = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      row({
        employmentId: `e${i}`,
        name: `CONTOH ${String(i).padStart(2, '0')}`,
        memberNo: i === 0 ? '' : String(17955667 + i),
        wageRecorded: i !== 1,
        wage: i === 1 ? 0 : 6200,
      }),
    );

  it('bands EVERY sheet, at one, two and three sheets, and prints gaps as blanks', async () => {
    for (const [count, perPage, sheets] of [
      [2, 20, 1],
      [4, 2, 2],
      [7, 3, 3],
    ] as const) {
      const form = borangAFrom({ header, rows: withGaps(count), perPage });
      expect(form.pages).toHaveLength(sheets);
      const pages = drawn(await renderBorangAPdf(form, { draft: true }));
      expect(pages).toHaveLength(sheets);
      for (const [n, texts] of pages.entries()) expect(texts, `sheet ${n + 1} of ${sheets}`).toContain(KWSP_DRAFT_BAND);
      // A wage that was not recorded prints "(tiada)", never a number; a missing No. Ahli prints nothing.
      expect(pages[0]).toContain('(tiada)');
      expect(pages[0].some((t) => t.startsWith('17955667'))).toBe(false);
    }
    expect(KWSP_DRAFT_BAND).toBe('DRAF - BUKAN UNTUK DIHANTAR KE KWSP / DRAFT - NOT FOR SUBMISSION');
  });

  it('says draft in its metadata, and the download bytes never carry the band', async () => {
    const form = borangAFrom({ header, rows: withGaps(3) });
    const draft = await PDFDocument.load(await renderBorangAPdf(form, { draft: true }));
    expect(draft.getSubject()).toMatch(/^DRAFT - NOT FOR SUBMISSION TO KWSP/);
    expect(draft.getKeywords()).toContain('DRAFT');
    expect(draft.getTitle()).toMatch(/^DRAF/);
    const plain = await renderBorangAPdf(form);
    expect(drawn(plain).flat()).not.toContain(KWSP_DRAFT_BAND);
    expect((await PDFDocument.load(plain)).getSubject()).not.toMatch(/DRAFT/);
  });

  it('bands the BBCD draft, whose amount is the Borang A draft’s total', async () => {
    const form = borangAFrom({ header, rows: withGaps(3) });
    const b = borangBbcdFrom(form);
    expect(b.amount).toBe(form.totalContribution);
    const [sheet] = drawn(await renderBorangBbcdPdf(b, { draft: true }));
    expect(sheet).toContain(KWSP_DRAFT_BAND);
    expect(drawn(await renderBorangBbcdPdf(b)).flat()).not.toContain(KWSP_DRAFT_BAND);
    expect((await PDFDocument.load(await renderBorangBbcdPdf(b, { draft: true }))).getSubject()).toMatch(/^DRAFT/);
  });
});

describe('4 · the routes', () => {
  it('serves each draft inline only, always banded, through the shared loader with incomplete rows', () => {
    for (const [file, render, loader] of [
      ['app/payroll/borang-a/draft/route.ts', 'renderBorangAPdf(loaded.form, { logo: readKwspLogo(), draft: true })', 'loadBorangA({'],
      ['app/payroll/borang-bbcd/draft/route.ts', 'renderBorangBbcdPdf(loaded.bbcd, { logo: readKwspLogo(), draft: true })', 'loadBorangBbcd({'],
    ] as const) {
      const src = code(file);
      expect(src.length, file).toBeGreaterThan(800);
      expect(src).toContain(loader);
      expect(src).toContain('includeIncomplete: true');
      expect(src).toContain(render);
      expect(src).toContain("'Content-Disposition': `inline; filename=");
      expect(src).toContain("-draft.pdf')");
      expect(src, `${file} must never offer the draft as a download`).not.toContain('attachment');
      expect(src).not.toContain("q.get('disposition')");
      expect(src).not.toContain('localization/my');
    }
  });

  it('keeps every download route on the gate: no incomplete rows, no draft band', () => {
    for (const file of [
      'app/payroll/borang-a/pdf/route.ts',
      'app/payroll/borang-a/text/route.ts',
      'app/payroll/borang-a/file/route.ts',
      'app/payroll/borang-bbcd/pdf/route.ts',
    ]) {
      const src = code(file);
      expect(src.length, file).toBeGreaterThan(500);
      expect(src, file).not.toContain('includeIncomplete');
      expect(src, file).not.toContain('draft');
    }
  });
});

describe('5 · the previews, rendered', () => {
  const rows = [row({ employmentId: 'eA', name: 'AMIN' }), row({ employmentId: 'eB', name: 'BALA', memberNo: '' })];
  const loadOf = (ready: boolean) => {
    const rs = ready ? rows.slice(0, 1) : rows;
    const form = borangAFrom({ header, rows: rs });
    return {
      ok: true,
      form,
      missing: ready
        ? []
        : [{ employmentId: 'eB', name: 'BALA', staffNo: 'FX-0001', missing: ['EPF member no.'], gaps: [{ code: 'epf_member_missing' }] }],
      headerMissing: [],
      repMissing: [],
      leftOff: [],
      fileReadiness: borangAFileReadiness({ employerRef: form.employerRef, rows: form.pages.flatMap((p) => p.rows) }),
      periodOverridden: false,
      summary: [],
      notes: [],
      statutoryVersion: 'fx',
    };
  };
  const sp = { companyId: COMPANY, periodKey: '2026-07', run: ['1'] };
  const DOC = `companyId=${COMPANY}&periodKey=2026-07&run=1`;
  beforeEach(() => {
    stub.viewer.length = 0;
    stub.panel.length = 0;
  });

  for (const [form, Page, base] of [
    ['Borang A', BorangAPreviewPage, '/payroll/borang-a'],
    ['BBCD', BorangBbcdPreviewPage, '/payroll/borang-bbcd'],
  ] as const) {
    it(`${form}: not ready ⇒ the draft in the frame, no download, no "Open in new tab", the panel and the Detail Listing`, async () => {
      stub.load = loadOf(false);
      const tree = JSON.stringify(await serverTreeSnapshot(createElement(Page, { searchParams: Promise.resolve(sp) })));
      expect(stub.viewer).toHaveLength(1);
      const v = stub.viewer[0];
      expect(v.pdfUrl).toBe(`${base}/draft?${DOC}`);
      expect(v.downloads).toEqual([]);
      expect(v.openInNewTabLabel).toBeUndefined();
      expect(v.backPlacement).toBe('leading');
      const side = JSON.stringify(await serverTreeSnapshot(v.sidePanel));
      expect(side).toContain('data-draft-notice');
      expect(side).toContain(`${base}/listing?${DOC}`);
      expect(stub.panel).toHaveLength(1);
      expect(stub.panel[0].listingHref).toBe(`${base}/listing?${DOC}`);
      expect((stub.panel[0].validation as { status: string }).status).toBe('errors');
      // Borang A: the download buttons are not drawn at all while anything must be fixed.
      if (form === 'Borang A') expect(tree).not.toContain('formAction');
    });

    it(`${form}: ready ⇒ the download route inline, and its downloads`, async () => {
      stub.load = loadOf(true);
      await serverTreeSnapshot(createElement(Page, { searchParams: Promise.resolve(sp) }));
      const v = stub.viewer[0];
      expect(v.pdfUrl).toBe(`${base}/pdf?${DOC}&disposition=inline`);
      expect((v.downloads as { href: string }[]).map((d) => d.href)[0]).toBe(`${base}/pdf?${DOC}`);
      expect(v.openInNewTabLabel).toBeTruthy();
      const side = JSON.stringify(await serverTreeSnapshot(v.sidePanel));
      expect(side).not.toContain('data-draft-notice');
      expect(side).toContain('data-detail-listing');
      expect((stub.panel[0].validation as { status: string }).status).toBe('ready');
    });
  }

  it('Borang A: no employee table on the page any more, and the upload-file inputs still carry the cycles', () => {
    const page = code('app/payroll/borang-a/preview/page.tsx');
    expect(page).not.toContain('<table');
    expect(page).not.toContain('rows.map(');
    expect(page).toContain("t('uploadSettingsTitle')");
    expect(page).toContain('const hiddenPairs = borangADocumentPairs({ companyId, periodKey, runSeqs });');
    expect(page).toContain('const listingHref = `/payroll/borang-a/listing?${documentQuery}`;');
  });
});

describe('6 · messages', () => {
  const en = catalog('en').payroll;
  it('has every new key in all six catalogs, and translates them', () => {
    const groups: [string, string[]][] = [
      ['kwspValidation', Object.keys(en.kwspValidation)],
      ['kwspListing', Object.keys(en.kwspListing)],
      ['borangA', ['detailListing', 'detailListingHint', 'uploadSettingsTitle', 'draftNotice']],
      ['borangBbcd', ['detailListing', 'detailListingHint', 'draftNotice']],
    ];
    for (const l of LOCALES) {
      const ns = catalog(l).payroll;
      for (const [group, keys] of groups) {
        for (const k of keys) {
          expect(ns[group]?.[k], `${l} payroll.${group}.${k}`).toBeTruthy();
          // Placeholders survive translation.
          const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
          expect(holes(ns[group][k]), `${l} payroll.${group}.${k} placeholders`).toEqual(holes(en[group][k]));
        }
      }
      if (l !== 'en') {
        expect(ns.kwspValidation.statusWarnings, l).not.toBe(en.kwspValidation.statusWarnings);
        expect(ns.kwspListing.searchPlaceholder, l).not.toBe(en.kwspListing.searchPlaceholder);
      }
    }
  });

  it('has a field, a reason and an action for every issue code the panel can show', () => {
    const codes: KwspIssueCode[] = [
      'epf_member_missing', 'identity_missing', 'epf_wage_not_recorded', 'epf_wage_inconsistent', 'employer_ref_missing',
      'employer_name_missing', 'header_other', 'file_member_blank', 'file_member_not_digits', 'file_member_too_long',
      'file_ic_missing', 'file_ic_passport_only', 'file_ic_length', 'file_ref_not_numeric', 'file_ref_too_long', 'file_other',
    ];
    const v = en.kwspValidation;
    for (const c of codes) {
      if (c === 'identity_missing') {
        for (const d of ['ic', 'mypr', 'passport', 'ic_or_passport']) expect(v[`field_identity_${d}`], d).toBeTruthy();
      } else expect(v[`field_${c}`], c).toBeTruthy();
      if (c !== 'file_other') expect(v[`reason_${c}`], c).toBeTruthy();
      expect(v[`action_${c}`], c).toBeTruthy();
    }
    // The wage actions name the payroll month and the cycles, and never suggest editing a processed run.
    for (const c of ['action_epf_wage_not_recorded', 'action_epf_wage_inconsistent']) {
      expect(v[c]).toContain('{month}');
      expect(v[c]).toContain('{cycles}');
      expect(v[c]).toMatch(/payroll owner/);
    }
  });
});
