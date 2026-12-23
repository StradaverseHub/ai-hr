/**
 * Names of the people who acted on Testing records (published, confirmed, ran, last edited). A Testing assignment grants no
 * Person access; board 0bf0b3f9 follow-up: since 10360 a company-scoped reader no longer reads those people's rows, so the
 * ids of the history rows this reader already loaded are named through the names-only app.actor_display_names, in one call.
 */
import type { SessionContext, Tx } from '../db/client';
import { TestingRefusal } from '../lib/system-testing/model';
import { actorDisplayNamesTx } from './actor-display-names';

export async function testingActorNamesTx(tx: Tx, _ctx: SessionContext, userIds: readonly (string | null)[]) {
  const ids = [...new Set(userIds.filter((id): id is string => id !== null))];
  if (ids.length > 1000) throw new TestingRefusal('limit');
  if (!ids.length) return new Map<string, string | null>();
  const names = await actorDisplayNamesTx(tx, ids);
  return new Map<string, string | null>(ids.map(id => [id, names.get(id.toLowerCase()) ?? null]));
}
