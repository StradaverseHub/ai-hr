// OneHR's own email switches, saved words and queue (tables of migration 17401, super admin only). Nothing here sends:
// email-sender.ts does, run by scripts/onehr-email-sweep.ts, which is not installed until go-live (GO-LIVE.md).
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { EMAIL_CATALOGUE, type EmailCatalogueEntry } from './email-catalogue';
import { optedOutUsers, stoppedBy, type OptOutKind } from './email-optout';
import { emailWaves } from './email-schedule';
import { EMAIL_TIMING, ROLE_RANK, highestRoleOnly } from './email-rules';
import { tplWordsFrom } from './midyear-outbox-model';
import { emailWaveAt, type WaveRules } from './source-guards';
import { requireYearendSuper } from './yearend-super-gate';

export type EmailSetting = { kind: string; on: boolean; words: Record<string, string> };
export type QueueRow = {
  id: string; kind: string; name: string | null; address: string | null; subject: string; bodyHtml: string;
  sendAfter: string | null; batch: string; status: string; error: string | null; createdAt: string;
};
export type EmailToQueue = { userId: string; kind: string; subject: string; bodyHtml: string; detail?: Record<string, unknown>;
  /** A notification address of that account, used instead of the person's own. */
  toAddress?: string;
  /** A second account copied on it. */
  ccUserId?: string;
  /** Kinds of one run sharing one count of waves. */
  waveGroup?: string };

export function catalogueEntry(kind: string): EmailCatalogueEntry {
  const entry = EMAIL_CATALOGUE.find((e) => e.key === kind);
  if (!entry) throw new Error(`onehr email: unknown kind ${kind}`);
  return entry;
}

const rowsOf = <T>(res: unknown) => res as T[];

/** Every kind, in catalogue order: its switch (no row = off) and its words (saved over OneHR's). */
export async function emailSettings(tx: Tx, tenantId: string): Promise<EmailSetting[]> {
  await requireYearendSuper(tx, tenantId, 'the email settings');
  const saved = new Map(rowsOf<{ kind: string; is_on: boolean; words: Record<string, string> }>(await tx.execute(sql`
    SELECT kind, is_on, words FROM public.onehr_email_setting WHERE tenant_id = ${tenantId}`)).map((r) => [r.kind, r]));
  return EMAIL_CATALOGUE.map((e) => ({
    kind: e.key,
    on: saved.get(e.key)?.is_on === true,
    words: { ...(e.defaults as Record<string, string>), ...(saved.get(e.key)?.words ?? {}) },
  }));
}

export async function emailKindOn(tx: Tx, tenantId: string, kind: string): Promise<boolean> {
  return (await emailSettings(tx, tenantId)).some((s) => s.kind === kind && s.on);
}

export async function setEmailSwitch(tx: Tx, tenantId: string, userId: string, kind: string, on: boolean): Promise<void> {
  await requireYearendSuper(tx, tenantId, 'the email settings');
  catalogueEntry(kind);
  await tx.execute(sql`
    INSERT INTO public.onehr_email_setting (tenant_id, kind, is_on, updated_by) VALUES (${tenantId}, ${kind}, ${on}, ${userId})
    ON CONFLICT (tenant_id, kind) DO UPDATE SET is_on = excluded.is_on, updated_by = excluded.updated_by, updated_at = now()`);
}

/** Saves a template's words; returns what is wrong with them (nothing is saved then). */
export async function saveEmailWords(tx: Tx, tenantId: string, userId: string, kind: string, form: Record<string, unknown>): Promise<string[]> {
  await requireYearendSuper(tx, tenantId, 'the email settings');
  const entry = catalogueEntry(kind);
  const current = (await emailSettings(tx, tenantId)).find((s) => s.kind === kind)!.words;
  const [words, errors] = tplWordsFrom(form, entry.fields, entry.placeholders, current, entry.multiline);
  if (errors.length) return errors;
  await tx.execute(sql`
    INSERT INTO public.onehr_email_setting (tenant_id, kind, words, updated_by)
    VALUES (${tenantId}, ${kind}, ${JSON.stringify(words)}::jsonb, ${userId})
    ON CONFLICT (tenant_id, kind) DO UPDATE SET words = excluded.words, updated_by = excluded.updated_by, updated_at = now()`);
  return [];
}

/** Queues the emails whose kind is on; a kind that is off queues nothing. One leader progress email a person. */
const isLeaderRole = (kind: string) => (ROLE_RANK as readonly string[]).includes(kind);

