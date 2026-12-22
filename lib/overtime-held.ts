/**
 * Board cd72cebb (review, item 1; second review, item 1) — the overtime days a payroll run cannot use yet, named, each with
 * what frees it. A day is held when its recorded overtime result is refused: a request still waiting for a decision, an approved
 * plan made under an earlier Overtime Setting or employer, a day whose clock times are incomplete or not the employee's own, a day
 * longer than the last range of its Overtime Pattern, a day recorded under the employer the person has since been moved away from, or any other cause
 * the Attendance owner records. Processing and closing
 * stop on such days, so the refusal says who, when and what to do, with a limit.
 * What counts as held is unchanged (core/payroll-overtime-pattern.ts); the cause is worked out for the days shown only
 * (packs/attendance/held-overtime-remedies.ts).
 *
 * Plain data and text only: the payroll service, its job, the run result and the screens share it.
 */
import {formatDmy} from './date-display';

/** How many held days a refusal names before it says "and N more". */
export const OVERTIME_HELD_SHOWN = 10;
/** A name longer than this is cut in the message, so ten of them always fit the stored job error. */
const NAME_CHARS = 120;

/** What frees a held day, in the order it is said. A day can need more than one; 'moved' always stands alone. */
export const OVERTIME_HELD_REMEDIES = ['decide', 'withdraw', 'clock', 'range', 'moved'] as const;
export type OvertimeHeldRemedy = (typeof OVERTIME_HELD_REMEDIES)[number];
/** `remedies` is left out when the cause of the day is not known: the text then names every remedy for it. */
export type OvertimeHeldDay = {employeeName: string; employeeCode: string | null; date: string; remedies?: OvertimeHeldRemedy[]};
/** The first days by date and name, and how many held days are not listed. */
export type OvertimeHeld = {days: OvertimeHeldDay[]; more: number};

/** "Fictional Name (E001) 01-Dec-2026, …" — the employees and dates, without the "and N more". */
export function overtimeHeldNames(held: Pick<OvertimeHeld, 'days'>): string {
  return held.days.map((d) => `${d.employeeCode && d.employeeCode !== d.employeeName ? `${d.employeeName} (${d.employeeCode})` : d.employeeName} ${formatDmy(d.date)}`).join(', ');
}

export const overtimeHeldTotal = (held: OvertimeHeld): number => held.days.length + held.more;

/** The sentences of payroll.overtimeHeld in messages/*.json. `close` and `process` open the text, `…Again` ends it. */
export type OvertimeHeldKey = 'close' | 'closeAgain' | 'process' | 'processAgain' | OvertimeHeldRemedy | 'any' | 'andMore' | 'moreDays';
export type OvertimeHeldSay = (key: OvertimeHeldKey, values: Record<string, string | number>) => string;

/** One text for every place that refuses a run because of held days: how many, then each remedy with the days it fits. The days
 *  whose cause is not known, and those beyond the ones shown, get the sentence that names every remedy. */
export function overtimeHeldText(held: OvertimeHeld, doing: 'close' | 'process', say: OvertimeHeldSay): string {
  const said = [say(doing, {n: overtimeHeldTotal(held)})];
  for (const remedy of OVERTIME_HELD_REMEDIES) {
    const days = held.days.filter((d) => d.remedies?.includes(remedy));
    if (days.length) said.push(say(remedy, {names: overtimeHeldNames({days})}));
  }
  const open = held.days.filter((d) => !d.remedies?.length);
  if (open.length) said.push(say('any', {names: overtimeHeldNames({days: open}) + (held.more > 0 ? say('andMore', {n: held.more}) : '')}));
  else if (held.more > 0) said.push(say('any', {names: say('moreDays', {n: held.more})}));
  return [...said, say(`${doing}Again`, {})].join(' ');
}

/** The same text for a message that travels in a web address (the Close refusal): it names fewer days, counting the rest in "and
 *  N more", until the encoded text fits. A response header that is too long would turn the refusal into an error page. */
