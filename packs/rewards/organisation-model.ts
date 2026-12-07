/** Boards ae15b9d4 (Organisation & route) and 08405a0f (Eligibility & dates) — Reward Desk v42 Configuration, stage 2.
 * Pure and client-safe: no database, session or pay value (PAT figures are company configuration and only reach the
 * pages for Group Rewards, CTRO and the Executive Chairman).
 *
 * The cycle settings are owned by reward_cycle_setting (migration 7960); per-company route dates by reward_calendar;
 * each review's applied dates by its policy (re-projected into open reviews on save). This module holds the settings
 * shape, v42's defaults, the checks Group Rewards sees (the same rules app.reward_cycle_setting_valid re-checks), the
 * approval-route timeline geometry. The off-cycle readers that take the settings in place of today's fixed months are in
 * organisation-offcycle.ts (kept apart so client components do not load the engine). */
import { z } from 'zod';

/** v42 G_STEPS: the six steps of the year-end route, with their reward_calendar column (bu = Company CEO, bg = BU CEO). */
export const REWARD_ROUTE_STEPS = ['bu', 'bg', 'gr', 'ctro', 'ec', 'payroll'] as const;
export type RewardRouteStepKey = typeof REWARD_ROUTE_STEPS[number];
/** v42 cfgDates' due rows: the six steps plus the resubmission date after a return, in v42 order. */
export const REWARD_DATES_ROUTE_ROWS = ['bu', 'returned', 'bg', 'gr', 'ctro', 'ec', 'payroll'] as const;
export type RewardDatesRouteRow = typeof REWARD_DATES_ROUTE_ROWS[number];

const iso = z.iso.date();
export const rewardCycleSettingsSchema = z.object({
  joinedBefore: iso, confirmedBy: iso, confirmationPayChangeFrom: iso,
  blockedFrom: iso, blockedTo: iso,
  offcycleBlockedFrom: iso, offcycleBlockedTo: iso,
  performanceYearFrom: iso, performanceYearTo: iso,
  snapshotDate: iso, caseDecisionBy: iso,
  due: z.object({ bu: iso, returned: iso.nullable(), bg: iso, gr: iso, ctro: iso, ec: iso, payroll: iso }).strict(),
  offcycleEcGrade: z.number().int().min(1).max(99),
  /** c0d8f827: the day the window opens to Company CEOs (Cycle readiness counts its weeks back from it). Optional: a
   *  cycle saved before it existed, or never set, has none. When set, before the Company CEO due date. */
  windowOpens: iso.optional(),
  /** 0015f666: each approval step's planned start (the timeline bar's left end); absent = the previous step's due date. */
  start: z.object({ bu: iso.nullable(), bg: iso.nullable(), gr: iso.nullable(), ctro: iso.nullable(), ec: iso.nullable(), payroll: iso.nullable() }).partial().strict().optional(),
}).strict();
export type RewardCycleSettings = z.infer<typeof rewardCycleSettingsSchema>;
/** Keys of the single dates on Eligibility & dates (ranges are pairs of these). */
export const REWARD_SETTING_DATE_KEYS = ['joinedBefore', 'confirmedBy', 'confirmationPayChangeFrom', 'blockedFrom', 'blockedTo', 'offcycleBlockedFrom',
  'offcycleBlockedTo', 'performanceYearFrom', 'performanceYearTo', 'snapshotDate', 'caseDecisionBy'] as const;
export type RewardSettingDateKey = typeof REWARD_SETTING_DATE_KEYS[number];
/** The off-cycle Executive Chairman threshold grades offered (v42 grade thresholds card). */
export const REWARD_EC_GRADES = [19, 20, 21, 22, 23] as const;

/** 182c7136 — every annual review is measured on 31 December of its reward year: the date the 31 December final data
 *  is taken as at (packs/rewards/data-sync-job.ts). Eligibility & dates shows it read-only. */
export const rewardYearSnapshotDate = (year: number) => `${year}-12-31`;

/** v42 SYS0 dates for a cycle year: the cut-offs, windows and route of the prototype, in the cycle's year. Equal to the
 *  engine's defaults (defaultPolicy) for the four dates that already existed, so resetting reproduces today's outputs. */
