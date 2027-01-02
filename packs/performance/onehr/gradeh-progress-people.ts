/**
 * Who gets a Grade H progress email on a day, and the counts in it (live OneHR's `gradeh_prog_plan`): a head of department until
 * both their stages are submitted, a BU CEO for each unit not yet signed off or released. A leader with both roles gets both.
 * Someone opted out of the reminder or of leader progress gets neither, and a "ready for you" note that day takes its place.
 * Counts only (functions of migration 19967).
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { chairState } from './chair-state';
import { optedOutUsers, OPT_OUT_KINDS } from './email-optout';
import type { LeftOut } from './email-pick';
import { reminderTiming } from './email-timing';
import { HOD_STAGES, type HodStage } from './gradeh-hod-model';
import { gradehSetting } from './gradeh-model';
import { firstOpen, leadDays, sendDays } from './gradeh-progress-days';
import { gradehRunning } from './gradeh-reminder-people';
import { gradehWindowShut } from './gradeh-window';
import { GH_PROG_KIND, GH_READY_KIND } from './midyear-outbox-model';

export type ProgressLeader = { userId: string; fullName: string; firstName: string | null; preferredName: string | null; language: string | null };
/** `manager` is null for people with no line manager on file. */
export type TeamCount = { manager: string | null; people: number; submitted: number; acknowledged: number };
/** `reviewed`: how many of their people they have changed or agreed, open or not. */
export type StageState = { stage: HodStage; signed: boolean; reviewed: number; closesAt: Date | null };
export type DepartmentCount = { department: string | null; people: number; finished: number };
export type HodProgress = { kind: 'hod'; leader: ProgressLeader; units: string[]; teams: TeamCount[]; stages: StageState[] };
export type BuCeoProgress = { kind: 'buceo'; leader: ProgressLeader; closesAt: Date | null; units: { companyId: string; name: string; departments: DepartmentCount[] }[] };
export type GradehProgress = HodProgress | BuCeoProgress;
/** A leader the Grade H progress email has nobody to reach or nothing to ask of, with the role and the reason. */
export type ProgressLeftOut = LeftOut & { kind: 'hod' | 'buceo' };

type LeaderRow = { user_id: string; full_name: string; first_name: string | null; preferred_name: string | null; email: string | null; language: string | null };
type HodRow = LeaderRow & {
  units: string[]; pot_signed: boolean; perf_signed: boolean; pot_reviewed: number; perf_reviewed: number;
  manager: string | null; people: number; submitted: number; acknowledged: number; last_acknowledged_at: string | Date | null;
};
type BuCeoRow = LeaderRow & { company_id: string; unit: string; department: string | null; people: number; finished: number; last_finished_at: string | Date | null };

const leaderOf = (r: LeaderRow): ProgressLeader =>
  ({ userId: r.user_id, fullName: r.full_name, firstName: r.first_name, preferredName: r.preferred_name, language: r.language });
const grouped = <T>(rows: Iterable<T>, key: (r: T) => string) => {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(key(r), [...out.get(key(r)) ?? [], r]);
  return [...out.values()];
};
const latest = (times: readonly (string | Date | null)[]) =>
  times.reduce<Date | null>((last, t) => (t && (!last || new Date(t) > last) ? new Date(t) : last), null);
const total = <T>(rows: readonly T[], of: (r: T) => number) => rows.reduce((n, r) => n + of(r), 0);
const HOD_CELL = { pot: 'gradeh_hod_pot', perf: 'gradeh_hod_perf' } as const;

/** One leader's email: the days it goes on, and what it says on one of them. */
/** A Grade H leader's line in Everyone's reminder: counts only. */
export type GradehLeadLine = { people: number; closesAt: Date | null } & ({ kind: 'lm' } | { kind: 'hod' } | { kind: 'buceo'; companyId: string; unit: string });

