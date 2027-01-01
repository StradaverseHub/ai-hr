'use server';
/** CSF set-up. The database checks who is asking and every rule; its words are what the page shows. */
import { revalidatePath } from 'next/cache';
import { requireModule } from '@/lib/authz';
import { requireCsf } from '@/app/performance/csf/gate';
import { readCsfState } from '@/packs/strategy-scorecard/onehr/csf-gate';
import { csfSetupChange, type SetupChange } from '@/packs/strategy-scorecard/onehr/csf-setup-store';
import type { Answer } from '../signing/actions';

const text = (sent: unknown): string => (typeof sent === 'string' ? sent : '');
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const NOT_READ: Answer = { ok: false, message: 'Reload the page and try again. Nothing was changed.' };

/** What the page sent, as one change; null when it is not one. */
function changeOf(sent: SetupChange): SetupChange | null {
  const op = sent?.kind === 'coordinator' || sent?.kind === 'role' ? (sent.op === 'remove' ? 'remove' : 'add') : 'add';
  if (sent?.kind === 'year') return Number.isInteger(sent.fy) ? { kind: 'year', fy: sent.fy } : null;
  if (sent?.kind === 'date') {
    return Number.isInteger(sent.fy) && UUID.test(text(sent.unit))
      ? { kind: 'date', fy: sent.fy, unit: sent.unit, which: sent.which === 'close' ? 'close' : 'open', day: text(sent.day), seen: text(sent.seen) } : null;
  }
  if (sent?.kind === 'coordinator') {
    return UUID.test(text(sent.unit)) && Array.isArray(sent.seen) && sent.seen.every(Number.isInteger)
      ? { kind: 'coordinator', op, unit: sent.unit, code: text(sent.code), seen: [...sent.seen] } : null;
  }
  return sent?.kind === 'role' ? { kind: 'role', op, role: sent.role === 'owner' ? 'owner' : 'coord', code: text(sent.code) } : null;
}

async function run(sent: SetupChange, doIt: boolean): Promise<Answer> {
  const session = await requireModule('performance');
  await requireCsf(session, '/admin/csf/plan', 'POST');
  const change = changeOf(sent);
  if (!change || (change.kind === 'date' && !(await readCsfState(session)).full)) return NOT_READ;
  const res = await csfSetupChange(session, change, doIt);
  if (doIt) revalidatePath('/performance/csf/setup');
  return res;
}

/** Before the confirm box: who and what, or why it is refused. Saves nothing. */
export async function askCsfSetup(change: SetupChange): Promise<Answer> {
  return run(change, false);
}

export async function saveCsfSetup(change: SetupChange): Promise<Answer> {
  return run(change, true);
}
