'use server';
import { getSession } from '@/lib/session';
import { RewardAccessUserError, markRewardAccessReviewed, saveRewardAccessUser } from '@/packs/rewards/access-users';
import { RewardOrgError, setRewardOrgSeat } from '@/packs/rewards/organisation';

/** Board b47378d2 — the Users table's Add / Edit form. The service re-checks authority, the self rule, the scope and the
 * last-holder guard on every call and records the change in Activity. Saves keep the frame: the action answers with a
 * value and the client redraws the page below the shared layouts (lib/action-navigation.ts redrawPageKeepingFrame).
 * Board 6b85f06a: also HR Admin (Rewards) for named companies, Keep / Revoke of a Pending confirmation row, and the
 * Company CEO / BU CEO seat (kind 'org'), which is Organisation & route's one record and writer (setRewardOrgSeat). */
export async function saveRewardAccessUserAction(input: unknown) {
  try {
    if ((input as { kind?: unknown } | null)?.kind === 'org') {
      const { kind: _kind, ...seat } = input as Record<string, unknown>;
      await setRewardOrgSeat(await getSession(), seat);
      return { ok: true as const };
    }
    await saveRewardAccessUser(await getSession(), input);
    return { ok: true as const };
  } catch (error) {
    if (error instanceof RewardAccessUserError) return { ok: false as const, error: error.code, role: error.role };
    if (error instanceof RewardOrgError) {
      const code = error.code === 'replacement' ? 'lastHolder' : error.code === 'inactive' ? 'account' : error.code === 'forbidden' || error.code === 'changed' ? error.code : 'invalid';
      return { ok: false as const, error: code, role: null };
    }
    return { ok: false as const, error: 'system' as const, role: null };
  }
}

/** Board 6b85f06a: Group Rewards marks the Rewards access list as reviewed (quarterly). The database re-checks the role. */
export async function markRewardAccessReviewedAction(note: unknown) {
  try {
    await markRewardAccessReviewed(await getSession(), typeof note === 'string' ? note : undefined);
    return { ok: true as const };
  } catch (error) {
    if (error instanceof RewardAccessUserError) return { ok: false as const, error: error.code };
    return { ok: false as const, error: 'system' as const };
  }
}
