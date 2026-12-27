/**
 * Performance Core slice B — the 2027 KPI record, the 2026 result history and who may read or correct them.
 * Tables: db/onehr-core-schema.ts. Bands: core-bands.ts. Access: core-permissions.ts.
 *
 * Standing rule (CORE-ACCESS.md: everything follows OneHR's setting): every read and write below goes
 * through slice A's permission table, and each rule cites the OneHR code it mirrors (app.py at cc994df2).
 */
import { type BandSnapshot, finalResult, releasedFinalBand } from './core-bands';
import { type CoreRole, type CoreScope, type LeaderRelation, leaderSeesFinal, scopesFor } from './core-permissions';
import { rrCell, xlNum } from './source-guards';
import { storedTextRefusal } from './source-screen';

// ---- The record --------------------------------------------------------------------------------------------------

export interface KpiRecordLine {
  id: string; position: number; kpiName: string; description: string | null; method: string; unit: string | null;
  weight: number; midYearTarget: number | null; yearEndTarget: number | null;
  buKpiRef: string | null; buLevel: boolean; csfLabel: string | null;
}
export interface KpiPlan { id: string; experience70: string | null; exposure20: string | null; education10: string | null }
export interface KpiRecord { employmentId: string; year: number; lines: readonly KpiRecordLine[]; plan: KpiPlan | null }

/** A released 2026 result as loaded (OneHR's pin). Deliberately no talent field. */
export interface ResultHistoryRow {
  cycleLabel: string; kind: 'pm' | 'pot'; band: string | null; stage: string | null; scoreValid: boolean;
  kpiTotal: number | null; releasedToPerson: boolean; releasedToLeaders: boolean;
}

/** OneHR's KPI-name normalisation in `_pm_bu_names_map`: `" ".join(name.lower().split())`. */
export function kpiNameKey(name: string | null | undefined): string {
  return (name ?? '').toLowerCase().split(/\s+/).filter(Boolean).join(' ');
}

/**
 * OneHR `pm_bu_level_names` / `_pm_bu_names_map` (app.py 61479): the KPI names Group People fills for this person,
 * matched by KPI NAME, never by library link. `libraryNames` are the active BU-level library names that apply to the
 * person's unit; a name with a saved setup in their own unit stays BU-level unless the person holds a line of that name
 * NOT linked to that setup (the link is the truth; no line = no evidence, the name rule stands); a line linked to a
 * guest-carrying setup of ANOTHER unit adds its name.
 */
export function buLevelNames(input: {
  businessGroup: string; company: string;
  libraryNames: readonly string[];
  setups: readonly { id: string; businessGroup: string; company: string; kpiName: string; hasGuests: boolean }[];
  lines: readonly { kpiName: string; buKpiRef: string | null }[];
}): Set<string> {
  const out = new Set(input.libraryNames.map(kpiNameKey));
  if (out.size === 0) return out;
  const setupBy = new Map<string, string>();
  const unitOf = new Map<string, string>();
  for (const s of input.setups) {
    setupBy.set(`${s.businessGroup}\u0000${s.company}\u0000${kpiNameKey(s.kpiName)}`, s.id);
    unitOf.set(s.id, `${s.businessGroup}\u0000${s.company}`);
  }
  if (setupBy.size === 0) return out;
  const own = `${input.businessGroup}\u0000${input.company}`;
  const held = new Map<string, Set<string | null>>();
  for (const l of input.lines) {
    const k = kpiNameKey(l.kpiName);
    if (!held.has(k)) held.set(k, new Set());
    held.get(k)!.add(l.buKpiRef);
  }
  const guests = new Set(input.setups.filter((s) => s.hasGuests).map((s) => s.id));
  for (const l of input.lines) {
    if (l.buKpiRef && guests.has(l.buKpiRef) && unitOf.get(l.buKpiRef) !== own) out.add(kpiNameKey(l.kpiName));
  }
  for (const n of [...out]) {
    const sid = setupBy.get(`${own}\u0000${n}`);
    const h = held.get(n);
    if (sid !== undefined && h && h.size > 0 && !h.has(sid)) out.delete(n);
  }
  return out;
}

// ---- Access ------------------------------------------------------------------------------------------------------

/** How the viewer reaches the person: the scope the service resolved (own record, their report, their unit, ...). */
export type Reach = CoreScope;

const KPI_VIEW: readonly ['performance.own_kpis.view' | 'performance.team_kpis.view' | 'performance.people_kpis.view' | 'performance.admin_kpis.view', CoreScope[]][] = [
  ['performance.own_kpis.view', ['self']],
  ['performance.team_kpis.view', ['reports']],
  ['performance.people_kpis.view', ['department', 'unit', 'business_group']],
  ['performance.admin_kpis.view', ['unit', 'business_group', 'tenant']],
];

