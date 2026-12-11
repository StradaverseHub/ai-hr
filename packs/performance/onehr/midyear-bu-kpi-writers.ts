/**
 * Mid-Year slice 13c-ii-a: the BU KPI writers (OneHR app.py @ cc994df2). `_bu_kpi_save_one` (55144), `_bu_kpi_add_guest` (55496),
 * `_bu_kpi_pool` (54207), `_bu_kpi_weight` (54269), `_bu_add_weight` (54609), `_bu_follow_flush` (141655), `_bu_apply_trail` (55129),
 * `_bu_kpi_unit_row` (54397), `_bu_cols` (54157), `_bu_band_of` (54171), `_leader_log` (128193), `_with_super_remark` (46576),
 * `cycle_flow27` (43379) and `_row_get` (19065), with the shared helpers of 13b / 13c-i (`jaEid`, `gradeNum`, `buKpiGuests`, `buTouch`,
 * `GradehRefusal`, the Python JSON and text helpers) reused, never copied.
 *
 * The apply itself (`_bu_kpi_apply`), the Grade H refresh, the guest refusal, the record follow, the participant filter and the display
 * label are other slices: they come in as `BuHooks`. `bindApplyHooks` adapts these writers to 13c-i's `ApplyHooks`.
 * Every function takes the one transaction through `db`; the caller commits or rolls back.
 */
import { BU_SCALE_COLS, PyFloat, fmtG, pyStr, pyStrip, type Rec } from './midyear-kpi-import-model';
import { cpCmp } from './midyear-kpi-import-classify';
import { GradehRefusal, buKpiGuests, buTouch, gradeNum, jaEid, type ApplyDb, type ApplyHooks, type Touched } from './midyear-kpi-import-apply';
import { PyError, getJ, numJ, pyIter, pyJsonDumps, pyJsonLoads, truthyJ } from './midyear-py-json';
import { pyFloatParse, pyIntOfDigits, pyIsDigit } from './midyear-py-text';
import { pyTruthy } from './source-rules';

/** The apply db plus the multi-row read the pool and the unit-row copy need. */
export type BuDb = ApplyDb & { all(sql: string, params?: unknown[]): Rec[] };

/** `_bu_kpi_apply`'s keyword arguments (the defaults: `only` None, the rest False). */
export type BuApplyOpts = { only?: number | null; remove?: boolean; lockedOk?: boolean; touched?: Touched | null; late?: boolean };

export type BuHooks = {
  /** `_req_cache()`: the request-local dict. */
  reqCache(): Map<string, boolean>;
  /** `participant_sql(prefix, module=)`: the column test that keeps only people taking part. */
  participantSql(prefix: string, module: string): string;
  /** `display_company(bg, co)`. */
  displayCompany(bg: unknown, co: unknown): string | null;
  /** `_super_remark_now()`. */
  superRemarkNow(): string | null;
  /** 54819. */
  buKpiApply(db: BuDb, me: Rec, act: Rec, s: Rec, people: Rec[], opts: BuApplyOpts): Rec;
  /** `gradeh_bu_refresh`: `[ok, why, counts]`. */
  gradehBuRefresh(db: BuDb, me: Rec, srow: Rec): [boolean, string | null, unknown];
  /** `_bu_guest_refusal`: the reason a guest cannot join, or null. */
  buGuestRefusal(db: BuDb, me: Rec, act: Rec, srow: Rec, person: Rec | null, weight: unknown, adopt: number | null): string | null | undefined;
  /** `_kpe_records_follow`: `[rebuilt, only pre-run, left]`. */
  kpeRecordsFollow(db: BuDb, me: Rec, cycleId: number, uids: number[], event: string, cap: number): [number, number, number];
};

export const LIB_NUMBER_COLS = ['rate1', 'rate2', 'rate3', 'rate4', 'rate5', 'threshold', 'target', 'multiple', 'excellence', 'weightage_default', 'spread_json'] as const;
export const BU_MID_COLS = ['mid_rate1', 'mid_rate2', 'mid_rate3', 'mid_rate4', 'mid_rate5', 'mid_threshold', 'mid_target', 'mid_multiple', 'mid_excellence'] as const;
export const BU_SAVE_COLS = ['library_id', 'category', 'unit', 'method', ...BU_SCALE_COLS, 'carriers', 'carriers_json', 'weight_mode', 'weight', 'bands_json'] as const;
/** `_RR_CAPTURE_BATCH`: records rebuilt in one request. */
export const RR_CAPTURE_BATCH = 300;