export const OVERTIME_HELD_ADDRESS_CHARS = 3000;
export function overtimeHeldAddressText(held: OvertimeHeld, doing: 'close' | 'process', say: OvertimeHeldSay): string {
  for (let shown = held.days.length; ; shown--) {
    const text = overtimeHeldText({days: held.days.slice(0, shown), more: held.more + held.days.length - shown}, doing, say);
    if (shown === 0 || encodeURIComponent(text).length <= OVERTIME_HELD_ADDRESS_CHARS) return text;
  }
}

const days = (n: unknown) => `${n} ${n === 1 ? 'day' : 'days'}`;
const ENGLISH: Record<OvertimeHeldKey, (v: Record<string, string | number>) => string> = {
  close: (v) => `This run cannot be closed: Payroll cannot use the overtime of ${days(v.n)} yet.`,
  closeAgain: () => 'Then close again.',
  process: (v) => `Payroll cannot use the overtime of ${days(v.n)} yet.`,
  processAgain: () => 'Then try again.',
  decide: (v) => `Decide the waiting overtime request: ${v.names}.`,
  withdraw: (v) => `Withdraw the approved overtime plan made under an earlier Overtime Setting or company: ${v.names}. Its overtime is then paid only after a new overtime request is approved.`,
  clock: (v) => `The clock times are missing, were entered by HR or came from a file: ${v.names}. The overtime calculation cannot use them yet. If the day is still being worked, wait for the clock-out. If the employee’s own clock times were complete, restore them. Otherwise, if at least 1 minute of overtime was worked and that day’s Overtime Setting pays Actual Hours and still allows backdated overtime without clocking, remove the clock times and use Record unclocked work.`,
  range: (v) => `The overtime is longer than the last range of the Overtime Pattern: ${v.names}. If the approved overtime is wrong, withdraw it and approve a new request. In Overtime Patterns, leave the last “To” blank so that later days are counted; a changed pattern starts today at the earliest and does not change an earlier day.`,
  moved: (v) => `In Employment History, change the transfer’s Effective Date to a later day, or roll the transfer back: ${v.names}. This attendance was recorded under the earlier company, and Payroll cannot use its overtime while the transfer starts on or before that date.`,
  any: (v) => `For ${v.names}: decide any waiting overtime request, or withdraw any approved overtime plan made under an earlier Overtime Setting or company. If neither applies and the clock times are the employee’s own, open the day in Attendance Records and save it with a reason: that counts it again.`,
  andMore: (v) => ` and ${v.n} more`,
  moreDays: (v) => `${v.n} more ${v.n === 1 ? 'day' : 'days'}`,
};
/** The service's own sentence. Screens that have the structured days say it in the reader's language (payroll.overtimeHeld). */
export const overtimeHeldMessage = (held: OvertimeHeld): string => overtimeHeldText(held, 'process', (key, values) => ENGLISH[key](values));

/** The held days a caught payroll refusal carries, or null. By shape, so the result and job modules need no payroll import. */
export function overtimeHeldOf(error: unknown): OvertimeHeld | null {
  const held = error instanceof Error && error.name === 'OvertimePayrollError' ? (error as {held?: unknown}).held : null;
  return isOvertimeHeld(held) ? held : null;
}

export function isOvertimeHeld(value: unknown): value is OvertimeHeld {
  const held = value as OvertimeHeld | null;
  return !!held && typeof held === 'object' && Array.isArray(held.days) && Number.isSafeInteger(held.more) && held.more >= 0
    && held.days.every((d) => !!d && typeof d.employeeName === 'string' && (d.employeeCode === null || typeof d.employeeCode === 'string') && /^\d{4}-\d{2}-\d{2}$/.test(d.date)
      && (d.remedies === undefined || (Array.isArray(d.remedies) && d.remedies.every((remedy) => OVERTIME_HELD_REMEDIES.includes(remedy)))));
}

export const clipHeldName = (name: string): string => (name.length > NAME_CHARS ? `${name.slice(0, NAME_CHARS - 1)}…` : name);
