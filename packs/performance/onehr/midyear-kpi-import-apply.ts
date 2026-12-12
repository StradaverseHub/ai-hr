/* eslint-disable @typescript-eslint/no-explicit-any -- OneHR's records keep their Python snake_case keys; they are data, not a typed domain */
/**
 * Mid-Year slice 13c part 1: the KPI targets import's apply step, ported from OneHR's own code (cc994df2, app.py 48348-48501).
 *
 *  - `ktiApply` (48348)      write the checked lines, then the super admin's decisions: the unit's own BU KPI (join), another unit's (guest),
 *                            a new BU KPI (made once per unit and KPI), or "their own"; one rating-record rebuild at the end.
 *  - `ktiMakeSetup` (48434), `ktiBuJoin` (48460), `ktiBuGuest` (48493), `pmSetModerator` (46992), `buTouch` (141647), `redoCollect` (167162),
 *    `jaEid` (59597), `buKpiCovers` (54243), `buKpiGuests` (54181), `gradeNum` (14869), `buAddCycleRefusal` (54660).
 *
 * The 13c-ii writers are typed hooks (`ApplyHooks`): `_bu_kpi_save_one`, `_bu_kpi_apply`, `_bu_kpi_add_guest`, `_bu_fill_carry`,
 * `_bu_follow_flush`, `_bu_person_cycle_refusal` and the redo bucket. The database is `ApplyDb` (`get` / `run`, the SQL as OneHR writes it).
 * Everything happens in ONE transaction the caller owns: the caller commits on a return and rolls back on a throw; `ktiApply` itself drops
 * the redo bucket on any throw (OneHR never reaches `_redo_flush` after one), so a refusal or crash leaves nothing written and nothing queued.
 *
 * Reuses `ktiChoice`, `ktiNewPlan`, `BU_SCALE_COLS`, `pyStr` (model), `kpiUnitNormalise`, `pyTruthy` and `cpCmp`; no rule is defined twice.
 *
 * Quirks kept on purpose: `existing_id` updates count even when the row is gone; subject 0 is never touched (falsy); a missing plan group is a
 * KeyError, a missing user a TypeError; the unit check of `buKpiCovers` runs BEFORE the JSON is parsed; a JSON that is not an object raises
 * AttributeError where Python calls `.get` on it (join reads `[]`/`null` as `{}` first); `ja_eid` drops ".0" only after digits.
 * Python's own JSON form is kept (`midyear-py-json.ts`): objects are Maps (insertion order, so a plain-digit key stays where it was), floats are
 * `PyFloat` (`10.0` stays `10.0`), NaN / Infinity are read and written, and a join rewrites the text as `json.dumps` would. Not kept: an integer
 * beyond 2^53 (read as a double). Strings iterate by character where Python does `set(str)` / `list(str)` (`departments`, `people`); `strip()` is
 * Python's whitespace set (`pyStrip`; it trims \x1c-\x1f and \x85 but not a byte-order mark); `isdigit` / `int()` follow Python 3.11's Unicode
 * digit tables (`midyear-py-text.ts`; a superscript is `isdigit` but `int()` raises ValueError); the `tidOf` key is a Python tuple key (1 and 1.0
 * are one key, "1" another). 13c-ii reuses `midyear-py-json.ts` for stored weights.
 */
import { BU_SCALE_COLS, PyFloat, ktiChoice, ktiNewPlan, pyStr, pyStrip, type Rec } from './midyear-kpi-import-model';
import { PyError, getJ, numJ, pyIter, pyJsonDumps, pyJsonLoads, pySetOf, strIn, truthyJ } from './midyear-py-json';
import { pyFloatParse, pyIntOfDigits, pyIsDigit } from './midyear-py-text';
import { cpCmp } from './midyear-kpi-import-classify';
import { kpiUnitNormalise } from './kpi-unit-model';
import { pyTruthy } from './source-rules';

export { PyError };
/** OneHR's `GradehRefusal` (172737): a setup writer refused for a Grade H reason. */
export class GradehRefusal extends PyError {
  constructor(msg = 'refused') {
    super('GradehRefusal', msg);
  }
}

