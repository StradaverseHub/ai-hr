/**
 * Board 0364a272 — the one test-side filler for catalog FILES: what a user would read, organisation-name tokens filled
 * with the installation's default names, each name JSON-escaped into the JSON text (no parse/re-serialise, so a
 * catalog keeps its exact bytes apart from the tokens). Used by the import plugin (filled-catalogs-plugin.ts) and by the
 * readFileSync hook (filled-catalog-reads.ts); tests of the tokens themselves read with `readRawCatalogText`.
 */
import { isOrganisationTerm, ORGANISATION_NAME_DEFAULTS } from '../../lib/organisation-names';
import { isLocale } from '../../i18n/config';

const CATALOG = /(?:^|[\\/])messages[\\/](?:ai-centre[\\/])?([a-z]{2})\.json$/;
const TOKEN = /\[\[([A-Za-z.]+)\]\]/g;

/** The locale of a catalog file path (messages/<locale>.json, messages/ai-centre/<locale>.json), or null. */
export function catalogFileLocale(path: string): keyof typeof ORGANISATION_NAME_DEFAULTS | null {
  const locale = CATALOG.exec(path.split('?')[0])?.[1];
  return locale && isLocale(locale) ? locale : null;
}

export function fillCatalogJsonText(text: string, locale: keyof typeof ORGANISATION_NAME_DEFAULTS): string {
  if (!text.includes('[[')) return text;
  const terms = ORGANISATION_NAME_DEFAULTS[locale];
  return text.replace(TOKEN, (whole, name: string) => (isOrganisationTerm(name) ? JSON.stringify(terms[name]).slice(1, -1) : whole));
}
