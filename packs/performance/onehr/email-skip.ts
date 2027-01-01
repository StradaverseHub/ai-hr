/**
 * One dated email skipped for one day (OneHR `email_skips`, table of migration 19964): the one reader and the one writer, the
 * super admin's. Days are Malaysia days. A row is never deleted: putting the email back marks it undone. The email's rule is
 * not touched, so it goes again on its next day.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { DATED_EMAIL_KINDS, DATED_EMAILS, sendTimeOf, type DatedEmail } from './email-days';
import { datedSchedule } from './email-timing';
import { storedTextRefusal } from './source-screen';
import { requireYearendSuper } from './yearend-super-gate';

export const SKIP_REASON_MAX = 200;
const GONE = 'It has gone past its send time.';

export type EmailSkip = { id: string; email: DatedEmail; day: string; reason: string };

/** The live skips from one day to another, both included. */
export async function emailSkips(tx: Tx, tenantId: string, from: string, to: string): Promise<EmailSkip[]> {
  return [...await tx.execute<EmailSkip>(sql`SELECT id, email, day::text AS day, reason FROM public.onehr_email_skip
    WHERE tenant_id = ${tenantId} AND undone_at IS NULL AND day BETWEEN ${from}::date AND ${to}::date`)];
}

/** A skip of the Grade H staff reminder holds both Grade H progress emails back that day too, as live OneHR does. */
export const HELD_WITH_GRADEH: readonly DatedEmail[] = ['gh_lp_hod', 'gh_lp_buceo'];

/** The reason `email` is skipped on `day`, or null: its own skip, else the one that holds it. */
export async function skipReason(tx: Tx, tenantId: string, email: DatedEmail, day: string): Promise<string | null> {
  const skips = await emailSkips(tx, tenantId, day, day);
  const own = skips.find((s) => s.email === email) ?? (HELD_WITH_GRADEH.includes(email) ? skips.find((s) => s.email === 'gradeh') : undefined);
  return own?.reason ?? null;
}

/** The dated email a queued kind belongs to; null for one that goes when something happens. */
export const datedEmailOf = (kind: string): DatedEmail | null => DATED_EMAILS.find((e) => DATED_EMAIL_KINDS[e].includes(kind)) ?? null;

/** True while `email` has not reached its send time on `day`: it can still be skipped or put back. */
export const beforeSendTime = (day: string, time: string, now: Date) => now.getTime() < Date.parse(`${day}T${time}:00+08:00`);

async function sendTime(tx: Tx, tenantId: string, email: DatedEmail): Promise<string> {
  return sendTimeOf(await datedSchedule(tx, tenantId), email);
}

const skipInput = z.object({ email: z.enum(DATED_EMAILS), day: z.iso.date(), reason: z.string() });

/** Skips one email on one day. `now` is for trials. */
export async function skipEmail(ctx: SessionContext, input: z.input<typeof skipInput>, now = new Date()): Promise<void> {
  const { email, day, reason } = skipInput.parse(input);
  await withPerformanceTenant(ctx, async (tx) => {
    await requireYearendSuper(tx, ctx.tenantId, 'the email skips');
    if (day < todayInKualaLumpur(now)) throw new Error('That day has gone: a skip is for today or a later day.');
    if (day === todayInKualaLumpur(now) && !beforeSendTime(day, await sendTime(tx, ctx.tenantId, email), now)) throw new Error(GONE);
    const why = reason.replace(/\s+/g, ' ').trim();
    if (!why) throw new Error('Give the reason: it shows on the calendar and in the audit log.');
    if ([...why].length > SKIP_REASON_MAX) throw new Error('Keep the reason to 200 characters or fewer.');
    if (storedTextRefusal(why)) throw new Error("That reason can't be saved. Write it as a plain note about why.");
    const [row] = await tx.execute<{ id: string }>(sql`INSERT INTO public.onehr_email_skip (tenant_id, email, day, reason, created_by)
      VALUES (${ctx.tenantId}, ${email}, ${day}::date, ${why}, ${ctx.userId!}::uuid)
      ON CONFLICT (tenant_id, email, day) WHERE undone_at IS NULL DO NOTHING RETURNING id`);
    if (!row) throw new Error('It is already skipped on that day. Refresh the page.');
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: row.id,
      eventType: 'onehr.email-skipped', actor: actorOf(ctx), payload: { email, day, reason: why } });
  });
}

/** Puts a skipped email back, until its send time that day. `now` is for trials. */
export async function restoreEmail(ctx: SessionContext, id: string, now = new Date()): Promise<void> {
  const skipId = z.uuid().parse(id);
  await withPerformanceTenant(ctx, async (tx) => {
    await requireYearendSuper(tx, ctx.tenantId, 'the email skips');
    const [row] = await tx.execute<{ email: DatedEmail; day: string; reason: string; undone: boolean }>(sql`
      SELECT email, day::text AS day, reason, undone_at IS NOT NULL AS undone FROM public.onehr_email_skip
      WHERE tenant_id = ${ctx.tenantId} AND id = ${skipId}::uuid FOR UPDATE`);
    if (!row) throw new Error("That skip isn't there any more. Refresh the page.");
    if (row.undone) throw new Error('That email was already put back. Refresh the page.');
    if (!beforeSendTime(row.day, await sendTime(tx, ctx.tenantId, row.email), now)) throw new Error(GONE);
    await tx.execute(sql`UPDATE public.onehr_email_skip SET undone_by = ${ctx.userId!}::uuid, undone_at = now()
      WHERE tenant_id = ${ctx.tenantId} AND id = ${skipId}::uuid`);
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: skipId,
      eventType: 'onehr.email-restored', actor: actorOf(ctx), payload: { email: row.email, day: row.day, reason: row.reason } });
  });
}
