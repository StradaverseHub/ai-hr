import { isCalendarDate } from './calendar-date';
/**
 * The Create New Employee wizard's shape and its completeness rules — item 6d671f44.
 *
 * Client-safe (no DB imports), because the SAME rules decide three things and they must not drift:
 *   - which tabs report something outstanding and which are clear, in the browser;
 *   - whether the Activate button is enabled;
 *   - whether `completeEmployeeDraft` will actually accept the draft, on the server.
 * The server re-runs BOTH rules authoritatively — this module is shared, not trusted.
 *
 * ITEM 06f0cb8f SPLIT THE ONE RULE IN TWO, and the split is the whole shape of the new workflow:
 *   - `missingToCreate` — the FOUR things Create asks for (Company, Employee ID, Full Name, Email).
 *     Satisfying it produces a Draft with a HELD Employee ID and nothing else.
 *   - `missingForCreation` — everything an employment actually needs (Department, Employment Type,
 *     Join Date, initial salary…). It is now the ACTIVATE rule, checked when a Draft becomes a person.
 * They are two rules and not one because the reporter's request is precisely that the second one stops
 * blocking the first. Both still run on the server before anything is created, so nothing that used to
 * be checked has stopped being checked; only WHEN it is checked moved.
 *
 * WHAT IS REQUIRED, AND WHERE IT DIFFERS FROM THE TICKET. The reporter listed Identity No and Position
 * among the mandatory fields. Neither is required here, deliberately:
 *   - IDENTITY NO is optional-but-validated. Item e3ce0d4d made `icNumber` nullable precisely so a
 *     non-Malaysian passport holder can be employed; making it mandatory again would re-close that door.
 *     A value that IS supplied must be a valid IC for the company's country pack, checked on the server.
 *   - POSITION is optional because it is optional in `hireEmployee` and in the bulk importer. Making the
 *     wizard stricter than the other two ways of creating an employee is how the three drift apart —
 *     the plan's own warning about import and hand-entry needing the same completion rules.
 * Everything else on their list (Employee Name, Company, Department, Join Date, Employment Type) is
 * required, plus the one the existing hire form already requires: work email.
 *   - THE INITIAL BASIC SALARY WAS ON THIS LIST UNTIL r374 (item 7dbaf677) and no longer is. It may be
 *     blank or zero — a Director paid quarterly fees has no monthly basic — and what is required in its
 *     place is REMARKS, saying why. A non-finite or negative amount is still refused. See the payroll
 *     branch of `missingByTab` for the whole rule.
 *
 * ITEM bd271009 CHANGED TWO THINGS HERE. Company became the FIRST question (it decides the Employee ID
 * rule) and the Employee ID became conditionally required — see `MissingOptions`. 06f0cb8f then moved
 * both onto the Create screen, which is where `missingToCreate` now judges them.
 */
import { resolveEmployeeIdMode, type EmployeeIdRule } from './employee-id-mode';
import { copyPermanentToCorrespondence } from './address-blocks';
import { addEmploymentPeriod, EMPLOYMENT_PERIOD_UNITS } from './employment-period';
import { bankTransferLacksBank, isPaymentMethod } from './payment-methods';
import { customHolderGaps, type CustomHolder } from './custom-holder';

export type EmployeeDraftProfile = {
  fullName?: string;
  /** The Employee ID. On the Create screen it is the value HR types in Manual Key In mode (item
   *  bd271009 makes it required there, blank meaning "issue the running number"). AFTER Create it is a
   *  MIRROR of the reserved code held on the row (item 06f0cb8f) — the column
   *  `employee_draft.reserved_employee_code` is the authority, and the continue form shows this copy
   *  read-only, so a draft cannot carry an ID different from the one being held for it. */
  employeeCode?: string;
  /** The Auto / Manual radio PICK (item bd271009), remembered so a resumed draft reopens on it. It is
   *  advisory: `resolveEmployeeIdMode` re-decides against the LIVE setup every time, so a pick that the
   *  company's rule no longer permits is overruled rather than obeyed. */
  employeeIdMode?: string;
  primaryEmail?: string;
  phone?: string;
  gender?: string;
  dateOfBirth?: string;
  maritalStatus?: string;
  /** 35b7af0a group 8 — the nationality the whole identity fork turns on. Optional, like every other
   *  profile field here: the Personnel screen does not require one either, and making the wizard stricter
   *  than `hireEmployee` and the bulk importer is how the three creation paths drift apart (see the note
   *  above about Identity No and Position). ABSENT ON EVERY DRAFT SAVED BEFORE THIS CHANGE, which is why
   *  it is optional in the type as well as in the rules — an old draft must still open and still create. */
  nationality?: string;
  icNumber?: string;
  /**
   * ITEM a72610af — THE PROFILE FIELDS THE ACTIVATED RECORD HAS AND THE DRAFT DID NOT, all OPTIONAL.
   *
   * OPTIONAL IS NOT AN OVERSIGHT, IT IS THE DECISION 06f0cb8f MADE. That item split creation from
   * completion precisely so details stop blocking creation, and the note on `missingByTab` below says the
   * profile tab carries no required field ON PURPOSE. Adding fields is fine; making one required would
   * reverse that decision, so not one of these is judged by anything except a FORMAT rule.
   *
   * They land through `updatePerson` — the same writer the Personnel Profile tab saves through, and the
   * same one the bulk importer already uses for its address block (core/import.ts) — so a value typed on
   * a draft is written by the code that owns the column rather than by a second inline update.
   *
   * `salutation`, `religion` and `race` are CATALOG-BACKED (`profile_option`), so the wizard offers the
   * tenant's ACTIVE options exactly as it already does for nationality: a value HR can pick here is by
   * construction one `assertProfileValueAllowed` will accept at Activate.
   */
  salutation?: string;
  firstName?: string;
  lastName?: string;
  preferredName?: string;
  religion?: string;
  race?: string;
  /** bf953339 — `phone` above IS the Mobile Phone Number; this is the separate Home Phone Number. */
  homePhone?: string;
  /** The employee's own address, distinct from `primaryEmail` (the work / login address). */
  personalEmail?: string;
  /**
   * ITEM da7463b4 — THE TWO ADDRESS BLOCKS THE ACTIVATED RECORD HAS AND THE DRAFT DID NOT.
   *
   * NO MIGRATION AND NO NEW COLUMN: every one of these is a `person` column that has existed since item
   * 3a25f5ee (permanent/correspondence, migration 0213) and bf953339 (the correspondence phone pair,
   * migration 0304). The draft simply never carried them, so an address typed on the Create New Employee
   * screen had nowhere to go — which is the reporter's complaint, not a feature request.
   *
   * They land through `updatePerson`, the SAME writer `setContactAddressAction` uses on the record and
   * `commitEmployeeImport` uses for its address block. There is no second update and no second idea of
   * which columns these are.
   *
   * OPTIONAL, like every other profile field here, and judged by nothing: `missingByTab` returns no
   * required field on the profile tab ON PURPOSE (item 06f0cb8f split creation from completion so that
   * details stop blocking creation). `permanentState` / `permanentCountry` / `correspondenceState` /
   * `correspondenceCountry` are CATALOG-BACKED, so the wizard offers the tenant's ACTIVE options exactly
   * as it does for nationality and a value HR can pick is one `updatePerson`'s catalog check accepts.
   */
  permanentAddressLine1?: string;
  permanentAddressLine2?: string;
  permanentAddressLine3?: string;
  permanentPostcode?: string;
  permanentCity?: string;
  permanentState?: string;
  permanentCountry?: string;
  correspondenceAddressLine1?: string;
  correspondenceAddressLine2?: string;
  correspondenceAddressLine3?: string;
  correspondencePostcode?: string;
  correspondenceCity?: string;
  correspondenceState?: string;
  correspondenceCountry?: string;
  /** bf953339 — the Correspondence block's OWN mobile/home pair, independent of `phone` / `homePhone`
   *  above so the correspondence contact may differ from the person's own. */
  correspondenceMobilePhone?: string;
  correspondenceHomePhone?: string;
  /**
   * ITEM da7463b4 — "SAME AS PERMANENT ADDRESS", AND IT IS A STORED RULE, NOT A PRESSED BUTTON.
   *
   * 'yes' means the correspondence block is a DERIVED VIEW of the permanent one: correcting the permanent
   * address later moves the correspondence address with it, on the screen AND at Activate
   * (`copyPermanentToCorrespondence`, lib/address-blocks.ts, applied by `completeEmployeeDraft`). Absent
   * or anything else means the two are independent.
   *
   * IT HAS NO COLUMN AND MUST NOT GET ONE. A draft is one jsonb blob, so storing the tick here costs no
   * migration; on the ACTIVATED record the same tick is transient browser state precisely because there
   * is no `person` column for it, and inventing one is out of scope for a drift complaint. That is a real
   * divergence between the two screens and it is recorded in this round's entry rather than smoothed over.
   *
   * A STRING, 'yes' | absent, like the statutory switches — `hasAnyStatutory`-style trimming elsewhere in
   * this blob throws on a boolean, and every other value here is a string.
   */
  sameAsPermanent?: string;
  /**
   * ITEM a72610af — THE PASSPORT BLOCK, landing through the company pack's `setPassport`.
   *
   * ALL SIX ARE OPTIONAL, AND THE ONE RULE THEY CARRY IS ALL-OR-NOTHING, judged by `missingByTab` below
   * rather than by the writer. That is not a style preference: `setPassportProfileMY` throws
   * `PassportRequiredError` on a partial passport, and it can only run AFTER `hireEmployee` has committed
   * — so a half-typed passport discovered there fails an activation that has already created an employee.
   * Judged on the tab instead, where the cost of a refusal is nothing, exactly as the family list is.
   *
   * THE NON-MALAYSIAN "MANDATORY TRIO" RULE IS NOT IMPORTED HERE, deliberately. That writer makes the trio
   * mandatory for a non-Malaysian whenever it is CALLED; `completeEmployeeDraft` calls it only when the
   * draft carries at least one passport value, so a draft that names no passport at all still activates.
   * Doing otherwise would make the wizard stricter than `hireEmployee` and the bulk importer, which the
   * header of this file names as exactly how the three creation paths drift apart.
   */
  passportNumber?: string;
  passportIssueDate?: string;
  passportExpiryDate?: string;
  passportIssuingCountry?: string;
  /** e4b541c6 — the CP39's `Kod Negara`, ISO alpha-2. CHOSEN, never derived from the line above, which
   *  holds a nationality demonym: "Malaysian" is not "MY". */
  passportIssuingCountryCode?: string;
  passportRemark?: string;
};