// ---- Python behaviours the writers lean on ------------------------------------------------------------------------------

const keyErr = (k: string): PyError => new PyError('KeyError', k);
const typeErr = (m: string): PyError => new PyError('TypeError', m);
/** `row["name"]`: a missing key is a KeyError, a None row a TypeError. */
const col = (r: any, k: string): any => {
  if (r === null || r === undefined) throw typeErr("'NoneType' object is not subscriptable");
  if (!Object.hasOwn(r, k)) throw keyErr(k);
  return r[k];
};
const ownGet = (r: any, k: string): any => (r !== null && r !== undefined && Object.hasOwn(r, k) ? r[k] : null);

/** `bool(x)` for a Row or dict a case or the database hands over (an empty dict is falsy). */
function truthyRec(r: unknown): boolean {
  if (r === null || r === undefined) return false;
  if (typeof r === 'object') return Object.keys(r as object).length > 0;
  return pyTruthy(r);
}

/** `_row_get(row, key, default)`: a missing key is the default; any other failure (a float, a list, a str) propagates. */
export function rowGet(row: unknown, key: string, dflt: unknown = null): any {
  if (row === null || row === undefined) throw typeErr("'NoneType' object is not subscriptable");
  if (typeof row === 'object' && !Array.isArray(row) && !(row instanceof PyFloat) && !(row instanceof Map)) {
    return Object.hasOwn(row as object, key) ? (row as Rec)[key] : dflt;
  }
  throw typeErr('indices must be integers or slices, not str');
}

/** `needle in data` for parsed JSON. */
function inData(data: unknown, needle: string): boolean {
  if (data instanceof Map) return data.has(needle);
  if (Array.isArray(data)) return data.some((x) => x === needle);
  if (typeof data === 'string') return data.includes(needle);
  throw typeErr('argument is not iterable');
}
/** `data[k] = v` for parsed JSON: only a map takes an item. */
function setItem(data: unknown, k: string, v: unknown): void {
  if (!(data instanceof Map)) throw typeErr('object does not support item assignment');
  data.set(k, v);
}
/** `len(x)` for parsed JSON. */
function pyLen(x: unknown): number {
  if (typeof x === 'string') return Array.from(x).length;
  if (Array.isArray(x)) return x.length;
  if (x instanceof Map) return x.size;
  throw typeErr('object has no len()');
}
const loadsOrEmpty = (t: unknown): any => (pyTruthy(t) ? pyJsonLoads(t as string) : new Map());

/** `"%d" % v`. */
function fmtD(v: unknown): string {
  let x: number;
  if (typeof v === 'boolean') x = v ? 1 : 0;
  else if (typeof v === 'number') x = v;
  else if (v instanceof PyFloat) x = v.v;
  else throw typeErr('%d format: a real number is required');
  if (!Number.isFinite(x)) throw new PyError('ValueError', 'cannot convert to integer');
  return String(Math.trunc(x) + 0);
}
/** `"%g" % v`. */
function fmtGv(v: unknown): string {
  if (typeof v === 'boolean') return fmtG(v ? 1 : 0);
  if (typeof v === 'number') return fmtG(v);
  if (v instanceof PyFloat) return fmtG(v.v);
  throw typeErr('must be real number');
}
const isOne = (v: unknown): boolean => v === 1 || v === true || (v instanceof PyFloat && v.v === 1);
const isZero = (v: unknown): boolean => v === 0 || v === false || (v instanceof PyFloat && v.v === 0);

// ---- 19065 / 43373 / 43379 ----------------------------------------------------------------------------------------------

/** `int(str(x).strip())`, or null for a ValueError: a sign, digits (any Unicode decimal), single underscores between digits. */
function pyIntParse(raw: string): number | null {
  let s = pyStrip(raw);
  let sign = 1;
  if (s.startsWith('+') || s.startsWith('-')) {
    if (s[0] === '-') sign = -1;
    s = s.slice(1);
  }
  if (s === '') return null;
  const parts = s.split('_');
  for (const p of parts) if (p === '' || !pyIsDigit(p) || Number.isNaN(pyIntOfDigits(p))) return null;
  const n = pyIntOfDigits(parts.join(''));
  return Number.isNaN(n) ? null : sign * n;
}
const flow27Year = (y: unknown): number | null => (typeof y === 'number' && Number.isInteger(y) ? y : null);

