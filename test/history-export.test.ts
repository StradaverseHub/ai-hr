/**
 * 0fcb2557 — the Transaction View › History "Export to Excel" builder.
 *
 * The file this builds is used to RECONCILE payroll against the screen, so the defects worth pinning are
 * the ones that would produce a plausible-looking spreadsheet that is wrong:
 *   • a figure that disagrees with the expanded panel it was taken from (the employee-share trap);
 *   • a named allowance printing 0 on a payslip it was never on, which is a claim, not a blank;
 *   • recorded items — a MIXED population that includes negative deductions and no-cash-impact lines —
 *     merged into the allowance columns, where their codes can collide with real earnings;
 *   • "RM 5,600.00" instead of 5600.00, which turns a summable column into text;
 *   • a grand-total row inside the table, which is what breaks Excel's own sort and filter;
 *   • the "no per-item detail was saved" note missing, so a blank column reads as a bug in the payroll.
 *
 * Pure unit test — no DB. The builder is presentation-only over already-fetched, already scope-guarded
 * rows, exactly like test/history-pivot.test.ts next door.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProcessedPayslipViewRow } from '../core/payroll-view';
import { deriveHistoryBreakdown } from '../app/payroll/transaction-view/history-breakdown';
import {
  HISTORY_EXPORT_FIXED_COLUMNS,
  HISTORY_EXPORT_FREEZE,
  RECORDED_ITEM_PREFIX,
  buildHistoryExport,
} from '../app/payroll/transaction-view/history-export';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { toOpenXmlReport } from '../lib/report-xlsx';
import { historyWorkbookQuery, type HistoryWorkbookStrings } from '../app/payroll/transaction-view/history-workbook';
import en from '../messages/en.json';

let seq = 0;
function slip(overrides: Partial<ProcessedPayslipViewRow> = {}): ProcessedPayslipViewRow {
  seq += 1;
  return {
    id: `00000000-0000-0000-0000-00000000${String(seq).padStart(4, '0')}`,
    employmentId: '00000000-0000-0000-0000-0000000000e1',
    employeeName: 'Ismail bin Hassan',
    employeeCode: '100180',
    companyId: '00000000-0000-0000-0000-0000000000c1',
    company: 'ISEDECOR BINA SDN BHD',
    payPeriod: '2026-01',
    runType: 'regular',
    runSeq: 1,
    batchStatus: 'processed',
    releasedAt: null,
    version: 1,
    // The reporter's own screenshot: 5500 basic + 100 handphone allowance = 5600 gross,
    // 616.00 + 27.75 + 11.10 + 1680.00 = 2334.85 deducted, 3265.15 net.
    basic: '5500.00',
    allowance: '100.00',
    overtime: '0.00',
    bonus: '0.00',
    gross: '5600.00',
    statutory: {
      epfEmployee: 616,
      socsoEmployee: 27.75,
      eisEmployee: 11.1,
      pcb: 1680,
      epfEmployer: 672,
      socsoEmployer: 97.15,
      eisEmployer: 11.1,
      hrdf: 56,
      componentLines: [
        { code: 'HANDPHONE', name: 'Handphone Allowance', amount: 100, buckets: [{ bucket: 'wage', amount: 100 }] },
      ],
    },
    // 970e4143 — ProcessedPayslipViewRow now carries the payslip's stored "Other deductions" column
    // (the two Transaction History surfaces could not reconcile without it). 0 on this baseline.
    otherDeductions: '0.00',
    totalDeductions: '2334.85',
    net: '3265.15',
    ...overrides,
  };
}

const HRDF_COMPANY = '00000000-0000-0000-0000-0000000000c1';

const build = (rows: ProcessedPayslipViewRow[], extra: Record<string, unknown> = {}) =>
  buildHistoryExport({
    rows,
    hrdfRegisteredCompanyIds: [HRDF_COMPANY],
    cycleLabels: { regular: 'Regular', off_cycle: 'Off cycle', bonus: 'Bonus', adjustment: 'Adjustment' },
    statusLabels: { draft: 'Draft', processed: 'Processed', closed: 'Closed' },
    title: 'Payroll Transaction History',
    filename: 'payroll-transaction-history',
    filterCaption: 'This view',
    filterDescription: 'Company: All  ·  Employee: All',
    detailNote: 'DETAIL-NOTE',
    ...extra,
  });

/** Index of a column by header, or -1. */
const col = (data: { columns: string[] }, header: string) => data.columns.indexOf(header);

/** The headings between two headings (exclusive). */
const between = (data: { columns: string[] }, from: string, to: string) =>
  data.columns.slice(col(data, from) + 1, col(data, to));