/**
 * May this viewer read this person's 2027 KPI record through this reach? Self (own_kpis), the line manager over a report
 * (team_kpis), HOD / BU CEO / BG CEO over their people (people_kpis: hod/bu/bg.kpi_view; no Group Chief or calibrator),
 * admins in their scope (admin_kpis). `reach` must be one the role was granted.
 */
export function canReadKpiRecord(roles: readonly CoreRole[], reach: Reach): boolean {
  return KPI_VIEW.some(([ability, reaches]) => reaches.includes(reach) && scopesFor(roles, ability).includes(reach));
}

/** Only the super admin corrects (performance.kpi_record.correct, tenant); BG and BU admins are view only. */
export function canCorrectKpiRecord(roles: readonly CoreRole[]): boolean {
  return scopesFor(roles, 'performance.kpi_record.correct').includes('tenant');
}

/**
 * The 2026 band a viewer may read for one person, or null. Self: only once released to them (`released_final_band`).
 * A leader (people_history in that reach): the final band only when `leaderSeesFinal` allows (BG CEO and Group Chief
 * at once; LM, HOD, BU CEO once released to leaders). An admin (admin_history) over a person inside their grant
 * (`leaderRelation` 'admin'): OneHR's 'admin' reads the final at once (`_LEADER_SEES_AT_ONCE`). Never a talent status.
 */
export function historyBandFor(input: {
  roles: readonly CoreRole[]; reach: Reach; leaderRelation: LeaderRelation | null; snapshot: BandSnapshot;
  kind: 'pm' | 'pot'; releasedToLeaders: boolean;
}): string | null {
  const { roles, reach, snapshot: s, kind } = input;
  if (reach === 'self') return scopesFor(roles, 'performance.own_history.view').includes('self') ? releasedFinalBand(s, kind) : null;
  const asAdmin = scopesFor(roles, 'performance.admin_history.view').includes(reach);
  const asLeader = scopesFor(roles, 'performance.people_history.view').includes(reach);
  // An admin role alone is not enough: the person must be inside the admin grant ('admin'), or the leader gate applies.
  const relation: LeaderRelation | null = (asAdmin && input.leaderRelation === 'admin') || asLeader ? input.leaderRelation : null;
  if (!leaderSeesFinal(relation, kind, input.releasedToLeaders)) return null;
  return finalResult(s, kind)?.band ?? null;
}

// ---- Correction (super admin only, a reason on a method or unit change, one audit row) ---------------------------

/**
 * The fields whose correction asks for a reason: a method or unit change, as OneHR's admin KPI edit asks it
 * (`admin_person_kpi`, app.py:141998 at cc994df2). Decided under the standing rule
 * (CORE-ACCESS.md). Any other field may carry a reason; none is required.
 */
export const REASON_REQUIRED_FIELDS: ReadonlySet<string> = new Set(['method', 'unit']);
export function reasonRequired(field: string): boolean {
  return REASON_REQUIRED_FIELDS.has(field);
}

/** OneHR's remark ceiling: over it is refused, never trimmed (OneHR rule "Remarks": 300 words). */
export const REASON_MAX_WORDS = 300;

/** The fields a record cannot be without; any other may be cleared. */
export const REQUIRED_FIELDS: ReadonlySet<string> = new Set(['kpiName', 'method', 'weight', 'position']);
export const LINE_FIELDS = ['kpiName', 'description', 'method', 'unit', 'weight', 'midYearTarget', 'yearEndTarget', 'csfLabel', 'position'] as const;
export const PLAN_FIELDS = ['experience70', 'exposure20', 'education10'] as const;
export type CorrectionField = (typeof LINE_FIELDS)[number] | (typeof PLAN_FIELDS)[number];

/** OneHR's two methods (`_kpe_method_unit`, app.py at cc994df2). */
export const KPI_METHODS = ['more', 'less'] as const;
export const KPI_METHOD_LABELS = { more: 'More is better', less: 'Less is better' } as const;
/** OneHR's unit list. A line may also keep the unit it already has. */
export const KPI_UNITS: readonly string[] = [
  'RM', "RM ('000)", 'RM (mil)', 'RM (bil)', 'RM per m³', 'RM per tonne', 'RM per sq ft',
  'Number', "Number ('000)", 'Number (mil)', 'm³', "m³ ('000)", 'm³ (mil)', 'Tonnes', "Tonnes ('000)", 'Tonnes (mil)',
  'Units', "Units ('000)", 'Units (mil)', 'Pieces', "Pieces ('000)", 'Pieces (mil)', 'Tonnes per worker', '%', 'Ratio (x)',
  'Minutes', 'Hours', 'Days', 'Working days', 'Weeks', 'Months', 'Date', 'Rating', 'Score', 'Cases', 'Cases per month',
  'Cases per audit', 'Incidents',
];
/** A line holding a unit's KPI: the unit owns its words and targets, so only the person's weight is corrected. */
export const BU_LINE_FIELDS: ReadonlySet<string> = new Set(['weight']);

