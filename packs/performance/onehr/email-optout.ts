/**
 * One person taken off the reminder email or the leader progress email (OneHR `email_optouts`, table of migration 19962):
 * the one reader and the one writer, both the super admin's. In force while not ended and its end date is empty or not
 * before today (Malaysia). A row is never deleted: it is ended. The person is not told, and nothing else of theirs changes.
 */
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { storedTextRefusal } from './source-screen';
import { requireYearendSuper } from './yearend-super-gate';

export const OPT_OUT_KINDS = ['reminder', 'leader_progress'] as const;
export type OptOutKind = (typeof OPT_OUT_KINDS)[number];
export const OPT_OUT_REASON_MAX = 500;

type Stops = { atQueue: readonly OptOutKind[]; atSend: readonly OptOutKind[] };
const REMINDER: Stops = { atQueue: ['reminder'], atSend: ['reminder'] };
const PROGRESS: Stops = { atQueue: ['leader_progress'], atSend: ['leader_progress'] };
const EITHER: Stops = { atQueue: OPT_OUT_KINDS, atSend: OPT_OUT_KINDS };
/** A one-time confirmation of something final: once queued it goes. */
const ONCE: Stops = { atQueue: ['reminder'], atSend: [] };

/** Which opt-outs stop which email, as live OneHR applies them. An email not named here goes to opted-out people too. */
const STOPPED_BY: Readonly<Record<string, Stops>> = {
  reminder: REMINDER, late_pass_reminder: REMINDER, gradeh_reminder: REMINDER, idp27_ck_open: REMINDER, idp27_ck_remind7: REMINDER,
  idp27_ck_due: REMINDER, idp27_ck_card: REMINDER, idp27_ck_missed: REMINDER,
  lp_bgceo: PROGRESS, lp_buceo: PROGRESS, lp_cg: PROGRESS, lp_hod: PROGRESS,
  ready_hod: PROGRESS, ready_buceo: PROGRESS, ready_cg: PROGRESS,
  gradeh_lp_hod: EITHER, gradeh_lp_buceo: EITHER,
  quick_start_open: EITHER, kpi27_review: EITHER, kpi27_done: ONCE, kpi27_imported: ONCE,
};
export const stoppedBy = (kind: string, when: keyof Stops): readonly OptOutKind[] =>
  (Object.hasOwn(STOPPED_BY, kind) ? STOPPED_BY[kind]![when] : []);

/** True while that person has one of those kinds stopped. `person` is the person's id in the surrounding query. */
export function optedOutSql(person: SQL, kinds: readonly OptOutKind[], today: string): SQL {
  if (!kinds.length) return sql`false`;
  return sql`EXISTS (SELECT 1 FROM public.onehr_email_optout o WHERE o.tenant_id = app.current_tenant_id()
    AND o.person_id = ${person} AND o.ended_at IS NULL AND (o.until IS NULL OR o.until >= ${today}::date)
    AND o.kind IN (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)}))`;
}

/** The accounts with any of those kinds stopped today. */
export async function optedOutUsers(tx: Tx, tenantId: string, kinds: readonly OptOutKind[], now: Date): Promise<Set<string>> {
  if (!kinds.length) return new Set();
  const rows = await tx.execute<{ id: string }>(sql`SELECT u.id FROM public.app_user u
    WHERE u.tenant_id = ${tenantId} AND ${optedOutSql(sql`u.person_id`, kinds, todayInKualaLumpur(now))}`);
  return new Set([...rows].map((r) => r.id));
}

export type OptOut = { id: string; kind: OptOutKind; until: string | null; reason: string; by: string | null; at: string };

async function personOf(tx: Tx, employmentId: string): Promise<{ personId: string; left: boolean }> {
  const [p] = await tx.execute<{ personId: string; left: boolean }>(sql`SELECT person_id AS "personId",
      (terminated_on IS NOT NULL AND terminated_on <= ${todayInKualaLumpur()}::date) AS left
    FROM app.onehr_employment WHERE id = ${employmentId}::uuid AND tenant_id = app.current_tenant_id()`);
  if (!p) throw new Error('That person was not found.');
  return p;
}

async function inForce(tx: Tx, personId: string): Promise<OptOut[]> {
  return [...await tx.execute<OptOut>(sql`SELECT o.id, o.kind, o.until::text AS until, o.reason, n.full_name AS by,
      to_char(o.set_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at
    FROM public.onehr_email_optout o LEFT JOIN app.actor_display_names(ARRAY(SELECT set_by FROM public.onehr_email_optout
      WHERE person_id = ${personId}::uuid)) n ON n.id = o.set_by
    WHERE o.tenant_id = app.current_tenant_id() AND o.person_id = ${personId}::uuid AND o.ended_at IS NULL
      AND (o.until IS NULL OR o.until >= ${todayInKualaLumpur()}::date) ORDER BY o.kind DESC`)];
}

