/**
 * Reading an uploaded import file and writing its Excel downloads. CSV or XLSX only, size and type checked, XLSX admitted
 * by the shared bounded reader; a formula, link or error cell refuses the file, and so does an EXAMPLE- row.
 */
import * as XLSX from 'xlsx';
import { parseCsvWithLineNumbers } from '../../../lib/csv';
import { readSpreadsheetArchive, SpreadsheetArchiveError } from '../../../lib/spreadsheet-archive';
import {
  IMPORT_MAX_BYTES, IMPORT_MAX_CELL, IMPORT_MAX_ROWS, ImportRefusal,
  type ImportColumn, type ImportRow, type Sheet,
} from './imports-model';

const UNREADABLE = "Could not read the file. Check it's a valid CSV or XLSX and try again.";
const MAX_COLUMNS = 200;
type Line = { line: number; cells: string[] };

function csvLines(bytes: Buffer): Line[] {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new ImportRefusal(UNREADABLE); }
  if (text.includes('\u0000')) throw new ImportRefusal(UNREADABLE);
  try { return parseCsvWithLineNumbers(text, true); }
  catch { throw new ImportRefusal(UNREADABLE); }
}

function xlsxLines(bytes: Buffer): Line[] {
  let book: XLSX.WorkBook;
  try {
    readSpreadsheetArchive(bytes, { maxBytes: IMPORT_MAX_BYTES, maxExpandedBytes: 40 * 1024 * 1024, maxEntries: 100 });
    book = XLSX.read(bytes, { type: 'buffer', cellFormula: true, cellNF: true });
  } catch (error) {
    if (error instanceof SpreadsheetArchiveError && (error.code === 'tooLarge' || error.code === 'expandedLimit')) throw new ImportRefusal('That file is too large.');
    throw new ImportRefusal(UNREADABLE);
  }
  const sheet = book.Sheets[book.SheetNames[0] ?? ''];
  if (!sheet) throw new ImportRefusal(UNREADABLE);
  const lines = new Map<number, string[]>();
  for (const [address, cell] of Object.entries(sheet as Record<string, XLSX.CellObject>)) {
    if (address.startsWith('!')) continue;
    if (cell.f || cell.l || cell.t === 'e') throw new ImportRefusal(`Cell ${address} holds a formula, a link or an error: keep plain values only, then choose the file again.`);
    if (cell.v === undefined || cell.v === null || String(cell.v).trim() === '') continue;
    const at = XLSX.utils.decode_cell(address);
    if (at.c >= MAX_COLUMNS || at.r > IMPORT_MAX_ROWS * 2) throw new ImportRefusal('That file is too large.');
    let value = String(cell.v);
    if (cell.t === 'n' && cell.z && XLSX.SSF.is_date(String(cell.z))) {
      const d = XLSX.SSF.parse_date_code(Number(cell.v));
      if (d) value = `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
    }
    // A percent-formatted cell holds 0.84 for 84%: keep the sign, so no spec reads it as 0.84.
    else if (cell.t === 'n' && /%/.test(String(cell.z ?? ''))) value = `${Number(cell.v) * 100}%`;
    const row = lines.get(at.r) ?? [];
    row[at.c] = value;
    lines.set(at.r, row);
  }
  return [...lines].sort((a, b) => a[0] - b[0]).map(([r, cells]) => ({ line: r + 1, cells: Array.from(cells, (c) => c ?? '') }));
}

const heading = (v: string) => v.replace(/\s+/g, '').toLowerCase();

export function readImportFile(filename: string, bytes: Buffer, columns: ImportColumn[]): { rows: ImportRow[]; blankRows: number } {
  const type = /\.(csv|xlsx)$/i.exec(filename)?.[1]?.toLowerCase();
  if (!type) throw new ImportRefusal('Choose a CSV or XLSX file to upload.');
  if (bytes.length > IMPORT_MAX_BYTES) throw new ImportRefusal('That file is too large.');
  if (!bytes.length) throw new ImportRefusal(UNREADABLE);
  const [head, ...body] = type === 'csv' ? csvLines(bytes) : xlsxLines(bytes);
  if (!head) throw new ImportRefusal('That file has no rows.');
  const at = new Map<string, number>();
  head.cells.forEach((cell, i) => {
    const column = columns.find((c) => heading(c.label) === heading(cell));
    if (!column) return;
    if (at.has(column.key)) throw new ImportRefusal(`The column “${column.label}” appears twice.`);
    at.set(column.key, i);
  });
  const missing = columns.filter((c) => c.required && !at.has(c.key));
  if (missing.length) throw new ImportRefusal(`The file is missing these columns: ${missing.map((c) => c.label).join(', ')}.`);
  // An example row is told by the identifying column alone: the spec's first column.
  const idAt = at.get(columns[0]!.key);
  const rows: ImportRow[] = [];
  const examples: number[] = [];
  let blankRows = 0;
  for (const line of body) {
    if (!line.cells.some((c) => c.trim())) { blankRows += 1; continue; }
    if (idAt !== undefined && /^\s*EXAMPLE-/i.test(line.cells[idAt] ?? '')) { examples.push(line.line); continue; }
    if (line.cells.some((c) => c.length > IMPORT_MAX_CELL)) throw new ImportRefusal(`Row ${line.line} has a cell that is too long.`);
    const cells: Record<string, string> = {};
    for (const [key, i] of at) cells[key] = (line.cells[i] ?? '').trim();
    rows.push({ row: line.line, cells });
    if (rows.length > IMPORT_MAX_ROWS) throw new ImportRefusal(`Keep the file to ${IMPORT_MAX_ROWS} rows.`);
  }
  if (examples.length) throw new ImportRefusal(`Remove the EXAMPLE- rows (row ${examples.slice(0, 10).join(', ')}) and choose the file again.`);
  if (!rows.length) throw new ImportRefusal('That file has no rows.');
  return { rows, blankRows };
}

/** Every value goes in as a text or number cell, so nothing runs as a formula. */
export function importXlsx(sheet: Sheet): Buffer {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([sheet.header, ...sheet.rows]),
    sheet.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Import');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}
