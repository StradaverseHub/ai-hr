/**
 * Performance Core slice C — the read service behind the launch views: My KPIs, My team
 * (a line manager's reports), Leader (their units' KPI status) and the admin KPI list, plus their three Excel downloads.
 *
 * Rules (OneHR rule "Capacity", "Design rules"; standing rule in CORE-ACCESS.md):
 *  - Every read over a population is ONE batched store call: the people in reach, then one call for their records and
 *    one for their history. Never a call a person (test/onehr-core-slice-c-service.test.ts fails a per-person loop).
 *  - Access goes only through slice A's table (core-permissions.ts) via slice B's readers (core-kpi-record.ts).
 *  - Bands come only from slice B's reader (`historyBandFor` over `releasedFinalBand` / `finalResult`).
 *  - The Total KPI score is the server's figure (`kpiTotal`, loaded with the history); nothing here adds lines up.
 *  - Past talent status is never read or returned: no type below has a talent field.
 * Reused patterns: the store-port-plus-pure-model split of admin-report-service.ts / admin-report-model.ts, and the
 * explicit string cells of admin-report-xlsx.ts for the workbooks.
 */
import * as XLSX from 'xlsx';
import type { BandSnapshot, ResultKind } from './core-bands';
import {
  type KpiRecord, type ResultHistoryRow, canReadKpiRecord, historyBandFor, myKpisRows, peopleKpisRows,
} from './core-kpi-record';
import { type CoreRole, type CoreScope, type LeaderRelation, scopesFor } from './core-permissions';
import type { KeysetPageQuery, KeysetRead } from '../../../lib/pagination';

// ---- The store port: one call per table per population ------------------------------------------------------------

export interface CorePerson {
  employmentId: string; employeeNo: string; name: string;
  businessGroup: string | null; company: string | null; department: string | null;
  /** How the viewer stands to this person (OneHR `leader_role_of`): 'admin' only inside the viewer's admin grant; null for their own record or none. */
  leaderRelation: LeaderRelation | null;
}
export interface CoreHistoryRow extends ResultHistoryRow { employmentId: string }

/**
 * Why the service asks for people: as a leader (their reports and seats) or as an admin (their grant). The two are never
 * mixed: a BU CEO of one unit who is BU admin of another must not list the first as an admin, nor lead the second.
 */
export type ReachBasis = 'leader' | 'admin';

/**
 * What the service reads. Each method is ONE query over the whole set it is given. `peopleInReach` resolves the
 * relationship (reports, department, unit, business group, calibration group) or the admin's company scope from the
 * HR master (core-intake-store.ts).
 */
export interface CoreReadStore {
  peopleInReach(viewerEmploymentId: string, reach: CoreScope, basis: ReachBasis): Promise<CorePerson[]>;
  kpiRecords(employmentIds: readonly string[], year: number): Promise<KpiRecord[]>;
  history(employmentIds: readonly string[], cycleLabel: string): Promise<CoreHistoryRow[]>;
}

export interface CoreViewer { employmentId: string; roles: readonly CoreRole[] }
export interface CoreReadOptions { year: number; historyLabel: string }

// ---- The history: a released result is its pin (slice B) ----------------------------------------------------------

/** One person's history rows as the reader's snapshot: the frozen pin of each kind, released to the person or not. */
export function historySnapshot(employmentId: string, rows: readonly CoreHistoryRow[]): BandSnapshot {
  const pins: Partial<Record<ResultKind, { band: string | null; stage: string | null; detail: string | null }>> = {};
  const released: Partial<Record<ResultKind, boolean>> = {};
  for (const r of rows) {
    pins[r.kind] = { band: r.band, stage: r.stage, detail: JSON.stringify({ score_valid: r.scoreValid }) };
    released[r.kind] = r.releasedToPerson;
  }
  return {
    cycle: { midYear: false },
    subject: { id: employmentId, businessGroup: null, company: null, hodId: null, buScopeKey: null, buShared: false, groupId: null, groupMode: 'own', hodHasRole: false },
    released, pins, sessions: [], groupPersonLocked: false, buLocks: [], latePin: null, lmOverall: null, chairBand: null, buPanel: null,
  };
}

