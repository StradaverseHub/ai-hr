// Mid-Year slice 13c part 2b: `_bu_kpi_apply` and its helpers. The TS port equals the fixture OneHR's own Python produced (cc994df2, the real defs
// exec'd on an in-memory SQLite holding OneHR's DDL; here node:sqlite, same CHECK / UNIQUE / FK). The hooks that are not the real rule
// (chair world, redo withhold, rating refresh, pre-run, display_company, super remark) are scripted exactly as the oracle's shims are.
// Each case pins the result (or the exception's class name), whether a transaction was still open, the touched map, the 13 committed tables,
// the hook calls and the redo bucket. Non-finite floats are the fixture's {"$float": ...} tags: decoded on the way in, tagged on the way out.
// Named mutants: scripts/onehr-parity/mutants_midyear_13c2b.py.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { PyError } from '../packs/performance/onehr/midyear-py-json';
import type { BuDb } from '../packs/performance/onehr/midyear-bu-kpi-writers';
import {
  adminKpiInsert, bindBuApply, buFillCarry, buKpiApply, buKpiApplyHook, buKpiBackToModeration, buKpiNotice, buLineLocked, buLineRelease, buLineUnitFill,
  buMeaning, buNum, confirmationSetAsideIds, eidResolve, eidResolveMany, mchatScope, pmKpiModerator, reopenPmSeed, setupReleasedMany, type BuApplyHooks,
} from '../packs/performance/onehr/midyear-bu-kpi-apply';
import type { Touched } from '../packs/performance/onehr/midyear-kpi-import-apply';
import { PyFloat } from '../packs/performance/onehr/midyear-kpi-import-model';

const I64 = 2n ** 63n;
/** Python ints are exact: an integer literal past 2**53 that SQLite can still hold as INTEGER is read as a bigint, never rounded to a double. */
function exact(_k: string, v: unknown, ctx?: { source?: string }): unknown {
  if (typeof v === 'number' && ctx?.source !== undefined && /^-?\d+$/.test(ctx.source) && !Number.isSafeInteger(v)) {
    const b = BigInt(ctx.source);
    if (b >= -I64 && b < I64) return b;
  }
  return v;
}
const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf8'), exact as never);
const fx = readJson('scripts/onehr-parity/fixtures/midyear-13c2b-cc994df2.json');
const cases = readJson('scripts/onehr-parity/cases-midyear-13c2b.json');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const want = new Map<string, Row>((fx.results as { id: string; expected: Row }[]).map((r) => [r.id, r.expected]));
const rows: Row[] = cases.cases;
const SENTINEL = '2000-01-01 00:00:00';

/** Test-only: the fixture's {"$float": tag} back to the number it stands for, recursively. */
function decode(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(decode);
  if (x !== null && typeof x === 'object') {
    const o = x as Row;
    const ks = Object.keys(o);
    if (ks.length === 1 && ks[0] === '$float') {
      return { NaN: Number.NaN, Infinity: Number.POSITIVE_INFINITY, '-Infinity': Number.NEGATIVE_INFINITY, '-0': -0 }[o.$float as string];
    }
    return Object.fromEntries(ks.map((k) => [k, decode(o[k])]));
  }
  return x;
}
/** The fixture's strict-JSON form of a result: NaN, +-Infinity and -0 become {"$float": ...}. */
function tag(x: unknown): unknown {
  if (typeof x === 'number') {
    if (Number.isNaN(x)) return { $float: 'NaN' };
    if (x === Number.POSITIVE_INFINITY) return { $float: 'Infinity' };
    if (x === Number.NEGATIVE_INFINITY) return { $float: '-Infinity' };
    if (Object.is(x, -0)) return { $float: '-0' };
    return x;
  }
  if (Array.isArray(x)) return x.map(tag);
  if (x !== null && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, tag(v)]));
  return x;
}