/** The money columns, after the fixed block. */
const money = (data: { columns: string[] }) => data.columns.slice(HISTORY_EXPORT_FIXED_COLUMNS.length);
const sum = (r: (string | number | null)[], idx: number[]) =>
  Math.round(idx.reduce((t, i) => t + Number(r[i] || 0), 0) * 100) / 100;

describe('0fcb2557 — the History export is ONE wide sheet', () => {
  it('every payslip is one row, and the named allowance is a COLUMN rather than a buried line', () => {
    const data = build([slip()]);
    expect(data.columns.slice(0, HISTORY_EXPORT_FIXED_COLUMNS.length)).toEqual([...HISTORY_EXPORT_FIXED_COLUMNS]);
    expect(data.columns).toContain('Handphone Allowance');
    expect(data.rows).toHaveLength(1);

    const r = data.rows[0];
    expect(r[col(data, 'Payroll Period')]).toBe('2026-01');
    expect(r[col(data, 'Payroll Cycle')]).toBe('Regular');
    expect(r[col(data, 'Employee ID')]).toBe('100180');
    expect(r[col(data, 'Employee Name')]).toBe('Ismail bin Hassan');
    expect(r[col(data, 'Company')]).toBe('ISEDECOR BINA SDN BHD');
    expect(r[col(data, 'Status')]).toBe('Processed');
    expect(r[col(data, 'Handphone Allowance')]).toBe('100.00');
  });

  it('NO grand-total row: the last row is a payslip, not a sum', () => {
    const data = build([slip(), slip({ payPeriod: '2025-12' }), slip({ payPeriod: '2025-11' })]);
    expect(data.rows).toHaveLength(3);
    for (const r of data.rows) {
      expect(String(r[col(data, 'Employee Name')])).not.toBe('');
      expect(String(r[col(data, 'Payroll Period')])).toMatch(/^\d{4}-\d{2}$/);
    }
  });
});

