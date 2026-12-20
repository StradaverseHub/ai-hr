/** Board e87723c4 — a review's merit facts for the calculation (migration 8130, app.reward_unit_merit):
 *  - `version`: the Matrices merit version the review is bound to (taken at creation; a draft review not yet released
 *    follows each newly activated version; a released review keeps its version). NULL: the review keeps the merit
 *    matrix in its own policy (every review created before 8130, or while the year had no active version);
 *  - `catchUpLegacy`: the review was released before 8130 and keeps the earlier special-pool catch-up (engine
 *    `catchUp: 'cohort'`); every other review only flags catch-up candidates.
 * NULL facts (the reader is outside the review's audience, as for app.reward_unit_limit_version) keep the review's own
 * matrix and the earlier catch-up, so no amount a reader sees can move because of this change.
 * The overlay is applied to the policy the engine and the screens use, never to the stored policy or its digest. */
import type { RewardPolicy } from './model';
import type { MeritMatrix } from './matrices-model';

export type RewardMeritVersionRef = { id: string; year: number; revision: number; state: 'draft' | 'active' | 'superseded'; data: MeritMatrix };
/** 36a2e10b + a40dcebd (migration 8290): `branch`, a branch-factor review's Branch performance rating table and Data
 *  Centre YER Branch facts (packs/rewards/branch-ratings-model.ts withBranchTable); NULL keeps the review's own. */
export type RewardMeritFacts = { catchUpLegacy: boolean; version: RewardMeritVersionRef | null; branch?: import('./branch-ratings-model').RewardBranchFacts } | null;

/** The policy with the bound version's merit matrix (unchanged when the review is not bound). */
export function withBoundMerit<P extends Pick<RewardPolicy, 'meritMatrix'>>(policy: P, facts: RewardMeritFacts | undefined): P {
  const data = facts?.version?.data;
  return data ? { ...policy, meritMatrix: data } : policy;
}
/** The engine's catch-up mode for the review. */
export function rewardCatchUpMode(facts: RewardMeritFacts | undefined): 'flag' | 'cohort' {
  return !facts || facts.catchUpLegacy ? 'cohort' : 'flag';
}
/** What a review's settings show: "From Matrices · 2026 version 2", or null when the review keeps its own matrix. */
export function rewardMeritBinding(facts: RewardMeritFacts | undefined): { versionId: string; year: number; revision: number; state: RewardMeritVersionRef['state'] } | null {
  const v = facts?.version;
  return v ? { versionId: v.id, year: v.year, revision: v.revision, state: v.state } : null;
}
