/**
 * MY SOCSO and EIS — what "Auto" means for one employee-month (board f9b437f4, amending items 156 and a7271737;
 * docs/adr/2026-12-15-socso-category-by-perkeso-entry-age.md, revision 3 amendment).
 *
 * TWO RULES, ONE LEAF, so the payroll kernel, the multicycle worksheet, reprocessing and the SOCSO & EIS card cannot
 * drift:
 *
 * 1. RESIDENCY FOR SOCSO AND EIS (`socsoEisResidencyMY`). By the reporter's ruling (revision 3), SOCSO and EIS decide
 *    Malaysian or Non-Malaysian from the person's NATIONALITY only. EPF citizenship is EPF's own fact and is not read
 *    here. A non-Malaysian Nationality with the "Malaysian Permanent Resident" tick
 *    (`employee_statutory_my.socso_eis_permanent_resident`) is calculated as a Malaysian: PERKESO covers permanent
 *    residents for EIS. A blank Nationality is calculated as a Malaysian, which is what those employees got before.
 *    The tick is read only when the Nationality is filled in and is not Malaysian.
 *
 * 2. THE SOCSO CATEGORY (`autoSocsoCategoryMY`). PERKESO has two categories. The First Category covers Employment
 *    Injury AND Invalidity (employer and employee both contribute); the Second Category covers Employment Injury only
 *    (employer only). Which one applies is a rule about the worker, not about the wage, so it is decided here and the
 *    money still comes only from PERKESO's own contribution tables (`MY_SOCSO_CATEGORY1` / `MY_SOCSO_CATEGORY2` in
 *    statutory-tables.ts, read by `socso()` in payroll.ts).
 *     - MALAYSIANS AND PERMANENT RESIDENTS: unchanged, byte for byte. First Category, Second from age 60 (age at the
 *       period end, as the kernel computes it).
 *     - FOREIGN WORKERS: PERKESO places a foreign worker who first entered the scheme before age 55 in the First
 *       Category; one who first entered at 55 or older, or who is 60 or older today, is in the Second Category. The
 *       age that decides is the age ON THE ENTRY DATE, never today's age. The entry date is the one HR recorded ("Date
 *       first registered with PERKESO"); when it is blank, the employment's Group Join Date (`employment.hired_on`,
 *       the first day anywhere in the group) is used as the best estimate, and the basis says so, so a payroll check
 *       can list everyone whose category rests on an estimate. It is the run row's OWN fact, never a minimum across
 *       the person's employments: that would be read under the operator's company scope, and the same run could then
 *       produce different SOCSO for a company-scoped operator and a group administrator.
 *       With no date of birth (or no date at all) the entry age cannot be stated: the Second Category is kept, which
 *       is what Auto did for every foreign worker before revision 2, and the basis records that too.
 *
 * 3. EIS ON AUTO (`eisAutoEligibleMY`). EIS (Act 800) covers Malaysians and permanent residents under 60: never a
 *    foreign worker, never from 60. "No contribution" and a record marked not eligible stay off.
 *
 * PURE AND DB-FREE (a leaf, client-safe: the card's "Auto: ..." line reads it through the client pack). No money is
 * computed here. The residency and basis it returns are recorded in the statutory trace for the payroll checks and
 * the explanation; no arithmetic reads them.
 */
import { fullYearsBetween } from '../../lib/hr-date';
import { isMalaysianNationality } from './ic-dob';

/** First entered PERKESO at this age or older ⇒ Second Category for a foreign worker. */
export const SOCSO_NON_CITIZEN_ENTRY_AGE_LIMIT = 55;
/** At this age or older ⇒ Second Category for everyone on Auto. */
export const SOCSO_FIRST_CATEGORY_AGE_LIMIT = 60;

/** Where a foreign worker's PERKESO entry date came from. */
export type SocsoEntrySource = 'recorded' | 'estimated_from_hire' | 'unknown';

/** Recorded in the statutory trace beside the SOCSO category, for a foreign worker on Auto only. The rule name is kept
 *  from revision 2 so every trace written since reads unchanged; "non-citizen" there means "foreign for SOCSO". */
export type SocsoCategoryBasisV1 = {
  rule: 'non_citizen_entry_age';
  entrySource: SocsoEntrySource;
  /** The entry date used (recorded or estimated); null when there was none. */
  entryDate: string | null;
  /** Whole years from the date of birth to the entry date; null when either is missing. */
  entryAge: number | null;
};

