/**
 * 29246f3d revision 3 (stage 1): lengths of time are in hours on every Replacement Credit screen and in whole minutes everywhere
 * else, and "lapse" reads "Forfeited". The rules alone and the words; what the page sends is driven in
 * test/replacement-credit-configuration-cc6006e7.dom.test.tsx, what is saved in test/replacement-credit-no-carry-forward-29246f3d.test.ts.
 */
import { readFileSync } from 'node:fs';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { extendedHoursCreditDays, leaveCreditWindowCredit } from '../lib/extended-hours';
import {
  REPLACEMENT_CREDIT_HOURS,
  checkReplacementCreditSettings,
  countReplacementCreditChanges,
  hoursText,
  hoursValues,
  minutesFromHours,
  readReplacementCreditDraft,
  replacementCreditDraft,
  sameReplacementCreditValue,
  type ReplacementCreditSettings,
} from '../lib/replacement-credit-settings';

const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
type Tree = { [key: string]: string | Tree };
const messagesOf = (locale: string) => JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8')) as Tree;
const at = (tree: Tree, path: string) => path.split('.').reduce<string | Tree | undefined>((node, key) => (typeof node === 'object' ? node[key] : undefined), tree);

const DAY = Array.from({ length: 1441 }, (_, minutes) => minutes);
const STORED: ReplacementCreditSettings = {
  accrualBasis: 'hours_worked', extendedHoursEnabled: true, extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0,
  allowFirstScheduleEligible: false, expiryBasis: 'approval_date', expiryUnit: 'days', expiryDays: 90, expiryMonths: 3, expiryFixedDay: null, expiryFixedMonth: null,
  onExpiry: 'convert_to_pay', employeeRequestEnabled: true,
};

describe('hours and back', () => {
  it('every whole minute of a day, 0 to 1,440, comes back from the hours it is written in', () => {
    expect(DAY).toHaveLength(1441);
    expect(DAY.filter((minutes) => minutesFromHours(hoursText(minutes)) !== minutes)).toEqual([]);
    expect(new Set(DAY.map(hoursText)).size, 'no two of them are written the same').toBe(1441);
    expect(DAY.filter((minutes) => !/^\d{1,2}(\.\d{1,2})?$/.test(hoursText(minutes)))).toEqual([]);
  });

  it.each([[240, '4'], [450, '7.5'], [15, '0.25'], [1440, '24'], [0, '0'], [239, '3.98'], [1, '0.02'], [10, '0.17'], [20, '0.33'], [1439, '23.98']])('%i minutes is written %s', (minutes, written) => {
    expect(hoursText(minutes)).toBe(written);
    expect(hoursValues(minutes)).toEqual({ hours: written, count: Number(written) });
  });

  it.each([['4', 240], ['4.0', 240], ['4.00', 240], ['04', 240], [' 4 ', 240], ['7.5', 450], ['0.25', 15], ['24', 1440], ['24.01', 1441], ['0', 0], ['3.98', 239], ['0.01', 1]])('"%s" is %i minutes', (typed, minutes) => {
    expect(minutesFromHours(typed)).toBe(minutes);
  });

  it.each(['4,5', '1.234', '', ' ', '.5', '4.', '-1', '1e2', '4h', '4 5', 'four', 'NaN'])('"%s" is not hours with at most two decimals', (typed) => {
    expect(minutesFromHours(typed)).toBeNull();
  });
});

