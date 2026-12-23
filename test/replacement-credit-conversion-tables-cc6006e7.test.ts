/**
 * cc6006e7 stage 2 (plan points 8 and 9) — the one conversion, by itself: that a company's first version gives an employee's request
 * and HR's Add exactly what the half-day and full-day minutes gave, which version a date reads, what a table may hold, and how the
 * page reads what HR typed.
 */
import { describe, expect, it } from 'vitest';
import { leaveCreditWindowCredit } from '../lib/extended-hours';
import {
  CONVERSION_DAY_TYPES,
  checkedConversionTables,
  conversionStepProblems,
  conversionVersionOn,
  earnsFromMinutes,
  firstConversionTables,
  replacementCreditFor,
  sameConversionTables,
  twoStepMinutes,
  withoutDeductions,
  type ConversionDayType,
  type ConversionTables,
  type ConversionVersion,
} from '../lib/replacement-credit-conversion';
import {
  conversionDraft,
  copiedRows,
  countConversionChanges,
  earliestConversionStart,
  effectiveStartsOn,
  readConversionDraft,
  readConversionRows,
  rebaseConversionDraft,
  savedConversionDraft,
  withRowAdded,
  type ConversionRowDraft,
} from '../lib/replacement-credit-conversion-draft';
import { twoStepRules } from './helpers/credit-rules';