/** Who SOCSO and EIS treat as Malaysian (revision 3). */
export type SocsoEisResidency = 'malaysian' | 'permanent_resident' | 'foreign';
/** Why: the Nationality itself, a blank Nationality (calculated as Malaysian), or the Permanent Resident tick. */
export type SocsoEisResidencyBasis = 'nationality' | 'nationality_blank' | 'pr_tick';
/** Recorded once in the statutory trace (`socsoEisResidency`) and shown on the SOCSO & EIS card. */
export type SocsoEisResidencyV1 = { residency: SocsoEisResidency; basis: SocsoEisResidencyBasis };

export type SocsoEisResidencyInput = {
  /** `person.nationality` (Profile › Personal details), as stored: a catalogue value such as "Singaporean". */
  nationality: string | null | undefined;
  /** "Malaysian Permanent Resident" (`employee_statutory_my.socso_eis_permanent_resident`). */
  permanentResident: boolean | null | undefined;
};

/** Revision 3 — SOCSO and EIS residency from the Nationality only (never EPF citizenship). */
export function socsoEisResidencyMY(p: SocsoEisResidencyInput): SocsoEisResidencyV1 {
  const nationality = (p.nationality ?? '').trim();
  if (!nationality) return { residency: 'malaysian', basis: 'nationality_blank' };
  if (isMalaysianNationality(nationality)) return { residency: 'malaysian', basis: 'nationality' };
  if (p.permanentResident === true) return { residency: 'permanent_resident', basis: 'pr_tick' };
  return { residency: 'foreign', basis: 'nationality' };
}

/** Is the Permanent Resident tick offered for this Nationality? Only when it is filled in and is not Malaysian. */
export function socsoEisPermanentResidentApplicableMY(nationality: string | null | undefined): boolean {
  const n = (nationality ?? '').trim();
  return n !== '' && !isMalaysianNationality(n);
}

/** EIS stops at this age, for everyone. */
export const EIS_AGE_LIMIT = 60;
/** Why EIS on Auto does not apply, in the order the kernel has always named it; null when it applies. The reason codes
 *  are the statutory trace's own (`EisNotApplicableReason`): 'non_citizen' there means "foreign for SOCSO and EIS". */
export type EisAutoReason = 'not_eligible' | 'age_60_plus' | 'non_citizen';
export function eisAutoReasonMY(residency: SocsoEisResidency, age: number | null | undefined, eisEligible: boolean | null | undefined): EisAutoReason | null {
  if (!(eisEligible ?? true)) return 'not_eligible';
  if (age != null && age >= EIS_AGE_LIMIT) return 'age_60_plus';
  if (residency === 'foreign') return 'non_citizen';
  return null;
}
/** EIS on Auto: on unless the record says not eligible, the worker is 60 or older, or SOCSO/EIS residency is foreign. */
export function eisAutoEligibleMY(residency: SocsoEisResidency, age: number | null | undefined, eisEligible: boolean | null | undefined): boolean {
  return eisAutoReasonMY(residency, age, eisEligible) === null;
}

export type AutoSocsoCategoryInput = {
  /** SOCSO and EIS residency (`socsoEisResidencyMY`); only 'foreign' is judged by the PERKESO entry age. */
  residency: SocsoEisResidency;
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
  if (p.residency !== 'foreign') return { category: over60 ? 2 : 1, basis: null };
  const recorded = p.recordedEntryDate || null;
  const estimated = recorded ? null : p.groupJoinDate || null;
  const entryDate = recorded ?? estimated;
  const entrySource: SocsoEntrySource = recorded ? 'recorded' : estimated ? 'estimated_from_hire' : 'unknown';
  const entryAge = p.dateOfBirth && entryDate ? fullYearsBetween(p.dateOfBirth, entryDate) : null;
  const first = entryAge != null && entryAge < SOCSO_NON_CITIZEN_ENTRY_AGE_LIMIT && p.age != null && !over60;
  return { category: first ? 1 : 2, basis: { rule: 'non_citizen_entry_age', entrySource, entryDate, entryAge } };
}

/** Everything the SOCSO & EIS card's "Auto: ..." lines say, from the same three rules the payroll applies. */
export type SocsoEisAutoExplanation = {
  residency: SocsoEisResidencyV1;
  socso: AutoSocsoCategory;
  eisReason: EisAutoReason | null;
};
export function socsoEisAutoExplainMY(p: SocsoEisResidencyInput & Omit<AutoSocsoCategoryInput, 'residency'> & { eisEligible?: boolean | null }): SocsoEisAutoExplanation {
  const residency = socsoEisResidencyMY(p);
  return {
    residency,
    socso: autoSocsoCategoryMY({ residency: residency.residency, age: p.age, dateOfBirth: p.dateOfBirth, recordedEntryDate: p.recordedEntryDate, groupJoinDate: p.groupJoinDate }),
    eisReason: eisAutoReasonMY(residency.residency, p.age, p.eisEligible),
  };
}
