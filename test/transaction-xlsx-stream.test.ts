import * as XLSX from 'xlsx';
import { expect, it } from 'vitest';
import { transactionXlsxStream, type TransactionCell } from '../lib/transaction-xlsx-stream';

async function workbook(rows: readonly TransactionCell[][]) {
  async function* source() { yield* rows; }
  const buffers: Buffer[] = [];
  for await (const chunk of transactionXlsxStream(['Code', 'Amount', 'Date', 'Notes'], source(), rows.length)) {
    buffers.push(chunk as Buffer);
  }
  const file = XLSX.read(Buffer.concat(buffers), { type: 'buffer', cellDates: true });
  return file.Sheets[file.SheetNames[0]];
}

it('writes real Excel dates, numbers and safe text while preserving leading zeroes', async () => {
  const sheet = await workbook([['000204', 13.5, { date: '2026-11-19' }, '=1+1 & <text>']]);
  expect(sheet.A2).toMatchObject({ t: 's', v: '000204' });
  expect(sheet.B2).toMatchObject({ t: 'n', v: 13.5 });
  expect(sheet.C2).toMatchObject({ t: 'd', v: new Date('2026-11-19T00:00:00Z') });
  expect(sheet.D2).toMatchObject({ t: 's', v: '=1+1 & <text>' });
  expect(sheet.D2.f).toBeUndefined();
});

it('writes headings for a filtered export with no rows', async () => {
  const sheet = await workbook([]);
  expect(sheet.A1.v).toBe('Code');
  expect(sheet.A2).toBeUndefined();
});

it('writes money cells as numbers shown with two decimals and names the sheets as asked (038c304b rev 2)', async () => {
  async function* source() { yield [{ money: 300 }, { money: 289.35 }, 'x'] as TransactionCell[]; }
  const buffers: Buffer[] = [];
  for await (const chunk of transactionXlsxStream(['A', 'B', 'C'], source(), 1, 'CP38 Deduction')) buffers.push(chunk as Buffer);
  const file = XLSX.read(Buffer.concat(buffers), { type: 'buffer', cellNF: true });
  expect(file.SheetNames).toEqual(['CP38 Deduction 1']);
  const sheet = file.Sheets[file.SheetNames[0]];
  expect(sheet.A2).toMatchObject({ t: 'n', v: 300, z: '#,##0.00' });
  expect(sheet.B2).toMatchObject({ t: 'n', v: 289.35, z: '#,##0.00' });
  expect(sheet.C2).toMatchObject({ t: 's', v: 'x' });
});

it('5b6320fd: names a single sheet without a number, uses the asked date format and writes TRUE/FALSE', async () => {
  async function* source() { yield [{ date: '2026-12-08' }, true, false, ''] as TransactionCell[]; }
  const buffers: Buffer[] = [];
  for await (const chunk of transactionXlsxStream(['Date', 'Yes', 'No', 'Blank'], source(), 1, 'Personnel', {
    dateFormat: 'dd/mm/yyyy', numberSingleSheet: false,
  })) buffers.push(chunk as Buffer);
  const file = XLSX.read(Buffer.concat(buffers), { type: 'buffer', cellNF: true });
  expect(file.SheetNames).toEqual(['Personnel']);
  const sheet = file.Sheets.Personnel;
  expect(sheet.A2).toMatchObject({ t: 'n', z: 'dd/mm/yyyy' });
  expect(XLSX.SSF.format('dd/mm/yyyy', sheet.A2.v as number)).toBe('08/12/2026');
  expect(sheet.B2).toMatchObject({ t: 'b', v: true });
  expect(sheet.C2).toMatchObject({ t: 'b', v: false });
  expect(sheet.D2).toMatchObject({ t: 's', v: '' });
  // The default stays numbered and yyyy-mm-dd, so the payroll workbooks are unchanged.
  const plain: Buffer[] = [];
  async function* one() { yield [{ date: '2026-12-08' }] as TransactionCell[]; }
  for await (const chunk of transactionXlsxStream(['Date'], one(), 1, 'Personnel')) plain.push(chunk as Buffer);
  const numbered = XLSX.read(Buffer.concat(plain), { type: 'buffer', cellNF: true });
  expect(numbered.SheetNames).toEqual(['Personnel 1']);
  expect(numbered.Sheets['Personnel 1'].A2).toMatchObject({ z: 'yyyy-mm-dd' });
});