export type ProgressCandidate = {
  userId: string; kind: 'hod' | 'buceo'; days: ReadonlySet<string>; on: (day: string) => GradehProgress;
  /** Opted out of the progress email. `lines` is their open work on a day that is one of theirs. */
  stopped: boolean; lines: (day: string, now: Date) => GradehLeadLine[];
  /** Whether a part of theirs with work on it is open at `at`. */
  open: (at: Date) => boolean;
};

/** The "ready for you" notes of a day, as `kind:user`: one takes that day's progress email's place. */
export async function notedOn(tx: Tx, tenantId: string, day: string): Promise<Set<string>> {
  return new Set([...await tx.execute<{ key: string }>(sql`SELECT kind || ':' || recipient_user_id AS key FROM public.onehr_email_queue
    WHERE tenant_id = ${tenantId} AND kind IN (${GH_READY_KIND.hod}, ${GH_READY_KIND.buceo}) AND status IN ('queued', 'sending', 'sent')
      AND (coalesce(sent_at, created_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date = ${day}::date`)].map((r) => r.key));
}
export const readyNoted = (noted: ReadonlySet<string>, c: ProgressCandidate) => noted.has(`${GH_READY_KIND[c.kind]}:${c.userId}`);

/** Every Grade H leader the email could go to, as things stand at `now`. Those who opted out of the progress email are
 * included and marked, as their work is still theirs; `dropped` holds the ones with no address or nothing left to submit. */