export interface HistoryView { kind: ResultKind; band: string; stage: string | null; kpiTotal: number | null }

/** The 2026 results this viewer may see for one person through `reach`: band and the server's KPI total, nothing else. */
export function historyFor(viewer: CoreViewer, reach: CoreScope, relation: LeaderRelation | null, rows: readonly CoreHistoryRow[], employmentId: string): HistoryView[] {
  const snap = historySnapshot(employmentId, rows);
  const out: HistoryView[] = [];
  for (const r of rows) {
    const band = historyBandFor({ roles: viewer.roles, reach, leaderRelation: relation, snapshot: snap, kind: r.kind, releasedToLeaders: r.releasedToLeaders });
    if (band) out.push({ kind: r.kind, band, stage: r.stage, kpiTotal: r.kind === 'pm' ? r.kpiTotal : null });
  }
  return out;
}

const group = <T extends { employmentId: string }>(rows: readonly T[]) => {
  const m = new Map<string, T[]>();
  for (const r of rows) { const a = m.get(r.employmentId); if (a) a.push(r); else m.set(r.employmentId, [r]); }
  return m;
};

// ---- My KPIs ----------------------------------------------------------------------------------------------------------

export interface MyKpisView { record: KpiRecord | null; history: HistoryView[] }

export async function myKpis(store: CoreReadStore, viewer: CoreViewer, o: CoreReadOptions): Promise<MyKpisView> {
  if (!canReadKpiRecord(viewer.roles, 'self')) throw Error('You cannot open My KPIs.');
  const [records, hist] = await Promise.all([store.kpiRecords([viewer.employmentId], o.year), store.history([viewer.employmentId], o.historyLabel)]);
  return { record: records.find((r) => r.employmentId === viewer.employmentId) ?? null, history: historyFor(viewer, 'self', null, hist, viewer.employmentId) };
}

// ---- People views: My team, Leader, the admin list ---------------------------------------------------------------------

export interface PersonView {
  employmentId: string; employeeNo: string; name: string;
  businessGroup: string | null; company: string | null; department: string | null;
  /** The 2027 record where this reach may read it (null for status-only leaders: calibrators, Group Chiefs). */
  record: KpiRecord | null;
  hasRecord: boolean; hasPlan: boolean;
  history: HistoryView[];
}

/** One reach: the people, then ONE call for every record and ONE for every history row. */
async function peopleView(store: CoreReadStore, viewer: CoreViewer, basis: ReachBasis, reach: CoreScope, o: CoreReadOptions, withRecords: boolean, withHistory: boolean): Promise<PersonView[]> {
  return viewsOf(store, viewer, await store.peopleInReach(viewer.employmentId, reach, basis), reach, o, withRecords, withHistory);
}

/** The people given, with ONE call for every record and ONE for every history row. */
async function viewsOf(store: Pick<CoreReadStore, 'kpiRecords' | 'history'>, viewer: CoreViewer, people: readonly CorePerson[], reach: CoreScope, o: CoreReadOptions, withRecords: boolean, withHistory: boolean): Promise<PersonView[]> {
  const ids = people.map((p) => p.employmentId).filter((id) => id !== viewer.employmentId);
  if (!ids.length) return [];
  const [records, hist] = await Promise.all([store.kpiRecords(ids, o.year), withHistory ? store.history(ids, o.historyLabel) : Promise.resolve([])]);
  const rec = new Map(records.map((r) => [r.employmentId, r]));
  const hby = group(hist);
  return people.filter((p) => p.employmentId !== viewer.employmentId).map((p) => {
    const r = rec.get(p.employmentId) ?? null;
    return {
      employmentId: p.employmentId, employeeNo: p.employeeNo, name: p.name, businessGroup: p.businessGroup, company: p.company, department: p.department,
      record: withRecords ? r : null, hasRecord: Boolean(r && r.lines.length), hasPlan: Boolean(r?.plan),
      history: withHistory ? historyFor(viewer, reach, p.leaderRelation, hby.get(p.employmentId) ?? [], p.employmentId) : [],
    };
  });
}

