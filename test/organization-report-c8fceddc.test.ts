/**
 * Board c8fceddc (plan revision 3) — the Organisation report's pure core: the closed field catalogue, the column
 * order and statutory pivot, the one row builder shared by the preview and the file, and the genuine BIFF8 .xls.
 * No database: the route's scope, filters, caps, audit and read cost are in organization-report-route-c8fceddc.
 *
 * Expected values are written out independently here (column counts, header text, cell text), never derived from
 * the module under test.
 */
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { createTranslator, type AbstractIntlMessages } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import {
  ALWAYS_FIELDS, DEFAULT_FIELDS, PREVIEW_ROWS, REPORT_FIELDS, XLS_MAX_COLUMNS, XLS_MAX_DATA_ROWS,
  availableReportFields, firstReportRows, normalizeReportFields, orderBankProfiles, parseReportFields,
  reportColumnHeader, reportColumnWidths, reportColumns, reportFilename, reportNeeds, reportRowCount, reportRows,
  statutoryBodiesFor, type ReportBankProfile, type ReportCompany, type ReportFieldKey, type ReportSource,
  type ReportText, type ReportTranslate,
} from '../lib/organization-report';
import { textSheetXls, xlsSheetName, XLS_CONTENT_TYPE } from '../lib/report-xls';

const translator = (messages: unknown, namespace: string, locale = 'en') => createTranslator({
  locale, messages: messages as AbstractIntlMessages, namespace,
} as Parameters<typeof createTranslator>[0]) as unknown as ReportTranslate;
const text = (messages: unknown = en, locale = 'en'): ReportText => ({
  org: translator(messages, 'admin.organization', locale),
  maybank: translator(messages, 'maybankPayment', locale),
  alliance: translator(messages, 'alliancePayment', locale),
});
const EN = text();

const company = (over: Partial<ReportCompany> & { id: string; name: string }): ReportCompany => ({
  code: null, registrationNo: null, statutoryStatus: 'missing', displayGroup: null, parentName: null, archived: false,
  country: 'MY', currency: 'MYR', industry: null, businessType: null, website: null, addressLine1: null,
  addressLine2: null, addressLine3: null, city: null, state: null, postcode: null, addressCountry: null, phone: null,
  fax: null, defaultPayrollCycle: null, ...over,
});
const profile = (over: Partial<ReportBankProfile> & { id: string; companyId: string }): ReportBankProfile => ({
  bank: 'maybank', accountLabel: null, corporateId: 'CORP', debitAccountNo: '000', accountName: null, accountType: null,
  branch: null, swiftCode: null, currency: 'MYR', orgName: null, isPrimary: false, ...over,
});

// Three companies in the listing's order: two bank accounts (primary listed second), none, and a non-MY company.
const ALPHA = company({ id: 'a', code: 'ALP', name: 'Alpha Fictional Sdn Bhd', registrationNo: '001234-X', statutoryStatus: 'complete', city: 'Ipoh', state: 'perak' });
const BETA = company({ id: 'b', code: 'BET', name: 'Beta Fictional Sdn Bhd', registrationNo: '0099', archived: true });
const GAMMA = company({ id: 'g', code: 'GAM', name: 'Gamma Fictional Pte Ltd', country: 'SG', statutoryStatus: 'not_required' });
const SOURCE: ReportSource = {
  companies: [ALPHA, BETA, GAMMA],
  bankProfiles: [
    profile({ id: 'p2', companyId: 'a', bank: 'cimb', accountLabel: 'Statutory — CIMB', debitAccountNo: '8001234567', isPrimary: false }),
    profile({ id: 'p1', companyId: 'a', bank: 'maybank', accountLabel: 'Payroll — Maybank', debitAccountNo: '0012345678901234', isPrimary: true, accountType: 'current', fileStateCode: '08' }),
    profile({ id: 'p9', companyId: 'g', bank: 'maybank', debitAccountNo: 'SG-NEVER-SHOWN' }),
  ],
  authorities: [
    { companyId: 'a', authority: 'epf', accountNo: '0023456789', bankProfileId: 'p1' },
    { companyId: 'a', authority: 'lhdn', accountNo: null, bankProfileId: null },
  ],
  identities: [{ companyId: 'a', epfEmployerNo: '000111', socsoEmployerCode: 'S-22', lhdnEmployerNo: null, hrdfStatus: 'mandatory' }],
  stateLabels: new Map([['perak', 'Perak']]),
};