describe('what the form reads out of its boxes', () => {
  const boxes = (over: Partial<Record<(typeof REPLACEMENT_CREDIT_HOURS)[number], string>>, stored = STORED) => readReplacementCreditDraft({ ...replacementCreditDraft(stored), ...over }, stored);

  it('a form nobody touched sends the stored minutes, for every stored value a company can have', () => {
    for (const minutes of DAY) {
      const stored = { ...STORED, extendedHalfDayMinutes: Math.min(Math.max(minutes, 1), 1439), extendedFullDayMinutes: 1440, extendedBreakMinutes: minutes, extendedGraceMinutes: 1440 - minutes };
      const draft = replacementCreditDraft(stored);
      expect(countReplacementCreditChanges(draft, replacementCreditDraft(stored))).toBe(0);
      expect(readReplacementCreditDraft(draft, stored), String(minutes)).toEqual({ ok: true, settings: stored });
    }
  });

  it('only a box HR changed is worked out from its text; the stored minutes stand in the others', () => {
    // A value the hours cannot hold exactly is impossible today. If one ever were stored, a save elsewhere still sends it back.
    const stored = { ...STORED, extendedBreakMinutes: 7.5 as number };
    expect(readReplacementCreditDraft({ ...replacementCreditDraft(stored), extendedBreakMinutes: '0.25' }, stored)).toEqual({ ok: true, settings: { ...stored, extendedBreakMinutes: 15 } });
    expect(boxes({ extendedHalfDayMinutes: '3.5', extendedFullDayMinutes: '7.25' })).toEqual({ ok: true, settings: { ...STORED, extendedHalfDayMinutes: 210, extendedFullDayMinutes: 435 } });
  });

  it.each([
    ['24.01', 'range'], ['24.5', 'range'], ['99', 'range'], ['0', 'range'], ['0.01', 'range'], ['4,5', 'hours'], ['1.234', 'hours'], ['', 'hours'],
  ] as const)('"%s" for a full day is one problem, at that box: %s', (typed, code) => {
    expect(boxes({ extendedFullDayMinutes: typed })).toEqual({ ok: false, problems: [{ field: 'extendedFullDayMinutes', code }] });
  });

  it('a full day must need more than half a day, and "4.0" is no change from "4"', () => {
    expect(boxes({ extendedFullDayMinutes: '4' })).toEqual({ ok: false, problems: [{ field: 'extendedFullDayMinutes', code: 'order' }] });
    expect([sameReplacementCreditValue('extendedHalfDayMinutes', '4', '4.0'), sameReplacementCreditValue('extendedHalfDayMinutes', '4', '4.02'), sameReplacementCreditValue('extendedHalfDayMinutes', '', 'x')]).toEqual([true, false, false]);
  });
});

describe('what the service accepts', () => {
  it('whole minutes as numbers only: hours sent as text are refused, never read as minutes', () => {
    expect(checkReplacementCreditSettings(STORED)).toEqual({ ok: true, settings: STORED });
    for (const sent of ['240', '4', 7.5, null, undefined, NaN, -1, 1441, [240]])
      expect(checkReplacementCreditSettings({ ...STORED, extendedBreakMinutes: sent }), String(sent)).toEqual({ ok: false, problems: [{ field: 'extendedBreakMinutes', code: 'range' }] });
  });

  it('a carry forward sent by a page opened before this release is left out, not saved', () => {
    expect(checkReplacementCreditSettings({ ...STORED, carryForwardAtYearEnd: true })).toEqual({ ok: true, settings: STORED });
  });
});

describe('the credit is the same as before', () => {
  const read = readReplacementCreditDraft({ ...replacementCreditDraft({ ...STORED, extendedHalfDayMinutes: 1, extendedFullDayMinutes: 2 }), extendedHalfDayMinutes: '4', extendedFullDayMinutes: '8' }, STORED);
  const typed = read.ok ? read.settings : null;

  it.each([['3:59', 239, 0], ['4:00', 240, 0.5], ['7:59', 479, 0.5], ['8:00', 480, 1]])('%s worked past the shift gives %3$s day', (_label, minutes, days) => {
    expect(typed).not.toBeNull();
    expect(extendedHoursCreditDays(minutes, STORED)).toEqual({ countedMinutes: minutes, days });
    expect(extendedHoursCreditDays(minutes, typed!)).toEqual({ countedMinutes: minutes, days });
    const end = 9 * 60 + minutes;
    const claimEnd = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
    expect(leaveCreditWindowCredit({ ordinaryWorkingDay: false, claimStart: '09:00', claimEnd, shiftEnd: null, actualClockOut: null, tiers: typed! })).toMatchObject({ countedMinutes: minutes, days });
  });

  it('on every minute of a day, for a rule of 3:59 and 7:59 too, which hours write as 3.98 and 7.98', () => {
    const odd = { ...STORED, extendedHalfDayMinutes: 239, extendedFullDayMinutes: 479, extendedBreakMinutes: 7, extendedGraceMinutes: 1 };
    const again = readReplacementCreditDraft({ ...replacementCreditDraft(STORED), extendedHalfDayMinutes: '3.98', extendedFullDayMinutes: '7.98', extendedBreakMinutes: '0.12', extendedGraceMinutes: '0.02' }, STORED);
    expect(again).toEqual({ ok: true, settings: odd });
  });
});