const SCHEMA = `
CREATE TABLE cycles (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, ends_on TEXT,
  is_active INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT, archived_at TEXT, year INTEGER);
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, full_name TEXT NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('user','admin')), employee_id TEXT UNIQUE, business_group TEXT, company TEXT, department TEXT, job_grade INTEGER,
  manager_id INTEGER REFERENCES users(id), is_demo INTEGER NOT NULL DEFAULT 0, left_at TEXT);
CREATE TABLE user_employee_ids (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), employee_id TEXT NOT NULL,
  linked_at TEXT NOT NULL, linked_by INTEGER REFERENCES users(id), removed_at TEXT, removed_by INTEGER REFERENCES users(id));
CREATE UNIQUE INDEX idx_user_eids_active ON user_employee_ids(employee_id) WHERE removed_at IS NULL;
CREATE INDEX idx_user_eids_user ON user_employee_ids(user_id);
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
CREATE TABLE pm_kpi_approvals (id INTEGER PRIMARY KEY AUTOINCREMENT, kpi_target_id INTEGER NOT NULL REFERENCES pm_kpi_targets(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, action TEXT NOT NULL CHECK(action IN ('confirm','adjust')), original_value REAL, adjusted_value REAL, justification TEXT,
  acted_by INTEGER REFERENCES users(id), acted_at TEXT NOT NULL DEFAULT (datetime('now')), on_behalf INTEGER NOT NULL DEFAULT 0, UNIQUE(kpi_target_id, seq));
CREATE TABLE pm_kpi_results (id INTEGER PRIMARY KEY AUTOINCREMENT, kpi_target_id INTEGER NOT NULL UNIQUE REFERENCES pm_kpi_targets(id) ON DELETE CASCADE,
  actual_value REAL NOT NULL, note TEXT, submitted_at TEXT NOT NULL DEFAULT (datetime('now')), submitted_by INTEGER REFERENCES users(id),
  admin_filled INTEGER NOT NULL DEFAULT 0, draft INTEGER NOT NULL DEFAULT 0);
CREATE TABLE pm_checkins (id INTEGER PRIMARY KEY AUTOINCREMENT, kpi_target_id INTEGER NOT NULL UNIQUE REFERENCES pm_kpi_targets(id) ON DELETE CASCADE,
  answer TEXT NOT NULL CHECK(answer IN ('on_track','at_risk','off_track','nothing_yet')), note TEXT, answered_by INTEGER NOT NULL REFERENCES users(id),
  asked_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT);
CREATE TABLE pm_kpi_set_aside (id INTEGER PRIMARY KEY AUTOINCREMENT, cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, lines_json TEXT NOT NULL, n_lines INTEGER NOT NULL DEFAULT 0, source TEXT,
  set_by INTEGER REFERENCES users(id), set_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX idx_kpi_set_aside_subject ON pm_kpi_set_aside(cycle_id, subject_id);
CREATE TABLE result_releases (cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE, subject_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('pm','pot')), released_at TEXT NOT NULL DEFAULT (datetime('now')), released_by INTEGER REFERENCES users(id),
  PRIMARY KEY(cycle_id, subject_id, kind));
CREATE TABLE leader_releases (cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE, subject_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('pm','pot','talent')), released_at TEXT NOT NULL DEFAULT (datetime('now')), released_by INTEGER REFERENCES users(id),
  PRIMARY KEY(cycle_id, subject_id, kind));
CREATE TABLE pm_manager_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, reviewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE, report_id INTEGER REFERENCES users(id) ON DELETE CASCADE, stage TEXT,
  role TEXT NOT NULL CHECK(role IN ('user','agent')), content TEXT NOT NULL, quick_replies TEXT, card TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
  scope TEXT, quoted TEXT);
CREATE TABLE pm_kpi_moderation_drafts (id INTEGER PRIMARY KEY AUTOINCREMENT, kpi_target_id INTEGER NOT NULL REFERENCES pm_kpi_targets(id) ON DELETE CASCADE,
  approver_id INTEGER NOT NULL REFERENCES users(id), adjusted_value REAL, justification TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(kpi_target_id, approver_id));
CREATE TABLE pm_review_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK(role IN ('user','agent')), content TEXT NOT NULL,
  quick_replies TEXT, card TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), stage TEXT);
CREATE TABLE pm_kpi_nr (id INTEGER PRIMARY KEY AUTOINCREMENT, cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kpi_target_id INTEGER NOT NULL REFERENCES pm_kpi_targets(id) ON DELETE CASCADE,
  set_by INTEGER REFERENCES users(id) ON DELETE SET NULL, set_at TEXT NOT NULL DEFAULT (datetime('now')), reason TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL CHECK(mode IN ('equal','own')), before_json TEXT NOT NULL, after_json TEXT NOT NULL, locked_at TEXT,
  locked_by INTEGER REFERENCES users(id) ON DELETE SET NULL, noted_at TEXT, undone_at TEXT, undone_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  undone_why TEXT);
`;
const SEED: [string, string][] = [
  ['cycles', 'cycles'], ['users', 'users'], ['user_employee_ids', 'linked_ids'], ['pm_kpi_library', 'library'], ['pm_bu_kpis', 'bu'], ['pm_kpi_targets', 'targets'],
  ['pm_kpi_target_approvers', 'approvers'], ['pm_kpi_approvals', 'approvals'], ['pm_kpi_results', 'results'], ['pm_checkins', 'checkins'],
  ['pm_kpi_set_aside', 'set_aside'], ['result_releases', 'result_releases'], ['leader_releases', 'leader_releases'], ['pm_kpi_moderation_drafts', 'drafts'],
  ['pm_kpi_nr', 'nr'], ['pm_review_chat', 'review_chat'], ['pm_manager_chat', 'manager_chat'],
];
const DUMP: [string, string][] = [
  ['bu', 'pm_bu_kpis'], ['targets', 'pm_kpi_targets'], ['library', 'pm_kpi_library'], ['activity', 'activity_log'], ['approvers', 'pm_kpi_target_approvers'],
  ['approvals', 'pm_kpi_approvals'], ['results', 'pm_kpi_results'], ['checkins', 'pm_checkins'], ['drafts', 'pm_kpi_moderation_drafts'],
  ['review_chat', 'pm_review_chat'], ['manager_chat', 'pm_manager_chat'], ['set_aside', 'pm_kpi_set_aside'], ['nr', 'pm_kpi_nr'],
];

