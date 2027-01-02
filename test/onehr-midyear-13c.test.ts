// Mid-Year slice 13c part 1: the KPI targets import's apply step. The TS port equals the fixture OneHR's own Python produced
// (cc994df2, `_kti_apply` with its real helpers) on an in-memory SQLite holding OneHR's own DDL (here node:sqlite, same CHECK / UNIQUE / FK).
// The 13c-ii writers are scripted hooks exactly as the oracle's shims are. Each case pins the plan, the result (or the exception's class name),
// whether a write ran, the committed database, the hook calls and the redo bucket. A raise rolls back and drops the bucket.
// 78 cases are `direct: true`: shapes `_kti_check` never produces (and foreign keys off), kept because the port's own guards must hold.
// Named mutants: scripts/onehr-parity/mutants_midyear_13c.py (each names its killing case).
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { GradehRefusal, PyError, buAddCycleRefusal, buKpiCovers, buKpiGuests, buTouch, ktiApply, ktiBuJoin, ktiMakeSetup, type ApplyDb, type ApplyHooks, type RedoBucket, type Touched } from '../packs/performance/onehr/midyear-kpi-import-apply';
import { ktiNewPlan, ktiNum } from '../packs/performance/onehr/midyear-kpi-import-model';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-13c-cc994df2.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-13c.json', 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const want = new Map<string, Row>((fx.results as { id: string; expected: Row }[]).map((r) => [r.id, r.expected]));
const rows: Row[] = cases.cases;
const SENTINEL = '2000-01-01 00:00:00';

