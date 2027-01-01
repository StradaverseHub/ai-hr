/** The one reader of the Executive Chairman's seat (OneHR `_chair_state`): its own file, so any service can ask it. */
import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { chairAbilityOff, chairBarred, NO_CHAIR, type ChairSeat } from './chair-model';
import { chairOn } from './core-live-result';

export type Env = Readonly<Record<string, string | undefined>>;

/** Who holds the seat and which switches are on, for every reader. Nobody, and every switch off, while the view is off. */
export async function chairState(tx: Tx, env: Env = process.env): Promise<ChairSeat> {
  if (!chairOn(env)) return NO_CHAIR;
  const [row] = await tx.execute<{ s: ChairSeat }>(sql`select app.onehr_chair_state() as s`);
  return row?.s ?? NO_CHAIR;
}

/** `_chair_norev_id(db, 'competency')`: the Chairman's Year-End person id while his Competency switch is off, else null.
 * The calculation login may ask it too. */
export async function chairUnreviewedId(tx: Tx, env: Env = process.env): Promise<number | null> {
  if (!chairOn(env)) return null;
  const [row] = await tx.execute<{ id: number | null }>(sql`select app.onehr_ye_chair_unreviewed() as id`);
  return row?.id ?? null;
}

/** The same state inside a larger statement: null while the view is off. */
export const chairStateSql = (env: Env = process.env): SQL => (chairOn(env) ? sql`app.onehr_chair_state()` : sql`null::jsonb`);

/** The people who may not moderate this review: `chairBarred` for its subject and stored reviewer. */
export async function reviewChairBarred(tx: Tx, reviewId: string): Promise<string[]> {
  const seat = await chairState(tx);
  if (!seat.chair || seat.moderate) return [];
  const [r] = await tx.execute<{ subject: string; manager: string | null }>(sql`select employment_id as subject,
    app.onehr_review_header(review_id)->>'reviewerEmploymentId' as manager from public.performance_onehr_review where review_id = ${reviewId}::uuid`);
  return r ? chairBarred(seat, r.subject, r.manager) : [];
}

/** Whether one of these employments is the session's own. */
export async function ownsAny(tx: Tx, ids: readonly string[]): Promise<boolean> {
  for (const id of ids) {
    const [own] = await tx.execute<{ ok: boolean | null }>(sql`select app.onehr_own_employment(${id}::uuid) as ok`);
    if (own?.ok) return true;
  }
  return false;
}

/** The session is the Executive Chairman, and his own switch behind this ability is off (`_chair_off_ability`). */
export async function chairSwitchedOff(tx: Tx, ability: string): Promise<boolean> {
  const seat = await chairState(tx);
  return chairAbilityOff(seat, seat.chair, ability) && ownsAny(tx, [seat.chair!]);
}
