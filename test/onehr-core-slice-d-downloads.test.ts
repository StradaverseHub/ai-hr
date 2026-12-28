/**
 * Performance Core slice D: the three Excel download routes.
 * - Each route hands its request to slice C's own download function and nothing else (vi.mock captures the function).
 * - Without the ability the response is a 403 in the service's words; a falsified (gate-less) function would hand
 *   over a file, so the refusal comes from the gate, not from the fixture.
 * - Cells come out formula-safe (OneHR rule "every download is Excel ... cells can't run as formulas"; slice B `safeCell`).
 */
import { describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import * as svc from '../packs/performance/onehr/core-read-service';
import type { CoreRole } from '../packs/performance/onehr/core-permissions';
import { coreDownloadResponse, XLSX_TYPE, type CoreDownloadFn } from '../packs/performance/onehr/core-views-download';
import { CORE_VIEW_OPTIONS, NO_EMPLOYMENT, type CoreViewsRuntime } from '../packs/performance/onehr/core-views-runtime';
import { fixtureStore } from './onehr-core-slice-d-fixture';

const captured: CoreDownloadFn[] = [];
vi.mock('../app/performance/core/load', () => ({
  coreDownloadRoute: async (fn: CoreDownloadFn) => { captured.push(fn); return new Response('stub'); },
}));

const rt = (roles: CoreRole[] | null, o: Parameters<typeof fixtureStore>[0] = {}): CoreViewsRuntime => ({
  store: fixtureStore(o), viewer: roles ? { employmentId: 'E0', roles } : null, options: CORE_VIEW_OPTIONS,
});

type Case = { name: string; fn: CoreDownloadFn; allowed: CoreRole[]; refused: CoreRole[]; refusal: string; file: string; route: () => Promise<{ GET: () => Promise<Response> }> };
const CASES: Case[] = [
  { name: 'own', fn: svc.myKpisDownload, allowed: ['employee'], refused: ['line_manager'], refusal: 'You cannot download My KPIs.', file: 'My KPIs 2027.xlsx', route: () => import('../app/performance/core/my-kpis/download/route') },
  { name: 'team', fn: svc.teamKpisDownload, allowed: ['employee', 'line_manager'], refused: ['employee'], refusal: 'Team KPIs are for line managers.', file: 'Team KPIs 2027.xlsx', route: () => import('../app/performance/core/team/download/route') },
  { name: 'admin', fn: svc.adminKpiListDownload, allowed: ['bu_admin'], refused: ['employee', 'line_manager', 'hod'], refusal: 'The KPI list download is for Group People admins.', file: 'KPI list 2027.xlsx', route: () => import('../app/performance/core/kpi-list/download/route') },
];

function sheetCells(body: ArrayBuffer) {
  const wb = XLSX.read(new Uint8Array(body), { type: 'array', cellFormula: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return Object.entries(ws).filter(([k]) => !k.startsWith('!')).map(([, c]) => c as XLSX.CellObject);
}

describe.each(CASES)('the $name download', (c) => {
  it('its route goes only through the service function', async () => {
    captured.length = 0;
    const mod = await c.route();
    await mod.GET();
    expect(captured).toEqual([c.fn]);
  });

  it('refuses without the ability, in the service words, with no file', async () => {
    const res = await coreDownloadResponse(c.fn, rt(c.refused));
    expect(res.status).toBe(403);
    expect(res.headers.get('Content-Type')).not.toBe(XLSX_TYPE);
    expect(await res.text()).toBe(c.refusal);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('falsified: a gate-less function would hand the same viewer a file', async () => {
    const noGate: CoreDownloadFn = async () => ({ filename: c.file, body: svc.kpiWorkbook('x', [['KPI', 'y']]) });
    expect((await coreDownloadResponse(noGate, rt(c.refused))).status).toBe(200);
  });

  it('gives the file from the service, with formula-safe cells', async () => {
    const calls: string[] = [];
    const res = await coreDownloadResponse(c.fn, rt(c.allowed, { firstKpiName: '=1+1', calls }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe(XLSX_TYPE);
    expect(res.headers.get('Content-Disposition')).toBe(`attachment; filename="${c.file}"`);
    expect(calls.some((x) => x.startsWith('records:'))).toBe(true); // the rows came through the service's store reads
    const cells = sheetCells(await res.arrayBuffer());
    expect(cells.some((x) => x.f)).toBe(false);
    const kpi = cells.find((x) => typeof x.v === 'string' && x.v.includes('1+1'));
    expect(kpi).toBeDefined();
    expect(String(kpi!.v).startsWith('=')).toBe(false);
  });
});

describe('the response builder', () => {
  it('a session with no employment gets a 403, and the service is never called', async () => {
    const fn = vi.fn(svc.myKpisDownload);
    const res = await coreDownloadResponse(fn, rt(null));
    expect(res.status).toBe(403);
    expect(await res.text()).toBe(NO_EMPLOYMENT);
    expect(fn).not.toHaveBeenCalled();
  });

  it('an error that is not a refusal is a plain 500 that leaks nothing', async () => {
    const res = await coreDownloadResponse(async () => { throw Error('relation "x" does not exist'); }, rt(['employee']));
    expect(res.status).toBe(500);
    expect(await res.text()).toBe('The download is unavailable.');
  });

  it("puts a refusal in the reader's words when it is given them, and leaves the file alone", async () => {
    const words = vi.fn(async (m: string) => `<${m}>`);
    const refused = await coreDownloadResponse(svc.adminKpiListDownload, rt(['employee']), words);
    expect([refused.status, await refused.text()]).toEqual([403, '<The KPI list download is for Group People admins.>']);
    const nobody = await coreDownloadResponse(svc.myKpisDownload, rt(null), words);
    expect([nobody.status, await nobody.text()]).toEqual([403, `<${NO_EMPLOYMENT}>`]);
    words.mockClear();
    expect((await coreDownloadResponse(svc.myKpisDownload, rt(['employee']), words)).status).toBe(200);
    expect(words).not.toHaveBeenCalled();
  });

  it('keeps the header filename to safe characters', async () => {
    const res = await coreDownloadResponse(async () => ({ filename: 'a"b\r\n.xlsx', body: Buffer.from('x') }), rt(['employee']));
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="a_b__.xlsx"');
  });
});
