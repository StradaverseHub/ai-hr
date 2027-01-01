/** Pure rules for starting a cycle and picking its modules. No I/O; OneHR's words and order. */

/** The super admin: tenant-wide, not a company-scoped grant. */
export const isCycleSuper = (s: { grants?: { role: string; companyId?: string | null }[] | null }) =>
  !!s.grants?.some((g) => g.role === 'super_admin' && g.companyId == null);

export const cycleModuleKeys = ['pm', 'tm', 'idp', 'calibration', 'evidence', 'review'] as const;
export type CycleModuleKey = (typeof cycleModuleKeys)[number];
export type CycleModules = Record<CycleModuleKey, boolean>;
/** 0 Early Year, 1 Mid-Year, 2 Year-End, null not set. 0 is a real value: never test it for truth. */
export type CycleHalf = 0 | 1 | 2 | null;

export const cycleModuleLabels: Record<CycleModuleKey, string> = {
  pm: 'Performance',
  tm: 'Talent Management',
  idp: 'Development plans',
  calibration: 'Calibration',
  evidence: 'Evidence ledger',
  review: 'Guided review (one conversation)',
};

export function parseHalf(raw: unknown): CycleHalf {
  return raw === '0' || raw === 0 ? 0 : raw === '1' || raw === 1 ? 1 : raw === '2' || raw === 2 ? 2 : null;
}

/** Development plans run in an Early Year from 2027 on. */
const earlyPlans = (half: CycleHalf, year: number) => half === 0 && year >= 2027;

/** Why this kind of cycle has no use for a module, or null when it is offered. */
export function moduleUnused(key: CycleModuleKey, half: CycleHalf, year: number): string | null {
  if (key === 'review') return null;
  if (half === 0) {
    if (key === 'pm' || (key === 'idp' && earlyPlans(half, year))) return null;
    return 'Not used in the Early Year';
  }
  if (half === 1 && key === 'idp') return 'Not used in a Mid-Year';
  if (half === 1 && key === 'calibration') return 'Not used in a Mid-Year, it stops at the HOD';
  return null;
}

/** What the start form ticks first: an Early Year opens KPI setting, every other cycle starts closed. */
export function startModules(half: CycleHalf, year: number): CycleModules {
  const early = half === 0;
  return { pm: early, tm: false, idp: earlyPlans(half, year), calibration: false, evidence: false, review: early };
}

export const kpiSettingUnused = (half: CycleHalf): string | null =>
  half === 0 ? null : 'KPI setting runs in an Early Year cycle only';

export const ACTIVE_CYCLE_REFUSAL = 'Close the active cycle to start the next one.';
export const DATES_REFUSAL = 'Enter valid dates for when the cycle opens and closes, or leave them blank.';
export const ORDER_REFUSAL = 'The cycle has to close after it opens.';
export const STALE_REFUSAL = 'This page is out of date. Refresh and check it again before you start the cycle.';
export const SUPER_REFUSAL = 'Only the super admin can start a cycle or change its modules.';

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export interface StartCheck {
  activeExists: boolean;
  name: string;
  periodStart: string;
  periodEnd: string;
  nameTaken: boolean;
  half: CycleHalf;
  modules: CycleModules;
  kpiSetting: boolean;
}

/** The first refusal, in OneHR's order, or null. */
export function startRefusal(c: StartCheck): string | null {
  if (c.activeExists) return ACTIVE_CYCLE_REFUSAL;
  if (!c.name.trim()) return "Give the cycle a name and a short code (e.g. '2026 Year-End' / '2026-H2').";
  if (!isDate(c.periodStart) || !isDate(c.periodEnd)) return DATES_REFUSAL;
  if (c.periodEnd <= c.periodStart) return ORDER_REFUSAL;
  if (c.nameTaken)
    return `A cycle named '${c.name.trim()}' already exists. Use a different name, or activate the existing one instead of creating a duplicate.`;
  const year = Number(c.periodStart.slice(0, 4));
  for (const key of cycleModuleKeys) {
    const why = moduleUnused(key, c.half, year);
    if (why && c.modules[key]) return `${cycleModuleLabels[key]} can't be switched on. ${why}.`;
  }
  const kpiWhy = kpiSettingUnused(c.half);
  if (kpiWhy && c.kpiSetting) return `KPI setting can't be switched on. ${kpiWhy}.`;
  return evidenceRefusal(c.modules, null, c.half, year);
}

function evidenceRefusal(next: CycleModules, was: CycleModules | null, half: CycleHalf, year: number): string | null {
  if (!next.evidence || next.pm || moduleUnused('evidence', half, year)) return null;
  if (was && !was.pm && was.evidence) return null;
  return 'Evidence needs Performance. Switch Performance on, or Evidence off.';
}

export interface ChangeCheck {
  closed: boolean;
  half: CycleHalf;
  year: number;
  was: CycleModules;
  wanted: CycleModules;
  /** People who have saved or submitted something in each module. */
  started: Record<CycleModuleKey, number>;
}

/** A change once the cycle runs: an unused module keeps what is stored, and started work blocks "off". */
export function moduleChange(c: ChangeCheck): { error: string } | { modules: CycleModules } {
  if (c.closed) return { error: "This cycle is closed. Its modules can't be changed." };
  const modules = { ...c.wanted };
  for (const key of cycleModuleKeys) {
    const label = cycleModuleLabels[key];
    const why = moduleUnused(key, c.half, c.year);
    if (why) {
      if (c.wanted[key] && !c.was[key]) return { error: `${label} can't be switched on. ${why}.` };
      modules[key] = c.was[key];
      continue;
    }
    const n = c.started[key];
    if (c.was[key] && !c.wanted[key] && n > 0)
      return {
        error: `${label} can't be switched off: ${n.toLocaleString('en-US')} ${n === 1 ? 'person has' : 'people have'} started it. To stop it, close its dates. Their work is kept.`,
      };
  }
  const error = evidenceRefusal(modules, c.was, c.half, c.year);
  return error ? { error } : { modules };
}
