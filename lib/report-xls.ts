import * as XLSX from 'xlsx';

/**
 * Board c8fceddc — a GENUINE Excel 97-2003 workbook (.xls, BIFF8 in a compound file), one sheet, every cell TEXT.
 *
 * Why this exists beside lib/report-export.ts: `toXlsxReport` there writes HTML-flavoured SpreadsheetML under an
 * .xls name, so Excel warns that the format and extension do not match, and its `isNumeric` types a digit-only string
 * as a number — which drops the leading zeros of an account or registration number and turns a long one into
 * exponent form. This writer uses the installed SheetJS (`bookType: 'biff8'`), which Excel opens without a warning,
 * and builds every cell itself as a string cell (`t: 's'`): never a number, never a formula, so "0012345678901234"
 * and "=1+1" both arrive exactly as stored. A null value writes NO cell, so an empty field stays truly empty.
 *
 * Strings go through the shared string table (`bookSST`): BIFF8's inline LABEL record truncates at 255 characters,
 * the shared table does not. Column widths are written (COLINFO). Freeze panes and an autofilter are NOT promised:
 * SheetJS Community Edition does not write them to BIFF8 (checked against the installed 0.20.3), so the sheet is
 * plain rows under a header row.
 *
 * Limits are BIFF8's: 65,536 rows and 256 columns a sheet. The caller refuses anything larger before building.
 */
export const XLS_CONTENT_TYPE = 'application/vnd.ms-excel';

/** A BIFF8 sheet name: at most 31 characters, none of : \ / ? * [ ]. */
export function xlsSheetName(name: string): string {
  const cleaned = name.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31).trim();
  return cleaned || 'Sheet1';
}

export function textSheetXls(input: {
  sheetName: string;
  header: readonly string[];
  rows: Iterable<readonly (string | null)[]>;
  /** Column widths in characters. */
  widths?: readonly number[];
}): Buffer {
  const ws: XLSX.WorkSheet = {};
  let lastRow = 0;
  const put = (r: number, c: number, v: string | null) => {
    if (v == null || v === '') return;
    ws[XLSX.utils.encode_cell({ r, c })] = { t: 's', v } satisfies XLSX.CellObject;
  };
  input.header.forEach((h, c) => put(0, c, h));
  for (const row of input.rows) {
    lastRow += 1;
    row.forEach((v, c) => put(lastRow, c, v));
  }
  const lastCol = Math.max(0, input.header.length - 1);
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lastRow, c: lastCol } });
  if (input.widths) ws['!cols'] = input.widths.map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, xlsSheetName(input.sheetName));
  return XLSX.write(wb, { type: 'buffer', bookType: 'biff8', bookSST: true }) as Buffer;
}