export async function everyGradehLeader(tx: Tx, tenantId: string, now: Date, userId?: string) {
  const running = await gradehRunning(tx, tenantId);
  if (!running) return null;
  const { cycle, policy, stored, deemed } = running;
  const { sendTime } = await reminderTiming(tx, tenantId);
  const { chair } = await chairState(tx);
  const stopped = await optedOutUsers(tx, tenantId, OPT_OUT_KINDS, now);
  const goes = (r: LeaderRow) => Boolean(r.email?.includes('@'));
  const candidates: ProgressCandidate[] = [];
  const dropped: ProgressLeftOut[] = [];
  const drop = (userId: string, kind: 'hod' | 'buceo', done: boolean) =>
    dropped.push({ userId, kind, reason: done ? 'nothing_to_do' : stopped.has(userId) ? 'opted_out' : 'no_email' });

  // A fixed time, or whole days after the appraisal was submitted; neither when it never counts by itself.
  const on = Boolean(deemed.gradeh_deemed_on), fixed = deemed.gradeh_deemed_mode === 'fixed';
  const deemedAt = on && fixed && deemed.gradeh_deemed_at ? `${deemed.gradeh_deemed_at}Z` : null;
  const deemedDays = on && !fixed ? Math.trunc(Number(deemed.gradeh_deemed_days)) : null;
  const hods = await tx.execute<HodRow>(sql`SELECT * FROM app.onehr_gradeh_progress_hods(${cycle.id}::uuid, ${userId ?? null}::uuid,
    ${now.toISOString()}::timestamptz, ${deemedAt}::timestamptz, ${deemedDays}::int, ${chair ?? null}::uuid) ORDER BY user_id`);
  const hodFallback = gradehSetting('hod_fallback_at', stored, cycle.id);
  for (const rows of grouped(hods, (r) => r.user_id)) {
    const r = rows[0]!;
    const signed = { pot: r.pot_signed, perf: r.perf_signed }, reviewed = { pot: r.pot_reviewed, perf: r.perf_reviewed };
    const done = signed.pot && signed.perf;
    if (done || !goes(r)) {
      drop(r.user_id, 'hod', done);
      continue;
    }
    const people = total(rows, (t) => t.people);
    const waits = { all: total(rows, (t) => t.acknowledged) === total(rows, (t) => t.people), last: latest(rows.map((t) => t.last_acknowledged_at)) };
    const opened = (stage: HodStage) => firstOpen(policy.windows[HOD_CELL[stage]], hodFallback, waits);
    const days = new Set(HOD_STAGES.flatMap((s) => [...leadDays(policy.windows[HOD_CELL[s]], hodFallback, waits, sendTime)]));
    // The stages still to submit that are open at a time.
    const pendingAt = (at: Date) => HOD_STAGES.filter((s) => {
      const from = opened(s);
      return !signed[s] && from !== null && from <= at && !gradehWindowShut(policy, HOD_CELL[s], at);
    });
    const mail: HodProgress = {
      kind: 'hod', leader: leaderOf(r), units: r.units,
      teams: rows.map(({ manager, people, submitted, acknowledged }) => ({ manager, people, submitted, acknowledged })),
      stages: HOD_STAGES.map((stage) => {
        const closes = policy.windows[HOD_CELL[stage]]?.closesAt;
        return { stage, signed: signed[stage], reviewed: reviewed[stage], closesAt: closes ? new Date(closes) : null };
      }),
    };
    candidates.push({
      userId: r.user_id, kind: 'hod', days, on: () => mail, stopped: stopped.has(r.user_id),
      // One line while a stage is open and not submitted, on the days of the stages still open.
      open: (at) => pendingAt(at).length > 0,
      lines: (day, at) => {
        const pending = pendingAt(at);
        if (!pending.some((s) => sendDays(policy.windows[HOD_CELL[s]], opened(s), sendTime).has(day))) return [];
        const closes = pending.flatMap((s) => policy.windows[HOD_CELL[s]]?.closesAt ?? []).sort()[0];
        return [{ kind: 'hod', people, closesAt: closes ? new Date(closes) : null }];
      },
    });
  }

  const units = await tx.execute<BuCeoRow>(sql`SELECT * FROM app.onehr_gradeh_progress_buceos(${cycle.id}::uuid, ${userId ?? null}::uuid,
    ${chair ?? null}::uuid) ORDER BY user_id, unit, company_id`);
  const buWindow = policy.windows.gradeh_buceo, buFallback = gradehSetting('bu_fallback_at', stored, cycle.id);
  for (const mine of grouped(units, (r) => r.user_id)) {
    if (!goes(mine[0]!)) {
      drop(mine[0]!.user_id, 'buceo', false);
      continue;
    }
    // Each unit opens on its own, so only the units whose day it is are in the email.
    const own = grouped(mine, (r) => r.company_id).map((rows) => {
      const waits = { all: total(rows, (d) => d.finished) === total(rows, (d) => d.people), last: latest(rows.map((d) => d.last_finished_at)) };
      const from = firstOpen(buWindow, buFallback, waits);
      return { rows, from, days: leadDays(buWindow, buFallback, waits, sendTime) };
    });
    const openAt = (from: Date | null, at: Date) => from !== null && from <= at && !gradehWindowShut(policy, 'gradeh_buceo', at);
    candidates.push({
      userId: mine[0]!.user_id, kind: 'buceo', days: new Set(own.flatMap((u) => [...u.days])), stopped: stopped.has(mine[0]!.user_id),
      open: (at) => own.some((u) => openAt(u.from, at)),
      lines: (day, at) => own.filter((u) => u.days.has(day) && openAt(u.from, at))
        .map(({ rows }) => ({
          kind: 'buceo', companyId: rows[0]!.company_id, unit: rows[0]!.unit, people: total(rows, (d) => d.people),
          closesAt: buWindow?.closesAt ? new Date(buWindow.closesAt) : null,
        })),
      on: (day) => ({
        kind: 'buceo', leader: leaderOf(mine[0]!), closesAt: buWindow?.closesAt ? new Date(buWindow.closesAt) : null,
        units: own.filter((u) => u.days.has(day)).map(({ rows }) => ({ companyId: rows[0]!.company_id, name: rows[0]!.unit,
          departments: rows.map(({ department, people, finished }) => ({ department, people, finished })) })),
      }),
    });
  }
  return { cycle, candidates, dropped, policy, sendTime, chair };
}

export const progressKind = (p: GradehProgress) => GH_PROG_KIND[p.kind];
