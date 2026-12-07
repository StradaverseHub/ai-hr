import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import * as record from '../packs/performance/onehr/core-kpi-record';
import * as perms from '../packs/performance/onehr/core-permissions';
import * as svc from '../packs/performance/onehr/core-read-service';
import { createDrizzleCoreStore } from '../packs/performance/onehr/core-read-store';
import type { Tx } from '../db/client';

// Performance Core slice C: the read service on an in-memory store of synthetic rows (no real names or IDs).
type Svc = typeof svc;
const O: svc.CoreReadOptions = { year: 2027, historyLabel: '2026 Year-End' };

function line(i: number, o: Partial<record.KpiRecordLine> = {}): record.KpiRecordLine {
  return { id: `L${i}`, position: i, kpiName: `KPI ${i}`, description: null, method: 'more', unit: 'RM', weight: 50, midYearTarget: 1, yearEndTarget: 2, buKpiRef: null, buLevel: false, csfLabel: null, ...o };
}

/** A synthetic world: E0 leads E1..En (reports, department, unit); half have a record, a third a plan. */
function world(n: number) {
  const people: svc.CorePerson[] = Array.from({ length: n }, (_, i) => ({
    employmentId: `E${i + 1}`, employeeNo: `ZZ-T${i + 1}`, name: i === 0 ? '=HYPERLINK("x")' : `Person ${i + 1}`,
    businessGroup: 'BG1', company: i % 2 ? 'Co1' : 'Co2', department: 'Dept', leaderRelation: null,
  }));
  const records = new Map<string, record.KpiRecord>(people.filter((_, i) => i % 2 === 0).map((p, i) => [p.employmentId, {
    employmentId: p.employmentId, year: 2027, lines: [line(2), line(1, { kpiName: '+SUM(A1)' })],
    plan: i % 3 === 0 ? { id: `P${i}`, experience70: 'a', exposure20: 'b', education10: 'c' } : null,
  }]));
  records.set('E0', { employmentId: 'E0', year: 2027, lines: [line(1)], plan: null });
  const history: (svc.CoreHistoryRow & { talentStatus?: string })[] = [...people.map((p) => p.employmentId), 'E0'].flatMap((id) => [
    { employmentId: id, cycleLabel: '2026 Year-End', kind: 'pm' as const, band: 'ME', stage: 'Final', scoreValid: true, kpiTotal: 87.5, releasedToPerson: id === 'E0', releasedToLeaders: false, talentStatus: 'Star' },
    { employmentId: id, cycleLabel: '2026 Year-End', kind: 'pot' as const, band: 'High', stage: 'Final', scoreValid: true, kpiTotal: 99, releasedToPerson: false, releasedToLeaders: false },
  ]);
  return { people, records, history };
}

const REL: Partial<Record<perms.CoreScope, perms.LeaderRelation>> = { reports: 'lm', department: 'hod', unit: 'buceo', calibration_group: 'group', business_group: 'bgceo' };

function store(n: number, opts: { released?: boolean; calls?: string[] } = {}): svc.CoreReadStore & { calls: string[] } {
  const w = world(n);
  const calls = opts.calls ?? [];
  return {
    calls,
    async peopleInReach(viewer, reach) {
      calls.push(`people:${reach}`);
      const rel = ['tenant', 'business_group', 'unit'].includes(reach) && viewer === 'A1' ? null : REL[reach] ?? null;
      return [...w.people.map((p) => ({ ...p, leaderRelation: rel })), { ...w.people[0], employmentId: viewer }];
    },
    async kpiRecords(ids) { calls.push(`records:${ids.length}`); return ids.flatMap((id) => w.records.get(id) ?? []); },
    async history(ids) {
      calls.push(`history:${ids.length}`);
      return w.history.filter((h) => ids.includes(h.employmentId)).map((h) => ({ ...h, releasedToLeaders: Boolean(opts.released) }));
    },
  };
}

const viewer = (roles: perms.CoreRole[], employmentId = 'E0'): svc.CoreViewer => ({ employmentId, roles });
const LM = viewer(['employee', 'line_manager']);