/** What is stopped for this person now; null for anyone but the super admin. */
export async function readOptOuts(ctx: SessionContext, employmentId: string): Promise<OptOut[] | null> {
  if (!z.uuid().safeParse(employmentId).success) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const [me] = await tx.execute<{ ok: boolean | null }>(sql`SELECT app.onehr_ye_super() AS ok`);
    return me?.ok === true ? inForce(tx, (await personOf(tx, employmentId)).personId) : null;
  });
}

/** One write at a time for a person, and only over what the page showed. Ends everything in force. */
async function endInForce(tx: Tx, ctx: SessionContext, personId: string, expected: readonly string[], why: string | null): Promise<OptOut[]> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`onehr-email-optout:${personId}`}, 0))`);
  const now = await inForce(tx, personId);
  if (now.map((o) => o.id).sort().join() !== [...expected].sort().join()) {
    throw new Error('This changed since you opened the page. Check it and try again.');
  }
  await tx.execute(sql`UPDATE public.onehr_email_optout SET ended_at = now(), ended_by = ${ctx.userId!}::uuid, end_reason = ${why}
    WHERE tenant_id = app.current_tenant_id() AND person_id = ${personId}::uuid AND ended_at IS NULL
      AND (until IS NULL OR until >= ${todayInKualaLumpur()}::date)`);
  return now;
}

function words(text: string): string {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  if (clean && storedTextRefusal(clean)) throw new Error("That reason can't be saved. Write it in plain words.");
  return clean;
}

const setInput = z.object({
  employmentId: z.uuid(), expected: z.array(z.uuid()), kinds: z.array(z.enum(OPT_OUT_KINDS)),
  until: z.union([z.literal(''), z.iso.date()]), reason: z.string(),
});

/** Stops one or both emails for a person; whatever was in force is ended first. */
export async function setOptOut(ctx: SessionContext, input: z.input<typeof setInput>): Promise<void> {
  const parsed = setInput.safeParse(input);
  if (!parsed.success) throw new Error('Pick the date they come back on from the calendar.');
  const { employmentId, expected, until, reason } = parsed.data;
  const kinds = [...new Set(parsed.data.kinds)];
  await withPerformanceTenant(ctx, async (tx) => {
    await requireYearendSuper(tx, ctx.tenantId, 'the email opt-outs');
    const person = await personOf(tx, employmentId);
    if (person.left) throw new Error('This person has left, so OneHR sends them no emails.');
    if (!kinds.length) throw new Error('Tick at least one email to stop.');
    if (until && until < todayInKualaLumpur()) throw new Error('That date has passed. Pick today or a later day, or leave it blank.');
    const why = words(reason);
    if (!why) throw new Error('Say why: a reason is required and goes in the audit log.');
    if ([...why].length > OPT_OUT_REASON_MAX) throw new Error('The reason is over 500 characters. Shorten it.');
    await endInForce(tx, ctx, person.personId, expected, 'changed');
    for (const kind of kinds) {
      await tx.execute(sql`INSERT INTO public.onehr_email_optout (tenant_id, person_id, kind, until, reason, set_by)
        VALUES (${ctx.tenantId}, ${person.personId}::uuid, ${kind}, ${until || null}::date, ${why}, ${ctx.userId!}::uuid)`);
    }
    // The reason is kept on the row and on the audit event, as the live system keeps it.
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: employmentId,
      eventType: 'onehr.email-optout-set', actor: actorOf(ctx), payload: { kinds, until: until || null, reason: why } });
  });
}

const endInput = z.object({ employmentId: z.uuid(), expected: z.array(z.uuid()), reason: z.string() });

/** Turns everything back on for a person. A reason may be given. */
export async function endOptOut(ctx: SessionContext, input: z.input<typeof endInput>): Promise<void> {
  const { employmentId, expected, reason } = endInput.parse(input);
  await withPerformanceTenant(ctx, async (tx) => {
    await requireYearendSuper(tx, ctx.tenantId, 'the email opt-outs');
    const { personId } = await personOf(tx, employmentId);
    const why = [...words(reason)].slice(0, OPT_OUT_REASON_MAX).join('');
    const ended = await endInForce(tx, ctx, personId, expected, why || null);
    if (!ended.length) throw new Error('They already get both emails.');
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: employmentId,
      eventType: 'onehr.email-optout-ended', actor: actorOf(ctx), payload: { kinds: ended.map((o) => o.kind), reason: why || null } });
  });
}
