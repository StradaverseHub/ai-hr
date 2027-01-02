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
import { ratedPerformance, type Policy, type WindowCell } from './model';

export const ATTEMPTS = 3;
export const STALE_MINUTES = 5;
export const HELD_MINUTES = 30;
export const KEEP_DAYS = 2;

/** A calibrator's seat; empty for a line manager's job. A seat's job keeps its calibration session in context_id. */
export type Seat = 'hod' | 'bu' | 'bg';
type Job = { id: string; kind: string; review_id: string; context_id: string; reader_user_id: string; attempts: number; claim: string; seat: Seat | null };
export type ReadAheadRun = { state: 'off' | 'busy' | 'ran'; done: number; skipped: number; retried: number; held: number };
export type ReadAheadOptions = { runCap?: number; dayCap?: number; seatDayCap?: number; now?: () => Date };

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

/** One seat, person and reader, by the rule alone. The timer asks `seatsDue`, which also names the seats. Anything but true means not due. */
export const seatTurn = (timer: Db, tenantId: string, t: SeatTurn) => inTenant(timer, tenantId, async (tx) => Array.from(
  await tx.execute<{ due: boolean }>(sql`select app.onehr_read_ahead_seat_turn(${t.sessionId}::uuid, ${t.reviewId}::uuid, ${t.readerUserId}::uuid) as due`))[0]?.due === true);

/** The same rule for the signed-in reader, asked inside the transaction that stores their reading. */
export const mySeatTurnTx = async (tx: Tx, sessionId: string, reviewId: string) => Array.from(
  await tx.execute<{ due: boolean }>(sql`select app.onehr_read_ahead_my_turn(${sessionId}::uuid, ${reviewId}::uuid) as due`))[0]?.due === true;

/** Queues the calibrators whose turn it is to read one person now, one job for each seat and reader, and says how many.
 * It checks no window and no AI switch: the pass below asks for open parts only, and looks again when it takes the job. */
export async function queueSeats(timer: Db, tenantId: string, reviewId: string): Promise<number> {
  if (!readAheadKindOn('pm_calib')) return 0;
  return inTenant(timer, tenantId, (tx) => queueSeatsTx(tx, [{ review_id: reviewId, marked_at: new Date().toISOString() }], null));
}

type Marked = { review_id: string; marked_at: string };
const queueSeatsTx = async (tx: Tx, marked: Marked[], openParts: string[] | null) => (await tx.execute<{ made: number }>(sql`
  select app.onehr_read_ahead_queue_seats(array(select (m->>'review_id')::uuid from jsonb_array_elements(w.list) with ordinality q(m, n) order by n),
    array(select (m->>'marked_at')::timestamptz from jsonb_array_elements(w.list) with ordinality q(m, n) order by n),
    case when ${openParts === null}::boolean then null else array(select jsonb_array_elements_text(${JSON.stringify(openParts ?? [])}::jsonb)) end) made
  from (select ${JSON.stringify(marked)}::jsonb list) w`))[0].made;

type Ahead = { asking: () => Promise<void>; failed: (error: unknown) => void; still?: (tx: Tx, hold: boolean) => Promise<void> };

/** A calibrator's job that is no longer due: nothing is stored and the job is skipped. */
class NoLongerDue extends Error {}

/** The part each seat reviews performance in. */
const SEAT_PART: Record<Seat, WindowCell> = { hod: 'pm_hod', bu: 'pm_buceo', bg: 'tb_bgceo' };
/** What the seat rule does not cover: performance and calibration on in this cycle, and the seat's own part open now. */
const seatPartOpen = (policy: Policy, seat: Seat, now: Date) => ratedPerformance(policy) && policy.modules.calibration !== false
  && partWindow(policy, SEAT_PART[seat], now).state === 'open';

/** The whole test inside the reader's own transaction. With `hold` it first takes the session, the review's own lock and the review,
 * in the order a calibrator's lock takes them, so a change either lands before the answer or waits until this transaction ends. */
