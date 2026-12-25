/** Board aa66fa72 — Payroll > Management Transaction Submission reads in the six languages of the product. Until this board item
 * most of its texts were English in the other five. For every text of the module, of its two menu entries and of the notices its
 * background jobs send: the same keys, the same values to fill in, and nothing left in English. What this cannot say is whether
 * the wording is good: a native speaker has not read it. */
import { describe, expect, it } from 'vitest';
import { createTranslator } from 'next-intl';
import { locales, type Locale } from '../i18n/config';
import { messagesForLocale } from '../i18n/catalogs';
import { readRawCatalogText } from './stubs/filled-catalog-reads';

type Dict = { [key: string]: Dict | string };
const leaves = (node: Dict, prefix = ''): [string, string][] => Object.entries(node).flatMap(([k, v]): [string, string][] => (typeof v === 'string' ? [[prefix + k, v]] : leaves(v, `${prefix}${k}.`)));
/** The texts of the module as they are written: the words an organisation chooses are still tokens, such as [[legalEntity.one]]. */
function texts(locale: Locale): Map<string, string> {
  const all = JSON.parse(readRawCatalogText(new URL(`../messages/${locale}.json`, import.meta.url))) as { nav: Dict; payroll: Dict; bulkJobs: { notification: Dict } };
  return new Map([...leaves(all.payroll.transactionSubmission as Dict, 'payroll.transactionSubmission.'),
    ...(['myPayrollTransactionSubmission', 'payrollTransactionSubmission'] as const).map((k): [string, string] => [`nav.${k}`, all.nav[k] as string]),
    ...['Transfer', 'Import', 'Check'].flatMap((k) => leaves(all.bulkJobs.notification[`payrollTxnSubmission${k}`] as Dict, `bulkJobs.notification.payrollTxnSubmission${k}.`))]);
}
const found = (text: string, what: RegExp) => [...text.matchAll(what)].map((m) => m.slice(1).filter(Boolean).join(' ')).sort();
/** What a text is filled with: the values and how each is used, the tags around a link, and the organisation's own words. */
const filledWith = (text: string) => ({ values: [...new Set(found(text, /\{([A-Za-z]+)(?:\}|, (plural),)/g))].sort(), tags: found(text, /<(\/?\w+)>/g), names: found(text, /\[\[([\w.]+)\]\]/g) });
/** The words of a text alone. */
const words = (text: string) => text.replace(/\[\[[\w.]+\]\]|<\/?\w+>|\{[A-Za-z]+, plural,|\b(?:one|other) \{|\{[A-Za-z]+\}|#/g, ' ');

const english = texts('en');
const others = locales.filter((l) => l !== 'en');
/** Written the same in every language, or, as Status in Malay, a word that language shares with English. */
const SAME = ['payroll.transactionSubmission.company', 'payroll.transactionSubmission.ownDescription', 'payroll.transactionSubmission.settings.companies'];
const SHARED: Partial<Record<Locale, string[]>> = { ms: ['payroll.transactionSubmission.statusLabel'] };
/** Latin letters that belong in a Chinese, Tamil or Thai text: names of programs and files, HR, and the parts A to E of a form. */
const LATIN = new Set(['Excel', 'Word', 'PDF', 'CSV', 'PNG', 'JPG', 'MB', 'HR', 'A', 'B', 'C', 'D', 'E']);
/** Words Malay and Vietnamese do not have, so that one of them in a text says part of it was left in English. */
const ENGLISH = /\b(the|this|these|that|of|to|for|and|or|not|is|are|was|were|be|been|can|you|your|with|from|by|on|at|it|its|no|row|rows|employees?|submissions?|submit|submitted|transactions?|payroll|month|cycle|company|choose|enter|check|return|returned|rejected|confirmed|transferred|draft|amount|quantity|reason|configuration|save|saved|add|added|remove|removed|file|files|day|days)\b/i;

describe('the texts of Management Transaction Submission', () => {
  it('are found', () => {
    expect(locales).toHaveLength(6);
    expect(english.size).toBeGreaterThan(420);
    expect(filledWith(english.get('payroll.transactionSubmission.draftOpen')!)).toEqual({ values: ['reference'], tags: ['/link', 'link'], names: [] });
    expect(filledWith(english.get('payroll.transactionSubmission.submissionTotal')!).values).toEqual(['employees plural', 'rows plural', 'total']);
  });

  it.each(others)('%s: the same keys, filled with the same values', (locale) => {
    const own = texts(locale);
    expect([...own.keys()].sort()).toEqual([...english.keys()].sort());
    expect(Object.fromEntries([...own].map(([k, v]) => [k, filledWith(v)]))).toEqual(Object.fromEntries([...english].map(([k, v]) => [k, filledWith(v)])));
  });

  it.each(others)('%s: nothing is left in English', (locale) => {
    const own = texts(locale), allowed = [...SAME, ...SHARED[locale] ?? []];
    expect([...own].filter(([k, v]) => v === english.get(k)).map(([k]) => k).sort()).toEqual([...allowed].sort());
    const left = [...own].filter(([k]) => !allowed.includes(k)).flatMap(([k, v]) => {
      const text = words(v), bad = ['zh', 'ta', 'th'].includes(locale) ? (text.match(/[A-Za-z]+/g) ?? []).filter((w) => !LATIN.has(w)) : text.match(ENGLISH) ? [text.match(ENGLISH)![0]] : [];
      return bad.length ? [`${k}: ${bad.join(', ')}`] : [];
    });
    expect(left).toEqual([]);
  });

  it.each(locales)('%s: every one can be shown, for one and for several', async (locale) => {
    const failed: string[] = [], messages = await messagesForLocale(locale);
    const t = createTranslator({ locale, messages: messages as never, onError: (e) => { failed.push(e.message); } }) as unknown as { markup: (key: string, values: Record<string, unknown>) => string };
    for (const [key, text] of english) {
      const { values } = filledWith(text), counted = values.filter((v) => v.endsWith(' plural')).map((v) => v.split(' ')[0]);
      for (const n of [1, 3]) {
        const shown = t.markup(key, { ...Object.fromEntries(values.map((v) => [v.split(' ')[0], 'X'])), ...Object.fromEntries(counted.map((v) => [v, n])), link: (chunks: string) => chunks });
        if (!shown || /[{}#]|\[\[|\]\]/.test(shown) || shown === key) failed.push(`${key}: ${shown}`);
      }
    }
    expect(failed).toEqual([]);
  });

  it.each(locales)('%s: the menu and the page have the same name, and it is not the name of the HR page', (locale) => {
    const own = texts(locale);
    expect(own.get('nav.myPayrollTransactionSubmission')).toBe(own.get('payroll.transactionSubmission.myTitle'));
    expect(own.get('nav.myPayrollTransactionSubmission')).not.toBe(own.get('nav.payrollTransactionSubmission'));
    // Each status has a name of its own.
    const statuses = [...own].filter(([k]) => k.startsWith('payroll.transactionSubmission.status.')).map(([, v]) => v);
    expect(statuses).toHaveLength(11);
    expect(new Set(statuses).size).toBe(11);
  });
});
