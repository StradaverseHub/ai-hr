import type { StatutoryRuleset, StatutoryTaxYear } from '@/localization/country-pack';

/**
 * 07fa93d7 — which tax year the PCB settings show, and on which date they read it. Pure: the page passes today's date
 * (the HR date owner's) and the pack's own list of years, so a later year needs no change here.
 */
export type PcbYearChoice = {
  year: StatutoryTaxYear;
  /** The tax year before it, or null for the oldest set: the comparison column. */
  previous: StatutoryTaxYear | null;
  /** The tax year after it, or null for the newest set. */
  next: StatutoryTaxYear | null;
  /** The date the figures are read on, and the first effective date the editor offers. Always inside the year: today,
   *  or the year's nearest day when today is outside it. */
  asOf: string;
  /** The first and last day of the year: when the saved figures differ between them, the year has several versions. */
  firstDay: string;
  lastDay: string;
};

export function pcbYearChoice(years: readonly StatutoryTaxYear[], requested: string | undefined, today: string): PcbYearChoice {
  const current = years.reduce((found, y, i) => (y.effectiveFrom != null && y.effectiveFrom <= today ? i : found), 0);
  const asked = years.findIndex((y) => String(y.taxYear) === requested);
  const at = asked >= 0 ? asked : current;
  const year = years[at];
  const asOf = year.effectiveFrom != null && today < year.effectiveFrom ? year.effectiveFrom
    : year.until != null && today > year.until ? year.until : today;
  return { year, previous: years[at - 1] ?? null, next: years[at + 1] ?? null, asOf, firstDay: `${year.taxYear}-01-01`, lastDay: `${year.taxYear}-12-31` };
}

type Pcb = StatutoryRuleset['pcb'];
type Band = Pcb['bands'][number];

const top = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? Infinity : n);
/** The row a chargeable income just above `from` falls in. */
const bandAbove = (bands: readonly Band[], from: number) => bands.find((b) => top(b.upTo) > from);

/** Each row of a tax table against the year before: `differs` when no row there is the same, `rateChanged` when income in
 *  this row was taxed at another rate. Nothing differs when there is no earlier year. */
export function comparePcbBands(bands: readonly Band[], before: readonly Band[] | null): { differs: boolean; rateChanged: boolean }[] {
  return bands.map((b) => {
    if (!before) return { differs: false, rateChanged: false };
    const same = before.some((o) => top(o.upTo) === top(b.upTo) && o.M === b.M && o.R === b.R && o.bCat13 === b.bCat13 && o.bCat2 === b.bCat2);
    return { differs: !same, rateChanged: bandAbove(before, b.M)?.R !== b.R };
  });
}
