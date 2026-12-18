/**
 * Board 773bab8f — Support Tickets file admission (lib/support-tickets/files.ts), pure: a file is admitted by its
 * content, never by its name or the browser's claim, and every download is an attachment with a safe name.
 * The ZIP fixtures are built here byte by byte (stored entries), so each one has exactly the entries the case needs.
 */
import { describe, expect, it } from 'vitest';
import {
  admitSupportTicketFile, cleanSupportTicketFileName, sniffSupportTicketFile, supportTicketDownloadDisposition, zipEntryNames,
} from '../lib/support-tickets/files';
import { canMoveSupportTicket, deskStatusChoices, formatSupportTicketFileSize, SUPPORT_TICKET_MAX_FILE_BYTES } from '../lib/support-tickets/model';

const MAX = SUPPORT_TICKET_MAX_FILE_BYTES;
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const PDF = new TextEncoder().encode('%PDF-1.7\n% fictional\n');

/** A stored (uncompressed) ZIP with these entry names. CRCs are left 0: admission reads the central directory only. */
function zip(names: string[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: number[] = [], central: number[] = [];
  const u16 = (out: number[], v: number) => out.push(v & 0xff, (v >>> 8) & 0xff);
  const u32 = (out: number[], v: number) => out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  for (const name of names) {
    const n = enc.encode(name), data = enc.encode('<x/>'), offset = parts.length;
    u32(parts, 0x04034b50); u16(parts, 20); u16(parts, 0); u16(parts, 0); u16(parts, 0); u16(parts, 0);
    u32(parts, 0); u32(parts, data.length); u32(parts, data.length); u16(parts, n.length); u16(parts, 0);
    parts.push(...n, ...data);
    u32(central, 0x02014b50); u16(central, 20); u16(central, 20); u16(central, 0); u16(central, 0); u16(central, 0); u16(central, 0);
    u32(central, 0); u32(central, data.length); u32(central, data.length); u16(central, n.length); u16(central, 0); u16(central, 0);
    u16(central, 0); u16(central, 0); u32(central, 0); u32(central, offset);
    central.push(...n);
  }
  const cdOffset = parts.length, out = [...parts, ...central];
  u32(out, 0x06054b50); u16(out, 0); u16(out, 0); u16(out, names.length); u16(out, names.length); u32(out, central.length); u32(out, cdOffset); u16(out, 0);
  return Uint8Array.from(out);
}
const XLSX = zip(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
const DOCX = zip(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);

describe('Support Tickets: files are admitted by content', () => {
  it('recognises the six allowed types by their bytes', () => {
    expect(sniffSupportTicketFile(PNG)).toBe('png');
    expect(sniffSupportTicketFile(JPEG)).toBe('jpeg');
    expect(sniffSupportTicketFile(PDF)).toBe('pdf');
    expect(zipEntryNames(XLSX)).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
    expect(sniffSupportTicketFile(XLSX)).toBe('xlsx');
    expect(sniffSupportTicketFile(DOCX)).toBe('docx');
    const ok = (name: string, bytes: Uint8Array) => admitSupportTicketFile({ name, bytes, maxBytes: MAX });
    expect(ok('screen.png', PNG)).toEqual({ ok: true, kind: 'png', contentType: 'image/png', fileName: 'screen.png' });
    expect(ok('photo.JPEG', JPEG)).toMatchObject({ ok: true, kind: 'jpeg', contentType: 'image/jpeg' });
    expect(ok('photo.jpg', JPEG)).toMatchObject({ ok: true, kind: 'jpeg' });
    expect(ok('payslip.pdf', PDF)).toMatchObject({ ok: true, contentType: 'application/pdf' });
    expect(ok('leave.xlsx', XLSX)).toMatchObject({ ok: true, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    expect(ok('letter.docx', DOCX)).toMatchObject({ ok: true, contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    expect(ok('staff.csv', new TextEncoder().encode('Employee ID,Days\nFW-001,2\n'))).toMatchObject({ ok: true, kind: 'csv', contentType: 'text/csv' });
  });

  it('refuses everything else, whatever the name says', () => {
    const verdict = (name: string, bytes: Uint8Array) => admitSupportTicketFile({ name, bytes, maxBytes: MAX });
    const refused = { ok: false, reason: 'type' };
    expect(verdict('invoice.png', Uint8Array.from([0x4d, 0x5a, 0x90, 0]))).toEqual(refused); // a Windows program renamed .png
    expect(verdict('screen.jpg', PNG)).toEqual(refused); // a real PNG under another image name
    expect(verdict('report.pdf', PNG)).toEqual(refused);
    expect(verdict('leave.docx', XLSX)).toEqual(refused);
    expect(verdict('notes.txt', new TextEncoder().encode('plain text'))).toEqual(refused);
    expect(verdict('page.html', new TextEncoder().encode('<script>alert(1)</script>'))).toEqual(refused);
    expect(verdict('image.svg', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toEqual(refused);
    expect(verdict('data.csv', Uint8Array.from([0x41, 0x00, 0x42]))).toEqual(refused); // a NUL byte: not text
    expect(verdict('data.csv', Uint8Array.from([0xc3, 0x28]))).toEqual(refused); // not UTF-8
    expect(verdict('macro.xlsx', zip(['[Content_Types].xml', 'xl/workbook.xml', 'xl/vbaProject.bin']))).toEqual(refused);
    expect(verdict('both.xlsx', zip(['[Content_Types].xml', 'xl/workbook.xml', 'word/document.xml']))).toEqual(refused);
    expect(verdict('archive.xlsx', zip(['readme.txt']))).toEqual(refused);
    expect(verdict('cut.xlsx', XLSX.subarray(0, XLSX.length - 10))).toEqual(refused); // no end of central directory
    expect(verdict('empty.pdf', new Uint8Array(0))).toEqual({ ok: false, reason: 'empty' });
    expect(admitSupportTicketFile({ name: 'big.pdf', bytes: new Uint8Array(11).fill(0x25), maxBytes: 10 })).toEqual({ ok: false, reason: 'too_large' });
    expect(admitSupportTicketFile({ name: 'edge.pdf', bytes: PDF, maxBytes: PDF.length })).toMatchObject({ ok: true });
    expect(verdict('..', PNG)).toEqual({ ok: false, reason: 'name' });
  });

  it('keeps only a safe file name, and every download is an attachment', () => {
    expect(cleanSupportTicketFileName('C:\\Users\\fictional\\Desktop\\screen.png')).toBe('screen.png');
    expect(cleanSupportTicketFileName('../../etc/passwd.png')).toBe('passwd.png');
    expect(cleanSupportTicketFileName('bad\u0000na\u001fme\u007f.png')).toBe('badname.png');
    const long = cleanSupportTicketFileName(`${'a'.repeat(300)}.xlsx`);
    expect(long.length).toBe(200);
    expect(long.endsWith('.xlsx')).toBe(true);
    expect(supportTicketDownloadDisposition('slip "March".pdf')).toBe(`attachment; filename="slip _March_.pdf"; filename*=UTF-8''slip%20%22March%22.pdf`);
    expect(supportTicketDownloadDisposition('薪资单.pdf')).toBe(`attachment; filename="___.pdf"; filename*=UTF-8''${encodeURIComponent('薪资单.pdf')}`);
    expect(supportTicketDownloadDisposition('x.pdf').startsWith('attachment;')).toBe(true);
  });

  it('shows sizes plainly', () => {
    expect(formatSupportTicketFileSize(900)).toBe('900 B');
    expect(formatSupportTicketFileSize(820 * 1024)).toBe('820 KB');
    expect(formatSupportTicketFileSize(10 * 1024 * 1024)).toBe('10.0 MB');
  });
});

describe('Support Tickets: the status machine (who may move a ticket where)', () => {
  it('the writer has exactly their own moves; the system only auto-closes; the desk never returns a ticket to New or Draft', () => {
    const all = ['draft', 'new', 'open', 'assigned', 'in_progress', 'pending_user', 'pending_development', 'resolved', 'closed', 'reopened'] as const;
    const moves = (actor: 'writer' | 'desk' | 'system') => all.flatMap((from) => all.filter((to) => canMoveSupportTicket(actor, from, to)).map((to) => `${from}>${to}`));
    expect(moves('writer')).toEqual(['draft>new', 'pending_user>open', 'resolved>closed', 'resolved>reopened']);
    expect(moves('system')).toEqual(['resolved>closed']);
    const desk = moves('desk');
    expect(desk.filter((m) => m.endsWith('>new') || m.endsWith('>draft'))).toEqual([]);
    expect(desk.filter((m) => m.startsWith('closed>'))).toEqual(['closed>reopened']);
    expect(desk.filter((m) => m.startsWith('resolved>'))).toEqual(['resolved>closed', 'resolved>reopened']);
    expect(desk).toContain('new>resolved');
    expect(desk).not.toContain('new>closed');
    expect(deskStatusChoices('closed')).toEqual([]);
  });
});