/** 43379: whether a cycle runs the 2027 flow (year 2027 or later). An id (int or text) is looked up once per request. */
export function cycleFlow27(db: BuDb, h: BuHooks, cycle: unknown): boolean {
  const falsy = cycle === null || cycle === undefined || cycle === false || cycle === 0 || cycle === '' ||
    (cycle instanceof PyFloat && cycle.v === 0) || (Array.isArray(cycle) && cycle.length === 0) ||
    (typeof cycle === 'object' && !(cycle instanceof PyFloat) && !Array.isArray(cycle) && Object.keys(cycle as object).length === 0);
  if (falsy) return false;
  if (typeof cycle === 'boolean') return false;
  if ((typeof cycle === 'number' && Number.isInteger(cycle)) || typeof cycle === 'string') {
    const key = pyIntParse(String(cycle));
    if (key === null) return false;
    const cache = h.reqCache();
    const k = `_f27_${key}`;
    if (!cache.has(k)) {
      const r = db.get('SELECT year FROM cycles WHERE id=?', [key]);
      const y = flow27Year(r !== undefined ? col(r, 'year') : null);
      cache.set(k, y !== null && y >= 2027);
    }
    return cache.get(k) as boolean;
  }
  const y = flow27Year(rowGet(cycle, 'year'));
  return y !== null && y >= 2027;
}

/** 54157. */
export function buCols(db: BuDb, h: BuHooks, act: unknown): readonly string[] {
  return [...BU_SCALE_COLS, ...(cycleFlow27(db, h, act) ? BU_MID_COLS : [])];
}

// ---- 54171 / 54181 / 54609 ----------------------------------------------------------------------------------------------

/** 54171: the band a grade falls in (open-ended where min or max is None), or None. */
export function buBandOf(bands: unknown, g: number | null): any {
  if (g === null || g === undefined) return null;
  for (const b of truthyJ(bands) ? pyIter(bands) : []) {
    const mn = getJ(b, 'min');
    const mx = getJ(b, 'max');
    if ((mn === null || g >= numJ(mn)) && (mx === null || g <= numJ(mx))) return b;
  }
  return null;
}

/** 54609: a weight typed for an added person as a number; 0.0 for blank, words or not finite. */
export function buAddWeight(raw: unknown): number {
  let w: number;
  try {
    w = pyFloatParse(pyStrip(pyStr(raw === null || raw === undefined ? '' : raw).replaceAll('%', '')));
  } catch (e) {
    if (e instanceof Error && e.message === 'ValueError') return 0.0;
    throw e;
  }
  return Number.isFinite(w) ? w : 0.0;
}

// ---- 54207 / 54269 ------------------------------------------------------------------------------------------------------

/** 54207: the unit's people plus the guests (by Employee ID, in the setup's group, taking part), in chunks of 900. */
export function buKpiPool(db: BuDb, h: BuHooks, act: Rec, s: Rec, people: Rec[]): Rec[] {
  void act;
  const out: Rec[] = [...people];
  const guests = buKpiGuests(s);
  if (guests.size === 0) return out;
  const have = new Set<unknown>(out.map((p) => col(p, 'id')));
  const ids = [...guests.keys()].sort(cpCmp);
  for (let i = 0; i < ids.length; i += 900) {
    const part = ids.slice(i, i + 900);
    const sql = `SELECT id, employee_id, full_name, department, job_grade, manager_id, business_group, company FROM users WHERE business_group=? AND role!='admin' AND COALESCE(is_demo,0)=0 AND UPPER(TRIM(employee_id)) IN (${part.map(() => '?').join(',')}) AND ${h.participantSql('', 'pm')} ORDER BY full_name`;
    for (const r of db.all(sql, [col(s, 'business_group'), ...part])) {
      if (!have.has(col(r, 'id')) && guests.has(jaEid(col(r, 'employee_id')))) {
        have.add(col(r, 'id'));
        out.push({ ...r });
      }
    }
  }
  return out;
}

