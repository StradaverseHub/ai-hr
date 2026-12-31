// The dated emails' timing that the super admin sets here: Everyone's reminder (send time, days before a part closes,
// repeat) and the BG admin status email's send time, each in a reserved row of onehr_email_setting. Limits and defaults are live OneHR's. The calendar, the sender and Skip read it here.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { withPerformanceTenant } from '../../../core/module-gate';
import { DEFAULT_REMINDER, type DatedSchedule, type ReminderTiming } from './email-days';
import { progressSchedule } from './email-schedule';
import { requireYearendSuper } from './yearend-super-gate';

const KEY = 'schedule_reminder', BGA_KEY = 'schedule_bga';
const MAX_DAYS = 365, EVERY_MAX = 30, STEP = 15;
const isDate = (v: unknown): v is string => z.iso.date().safeParse(v).success;
const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** A time between the timer's runs moves to the next run, never past 23:45; null when it is not a time. */
export function sendTimeFrom(v: string): string | null {
  const m = CLOCK.exec(v.trim());
  if (!m) return null;
  const at = Math.min(Math.ceil((Number(m[1]) * 60 + Number(m[2])) / STEP) * STEP, 24 * 60 - STEP);
  return `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;
}

/** Whole numbers from 0 to 365, high to low, no repeats; blank is none. Null when something else is there. */
export function daysBeforeFrom(v: string): number[] | null {
  const parts = v.split(/[\s,]+/).filter(Boolean);
  if (!parts.every((p) => /^\d+$/.test(p) && Number(p) <= MAX_DAYS)) return null;
  return [...new Set(parts.map(Number))].sort((a, b) => b - a);
}

export async function reminderTiming(tx: Tx, tenantId: string): Promise<ReminderTiming> {
  await requireYearendSuper(tx, tenantId, 'the email settings');
  const [row] = await tx.execute<{ words: { daysBefore?: unknown; sendTime?: unknown; everyDays?: unknown; everyFrom?: unknown; everyTo?: unknown } }>(sql`
    SELECT words FROM public.onehr_email_setting WHERE tenant_id = ${tenantId} AND kind = ${KEY}`);
  const days = row?.words.daysBefore, time = row?.words.sendTime;
  return {
    daysBefore: Array.isArray(days) ? days.filter((d): d is number => Number.isInteger(d) && d >= 0) : DEFAULT_REMINDER.daysBefore,
    sendTime: (typeof time === 'string' && sendTimeFrom(time)) || DEFAULT_REMINDER.sendTime,
    everyDays: Number.isInteger(row?.words.everyDays) ? Number(row!.words.everyDays) : 0,
    everyFrom: isDate(row?.words.everyFrom) ? row!.words.everyFrom as string : '',
    everyTo: isDate(row?.words.everyTo) ? row!.words.everyTo as string : '',
  };
}

/** The saved schedules: what every dated email goes by. */
export async function bgAdminTiming(tx: Tx, tenantId: string): Promise<{ sendTime: string }> {
  await requireYearendSuper(tx, tenantId, 'the email settings');
  const [row] = await tx.execute<{ words: { sendTime?: unknown } }>(sql`
    SELECT words FROM public.onehr_email_setting WHERE tenant_id = ${tenantId} AND kind = ${BGA_KEY}`);
  const time = row?.words.sendTime;
  return { sendTime: (typeof time === 'string' && sendTimeFrom(time)) || DEFAULT_REMINDER.sendTime };
}

export async function datedSchedule(tx: Tx, tenantId: string): Promise<DatedSchedule> {
  return { lp: await progressSchedule(tx, tenantId), reminder: await reminderTiming(tx, tenantId), bga: await bgAdminTiming(tx, tenantId) };
}

const input = z.object({ sendTime: z.string().max(20), daysBefore: z.string().max(200), everyDays: z.string().max(10),
  everyFrom: z.string().max(10), everyTo: z.string().max(10), bgaSendTime: z.string().max(20), was: z.string().max(2000) });
/** What the form carries back so that a page gone stale cannot overwrite a newer save. */
export const timingStamp = (t: ReminderTiming & { bgaSendTime: string }) =>
  [t.sendTime, t.daysBefore.join(','), t.everyDays, t.everyFrom, t.everyTo, t.bgaSendTime].join('|');

export async function saveReminderTiming(ctx: SessionContext, raw: z.input<typeof input>): Promise<void> {
  const form = input.parse(raw);
  await withPerformanceTenant(ctx, async (tx) => {
    await requireYearendSuper(tx, ctx.tenantId, 'the email settings');
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`${ctx.tenantId}:${KEY}`}))`);
    const before = { ...await reminderTiming(tx, ctx.tenantId), bgaSendTime: (await bgAdminTiming(tx, ctx.tenantId)).sendTime };
    if (timingStamp(before) !== form.was) throw new Error('The timing has changed since this page was opened. Refresh the page.');
    const sendTime = sendTimeFrom(form.sendTime), bgaSendTime = sendTimeFrom(form.bgaSendTime);
    if (!sendTime || !bgaSendTime) throw new Error('Send time: a time such as 09:00.');
    const daysBefore = daysBeforeFrom(form.daysBefore);
    if (!daysBefore) throw new Error(`Days before: whole numbers from 0 to ${MAX_DAYS}, with commas between.`);
    const every = form.everyDays.trim() || '0';
    if (!/^\d+$/.test(every)) throw new Error('Repeat every: a whole number of days, 0 for off.');
    if (Number(every) > EVERY_MAX) throw new Error(`Every ${EVERY_MAX} days at most.`);
    const everyFrom = form.everyFrom.trim(), everyTo = form.everyTo.trim();
    if ((everyFrom && !isDate(everyFrom)) || (everyTo && !isDate(everyTo))) {
      throw new Error('Enter the dates as day, month and year, or leave them blank.');
    }
    if (everyFrom && everyTo && everyTo < everyFrom) throw new Error('The last day comes before the first.');
    // A date range with no number of days means every day of it.
    const everyDays = Number(every) || (everyFrom || everyTo ? 1 : 0);
    const reminder = { daysBefore, sendTime, everyDays, everyFrom, everyTo };
    let id = '';
    for (const [kind, value] of [[KEY, reminder], [BGA_KEY, { sendTime: bgaSendTime }]] as const) {
      const [row] = await tx.execute<{ id: string }>(sql`
        INSERT INTO public.onehr_email_setting (tenant_id, kind, words, updated_by)
        VALUES (${ctx.tenantId}, ${kind}, ${JSON.stringify(value)}::jsonb, ${ctx.userId!}::uuid)
        ON CONFLICT (tenant_id, kind) DO UPDATE SET words = excluded.words, updated_by = excluded.updated_by, updated_at = now()
        RETURNING gen_random_uuid() AS id`);
      id = row!.id;
    }
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: id,
      eventType: 'onehr.email-timing-saved', actor: actorOf(ctx),
      payload: { email: 'reminder', before, after: { ...reminder, bgaSendTime } } });
  });
}
