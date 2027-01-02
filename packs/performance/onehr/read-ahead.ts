import { sql, type SQL } from 'drizzle-orm';
import postgres from 'postgres';
import type { Db, SessionContext, Tx } from '../../../db/client';
import { readAheadKindOn, readAheadOn } from '../../../db/onehr-read-ahead-switch';
import { ModuleNotEnabledError } from '../../../core/entitlements';
import { withPerformanceTenant } from '../../../core/module-gate';
import { AiAllowanceError } from '../../../lib/ai/types';
import { readerSession } from '../../../lib/session';
import { AuthRequiredError } from '../../../lib/auth-errors';
import { InternalAuthError } from '../../../lib/internal-auth/errors';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { assessmentAiConfigTx } from './ai-settings';
import { partWindow } from './cycle-window-model';
import { readAheadCompetencyInsight } from './competency-insight-service';
import { readAheadPerformanceInsight } from './insight-service';
import type { Policy } from './model';

export const ATTEMPTS = 3;
export const STALE_MINUTES = 5;
export const HELD_MINUTES = 30;
export const KEEP_DAYS = 2;

/** A calibrator's seat; empty for a line manager's job. A seat's job keeps its calibration session in context_id. */
export type Seat = 'hod' | 'bu' | 'bg';
type Job = { id: string; kind: string; review_id: string; context_id: string; reader_user_id: string; attempts: number; claim: string; seat: Seat | null };
export type ReadAheadRun = { state: 'off' | 'busy' | 'ran'; done: number; skipped: number; retried: number; held: number };
export type ReadAheadOptions = { runCap?: number; dayCap?: number; now?: () => Date };

const cap = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
};

/** One transaction of the timer's login, inside one tenant. */
const inTenant = <T>(timer: Db, tenantId: string, run: (tx: Tx) => Promise<T>) => timer.transaction(async (tx) => {
  await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
  return run(tx as unknown as Tx);
});

/** One calibration session, one person, one reader: `app.onehr_read_ahead_seat_turn` says whether it is their turn. */
export type SeatTurn = { sessionId: string; reviewId: string; readerUserId: string };

/** The seats to read one person now, in reading order: asked by the timer when it works out what is due. */
export const seatsDue = (timer: Db, tenantId: string, reviewId: string) => inTenant(timer, tenantId, async (tx) => Array.from(
  await tx.execute<{ session_id: string; seat: Seat; reader_user_id: string }>(sql`select session_id, seat, reader_user_id from app.onehr_read_ahead_seats_due(${reviewId}::uuid)`)));

/** Asked by the timer when a job is taken up and again just before the call. Anything but true means no longer due. */
export const seatTurn = (timer: Db, tenantId: string, t: SeatTurn) => inTenant(timer, tenantId, async (tx) => Array.from(
  await tx.execute<{ due: boolean }>(sql`select app.onehr_read_ahead_seat_turn(${t.sessionId}::uuid, ${t.reviewId}::uuid, ${t.readerUserId}::uuid) as due`))[0]?.due === true);

/** The same rule for the signed-in reader, asked inside the transaction that stores their reading. */
export const mySeatTurnTx = async (tx: Tx, sessionId: string, reviewId: string) => Array.from(
  await tx.execute<{ due: boolean }>(sql`select app.onehr_read_ahead_my_turn(${sessionId}::uuid, ${reviewId}::uuid) as due`))[0]?.due === true;

type Ahead = { asking: () => Promise<void>; failed: (error: unknown) => void };

/** Whether the person read about, the cycle and the manager's part are still live: asked just before the call.
 * `answers` is the kind's own test of what the person has sent in. */
async function livePolicy(timer: Db, tenantId: string, job: Job, now: Date, answers: SQL) {
  const [row] = await inTenant(timer, tenantId, (tx) => tx.execute<{ policy: Policy }>(sql`
    select c.policy from performance_onehr_review r
      join review_cycle rc on rc.id = r.cycle_id and rc.tenant_id = r.tenant_id and rc.status in ('open','calibration')
      join performance_onehr_cycle c on c.cycle_id = r.cycle_id and c.tenant_id = r.tenant_id
      join employment s on s.id = r.employment_id and s.tenant_id = r.tenant_id
        and (s.terminated_on is null or s.terminated_on > ${todayInKualaLumpur(now)}::date)
     where r.tenant_id = ${tenantId} and r.review_id = ${job.review_id} and ${answers}`));
  return row?.policy;
}