/** 54269: the weight a setup gives this person's line. */
export function buKpiWeight(s: Rec, person: Rec, line: Rec | null = null): any {
  const guests = buKpiGuests(s);
  if (guests.size > 0 && guests.has(jaEid(col(person, 'employee_id')))) {
    if (truthyRec(line) && col(line, 'weightage') !== null) return col(line, 'weightage');
    return guests.get(jaEid(col(person, 'employee_id')));
  }
  const mode = col(s, 'weight_mode');
  if (mode === 'own') {
    if (truthyRec(line)) return col(line, 'weightage');
    let added: any;
    try {
      const j = pyJsonLoads((pyTruthy(col(s, 'carriers_json')) ? col(s, 'carriers_json') : '{}') as string);
      const top = truthyJ(j) ? j : new Map();
      const aw = getJ(top, 'added_w');
      added = truthyJ(aw) ? aw : new Map();
    } catch (e) {
      if (e instanceof PyError && e.name === 'JSONDecodeError') added = new Map();
      else throw e;
    }
    return getJ(added, jaEid(col(person, 'employee_id')));
  }
  if (mode === 'grade') {
    const bj = col(s, 'bands_json');
    const b = buBandOf(pyJsonLoads((pyTruthy(bj) ? bj : '[]') as string), gradeNum(col(person, 'job_grade')));
    if (!truthyJ(b)) return null;
    if (!(b instanceof Map) || !b.has('w')) throw keyErr('w');
    return b.get('w');
  }
  return col(s, 'weight');
}

// ---- 141647 / 141655 / 55129 --------------------------------------------------------------------------------------------

/** 141655: each touched person's record rebuilt once, the retargeted first; at most 300 in the request. */
export function buFollowFlush(db: BuDb, h: BuHooks, me: Rec, cycleId: number, touched: Touched | null, event: string): [number, number, number] {
  if (touched === null || touched.size === 0 || !pyTruthy(cycleId)) return [0, 0, 0];
  const again = [...touched].filter(([, r]) => r).map(([u]) => u);
  const plain = [...touched].filter(([, r]) => !r).map(([u]) => u);
  let done = 0;
  let ask = 0;
  let left = 0;
  let room = RR_CAPTURE_BATCH;
  if (again.length) {
    const [a, b, c] = h.kpeRecordsFollow(db, me, cycleId, again, 'bu_kpi_retarget', room);
    done += a; ask += b; left += c; room -= a;
  }
  if (plain.length) {
    const [a, b, c] = h.kpeRecordsFollow(db, me, cycleId, plain, event, room);
    done += a; ask += b; left += c;
  }
  return [done, ask, left];
}

/** 55129: the audit trail's words for what the apply did beyond added / updated / taken off. */
export function buApplyTrail(n: Rec): string {
  const opt = (k: string): any => ownGet(n, k);
  let s = '';
  if (truthyJ(col(n, 'with_results'))) s += `, ${fmtD(n.with_results)} with results took the target`;
  if (truthyJ(col(n, 'remoderated'))) s += `, ${fmtD(n.remoderated)} went back to their moderators`;
  if (truthyJ(col(n, 'differs'))) s += `, ${fmtD(n.differs)} held: the method or unit differs`;
  const heldOther = numJ(col(n, 'held')) - numJ(col(n, 'differs'));
  if (heldOther !== 0) s += `, ${fmtD(heldOther)} held: someone acted on them`;
  if (truthyJ(col(n, 'own'))) s += `, ${fmtD(n.own)} kept their own in a KPI import`;
  if (truthyJ(opt('kept_moderated'))) s += `, ${fmtD(n.kept_moderated)} kept their moderation (the Department Review has started: the line is scored against the new target)`;
  if (truthyJ(opt('released'))) s += `, ${fmtD(n.released)} left as they are: their result is released`;
  if (truthyJ(opt('set_aside'))) s += `, ${fmtD(n.set_aside)} skipped: the Confirmations import set their KPI lines aside`;
  return s;
}

// ---- 46576 / 128193 -----------------------------------------------------------------------------------------------------

