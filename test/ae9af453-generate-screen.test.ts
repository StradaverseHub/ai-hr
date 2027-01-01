/**
 * ae9af453: THE WORDS OF THE GENERATE ENTITLEMENT SCREEN (messages/<locale>.json, admin.leaveGenerate), in the six languages.
 *
 * Every word is there, translated, with the same places to fill in, and fills them in for none, one and many. A missing word
 * shows as its key, and a wrong place to fill in as the raw message; neither is seen by a test that reads English only.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { locales } from '../i18n/config';
import { fillOrganisationCatalog, ORGANISATION_NAME_DEFAULTS } from '../lib/organisation-names';

type Words = { [key: string]: string | Words };
const read = (locale: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../messages/${locale}.json`, import.meta.url)), 'utf8')).admin as Record<string, Words>;
const flat = (words: Words, at = ''): Record<string, string> =>
  Object.assign({}, ...Object.entries(words).map(([key, value]) => (typeof value === 'string' ? { [at + key]: value } : flat(value, `${at}${key}.`))));
/** The names in braces: `{count}`, `{count, plural, …}`. */
const places = (message: string) => [...new Set([...message.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((m) => m[1]))].sort();

const english = flat(read('en').leaveGenerate);
const VALUES = {
  year: 2026, name: 'Fictional Aina', given: 3, already: 2,
  // 790f6fbc: the month field.
  month: 'September', from: 'November', to: 'December', left: 2, type: 'Annual Leave', types: 'Annual Leave',
  // a90db304 and fed8129b: the records, and why each employee gets what they get.
  reference: 'ab12cd34', reason: 'no table', date: '01-Mar-2026', fields: 'Job Grade',
  // 470dbc9d: who is selected, the choices in Process, and a table that gave nothing.
  latest: 'today', label: 'Department', values: 'Finance', table: 'Annual Leave: Office', years: 0, start: 1,
};
/** Says "no" for none, without the figure. */
const NONE_IN_WORDS = new Set(['types.chosen']);
/** `count` is how many fields were corrected: it chooses the grammar, and is not said. */
const COUNT_NOT_SAID = 'why.corrected';
/** The same word in both languages, or no word at all. */
const SAME_AS_ENGLISH: Record<string, string[]> = {
  ms: ['confirm.filter', 'failed.reasonCount', 'people.ofType', 'records.manual', 'records.status'], ta: ['confirm.filter', 'failed.reasonCount', 'people.ofType'],
  th: ['failed.reasonCount', 'people.ofType'], vi: ['confirm.filter', 'failed.reasonCount', 'people.ofType'],
};

describe.each([...locales])('the words of the screen in %s', (locale) => {
  const admin = read(locale);
  const words = flat(admin.leaveGenerate);

  it('are all there, none of them empty, with the same places to fill in as in English', () => {
    expect(Object.keys(english).length).toBeGreaterThan(40);
    expect(Object.keys(words).sort()).toEqual(Object.keys(english).sort());
    expect(Object.entries(words).filter(([, message]) => !message.trim())).toEqual([]);
    expect(Object.fromEntries(Object.entries(words).map(([key, message]) => [key, places(message)])))
      .toEqual(Object.fromEntries(Object.entries(english).map(([key, message]) => [key, places(message)])));
  });

  it('read as words for none, one and many', () => {
    const problems: string[] = [];
    const messages = fillOrganisationCatalog({ screen: admin.leaveGenerate }, ORGANISATION_NAME_DEFAULTS[locale]);
    const t = createTranslator({ locale, messages, namespace: 'screen', onError: (e) => problems.push(e.message) });
    for (const key of Object.keys(words)) {
      for (const count of [0, 1, 2]) {
        const said = t.markup(key as never, { ...VALUES, count, days: String(count), link: (chunks: string) => chunks, big: (chunks: string) => chunks } as never) as string;
        expect(said, key).not.toMatch(/[{}#<>]|\[\[|leaveGenerate|screen\./);
        if (places(words[key]).includes('count') && key !== COUNT_NOT_SAID && !(NONE_IN_WORDS.has(key) && count === 0)) expect(said, key).toContain(String(count));
      }
    }
    expect(problems).toEqual([]);
  });

  it('name the button of the last step as the button does', () => {
    expect(words['confirm.intro']).toContain((admin.leave as Record<string, string>).generateButton);
  });
});

it.each(locales.filter((locale) => locale !== 'en'))('the words of the screen in %s are translated, not left in English', (locale) => {
  const words = flat(read(locale).leaveGenerate);
  expect(Object.keys(words).filter((key) => words[key] === english[key]).sort()).toEqual(SAME_AS_ENGLISH[locale] ?? []);
});