async function seatStillTx(tx: Tx, ctx: SessionContext, job: Job, seat: Seat, clock: () => Date, hold: boolean) {
  if (!readAheadKindOn('pm_calib')) throw new NoLongerDue();
  if (hold) {
    // The session and the person stay held until this transaction ends, and the rule is asked once they are.
    const [held] = await tx.execute<{ due: boolean }>(sql`select app.onehr_read_ahead_hold_my_turn(${job.context_id}::uuid, ${job.review_id}::uuid) as due`);
    if (held?.due !== true) throw new NoLongerDue();
  } else if (!await mySeatTurnTx(tx, job.context_id, job.review_id)) throw new NoLongerDue();
  const [cycle] = await tx.execute<{ policy: Policy }>(sql`select c.policy from performance_onehr_calibration s
    join performance_onehr_cycle c on c.cycle_id = s.cycle_id where s.id = ${job.context_id} and s.tier = ${seat}`);
  if (!cycle || !seatPartOpen(cycle.policy, seat, clock())) throw new NoLongerDue();
  for (const feature of KINDS.pm_calib.features) if (!await assessmentAiConfigTx(tx, ctx, feature)) throw new NoLongerDue();
}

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
    features: ['pm'],
    refusal: 'This assessment insight is not assigned to you.',
    due: async (timer: Db, tenantId: string, job: Job, now: Date) => {
      const policy = await livePolicy(timer, tenantId, job, now, sql`r.results_submitted_at is not null`);
      return !!policy && policy.modules.pm && partWindow(policy, 'pm_approve', now).state !== 'closed';
    },
    read: async (ctx: SessionContext, job: Job, ahead: Ahead) =>
      (await readAheadPerformanceInsight(ctx, job.review_id, job.context_id, ahead)).status !== 'none',
  },
  comp_lm: {
    features: ['tc'],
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
  // The page's reading goes by the performance switch; preparing it for a calibrator needs the calibration switch too.
  pm_calib: {
    features: ['pm', 'calib'],
    refusal: 'This assessment insight is not assigned to you.',
    due: async (timer: Db, tenantId: string, job: Job, now: Date) => {
      if (!job.seat) return false;
      const policy = await livePolicy(timer, tenantId, job, now, sql`true`);
      // The rule names the session, its seat and the reader, for this person's own cycle.
      return !!policy && seatPartOpen(policy, job.seat, now) && (await seatsDue(timer, tenantId, job.review_id))
        .some((s) => s.session_id === job.context_id && s.seat === job.seat && s.reader_user_id === job.reader_user_id);
    },
    read: async (ctx: SessionContext, job: Job, ahead: Ahead) =>
      (await readAheadPerformanceInsight(ctx, job.review_id, job.context_id, ahead)).status !== 'none',
  },
} as const;

/** The reader as signed in now, or null where the account can no longer sign in, or the Performance module or the AI switch is off for them.
 * Any other error is thrown, for the job to be tried again. */
async function reader(tenantId: string, job: Job, features: readonly ('pm' | 'tc' | 'calib')[]): Promise<SessionContext | null> {
  let ctx: SessionContext;
  try { ctx = await readerSession(job.reader_user_id); } catch (error) {
    if (error instanceof AuthRequiredError || (error instanceof InternalAuthError && error.code === 'invalidLogin')) return null;
    throw error;
  }
  if (ctx.tenantId !== tenantId) return null;
  try {
    return await withPerformanceTenant(ctx, async (tx) => {
      for (const feature of features) if (!await assessmentAiConfigTx(tx, ctx, feature)) return false;
      return true;
    }) ? ctx : null;
  } catch (error) {
    if (error instanceof ModuleNotEnabledError) return null;
    throw error;
  }
}

/** People looked at in one transaction, and in one pass. */
const MARK_BATCH = 100, MARKS_A_PASS = 1000;
/** A part not looked at for this long is looked at as if it had just opened: nothing was marked while the kind was off. */
const SEEN_MINUTES = 60;

/** Notes which seats' parts are open now, as "cycle:seat". One that opened since the last pass, or whose dates or settings changed,
 * marks everyone placed at that tier; one that closed is forgotten, so that it counts as opening when it opens again. */