/** 46576: the super admin's remark rides on the audit detail. */
export function withSuperRemark(h: BuHooks, detail: string | null | undefined): string {
  const r = h.superRemarkNow();
  if (!pyTruthy(r)) return detail as any;
  if (pyTruthy(detail)) {
    if (typeof r !== 'string' || typeof detail !== 'string') throw typeErr("'in <string>' requires string as left operand");
    if (detail.includes(r)) return detail;
    return `${detail} · remark: ${r}`;
  }
  return `remark: ${pyStr(r)}`;
}

/** 128193: one audit row; the super admin's remark is added to its detail. */
export function leaderLog(db: BuDb, h: BuHooks, actorId: unknown, action: string, detail: string, target: unknown = null): void {
  db.run('INSERT INTO activity_log(user_id, action, detail, target_user_id) VALUES (?,?,?,?)', [actorId, action, withSuperRemark(h, detail), target]);
}

// ---- 54397 --------------------------------------------------------------------------------------------------------------

/** 54397: make the library KPI BU-level for this unit: flag it when it is the unit's own, else copy it (or refresh the copy). `[id, "flag" | "copy"]`. */
export function buKpiUnitRow(db: BuDb, me: Rec, lib: Rec, co: unknown): [number, string] {
  const libCo = col(lib, 'company');
  if ((pyTruthy(libCo) ? libCo : '*') === co) {
    db.run("UPDATE pm_kpi_library SET bu_level=1, updated_at=datetime('now'), updated_by=? WHERE id=?", [col(me, 'id'), col(lib, 'id')]);
    return [col(lib, 'id'), 'flag'];
  }
  const skip = new Set<string>(['id', 'created_at', 'created_by', 'updated_at', 'updated_by', ...LIB_NUMBER_COLS]);
  const cols = db.all('PRAGMA table_info(pm_kpi_library)').map((r) => r.name as string).filter((c) => !skip.has(c));
  const vals: Rec = {};
  for (const c of cols) vals[c] = ownGet(lib, c);
  Object.assign(vals, { company: co, bu_level: 1, active: 1 });
  const same = db.get('SELECT id FROM pm_kpi_library WHERE business_group=? AND company=? AND department=? AND tier_n=? AND job_grade=? AND kpi_name=?',
    [col(lib, 'business_group'), co, col(lib, 'department'), col(lib, 'tier_n'), col(lib, 'job_grade'), col(lib, 'kpi_name')]);
  if (same !== undefined) {
    db.run(`UPDATE pm_kpi_library SET ${cols.map((c) => `${c}=?`).join(', ')}, updated_at=datetime('now'), updated_by=? WHERE id=?`,
      [...cols.map((c) => vals[c]), col(me, 'id'), same.id]);
    return [same.id, 'copy'];
  }
  const r = db.run(`INSERT INTO pm_kpi_library(${cols.join(', ')}, created_by) VALUES (${[...cols.map(() => '?'), '?'].join(', ')})`,
    [...cols.map((c) => vals[c]), col(me, 'id')]);
  return [Number(r.lastInsertRowid), 'copy'];
}

// ---- 55144 --------------------------------------------------------------------------------------------------------------