export function rewardCycleSettingsDefaults(year: number): RewardCycleSettings {
  const y = String(year), n = String(year + 1);
  return {
    joinedBefore: `${y}-10-01`, confirmedBy: `${y}-12-31`, confirmationPayChangeFrom: `${y}-10-01`,
    blockedFrom: `${y}-10-01`, blockedTo: `${y}-12-31`,
    offcycleBlockedFrom: `${y}-10-01`, offcycleBlockedTo: `${n}-01-31`,
    performanceYearFrom: `${y}-01-01`, performanceYearTo: `${y}-12-31`,
    // 182c7136: the snapshot date is fixed at 31 December of the reward year (the nightly sync's final data date).
    snapshotDate: rewardYearSnapshotDate(year), caseDecisionBy: `${y}-12-10`,
    due: { bu: `${y}-12-11`, returned: `${y}-12-14`, bg: `${y}-12-15`, gr: `${y}-12-17`, ctro: `${n}-01-05`, ec: `${n}-01-11`, payroll: `${n}-01-25` },
    offcycleEcGrade: 22,
  };
}

export type RewardDerivedSettings = Partial<Record<RewardSettingDateKey, string | null>> & { due?: Partial<Record<RewardDatesRouteRow, string | null>> | null };
/** The values a page shows: the saved settings, else the current values read from the existing owners (unit policies,
 *  snapshot dates and calendars, the earliest across companies), each missing value filled with v42's default.
 *  `fromDefaults` lists the values that are only defaults (nothing is saved until Group Rewards saves). */
export function rewardEffectiveSettings(year: number, saved: unknown, derived: RewardDerivedSettings | null | undefined): { settings: RewardCycleSettings; saved: boolean; fromDefaults: string[] } {
  const parsed = rewardCycleSettingsSchema.safeParse(saved);
  // 182c7136: a saved or derived snapshot date other than 31 December is shown as the fixed date.
  if (parsed.success) return { settings: { ...parsed.data, snapshotDate: rewardYearSnapshotDate(year) }, saved: true, fromDefaults: [] };
  const base = rewardCycleSettingsDefaults(year), fromDefaults: string[] = [];
  const pick = (key: string, value: string | null | undefined, fallback: string) => {
    const ok = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value);
    if (!ok) fromDefaults.push(key);
    return ok ? value!.slice(0, 10) : fallback;
  };
  const d = derived ?? {};
  const dates = Object.fromEntries(REWARD_SETTING_DATE_KEYS.map(k => [k, k === 'snapshotDate' ? base.snapshotDate : pick(k, d[k] ?? null, base[k])])) as Record<RewardSettingDateKey, string>;
  const due = Object.fromEntries(REWARD_DATES_ROUTE_ROWS.map(k => [k, k === 'returned' && !d.due?.returned ? base.due.returned : pick(`due.${k}`, d.due?.[k] ?? null, base.due[k] as string)])) as RewardCycleSettings['due'];
  return { settings: { ...dates, due, offcycleEcGrade: base.offcycleEcGrade }, saved: false, fromDefaults };
}

/** One failed check, a key under the page namespace's `issues` with the field it belongs to. */
export type RewardSettingsIssue = { field: string; key: 'missing' | 'reversed' | 'caseAfterBu' | 'routeOrder' | 'returnedOrder' | 'grade' | 'windowAfterBu' | 'startAfterEnd'; values?: Record<string, string> };
/** v42's three checks (all three cut-offs set; every window set and not reversed; PIP / ER date before the Company CEO
 *  due date), the resubmission after the Company CEO date and (0015f666) each step's start on or before its end.
 *  Returns every failing check; an empty list saves. The step-to-step order is a warning on the timeline
 *  (timeline-model.ts rewardRouteWarnings), never a failing check. */