async function openParts(timer: Db, tenantId: string, now: Date): Promise<string[]> {
  const at = now.toISOString();
  return inTenant(timer, tenantId, async (tx) => {
    const cycles = await tx.execute<{ cycle_id: string; policy: Policy; setup: string }>(sql`select cycle_id, policy, setup from app.onehr_read_ahead_cycles()`);
    const open = cycles.flatMap((c) => (Object.keys(SEAT_PART) as Seat[]).filter((seat) => seatPartOpen(c.policy, seat, now))
      .map((seat) => ({ cycle_id: c.cycle_id, seat, setup: `${c.setup}:${JSON.stringify(c.policy.windows[SEAT_PART[seat]])}` })));
    const list = sql`jsonb_to_recordset(${JSON.stringify(open)}::jsonb) as o(cycle_id uuid, seat text, setup text)`;
    await tx.execute(sql`delete from onehr_read_ahead_opening p where p.tenant_id = ${tenantId}
      and not exists (select 1 from ${list} where o.cycle_id = p.cycle_id and o.seat = p.seat)`);
    const opened = await tx.execute(sql`insert into onehr_read_ahead_mark (tenant_id, scope, scope_id) select ${tenantId}, o.seat, o.cycle_id from ${list}
      where not exists (select 1 from onehr_read_ahead_opening p where p.tenant_id = ${tenantId} and p.cycle_id = o.cycle_id and p.seat = o.seat
        and p.setup = o.setup and p.seen_at > ${at}::timestamptz - make_interval(mins => ${SEEN_MINUTES})) returning 1`);
    await tx.execute(sql`insert into onehr_read_ahead_opening as p (tenant_id, cycle_id, seat, setup, seen_at)
      select ${tenantId}, o.cycle_id, o.seat, o.setup, ${at}::timestamptz from ${list}
      on conflict (tenant_id, cycle_id, seat) do update set setup = excluded.setup, seen_at = excluded.seen_at`);
    if (opened.length) await markDaysAhead(tx as unknown as Tx, tenantId, todayInKualaLumpur(now));
    return open.map((o) => `${o.cycle_id}:${o.seat}`);
  });
}

/** Marks the day of each HOD and seat change dated after today, whenever it was saved. The rows are read as the seat rule reads them,
 * for the rest of this transaction. */
async function markDaysAhead(tx: Tx, tenantId: string, today: string) {
  await tx.execute(sql`select app.onehr_read_ahead_scope(null)`);
  await tx.execute(sql`insert into onehr_read_ahead_mark (tenant_id, scope, scope_id, on_day)
    select distinct ${tenantId}::uuid, 'employment', x.id, d.day from (
      select subject_employment_id id, valid_from, valid_to from performance_hod_assignment where tenant_id = ${tenantId}
      union all select holder_employment_id, valid_from, valid_to from performance_leader_seat where tenant_id = ${tenantId}) x
    cross join lateral (values (x.valid_from), (x.valid_to)) d(day)
    where d.day > ${today}::date and not exists (select 1 from onehr_read_ahead_mark m
      where m.tenant_id = ${tenantId} and m.scope = 'employment' and m.scope_id = x.id and m.on_day = d.day)`);
}

/** Takes up to `take` things marked, oldest first, with every mark about them; a mark that lands meanwhile stays for the next look.
 * The wider ones become marks on people, the people's become jobs. Both happen with the marks' removal or not at all. */
async function lookAtMarks(timer: Db, tenantId: string, now: Date, people: boolean, parts: string[], take: number, drop: boolean): Promise<number> {
  const due = sql`m.tenant_id = ${tenantId} and (m.scope = 'review') = ${people}::boolean and (m.on_day is null or m.on_day <= ${todayInKualaLumpur(now)}::date)`;
  return inTenant(timer, tenantId, async (tx) => {
    const taken = Array.from(await tx.execute<{ scope: string; scope_id: string; marked_at: string }>(sql`
      with first as (select m.scope, m.scope_id from onehr_read_ahead_mark m where ${due} group by m.scope, m.scope_id order by min(m.id) limit ${take}),
      gone as (delete from onehr_read_ahead_mark m using first f where ${due} and m.scope = f.scope and m.scope_id = f.scope_id returning m.scope, m.scope_id, m.on_day, m.marked_at)
      select scope, scope_id, min(case when on_day is null then marked_at else now() end)::text marked_at from gone group by scope, scope_id`));
    // A dropped mark also forgets which parts were seen open, so that the next pass looks at them afresh: a part's own mark
    // forgets that part, any other mark every part.
    if (drop) for (const m of taken) await tx.execute(sql`delete from onehr_read_ahead_opening where tenant_id = ${tenantId}
      ${m.scope in SEAT_PART ? sql`and seat = ${m.scope} and cycle_id = ${m.scope_id}` : sql``}`);
    if (!taken.length || drop) return taken.length;
    if (people) await queueSeatsTx(tx, taken.map((m) => ({ review_id: m.scope_id, marked_at: m.marked_at })), parts);
    else await tx.execute(sql`insert into onehr_read_ahead_mark (tenant_id, scope, scope_id, marked_at)
      select ${tenantId}, 'review', r, min(w.marked_at) from jsonb_to_recordset(${JSON.stringify(taken)}::jsonb) as w(scope text, scope_id uuid, marked_at timestamptz)
      cross join lateral app.onehr_read_ahead_marked_reviews(w.scope, w.scope_id) r group by r order by 4`);
    return taken.length;
  });
}

