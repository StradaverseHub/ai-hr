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
import { reminderTiming } from './email-timing';
import { HOD_STAGES, type HodStage } from './gradeh-hod-model';
import { gradehSetting } from './gradeh-model';
import { firstOpen, sendDays } from './gradeh-progress-days';
import { gradehRunning } from './gradeh-reminder-people';
import { gradehWindowShut } from './gradeh-window';
import { GH_PROG_KIND, GH_READY_KIND } from './midyear-outbox-model';

export type ProgressLeader = { userId: string; fullName: string; firstName: string | null; preferredName: string | null; language: string | null };
/** `manager` is null for people with no line manager on file. */
export type TeamCount = { manager: string | null; people: number; submitted: number; acknowledged: number };
/** `reviewed` is null while the stage is not open to them. */
export type StageState = { stage: HodStage; signed: boolean; reviewed: number | null; closesAt: Date | null };
export type DepartmentCount = { department: string | null; people: number; finished: number };
export type HodProgress = { kind: 'hod'; leader: ProgressLeader; units: string[]; teams: TeamCount[]; stages: StageState[] };
export type BuCeoProgress = { kind: 'buceo'; leader: ProgressLeader; closesAt: Date | null; units: { name: string; departments: DepartmentCount[] }[] };
export type GradehProgress = HodProgress | BuCeoProgress;
export type ProgressPlan = { cycle: { id: string; name: string }; leaders: GradehProgress[] };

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

/** Everyone it goes to on `day`, or one of them, as things stand at `now`. Null when Grade H is not running. */
export async function gradehProgressPlan(tx: Tx, tenantId: string, day: string, now: Date, userId?: string): Promise<ProgressPlan | null> {
  const running = await gradehRunning(tx, tenantId);
  if (!running) return null;
  const { cycle, policy, stored, deemed } = running;
  const { sendTime } = await reminderTiming(tx, tenantId);
  const { chair } = await chairState(tx);
  const stopped = await optedOutUsers(tx, tenantId, OPT_OUT_KINDS, now);
  const noted = new Set([...await tx.execute<{ key: string }>(sql`SELECT kind || ':' || recipient_user_id AS key FROM public.onehr_email_queue
    WHERE tenant_id = ${tenantId} AND kind IN (${GH_READY_KIND.hod}, ${GH_READY_KIND.buceo}) AND status IN ('queued', 'sending', 'sent')
      AND (coalesce(sent_at, created_at) AT TIME ZONE 'Asia/Kuala_Lumpur')::date = ${day}::date`)].map((r) => r.key));
  const goes = (kind: 'hod' | 'buceo', r: LeaderRow) =>
    Boolean(r.email?.includes('@')) && !stopped.has(r.user_id) && !noted.has(`${GH_READY_KIND[kind]}:${r.user_id}`);
  const leaders: GradehProgress[] = [];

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
    if (!goes('hod', r) || (signed.pot && signed.perf)) continue;
    const waits = { all: total(rows, (t) => t.acknowledged) === total(rows, (t) => t.people), last: latest(rows.map((t) => t.last_acknowledged_at)) };
    const opened = (stage: HodStage) => firstOpen(policy.windows[HOD_CELL[stage]], hodFallback, waits);
    if (!HOD_STAGES.some((s) => sendDays(policy.windows[HOD_CELL[s]], opened(s), sendTime).has(day))) continue;
    leaders.push({
      kind: 'hod', leader: leaderOf(r), units: r.units,
      teams: rows.map(({ manager, people, submitted, acknowledged }) => ({ manager, people, submitted, acknowledged })),
      stages: HOD_STAGES.map((stage) => {
        const closes = policy.windows[HOD_CELL[stage]]?.closesAt, at = opened(stage);
        const open = at !== null && at <= now && !gradehWindowShut(policy, HOD_CELL[stage], now) && (stage === 'pot' || signed.pot);
        return { stage, signed: signed[stage], reviewed: open ? reviewed[stage] : null, closesAt: closes ? new Date(closes) : null };
      }),
    });
  }

  const units = await tx.execute<BuCeoRow>(sql`SELECT * FROM app.onehr_gradeh_progress_buceos(${cycle.id}::uuid, ${userId ?? null}::uuid,
    ${chair ?? null}::uuid) ORDER BY user_id, unit, company_id`);
  const buWindow = policy.windows.gradeh_buceo, buFallback = gradehSetting('bu_fallback_at', stored, cycle.id);
  for (const mine of grouped(units, (r) => r.user_id)) {
    if (!goes('buceo', mine[0]!)) continue;
    // Each unit opens on its own, so only the units whose day it is are in the email.
    const due = grouped(mine, (r) => r.company_id).filter((rows) => {
      const waits = { all: total(rows, (d) => d.finished) === total(rows, (d) => d.people), last: latest(rows.map((d) => d.last_finished_at)) };
      return sendDays(buWindow, firstOpen(buWindow, buFallback, waits), sendTime).has(day);
    });
    if (due.length) {
      leaders.push({
        kind: 'buceo', leader: leaderOf(mine[0]!), closesAt: buWindow?.closesAt ? new Date(buWindow.closesAt) : null,
        units: due.map((rows) => ({ name: rows[0]!.unit, departments: rows.map(({ department, people, finished }) => ({ department, people, finished })) })),
      });
    }
  }
  return { cycle, leaders };
}

export const progressKind = (p: GradehProgress) => GH_PROG_KIND[p.kind];
