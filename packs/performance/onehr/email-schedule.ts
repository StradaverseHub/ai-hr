// The wave size and the leader progress schedule, saved by the super admin in two reserved rows of onehr_email_setting
// (no catalogue kind has these names). Ranges and defaults are live OneHR's. Nothing reads the schedule until a timer is
// registered at go-live.
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '@/db/client';
import { actorOf, appendEvent } from '@/db/events';
import { EMAIL_WAVE_DEFAULT } from './midyear-outbox-model';
import type { WaveRules } from './source-guards';
import { requireYearendSuper } from './yearend-super-gate';

const SEND_PER_MINUTE = 30;
export type ProgressSchedule = { freq: 'weekly' | 'every'; weekday: number; everyDays: number; sendTime: string;
  /** Every N days counts from here: the day it was saved. */
  since?: string };
const SCHEDULE_DEFAULT: ProgressSchedule = { freq: 'weekly', weekday: 0, everyDays: 7, sendTime: '09:00' };

const whole = (v: unknown, lo: number, hi: number): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= lo && n <= hi ? n : null;
};

async function read(tx: Tx, tenantId: string, key: 'waves' | 'schedule_lp' | 'cc_lm'): Promise<Record<string, unknown>> {
  await requireYearendSuper(tx, tenantId, 'the email settings');
  const r: unknown = await tx.execute(sql`
    SELECT words || jsonb_build_object('savedDay', to_char(updated_at AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')) AS words
    FROM public.onehr_email_setting WHERE tenant_id = ${tenantId} AND kind = ${key}`);
  return ((r as { rows?: { words: Record<string, unknown> }[] }).rows ?? (r as { words: Record<string, unknown> }[]))[0]?.words ?? {};
}

async function write(tx: Tx, tenantId: string, userId: string, key: 'waves' | 'schedule_lp' | 'cc_lm', value: object): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.onehr_email_setting (tenant_id, kind, words, updated_by)
    VALUES (${tenantId}, ${key}, ${JSON.stringify(value)}::jsonb, ${userId})
    ON CONFLICT (tenant_id, kind) DO UPDATE SET words = excluded.words, updated_by = excluded.updated_by, updated_at = now()`);
}

/** Whether a staff reminder copies the line manager. Off until set. */
export async function reminderCopiesManager(tx: Tx, tenantId: string): Promise<boolean> {
  return (await read(tx, tenantId, 'cc_lm')).on === true;
}

/** `was` is what the page showed, so a stale page cannot overwrite a newer save. */
export async function saveCopyManager(tx: Tx, session: SessionContext, on: boolean, was: boolean): Promise<void> {
  await requireYearendSuper(tx, session.tenantId, 'the email settings');
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`${session.tenantId}:cc_lm`}))`);
  if (await reminderCopiesManager(tx, session.tenantId) !== was) {
    throw new Error('This changed since the page was opened. Refresh the page.');
  }
  await write(tx, session.tenantId, session.userId!, 'cc_lm', { on });
  const [row] = await tx.execute<{ id: string }>(sql`SELECT gen_random_uuid() AS id`);
  await appendEvent(tx, { tenantId: session.tenantId, aggregateType: 'onehr', aggregateId: row!.id,
    eventType: 'onehr.email-manager-copy-set', actor: actorOf(session), payload: { before: was, after: on } });
}

export async function emailWaves(tx: Tx, tenantId: string): Promise<WaveRules> {
  const s = await read(tx, tenantId, 'waves');
  return {
    on: typeof s.on === 'boolean' ? s.on : EMAIL_WAVE_DEFAULT.on,
    size: whole(s.size, 25, 2000) ?? EMAIL_WAVE_DEFAULT.size,
    gap: whole(s.gap, 5, 240) ?? EMAIL_WAVE_DEFAULT.gap,
  };
}

/** OneHR `email_wave_error`; returns '' when saved. */
export async function saveEmailWaves(tx: Tx, tenantId: string, userId: string, form: Record<string, unknown>): Promise<string> {
  await requireYearendSuper(tx, tenantId, 'the email settings');
  const size = whole(form.size, 25, 2000);
  const gap = whole(form.gap, 5, 240);
  if (size === null) return 'People per wave: from 25 to 2,000.';
  if (gap === null) return 'Minutes between waves: from 5 to 240.';
  const need = Math.ceil(size / SEND_PER_MINUTE);
  if (gap < need) return `A wave of ${size} takes about ${need} minutes to go out, so leave at least ${need} minutes between waves.`;
  await write(tx, tenantId, userId, 'waves', { on: form.on === 'on', size, gap });
  return '';
}

export async function progressSchedule(tx: Tx, tenantId: string): Promise<ProgressSchedule> {
  const s = await read(tx, tenantId, 'schedule_lp');
  return {
    freq: s.freq === 'every' ? 'every' : SCHEDULE_DEFAULT.freq,
    weekday: whole(s.weekday, 0, 6) ?? SCHEDULE_DEFAULT.weekday,
    everyDays: whole(s.everyDays, 1, 30) ?? SCHEDULE_DEFAULT.everyDays,
    sendTime: typeof s.sendTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.sendTime) ? s.sendTime : SCHEDULE_DEFAULT.sendTime,
    since: typeof s.savedDay === 'string' ? s.savedDay : undefined,
  };
}

export async function saveProgressSchedule(tx: Tx, tenantId: string, userId: string, form: Record<string, unknown>): Promise<string> {
  await requireYearendSuper(tx, tenantId, 'the email settings');
  const freq = form.freq === 'every' ? 'every' : form.freq === 'weekly' ? 'weekly' : null;
  const weekday = whole(form.weekday, 0, 6);
  const everyDays = whole(form.everyDays, 1, 30);
  const sendTime = typeof form.sendTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(form.sendTime) ? form.sendTime : null;
  if (freq === null || weekday === null) return 'Pick how often, and the day.';
  if (everyDays === null) return 'Every N days: from 1 to 30.';
  if (sendTime === null) return 'Send time: a time such as 09:00.';
  await write(tx, tenantId, userId, 'schedule_lp', { freq, weekday, everyDays, sendTime });
  return '';
}