/** Turns the marks left by the saves into the calibrators' jobs. A mark that cannot be worked out is dropped alone. */
async function queueMarked(timer: Db, tenantId: string, clock: () => Date) {
  const parts = await openParts(timer, tenantId, clock());
  for (const people of [false, true]) for (let seen = 0, take = MARK_BATCH; seen < MARKS_A_PASS;) {
    let found: number;
    try { found = await lookAtMarks(timer, tenantId, clock(), people, parts, take, false); } catch {
      if (take > 1) { take = 1; continue; }
      found = await lookAtMarks(timer, tenantId, clock(), people, parts, 1, true);
    }
    if (!found) break;
    seen += found;
  }
}

type Outcome = { state: 'done' | 'skipped' | 'failed' } | { state: 'held' };

async function work(timer: Db, tenantId: string, job: Job, now: Date, clock: () => Date): Promise<Outcome> {
  if (job.kind !== 'pm_lm' && job.kind !== 'comp_lm' && job.kind !== 'pm_calib') return { state: 'skipped' };
  const seat = job.seat;
  if ((job.kind === 'pm_calib') !== (seat !== null)) return { state: 'skipped' };
  if (!readAheadKindOn(job.kind)) return { state: 'skipped' };
  const kind = KINDS[job.kind];
  let ctx: SessionContext | null;
  // An error while looking up the reader or the job's "still due" is this job's own failed try: the pass goes on.
  try {
    ctx = await reader(tenantId, job, kind.features);
    if (!ctx || !await kind.due(timer, tenantId, job, now)) return { state: 'skipped' };
  } catch { return { state: 'failed' }; }
  const heard: unknown[] = [], signedIn = ctx;
  let gone = false;
  try {
    const read = await kind.read(ctx, job, {
      asking: async () => {
        if (seat && !await kind.due(timer, tenantId, job, clock())) { gone = true; throw new NoLongerDue(); }
        const day = todayInKualaLumpur(now);
        await inTenant(timer, tenantId, (tx) => tx.execute(sql`update onehr_read_ahead_job
          set calls = case when calls_on = ${day}::date then calls + 1 else 1 end, calls_on = ${day}::date
          where id = ${job.id} and tenant_id = ${tenantId}`));
      },
      failed: (error) => { heard.push(error); },
      ...(seat ? { still: async (tx: Tx, hold: boolean) => {
        try { await seatStillTx(tx, signedIn, job, seat, clock, hold); } catch (error) { gone ||= error instanceof NoLongerDue; throw error; }
      } } : {}),
    });
    if (!read) return { state: 'skipped' };
  } catch (error) {
    // The reading's own refusal to a reader who is no longer assigned is final, as is a module switched off; anything else is tried again.
    heard.push(error);
    if (gone) return { state: 'skipped' };
    if (error instanceof ModuleNotEnabledError) return { state: 'skipped' };
    if (error instanceof Error && error.message === kind.refusal) return { state: 'skipped' };
  }
  if (heard.some((error) => error instanceof AiAllowanceError)) return { state: 'held' };
  return { state: heard.length ? 'failed' : 'done' };
}

