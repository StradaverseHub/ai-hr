import * as XLSX from 'xlsx';
import { ratingRecordCell } from './rating-record-model';

export type F360Sheet = {
  kind: 'responses' | 'results';
  cycle: string;
  headers: string[];
  rows: (string | number)[][];
  /** People left out because their 360 is still hidden. */
  leftOut: number;
  /** The super admin's Responses file names the raters. */
  named: boolean;
};

/** Every cell goes through `ratingRecordCell`, so none can run as a formula. */
export function buildF360Workbook(sheet: F360Sheet, generatedAt: Date): Buffer {
  const book = XLSX.utils.book_new();
  const add = (name: string, rows: (string | number)[][]) =>
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows.map((row) => row.map(ratingRecordCell))), name);
  add(sheet.kind === 'responses' ? '360 responses' : '360 results', [sheet.headers, ...sheet.rows]);
  const generated = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'short', timeStyle: 'short', hour12: false,
  }).format(generatedAt);
  add('About', [
    ['Item', 'Detail'],
    ['Cycle', sheet.cycle],
    ['Generated (MYT)', generated],
    ['Left out', `${sheet.leftOut} people whose 360 is not open to you yet`],
    ['Raters', sheet.named
      ? 'Raters are named. This file is for the super admin only.'
      : 'No rater is named and no relationship is given. "Rater N" is the same person in both 360 downloads and on the result page.'],
  ]);
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}
