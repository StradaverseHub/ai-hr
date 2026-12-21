'use server';

import { getBrowserCommandSession } from '@/lib/session';
import { EfficiencyError, setStandardTime } from '@/core/teams/efficiency';

/** AI-native rebuild P1-7 — a team's standard time per kind of work (core/teams/efficiency.ts, migration 10280). Only a
 * holder of Workforce insights may set it: the service checks that from the database, and row security again. Read budget:
 * test/team-efficiency-db.test.ts. */
export type StandardTimeResult = Readonly<{ kind: 'saved' }> | Readonly<{ kind: 'refused'; reason: 'access' | 'invalid' | 'unavailable' }>;

export async function setStandardTimeAction(input: { team: unknown; kind: unknown; minutes: unknown }): Promise<StandardTimeResult> {
  let s;
  try { s = await getBrowserCommandSession(); } catch { return { kind: 'refused', reason: 'access' }; }
  try {
    await setStandardTime(s, { team: input?.team, kind: input?.kind, minutes: input?.minutes });
    return { kind: 'saved' };
  } catch (error) {
    if (error instanceof EfficiencyError) return { kind: 'refused', reason: error.code === 'not_allowed' ? 'access' : 'invalid' };
    throw error;
  }
}
