/**
 * Item 2983802f — THE TEMPLATE MUST STAY IN STEP WITH THE EMPLOYEE RECORD.
 *
 * The reporter's real ask was not "add these seven fields". It was: the import template keeps falling
 * behind Personnel, please stop it falling behind. Adding the seven columns answers the symptom for one
 * release; this file answers the disease, which is why the plan ordered it FIRST.
 *
 * Personnel descriptors are the declaration source shared by forms, templates and reports. This
 * complementary schema guard accounts for persistence fields, including explicit workflow exclusions.
 * New descriptor-backed import writers claim their actual schema fields below; old full-import
 * projections remain explicit because a projection name need not equal a database column name.
 * The actual mounted-form coverage guard separately detects visible fields missing a descriptor.
 *
 * IT FAILS IN BOTH DIRECTIONS, on purpose:
 *   · a NEW schema column with no entry            → "not covered and not excluded"
 *   · a COVERED entry naming a column the template no longer has → "names an import column that does not exist"
 *   · a stale entry for a column that was dropped/renamed        → "names a field that no longer exists"
 *   · an import column that carries no field at all              → "no field behind it"
 *
 * Pure and hermetic: drizzle table objects are plain JavaScript, so no DB, no harness, no seed.
 */
import { describe, expect, it } from 'vitest';
import { getTableColumns, type Table } from 'drizzle-orm';
import {
  assignment,
  compensation,
  employeeDependent,
  employeeQualification,
  employment,
  employeeStatutoryMy,
  person,
  personEmergencyContact,
  reportingLine,
} from '../db/schema';
import { DEPENDENT_IMPORT_COLUMNS, IMPORT_COLUMNS } from '../lib/import-schema';
import { PERSONNEL_FIELDS } from '../lib/personnel-field-registry';
import { personnelImportFields } from '../lib/personnel-import-contract';

/** Every import column the EMPLOYEE sheet offers. */
const EMPLOYEE_SHEET = new Set<string>([...IMPORT_COLUMNS.required, ...IMPORT_COLUMNS.optional]);
/** Every import column the FAMILY sheet offers. */
const FAMILY_SHEET = new Set<string>([
  ...DEPENDENT_IMPORT_COLUMNS.required,
  ...DEPENDENT_IMPORT_COLUMNS.optional,
]);

/** `employee_code` on the family sheet is the LINK to the employee row, not a dependant field. */

type Sheet = 'employee' | 'family' | 'qualification' | 'emergency';
const SHEETS: Record<Sheet, Set<string>> = {
  employee: EMPLOYEE_SHEET, family: FAMILY_SHEET,
  qualification: new Set(['employee_code', 'record_id', ...personnelImportFields('qualification').map(field => field.import.column!)]),
  emergency: new Set(['employee_code', 'record_id', ...personnelImportFields('emergency').map(field => field.import.column!)]),
};

/** A table in the registry: its columns, and which sheet's columns may claim them. */
type RegistryTable = {
  table: Table;
  sheet: Sheet;
  /** schema field → the import column that carries it. */
  covered: Record<string, string>;
  registerCovered?: { sheet: 'qualification' | 'emergency'; fields: Record<string, string> };
  /** Fields deliberately absent from the template, each under a named reason. */
  excluded: { reason: string; fields: string[] }[];
};

/**
 * Plumbing every table carries: surrogate key, tenancy, FK parents, timestamps, soft-delete. None of it
 * is employee INFORMATION — it is how a row is stored, and an import file has no business carrying it.
 */
const PLUMBING = 'row plumbing (surrogate key / tenancy / parent FK / timestamps / soft-delete), not employee information';

/** 524303d9 (ADR-0157) — written only by an import revert (`app.employment_void`), never by a file. */
const VOID_REASON = 'void state of an employment created in error by an import — written only by that import\'s Revert (ADR-0157), never by a spreadsheet';
/** 9b274b7b3 (staged employee import, migration 5010) — the marker the background import's worker sets on the rows it
 *  stages and its activation/discard clears; never carried by a file. */
const STAGED_IMPORT_REASON = 'staged-import marker: set by the background import worker on the rows it stages and cleared by that import\'s activation or discard (migration 5010), never by a spreadsheet';
/**
 * 524303d9 — import columns that write a persisted field under another name, or several columns into one field:
 * the EPF Category is the election mapped onto epfMode and its figures, HRDF's tri-state is subjectToHrdf, every
 * child-relief grid cell writes the one childReliefTable document, and "Same as permanent address" copies the
 * permanent columns into the correspondence fields (it has no stored value of its own).
 */