describe('slice C service: one batched read a population', () => {
  it('My team makes the same three store calls for 2 people as for 300', async () => {
    for (const n of [2, 300]) {
      const s = store(n);
      const team = await svc.myTeam(s, LM, O);
      expect(team).toHaveLength(n);
      expect(s.calls).toEqual(['people:reports', `records:${n}`, `history:${n}`]);
    }
  });
  it('the Leader view makes three calls a seat reach, the admin list three in all', async () => {
    const s = store(50);
    await svc.leaderView(s, viewer(['employee', 'hod', 'bg_ceo']), O);
    expect(s.calls).toHaveLength(6);
    const a = store(50);
    await svc.adminKpiList(a, viewer(['bg_admin'], 'A1'), O);
    expect(a.calls).toEqual(['people:business_group', 'records:50', 'history:50']);
  });
  it('falsified: a service that read records one person at a time fails the call count', async () => {
    const src = readFileSync(join(__dirname, '..', 'packs', 'performance', 'onehr', 'core-read-service.ts'), 'utf8');
    const from = 'store.kpiRecords(ids, o.year)';
    expect(src.split(from).length - 1).toBe(1);
    const js = ts.transpileModule(src.replace(from, 'Promise.all(ids.map((id) => store.kpiRecords([id], o.year))).then((x) => x.flat())'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const mod = { exports: {} as Record<string, unknown> };
    const deps: Record<string, unknown> = { xlsx: XLSX, './core-kpi-record': record, './core-permissions': perms };
    new Function('module', 'exports', 'require', js)(mod, mod.exports, (p: string) => deps[p]);
    const M = mod.exports as Svc;
    const s = store(300);
    await M.myTeam(s, LM, O);
    expect(s.calls.length).toBeGreaterThan(3);
  });
  it('the Postgres store reads each table once for any number of people, and never without the resolver', async () => {
    let selects = 0;
    const chain: Record<string, unknown> = {};
    for (const m of ['from', 'where', 'orderBy']) chain[m] = () => chain;
    chain.then = (ok: (v: unknown[]) => unknown) => Promise.resolve([]).then(ok);
    const tx = { select: () => { selects += 1; return chain; } } as unknown as Tx;
    const st = createDrizzleCoreStore(tx);
    await st.kpiRecords(Array.from({ length: 400 }, (_, i) => `E${i}`), 2027);
    expect(selects).toBe(2);
    await st.history(Array.from({ length: 400 }, (_, i) => `E${i}`), '2026 Year-End');
    expect(selects).toBe(3);
    await st.kpiRecords([], 2027);
    expect(selects).toBe(3);
    await expect(st.peopleInReach('E0', 'reports')).rejects.toThrow(/merge/);
  });
});

describe('slice C service: who sees what (OneHR, through slice A)', () => {
  it('My KPIs: own record; own band only once released to them; never talent', async () => {
    const v = await svc.myKpis(store(3), viewer(['employee']), O);
    expect(v.record?.lines).toHaveLength(1);
    expect(v.history).toEqual([{ kind: 'pm', band: 'ME', stage: 'Final', kpiTotal: 87.5 }]); // pot not released to them
    expect(JSON.stringify(v)).not.toMatch(/talent|Star/i);
  });
  it('My team: only a line manager; their reports\' bands once released to leaders', async () => {
    await expect(svc.myTeam(store(3), viewer(['employee']), O)).rejects.toThrow(/line managers/);
    const before = await svc.myTeam(store(3), LM, O);
    expect(before.every((p) => p.history.length === 0)).toBe(true);
    expect(before[0].record?.lines).toHaveLength(2);
    expect(before.find((p) => p.employmentId === 'E0')).toBeUndefined();
    const after = await svc.myTeam(store(3, { released: true }), LM, O);
    expect(after[0].history.map((h) => h.band)).toEqual(['ME', 'High']);
  });
  it('Leader: the BG CEO reads results at once; a calibrator gets counts but no records', async () => {
    const [bg] = await svc.leaderView(store(4), viewer(['employee', 'bg_ceo']), O);
    expect(bg.reach).toBe('business_group');
    expect(bg.people[0].history[0].band).toBe('ME');
    expect(bg.people[0].record).not.toBeNull();
    const [cg] = await svc.leaderView(store(4), viewer(['employee', 'calibrator']), O);
    expect(cg.people.every((p) => p.record === null)).toBe(true);
    expect(cg.units.reduce((a, u) => a + u.people, 0)).toBe(4);
    expect(cg.units.reduce((a, u) => a + u.withRecord, 0)).toBe(2);
    const [hod] = await svc.leaderView(store(4), viewer(['employee', 'hod']), O);
    expect(hod.people.every((p) => p.history.length === 0)).toBe(true); // HOD: once released to leaders
    await expect(svc.leaderView(store(4), LM, O)).rejects.toThrow(/Leader view/);
  });
  it('Admins: BG/BU admins read results in scope at once (OneHR admin), view only; employees get no list', async () => {
    const list = await svc.adminKpiList(store(3), viewer(['bu_admin'], 'A1'), O);
    expect(list[0].history.map((h) => h.band)).toEqual(['ME', 'High']);
    await expect(svc.adminKpiList(store(3), LM, O)).rejects.toThrow(/admins/);
    expect(perms.CORE_ABILITIES['performance.admin_history.view'].onehr).not.toMatch(/released results only/);
  });
  it('the KPI total is the stored figure, never added up from the lines', async () => {
    const v = await svc.myKpis(store(3), viewer(['employee']), O);
    expect(v.history[0].kpiTotal).toBe(87.5);
    const src = readFileSync(join(__dirname, '..', 'packs', 'performance', 'onehr', 'core-read-service.ts'), 'utf8');
    expect(/\.reduce\(|weight\s*\*/.test(src)).toBe(false);
  });
});

describe('slice C downloads', () => {
  const cells = (b: Buffer) => { const book = XLSX.read(b, { type: 'buffer' }); return Object.entries(book.Sheets.KPIs).filter(([k]) => !k.startsWith('!')).map(([, c]) => c as XLSX.CellObject); };
  it('my, team and admin downloads go through the service; no cell is a formula', async () => {
    const mine = await svc.myKpisDownload(store(3), viewer(['employee']), O);
    const team = await svc.teamKpisDownload(store(3), LM, O);
    const admin = await svc.adminKpiListDownload(store(3), viewer(['super_admin'], 'A1'), O);
    for (const d of [mine, team, admin]) {
      for (const c of cells(d.body)) { expect(c.f).toBeUndefined(); if (c.t === 's') expect(['=', '+', '-', '@']).not.toContain(String(c.v).slice(0, 1)); }
    }
    expect(cells(team.body).some((c) => c.v === '\'=HYPERLINK("x")')).toBe(true);
    expect(team.filename).toBe('Team KPIs 2027.xlsx');
  });
  it('each download is refused without its ability', async () => {
    await expect(svc.teamKpisDownload(store(3), viewer(['employee']), O)).rejects.toThrow(/line managers/);
    await expect(svc.adminKpiListDownload(store(3), viewer(['employee', 'bg_ceo']), O)).rejects.toThrow(/admins/);
    await expect(svc.myKpisDownload(store(3), viewer(['bg_admin'], 'A1'), O)).rejects.toThrow(/My KPIs/);
  });
});