const DATE = '2026-10-10';
const clock = (minutes: number) => `${String(Math.floor((minutes % 1440) / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * THE RULE THAT WAS REPLACED, written out as it stood in lib/extended-hours.ts `extendedHoursCreditDays` before stage 2 and never to
 * be edited: it is the record of what a request and HR's Add gave.
 */
function beforeTheTables(minutes: number, p: { half: number; full: number; breakMinutes: number; grace: number }) {
  const countedMinutes = Math.max(0, Math.round(minutes) - p.breakMinutes - p.grace);
  const days = countedMinutes >= p.full ? 1 : countedMinutes >= p.half ? 0.5 : 0;
  return { countedMinutes, days };
}

describe('the first version gives what the half-day and full-day minutes gave', () => {
  const POLICIES = [
    { name: 'no break or grace', half: 240, full: 480, breakMinutes: 0, grace: 0 },
    { name: 'break and grace', half: 240, full: 480, breakMinutes: 30, grace: 15 },
    { name: 'the company’s own hours', half: 180, full: 420, breakMinutes: 60, grace: 0 },
    { name: 'the shortest and the longest', half: 1, full: 1440, breakMinutes: 0, grace: 5 },
  ];
  // Written out rather than computed, so the frozen rule above cannot be wrong in the same way.
  it.each([
    [0, 0, 0],
    [239, 0, 0],
    [240, 0.5, 0],
    [285, 0.5, 0.5],
    [479, 0.5, 0.5],
    [480, 1, 0.5],
    [525, 1, 1],
    [720, 1, 1],
  ])('%i minutes earn %f of a day, and %f with 45 minutes off first', (minutes, plain, deducted) => {
    for (const dayType of CONVERSION_DAY_TYPES) {
      expect(replacementCreditFor({ minutes, workedDate: DATE, dayType }, twoStepRules()).days).toBe(plain);
      expect(replacementCreditFor({ minutes, workedDate: DATE, dayType }, twoStepRules(240, 480, 30, 15)).days).toBe(deducted);
    }
  });

  it.each(POLICIES)('$name: every length from nothing to three days, on every kind of day', (p) => {
    const rules = twoStepRules(p.half, p.full, p.breakMinutes, p.grace);
    let earned = 0;
    for (const dayType of CONVERSION_DAY_TYPES)
      for (let minutes = 0; minutes <= 4320; minutes++) {
        const now = replacementCreditFor({ minutes, workedDate: DATE, dayType }, rules);
        const before = beforeTheTables(minutes, p);
        if (now.days !== before.days || now.countedMinutes !== before.countedMinutes) expect({ dayType, minutes, ...now }).toMatchObject(before);
        if (now.days > 0) earned++;
      }
    expect(earned, 'the comparison met lengths that earn something').toBeGreaterThan(1000);
  });

  it.each(CONVERSION_DAY_TYPES)('a window on a %s, floored at the shift end on a working day only', (dayType) => {
    const from = 14 * 60;
    for (const minutes of [1, 239, 240, 285, 479, 480, 525, 720]) {
      // The claim starts an hour before the shift ends, which only a normal working day takes off.
      const window = { claimStart: clock(from - 60), claimEnd: clock(from + minutes), shiftEnd: '14:00', actualClockOut: '18:00' };
      const got = leaveCreditWindowCredit({ workedDate: DATE, dayType, ...window, tiers: twoStepRules(240, 480, 30, 15) });
      expect(got).toMatchObject(beforeTheTables(dayType === 'workday' ? minutes : minutes + 60, { half: 240, full: 480, breakMinutes: 30, grace: 15 }));
      expect(got.exceedsClockOut).toBe(dayType === 'workday' && minutes > 240);
    }
  });

  it('a company whose half day was not below its full day gets one row, as the old rule read it', () => {
    expect(firstConversionTables(480, 480).workday).toEqual([{ from: 480, days: 1 }]);
    for (const minutes of [0, 479, 480, 900])
      expect(replacementCreditFor({ minutes, workedDate: DATE, dayType: 'holiday' }, twoStepRules(480, 480)).days).toBe(beforeTheTables(minutes, { half: 480, full: 480, breakMinutes: 0, grace: 0 }).days);
  });
});

const tables = (over: Partial<ConversionTables>): ConversionTables => ({ ...firstConversionTables(), ...over });
const VERSIONS: ConversionVersion[] = [
  { id: 'third', startsOn: '2027-03-01', tables: tables({ rest_day: [] }) },
  { id: 'first', startsOn: null, tables: firstConversionTables() },
  { id: 'second', startsOn: '2027-01-01', tables: tables({ rest_day: [{ from: 120, days: 0.25 }, { from: 300, days: 0.75 }] }) },
];

describe('the worked date chooses the version', () => {
  it.each([
    ['1999-01-01', 'first'],
    ['2026-12-31', 'first'],
    ['2027-01-01', 'second'],
    ['2027-02-28', 'second'],
    ['2027-03-01', 'third'],
    ['2031-01-01', 'third'],
  ])('%s reads the %s version, whatever order they are given in', (workedDate, id) => {
    expect(conversionVersionOn(VERSIONS, workedDate).id).toBe(id);
    expect(conversionVersionOn([...VERSIONS].reverse(), workedDate).id).toBe(id);
  });

  it('says which version and row a credit came from, and names neither when nothing is earned', () => {
    const rules = { extendedBreakMinutes: 0, extendedGraceMinutes: 0, versions: VERSIONS };
    const on = (workedDate: string, minutes: number, dayType: ConversionDayType = 'rest_day') => replacementCreditFor({ minutes, workedDate, dayType }, rules);
    expect(on('2026-12-31', 300)).toEqual({ countedMinutes: 300, days: 0.5, versionId: 'first', fromMinutes: 240 });
    expect(on('2027-01-01', 300)).toEqual({ countedMinutes: 300, days: 0.75, versionId: 'second', fromMinutes: 300 });
    expect(on('2027-01-01', 299)).toEqual({ countedMinutes: 299, days: 0.25, versionId: 'second', fromMinutes: 120 });
    expect(on('2027-01-01', 119)).toEqual({ countedMinutes: 119, days: 0, versionId: null, fromMinutes: null });
    expect(on('2027-03-01', 1440), 'an empty table earns nothing at any length').toEqual({ countedMinutes: 1440, days: 0, versionId: null, fromMinutes: null });
    expect(on('2027-03-01', 480, 'holiday').days, 'and the other days keep their own').toBe(1);
    expect(earnsFromMinutes(rules, { workedDate: '2027-01-01', dayType: 'rest_day' })).toBe(120);
    expect(earnsFromMinutes(rules, { workedDate: '2027-03-01', dayType: 'rest_day' })).toBeNull();
  });

  it('a row of 0.00 day earns nothing and is not named as the row of a credit', () => {
    const rules = { extendedBreakMinutes: 0, extendedGraceMinutes: 0, versions: [{ id: 'v', startsOn: null, tables: tables({ workday: [{ from: 60, days: 0 }, { from: 240, days: 0.5 }] }) }] };
    expect(replacementCreditFor({ minutes: 100, workedDate: DATE, dayType: 'workday' }, rules)).toEqual({ countedMinutes: 100, days: 0, versionId: null, fromMinutes: null });
    expect(earnsFromMinutes(rules, { workedDate: DATE, dayType: 'workday' })).toBe(240);
  });

  it('refuses a company without a first version instead of guessing a credit', () => {
    expect(() => conversionVersionOn([VERSIONS[0]], '2026-01-01')).toThrow('first version');
    expect(() => conversionVersionOn([], '2026-01-01')).toThrow('first version');
  });

  it('takes nothing off minutes that already had break and grace taken off', () => {
    const rules = twoStepRules(240, 480, 30, 15);
    expect(replacementCreditFor({ minutes: 240, workedDate: DATE, dayType: 'workday' }, rules).days).toBe(0);
    expect(replacementCreditFor({ minutes: 240, workedDate: DATE, dayType: 'workday' }, withoutDeductions(rules)).days).toBe(0.5);
  });
});

describe('what a table may hold', () => {
  it.each([
    [[{ from: 0, days: 0.5 }], ['start']],
    [[{ from: 1441, days: 0.5 }], ['start']],
    [[{ from: 90.5, days: 0.5 }], ['start']],
    [[{ from: Number.NaN, days: 0.5 }], ['start']],
    [[{ from: 1, days: 0 }, { from: 1440, days: 1 }], [null, null]],
    [[{ from: 60, days: -0.01 }], ['credit']],
    [[{ from: 60, days: 1.01 }], ['credit']],
    [[{ from: 60, days: 0.125 }], ['credit']],
    [[{ from: 60, days: 0.29 }], [null]],
    [[{ from: 60, days: 0.5 }, { from: 60, days: 1 }], [null, 'repeated']],
    [[{ from: 120, days: 0.5 }, { from: 60, days: 1 }], [null, 'order']],
  ])('%j gives %j', (steps, problems) => {
    expect(conversionStepProblems(steps)).toEqual(problems);
  });

  it('copies good tables field by field and rounds a credit to two decimals', () => {
    const given = { ...firstConversionTables(), rest_day: [{ from: 60, days: 0.1 + 0.2, extra: 'x' }], another: 1 };
    const got = checkedConversionTables(given);
    expect(got).toEqual({ ...firstConversionTables(), rest_day: [{ from: 60, days: 0.3 }] });
    expect(Object.keys(got.rest_day[0])).toEqual(['from', 'days']);
  });

  it.each([
    ['nothing at all', undefined],
    ['a list', [1, 2]],
    ['a table missing', { workday: [], off_day: [], rest_day: [] }],
    ['a table that is not a list', { ...firstConversionTables(), holiday: 'x' }],
    ['a row that is nothing', { ...firstConversionTables(), holiday: [null] }],
    ['a start sent as text', { ...firstConversionTables(), holiday: [{ from: '240', days: 0.5 }] }],
    ['a credit sent as text', { ...firstConversionTables(), holiday: [{ from: 240, days: '0.5' }] }],
    ['25 rows', { ...firstConversionTables(), holiday: Array.from({ length: 25 }, (_, i) => ({ from: i + 1, days: 0.5 })) }],
    ['rows out of order', { ...firstConversionTables(), holiday: [{ from: 480, days: 1 }, { from: 240, days: 0.5 }] }],
  ])('refuses %s', (_name, given) => {
    expect(() => checkedConversionTables(given)).toThrow(/(Normal Working Day|Public Holiday): /);
  });

  it('knows two tables that say the same, and a company still on its two steps', () => {
    expect(sameConversionTables(firstConversionTables(), firstConversionTables())).toBe(true);
    expect(sameConversionTables(firstConversionTables(), tables({ off_day: [] }))).toBe(false);
    expect(twoStepMinutes(firstConversionTables(300, 450))).toEqual({ halfDayMinutes: 300, fullDayMinutes: 450 });
    expect(twoStepMinutes(tables({ holiday: [{ from: 240, days: 0.5 }, { from: 481, days: 1 }] }))).toBeNull();
    const three = [{ from: 120, days: 0.25 }, { from: 240, days: 0.5 }, { from: 480, days: 1 }];
    expect(twoStepMinutes({ workday: three, off_day: three, rest_day: three, holiday: three })).toBeNull();
    expect(twoStepMinutes(firstConversionTables(480, 480))).toBeNull();
  });
});

const row = (key: string, hours: string, minutes: string, days: string): ConversionRowDraft => ({ key, hours, minutes, days });

describe('the page’s own reading of what HR typed', () => {
  it('works out "up to" from the next start, so rows cannot overlap or leave a gap', () => {
    const { views, steps, firstStart } = readConversionRows([row('a', '8', '00', '1'), row('b', '2', '30', '.25'), row('c', '4', '', '0,5')]);
    expect(views.map((v) => [v.from, v.upTo, v.problem])).toEqual([[480, null, null], [150, 240, null], [240, 480, null]]);
    expect(firstStart).toBe(150);
    expect(steps, 'saved in order').toEqual([{ from: 150, days: 0.25 }, { from: 240, days: 0.5 }, { from: 480, days: 1 }]);
  });

  it.each([
    ['a start of nothing', row('a', '', '', '0.5'), 'start'],
    ['a start of 0h00', row('a', '0', '00', '0.5'), 'start'],
    ['61 minutes', row('a', '4', '61', '0.5'), 'start'],
    ['letters', row('a', '4x', '00', '0.5'), 'start'],
    ['more than a day', row('a', '24', '01', '0.5'), 'start'],
    ['no credit', row('a', '4', '00', ''), 'credit'],
    ['a credit above 1.00', row('a', '4', '00', '1.01'), 'credit'],
    ['three decimals', row('a', '4', '00', '0.125'), 'credit'],
    ['a minus', row('a', '4', '00', '-0.5'), 'credit'],
  ])('marks %s and gives no steps', (_name, typed, problem) => {
    const read = readConversionRows([typed, row('b', '9', '00', '1')]);
    expect(read.views.map((v) => v.problem)).toEqual([problem, null]);
    expect(read.steps).toBeNull();
    expect(read.problems).toBe(1);
  });

  it('marks the later of two rows that start together', () => {
    expect(readConversionRows([row('a', '4', '00', '0.5'), row('b', '4', '0', '1')]).views.map((v) => [v.problem, v.upTo])).toEqual([[null, undefined], ['repeated', undefined]]);
  });

  const versions: ConversionVersion[] = [{ id: 'first', startsOn: null, tables: firstConversionTables() }];
  const TODAY = '2026-12-23';
  const current = firstConversionTables();
  const opened = () => conversionDraft(versions, TODAY);

  it('opens on the rules of today, and on the change that has not started when there is one', () => {
    expect(opened()).toMatchObject({ startsOn: '', tables: { workday: [{ hours: '4', minutes: '00', days: '0.50' }, { hours: '8', minutes: '00', days: '1.00' }] } });
    const upcoming = [...versions, { id: 'next', startsOn: '2027-01-01', tables: tables({ holiday: [{ from: 90, days: 0.3 }] }) }];
    expect(conversionDraft(upcoming, TODAY)).toMatchObject({ startsOn: '2027-01-01', tables: { holiday: [{ hours: '1', minutes: '30', days: '0.30' }] } });
    expect(conversionDraft(upcoming, '2027-01-01').startsOn, 'once it has started it is today’s rule').toBe('');
  });

  it('lets a change start today, or tomorrow when rules already started today', () => {
    expect(earliestConversionStart(versions, TODAY)).toBe(TODAY);
    const started = (startsOn: string) => [...versions, { id: 'x', startsOn, tables: tables({ holiday: [] }) }];
    expect(earliestConversionStart(started('2026-12-01'), TODAY)).toBe(TODAY);
    expect(earliestConversionStart(started(TODAY), TODAY)).toBe('2026-12-24');
    expect(earliestConversionStart(started('2026-12-31'), '2026-12-31')).toBe('2027-01-01');
    expect(earliestConversionStart(started('2027-01-01'), TODAY), 'one that has not started may still be moved').toBe(TODAY);
  });

  it('needs a start date for a change and none for no change', () => {
    const rules = { current, earliest: TODAY };
    const draft = opened();
    expect(readConversionDraft(draft, rules)).toEqual({ ok: true, conversion: { startsOn: null, tables: current } });
    expect(readConversionDraft({ ...draft, startsOn: '2027-01-01' }, rules), 'a date alone changes nothing').toEqual({ ok: true, conversion: { startsOn: null, tables: current } });
    const changed = { ...draft, tables: { ...draft.tables, off_day: [row('a', '6', '00', '1')] } };
    expect(readConversionDraft(changed, rules)).toMatchObject({ ok: false, date: 'missing' });
    expect(readConversionDraft({ ...changed, startsOn: '2026-12-22' }, rules)).toMatchObject({ ok: false, date: 'early' });
    expect(readConversionDraft({ ...changed, startsOn: TODAY }, rules)).toEqual({ ok: true, conversion: { startsOn: TODAY, tables: { ...current, off_day: [{ from: 360, days: 1 }] } } });
    expect(readConversionDraft({ ...changed, startsOn: TODAY, tables: { ...changed.tables, holiday: [row('a', '', '', '1')] } }, rules)).toEqual({ ok: false, problems: { workday: 0, off_day: 0, rest_day: 0, holiday: 1 }, date: null });
  });

  it('counts each changed table and the date once, and not a table typed another way', () => {
    const saved = opened();
    expect(countConversionChanges(saved, saved, current)).toBe(0);
    const retyped = { ...saved, tables: { ...saved.tables, workday: [row('z', '08', '0', '1'), row('y', '4', '', '.5')] } };
    expect(countConversionChanges(retyped, saved, current)).toBe(0);
    const changed = { startsOn: '2027-01-01', tables: { ...saved.tables, workday: [], holiday: [row('a', '3', '00', '1')] } };
    expect(countConversionChanges(changed, saved, current)).toBe(3);
    expect(effectiveStartsOn({ ...saved, startsOn: '2027-01-01' }, current), 'the date counts only with a change').toBe('');
    expect(countConversionChanges({ ...saved, startsOn: '2027-01-01' }, saved, current)).toBe(0);
  });

  it('keeps what HR typed when newer rules arrive, and takes the newer rows elsewhere', () => {
    const before = opened();
    const typed = { startsOn: '', tables: { ...before.tables, holiday: [row('a', '3', '', '')] } };
    const now = conversionDraft([{ id: 'first', startsOn: null, tables: tables({ workday: [{ from: 200, days: 0.4 }] }) }], TODAY);
    const after = rebaseConversionDraft(typed, before, now);
    expect(after.tables.holiday).toEqual(typed.tables.holiday);
    expect(after.tables.workday).toEqual(now.tables.workday);
  });

  it('adds a row that changes nothing yet, copies rows as rows of their own, and holds what was saved in order', () => {
    const start = [row('s240', '4', '00', '0.50'), row('s480', '8', '00', '1.00')];
    const added = withRowAdded(start);
    expect(added.slice(0, 2)).toEqual(start);
    expect(added[2]).toMatchObject({ hours: '9', minutes: '00', days: '1.00' });
    expect(new Set(withRowAdded(added).map((r) => r.key)).size).toBe(4);
    expect(withRowAdded([])).toMatchObject([{ hours: '4', minutes: '00', days: '0.50' }]);
    expect(withRowAdded([row('a', '24', '00', '1')])[1], 'past the end of a day there is no hour to suggest').toMatchObject({ hours: '', minutes: '', days: '1' });
    const copied = copiedRows(start);
    expect(copied.map(({ hours, minutes, days }) => [hours, minutes, days])).toEqual(start.map(({ hours, minutes, days }) => [hours, minutes, days]));
    expect(copied.some((r) => start.some((s) => s.key === r.key || s === r))).toBe(false);
    const draft = { ...opened(), tables: { ...opened().tables, workday: [row('b', '8', '0', '1'), row('a', '04', '', '.5')] } };
    expect(savedConversionDraft(draft, '2027-01-01')).toMatchObject({ startsOn: '2027-01-01', tables: { workday: [row('a', '4', '00', '0.50'), row('b', '8', '00', '1.00')] } });
  });
});
