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

type Words = { [key: string]: string | Words };
const read = (locale: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../messages/${locale}.json`, import.meta.url)), 'utf8')).admin as Record<string, Words>;
const flat = (words: Words, at = ''): Record<string, string> =>
  Object.assign({}, ...Object.entries(words).map(([key, value]) => (typeof value === 'string' ? { [at + key]: value } : flat(value, `${at}${key}.`))));
/** The names in braces: `{count}`, `{count, plural, …}`. */
const places = (message: string) => [...new Set([...message.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((m) => m[1]))].sort();

const english = flat(read('en').leaveGenerate);
const VALUES = {
  year: 2026, name: 'Fictional Aina', fresh: 3, already: 2,
  // 790f6fbc: the month field and the table of what a run gives.
  month: 'September', from: 'November', to: 'December', left: 2, type: 'Annual Leave', types: 'Annual Leave', annual: '16.00', months: 9, result: '12.00',
  // a90db304: what HR quotes when a run stopped with an error (generationRunReference).
  reference: '7F4A1C2E',
  // a90db304: the words that are a link on the screen, here read as words.
  link: (words: string) => `${words}`,
};
/** The only words that are the same in another language: "Manual" and "Status" are the product's Malay words on its other screens too. */
const SAME_WORD: Readonly<Record<string, readonly string[]>> = { ms: ['records.manual', 'records.status'] };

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
    const t = createTranslator({ locale, messages: { screen: admin.leaveGenerate }, namespace: 'screen', onError: (e) => problems.push(e.message) });
    for (const key of Object.keys(words)) {
      for (const count of [0, 1, 2]) {
        const said = t.markup(key as never, { ...VALUES, count } as never) as string;
        expect(said, key).not.toMatch(/[{}#<>]|\[\[|leaveGenerate|screen\./);
        if (places(words[key]).includes('count') && !(key === 'types.chosen' && count === 0)) expect(said, key).toContain(String(count));
      }
    }
    expect(problems).toEqual([]);
  });

  it('name the button of step 4 as the button does', () => {
    expect(words['confirm.intro']).toContain((admin.leave as Record<string, string>).generateButton);
  });
});

it.each(locales.filter((locale) => locale !== 'en'))('the words of the screen in %s are translated, not left in English', (locale) => {
  const words = flat(read(locale).leaveGenerate);
  expect(Object.keys(words).filter((key) => words[key] === english[key]).sort()).toEqual(SAME_WORD[locale] ?? []);
});