export type EmployeeDraftEmployment = {
  companyId?: string;
  departmentId?: string;
  positionId?: string;
  costCenterId?: string;
  gradeId?: string;
  reportingManagerEmploymentId?: string;
  employmentType?: string;
  hiredOn?: string;
  provisionalEndOn?: string;
  /**
   * ITEM a72610af — THE PROBATION, CONFIRMATION AND NOTICE FIELDS THE EMPLOYMENT TAB HAS, all OPTIONAL.
   *
   * THEY DO NOT LAND THROUGH `hireEmployee`, and that is the whole reason they were not here already:
   * `HireParams` (core/org.ts) accepts none of them. The columns live on `employment` and their writer is
   * `setEmploymentInfo`. The bulk importer has done hire-then-`setEmploymentInfo` since item 2983802f
   * (core/import.ts) and already carries probation and notice, so both the precedent and the writer exist
   * — `completeEmployeeDraft` composes the same two calls rather than inventing a third path.
   *
   * STRINGS, like every other value in this blob, because they are the raw values of a number input and a
   * unit `<select>`; `setEmploymentInfo` parses and validates both. The 955c7de4 value+unit shape is the
   * one the Personnel screen uses — a period is "3 months" or "2 weeks", never a bare month count.
   *
   * `extendedProbationValue`/`Unit` ARE THE PERIOD, NOT THE EXTENDED CONFIRMATION DATE. That date is
   * MOVEMENT-ONLY (d27961e3: only `createMovementEvent`'s probationExtension may write it, and an
   * untagged save posting it is silently ignored), so it is not here and must not be added.
   */
  probationValue?: string;
  probationUnit?: string;
  extendedProbationValue?: string;
  extendedProbationUnit?: string;
  confirmationDate?: string;
  noticeBeforeConfirmationValue?: string;
  noticeBeforeConfirmationUnit?: string;
  noticeAfterConfirmationValue?: string;
  noticeAfterConfirmationUnit?: string;
  /**
   * Board 2c1b2fba — THE EIGHT ORGANISATION LABELS the record's Organisation card carries (Division,
   * Branch, Region, Line, Section, Team, Base, Category). Catalog-backed (`profile_option`), offered from
   * the SAME catalogs the record reads, and judged at Activate by `assertEmploymentInformationLabelsTx`.
   * They land as STARTING values on the employment row `hireEmployee` writes, so the `employment.hired`
   * event's employmentInformation carries them — never a later information-change event.
   */
  orgDivision?: string;
  orgBranch?: string;
  orgRegion?: string;
  orgLine?: string;
  orgSection?: string;
  orgTeam?: string;
  orgBase?: string;
  employmentCategory?: string;
};

/** Board 2c1b2fba — the organisation label keys, in the record's display order. */
export const DRAFT_ORG_LABEL_FIELDS = ['orgDivision', 'orgBranch', 'orgRegion', 'orgLine', 'orgSection', 'orgTeam', 'orgBase', 'employmentCategory'] as const;
export type DraftOrgLabelField = (typeof DRAFT_ORG_LABEL_FIELDS)[number];

/** The period units `setEmploymentInfo` accepts (core/org.ts `EMPLOYMENT_PERIOD_UNITS`), restated here
 *  so the client-side rule below and the shared field group can both read them without importing a
 *  server module. `test/draft-activation-field-survival.test.ts` pins the two lists equal. */
export const DRAFT_PERIOD_UNITS = EMPLOYMENT_PERIOD_UNITS;

export type EmployeeDraftStatutory = {
  bankName?: string;
  bankAccountNo?: string;
  epfNumber?: string;
  socsoNumber?: string;
  taxNumber?: string;
  taxCategory?: string;
  numChildren?: string;
  /** 35b7af0a group 7 — the SOCSO / EIS contribution categories item a7271737 made the single
   *  per-scheme control on the Personnel screen. 'auto' keeps the PERKESO derivation, 'none' is the
   *  scheme off, and SOCSO additionally offers 'first' / 'second'. */
  socsoCategory?: string;
  eisCategory?: string;
  /** Board f9b437f4 — "Date first registered with PERKESO", YYYY-MM-DD or blank. Decides a foreign worker's Auto SOCSO
   *  category; blank (or absent, a draft saved before this field) lands as no date, and the payroll estimates it. */
  perkesoFirstRegisteredOn?: string;
  /** Board f9b437f4 revision 3 — "Malaysian Permanent Resident", 'yes' | 'no' or blank. With a non-Malaysian Nationality,
   *  SOCSO and EIS on Auto are calculated as for a Malaysian. Blank or absent (a draft saved before this field) is No. */
  socsoEisPermanentResident?: string;
  /** LEGACY, kept so a draft saved before group 7 still opens and still creates the same employee.
   *  The wizard no longer writes it; completeEmployeeDraft maps 'no' forward to eisCategory 'none'. */
  eisEligible?: string;
  /** LEGACY (r393, 685d2380 step 3b): the old Yes/No "Tax resident". The screen no longer writes it;
   *  `taxResidency` above replaces it and `draftTaxResidency` maps it forward when that key is absent. */
  isResident?: string;
  epfCitizenship?: string;
  /**
   * ITEM a72610af — THE EPF CATEGORY (`people.detail.epfMode`), the seven-name election ADR-0046 and
   * ADR-0087 define: 'auto' | 'manual_percentage' | 'semi_auto' | 'manual_employee_amount' |
   * 'manual_employer_amount' | 'manual_both_amount' | 'none'.
   *
   * THE VALUE STORED HERE IS THE UI CATEGORY, not the lawful KWSP enum. `lib/epf-mode-map.ts`
   * `mapEpfUiMode` maps the names down to the lawful enum values AT THE SERVER BOUNDARY, and
   * `completeEmployeeDraft` calls the SAME mapper the Personnel action calls, WITH THE SAME RAW STRINGS
   * (below) — the client never decides the persisted enum or the figures.
   *
   * ⚠️ THE NARROWING THIS FIELD USED TO CARRY IS REVERSED (r393, item 685d2380 step 3b) — retired rather
   * than deleted, so the reversal is auditable. Two paragraphs here said:
   *
   *     "Manual (Employee by Amount), Manual (Employer by Amount) and Manual (Employee and Employer by
   *      Amount) are NOT offered on a draft … `completeEmployeeDraft` therefore maps any stray manual value
   *      to 'auto' explicitly (`epfUiModeNeedsAmount`)."
   *     "THE TWO ELECTED RATES ARE DELIBERATELY NOT HERE … Judging it here instead would need the floors
   *      on the client, and they are derived from the MY pack's statutory tables — a server module this
   *      file may not import."
   *
   * Both were true of the code they described: the only judge of an election was `resolveEpfElection`,
   * private to a db-backed module, and it ran inside a writer that only runs after `hireEmployee`. That
   * judge now lives in a db-free leaf of the MY pack (localization/my/epf-election.ts) and is asked TWICE
   * before anything is created — by the client pack's `epfElectionGap` on this tab's still-needed list
   * (`missingByTab`, when the screen passes the pack's rules), and by the server pack's
   * `validateEpfElection` inside `completeEmployeeDraft` before `hireEmployee`. So the rates and amounts
   * are collected here, and a manual category is carried as chosen; the 'auto' downgrade is gone.
   */
  epfMode?: string;
  /**
   * r393 (item 685d2380 step 3b) — THE EPF RATE AND AMOUNT BOXES, the Active EPF card's own five, as the
   * RAW BOX STRINGS. Rates are PERCENT as typed ('13', not '0.13') and amounts are RINGGIT, exactly what
   * the Active form posts, because they go through the SAME `mapEpfUiMode` (percent ÷ 100, ringgit
   * unscaled). ⚠️ NEVER `Number()` THEM: `Number('')` is 0, and a blank rate box means "this side stays
   * statutory" (null), never 0% (which the floor refuses); a blank amount is null, never RM0.00.
   * `mapEpfUiMode` keeps only the boxes the category uses and nulls the rest, so a figure left in a box
   * the category no longer shows is neither judged nor stored.
   *
   * b6dbadc5 — under 'voluntary_percentage' (Top-up) the two rate boxes are the TOP-UP added to the normal
   * EPF rate ('1' = one percentage point on top), persisted as 'topup_percentage'. A draft saved before
   * b6dbadc5 holds full rates there; scripts/convert-epf-topup-percentage.ts lists such drafts for HR to
   * re-enter rather than guessing the employee's normal rate.
   */
  epfEmployeeRate?: string;
  epfEmployerRate?: string;
  epfEmployeeAmount?: string;
  epfEmployerAmount?: string;
  epfManualReason?: string;
  /**
   * r393 (item 685d2380 step 3b) — "Subject to SKBBK", 'yes' | 'no' | absent. Absent and 'no' both land
   * as false, the column's default for a new employee, so a draft saved before this change is unchanged.
   */
  subjectToSkbbk?: string;
  /**
   * r393 (item 685d2380 step 3b) — "Employer bears tax contribution", 'yes' | 'no' | absent. Lands through
   * `pack.statutory.setTax` (the Income Tax (PCB) card's writer); absent ⇒ false, the column default.
   */
  employerBearsTax?: string;
  /**
   * r393 (item 685d2380 step 3b) — THE INCOME TAX RESIDENCY, the Active card's full list: 'resident' |
   * 'non_resident' | 'rep' | 'knowledge_worker' | 'c_suite', or blank = not chosen (lands as Resident, as
   * an untouched draft always has). It SUPERSEDES the legacy `isResident` below, which is kept so a draft
   * saved before this change still activates as it would have: `draftTaxResidency` maps it forward
   * (yes → resident, no → non_resident) ONLY when this key is absent — an explicit choice always wins.
   */
  taxResidency?: string;
  /**
   * ITEM a72610af — THE FOUR "EMPLOYER BEARS" SWITCHES, 'yes' | 'no' | absent.
   *
   * STRINGS RATHER THAN BOOLEANS, unlike the family list's checkboxes, and for a concrete reason: every
   * other value in this section is a string, and `hasAnyStatutory` (core/employee-draft.ts) decides
   * whether a statutory row is created at all by trimming each value. A boolean in here would throw
   * there. 'no' and ABSENT both mean the same thing to the writer (`?? false`, the column default), so
   * the distinction costs nothing.
   *
   * What each one means is unchanged from the Personnel card: the contribution is still computed and
   * reported IN FULL; only the employee's share is funded from employer cost instead of being deducted
   * from net pay. `employerBearsSkbbk` is the SKBBK (Lindung 24 Jam) leg that rides on the SOCSO bands.
   */
  employerBearsEpf?: string;
  employerBearsSocso?: string;
  employerBearsEis?: string;
  employerBearsSkbbk?: string;
  /**
   * ITEM a72610af — THE TWO DISABILITY RELIEFS AND THE CHILD RELIEF MODE (item d64d0df4's fields).
   *
   * These are the employee's CIRCUMSTANCE — tenant data. The relief AMOUNT each entitles them to is
   * statutory and lives in the country pack's ruleset, never on a draft and never on the row.
   *
   * They land through `pack.setTax`, NOT through `pack.statutory.set`, because those are two different
   * writers over the same table and the tax one owns these columns. `completeEmployeeDraft` therefore
   * runs the tax write AFTER the statutory write and passes the statutory values through it — the same
   * ordering rule `lib/personnel-tab-sections.ts` declares for the Personnel screen's consolidated save,
   * and for the same reason: `setTaxProfileMY` is a partial-but-total overwrite of the tax columns.
   */
  disabledIndividual?: string;
  disabledSpouse?: string;
  childReliefMode?: string;
  /**
   * ITEM a72610af — THE TRAINING LEVY SWITCH (HRD Corp / HRDF), 'yes' | 'no' | absent.
   *
   * A TRI-STATE, and the absent case is the meaningful one: it means "follow the company's HRDF
   * registration default", which is what every employee does today. Only an explicit yes/no is an
   * override. It lands through `pack.setOthersStatutory`, its own partial-save writer.
   */
  subjectToHrdf?: string;
  /**
   * r393 (item 685d2380 step 3a) — THE CUSTOM PAYMENT HOLDER, the Active profile's Bank Information
   * "Use a custom holder name" / "Use a custom holder identification" ticks and their two boxes.
   *
   * The ticks are STRINGS, 'yes' | 'no' | absent, for the reason the employer-bears switches above are
   * (every value in this section is a string; `hasAnyStatutory` trims each one). Only 'yes' is a tick.
   * A ticked box left blank is named by `missingByTab` and refused by `completeEmployeeDraft` before
   * `hireEmployee` — `customHolderGaps` (lib/custom-holder.ts), the SAME rule `pack.statutory.setBank`
   * refuses with. They land through that setter, AFTER `pack.statutory.set` (which does not write them);
   * a box whose tick is off is not carried, and the setter stores its column as null.
   */
  enableCustomHolderName?: string;
  customHolderName?: string;
  enableCustomHolderId?: string;
  customHolderId?: string;
  /**
   * Board 2c1b2fba — BANK PAYEE RESIDENCY, the Bank Information card's select: 'resident' | 'non_resident'
   * | blank (not recorded). Lands through `pack.statutory.setBank`, its only writer, after the statutory row
   * exists. Never inferred from tax residency or citizenship, exactly as on the record.
   */
  bankPayeeResidency?: string;
  /**
   * Board 2c1b2fba — THE DECLARED CHILD-RELIEF TABLE (the five LHDN categories × 100% / 50%), the grid the
   * record's Income Tax (PCB) card shows under "Auto (from table)". Stored as the raw box strings under
   * `childReliefTable_<category>_<share>` so every value in this section stays a string; written through
   * `pack.statutory.setTax` (`childReliefTable`) at Activate, and only while the mode is 'auto_table'.
   */
  [key: `childReliefTable_${string}`]: string | undefined;
};

