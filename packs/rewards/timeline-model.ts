/** Board 0015f666 — the cycle timeline's pure rules (no database): the rows in their order (approval steps, activities,
 * milestones and the fixed 31 December data snapshot), each step's planned start, who an item applies to, overdue
 * items, the warnings that replace the old step-order block, the bar geometry and the one-year date shift of Copy
 * from last year. Dates are ISO days (the HR date owner gives today). */
import { REWARD_ROUTE_STEPS, rewardAddDays, rewardDayDiff, rewardYearSnapshotDate, type RewardCycleSettings, type RewardRouteStepKey } from './organisation-model';

/** The Reward Desk roles an item can be owned by (its reminders reach their holders). */
export const REWARD_TIMELINE_ROLES = ['bu', 'bg', 'gr', 'ctro', 'ec', 'pbp', 'payroll'] as const;
export type RewardTimelineRole = typeof REWARD_TIMELINE_ROLES[number];
export type RewardTimelineKind = 'step' | 'activity' | 'milestone';
export type RewardTimelineApplies = { all: true } | { units: string[] } | { companies: string[] };
export type RewardTimelineItem = {
  id: string; kind: RewardTimelineKind; stepKey: RewardRouteStepKey | null; name: string | null; ownerRole: RewardTimelineRole | null;
  start: string | null; end: string | null; applies: RewardTimelineApplies; note: string | null; position: number; doneAt: string | null; revision: number;
};
export type RewardStepDates = Record<RewardRouteStepKey, string>;
export type RewardStepStarts = Partial<Record<RewardRouteStepKey, string | null>>;
export type RewardTimelineWarning = 'beforePrevious' | 'afterPayroll';
export type RewardTimelineRow = {
  key: string; kind: RewardTimelineKind | 'snapshot'; stepKey: RewardRouteStepKey | null; id: string | null; name: string | null;
  ownerRole: RewardTimelineRole | null; applies: RewardTimelineApplies; note: string | null; from: string; to: string; days: number;
  done: boolean; overdue: boolean; fixed: boolean; revision: number; warnings: RewardTimelineWarning[];
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown) => typeof v === 'string' && DAY.test(v.slice(0, 10)) ? v.slice(0, 10) : null;
const ids = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** The applies object as stored (anything else is All companies). */
export function rewardTimelineAppliesFrom(raw: unknown): RewardTimelineApplies {
  const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  if (ids(o.units).length) return { units: ids(o.units) };
  if (ids(o.companies).length) return { companies: ids(o.companies) };
  return { all: true };
}
/** The read's items, typed (unknown kinds and roles are dropped or cleared). */
export function rewardTimelineItemsFrom(raw: unknown): RewardTimelineItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r: Record<string, unknown>) => {
    const kind = r?.kind;
    if (kind !== 'step' && kind !== 'activity' && kind !== 'milestone') return [];
    const stepKey = REWARD_ROUTE_STEPS.includes(r.stepKey as RewardRouteStepKey) ? r.stepKey as RewardRouteStepKey : null;
    if (kind === 'step' && !stepKey) return [];
    const role = REWARD_TIMELINE_ROLES.includes(r.ownerRole as RewardTimelineRole) ? r.ownerRole as RewardTimelineRole : null;
    return [{ id: String(r.id), kind, stepKey, name: typeof r.name === 'string' ? r.name : null, ownerRole: role, start: day(r.start), end: day(r.end),
      applies: rewardTimelineAppliesFrom(r.applies), note: typeof r.note === 'string' ? r.note : null, position: Number(r.position) || 0,
      doneAt: typeof r.doneAt === 'string' ? r.doneAt : null, revision: Number(r.revision) || 1 }];
  });
}

/** Each step's planned start: its own (the company's, else the cycle's), else the previous step's due date (the window
 *  start for the first), never after its own due date. */
export function rewardStepStarts(due: RewardStepDates, start: RewardStepStarts | null | undefined, windowStart: string): RewardStepDates {
  return Object.fromEntries(REWARD_ROUTE_STEPS.map((k, i) => {
    const own = day(start?.[k]), fallback = i ? due[REWARD_ROUTE_STEPS[i - 1]] : windowStart;
    const v = own ?? fallback;
    return [k, v > due[k] ? due[k] : v];
  })) as RewardStepDates;
}

