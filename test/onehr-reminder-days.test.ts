/** The days of Everyone's reminder for the Grade H leaders' parts, day by day. No database. */
import { describe, expect, it } from 'vitest';
import { addDays, emailsOn, reminderGoes, type EmailDayCycle, type GradehFallbacks, type ReminderTiming } from '../packs/performance/onehr/email-days';
import { defaultPolicy, type WindowCell } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';

const LEAD = ['gradeh_lm', 'gradeh_hod_pot', 'gradeh_hod_perf', 'gradeh_buceo'] as const satisfies readonly WindowCell[];
const NONE: GradehFallbacks = { hod: null, buceo: null };
/** The saved days and a daily repeat: everything that could move an ordinary part. */
const BUSY: ReminderTiming = { daysBefore: [7, 5, 1], everyDays: 1, everyFrom: '', everyTo: '', sendTime: '09:00' };
const MARCH = { opensAt: '2027-03-01T00:00:00+08:00', closesAt: '2027-03-09T23:00:00+08:00' };
const base = defaultPolicy(framework);
const cycle = (windows: EmailDayCycle['windows'], more: Partial<EmailDayCycle> = {}, gradeh = true): EmailDayCycle =>
  ({ ...base, opensByDate: true, modules: { ...base.modules, gradeh }, windows, ...more });
/** Each day it goes, from well before the opening to well after the close. */
const days = (c: EmailDayCycle, lead: GradehFallbacks | null, timing = BUSY) =>
  Array.from({ length: 41 }, (_, i) => addDays('2027-02-15', i)).filter((day) => reminderGoes(c, day, timing, lead));
const march = (...of: number[]) => of.map((n) => `2027-03-${String(n).padStart(2, '0')}`);

describe.each(LEAD)('%s', (cell) => {
  it('goes on the opening day, 3 days before the close and the last day, whatever the other parts use', () => {
    for (const timing of [BUSY, { ...BUSY, daysBefore: [], everyDays: 0 }, { ...BUSY, everyFrom: '2027-02-20' }]) {
      expect(days(cycle({ [cell]: MARCH }), NONE, timing)).toEqual(march(1, 6, 9));
    }
  });

  it('has no day while Grade H is off, in the cycle or altogether', () => {
    expect(days(cycle({ [cell]: MARCH }, {}, false), NONE)).toEqual([]);
    expect(days(cycle({ [cell]: MARCH }), null)).toEqual([]);
  });

  it('does not keep the repeat going for the other parts', () => {
    const other = { opensAt: '2027-03-03T00:00:00+08:00', closesAt: '2027-03-04T23:00:00+08:00' };
    const timing = { ...BUSY, daysBefore: [], everyFrom: '2027-02-20' };
    expect(days(cycle({ pm_results: other }), NONE, timing)).toEqual(march(3, 4));
    expect(days(cycle({ pm_results: other, [cell]: MARCH }), NONE, timing)).toEqual(march(1, 3, 4, 6, 9));
  });

  it('sends nothing before it opens, though it closes in 3 days', () => {
    expect(days(cycle({ [cell]: { ...MARCH, opensAt: '2027-03-08T00:00:00+08:00' } }), NONE)).toEqual(march(8, 9));
  });

  it('with a closing date alone goes on its last days only where parts need no opening date', () => {
    const c = { [cell]: { opensAt: null, closesAt: MARCH.closesAt } };
    expect(days(cycle(c, { opensByDate: false }), NONE)).toEqual(march(6, 9));
    expect(days(cycle(c), NONE)).toEqual([]);
  });
});

describe('the latest opening time', () => {
  const owners = { gradeh_lm: null, gradeh_hod_pot: 'hod', gradeh_hod_perf: 'hod', gradeh_buceo: 'buceo' } as const;
  const sweep = (cell: typeof LEAD[number], at: string, window: EmailDayCycle['windows'][WindowCell] = MARCH) =>
    (['hod', 'buceo'] as const).map((who) => days(cycle({ [cell]: window }), { ...NONE, [who]: new Date(at) }));

  it.each(LEAD)("%s: adds that day for the part's own leader only", (cell) => {
    const [hod, buceo] = sweep(cell, '2027-03-04T08:00:00+08:00');
    expect(hod).toEqual(owners[cell] === 'hod' ? march(1, 4, 6, 9) : march(1, 6, 9));
    expect(buceo).toEqual(owners[cell] === 'buceo' ? march(1, 4, 6, 9) : march(1, 6, 9));
  });

  it('is the next day once it is past the send time', () => {
    expect(sweep('gradeh_hod_pot', '2027-03-04T09:00:00+08:00')[0]).toEqual(march(1, 4, 6, 9));
    expect(sweep('gradeh_hod_pot', '2027-03-04T09:01:00+08:00')[0]).toEqual(march(1, 5, 6, 9));
  });

  it('adds nothing before the part opens or after it closes', () => {
    expect(sweep('gradeh_buceo', '2027-02-25T08:00:00+08:00')[1]).toEqual(march(1, 6, 9));
    expect(sweep('gradeh_buceo', '2027-03-12T08:00:00+08:00')[1]).toEqual(march(1, 6, 9));
    // The same day as the opening, but earlier: the part is not open by it.
    expect(sweep('gradeh_buceo', '2027-03-01T10:00:00+08:00', { ...MARCH, opensAt: '2027-03-01T12:00:00+08:00' })[1]).toEqual(march(1, 6, 9));
  });
});

it("an ordinary part keeps the saved days and the repeat, with a Grade H leader's part beside it or not", () => {
  const timing = { ...BUSY, daysBefore: [7, 3], everyDays: 0 };
  const alone = days(cycle({ pm_results: MARCH }), NONE, timing);
  expect(alone).toEqual(march(1, 2, 6));
  expect(days(cycle({ pm_results: MARCH }, {}, false), null, timing)).toEqual(alone);
  expect(days(cycle({ pm_results: MARCH, gradeh_buceo: MARCH }), NONE, timing)).toEqual(march(1, 2, 6, 9));
});

it('the line manager\'s part counts only where the cycle names it', () => {
  expect(days(cycle({}, { opensByDate: false }), NONE, { ...BUSY, everyFrom: '2027-02-20', daysBefore: [] })).not.toEqual([]);
  const closed = Object.fromEntries(Object.keys(base.windows).map((cell) => [cell, { opensAt: null, closesAt: null }]));
  expect(days(cycle({ ...closed, gradeh_lm: undefined }), NONE)).toEqual([]);
});

it("the day's list of emails follows the same days", () => {
  const schedule = { reminder: BUSY, lp: { daysBefore: [], sendTime: '09:00' }, bga: { daysBefore: [], sendTime: '09:00' } } as unknown as Parameters<typeof emailsOn>[1];
  const on = (day: string, lead: GradehFallbacks | null) => emailsOn(cycle({ gradeh_lm: MARCH }), schedule, day, lead).map((e) => e.email);
  expect([on('2027-03-06', NONE), on('2027-03-07', NONE), on('2027-03-06', null)]).toEqual([['reminder'], [], []]);
});
