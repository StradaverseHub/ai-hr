// One `queue...` call per email event. Each takes its audience from email-audience.ts, asks the caller for the words and
// queues through queueEmails, which drops every kind that is switched off (all are, until saved on). Nothing here sends.
import type { Tx } from '@/db/client';
import {
  leaderRoles, loadAudienceWorld, readyAudience, type AudienceFacts, type Leader,
  type LeaderRole, type ReadyFacts, type ReadyLeader, type ReadyPlace,
} from './email-audience';
import { emailKindOn, queueEmails, type EmailToQueue } from './email-service';
import type { WaveRules } from './source-guards';

export type Words = { subject: string; bodyHtml: string; detail?: EmailToQueue['detail'] };
type Run = { tx: Tx; tenantId: string; actorId: string; now: Date; rules?: WaveRules };
export type Queued = { queued: number; skipped: number };

export const LEADER_ROLES: readonly LeaderRole[] = ['bgceo', 'buceo', 'cg', 'hod'];
const READY_ROLES = ['buceo', 'cg', 'hod'] as const;

async function switchedOn<R extends string>(run: Run, prefix: string, roles: readonly R[]): Promise<R[]> {
  const on: R[] = [];
  for (const r of roles) if (await emailKindOn(run.tx, run.tenantId, `${prefix}_${r}`)) on.push(r);
  return on;
}

async function send(run: Run, emails: EmailToQueue[], skipped: number): Promise<Queued> {
  if (!emails.length) return { queued: 0, skipped };
  const r = await queueEmails(run.tx, run.tenantId, run.actorId, emails, run.now, run.rules);
  return { queued: r.queued, skipped: skipped + r.off };
}

/** The weekly leader progress email (OneHR `lp_send`): `words` returns null when the leader has nothing to report. */
export async function queueLeaderProgress(run: Run, facts: AudienceFacts & { optedOutIds: ReadonlySet<number> },
  words: (l: Leader) => Promise<Words | null>): Promise<Queued> {
  const ticked = await switchedOn(run, 'lp', LEADER_ROLES);
  if (!ticked.length) return { queued: 0, skipped: 0 };
  const world = await loadAudienceWorld(run.tx, run.tenantId);
  const emails: EmailToQueue[] = [];
  let skipped = 0;
  for (const l of leaderRoles(world, ticked, facts)) {
    const { appUserId, email, id } = l.person;
    const w = !facts.optedOutIds.has(id) && appUserId && email ? await words(l) : null;
    if (w) emails.push({ userId: appUserId!, kind: `lp_${l.role}`, ...w });
    else skipped++;
  }
  return send(run, emails, skipped);
}

/** "Your part can start" (OneHR `ready_send`). `markTold` records the places in this transaction and answers false,
 * recording none, when any was already recorded: that leader gets nothing. */
export async function queueReadyNotices(run: Run,
  facts: ReadyFacts & { markTold(userId: number, places: readonly ReadyPlace[]): Promise<boolean> },
  words: (l: ReadyLeader) => Words): Promise<Queued> {
  const roles = await switchedOn(run, 'ready', READY_ROLES);
  if (!roles.length) return { queued: 0, skipped: 0 };
  const world = await loadAudienceWorld(run.tx, run.tenantId);
  const emails: EmailToQueue[] = [];
  let skipped = 0;
  for (const l of await readyAudience(world, roles, facts)) {
    // A place is recorded only with an email to go with it: no sign-in account, or the role's switch off, records none.
    if (!l.person.appUserId || !roles.includes(l.role) || !(await facts.markTold(l.person.id, l.places))) { skipped++; continue; }
    emails.push({ userId: l.person.appUserId, kind: `ready_${l.role}`, detail: { places: l.places }, ...words(l) });
  }
  return send(run, emails, skipped);
}
