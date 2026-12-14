import type {Locale} from './config';
import en from '../messages/en.json';
import aiCentreEn from '../messages/ai-centre/en.json';
import {
  fillOrganisationCatalog,
  ORGANISATION_NAME_DEFAULTS,
  organisationTermsKey,
  type OrganisationTerms,
} from '../lib/organisation-names';

type Dict = Record<string, unknown>;

/** Deep-merge a (partial) locale catalog over the English base so any missing or blank key falls
 *  back to English rather than rendering the raw key. Catalogs are nested string maps, never arrays. */
function withFallback(base: Dict, over: Dict): Dict {
  const out: Dict = { ...base };
  for (const [k, v] of Object.entries(over ?? {})) {
    const b = out[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && b && typeof b === 'object' && !Array.isArray(b)) {
      out[k] = withFallback(b as Dict, v as Dict);
    } else if (v != null && v !== '') {
      out[k] = v;
    }
  }
  return out;
}

// Catalogs are static for the lifetime of a build. Cache only the merged messages,
// while each request independently resolves its explicit locale or cookie.
const englishMessages = withFallback(en as Dict, aiCentreEn as Dict) as typeof en;
const rawCatalogs = new Map<Locale, Promise<typeof en>>([['en', Promise.resolve(englishMessages)]]);

/** The merged catalog exactly as written, organisation-name tokens (`[[legalEntity.one]]`) still in place. Only the
 *  token parity test and the fillers below read this; everything that shows text reads `messagesForLocale`. */
export function rawMessagesForLocale(locale: Locale): Promise<typeof en> {
  const cached = rawCatalogs.get(locale);
  if (cached) return cached;

  const loading = Promise.all([
    import(`../messages/${locale}.json`).then(module => module.default as Dict),
    import(`../messages/ai-centre/${locale}.json`).then(module => module.default as Dict),
  ]).then(([messages, aiCentre]) =>
    withFallback(englishMessages, withFallback(messages, aiCentre)) as typeof en,
  ).catch(error => {
    rawCatalogs.delete(locale);
    throw error;
  });
  rawCatalogs.set(locale, loading);
  return loading;
}

/**
 * Board 0364a272 — the catalog with organisation names filled in, once per (locale, names). The installation-default
 * catalog of each language is kept for the life of the process; tenant-renamed variants share a small bounded cache,
 * because a tenant rename is rare and each variant costs one catalog's worth of changed strings.
 */
const FILLED_VARIANT_LIMIT = 24;
const filledCatalogs = new Map<string, Promise<typeof en>>();
const defaultCatalogs = new Map<Locale, Promise<typeof en>>();

/** The catalog to render with: organisation names filled with `overrides` over the language's default names. */
export function messagesForLocale(locale: Locale, overrides: Partial<OrganisationTerms> = {}): Promise<typeof en> {
  const key = organisationTermsKey(overrides);
  if (!key) {
    const cached = defaultCatalogs.get(locale);
    if (cached) return cached;
    const filling = rawMessagesForLocale(locale).then(raw => fillOrganisationCatalog(raw, ORGANISATION_NAME_DEFAULTS[locale]));
    filling.catch(() => defaultCatalogs.delete(locale));
    defaultCatalogs.set(locale, filling);
    return filling;
  }
  const variant = `${locale}\u0000${key}`;
  const cached = filledCatalogs.get(variant);
  if (cached) {
    filledCatalogs.delete(variant);
    filledCatalogs.set(variant, cached);
    return cached;
  }
  const terms = {...ORGANISATION_NAME_DEFAULTS[locale], ...overrides};
  const filling = rawMessagesForLocale(locale).then(raw => fillOrganisationCatalog(raw, terms));
  filling.catch(() => filledCatalogs.delete(variant));
  filledCatalogs.set(variant, filling);
  while (filledCatalogs.size > FILLED_VARIANT_LIMIT) filledCatalogs.delete(filledCatalogs.keys().next().value!);
  return filling;
}