/** Takes the next job: the line managers' first, then the calibrators', each the longest due first. `seats` false leaves the calibrators' jobs where they are. */
async function claim(timer: Db, tenantId: string, now: Date, seats: boolean): Promise<Job | undefined> {
  const at = now.toISOString();
  const [job] = await inTenant(timer, tenantId, (tx) => tx.execute<Job>(sql`
    update onehr_read_ahead_job set state = 'running', claimed_at = ${at}::timestamptz, updated_at = ${at}::timestamptz, again = false,
        claim = gen_random_uuid(), attempts = attempts + 1
     where id = (select id from onehr_read_ahead_job where tenant_id = ${tenantId} and (
         (state = 'queued' and due_at <= ${at}::timestamptz)
         or (state = 'running' and claimed_at <= ${at}::timestamptz - make_interval(mins => ${STALE_MINUTES})))
         and (${seats}::boolean or seat is null)
       order by (seat is not null), due_at, seat_rank, id limit 1 for update skip locked)
    returning id, kind, review_id, context_id, reader_user_id, attempts, claim, seat`));
  return job;
}

/** When a tenant's jobs were last taken up, as a number; 0 where none has been. */
const lastServed = async (timer: Db, tenantId: string) => (await inTenant(timer, tenantId, (tx) => tx.execute<{ at: number }>(sql`
  select coalesce(extract(epoch from max(updated_at) filter (where state <> 'queued' or attempts > 0)), 0)::float8 as at
    from onehr_read_ahead_job where tenant_id = ${tenantId}`)))[0].at;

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
  // The calibrators' share of the day's calls, inside the day's cap.
  const seatDayCap = options.seatDayCap ?? cap('ONEHR_READ_AHEAD_SEAT_DAY_CAP', 100);
  const lock = postgres(timerUrl, { max: 1, onnotice: () => {} });
  try {
    const [held] = await lock<{ ok: boolean }[]>`select pg_try_advisory_lock(hashtext('onehr-read-ahead')) as ok`;
    if (!held?.ok) return { ...run, state: 'busy' };
    run.state = 'ran';
    const timer = open();
    try {
      const waiting: { tenantId: string; served: number }[] = [];
      for (const tenantId of tenantIds) {
        // A failure here leaves the marks for the next pass, and the jobs already queued go on.
        if (readAheadKindOn('pm_calib')) try { await queueMarked(timer.db, tenantId, clock); } catch { /* looked at again at the next pass */ }
        // A row that counts towards today's cap stays until tomorrow. A calibrator's job still waiting its turn behind the day's cap stays too.
        await inTenant(timer.db, tenantId, (tx) => tx.execute(sql`delete from onehr_read_ahead_job where tenant_id = ${tenantId}
          and queued_at <= ${clock().toISOString()}::timestamptz - make_interval(days => ${KEEP_DAYS}) and state <> 'running' and not (seat is not null and state = 'queued')
          and calls_on is distinct from ${todayInKualaLumpur(clock())}::date`));
        waiting.push({ tenantId, served: await lastServed(timer.db, tenantId) });
      }
      // The tenants take the pass's places in turn, one job each, the longest unserved first. A skipped job uses no place.
      const turns = waiting.sort((x, y) => x.served - y.served).map((w) => w.tenantId);
      for (let places = runCap; places > 0 && turns.length;) {
        const tenantId = turns.shift()!, now = clock();
        const [used] = await inTenant(timer.db, tenantId, (tx) => tx.execute<{ calls: number; seat_calls: number }>(sql`
          select coalesce(sum(calls), 0)::integer as calls, coalesce(sum(calls) filter (where seat is not null), 0)::integer as seat_calls from onehr_read_ahead_job
           where tenant_id = ${tenantId} and calls_on = ${todayInKualaLumpur(now)}::date`));
        if (used.calls >= dayCap) continue;
        const job = await claim(timer.db, tenantId, now, used.seat_calls < seatDayCap);
        if (!job) continue;
        const outcome: Outcome = job.attempts > ATTEMPTS ? { state: 'failed' } : await work(timer.db, tenantId, job, now, clock);
        await finish(timer.db, tenantId, job, outcome, clock());
        if (outcome.state === 'held') { run.held += 1; places -= 1; continue; } // A provider limit is reached: nothing more for this tenant in this pass.
        turns.push(tenantId);
        if (outcome.state === 'skipped') { run.skipped += 1; continue; }
        places -= 1;
        if (outcome.state === 'done') run.done += 1;
        else run.retried += 1;
      }
    } finally {
      await timer.close();
    }
    return run;
  } finally {
    await lock.end();
  }
}