const PROJECTED_WRITER_FIELDS: Record<string, string> = { epfUiMode: 'epfMode', hrdfSubject: 'subjectToHrdf' };
const ALSO_CLAIMED = new Set<string>(['correspondence_same_as_permanent']);

const REGISTRY: Record<string, RegistryTable> = {
  // ───────────────────────────────── person — Profile tab ─────────────────────────────────
  person: {
    table: person,
    sheet: 'employee',
    covered: {
      fullName: 'full_name',
      primaryEmail: 'email',
      phone: 'phone',
      // r253 — the home address. The Contact & Address card writes the PERMANENT block (the legacy flat
      // block below is retained for rollback only), so that is where the imported address lands.
      permanentAddressLine1: 'address_line_1',
      permanentAddressLine2: 'address_line_2',
      permanentAddressLine3: 'address_line_3',
      permanentPostcode: 'postcode',
      permanentCity: 'city',
      permanentState: 'state',
      permanentCountry: 'country',
    },
    excluded: [
      { reason: PLUMBING, fields: ['id', 'tenantId', 'createdAt'] },
      { reason: VOID_REASON, fields: ['voidedAt', 'voidedIcNumber'] },
      { reason: STAGED_IMPORT_REASON, fields: ['importPendingAttemptId'] },
      {
        reason:
          'derived, never keyed: date of birth is autofilled from the IC by the importer itself (b9fd8fd5), so a column for it would let a file contradict the identity number beside it',
        fields: ['dateOfBirth'],
      },
      {
        reason:
          'legacy free-text address block, no longer rendered or written by any screen (b4682879 backfilled it into the permanent block) — importing into it would write somewhere nothing reads',
        fields: ['address', 'addressLine1', 'addressLine2', 'addressLine3', 'postcode', 'city', 'state', 'country'],
      },
      {
        // 72fca31d (r332, migration 0485) — NOT a fact about the person, and it must never be keyed.
        // It is the CLAIM "this approved Marriage Leave request wrote the marital status that is stored
        // now", and it is what makes the reversal safe: cancelling an approved Marriage Leave puts the
        // status back only when this column still points at that request. Every other writer of
        // `maritalStatus` NULLs it through one shared helper, so "a status a human set by hand is never
        // reverted" is structural rather than inferred. An import column would let a file assert that
        // claim about a leave request it has no relationship with — and a day-one load, by definition,
        // has no approved leave behind it.
        reason:
          'internal provenance pointer, not a person fact: it names the approved Marriage Leave request that set the current marital status, and is written only by the approval machinery (72fca31d). A file that could key it would be asserting a cause that does not exist',
        fields: ['maritalStatusSourceRequestId'],
      },
      {
        reason:
          'second address block for post that goes somewhere other than home; the template carries ONE address because that is what the request asked for — add these columns when a customer actually maintains both',
        fields: [
          'correspondenceAddressLine1',
          'correspondenceAddressLine2',
          'correspondenceAddressLine3',
          'correspondencePostcode',
          'correspondenceCity',
          'correspondenceState',
          'correspondenceCountry',
          'correspondenceMobilePhone',
          'correspondenceHomePhone',
        ],
      },
      {
        reason:
          'personal-details fields the Profile tab maintains after hire; genuinely importable and the next columns to add, but out of the approved scope for this round (passport / address / emergency contact / probation / notice / superior / family)',
        fields: [
          'homePhone',
          'gender',
          'maritalStatus',
          'firstName',
          'lastName',
          'preferredName',
          'salutation',
          'religion',
          'race',
          'nationality',
          'personalEmail',
        ],
      },
      {
        reason:
          'ADR-0029 concurrent-employment setting chosen per person AFTER their employments exist — it names an employment id, which no row of a creation file can yet refer to',
        fields: ['designatedPaymasterEmploymentId'],
      },
    ],
  },

  // ─────────────────────────────── employment — Employment tab ───────────────────────────────
  employment: {
    table: employment,
    sheet: 'employee',
    covered: {
      companyId: 'company',
      gradeId: 'job_grade',
      employeeCode: 'employee_code',
      hiredOn: 'hired_on',
      // r253 — probation. `provisionalEndOn` IS the probation end date for a full-time hire (see the
      // column's own comment); it is the one hireEmployee accepts, so that is the one the file writes.
      provisionalEndOn: 'probation_end_date',
      probationMonths: 'probation_months',
      probationDays: 'probation_days',
      confirmationDate: 'confirmation_date',
      // r253 — notice period. The contractual policy pair the Employment tab maintains.
      resignationNoticeMonths: 'resignation_notice_months',
      resignationNoticeDays: 'resignation_notice_days',
    },
    excluded: [
      { reason: PLUMBING, fields: ['id', 'tenantId', 'personId', 'createdAt'] },
      { reason: VOID_REASON, fields: ['voidedAt', 'voidedBy', 'voidReason', 'voidedImportAttemptId', 'voidedEmployeeCode'] },
      { reason: STAGED_IMPORT_REASON, fields: ['importPendingAttemptId'] },
      // Board 511aa74a — the Rehired period link is set only by the Rehired command (a database guard refuses any other writer).
      { reason: 'set only by the Rehired movement (core/rehire.ts) under the 5695 link guard; an import can never link or relink employment periods', fields: ['rehiredFromEmploymentId'] },
      { reason: 'HR-only guarded data classification is changed through setEmploymentTestRecord; workbooks and generic imports cannot change it.', fields: ['isTestRecord'] },
      {
        reason:
          'the employment-review workflow reads this column and nothing in the product writes it — an import must not be the only writer of a field HR cannot see or correct afterwards',
        fields: ['probationEndDate'],
      },
      {
        // 44bc1c33 (r306). The reporter DID ask for a bulk path ("bulk assignment/import where required"),
        // so this exclusion is a not-yet, not a never — and it is deliberately not this template.
        //
        // A card id is refused when it collides with another employee's card, employee_code OR ic
        // (core/attendance-card.ts `assertCardIdFree`), because `importAttendancePunches` builds all three
        // into one flat lookup and a collision posts one person's attendance onto another. That rule lives
        // in the service, not in a constraint, so a template column writing `card_id` straight into the row
        // would be a SECOND write path with the rule missing — silently mis-attributing attendance, which
        // feeds overtime, which is pay. A bulk path has to go through the same service and report its
        // clashes the way the punch import already reports unmatched refs; that is its own piece of work.
        reason:
          'assigned on Attendance › Card Assignment (or the employee’s Attendance tab), where the cross-column collision refusal lives — a template column would be a second write path without that rule, and a card colliding with another employee’s code or IC posts their attendance onto the wrong person',
        fields: ['cardId'],
      },
      {
        reason:
          'exit data. A day-one import creates ACTIVE employees; a file that could also terminate them would make one upload capable of ending a workforce',
        fields: [
          'terminatedOn',
          'terminationType',
          'terminationReason',
          'terminationReasonCode',
          'terminationNoticeDays',
          'resignationDate',
          'tenderResignationDate',
          'lastWorkingDate',
          'blacklistedAt',
          'blacklistReason',
        ],
      },
      {
        reason:
          '80f9d462: the moment a last day was recorded, written by the database itself (migration 11170) whenever one is recorded, moved or taken back, by an import too. A file that could state it would choose the leave rule that counts for the employee',
        fields: ['endRecordedAt'],
      },
      {
        reason:
          'the redesigned value+unit period pair (955c7de4) alongside the month/day columns this file carries; importing BOTH shapes of the same period would let one file state two different probation lengths',
        fields: [
          'probationValue',
          'probationUnit',
          'extendedProbationValue',
          'extendedProbationUnit',
          'noticeBeforeConfirmationValue',
          'noticeBeforeConfirmationUnit',
          'noticeAfterConfirmationValue',
          'noticeAfterConfirmationUnit',
          'shortNoticeMonths',
          'shortNoticeDays',
        ],
      },
      {
        reason:
          'set by a movement, not by data entry: a probation extension and its recomputed confirmation date are produced by the Movement module and are derived from what it records',
        fields: ['extendedConfirmationDate', 'finalConfirmationDate'],
      },
      // 2260a06b — contract_start_date / contract_end_date / contract_remark and internship_end_date are import
      // columns (descriptor writer employment-info), so they are covered above, not excluded.
      {
        reason:
          'company transfer / rehire date maintained by a movement, never at creation (it is seeded equal to the group join date this file already carries)',
        fields: ['joinDate'],
      },
      {
        reason:
          'operational configuration chosen per employee after hire (calendar, shift, payroll policy, geofencing, cost split, payment method) — configuration, not employee information, and each has its own screen',
        fields: [
          'workState',
          'holidayGroupId',
          'payrollPolicyId',
          'defaultShiftId',
          'shiftType',
          'costAllocation',
          'geofencingEnabled',
          'geofenceRadiusM',
          'attendancePhotoSetting',
          'paymentMethod',
        ],
      },
      {
        // 870b79e2 (r277, migration 0464) — the Schedule Group. Reason UPDATED by f513ec02 (r281), which
        // built the assignment screen and the reverse check the old wording said were missing; the
        // EXCLUSION is unchanged and was not revisited in that item.
        reason:
          'Schedule Group: the direct sibling of holidayGroupId and payrollPolicyId above and excluded for the same reason — operational configuration chosen per employee after hire, with its own screen (Personnel → Attendance → Schedule Group, f513ec02) rather than a column on the day-one load. r277\'s second reason — that an import column would be this field\'s first and only writer, bypassing a refusal that only ran on SHIFT assignment — no longer holds: core/roster.ts setEmploymentScheduleGroup now runs the same refusal from the GROUP side, against the shift the employee is already on. Adding the column is therefore a question that can be reopened on its merits; this file is where the answer is recorded, and today the answer is still no.',
        fields: ['attendanceRuleId'],
      },
      {
        reason:
          'free-text organisation dimensions (v1 has no master data behind them) — a template offering values it cannot validate is exactly the drift this file exists to stop',
        fields: [
          'orgBranch',
          'orgDivision',
          'orgRegion',
          'orgLine',
          'orgSection',
          'orgTeam',
          'orgBase',
          'employmentCategory',
        ],
      },
    ],
  },

  // ──────────────── assignment — the effective-dated placement created at hire ────────────────
  assignment: {
    table: assignment,
    sheet: 'employee',
    covered: {
      departmentId: 'department',
      businessUnitId: 'business_unit',
      positionId: 'position',
      costCenterId: 'cost_center',
      employmentType: 'employment_type',
    },
    excluded: [
      {
        reason: PLUMBING,
        fields: ['id', 'tenantId', 'employmentId', 'createdAt', 'recordedAt', 'supersededAt'],
      },
      {
        reason:
          'the effective-dating itself — the hire date this file already carries opens the first assignment, and a creation file has no later version to close',
        fields: ['validFrom', 'validTo'],
      },
      {
        reason:
          'resolved from the employee row rather than keyed twice: the assignment company is the row company, and one file may not state two',
        fields: ['companyId'],
      },
      {
        reason:
          'placement dimensions the Organisation Assignment card maintains after hire; importable, but out of the approved scope for this round',
        fields: ['locationId'],
      },
    ],
  },

  // ─────────────── employee_statutory_my — Bank & Statutory + Passport (MY pack) ───────────────
  employeeStatutoryMy: {
    table: employeeStatutoryMy,
    sheet: 'employee',
    covered: {
      icNumber: 'ic_number',
      epfNumber: 'epf_number',
      socsoNumber: 'socso_number',
      taxNumber: 'tax_number',
      taxCategory: 'tax_category',
      numChildren: 'num_children',
      eisEligible: 'eis_eligible',
      isResident: 'is_resident',
      epfCitizenship: 'epf_citizenship',
      bankName: 'bank_name',
      bankAccountNo: 'bank_account_no',
      // r253 — Passport Information.
      passportNumber: 'passport_number',
      passportIssueDate: 'passport_issue_date',
      passportExpiryDate: 'passport_expiry_date',
      passportIssuingCountry: 'passport_issuing_country',
    },
    excluded: [
      { reason: PLUMBING, fields: ['id', 'tenantId', 'personId', 'createdAt', 'updatedAt'] },
      { reason: 'Bank payee residency is an explicit bank-file arrangement choice on the Bank Information card; never inferred from tax residency or employee citizenship by the employee import.', fields:['bankPayeeResidency'] },
      { reason: 'Detailed circumstance is an explicit Personnel tax choice; the numeric import remains legacy. Applicability epoch is assigned by that owner, never by a spreadsheet.', fields: ['taxCircumstance','taxApplicabilityEpoch'] },
      {
        reason:
          'passport detail beyond the trio + issuing country: a free-text remark and the CP39 country CODE, which HR picks by hand precisely because it is not derivable from the country name (e4b541c6)',
        fields: ['passportRemark', 'passportIssuingCountryCode', 'oldIcNumber'],
      },
      {
        reason:
          'per-scheme statutory overrides and employer-bears switches — each one changes what an employee is PAID, so it is an explicit decision on the Statutory card, never a spreadsheet cell nobody reads',
        fields: [
          'socsoCategory',
          'eisCategory',
          'subjectToSocso',
          'subjectToSkbbk',
          'employerBearsSocso',
          'employerBearsEis',
          'employerBearsSkbbk',
          'employerBearsEpf',
          'employerBearsTax',
          'subjectToHrdf',
          'epfMode',
          'epfEmployeeRate',
          'epfEmployerRate',
          // Item 70b14723 — the TYPED monthly EPF amounts and the operator's reason for them. They belong to
          // this block's reason more sharply than anything else in it: a spreadsheet cell nobody reads would
          // decide, per employee, a contribution figure that OVERRULES the KWSP Third Schedule and can lawfully
          // sit below it. The approved plan says so in as many words ("No column for this in the employee
          // spreadsheet import"). It is a known gap, stated rather than papered over: an employer onboarding a
          // hundred grandfathered members keys them one at a time on the Statutory card.
          'epfEmployeeAmount',
          'epfEmployerAmount',
          'epfManualReason',
          'taxResidency',
        ],
      },
      {
        reason:
          'TP3 opening balances — prior-employer year-to-date figures loaded by the payroll history import (4157a498), which is the file that carries a year of numbers',
        fields: ['tp3Year', 'tp3NetRemuneration', 'tp3EpfClaimed', 'tp3PcbPaid', 'tp3ZakatPaid'],
      },
      {
        // 20837372 — DELIBERATELY ITS OWN ENTRY, NOT APPENDED TO THE FOUR ABOVE, because their reason is
        // not true of this one. Those four are also loaded by the payroll history import; `tp3_lp` is
        // FORM-ONLY. It is derived by `deriveAccumulatorSeed` from Form TP3's Section D and written by
        // `projectSeedOntoStatutory` in the same transaction as the form — there is no hand-entry path at
        // all. An import column would make a second writer for a figure that feeds ∑LP straight into the
        // PCB formula (LHDN 2026 MTD spec, printed p.22), and two writers for one statutory figure is how
        // the two disagree. The consequence is recorded as a known gap: an employer adopting mid-year
        // cannot key a previous ∑LP without a TP3 form, which is the intended shape.
        reason:
          'TP3 accumulated allowable deductions (∑LP) — derived from the submitted Form TP3 Section D and written only by that save; form-only by design, so an import column would be a second writer for one statutory figure',
        fields: ['tp3Lp'],
      },
      {
        // 1785b766 — ITS OWN ENTRY AGAIN, for the same reason `tp3Lp` has one and one more of its own.
        // It is form-only and derived (Form TP3 Section C2 → `deriveAccumulatorSeed` → the same
        // `projectSeedOntoStatutory` transaction), so an import column would be a second writer. AND it
        // is not a figure a person can key at all: it is a MAP from PCB exemption code to amount, whose
        // keys come from a country pack's `MY_PCB_EXEMPTION_CODES`. A spreadsheet cell carrying it would
        // be a hand-typed code name deciding how much annual tax exemption an employee still has — the
        // exact failure the ticket that asked for this feature demonstrated, by writing `PCB_CHILS_CARE`.
        // Known gap, stated rather than papered over: an employer adopting mid-year cannot key a previous
        // employer's exemption usage without recording the TP3 form, which is the intended shape.
        reason:
          'TP3 per-code exemption usage — a code→amount MAP derived from Form TP3 Section C2 and written only by that save; form-only by design, and a hand-typed exemption code in a bulk file would silently decide how much annual exemption an employee has left',
        fields: ['tp3ExemptionUsed'],
      },
      {
        reason:
          'zakat election (ADR-0058) — an employee opt-in with its own card, method and effective dates; not day-one identity data',
        fields: [
          'zakatActive',
          'zakatState',
          'zakatMethod',
          'zakatPercent',
          'zakatFixed',
          'zakatEffectiveFrom',
          'zakatEffectiveTo',
        ],
      },
      {
        reason:
          'third-party payee override (ef720d3a): salary paid into someone else`s account is a banking exception that must be arranged deliberately, not switched on by a column in a bulk file',
        fields: ['enableCustomHolderName', 'customHolderName', 'enableCustomHolderId', 'customHolderId'],
      },
      {
        reason:
          'PCB relief detail derived from, or confirmed against, the Family register the family sheet already loads (child relief mode / grid) or flagged on the Statutory card (OKU)',
        fields: ['childReliefMode', 'childReliefTable', 'disabledIndividual', 'disabledSpouse'],
      },
    ],
  },

  // ───────────────────────────── compensation — Payroll tab ─────────────────────────────
  compensation: {
    table: compensation,
    sheet: 'employee',
    covered: {
      basicSalary: 'basic_salary',
      monthlyAllowance: 'monthly_allowance',
      payMode: 'pay_mode',
      paymentTerm: 'payment_term',
      rateAmount: 'rate_amount',
      // r369 (item eb949191) — MOVED OUT OF `excluded`, AND THE CLAIM IT USED TO CARRY IS QUOTED HERE
      // VERBATIM so the reversal is legible rather than silent. It read:
      //
      //   'the reason for a salary CHANGE (87c82b18). A hire has no previous salary to explain, and
      //    every imported row would carry the same word'
      //
      // Both halves were true of the field's only use at the time and are false of its second one. Since
      // eb949191 a remark is ALSO the confirmation that a basic salary of zero is deliberate — a fact
      // about the record being created, not about a change to a previous one, and a day-one Director paid
      // quarterly fees has exactly that to explain. Nor would every row carry the same word: the column
      // is optional and the sample template leaves it blank on both rows, because only a row whose basic
      // amount is zero is refused without it.
      remarks: 'salary_remarks',
    },
    excluded: [
      {
        reason: PLUMBING,
        fields: ['id', 'tenantId', 'employmentId', 'createdAt', 'recordedAt', 'updatedAt', 'supersededAt'],
      },
      {
        reason:
          'the effective-dating itself — a hire`s first salary record starts on the hire date this file already carries and has no successor to close',
        fields: ['validFrom', 'validTo'],
      },
      {
        reason: 'single-currency product today; the column exists for a later multi-currency slice',
        fields: ['currency'],
      },
    ],
  },

  // ───────────────── person_emergency_contact — Emergency Contact card ─────────────────
  personEmergencyContact: {
    table: personEmergencyContact,
    sheet: 'employee',
    covered: {
      fullName: 'emergency_contact_name',
      relationship: 'emergency_contact_relationship',
      mobilePhone: 'emergency_contact_phone',
      homePhone: 'emergency_contact_home_phone',
      address: 'emergency_contact_address',
    },
    excluded: [
      { reason: PLUMBING, fields: ['id', 'tenantId', 'personId', 'createdAt', 'updatedAt', 'archivedAt'] },
      {
        reason:
          'the register holds SEVERAL contacts ranked primary / secondary / other; one employee row can carry one of them, and the importer files it as Primary — a second contact is maintained on the card',
        fields: ['priority'],
      },
      { reason: 'free-text note on the contact, with nothing in a day-one file to put in it', fields: ['remarks'] },
    ],
  },

  // ──────────────────────── employee_dependent — the FAMILY sheet ────────────────────────
  employeeDependent: {
    table: employeeDependent,
    sheet: 'family',
    covered: {
      fullName: 'full_name',
      relationship: 'relationship',
      dateOfBirth: 'date_of_birth',
      gender: 'gender',
      icOrPassport: 'ic_or_passport',
      passportNumber: 'passport_number',
      phone: 'phone',
      isBeneficiary: 'is_beneficiary',
      remarks: 'remarks',
    },
    excluded: [
      { reason: PLUMBING, fields: ['id', 'tenantId', 'personId', 'createdAt', 'updatedAt', 'archivedAt'] },
      {
        reason:
          'spouse-only employment detail maintained on the Family card (occupation, employer, marriage date and status) — a second block of columns that would be blank for every child and parent row',
        fields: [
          'occupation',
          'companyName',
          'employerAddress',
          'marriageDate',
          'marriageStatus',
          'spouseWorking',
          'residentialAddress',
        ],
      },
      {
        reason:
          'child-only education detail (student flag, school, level, country) maintained on the Family card, and blank for every non-child row',
        fields: ['isStudent', 'schoolName', 'studyLevel', 'studyCountry'],
      },
      {
        reason:
          'per-child PCB relief configuration (6c635212) — it changes what the employee is TAXED, and the benefits-vs-tax firewall means HR confirms it on the card rather than importing it',
        fields: ['childReliefCategory', 'childTaxRelief', 'childReliefPercentage'],
      },
      {
        reason:
          'a family member who has died is recorded on the card when it happens; a day-one intake of a workforce does not begin with it',
        fields: ['isDeceased', 'deceasedOn'],
      },
    ],
  },

  employeeQualification: {
    table: employeeQualification,
    sheet: 'qualification',
    covered: {},
    excluded: [{ reason: PLUMBING, fields: ['id', 'tenantId', 'employmentId', 'createdAt', 'updatedAt', 'archivedAt'] }],
  },

  // ──────────────────── reporting_line — the Direct Superior edge ────────────────────
  reportingLine: {
    table: reportingLine,
    sheet: 'employee',
    covered: {
      managerEmploymentId: 'direct_superior',
    },
    excluded: [
      { reason: PLUMBING, fields: ['id', 'tenantId', 'createdAt', 'recordedAt', 'supersededAt'] },
      {
        reason:
          'the subordinate IS the employee row the column sits on — naming it again would let a row point the edge at somebody else',
        fields: ['subordinateEmploymentId'],
      },
      {
        reason:
          'the Direct Superior field is the administrative line and always has been (dce55aff); functional / project / dotted / delegate lines are not maintainable from any screen either',
        fields: ['lineType'],
      },
      {
        reason:
          'the edge opens on the employee`s hire date and stays open — a creation file has no history to date and no window to close',
        fields: ['validFrom', 'validTo'],
      },
      {
        reason:
          'approval-delegation fields (reason + org coverage) that belong to `delegate` edges only, which this column never creates',
        fields: ['reason', 'scopeCompanyId', 'scopeBusinessUnitId', 'scopeDepartmentId'],
      },
    ],
  },
};

