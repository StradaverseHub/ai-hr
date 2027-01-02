// Grade H leaders' lines in Everyone's reminder (live OneHR's `_gradeh_lead_rows` and `reminder_items_email`). A head of
// department's and a BU CEO's pick is the progress email's own; their line stays only on that leader's three days, and not on a
// day the progress email or the ready note serves them. The line manager's has no email of its own.
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { addDays, LEAD_DAYS_BEFORE, type GradehFallbacks } from './email-days';
import { skipReason } from './email-skip';
import { emailKindOn } from './email-service';
import { gradehSetting } from './gradeh-model';
import { sendDays, utcDate } from './gradeh-progress-days';
import { everyGradehLeader, notedOn, readyNoted, type GradehLeadLine } from './gradeh-progress-people';
import { gradehRunning } from './gradeh-reminder-people';
import { gradehWindowShut } from './gradeh-window';
import { GH_PROG_KIND } from './midyear-outbox-model';

const SKIP_KEY = { hod: 'gh_lp_hod', buceo: 'gh_lp_buceo' } as const;

type Found = NonNullable<Awaited<ReturnType<typeof everyGradehLeader>>>;

/** The line manager's part: open, and on its own three days. A cycle that doesn't name the part has none. */
function appraisingDay({ policy, sendTime }: Found, day: string, now: Date) {
  const window = policy.windows.gradeh_lm;
  if (!window || gradehWindowShut(policy, 'gradeh_lm', now)) return false;
  if (window.opensAt) return sendDays(window, new Date(window.opensAt), sendTime).has(day);
  const close = window.closesAt ? todayInKualaLumpur(new Date(window.closesAt)) : null;
  return close !== null && LEAD_DAYS_BEFORE.some((n) => addDays(close, -n) === day);
}

/** What Everyone's reminder needs to know of the leaders' parts to work out its days. Null while this cycle has no Grade H
 * running or the Grade H email is off: no day is theirs then. */
export async function gradehFallbacks(tx: Tx, tenantId: string, cycleId: string): Promise<GradehFallbacks | null> {
  const running = await gradehRunning(tx, tenantId);
  if (running?.cycle.id !== cycleId || !(await emailKindOn(tx, tenantId, 'gradeh_reminder'))) return null;
  const at = (name: 'hod_fallback_at' | 'bu_fallback_at') => {
    const when = utcDate(gradehSetting(name, running.stored, cycleId));
    return Number.isNaN(when.getTime()) ? null : when;
  };
  return { hod: at('hod_fallback_at'), buceo: at('bu_fallback_at') };
}

/**
 * Each leader's lines at `now`, by account, and who has people ready to appraise today with that right switched off. Both are
 * empty while the Grade H email is off or skipped today.
 */
export async function gradehLeadLines(tx: Tx, tenantId: string, cycleId: string, now: Date, userId?: string) {
  const lines = new Map<string, GradehLeadLine[]>();
  const roleOff = new Set<string>(), out = { lines, roleOff };
  const day = todayInKualaLumpur(now);
  if (!(await emailKindOn(tx, tenantId, 'gradeh_reminder')) || (await skipReason(tx, tenantId, 'gradeh', day))) return out;
  const found = await everyGradehLeader(tx, tenantId, now, userId);
  if (found?.cycle.id !== cycleId) return out;
  if (appraisingDay(found, day, now)) {
    const closes = found.policy.windows.gradeh_lm?.closesAt;
    const rows = await tx.execute<{ user_id: string; people: number; role_off: boolean }>(sql`SELECT *
      FROM app.onehr_gradeh_reminder_appraisers(${cycleId}::uuid, ${userId ?? null}::uuid, ${found.chair ?? null}::uuid)`);
    for (const r of rows) {
      if (r.role_off) roleOff.add(r.user_id);
      else lines.set(r.user_id, [{ kind: 'lm', people: r.people, closesAt: closes ? new Date(closes) : null }]);
    }
  }
  const noted = await notedOn(tx, tenantId, day);
  const progress = {
    hod: (await emailKindOn(tx, tenantId, GH_PROG_KIND.hod)) && !(await skipReason(tx, tenantId, SKIP_KEY.hod, day)),
    buceo: (await emailKindOn(tx, tenantId, GH_PROG_KIND.buceo)) && !(await skipReason(tx, tenantId, SKIP_KEY.buceo, day)),
  };
  for (const c of found.candidates) {
    if (readyNoted(noted, c) || (progress[c.kind] && !c.stopped && c.days.has(day))) continue;
    const mine = c.lines(day, now);
    if (mine.length) lines.set(c.userId, [...(lines.get(c.userId) ?? []), ...mine]);
  }
  return out;
}