describe('a74c4ba8 — the columns after Status run in the reporter’s order', () => {
  it('the fixed block up to Status is unchanged', () => {
    expect([...HISTORY_EXPORT_FIXED_COLUMNS]).toEqual([
      'Payroll Period', 'Payroll Cycle', 'Employee ID', 'Employee Name', 'Run No.', 'Company', 'Covered From', 'Covered To', 'Status',
    ]);
  });

  it('basic, earnings, Total Earning, deductions, Total Deduction, Net Pay, non-payable, contributions, Total Employer Contribution last', () => {
    const data = build([slip({
      statutory: {
        epfEmployee: 616, socsoEmployee: 27.75, eisEmployee: 11.1, pcb: 1680,
        epfEmployer: 672, socsoEmployer: 97.15, eisEmployer: 11.1, hrdf: 56,
        salaryBasis: { version: 1, basicSalary: 5500 },
        componentLines: [
          { code: 'HANDPHONE', name: 'Handphone Allowance', amount: 100, buckets: [{ bucket: 'wage', amount: 100 }] },
        ],
        recordLines: [
          { code: 'BIKCAR', name: 'Car benefit', amount: 800, nonPayable: true },
          { code: 'GTL', name: 'Group term life', amount: 25, nonPayable: true, kind: 'contribution' },
        ],
      },
    })]);
    expect(money(data)).toEqual([
      'Basic Salary (Original)', 'Pro-Rate Basic Salary',
      'Handphone Allowance', 'Total Earning',
      'EPF', 'SOCSO', 'SKBBK', 'EIS', 'PCB', 'CP38', 'Zakat', 'Total Deduction',
      'Net Pay',
      'Car benefit',
      'Employer EPF', 'Employer SOCSO', 'Employer EIS', 'HRDF', 'Group term life', 'Total Employer Contribution',
    ]);
    const r = data.rows[0];
    expect(r[col(data, 'Car benefit')]).toBe('800.00');
    expect(r[col(data, 'Group term life')]).toBe('25.00');
    // The total is the employer columns before it: 672 + 97.15 + 11.10 + 56 + 25.
    expect(r[col(data, 'Total Employer Contribution')]).toBe('861.25');
  });

  it('THE INVARIANT: the totals are the stored figures, and the columns before each total add up to it', () => {
    const rows = [
      slip(),
      slip({ payPeriod: '2025-12', basic: '4000.00', allowance: '210.50', gross: '4210.50', totalDeductions: '901.15', net: '3309.35',
        statutory: { epfEmployee: 616, socsoEmployee: 27.75, eisEmployee: 11.1, pcb: 246.3,
          componentLines: [{ code: 'TRAVEL', name: 'Travel Allowance', amount: 210.5, buckets: [{ bucket: 'wage', amount: 210.5 }] }] } }),
      // Overtime the run did not itemise, and an unexplained deduction (a loan): both stay in the file.
      slip({ payPeriod: '2025-11', overtime: '150.00', gross: '5750.00', otherDeductions: '300.00', totalDeductions: '2634.85', net: '3115.15' }),
    ];
    const data = build(rows);
    rows.forEach((row, i) => {
      const b = deriveHistoryBreakdown(row);
      const r = data.rows[i];
      expect(r[col(data, 'Total Earning')]).toBe(b.gross.toFixed(2));
      expect(r[col(data, 'Total Deduction')]).toBe(b.totalDeductions.toFixed(2));
      expect(r[col(data, 'Net Pay')]).toBe(b.net.toFixed(2));
      const earnings = ['Pro-Rate Basic Salary', ...between(data, 'Pro-Rate Basic Salary', 'Total Earning')].map((h) => col(data, h));
      expect(sum(r, earnings), `earnings of row ${i}`).toBe(b.gross);
      const deductions = between(data, 'Total Earning', 'Total Deduction').map((h) => col(data, h));
      expect(sum(r, deductions), `deductions of row ${i}`).toBe(b.totalDeductions);
    });
    expect(data.columns).toContain('Overtime (not itemised)');
    expect(data.columns).toContain('Other Deductions (not itemised)');
    expect(data.rows[2][col(data, 'Overtime (not itemised)')]).toBe('150.00');
    expect(data.rows[2][col(data, 'Other Deductions (not itemised)')]).toBe('300.00');
    // A payslip with nothing un-itemised leaves those cells blank rather than 0.
    expect(data.rows[0][col(data, 'Overtime (not itemised)')]).toBe('');
  });

  it('Basic Salary (Original) is the salary the run SAVED, blank when it saved none — never derived', () => {
    const prorated = slip({ basic: '2750.00', allowance: '100.00', gross: '2850.00',
      statutory: { salaryBasis: { version: 1, basicSalary: 5500 },
        componentLines: [{ code: 'HANDPHONE', name: 'Handphone Allowance', amount: 100, buckets: [{ bucket: 'wage', amount: 100 }] }] } });
    const old = slip({ payPeriod: '2025-12' });
    const data = build([prorated, old]);
    expect(data.rows[0][col(data, 'Basic Salary (Original)')]).toBe('5500.00');
    expect(data.rows[0][col(data, 'Pro-Rate Basic Salary')]).toBe('2750.00');
    expect(data.rows[1][col(data, 'Basic Salary (Original)')]).toBe('');
    expect(data.rows[1][col(data, 'Pro-Rate Basic Salary')]).toBe('5500.00');
  });

  it('overtime the attendance engine recorded is itemised by its leg, with the panel’s words', () => {
    const row = slip({ overtime: '120.00', gross: '5720.00', net: '3385.15', statutory: {
      epfEmployee: 616, socsoEmployee: 27.75, eisEmployee: 11.1, pcb: 1680,
      componentLines: [{ code: 'HANDPHONE', name: 'Handphone Allowance', amount: 100, buckets: [{ bucket: 'wage', amount: 100 }] }],
      otDetail: { lines: [{ kind: 'workday', qty: 8, unit: 'hours', rate: 15, amount: 120 }] },
    } });
    const b = deriveHistoryBreakdown(row);
    expect(b.overtimeLines, 'the fixture reaches the leg path').toHaveLength(1);
    const data = build([row]);
    expect(data.rows[0][col(data, 'Overtime — normal working day')]).toBe('120.00');
    expect(data.columns).not.toContain('Overtime (not itemised)');
    const earnings = ['Pro-Rate Basic Salary', ...between(data, 'Pro-Rate Basic Salary', 'Total Earning')].map((h) => col(data, h));
    expect(sum(data.rows[0], earnings)).toBe(b.gross);
  });

  it('deduction pay items the run stamped are their own columns, inside Total Deduction', () => {
    const row = slip({ otherDeductions: '80.00', totalDeductions: '2414.85', net: '3185.15', statutory: {
      epfEmployee: 616, socsoEmployee: 27.75, eisEmployee: 11.1, pcb: 1680,
      componentLines: [
        { code: 'HANDPHONE', name: 'Handphone Allowance', amount: 100, buckets: [{ bucket: 'wage', amount: 100 }] },
        { code: 'D0030', name: 'Monthly Parking', amount: 80, buckets: [{ bucket: 'deduct', amount: 80 }] },
      ],
    } });
    const data = build([row]);
    expect(between(data, 'Zakat', 'Total Deduction')).toEqual(['Monthly Parking']);
    expect(data.rows[0][col(data, 'Monthly Parking')]).toBe('80.00');
    expect(data.columns).not.toContain('Other Deductions (not itemised)');
  });

  it('every employee gets the same columns; a code with no catalogue entry is never dropped', () => {
    const data = build([
      slip(),
      slip({ employeeName: 'B', allowance: '50.00', gross: '5550.00', statutory: {
        componentLines: [{ code: 'CUSTOM9', name: 'Custom site allowance', amount: 50, buckets: [{ bucket: 'wage', amount: 50 }] }] } }),
    ]);
    expect(data.rows.every((r) => r.length === data.columns.length)).toBe(true);
    expect(data.rows[1][col(data, 'Custom site allowance')]).toBe('50.00');
    expect(data.rows[0][col(data, 'Custom site allowance')]).toBe('');
  });
});

