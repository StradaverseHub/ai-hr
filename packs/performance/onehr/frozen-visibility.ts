import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import type { FrozenResult } from './model';

/**
 * WP-E (E-1) — which frozen components a reader outside the person's own projection may show.
 *
 * The row's id and dates stay readable to the line manager under RLS (onehr_result_read), because several
 * services use "can I see the frozen row" as their is-it-frozen guard. What the result says comes only from
 * app.onehr_frozen_results (12180), already masked for the reader: a cycle administrator reads every band; a
 * leader reads a band once it is released to leaders (business group CEOs and group chiefs at once); anyone
 * else none. The person reads their own through app.onehr_result_card.
 * The decision is app.onehr_frozen_visible (0665).
 */
export type FrozenVisibility = { performance: boolean; potential: boolean; talent: boolean };
const NONE: FrozenVisibility = { performance: false, potential: false, talent: false };

export async function frozenVisibilityTx(tx: Tx, reviewIds: readonly string[]): Promise<Map<string, FrozenVisibility>> {
  const unique = [...new Set(reviewIds)].sort();
  if (!unique.length) return new Map();
  const rows = await tx.execute<{ id: string; value: FrozenVisibility | null }>(
    sql`select q.id, app.onehr_frozen_visible(q.id) as value from unnest(array[${sql.join(unique.map((id) => sql`${id}::uuid`), sql`, `)}]::uuid[]) as q(id) order by q.id`,
  );
  return new Map(rows.map((r) => [r.id, r.value ?? NONE]));
}

export async function frozenVisibilityOneTx(tx: Tx, reviewId: string): Promise<FrozenVisibility> {
  return (await frozenVisibilityTx(tx, [reviewId])).get(reviewId) ?? NONE;
}

export type FrozenRow = {
  reviewId: string; id: string; /** The record's checksum, for an administrator of the cycle only. */ digest: string | null; frozenAt: Date | string;
  performanceReleasedAt: Date | string | null; potentialReleasedAt: Date | string | null;
  talentReleasedAt: Date | string | null; feedbackReleasedAt: Date | string | null;
  result: Pick<FrozenResult, 'performance' | 'potential' | 'talent' | 'performanceSource' | 'potentialSource' | 'feedback' | 'anonymousFeedback'>;
};

/** Frozen results the caller may read as an administrator or line manager, masked by app.onehr_frozen_results. */
export async function frozenResultsTx(tx: Tx, reviewIds: readonly string[], withFeedback = false): Promise<FrozenRow[]> {
  const unique = [...new Set(reviewIds)].sort();
  if (!unique.length) return [];
  return [...await tx.execute<FrozenRow>(
    sql`select review_id as "reviewId", id, digest, frozen_at as "frozenAt", performance_released_at as "performanceReleasedAt", potential_released_at as "potentialReleasedAt", talent_released_at as "talentReleasedAt", feedback_released_at as "feedbackReleasedAt", result from app.onehr_frozen_results(array[${sql.join(unique.map((id) => sql`${id}::uuid`), sql`, `)}]::uuid[], ${withFeedback}) order by review_id`,
  )];
}