export function rewardSettingsIssues(input: Omit<Partial<RewardCycleSettings>, 'due'> & { due?: Partial<RewardCycleSettings['due']> | null }): RewardSettingsIssue[] {
  const issues: RewardSettingsIssue[] = [];
  const has = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  for (const key of ['joinedBefore', 'confirmedBy', 'confirmationPayChangeFrom'] as const) if (!has(input[key])) issues.push({ field: key, key: 'missing' });
  for (const [from, to] of [['blockedFrom', 'blockedTo'], ['offcycleBlockedFrom', 'offcycleBlockedTo'], ['performanceYearFrom', 'performanceYearTo']] as const) {
    if (!has(input[from])) issues.push({ field: from, key: 'missing' });
    else if (!has(input[to])) issues.push({ field: to, key: 'missing' });
    else if (input[to]! < input[from]!) issues.push({ field: from, key: 'reversed', values: { from: input[from]!, to: input[to]! } });
  }
  // 182c7136: the review snapshot date is fixed at 31 December (of the cycle's year: app.reward_cycle_setting_year_fixed).
  if (!has(input.snapshotDate) || !input.snapshotDate.endsWith('-12-31')) issues.push({ field: 'snapshotDate', key: 'missing' });
  const due: Partial<RewardCycleSettings['due']> = input.due ?? {};
  for (const key of REWARD_ROUTE_STEPS) if (!has(due[key])) issues.push({ field: `due.${key}`, key: 'missing' });
  for (const key of REWARD_ROUTE_STEPS) { const st = input.start?.[key]; if (st != null && (!has(st) || (has(due[key]) && st > due[key]!))) issues.push({ field: `start.${key}`, key: 'startAfterEnd', values: { date: due[key] ?? '' } }); }
  if (due.returned != null && (!has(due.returned) || (has(due.bu) && due.returned <= due.bu))) issues.push({ field: 'due.returned', key: 'returnedOrder', values: { date: due.bu ?? '' } });
  if (!has(input.caseDecisionBy)) issues.push({ field: 'caseDecisionBy', key: 'missing' });
  else if (has(due.bu) && input.caseDecisionBy >= due.bu) issues.push({ field: 'caseDecisionBy', key: 'caseAfterBu', values: { date: due.bu } });
  if (input.offcycleEcGrade !== undefined && !(Number.isInteger(input.offcycleEcGrade) && input.offcycleEcGrade >= 1 && input.offcycleEcGrade <= 99)) issues.push({ field: 'offcycleEcGrade', key: 'grade' });
  // c0d8f827: a Company CEO due date earlier than (or on) the window opening date is not saved for the cycle.
  if (input.windowOpens != null && (!has(input.windowOpens) || (has(due.bu) && input.windowOpens >= due.bu))) issues.push({ field: 'windowOpens', key: 'windowAfterBu', values: { date: due.bu ?? '' } });
  return issues;
}
/** The three banner checks of v42 08405a0f (true = passes) for the given issues. */
export function rewardSettingsBanner(issues: readonly RewardSettingsIssue[]) {
  const cutoffs = !issues.some(i => ['joinedBefore', 'confirmedBy', 'confirmationPayChangeFrom'].includes(i.field));
  const ranges = !issues.some(i => ['blockedFrom', 'blockedTo', 'offcycleBlockedFrom', 'offcycleBlockedTo', 'performanceYearFrom', 'performanceYearTo'].includes(i.field));
  const caseDate = !issues.some(i => i.field === 'caseDecisionBy');
  return { cutoffs, ranges, caseDate };
}

/** Whole days from a to b (ISO dates). */
export const rewardDayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
export const rewardAddDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Move one step's due date. 0015f666: steps may overlap or run out of order (a warning, not a block), so the date is
 *  not clamped to its neighbours any more. Returns the new date or null when nothing moves. */
export function rewardShiftRouteDue(due: Pick<RewardCycleSettings['due'], RewardRouteStepKey>, _windowStart: string, key: RewardRouteStepKey, target: string): string | null {
  return target === due[key] ? null : target;
}

/** v42 routeGantt geometry: each step runs from the previous due date (the window start for the first) to its own;
 *  positions are percentages of the span from the window start to three days after the payroll date. */
export function rewardRouteTimeline(due: Pick<RewardCycleSettings['due'], RewardRouteStepKey>, windowStart: string, today: string) {
  const ends = REWARD_ROUTE_STEPS.map(k => due[k]), last = ends[ends.length - 1], stop = rewardAddDays(last, 3);
  const span = Math.max(1, rewardDayDiff(windowStart, stop));
  const pos = (d: string) => Math.max(0, Math.min(100, rewardDayDiff(windowStart, d) / span * 100));
  const months: string[] = [];
  const m = new Date(`${windowStart}T00:00:00Z`); m.setUTCDate(1);
  while (m.toISOString().slice(0, 10) <= stop) { const v = m.toISOString().slice(0, 10); if (v >= windowStart) months.push(v); m.setUTCMonth(m.getUTCMonth() + 1); }
  const steps = REWARD_ROUTE_STEPS.map((key, i) => { const from = i ? ends[i - 1] : windowStart, to = ends[i], left = pos(from); return { key, from, to, days: rewardDayDiff(from, to), left, width: Math.max(0.8, pos(to) - left) }; });
  return { start: windowStart, span, steps, months: months.map(v => ({ iso: v, left: pos(v) })), today: today >= windowStart && today <= stop ? pos(today) : null };
}