describe('a74c4ba8 — the Payroll Cycle column names the configured cycle', () => {
  const CYCLE = '00000000-0000-0000-0000-0000000000f1';
  it('a run opened under a cycle prints that cycle’s name, not the run type', () => {
    const data = build([slip({ payrollCycleId: CYCLE })], { cycleNames: { [CYCLE]: 'Monthly' } });
    expect(data.rows[0][col(data, 'Payroll Cycle')]).toBe('Monthly');
  });
  it('a run opened under no cycle (or one not in the export’s companies) keeps the run-type caption', () => {
    const data = build([slip({ payrollCycleId: null }), slip({ payrollCycleId: CYCLE })]);
    expect(data.rows.map((r) => r[col(data, 'Payroll Cycle')])).toEqual(['Regular', 'Regular']);
  });
  it('imported history keeps its "… - By Import" label', () => {
    const data = build([slip({ runType: 'adjustment', payrollCycleId: CYCLE, historyImportAttemptId: '00000000-0000-0000-0000-0000000000a1', historyImportCycleName: 'Monthly' })],
      { cycleNames: { [CYCLE]: 'Weekly' } });
    expect(data.rows[0][col(data, 'Payroll Cycle')]).toBe('Monthly - By Import');
  });
});

describe('0fcb2557 — figures are numbers, not text', () => {
  it('money cells are bare decimals, and the workbook stores them as NUMBERS shown with two decimals', async () => {
    const data = build([slip()]);
    const r = data.rows[0];
    for (const c of ['Total Earning', 'EPF', 'Total Deduction', 'Net Pay', 'Handphone Allowance']) {
      expect(String(r[col(data, c)]), c).toMatch(/^-?\d+\.\d{2}$/);
    }
    const file = await toOpenXmlReport(data, data.format);
    const book = XLSX.read(file.bytes, { type: 'array', cellNF: true });
    const sheet = book.Sheets[book.SheetNames[0]];
    const table = XLSX.utils.sheet_to_json<(string | number)[]>(sheet, { header: 1, blankrows: false, raw: true });
    const heading = table.findIndex((row) => row[0] === 'Payroll Period');
    const row = table[heading + 1];
    expect(row[col(data, 'Total Earning')]).toBe(5600);
    expect(row[col(data, 'Net Pay')]).toBe(3265.15);
    // The sheet row of the heading (sheet_to_json above skips the blank row between captions and table).
    let headingRow = 0;
    while (sheet[XLSX.utils.encode_cell({ r: headingRow, c: 0 })]?.v !== 'Payroll Period') headingRow++;
    const ref = XLSX.utils.encode_cell({ r: headingRow + 1, c: col(data, 'Net Pay') });
    expect(sheet[ref]).toMatchObject({ t: 'n', v: 3265.15, z: '#,##0.00' });
  });

  it('a negative item stays a negative NUMBER', () => {
    const data = build([slip({ statutory: { recordLines: [{ code: 'ADJ', name: 'Benefit reversal', amount: -250, nonPayable: true }] } })]);
    expect(data.rows[0][col(data, 'Benefit reversal')]).toBe('-250.00');
  });
});

