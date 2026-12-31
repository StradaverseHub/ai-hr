// Everyone's reminder's timing: the send time and how many days before a part closes, the super admin's, in one reserved
// row of onehr_email_setting. Limits and defaults are live OneHR's. The calendar, the sender and Skip read it here.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { withPerformanceTenant } from '../../../core/module-gate';
import { DEFAULT_REMINDER, type DatedSchedule, type ReminderTiming } from './email-days';
import { progressSchedule } from './email-schedule';
import { requireYearendSuper } from './yearend-super-gate';

const KEY = 'schedule_reminder';
const MAX_DAYS = 365, STEP = 15;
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
  const [row] = await tx.execute<{ words: { daysBefore?: unknown; sendTime?: unknown } }>(sql`
    SELECT words FROM public.onehr_email_setting WHERE tenant_id = ${tenantId} AND kind = ${KEY}`);
  const days = row?.words.daysBefore, time = row?.words.sendTime;
  return {
    daysBefore: Array.isArray(days) ? days.filter((d): d is number => Number.isInteger(d) && d >= 0) : DEFAULT_REMINDER.daysBefore,
    sendTime: (typeof time === 'string' && sendTimeFrom(time)) || DEFAULT_REMINDER.sendTime,
  };
}

/** Both saved schedules: what every dated email goes by. */
export async function datedSchedule(tx: Tx, tenantId: string): Promise<DatedSchedule> {
  return { lp: await progressSchedule(tx, tenantId), reminder: await reminderTiming(tx, tenantId) };
}

const input = z.object({ sendTime: z.string().max(20), daysBefore: z.string().max(200), was: z.string().max(2000) });
/** What the form carries back so that a page gone stale cannot overwrite a newer save. */
export const timingStamp = (t: ReminderTiming) => `${t.sendTime}|${t.daysBefore.join(',')}`;

export async function saveReminderTiming(ctx: SessionContext, raw: z.input<typeof input>): Promise<void> {
  const form = input.parse(raw);
  await withPerformanceTenant(ctx, async (tx) => {
    await requireYearendSuper(tx, ctx.tenantId, 'the email settings');
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`${ctx.tenantId}:${KEY}`}))`);
    const before = await reminderTiming(tx, ctx.tenantId);
    if (timingStamp(before) !== form.was) throw new Error('The timing has changed since this page was opened. Refresh the page.');
    const sendTime = sendTimeFrom(form.sendTime);
    if (!sendTime) throw new Error('Send time: a time such as 09:00.');
    const daysBefore = daysBeforeFrom(form.daysBefore);
    if (!daysBefore) throw new Error(`Days before: whole numbers from 0 to ${MAX_DAYS}, with commas between.`);
    const value = { daysBefore, sendTime };
    const [row] = await tx.execute<{ id: string }>(sql`
      INSERT INTO public.onehr_email_setting (tenant_id, kind, words, updated_by)
      VALUES (${ctx.tenantId}, ${KEY}, ${JSON.stringify(value)}::jsonb, ${ctx.userId!}::uuid)
      ON CONFLICT (tenant_id, kind) DO UPDATE SET words = excluded.words, updated_by = excluded.updated_by, updated_at = now()
      RETURNING gen_random_uuid() AS id`);
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: row!.id,
      eventType: 'onehr.email-timing-saved', actor: actorOf(ctx), payload: { email: 'reminder', before, after: value } });
  });
}