export type ApplyDb = {
  get(sql: string, params?: unknown[]): Rec | undefined;
  run(sql: string, params?: unknown[]): { lastInsertRowid: number | bigint };
  /** Opens a transaction (sqlite3's implicit BEGIN, which Python gets before the first DML). */
  begin(): void;
  /** `conn.in_transaction`. */
  inTransaction(): boolean;
};
/** `db.execute` of a write: Python's sqlite3 opens a transaction before the first DML when none is open, so a later refusal can roll it back. */
export const dbRun = (db: ApplyDb, sql: string, params?: unknown[]): { lastInsertRowid: number | bigint } => {
  if (!db.inTransaction()) db.begin();
  return db.run(sql, params);
};
/** `{person id: True when a line with a result took a new target}`. */
export type Touched = Map<number, boolean>;
export type RedoBucket = Map<unknown, Map<unknown, Rec[]>>;
export type ApplyHooks = {
  /** `_redo_bucket()`: the request's queue of "who must redo what"; `redoCollect` appends, `ktiApply` clears it on a throw. */
  redoBucket(): RedoBucket;
  /** 54644: the cycle-level reason a person cannot be added to a saved BU KPI, or null. */
  buPersonCycleRefusal(me: Rec, act: Rec, srow: Rec): string | null | undefined;
  /** 55144: the setup writer; throws `GradehRefusal` when the Grade H refresh refuses (the row it inserted stays, as in OneHR). */
  buKpiSaveOne(me: Rec, act: Rec, bg: unknown, co: unknown, lib: Rec, st: Rec, extra: unknown[], touched: Touched): [Rec, unknown];
  /** 54819: the BU KPI apply for the given people. */
  buKpiApply(me: Rec, act: Rec, s: Rec, people: Rec[], only: number, touched: Touched): Rec;
  /** 54964. */
  buFillCarry(me: Rec, act: Rec, s: Rec, tids: number[]): void;
  /** 55496: `[n, why]`; `why` null when the guest joined. */
  buKpiAddGuest(me: Rec, act: Rec, s: Rec, person: Rec, weight: unknown, adopt: number, touched: Touched): [unknown, string | null | undefined];
  /** 141655: `[done, ask, left]`. */
  buFollowFlush(me: Rec, cid: number, touched: Touched, event: string): [number, number, number];
};

const keyErr = (k: string): PyError => new PyError('KeyError', k);
/** `row["name"]`: a missing key is a KeyError, a None row a TypeError. */
export const col = (r: any, k: string): any => {
  if (r === null || r === undefined) throw new PyError('TypeError', "'NoneType' object is not subscriptable");
  if (!Object.hasOwn(r, k)) throw keyErr(k);
  return r[k];
};
/** 59597: an Employee ID as the architecture and the roster hold it: trimmed, upper case, an Excel ".0" dropped. */
export function jaEid(raw: unknown): string {
  const t = pyStrip(raw === null || raw === undefined ? '' : pyStr(raw)).toUpperCase();
  return t.endsWith('.0') && pyIsDigit(t.slice(0, -2)) ? t.slice(0, -2) : t;
}

/** 14869: a job grade as an int, or null when it is not a number. */
export function gradeNum(jg: unknown): number | null {
  if (typeof jg === 'boolean' || jg === null || jg === undefined) return null;
  if (typeof jg === 'number') return Math.trunc(jg);
  const t = pyStrip(pyStr(jg));
  if (!pyIsDigit(t)) return null;
  const n = pyIntOfDigits(t);
  if (Number.isNaN(n)) throw new PyError('ValueError', 'invalid literal for int()');
  return n;
}

/** 54181: the guest carriers of a setup: `{ja_eid: weight or null}`; tolerant of bad JSON, a non-map and bad weights. */
export function buKpiGuests(s: Rec): Map<string, number | null> {
  let data: any = new Map();
  const text = col(s, 'carriers_json');
  if (pyTruthy(text)) {
    if (typeof text !== 'string') return new Map(); // json.loads of a non-text value: TypeError, which the guard also swallows
    try {
      data = pyJsonLoads(text);
    } catch (e) {
      if (e instanceof PyError && (e.name === 'JSONDecodeError' || e.name === 'ValueError')) return new Map(); // OneHR's `except ValueError` (a >4300-digit int is one)
      throw e;
    }
  }
  const g = data instanceof Map ? (data.has('guests') ? data.get('guests') : null) : null;
  if (!(g instanceof Map)) return new Map();
  const out = new Map<string, number | null>();
  for (const [k, w0] of g) {
    const e = jaEid(k);
    if (!e) continue;
    let w: number | null;
    if (typeof w0 === 'number') w = w0;
    else if (typeof w0 === 'boolean') w = w0 ? 1 : 0;
    else if (w0 instanceof PyFloat) w = w0.v;
    else if (typeof w0 === 'string') {
      try {
        w = pyFloatParse(w0);
      } catch {
        w = null;
      }
    } else w = null;
    out.set(e, w !== null && Number.isFinite(w) ? w : null);
  }
  return out;
}

