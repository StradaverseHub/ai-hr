/**
 * Board a8305c22 — THE ERROR ID a person sees for an unexpected failure: `ERR-` and eight Crockford base32 characters in
 * two groups of four, e.g. `ERR-8K3M-Q7TZ`. Pure and tiny: imported by client components (the error screen, the
 * banner) and by the server recorder (core/error-record.ts).
 *
 * The ID is derived from what failed (core/error-record.ts errorFingerprint) and the minute it failed in, so the same
 * failure for the same person on the same screen within one minute has one ID and one record, and the ID on the screen
 * is always the ID that is stored, without asking the database. It is a reference, never a credential (ADR-0146).
 */
export const ERROR_ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const ERROR_ID = /\bERR-([0-9A-HJKMNP-TV-Z]{4})-([0-9A-HJKMNP-TV-Z]{4})\b/;

/** Eight Crockford characters from the first 40 bits of `bytes`. */
export function formatErrorId(bytes: ArrayLike<number>): string {
  if (bytes.length < 5) throw new RangeError('An Error ID needs 5 bytes');
  // 40 bits fit exactly in a double, so plain arithmetic is exact here.
  let value = 0;
  for (let i = 0; i < 5; i++) value = value * 256 + (bytes[i] & 0xff);
  let text = '';
  for (let i = 0; i < 8; i++) {
    text = ERROR_ID_ALPHABET[value % 32] + text;
    value = Math.floor(value / 32);
  }
  return `ERR-${text.slice(0, 4)}-${text.slice(4)}`;
}

/** The Error ID inside a message (a save or import sentence carries it after its reference), or null. */
export function parseErrorId(message: string | null | undefined): string | null {
  const m = ERROR_ID.exec(message ?? '');
  return m ? `ERR-${m[1]}-${m[2]}` : null;
}

/**
 * What a person typed into Search Error ID, as the stored form: an Error ID (any case, I/L read as 1 and O as 0, the
 * dash optional), a database reference `DB-…` or a mobile support UUID. Anything else is null (no search).
 */
export function normalizeErrorSearch(input: string | null | undefined): string | null {
  const raw = (input ?? '').trim();
  if (!raw || raw.length > 64) return null;
  const upper = raw.toUpperCase();
  const db = /^DB-[SPDLVRBN](?:[A-Z]{2})?-[0-9A-F]{6}$/.exec(upper);
  if (db) return db[0];
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(raw)) return raw.toLowerCase();
  const compact = upper.replace(/^ERR-?/, '').replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (!/^[0-9A-HJKMNP-TV-Z]{8}$/.test(compact)) return null;
  return `ERR-${compact.slice(0, 4)}-${compact.slice(4)}`;
}