export interface CorrectionRequest {
  target: 'line' | 'plan'; targetId: string; field: CorrectionField; before: string | number | null; after: string | number | null; reason: string;
}
export interface CorrectionAudit {
  target: 'line' | 'plan'; targetId: string; field: CorrectionField; beforeValue: string | null; afterValue: string | null;
  reason: string; actorUserId: string;
}

/** The refusal, or null when the correction may go ahead. Checked server side, before any write. */
export function correctionRefusal(roles: readonly CoreRole[], req: CorrectionRequest): string | null {
  if (!canCorrectKpiRecord(roles)) return 'Only the super admin corrects a KPI record.';
  const fields: readonly string[] = req.target === 'line' ? LINE_FIELDS : PLAN_FIELDS;
  if (!fields.includes(req.field)) return 'That field cannot be corrected here.';
  const reason = req.reason.trim();
  if (!reason && reasonRequired(req.field)) return 'A reason is required for a method or unit change.';
  if (reason && reason.split(/\s+/).length > REASON_MAX_WORDS) return `Keep the reason to ${REASON_MAX_WORDS} words.`;
  if (reason && storedTextRefusal(reason)) return 'The reason cannot be saved as written.';
  if (typeof req.after === 'string' && storedTextRefusal(req.after)) return 'The new value cannot be saved as written.';
  if (req.field === 'method' && !(KPI_METHODS as readonly string[]).includes(String(req.after))) {
    return 'Method is More is better or Less is better: pick one.';
  }
  if (req.field === 'unit' && (req.after === null ? Boolean(req.before) : !KPI_UNITS.includes(String(req.after)) && req.after !== req.before)) {
    return 'Pick a unit from the list.';
  }
  if (req.field === 'weight' && (typeof req.after !== 'number' || !Number.isFinite(req.after) || req.after < 0 || req.after > 100)) {
    return 'A weight is a number from 0 to 100.';
  }
  if (String(req.before ?? '') === String(req.after ?? '')) return 'Nothing changes.';
  return null;
}

/** The audit row written in the same transaction as the change. */
export function correctionAudit(actorUserId: string, req: CorrectionRequest): CorrectionAudit {
  const text = (v: string | number | null) => (v === null ? null : String(v));
  return {
    target: req.target, targetId: req.targetId, field: req.field, beforeValue: text(req.before), afterValue: text(req.after),
    reason: req.reason.trim(), actorUserId,
  };
}

// ---- The three launch downloads: formula-safe cells -------------------------------------------

/** One cell as OneHR writes it: text through `_rr_cell` (cannot run as a formula), a decimal-as-text through `_xl_num`. */
export function safeCell(v: string | number | null | undefined): string | number {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? v : '';
  const n = xlNum(v);
  return typeof n === 'number' ? n : rrCell(v);
}

export const KPI_EXPORT_HEADER = ['No.', 'KPI', 'Description', 'Method', 'Unit', 'Weight %', 'Mid-Year target', 'Year-End target', 'BU-level', 'CSF'] as const;
const lineRow = (l: KpiRecordLine) => [l.position, l.kpiName, l.description, l.method, l.unit, l.weight, l.midYearTarget, l.yearEndTarget, l.buLevel ? 'Yes' : 'No', l.csfLabel];

/** My KPIs: the person's own lines. */
export function myKpisRows(rec: KpiRecord): (string | number)[][] {
  return [[...KPI_EXPORT_HEADER], ...[...rec.lines].sort((a, b) => a.position - b.position).map((l) => lineRow(l).map(safeCell))];
}

/** Team KPIs and the admin KPI list: one row a line, led by who it belongs to (names and IDs are cells like any other). */
export function peopleKpisRows(people: readonly { employeeNo: string; name: string; record: KpiRecord }[]): (string | number)[][] {
  const out: (string | number)[][] = [['Employee ID', 'Name', ...KPI_EXPORT_HEADER]];
  for (const p of people) {
    for (const l of [...p.record.lines].sort((a, b) => a.position - b.position)) out.push([p.employeeNo, p.name, ...lineRow(l)].map(safeCell));
  }
  return out;
}
