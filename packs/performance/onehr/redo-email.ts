/**
 * The email to someone whose part opened again because Group People added an item (OneHR `_redo_notice`). The database
 * works out who gets it and what was added (`app.onehr_queue_redo_email`); the words are laid out here, from the
 * template as it stands when the queue is read and again just before it goes. Nothing here sends.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { emEsc, para, renderTemplate } from './email-layout';
import { catalogueEntry, emailQueue, emailSettings, recheckQueued, type QueueRow } from './email-service';

export const REDO_KIND = 'redo_notice';
type Item = { id: string; title: string };
export type RedoEvent = 'tc_add' | 'kpi';

/** Whether adding a competency or a KPI would email this person: the confirm box shows its tick only then. */
export async function redoEmailGoes(tx: Tx, event: RedoEvent, cycleId: string, employmentId: string): Promise<boolean> {
  const [r] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_redo_email_goes(${event}, ${cycleId}::uuid, ${employmentId}::uuid) as ok`);
  return !!r?.ok;
}

/** Called after the change and its audit row, in the same transaction: one email for all of it. */
export async function queueRedoEmail(tx: Tx, event: RedoEvent, cycleId: string, employmentId: string): Promise<void> {
  await tx.execute(sql`select app.onehr_queue_redo_email(${event}, ${cycleId}::uuid, ${employmentId}::uuid)`);
}

type Row = { id: string; full_name: string; first_name: string | null; preferred_name: string | null; cycle: string; event: RedoEvent; items: Item[]; waiting: Item[] };

async function redoRows(tx: Tx, tenantId: string, ids: readonly string[]): Promise<Row[]> {
  if (!ids.length) return [];
  return tx.execute<Row>(sql`
    SELECT q.id, p.full_name, p.first_name, p.preferred_name, c.name AS cycle, q.detail->>'event' AS event, q.detail->'items' AS items,
      app.onehr_redo_waiting(r.review_id, ARRAY(SELECT i->>'id' FROM jsonb_array_elements(q.detail->'items') i)) AS waiting
    FROM public.onehr_email_queue q
    JOIN public.app_user u ON u.id = q.recipient_user_id
    JOIN public.person p ON p.id = u.person_id
    JOIN public.performance_onehr_review r ON r.review_id = (q.detail->>'reviewId')::uuid AND r.tenant_id = q.tenant_id
    JOIN public.review_cycle c ON c.id = r.cycle_id
    WHERE q.tenant_id = ${tenantId} AND q.kind = ${REDO_KIND} AND q.id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);
}

function layOut(words: Readonly<Record<string, string>>, row: Row, items: readonly Item[]): { subject: string; bodyHtml: string } {
  const first = row.first_name ?? row.full_name;
  const { subject, html } = renderTemplate(catalogueEntry(REDO_KIND), words,
    { display_name: row.preferred_name ?? first, first_name: first, full_name: row.full_name, cycle: row.cycle }, undefined,
    items.map((i) => para(`<b>${emEsc(`${row.event === 'kpi' ? 'KPI' : 'Competency'} added: “${i.title}”`)}</b>`, undefined, 6)).join(''), 'opening');
  return { subject, bodyHtml: html };
}

const wordsNow = async (tx: Tx, tenantId: string) => (await emailSettings(tx, tenantId)).find((s) => s.kind === REDO_KIND)?.words ?? {};

/** The email queue, its redo rows that have not been worked out for sending yet shown as they read today. */
export async function queueWithRedoWords(tx: Tx, tenantId: string): Promise<QueueRow[]> {
  const queue = await emailQueue(tx, tenantId);
  const rows = await redoRows(tx, tenantId, queue.filter((q) => q.kind === REDO_KIND && !q.bodyHtml).map((q) => q.id));
  if (!rows.length) return queue;
  const words = await wordsNow(tx, tenantId);
  const laid = new Map(rows.map((r) => [r.id, layOut(words, r, r.items)]));
  return queue.map((q) => ({ ...q, ...laid.get(q.id) }));
}

/** Worked out again just before it goes (OneHR `_outbox_redo_recheck`): only what they still have to answer, else dropped. */
export async function recheckRedoEmail(tx: Tx, tenantId: string, queueId: string): Promise<boolean> {
  return recheckQueued(tx, tenantId, queueId, async (kind) => {
    const [row] = kind === REDO_KIND ? await redoRows(tx, tenantId, [queueId]) : [];
    return row?.waiting.length ? layOut(await wordsNow(tx, tenantId), row, row.waiting) : null;
  });
}