/** PAT achievement % (board 27025296): achieved ÷ target × 100 to 2 decimal places, worked out on whole sen with integer
 *  arithmetic (rounded half away from zero); null without a positive target or an achieved figure. Display only: the
 *  bonus pool uses the exact ratio (engine.ts). */
export function rewardPatAchievement(targetCents: number | null | undefined, achievedCents: number | null | undefined): { pct: string; met: boolean } | null {
  if (!targetCents || targetCents <= 0 || achievedCents == null || !Number.isSafeInteger(targetCents) || !Number.isSafeInteger(achievedCents)) return null;
  const Z = BigInt(0), target = BigInt(targetCents), achieved = BigInt(achievedCents), sign = achieved < Z ? BigInt(-1) : BigInt(1), abs = achieved * sign;
  const hundredths = sign * ((abs * BigInt(20000) + target) / (BigInt(2) * target));
  const whole = hundredths / BigInt(100), frac = (hundredths < Z ? -hundredths : hundredths) % BigInt(100);
  const head = hundredths < Z && whole === Z ? '-0' : whole.toString();
  return { pct: `${head}.${frac.toString().padStart(2, '0')}%`, met: achievedCents >= targetCents };
}

/** Board 27025296: ringgit and sen typed into a PAT cell ("12,000,000.00", "8500000", blank) as whole sen. null for
 *  blank, 'invalid' for anything else than an amount with at most 2 decimals. */
export function rewardParseRinggit(text: string | null | undefined): number | null | 'invalid' {
  const v = String(text ?? '').replace(/[,\s]/g, '');
  if (v === '') return null;
  const m = /^(-?)(\d{1,13})(?:\.(\d{1,2}))?$/.exec(v);
  if (!m) return 'invalid';
  const cents = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return m[1] ? -cents : cents;
}
/** Whole sen shown as ringgit with 2 decimals and thousands separators ("12,000,000.00"); '' for null. */
export function rewardFormatRinggit(cents: number | null | undefined): string {
  if (cents == null || !Number.isFinite(cents)) return '';
  const neg = cents < 0, abs = Math.abs(Math.trunc(cents)), whole = Math.floor(abs / 100), sen = abs % 100;
  return `${neg ? '-' : ''}${whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(sen).padStart(2, '0')}`;
}

/** Board 27025296: one company row of the Companies grid as the editor sees it (saved values plus unsaved edits). */
export type RewardOrgGridRow = {
  companyId: string; businessUnitId: string | null;
  bu: { employmentId: string | null; revision: string | null }; bg: { employmentId: string | null; revision: string | null };
  targetCents: number | null; achievedCents: number | null; forecastCents: number | null; targetMonthsBp: number; patRevision: number;
  structure: 'standard' | 'branch'; structureRevision: number;
};
export type RewardOrgGridEdit = { bu?: string | null; bg?: string | null; target?: number | null; achieved?: number | null; structure?: 'standard' | 'branch' };
/** The grid's save payload from its saved rows and the cells changed (by company). A BU CEO picked on one row applies to
 *  every company of that Business Unit, so it is sent once per Business Unit; unchanged cells are dropped. Pure. */
export function rewardOrgGridPayload(rows: readonly RewardOrgGridRow[], edits: Readonly<Record<string, RewardOrgGridEdit>>) {
  const seats: { seat: 'bu' | 'bg'; scopeId: string; employmentId: string | null; expected: string | null }[] = [];
  const structures: { companyId: string; structure: 'standard' | 'branch'; expectedRevision: number }[] = [];
  const pat: { companyId: string; expectedRevision: number; targetCents: number | null; achievedCents: number | null; forecastCents: number | null; targetMonthsBp: number }[] = [];
  const units = new Set<string>();
  for (const row of rows) {
    const e = edits[row.companyId];
    if (!e) continue;
    if (e.bu !== undefined && e.bu !== row.bu.employmentId) seats.push({ seat: 'bu', scopeId: row.companyId, employmentId: e.bu, expected: row.bu.revision });
    if (e.bg !== undefined && row.businessUnitId && e.bg !== row.bg.employmentId && !units.has(row.businessUnitId)) {
      units.add(row.businessUnitId);
      seats.push({ seat: 'bg', scopeId: row.businessUnitId, employmentId: e.bg, expected: row.bg.revision });
    }
    if (e.structure !== undefined && e.structure !== row.structure) structures.push({ companyId: row.companyId, structure: e.structure, expectedRevision: row.structureRevision });
    const target = e.target !== undefined ? e.target : row.targetCents, achieved = e.achieved !== undefined ? e.achieved : row.achievedCents;
    if (target !== row.targetCents || achieved !== row.achievedCents)
      pat.push({ companyId: row.companyId, expectedRevision: row.patRevision, targetCents: target && target > 0 ? target : null, achievedCents: achieved, forecastCents: row.forecastCents, targetMonthsBp: row.targetMonthsBp });
  }
  return { seats, structures, pat, count: seats.length + structures.length + pat.length };
}
/** The number of changed cells the grid counts for "Save changes (n)": each edited cell once, a BU CEO on every row of
 *  its Business Unit (the grid mirrors it there). */
