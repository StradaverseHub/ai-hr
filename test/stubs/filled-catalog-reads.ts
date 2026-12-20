/**
 * Board 0364a272 — about 400 tests read messages/<locale>.json with readFileSync (or fs.promises.readFile) to assert
 * the words a user reads. Production fills a catalog's organisation-name tokens before anyone reads it (i18n/catalogs.ts,
 * i18n/filled/*, scripts/organisation-names/filled-catalog.mjs), so this setup does the same for a test's file read:
 * a read of a catalog file returns its text with the default names filled. Every other path is untouched.
 *
 * Installed by test/env.ts and test/dom-setup.ts. A test of the tokens themselves reads with `readRawCatalogText`.
 */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { catalogFileLocale, fillCatalogJsonText } from './filled-catalog-text';

const INSTALLED = Symbol.for('aihr.filledCatalogReads');
type Hooked = typeof fs & { [INSTALLED]?: { readFileSync: typeof fs.readFileSync } };
const hooked = fs as Hooked;

const pathOf = (file: unknown): string | null =>
  typeof file === 'string' ? file : file instanceof URL ? (file.protocol === 'file:' ? fileURLToPath(file) : null) : null;

function filled<T>(file: unknown, result: T): T {
  const path = pathOf(file);
  const locale = path ? catalogFileLocale(path) : null;
  if (!locale) return result;
  if (typeof result === 'string') return fillCatalogJsonText(result, locale) as T;
  if (Buffer.isBuffer(result)) {
    const text = result.toString('utf8');
    return (text.includes('[[') ? Buffer.from(fillCatalogJsonText(text, locale), 'utf8') : result) as T;
  }
  return result;
}

if (!hooked[INSTALLED]) {
  const readFileSync = fs.readFileSync;
  const readFile = fs.promises.readFile;
  hooked[INSTALLED] = { readFileSync };
  fs.readFileSync = function (this: unknown, file: unknown, ...rest: unknown[]) {
    return filled(file, (readFileSync as (...args: unknown[]) => unknown).call(this, file, ...rest));
  } as typeof fs.readFileSync;
  fs.promises.readFile = async function (this: unknown, file: unknown, ...rest: unknown[]) {
    return filled(file, await (readFile as (...args: unknown[]) => Promise<unknown>).call(this, file, ...rest));
  } as typeof fs.promises.readFile;
  syncBuiltinESMExports();
}

/** A catalog file exactly as written, tokens in place: only for tests of the tokens themselves. */
export function readRawCatalogText(file: string | URL): string {
  return (hooked[INSTALLED]?.readFileSync ?? fs.readFileSync)(file, 'utf8');
}
