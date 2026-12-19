/**
 * Board 0c726f32 — the Malaysia 2027 public holiday data (localization/my/holidays.ts), transcribed twice from
 * "Jadual Hari Kelepasan Am Persekutuan dan Negeri 2027" (sha256 4b13d6b9…f96f9). No database.
 *
 * Pins the shape the two-person check agreed on, so an accidental edit fails here rather than on a customer's calendar:
 *  - 12 national rows and 108 state rows; every state row names one of MY_STATES, every national row names none;
 *  - no (date, state) pair repeats, no national date repeats, and no state row repeats a national row of the same date
 *    and name (a date may still carry a national holiday and a different state holiday: 17 May 2027);
 *  - every row is a 2027 date, has an English name and a Malay name, and `verify` is either absent or true;
 *  - the pack offers 2026 and 2027 through its registry entry (holidayCalendars), and the load maps a row the same way
 *    provisioning does (Malay name as Description, "subject to change" as Tentative).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MY_HOLIDAYS_2027, MY_STATE_HOLIDAYS_2027, MY_STATES, MY_HOLIDAY_CALENDARS } from '../localization/my/holidays';
import { myPack } from '../localization/my';
import { packHolidayValues } from '../core/holiday-pack-rows';
import { seedHolidayYears } from '../localization/my/provision';

const ISO_2027 = /^2027-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

describe('0c726f32: Malaysia 2027 public holidays (HKA 2027)', () => {
  it('has 12 national and 108 state rows', () => {
    expect(MY_HOLIDAYS_2027).toHaveLength(12);
    expect(MY_STATE_HOLIDAYS_2027).toHaveLength(108);
  });

  it('names a known state on every state row and none on a national row', () => {
    const states = new Set<string>(MY_STATES);
    for (const h of MY_STATE_HOLIDAYS_2027) expect(states.has(h.state ?? ''), `${h.date} ${h.name} ${h.state}`).toBe(true);
    for (const h of MY_HOLIDAYS_2027) expect(h.state, `${h.date} ${h.name}`).toBeUndefined();
    // Every one of the 16 jurisdictions keeps at least one state-listed line.
    expect(new Set(MY_STATE_HOLIDAYS_2027.map((h) => h.state)).size).toBe(MY_STATES.length);
  });

  it('repeats no (date, state) pair, no national date, and no national row as a state row', () => {
    const pairs = MY_STATE_HOLIDAYS_2027.map((h) => `${h.date}|${h.state}`);
    expect(new Set(pairs).size).toBe(pairs.length);
    const nationalDates = MY_HOLIDAYS_2027.map((h) => h.date);
    expect(new Set(nationalDates).size).toBe(nationalDates.length);
    const national = new Set(MY_HOLIDAYS_2027.map((h) => `${h.date}|${h.name}`));
    expect(MY_STATE_HOLIDAYS_2027.filter((h) => national.has(`${h.date}|${h.name}`))).toEqual([]);
  });

  it('keeps a national holiday and a different state holiday on the same date apart (17 May 2027)', () => {
    const national = MY_HOLIDAYS_2027.filter((h) => h.date === '2027-05-17');
    const perlis = MY_STATE_HOLIDAYS_2027.filter((h) => h.date === '2027-05-17' && h.state === 'Perlis');
    expect(national).toHaveLength(1);
    expect(perlis).toHaveLength(1);
    expect(perlis[0].name).not.toBe(national[0].name);
  });

  it('gives every row a 2027 date, an English name and a Malay name; verify is absent or true', () => {
    for (const h of [...MY_HOLIDAYS_2027, ...MY_STATE_HOLIDAYS_2027]) {
      expect(h.date, h.name).toMatch(ISO_2027);
      expect(h.name.trim().length, h.date).toBeGreaterThan(0);
      expect((h.nameMs ?? '').trim().length, `${h.date} ${h.name}`).toBeGreaterThan(0);
      expect(h.verify === undefined || h.verify === true, `${h.date} ${h.name}`).toBe(true);
    }
    // The document asterisks some lines "Tertakluk kepada perubahan": at least one national row carries it.
    expect(MY_HOLIDAYS_2027.some((h) => h.verify === true)).toBe(true);
  });

  it('cites the published document and keeps the page and line of every row', () => {
    const source = readFileSync(new URL('../localization/my/holidays.ts', import.meta.url), 'utf8');
    expect(source).toContain('Jadual Hari Kelepasan Am Persekutuan dan Negeri 2027');
    expect(source).toContain('https://www.kabinet.gov.my/storage/2026/08/HKA_2027.pdf');
    expect(source).toContain('4b13d6b956ebba64e8ca80209f838439b2956a193fa37957e6446531752f96f9');
    const block = source.slice(source.indexOf('export const MY_HOLIDAYS_2027'), source.indexOf('export const MY_HOLIDAY_CALENDARS'));
    expect(block.length).toBeGreaterThan(0);
    expect((block.match(/\/\/ HKA 2027 p\.\d+ line \d+/g) ?? []).length).toBe(12 + 108);
  });

  it('offers 2026 and 2027 through the pack registry entry', () => {
    expect(Object.keys(MY_HOLIDAY_CALENDARS).map(Number).sort()).toEqual([2026, 2027]);
    expect(myPack.holidayCalendars?.[2027]?.national).toBe(MY_HOLIDAYS_2027);
    expect(myPack.holidayCalendars?.[2027]?.state).toBe(MY_STATE_HOLIDAYS_2027);
  });

  it('maps a row as provisioning and the load both save it: Malay name as Description, subject to change as Tentative', () => {
    const tentative = MY_HOLIDAYS_2027.find((h) => h.verify === true)!;
    expect(packHolidayValues(tentative)).toEqual({ country: 'MY', state: null, holidayDate: tentative.date, name: tentative.name,
      description: tentative.nameMs, tentative: true });
    const state = MY_STATE_HOLIDAYS_2027.find((h) => !h.verify)!;
    expect(packHolidayValues(state)).toMatchObject({ state: state.state, tentative: false, description: state.nameMs });
  });

  it('seeds the current HR year and the next', () => {
    expect(seedHolidayYears('2026-12-19')).toEqual([2026, 2027]);
    expect(seedHolidayYears('2027-01-01')).toEqual([2027, 2028]);
  });
});