export function rewardOrgGridChangedCells(rows: readonly RewardOrgGridRow[], edits: Readonly<Record<string, RewardOrgGridEdit>>) {
  let n = 0;
  for (const row of rows) {
    const e = edits[row.companyId];
    if (!e) continue;
    if (e.bu !== undefined && e.bu !== row.bu.employmentId) n++;
    if (e.bg !== undefined && row.businessUnitId && e.bg !== row.bg.employmentId) n++;
    if (e.target !== undefined && e.target !== row.targetCents) n++;
    if (e.achieved !== undefined && e.achieved !== row.achievedCents) n++;
    if (e.structure !== undefined && e.structure !== row.structure) n++;
  }
  return n;
}

/** Readiness facts these pages own (app.reward_org_readiness_facts): counts, null = manual check. */
export type RewardOrgReadinessFacts = { o01: number | null; o02: number | null; e02: number | null };

/** Board 3ce28eef: organisation changes detected by the sync (app.reward_org_sync, migration 8170). */
export const REWARD_ORG_CHANGE_KINDS = ['new', 'moved', 'renamed', 'bu_renamed', 'not_listed'] as const;
export type RewardOrgChangeKind = typeof REWARD_ORG_CHANGE_KINDS[number];
export type RewardOrgChange = {
  id: string; companyId: string; company: string | null; kind: RewardOrgChangeKind;
  before: { company?: string | null; businessUnitId?: string | null; businessUnit?: string | null; leftOut?: string | null } | null;
  after: { company?: string | null; businessUnitId?: string | null; businessUnit?: string | null; reason?: string | null };
  effectiveOn: string; detectedAt: string; source?: 'group_structure' | 'company' | 'system_labels'; unitFollow: 'moved' | 'after_release' | 'blocked' | null;
  reviewed: boolean; pending: boolean;
};
export type RewardOrgChanges = { since: string | null; total: number; counts: Partial<Record<RewardOrgChangeKind, number>>; pending: number; items: RewardOrgChange[] };

/** Companies grouped under their Business Unit heading, in the order the read returns them (Business Unit name, then
 *  company); a company without a Business Unit closes the list under a null heading. */
export function rewardOrgGroups<T extends { businessUnitId: string | null; businessUnit: string | null }>(companies: readonly T[]) {
  const groups: { businessUnitId: string | null; businessUnit: string | null; companies: T[] }[] = [];
  for (const c of companies) {
    const last = groups[groups.length - 1];
    if (last && last.businessUnitId === c.businessUnitId) last.companies.push(c);
    else groups.push({ businessUnitId: c.businessUnitId, businessUnit: c.businessUnit, companies: [c] });
  }
  return groups;
}

/** The notice's counts in a fixed order (new, moved, renamed, Business Unit renamed, not listed), zeros left out. */
export function rewardOrgChangeCounts(counts: RewardOrgChanges['counts']): { kind: RewardOrgChangeKind; count: number }[] {
  return REWARD_ORG_CHANGE_KINDS.map(kind => ({ kind, count: Math.max(0, Math.trunc(Number(counts[kind] ?? 0)) || 0) })).filter(x => x.count > 0);
}

/** A named Company CEO, BU CEO or PBP needs replacing when they are no longer active or changed position after being
 *  named (an assignment starting after the seat was saved). */
export function rewardOrgSeatAttention(seat: { active: boolean; moved?: boolean } | null): 'inactive' | 'moved' | null {
  if (!seat) return null;
  if (!seat.active) return 'inactive';
  return seat.moved ? 'moved' : null;
}