/** Python's exception class name for what the port (or the store) threw. */
function errName(e: unknown): string {
  const err = e as Error & { code?: string };
  if (/constraint/i.test(err.message ?? '') && err.code === 'ERR_SQLITE_ERROR') return 'IntegrityError';
  return err.name;
}
const bind = (p: unknown[] = []) => p.map((v) => (typeof v === 'boolean' ? Number(v) : v === undefined ? null : v)) as (string | number | bigint | null)[];
/** Reads keep a big INTEGER exact as a bigint (node:sqlite otherwise throws past 2**53); a safe one comes back as a number. */
function big<T extends { setReadBigInts(b: boolean): void }>(st: T): T {
  st.setReadBigInts(true);
  return st;
}
const narrow = (r: Row | undefined) => (r === undefined ? r : Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'bigint' && Number.isSafeInteger(Number(v)) && BigInt(Number(v)) === v ? Number(v) : v])));

function insert(sq: DatabaseSync, table: string, r: Row) {
  const ks = Object.keys(r);
  sq.prepare(`INSERT INTO ${table} (${ks.join(',')}) VALUES (${ks.map(() => '?').join(',')})`).run(...bind(ks.map((k) => r[k])));
}

function world(c: Row) {
  const sq = new DatabaseSync(':memory:');
  sq.exec(SCHEMA);
  sq.exec(`PRAGMA foreign_keys=${c.direct ? 'OFF' : 'ON'}`);
  const seed = decode(c.seed) as Row;
  for (const b of (seed.bulk_users ?? []) as Row[]) {
    for (let j = 0; j < b.n; j++) {
      insert(sq, 'users', {
        id: b.from + j, username: `b${b.from + j}`, full_name: (b.names ?? {})[String(j)] ?? `N${String(j).padStart(4, '0')}`, password_hash: 'x', role: 'user',
        employee_id: `${b.pre}${String(j).padStart(4, '0')}`, business_group: b.bg, company: b.co, department: 'Dept', job_grade: 15,
      });
    }
  }
  for (const [table, key] of SEED) for (const r of (seed[key] ?? []) as Row[]) insert(sq, table, r);
  for (const b of (seed.bulk_set_aside ?? []) as Row[]) {
    for (let j = 0; j < b.n; j++) insert(sq, 'pm_kpi_set_aside', { cycle_id: b.cycle, subject_id: b.from + j, lines_json: '[]', n_lines: 0, source: b.source });
  }
  const db: BuDb = {
    get: (sql, p) => narrow(big(sq.prepare(sql)).get(...bind(p)) as Row | undefined),
    all: (sql, p) => (big(sq.prepare(sql)).all(...bind(p)) as Row[]).map((r) => narrow(r) as Row),
    run: (sql, p) => sq.prepare(sql).run(...bind(p)),
    begin: () => sq.exec('BEGIN'),
    inTransaction: () => sq.isTransaction,
  };
  return { sq, db };
}