describe('0fcb2557 — the named-item columns', () => {
  it('an item absent from a payslip leaves the cell EMPTY rather than printing 0', () => {
    const withTravel = slip({
      employeeName: 'Aisyah binti Rahman',
      statutory: {
        componentLines: [
          { code: 'TRAVEL', name: 'Travel Allowance', amount: 100, buckets: [{ bucket: 'wage', amount: 100 }] },
        ],
      },
    });
    const data = build([slip(), withTravel]);
    expect(data.rows[0][col(data, 'Handphone Allowance')]).toBe('100.00');
    expect(data.rows[0][col(data, 'Travel Allowance')]).toBe('');
    expect(data.rows[1][col(data, 'Handphone Allowance')]).toBe('');
    expect(data.rows[1][col(data, 'Travel Allowance')]).toBe('100.00');
  });

  it('earning columns are ordered by CODE (pay-item order), not by the order they were met', () => {
    const rows = [
      slip({ allowance: '10.00', gross: '5510.00', statutory: { componentLines: [
        { code: 'ZULU', name: 'Zulu Allowance', amount: 10, buckets: [{ bucket: 'wage', amount: 10 }] }] } }),
      slip({ allowance: '50.00', gross: '5550.00', statutory: { componentLines: [
        { code: 'ALPHA', name: 'Alpha Allowance', amount: 20, buckets: [{ bucket: 'wage', amount: 20 }] },
        { code: 'MIKE', name: 'Mike Allowance', amount: 30, buckets: [{ bucket: 'wage', amount: 30 }] }] } }),
    ];
    const data = build(rows);
    expect(between(data, 'Pro-Rate Basic Salary', 'Total Earning')).toEqual(['Alpha Allowance', 'Mike Allowance', 'Zulu Allowance']);
  });

  it('an item split across two buckets contributes its WHOLE stored amount to its single column', () => {
    const data = build([
      slip({ allowance: '250.00', gross: '5750.00', statutory: { componentLines: [
        { code: 'MEAL', name: 'Meal Allowance', amount: 250, buckets: [{ bucket: 'wage', amount: 150 }, { bucket: 'reimburse', amount: 100 }] }] } }),
    ]);
    expect(data.rows[0][col(data, 'Meal Allowance')]).toBe('250.00');
  });

  it('two codes sharing one name are disambiguated rather than colliding into one heading', () => {
    const data = build([
      slip({ allowance: '30.00', gross: '5530.00', statutory: { componentLines: [
        { code: 'ALLOW1', name: 'Allowance', amount: 10, buckets: [{ bucket: 'wage', amount: 10 }] },
        { code: 'ALLOW2', name: 'Allowance', amount: 20, buckets: [{ bucket: 'wage', amount: 20 }] }] } }),
    ]);
    const items = between(data, 'Pro-Rate Basic Salary', 'Total Earning');
    expect(items).toEqual(['Allowance (ALLOW1)', 'Allowance (ALLOW2)']);
    expect(new Set(data.columns).size).toBe(data.columns.length);
  });

  it('two lines of the same code on one payslip are ADDED, never last-wins', () => {
    const data = build([
      slip({ allowance: '175.00', gross: '5675.00', statutory: { componentLines: [
        { code: 'MEALX', name: 'Meal claim', amount: 30, buckets: [{ bucket: 'wage', amount: 30 }] },
        { code: 'MEALX', name: 'Meal claim', amount: 45, buckets: [{ bucket: 'wage', amount: 45 }] },
        { code: 'HANDPHONE', name: 'Handphone Allowance', amount: 100, buckets: [{ bucket: 'wage', amount: 100 }] }] } }),
    ]);
    expect(data.rows[0][col(data, 'Meal claim')]).toBe('75.00');
  });

  it('one-off transaction PROVENANCE lines are not columns: their money is already in the earning and deduction figures', () => {
    const data = build([slip({ statutory: {
      componentLines: [{ code: 'HANDPHONE', name: 'Handphone Allowance', amount: 100, buckets: [{ bucket: 'wage', amount: 100 }] }],
      recordLines: [{ code: 'TXN_OVERTIME', name: 'Sunday callout', amount: 90, nonPayable: false }],
    } })]);
    expect(data.columns).not.toContain('Sunday callout');
    expect(data.columns.some((c) => c.startsWith(RECORDED_ITEM_PREFIX))).toBe(false);
  });

  it('289634a6 — an imported month’s Non-Payable items are non-payable columns, once, outside the cash figures', () => {
    const data = build([
      slip({
        runType: 'adjustment',
        historyImportAttemptId: '00000000-0000-0000-0000-0000000000a1',
        historyImportCycleName: 'Monthly',
        statutory: {
          epfEmployee: 616, socsoEmployee: 27.75, eisEmployee: 11.1, pcb: 1680,
          importedTaxBasis: {
            version: 1, state: 'ready', year: 2026, settingsHash: 'x', missing: [],
            settings: [{ id: 'pc-bkcar', code: 'BKCAR', name: 'Benefit-in-kind car', includedInPcb: true }],
            lines: [{ rowNum: 3, originalCode: 'BKCAR', code: 'BKCAR', settingId: 'pc-bkcar', amount: 2083.33, direction: 'noncash' }],
          },
          historyMaintenance: { version: 1, items: [
            { key: 'component:pc-bkcar', code: 'BKCAR', label: 'Benefit-in-kind car', originalCodes: ['BKCAR'], amount: '2083.33', destination: 'noncash', direction: 'noncash', sourceRows: [3] },
          ] },
        },
      }),
    ]);
    expect(between(data, 'Net Pay', 'Employer EPF')).toEqual(['Benefit-in-kind car']);
    expect(data.rows[0][col(data, 'Benefit-in-kind car')]).toBe('2083.33');
    expect(data.rows[0][col(data, 'Total Earning')]).toBe('5600.00');
  });
});

