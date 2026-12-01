import 'server-only';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

/**
 * Board b8b9972e — THE ONE PLACE AN AGENCY'S MARK IS READ OFF DISK, for every drawn statutory form that prints one.
 *
 * Board 66175cd2 wrote this for KWSP alone (lib/kwsp-logo.ts, which now re-exports the KWSP half of this file
 * unchanged). Board b8b9972e adds PERKESO's logo to Borang 8A, Borang 8B, the EIS (SIP) schedule, SIP 2 and SIP
 * 2A, so the reader became one reader with a small per-agency table: where the file is, and the smallest shorter
 * side that prints clearly at the size that agency prints it. One owner for "read an agency mark off disk".
 *
 *   • KWSP — `assets/kwsp/kwsp-logo.png`, at least 180 px (assets/kwsp/README.md);
 *   • PERKESO — `assets/perkeso/perkeso-logo.png`, at least 92 px: the image PERKESO itself embeds in its own
 *     blank Borang 8A and prints 46.08 pt square, i.e. 144 dpi (assets/perkeso/README.md).
 *
 * WHAT IS ACCEPTED: a complete, well-formed, non-interlaced PNG (pdf-lib embeds PNG without a native dependency)
 * whose shorter side is at least the agency's minimum. Anything else — a missing file, another format, a
 * truncated or corrupt file, a file too small to print clearly — is NOT drawn, and the reason is logged once per
 * process so the operator can see why the logo is absent. Every form lays out the same way without it.
 *
 * ⚠️ THE STRUCTURE IS CHECKED IN FULL BEFORE pdf-lib SEES THE BYTES. Measured in 66175cd2: pdf-lib's PNG decoder
 * does not return on a truncated PNG — it spins — so a damaged file handed to it would hang the download request
 * instead of failing it. `agencyLogoRefusal` walks every chunk (bounds and CRC), requires IHDR first, IDAT and a
 * final IEND, and inflates the image data to exactly the size the header declares.
 *
 * The renderers scale it to fit its box keeping its proportions (`scaleToFit`), so it is never stretched.
 *
 * Cached once found (the bytes are an installed asset, not tenant data). A missing file is re-checked on the next
 * request, so dropping the official file in place takes effect without a restart.
 */
export type Agency = 'kwsp' | 'perkeso';

export const AGENCY_LOGOS: Record<Agency, { path: string; minPx: number; forms: string }> = {
  kwsp: { path: join('assets', 'kwsp', 'kwsp-logo.png'), minPx: 180, forms: 'Borang A / BBCD' },
  perkeso: { path: join('assets', 'perkeso', 'perkeso-logo.png'), minPx: 92, forms: 'Borang 8A / 8B / SIP' },
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The PNG's pixel size from its IHDR chunk, or null when the bytes are not a PNG. Pure, for the test. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) return null;
  // IHDR is always the first chunk: length(4) "IHDR"(4) width(4) height(4), big-endian.
  if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== 'IHDR') return null;
  const u32 = (o: number) => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
  return { width: u32(16), height: u32(20) };
}

/** Upper bound on either side, so a hostile header cannot ask for an enormous inflate. */
const MAX_PX = 6000;
/** Samples per pixel for each PNG colour type. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array, from: number, to: number): number {
  let c = 0xffffffff;
  for (let i = from; i < to; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Why a candidate logo file may not be printed at `minPx`, or null when it may. Pure, for the test. */
export function agencyLogoRefusal(bytes: Uint8Array, minPx: number): string | null {
  const size = pngSize(bytes);
  if (!size) return 'not a PNG file';
  const u32 = (o: number) => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
  // Walk every chunk: length, type, data, CRC — all inside the file, every CRC right.
  const idat: Uint8Array[] = [];
  let off = 8;
  let ended = false;
  let first = true;
  while (off < bytes.length) {
    if (off + 12 > bytes.length) return 'the PNG file is truncated';
    const len = u32(off);
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    const end = off + 12 + len;
    if (end > bytes.length) return 'the PNG file is truncated';
    if (crc32(bytes, off + 4, off + 8 + len) !== u32(off + 8 + len)) return `the PNG file is damaged (bad ${type} checksum)`;
    if (first && type !== 'IHDR') return 'not a PNG file';
    first = false;
    if (type === 'IDAT') idat.push(bytes.subarray(off + 8, off + 8 + len));
    off = end;
    if (type === 'IEND') {
      ended = true;
      break;
    }
  }
  if (!ended) return 'the PNG file is truncated';
  if (idat.length === 0) return 'the PNG file has no image data';
  const { width, height } = size;
  const [depth, colour, , , interlace] = [bytes[24], bytes[25], bytes[26], bytes[27], bytes[28]];
  if (!(colour in CHANNELS) || ![1, 2, 4, 8, 16].includes(depth)) return 'the PNG uses an unsupported pixel format';
  if (interlace !== 0) return 'the PNG is interlaced; save it without interlacing';
  if (width === 0 || height === 0 || width > MAX_PX || height > MAX_PX) return `${width}x${height} px is outside the accepted size`;
  if (Math.min(width, height) < minPx) {
    return `${width}x${height} px is too small to print clearly (the shorter side must be at least ${minPx} px)`;
  }
  // The image data must inflate to EXACTLY the size the header declares: one filter byte per row.
  const expected = height * (1 + Math.ceil((width * CHANNELS[colour] * depth) / 8));
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat.map((c) => Buffer.from(c))), { maxOutputLength: expected + 1 });
  } catch {
    return 'the PNG file is damaged (its image data does not decompress)';
  }
  if (raw.length !== expected) return 'the PNG file is damaged (its image data is the wrong size)';
  return null;
}

const cached: Partial<Record<Agency, Uint8Array>> = {};
const warned: Partial<Record<Agency, string>> = {};

/** The agency's official logo bytes, or null when no acceptable file is installed at its path. */
export function readAgencyLogo(agency: Agency): Uint8Array | null {
  const hit = cached[agency];
  if (hit) return hit;
  const { path, minPx, forms } = AGENCY_LOGOS[agency];
  const full = join(process.cwd(), path);
  if (!existsSync(full)) return null;
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(readFileSync(full));
  } catch {
    return null;
  }
  const refusal = agencyLogoRefusal(bytes, minPx);
  if (refusal) {
    if (warned[agency] !== refusal) {
      warned[agency] = refusal;
      console.warn(`[${agency}-logo] ${path} is not drawn on ${forms}: ${refusal}.`);
    }
    return null;
  }
  cached[agency] = bytes;
  return bytes;
}

/** Board b8b9972e — the PERKESO logo, for the five PERKESO forms' PDF routes. */
export const PERKESO_LOGO_PATH = AGENCY_LOGOS.perkeso.path;
export const PERKESO_LOGO_MIN_PX = AGENCY_LOGOS.perkeso.minPx;
export const readPerkesoLogo = (): Uint8Array | null => readAgencyLogo('perkeso');
