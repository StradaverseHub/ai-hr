/**
 * Who gets each of the two Grade H progress emails on a day and why the other leaders do not. The sender, the re-check, the
 * calendar's count and the day read this one answer. The loader checks the reader is the tenant-wide super admin.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import type { EmailPick, Held, LeftOut } from './email-pick';
import { skipReason } from './email-skip';
import { emailKindOn } from './email-service';
import { everyGradehLeader, notedOn, type GradehProgress, type ProgressCandidate, type ProgressLeftOut } from './gradeh-progress-people';
import { GH_PROG_KIND, GH_READY_KIND } from './midyear-outbox-model';
import { requireYearendSuper } from './yearend-super-gate';

export const PROGRESS_ROLES = ['hod', 'buceo'] as const;
export type ProgressRole = (typeof PROGRESS_ROLES)[number];
export type ProgressRecipient = { userId: string; progress: GradehProgress };
export type GradehProgressPick = { cycle: { id: string; name: string }; roles: Record<ProgressRole, EmailPick<ProgressRecipient>> };

type Choosable = Pick<ProgressCandidate, 'userId' | 'days' | 'stopped' | 'open'>;
/** `had` were queued that day's email already; `noted` have a "ready for you" note that day. `at` is the day's send time. */
export type ProgressFacts = { day: string; at: Date; had: ReadonlySet<string>; noted: ReadonlySet<string> };

/** One role's leaders split for one day: who gets it, and one reason for each who does not. */
export function chooseGradehProgress<C extends Choosable>(leaders: readonly C[], dropped: readonly LeftOut[], facts: ProgressFacts) {
  const recipients: C[] = [];
  const leftOut: LeftOut[] = dropped.map(({ userId, reason }) => ({ userId, reason }));
  for (const c of leaders) {
    const reason = facts.had.has(c.userId) ? 'already_sent' : c.stopped ? 'opted_out'
      : !c.days.has(facts.day) ? (c.open(facts.at) ? 'not_send_day' : 'part_closed')
        : facts.noted.has(c.userId) ? 'other_email_today' : null;
    if (reason) leftOut.push({ userId: c.userId, reason });
    else recipients.push(c);
  }
  return { recipients, leftOut };
}

async function load(tx: Tx, tenantId: string, now: Date, userId?: string) {
  await requireYearendSuper(tx, tenantId, 'who gets the Grade H progress emails');
  const found = await everyGradehLeader(tx, tenantId, now, userId);
  if (!found) return null;
  const named = await tx.execute<{ user_id: string; kind: ProgressRole; reason: ProgressLeftOut['reason'] }>(sql`SELECT user_id, kind, reason
    FROM app.onehr_gradeh_progress_left_out_super(${found.cycle.id}::uuid, ${found.chair ?? null}::uuid)
    WHERE ${userId ?? null}::uuid IS NULL OR user_id = ${userId ?? null}::uuid ORDER BY user_id, kind`);
  return { ...found, dropped: [...found.dropped, ...[...named].map((r) => ({ userId: r.user_id, kind: r.kind, reason: r.reason }))] };
}
type World = NonNullable<Awaited<ReturnType<typeof load>>>;

const notedFor = (noted: ReadonlySet<string>, role: ProgressRole, leaders: readonly ProgressCandidate[]) =>
  new Set(leaders.filter((c) => noted.has(`${GH_READY_KIND[role]}:${c.userId}`)).map((c) => c.userId));

function chooseRole(world: World, role: ProgressRole, day: string, had: ReadonlySet<string>, noted: ReadonlySet<string>) {
  const leaders = world.candidates.filter((c) => c.kind === role);
  return chooseGradehProgress(leaders, world.dropped.filter((d) => d.kind === role),
    { day, at: new Date(`${day}T${world.sendTime}:00+08:00`), had, noted: notedFor(noted, role, leaders) });
}

/** Both emails' pick for `day`, as things stand at `now`. Null when Grade H is not running. `rechecking` reads a queued row
 * again, so that row does not count as already sent. */
export async function gradehProgressPick(tx: Tx, tenantId: string, day: string, now: Date,
  { userId, rechecking = false }: { userId?: string; rechecking?: boolean } = {}): Promise<GradehProgressPick | null> {
  const world = await load(tx, tenantId, now, userId);
  if (!world) return null;
  const noted = await notedOn(tx, tenantId, day);
  // Once a day for each role, whatever became of the day's row; the queue's own index holds two runs at once to it.
  const queued = rechecking ? [] : [...await tx.execute<{ kind: string; id: string }>(sql`SELECT kind, recipient_user_id AS id
    FROM public.onehr_email_queue WHERE tenant_id = ${tenantId} AND kind IN (${GH_PROG_KIND.hod}, ${GH_PROG_KIND.buceo})
      AND detail->>'day' = ${day}`)];
  const roles = {} as GradehProgressPick['roles'];
  for (const role of PROGRESS_ROLES) {
    const had = new Set(queued.filter((q) => q.kind === GH_PROG_KIND[role]).map((q) => q.id));
    const { recipients, leftOut } = chooseRole(world, role, day, had, noted);
    const held: Held | null = !await emailKindOn(tx, tenantId, GH_PROG_KIND[role]) ? 'email_off'
      : await skipReason(tx, tenantId, `gh_lp_${role}`, day) ? 'day_skipped' : null;
    roles[role] = { recipients: recipients.map((c) => ({ userId: c.userId, progress: c.on(day) })), held, leftOut };
  }
  return { cycle: world.cycle, roles };
}

/** How many each email goes to on each of its send days, for the calendar. Switches and skipped days are the caller's. */
export async function gradehProgressDays(tx: Tx, tenantId: string, today: string, now: Date) {
  const world = await load(tx, tenantId, now);
  if (!world) return [];
  const noted = await notedOn(tx, tenantId, today);
  const none = new Set<string>();
  return PROGRESS_ROLES.flatMap((role) => {
    const days = new Set(world.candidates.filter((c) => c.kind === role).flatMap((c) => [...c.days]));
    return [...days].sort().flatMap((day) => {
      const people = chooseRole(world, role, day, none, day === today ? noted : none).recipients.length;
      return people ? [{ day, role, people }] : [];
    });
  });
}
