// Mid-Year slice 13c part 2a: the BU KPI writers. The TS port equals the fixture OneHR's own Python produced (cc994df2, the real defs
// exec'd on an in-memory SQLite holding OneHR's DDL; here node:sqlite, same CHECK / UNIQUE / FK). The hooks the writers call
// (participant_sql, display_company, the apply / refresh / refusal / follow-up writers) are scripted exactly as the oracle's shims are.
// Each case pins the result (or the exception's class name and, for a GradehRefusal, its words), whether a write ran, the committed
// database, the hook calls, the mutated `st` and the redo bucket. Named mutants: scripts/onehr-parity/mutants_midyear_13c2.py.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  BU_MID_COLS, LIB_NUMBER_COLS, RR_CAPTURE_BATCH, bindApplyHooks, buAddWeight, buApplyTrail, buBandOf, buCols, buFollowFlush, buKpiAddGuest, buKpiPool, buKpiSaveOne,
  buKpiUnitRow, buKpiWeight, cycleFlow27, rowGet, withSuperRemark, type BuDb, type BuHooks,
} from '../packs/performance/onehr/midyear-bu-kpi-writers';
import { GradehRefusal, buKpiGuests, buTouch, gradeNum, jaEid, type Touched } from '../packs/performance/onehr/midyear-kpi-import-apply';
import { PyFloat } from '../packs/performance/onehr/midyear-kpi-import-model';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-13c2-cc994df2.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-13c2.json', 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const want = new Map<string, Row>((fx.results as { id: string; expected: Row }[]).map((r) => [r.id, r.expected]));
const rows: Row[] = cases.cases;
const SENTINEL = '2000-01-01 00:00:00';

const SCHEMA = `
CREATE TABLE cycles (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, ends_on TEXT,
  is_active INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT, archived_at TEXT, year INTEGER);
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, full_name TEXT NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('user','admin')), employee_id TEXT UNIQUE, business_group TEXT, company TEXT, department TEXT, job_grade INTEGER,
  manager_id INTEGER, is_demo INTEGER NOT NULL DEFAULT 0, taking_part INTEGER NOT NULL DEFAULT 1);
CREATE TABLE activity_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, action TEXT NOT NULL,
  detail TEXT, target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE pm_kpi_library (id INTEGER PRIMARY KEY AUTOINCREMENT, business_group TEXT NOT NULL, company TEXT NOT NULL DEFAULT '*',
  department TEXT NOT NULL, tier_n INTEGER NOT NULL, job_grade TEXT NOT NULL DEFAULT '*', kpi_name TEXT NOT NULL, category TEXT, description TEXT,
  unit TEXT, method TEXT NOT NULL CHECK(method IN ('more','less')), rate1 REAL, rate2 REAL, rate3 REAL, rate4 REAL, rate5 REAL, threshold REAL,
  target REAL, multiple INTEGER, excellence REAL, weightage_default REAL, spread_json TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), created_by INTEGER REFERENCES users(id), updated_at TEXT, updated_by INTEGER REFERENCES users(id),
  bu_level INTEGER NOT NULL DEFAULT 0, job_grades TEXT, departments TEXT, department_mode TEXT NOT NULL DEFAULT 'include', perspective TEXT,
  UNIQUE(business_group, company, department, departments, department_mode, tier_n, job_grade, job_grades, kpi_name));
CREATE TABLE pm_kpi_targets (id INTEGER PRIMARY KEY AUTOINCREMENT, cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kpi_name TEXT NOT NULL, category TEXT, description TEXT,
  weightage REAL NOT NULL, unit TEXT, method TEXT NOT NULL CHECK(method IN ('more','less')), rate1 REAL, rate2 REAL, rate3 REAL, rate4 REAL, rate5 REAL,
  threshold REAL, target REAL, multiple INTEGER, excellence REAL, business_group TEXT NOT NULL, company TEXT, department TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), created_by INTEGER REFERENCES users(id), updated_at TEXT, updated_by INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'approved', library_id INTEGER REFERENCES pm_kpi_library(id) ON DELETE SET NULL,
  mid_rate1 REAL, mid_rate2 REAL, mid_rate3 REAL, mid_rate4 REAL, mid_rate5 REAL, mid_threshold REAL, mid_target REAL, mid_multiple INTEGER,
  mid_excellence REAL, from_target_id INTEGER, origin TEXT, removed_at TEXT, remove_reason TEXT, fixed_kind TEXT, fixed_label TEXT,
  number_source TEXT, bu_kpi_id INTEGER, focus TEXT, rating_line INTEGER NOT NULL DEFAULT 0, bg_pending INTEGER NOT NULL DEFAULT 0,
  bu_prev_json TEXT, bu_keep_own INTEGER NOT NULL DEFAULT 0, seq INTEGER, conf_score REAL, chart_node_id INTEGER,
  UNIQUE(cycle_id, subject_id, kpi_name));
CREATE TABLE pm_kpi_target_approvers (id INTEGER PRIMARY KEY AUTOINCREMENT,
  kpi_target_id INTEGER NOT NULL REFERENCES pm_kpi_targets(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
  approver_id INTEGER NOT NULL REFERENCES users(id), UNIQUE(kpi_target_id, seq));
CREATE TABLE pm_bu_kpis (id INTEGER PRIMARY KEY AUTOINCREMENT, cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  business_group TEXT NOT NULL, company TEXT NOT NULL, library_id INTEGER REFERENCES pm_kpi_library(id) ON DELETE SET NULL, kpi_name TEXT NOT NULL,
  category TEXT, unit TEXT, method TEXT NOT NULL CHECK(method IN ('more','less')), rate1 REAL, rate2 REAL, rate3 REAL, rate4 REAL, rate5 REAL,
  threshold REAL, target REAL, multiple INTEGER, excellence REAL, mid_rate1 REAL, mid_rate2 REAL, mid_rate3 REAL, mid_rate4 REAL, mid_rate5 REAL,
  mid_threshold REAL, mid_target REAL, mid_multiple INTEGER, mid_excellence REAL,
  carriers TEXT NOT NULL DEFAULT 'everyone' CHECK(carriers IN ('everyone','departments','grade','pick','holders')), carriers_json TEXT,
  weight_mode TEXT NOT NULL DEFAULT 'one' CHECK(weight_mode IN ('one','grade','own')), weight REAL, bands_json TEXT,
  updated_by INTEGER REFERENCES users(id), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(cycle_id, business_group, company, kpi_name));
`;
const SEED: [string, string][] = [['cycles', 'cycles'], ['users', 'users'], ['pm_kpi_library', 'library'], ['pm_kpi_targets', 'targets'], ['pm_kpi_target_approvers', 'approvers'], ['pm_bu_kpis', 'bu']];
const APPLY_DEFAULT = { added: 0, updated: 0, removed: 0, held: 0, differs: 0, with_results: 0, remoderated: 0, own: 0 };

