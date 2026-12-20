'use server';

import { revalidatePath } from 'next/cache';
import { getBrowserCommandSession } from '@/lib/session';
import { isAdmin } from '@/lib/authz-model';
import { confirmStartRun, discardStartRun, prepareStartRun, type StartRunPrepared, type StartRunResult } from '@/core/change-cards/start-run';

/** AI-native rebuild P1-5 — the Payroll team's "Hand over" card on AI Centre › Operations › Teams
 * (./start-run-card.tsx). Preparing changes nothing; confirming opens a draft payroll run through the checkpoint. The
 * session is the person's own cookie login, never anything posted. What is posted is only data: the company and month
 * are checked by the payroll service's own rules, and the token opens for this login alone
 * (core/change-cards/start-run.ts). Read budget: test/start-run-card-db.test.ts measures all three. */
const REFUSED = { kind: 'refused', reason: 'access' } as const;
async function administrator() {
  try {
    const s = await getBrowserCommandSession();
    return s.userId && !s.agent && isAdmin(s) ? s : null;
  } catch { return null; }
}

export async function prepareStartRunAction(input: { companyId: unknown; payPeriod: unknown }): Promise<StartRunPrepared> {
  const s = await administrator();
  return s ? prepareStartRun(s, { companyId: input?.companyId, payPeriod: input?.payPeriod }) : REFUSED;
}

export async function confirmStartRunAction(input: { token: unknown }): Promise<StartRunResult> {
  const s = await administrator();
  if (!s) return REFUSED;
  const result = await confirmStartRun(s, input?.token);
  if (result.kind === 'done') revalidatePath('/control-tower/teams');
  return result;
}

export async function discardStartRunAction(input: { token: unknown }): Promise<StartRunResult> {
  const s = await administrator();
  return s ? discardStartRun(s, input?.token) : REFUSED;
}