describe('the closed field catalogue', () => {
  it('offers 22 General, 16 Bank Account and 5 Statutory fields, and Default payroll cycle only with Payroll', () => {
    const count = (group: string, payrollOn: boolean) => availableReportFields({ payrollOn }).filter((f) => f.group === group).length;
    expect([count('general', true), count('bank', true), count('statutory', true)]).toEqual([22, 16, 5]);
    expect(count('general', false)).toBe(21);
    expect(availableReportFields({ payrollOn: false }).some((f) => f.key === 'general.defaultPayrollCycle')).toBe(false);
  });

  it('always starts with Company code and Legal name, and ticks the seven listing columns by default', () => {
    expect(ALWAYS_FIELDS).toEqual(['general.companyCode', 'general.legalName']);
    expect(DEFAULT_FIELDS).toEqual([
      'general.companyCode', 'general.legalName', 'general.registrationNo', 'general.statutoryStatus',
      'general.displayGroup', 'general.parentCompany', 'general.companyStatus',
    ]);
  });

  it('refuses unknown or injection-shaped keys outright rather than dropping them', () => {
    for (const bad of ['general.legalName;drop table company', 'general.passwordHash', '__proto__', 'statutory.status.epf', 'bank.debitAccountNo OR 1=1']) {
      expect(parseReportFields(['general.registrationNo', bad], { payrollOn: true }), bad).toEqual({ ok: false, reason: 'unknown' });
    }
    expect(parseReportFields(Array(REPORT_FIELDS.length + 1).fill('general.city'), { payrollOn: true })).toEqual({ ok: false, reason: 'tooMany' });
  });

  it('needs one field besides the two always-first columns, and refuses Default payroll cycle while Payroll is off', () => {
    expect(parseReportFields([], { payrollOn: true })).toEqual({ ok: false, reason: 'empty' });
    expect(parseReportFields(['general.companyCode,general.legalName'], { payrollOn: true })).toEqual({ ok: false, reason: 'empty' });
    expect(parseReportFields(['general.defaultPayrollCycle'], { payrollOn: false })).toEqual({ ok: false, reason: 'payrollOff' });
    expect(parseReportFields(['general.defaultPayrollCycle'], { payrollOn: true })).toEqual({
      ok: true, fields: ['general.companyCode', 'general.legalName', 'general.defaultPayrollCycle'],
    });
  });

  it('puts the keys in canonical order, once each, whatever order and form they arrive in', () => {
    expect(parseReportFields(['statutory.status', 'bank.bank,general.city', 'bank.bank', ' general.city '], { payrollOn: true })).toEqual({
      ok: true, fields: ['general.companyCode', 'general.legalName', 'general.city', 'bank.bank', 'statutory.status'],
    });
  });

  it('names every field in all six languages', () => {
    const catalogues = { en, ms, ta, th, vi, zh } as Record<string, unknown>;
    const at = (node: unknown, path: string) => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), node);
    const keys = [...new Set([...REPORT_FIELDS.map((f) => f.labelKey), 'report.statutoryColumn', 'report.yes', 'report.no', 'report.sheetName',
      'report.empty', 'report.tooMany', 'report.refused.unknown', 'report.refused.empty', 'report.refused.payrollOff', 'report.refused.tooMany'])];
    for (const [locale, messages] of Object.entries(catalogues)) for (const key of keys) {
      const value = at(messages, `admin.organization.${key}`);
      expect(typeof value === 'string' && value.length > 0, `${locale} admin.organization.${key}`).toBe(true);
    }
  });
});

