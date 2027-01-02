// Who has something of their own waiting in Grade H right now, and by when (live OneHR's `gradeh_staff_case`): their KPI
// achievement to enter, or their submitted appraisal to acknowledge. Read by their own reminder and by Everyone's.
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { onehrGradehSetting as S } from '../../../db/onehr-gradeh-schema';
import { isCanonicalEmailAddress } from '../../../lib/email-address';
import { gradehDeemedDeadline, gradehSetting } from './gradeh-model';
import type { LeftOut } from './email-pick';
import { gradehWindowShut } from './gradeh-window';
import { policySchema } from './model';

export type GradehMine = {
  userId: string; fullName: string; firstName: string | null; preferredName: string | null; language: string | null;
  step: 'kpi' | 'ack';
  /** The day the part opened and the moment it ends for this person. */
  opensAt: string | null; closesAt: Date;
  /** When the appraisal counts as acknowledged by itself; null when it never does. */
  deemedAt: Date | null;
};
/** `noEmail`: waiting like `people`, with no address to write to. `leftOut`: those the database lists who have nothing to be told now. */
export type GradehWaiting = { cycle: { id: string; name: string }; people: GradehMine[]; noEmail: GradehMine[]; leftOut: LeftOut[] };

type Row = {
  user_id: string; full_name: string; first_name: string | null; preferred_name: string | null; email: string | null; language: string | null;
  route: string; sent: boolean; lm_submitted_at: string | Date | null;
};
const stamp = (v: string | Date) => new Date(v).toISOString().slice(0, 19).replace('T', ' ');

/** The running year-end cycle with Grade H on, its settings and its rule for an appraisal that counts as acknowledged by
 * itself. Null when Grade H is not running. */
export async function gradehRunning(tx: Tx, tenantId: string) {
  if (process.env.ONEHR_GRADEH !== '1') return null;
  const [cycle] = await tx.execute<{ id: string; name: string; policy: unknown }>(sql`SELECT c.id, c.name, o.policy
    FROM public.review_cycle c JOIN public.performance_onehr_cycle o ON o.cycle_id = c.id
    WHERE c.tenant_id = ${tenantId} AND c.status IN ('open', 'calibration') AND o.policy->>'kind' = 'year_end'
    ORDER BY c.period_end DESC LIMIT 1`);
  if (!cycle) return null;
  const policy = policySchema.parse(cycle.policy);
  if (!policy.modules.gradeh) return null;
  const stored = new Map((await tx.select({ key: S.key, value: S.value }).from(S)).map((r) => [r.key, r.value]));
  const deemed = {
    gradeh_deemed_on: gradehSetting('gradeh_deemed_on', stored, cycle.id),
    gradeh_deemed_mode: gradehSetting('gradeh_deemed_mode', stored, cycle.id),
    gradeh_deemed_at: gradehSetting('gradeh_deemed_at', stored, cycle.id),
    gradeh_deemed_days: gradehSetting('gradeh_deemed_days', stored, cycle.id),
  };
  return { cycle: { id: cycle.id, name: cycle.name }, policy, stored, deemed };
}

/** The running year-end's people with something left to do, all of them or one. Null when Grade H is not running. */
export async function gradehWaiting(tx: Tx, tenantId: string, now: Date, userId?: string): Promise<GradehWaiting | null> {
  const running = await gradehRunning(tx, tenantId);
  if (!running) return null;
  const { cycle, policy, deemed } = running;
  const rows = await tx.execute<Row>(sql`SELECT * FROM app.onehr_gradeh_reminder_people(${cycle.id}::uuid, ${userId ?? null}::uuid) ORDER BY user_id`);
  const people: GradehMine[] = [], noEmail: GradehMine[] = [];
  const leftOut: LeftOut[] = [];
  for (const r of rows) {
    const step = r.lm_submitted_at ? 'ack' : 'kpi';
    if (step === 'kpi' && (r.route !== 'A' || r.sent)) { leftOut.push({ userId: r.user_id, reason: 'nothing_to_do' }); continue; }
    const cell = step === 'ack' ? 'gradeh_ack' : 'gradeh_kpi';
    const { opensAt = null, closesAt = null } = policy.windows[cell] ?? {};
    const closed = () => leftOut.push({ userId: r.user_id, reason: 'part_closed' });
    if (!closesAt || gradehWindowShut(policy, cell, now)) { closed(); continue; }
    const by = r.lm_submitted_at ? gradehDeemedDeadline(stamp(r.lm_submitted_at), deemed) : null;
    const deemedAt = by ? new Date(`${by.replace(' ', 'T')}Z`) : null;
    const partEnds = new Date(closesAt);
    const ends = deemedAt && deemedAt < partEnds ? deemedAt : partEnds;
    if (ends <= now) { closed(); continue; }
    (isCanonicalEmailAddress(r.email) ? people : noEmail).push({ userId: r.user_id, fullName: r.full_name, firstName: r.first_name, preferredName: r.preferred_name, language: r.language,
      step, opensAt, closesAt: ends, deemedAt });
  }
  return { cycle, people, noEmail, leftOut };
}