function readAll(sq: DatabaseSync, t: string): Row[] {
  return (big(sq.prepare(`SELECT * FROM ${t} ORDER BY id`)).all() as Row[]).map((r) => narrow(r) as Row);
}
function dump(sq: DatabaseSync) {
  const fix = (rs: Row[]) => rs.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k.endsWith('_at') && v !== null && v !== SENTINEL ? '<now>' : v])));
  return Object.fromEntries(DUMP.map(([k, t]) => [k, fix(readAll(sq, t))]));
}

/** What Python's JSON round trip makes of a result: maps are objects, a float is its number, a set is a list. */
function plain(x: unknown): unknown {
  if (x instanceof PyFloat) return x.v;
  if (typeof x === 'bigint') return x;
  if (x instanceof Map) return Object.fromEntries([...x.entries()].map(([k, v]) => [String(k), plain(v)]));
  if (Array.isArray(x)) return x.map(plain);
  if (x !== null && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, plain(v)]));
  return x;
}
const strKeyed = (t: Touched | null) => (t === null ? null : Object.fromEntries([...t.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), v])));
const touchedOf = (spec: Row | null | undefined): Touched | null => (spec === null || spec === undefined ? null : new Map(Object.entries(spec).map(([k, v]) => [Number(k), v as boolean])));

type Ctx = { script: Row; calls: Row[]; bucket: Map<unknown, Map<unknown, Row[]>>; cache: Map<string, boolean>; finalTouched?: Row | null };

function hooksOf(c: Row, ctx: Ctx): BuApplyHooks {
  const ch: Row = (c.world ?? {}).chair ?? { on: false, chair: null, moderate: true, delegate: null, raises: false };
  const log = (hook: string, kw: Row) => ctx.calls.push({ ...kw, hook });
  return {
    reqCache: () => ctx.cache,
    participantSql: () => {
      throw new Error('participant_sql is not a hook of this slice');
    },
    displayCompany: (_bg, co) => `D:${co}`,
    superRemarkNow: () => ctx.script.remark ?? null,
    gradehBuRefresh: () => {
      throw new Error('gradeh_bu_refresh is not reached');
    },
    buGuestRefusal: () => {
      throw new Error('_bu_guest_refusal is not reached');
    },
    kpeRecordsFollow: () => {
      throw new Error('_kpe_records_follow is not reached');
    },
    chairOn: () => ch.on,
    chairState: () => {
      if (ch.raises === 'value') throw new PyError('ValueError', 'not an app-context error');
      if (ch.raises) throw new PyError('RuntimeError', 'no app context');
      return { chair: ch.chair, ticks: { moderate: ch.moderate }, delegate: ch.delegate };
    },
    redoBucket: () => ctx.bucket,
    redoWithhold: (_db, act, p, actorId) => {
      const mine = ctx.bucket.get(act.id);
      const changes = mine?.get(p.id) ?? [];
      mine?.delete(p.id);
      if (mine === undefined || mine.size === 0) ctx.bucket.delete(act.id);
      log('_redo_withhold', { person: p.id, actor: actorId ?? null, n: changes.length });
      return Boolean(ctx.script.withhold_true) && changes.length > 0;
    },
    ratingRecordRefresh: (_db, cycleId, sids, event, actorId, commit) => log('_rating_record_refresh', { cycle: cycleId, sids: [...sids], event, actor: actorId ?? null, commit }),
    prerunOnEvent: (_db, cycleId, sids, event) => log('_prerun_on_event', { cycle: cycleId, sids: [...sids], event }),
  } as unknown as BuApplyHooks;
}

