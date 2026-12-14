/**
 * Board 0364a272 — tests import messages/<locale>.json directly in about 850 files, to render screens and to assert
 * the words a user reads. Production never shows a catalog's organisation-name tokens (`[[legalEntity.one]]`): every
 * reader fills them first (i18n/catalogs.ts, i18n/filled/*). This plugin gives a test's JSON import the same
 * default-filled catalog, so a test asserts what a user would read. Files read with readFileSync are filled by
 * test/stubs/filled-catalog-reads.ts; tests of the tokens themselves read with `readRawCatalogText`.
 */
import { catalogFileLocale, fillCatalogJsonText } from './filled-catalog-text';

export function filledCatalogsForTests() {
  return {
    name: 'aihr-filled-organisation-names',
    enforce: 'pre' as const,
    transform(code: string, id: string): { code: string; map: null } | null {
      const locale = catalogFileLocale(id);
      if (!locale || !code.includes('[[')) return null;
      return { code: fillCatalogJsonText(code, locale), map: null };
    },
  };
}
