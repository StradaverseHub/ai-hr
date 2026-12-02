/** Board 5785648f: who counts as a Reward Desk user. Pure; reads the one access read (rewardAccessAdministration):
 *  per-review seats (reward_member) and whole-group grants (reward_group_role_grant via app.reward_access_group_holders).
 *  A person counts once, whatever number of seats or roles they hold. A seat counts while it is eligible (not disabled);
 *  a whole-group grant counts while it is active and its holder is eligible. Revoked or inactive people do not count. */
export type AccessUserSeat = { userId: string; disabled: boolean };
export type AccessUserGrant = { userId: string; active: boolean; eligible: boolean };
export function rewardActiveAccessUserIds(members: readonly AccessUserSeat[], wholeGroup: readonly AccessUserGrant[]): Set<string> {
  const ids = new Set<string>();
  for (const m of members) if (!m.disabled) ids.add(m.userId);
  for (const g of wholeGroup) if (g.active && g.eligible) ids.add(g.userId);
  return ids;
}
export const rewardActiveAccessUserCount = (members: readonly AccessUserSeat[], wholeGroup: readonly AccessUserGrant[]) =>
  rewardActiveAccessUserIds(members, wholeGroup).size;
