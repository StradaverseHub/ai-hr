/**
 * Board 0364a272 — organisation names in the catalogs: the default names, the token filler, token parity across the
 * six languages, ICU validity after filling, and the rule that nothing shows a catalog without filling it.
 *
 * Catalog files are read with fs here, never imported: a test import is filled by test/stubs/filled-catalogs-plugin.ts.
 */
import { readFileSync } from 'node:fs';
import { readRawCatalogText } from './stubs/filled-catalog-reads';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { createTranslator, IntlErrorCode } from 'next-intl';
import { locales, type Locale } from '../i18n/config';
import { messagesForLocale } from '../i18n/catalogs';
// The plain Node reader the browser checks and performance probes use.
import { organisationNameDefaults, readFilledCatalog } from '../scripts/organisation-names/filled-catalog.mjs';
import {
  DECIDED_ORGANISATION_NAMES,
  fillOrganisationCatalog,
  fillOrganisationTerms,
  isOrganisationTerm,
  isValidOrganisationName,
  ORGANISATION_LEVELS,
  ORGANISATION_NAME_DEFAULTS,
  ORGANISATION_TERMS,
  organisationNameOverridesFor,
  organisationToken,
  PREVIOUS_ORGANISATION_NAMES,
  resolveOrganisationTerms,
} from '../lib/organisation-names';

type Dict = { [key: string]: unknown };
// Catalogs as written, tokens in place (test reads are otherwise filled: test/stubs/filled-catalog-reads.ts).
const read = (path: string): Dict => JSON.parse(readRawCatalogText(new URL(`../${path}`, import.meta.url)));
const leaves = (node: unknown, prefix = '', out: [string, string][] = []): [string, string][] => {
  if (typeof node === 'string') out.push([prefix, node]);
  else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) leaves(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
};
const CATALOG_FILES = locales.flatMap(locale => [`messages/${locale}.json`, `messages/ai-centre/${locale}.json`, `messages/login-editorial/${locale}.json`]);
// The owner's token shape (lib/organisation-names.ts): a literal "[" before a token is text, as in "[[[legalEntity.one]]".
const TOKEN = /\[\[([A-Za-z.]+)\]\]/g;

describe('default organisation names', () => {
  it('cover every term in every language with a valid plain name', () => {
    for (const table of [PREVIOUS_ORGANISATION_NAMES, DECIDED_ORGANISATION_NAMES]) for (const locale of locales) {
      expect(Object.keys(table[locale]).sort()).toEqual([...ORGANISATION_TERMS].sort());
      for (const term of ORGANISATION_TERMS) expect(isValidOrganisationName(table[locale][term]), `${locale} ${term}`).toBe(true);
    }
  });
  it('fall back to the names shown before the change until every module reads from the setting', () => {
    expect(ORGANISATION_NAME_DEFAULTS).toBe(PREVIOUS_ORGANISATION_NAMES);
    expect(resolveOrganisationTerms(undefined, 'en')).toEqual(PREVIOUS_ORGANISATION_NAMES.en);
    expect(resolveOrganisationTerms({ version: 1, revision: 'not-a-uuid', names: { en: { 'legalEntity.one': 'X' } } }, 'en')).toEqual(PREVIOUS_ORGANISATION_NAMES.en);
  });
  it('match the words the catalogs used for each level before the change', async () => {
    // Keys whose whole text was one level or role name; read through the filled catalog, so they keep proving the
    // defaults after these keys move onto tokens.
    const expected: [string, (typeof ORGANISATION_TERMS)[number]][] = [
      ['roster.colCompany', 'legalEntity.one'], ['people.list.colBusinessUnit', 'businessGroup.one'],
      ['leaveApproval.businessUnitHead', 'role.businessGroupHead'], ['rewards.roles.bu', 'role.legalEntityCeo'],
      ['onehr.leaders.buCeo', 'role.businessGroupCeo'],
    ];
    for (const locale of locales) {
      const messages = leaves(await messagesForLocale(locale));
      const text = new Map(messages);
      for (const [key, term] of expected) expect(text.get(key), `${locale} ${key}`).toBe(PREVIOUS_ORGANISATION_NAMES[locale][term]);
    }
  });
  it('the decided names never give two levels the same name', () => {
    for (const locale of locales) {
      const names = ORGANISATION_LEVELS.map(level => DECIDED_ORGANISATION_NAMES[locale][`${level}.one`]);
      expect(new Set(names).size, `${locale}: ${names.join(' / ')}`).toBe(ORGANISATION_LEVELS.length);
    }
    expect(DECIDED_ORGANISATION_NAMES.en['role.legalEntityCeo']).toBe('BU CEO');
    expect(DECIDED_ORGANISATION_NAMES.en['role.businessGroupCeo']).toBe('BG CEO');
  });
});