// Only declared canonical writers claim new fields. Unknown writer fields remain visible failures;
// they are not silently filtered to match the schema. Legacy emergency projections are mapped above.
const WRITER_TABLE: Record<string, string> = {
  'person-profile': 'person', 'person-compliance': 'person', 'employment-info': 'employment',
  operational: 'employment', dependent: 'employeeDependent', bank: 'employeeStatutoryMy',
  ic: 'employeeStatutoryMy', passport: 'employeeStatutoryMy', 'statutory-registration': 'employeeStatutoryMy',
  statutory: 'employeeStatutoryMy',
};
for (const field of PERSONNEL_FIELDS) {
  const spec = field.import;
  // 0db97f14 — update-only columns belong to a section contract only; 524303d9 adopted every Bank & Statutory one.
  if (spec.column && spec.writer && field.owner !== 'emergencyContact' && !spec.updateOnly) {
    const tableName = WRITER_TABLE[spec.writer];
    if (!tableName || !spec.writerField) throw new Error(`Unaccounted Personnel writer: ${field.id}`);
    const schemaField = PROJECTED_WRITER_FIELDS[spec.writerField] ?? spec.writerField;
    if (REGISTRY[tableName].covered[schemaField]) ALSO_CLAIMED.add(spec.column);
    else REGISTRY[tableName].covered[schemaField] = spec.column;
  }
  if (spec.register) {
    const tableName = spec.register.kind === 'qualification' ? 'employeeQualification' : 'personEmergencyContact';
    const entry = REGISTRY[tableName];
    entry.registerCovered ??= { sheet: spec.register.kind, fields: {} };
    entry.registerCovered.fields[spec.register.writerField] = spec.register.column;
  }
}
// 524303d9 — single-value hire-time settings written by their owners in the hire transaction.
REGISTRY.employment.covered.attendanceRuleId = 'schedule_group';
REGISTRY.employment.covered.payrollPolicyId = 'payroll_policy';
for (const entry of Object.values(REGISTRY)) {
  const imported = new Set([...Object.keys(entry.covered), ...Object.keys(entry.registerCovered?.fields ?? {})]);
  entry.excluded = entry.excluded.map(group => ({ ...group, fields: group.fields.filter(field => !imported.has(field)) }))
    .filter(group => group.fields.length > 0);
}

