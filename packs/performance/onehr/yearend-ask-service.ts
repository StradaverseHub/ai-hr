import { createFormatter } from 'next-intl';
import en from '../../../i18n/filled/en';
import ms from '../../../i18n/filled/ms';
import zh from '../../../i18n/filled/zh';
import vi from '../../../i18n/filled/vi';
import ta from '../../../i18n/filled/ta';
import th from '../../../i18n/filled/th';
import { ownStepNote } from './performance-home-lead';
import { askWords, translator } from './yearend-ask-words';
import { yearendAskSuggestions } from './yearend-ask-model';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { isModuleEnabled } from '../../../core/entitlements';
import { loadAccess } from './access-store';
import { gradehTeamOpen } from './gradeh-appraisal-service';
import { gradehSelfOpen } from './gradeh-self-service';
import { loadTalentPoolRow } from './talent-pool-service';
import { NOTICE_KINDS, dayLead, mytTime, noticeIn } from './notice-bar';
import { nextWork } from './notice-bar-store';
import { getPerformanceHome } from './performance-home-service';
import type { PerformanceHomeView } from './performance-home-model';
import { yearendAskContext } from './yearend-ask-context';
import type { YearendAskContext } from './yearend-ask-model';

/** A part switched off for the person's user role has no way in: the access rule is asked before any card is built. */
async function contextOf(ctx: SessionContext, view: PerformanceHomeView, now: Date) {
  const { access, work } = await withPerformanceTenant(ctx, async (tx) => ({ access: await loadAccess(tx, ctx), work: await nextWork(tx) }));
  const when = work && dayLead(work.startsAt, now);
  const pool = await loadTalentPoolRow(ctx);
  return yearendAskContext(view, (key) => access.module(key), isModuleEnabled(ctx, 'support_tickets'), {
    notice: work && when ? {
      when, soon: !when.includes(' '), what: NOTICE_KINDS[work.kind].what, from: mytTime(work.startsAt), to: mytTime(work.endsAt),
      about: noticeIn(work.endsAt.getTime() - work.startsAt.getTime()), closes: work.closes,
    } : null,
    gradeh: {
      own: await gradehSelfOpen(ctx) ? '/me/performance/gradeh' : null,
      team: await gradehTeamOpen(ctx) ? '/performance/team/gradeh' : null,
    },
    talent: pool ? { href: '/performance/yearend/talent-pool', ready: pool.count !== null } : null,
  });
}

/** The viewer's own, read now. */
export async function getYearendAskContext(ctx: SessionContext, scopeIds: string[] | undefined, now = new Date()): Promise<YearendAskContext> {
  return contextOf(ctx, await getPerformanceHome(ctx, scopeIds, now), now);
}

const DICTIONARIES = { en, ms, zh, vi, ta, th };

/** The panel as it opens: one line from the agent and the questions to try. No model call, nothing counted. */
export async function getYearendAskOpening(ctx: SessionContext, scopeIds: string[] | undefined, locale = 'en', now = new Date()): Promise<{ lead: string; suggestions: string[] }> {
  if (!ctx.userId) throw Error('Sign in to ask about your Performance record.');
  const known = locale in DICTIONARIES ? (locale as keyof typeof DICTIONARIES) : 'en';
  const agent = translator({ locale: known, messages: DICTIONARIES[known], namespace: 'performanceDashboard.agent' });
  const format = createFormatter({ locale: known, timeZone: 'UTC' });
  const t = askWords(known);
  const view = await getPerformanceHome(ctx, scopeIds, now);
  const context = await contextOf(ctx, view, now);
  const hi = view.firstName ? agent('hi', { name: view.firstName.replace(/\.+$/, '') }) : agent('hiPlain');
  const note = context.mode !== 'running' || !context.cycle ? t('noCycle')
    : ownStepNote(view, agent, (iso) => format.dateTime(new Date(iso), { day: 'numeric', month: 'short', timeZone: 'UTC' }))
      ?? (context.acts.length ? null : agent('nothing', { cycle: context.cycle.name }));
  return { lead: note ? `${hi} ${note}` : hi, suggestions: yearendAskSuggestions(context, t) };
}