/** One entry for each kind of reading: its AI switch, its own "still due", and the page's own function. */
const KINDS = {
  pm_lm: {
    feature: 'pm',
    refusal: 'This assessment insight is not assigned to you.',
    due: async (timer: Db, tenantId: string, job: Job, now: Date) => {
      const policy = await livePolicy(timer, tenantId, job, now, sql`r.results_submitted_at is not null`);
      return !!policy && policy.modules.pm && partWindow(policy, 'pm_approve', now).state !== 'closed';
    },
    read: async (ctx: SessionContext, job: Job, ahead: Ahead) =>
      (await readAheadPerformanceInsight(ctx, job.review_id, job.context_id, ahead)).status !== 'none',
  },
  comp_lm: {
    feature: 'tc',
    refusal: 'This competency assessment is not assigned to you.',
    due: async (timer: Db, tenantId: string, job: Job, now: Date) => {
      // An answer saved on a competency added after submitting is not sent in until the person confirms it.
      const policy = await livePolicy(timer, tenantId, job, now, sql`r.competency_status in ('submitted','reviewed')
        and not exists (select 1 from jsonb_array_elements(r.competencies) a
          where a->>'addedOpen' = 'true' and (a->>'self' is not null or coalesce(a->>'selfRemark', '') <> ''))`);
      return !!policy && policy.modules.tm && partWindow(policy, 'tc_approve', now).state !== 'closed';
    },
    read: async (ctx: SessionContext, job: Job, ahead: Ahead) =>
      (await readAheadCompetencyInsight(ctx, job.review_id, ahead)).data !== null,
  },
} as const;

/** The reader as signed in now, or null where the account can no longer sign in, or the Performance module or the AI switch is off for them.
 * Any other error is thrown, for the job to be tried again. */
async function reader(tenantId: string, job: Job, feature: 'pm' | 'tc'): Promise<SessionContext | null> {
  let ctx: SessionContext;
  try { ctx = await readerSession(job.reader_user_id); } catch (error) {
    if (error instanceof AuthRequiredError || (error instanceof InternalAuthError && error.code === 'invalidLogin')) return null;
    throw error;
  }
  if (ctx.tenantId !== tenantId) return null;
  try { return await withPerformanceTenant(ctx, (tx) => assessmentAiConfigTx(tx, ctx, feature)) ? ctx : null; } catch (error) {
    if (error instanceof ModuleNotEnabledError) return null;
    throw error;
  }
}

type Outcome = { state: 'done' | 'skipped' | 'failed' } | { state: 'held' };

async function work(timer: Db, tenantId: string, job: Job, now: Date): Promise<Outcome> {
  if (job.kind !== 'pm_lm' && job.kind !== 'comp_lm') return { state: 'skipped' };
  if (!readAheadKindOn(job.kind)) return { state: 'skipped' };
  const kind = KINDS[job.kind];
  let ctx: SessionContext | null;
  // An error while looking up the reader or the job's "still due" is this job's own failed try: the pass goes on.
  try {
    ctx = await reader(tenantId, job, kind.feature);
    if (!ctx || !await kind.due(timer, tenantId, job, now)) return { state: 'skipped' };
  } catch { return { state: 'failed' }; }
  const heard: unknown[] = [];
  try {
    const read = await kind.read(ctx, job, {
      asking: async () => {
        const day = todayInKualaLumpur(now);
        await inTenant(timer, tenantId, (tx) => tx.execute(sql`update onehr_read_ahead_job
          set calls = case when calls_on = ${day}::date then calls + 1 else 1 end, calls_on = ${day}::date
          where id = ${job.id} and tenant_id = ${tenantId}`));
      },
      failed: (error) => { heard.push(error); },
    });
    if (!read) return { state: 'skipped' };
  } catch (error) {
    // The reading's own refusal to a reader who is no longer assigned is final, as is a module switched off; anything else is tried again.
    heard.push(error);
    if (error instanceof ModuleNotEnabledError) return { state: 'skipped' };
    if (error instanceof Error && error.message === kind.refusal) return { state: 'skipped' };
  }
  if (heard.some((error) => error instanceof AiAllowanceError)) return { state: 'held' };
  return { state: heard.length ? 'failed' : 'done' };
}

