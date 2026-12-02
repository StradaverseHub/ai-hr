'use server';
import { getSession } from '@/lib/session';
import { RewardAccessUserError, saveRewardAccessUser } from '@/packs/rewards/access-users';

/** Board b47378d2 — the Users table's Add / Edit form. The service re-checks authority, the self rule, the scope and the
 * last-holder guard on every call and records the change in Activity. Saves keep the frame: the action answers with a
 * value and the client redraws the page below the shared layouts (lib/action-navigation.ts redrawPageKeepingFrame). */
export async function saveRewardAccessUserAction(input: unknown) {
  try {
    await saveRewardAccessUser(await getSession(), input);
    return { ok: true as const };
  } catch (error) {
    if (error instanceof RewardAccessUserError) return { ok: false as const, error: error.code, role: error.role };
    return { ok: false as const, error: 'system' as const, role: null };
  }
}