describe('columns', () => {
  it('pivots statutory fields per body, only where they apply', () => {
    expect(statutoryBodiesFor('filingNumber')).toEqual(['epf', 'socso', 'lhdn']);
    expect(statutoryBodiesFor('hrdfRate')).toEqual(['hrdf']);
    expect(statutoryBodiesFor('status')).toEqual(['epf', 'socso', 'eis', 'lhdn', 'hrdf', 'zakat', 'ptptn', 'tabung_haji']);
    const ids = reportColumns(['statutory.filingNumber', 'statutory.hrdfRate', 'statutory.accountNo']).map((c) => c.id);
    expect(ids).toEqual([
      'general.companyCode', 'general.legalName',
      'statutory.filingNumber.epf', 'statutory.accountNo.epf',
      'statutory.filingNumber.socso', 'statutory.accountNo.socso',
      'statutory.accountNo.eis',
      'statutory.filingNumber.lhdn', 'statutory.accountNo.lhdn',
      'statutory.hrdfRate.hrdf', 'statutory.accountNo.hrdf',
      'statutory.accountNo.zakat', 'statutory.accountNo.ptptn', 'statutory.accountNo.tabung_haji',
    ]);
  });

  it('has 66 columns with everything ticked (65 without Payroll), inside the 256 a sheet allows', () => {
    // 22 General + 16 Bank + Statutory (8 status + 3 filing + 1 HRDF + 8 account + 8 paid from = 28).
    expect(reportColumns(REPORT_FIELDS.map((f) => f.key))).toHaveLength(66);
    expect(reportColumns(availableReportFields({ payrollOn: false }).map((f) => f.key))).toHaveLength(65);
    expect(XLS_MAX_COLUMNS).toBe(256);
    expect(XLS_MAX_DATA_ROWS).toBe(65_535);
  });

  it('heads a statutory column "<body> - <field>" in the reader\'s language', () => {
    const [, , epfAccount] = reportColumns(['statutory.accountNo']);
    expect(reportColumnHeader(epfAccount, EN.org)).toBe('EPF (KWSP) - Employer account / reference no.');
    expect(reportColumnHeader(reportColumns(['general.city'])[0], EN.org)).toBe('Company code');
    const malay = text(ms, 'ms');
    expect(reportColumnHeader(epfAccount, malay.org)).toBe('KWSP (EPF) - No. akaun / rujukan majikan');
  });

  it('reads only what the ticked columns need', () => {
    expect(reportNeeds(['general.city'])).toEqual({ bank: false, bankProfiles: false, authorities: false, identities: false, states: false });
    expect(reportNeeds(['general.state', 'statutory.paidFrom'])).toEqual({ bank: false, bankProfiles: true, authorities: true, identities: false, states: true });
    expect(reportNeeds(['bank.bank', 'statutory.hrdfRate'])).toEqual({ bank: true, bankProfiles: true, authorities: false, identities: true, states: false });
  });
});

