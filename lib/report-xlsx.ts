import JSZip from 'jszip';
import type { ReportData, SerializedReport } from './report-export';
import { columnName, text } from './transaction-xlsx-stream';

/**
 * Board a74c4ba8 — a GENUINE Office Open XML workbook (.xlsx) for a `ReportData`, for the Transaction View ›
 * History downloads. `toXlsxReport` (lib/report-export.ts) writes HTML-flavoured SpreadsheetML with an .xls
 * extension: modern Excel opens it with a format warning, and every figure is text. Its other callers are
 * unchanged; only the History workbook and the History grid download use this writer.
 *
 * Built in memory with the same Open XML plumbing as lib/transaction-xlsx-stream.ts (the streaming writer the
 * Fixed and Individual workbooks use), plus what the reporter asked for: a bold, shaded heading row, column
 * widths sized to the content, filter buttons on the heading row, the heading row (and `layout.freeze` leading
 * columns) frozen, money as real numbers shown with two decimals, and highlighted total columns.
 *
 * The title and the filter captions the old file printed above the table stay: one line each, above the
 * heading row, so the file can still be filed. The filter and the frozen pane start at the heading row.
 *
 * NOTHING IS CALCULATED HERE. Cells are copied: a number stays the number it was given; a string that is a
 * bare decimal in a `money` column becomes that number; everything else is text (never a formula).
 */
export type ReportXlsxOptions = {
  /** Index-aligned to `columns`: true ⇒ the column holds money (#,##0.00). */
  money?: readonly boolean[];
  /** Index-aligned to `columns`: true ⇒ a total column, bold and shaded (heading and cells). */
  highlight?: readonly boolean[];
};

export const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const BARE_NUMBER = /^-?\d+(\.\d+)?$/;

// Cell styles (cellXfs index): 0 default, 1 text, 2 money, 3 heading, 4 total heading, 5 total money,
// 6 title, 7 caption.
const STYLE = { text: 1, money: 2, heading: 3, totalHeading: 4, totalMoney: 5, title: 6, caption: 7 } as const;
const STYLES = XML + `<styleSheet xmlns="${NS}">`
  + '<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font>'
  + '<font><b/><sz val="11"/><name val="Calibri"/></font>'
  + '<font><b/><sz val="14"/><name val="Calibri"/></font>'
  + '<font><i/><sz val="10"/><color rgb="FF555555"/><name val="Calibri"/></font></fonts>'
  + '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFE8EAF0"/><bgColor indexed="64"/></patternFill></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>'
  + '<border><left/><right/><top/><bottom style="thin"><color rgb="FF999999"/></bottom><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>'
  + '<xf numFmtId="49" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>'
  + '<xf numFmtId="4" fontId="1" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>'
  + '<xf numFmtId="49" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>'
  + '<xf numFmtId="49" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

function textCell(ref: string, value: string, style: number) {
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${text(value)}</t></is></c>`;
}

function dataCell(ref: string, value: string | number | null, money: boolean, total: boolean) {
  if (value === null || value === '') return '';
  if (typeof value === 'number' || (money && BARE_NUMBER.test(value))) {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) throw new Error('The report contains an invalid number.');
    const style = money ? (total ? STYLE.totalMoney : STYLE.money) : 0;
    return `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${n}</v></c>`;
  }
  return textCell(ref, value, STYLE.text);
}

/** A width (in characters) that fits the heading's longest word and the column's longest value, within bounds. */
function widthOf(heading: string, values: (string | number | null)[], money: boolean): number {
  const longestWord = Math.max(...heading.split(/\s+/).map((w) => w.length), 4);
  let widest = 0;
  for (const v of values) {
    if (v === null || v === '') continue;
    const n = typeof v === 'number' ? v : money && BARE_NUMBER.test(v) ? Number(v) : null;
    // A money cell prints with thousands separators and two decimals.
    const shown = n !== null && money ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(v);
    if (shown.length > widest) widest = shown.length;
  }
  return Math.min(45, Math.max(10, longestWord + 2, Math.min(heading.length, 22) + 2, widest + 2));
}

export async function toOpenXmlReport(d: ReportData, options: ReportXlsxOptions = {}): Promise<SerializedReport> {
  const columns = d.columns;
  const money = columns.map((_, i) => Boolean(options.money?.[i]));
  const total = columns.map((_, i) => Boolean(options.highlight?.[i]));
  for (const row of d.rows) {
    if (row.length !== columns.length) throw new Error('A report row does not match its columns.');
  }
  const L = d.layout;
  // Lines above the table: the title, then each caption the file carries, then one blank row.
  const above: { value: string; style: number }[] = [{ value: d.title, style: STYLE.title }];
  for (const line of [L?.header, L?.subtitle, L?.description]) if (line) above.push({ value: line, style: STYLE.caption });
  const headingRow = above.length + 2; // one blank row between the captions and the table
  const lastColumn = columnName(Math.max(columns.length, 1) - 1);
  const lastRow = headingRow + d.rows.length;
  const freezeColumns = Math.min(Math.max(L?.freeze ?? 0, 0), columns.length);
  const pane = freezeColumns > 0
    ? `<pane xSplit="${freezeColumns}" ySplit="${headingRow}" topLeftCell="${columnName(freezeColumns)}${headingRow + 1}" activePane="bottomRight" state="frozen"/>`
    : `<pane ySplit="${headingRow}" topLeftCell="A${headingRow + 1}" activePane="bottomLeft" state="frozen"/>`;
  const widths = columns.map((heading, i) => widthOf(heading, d.rows.map((r) => r[i] ?? null), money[i]));

  const parts: string[] = [XML + `<worksheet xmlns="${NS}">`
    + `<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>`
    + '<sheetFormatPr defaultRowHeight="15"/>'
    + (columns.length ? '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>' : '')
    + '<sheetData>'];
  above.forEach((line, i) => parts.push(`<row r="${i + 1}">${textCell(`A${i + 1}`, line.value, line.style)}</row>`));
  parts.push(`<row r="${headingRow}">` + columns.map((heading, i) =>
    textCell(columnName(i) + headingRow, heading, total[i] ? STYLE.totalHeading : STYLE.heading)).join('') + '</row>');
  d.rows.forEach((row, r) => {
    const index = headingRow + 1 + r;
    parts.push(`<row r="${index}">` + row.map((value, i) => dataCell(columnName(i) + index, value, money[i], total[i])).join('') + '</row>');
  });
  parts.push('</sheetData>');
  if (columns.length) parts.push(`<autoFilter ref="A${headingRow}:${lastColumn}${lastRow}"/>`);
  parts.push('</worksheet>');

  const sheetName = text(d.title.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Sheet1').replace(/"/g, '&quot;');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', XML + `<Types xmlns="${TYPES}">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
    + '</Types>');
  zip.file('_rels/.rels', XML + `<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  // The filter range is also a defined name, as Excel itself writes it; without it some versions drop the filter.
  zip.file('xl/workbook.xml', XML + `<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>`
    + (columns.length ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${sheetName.replace(/'/g, "''")}'!$A$${headingRow}:$${lastColumn}$${lastRow}</definedName></definedNames>` : '')
    + '</workbook>');
  zip.file('xl/_rels/workbook.xml.rels', XML + `<Relationships xmlns="${RELS}">`
    + `<Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/>`
    + `<Relationship Id="rIdStyles" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', STYLES);
  zip.file('xl/worksheets/sheet1.xml', parts.join(''));
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return { bytes, contentType: XLSX_CONTENT_TYPE, ext: 'xlsx' };
}
