/**
 * Board 0364a272 — tests import messages/<locale>.json directly in about 850 files, to render screens and to assert
 * the words a user reads. Production never shows a catalog's organisation-name tokens (`[[legalEntity.one]]`): every
 * reader fills them first (i18n/catalogs.ts, i18n/filled/*). This plugin gives a test's JSON import the same
 * default-filled catalog, so a test asserts what a user would read. Tests of the tokens themselves read the files
 * with fs (test/organisation-names-catalogs.test.ts).
 *
 * It replaces tokens in the JSON text itself (each name JSON-escaped), so a catalog is never parsed and re-serialised:
 * the switch-language DOM tests import every catalog and stay inside their time budget.
 */
import { isOrganisationTerm, ORGANISATION_NAME_DEFAULTS } from '../../lib/organisation-names';
import { isLocale } from '../../i18n/config';

const CATALOG = /[\\/]messages[\\/](?:ai-centre[\\/])?([a-z]{2})\.json$/;
const TOKEN = /\[\[([A-Za-z.]+)\]\]/g;

export function filledCatalogsForTests() {
  return {
    name: 'aihr-filled-organisation-names',
    enforce: 'pre' as const,
    transform(code: string, id: string): { code: string; map: null } | null {
      const locale = CATALOG.exec(id.split('?')[0])?.[1];
      if (!locale || !isLocale(locale) || !code.includes('[[')) return null;
      const terms = ORGANISATION_NAME_DEFAULTS[locale];
      return {
        code: code.replace(TOKEN, (whole, name: string) => (isOrganisationTerm(name) ? JSON.stringify(terms[name]).slice(1, -1) : whole)),
        map: null,
      };
    },
  };
}
