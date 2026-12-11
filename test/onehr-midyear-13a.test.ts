// Mid-Year slice 13a part 2: the KPI targets import's classify step. The TS port equals the fixture OneHR's own Python produced
// (cc994df2) on synthetic worlds: each valid row's fate, the matches (items, library-only rows, new-BU-KPI groups), the chunked
// id queries, and the writer-hook calls (same ones, same order, same arguments).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ktiBuMatches, ktiClassify, ktiIn, ktiRowOptions, ktiCtx, type ClassifyHooks, type MatchHooks } from '../packs/performance/onehr/midyear-kpi-import-classify';
import { defaultDeps, type Deps } from '../packs/performance/onehr/midyear-kpi-import-model';
import { properName } from '../packs/performance/onehr/source-guards';

const fx = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-13a-cc994df2.json', 'utf8'));
const cases = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-13a.json', 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const want = new Map<string, unknown>((fx.results as { id: string; expected: unknown }[]).map((r) => [r.id, r.expected]));
const rows: Row[] = cases.cases;
// Mutation round (the named hand-written mutants are in scripts/onehr-parity/mutants_midyear_13a.py; each names its killing case): perturbed copies of the base cases, answered by the same oracle (gen_cases_midyear_13a_extra.py).
const fxExtra = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/midyear-13a-extra-cc994df2.json', 'utf8'));
const extra: Row[] = JSON.parse(readFileSync('scripts/onehr-parity/cases-midyear-13a-extra.json', 'utf8')).cases;
const wantExtra = new Map<string, unknown>((fxExtra.results as { id: string; expected: unknown }[]).map((r) => [r.id, r.expected]));

const SCALE = ['rate1', 'rate2', 'rate3', 'rate4', 'rate5', 'threshold', 'target', 'multiple', 'excellence'];
const COLS: Record<string, string[]> = {
  targets: ['id', 'cycle_id', 'subject_id', 'kpi_name', 'bu_kpi_id', 'weightage', 'method', 'unit', 'category', 'description', 'focus', ...SCALE],
  approvals: ['id', 'kpi_target_id'], chain: ['id', 'kpi_target_id', 'approver_id', 'seq'],
  users: ['id', 'full_name', 'manager_id', 'business_group', 'company', 'left_at', 'role'],
  nr: ['id', 'cycle_id', 'subject_id', 'undone_at'],
  bu: ['id', 'cycle_id', 'business_group', 'company', 'kpi_name', 'carriers', 'weight_mode', 'weight', 'method', 'unit', ...SCALE],
  aliases: ['id', 'business_group', 'alias_key', 'into_name'], library: ['id', 'business_group', 'company', 'kpi_name', 'bu_level', 'active'],
  orgUnits: ['id', 'business_group', 'company'],
};
const DEFAULTS: Record<string, Row> = {
  users: { role: 'user' }, bu: { carriers: 'everyone', weight_mode: 'one' }, library: { company: '*' }, orgUnits: { company: '' },
};

/** The world's rows of one table as SQLite hands them back: every column present (NULL = null), defaults filled, ids numbered. */
function table(w: Row, key: string): Row[] {
  return ((w[key] ?? []) as Row[]).map((r, i) => {
    const out: Row = {};
    for (const c of COLS[key]!) out[c] = r[c] ?? DEFAULTS[key]?.[c] ?? (c === 'id' ? i + 1 : null);
    return out;
  });
}
const cmp = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const asJson = (x: unknown) => JSON.parse(JSON.stringify(x, (_k, v) => (v instanceof Set ? [...v].sort() : v)));