/** Board 2c1b2fba — the declared child-relief grid's categories, in the record's row order. */
export const DRAFT_CHILD_RELIEF_CATEGORIES = ['under_18', 'study_preu', 'study_tertiary', 'disabled', 'disabled_study'] as const;
export type DraftChildReliefCategory = (typeof DRAFT_CHILD_RELIEF_CATEGORIES)[number];
export const draftChildReliefKey = (category: DraftChildReliefCategory, share: 'full' | 'half') =>
  `childReliefTable_${category}_${share}` as const;

/** The grid as `setTax` takes it ({category: {full, half}}), whole numbers ≥ 0; blank = 0. Returns null
 *  when a box holds something that is not a whole number of zero or more (named by `missingByTab`). */
export function draftChildReliefTable(s: EmployeeDraftStatutory | undefined): Record<DraftChildReliefCategory, { full: number; half: number }> | null {
  const out = {} as Record<DraftChildReliefCategory, { full: number; half: number }>;
  for (const category of DRAFT_CHILD_RELIEF_CATEGORIES) {
    const cell = { full: 0, half: 0 };
    for (const share of ['full', 'half'] as const) {
      const raw = (s?.[draftChildReliefKey(category, share)] ?? '').trim();
      if (raw === '') continue;
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > 99) return null;
      cell[share] = n;
    }
    out[category] = cell;
  }
  return out;
}

/**
 * r393 (685d2380 step 3a) — the draft's four holder strings as the setter's shape. A tick is 'yes' only
 * (case- and space-insensitive); a value is carried ONLY while its tick is on, so a box typed into and
 * then un-ticked is neither judged nor written.
 */
export function draftCustomHolder(s: EmployeeDraftStatutory | undefined): Required<CustomHolder> {
  const on = (v: string | undefined) => (v ?? '').trim().toLowerCase() === 'yes';
  const enableName = on(s?.enableCustomHolderName);
  const enableId = on(s?.enableCustomHolderId);
  return {
    enableCustomHolderName: enableName,
    customHolderName: enableName ? (s?.customHolderName ?? '').trim() || null : null,
    enableCustomHolderId: enableId,
    customHolderId: enableId ? (s?.customHolderId ?? '').trim() || null : null,
  };
}

/**
 * r393 (685d2380 step 3b) — the draft's EFFECTIVE income tax residency: the explicit `taxResidency`
 * when one is chosen, otherwise the legacy `isResident` mapped forward (true → 'resident', false →
 * 'non_resident', with exactly `completeEmployeeDraft`'s yes/no reading), otherwise undefined (not
 * chosen). ONE function for the screen's select and for Activate, so the two cannot disagree.
 */
export function draftTaxResidency(s: EmployeeDraftStatutory | undefined): string | undefined {
  const explicit = (s?.taxResidency ?? '').trim();
  if (explicit !== '') return explicit;
  const legacy = (s?.isResident ?? '').trim().toLowerCase();
  if (legacy === '') return undefined;
  return ['true', 'yes', 'y', '1'].includes(legacy) ? 'resident' : 'non_resident';
}

/** A raw draft box value, trimmed; blank ⇒ undefined. The SAME reading `completeEmployeeDraft` gives
 *  every string it hands a writer, so the tab and Activate judge identical values. */
export function draftBox(v: string | undefined): string | undefined {
  const t = (v ?? '').trim();
  return t === '' ? undefined : t;
}

/** The draft's EPF citizenship as the statutory row will store it, or undefined (⇒ the column default,
 *  'citizen'). Moved here from core/employee-draft.ts unchanged (r393, 685d2380 step 3b) so the tab's
 *  C-Suite check and Activate read the same value. */
export function draftEpfCitizenship(v: string | undefined): 'citizen' | 'pr' | 'non_citizen' | undefined {
  const s = (v ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'citizen' || s === 'pr' || s === 'non_citizen') return s;
  return undefined;
}

/**
 * r393 (685d2380 step 3b) — the COUNTRY PACK'S statutory rules, handed IN by the caller. This module is
 * shared with the browser and names no jurisdiction, so it cannot import a pack; the draft screen passes
 * `clientPackFor(...)?.statutory` (localization/registry.client.ts) and `missingByTab` names whatever those
 * rules refuse. Absent ⇒ not judged here — `completeEmployeeDraft` asks the server pack before
 * `hireEmployee` either way.
 */
export type DraftStatutoryRules = {
  validatePassport?: (value: EmployeeDraftProfile,nationality?:string|null)=>boolean;
  epfElectionGap?: (
    uiMode: string | null | undefined,
    employeeRate: string | null | undefined,
    employerRate: string | null | undefined,
    employeeAmount: string | null | undefined,
    employerAmount: string | null | undefined,
    manualReason: string | null | undefined,
  ) => string | null;
  draftTaxResidencyGap?: (residency: string | null | undefined, epfCitizenship: string | null | undefined) => string | null;
};

