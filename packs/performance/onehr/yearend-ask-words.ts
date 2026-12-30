/** Ask OneHR's words for Year-End, read from the six language files. */
import { createTranslator } from 'next-intl';
import en from '../../../i18n/filled/en';
import ms from '../../../i18n/filled/ms';
import zh from '../../../i18n/filled/zh';
import vi from '../../../i18n/filled/vi';
import ta from '../../../i18n/filled/ta';
import th from '../../../i18n/filled/th';

const DICTIONARIES = { en, ms, zh, vi, ta, th };
export type AskWords = (key: string, values?: Record<string, string | number>) => string;

// Typed loosely: inferring every key of the whole dictionary is too deep for the compiler.
export const translator = createTranslator as unknown as (options: { locale: string; messages: unknown; namespace: string }) => AskWords;

export function askWords(locale?: string): AskWords {
  const known = locale && locale in DICTIONARIES ? (locale as keyof typeof DICTIONARIES) : 'en';
  return translator({ locale: known, messages: DICTIONARIES[known], namespace: 'onehr.yearendAsk' });
}

/** A suggested question as tapped, in any language, back to the English the fixed patterns read. Else the text as it is. */
export function askInEnglish(text: string): string {
  for (const d of Object.values(DICTIONARIES)) {
    const key = (Object.keys(d.onehr.yearendAsk.suggest) as (keyof typeof en.onehr.yearendAsk.suggest)[]).find((k) => d.onehr.yearendAsk.suggest[k] === text);
    if (key) return en.onehr.yearendAsk.suggest[key];
  }
  return text;
}
