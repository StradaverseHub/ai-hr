/** Migration 7770 (board 02b53b36) replaces eight Personnel readers with their leaver-aware bodies. The oracle tests
 * that restore older Personnel owners (test/personnel-overview-equivalence.test.ts,
 * test/personnel-private-search-equivalence.test.ts, test/performance/personnel-search-scale.test.ts) re-apply only
 * the migrations they test (5020 or 5121, then 5696), which leaves those readers at their pre-7770 bodies for every
 * later file in the same worker database. This re-installs 7770's reviewed bodies: every statement after its
 * predecessor check (which an oracle's replay state does not meet), and returns the installed digests. */
import {readFileSync} from 'node:fs';
import {owner} from '../harness';

export const PERSONNEL_LEAVER_MIGRATION = '7770_personnel_leaver_display_day';
const text = () => readFileSync(new URL('../../db/migrations/' + PERSONNEL_LEAVER_MIGRATION + '.sql', import.meta.url), 'utf8');

/** The reviewed predecessor and replacement md5 of every reader 7770 replaces, from its predecessor check. */
export function personnelLeaverReviewedDigests() {
  return [...text().matchAll(/\('(app\.[a-z_]+\([^']*\))','([0-9a-f]{32})','([0-9a-f]{32})','[^']*'\)/g)]
    .map(match => ({signature: match[1], before: match[2], after: match[3]}));
}

/** The installed md5 of each reader 7770 replaces, by signature. */
export async function personnelLeaverInstalledDigests() {
  const rows = await owner.client<{signature: string; digest: string}[]>`select x.signature,md5(p.prosrc) as digest
    from unnest(${personnelLeaverReviewedDigests().map(row => row.signature)}::text[]) x(signature)
    join pg_proc p on p.oid=to_regprocedure(x.signature)`;
  return Object.fromEntries(rows.map(row => [row.signature, row.digest]));
}

export async function installPersonnelLeaverOwners() {
  const statements = text().split('--> statement-breakpoint').slice(1);
  await owner.client.begin(async tx => { for (const statement of statements) await tx.unsafe(statement).simple(); });
  return personnelLeaverInstalledDigests();
}
