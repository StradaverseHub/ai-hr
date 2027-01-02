// Which dated emails go on a day: the one rule (live OneHR's reminder_why, lp_sends_on and bga_send_day) that the email
// calendar draws and that a send timer must ask. No database. Every other email goes when something happens, not on a day.
import { todayInKualaLumpur } from '../../../lib/hr-date';
import type { ProgressSchedule } from './email-schedule';
import { GH_PROG_KIND } from './midyear-outbox-model';
import { windowCells, type Policy, type WindowCell } from './model';

export type EmailDayCycle = Pick<Policy, 'windows' | 'opensByDate' | 'modules' | 'kind' | 'half'>;
/** In the order a day lists them. The three whose days come from the cycle's windows alone are `WINDOW_EMAILS`; Grade H's days
 * turn on each person's or leader's own opening, so the calendar asks the senders' readers for them. */
export const DATED_EMAILS = ['gradeh', 'reminder', 'gh_lp_hod', 'gh_lp_buceo', 'lp', 'bga'] as const;
export type DatedEmail = typeof DATED_EMAILS[number];
export const WINDOW_EMAILS = ['reminder', 'lp', 'bga'] as const;
type WindowEmail = typeof WINDOW_EMAILS[number];
/** The switches that turn each on: any one of them. */
export const DATED_EMAIL_KINDS: Record<DatedEmail, readonly string[]> = {
  gradeh: ['gradeh_reminder'], gh_lp_hod: [GH_PROG_KIND.hod], gh_lp_buceo: [GH_PROG_KIND.buceo],
  reminder: ['reminder'], lp: ['lp_bgceo', 'lp_buceo', 'lp_cg', 'lp_hod'], bga: ['lp_bgadmin'],
};
/** When Everyone's reminder goes: the super admin's saved timing (email-timing.ts), else OneHR's defaults. */
/** `everyDays` 0 is no repeat. With `everyFrom` the repeat counts from that date; `everyTo` is its last day. '' is none. */
export type ReminderTiming = { daysBefore: readonly number[]; sendTime: string; everyDays: number; everyFrom: string; everyTo: string };
/** The BG admin status email has its own send time. */
export type DatedSchedule = { lp: ProgressSchedule; reminder: ReminderTiming; bga: { sendTime: string } };
export const DEFAULT_REMINDER: ReminderTiming = { daysBefore: [7, 3, 1], sendTime: '09:00', everyDays: 0, everyFrom: '', everyTo: '' };
export const DEFAULT_SEND_TIME = '09:00';
export const sendTimeOf = (s: DatedSchedule, email: DatedEmail) =>
  email === 'lp' ? s.lp.sendTime : email === 'bga' ? s.bga.sendTime : s.reminder.sendTime;
const LATE_HOURS = 3;
/** The days before its close on which a Grade H leader's part is reminded, whatever days are saved for the others. */
export const LEAD_DAYS_BEFORE = [3, 0] as const;
/** The times the head of department's and the BU CEO's Grade H parts open at the latest; null when there is none. */
export type GradehFallbacks = { hod: Date | null; buceo: Date | null };

type Module = 'pm' | 'tm' | 'idp' | 'calibration';
const CELL_MODULE: Partial<Record<WindowCell, Module>> = {
  pm_setting: 'pm', pm_setting_approve: 'pm', pm_results: 'pm', pm_approve: 'pm', tc_self: 'tm', tc_approve: 'tm', f360: 'tm',
  idp_self: 'idp', idp_review: 'idp', pm_hod: 'pm', pot_hod: 'calibration', pm_buceo: 'pm', pot_buceo: 'calibration',
  tb_bgceo: 'calibration',
};
// The leaders' counted parts: each person's own (leader progress), and with moderation and ratings (BG admin status).
const OWN_PARTS: readonly WindowCell[] = ['pm_results', 'tc_self', 'idp_self'];
const ALL_PARTS: readonly WindowCell[] = [...OWN_PARTS, 'f360', 'pm_approve', 'tc_approve'];

const moduleOn = (c: EmailDayCycle, cell: WindowCell) => {
  const m = CELL_MODULE[cell];
  return !m || (m === 'calibration' ? c.modules.calibration !== false : c.modules[m]);
};
const klDay = (iso: string | null | undefined) => (iso ? todayInKualaLumpur(new Date(iso)) : null);
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
export const addDays = (day: string, n: number) => new Date((dayNumber(day) + n) * 86_400_000).toISOString().slice(0, 10);
/** The first day something opened at `at` is open at the send time: opened after it, the next day. */
export const firstSendDay = (at: Date, sendTime: string) => {
  const day = todayInKualaLumpur(at);
  return at.getTime() > Date.parse(`${day}T${sendTime}:00+08:00`) ? addDays(day, 1) : day;
};
/** Monday is 0. */
export const weekdayOf = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