/** My team: a line manager's reports, their 2027 records and the results leaders may see (once released to leaders). */
export async function myTeam(store: CoreReadStore, viewer: CoreViewer, o: CoreReadOptions): Promise<PersonView[]> {
  if (!canReadKpiRecord(viewer.roles, 'reports')) throw Error('My team is for line managers.');
  return peopleView(store, viewer, 'leader', 'reports', o, true, scopesFor(viewer.roles, 'performance.people_history.view').includes('reports'));
}

export interface UnitStatus { businessGroup: string | null; company: string | null; department: string | null; people: number; withRecord: number; withPlan: number }
export interface LeaderReach { reach: CoreScope; units: UnitStatus[]; people: PersonView[] }

/** OneHR's progress counts (hod/bu/cg/bg/gc.progress): who has their 2027 record, by unit. Counts only, never a result. */
export function unitStatus(people: readonly PersonView[]): UnitStatus[] {
  const m = new Map<string, UnitStatus>();
  for (const p of people) {
    const key = JSON.stringify([p.businessGroup, p.company, p.department]);
    const u = m.get(key) ?? { businessGroup: p.businessGroup, company: p.company, department: p.department, people: 0, withRecord: 0, withPlan: 0 };
    u.people += 1; if (p.hasRecord) u.withRecord += 1; if (p.hasPlan) u.withPlan += 1;
    m.set(key, u);
  }
  return [...m.values()].sort((a, b) => JSON.stringify([a.businessGroup, a.company, a.department]).localeCompare(JSON.stringify([b.businessGroup, b.company, b.department])));
}

/**
 * Leader: for each seat's reach, its units' KPI status; the people's records only where the seat has people_kpis (HOD,
 * BU CEO, BG CEO: hod/bu/bg.kpi_view), and their results through leaderSeesFinal (people_history).
 */
export async function leaderView(store: CoreReadStore, viewer: CoreViewer, o: CoreReadOptions): Promise<LeaderReach[]> {
  const reaches = scopesFor(viewer.roles, 'performance.people_status.view');
  if (!reaches.length) throw Error('The Leader view is for HODs, BU CEOs, calibrators, BG CEOs and Group Chiefs.');
  const hist = scopesFor(viewer.roles, 'performance.people_history.view');
  const out: LeaderReach[] = [];
  for (const reach of reaches) { // one reach per seat kind (at most five), never one per person
    const withRecords = canReadKpiRecord(viewer.roles, reach);
    const people = await peopleView(store, viewer, 'leader', reach, o, withRecords, hist.includes(reach));
    out.push({ reach, units: unitStatus(people), people: withRecords ? people : people.map((p) => ({ ...p, record: null })) });
  }
  return out;
}

/** The widest scope an admin role reaches for this ability (tenant > business group > unit). */
function widest(roles: readonly CoreRole[], ability: Parameters<typeof scopesFor>[1]): CoreScope | null {
  const s = scopesFor(roles, ability);
  return (['tenant', 'business_group', 'unit'] as const).find((x) => s.includes(x)) ?? null;
}

/** The admin KPI list: everyone in the admin's scope with their 2027 record; results in scope at once (OneHR 'admin'). */
export async function adminKpiList(store: CoreReadStore, viewer: CoreViewer, o: CoreReadOptions): Promise<PersonView[]> {
  const reach = widest(viewer.roles, 'performance.admin_kpis.view');
  if (!reach) throw Error('The KPI list is for Group People admins.');
  return peopleView(store, viewer, 'admin', reach, o, true, scopesFor(viewer.roles, 'performance.admin_history.view').includes(reach));
}

