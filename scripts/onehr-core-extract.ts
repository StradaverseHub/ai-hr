/**
 * Performance Core slice F — the OneHR extract.
 *
 * Reads a OneHR SQLite file READ ONLY (node:sqlite, `readOnly: true`) and writes slice B's import file:
 *  - the 2026 history: released final bands (OneHR `released_final_band`, app.py:43279 at cc994df2), never past talent;
 *  - the 2027 KPI lines of every person whose 2027 setting is done (OneHR `S27_DONE_STATES`, app.py:68836).
 * People are matched to ai-hr employments by EXACT Employee ID (case-sensitive, never a prefix or LIKE) through an ID
 * map the operator exports from ai-hr (`[{ "employmentId": "...", "employeeCode": "..." }]`). An unmatched or
 * ambiguous ID is held and listed in the report (IDs and counts only; no names are read).
 *
 * The rules live in packs/performance/onehr/core-intake-import.ts (pure, tested); this file only reads the rows.
 * It selects only the columns the rules need; it never reads a name, an email or a remark.
 *
 *   node --import tsx scripts/onehr-core-extract.ts --onehr <copy.db> --id-map <map.json> --out <import.json>
 *   node --import tsx scripts/onehr-core-extract.ts --onehr <copy.db> --id-map <map.json> --dry-run
 *
 * Run it on a COPY (a `.backup`), never on OneHR's live file: a path ending `leadership360.db` is refused.
 * `--dry-run` writes nothing and prints counts only.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createRequire } from 'node:module';
import type {
  CoreImportFile, IdMapRow, OnehrCycle, OnehrKpiTarget, OnehrPin, OnehrRelease, OnehrRows, OnehrSetting27, OnehrUser,
} from '../packs/performance/onehr/core-intake-import';
import { buildCoreImport, reportCounts } from '../packs/performance/onehr/core-intake-import';

/**
 * node:sqlite (Node 22.5+) is loaded at run time: the repo's @types/node (20) has no declarations for it, and the
 * lockfile is not changed for one script. Only the read-only subset used here is typed.
 */
interface SqliteStatement { all(): unknown[] }
export interface SqliteDb { prepare(sql: string): SqliteStatement; close(): void }
type SqliteCtor = new (path: string, opts: { readOnly: boolean }) => SqliteDb;
function openReadOnly(path: string): SqliteDb {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: SqliteCtor };
  return new DatabaseSync(path, { readOnly: true });
}

/** OneHR's live file name. The extract refuses it: run on a copy. */
export const LIVE_FILE_NAME = 'leadership360.db';

