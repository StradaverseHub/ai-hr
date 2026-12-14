/**
 * Board 0364a272 — tests import messages/<locale>.json directly in about 850 files, to render screens and to assert
 * the words a user reads. Production never shows a catalog's organisation-name tokens (`[[legalEntity.one]]`): every
 * reader fills them first (i18n/catalogs.ts, i18n/filled/*). This plugin gives a test's JSON import the same
 * default-filled catalog, so a test asserts what a user would read. Tests of the tokens themselves read the files
 * with fs (test/organisation-names-catalogs.test.ts).
 */
import type { Plugin } from 'vite';
import { fillOrganisationCatalog, ORGANISATION_NAME_DEFAULTS } from '../../lib/organisation-names';
import { isLocale } from '../../i18n/config';

const CATALOG = /[\\/]messages[\\/](?:ai-centre[\\/])?([a-z]{2})\.json$/;

export function filledCatalogsForTests(): Plugin {
  return {
    name: 'aihr-filled-organisation-names',
    enforce: 'pre',
    transform(code, id) {
      const locale = CATALOG.exec(id.split('?')[0])?.[1];
      if (!locale || !isLocale(locale) || !code.includes('[[')) return null;
      return { code: JSON.stringify(fillOrganisationCatalog(JSON.parse(code), ORGANISATION_NAME_DEFAULTS[locale])), map: null };
    },
  };
}