/** What the KPI list page asks for: a search over name, Employee ID and department, and one keyset page. */
export interface AdminListQuery {
  search: string;
  page: Pick<KeysetPageQuery, 'limit' | 'size' | 'after' | 'before' | 'last' | 'exactCount'>;
}
/** One page of the people an admin's grant covers. */
export interface AdminPeoplePage extends KeysetRead {
  people: CorePerson[];
  /** Whether anyone the viewer may read holds a result of this cycle, so every page shows the same columns. */
  hasResults: boolean;
}
/** The list page's store: it finds the page's people itself (core-kpi-list-store.ts), never the whole population. */
export interface AdminListStore extends Pick<CoreReadStore, 'kpiRecords' | 'history'> {
  adminPeoplePage(viewerEmploymentId: string, reach: CoreScope, q: AdminListQuery, historyLabel: string): Promise<AdminPeoplePage>;
}
export interface AdminKpiListPage extends KeysetRead { people: PersonView[]; showResults: boolean }

/** One page of `adminKpiList`: the same gate, the same people and the same results, read a page at a time. */
export async function adminKpiListPage(store: AdminListStore, viewer: CoreViewer, o: CoreReadOptions, q: AdminListQuery): Promise<AdminKpiListPage> {
  const reach = widest(viewer.roles, 'performance.admin_kpis.view');
  if (!reach) throw Error('The KPI list is for Group People admins.');
  const withHistory = scopesFor(viewer.roles, 'performance.admin_history.view').includes(reach);
  const { people, hasResults, ...read } = await store.adminPeoplePage(viewer.employmentId, reach, q, o.historyLabel);
  return { ...read, people: await viewsOf(store, viewer, people, reach, o, true, withHistory), showResults: withHistory && hasResults };
}

// ---- The three downloads (formula-safe cells, slice B) ------------------------------------------------------------------

export interface Download { filename: string; body: Buffer }

/** A workbook from rows already made safe by slice B's `safeCell`; strings stay string cells, never formulas. */
export function kpiWorkbook(title: string, rows: (string | number)[][]): Buffer {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([[title], [], ...rows]);
  XLSX.utils.book_append_sheet(book, sheet, 'KPIs');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}

const withRecord = (people: readonly PersonView[]) => people.flatMap((p) => (p.record ? [{ employeeNo: p.employeeNo, name: p.name, record: p.record }] : []));

export async function myKpisDownload(store: CoreReadStore, viewer: CoreViewer, o: CoreReadOptions): Promise<Download> {
  if (!scopesFor(viewer.roles, 'performance.own_kpis.download').includes('self')) throw Error('You cannot download My KPIs.');
  const v = await myKpis(store, viewer, o);
  const rows = myKpisRows(v.record ?? { employmentId: viewer.employmentId, year: o.year, lines: [], plan: null });
  return { filename: `My KPIs ${o.year}.xlsx`, body: kpiWorkbook(`My KPIs ${o.year}`, rows) };
}

export async function teamKpisDownload(store: CoreReadStore, viewer: CoreViewer, o: CoreReadOptions): Promise<Download> {
  if (!scopesFor(viewer.roles, 'performance.team_kpis.download').includes('reports')) throw Error('Team KPIs are for line managers.');
  const people = await myTeam(store, viewer, o);
  return { filename: `Team KPIs ${o.year}.xlsx`, body: kpiWorkbook(`Team KPIs ${o.year}`, peopleKpisRows(withRecord(people))) };
}

export async function adminKpiListDownload(store: CoreReadStore, viewer: CoreViewer, o: CoreReadOptions): Promise<Download> {
  if (!widest(viewer.roles, 'performance.admin_kpis.download')) throw Error('The KPI list download is for Group People admins.');
  const people = await adminKpiList(store, viewer, o);
  return { filename: `KPI list ${o.year}.xlsx`, body: kpiWorkbook(`KPI list ${o.year}`, peopleKpisRows(withRecord(people))) };
}