function call(w: ReturnType<typeof world>, h: BuApplyHooks, c: Row, ctx: Ctx): unknown {
  const db = w.db;
  const me = { id: 1 };
  const getRow = (t: string, id: unknown) => db.get(`SELECT * FROM ${t} WHERE id=?`, [id]) ?? null;
  const k = c.kind as string;
  switch (k) {
    case 'apply': {
      const act = getRow('cycles', c.act) as Row;
      const s = getRow('pm_bu_kpis', c.setup) as Row;
      const people = (c.people as number[]).map((u) => ({ ...(getRow('users', u) as Row) }));
      const t = touchedOf(c.touched);
      try {
        return buKpiApply(db, h, me, act, s, people, { only: c.only ?? null, remove: c.remove ?? false, lockedOk: c.locked_ok ?? false, touched: t, late: c.late ?? false });
      } finally {
        ctx.finalTouched = strKeyed(t);
      }
    }
    case 'fill_carry':
      return buFillCarry(db, h, me, getRow('cycles', c.act) as Row, getRow('pm_bu_kpis', c.setup) as Row, c.tids);
    case 'locked':
      return (c.tids as unknown[]).map((v) => buLineLocked(db, v));
    case 'unit_fill':
      return (c.tids as unknown[]).map((v) => buLineUnitFill(db, v));
    case 'release':
      return buLineRelease(db, me, { ...(getRow('pm_kpi_targets', c.tid) as Row) });
    case 'back_to_mod': {
      const act = getRow('cycles', c.act) as Row;
      const changed = (c.changed as [number, number][]).map(([u, t]) => [{ ...(getRow('users', u) as Row) }, getRow('pm_kpi_targets', t) as Row] as [Row, Row]);
      const out = { ...(c.out ?? { remoderated: 0, kept_moderated: 0 }) } as Row;
      const t = touchedOf(c.touched);
      try {
        buKpiBackToModeration(db, h, me, act, changed, out, t, c.keep ?? false);
      } finally {
        ctx.finalTouched = strKeyed(t);
      }
      return out;
    }
    case 'admin_insert': {
      const act = getRow('cycles', c.act) as Row;
      const p = { ...(getRow('users', c.person) as Row) };
      const lib = c.lib !== undefined && c.lib !== null ? { id: c.lib } : null;
      return adminKpiInsert(db, h, me, p, act, c.name, { ...c.vals }, c.mod, lib, {
        how: c.how ?? '', buKpiId: c.bu_kpi_id ?? null, log: c.log === undefined ? true : c.log, redo: c.redo === undefined ? true : c.redo, notify: c.notify === undefined ? true : c.notify,
      });
    }
    case 'moderator':
      return pmKpiModerator(db, h, { ...(getRow('users', c.subject) as Row) }, c.mm_eid, c.name);
    case 'meaning':
      return (decode(c.pairs) as [unknown, unknown][]).map(([a, b]) => buMeaning(a, b));
    case 'num':
      return (decode(c.vals) as unknown[]).map((v) => buNum(v));
    case 'released_many':
      return setupReleasedMany(db, c.ids, c.cycle, c.rel_kind);
    case 'set_aside':
      return [...confirmationSetAsideIds(db, c.cycle, c.ids)].sort((a, b) => a - b);
    case 'notice':
      buKpiNotice(db, getRow('cycles', c.act) as Row, { ...(getRow('users', c.person) as Row) }, c.names, c.lifted, c.approvers);
      return null;
    case 'mchat_scope':
      return mchatScope(c.stage);
    case 'reopen_seed':
      return Object.fromEntries([...reopenPmSeed(db, c.tids, c.approver ?? null, c.lines_only ?? false)].sort((a, b) => a[0] - b[0]).map(([a, b]) => [String(a), b]));
    case 'eid_many':
      return Object.fromEntries([...eidResolveMany(db, c.eids)].map(([e, [r, via]]) => [e, [r.id, via, via ? r.linked_eid : null]]));
    default:
      throw new Error(`unknown kind ${k}`);
  }
}

/** The caller opens no transaction (as the Python tests' sqlite3 connection does): the writers begin their own; success commits, a raise rolls back. */
function run(c: Row): Row {
  const w = world(c);
  const ctx: Ctx = { script: c.script ?? {}, calls: [], bucket: new Map(), cache: new Map() };
  const h = hooksOf(c, ctx);
  const out: Row = {};
  try {
    out.result = plain(call(w, h, c, ctx));
    out.in_transaction = w.sq.isTransaction;
    if (w.sq.isTransaction) w.sq.exec('COMMIT');
  } catch (e) {
    out.error = errName(e);
    out.in_transaction = w.sq.isTransaction;
    if (w.sq.isTransaction) w.sq.exec('ROLLBACK');
  }
  if (ctx.finalTouched !== undefined) out.final_touched = ctx.finalTouched;
  out.db = dump(w.sq);
  out.calls = ctx.calls;
  out.redo = Object.fromEntries([...ctx.bucket.entries()].map(([a, d]) => [String(a), Object.fromEntries([...d.entries()].map(([b, v]) => [String(b), plain(v)]))]));
  w.sq.close();
  return tag(plain(out)) as Row;
}

