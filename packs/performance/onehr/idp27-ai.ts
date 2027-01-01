/**
 * The one way to a model for the 2027 plan and check-in words. Free text may only reach a provider through a named
 * contract that the repository owner has reviewed, and none exists for these yet: so there is no model here, AI reads
 * as off, and both forms work by hand. Wiring a reviewed contract into `idp27Model` is all that turns them on.
 */
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { RequestBudgetExceeded, takeRequestBudget } from '../../../lib/request-budget';
import { assessmentAiFeatureEnabledTx } from './ai-settings';

export type Idp27Model = (ask: { system: string; user: string; maxTokens: number; timeoutMs: number }) => Promise<string>;

export const IDP27_PER_MINUTE = 6;
export const IDP27_TIMEOUT_MS = 25_000;

async function reviewedModel(_session: SessionContext): Promise<Idp27Model | null> {
  return null;
}

/** Null when Performance AI is switched off, no reviewed model is wired, or the switch cannot be read: both pages work by hand. */
export async function idp27Model(session: SessionContext): Promise<Idp27Model | null> {
  try {
    const on = await withPerformanceTenant(session, (tx) => assessmentAiFeatureEnabledTx(tx, session, 'pm'));
    return on ? await reviewedModel(session) : null;
  } catch (error) {
    console.error('Plan suggestions left off', error instanceof Error ? error.name : 'unknown');
    return null;
  }
}

/** Counted before the call, so a failed or slow one counts too. False when this minute is used up. */
export async function takeIdp27Turn(session: SessionContext, use: 'draft' | 'suggest'): Promise<boolean> {
  try {
    await takeRequestBudget(['performance-idp27', use, session.tenantId, session.userId!], IDP27_PER_MINUTE, 60);
    return true;
  } catch (e) {
    if (e instanceof RequestBudgetExceeded) return false;
    throw e;
  }
}

/** The first JSON object in a reply, or null. */
export function replyObject(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}