/** Python's exception class name for what the port (or the store) threw. */
function errName(e: unknown): string {
  const err = e as Error & { code?: string };
  if (/constraint/i.test(err.message ?? '') && err.code === 'ERR_SQLITE_ERROR') return 'IntegrityError';
  return err.name;
}
const bind = (p: unknown[] = []) => p.map((v) => (typeof v === 'boolean' ? Number(v) : v === undefined ? null : v)) as (string | number | null)[];

function insert(sq: DatabaseSync, table: string, r: Row) {
  const ks = Object.keys(r);
  sq.prepare(`INSERT INTO ${table} (${ks.join(',')}) VALUES (${ks.map(() => '?').join(',')})`).run(...bind(ks.map((k) => r[k])));
}

function world(c: Row) {
  const sq = new DatabaseSync(':memory:');
  sq.exec(SCHEMA);
  sq.exec(`PRAGMA foreign_keys=${c.direct ? 'OFF' : 'ON'}`);
  for (const b of (c.seed.bulk_users ?? []) as Row[]) {
    for (let j = 0; j < b.n; j++) {
      insert(sq, 'users', {
        id: b.from + j, username: `b${b.from + j}`, full_name: (b.names ?? {})[String(j)] ?? `N${String(j).padStart(4, '0')}`, password_hash: 'x', role: 'user',
        employee_id: `${b.pre}${String(j).padStart(4, '0')}`, business_group: b.bg, company: b.co, department: 'Dept', job_grade: 15,
      });
    }
  }
  for (const [table, key] of SEED) for (const r of (c.seed[key] ?? []) as Row[]) insert(sq, table, r);
  let wrote = false;
  const db: BuDb = {
    get: (sql, p) => sq.prepare(sql).get(...bind(p)) as Row | undefined,
    all: (sql, p) => sq.prepare(sql).all(...bind(p)) as Row[],
    run: (sql, p) => {
      wrote = true;
      return sq.prepare(sql).run(...bind(p));
    },
    begin: () => sq.exec('BEGIN'),
    inTransaction: () => sq.isTransaction,
  };
  return { sq, db, wrote: () => wrote };
}

