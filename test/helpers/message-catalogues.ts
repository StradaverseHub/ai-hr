/** One message type for every locale catalogue a test hands to `createTranslator`.
 *
 * Indexing `{en, ms, zh, ta, th, vi}` by a locale gives a union of six distinct JSON types. `createTranslator` then
 * builds use-intl's `NamespacedMessageKeys` for each member: key unions of about 44,000 members. Whether that trips
 * TS2589 ("Type instantiation is excessively deep") depended on which test files the compiler had checked first, so a
 * split of the test project reported errors the single project did not
 * (docs/reviews/typecheck-footprint-follow-up-c-2026-12-01.md). Typed as the English catalogue, the key unions are
 * computed once and shared by every test.
 *
 * These helpers change types only. At runtime they return the very object they were given, so each test still
 * translates with its own locale's catalogue. Key parity across locales is checked by the message tests, not here. */
import type en from '../../messages/en.json';

/** The English catalogue's type, used as the single message type for every locale. */
export type MessageCatalogue = typeof en;

/** Returns `record` itself, with every locale entry typed as {@link MessageCatalogue}. */
export function typedCatalogues<const Locales extends Record<string, object>>(record: Locales): { [Locale in keyof Locales]: MessageCatalogue } {
  return record as unknown as { [Locale in keyof Locales]: MessageCatalogue };
}

/** Returns `messages` itself, typed as {@link MessageCatalogue}. */
export function asCatalogue(messages: object): MessageCatalogue {
  return messages as MessageCatalogue;
}
