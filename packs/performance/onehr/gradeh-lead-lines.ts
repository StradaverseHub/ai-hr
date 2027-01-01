// Grade H leaders' lines in Everyone's reminder (live OneHR's `_gradeh_lead_rows` and `reminder_items_email`). The pick is the
// progress email's own; a line stays only on that leader's three days, and not on a day the progress email or the ready note
// serves them.
import type { Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { skipReason } from './email-skip';
import { emailKindOn } from './email-service';
import { everyGradehLeader, notedOn, readyNoted, type GradehLeadLine } from './gradeh-progress-people';
import { GH_PROG_KIND } from './midyear-outbox-model';

const SKIP_KEY = { hod: 'gh_lp_hod', buceo: 'gh_lp_buceo' } as const;

/** Each leader's lines at `now`, by account. Empty while the Grade H email is off or skipped today. */
export async function gradehLeadLines(tx: Tx, tenantId: string, cycleId: string, now: Date, userId?: string) {
  const lines = new Map<string, GradehLeadLine[]>();
  const day = todayInKualaLumpur(now);
  if (!(await emailKindOn(tx, tenantId, 'gradeh_reminder')) || (await skipReason(tx, tenantId, 'gradeh', day))) return lines;
  const found = await everyGradehLeader(tx, tenantId, now, userId);
  if (found?.cycle.id !== cycleId) return lines;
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
  return lines;
}