describe('row shape', () => {
  const FIELDS = normalizeReportFields(['general.registrationNo', 'general.statutoryStatus', 'general.companyStatus', 'general.state', 'bank.bank',
    'bank.debitAccountNo', 'bank.isPrimary', 'bank.accountType', 'bank.fileStateCode', 'statutory.status',
    'statutory.filingNumber', 'statutory.hrdfRate', 'statutory.paidFrom'] as ReportFieldKey[]);
  const header = () => reportColumns(FIELDS).map((c) => reportColumnHeader(c, EN.org));
  const rows = () => [...reportRows(SOURCE, FIELDS, EN)];
  const col = (name: string) => header().indexOf(name);

  it('gives a company one row per bank account, primary first, repeating its other cells', () => {
    const all = rows();
    const alpha = all.filter((r) => r[0] === 'ALP');
    expect(alpha).toHaveLength(2);
    expect(alpha.map((r) => r[col('Bank')])).toEqual(['Maybank', 'CIMB Bank']);
    expect(alpha.map((r) => r[col('Employer debit account')])).toEqual(['0012345678901234', '8001234567']);
    expect(alpha.map((r) => r[col('Primary account')])).toEqual(['Yes', 'No']);
    expect(alpha[0][col('Account type')]).toBe('Current');
    expect(alpha[0][col('Bank file state code')]).toBe('08 · Perak');
    const repeated = (r: (string | null)[]) => r.filter((_, i) => !['Bank', 'Employer debit account', 'Primary account', 'Account type', 'Bank file state code'].includes(header()[i]));
    expect(repeated(alpha[0])).toEqual(repeated(alpha[1]));
    expect(alpha[0][col('Reg. no.')]).toBe('001234-X');
    expect(alpha[0][col('State')]).toBe('Perak');
    expect(alpha[0][col('Statutory status')]).toBe('Complete');
  });

  it('keeps one row with empty bank cells for a company with no account, and blanks a non-Malaysian company', () => {
    const [beta] = rows().filter((r) => r[0] === 'BET');
    expect(beta[col('Bank')]).toBeNull();
    expect(beta[col('Employer debit account')]).toBeNull();
    expect(beta[col('Company status')]).toBe('Archived');
    expect(beta[col('EPF (KWSP) - Status')]).toBe('Not set up');
    const gamma = rows().filter((r) => r[0] === 'GAM');
    expect(gamma).toHaveLength(1);
    expect(gamma[0][col('Bank')]).toBeNull();
    expect(gamma[0][col('EPF (KWSP) - Status')]).toBeNull();
    expect(JSON.stringify(rows())).not.toContain('SG-NEVER-SHOWN');
  });

  it('shows statutory cells as the Statutory tab does', () => {
    const [alpha] = rows();
    expect(alpha[col('EPF (KWSP) - Status')]).toBe('Configured');
    expect(alpha[col('Income Tax (LHDN) - Status')]).toBe('Configured');
    expect(alpha[col('Zakat - Status')]).toBe('Not set up');
    expect(alpha[col('EPF (KWSP) - Filing number')]).toBe('000111');
    expect(alpha[col('SOCSO & EIS (PERKESO) - Filing number')]).toBe('S-22');
    expect(alpha[col('Income Tax (LHDN) - Filing number')]).toBeNull();
    expect(alpha[col('HRD Corp - HRDF Contribution Rate')]).toBe('1.0% Contribution');
    expect(alpha[col('EPF (KWSP) - Paid from')]).toBe('Payroll — Maybank · 0012345678901234');
    expect(alpha[col('Income Tax (LHDN) - Paid from')]).toBeNull();
    expect(header().filter((h) => h.endsWith('HRDF Contribution Rate'))).toEqual(['HRD Corp - HRDF Contribution Rate']);
  });

  it('is one row per company when no Bank Account column is ticked', () => {
    const plain = normalizeReportFields(['general.city', 'statutory.status']);
    expect([...reportRows(SOURCE, plain, EN)].map((r) => r[0])).toEqual(['ALP', 'BET', 'GAM']);
    expect(reportRowCount(SOURCE, plain)).toBe(3);
  });

  it('counts exactly the rows it builds', () => {
    expect(reportRowCount(SOURCE, FIELDS)).toBe(4);
    expect(rows()).toHaveLength(4);
  });

  it('orders accounts primary first, then by label, then as read', () => {
    const ordered = orderBankProfiles([
      { isPrimary: false, accountLabel: 'B', id: 1 }, { isPrimary: false, accountLabel: 'A', id: 2 },
      { isPrimary: true, accountLabel: 'Z', id: 3 }, { isPrimary: false, accountLabel: 'A', id: 4 },
    ]);
    expect(ordered.map((p) => p.id)).toEqual([3, 2, 4, 1]);
  });

  it('describes a bank\'s own file settings with the Edit page\'s defaults when none were saved', () => {
    const f = normalizeReportFields(['bank.fileSettings']);
    const [maybank] = [...reportRows({ ...SOURCE, companies: [ALPHA] }, f, EN)];
    expect(maybank[2]).toBe('Maybank File Format Version: Maybank2E-RC V7.4 · Hash handling: Leave hash blank (initial file) · Zakat classification: 1 · Pendapatan');
    const alliance = [...reportRows({ ...SOURCE, companies: [BETA], bankProfiles: [profile({ id: 'x', companyId: 'b', bank: 'alliance_bank' })] }, f, EN)];
    expect(alliance[0][2]).toMatch(/^Salary payment file type: Payroll \/ Bulk Payment · Salary: /);
  });
});

