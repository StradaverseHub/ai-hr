import JSZip from 'jszip';

// OneHR's `_upload_content_refusal`: a supporting file must be what its name says, with no macros and no password.
const kinds: Record<string, string> = { pdf: 'PDF', png: 'PNG image', jpg: 'JPG image', jpeg: 'JPG image', gif: 'GIF image', webp: 'WebP image', doc: 'Word file', docx: 'Word file', xls: 'Excel file', xlsx: 'Excel file', ppt: 'PowerPoint file', pptx: 'PowerPoint file', txt: 'text file', csv: 'CSV file' };
const office: Record<string, string> = { docx: 'word/document.xml', xlsx: 'xl/workbook.xml', pptx: 'ppt/presentation.xml' };
const ole = Buffer.from('d0cf11e0a1b11ae1', 'hex');
const macros = 'That file holds macros, so it can\'t be attached. Save it as a normal .docx, .xlsx or .pptx (without macros) and attach that.';

// A compound file's directory entries are UTF-16 names, each starting on a 128-byte boundary.
function oleHas(data: Buffer, name: string) {
  const wanted = Buffer.from(`${name}\0`, 'utf16le');
  for (let at = data.indexOf(wanted); at >= 0; at = data.indexOf(wanted, at + 1)) if (at % 128 === 0) return true;
  return false;
}
const image = (d: Buffer) => d.subarray(0, 8).toString('latin1') === '\x89PNG\r\n\x1a\n' || d.subarray(0, 3).toString('hex') === 'ffd8ff'
  || /^GIF8[79]a/.test(d.toString('latin1', 0, 6)) || (d.toString('latin1', 0, 4) === 'RIFF' && d.toString('latin1', 8, 12) === 'WEBP');

/** The start of one zip member, stopped at `limit` so a packed bomb is never unpacked whole. */
function head(file: JSZip.JSZipObject, limit: number) {
  return new Promise<string>((resolve, reject) => {
    const parts: Buffer[] = []; let size = 0;
    const stream = file.nodeStream();
    const done = () => resolve(Buffer.concat(parts).toString('latin1', 0, limit));
    stream.on('data', (part: Buffer) => { parts.push(part); size += part.length; if (size >= limit) { stream.pause(); done(); } });
    stream.on('end', done); stream.on('error', reject);
  });
}

export async function uploadContentRefusal(ext: string, data: Buffer): Promise<string | null> {
  const mismatch = `That file isn't the ${kinds[ext]} its name says. Save it again in that format and attach it.`;
  const isOle = data.subarray(0, 8).equals(ole);
  if (isOle && (ext in office || ['doc', 'xls', 'ppt'].includes(ext)) && (oleHas(data, 'EncryptionInfo') || oleHas(data, 'EncryptedPackage')))
    return 'That file is password-protected, so reviewers couldn\'t open it. Remove the password, then attach it again.';
  if (ext === 'pdf') return data.subarray(0, 1024).includes('%PDF-') ? null : mismatch;
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) return image(data) ? null : mismatch;
  if (ext === 'txt' || ext === 'csv') {
    const start = data.toString('latin1', 0, 4);
    return data.subarray(0, 65536).includes(0) || ['%PDF', 'PK\x03\x04', '\x7fELF'].includes(start) || start.startsWith('MZ') || isOle ? mismatch : null;
  }
  if (['doc', 'xls', 'ppt'].includes(ext)) {
    if (!isOle) return mismatch;
    return oleHas(data, '_VBA_PROJECT') || oleHas(data, 'Macros') ? macros : null;
  }
  try {
    const zip = await JSZip.loadAsync(data);
    const names = Object.keys(zip.files);
    const types = zip.file('[Content_Types].xml');
    if (names.length > 2000 || !types || !zip.file(office[ext])) return mismatch;
    if (names.some(n => n.toLowerCase().endsWith('vbaproject.bin')) || (await head(types, 262144)).toLowerCase().includes('macroenabled')) return macros;
    return null;
  } catch {
    return mismatch;
  }
}