export type EmployeeDraftPayroll = {
  basicSalary?: string;
  monthlyAllowance?: string;
  payMode?: string;
  paymentTerm?: string;
  rateAmount?: string;
  remarks?: string;
  /**
   * r393 (item 685d2380 step 2) — HOW THE EMPLOYEE IS PAID, the Active profile's "How This Employee Is
   * Paid" select: '' | 'bank_transfer' | 'cheque' | 'cash' (`PAYMENT_METHODS`, lib/payment-methods.ts).
   * Blank / absent is "Not specified", exactly as on the record (`employment.payment_method` NULL).
   *
   * It lands through `setEmploymentPaymentMethod` — the writer the record's own select saves through —
   * AFTER the statutory write, because that writer reads the bank destination from the statutory row.
   * Bank Transfer without both a bank name and an account number is named on this tab by `missingByTab`
   * (`paymentMethodBank`) and refused by `completeEmployeeDraft` before `hireEmployee`, with the SAME
   * predicate the writer uses (`bankTransferLacksBank`).
   */
  paymentMethod?: string;
  /**
   * r393 (item 685d2380 step 2) — THE PAYROLL POLICY, the Active profile's "Applied policy" select: the
   * id of one of the DRAFT COMPANY'S ACTIVE payroll policies, or blank = the Monthly default (null).
   * Shown only where Payroll is switched on; lands through `assignPolicy` (via packs/payroll/service).
   * Not judged here — whether a policy exists, is active and belongs to the draft's company needs the
   * database, so `completeEmployeeDraft` judges it before anything is created.
   */
  payrollPolicyId?: string;
};

/**
 * ONE FAMILY MEMBER, CAPTURED ON A DRAFT — item 759dfc7d, work item 1.
 *
 * WHY IT LIVES IN THE BLOB AND NOWHERE ELSE. `employee_dependent` is keyed to a PERSON, and the whole
 * point of a draft is that no person exists yet ("a draft still creates no person and no employment" —
 * db/schema.ts employeeDraft). So a family member entered before Activate has literally nowhere else to
 * be stored, and `completeEmployeeDraft` materialises these entries into real rows at the moment the
 * person is created (core/dependents.ts `materialiseDependents`).
 *
 * THE FIELD SET IS `DependentInput`'s, NAME FOR NAME, and that is deliberate rather than convenient:
 * a draft field with no counterpart on the writer is a field HR types and Activate silently drops — the
 * exact failure this item exists to prevent. `test/employee-draft-family.test.ts` §2 asserts the two
 * shapes still agree, field by field, so adding a column to `employee_dependent` without adding it here
 * fails a test instead of losing somebody's spouse's employer address.
 *
 * BOOLEANS ARE BOOLEANS, unlike the string-typed sections above. Those are strings because they mirror
 * text inputs the wizard round-trips verbatim; a checkbox has no such intermediate form, and storing
 * 'yes'/'no' would add a second encoding for `materialiseDependents` to decode. jsonb holds both.
 * `childReliefPercentage` stays a STRING because its control is a `<select>` whose value is '100' | '50'
 * | '' — parsed once, at materialisation, exactly as `basicSalary` is.
 */
export type EmployeeDraftFamilyMember = {
  /** Stable per-row key for the editor's list. UI-only: `materialiseDependents` never reads it, and the
   *  natural key (name, relationship, date of birth) is what makes activation idempotent. */
  key?: string;
  fullName?: string;
  relationship?: string;
  dateOfBirth?: string;
  gender?: string;
  icOrPassport?: string;
  isBeneficiary?: boolean;
  phone?: string;
  remarks?: string;
  passportNumber?: string;
  residentialAddress?: string;
  isDeceased?: boolean;
  deceasedOn?: string;
  marriageDate?: string;
  marriageStatus?: string;
  spouseWorking?: boolean;
  occupation?: string;
  companyName?: string;
  employerAddress?: string;
  isStudent?: boolean;
  schoolName?: string;
  studyLevel?: string;
  studyCountry?: string;
  childReliefCategory?: string;
  childTaxRelief?: boolean;
  /** '100' | '50' | '' — the `<select>`'s own value; parsed at materialisation. */
  childReliefPercentage?: string;
};

/**
 * Board 2c1b2fba — THE FOUR REGISTERS A DRAFT GAINED, each held in the blob until Activate creates the
 * person / employment they belong to, exactly as `family` is. They sit at the TOP LEVEL of the blob rather
 * than inside `employment` / `payroll` because every value inside a section is a string (activation shape
 * checks, `hasAnyStatutory`), and a list is not. Each field set is the owner writer's input, name for name.
 *
 * `key` is a UI-only row key, as on family members. Strings throughout (raw control values); `isHighest`
 * and `prorate` are the two checkboxes and are booleans.
 */
export type EmployeeDraftEmergencyContact = {
  key?: string;
  fullName?: string;
  relationship?: string;
  mobilePhone?: string;
  homePhone?: string;
  address?: string;
  remarks?: string;
  /** 'primary' | 'secondary' | 'other' (EMERGENCY_CONTACT_PRIORITIES). */
  priority?: string;
};
export type EmployeeDraftQualification = {
  key?: string;
  qualification?: string;
  description?: string;
  fromYm?: string;
  toYm?: string;
  institute?: string;
  major?: string;
  graduationDate?: string;
  result?: string;
  isHighest?: boolean;
};
export type EmployeeDraftPayItem = {
  key?: string;
  componentId?: string;
  /** Ringgit as typed; parsed once, at Activate. LLMs never compute it; the writer stores it. */
  amount?: string;
  currency?: string;
  /** true / false = override the component's own proration; absent = follow the component. */
  prorate?: boolean;
  effectiveFrom?: string;
  effectiveTo?: string;
  remarks?: string;
};
export type EmployeeDraftCostAllocation = {
  key?: string;
  costCenterId?: string;
  /** Percent as typed ('60', '33.33'); `percentageHundredths` judges it. */
  percentage?: string;
};

/** Board 2c1b2fba — list bounds. Saves stay unvalidated otherwise; Activate refuses a longer list. */
export const DRAFT_LIST_LIMITS = { emergencyContacts: 20, qualifications: 30, payItems: 50, costAllocations: 100 } as const;

export type EmployeeDraftData = {
  /** Server-owned creation-default cohort; absent on historical drafts. */
  creationDefaultsVersion?: 1;
  profile?: EmployeeDraftProfile;
  employment?: EmployeeDraftEmployment;
  statutory?: EmployeeDraftStatutory;
  payroll?: EmployeeDraftPayroll;
  /** Item 759dfc7d — the Family tab's records, held here until Activate creates the person they belong to. */
  family?: EmployeeDraftFamilyMember[];
  /** Board 2c1b2fba — Profile › Emergency contact. Written by `addEmergencyContact` at Activate. */
  emergencyContacts?: EmployeeDraftEmergencyContact[];
  /** Board 2c1b2fba — the Qualification tab. Written by `addQualification` at Activate. */
  qualifications?: EmployeeDraftQualification[];
  /** Board 2c1b2fba — Payroll › Pay items. Written by `setEmploymentPayComponent` at Activate. */
  payItems?: EmployeeDraftPayItem[];
  /** Board 2c1b2fba — Employment › Cost Center Allocation, effective from the Group Join Date. Written by
   *  `saveEmploymentCostAllocations` at Activate. A legacy `employment.costCenterId` is shown as one row at
   *  100% (`draftCostAllocations`) and only replaces it when HR saves. */
  costAllocations?: EmployeeDraftCostAllocation[];
};

/** Board 2c1b2fba — one defensive list reader for the four registers, the `draftFamily` rule. */
function draftList<T extends object>(value: unknown): T[] {
  if (!Array.isArray(value)) return [];
  return value.filter((m): m is T => !!m && typeof m === 'object' && !Array.isArray(m));
}
export const draftEmergencyContacts = (data: EmployeeDraftData) => draftList<EmployeeDraftEmergencyContact>(data.emergencyContacts);
export const draftQualifications = (data: EmployeeDraftData) => draftList<EmployeeDraftQualification>(data.qualifications);
export const draftPayItems = (data: EmployeeDraftData) => draftList<EmployeeDraftPayItem>(data.payItems);
/**
 * The draft's cost-centre allocation rows. When the draft has never carried the list, a LEGACY single
 * `employment.costCenterId` reads as one row at 100% so HR can check it; it is not persisted as a list
 * until Save (the screen holds what this returns and Save writes the screen's state).
 */
export function draftCostAllocations(data: EmployeeDraftData): EmployeeDraftCostAllocation[] {
  if (Array.isArray(data.costAllocations)) return draftList<EmployeeDraftCostAllocation>(data.costAllocations);
  const legacy = (data.employment?.costCenterId ?? '').trim();
  return legacy ? [{ key: 'legacy', costCenterId: legacy, percentage: '100' }] : [];
}
/**
 * The single cost centre the ASSIGNMENT is created with: Payroll's cost-centre filter, the Personnel
 * export, analytics and the payroll comparison report all read `assignment.cost_center_id`, never the
 * allocation set. So it is passed to `hireEmployee` ONLY when the allocation is exactly one cost centre at
 * 100% — today's behaviour — and the two can never disagree.
 */
export function draftAssignmentCostCenter(data: EmployeeDraftData): string | undefined {
  const rows = draftCostAllocations(data);
  if (rows.length !== 1) return undefined;
  const id = (rows[0].costCenterId ?? '').trim();
  const pct = (rows[0].percentage ?? '').trim();
  return id && /^100(?:\.0{1,2})?$/.test(pct) ? id : undefined;
}

/**
 * The draft's family list, defensively. `data` is jsonb and therefore opaque to SQL and to the type
 * system alike: a draft written before this item has no `family` at all, and nothing stops a hand-edited
 * row carrying an object or a string where an array belongs. Every reader goes through here so a
 * malformed blob reads as "no family" instead of throwing on `.map`.
 */