describe('0fcb2557 — the employee-share trap', () => {
  it('EPF / SOCSO / EIS / PCB follow employerBorne.employee, NOT the raw statutory blob', () => {
    const row = slip({
      statutory: {
        epfEmployee: 616,
        socsoEmployee: 27.75,
        eisEmployee: 11.1,
        pcb: 1680,
        socsoSkbbk: 5,
        employerBorne: { epf: 616, socso: 0, skbbk: 0, eis: 0, tax: 0 },
      },
    });
    const b = deriveHistoryBreakdown(row);
    expect(b.employerBorne.employee.epf).toBe(0);
    expect(b.employerBorne.reported.epf).toBe(616);

    const data = build([row]);
    expect(data.rows[0][col(data, 'EPF')]).toBe('0.00');
    expect(data.rows[0][col(data, 'SOCSO')]).toBe('27.75');
    expect(data.rows[0][col(data, 'SKBBK')]).toBe('5.00');
    expect(data.columns).not.toContain('EPF (Employee)');
  });
});

describe('0fcb2557 — HRDF, and what an unregistered company prints', () => {
  it('a company outside the HRDF register gets a BLANK cell, not a 0', () => {
    const unregistered = slip({
      statutory: {
        epfEmployee: 616, socsoEmployee: 27.75, eisEmployee: 11.1, pcb: 1680,
        epfEmployer: 672, socsoEmployer: 97.15, eisEmployer: 11.1, hrdf: 0,
      },
    });
    const data = buildHistoryExport({ rows: [unregistered], hrdfRegisteredCompanyIds: [], title: 'T', filename: 'f' });
    expect(data.rows[0][col(data, 'HRDF')]).toBe('');
    expect(data.rows[0][col(data, 'Total Employer Contribution')]).toBe('780.25');
    expect(data.rows[0][col(data, 'Payroll Cycle')]).toBe('regular');
  });
});

describe('0fcb2557 — the file says when per-item detail was never saved', () => {
  it('a run with no componentLines puts the note at the top, and its money stays in the file un-itemised', () => {
    const bonusRun = slip({
      payPeriod: '2025-12', runType: 'bonus', basic: '0.00', allowance: '0.00', bonus: '2000.00', gross: '2000.00',
      statutory: { epfEmployee: 220, pcb: 0 }, totalDeductions: '220.00', net: '1780.00',
    });
    const data = build([slip(), bonusRun]);
    expect(data.layout?.header).toBe('DETAIL-NOTE');
    expect(data.rows[1][col(data, 'Payroll Cycle')]).toBe('Bonus');
    expect(data.rows[1][col(data, 'Handphone Allowance')]).toBe('');
    expect(data.rows[1][col(data, 'Bonus (not itemised)')]).toBe('2000.00');
    expect(data.rows[1][col(data, 'Total Earning')]).toBe('2000.00');
    expect(data.rows[1][col(data, 'Net Pay')]).toBe('1780.00');
    expect(data.rows[1][col(data, 'Total Deduction')]).toBe('220.00');
  });

  it('the note is ABSENT when every run in the file recorded its detail', () => {
    const data = build([slip(), slip({ payPeriod: '2025-12' })]);
    expect(data.layout?.header).toBeNull();
  });
});

