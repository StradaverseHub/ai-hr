/** Board 383bf151 — the Attendance Breakdown review: pure assembly, export cells, the two-sheet workbook, the screen's
 * shape and its words in every locale. No database: the stored-figure reconciliation lives in
 * test/383bf151-attendance-breakdown-db.test.ts. Every person and figure is invented. */
import {describe, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import {buffer} from 'node:stream/consumers';
import JSZip from 'jszip';
import type {AttendanceRangeRow} from '../core/attendance';
import {assembleAttendanceBreakdown, monthsBetween, shownAmountCompanies, type BreakdownFacts} from '../core/attendance-breakdown-read';
import {BREAKDOWN_TEXT_KEYS, breakdownDailyCells, breakdownDailyHeaders, breakdownPeriodCells, breakdownPeriodHeaders, moneyText, postingText} from '../core/attendance-breakdown-sheet';
import {workbookXlsxStream, type TransactionCell} from '../lib/transaction-xlsx-stream';

const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
const messages = (loc: string) => JSON.parse(readFileSync(`messages/${loc}.json`, 'utf8')) as {attendance: Record<string, unknown>};
const lookup = (obj: unknown, path: string) => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
/** A fake translator that echoes the key and its values, so assertions name the word without depending on a locale. */
const t = (key: string, values?: Record<string, string | number>) => values ? `${key}(${Object.entries(values).map(([k, v]) => `${k}=${v}`).join(',')})` : key;

const E1 = '00000000-0000-4000-8000-000000000001';
const C1 = '00000000-0000-4000-8000-0000000000c1';
function row(over: Partial<AttendanceRangeRow>): AttendanceRangeRow {
  return {
    date: '2026-03-02', attendanceId: 'a1', checkInAt: '09:00:00', checkOutAt: '19:00:00', status: 'present', dayType: 'normal',
    workedMinutes: 480, otMinutes: 0, lateMinutes: 0, earlyOutMinutes: 0, underMinutes: 0, lateDeductMinutes: 0, earlyOutDeductMinutes: 0,
    otFlatMinutes: null, ot00Minutes: null, ot10Minutes: null, ot15Minutes: null, ot20Minutes: null, ot30Minutes: null,
    calcTrace: null, context: null, employeeCode: 'FIC001', name: 'Fictional Worker', shiftCode: 'DAY', scheduledMinutes: 480,
    shiftStart: '09:00', shiftEnd: '18:00', ...over,
  } as AttendanceRangeRow;
}
function facts(over: Partial<BreakdownFacts>): BreakdownFacts {
  return {companyOf: new Map([[E1, C1]]), amountVisible: new Map([[C1, true]]), patterns: [], evidence: [], lines: [], allowances: [],
    formulas: [], deducting: new Set(), payslips: [], ...over};
}

describe('383bf151 · the eight columns left the table; their minutes did not leave the review', () => {
  const page = readFileSync('app/attendance/breakdown/page.tsx', 'utf8');
  const table = page.slice(page.indexOf('<thead className="bg-muted text-left text-xs uppercase text-muted-foreground">'));
  it('the daily table no longer has Flat OT, T 0.0, OT 1.0/1.5/2.0/3.0, OT Other Rate or Flag columns', () => {
    const head = table.slice(0, table.indexOf('</thead>'));
    expect(head.length).toBeGreaterThan(100);
    for (const gone of ['colOtFlat', 'colOt00', 'colOt10', 'colOt15', 'colOt20', 'colOt30', 'colOtOther', 'colFlag']) expect(head).not.toContain(`t('${gone}')`);
  });
  it('every day carries a Details disclosure with sections A to E, and the export keeps the minutes by rate', () => {
    expect(page).toContain('<details>');
    for (const section of ['sectionA', 'sectionB', 'sectionC', 'sectionD', 'sectionE']) expect(page).toContain(`t('breakdownReview.${section}')`);
    const headers = breakdownDailyHeaders(t);
    for (const rate of ['col.otFlat', 'col.ot00', 'col.ot10', 'col.ot15', 'col.ot20', 'col.ot30', 'col.otOther']) expect(headers).toContain(rate);
  });
  it('the period summary and the export menu are on the screen', () => {
    expect(page).toContain('<AttendanceBreakdownPeriodSummary');
    expect(page).toContain('<AttendanceBreakdownExportMenu');
    expect(page).toContain('readAttendanceBreakdown(s, selectedEmp, dayPage, from, to)');
  });
});

describe('383bf151 · assembly from stored facts only', () => {
  it('a legacy overtime day keeps minutes by rate and says Priced when payroll runs', () => {
    const r = row({workedMinutes: 600, otMinutes: 120, otFlatMinutes: 0, ot00Minutes: 0, ot10Minutes: 0, ot15Minutes: 90, ot20Minutes: 30, ot30Minutes: 0});
    const out = assembleAttendanceBreakdown(new Map([[E1, [r]]]), facts({}), '2026-03-02', '2026-03-02');
    const ot = out.days[0].overtime;
    expect(ot.kind).toBe('legacy');
    if (ot.kind !== 'legacy') return;
    expect(ot.byRate.ot15).toBe(90);
    expect(ot.byRate.ot20).toBe(30);
    const cells = breakdownDailyCells(out.days[0], t, 'statusPresent');
    const headers = breakdownDailyHeaders(t);
    expect(cells).toHaveLength(headers.length);
    expect(cells[headers.indexOf('col.otAmount')]).toBe('pricedAtPayroll');
    expect(cells[headers.indexOf('col.ot15')]).toBe(90);
    expect(cells[headers.indexOf('col.ot20')]).toBe(30);
  });

  // 274894d1: 08 Nov 2026 is a rest day and a public holiday with its replacement on 09 Nov.
  it('a date with two day types names the one used and, beside it, the other one', () => {
    const rows = [
      row({date: '2026-11-08', dayType: 'rest_day', dayUse: {used: 'rest_day', also: {kind: 'public_holiday', movedTo: '2026-11-09'}}}),
      row({date: '2026-11-09', dayType: 'holiday', shiftCode: 'DAY', dayUse: {used: 'replacement_holiday', also: {kind: 'workday'}}}),
      row({date: '2026-11-10', shiftCode: 'DAY'}),
    ];
    const out = assembleAttendanceBreakdown(new Map([[E1, rows]]), facts({}), '2026-11-08', '2026-11-10');
    expect(out.days.map((d) => [d.date, d.dayType, d.dayAlso ?? null])).toEqual([
      ['2026-11-08', 'rest', {dayType: 'holiday', movedTo: '2026-11-09'}], ['2026-11-09', 'replacement', {dayType: 'normal', movedTo: null}], ['2026-11-10', 'normal', null]]);
    const headers = breakdownDailyHeaders(t), at = (i: number) => breakdownDailyCells(out.days[i], t, 's').slice(headers.indexOf('col.dayType'), headers.indexOf('col.dayAlso') + 1);
    expect(headers.indexOf('col.dayAlso')).toBe(headers.indexOf('col.dayType') + 1);
    expect([at(0), at(1), at(2)]).toEqual([['dayType.rest', 'alsoMoved(date=09-Nov-2026)'], ['dayType.replacement', 'alsoShift(day=dayType.normal,shift=DAY)'], ['dayType.normal', '-']]);
  });

  it('a pattern day with no recorded calculation reads Not recorded, never a zero', () => {
    const r = row({formulaOvertime: {} as never, otMinutes: 60});
    const out = assembleAttendanceBreakdown(new Map([[E1, [r]]]), facts({}), '2026-03-02', '2026-03-02');
    expect(out.days[0].overtime).toEqual({kind: 'not_recorded'});
    const headers = breakdownDailyHeaders(t);
    expect(breakdownDailyCells(out.days[0], t, 's')[headers.indexOf('col.otActual')]).toBe('notRecorded');
  });

  it('a pattern day: payroll rights show the Pay Item and quantity; without them the lines and minutes are hidden', () => {
    const r = row({formulaOvertime: {} as never, otMinutes: 600});
    const pattern = {employmentId: E1, date: '2026-03-02', companyId: C1, sourceId: 's1', transferable: true, calculationId: 'k1', outcome: 'ready' as const, durationOutcome: 'ready' as const,
      approvalStatus: 'approved', payableNumerator: '600', payableDenominator: '1', currency: 'MYR', minorScale: 2, patternName: 'Fictional ranges',
      patternVersion: 3, settlementMode: 'cash' as const, batchPeriod: '2026-03', batchStatus: 'processed'};
    const line = {calculationId: 'k1', componentId: 'p1', code: 'OTQ', name: 'Fictional OT', amountMinorUnits: '0', quantityUnit: 'hours', quantityNumerator: '10', quantityDenominator: '1'};
    const shown = assembleAttendanceBreakdown(new Map([[E1, [r]]]), facts({patterns: [pattern], lines: [line]}), '2026-03-02', '2026-03-02').days[0].overtime;
    expect(shown).toMatchObject({kind: 'pattern', payable: {state: 'known', text: '600'}, lines: [{payItemCode: 'OTQ', quantity: {value: '10', unit: 'hours'}, amount: {state: 'priced_at_payroll'}}],
      posting: {state: 'sent', payMonth: '2026-03', final: false}});
    const hidden = assembleAttendanceBreakdown(new Map([[E1, [r]]]), facts({amountVisible: new Map([[C1, false]]), patterns: [pattern]}), '2026-03-02', '2026-03-02').days[0].overtime;
    expect(hidden).toMatchObject({kind: 'pattern', lines: 'hidden', eligible: {state: 'hidden'}, approved: {state: 'hidden'}});
    // The rule, explicit: final payable minutes are on the calculation row every administrator reads, so they stay
    // visible; eligible / approved minutes come only from the payroll-protected evidence row, so they are hidden.
    expect(hidden).toMatchObject({payable: {state: 'known', text: '600'}});
    const headers = breakdownDailyHeaders(t);
    const cells = breakdownDailyCells(assembleAttendanceBreakdown(new Map([[E1, [r]]]), facts({amountVisible: new Map([[C1, false]]), patterns: [pattern]}), '2026-03-02', '2026-03-02').days[0], t, 's');
    expect(cells[headers.indexOf('col.otAmount')]).toBe('amountHidden');
    expect(cells[headers.indexOf('col.otPayItemCode')]).toBe('amountHidden');
  });

  it('overtime that was sent to a payroll run the reader may not see reads Sent, without its month; absence, which only the payroll tells, reads No payroll access', () => {
    const r = row({formulaOvertime: {} as never, otMinutes: 600});
    const pattern = (settlementMode: 'cash' | 'toil' | null) => ({employmentId: E1, date: '2026-03-02', companyId: 'former', sourceId: 's1', transferable: true, calculationId: 'k1', outcome: 'ready' as const, durationOutcome: 'ready' as const,
      approvalStatus: 'approved', payableNumerator: '600', payableDenominator: '1', currency: 'MYR', minorScale: 2, patternName: 'Fictional ranges', patternVersion: 3, settlementMode, batchPeriod: null, batchStatus: null});
    const read = (mode: 'cash' | 'toil' | null) => assembleAttendanceBreakdown(new Map([[E1, [r]]]), facts({amountVisible: new Map([[C1, false]]), deducting: new Set([E1]), patterns: [pattern(mode)]}), '2026-03-02', '2026-03-02');
    const column = breakdownDailyHeaders(t).indexOf('col.otPosting'), cell = (mode: 'cash' | 'toil' | null) => breakdownDailyCells(read(mode).days[0], t, 's')[column];
    expect(read('cash').days[0].overtime).toMatchObject({settlement: 'cash', posting: {state: 'sent_unseen'}});
    expect([cell('cash'), cell('toil'), cell(null)]).toEqual(['posting.sent', 'toil', 'posting.notSent']);
    const [absence] = read('cash').periods, headers = breakdownPeriodHeaders(t), cells = breakdownPeriodCells(absence, t);
    expect(absence).toMatchObject({kind: 'absence', amount: {state: 'hidden'}, posting: {state: 'no_access'}});
    expect([cells[headers.indexOf('col.posting')], cells[headers.indexOf('col.payMonth')]]).toEqual(['posting.noAccess', '-']);
  });

  it('open month is Provisional, closed month is Final; a stored amount stays exactly as recorded', () => {
    const allowance = (batchStatus: string) => ({id: 'r1', payMonth: '2026-03', policyType: 'allowance', payItemId: 'p2', employmentId: E1, companyId: C1, code: 'FICT', name: 'Fictional allowance', periodFrom: '2026-03-02', periodTo: '2026-03-02',
      qualified: true, amount: '12.50', evidence: {period: {eligibleDates: ['2026-03-02']}}, payItemCode: 'ATT', payItemName: 'Attendance', batchPeriod: '2026-03', batchStatus});
    const open = assembleAttendanceBreakdown(new Map([[E1, [row({})]]]), facts({allowances: [allowance('processed')]}), '2026-03-02', '2026-03-02');
    expect(open.periods).toEqual([expect.objectContaining({kind: 'allowance', amount: {state: 'shown', amount: '12.50'}, posting: {state: 'sent', payMonth: '2026-03', final: false}})]);
    expect(postingText(open.periods[0].posting, t)).toBe('posting.provisional');
    expect(open.days[0].allowances).toEqual([expect.objectContaining({code: 'FICT', counted: true})]);
    const closed = assembleAttendanceBreakdown(new Map([[E1, [row({})]]]), facts({allowances: [allowance('closed')]}), '2026-03-02', '2026-03-02');
    expect(postingText(closed.periods[0].posting, t)).toBe('posting.final');
    const hidden = assembleAttendanceBreakdown(new Map([[E1, [row({})]]]), facts({amountVisible: new Map(), allowances: [allowance('closed')]}), '2026-03-02', '2026-03-02');
    expect(moneyText(hidden.periods[0].amount, t)).toBe('amountHidden');
    const cells = breakdownPeriodCells(open.periods[0], t);
    expect(cells).toHaveLength(breakdownPeriodHeaders(t).length);
    expect(cells[breakdownPeriodHeaders(t).indexOf('col.amount')]).toEqual({money: 12.5});
  });

  it('absence: a deducting policy before payroll runs is worked out at payroll, one row per month', () => {
    const out = assembleAttendanceBreakdown(new Map([[E1, [row({attendanceId: null, status: null})]]]), facts({deducting: new Set([E1])}), '2026-02-27', '2026-03-02');
    const absence = out.periods.filter((p) => p.kind === 'absence');
    expect(absence.map((p) => [p.periodFrom, p.periodTo])).toEqual([['2026-02-01', '2026-02-28'], ['2026-03-01', '2026-03-31']]);
    expect(absence.every((p) => p.amount.state === 'at_payroll')).toBe(true);
    expect(moneyText(absence[0].amount, t)).toBe('workedOutAtPayroll');
    expect(out.days[0].absence).toEqual({absent: true, policyDeducts: true});
  });

  it('names on the receipt exactly the companies whose amounts the projection shows', () => {
    const allowance = {id: 'r1', payMonth: '2026-03', policyType: 'allowance', payItemId: 'p2', employmentId: E1, companyId: C1, code: 'FICT', name: 'Fictional allowance', periodFrom: '2026-03-02', periodTo: '2026-03-02',
      qualified: true, amount: '12.50', evidence: null, payItemCode: 'ATT', payItemName: 'Attendance', batchPeriod: null, batchStatus: null};
    const shown = assembleAttendanceBreakdown(new Map([[E1, [row({})]]]), facts({allowances: [allowance]}), '2026-03-02', '2026-03-02');
    expect([...shownAmountCompanies(shown, new Map([[E1, C1]]))]).toEqual([C1]);
    const capped = assembleAttendanceBreakdown(new Map([[E1, [row({})]]]), facts({amountVisible: new Map([[C1, false]]), allowances: [allowance]}), '2026-03-02', '2026-03-02');
    expect([...shownAmountCompanies(capped, new Map([[E1, C1]]))]).toEqual([]);
    const none = assembleAttendanceBreakdown(new Map([[E1, [row({})]]]), facts({}), '2026-03-02', '2026-03-02');
    expect([...shownAmountCompanies(none, new Map([[E1, C1]]))]).toEqual([]);
  });

  it('monthsBetween spans a year boundary in order', () => {
    expect(monthsBetween('2025-12-30', '2026-02-01')).toEqual(['2025-12', '2026-01', '2026-02']);
    expect(monthsBetween('2026-03-05', '2026-03-05')).toEqual(['2026-03']);
  });
});

describe('383bf151 · the workbook', () => {
  it('writes Daily then Period results, and formula-like text stays inline text', async () => {
    const order: string[] = [];
    async function* rows(name: string, cells: TransactionCell[][]) { for (const c of cells) { order.push(name); yield c; } }
    const hostile = ['=HYPERLINK("http://x","y")', '+1+1', '-2', '@SUM(A1)', 'tab\tand\u0001control'];
    const stream = workbookXlsxStream([
      {name: 'Daily', headers: ['A', 'B'], rows: rows('daily', hostile.map((v) => [v, 1]))},
      {name: 'Period results', headers: ['C'], rows: rows('period', [['x']])},
    ]);
    const zip = await JSZip.loadAsync(await buffer(stream));
    expect(order).toEqual(['daily', 'daily', 'daily', 'daily', 'daily', 'period']);
    const book = await zip.file('xl/workbook.xml')!.async('string');
    expect(book.indexOf('Daily')).toBeGreaterThan(-1);
    expect(book.indexOf('Daily')).toBeLessThan(book.indexOf('Period results'));
    const sheet1 = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(sheet1).not.toMatch(/<f>/);
    for (const v of ['=HYPERLINK', '+1+1', '@SUM(A1)']) expect(sheet1).toContain(v);
    expect(sheet1).toContain('_x0001_');
    expect((sheet1.match(/t="inlineStr"/g) ?? []).length).toBeGreaterThanOrEqual(hostile.length);
    expect(await zip.file('xl/worksheets/sheet2.xml')!.async('string')).toContain('>x<');
  });
  it('refuses no sheets or duplicate titles', () => {
    expect(() => workbookXlsxStream([])).toThrow();
    const empty = async function* () {};
    expect(() => workbookXlsxStream([{name: 'A', headers: [], rows: empty()}, {name: 'A', headers: [], rows: empty()}])).toThrow();
  });
});

describe('383bf151 · words in every locale', () => {
  it('every sheet and screen key exists, non-empty, under attendance.breakdownReview in all six locales', () => {
    const en = messages('en').attendance.breakdownReview;
    expect(en).toBeTruthy();
    for (const loc of LOCALES) {
      const set = messages(loc).attendance.breakdownReview;
      for (const key of BREAKDOWN_TEXT_KEYS) {
        const v = lookup(set, key);
        expect(typeof v === 'string' && v.length > 0, `${loc}: ${key}`).toBe(true);
      }
    }
  });
  it('every literal breakdownReview key the screen and its parts read resolves in all six locales', () => {
    const files = ['app/attendance/breakdown/page.tsx', 'app/attendance/breakdown/period-summary.tsx'];
    const keys = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/t\('breakdownReview\.([\w.]+)'/g)) keys.add(m[1]);
    expect(keys.size).toBeGreaterThan(40);
    for (const loc of LOCALES) {
      const set = messages(loc).attendance.breakdownReview;
      for (const key of keys) expect(typeof lookup(set, key), `${loc}: ${key}`).toBe('string');
    }
  });
});