export function draftFamily(data: EmployeeDraftData): EmployeeDraftFamilyMember[] {
  const f = data.family;
  if (!Array.isArray(f)) return [];
  return f.filter((m): m is EmployeeDraftFamilyMember => !!m && typeof m === 'object' && !Array.isArray(m));
}

/**
 * THE TABS A DRAFT GETS, in order — and every `key` is the ACTIVE EMPLOYEE RECORD'S OWN TAB KEY.
 *
 * ITEM 759dfc7d WORK ITEM 2 IS WHY THESE ARE TABS AND NOT STEPS. The draft used to be a five-step
 * wizard with its own vocabulary (`employment`, `statutory`) and its own labels; an activated employee
 * opened a tabbed record with different words for the same sections, so HR had two screens to learn for
 * one person. These keys are now `PersonnelTabKey` values — `profile`, `job`, `bankStatutory`,
 * `payroll`, `family` — and the screen labels them from `people.wizard.tabs.*`, which
 * test/draft-record-tabs.test.ts pins EQUAL to `people.detail.tabs.*` in all six locales. A label can
 * therefore no longer drift between the draft and the record it becomes.
 *
 * WHICH TABS A DRAFT DOES NOT GET, and why it is a rule rather than a list: Career Movement, Attendance,
 * Leave and Documents describe things that have HAPPENED to an employment, and a draft deliberately has
 * no employment for them to have happened to (db/schema.ts employeeDraft — "a draft still creates no
 * person and no employment"). Qualification and Others follow activation too; the plan says so in the
 * reporter's own words and invites them to reject it if they want Qualification earlier.
 *
 * THE ORDER IS THE PLAN'S OWN LIST — Profile, Employment, Bank & Statutory, Payroll, Family — which is
 * also the order the old steps ran in, and keeping it is not cosmetic. `stepNumber`/`stepKey` below map
 * this list onto `employee_draft.current_step`, a column already full of numbers written by the old
 * form; re-ordering the list would change which tab a stored number reopens on. The active record shows
 * Family SECOND rather than last, and that one difference is the price of not moving those numbers.
 *
 * `profile` MEANS SOMETHING NARROWER than it did before 06f0cb8f: Company, Full Name and Email are asked
 * at Create, so what remains is nationality, identity number, phone, date of birth, gender, marital
 * status. None is required by any writer, so this tab carries no required field at all and is complete
 * from the moment it opens — deliberately, because the reporter's complaint was that details blocked
 * creation.
 *
 * THE OLD KEYS `employment` AND `statutory` ARE GONE FROM THIS VOCABULARY, but NOT from the stored blob:
 * `EmployeeDraftData` still has `data.employment` and `data.statutory`, because those names are written
 * into every draft row on production and renaming them would orphan the lot. The tab key names the
 * SCREEN section; the data key names the STORED section; `missingByTab` is where the two meet.
 */
// Board 2c1b2fba — QUALIFICATION JOINS, between Payroll and Family. The reporter's order is Profile →
// Employment → Bank & Statutory → Payroll → Qualification; Family was not in it, so it comes last. The
// Next button walks exactly this list. The STORED step numbers below do not move (qualification gets 7).
export const DRAFT_TABS = ['profile', 'job', 'bankStatutory', 'payroll', 'qualification', 'family'] as const;
export type DraftTabKey = (typeof DRAFT_TABS)[number];

/**
 * THE STORED STEP NUMBER, DECLARED RATHER THAN COUNTED — and 5 IS BURNED.
 *
 * `employee_draft.current_step` is a pointer into a list that has already changed twice. Until item
 * 06f0cb8f (c33d5518) the list was profile/employment/statutory/payroll/REVIEW and the wizard wrote
 * `indexOf(step) + 1`, so a draft left on the Review step is sitting in production RIGHT NOW as
 * `current_step = 5`. Removing `review` made 5 fall off the end and clamp to `payroll`, which is where
 * that cohort has reopened ever since.
 *
 * ITEM 759dfc7d WORK ITEM 2 CHANGED THE KEYS AND DELIBERATELY NOT THE NUMBERS. `employment` became
 * `job` and `statutory` became `bankStatutory` when the screen moved onto the record's tabs, but each
 * kept the number it already had, so a draft saved by the old wizard reopens on exactly the tab it was
 * left on. The COLUMN is still called `current_step` and is still an integer — there is no migration
 * here, which is the point: the draft is one jsonb blob plus this pointer, and neither changed shape.
 *
 * Numbering positionally would hand 5 to `family` and silently move the Review cohort onto a tab they
 * have never seen. So the mapping is explicit, `family` is 6, and 5 stays retired: `stepKey(5)` still
 * resolves to `payroll`. The general rule below (a number naming no tab resolves to the last tab BEFORE
 * it) means the next tab retired here costs nothing either.
 */
const STEP_NUMBERS: Record<DraftTabKey, number> = {
  profile: 1,
  job: 2,
  bankStatutory: 3,
  payroll: 4,
  family: 6,
  // Board 2c1b2fba — the next free number. 5 stays retired (the old Review step).
  qualification: 7,
};

/** 1-based step number ↔ tab key. `current_step` on the row is this number. */
export function stepNumber(key: DraftTabKey): number {
  return STEP_NUMBERS[key];
}
export function stepKey(n: number): DraftTabKey {
  const exact = DRAFT_TABS.find((k) => STEP_NUMBERS[k] === n);
  if (exact) return exact;
  // Board 2c1b2fba — judged in NUMBER order, not screen order: since Qualification (7) sits before Family
  // (6) on screen, the screen list is no longer ascending.
  const byNumber = [...DRAFT_TABS].sort((a, b) => STEP_NUMBERS[a] - STEP_NUMBERS[b]);
  const first = byNumber[0];
  const last = byNumber[byNumber.length - 1];
  if (n <= STEP_NUMBERS[first]) return first;
  if (n >= STEP_NUMBERS[last]) return last;
  // A number INSIDE the range that names no tab — today only the retired `review` slot. Resolve it to
  // the last tab before it, so a draft parked on a step that no longer exists reopens where it has been
  // reopening rather than jumping forward onto whatever inherited its number.
  return [...byNumber].reverse().find((k) => STEP_NUMBERS[k] < n) ?? first;
}

/** Board 2c1b2fba — the tab the Next button moves to, or null on the last tab. Navigation only: it saves
 *  nothing and validates nothing, and every tab stays directly clickable. */
export function nextDraftTab(key: DraftTabKey): DraftTabKey | null {
  const i = DRAFT_TABS.indexOf(key);
  return i >= 0 && i < DRAFT_TABS.length - 1 ? DRAFT_TABS[i + 1] : null;
}

/**
 * WHICH TAB THE DRAFT OPENS ON — `?tab=` first, the stored step second.
 *
 * The tab shell reflects every switch into the address bar as `?tab=<key>` (components/personnel-tabs.tsx
 * `commitTab`), so for anyone who has been on the screen the URL is the FRESHER of the two statements:
 * `current_step` is only written when Save is pressed. A reloaded or shared draft link must therefore
 * reopen the tab the URL names — which is exactly what the ACTIVATED record does with the same parameter
 * (app/admin/personnel/[employmentId]/page.tsx passes it straight to `defaultTab`), and unifying those two
 * screens is the whole of item 759dfc7d work item 2. A URL that names a tab it will not open is worse
 * than no parameter at all.
 *
 * THE STORED STEP REMAINS THE FALLBACK, and it is the one that carries the reporter's actual need: a
 * draft picked up two days later from the Personnel list arrives with no `?tab=` at all and must still
 * reopen where it was left. An unknown value — a misspelling, or one of the six tabs a draft does not
 * get — is IGNORED rather than an error, because a tab name in a URL is a bookmark, not an instruction.
 */
export function openingTab(tabParam: string | null | undefined, currentStep: number): DraftTabKey {
  const named = DRAFT_TABS.find((k) => k === tabParam);
  return named ?? stepKey(currentStep);
}

const blank = (v: string | undefined) => (v ?? '').trim() === '';

/**
 * r374 (item 7dbaf677) — IS THIS AMOUNT "NO BASIC SALARY"? ONE PREDICATE, TWO READERS.
 *
 * `missingByTab`'s payroll branch decides whether Remarks is compulsory with it, and the Create New
 * Employee Payroll tab marks Remarks required and shows its hint with it. They must be the same
 * question, or the screen asks for a reason the rule does not want (or, worse, holds Activate back over
 * a field it never marked).
 *
 * TRUE for blank, whitespace and a finite zero. FALSE for a positive amount, FALSE for a negative one
 * and FALSE for a junk string — those last two are refused outright and are not this case at all, so a
 * caller must never read a `false` here as "the amount is fine".
 */
export function noBasicSalaryAmount(basicSalary: string | undefined): boolean {
  if (blank(basicSalary)) return true;
  const n = Number((basicSalary ?? '').replace(/[,_]/g, ''));
  return Number.isFinite(n) && n === 0;
}

/** The employment type the Employment tab opens on when a draft carries none. Named because
 *  `withEmploymentDefaults` seeds it and the wizard's select displays it, and those two must not drift. */
export const DEFAULT_EMPLOYMENT_TYPE = 'full_time';