function dump(sq: DatabaseSync) {
  const fix = (rs: Row[]) => rs.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k.endsWith('_at') && v !== null && v !== SENTINEL ? '<now>' : v])));
  const all = (t: string) => fix(sq.prepare(`SELECT * FROM ${t} ORDER BY id`).all() as Row[]);
  return { bu: all('pm_bu_kpis'), targets: all('pm_kpi_targets'), library: all('pm_kpi_library'), activity: all('activity_log') };
}

const fixAt = (r: Row): Row => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k.endsWith('_at') && v !== null && v !== SENTINEL ? '<now>' : v]));
/** A JSON value as `json.loads` gives it here: an object is a Map. */
function pyOf(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(pyOf);
  if (x !== null && typeof x === 'object') return new Map(Object.entries(x).map(([k, v]) => [k, pyOf(v)]));
  return x;
}
const strKeyed = (t: Touched | null) => (t === null ? null : Object.fromEntries([...t.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), v])));
const touchedOf = (spec: Row | null | undefined): Touched | null => (spec === null || spec === undefined ? null : new Map(Object.entries(spec).map(([k, v]) => [Number(k), v as boolean])));

/** What Python's JSON round trip makes of a result: maps are objects, a float is its number. */
function plain(x: unknown): unknown {
  if (x instanceof PyFloat) return x.v;
  if (x instanceof Map) return Object.fromEntries([...x.entries()].map(([k, v]) => [String(k), plain(v)]));
  if (Array.isArray(x)) return x.map(plain);
  if (x !== null && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, plain(v)]));
  return x;
}

function hooksOf(c: Row, calls: Row[], cache: Map<string, boolean>, db: BuDb): BuHooks {
  const script: Row = c.script ?? {};
  const log = (hook: string, kw: Row) => calls.push({ ...kw, hook });
  return {
    reqCache: () => cache,
    participantSql: (prefix, module) => {
      log('participant_sql', { prefix, module });
      return 'taking_part=1';
    },
    displayCompany: (bg, co) => {
      const d = script.display ?? {};
      const k = `${bg}|${co}`;
      return Object.hasOwn(d, k) ? d[k] : `D:${co}`;
    },
    superRemarkNow: () => script.remark ?? null,
    buKpiApply: (_db, _me, _act, s, people, o) => {
      const only = o.only ?? null;
      log('_bu_kpi_apply', {
        setup: s.id, carriers_json: s.carriers_json, people: people.map((p) => p.id), only, remove: o.remove ?? false, locked_ok: o.lockedOk ?? false,
        touched: strKeyed(o.touched ?? null), late: o.late ?? false,
      });
      const sc = script.apply ?? {};
      const n = { ...APPLY_DEFAULT, ...((sc.by_only ?? {})[String(only)] ?? sc.counts ?? {}) };
      for (const w of sc.writes ?? []) insert((db as unknown as { sq: DatabaseSync }).sq, 'pm_kpi_targets', w);
      for (const [uid, retarget] of sc.touch ?? []) buTouch(o.touched ?? null, uid, retarget);
      return n;
    },
    gradehBuRefresh: (_db, _me, srow) => {
      log('gradeh_bu_refresh', { setup: srow.id, carriers_json: srow.carriers_json });
      const g = script.gradeh ?? [true, null, {}];
      return [g[0], g[1], g[2]];
    },
    buGuestRefusal: (_db, _me, _act, srow, person, weight, adopt) => {
      log('_bu_guest_refusal', { setup: srow.id, person: person ? person.id : null, weight, adopt: adopt ?? null, held: null, total: null });
      return (script.refusal ?? {})[person ? String(person.id) : 'None'];
    },
    kpeRecordsFollow: (_db, _me, cycleId, uids, event, cap) => {
      log('_kpe_records_follow', { cycle: cycleId, uids: [...uids], event, cap: cap ?? null });
      const sc = (script.follow ?? {})[event];
      if (sc !== undefined && sc !== null) return [sc[0], sc[1], sc[2]];
      const done = cap === null || cap === undefined ? uids.length : Math.min(uids.length, cap);
      return [done, 0, uids.length - done];
    },
  };
}

const cycOf = (w: ReturnType<typeof world>, spec: unknown): unknown => {
  const s = spec as Row | null;
  if (s !== null && typeof s === 'object' && !Array.isArray(s)) {
    if ('row' in s) return w.db.get('SELECT * FROM cycles WHERE id=?', [s.row]) ?? null;
    if ('row_of' in s) return w.db.get(`SELECT * FROM ${s.row_of[0]} WHERE id=?`, [s.row_of[1]]) ?? null;
    if ('dict' in s) return { ...s.dict };
    if ('raw' in s) return s.raw;
  }
  return spec;
};