describe('filling tokens', () => {
  const terms = { ...PREVIOUS_ORGANISATION_NAMES.en, 'legalEntity.one': 'Business Unit', 'legalEntity.other': 'Business Units' };
  it('replaces known tokens, keeps unknown ones visible and leaves plain text untouched', () => {
    expect(fillOrganisationTerms(`${organisationToken('legalEntity.other')} in ${organisationToken('businessGroup.one')} [[nope.one]]`, terms))
      .toBe('Business Units in Business Unit [[nope.one]]');
    const plain = 'Company code';
    expect(fillOrganisationTerms(plain, terms)).toBe(plain);
  });
  it('fills a whole catalog, copying only what changed', () => {
    const catalog = { a: { b: 'All [[legalEntity.other]]', c: 'x' }, d: { e: 'y' } };
    const filled = fillOrganisationCatalog(catalog, terms);
    expect(filled).toEqual({ a: { b: 'All Business Units', c: 'x' }, d: { e: 'y' } });
    expect(filled.d).toBe(catalog.d);
    expect(catalog.a.b).toBe('All [[legalEntity.other]]');
  });
  it('keeps ICU arguments and plurals working around a filled name', () => {
    const messages = fillOrganisationCatalog({ n: '{count, plural, one {# [[legalEntity.oneLower]]} other {# [[legalEntity.otherLower]]}} in {group}' },
      { ...terms, 'legalEntity.oneLower': 'business unit', 'legalEntity.otherLower': 'business units' });
    const t = createTranslator({ locale: 'en', messages });
    expect(t('n', { count: 52, group: 'CHBM' })).toBe('52 business units in CHBM');
    expect(t('n', { count: 1, group: 'CHBM' })).toBe('1 business unit in CHBM');
  });
  it('sends the client only the renamed forms of its own language', () => {
    const stored = { version: 1, revision: '11111111-1111-4111-8111-111111111111', names: { en: { 'legalEntity.one': 'Entity' }, ms: { 'legalEntity.one': 'Entiti' } } };
    expect(organisationNameOverridesFor(stored, 'ms')).toEqual({ 'legalEntity.one': 'Entiti' });
    expect(organisationNameOverridesFor(stored, 'zh')).toEqual({});
  });
  it('renders a tenant’s names through the request catalog, defaults elsewhere', async () => {
    const renamed = await messagesForLocale('en', { 'legalEntity.one': 'Entity' });
    // Same words as the default catalog wherever no token is written, a separate cached variant per set of names.
    expect(renamed).toEqual(await messagesForLocale('en'));
    expect(await messagesForLocale('en', { 'legalEntity.one': 'Entity' })).toBe(renamed);
    expect(fillOrganisationCatalog({ a: { b: 'One [[legalEntity.one]]', c: 'plain' } }, { ...ORGANISATION_NAME_DEFAULTS.en, 'legalEntity.one': 'Entity' }))
      .toEqual({ a: { b: 'One Entity', c: 'plain' } });
    expect(await messagesForLocale('en', {})).toBe(await messagesForLocale('en'));
  });
});

describe('the plain Node catalog reader (scripts/organisation-names/filled-catalog.mjs)', () => {
  it('reads the same default names as the application, from the owner itself', () => {
    expect(organisationNameDefaults()).toEqual(ORGANISATION_NAME_DEFAULTS);
  });
  it('fills a catalog file exactly as the application fills it', async () => {
    for (const locale of locales) expect(readFilledCatalog(new URL(`../messages/${locale}.json`, import.meta.url)), locale)
      .toEqual(fillOrganisationCatalog(read(`messages/${locale}.json`), ORGANISATION_NAME_DEFAULTS[locale]));
  });
});

describe('catalog tokens', () => {
  it('never appear in the sign-in story, which is read without filling (app/login/editorial-messages.tsx)', () => {
    for (const locale of locales) for (const [key, text] of leaves(read(`messages/login-editorial/${locale}.json`)))
      expect(text.includes('[['), `login-editorial/${locale} ${key}`).toBe(false);
  });
  it('name only known terms, in every catalog file', () => {
    for (const file of CATALOG_FILES) for (const [key, text] of leaves(read(file)))
      for (const [, name] of text.matchAll(TOKEN)) expect(isOrganisationTerm(name), `${file} ${key}: [[${name}]]`).toBe(true);
  });
  it('appear in a translation only where the English text names an organisation level', () => {
    const english = new Map(leaves(read('messages/en.json')));
    for (const locale of locales.filter(locale => locale !== 'en')) for (const [key, text] of leaves(read(`messages/${locale}.json`))) {
      if (!TOKEN.test(text)) continue;
      TOKEN.lastIndex = 0;
      expect(TOKEN.test(english.get(key) ?? ''), `${locale} ${key} has a token the English text does not`).toBe(true);
      TOKEN.lastIndex = 0;
    }
  });
  it('still parse as ICU messages after filling, in every language', async () => {
    for (const locale of locales) {
      const raw = leaves(read(`messages/${locale}.json`)).concat(leaves(read(`messages/ai-centre/${locale}.json`)));
      const tokenKeys = raw.filter(([, text]) => text.includes('[[')).map(([key]) => key);
      const invalid: string[] = [];
      const t = createTranslator({ locale, messages: await messagesForLocale(locale as Locale) as never,
        onError: error => { if (error.code === IntlErrorCode.INVALID_MESSAGE) invalid.push(error.message); }, getMessageFallback: () => '' });
      for (const key of tokenKeys) { try { t(key as never); } catch { /* formatting without arguments is not a parse fault */ } }
      expect(invalid, locale).toEqual([]);
    }
  });
});

describe('nothing shows a catalog without filling its names', () => {
  it('only the catalog loaders import messages JSON; everything else imports i18n/filled', () => {
    const files = execFileSync('git', ['grep', '-lP', String.raw`(from|import\()\s*['"\x60][./@a-zA-Z-]*messages/(ai-centre/)?[^'"\x60/]*\.json`, '--',
      '*.ts', '*.tsx', '*.mjs', ':!test/**', ':!docs/**', ':!.github/**'], { encoding: 'utf8', cwd: new URL('..', import.meta.url) })
      .trim().split('\n').filter(Boolean);
    // components/my-team/presentation.ts imports only the catalog's TYPE, which filling does not change.
    expect(files.sort()).toEqual(['components/my-team/presentation.ts', 'i18n/catalogs.ts', ...locales.flatMap(locale => [`i18n/filled/${locale}.ts`, `i18n/filled/ai-centre/${locale}.ts`])].sort());
    expect(readFileSync(new URL('../components/my-team/presentation.ts', import.meta.url), 'utf8')).toMatch(/import type messages from '@\/messages\/en\.json'/);
  });
});
