// The two 70-20-10 check-in rows of "Your next step": the person's own, then the ones a line manager has to read.
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadAccess } from './access-store';
import { readMyIdp27Checkin } from './idp27-checkin-service';
import { dayFull } from './idp27-checkin-model';
import { idp27FeedbackAction } from './idp27-feedback-service';

export type CheckinRow = { key: string; title: string; line: string; dueText: string | null; href: string; button: string };

/** Neither row shows to an admin; the person's own also needs Career Plan in their user role. */
export async function idp27DashboardRows(session: SessionContext): Promise<CheckinRow[]> {
  const may = await withPerformanceTenant(session, async (tx) => {
    const access = await loadAccess(tx, session);
    return { admin: access.isSuper || access.adminItems.size > 0, own: access.module('idp') };
  });
  if (may.admin) return [];
  const [mine, team] = await Promise.all([may.own ? readMyIdp27Checkin(session) : null, idp27FeedbackAction(session)]);
  const rows: CheckinRow[] = [];
  const now = mine?.now;
  if (mine && now && !now.submittedOn && now.asked.length && !now.shut) {
    const n = now.asked.length;
    rows.push({
      key: 'idp27-own', title: `Your Q${now.q} IDP check-in`,
      line: `${n} item${n === 1 ? '' : 's'} of your ${mine.year} development plan · until ${dayFull(now.due)}`, dueText: null,
      href: '/performance/my/checkin27', button: now.revision > 0 ? 'Continue your AI check-in' : 'Start your AI check-in',
    });
  }
  if (team) rows.push({ key: 'idp27-team', title: team.title, line: team.sub, dueText: team.due, href: team.href, button: team.button });
  return rows;
}