describe('Mid-Year 13c-ii-b: _bu_kpi_apply and its helpers, replayed against OneHR\'s own answers', () => {
  it('has every case answered', () => {
    expect(rows.length).toBe(253);
    expect(want.size).toBe(253);
  });
  for (const c of rows) {
    it(`${c.id}${c.direct ? ' (direct)' : ''}`, () => {
      expect(run(c)).toEqual(want.get(c.id));
    });
  }
});

describe('Mid-Year 13c-ii-b: edges beyond the replayed cases', () => {
  it('buLineRelease: a >4300-digit int in bu_prev_json is Python\'s ValueError, read as no previous values like bad JSON (merge review F2)', () => {
    const c = rows.find((r) => r.id === 'rel-bad-prev-json')!;
    const big = { ...c, seed: { ...c.seed, targets: c.seed.targets.map((t: Row) => ({ ...t, bu_prev_json: '{"weight": ' + '1'.repeat(4301) + '}' })) } };
    expect(run(big)).toEqual(want.get('rel-bad-prev-json'));
  });
  it('adminKpiInsert: an explicit null option is falsy, like Python None', () => {
    for (const [id, opt] of [['ai-no-log', 'log'], ['ai-no-redo', 'redo'], ['ai-not-notified', 'notify']] as const) {
      const c = rows.find((r) => r.id === id)!;
      expect(c[opt], id).toBe(false);
      expect(run({ ...c, [opt]: null }), id).toEqual(want.get(id));
    }
  });
  it('eidResolve: a truthy non-string raises like Python', () => {
    const c = rows.find((r) => r.kind === 'apply')!;
    const w = world(c);
    expect(() => eidResolve(w.db, 5)).toThrow(PyError);
    expect(eidResolve(w.db, null)).toEqual([null, false]);
    expect(eidResolve(w.db, 0)).toEqual([null, false]);
    w.sq.close();
  });
  it('decodes and tags the fixture floats', () => {
    const d = decode({ a: [{ $float: 'NaN' }, { $float: 'Infinity' }, { $float: '-Infinity' }, { $float: '-0' }], b: 1 }) as Row;
    expect(Number.isNaN(d.a[0])).toBe(true);
    expect(d.a[1]).toBe(Infinity);
    expect(d.a[2]).toBe(-Infinity);
    expect(Object.is(d.a[3], -0)).toBe(true);
    expect(tag(d)).toEqual({ a: [{ $float: 'NaN' }, { $float: 'Infinity' }, { $float: '-Infinity' }, { $float: '-0' }], b: 1 });
  });
  it('the leader-tier scopes of the manager chat raise (the request context is not in this port)', () => {
    for (const st of ['calibration', 'calibration_pot', 'talent_box', 'group_calib', 'bu_tbox']) {
      expect(() => mchatScope(st), st).toThrow(PyError);
      try {
        mchatScope(st);
      } catch (e) {
        expect((e as PyError).name).toBe('Unsupported');
      }
    }
    expect(mchatScope('pm_review')).toBeNull();
  });
  it('the bound apply passes `only` through', () => {
    const c = rows.find((r) => r.id === 'ap-add-weight-one')!;
    const w = world(c);
    const ctx: Ctx = { script: {}, calls: [], bucket: new Map(), cache: new Map() };
    const h = hooksOf(c, ctx);
    const act = w.db.get('SELECT * FROM cycles WHERE id=?', [c.act]) as Row;
    const s = w.db.get('SELECT * FROM pm_bu_kpis WHERE id=?', [c.setup]) as Row;
    const people = (c.people as number[]).map((u) => ({ ...(w.db.get('SELECT * FROM users WHERE id=?', [u]) as Row) }));
    const out = bindBuApply(w.db, h).buKpiApply({ id: 1 }, act, s, people, people[0]!.id as number, null as never) as Row;
    expect(out.added).toBe(1);
    w.sq.close();
  });
  it('wires bindBuApply onto the hooks and the apply runs through them', () => {
    const c = rows.find((r) => r.kind === 'apply')!;
    const w = world(c);
    const ctx: Ctx = { script: {}, calls: [], bucket: new Map(), cache: new Map() };
    const h = hooksOf(c, ctx);
    const b = bindBuApply(w.db, h);
    expect(typeof b.buKpiApply).toBe('function');
    expect(typeof b.buFillCarry).toBe('function');
    expect(typeof buKpiApplyHook(h)).toBe('function');
    w.sq.close();
  });
});