function tableColumns(db: SqliteDb, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

/** A column the table may lack on an older OneHR build reads as NULL (OneHR adds each with an ALTER guard). */
function col(cols: Set<string>, name: string): string {
  return cols.has(name) ? name : `NULL AS ${name}`;
}

function all<T>(db: SqliteDb, sql: string): T[] {
  return db.prepare(sql).all() as unknown as T[];
}

/** Read the rows the rules need: ONE query a table, only the needed columns. A table OneHR has not created yet is empty. */
export function readOnehrRows(db: SqliteDb): OnehrRows {
  const has = (t: string) => tableColumns(db, t).size > 0;
  const users = all<OnehrUser>(db, 'SELECT id, employee_id FROM users WHERE employee_id IS NOT NULL');
  const cc = tableColumns(db, 'cycles');
  const cycles = all<OnehrCycle>(db, `SELECT id, code, name, ${col(cc, 'year')}, ${col(cc, 'half')}, ${col(cc, 'kind')} FROM cycles`);
  const releases = (t: string, where: string) => (has(t)
    ? all<OnehrRelease>(db, `SELECT cycle_id, subject_id, kind, released_at FROM ${t} WHERE ${where}`) : []);
  // Talent releases are never read (past talent status is never carried); leader_releases' 'talent' rows are skipped.
  const resultReleases = releases('result_releases', "kind IN ('pm','pot')");
  const leaderReleases = releases('leader_releases', "kind IN ('pm','pot')");
  const pins = has('result_pins')
    ? all<OnehrPin>(db, "SELECT cycle_id, subject_id, kind, band, stage, detail FROM result_pins WHERE kind IN ('pm','pot')") : [];
  const setting27 = has('pm_setting27')
    ? all<OnehrSetting27>(db, "SELECT cycle_id, subject_id, status, approved_at, plan_saved_at FROM pm_setting27 WHERE status IN ('approved','plan_saved')")
    : [];
  let kpiTargets: OnehrKpiTarget[] = [];
  if (has('pm_kpi_targets')) {
    const tc = tableColumns(db, 'pm_kpi_targets');
    kpiTargets = all<OnehrKpiTarget>(db, `SELECT id, cycle_id, subject_id, ${col(tc, 'seq')}, kpi_name, ${col(tc, 'description')}, weightage, `
      + `${col(tc, 'unit')}, method, ${col(tc, 'target')}, ${col(tc, 'mid_target')}, ${col(tc, 'bu_kpi_id')}, ${col(tc, 'fixed_kind')}, `
      + `${col(tc, 'fixed_label')}, ${col(tc, 'removed_at')} FROM pm_kpi_targets`);
  }
  return { users, cycles, resultReleases, leaderReleases, pins, setting27, kpiTargets };
}

/** The ID map file: an array of `{ employmentId, employeeCode }`. Anything else is refused. */
export function parseIdMap(text: string): IdMapRow[] {
  const raw: unknown = JSON.parse(text);
  if (!Array.isArray(raw)) throw new Error('The ID map must be a JSON array of { employmentId, employeeCode }.');
  return raw.map((r, i) => {
    const o = r as Record<string, unknown>;
    if (typeof o?.employmentId !== 'string' || (o.employeeCode !== null && typeof o.employeeCode !== 'string')) {
      throw new Error(`ID map row ${i + 1} needs a string employmentId and a string (or null) employeeCode.`);
    }
    return { employmentId: o.employmentId, employeeCode: o.employeeCode as string | null };
  });
}

export interface ExtractArgs { onehr: string; idMap: string; out: string | null; dryRun: boolean; historyYear: number; kpiYear: number }

export function parseArgs(argv: readonly string[]): ExtractArgs {
  const a: ExtractArgs = { onehr: '', idMap: '', out: null, dryRun: false, historyYear: 2026, kpiYear: 2027 };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    const v = () => {
      const x = argv[i + 1];
      if (x === undefined) throw new Error(`${k} needs a value.`);
      i += 1;
      return x;
    };
    if (k === '--onehr') a.onehr = v();
    else if (k === '--id-map') a.idMap = v();
    else if (k === '--out') a.out = v();
    else if (k === '--dry-run') a.dryRun = true;
    else if (k === '--history-year') a.historyYear = Number(v());
    else if (k === '--kpi-year') a.kpiYear = Number(v());
    else throw new Error(`Unknown argument ${k}.`);
  }
  if (!a.onehr || !a.idMap) throw new Error('Give --onehr <copy.db> and --id-map <map.json>.');
  if (!a.dryRun && !a.out) throw new Error('Give --out <import.json>, or --dry-run.');
  if (!Number.isInteger(a.historyYear) || !Number.isInteger(a.kpiYear)) throw new Error('Years must be whole numbers.');
  if (basename(a.onehr) === LIVE_FILE_NAME) throw new Error(`Refusing ${LIVE_FILE_NAME}: run the extract on a copy (a .backup).`);
  return a;
}

/** Run the extract. Returns the file built and the counts-only text it printed. */
export function runExtract(a: ExtractArgs): { file: CoreImportFile; text: string } {
  const db = openReadOnly(a.onehr);
  let rows: OnehrRows;
  try {
    rows = readOnehrRows(db);
  } finally {
    db.close();
  }
  const file = buildCoreImport(rows, parseIdMap(readFileSync(a.idMap, 'utf8')), { historyYear: a.historyYear, kpiYear: a.kpiYear });
  if (!a.dryRun && a.out) writeFileSync(a.out, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  return { file, text: reportCounts(file) };
}

const isMain = process.argv[1] !== undefined && /onehr-core-extract\.ts$/.test(process.argv[1]);
if (isMain) {
  try {
    const { text } = runExtract(parseArgs(process.argv.slice(2)));
    process.stdout.write(`${text}\n`);
  } catch (e) {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  }
}