describe('0fcb2557 / a74c4ba8 — layout and workbook', () => {
  it('landscape, four frozen columns, the filters printed at the top, formats index-aligned', () => {
    const data = build([slip()]);
    expect(data.layout?.orientation).toBe('landscape');
    expect(data.layout?.freeze).toBe(HISTORY_EXPORT_FREEZE);
    expect(HISTORY_EXPORT_FIXED_COLUMNS.slice(0, HISTORY_EXPORT_FREEZE)).toEqual(['Payroll Period', 'Payroll Cycle', 'Employee ID', 'Employee Name']);
    expect(data.layout?.subtitle).toBe('This view');
    expect(data.layout?.description).toBe('Company: All  ·  Employee: All');
    expect(data.layout?.align).toHaveLength(data.columns.length);
    expect(data.format.money).toHaveLength(data.columns.length);
    expect(data.format.highlight).toHaveLength(data.columns.length);
    expect(data.columns.filter((_, i) => data.format.highlight[i])).toEqual(['Total Earning', 'Total Deduction', 'Net Pay']);
    expect(data.format.money[col(data, 'Employee Name')]).toBe(false);
    expect(data.format.money[col(data, 'Handphone Allowance')]).toBe(true);
  });

  it('the workbook is genuine Open XML: bold heading, widths, filter on the heading row, heading and first four columns frozen', async () => {
    const data = build([slip()]);
    const file = await toOpenXmlReport(data, data.format);
    expect(file.ext).toBe('xlsx');
    expect(file.contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const zip = await JSZip.loadAsync(file.bytes);
    const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    const styles = await zip.file('xl/styles.xml')!.async('string');
    // Title, header note (absent here), subtitle, description, blank row, then the heading row at 5.
    expect(sheet).toContain('<pane xSplit="4" ySplit="5" topLeftCell="E6" activePane="bottomRight" state="frozen"/>');
    expect(sheet).toMatch(/<autoFilter ref="A5:[A-Z]+6"\/>/);
    expect(sheet).toMatch(/<cols><col min="1" max="1" width="\d+" customWidth="1"\/>/);
    expect(sheet).toContain('<c r="A5" s="3" t="inlineStr"><is><t xml:space="preserve">Payroll Period</t></is></c>');
    expect(styles).toContain('<font><b/>');
    // The three total headings use the highlighted heading style.
    const totalRef = XLSX.utils.encode_cell({ r: 4, c: col(data, 'Net Pay') });
    expect(sheet).toContain(`<c r="${totalRef}" s="4" t="inlineStr">`);
  });

  it('an empty result set is still a valid, openable header-only workbook', async () => {
    const data = build([]);
    expect(data.rows).toEqual([]);
    expect(data.columns.slice(0, HISTORY_EXPORT_FIXED_COLUMNS.length)).toEqual([...HISTORY_EXPORT_FIXED_COLUMNS]);
    expect(data.columns[data.columns.length - 1]).toBe('Total Employer Contribution');
    expect(data.layout?.header).toBeNull();
    const book = XLSX.read((await toOpenXmlReport(data, data.format)).bytes, { type: 'array' });
    const table = XLSX.utils.sheet_to_json<string[]>(book.Sheets[book.SheetNames[0]], { header: 1, blankrows: false });
    expect(table[table.length - 1]).toEqual(data.columns);
  });
});

describe('417d4937 — non-payable lines carry the label the panel prints', () => {
  it('a stamped BIK line keeps its stored name — that name is the item’s own description, not a remark', () => {
    const data = build(
      [slip({ statutory: { recordLines: [{ code: 'A0040', name: 'MEDICAL BIK', amount: 120, nonPayable: true }] } })],
      { payItemNames: { A0040: 'MEAL ALLOWANCE' } },
    );
    expect(data.columns).toContain('MEDICAL BIK');
    expect(data.columns).not.toContain('MEAL ALLOWANCE');
  });

  it('the WORKBOOK JOB reads the catalogue and the cycle names and passes them — the builder alone is inert', () => {
    const job = readFileSync(resolve(__dirname, '..', 'core/payroll-transaction-export.ts'), 'utf8');
    expect(job).toContain('listPayComponents(ctx, { includeArchived: true })');
    expect(job).toContain('listPayrollCyclesForCompanies(ctx, f.companyIds)');
    const at = job.indexOf('buildHistoryExport({');
    expect(at, 'buildHistoryExport call not found').toBeGreaterThan(-1);
    const args = job.slice(at, job.indexOf('});', at));
    expect(args).toContain('payItemNames');
    expect(args).toContain('cycleNames');
    expect(job).toContain('toOpenXmlReport(data, data.format)');
  });
});

describe('0fcb2557 — the download can never contain a company the caller may not see', () => {
  // Production 2026-11-23 moved both choices to the background workbook job. The fence is now (1) the queued
  // request, built from the session's companies, (2) the page's server action, and (3) the job's own database
  // check when it is queued and when it runs (test/payroll-inquiry-pages.test.ts runs that end to end).
  const strings: HistoryWorkbookStrings = {
    title: 'Payroll Transaction History', exportCurrent: 'This view', exportAll: 'All processed payroll',
    detailNote: 'note', all: 'All', company: 'Company', employee: 'Employee', year: 'Year', month: 'Month',
    cycle: 'Payroll cycle',
    cycleLabels: { regular: 'Regular', off_cycle: 'Off-cycle', bonus: 'Bonus', adjustment: 'Adjustment' },
    statusLabels: { draft: 'Draft', processed: 'Processed', closed: 'Closed' },
  };
  const allowed = ['c-1', 'c-2'];
  const view = {
    companyId: 'c-1', companyName: 'Affluent Fixture Sdn Bhd', employmentId: 'e-1',
    employee: { code: 'E001', name: 'Fixture Person', company: 'Affluent Fixture Sdn Bhd' },
    year: 2026, month: 11, cycle: 'regular',
  };

  /** What the request selects, without its scope flag and sheet captions. */
  const selection = (q: ReturnType<typeof historyWorkbookQuery>) =>
    Object.fromEntries(Object.entries(q.filters).filter(([key]) => key !== 'exportScope' && key !== 'sheet'));

  it('"All processed payroll" takes the caller’s OWN companies, drops every filter and says so on the sheet', () => {
    const q = historyWorkbookQuery('all', allowed, view, strings);
    expect(q.filters.exportScope).toBe('all');
    expect(selection(q)).toEqual({ companyIds: ['c-1', 'c-2'] });
    expect(q.filters.sheet.filename).toBe('payroll-transaction-history-all');
    expect(q.filters.sheet.filterCaption).toBe('All processed payroll');
    expect(q.filters.sheet.filterDescription).toBe(
      'Company: All  ·  Employee: All  ·  Year: All  ·  Month: All  ·  Payroll cycle: All',
    );
  });

  it('"This view" keeps the screen’s filters and names them', () => {
    const q = historyWorkbookQuery('current', allowed, view, strings);
    expect(q.filters.exportScope).toBe('current');
    expect(selection(q)).toEqual({ companyIds: ['c-1'], employmentId: 'e-1', year: 2026, month: 11, cycle: 'regular' });
    expect(q.filters.sheet.filename).toBe('payroll-transaction-history-2026-11');
    expect(q.filters.sheet.filterCaption).toBe('This view — E001 · Fixture Person · Affluent Fixture Sdn Bhd');
    expect(q.filters.sheet.filterDescription).toBe(
      'Company: Affluent Fixture Sdn Bhd  ·  Employee: E001 · Fixture Person  ·  Year: 2026  ·  Month: 11  ·  Payroll cycle: Regular',
    );
  });

  it('a company outside the caller’s scope is never carried into the request', () => {
    const q = historyWorkbookQuery('current', ['c-2'], view, strings);
    expect(q.filters.companyIds).toEqual(['c-2']);
  });

  it('the page queues through scopedAdmin() and refuses a "This view" company that left the caller’s scope', () => {
    const page = readFileSync(resolve(__dirname, '..', 'app/payroll/transaction-view/page.tsx'), 'utf8');
    const at = page.indexOf('async function startHistoryWorkbookExport(');
    expect(at, 'History workbook action not found').toBeGreaterThan(-1);
    const action = page.slice(at, page.indexOf('\n  }\n', at));
    expect(action).toContain('await scopedAdmin()');
    expect(action).toMatch(/!allowed\.includes\(historyWorkbookView\.companyId\)/);
    expect(action).toContain('historyWorkbookQuery(exportScope, allowed,');
    // The old in-request download, which failed at production size, is gone.
    expect(page).not.toContain('/payroll/transaction-view/history-export?');
  });

  it('the file is NOT clipped and NOT refused for its size', () => {
    // The period-sliced reader, never `listProcessedPayslipsAcross` with a limit: a silently short spreadsheet is the
    // worst failure a reconciliation file can have, and an uncapped single read refuses past 5,000 retained documents.
    const job = readFileSync(resolve(__dirname, '..', 'core/payroll-transaction-export.ts'), 'utf8');
    const call = job.slice(job.indexOf('readProcessedPayslipsForExport(ctx, {'));
    expect(call.length).toBeGreaterThan(0);
    expect(call.slice(0, call.indexOf('});'))).not.toMatch(/\blimit\s*:/);
  });
});

/** Dotted lookup into the catalog, the same shape test/history-pivot.test.ts uses. */
function getPath(obj: unknown, dotted: string): unknown {
  return dotted
    .split('.')
    .reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
}

describe('0fcb2557 — the export control’s captions exist', () => {
  const NS = 'payroll.transactions.view.history';
  it('every key the History export renders resolves in en.json', () => {
    for (const k of ['export', 'exportCurrent', 'exportCurrentHint', 'exportAll', 'exportAllHint', 'exportTitle', 'exportDetailNote']) {
      expect(typeof getPath(en, `${NS}.${k}`), `${NS}.${k}`).toBe('string');
    }
  });

  it('none of them carries an ICU placeholder — an argument nobody passes throws behind a 200', () => {
    for (const k of ['export', 'exportCurrent', 'exportCurrentHint', 'exportAll', 'exportAllHint', 'exportTitle', 'exportDetailNote']) {
      expect(String(getPath(en, `${NS}.${k}`)), k).not.toMatch(/\{[a-zA-Z]/);
    }
  });
});