/** 54243: whether a BU KPI setup puts its line on this person of its unit. */
export function buKpiCovers(s: Rec, person: Rec): boolean {
  if (buKpiGuests(s).has(jaEid(col(person, 'employee_id')))) return true;
  if (['business_group', 'company'].every((k) => Object.hasOwn(person, k)) && ['business_group', 'company'].every((k) => Object.hasOwn(s, k))) {
    if (person.business_group !== s.business_group || person.company !== s.company) return false;
  }
  const mode = col(s, 'carriers');
  const text = col(s, 'carriers_json');
  const data: any = pyTruthy(text) ? pyJsonLoads(text) : new Map();
  if (mode === 'everyone') return true;
  if (mode === 'departments') {
    const d = getJ(data, 'departments');
    return strIn(pyTruthy(person.department) ? pyStrip(person.department) : '', pySetOf(truthyJ(d) ? d : []));
  }
  if (mode === 'grade') {
    const g = gradeNum(person.job_grade);
    return g !== null && (getJ(data, 'min') === null || g >= numJ(data.get('min'))) && (getJ(data, 'max') === null || g <= numJ(data.get('max')));
  }
  if (mode === 'pick' || mode === 'holders') {
    const p = getJ(data, 'people');
    return strIn(jaEid(person.employee_id), pySetOf(truthyJ(p) ? p : []));
  }
  return false;
}

/** 54660: the cycle-level rules of adding someone to a saved BU KPI, or null. */
export function buAddCycleRefusal(h: ApplyHooks, me: Rec, act: Rec, srow: Rec): string | null {
  const why = h.buPersonCycleRefusal(me, act, srow);
  if (pyTruthy(why)) return why as string;
  if (srow.carriers !== 'holders' || srow.weight_mode !== 'own') return 'It goes on by department, grade or a pick, or at one weight, so it is set on BU KPI setup.';
  return null;
}

/** 141647: note that a BU KPI writer changed this person's lines (a falsy id, subject 0, is never noted). */
export function buTouch(touched: Touched | null, uid: number, retarget: unknown = false): void {
  if (touched !== null && pyTruthy(uid)) touched.set(uid, pyTruthy(retarget) || Boolean(touched.get(uid)));
}

/** 167162: a writer queues a change for `p`; nothing is sent here. */
export function redoCollect(h: ApplyHooks, act: Rec, p: Rec, change: Rec): void {
  const b = h.redoBucket();
  if (!b.has(act.id)) b.set(act.id, new Map());
  const per = b.get(act.id)!;
  if (!per.has(p.id)) per.set(p.id, []);
  per.get(p.id)!.push(change);
}

/** 46992: replace a KPI line's chain with this one (one step, or none). */
export function pmSetModerator(db: ApplyDb, kpiTargetId: number, approverIds: Iterable<number>): void {
  dbRun(db, 'DELETE FROM pm_kpi_target_approvers WHERE kpi_target_id=?', [kpiTargetId]);
  let seq = 1;
  for (const aid of approverIds) {
    dbRun(db, 'INSERT INTO pm_kpi_target_approvers(kpi_target_id, seq, approver_id) VALUES (?,?,?)', [kpiTargetId, seq, aid]);
    seq += 1;
  }
}

/** 48434: set up a new BU KPI for a unit from the import's plan. The new setup's id, or null (refused or exists already). */
export function ktiMakeSetup(db: ApplyDb, h: ApplyHooks, me: Rec, act: Rec, g: Rec, touched: Touched): number | null {
  const lib0 = db.get('SELECT * FROM pm_kpi_library WHERE id=?', [col(g, 'lib_id')]);
  const tr = col(g, 'target');
  if (!lib0 || tr === null || pyTruthy(buAddCycleRefusal(h, me, act, { cycle_id: act.id, carriers: 'holders', weight_mode: 'own' }))) return null;
  const lib: Rec = { ...lib0 };
  if (db.get('SELECT 1 FROM pm_bu_kpis WHERE cycle_id=? AND business_group=? AND company=? AND kpi_name=?', [act.id, col(g, 'bg'), col(g, 'co'), lib.kpi_name])) return null;
  const eids = [
    ...new Set(
      (col(g, 'holders') as Rec[]).map((i) => {
        const u = db.get('SELECT employee_id FROM users WHERE id=?', [col(i, 'subject_id')]);
        if (!u) throw new PyError('TypeError', "'NoneType' object is not subscriptable");
        return jaEid(u.employee_id);
      }),
    ),
  ].sort(cpCmp);
  const st: Rec = {};
  for (const c of BU_SCALE_COLS) st[c] = col(tr, c);
  Object.assign(st, {
    carriers: 'holders',
    carriers_json: pyJsonDumps(new Map([['people', eids]])),
    weight_mode: 'own',
    weight: null,
    bands_json: null,
    library_id: lib.id,
    category: lib.category,
    unit: kpiUnitNormalise(pyTruthy(col(tr, 'unit')) ? tr.unit : lib.unit),
    method: col(tr, 'method'),
    kpi_name: lib.kpi_name,
    n: (g.holders as unknown[]).length + (col(g, 'guests') as unknown[]).length,
    pick: !pyTruthy(col(g, 'bu_here')),
  });
  try {
    const [row] = h.buKpiSaveOne(me, act, g.bg, g.co, lib, st, [], touched);
    return row.id;
  } catch (e) {
    if (e instanceof GradehRefusal) return null;
    throw e;
  }
}

