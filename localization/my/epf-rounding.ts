/**
 * Board e742b5d2 — the EPF Contribution Rounding Method, as a dependency-free leaf shared by the calculator
 * (localization/my/payroll.ts), the company setting's owner (localization/my/company-statutory.ts) and the
 * Payroll Settings screen. One company-level choice, stored in company_statutory_my.epf_rate_rounding
 * (migration 7690), for EPF shares that come from an ENTERED percentage (Manual, Top-up, Semi-Auto):
 *  - 'table'        Round by Table: the wage goes up to its RM20 / RM100 (RM1 above RM20,000) step, the rate is
 *                   applied, and the contribution goes up to the next RM1. The default for every company.
 *  - 'next_ringgit' Round to Next Ringgit: the rate is applied to the actual wage and the contribution goes up
 *                   to the next RM1.
 * Auto (statutory) never reads it. ADR-0158 addendum (2026-11-30).
 */
export type EpfRateRounding = 'table' | 'next_ringgit';

export const EPF_RATE_ROUNDINGS: readonly EpfRateRounding[] = ['table', 'next_ringgit'];

/** The stored value as payroll reads it: NULL (never set), a missing row or anything else is Round by Table. */
export function effectiveEpfRateRounding(value: string | null | undefined): EpfRateRounding {
  return value === 'next_ringgit' ? 'next_ringgit' : 'table';
}

/** A posted form value, or null when it is not one of the two methods. */
export function parseEpfRateRounding(value: unknown): EpfRateRounding | null {
  return value === 'table' || value === 'next_ringgit' ? value : null;
}