/** 55144: save ONE BU KPI of a unit (the one setup writer); the caller commits. Mutates `st` (the Mid-Year figures default from the saved row). */
export function buKpiSaveOne(db: BuDb, h: BuHooks, me: Rec, act: Rec, bg: unknown, co: unknown, lib: Rec, st: Rec, people: Rec[],
  ghRefresh = true, touched: Touched | null = null): [Rec, Rec] {
  const row = db.get('SELECT * FROM pm_bu_kpis WHERE cycle_id=? AND business_group=? AND company=? AND kpi_name=?',
    [col(act, 'id'), bg, co, col(st, 'kpi_name')]);
  const data: any = pyTruthy(col(st, 'carriers_json')) ? pyJsonLoads(st.carriers_json) : new Map();
  let made: any = row !== undefined && pyTruthy(col(row, 'carriers_json')) ? getJ(pyJsonLoads(row.carriers_json), 'made') : null;
  const gs = row !== undefined && pyTruthy(col(row, 'carriers_json')) ? getJ(pyJsonLoads(row.carriers_json), 'guests') : null;
  const guestsSaved = truthyJ(gs) ? gs : null;
  if (pyTruthy(col(st, 'pick'))) {
    const [lid, how] = buKpiUnitRow(db, me, lib, co);
    st.library_id = lid;
    made = how;
  }
  if (truthyJ(made) || (guestsSaved !== null && !inData(data, 'guests'))) {
    if (truthyJ(made)) setItem(data, 'made', made);
    if (guestsSaved !== null && !inData(data, 'guests')) setItem(data, 'guests', guestsSaved);
    st.carriers_json = pyJsonDumps(data);
  }
  const cols: readonly string[] = [...BU_SAVE_COLS, ...(cycleFlow27(db, h, act) ? BU_MID_COLS : [])];
  for (const c of BU_MID_COLS) if (!Object.hasOwn(st, c)) st[c] = row !== undefined ? col(row, c) : null;
  let sid: number;
  if (row !== undefined) {
    db.run(`UPDATE pm_bu_kpis SET ${cols.map((c) => `${c}=?`).join(', ')}, updated_by=?, updated_at=datetime('now') WHERE id=?`,
      [...cols.map((c) => col(st, c)), col(me, 'id'), row.id]);
    sid = row.id;
  } else {
    sid = Number(db.run(`INSERT INTO pm_bu_kpis(cycle_id, business_group, company, kpi_name, ${cols.join(', ')}, updated_by) VALUES (?,?,?,?,${cols.map(() => '?').join(',')},?)`,
      [col(act, 'id'), bg, co, col(st, 'kpi_name'), ...cols.map((c) => col(st, c)), col(me, 'id')]).lastInsertRowid);
  }
  let srow = db.get('SELECT * FROM pm_bu_kpis WHERE id=?', [sid]) as Rec;
  const n = h.buKpiApply(db, me, act, srow, buKpiPool(db, h, act, srow, people), { lockedOk: true, touched });
  const aw = getJ(data, 'added_w');
  const addedW: any = truthyJ(aw) ? aw : new Map();
  if (truthyJ(addedW)) {
    const clean = new Map<string, unknown>([...(data as Map<string, unknown>)].filter(([a]) => a !== 'added_w'));
    if (truthyJ(made)) clean.set('made', made);
    db.run('UPDATE pm_bu_kpis SET carriers_json=? WHERE id=?', [pyJsonDumps(clean), sid]);
    srow = db.get('SELECT * FROM pm_bu_kpis WHERE id=?', [sid]) as Rec;
  }
  if (ghRefresh) {
    const [ok, why] = h.gradehBuRefresh(db, me, srow);
    if (!ok) throw new GradehRefusal(pyStr(why));
  }
  const label = (): string => {
    const d = h.displayCompany(bg, co);
    return pyTruthy(d) ? (d as string) : pyStr(co);
  };
  const stN = col(st, 'n');
  let suffix = pyTruthy(st.pick) ? ', made a BU KPI for this unit only, from the KPI library' : '';
  if (truthyJ(addedW)) {
    if (!(addedW instanceof Map)) throw new PyError('AttributeError', "object has no attribute 'items'");
    const items = [...addedW].sort((a, b) => cpCmp(a[0], b[0]));
    suffix += ` · ${fmtD(pyLen(addedW))} added who did not carry it (${items.map(([e, w]) => `${pyStr(e)} at ${fmtGv(w)}%`).join(', ')})`;
  }
  const detail = `${pyStr(col(act, 'name'))}, ${label()}: '${pyStr(st.kpi_name)}' set for ${fmtD(stN)} ${isOne(stN) ? 'person' : 'people'} ` +
    `(${fmtD(col(n, 'added'))} added, ${fmtD(col(n, 'updated'))} updated, ${fmtD(col(n, 'removed'))} taken off${buApplyTrail(n)})${suffix}`;
  leaderLog(db, h, col(me, 'id'), 'pm_bu_kpi', detail, null);
  return [srow, n];
}

// ---- 55496 --------------------------------------------------------------------------------------------------------------

const NOT_PLANNED = 'That did not come out as planned, so nothing was changed.';