/** Whether an item shows for the Dates for scope: everything for All companies; for a Business Unit, items for all
 *  companies or that unit; for a company, items for all companies, that company or its Business Unit. */
export function rewardTimelineApplies(applies: RewardTimelineApplies, scope: { companyId?: string | null; businessUnitId?: string | null } | null): boolean {
  if (!scope || (!scope.companyId && !scope.businessUnitId) || 'all' in applies) return true;
  if ('units' in applies) return !!scope.businessUnitId && applies.units.includes(scope.businessUnitId);
  return !!scope.companyId && applies.companies.includes(scope.companyId);
}

/** The warnings that replace the old block: a step ending before the step ahead of it, or after the payroll date. */
export function rewardRouteWarnings(due: RewardStepDates): Partial<Record<RewardRouteStepKey, RewardTimelineWarning[]>> {
  const out: Partial<Record<RewardRouteStepKey, RewardTimelineWarning[]>> = {};
  REWARD_ROUTE_STEPS.forEach((k, i) => {
    const w: RewardTimelineWarning[] = [];
    if (i && due[k] < due[REWARD_ROUTE_STEPS[i - 1]]) w.push('beforePrevious');
    if (k !== 'payroll' && due[k] > due.payroll) w.push('afterPayroll');
    if (w.length) out[k] = w;
  });
  return out;
}

/** The timeline rows in order: the items by their place (an approval step without a stored place sits at its route
 *  position, 1000 apart), the six steps always in route order, and the fixed 31 December data snapshot before the first
 *  step due after it. `atStep` names the steps where a company in view is now (an overdue step is one of those past
 *  its due date). Items outside the Dates for scope are left out. */
export function rewardTimelineRows(input: {
  due: RewardStepDates; starts: RewardStepDates; items: readonly RewardTimelineItem[]; year: number; today: string;
  scope?: { companyId?: string | null; businessUnitId?: string | null } | null; atStep?: ReadonlySet<RewardRouteStepKey>;
}): RewardTimelineRow[] {
  const { due, starts, items, year, today } = input;
  const stepRow = new Map(items.filter(i => i.kind === 'step').map(i => [i.stepKey!, i]));
  const warnings = rewardRouteWarnings(due);
  type Placed = { position: number; order: number; row: RewardTimelineRow };
  const placed: Placed[] = REWARD_ROUTE_STEPS.map((k, i) => {
    const own = stepRow.get(k);
    return { position: own?.position ?? (i + 1) * 1000, order: i, row: { key: `step:${k}`, kind: 'step', stepKey: k, id: own?.id ?? null, name: own?.name ?? null, ownerRole: k,
      applies: { all: true }, note: null, from: starts[k], to: due[k], days: rewardDayDiff(starts[k], due[k]), done: false,
      overdue: due[k] < today && !!input.atStep?.has(k), fixed: false, revision: own?.revision ?? 0, warnings: warnings[k] ?? [] } };
  });
  // The steps keep their route order whatever their stored places.
  for (let i = 1; i < placed.length; i++) if (placed[i].position <= placed[i - 1].position) placed[i].position = placed[i - 1].position + 0.001;
  for (const it of items) {
    if (it.kind === 'step' || !it.start || !rewardTimelineApplies(it.applies, input.scope ?? null)) continue;
    const to = it.kind === 'milestone' ? it.start : it.end ?? it.start;
    placed.push({ position: it.position, order: 10 + placed.length, row: { key: it.id, kind: it.kind, stepKey: null, id: it.id, name: it.name, ownerRole: it.ownerRole,
      applies: it.applies, note: it.note, from: it.start, to, days: rewardDayDiff(it.start, to), done: !!it.doneAt, overdue: !it.doneAt && to < today, fixed: false,
      revision: it.revision, warnings: [] } });
  }
  const rows = placed.sort((a, b) => a.position - b.position || a.order - b.order).map(p => p.row);
  const snapshot = rewardYearSnapshotDate(year);
  const at = rows.findIndex(r => r.kind === 'step' && r.to > snapshot);
  const snap: RewardTimelineRow = { key: 'snapshot', kind: 'snapshot', stepKey: null, id: null, name: null, ownerRole: null, applies: { all: true }, note: null,
    from: snapshot, to: snapshot, days: 0, done: snapshot < today, overdue: false, fixed: true, revision: 0, warnings: [] };
  rows.splice(at < 0 ? rows.length : at, 0, snap);
  return rows;
}

