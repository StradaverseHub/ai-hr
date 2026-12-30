/**
 * The quarterly check-in emails: the day's sweep, its trial run and the re-check before sending. The super admin's, on
 * the one OneHR email queue; a kind that is off queues nothing.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { catalogueEntry, emailSettings, queueEmails, recheckQueued, type EmailToQueue } from './email-service';
import { emEsc, renderTemplate } from './email-layout';
import { emailWaves } from './email-schedule';
import { idp27QuarterDates } from './idp27-checkin-gates';
import { QUARTERS, type Quarter } from './idp27-checkin-model';
import {
  IDP27_DAY_KINDS, drafts, datedQuarter, firesOn, population, stillInTime, type Idp27DayKind, type MailDraft, type MailFacts, cardVals, type CardFacts,
} from './idp27-mail-model';

const MODULE_OFF = 'the IDP module was switched off before its wave came';
const OUT_OF_TIME = 'its day passed before its wave came';

async function readFacts(tx: Tx): Promise<MailFacts> {
  const [row] = [...await tx.execute<{ facts: MailFacts | null }>(sql`SELECT app.onehr_idp27_mail_facts() AS facts`)];
  if (!row?.facts) throw new Error("onehr email: the check-in emails are the super admin's");
  return row.facts;
}

/** Where each kind's button goes; no link carries a key. No address set, no button. */
function link(kind: string): string | undefined {
  const base = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '');
  return base ? `${base}${kind === 'idp27_ck_missed' ? '/performance/team' : '/performance'}` : undefined;
}

function compose(draft: Pick<MailDraft, 'vals' | 'names'> & { kind: string }, words: Readonly<Record<string, string>>): { subject: string; bodyHtml: string } {
  const entry = catalogueEntry(draft.kind);
  const p = (html: string, style: string) => `<p class="oh-t" style="margin:0 0 14px;${style}">${html}</p>`;
  const plain = "font:15px/1.6 Arial,Helvetica,sans-serif;color:#3a4060";
  // The missed list reads names, then the closing words, then the button.
  const missed = draft.kind === 'idp27_ck_missed';
  const closing = missed ? words.closing?.replace(/\{(\w+)\}/g, (m, k: string) => draft.vals[k] ?? m).trim() : '';
  const middle = missed
    ? p(draft.names.map(emEsc).join('<br>'), 'font:600 15px/1.8 Arial,Helvetica,sans-serif;color:#1f2440')
      + (closing ? p(emEsc(closing), plain) : '')
    : '';
  const { subject, html } = renderTemplate(entry, missed ? { ...words, closing: '' } : words, draft.vals, link(draft.kind), middle);
  return { subject, bodyHtml: html };
}

export type SweepCount = { kind: Idp27DayKind; on: boolean; send: number; already: number; noAccount: number };

/** The day's emails, once a person (a line manager for the missed list), cycle and quarter. */
async function due(tx: Tx, tenantId: string, today: string) {
  const facts = await readFacts(tx);
  const people = population(facts, today);
  const found: MailDraft[] = [];
  for (const cycleId of [...new Set(people.map((p) => p.cycleId))].sort()) {
    const group = people.filter((p) => p.cycleId === cycleId);
    const dates = await idp27QuarterDates(tx, cycleId, group[0]!.planYear);
    for (const q of QUARTERS) {
      const w = datedQuarter(dates, q, today);
      if (!w) continue;
      for (const kind of IDP27_DAY_KINDS) if (firesOn(kind, w, today)) found.push(...drafts(kind, group, dates, q, today));
    }
  }
  const mailed = new Set([...await tx.execute<{ k: string }>(sql`
    SELECT concat_ws('|', kind, recipient_user_id, detail->>'cycleId', detail->>'q') AS k FROM public.onehr_email_queue
    WHERE tenant_id = ${tenantId} AND kind LIKE 'idp27\_ck\_%'`)].map((r) => r.k));
  return { found, mailed: (d: MailDraft) => mailed.has(`${d.kind}|${d.userId}|${d.cycleId}|${d.q}`) };
}

/** What a day's run would queue, a kind at a time, whether or not the switches are on. Writes and sends nothing. */
export async function idp27MailTrial(tx: Tx, tenantId: string, today: string): Promise<SweepCount[]> {
  const { found, mailed } = await due(tx, tenantId, today);
  const on = new Set((await emailSettings(tx, tenantId)).filter((s) => s.on).map((s) => s.kind));
  return IDP27_DAY_KINDS.map((kind) => {
    const mine = found.filter((d) => d.kind === kind);
    return {
      kind, on: on.has(kind),
      send: mine.filter((d) => d.userId && !mailed(d)).length,
      already: mine.filter((d) => d.userId && mailed(d)).length,
      noAccount: mine.filter((d) => !d.userId).length,
    };
  });
}

