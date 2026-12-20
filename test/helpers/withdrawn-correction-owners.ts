/** Migration 8160 (boards 43b22d5e + 63a82cd0) adds the withdrawn-correction exclusion to six SQL readers, re-created
 * from their installed definitions. Oracle tests earlier in the same worker database can leave some of those readers at
 * older bodies (test/personnel-overview-equivalence.test.ts and the other 5121/5020 oracles re-install 7770's bodies;
 * test/personnel-typed-filter-fields-db.test.ts replays 2701 over a stripped predecessor). This puts every reader back
 * on its head body before a test that depends on 8160: 5696 (bounds any reader that lost its in-force bound, skips the
 * rest), 7770's reviewed bodies, then 8160 (adds the exclusion where it is missing, skips the rest). */
import {readFileSync} from 'node:fs';
import {owner} from '../harness';
import {installPersonnelLeaverOwners} from './personnel-leaver-owners';

export const WITHDRAWN_CORRECTIONS_MIGRATION = '8160_movement_withdrawn_corrections';
const migrationText = (tag: string) => readFileSync(new URL('../../db/migrations/' + tag + '.sql', import.meta.url), 'utf8');
export const withdrawnCorrectionsMigrationText = () => migrationText(WITHDRAWN_CORRECTIONS_MIGRATION);

/** The six readers 8160 rewrites and how many withdrawn-correction exclusions each carries at head (two per bounded read). */
export const WITHDRAWN_CORRECTION_READERS = [
  ['app.company_org_employment_company(uuid,date)', 2],
  ['app._personnel_employment_tags(uuid[],date)', 2],
  ['app.personnel_overview_facts(date,uuid[])', 2],
  ['app.personnel_overview_filter_fields(date,uuid[])', 2],
  ['app.personnel_overview_narrow_rows(date,uuid[])', 2],
  ['app.information_report_records(text,uuid,text)', 6],
] as const;

export async function restoreWithdrawnCorrectionReaders() {
  await owner.client.unsafe(migrationText('5696_information_correction_latest_saved')).simple();
  await installPersonnelLeaverOwners();
  await owner.client.unsafe(withdrawnCorrectionsMigrationText()).simple();
}

/** How many withdrawn-correction exclusions each installed reader carries. */
export async function installedWithdrawnExclusions() {
  const rows = await owner.client<{signature: string; n: number}[]>`select x.signature,
    (length(pg_get_functiondef(to_regprocedure(x.signature)))-length(replace(pg_get_functiondef(to_regprocedure(x.signature)),'employment.information.correction-withdrawn','')))/length('employment.information.correction-withdrawn') as n
    from unnest(${WITHDRAWN_CORRECTION_READERS.map(([signature]) => signature)}::text[]) x(signature)`;
  return Object.fromEntries(rows.map(row => [row.signature, Number(row.n)]));
}