async function claim(timer: Db, tenantId: string, now: Date): Promise<Job | undefined> {
  const at = now.toISOString();
  const [job] = await inTenant(timer, tenantId, (tx) => tx.execute<Job>(sql`
    update onehr_read_ahead_job set state = 'running', claimed_at = ${at}::timestamptz, updated_at = ${at}::timestamptz, again = false,
        claim = gen_random_uuid(), attempts = attempts + 1
     where id = (select id from onehr_read_ahead_job where tenant_id = ${tenantId} and (
         (state = 'queued' and due_at <= ${at}::timestamptz)
         or (state = 'running' and claimed_at <= ${at}::timestamptz - make_interval(mins => ${STALE_MINUTES})))
       order by seat_rank, due_at, id limit 1 for update skip locked)
    returning id, kind, review_id, context_id, reader_user_id, attempts, claim, seat`));
  return job;
}

/** Writes a job's end, only while this claim still holds it. A save that landed while it ran queues it once more.
 * A job that failed its last attempt waits for the next save; the reader's page still asks for itself. */
async function finish(timer: Db, tenantId: string, job: Job, outcome: Outcome, now: Date) {
  const at = now.toISOString();
  const held = outcome.state === 'held';
  const retry = outcome.state === 'failed' && job.attempts < ATTEMPTS;
  const state = held || retry ? 'queued' : outcome.state;
  const wait = held ? HELD_MINUTES : retry ? 2 * 2 ** (job.attempts - 1) : 0;
  await inTenant(timer, tenantId, (tx) => tx.execute(sql`update onehr_read_ahead_job set
      state = case when again then 'queued' else ${state} end,
      attempts = case when again then 0 else ${held ? job.attempts - 1 : job.attempts}::integer end,
      due_at = case when again then ${at}::timestamptz else ${at}::timestamptz + make_interval(mins => ${wait}) end,
      again = false, claim = null, claimed_at = null, updated_at = ${at}::timestamptz
    where id = ${job.id} and tenant_id = ${tenantId} and claim = ${job.claim}`));
}

/** One pass of the timer. One pass runs at a time; with the switch or the review missing it opens no connection. */
export async function runReadAhead(timerUrl: string, open: () => { db: Db; close: () => Promise<void> }, tenantIds: readonly string[], options: ReadAheadOptions = {}): Promise<ReadAheadRun> {
  const run: ReadAheadRun = { state: 'off', done: 0, skipped: 0, retried: 0, held: 0 };
  if (!readAheadOn()) return run;
  const clock = options.now ?? (() => new Date());
  const runCap = options.runCap ?? cap('ONEHR_READ_AHEAD_RUN_CAP', 20);
  const dayCap = options.dayCap ?? cap('ONEHR_READ_AHEAD_DAY_CAP', 200);
  const lock = postgres(timerUrl, { max: 1, onnotice: () => {} });
  try {
    const [held] = await lock<{ ok: boolean }[]>`select pg_try_advisory_lock(hashtext('onehr-read-ahead')) as ok`;
    if (!held?.ok) return { ...run, state: 'busy' };
    run.state = 'ran';
    const timer = open();
    try {
      let taken = 0;
      for (const tenantId of tenantIds) {
        // A row that counts towards today's cap stays until tomorrow.
        await inTenant(timer.db, tenantId, (tx) => tx.execute(sql`delete from onehr_read_ahead_job where tenant_id = ${tenantId}
          and queued_at <= ${clock().toISOString()}::timestamptz - make_interval(days => ${KEEP_DAYS}) and state <> 'running'
          and calls_on is distinct from ${todayInKualaLumpur(clock())}::date`));
        while (taken < runCap) {
          const now = clock();
          const [used] = await inTenant(timer.db, tenantId, (tx) => tx.execute<{ calls: number }>(sql`
            select coalesce(sum(calls), 0)::integer as calls from onehr_read_ahead_job
             where tenant_id = ${tenantId} and calls_on = ${todayInKualaLumpur(now)}::date`));
          if (used.calls >= dayCap) break;
          const job = await claim(timer.db, tenantId, now);
          if (!job) break;
          taken += 1;
          const outcome: Outcome = job.attempts > ATTEMPTS ? { state: 'failed' } : await work(timer.db, tenantId, job, now);
          await finish(timer.db, tenantId, job, outcome, clock());
          if (outcome.state === 'done') run.done += 1;
          else if (outcome.state === 'skipped') run.skipped += 1;
          else if (outcome.state === 'failed') run.retried += 1;
          else { run.held += 1; break; } // A provider limit is reached: nothing more for this tenant in this pass.
        }
      }
    } finally {
      await timer.close();
    }
    return run;
  } finally {
    await lock.end();
  }
}