function worldHooks(w: Row, cycle: number, calls: unknown[], sizes: number[]) {
  const sized = <T,>(rowsOf: (p: unknown[]) => T[]) => (...a: unknown[]) => { const p = a[a.length - 1] as unknown[]; sizes.push(p.length); return rowsOf(p); };
  const T = table(w, 'targets'); const A = table(w, 'approvals'); const C = table(w, 'chain'); const U = table(w, 'users');
  const N = table(w, 'nr'); const B = table(w, 'bu'); const L = table(w, 'library'); const O = table(w, 'orgUnits');
  const classify: ClassifyHooks = {
    targets: sized((p) => T.filter((t) => t.cycle_id === cycle && p.includes(t.subject_id))) as never,
    actedTargets: sized((p) => [...new Set(A.filter((a) => p.includes(a.kpi_target_id)).map((a) => a.kpi_target_id))]) as never,
    chainRows: sized((p) => C.filter((c) => p.includes(c.kpi_target_id)).sort((a, b) => a.kpi_target_id - b.kpi_target_id || a.seq - b.seq)
      .map((c) => [c.kpi_target_id, c.approver_id])) as never,
    userNames: sized((p) => U.filter((u) => p.includes(u.id)).map((u) => ({ id: u.id, full_name: u.full_name }))),
    userManagers: sized((p) => U.filter((u) => p.includes(u.id)).map((u) => ({ id: u.id, manager_id: u.manager_id }))),
    nrPeople: sized((p) => [...new Set(N.filter((n) => n.undone_at === null && n.cycle_id === cycle && p.includes(n.subject_id)).map((n) => n.subject_id))]) as never,
  };
  const ws = (w.weights ?? {}) as Row;
  const match: MatchHooks = {
    buKpis: (cid) => B.filter((b) => b.cycle_id === cid).sort((a, b) => cmp(a.company, b.company) || cmp(a.kpi_name ?? '', b.kpi_name ?? '')),
    aliases: () => table(w, 'aliases'),
    people: sized((p) => U.filter((u) => p.includes(u.id))),
    libraries: (groups) => { sizes.push(groups.length); return L.filter((l) => l.active === 1 && groups.includes(l.business_group)); },
    orgUnitCompanies: (bg) => O.filter((o) => o.business_group === bg).map((o) => o.company),
    peopleCompanies: (bg) => [...new Set(U.filter((u) => u.business_group === bg && u.left_at === null && u.role !== 'admin').map((u) => u.company))],
    allOrgUnits: () => O.map((o) => [o.business_group, o.company]),
    buKpiState: () => { const st = w.state ?? [true, null]; return [st[0], st[1]]; },
    addCycleRefusal: (me, act, srow) => { calls.push(['cycleRefusal', me.id, srow, act.id]); return w.cycleWhy || ''; },
    kpiWeight: (s, person, line) => { calls.push(['weight', s.id, person.id, line]); return String(s.id) in ws ? ws[String(s.id)] : s.weight; },
    kpiCovers: (s, person) => { calls.push(['covers', s.id, person.id]); return !(w.notCovers ?? []).includes(s.id); },
    lineLocked: (tid) => { calls.push(['locked', tid]); return (w.locked ?? []).includes(tid); },
    guestRefusal: (me, _act, x, person, weight, held, total) => {
      calls.push(['guest', me.id, x.id, person.id, weight, [...held].sort(cmp), total]);
      return (w.guest ?? {})[String(x.id)] ?? '';
    },
    buLevelNames: (person) => { calls.push(['buNames', person.id]); return new Set((w.buNames ?? {})[String(person.id)] ?? []); },
  };
  return { classify, match };
}

const display = (w: Row) => (bg: unknown, co: unknown): string =>
  !co ? (co as string) : (w.display ?? {})[`${bg}|${co}`] || (properName(co) as string);
const deps = (w: Row): Partial<Deps> => ({ displayCompany: display(w) });
const validOf = (v: Row[]) => v.map((r) => ({ row: r.row ?? null, eid: r.eid ?? null, kpi_name: r.kpi_name ?? null, existing_id: r.existing_id ?? null, skip: r.skip ?? null, changes: r.changes ?? null }));

function run(c: Row): unknown {
  const w = (c.w ?? {}) as Row;
  const period = { id: c.cycle ?? 5 };
  const valid = ((w.valid ?? []) as Row[]).map((r) => ({ ...r }));
  const chk = { valid };
  const calls: unknown[] = [];
  const sizes: number[] = [];
  const me = c.me ? { id: c.meId ?? 1 } : null;
  const hk = worldHooks(w, period.id, calls, sizes);
  const cls = ktiClassify(period, chk, hk.classify, deps(w));
  const current: Row = {};
  for (const [sid, lines] of cls.current) current[String(sid)] = Object.fromEntries(lines);
  const out: Row = { valid: validOf(valid), current, queries: [...sizes] };
  if (c.kind === 'matches') {
    out.m = ktiBuMatches(period, chk, cls, me, hk.match, deps(w));
    out.valid = validOf(valid);
    out.calls = calls;
  }
  return asJson(out);
}

describe('slice 13a part 2: KPI targets import classify', () => {
  it('replays every case of the fixture', () => {
    const missing = rows.filter((r) => !want.has(r.id));
    expect(missing).toEqual([]);
    expect(rows.length).toBe(192);
  });
  for (const c of rows) {
    it(`${c.kind} ${c.id}`, () => {
      if (c.kind === 'in') {
        const batches: unknown[] = [];
        const got = ktiIn((p) => { batches.push([p.length, p.length, p.slice(0, 1), p.slice(-1)]); return p; }, Array.from({ length: c.n }, (_, i) => i));
        expect({ batches, rows: got.length }).toEqual(want.get(c.id));
        return;
      }
      expect(run(c)).toEqual(want.get(c.id));
    });
  }
  for (const c of extra) {
    it(`extra ${c.kind} ${c.id}`, () => {
      expect(run(c)).toEqual(wantExtra.get(c.id));
    });
  }
  it('a row whose person is not loaded is a KeyError, never a guess', () => {
    const w: Row = { valid: [], bu: [] };
    const hk = worldHooks(w, 5, [], []);
    const chk = { valid: [] as Row[] };
    const cls = ktiClassify({ id: 5 }, chk, hk.classify, deps(w));
    const c = ktiCtx({ id: 5 }, chk, cls, [], null, hk.match, deps(w));
    expect(() => ktiRowOptions(c, { subject_id: 77, business_group: 'BG1', company: 'Unit One', kpi_name: 'X', base_name: 'X' })).toThrow('KeyError: 77');
  });
  it('uses the real unit-name rule by default', () => {
    expect(defaultDeps.unitNorm('  rm (mil) ')).toBe('RM (mil)');
  });
});
