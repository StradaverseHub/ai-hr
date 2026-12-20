/** Board c0085e6b: Configuration › Eligibility & dates › Off-cycle (docs/adr/2026-12-02-rewards-offcycle-configuration.md).
 *
 * The section's facts come from one database statement (app.reward_offcycle_section, migration 8140) read together
 * with the page's own statement (packs/rewards/organisation.ts): year-end readiness counts, the open state and mid-year
 * window, each company's starting balance (its frozen year-end remainder from app.reward_offcycle_balances, never
 * worked out here), whether a later reward year exists (earlier years are read-only) and whether the reader may change
 * it. The blocked window and the Executive Chairman threshold are the cycle settings the page already shows (saved or
 * v42 defaults), the same values the off-cycle request path enforces (packs/rewards/organisation-offcycle.ts). Pure. */
import { offcycleBudgetYear } from './offcycle';
import type { RewardCycleSettings } from './organisation-model';

export type RewardOffcycleSectionRaw = {
  cycleId: string; year: number; annualFrom: string | null; earlier: boolean; canEdit: boolean;
  readiness: { total: number; posted: number } | null;
  opened: { openedAt: string; revision: number; midyearFrom: string | null; midyearTo: string | null } | null;
  balances: { companyId: string; company: string; frozenCents: number | string }[] | null;
};
export type RewardOffcycleSection = {
  cycleId: string; year: number; budgetYear: number;
  readiness: { total: number; posted: number; inProgress: number };
  /** Null while the off-cycle year is not open. */
  opened: { openedAt: string; revision: number; midyearFrom: string | null; midyearTo: string | null } | null;
  blocked: { from: string; to: string }; ecGrade: number;
  /** Each company's starting balance (its year-end remainder), integer cents a month, and their total. */
  balances: { companyId: string; company: string; startCents: number }[]; totalCents: number;
  /** A later reward year exists: this one can be viewed, not changed. */
  earlier: boolean;
  /** The reader holds the off-cycle set-up authority and the year is not an earlier one. */
  canEdit: boolean;
  /** canEdit, not yet open, and every year-end review handed to Payroll (at least one). */
  canOpen: boolean;
};

const count = (v: unknown) => { const n = Number(v); return Number.isSafeInteger(n) && n >= 0 ? n : 0; };
const day = (v: string | null | undefined) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;

export function rewardOffcycleSectionFrom(raw: RewardOffcycleSectionRaw | null | undefined, settings: Pick<RewardCycleSettings, 'offcycleBlockedFrom' | 'offcycleBlockedTo' | 'offcycleEcGrade'>): RewardOffcycleSection | null {
  if (!raw?.cycleId) return null;
  const total = count(raw.readiness?.total), posted = Math.min(total, count(raw.readiness?.posted));
  const balances = (raw.balances ?? []).map(b => ({ companyId: b.companyId, company: b.company, startCents: count(b.frozenCents) }));
  const opened = raw.opened ? { openedAt: String(raw.opened.openedAt), revision: count(raw.opened.revision), midyearFrom: day(raw.opened.midyearFrom), midyearTo: day(raw.opened.midyearTo) } : null;
  const canEdit = !!raw.canEdit && !raw.earlier;
  return {
    cycleId: raw.cycleId, year: Number(raw.year), budgetYear: offcycleBudgetYear(Number(raw.year), raw.annualFrom),
    readiness: { total, posted, inProgress: total - posted }, opened,
    blocked: { from: settings.offcycleBlockedFrom, to: settings.offcycleBlockedTo }, ecGrade: settings.offcycleEcGrade,
    balances, totalCents: balances.reduce((sum, b) => sum + b.startCents, 0),
    earlier: !!raw.earlier, canEdit, canOpen: canEdit && !opened && total > 0 && posted === total,
  };
}