/** 48460: one imported line joins its unit's BU KPI. */
export function ktiBuJoin(db: ApplyDb, h: ApplyHooks, me: Rec, act: Rec, it: Rec, tid: number, setupId: number | null, touched: Touched): boolean {
  let s = db.get('SELECT * FROM pm_bu_kpis WHERE id=?', [pyTruthy(setupId) ? setupId : col(it, 'setup_id')]);
  const person = db.get('SELECT * FROM users WHERE id=?', [col(it, 'subject_id')]);
  if (!s || !person) return false;
  if (!buKpiCovers(s, person)) {
    if (s.carriers !== 'pick' && s.carriers !== 'holders') return false;
    let data: any = pyTruthy(s.carriers_json) ? pyJsonLoads(s.carriers_json) : new Map();
    if (!truthyJ(data)) data = new Map();
    const p = getJ(data, 'people');
    const ppl: unknown[] = [...pyIter(truthyJ(p) ? p : [])];
    const e = jaEid(person.employee_id);
    if (!ppl.includes(e)) ppl.push(e);
    data.set('people', ppl);
    dbRun(db, "UPDATE pm_bu_kpis SET carriers_json=?, updated_by=?, updated_at=datetime('now') WHERE id=?", [pyJsonDumps(data), me.id, s.id]);
    s = db.get('SELECT * FROM pm_bu_kpis WHERE id=?', [s.id])!;
  }
  dbRun(db, 'UPDATE pm_kpi_targets SET bu_kpi_id=?, bu_keep_own=0 WHERE id=?', [s.id, tid]);
  const res = h.buKpiApply(me, act, s, [person], person.id, touched);
  if (pyTruthy(res.held)) {
    dbRun(db, 'UPDATE pm_kpi_targets SET bu_kpi_id=NULL WHERE id=? AND bu_prev_json IS NULL', [tid]);
    return false;
  }
  h.buFillCarry(me, act, s, [tid]);
  return true;
}

/** 48493: one imported line joins ANOTHER unit's BU KPI as a guest. null when it joined, else the writer's refusal words. */
export function ktiBuGuest(db: ApplyDb, h: ApplyHooks, me: Rec, act: Rec, it: Rec, tid: number, setupId: number, touched: Touched): string | null | undefined {
  const s = db.get('SELECT * FROM pm_bu_kpis WHERE id=?', [setupId]);
  const w = db.get('SELECT weightage FROM pm_kpi_targets WHERE id=?', [tid]);
  if (!s || !w) return 'its BU KPI is not there any more';
  return h.buKpiAddGuest(me, act, s, { id: col(it, 'subject_id') }, w.weightage, tid, touched)[1];
}

const UPDATE_COLS = ['category', 'description', 'weightage', 'unit', 'method', 'rate1', 'rate2', 'rate3', 'rate4', 'rate5', 'threshold', 'target', 'multiple', 'excellence', 'business_group', 'company', 'department', 'focus'] as const;
const INSERT_COLS = ['subject_id', 'kpi_name', 'category', 'description', 'weightage', 'unit', 'method', 'rate1', 'rate2', 'rate3', 'rate4', 'rate5', 'threshold', 'target', 'multiple', 'excellence', 'business_group', 'company', 'department'] as const;

export type ApplyResult = { created: number; updated: number; joined: number; kept: number; guests: number; made: number; fell: [unknown, unknown, string][]; records_left: number };

/**
 * 48348: write a checked file's lines, then the super admin's decisions. The caller commits (and rolls back on a throw);
 * the redo bucket is dropped on any throw.
 */
