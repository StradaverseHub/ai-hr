/**
 * Support Tickets attachment admission (board 773bab8f). Pure: bytes in, a verdict out. No database, no Node-only API
 * beyond Uint8Array, so the same rules can be unit-tested directly.
 *
 * A file is admitted only when its CONTENT is one of six types, whatever its name or the browser's claimed type says:
 *  - PNG and JPEG by their signatures; PDF by `%PDF-`;
 *  - XLSX and DOCX: a ZIP whose central directory lists `[Content_Types].xml` and the workbook (`xl/workbook.xml`) or the
 *    document (`word/document.xml`), with no macro project (`vbaProject.bin`) anywhere;
 *  - CSV: no signature exists, so the name must end in .csv and the bytes must be UTF-8 text without NUL bytes.
 * The name's extension must match the sniffed type. AI-HR scans no file for viruses (plan, Good to know); downloads are
 * always `Content-Disposition: attachment` with `nosniff`, never rendered in the browser. Migration 10110 re-checks the
 * signatures in the database.
 */
export const SUPPORT_TICKET_FILE_TYPES = {
  png: { contentType: 'image/png', extensions: ['png'] },
  jpeg: { contentType: 'image/jpeg', extensions: ['jpg', 'jpeg'] },
  pdf: { contentType: 'application/pdf', extensions: ['pdf'] },
  xlsx: { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extensions: ['xlsx'] },
  docx: { contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extensions: ['docx'] },
  csv: { contentType: 'text/csv', extensions: ['csv'] },
} as const;
export type SupportTicketFileKind = keyof typeof SUPPORT_TICKET_FILE_TYPES;
export const SUPPORT_TICKET_CONTENT_TYPES: readonly string[] = Object.values(SUPPORT_TICKET_FILE_TYPES).map((t) => t.contentType);
/** The picker's accept attribute (a hint only; the server decides by content). */
export const SUPPORT_TICKET_ACCEPT = '.jpg,.jpeg,.png,.pdf,.xlsx,.docx,.csv';

export type SupportTicketFileVerdict =
  | { ok: true; kind: SupportTicketFileKind; contentType: string; fileName: string }
  | { ok: false; reason: 'empty' | 'too_large' | 'name' | 'type' };

const startsWith = (b: Uint8Array, sig: readonly number[]) => b.length >= sig.length && sig.every((v, i) => b[i] === v);
const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/** The entry names of a ZIP's central directory, or null when the archive is not a plain, readable ZIP. */
export function zipEntryNames(b: Uint8Array, maxEntries = 5000): string[] | null {
  if (!startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || b.length < 22) return null;
  // End of central directory: the last 22 bytes plus at most a 65,535-byte comment.
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = u16(b, eocd + 10);
  const size = u32(b, eocd + 12);
  const offset = u32(b, eocd + 16);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) return null; // ZIP64: not an office file this size
  if (count > maxEntries || offset + size > eocd) return null;
  const names: string[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let p = offset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) return null;
    const nameLen = u16(b, p + 28), extraLen = u16(b, p + 30), commentLen = u16(b, p + 32);
    if (p + 46 + nameLen > b.length) return null;
    names.push(decoder.decode(b.subarray(p + 46, p + 46 + nameLen)));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

function officeKind(b: Uint8Array): 'xlsx' | 'docx' | null {
  const names = zipEntryNames(b);
  if (!names || !names.includes('[Content_Types].xml')) return null;
  if (names.some((n) => n.toLowerCase().endsWith('vbaproject.bin'))) return null;
  const xlsx = names.includes('xl/workbook.xml');
  const docx = names.includes('word/document.xml');
  if (xlsx === docx) return null;
  return xlsx ? 'xlsx' : 'docx';
}

function isUtf8Text(b: Uint8Array): boolean {
  if (b.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch { return false; }
}

/** What the bytes are, by content alone (CSV needs its name too, so it is decided in admitSupportTicketFile). */
export function sniffSupportTicketFile(b: Uint8Array): Exclude<SupportTicketFileKind, 'csv'> | null {
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf';
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04])) return officeKind(b);
  return null;
}

/** A display/download name: the last path segment, control characters and slashes removed, at most 200 characters. */
export function cleanSupportTicketFileName(raw: string): string {
  const last = raw.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = last.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 200) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const ext = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : '';
  return cleaned.slice(0, 200 - ext.length) + ext;
}

/** Admit one file: size, name and sniffed content. */
export function admitSupportTicketFile(input: { name: string; bytes: Uint8Array; maxBytes: number }): SupportTicketFileVerdict {
  if (input.bytes.length === 0) return { ok: false, reason: 'empty' };
  if (input.bytes.length > input.maxBytes) return { ok: false, reason: 'too_large' };
  const fileName = cleanSupportTicketFileName(input.name);
  if (!fileName || fileName === '.' || fileName === '..') return { ok: false, reason: 'name' };
  const dot = fileName.lastIndexOf('.');
  const extension = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
  const sniffed = sniffSupportTicketFile(input.bytes);
  const kind: SupportTicketFileKind | null = sniffed ?? (extension === 'csv' && isUtf8Text(input.bytes) ? 'csv' : null);
  if (!kind) return { ok: false, reason: 'type' };
  const spec = SUPPORT_TICKET_FILE_TYPES[kind];
  if (!(spec.extensions as readonly string[]).includes(extension)) return { ok: false, reason: 'type' };
  return { ok: true, kind, contentType: spec.contentType, fileName };
}

/** RFC 6266 Content-Disposition, always `attachment` (never rendered inline), with an ASCII fallback name. */
export function supportTicketDownloadDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'attachment';
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
