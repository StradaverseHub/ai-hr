import * as read from './yearend-tbox-round2-read-service';
import type { JoinRow, R2Row } from './yearend-tbox-round2-model';

// Year-End slice 3b-3 part 2a: the in-memory `ReadStore` (as MemoryRound2Store is for the write service). It only SUPPLIES ROWS; the population
// rule (facts + outer filter) is `read.populationFacts` / `read.populationCountsFrom`, shipped in the service. The other reads here (rounds,
// locks, releases, pat, windows) are the SQL's twins, pinned by the replay and the sweep's 'W' mutants (which mutate THIS file's text).
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const DEFAULT_CONFIRMED = '2020-01-01';
/** SQLite INTEGER affinity (users.job_grade): numeric-looking text (' 13', '12.0', '1e1') is stored as the number; anything else stays text. */
export function integerAffinity(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const t = v.replace(/^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g, '');
  return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) ? Number(t) : v;
}
const COLS: Record<string, string[]> = {
  tb_rounds: ['id', 'period_id', 'cycle_id', 'business_group', 'company', 'forecast_pct', 'actual_pct', 'curve_before', 'curve_after', 'r1_taken_at', 'actual_set_at', 'actual_set_by',
    'actual_remark', 'mode', 'opened_at', 'opened_by', 'remark', 'due_at', 'cleared_bg_lock', 'emailed_at', 'reminded_at', 'locked_at', 'locked_by'],
  tb_round1_marks: ['round_id', 'subject_id', 'perf_band', 'pot_band', 'category'],
  talent_box_bu_locks: ['id', 'period_id', 'cycle_id', 'business_group', 'company', 'locked_at', 'locked_by'],
};
const full = (cols: string[], r: Row): Row => Object.fromEntries(cols.map((c) => [c, r[c] !== undefined ? r[c] : c === 'cleared_bg_lock' ? 0 : null]));
const byCompany = (a: Row, b: Row): number => (a.company < b.company ? -1 : a.company > b.company ? 1 : 0);
export class MemoryReadStore implements read.ReadStore {
  t: Record<string, Row[]> = {};
  constructor(world: Record<string, Row[]>, private seed: Record<string, Row[]>) {
    for (const n of ['users', 'cycles', 'calib_unit_joins', 'app_settings', 'pm_pbt_achievement', 'pm_calibration_sessions', 'calibration_sessions', 'leader_releases', 'result_releases',
      'talent_releases', 'cycle_exclusions', 'offline_results', 'cycle_participants', 'cycle_windows', 'user_roles', 'user_role_modules']) this.t[n] = [...(seed[n] ?? []), ...(world[n] ?? [])].map((r) => ({ ...r }));
    for (const n of Object.keys(COLS)) this.t[n] = (world[n] ?? []).map((r) => full(COLS[n], r));
    for (const u of this.t.users) { if ('job_grade' in u) u.job_grade = integerAffinity(u.job_grade); if (u.is_demo === undefined) u.is_demo = 0; if (!("confirmation_date" in u) && !("user_role_id" in u)) u.confirmation_date = DEFAULT_CONFIRMED; }
    this.fillIds('tb_rounds'); this.fillIds('talent_box_bu_locks');
  }
  fillIds(n: string): void { let top = Math.max(0, ...this.t[n].map((r) => (typeof r.id === 'number' ? r.id : 0))); for (const r of this.t[n]) if (r.id === null) r.id = ++top; }
  async populationCounts(bg: string): Promise<ReadonlyMap<string, number>> {
    return read.populationCountsFrom(this.t.users, read.populationFacts(this.t as unknown as read.PopulationTables), bg);
  }
  async patByCompany(pid: number, bg: string): Promise<ReadonlyMap<string, number | null>> {
    const m = new Map<string, number | null>();
    for (const r of this.t.pm_pbt_achievement) if (r.cycle_id === pid && r.business_group === bg && (r.company ?? '') !== '') m.set(r.company, r.achievement_pct);
    return m;
  }
  async roundsOfBg(pid: number, bg: string): Promise<readonly R2Row[]> { return this.t.tb_rounds.filter((r) => r.period_id === pid && r.business_group === bg).sort(byCompany) as R2Row[]; }
  async anyBgceoRound(pid: number, bg: string): Promise<boolean> { return this.t.tb_rounds.some((r) => r.period_id === pid && r.business_group === bg && r.mode === 'bgceo'); }
  async wholeLocked(pid: number, cid: number | null, bg: string): Promise<boolean> {
    const lk = (tbl: string, c: number | null): boolean => c !== null && this.t[tbl].some((r) => r.cycle_id === c && r.tier === 'bgceo' && r.scope_key === bg && r.locked_at !== null && r.locked_at !== undefined);
    return lk('pm_calibration_sessions', pid) && lk('calibration_sessions', cid);
  }
  async releasedCompanies(pid: number, cid: number | null, bg: string): Promise<ReadonlySet<string>> {
    const ids = new Set<number>();
    for (const tbl of ['leader_releases', 'result_releases', 'talent_releases']) for (const r of this.t[tbl]) if ((r.cycle_id === pid || (cid !== null && r.cycle_id === cid)) && this.t.users.some((u) => u.id === r.subject_id && u.business_group === bg)) ids.add(r.subject_id);
    return new Set(this.t.users.filter((u) => ids.has(u.id)).map((u) => u.company || ''));
  }
  async roundsById(ids: readonly number[]): Promise<readonly R2Row[]> { return this.t.tb_rounds.filter((r) => ids.includes(r.id)) as R2Row[]; }
  async marksOf(ids: readonly number[]): Promise<readonly read.Mark[]> { return this.t.tb_round1_marks.filter((m) => ids.includes(m.round_id)) as read.Mark[]; }
  async joinRows(): Promise<readonly JoinRow[]> { return this.t.calib_unit_joins as JoinRow[]; }
  async buLockCompanies(pid: number, bg: string): Promise<readonly string[]> { return this.t.talent_box_bu_locks.filter((r) => r.period_id === pid && r.business_group === bg).map((r) => r.company); }
  async settings(keys: readonly string[]): Promise<Readonly<Record<string, string | null>>> {
    return Object.fromEntries(keys.map((k) => [k, this.t.app_settings.find((s) => s.key === k)?.value ?? null]));
  }
  async windowRow(cid: number, cell: string): Promise<{ opens_at: string | null; closes_at: string | null } | null> {
    const rows = this.t.cycle_windows.filter((r) => r.cycle_id === cid && r.cell === cell);
    return rows.length ? rows[rows.length - 1] as never : null;
  }
  async userRow(id: number): Promise<{ full_name: string | null; role: string | null } | null> {
    const u = this.t.users.find((x) => x.id === id);
    return u ? { full_name: u.full_name ?? null, role: u.role ?? null } : null;
  }
  async cycleOpenByDate(cid: number): Promise<boolean> { const c = this.t.cycles.find((x) => x.id === cid); return !!(c && c.open_by_date); }
  exec(sql: string): void {
    if (sql === 'DELETE FROM tb_rounds') { this.t.tb_rounds = []; return; }
    const mg = /^UPDATE cycles SET min_job_grade=(\d+) WHERE id=(\d+)$/.exec(sql);
    if (mg) { for (const c of this.t.cycles) if (c.id === Number(mg[2])) c.min_job_grade = Number(mg[1]); return; }
    const m = /^INSERT INTO tb_rounds\((.*?)\) VALUES \((.*)\)$/.exec(sql);
    if (!m) throw new Error(`unsupported exec: ${sql}`);
    const cols = m[1].split(',').map((s) => s.trim());
    const vals = m[2].split(/,\s*(?=(?:[^']*'[^']*')*[^']*$)/).map((s) => (s.startsWith("'") ? s.slice(1, -1) : Number(s)));
    this.t.tb_rounds.push(full(COLS.tb_rounds, Object.fromEntries(cols.map((c, i) => [c, vals[i]]))));
  }
}
