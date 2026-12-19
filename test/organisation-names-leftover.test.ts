/**
 * Board 0364a272 — the leftover-label scan. An English catalog string that names an organisation level in words
 * ("Company", "Business Unit", "BU CEO", "Business group"…) instead of a token keeps its old name when the names
 * change. Strings written before the change are listed in organisation-names/leftover-allowlist.json; each module
 * part moves its strings onto tokens (scripts/organisation-names/tokenize-catalogs.mjs) and removes them here.
 *
 * The list ONLY SHRINKS. A new string uses a token, e.g. "All [[legalEntity.otherLower]]" for "All companies".
 * A string that must keep its words (statutory wording, a tenant's own data, a quoted earlier record) stays on the
 * list with the reason in its pull request. Old names inside a token-filled message are not counted.
 */
import { readFileSync } from 'node:fs';
import { readRawCatalogText } from './stubs/filled-catalog-reads';
import { describe, expect, it } from 'vitest';

const OLD = /\b(?:Compan(?:y|ies)|compan(?:y|ies)|COMPAN(?:Y|IES)|Business [Uu]nits?|business units?|BU CEOs?|BUs?|Business groups?|business groups?)\b/;
// Catalogs as written, tokens in place (test reads are otherwise filled: test/stubs/filled-catalog-reads.ts).
const read = (path: string) => JSON.parse(path.startsWith('messages/') ? readRawCatalogText(new URL(`../${path}`, import.meta.url)) : readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')) as unknown;
const leaves = (node: unknown, prefix = '', out: [string, string][] = []): [string, string][] => {
  if (typeof node === 'string') out.push([prefix, node]);
  else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) leaves(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
};
/** Lower it as strings move onto tokens; never raise it. 2,547 at part 1; 60 after part 2’s catalog conversion (argument names are no longer counted);
 *  10 after board 3c752416 moved the Business Group labels onto tokens; 3 once Performance's company-level wording moved onto
 *  legalEntity tokens (what is left is statutory or quoted wording). */
const LIST_CEILING = 3;
/** The words a reader sees: tokens and ICU argument names (`{company}`, `{companies, plural, …}`) are not text. */
const shown = (text: string) => text.replace(/\[\[[^\]]*\]\]/g, '').replace(/\{\s*[A-Za-z_][\w]*/g, '{');
const allowed = new Set(read('test/organisation-names/leftover-allowlist.json') as string[]);
const found = new Set(['messages/en.json', 'messages/ai-centre/en.json'].flatMap(file =>
  leaves(read(file)).filter(([, text]) => OLD.test(shown(text))).map(([key]) => `${file}:${key}`)));

describe('organisation names: no new old-name labels', () => {
  it('names organisation levels with tokens in every new English string', () => {
    const fresh = [...found].filter(key => !allowed.has(key));
    expect(fresh, 'use [[legalEntity.one]], [[businessGroup.one]], [[role.legalEntityCeo]]… (lib/organisation-names.ts) instead of the word').toEqual([]);
  });
  it('drops strings from the list once they use tokens, so the list only shrinks', () => {
    expect([...allowed].filter(key => !found.has(key)), 'remove these from test/organisation-names/leftover-allowlist.json').toEqual([]);
    expect(allowed.size).toBeLessThanOrEqual(LIST_CEILING);
  });
});
