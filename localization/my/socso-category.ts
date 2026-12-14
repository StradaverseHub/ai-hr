/**
 * MY SOCSO — which contribution category "Auto" means for one employee-month (board f9b437f4, amending items 156 and
 * a7271737; docs/adr/2026-12-15-socso-category-by-perkeso-entry-age.md).
 *
 * PERKESO has two categories. The First Category covers Employment Injury AND Invalidity (employer and employee both
 * contribute); the Second Category covers Employment Injury only (employer only). Which one applies is a rule about the
 * worker, not about the wage, so it is decided here and the money still comes only from PERKESO's own contribution
 * tables (`MY_SOCSO_CATEGORY1` / `MY_SOCSO_CATEGORY2` in statutory-tables.ts, read by `socso()` in payroll.ts).
 *
 *  - CITIZENS AND PERMANENT RESIDENTS: unchanged, byte for byte. First Category, Second from age 60 (age at the period
 *    end, as the kernel computes it).
 *  - NON-CITIZENS: PERKESO places a foreign worker who first entered the scheme before age 55 in the First Category;
 *    one who first entered at 55 or older, or who is 60 or older today, is in the Second Category. The age that
 *    decides is the age ON THE ENTRY DATE, never today's age. The entry date is the one HR recorded ("Date first
 *    registered with PERKESO"); when it is blank, the employment's Group Join Date (`employment.hired_on`, the
 *    first day anywhere in the group) is used as the best estimate, and the basis says so, so a payroll check can
 *    list everyone whose category rests on an estimate. It is the run row's OWN fact, never a minimum across the
 *    person's employments: that would be read under the operator's company scope, and the same run could then
 *    produce different SOCSO for a company-scoped operator and a group administrator.
 *    With no date of birth (or no date at all) the entry age cannot be stated: the Second Category is kept, which is
 *    what Auto did for every non-citizen before this change, and the basis records that too.
 *
 * PURE AND DB-FREE (a leaf). The basis it returns is recorded in the statutory trace for the payroll check and the
 * explanation; no arithmetic reads it.
 */
import { fullYearsBetween } from '../../lib/hr-date';

/** First entered PERKESO at this age or older ⇒ Second Category for a non-citizen. */
export const SOCSO_NON_CITIZEN_ENTRY_AGE_LIMIT = 55;
/** At this age or older ⇒ Second Category for everyone on Auto. */
export const SOCSO_FIRST_CATEGORY_AGE_LIMIT = 60;

/** Where a non-citizen's PERKESO entry date came from. */
export type SocsoEntrySource = 'recorded' | 'estimated_from_hire' | 'unknown';

/** Recorded in the statutory trace beside the SOCSO category, for a non-citizen on Auto only. */
export type SocsoCategoryBasisV1 = {
  rule: 'non_citizen_entry_age';
  entrySource: SocsoEntrySource;
  /** The entry date used (recorded or estimated); null when there was none. */
  entryDate: string | null;
  /** Whole years from the date of birth to the entry date; null when either is missing. */
  entryAge: number | null;
};

export type AutoSocsoCategoryInput = {
  /** EPF citizenship status on the statutory record ('citizen' | 'pr' | 'non_citizen'); null reads as citizen. */
  citizenship: string | null | undefined;
  /** Age at the period end, as the kernel computes it; null when the date of birth is not captured. */
  age: number | null;
  dateOfBirth: string | null | undefined;
  /** "Date first registered with PERKESO", when HR recorded it. */
  recordedEntryDate: string | null | undefined;
  /** The employment's Group Join Date (`employment.hired_on`): the estimate for a blank entry date. */
  groupJoinDate: string | null | undefined;
};

export type AutoSocsoCategory = { category: 1 | 2; basis: SocsoCategoryBasisV1 | null };

export function autoSocsoCategoryMY(p: AutoSocsoCategoryInput): AutoSocsoCategory {
  const over60 = p.age != null && p.age >= SOCSO_FIRST_CATEGORY_AGE_LIMIT;
  if ((p.citizenship ?? 'citizen') !== 'non_citizen') return { category: over60 ? 2 : 1, basis: null };
  const recorded = p.recordedEntryDate || null;
  const estimated = recorded ? null : p.groupJoinDate || null;
  const entryDate = recorded ?? estimated;
  const entrySource: SocsoEntrySource = recorded ? 'recorded' : estimated ? 'estimated_from_hire' : 'unknown';
  const entryAge = p.dateOfBirth && entryDate ? fullYearsBetween(p.dateOfBirth, entryDate) : null;
  const first = entryAge != null && entryAge < SOCSO_NON_CITIZEN_ENTRY_AGE_LIMIT && p.age != null && !over60;
  return { category: first ? 1 : 2, basis: { rule: 'non_citizen_entry_age', entrySource, entryDate, entryAge } };
}