export function ktiApply(db: ApplyDb, h: ApplyHooks, me: Rec, period: Rec, chk: Rec, m: Rec, decisions: Rec | null): ApplyResult {
  try {
    return apply(db, h, me, period, chk, m, decisions);
  } catch (e) {
    h.redoBucket().clear();
    throw e;
  }
}

function apply(db: ApplyDb, h: ApplyHooks, me: Rec, period: Rec, chk: Rec, m: Rec, decisions: Rec | null): ApplyResult {
  let created = 0, updated = 0, joined = 0, kept = 0, guests = 0, made = 0;
  const fell: [unknown, unknown, string][] = [];
  const tidOf = new Map<string, number>();
  const touched: Touched = new Map();
  /** Python dict tuple key: 1, 1.0 and True are one key, "1" is another (so a type tag, numbers by value). */
  const one = (v: unknown): string =>
    typeof v === 'string' ? `s${v}` : typeof v === 'boolean' ? `n${Number(v)}` : typeof v === 'number' ? `n${v}` : v instanceof PyFloat ? `n${v.v}` : `o${pyStr(v)}`;
  const ofKey = (sid: unknown, name: unknown): string => `${one(sid)}\u0000${one(name)}`;
  for (const r of col(chk, 'valid') as Rec[]) {
    if (pyTruthy(col(r, 'skip'))) continue;
    let tid: number;
    if (pyTruthy(col(r, 'existing_id'))) {
      tid = r.existing_id;
      dbRun(db, `UPDATE pm_kpi_targets SET ${UPDATE_COLS.map((c) => `${c}=?`).join(', ')}, updated_at=datetime('now'), updated_by=? WHERE id=?`,
        [...UPDATE_COLS.map((c) => col(r, c)), me.id, tid],
      );
      updated += 1;
    } else {
      tid = Number(
        dbRun(db, `INSERT INTO pm_kpi_targets(cycle_id, ${INSERT_COLS.join(', ')}, created_by, focus) VALUES (${'?,'.repeat(INSERT_COLS.length + 3).slice(0, -1)})`,
          [period.id, ...INSERT_COLS.map((c) => col(r, c)), me.id, col(r, 'focus')],
        ).lastInsertRowid,
      );
      created += 1;
      redoCollect(h, period, { id: r.subject_id }, { kind: 'kpi', tid, name: r.kpi_name });
    }
    pmSetModerator(db, tid, col(r, 'approver_ids'));
    tidOf.set(ofKey(r.subject_id, r.kpi_name), tid);
    buTouch(touched, r.subject_id);
  }
  const plan = new Map<unknown, Rec>(ktiNewPlan(m, decisions).map((g) => [col(g, 'gkey'), g]));
  const newId = new Map<unknown, number | null>();
  const dec: Rec = pyTruthy(decisions) ? (decisions as Rec) : {};
  for (const it of col(m, 'items') as Rec[]) {
    if (col(it, 'status') !== 'decide') continue;
    const tid = tidOf.get(ofKey(it.subject_id, it.kpi_name));
    const ch = ktiChoice(it, Object.hasOwn(dec, col(it, 'key')) ? dec[it.key] : null);
    if (!pyTruthy(tid) || ch === null) continue;
    if (ch.kind === 'own') {
      dbRun(db, 'UPDATE pm_kpi_targets SET bu_keep_own=1 WHERE id=?', [tid]);
      kept += 1;
      continue;
    }
    let sid: number | null | undefined;
    if (ch.kind === 'saved') sid = col(ch, 'setup_id');
    else {
      const gk = col(ch, 'gkey');
      if (!newId.has(gk)) {
        if (!plan.has(gk)) throw keyErr(String(gk));
        const id = ktiMakeSetup(db, h, me, period, plan.get(gk)!, touched);
        newId.set(gk, id);
        made += pyTruthy(id) ? 1 : 0;
      }
      sid = newId.get(gk);
      if (!pyTruthy(sid)) {
        fell.push([it.eid, it.kpi_name, `the new BU KPI for ${pyStr(ch.unit)} could not be set up`]);
        continue;
      }
    }
    if (col(it, 'unit_co') === col(ch, 'co')) {
      if (ktiBuJoin(db, h, me, period, it, tid!, sid as number, touched)) joined += 1;
    } else {
      const why = ktiBuGuest(db, h, me, period, it, tid!, sid as number, touched);
      if (why === null || why === undefined) guests += 1;
      else fell.push([it.eid, it.kpi_name, why]);
    }
  }
  const [, , left] = h.buFollowFlush(me, period.id, touched, 'kpi_import');
  return { created, updated, joined, kept, guests, made, fell, records_left: left };
}