const GRADEH_LEAD: Partial<Record<WindowCell, (f: GradehFallbacks) => Date | null>> = {
  gradeh_lm: () => null, gradeh_hod_pot: (f) => f.hod, gradeh_hod_perf: (f) => f.hod, gradeh_buceo: (f) => f.buceo,
};

/** A Grade H leader's part: the day it opens, 3 days before it closes and its last day, and the first day after its latest
 * opening time while it is open. */
function gradehLeadGoes(c: EmailDayCycle, cell: WindowCell, latest: Date | null, day: string, sendTime: string): boolean {
  const w = c.windows[cell], o = klDay(w?.opensAt), x = klDay(w?.closesAt);
  if (o === day) return true;
  if ((o === null && c.opensByDate) || (o !== null && o > day) || (x !== null && x < day)) return false;
  if (latest && (!w?.opensAt || latest > new Date(w.opensAt)) && firstSendDay(latest, sendTime) === day) return true;
  return x !== null && LEAD_DAYS_BEFORE.some((n) => addDays(x, -n) === day);
}

/**
 * Everyone's reminder: a part opens that day, or closes in one of the saved numbers of days, or the repeat falls on it
 * while a part is open. The Grade H staff's own parts have their own email and are not here. The Grade H leaders' parts
 * have their own days, only while Grade H is on (`lead`, null when it is not), and never hold the repeat open.
 */
export function reminderGoes(c: EmailDayCycle, day: string, r: ReminderTiming, lead: GradehFallbacks | null): boolean {
  const { everyDays: every, everyFrom: from, everyTo: to } = r;
  const onRepeat = (since: string) => {
    const n = dayNumber(day) - dayNumber(since);
    return every > 0 && n >= 0 && n % every === 0 && (!to || day <= to);
  };
  let anyOpen = false;
  const goes = windowCells.some((cell) => {
    const latest = GRADEH_LEAD[cell];
    if (latest) return lead !== null && c.modules.gradeh === true && gradehLeadGoes(c, cell, latest(lead), day, r.sendTime);
    if (cell === 'gradeh_kpi' || cell === 'gradeh_ack' || !moduleOn(c, cell)) return false;
    const o = klDay(c.windows[cell]?.opensAt), x = klDay(c.windows[cell]?.closesAt);
    const open = (o !== null || !c.opensByDate) && (o === null || o <= day) && (x === null || x >= day);
    anyOpen ||= open;
    if (o === day) return true;
    if (!open) return false;
    // With no first date the repeat counts from the day that part opened, not on that day itself.
    if (!from && o !== null && o < day && onRepeat(o)) return true;
    return x !== null && r.daysBefore.includes(dayNumber(x) - dayNumber(day));
  });
  return goes || (from !== '' && anyOpen && onRepeat(from));
}

/** A part is counted from the day after it opens, while it is open. */
export function counted(c: EmailDayCycle, parts: readonly WindowCell[], day: string): boolean {
  return parts.some((cell) => {
    if (c.half === 0) return false; // an Early Year uses KPI setting only
    if (c.half === 1 && (cell === 'idp_self' || cell === 'idp_review')) return false;
    if (!moduleOn(c, cell)) return false;
    const o = klDay(c.windows[cell]?.opensAt), x = klDay(c.windows[cell]?.closesAt);
    if (o === null && c.opensByDate) return false;
    return !(o !== null && o >= day) && !(x !== null && x < day);
  });
}

function progressDay(s: ProgressSchedule, day: string): boolean {
  if (s.freq === 'weekly') return weekdayOf(day) === s.weekday;
  const n = s.since ? dayNumber(day) - dayNumber(s.since) : 0;
  return n >= 0 && n % s.everyDays === 0;
}

export const progressGoes = (c: EmailDayCycle, s: ProgressSchedule, day: string) => progressDay(s, day) && counted(c, OWN_PARTS, day);
export const bgAdminGoes = (c: EmailDayCycle, day: string) => counted(c, ALL_PARTS, day);

/** The window-dated emails of one day, each with its send time. `lead` is `reminderGoes`'s: only Everyone's reminder reads it. */
export function emailsOn(c: EmailDayCycle, s: DatedSchedule, day: string, lead: GradehFallbacks | null): { email: WindowEmail; time: string }[] {
  const goes: Record<WindowEmail, boolean> = {
    reminder: reminderGoes(c, day, s.reminder, lead), lp: progressGoes(c, s.lp, day), bga: bgAdminGoes(c, day),
  };
  return WINDOW_EMAILS.filter((e) => goes[e]).map((email) => ({ email, time: sendTimeOf(s, email) }));
}

/** Can an email still go on `day`: a later day, or today within 3 hours of its send time (Malaysia). */
export function stillToGo(day: string, time: string, now: Date): boolean {
  const today = todayInKualaLumpur(now);
  return day > today || (day === today && now.getTime() <= Date.parse(`${day}T${time}:00+08:00`) + LATE_HOURS * 3_600_000);
}