const SCHEMA = `
CREATE TABLE cycles (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, ends_on TEXT,
  is_active INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT, archived_at TEXT);
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, full_name TEXT NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('user','admin')), employee_id TEXT UNIQUE, business_group TEXT, company TEXT, department TEXT, job_grade INTEGER);
CREATE TABLE pm_kpi_library (id INTEGER PRIMARY KEY AUTOINCREMENT, business_group TEXT NOT NULL, company TEXT NOT NULL DEFAULT '*',
  department TEXT NOT NULL, tier_n INTEGER NOT NULL, job_grade TEXT NOT NULL DEFAULT '*', kpi_name TEXT NOT NULL, category TEXT, description TEXT,
  unit TEXT, method TEXT NOT NULL CHECK(method IN ('more','less')), rate1 REAL, rate2 REAL, rate3 REAL, rate4 REAL, rate5 REAL, threshold REAL,
  target REAL, multiple INTEGER, excellence REAL, weightage_default REAL, spread_json TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), created_by INTEGER, updated_at TEXT, updated_by INTEGER,
  bu_level INTEGER NOT NULL DEFAULT 0, job_grades TEXT, departments TEXT, department_mode TEXT NOT NULL DEFAULT 'include');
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

/** Python's exception class name for what the port (or the store) threw. */
function errName(e: unknown): string {
  const err = e as Error & { errcode?: number };
  if (/constraint/i.test(err.message ?? '') && err.code === 'ERR_SQLITE_ERROR') return 'IntegrityError';
  return err.name;
}
const bind = (p: unknown[] = []) => p.map((v) => (typeof v === 'boolean' ? Number(v) : v === undefined ? null : v)) as (string | number | null)[];

function world(c: Row) {
  const sq = new DatabaseSync(':memory:');
  sq.exec(SCHEMA);
  sq.exec(`PRAGMA foreign_keys=${c.direct ? 'OFF' : 'ON'}`);
  for (const [table, key] of SEED) {
    for (const r of (c.seed[key] ?? []) as Row[]) {
      const ks = Object.keys(r);
      sq.prepare(`INSERT INTO ${table} (${ks.join(',')}) VALUES (${ks.map(() => '?').join(',')})`).run(...bind(ks.map((k) => r[k])));
    }
  }
  let wrote = false;
  const db: ApplyDb = {
    get: (sql, p) => sq.prepare(sql).get(...bind(p)) as Row | undefined,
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
  return { targets: all('pm_kpi_targets'), approvers: all('pm_kpi_target_approvers'), bu: all('pm_bu_kpis') };
}

function hooksOf(c: Row, calls: Row[], bucket: RedoBucket, db: ApplyDb): ApplyHooks {
  const script: Row = c.script ?? {};
  const sortedSt = (st: Row) => Object.fromEntries(Object.entries(st).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return {
    redoBucket: () => bucket,
    buPersonCycleRefusal: (_me, act, srow) => {
      calls.push({ hook: '_bu_person_cycle_refusal', cycle: act.id, carriers: srow.carriers, weight_mode: srow.weight_mode });
      return script.cycle_refusal ?? null;
    },
    buKpiSaveOne: (me, act, bg, co, lib, st, extra, touched) => {
      const how = (script.save_one ?? {})[`${co}|${lib.kpi_name}`] ?? 'ok';
      calls.push({ hook: '_bu_kpi_save_one', bg, co, lib: lib.id, extra, touched: touched !== null, how, st: sortedSt(st) });
      if (how === 'raise') throw new PyError('RuntimeError', 'setup writer failed');
      const cols = ['cycle_id', 'business_group', 'company', 'library_id', 'kpi_name', 'category', 'unit', 'method', 'rate1', 'rate2', 'rate3', 'rate4', 'rate5', 'threshold', 'target', 'multiple', 'excellence', 'carriers', 'carriers_json', 'weight_mode', 'weight', 'bands_json', 'updated_by'];
      const stc = cols.slice(3, -1);
      const vals = [act.id, bg, co, ...stc.map((k) => st[k]), me.id];
      const i = Number(db.run(`INSERT INTO pm_bu_kpis(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, vals).lastInsertRowid);
      if (how === 'refuse') throw new GradehRefusal('refused');
      return [db.get('SELECT * FROM pm_bu_kpis WHERE id=?', [i])!, st.n];
    },
    buKpiApply: (_me, _act, s, people, only, touched) => {
      calls.push({ hook: '_bu_kpi_apply', setup: s.id, people: people.map((p) => p.id), only, touched: touched !== null });
      return { held: Boolean((script.held ?? {})[String(only)]) };
    },
    buFillCarry: (_me, _act, s, tids) => {
      calls.push({ hook: '_bu_fill_carry', setup: s.id, tids: [...tids] });
    },
    buKpiAddGuest: (_me, _act, s, person, weight, adopt, touched) => {
      calls.push({ hook: '_bu_kpi_add_guest', setup: s.id, person: person.id, weight, adopt, touched: touched !== null });
      return [1, (script.guest_why ?? {})[String(person.id)] ?? null];
    },
    buFollowFlush: (_me, cid, touched: Touched, event) => {
      calls.push({ hook: '_bu_follow_flush', cycle: cid, touched: Object.fromEntries([...touched.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), v])), event });
      if (script.flush_raise) throw new PyError('RuntimeError', 'flush failed');
      return [0, 0, script.left ?? 0];
    },
  };
}

function run(c: Row): Row {
  const w = world(c);
  const calls: Row[] = [];
  const bucket: RedoBucket = new Map();
  const out: Row = {};
  try {
    out.plan = ktiNewPlan(structuredClone(c.m), c.decisions ?? null).map((g: Row) => ({ gkey: g.gkey, target_id: g.target_id, target_text: g.target_text, holders: g.holders.length, guests: g.guests.length }));
  } catch (e) {
    out.plan = `raises ${errName(e)}`;
  }
  w.sq.exec('BEGIN');
  try {
    const res = ktiApply(w.db, hooksOf(c, calls, bucket, w.db), { id: 1 }, c.period, { valid: structuredClone(c.chk.valid) }, structuredClone(c.m), c.decisions ?? null);
    out.result = res;
    out.in_transaction = w.wrote();
    w.sq.exec('COMMIT');
  } catch (e) {
    w.sq.exec('ROLLBACK');
    out.error = errName(e);
  }
  out.db = dump(w.sq);
  out.calls = calls;
  out.redo = Object.fromEntries([...bucket.entries()].map(([k, d]) => [String(k), Object.fromEntries([...d.entries()].map(([u, v]) => [String(u), v]))]));
  w.sq.close();
  return out;
}