/**
 * THE EMPLOYMENT TAB'S DEFAULTS, WRITTEN INTO THE DRAFT RATHER THAN ONLY DISPLAYED — item a72610af.
 *
 * THE DEFECT THIS EXISTS AGAINST, exactly. The Employment Type select rendered
 * `value={data.employment?.employmentType ?? 'full_time'}` and the Hire Date input
 * `value={data.employment?.hiredOn ?? today}` — DISPLAY fallbacks with no matching write. A draft nobody
 * touched therefore showed "Full Time" and today's date, stored NEITHER, and `missingByTab` below
 * correctly reported both outstanding, so Activate stayed disabled and reopening the draft showed the
 * same two values again. Two of six live production drafts were stuck in exactly that state. Nothing was
 * wrong with the saving or the checking: they agreed with each other, and the screen was showing a
 * default it never wrote down.
 *
 * SO THE SEED HAPPENS ONCE, ON THE SERVER, AGAINST THE DRAFT AS LOADED — never as a client effect, which
 * would re-apply the default on every render and fight anyone who deliberately cleared a field. That is
 * the pattern `withProbationDefault` already used for `provisionalEndOn` (which is why a stuck draft
 * already carried a probation-derived end date while carrying no employment type at all); this function
 * absorbs it so all the defaults are decided in ONE place and in the right order.
 *
 * THE ORDER IS LOAD-BEARING. The probation default depends on the employment type, so the type is
 * resolved FIRST and the probation rule reads the RESOLVED value. Deriving it from `e.employmentType` while
 * seeding the type separately is how the production rows ended up internally inconsistent.
 *
 * `undefined` IS THE ONLY TRIGGER, and that is the whole precision of the fix: it mirrors the `??` the
 * display fallback used, so what is seeded is exactly what was being shown and nothing more. A value the
 * administrator has CLEARED is `''`, not `undefined` — it stays cleared, `missingByTab` keeps naming it,
 * and the screen keeps showing it blank. Re-filling a box somebody had just emptied would be a second
 * version of this same defect, pointing the other way.
 *
 * r392 (685d2380 step 1) — THE THIRD SEED CHANGED FROM AN END DATE TO A PERIOD. This used to seed
 * `provisionalEndOn` (today + the company's probation months) for a full-time hire. The Employment tab no
 * longer shows an end-date box for full-time at all: probation END is worked out from the Probation Period
 * (`draftProvisionalEndOn`), so what is seeded now is the PERIOD — `probationValue` = the company's
 * hiring-defaults probation length (core/hiring-defaults.ts `company.probation_months`, NULL = 3 via
 * `resolveProbationMonths`), `probationUnit` = 'month'. Seeded only when ALL of:
 *   • the resolved type is full_time (the configurable default has only ever applied to full-time);
 *   • BOTH halves of the period are `undefined` (never touched — the rule above);
 *   • `provisionalEndOn` is `undefined`. THIS IS THE LEGACY GUARD. Every full-time draft opened before r392
 *     was seeded an end date by the old rule. The plan promises such a draft keeps that date at Activate
 *     ("A full-time draft that already holds an end date keeps that date"), and `draftProvisionalEndOn`
 *     only falls back to the stored date when there is NO period — so seeding a period onto it here would
 *     silently replace the date it was promised to keep. HR can still type a period on it, and then the
 *     period wins, which is visible on the "Probation ends on" line before Activate.
 */
export function withEmploymentDefaults(
  data: EmployeeDraftData,
  seed: { hiredOn: string; probationMonths: number },
): EmployeeDraftData {
  const e = data.employment ?? {};
  const employmentType = e.employmentType ?? DEFAULT_EMPLOYMENT_TYPE;
  const hiredOn = e.hiredOn ?? seed.hiredOn;
  // It reads `employmentType` above, not `e.employmentType`, so the two can never disagree.
  const seedPeriod =
    employmentType === DEFAULT_EMPLOYMENT_TYPE &&
    e.probationValue === undefined &&
    e.probationUnit === undefined &&
    e.provisionalEndOn === undefined;
  if (employmentType === e.employmentType && hiredOn === e.hiredOn && !seedPeriod) {
    return data;
  }
  return {
    ...data,
    employment: {
      ...e,
      employmentType,
      hiredOn,
      ...(seedPeriod ? { probationValue: String(seed.probationMonths), probationUnit: 'month' } : {}),
    },
  };
}

/**
 * WHICH END DATE A DRAFT'S EMPLOYMENT WILL CARRY — r392 (685d2380 step 1). ONE function for the screen and
 * for Activate: the Employment tab's read-only "Probation ends on" line renders exactly what
 * `completeEmployeeDraft` hands `hireEmployee` as `provisionalEndOn`, because both call this.
 *
 * Why the value matters: for full_time, `employment.provisional_end_on` is the only at-hire input that
 * yields Employee Status "Probation" (core/employment-status.ts) and opens the probation review window
 * (core/employment-review.ts `computeReviewWindow` fallback). For a contract hire `hireEmployee` also
 * copies it into `contract_end_date`.
 *
 *   full_time  — Group Join Date + the Probation Period (`addEmploymentPeriod`) when there is a period it
 *                can compute (source 'period'). With NO period but a stored date — a draft from before
 *                r392, seeded an end date by the old default — the stored date is KEPT (source 'stored').
 *                Neither → null: no probation end, status Active from the start.
 *   part_time  — null WHATEVER is stored. The tab shows no end-date box for it, so a stored value can only
 *                be left over from another type, and must not quietly land.
 *   contract / intern — the stored value (the "Contract End Date" / "Internship End Date" box).
 *
 * The stored value is returned TRIMMED, blank → null — the same `str()` the activation path applied
 * before this existed. Its FORMAT is not judged here; `missingByTab` names a malformed one, and only when
 * this function would actually use it (`source === 'stored'`).
 */
export type DraftEndDate = { date: string | null; source: 'period' | 'stored' | null };
export function draftProvisionalEndOn(e: EmployeeDraftEmployment | undefined): DraftEndDate {
  const emp = e ?? {};
  const type = (emp.employmentType ?? '').trim() || DEFAULT_EMPLOYMENT_TYPE;
  const stored = (emp.provisionalEndOn ?? '').trim() || null;
  if (type === 'part_time') return { date: null, source: null };
  if (type === 'full_time') {
    const derived = addEmploymentPeriod(emp.hiredOn, emp.probationValue, emp.probationUnit);
    if (derived) return { date: derived, source: 'period' };
  }
  return stored ? { date: stored, source: 'stored' } : { date: null, source: null };
}

/** Does the Employment tab show the end-date box for this type? Contract and Intern only (r392). The
 *  screen and its test read this, so the show-or-hide rule is stated once. */
export function draftShowsEndDateBox(employmentType: string | undefined): boolean {
  const type = (employmentType ?? '').trim() || DEFAULT_EMPLOYMENT_TYPE;
  return type === 'contract' || type === 'intern';
}

/**
 * The Employee ID rule the draft is judged against (item bd271009), resolved from the LIVE setup by the
 * caller. Optional, and its ABSENCE is meaningful: omit the property and the Employee ID is not judged at
 * all. Two callers need exactly that — a screen spanning many companies with no single rule to apply, and
 * (item 06f0cb8f) any check made AFTER Create, where the ID is already held and settled.
 */
export type MissingOptions = { employeeIdRule?: EmployeeIdRule | null };

/** ISO yyyy-mm-dd, the only date shape any writer downstream accepts. */
export const DRAFT_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Field names (not messages) still outstanding before a Draft can be ACTIVATED, grouped by THE TAB that
 * owns them. An empty array for a tab is what clears its "still needed" line.
 *
 * ITEM 759dfc7d WORK ITEM 2 RENAMED THIS FROM `missingByStep`, and the rename is the whole point of the
 * rename: it is still THE ONE RULE, run in the browser to say what a tab is missing and re-run
 * authoritatively by `completeEmployeeDraft` (through `missingForCreation`) before anything is created.
 * Moving the screen onto tabs must not create a second, screen-shaped copy of it — a draft that showed
 * one list and refused for another is exactly how "the system should retain all information already
 * entered" turns into a surprise at the last button.
 *
 * THE KEYS ARE TAB KEYS, THE SECTIONS IT READS ARE STORED KEYS. `job` is judged from `data.employment`
 * and `bankStatutory` from `data.statutory`, because the blob's section names are written into every
 * draft row on production and are not renamed here. See the note on DRAFT_TABS.
 *
 * Returns FIELD names so the caller translates; returning English here would put UI strings in a
 * module the server also imports.
 */