function call(w: ReturnType<typeof world>, h: BuHooks, c: Row, ctx: Row): unknown {
  const db = w.db;
  const me = { id: 1 };
  const getRow = (t: string, id: unknown) => db.get(`SELECT * FROM ${t} WHERE id=?`, [id]) ?? null;
  const peopleOf = () => ((c.people ?? []) as number[]).map((u) => ({ ...(getRow('users', u) as Row) }));
  switch (c.kind) {
    case 'save_one': {
      const act = getRow('cycles', c.act) as Row;
      const st = { ...(JSON.parse(JSON.stringify(c.st)) as Row), ...((c.st as Row).n instanceof PyFloat ? { n: (c.st as Row).n } : {}) };
      const people = peopleOf();
      const t = touchedOf(c.touched);
      const lib = typeof c.lib === 'number' ? { ...(getRow('pm_kpi_library', c.lib) as Row) } : c.lib;
      try {
        const [srow, n] = buKpiSaveOne(db, h, me, act, c.bg, c.co, lib, st, people, 'gh_refresh' in c ? c.gh_refresh : true, t);
        return { srow: fixAt(srow as Row), n };
      } finally {
        ctx.final_st = Object.fromEntries(Object.entries(st).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
        ctx.final_touched = strKeyed(t);
      }
    }
    case 'add_guest': {
      const act = getRow('cycles', c.act) as Row;
      const srow = getRow('pm_bu_kpis', c.setup) as Row;
      const person = 'person_obj' in c ? (c.person_obj as Rec) : c.person === null || c.person === undefined ? null : { id: c.person };
      const t = touchedOf(c.touched);
      try {
        const [n, why] = buKpiAddGuest(db, h, me, act, srow, person, c.weight ?? null, c.adopt ?? null, t);
        return { n, why };
      } finally {
        ctx.final_touched = strKeyed(t);
      }
    }
    case 'pool': {
      const act = getRow('cycles', c.act) as Row;
      const s = getRow('pm_bu_kpis', c.setup) as Row;
      const people = peopleOf();
      const got = buKpiPool(db, h, act, s, people);
      if (c.alias) return { is_input: got === people, same_value: JSON.stringify(got) === JSON.stringify(people) };
      return c.ids ? got.map((p) => p.id) : got;
    }
    case 'unit_row':
      return buKpiUnitRow(db, me, { ...(getRow('pm_kpi_library', c.lib) as Row) }, c.co);
    case 'weight':
      return buKpiWeight(c.s, c.person, c.line ?? null);
    case 'add_weight':
      return buAddWeight(c.raw);
    case 'guests':
      // a non-finite weight must show here: JSON would turn NaN / Infinity into null and hide a kept one
      return new Map([...buKpiGuests(c.s)].map(([k, v]) => [k, v !== null && !Number.isFinite(v) ? `nonfinite:${v}` : v] as [string, unknown]));
    case 'band':
      return buBandOf(pyOf(c.bands), c.g);
    case 'flush':
      return buFollowFlush(db, h, me, c.cycle, touchedOf(c.touched), c.event ?? 'bu_kpi');
    case 'touch': {
      const t = touchedOf(c.touched);
      for (const [uid, retarget] of c.calls as [number, boolean | null][]) {
        if (retarget === null) buTouch(t, uid);
        else buTouch(t, uid, retarget);
      }
      return strKeyed(t);
    }
    case 'remark':
      return withSuperRemark(h, c.detail);
    case 'trail':
      return buApplyTrail(c.n);
    case 'cols':
      return buCols(db, h, cycOf(w, c.act));
    case 'flow27':
      return (c.steps as unknown[]).map((step) => {
        const s = step as Row | null;
        if (s !== null && typeof s === 'object' && 'set_year' in s) {
          w.sq.prepare('UPDATE cycles SET year=? WHERE id=?').run(s.set_year[1], s.set_year[0]);
          w.sq.exec('COMMIT');
          w.sq.exec('BEGIN');
          return null;
        }
        return cycleFlow27(db, h, cycOf(w, step));
      });
    case 'eid':
      return [...(c.vals as unknown[]).map((v) => jaEid(v)), ...((c.grades ?? []) as unknown[]).map((v) => gradeNum(v))];
    default:
      throw new Error(`unknown kind ${c.kind}`);
  }
}

/** The two inputs whose JSON form loses Python's float: a whole-number float is not an int to `_flow27_year`. */
function floatFix(c: Row): Row {
  if (c.id === 'flow27-dict-float-2030') return { ...c, steps: [{ dict: { year: new PyFloat(2030) } }] };
  if (c.id === 'flow27-float-raw') return { ...c, steps: [{ raw: new PyFloat(3) }] };
  if (c.id === 'so-log-n-float-one') return { ...c, st: { ...c.st, n: new PyFloat(1) } };
  return c;
}

/** `callerBegins` false: the caller opens no transaction, as the Python tests' sqlite3 connection does, so the writers' own BEGIN is what a refusal rolls back. */
function run(c0: Row, callerBegins = true): Row {
  const c = floatFix(c0);
  const w = world(c);
  // the apply shim writes straight to the world's store
  (w.db as unknown as { sq: DatabaseSync }).sq = w.sq;
  const calls: Row[] = [];
  const ctx: Row = {};
  const h = hooksOf(c, calls, new Map(), w.db);
  const out: Row = {};
  if (callerBegins) w.sq.exec('BEGIN');
  const end = (what: 'COMMIT' | 'ROLLBACK') => { if (w.sq.isTransaction) w.sq.exec(what); };
  try {
    out.result = plain(call(w, h, c, ctx));
    out.in_transaction = w.wrote();
    if (c.rollback_on_why && out.result !== null && typeof out.result === 'object' && (out.result as Row).why) {
      out.caught = 'rollback';
      end('ROLLBACK');
    } else end('COMMIT');
  } catch (e) {
    out.error = errName(e);
    if (e instanceof GradehRefusal) out.error_message = e.message;
    out.in_transaction = w.wrote();
    if (e instanceof GradehRefusal && c.catch === 'commit') {
      out.caught = 'commit';
      end('COMMIT');
    } else {
      if (e instanceof GradehRefusal && c.catch === 'rollback') out.caught = 'rollback';
      end('ROLLBACK');
    }
  }
  for (const a of ['final_st', 'final_touched']) if (a in ctx) out[a] = ctx[a];
  out.db = dump(w.sq);
  out.calls = calls;
  w.sq.close();
  return out;
}

describe('Mid-Year 13c-ii-a: the BU KPI writers, replayed against OneHR\'s own answers', () => {
  it('has every case answered', () => {
    expect(rows.length).toBe(421);
    expect(want.size).toBe(421);
  });
  for (const c of rows) {
    it(`${c.id}${c.direct ? ' (direct)' : ''}`, () => {
      expect(JSON.parse(JSON.stringify(plain(run(c))))).toEqual(want.get(c.id));
    });
  }
});

describe('Mid-Year 13c-ii-a: the writers open their own transaction when the caller has none', () => {
  for (const id of ['so-gh-refusal-insert-catch-rollback', 'so-gh-refusal-insert-added-w-catch-rollback', 'so-gh-refusal-update-catch-rollback']) {
    const c = rows.find((r) => r.id === id)!;
    it(`rolls back a refused write with no caller transaction ${id}`, () => {
      expect(JSON.parse(JSON.stringify(run(c, false)))).toEqual(want.get(c.id));
    });
  }
});

describe('Mid-Year 13c-ii-a: edges beyond the replayed cases, each against the Python source', () => {
  it('keeps the constants the oracle pins', () => {
    expect(RR_CAPTURE_BATCH).toBe(300);
    expect(BU_MID_COLS.length).toBe(9);
    expect(LIB_NUMBER_COLS).toContain('spread_json');
  });
  it('rowGet keeps its default and refuses a non-mapping', () => {
    expect(rowGet({ a: 1 }, 'b', 5)).toBe(5);
    expect(rowGet({ a: null }, 'a', 5)).toBeNull();
    expect(() => rowGet(new PyFloat(1), 'a')).toThrowError();
    expect(() => rowGet(null, 'a')).toThrowError();
  });
  it('binds onto the 13c-i hooks and the writers run through them', () => {
    const c = rows.find((r) => r.kind === 'save_one')!;
    const w = world(c);
    const h = hooksOf(c, [], new Map(), w.db);
    const b = bindApplyHooks(w.db, h);
    expect(typeof b.buKpiSaveOne).toBe('function');
    expect(typeof b.buKpiAddGuest).toBe('function');
    expect(typeof b.buFollowFlush).toBe('function');
    w.sq.close();
  });
});