/**
 * Queues today's emails for the kinds that are on, from 08:30 Malaysia time. A day already past is not made up. Running it
 * twice queues one email. Nothing here sends.
 */
export async function idp27MailSweep(tx: Tx, tenantId: string, actorId: string, now: Date): Promise<{ queued: number }> {
  if (new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(11, 16) < '08:30') return { queued: 0 };
  const settings = new Map((await emailSettings(tx, tenantId)).map((s) => [s.kind, s]));
  if (!IDP27_DAY_KINDS.some((k) => settings.get(k)?.on)) return { queued: 0 };
  const { found, mailed } = await due(tx, tenantId, todayInKualaLumpur(now));
  const emails: EmailToQueue[] = found
    .filter((d) => d.userId && settings.get(d.kind)?.on && !mailed(d))
    .map((d) => ({
      userId: d.userId!, kind: d.kind, detail: { cycleId: d.cycleId, q: d.q }, waveGroup: 'idp27',
      ...compose(d, settings.get(d.kind)!.words),
    }));
  if (!emails.length) return { queued: 0 };
  const { queued } = await queueEmails(tx, tenantId, actorId, emails, now, await emailWaves(tx, tenantId));
  return { queued };
}

/** A queued check-in email worked out again just before it goes. False: it was dropped. */
const cardMail = (vals: Record<string, string>, words: Readonly<Record<string, string>> | null) =>
  compose({ kind: 'idp27_ck_card', vals, names: [] }, { ...catalogueEntry('idp27_ck_card').defaults, ...words });

/** The submitted email, queued in the submit's own transaction: a failed submit queues nothing, and a failed email
 *  never undoes the submit. */
export async function queueIdp27Card(tx: Tx, cycleId: string, q: Quarter): Promise<void> {
  try {
    await tx.transaction(async (sp) => {
      const [row] = [...await sp.execute<{ facts: CardFacts | null }>(
        sql`select app.onehr_idp27_card_facts(${cycleId}::uuid, ${q}::int) as facts`)];
      const facts = row?.facts;
      if (!facts?.people?.mailable) return;
      const mail = cardMail(cardVals(facts, q, todayInKualaLumpur(new Date())), facts.words);
      await sp.execute(sql`select app.onehr_idp27_card_queue(${cycleId}::uuid, ${q}::int, ${mail.subject}, ${mail.bodyHtml})`);
    });
  } catch (error) {
    console.error('onehr check-in email not queued', error instanceof Error ? error.name : 'unknown');
  }
}

/** A queued submitted email keeps its words: it is dropped if the person can no longer be mailed, and loses the copy
 *  if that line manager is no longer theirs or can no longer be mailed. */
async function recheckCard(tx: Tx, tenantId: string, id: string, detail: unknown) {
  const [row] = [...await tx.execute<{ subject: string; bodyHtml: string; cc: string | null; people: CardFacts['people'] }>(sql`
    SELECT subject, body_html AS "bodyHtml", cc_user_id AS cc,
      app.onehr_idp27_card_people(${(detail as { employmentId: string }).employmentId}::uuid) AS people
    FROM public.onehr_email_queue WHERE tenant_id = ${tenantId} AND id = ${id}`)];
  if (!row?.people?.mailable) return null;
  if (row.cc && !(row.people.manager?.mailable && row.people.manager.userId === row.cc)) {
    await tx.execute(sql`UPDATE public.onehr_email_queue SET cc_user_id = NULL WHERE tenant_id = ${tenantId} AND id = ${id}`);
  }
  return { subject: row.subject, bodyHtml: row.bodyHtml };
}

export async function recheckIdp27Mail(tx: Tx, tenantId: string, id: string, now: Date): Promise<boolean> {
  return recheckQueued(tx, tenantId, id, async (kind, userId, detail) => {
    if (kind === 'idp27_ck_card') return recheckCard(tx, tenantId, id, detail);
    const { cycleId, q } = detail as { cycleId: string; q: Quarter };
    const today = todayInKualaLumpur(now);
    const facts = await readFacts(tx);
    if (!facts.pageOn || !facts.plans.some((p) => p.cycleId === cycleId && p.idpOn)) return MODULE_OFF;
    const people = population(facts, today).filter((p) => p.cycleId === cycleId);
    if (!people.length) return null;
    const dates = await idp27QuarterDates(tx, cycleId, people[0]!.planYear);
    const w = datedQuarter(dates, q as Quarter, today);
    if (!w || !stillInTime(kind as Idp27DayKind, w, today)) return OUT_OF_TIME;
    const fresh = drafts(kind as Idp27DayKind, people, dates, q, today).find((d) => d.userId === userId);
    const words = (await emailSettings(tx, tenantId)).find((s) => s.kind === kind)?.words;
    return fresh && words ? compose(fresh, words) : null;
  });
}