describe('the words, in six languages', () => {
  /** Where this subject is written on the web: Replacement Credit Configuration, Add and the list with its two runs, the
   *  request, its approval and history, and the assistant's request panel. */
  const PLACES = ['admin.replacementCreditConfig', 'admin.replacementLeave', 'admin.toilPolicy', 'admin.leaveCredit', 'replacementRequest', 'leaveCreditHistory', 'assistant.workspace.toilActions', 'approvals.creditEligibleMinutes'];
  const MINUTES = { en: /minute/i, ms: /mini?t\b|minute/i, zh: /分[钟鐘]|minute/i, ta: /நிமிட|minute/i, th: /นาที|minute/i, vi: /phút|minute/i } as const;
  const words = (node: string | Tree, path: string): [string, string][] => (typeof node === 'string' ? [[path, node]] : Object.entries(node).flatMap(([key, value]) => words(value, `${path}.${key}`)));

  it.each(LOCALES)('%s: nothing says lapse or minutes, except what a part of an hour means', (locale) => {
    const messages = messagesOf(locale);
    const all = PLACES.flatMap((place) => {
      const found = words(at(messages, place) ?? {}, place);
      expect(found.length, place).toBeGreaterThan(0);
      return found;
    }).filter(([, text]) => !text.startsWith('[retired'));
    /** What a person reads: the name of a value inside braces is not on the screen. */
    const shown = (text: string) => text.replace(/\{\w+\}/g, '');
    expect(all.length).toBeGreaterThan(300);
    expect(all.filter(([, text]) => /\blaps/i.test(shown(text)))).toEqual([]);
    expect(all.filter(([, text]) => MINUTES[locale].test(text)).map(([path]) => path)).toEqual(['admin.replacementCreditConfig.hoursInMinutes']);
    // A sentence about a length of time is given it as written, "4 hours", never a bare number of minutes.
    expect(all.filter(([path, text]) => /\{minutes\b/.test(text) && !path.endsWith('.hoursInMinutes'))).toEqual([]);
  });

  it.each(LOCALES)('%s: a length of time and its part of an hour read as a sentence', (locale) => {
    const messages = messagesOf(locale) as never;
    const onError = (e: Error) => { throw e; };
    const hours = createTranslator({ locale, messages, namespace: 'replacementRequest' as never, onError }) as unknown as (key: string, values: object) => string;
    const config = createTranslator({ locale, messages, namespace: 'admin.replacementCreditConfig' as never, onError }) as unknown as (key: string, values?: object) => string;
    const written = [1, 15, 60, 240, 450, 1440].map((m) => hours('hours', hoursValues(m)));
    for (const [i, text] of ['0.02', '0.25', '1', '4', '7.5', '24'].entries()) expect(written[i]).toContain(text);
    expect(config('hoursInMinutes', { duration: written[1], minutes: 15 })).toMatch(/0\.25.*15/);
    if (locale === 'en') {
      expect(written).toEqual(['0.02 hours', '0.25 hours', '1 hour', '4 hours', '7.5 hours', '24 hours']);
      expect(config('hoursInMinutes', { duration: written[1], minutes: 15 })).toBe('0.25 hours is 15 minutes');
      expect(config('hoursInMinutes', { duration: written[0], minutes: 1 })).toBe('0.02 hours is 1 minute');
      expect(at(messagesOf('en'), 'admin.replacementLeave.expiryLapse')).toBe('Forfeited');
      expect(at(messagesOf('en'), 'admin.replacementLeave.expiryConvertToPay')).toBe('Convert to pay');
    }
  });

  it('"lapsed" stays where it means something else: an offer, a session, an access review', () => {
    const en = messagesOf('en');
    for (const path of ['assistant.workspace.jobs.state_lapsed', 'rewardsAccessControl.statuses.lapsed', 'resignationJourney.letterState.lapsed'])
      expect(at(en, path), path).toMatch(/lapsed/i);
  });

  it('the phone says hours too, in every language', () => {
    const app = (file: string) => readFileSync(new URL(`../mobile/lib/${file}`, import.meta.url), 'utf8');
    const languages = [app('i18n.ts'), ...['ta', 'th', 'vi', 'zh'].map((l) => app(`locales/${l}.ts`))];
    for (const source of languages) for (const key of ['attRlOneHour', 'attRlHours']) expect(source).toContain(`${key}:`);
    expect(app('i18n.ts').match(/attRlHours:/g)).toHaveLength(2);
    expect(app('attendance-requests.tsx')).not.toContain('fmtMinutes(');
    const lines = languages.flatMap((source) => source.split('\n').filter((line) => /^\s*attRl/.test(line)));
    expect(lines.length).toBeGreaterThan(50);
    expect(lines.filter((line) => /laps|minute|minit|分钟|நிமிட|นาที|phút/i.test(line))).toEqual([]);
  });
});
