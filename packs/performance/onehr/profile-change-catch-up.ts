/**
 * The nightly catch-up: whoever's copy in OneHR differs from Personnel's facts is followed now, whatever left it behind
 * (a refusal while Performance was off, a renamed unit or grade, a one-off script). One transaction a person, on the
 * nightly run's own connection. A person who cannot move keeps one open line for the Performance admin, in the plain
 * words of the refusal, cleared once they no longer need it.
 */
import { sql } from 'drizzle-orm';
import type { SessionContext, withTenant } from '../../../db/client';
import { ProfileChangeRefused } from './profile-change-follow-service';
import { followProfileNowTx } from './profile-change-store';

export interface ProfileCatchUp { followed: number; refused: number; failed: number }

/** `movements`: the scheduled movements that failed tonight, by employment. */
export async function catchUpProfiles(
  ctx: SessionContext, movements: ReadonlyMap<string, unknown>, runTransaction: typeof withTenant,
): Promise<ProfileCatchUp> {
  const result: ProfileCatchUp = { followed: 0, refused: 0, failed: 0 };
  const still = new Set(movements.keys());
  const refuse = async (employmentId: string, words: string) => {
    still.add(employmentId);
    result.refused += 1;
    await runTransaction(ctx, (tx) => tx.execute(sql`SELECT app.onehr_profile_note_refusal(${employmentId}::uuid, ${words})`));
  };
  const behind = await runTransaction(ctx, async (tx) =>
    (await tx.execute(sql`SELECT employment_id AS id FROM app.onehr_profile_behind()`)) as unknown as { id: string }[]);
  for (const { id } of behind) {
    // Their refused movement is noted below: it is the one waiting.
    if (movements.get(id) instanceof ProfileChangeRefused) continue;
    try {
      const missing = await runTransaction(ctx, (tx) => followProfileNowTx(tx, ctx, id));
      if (missing.length) await refuse(id, `No OneHR unit has this name: ${missing.join(', ')}.`);
      else result.followed += 1;
    } catch (error) {
      still.add(id);
      if (error instanceof ProfileChangeRefused) await refuse(id, error.message);
      else {
        result.failed += 1;
        console.warn(`profile-catch-up: employment ${id} could not be followed (${error instanceof Error ? error.name : 'error'}).`);
      }
    }
  }
  for (const [id, error] of movements) if (error instanceof ProfileChangeRefused) await refuse(id, error.message);
  const kept = JSON.stringify([...still]);
  await runTransaction(ctx, (tx) => tx.execute(
    sql`SELECT app.onehr_profile_settle_refusals(ARRAY(SELECT v::uuid FROM jsonb_array_elements_text(${kept}::jsonb) v))`));
  return result;
}