describe('Mid-Year 13c-i: the KPI import apply, replayed against OneHR\'s own answers', () => {
  it('has every case answered, 78 of them direct', () => {
    expect(rows.length).toBe(184);
    expect(want.size).toBe(184);
    expect(rows.filter((r) => r.direct).length).toBe(78);
  });
  for (const c of rows) {
    it(`${c.id}${c.direct ? ' (direct)' : ''}`, () => {
      expect(JSON.parse(JSON.stringify(run(c)))).toEqual(want.get(c.id));
    });
  }
});

// Own checks of the helpers' edges the 184 replayed cases do not reach through `ktiApply` (the expected values are the Python source's,
// read line by line at cc994df2: 54181, 54243, 54660, 141647, 48434, 48460).
describe('Mid-Year 13c-i: helper edges, each against the Python source', () => {
  const noHooks = (calls: Row[] = []): ApplyHooks => ({
    redoBucket: () => new Map(),
    buPersonCycleRefusal: () => null,
    buKpiSaveOne: (_me, _act, _bg, _co, _lib, st) => {
      calls.push({ st });
      return [{ id: 7 }, 0];
    },
    buKpiApply: (_me, _act, s) => {
      calls.push({ applied: s });
      return { held: false };
    },
    buFillCarry: () => {},
    buKpiAddGuest: () => [1, null],
    buFollowFlush: () => [0, 0, 0],
  });
  const seed = {
    cycles: [{ id: 1, code: 'C1', name: 'One' }],
    users: [
      { id: 1, username: 'a', full_name: 'A', password_hash: 'x', role: 'admin', employee_id: 'ADM', business_group: 'BG1', company: 'CoA' },
      { id: 11, username: 'u11', full_name: 'P', password_hash: 'x', role: 'user', employee_id: 'ZZ11', business_group: 'BG1', company: 'CoA' },
    ],
    library: [{ id: 1, business_group: 'BG1', department: 'D', tier_n: 1, kpi_name: 'Lib', method: 'more' }],
    targets: [{ id: 5, cycle_id: 1, subject_id: 11, kpi_name: 'Lib', weightage: 10, method: 'more', business_group: 'BG1' }],
    bu: [{ id: 3, cycle_id: 1, business_group: 'BG1', company: 'CoA', kpi_name: 'Lib', method: 'more', carriers: 'pick', carriers_json: '' }],
  };
  it('buKpiGuests reads bad JSON as no guests (54181)', () => {
    expect(buKpiGuests({ carriers_json: '{bad' }).size).toBe(0);
    // a >4300-digit int is Python's ValueError, which OneHR's `except ValueError` swallows too (merge review F2)
    expect(buKpiGuests({ carriers_json: '{"weight": ' + '1'.repeat(4301) + '}' }).size).toBe(0);
    expect(buKpiGuests({ carriers_json: '{"guests": {"zz1": 2}}' }).get('ZZ1')).toBe(2);
  });
  it('buKpiCovers: an empty department matches an empty list entry; an unknown mode covers nobody (54243)', () => {
    const s = { business_group: 'BG1', company: 'CoA', carriers: 'departments', carriers_json: '{"departments": [""]}' };
    const p = { employee_id: 'ZZ1', business_group: 'BG1', company: 'CoA', department: null, job_grade: 1 };
    expect(buKpiCovers(s, p)).toBe(true);
    expect(buKpiCovers({ ...s, carriers: 'bogus' }, p)).toBe(false);
  });
  it('buAddCycleRefusal refuses a setup that is not holders at its own weight (54660)', () => {
    expect(buAddCycleRefusal(noHooks(), {}, {}, { carriers: 'pick', weight_mode: 'own' })).not.toBeNull();
    expect(buAddCycleRefusal(noHooks(), {}, {}, { carriers: 'holders', weight_mode: 'one' })).not.toBeNull();
    expect(buAddCycleRefusal(noHooks(), {}, {}, { carriers: 'holders', weight_mode: 'own' })).toBeNull();
  });
  it('buTouch keeps an earlier retarget flag and sets it on request (141647)', () => {
    const t: Touched = new Map();
    buTouch(t, 4, true);
    buTouch(t, 4);
    expect(t.get(4)).toBe(true);
    buTouch(t, 0, true);
    expect(t.has(0)).toBe(false);
  });
  it('ktiMakeSetup lists one holder once, sorted, and raises TypeError for a holder with no user (48434)', () => {
    const calls: Row[] = [];
    const w = world({ seed, direct: true });
    const g = { lib_id: 1, target: { rate1: 1, rate2: 2, rate3: 3, rate4: 4, rate5: 5, threshold: 0, target: 9, multiple: 1, excellence: 6, unit: 'RM', method: 'more' }, bg: 'BG1', co: 'CoB', holders: [{ subject_id: 11 }, { subject_id: 11 }], guests: [], bu_here: true };
    expect(ktiMakeSetup(w.db, noHooks(calls), { id: 1 }, { id: 1 }, g, new Map())).toBe(7);
    expect(JSON.parse(calls[0]!.st.carriers_json)).toEqual({ people: ['ZZ11'] });
    expect(() => ktiMakeSetup(w.db, noHooks(), { id: 1 }, { id: 1 }, { ...g, holders: [{ subject_id: 999 }] }, new Map())).toThrowError(/NoneType/);
    w.sq.close();
  });
  it('ktiBuJoin reads an empty carriers text as {} and hands the writer the setup it just updated (48460)', () => {
    const calls: Row[] = [];
    const w = world({ seed, direct: true });
    expect(ktiBuJoin(w.db, noHooks(calls), { id: 1 }, { id: 1 }, { subject_id: 11, setup_id: 3 }, 5, 3, new Map())).toBe(true);
    expect(JSON.parse(calls[0]!.applied.carriers_json)).toEqual({ people: ['ZZ11'] });
    w.sq.close();
  });
  it('ktiApply finds a person\'s line by person AND name, so a second line of the same person is not linked by the first one\'s decision', () => {
    const base = rows.find((r) => r.id === 'join-holders-add')!;
    const c = structuredClone(base);
    c.chk.valid.push({ ...c.chk.valid[0], kpi_name: 'KPI B' });
    const w = world(c);
    const calls: Row[] = [];
    w.sq.exec('BEGIN');
    ktiApply(w.db, hooksOf(c, calls, new Map(), w.db), { id: 1 }, c.period, { valid: c.chk.valid }, structuredClone(c.m), c.decisions);
    w.sq.exec('COMMIT');
    const linked = w.sq.prepare("SELECT kpi_name, bu_kpi_id FROM pm_kpi_targets WHERE subject_id=11 ORDER BY id").all() as Row[];
    expect(linked.map((r) => [r.kpi_name, r.bu_kpi_id !== null])).toEqual([['KPI A', true], ['KPI B', false]]);
    w.sq.close();
  });
});

describe('ktiNum reads a text figure as Python 3.11 float() does', () => {
  // values taken from python3.11: round(float(x), 6), None on ValueError
  it.each([
    ['﻿5', null],
    ['٥', 5],
    ['\x855', 5],
    [' 5 ', 5],
    ['\x1c5', null],
    ['5_0', 50],
    ['1.23456789', 1.234568],
  ])('%j', (x, want) => {
    expect(ktiNum(x)).toBe(want);
  });
});