export function missingByTab(data: EmployeeDraftData, rules?: DraftStatutoryRules): Record<DraftTabKey, string[]> {
  const p = data.profile ?? {};
  const e = data.employment ?? {};
  const pay = data.payroll ?? {};

  // PROFILE DETAILS HAS NO REQUIRED FIELD (item 06f0cb8f). Company, Full Name and Email moved to the
  // Create screen and are `missingToCreate`'s business; what is left here is optional in every writer
  // downstream. The one rule it keeps is a FORMAT rule: a date of birth that is not ISO cannot be stored,
  // so a typo is named on the tab that owns it rather than at Activate.
  const profile: string[] = [];
  if (!blank(p.dateOfBirth) && !isCalendarDate((p.dateOfBirth ?? '').trim())) profile.push('dateOfBirth');
  // ── The passport block (item a72610af) ─────────────────────────────────────────────────────────
  // NOT REQUIRED — most new joiners will never have one recorded here, and a tab that demanded one would
  // block every one of them. What IS required is that a passport somebody DID start can actually be
  // written: `setPassportProfileMY` refuses a partial block (PassportRequiredError), and it runs AFTER
  // `hireEmployee` has committed, so a half-typed passport discovered there fails an activation that has
  // already created an employee. Judged here, where a refusal costs nothing — the same shape as the Bank
  // tab's all-or-nothing rule and the Family tab's.
  const passportTrio = [p.passportNumber, p.passportIssueDate, p.passportExpiryDate];
  const passportAny = [...passportTrio, p.passportIssuingCountry, p.passportIssuingCountryCode, p.passportRemark]
    .some((v) => !blank(v));
  if (rules?.validatePassport ? (passportAny||!blank(p.nationality))&&!rules.validatePassport(p,p.nationality) : passportAny&&blank(p.passportNumber)) profile.push('passport');
  if(p.passportIssueDate&&p.passportExpiryDate&&p.passportExpiryDate<p.passportIssueDate&&!profile.includes('passport'))profile.push('passport');
  // Both passport dates reach Postgres as a `date` and throw THERE — after the employee exists — so a
  // value that is not ISO is named here instead, under the same name as the block it belongs to.
  for (const d of [p.passportIssueDate, p.passportExpiryDate]) {
    if (!blank(d) && !isCalendarDate((d ?? '').trim()) && !profile.includes('passport')) {
      profile.push('passport');
    }
  }

  // Board 2c1b2fba — emergency contacts: none is required; one somebody DID add needs a name, at most one
  // may be Primary, and the list is bounded. `addEmergencyContact` makes the same refusals, after the hire.
  const contacts = draftEmergencyContacts(data);
  if (contacts.length > DRAFT_LIST_LIMITS.emergencyContacts || contacts.some((c) => blank(c.fullName)) ||
    contacts.filter((c) => (c.priority ?? '').trim() === 'primary').length > 1 ||
    contacts.some((c) => !blank(c.priority) && !['primary', 'secondary', 'other'].includes((c.priority ?? '').trim())))
    profile.push('emergencyContacts');

  const job: string[] = [];
  if (blank(e.departmentId)) job.push('department');
  if (blank(e.employmentType)) job.push('employmentType');
  if (blank(e.hiredOn)) job.push('hiredOn');
  else if (!isCalendarDate((e.hiredOn ?? '').trim())) job.push('hiredOn');
  // r392 — judged only when the stored end date is the one Activate will USE (`draftProvisionalEndOn`):
  // a part-time hire's leftover value, or a full-time one superseded by its Probation Period, goes
  // nowhere, and naming it would hold Activate back over a box the tab does not even show.
  if (draftProvisionalEndOn(e).source === 'stored' && !isCalendarDate((e.provisionalEndOn ?? '').trim()))
    job.push('provisionalEndOn');
  // ── The probation / confirmation / notice block (item a72610af) ────────────────────────────────
  // Every one of them OPTIONAL. The rules below are the ones `setEmploymentInfo` ENFORCES BY THROWING,
  // restated here for the same reason the passport rule is: that writer runs after `hireEmployee` has
  // committed, so its refusals have to be provoked while nothing has been created yet.
  //
  //   • a confirmation date must be ISO and cannot precede the hire date ("Confirmation date cannot be
  //     earlier than the hire date." — core/org.ts). Checked against the draft's OWN hire date, which is
  //     what the writer will compare it to.
  //   • a period value must be a whole number of zero or more ("Period months/days must be whole
  //     numbers of 0 or more."), and its unit must be one the writer knows.
  const hiredOnIso = !blank(e.hiredOn) && isCalendarDate((e.hiredOn ?? '').trim())
    ? (e.hiredOn ?? '').trim()
    : null;
  if (!blank(e.confirmationDate)) {
    const c = (e.confirmationDate ?? '').trim();
    if (!isCalendarDate(c)) job.push('confirmationDate');
    else if (hiredOnIso && c < hiredOnIso) job.push('confirmationDate');
  }
  const periodValues = [e.probationValue, e.extendedProbationValue, e.noticeBeforeConfirmationValue, e.noticeAfterConfirmationValue];
  const periodUnits = [e.probationUnit, e.extendedProbationUnit, e.noticeBeforeConfirmationUnit, e.noticeAfterConfirmationUnit];
  const badPeriod =
    periodValues.some((v) => {
      if (blank(v)) return false;
      const n = Number((v ?? '').trim());
      return !Number.isInteger(n) || n < 0;
    }) ||
    periodUnits.some((u) => !blank(u) && !(DRAFT_PERIOD_UNITS as readonly string[]).includes((u ?? '').trim()));
  if (badPeriod) job.push('employmentPeriods');
  // Board 2c1b2fba — Cost Center Allocation: optional; rows somebody added need a cost centre and a
  // percentage above 0 and at most 100 (two decimals), each cost centre once, at most 100% in total. The
  // SAME rule `normalizedAllocationRows` refuses with when `saveEmploymentCostAllocations` runs.
  if (costAllocationGap(draftCostAllocations(data))) job.push('costAllocation');

  // Bank & Statutory has no REQUIRED field of its own — every value on it is optional in the writers
  // that consume it. The one rule it does carry is the importer's: bank name and account number are
  // all-or-nothing, because half a bank instruction cannot pay anybody.
  const s = data.statutory ?? {};
  const bankStatutory: string[] = [];
  if (blank(s.bankName) !== blank(s.bankAccountNo)) bankStatutory.push('bankAccount');
  // r393 (685d2380 step 3a) — a ticked custom holder box must be filled in (or the tick taken off). The
  // SAME rule `pack.statutory.setBank` refuses with, which runs only after `hireEmployee` has committed.
  for (const gap of customHolderGaps(draftCustomHolder(s)))
    bankStatutory.push(gap === 'name' ? 'customHolderName' : 'customHolderId');
  // Board 2c1b2fba — bank payee residency is one of the two choices or blank; the declared child-relief
  // grid holds whole numbers of zero or more (judged only while it is the grid the mode uses).
  if (!blank(s.bankPayeeResidency) && !['resident', 'non_resident'].includes((s.bankPayeeResidency ?? '').trim()))
    bankStatutory.push('bankPayeeResidency');
  if ((s.childReliefMode ?? '').trim() === 'auto_table' && draftChildReliefTable(s) === null)
    bankStatutory.push('childReliefTable');
  // r393 (685d2380 step 3b) — the EPF election and the income tax residency, judged by the PACK'S OWN
  // rules (see DraftStatutoryRules) on the same trimmed strings Activate hands the writers. Each is a
  // refusal `pack.statutory.set` / the scoped tax write would make after `hireEmployee` has committed.
  const epfGap = rules?.epfElectionGap?.(
    draftBox(s.epfMode),
    draftBox(s.epfEmployeeRate),
    draftBox(s.epfEmployerRate),
    draftBox(s.epfEmployeeAmount),
    draftBox(s.epfEmployerAmount),
    draftBox(s.epfManualReason),
  );
  if (epfGap) bankStatutory.push(epfGap);
  // "Not subject to income tax" makes the residency moot (the select is disabled and shows that instead),
  // so a residency left behind from before is not judged.
  if ((s.taxCategory ?? '').trim() !== 'none') {
    const taxGap = rules?.draftTaxResidencyGap?.(draftTaxResidency(s), draftEpfCitizenship(s.epfCitizenship));
    if (taxGap) bankStatutory.push(taxGap);
  }

  const payroll: string[] = [];
  // ── THE INITIAL BASIC SALARY MAY BE BLANK OR ZERO (item 7dbaf677, r374) ────────────────────────
  //
  // It used to be required above zero, and Activate was held up until somebody typed one. The reporter
  // rejected that: a Director-level employee may have NO monthly basic and be paid Director Fees
  // quarterly instead, and refusing the zero forced HR to invent a figure. r369 relieved the SERVICE
  // (core/comp.ts `unpayableSalaryLeg` / `SalaryRemarkRequiredError`) and the importer; this is the
  // same rule on the draft, which is the screen the reporter actually named.
  //
  // WHAT REPLACES THE AMOUNT IS THE REPORTER'S OWN CONDITION, not a tick box: with no amount, REMARKS
  // becomes compulsory, and that sentence is where HR says why. One fact, recorded once — a boolean
  // beside it would be a second source of truth that can disagree with the sentence.
  //
  // THREE CASES STAY RED, and the distinction is the whole of this rule:
  //   · a NON-FINITE amount ('abc', 'RM500', a bare '-' or '.') — a junk string is not a Director, and
  //     `money(NaN)` is the STRING "NaN", which Postgres `numeric` ACCEPTS. It must never get that far.
  //   · a NEGATIVE amount — blank and zero are legitimate, negative never is (core/comp.ts refuses it
  //     too, so the form and the service agree).
  //   · an amount ABOVE zero — judged exactly as it was before, so nothing changes for a normal hire.
  // `Number('')` and `Number('   ')` are both 0, NOT NaN, so blankness is decided by `blank()` and
  // never inferred from the parse.
  //
  // PAY MODE AND PAYMENT TERM ARE DELIBERATELY NOT REQUIRED BY PRESENCE, although the reporter listed
  // them. The wizard reads `data.payroll?.payMode ?? 'monthly'` for DISPLAY with no matching write
  // (wizard.tsx), so an untouched draft stores neither field while the screen shows "Monthly" — a
  // presence rule would refuse a draft that looks complete, which is the a72610af defect the
  // Employment tab already had to fix. `setCompensation` defaults a brand-new record to
  // monthly/monthly anyway, so absent genuinely MEANS monthly. CLAUDE.md §8: a field that is always
  // submitted cannot be read by presence. The requirement is met by marking them required ON SCREEN.
  const salary = Number((pay.basicSalary ?? '').replace(/[,_]/g, ''));
  const basicBlank = blank(pay.basicSalary);
  if (!basicBlank && !Number.isFinite(salary)) payroll.push('basicSalary');
  else if (!basicBlank && salary < 0) payroll.push('basicSalary');
  else if (noBasicSalaryAmount(pay.basicSalary)) {
    // No basic amount ⇒ say why. Mirrors `SalaryRemarkRequiredError`, provoked HERE because
    // `completeEmployeeDraft` calls `setCompensation` AFTER `hireEmployee` has committed — a refusal
    // raised there would leave an employment created and the draft still sitting beside it.
    // `noBasicSalaryAmount` is the SAME predicate the Payroll tab marks Remarks required with.
    if (blank(pay.remarks)) payroll.push('remarks');
  }
  // Mirrors setCompensation: a daily or hourly worker without a positive rate cannot be paid.
  if ((pay.payMode === 'daily' || pay.payMode === 'hourly') && !(Number(pay.rateAmount) > 0))
    payroll.push('rateAmount');
  // r393 (685d2380 step 2) — BANK TRANSFER NEEDS SOMEWHERE TO TRANSFER TO. The bank and the account
  // number are on the Bank & Statutory tab, but the CHOICE that needs them is here, so this tab is the one
  // that names it. `bankTransferLacksBank` is the SAME predicate `setEmploymentPaymentMethod` refuses with
  // (MissingBankForTransferError) — that writer runs after `hireEmployee` has committed, so its refusal has
  // to be provoked here, where it costs nothing.
  if ((pay.paymentMethod ?? '').trim() === 'bank_transfer' && bankTransferLacksBank(s))
    payroll.push('paymentMethodBank');
  // Board 2c1b2fba — PAYMENT METHOD IS REQUIRED ON A DRAFT. Blank ("Not specified") or anything that is not
  // Bank Transfer, Cheque or Cash keeps Activate switched off. This is the Draft Employee page's rule; the
  // employee Excel import keeps its own (optional) rule.
  if (!isPaymentMethod((pay.paymentMethod ?? '').trim())) payroll.push('paymentMethod');
  // Board 2c1b2fba — pay items: optional; a line somebody added needs an item, an amount above zero, a start
  // date on or after the Group Join Date, an end not before its start, and no overlap with another line for
  // the same item. The writer (`setEmploymentPayComponent`) would otherwise supersede or refuse after hire.
  if (payItemGap(draftPayItems(data), hiredOnIso)) payroll.push('payItems');

  // Board 2c1b2fba — Qualification: optional; a record somebody added needs a qualification, valid YYYY-MM
  // periods and graduation date, From not after To, and at most one Highest.
  const qualification: string[] = [];
  if (qualificationGap(draftQualifications(data))) qualification.push('qualifications');

  // ── Family (item 759dfc7d) ──────────────────────────────────────────────────────────────────────
  // NO FAMILY MEMBER IS REQUIRED — most new joiners have nothing to record here, and a tab that
  // demanded one would block every one of them. What IS required is that a member somebody DID add can
  // actually be written, because `materialiseDependents` runs AFTER `hireEmployee` has committed: a
  // nameless member discovered there fails an activation that has already created an employee, which is
  // the half-activated state this whole item exists to prevent. Judged here instead, where the cost of a
  // refusal is nothing, and re-judged on the server by `completeEmployeeDraft` before anything is written.
  //
  // The value-set rules (gender, the relationship catalog, marriage status, the relief category and
  // share) are NOT duplicated here: they need the tenant's catalog, so they belong to the server's
  // `assertDependentsValid`, which also runs before `hireEmployee`. Between them the two cover every
  // refusal the writer can make.
  const familySet = new Set<string>();
  for (const m of draftFamily(data)) {
    if (blank(m.fullName)) familySet.add('familyMemberName');
    if (blank(m.relationship)) familySet.add('familyMemberRelationship');
    // Every date the register stores. A value that is not ISO reaches Postgres as a `date` and throws
    // there — after the employee exists — so it is named here, on the tab that owns it.
    for (const d of [m.dateOfBirth, m.marriageDate, m.deceasedOn]) {
      if (!blank(d) && !isCalendarDate((d ?? '').trim())) familySet.add('familyMemberDate');
    }
  }
  const family = [...familySet];

  return { profile, job, bankStatutory, payroll, qualification, family };
}

const YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Board 2c1b2fba — true when the allocation rows cannot be saved as they stand (see `missingByTab`). */
export function costAllocationGap(rows: EmployeeDraftCostAllocation[]): boolean {
  if (rows.length > DRAFT_LIST_LIMITS.costAllocations) return true;
  const ids = new Set<string>();
  let total = 0;
  for (const r of rows) {
    const id = (r.costCenterId ?? '').trim();
    if (!id || ids.has(id)) return true;
    ids.add(id);
    const v = (r.percentage ?? '').trim();
    if (!/^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/.test(v)) return true;
    const [whole, fraction = ''] = v.split('.');
    const h = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    if (h <= 0 || h > 10000) return true;
    total += h;
  }
  return total > 10000;
}

/** Board 2c1b2fba — true when a pay item line cannot be written as it stands. `hiredOn` is the draft's
 *  ISO Group Join Date (null when it is itself outstanding — then the start-date rule waits for it). */
export function payItemGap(items: EmployeeDraftPayItem[], hiredOn: string | null): boolean {
  if (items.length > DRAFT_LIST_LIMITS.payItems) return true;
  for (const [i, it] of items.entries()) {
    if (blank(it.componentId)) return true;
    const amount = Number((it.amount ?? '').replace(/[,_]/g, '').trim());
    if (blank(it.amount) || !Number.isFinite(amount) || amount <= 0) return true;
    const from = (it.effectiveFrom ?? '').trim() || hiredOn || '';
    if (!isCalendarDate(from)) return true;
    if (hiredOn && from < hiredOn) return true;
    const to = (it.effectiveTo ?? '').trim();
    if (to && (!isCalendarDate(to) || to < from)) return true;
    if (!blank(it.currency) && (it.currency ?? '').trim() !== 'MYR') return true;
    for (const other of items.slice(i + 1)) {
      if ((other.componentId ?? '').trim() !== (it.componentId ?? '').trim()) continue;
      const oFrom = (other.effectiveFrom ?? '').trim() || hiredOn || '';
      const oTo = (other.effectiveTo ?? '').trim() || '9999-12-31';
      if (from <= oTo && oFrom <= (to || '9999-12-31')) return true;
    }
  }
  return false;
}

/** Board 2c1b2fba — true when a qualification record cannot be written as it stands. */
export function qualificationGap(rows: EmployeeDraftQualification[]): boolean {
  if (rows.length > DRAFT_LIST_LIMITS.qualifications) return true;
  if (rows.filter((q) => q.isHighest === true).length > 1) return true;
  for (const q of rows) {
    if (blank(q.qualification)) return true;
    const from = (q.fromYm ?? '').trim(), to = (q.toYm ?? '').trim(), grad = (q.graduationDate ?? '').trim();
    if ((from && !YM_RE.test(from)) || (to && !YM_RE.test(to))) return true;
    if (grad && !isCalendarDate(grad)) return true;
    if (from && to && from > to) return true;
    if (from && grad && grad.slice(0, 7) < from) return true;
  }
  return false;
}

/**
 * Flat list of everything outstanding on the continue-a-draft form. Empty ⇒ the Draft can be ACTIVATED.
 *
 * The name is kept (item 06f0cb8f) because this is still, literally, what creation needs — it is the
 * moment creation happens that moved. Renaming it would have made every call site read as if the rule
 * had changed, when what changed is that a second, much shorter rule now runs first.
 */
export function missingForCreation(data: EmployeeDraftData, rules?: DraftStatutoryRules): string[] {
  const byTab = missingByTab(data, rules);
  return DRAFT_TABS.flatMap((k) => byTab[k]);
}

/**
 * The FOUR things Create asks for (item 06f0cb8f). Satisfying this reserves an Employee ID and produces
 * a Draft; it does not create a person, an employment or anything else.
 *
 * `opts.employeeIdRule` behaves exactly as it did on the old combined rule and for the same reason: its
 * ABSENCE means "do not judge the Employee ID at all". That is what a caller with no single rule to
 * apply needs — and, after Create, what a draft whose ID is ALREADY HELD needs, because a held code is
 * settled and re-asking whether it should have been typed by hand can only produce a false refusal.
 */
export function missingToCreate(data: EmployeeDraftData, opts: MissingOptions = {}): string[] {
  const p = data.profile ?? {};
  const e = data.employment ?? {};
  const out: string[] = [];
  // Company is FIRST, because it decides which Employee ID Auto Running Number Setup applies (item
  // bd271009) — and, from this item on, it is also fixed the moment Create succeeds: the held ID came
  // from this company's numbering rule, so changing the company afterwards would orphan the number.
  if (blank(e.companyId)) out.push('company');
  if ('employeeIdRule' in opts) {
    const decision = resolveEmployeeIdMode(opts.employeeIdRule, {
      chosen: p.employeeIdMode,
      hasCode: !blank(p.employeeCode),
    });
    if (decision.codeRequired && blank(p.employeeCode)) out.push('employeeCode');
  }
  if (blank(p.fullName)) out.push('fullName');
  if (blank(p.primaryEmail) || !EMAIL_RE.test((p.primaryEmail ?? '').trim())) out.push('primaryEmail');
  return out;
}

/** The drafts list needs a name even before one is typed; '' is rendered as "Untitled" by the screen. */
export function draftLabel(data: EmployeeDraftData): string {
  return (data.profile?.fullName ?? '').trim().slice(0, 200);
}


/**
 * APPLY "SAME AS PERMANENT ADDRESS" — item da7463b4. ONE rule, THREE callers, which is the whole design.
 *
 * The wizard calls it on every profile edit so the screen shows what is stored; `saveEmployeeDraft` stores
 * exactly that; and `completeEmployeeDraft` calls it AGAIN before writing, so the server is the authority
 * and a draft blob hand-edited to disagree with its own tick cannot produce a record that disagrees with
 * the screen. Same shape as `missingByTab` above and for the same reason: a rule the browser applies and
 * the server does not re-apply is a rule the browser can be talked out of.
 *
 * NOT IDEMPOTENT-BY-LUCK, idempotent BY CONSTRUCTION: the correspondence side is overwritten from the
 * permanent side outright (including with `undefined`), so applying it twice cannot differ from once, and
 * a permanent field CLEARED clears the correspondence one with it rather than leaving a stale line behind.
 */
export function withSameAsPermanent(profile: EmployeeDraftProfile | undefined): EmployeeDraftProfile {
  const p = profile ?? {};
  return p.sameAsPermanent === 'yes' ? copyPermanentToCorrespondence(p) : p;
}