describe('the .xls file', () => {
  const FIELDS = normalizeReportFields(['general.registrationNo', 'general.city', 'bank.debitAccountNo', 'bank.accountName']);
  const header = reportColumns(FIELDS).map((c) => reportColumnHeader(c, EN.org));
  const long = 'L'.repeat(400);
  const source: ReportSource = {
    ...SOURCE,
    companies: [ALPHA, { ...BETA, city: '=1+1' }, GAMMA],
    bankProfiles: [...SOURCE.bankProfiles.filter((p) => p.companyId === 'a'), profile({ id: 'pb', companyId: 'b', debitAccountNo: '00000042', accountName: long })],
  };
  const file = textSheetXls({ sheetName: EN.org('report.sheetName'), header, rows: reportRows(source, FIELDS, EN), widths: reportColumnWidths(header, reportRows(source, FIELDS, EN)) });
  const wb = XLSX.read(file, { type: 'buffer', cellStyles: true });
  const ws = wb.Sheets[wb.SheetNames[0]];

  it('is a genuine Excel 97-2003 compound file with one sheet', () => {
    expect(file.subarray(0, 8).toString('hex')).toBe('d0cf11e0a1b11ae1');
    expect(XLS_CONTENT_TYPE).toBe('application/vnd.ms-excel');
    expect(wb.SheetNames).toEqual(['Organization report']);
    expect(reportFilename('2026-12-16')).toBe('organization-report-2026-12-16.xls');
  });

  it('heads its columns in the reader\'s language', () => {
    const top = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1 })[0];
    expect(top).toEqual(['Company code', 'Legal name', 'Reg. no.', 'City', 'Employer debit account', 'Account holder name']);
  });

  it('keeps every value as text: leading zeros, long numbers, formula-looking text and long text survive', () => {
    const cells = Object.entries(ws).filter(([k]) => !k.startsWith('!')).map(([, v]) => v as XLSX.CellObject);
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.every((c) => c.t === 's' && c.f === undefined)).toBe(true);
    expect(ws.E2.v).toBe('0012345678901234');
    expect(ws.C2.v).toBe('001234-X');
    expect(ws.C4.v).toBe('0099');
    expect(ws.E4.v).toBe('00000042');
    expect(ws.D4.v).toBe('=1+1');
    expect(ws.F4.v).toBe(long);
  });

  it('leaves an empty field truly empty', () => {
    // Gamma (row 5) has no registration number, no city and, outside Malaysia, no bank cells.
    expect(ws.A5.v).toBe('GAM');
    for (const ref of ['C5', 'D5', 'E5', 'F5']) expect(ws[ref], ref).toBeUndefined();
  });

  it('sets column widths', () => {
    const cols = ws['!cols'] ?? [];
    expect(cols).toHaveLength(header.length);
    // The 400-character name is clamped to the widest column (60 characters); a short column keeps at least 10.
    expect(Math.round(cols[5]?.wch ?? 0)).toBeGreaterThanOrEqual(55);
    expect(Math.round(cols[3]?.wch ?? 0)).toBeLessThan(Math.round(cols[5]?.wch ?? 0));
  });

  it('builds the preview from the same rows as the file: the preview is the file\'s first 100 rows', () => {
    const many: ReportSource = {
      ...SOURCE,
      companies: Array.from({ length: 150 }, (_, i) => company({ id: `c${i}`, code: `C${String(i).padStart(3, '0')}`, name: `Fictional ${i} Sdn Bhd`, registrationNo: `00${i}` })),
      bankProfiles: [profile({ id: 'q1', companyId: 'c1', debitAccountNo: '01' }), profile({ id: 'q2', companyId: 'c1', debitAccountNo: '02', isPrimary: true })],
    };
    const preview = firstReportRows(many, FIELDS, EN, PREVIEW_ROWS);
    const sheet = XLSX.read(textSheetXls({ sheetName: 'x', header, rows: reportRows(many, FIELDS, EN) }), { type: 'buffer' });
    const fileRows = XLSX.utils.sheet_to_json<(string | null)[]>(sheet.Sheets.x, { header: 1, defval: null, blankrows: true }).slice(1);
    expect(fileRows).toHaveLength(151);
    expect(preview).toHaveLength(100);
    expect(preview).toEqual(fileRows.slice(0, 100));
    expect(preview[1][4]).toBe('02');
    expect(preview[2][4]).toBe('01');
  });

  it('names a sheet within BIFF8 rules', () => {
    expect(xlsSheetName('A/B:C*D?E[F]G\\H')).toBe('A B C D E F G H');
    expect(xlsSheetName('x'.repeat(40))).toHaveLength(31);
    expect(xlsSheetName('  ')).toBe('Sheet1');
  });
});