/** 55496: add one guest from another unit to a saved BU KPI setup; `[n, null]` when joined, else `[null, why]`. The caller commits. */
export function buKpiAddGuest(db: BuDb, h: BuHooks, me: Rec, act: Rec, srow: Rec, person: Rec | null, weight: unknown,
  adopt: number | null = null, touched: Touched | null = null): [Rec | null, string | null] {
  const pid = person ? col(person, 'id') : null;
  let p: Rec | null = null;
  if (pyTruthy(pid)) {
    const r = db.get('SELECT id, employee_id, full_name, department, job_grade, manager_id, business_group, company, role, is_demo FROM users WHERE id=?', [pid]);
    p = r === undefined ? null : { ...r };
  }
  const why = h.buGuestRefusal(db, me, act, srow, p, weight !== null && weight !== undefined ? weight : '', adopt);
  if (pyTruthy(why)) return [null, why as string];
  if (pyTruthy(adopt) && db.get('SELECT 1 FROM pm_kpi_targets WHERE id=? AND subject_id=? AND cycle_id=?', [adopt, col(p, 'id'), col(act, 'id')]) === undefined) {
    return [null, NOT_PLANNED];
  }
  const eid = jaEid(col(p, 'employee_id'));
  const w = buAddWeight(weight);
  const data: any = pyTruthy(col(srow, 'carriers_json')) ? pyJsonLoads(srow.carriers_json) : new Map();
  const g0 = getJ(data, 'guests');
  let guests: Map<string, unknown>;
  if (truthyJ(g0)) {
    if (!(g0 instanceof Map)) throw typeErr('cannot convert to dict');
    guests = new Map(g0);
  } else guests = new Map();
  guests.set(eid, new PyFloat(w));
  data.set('guests', guests);
  db.run("UPDATE pm_bu_kpis SET carriers_json=?, updated_by=?, updated_at=datetime('now') WHERE id=?", [pyJsonDumps(data), col(me, 'id'), col(srow, 'id')]);
  const row = db.get('SELECT * FROM pm_bu_kpis WHERE id=?', [srow.id]) as Rec;
  if (pyTruthy(adopt)) db.run('UPDATE pm_kpi_targets SET bu_kpi_id=?, bu_keep_own=0 WHERE id=?', [srow.id, adopt]);
  const n = h.buKpiApply(db, me, act, row, [p as Rec], { only: (p as Rec).id, touched });
  const ok = pyTruthy(adopt)
    ? isZero(col(n, 'held')) && isZero(col(n, 'added')) && db.get('SELECT 1 FROM pm_kpi_targets WHERE id=? AND bu_kpi_id=?', [adopt, srow.id]) !== undefined
    : isOne(col(n, 'added'));
  if (!ok) return [null, NOT_PLANNED];
  const bg = col(srow, 'business_group');
  const co = col(srow, 'company');
  const pp = getJ(data, 'people');
  const nCarry = pyLen(truthyJ(pp) ? pp : []) + guests.size;
  const lab = (a: unknown, b: unknown): string => {
    const d = h.displayCompany(a, b);
    return pyTruthy(d) ? (d as string) : pyStr(b);
  };
  const detail = `${pyStr(col(act, 'name'))}, ${lab(bg, co)}: '${pyStr(col(srow, 'kpi_name'))}' set for ${fmtD(nCarry)} ${nCarry === 1 ? 'person' : 'people'} ` +
    `(${fmtD(col(n, 'added'))} added, ${fmtD(col(n, 'updated'))} updated, ${fmtD(col(n, 'removed'))} taken off) · 1 added from another unit ` +
    `(${eid}, ${lab(col(p, 'business_group'), col(p, 'company'))} at ${fmtGv(w)}%)${pyTruthy(adopt) ? ' · their imported line joined it' : ''}`;
  leaderLog(db, h, col(me, 'id'), 'pm_bu_kpi', detail, (p as Rec).id);
  return [n, null];
}

// ---- 13c-i's hooks ------------------------------------------------------------------------------------------------------

/** The three 13c-i `ApplyHooks` members these writers provide, bound to one db and one set of hooks. */
export function bindApplyHooks(db: BuDb, h: BuHooks): Pick<ApplyHooks, 'buKpiSaveOne' | 'buKpiAddGuest' | 'buFollowFlush'> {
  return {
    buKpiSaveOne: (me, act, bg, co, lib, st, extra, touched) => buKpiSaveOne(db, h, me, act, bg, co, lib, st, extra as Rec[], true, touched),
    buKpiAddGuest: (me, act, s, person, weight, adopt, touched) => buKpiAddGuest(db, h, me, act, s, person, weight, adopt, touched),
    buFollowFlush: (me, cid, touched, event) => buFollowFlush(db, h, me, cid, touched, event),
  };
}
