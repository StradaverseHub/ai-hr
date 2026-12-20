/**
 * Board 0364a272 — read a catalog file (messages/<locale>.json, messages/ai-centre/<locale>.json) the way a user reads
 * it: organisation-name tokens (`[[legalEntity.one]]`) filled with the installation's default names. For plain Node
 * scripts (browser checks, performance probes) that cannot import the TypeScript owner; application code uses
 * lib/organisation-names.ts and i18n/filled/* instead.
 *
 * The default names are read from lib/organisation-names.ts itself (the table `ORGANISATION_NAME_DEFAULTS` points at,
 * or the legal-entity merge of two tables that board 3c752416 uses),
 * so this reader and the application can never disagree. Tokens are replaced in the JSON text, each name JSON-escaped.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OWNER = new URL('../../lib/organisation-names.ts', import.meta.url);
const TOKEN = /\[\[([A-Za-z.]+)\]\]/g;
const LEVELS = ['groupRoot', 'businessGroup', 'legalEntity'];
const FORMS = ['one', 'other', 'oneLower', 'otherLower', 'short'];

/** One `flatten({…})` table of the owner, as `{ en: { 'legalEntity.one': 'Company', … }, … }`. */
function readTable(source, name) {
  const start = source.indexOf(`export const ${name}`);
  if (start < 0) throw new Error(`lib/organisation-names.ts: ${name} not found`);
  const block = source.slice(start, source.indexOf('\n};', start));
  const table = {};
  for (const m of block.matchAll(/^ {2}(\w+): flatten\(\{([\s\S]*?)^ {2}\}\),/gm)) {
    const [, locale, body] = m;
    const terms = {};
    for (const level of LEVELS) {
      const args = new RegExp(`${level}: level\\(([^)]*)\\)`).exec(body)?.[1];
      if (!args) throw new Error(`lib/organisation-names.ts: ${name}.${locale}.${level} not found`);
      const words = [...args.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(x => x[1]);
      FORMS.forEach((form, i) => { terms[`${level}.${form}`] = words[i]; });
    }
    for (const r of /role: \{([^}]*)\}/.exec(body)[1].matchAll(/(\w+): '((?:[^'\\]|\\.)*)'/g)) terms[`role.${r[1]}`] = r[2];
    table[locale] = terms;
  }
  return table;
}

let defaults;
/** The default names of every language, as `{ en: { 'legalEntity.one': 'Company', … }, … }`. */
export function organisationNameDefaults() {
  if (defaults) return defaults;
  const source = readFileSync(OWNER, 'utf8');
  const chosen = /export const ORGANISATION_NAME_DEFAULTS[^=]*=\s*(\w+)\s*;/.exec(source)?.[1];
  if (!chosen) throw new Error('lib/organisation-names.ts: ORGANISATION_NAME_DEFAULTS not found');
  // Board 3c752416: the default may be `keepLegalEntityNames(NAMES, LEGAL_ENTITY_NAMES)`, every term from NAMES except
  // a legal entity's five forms and its head's title, which come from LEGAL_ENTITY_NAMES.
  const merge = new RegExp(`export const ${chosen}[^=]*=\\s*keepLegalEntityNames\\((\\w+), (\\w+)\\);`).exec(source);
  if (merge) {
    const names = readTable(source, merge[1]), legalEntityNames = readTable(source, merge[2]);
    defaults = Object.fromEntries(Object.entries(names).map(([locale, terms]) => [locale, Object.fromEntries(Object.entries(terms).map(([term, word]) =>
      [term, term.startsWith('legalEntity.') || term === 'role.legalEntityCeo' ? legalEntityNames[locale][term] : word]))]));
  } else defaults = readTable(source, chosen);
  if (!defaults.en) throw new Error(`lib/organisation-names.ts: ${chosen} has no English names`);
  return defaults;
}

/** A catalog's JSON text with every known token filled with `locale`'s default names; unknown tokens stay. */
export function fillCatalogText(text, locale) {
  const terms = organisationNameDefaults()[locale];
  if (!terms) throw new Error(`no organisation names for locale ${locale}`);
  return text.replace(TOKEN, (whole, name) => (name in terms ? JSON.stringify(terms[name]).slice(1, -1) : whole));
}

/** Parse a catalog file with its tokens filled. `file` is a path or file URL; the locale is the file's name. */
export function readFilledCatalog(file) {
  const path = file instanceof URL ? fileURLToPath(file) : String(file);
  const locale = /([a-z]{2})\.json$/.exec(path)?.[1];
  if (!locale) throw new Error(`${path} is not a catalog file`);
  return JSON.parse(fillCatalogText(readFileSync(path, 'utf8'), locale));
}