describe('2983802f · the import template cannot drift from the employee record', () => {
  describe.each(Object.entries(REGISTRY))('%s', (tableName, entry) => {
    const actual = Object.keys(getTableColumns(entry.table));
    const covered = [...new Set([...Object.keys(entry.covered), ...Object.keys(entry.registerCovered?.fields ?? {})])];
    const excluded = entry.excluded.flatMap((g) => g.fields);

    it('every field is either carried by an import column or excluded with a named reason', () => {
      const accountedFor = new Set([...covered, ...excluded]);
      const unaccounted = actual.filter((f) => !accountedFor.has(f));
      expect(
        unaccounted,
        `${tableName}: these employee fields are neither carried by an import column nor excluded with a ` +
          `reason. Add a column to lib/import-schema.ts, or add the field to this file's exclusions with ` +
          `one line saying why the template does not carry it.`,
      ).toEqual([]);
    });

    it('no entry names a field that no longer exists (a rename or a drop must not go unnoticed)', () => {
      const real = new Set(actual);
      const stale = [...covered, ...excluded].filter((f) => !real.has(f));
      expect(stale, `${tableName}: these entries name columns that are not on the table any more`).toEqual([]);
    });

    it('no field is listed twice', () => {
      const all = [...covered, ...excluded];
      const dupes = all.filter((f, i) => all.indexOf(f) !== i);
      expect(dupes, `${tableName}: listed under two headings`).toEqual([]);
    });

    it('every covered field names an import column the template actually offers', () => {
      const sheet = SHEETS[entry.sheet];
      const dangling = Object.entries(entry.covered).filter(([, col]) => !sheet.has(col));
      expect(
        dangling,
        `${tableName}: these fields claim an import column that is not in ` +
          `${entry.sheet === 'family' ? 'DEPENDENT_IMPORT_COLUMNS' : 'IMPORT_COLUMNS'}`,
      ).toEqual([]);
      if (entry.registerCovered) {
        const register = entry.registerCovered;
        expect(Object.entries(register.fields).filter(([, column]) => !SHEETS[register.sheet].has(column)),
          `${tableName}: register fields must name real register columns`).toEqual([]);
      }
    });

    it('every exclusion carries a real reason, not a placeholder', () => {
      for (const group of entry.excluded) {
        expect(group.fields.length, `${tableName}: an exclusion group with no fields`).toBeGreaterThan(0);
        // Long enough to be a sentence. "TODO" / "n/a" / "later" cannot pass.
        expect(group.reason.length, `${tableName}: "${group.reason}" is not a reason`).toBeGreaterThan(40);
      }
    });
  });

  it('every import column carries a field — a column with nothing behind it is drift in the other direction', () => {
    const claimed: Record<Sheet, Set<string>> = { employee: new Set(), family: new Set(), qualification: new Set(), emergency: new Set() };
    for (const entry of Object.values(REGISTRY)) {
      for (const col of Object.values(entry.covered)) claimed[entry.sheet].add(col);
      if (entry.sheet === 'employee') for (const col of ALSO_CLAIMED) claimed.employee.add(col);
      if (entry.registerCovered) for (const col of Object.values(entry.registerCovered.fields)) claimed[entry.registerCovered.sheet].add(col);
    }
    for (const sheet of Object.keys(SHEETS) as Sheet[]) {
      const links = sheet === 'employee' ? [] : ['employee_code', 'record_id'];
      expect([...SHEETS[sheet]].filter(column => !claimed[sheet].has(column) && !links.includes(column)),
        `${sheet}-sheet columns that map to no persisted Personnel field`).toEqual([]);
    }
  });

  it('the seven fields the reporter named as absent are now carried', () => {
    // Named individually rather than as a count, so a future edit that drops one is a failure that says
    // WHICH ask was dropped. These are exactly the gaps item 2983802f reported.
    expect(EMPLOYEE_SHEET.has('passport_number'), 'passport').toBe(true);
    expect(EMPLOYEE_SHEET.has('address_line_1'), 'address').toBe(true);
    expect(EMPLOYEE_SHEET.has('emergency_contact_name'), 'emergency contact').toBe(true);
    expect(EMPLOYEE_SHEET.has('probation_months'), 'probation').toBe(true);
    expect(EMPLOYEE_SHEET.has('resignation_notice_months'), 'notice period').toBe(true);
    expect(EMPLOYEE_SHEET.has('direct_superior'), 'direct superior').toBe(true);
    expect(FAMILY_SHEET.has('relationship'), 'family').toBe(true);
  });
});
