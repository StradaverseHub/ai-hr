import { createFormatter, createTranslator } from 'next-intl';
import en from '../../../i18n/filled/en';
import ms from '../../../i18n/filled/ms';
import zh from '../../../i18n/filled/zh';
import vi from '../../../i18n/filled/vi';
import ta from '../../../i18n/filled/ta';
import th from '../../../i18n/filled/th';
import { ownStepNote } from './performance-home-lead';
import { askWords } from './yearend-ask-words';
import { yearendAskSuggestions } from './yearend-ask-model';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { isModuleEnabled } from '../../../core/entitlements';
import { loadAccess } from './access-store';
import { getPerformanceHome } from './performance-home-service';
import type { PerformanceHomeView } from './performance-home-model';
import { yearendAskContext } from './yearend-ask-context';
import type { YearendAskContext } from './yearend-ask-model';

/** A part switched off for the person's user role has no way in: the access rule is asked before any card is built. */
async function contextOf(ctx: SessionContext, view: PerformanceHomeView) {
  const access = await withPerformanceTenant(ctx, (tx) => loadAccess(tx, ctx));
  return yearendAskContext(view, (key) => access.module(key), isModuleEnabled(ctx, 'support_tickets'));
}

/** The viewer's own, read now. */
export async function getYearendAskContext(ctx: SessionContext, scopeIds: string[] | undefined, now = new Date()): Promise<YearendAskContext> {
  return contextOf(ctx, await getPerformanceHome(ctx, scopeIds, now));
}

const DICTIONARIES = { en, ms, zh, vi, ta, th };

/** The panel as it opens: one line from the agent and the questions to try. No model call, nothing counted. */
export async function getYearendAskOpening(ctx: SessionContext, scopeIds: string[] | undefined, locale = 'en', now = new Date()): Promise<{ lead: string; suggestions: string[] }> {
  if (!ctx.userId) throw Error('Sign in to ask about your Performance record.');
  const known = locale in DICTIONARIES ? (locale as keyof typeof DICTIONARIES) : 'en';
  const agent = createTranslator({ locale: known, messages: DICTIONARIES[known], namespace: 'performanceDashboard.agent' }) as unknown as Parameters<typeof ownStepNote>[1];
  const format = createFormatter({ locale: known, timeZone: 'UTC' });
  const t = askWords(known);
  const view = await getPerformanceHome(ctx, scopeIds, now);
  const context = await contextOf(ctx, view);
  const hi = view.firstName ? agent('hi', { name: view.firstName.replace(/\.+$/, '') }) : agent('hiPlain');
  const note = context.mode !== 'running' || !context.cycle ? t('noCycle')
    : ownStepNote(view, agent, (iso) => format.dateTime(new Date(iso), { day: 'numeric', month: 'short', timeZone: 'UTC' }))
      ?? (context.acts.length ? null : agent('nothing', { cycle: context.cycle.name }));
  return { lead: note ? `${hi} ${note}` : hi, suggestions: yearendAskSuggestions(context, t) };
}