export async function queueEmails(tx: Tx, tenantId: string, actorId: string, emails: readonly EmailToQueue[], now: Date,
  rules?: WaveRules): Promise<{ queued: number; off: number }> {
  const waves = rules ?? await emailWaves(tx, tenantId);
  const on = new Set((await emailSettings(tx, tenantId)).filter((s) => s.on).map((s) => s.kind));
  const switched = emails.filter((e) => on.has(e.kind));
  // Before the waves are counted and before the one leader email is picked: an opted-out person takes no place in either.
  const stopped = new Map<OptOutKind, Set<string>>();
  for (const kind of new Set(switched.flatMap((e) => stoppedBy(e.kind, 'atQueue')))) {
    stopped.set(kind, await optedOutUsers(tx, tenantId, [kind], now));
  }
  const live = switched.filter((e) => !stoppedBy(e.kind, 'atQueue').some((k) => stopped.get(k)!.has(e.userId)));
  const rows = [
    // One email a person across the four leader roles. The BG admin copy is its own run and is not ranked.
    ...highestRoleOnly(live.filter((e) => isLeaderRole(e.kind))),
    ...live.filter((e) => !isLeaderRole(e.kind)),
  ];
  const stamp = now.toISOString();
  const wave = new Map<string, number>();
  let queued = 0;
  for (const e of rows) {
    const group = e.waveGroup ?? e.kind;
    const i = wave.get(group) ?? 0;
    wave.set(group, i + 1);
    const after = EMAIL_TIMING[e.kind]?.waves ? emailWaveAt(i, waves, now) : null;
    // A kind with a once-only index (the check-in emails) keeps the first.
    queued += [...await tx.execute(sql`
      INSERT INTO public.onehr_email_queue (tenant_id, kind, recipient_user_id, cc_user_id, to_address, subject, body_html, detail, send_after, batch, created_by)
      VALUES (${tenantId}, ${e.kind}, ${e.userId}, ${e.ccUserId ?? null}, ${e.toAddress ?? null}, ${e.subject}, ${e.bodyHtml}, ${JSON.stringify(e.detail ?? {})}::jsonb,
        ${after === null ? null : `${after}+00`}::timestamptz, ${`${e.kind} ${stamp}`}, ${actorId})
      ON CONFLICT DO NOTHING RETURNING 1`)].length;
  }
  return { queued, off: emails.length - switched.length };
}

/** A queued email worked out again just before it would go: `again` returns it as it reads now, or null when nothing is
 * left (or, in words, why it is dropped). Returns false when it was dropped (also when its kind has since been switched off). */
export async function recheckQueued(tx: Tx, tenantId: string, id: string,
  again: (kind: string, userId: string, detail: unknown) => Promise<{ subject: string; bodyHtml: string; ccUserId?: string | null } | string | null>,
): Promise<boolean> {
  await requireYearendSuper(tx, tenantId, 'the email queue');
  const [row] = rowsOf<{ kind: string; recipient_user_id: string; detail: unknown }>(await tx.execute(sql`
    SELECT kind, recipient_user_id, detail FROM public.onehr_email_queue
    WHERE tenant_id = ${tenantId} AND id = ${id} AND status = 'queued' FOR UPDATE`));
  if (!row) return false;
  if (!(await emailKindOn(tx, tenantId, row.kind))) return drop(tx, tenantId, id, 'switched off before it was due');
  if (!EMAIL_TIMING[row.kind]?.recheck) return true;
  const fresh = await again(row.kind, row.recipient_user_id, row.detail);
  if (typeof fresh === 'string') return drop(tx, tenantId, id, fresh);
  if (!fresh) return drop(tx, tenantId, id, 'nothing left for them when it was due');
  await tx.execute(sql`UPDATE public.onehr_email_queue SET subject = ${fresh.subject}, body_html = ${fresh.bodyHtml}
    WHERE tenant_id = ${tenantId} AND id = ${id}`);
  if (fresh.ccUserId !== undefined) {
    await tx.execute(sql`UPDATE public.onehr_email_queue SET cc_user_id = ${fresh.ccUserId}
      WHERE tenant_id = ${tenantId} AND id = ${id}`);
  }
  return true;
}

async function drop(tx: Tx, tenantId: string, id: string, why: string): Promise<false> {
  await tx.execute(sql`UPDATE public.onehr_email_queue SET status = 'cancelled', error = ${why}
    WHERE tenant_id = ${tenantId} AND id = ${id} AND status = 'queued'`);
  return false;
}

export async function cancelQueued(tx: Tx, tenantId: string, id: string): Promise<void> {
  await requireYearendSuper(tx, tenantId, 'the email queue');
  await drop(tx, tenantId, id, 'cancelled by the super admin');
}

export async function emailQueue(tx: Tx, tenantId: string, limit = 100): Promise<QueueRow[]> {
  await requireYearendSuper(tx, tenantId, 'the email queue');
  return rowsOf<QueueRow>(await tx.execute(sql`
    SELECT q.id, q.kind, p.full_name AS name, coalesce(q.to_address, p.primary_email) AS address, q.subject, q.body_html AS "bodyHtml",
      q.send_after::text AS "sendAfter", q.batch, q.status, q.error, q.created_at::text AS "createdAt"
    FROM public.onehr_email_queue q
    LEFT JOIN public.app_user u ON u.id = q.recipient_user_id
    LEFT JOIN public.person p ON p.id = u.person_id
    WHERE q.tenant_id = ${tenantId}
    ORDER BY q.created_at DESC, q.send_after NULLS FIRST LIMIT ${limit}`));
}