/** Bar geometry: the axis from the first day of the month of the earliest date to three days after the latest, month
 *  ticks, the Today line, and each row's left and width in percent. */
export function rewardTimelineGeometry(rows: readonly Pick<RewardTimelineRow, 'from' | 'to'>[], today: string) {
  const froms = rows.map(r => r.from).sort(), tos = rows.map(r => r.to).sort();
  const first = froms[0] ?? today, start = `${first.slice(0, 8)}01`, stop = rewardAddDays(tos[tos.length - 1] ?? today, 3);
  const span = Math.max(1, rewardDayDiff(start, stop));
  const pos = (d: string) => Math.max(0, Math.min(100, rewardDayDiff(start, d) / span * 100));
  const months: { iso: string; left: number }[] = [];
  const m = new Date(`${start}T00:00:00Z`);
  while (m.toISOString().slice(0, 10) <= stop) { const v = m.toISOString().slice(0, 10); months.push({ iso: v, left: pos(v) }); m.setUTCMonth(m.getUTCMonth() + 1); }
  return { start, stop, span, months, today: today >= start && today <= stop ? pos(today) : null,
    bars: rows.map(r => { const left = pos(r.from); return { left, width: Math.max(0.8, pos(r.to) - left) }; }), at: (pct: number) => rewardAddDays(start, Math.round(Math.max(0, Math.min(1, pct)) * span)) };
}

/** One year on (Copy from last year): 29 February becomes 28 February. */
export function rewardTimelineShiftYear(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number), year = y + 1;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const dd = m === 2 && d === 29 && !leap ? 28 : d;
  return `${year}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}
/** Copy from last year's step dates: this year's settings with last year's due dates (and resubmission date and
 *  starts) moved on by one year; null when last year has none. */
export function rewardTimelineCopySettings(current: RewardCycleSettings, previous: unknown): RewardCycleSettings | null {
  const p = previous && typeof previous === 'object' ? previous as { due?: Record<string, unknown>; start?: Record<string, unknown> } : null;
  if (!p?.due || !REWARD_ROUTE_STEPS.every(k => day(p.due![k]))) return null;
  const due = { ...current.due, ...Object.fromEntries(REWARD_ROUTE_STEPS.map(k => [k, rewardTimelineShiftYear(day(p.due![k])!)])) } as RewardCycleSettings['due'];
  const returned = day(p.due.returned);
  if (returned) due.returned = rewardTimelineShiftYear(returned);
  const start = p.start ? Object.fromEntries(REWARD_ROUTE_STEPS.flatMap(k => { const v = day(p.start![k]); return v ? [[k, rewardTimelineShiftYear(v)]] : []; })) : {};
  return { ...current, due, ...(Object.keys(start).length ? { start } : {}) };
}

/** One reminder on Home (app.reward_timeline_reminders). */
export type RewardTimelineReminder = { id: string; cycleId: string; year: number; kind: 'activity' | 'milestone'; name: string; ownerRole: RewardTimelineRole; start: string; end: string; overdue: boolean };
export function rewardTimelineRemindersFrom(raw: unknown): RewardTimelineReminder[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r: Record<string, unknown>) => {
    const start = day(r?.start), end = day(r?.end);
    if (!start || !end || (r.kind !== 'activity' && r.kind !== 'milestone') || !REWARD_TIMELINE_ROLES.includes(r.ownerRole as RewardTimelineRole) || typeof r.name !== 'string') return [];
    return [{ id: String(r.id), cycleId: String(r.cycleId), year: Number(r.year), kind: r.kind, name: r.name, ownerRole: r.ownerRole as RewardTimelineRole, start, end, overdue: !!r.overdue }];
  });
}
