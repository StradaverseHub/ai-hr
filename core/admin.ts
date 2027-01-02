import { saveCompanyDisplayGroupTx } from './company-display-group';
import { assertAdminDelete, assertAdminForCompanyTx } from './admin-delete-guard';
import { enqueueLeaveA2cJobTx } from './leave-cohort-job';
import {deriveCompanyOrganisationTx} from './company-organisation';
import { tenantMutation } from '../db/tenant-mutation';
/**
 * Admin / setup services — org structure, leave config, and role management.
 * Each mutation runs via withTenant and appends a domain event (substrate discipline,
 * ADR-0006). RLS (migration 0002) requires an admin role for these writes.
 */
import { and, desc, eq, getTableColumns, getTableName, inArray, isNotNull, isNull, or, sql, type AnyColumn } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { randomUUID } from 'node:crypto';
import { isAdmin } from '../lib/authz-model';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorDisplayNamesTx } from './actor-display-names';
import { inTenantTransaction } from './tenant-transaction';
import { lockLeaveDependencyConfigurationTx, lockLeaveDependencyConfigurationWaitTx } from './leave-dependency-lock';
import { lockAccessConfigurationWriteTx } from './access-configuration-lock';
import { actorOf, appendEvent } from '../db/events';
import { seededLeaveTypeAiSensitive } from './ai-sensitive-names';
// ADR-0077 slice 5 — the per-company install hook (see createCompany).
import { companyInstallersFor } from './module-activation';
import { CrossCompanyError } from './org';
import { isLeaveColorToken, isLeaveIconKey } from '@/lib/leave-visual-keys';
import { isLeaveCategory, type LeaveCategory } from '../lib/leave-category';
import { leaveTypeStartsReplacingAnnualLeave, replacesAnnualLeaveRefusedFor, type ReplacesAnnualLeaveRefusal } from '../lib/leave-annual-replacement';
import { isCurrencyCode } from '../lib/currencies';
import { ORGANISATION_NAME_DEFAULTS } from '../lib/organisation-names';
import { pgErrorChain, pgSqlState, isDatabaseError } from '../lib/db-error';
// f1bbc572 — the tokens a label refusal may travel as, so the client can say it in the reader's language
// instead of forwarding the driver's SQL. Pure module (the lib/leave-visual precedent above).
import type { LabelErrorToken } from '../lib/label-error-token';
import { visibleLabelIdsCondition, labelCompanyIdsSql, labelUsableByCompany, labelMaintenanceCondition, boundedLabelMaintenanceRows, SYSTEM_LABEL_MAINTENANCE_LIMIT, assertLabelCriteriaCodeTx, setLabelCriteriaBatch, lockLabelCriteriaTx, UnknownLabelError, type LabelCriteriaChange } from './system-labels';
// 1ae7f3ab + 4fdb69b2 — the ONE declaration of what references a leave type: what goes with it. Whether it may go at all
// is core/leave-type-delete.ts (a32e894e revision 4), which the Delete dialog asks too.
import { configReferrers } from './leave-type-refs';
import {
  evaluateLeaveTypeDeleteTx, leaveTypeReceivesReplacementCreditTx, LeaveTypeDeleteBlockedError, LeaveTypeGoneError, LeaveTypeJustUsedError, LeaveTypeReplacementInUseError,
} from './leave-type-delete';
// ba72bef2 — the approval workflow a leave type chooses: who may choose, and what may be chosen.
import { assertMayChooseLeaveTypeWorkflow, checkLeaveTypeWorkflowChoiceTx } from './leave-type-workflow';
import { checkLeaveTypeReasonChoiceTx, copyLeaveTypeReasonsTx, writeLeaveTypeReasonsTx, type LeaveTypeReasonChoice } from './leave-type-reasons';
import { cascadedReferrers, companyDeleteBlockSqlText } from './company-refs';
import { isCompanyDeleteBlock, type CompanyDeleteBlock } from '../lib/company-delete';
import { isLoginBlocked } from './employment-status';
import { currentEmployeeCode } from '../lib/current-employee-code';
import {
  isValidMonthDay,
  // 6e9a126e — the write-time band validator, moved into the pure module (beside `isWellFormedBands`, the
  // defensive resolver whose ceiling it must match) so the three writers — leave_policy here, and
  // entitlement_template's create and update — share ONE definition. `isWellFormedBands` and
  // `MAX_SERVICE_BANDS` left this file's import list with it: they were only ever used INSIDE the
  // validator, and an unused import of the constant is how a second literal creeps back in.
  validateServiceBands,
  todayInKualaLumpur,
  STATUTORY_APPLY_CODES,
  // Edit Leave Type Code (a7194511): EMERGENCY joins the statutory codes as a LOCKED code — its literal
  // is the semantic key the leave engine splits emergency leave on, so it must never be renamed.
  // 65f466e2: the codes are now only the FALLBACK for an unclassified row; the roles below are the real
  // test, because a tenant's statutory types are rarely coded the way the pack seeds them.
  EMERGENCY_LEAVE_CODE,
  STATUTORY_APPLY_ROLES,
  // r301 (83511d3b) — role-first identity, for the Replacement Leave auto-approve refusal.
  leaveTypeIs,
  type AccrualConfig,
  type DayTypeInclusion,
  type LeaveEligibility,
  type ProbationEligibility,
  PROBATION_ELIGIBILITY_VALUES,
  // Leave Year Type override (e1a51aea, extended by f3a64d90): the closed { a2a, c2c, a2c } live-value set
  // for year_cycle_override, plus the a2c first-year correction fired when the override moves to/from a2c.
  LEAVE_YEAR_CYCLE_OVERRIDES,
  A2C_OVERRIDE,
  // 2e1666ba Part 3 — the Event / Lifetime Quota cycle and the roles it is refused for.
  EVENT_CYCLE_OVERRIDE,
  eventCycleRefusedFor,
  reprojectA2cEntitlement,
  type LeaveYearCycleOverride,
  // Feedback b81d3c52 — the Rounding Method value set persisted on `leave_policy.accrual`.
  type LeaveRoundingMethod,
  // 8fec719e — the TWO methods an administrator may now choose, plus the single authority on what is wrong
  // with a custom rounding table. `roundingBandErrors` is the same function the editor draws its live
  // warnings from, so a table the screen calls valid can never be refused here for a reason it did not show.
  isUserRoundingMethod,
  roundingBandErrors,
  type RoundingBand,
  type RoundingBandProblem,
  // 8fec719e — the same engagement test applyLeaveTypeRules uses, so the writer can refuse to leave a type
  // "unruled" by a rounding change (see the guard in setLeaveTypeRules).
  hasAnyLeaveTypeRule,
  // ad9cb5c5 — the closed period vocabulary for max_days_period, shared with the enforcement side so the
  // write-time validator and the resolver cannot drift on what a savable period is (the isUserRoundingMethod
  // precedent immediately above).
  APPLICATION_LIMIT_PERIODS,
  type ApplicationLimitPeriod,
  type ServiceBand,
  // r299 (3de1453a) — the ONE predicate for "is this the Annual Leave" (role first), and the engine's earned-method
  // family. 54667f1a: whether a type may earn over the year is asked of lib/leave-earning.ts, as the engine asks it,
  // so the editor can never save a combination a run reads differently.
  isEarnedAccrualType,
  isEarnedMethod,
  leaveEarningColumns,
  type LeaveTypeRole,
} from './leave';
// Override Leave Application (56910869): the write validator reads the SAME vocabulary the engine acts on,
// so a rule that saves is exactly a rule that fires.
import {
  activeEmergencyTypeOf,
  LeaveEmergencyOfferError,
  normalizeLeaveOverrideRules,
  validateLeaveOverrideRules,
  withEmergencyLeaveOffer,
  type LeaveOverrideRule,
} from './leave-override';
import { countryPacks, packFor } from '../localization/registry';
import { NON_STATUTORY, resolveCompanyTier } from './company-tier';
import { statesForCountries } from './state-vocabulary';
import { ORG_ASSIGNMENT_CRITERIA } from './leave-org-criteria';
import { MARITAL_STATUSES } from './profile';
// d272834b — the eligibility picker's GENDER options, now shared with the gate (core/leave.ts) and the
// picker itself. See the note above ELIGIBILITY_GENDER_OPTIONS below.
import { ELIGIBILITY_GENDERS } from '../lib/person-vocabulary';
import {
  appUser,
  assignment,
  businessUnit,
  company,
  companyLogo,
  costCenter,
  department,
  domainEvent,
  employment,
  holiday,
  holidayGroup,
  employmentHolidayCalendar,
  holidayGroupHoliday,
  entitlementTemplate,
  jobGrade,
  leaveApprovalPolicy,
  leaveApprovalRule,
  leaveRequest,
  leaveType,
  location,
  payrollCycle,
  person,
  position,
  roleAssignment,
  tenantModule,
} from '../db/schema';
// Organization Module — Automatic Payroll Cycle Assignment (361e3b15): the admin Add-company path now seeds
// the standard cycle catalog (the seed the account-setup / provisioning paths already run) so a company is
// payroll-ready the moment it is created, and stores its default cycle by name. Imported through the pack
// FACADE, not `./payroll-cycle` directly (ADR-0080 D9, test/payroll-pack-drift.test.ts): this is a new
// cross-module consumer, and the ratchet allowlist only ever shrinks.
import { DEFAULT_PAYROLL_CYCLES, seedPayrollCycleCatalog } from '../packs/payroll/service';
import { applyLeavePayrollEffectsTx, lockPayrollForLeavePaidSettingTx } from '../packs/payroll/service';
// 9fc1a7ab — the blocking checks (the activation guard below) and the duplicate's table copy.
import { LeavePolicyActivationError, leavePolicyBlockingFindings } from './leave-policy-review';
import { copyEntitlementTablesTx } from './entitlement-template';
import { leaveCreditRegisterLive } from './leave-credit-live';
import { ReplacementLeaveLinkError, followBlockingTablesTx, followingAmongTx, followsReplacementCredit } from './replacement-leave-link';
// 54667f1a — the minimum days per application decides the durations.
import { leaveDurationRuleOf, leaveMinimumOf, NEW_LEAVE_TYPE_MINIMUM, storedDurationsFor } from '../lib/leave-durations';
// ea12f4c1 — Entitlement Type: the one "No Balance" question, and what the save refuses.
import {
  allowsUnpaidAfterEntitlementChange, isLeaveEntitlementType, leaveTypeAllowsUnpaid, leaveTypeHasNoBalance, noBalanceRefusedFor, unpaidLeaveColumns,
  type LeaveEntitlementType,
} from '../lib/leave-entitlement-type';
import { earningNeedsConfirming, earningNotConfirmedError, earningNotInUse, earningRefusedError, earningRefusedFor, earnsOverYear, type LeaveEarningRow } from '../lib/leave-earning';
import { LeaveTypeNoBalanceError, assertEmergencyUnpaidKeptTx, assertNoBalanceAllowedTx } from './leave-no-balance';
// dea9ee30 — a leave type that can no longer be on its Automatic Entitlement Scheduler has it turned off by the same save.
import { onScheduleSql, stopLeaveTypeScheduleTx } from './leave-type-schedule';
import { findReplacementLeaveTypeIdTx } from './toil';

/** The three holiday-calendar KINDS (ADR-0067). 'standard' = official gazette only (no resolver branch);
 *  'extended' = gazette ∪ company ad-hoc; 'custom' = company ad-hoc only (national NOT auto-added). */
export const HOLIDAY_GROUP_ARCHETYPES = ['standard', 'extended', 'custom'] as const;
export type HolidayGroupArchetype = (typeof HOLIDAY_GROUP_ARCHETYPES)[number];
function cleanArchetype(v: string | undefined): HolidayGroupArchetype {
  const s = (v ?? 'standard').trim();
  if (!(HOLIDAY_GROUP_ARCHETYPES as readonly string[]).includes(s))
    throw new Error(`Unknown holiday-calendar kind “${s}”.`);
  return s as HolidayGroupArchetype;
}

/** 66b8f5a8 — Holiday master `holiday_type` (migration 0190): a display/classification tag on the
 *  centralized holiday record. Public = gazetted public holiday (DEFAULT — existing rows), Company = an
 *  employer-declared day, Optional = a day staff may opt into. The resolver never reads it; it is metadata
 *  only, so it never affects working-day / OT arithmetic. */
export const HOLIDAY_TYPES = ['public', 'company', 'optional'] as const;
export type HolidayType = (typeof HOLIDAY_TYPES)[number];
function cleanHolidayType(v: string | undefined): HolidayType {
  const s = (v ?? 'public').trim();
  if (!(HOLIDAY_TYPES as readonly string[]).includes(s)) throw new Error(`Unknown holiday type “${s}”.`);
  return s as HolidayType;
}

/** Thrown when a hard delete is attempted on a referenced record (archive it instead). Pass `message`
 *  to override the default "archive it instead" sentence with a record-specific one. */
export class InUseError extends Error {
  constructor(what: string, message?: string) {
    super(message ?? `This ${what} is in use — archive it instead of deleting.`);
    this.name = 'InUseError';
  }
}

/** a57a182b — why a leave type cannot replace approved Annual Leave (lib/leave-annual-replacement.ts). */
const REPLACES_ANNUAL_REFUSAL: Record<ReplacesAnnualLeaveRefusal, string> = {
  annual: 'Annual Leave cannot replace itself.',
  emergency: 'Emergency Leave is split into other leave types. Set “Replace approved Annual Leave on the same dates” on those.',
  noBalance: 'A No Balance leave type cannot replace approved Annual Leave.',
};

/** A rule value the operator supplied is outside what the engine (and the 0325 CHECK constraints) accept.
 *  Separate from DuplicateError so the caller can distinguish "you typed something impossible" from
 *  "that name is taken" — and so a constraint violation never reaches the operator as an opaque 23514. */
export class LeaveTypeRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LeaveTypeRuleError';
  }
}

export class DuplicateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DuplicateError';
  }
}

/**
 * r224 — the grade code being created is ALREADY HELD BY AN ARCHIVED GRADE.
 *
 * Deliberately NOT a DuplicateError: a duplicate is a dead end ("pick another code"), whereas this one has
 * a correct answer the operator can take — restore the grade that is already there. It therefore carries
 * `archivedId`, so the caller can OFFER that restore rather than just refusing. `job_grade_code_uq` is a
 * PARTIAL index (`WHERE archived_at IS NULL`), so nothing in the database raises 23505 here: without this
 * class the insert simply succeeds and the tenant ends up with two grades sharing one code, which is the
 * duplicate historical record the reporter asked us to prevent.
 */
export class ArchivedGradeCodeError extends Error {
  constructor(
    message: string,
    readonly archivedId: string,
  ) {
    super(message);
    this.name = 'ArchivedGradeCodeError';
  }
}

/** Postgres unique-violation (the 0030 partial unique indexes on the org catalog).
 *  Drizzle wraps the PostgresError, so walk the cause chain for code 23505. */
function isUniqueViolation(e: unknown): boolean {
  let cur = e as { code?: string; cause?: unknown } | null | undefined;
  for (let i = 0; cur && i < 4; i++) {
    if (cur.code === '23505') return true;
    cur = cur.cause as { code?: string; cause?: unknown } | null | undefined;
  }
  return false;
}

/** The constraint/index name behind a 23505 unique violation (walks the same cause chain), so a caller
 *  with more than one unique index on a table (e.g. job_grade code + name) can map each to the right
 *  friendly message. */
function uniqueViolationConstraint(e: unknown): string | undefined {
  let cur = e as { code?: string; constraint?: string; cause?: unknown } | null | undefined;
  for (let i = 0; cur && i < 4; i++) {
    if (cur.code === '23505') return cur.constraint;
    cur = cur.cause as { code?: string; constraint?: string; cause?: unknown } | null | undefined;
  }
  return undefined;
}

/** Trim + collapse internal whitespace; the 0030 indexes are case-insensitive on the result. */
function cleanName(v: string | undefined, label: string): string {
  const s = (v ?? '').replace(/\s+/g, ' ').trim();
  if (!s) throw new Error(`${label} is required`);
  return s;
}

/** 4ec5a940 — the reporter's "Why the change was made" audit column. An OPTIONAL free-text note the admin
 *  may attach to a leave-config change; it is recorded on the DomainEvent payload only (never persisted to
 *  the aggregate row) and rendered by `describePayload`'s `reason` branch. Returns `undefined` for a
 *  blank/whitespace value so the payload key is simply omitted (no empty `reason:` line in the audit UI).
 *  Capped at 500 chars — long enough for a real justification, short enough to keep rows scannable. It is
 *  tenant free-text, not personal/financial data, so it is PDPA-safe to store in cleartext (ADR-0030
 *  Layer-0) — the key name also never collides with the banned-key guard. */
export const REASON_MAX_LEN = 500;
export function normalizeReason(v: string | null | undefined): string | undefined {
  if (v == null) return undefined;
  const s = String(v).replace(/\s+/g, ' ').trim();
  if (!s) return undefined;
  return s.length > REASON_MAX_LEN ? s.slice(0, REASON_MAX_LEN) : s;
}

/**
 * Normalise + validate a leave-type eligibility rule (#25 visibility). Tri-state by the caller:
 *   undefined → caller leaves the column untouched (a name-only rename must NOT clobber a rule);
 *   null / all-blank → returns null (open to all);
 *   populated → returns a sanitised object built from only the three known fields.
 * Because requestLeave reads whatever JSONB is stored, validation lives in core (not just the action):
 * a malformed POST can't land arbitrary JSONB or an out-of-range value. Throws on bad input.
 */
// Allow-lists for the two multi-select eligibility criteria (#badc5966). The gender list matches the master
// person.gender values that this gate supports (male|female — 'undisclosed' is never a rule value, see
// eligibilityUndisclosedNote). The marital list is the shared master enum (core/profile.ts MARITAL_STATUSES,
// #12129e77) so a rule value and a profile value are provably drawn from the same list — the "centralized
// marital status master list" the item asks for. Adding a value there (divorced/widowed/separated) makes it a
// rule option AND a reachable profile value in one edit.
//
// d272834b — THE GENDER LIST IS NO LONGER SPELLED HERE. It moved to `lib/person-vocabulary.ts`
// (`ELIGIBILITY_GENDERS`) because its CONTENT became load-bearing in a third file this one cannot reach:
// `core/leave.ts`'s `eligibilityRuleList` reads a saved list that contains every picker option as carrying
// NO restriction, and `core/leave.ts` cannot import this module (this module imports IT — see the
// `from './leave'` above). Re-exported under its original name so every existing importer is untouched.
//
// ⚠️ AND THE WRITE PATH DELIBERATELY DOES NOT APPLY THAT RULE — `cleanEligList` below still stores exactly
// what the administrator ticked. Two reasons, and the first is decisive:
//   1. IT WOULD FIX NOTHING WITHOUT A MIGRATION. Eight of the eleven live leave types ALREADY store
//      ["male","female"]. A rule applied only on save leaves every one of them untouched until somebody
//      re-opens and re-saves that type, so the defect this item exists to fix would still be on screen.
//      Normalising at INTERPRETATION time (one function, in the gate) reaches the stored rows on the next
//      read, with no migration and nothing rewritten.
//   2. A SAVE MUST GIVE BACK WHAT IT WAS GIVEN. The eligibility form re-renders from the stored object; a
//      write-time strip would show an administrator who ticked both genders a form with neither ticked,
//      which reads as "the save failed". Storing the expression and interpreting it separately keeps the
//      form honest and keeps the meaning in one place.
export const ELIGIBILITY_GENDER_OPTIONS = ELIGIBILITY_GENDERS;
export const ELIGIBILITY_MARITAL_OPTIONS = MARITAL_STATUSES;

/** Normalize a scalar-or-array eligibility field to a de-duped, blank-stripped, validated list. Accepts a
 *  legacy scalar (single-select rows / in-flight event payloads) or a multi-select array. Empty ⇒ undefined
 *  (the field carries no restriction). Throws on any value outside `allowed`. */
function cleanEligList(
  v: string | string[] | null | undefined,
  allowed: readonly string[],
  label: string,
): string[] | undefined {
  const arr = (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => String(x).trim()).filter((x) => x !== '');
  const deduped = [...new Set(arr)];
  for (const x of deduped) {
    if (!allowed.includes(x)) throw new Error(`Eligibility ${label} must be one of: ${allowed.join(', ')}`);
  }
  return deduped.length > 0 ? deduped : undefined;
}

/** Normalize an org-assignment eligibility field to a de-duped, blank-stripped list WITHOUT catalogue
 *  validation. Unlike cleanEligList, the stored values are NOT allow-listed against the profile_option catalogue:
 *  the picker limits NEW picks to active values, but a value later deactivated/removed must still re-save cleanly
 *  (legacy tolerance — the same rule assertProfileValueAllowed applies on the profile side). Empty ⇒ undefined
 *  (the field carries no restriction). */
function cleanOrgEligList(v: string | string[] | null | undefined): string[] | undefined {
  const arr = (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => String(x).trim()).filter((x) => x !== '');
  const deduped = [...new Set(arr)];
  return deduped.length > 0 ? deduped : undefined;
}

function cleanEligibility(e: LeaveEligibility | null | undefined): LeaveEligibility | null {
  if (e == null) return null;
  const out: LeaveEligibility = {};
  const gender = cleanEligList(e.gender, ELIGIBILITY_GENDER_OPTIONS, 'gender');
  if (gender) out.gender = gender;
  const maritalStatus = cleanEligList(e.maritalStatus, ELIGIBILITY_MARITAL_OPTIONS, 'marital status');
  if (maritalStatus) out.maritalStatus = maritalStatus;
  // Organisation Assignment criteria: one de-duped list per org field, no catalogue hard-validation (legacy
  // tolerance). Absent/empty ⇒ key omitted, so the field carries no restriction. Iterating the single
  // descriptor keeps this in lock-step with the gates + the UI.
  for (const c of ORG_ASSIGNMENT_CRITERIA) {
    const list = cleanOrgEligList(e[c.key]);
    if (list) out[c.key] = list;
  }
  if (e.minServiceMonths != null && (e.minServiceMonths as unknown) !== '') {
    const n = Number(e.minServiceMonths);
    if (!Number.isInteger(n) || n < 0) throw new Error('Minimum service duration must be a non-negative whole number');
    if (n > 0) {
      out.minServiceMonths = n; // 0 = no service floor → omit so the stored object stays minimal
      // Min-service unit (#f88f0a63): validate against the closed set (mirror the expiry-unit gate). Absent ⇒
      // 'months' (legacy compat — a pre-unit row and a new months row store the identical value). Only persist
      // the unit alongside a surviving positive value: a lone unit with no/zero value is never stored, so a
      // legacy row re-saved without a value can never invent a unit — the load-bearing backward-compat rule.
      const rawUnit = e.minServiceUnit == null || (e.minServiceUnit as unknown) === '' ? 'months' : e.minServiceUnit;
      if (rawUnit !== 'months' && rawUnit !== 'days') throw new Error('Minimum service unit must be months or days');
      out.minServiceUnit = rawUnit;
    }
  }
  // All fields blank ⇒ open to all.
  return Object.keys(out).length === 0 ? null : out;
}

/** Uppercased fixed-length ISO code — company.country/currency drive pack lookup and holiday
 *  matching by raw equality, so the shape is enforced here and CHECKed in the DB (0030). */
function isoCode(v: string | undefined, fallback: string, label: string): string {
  const s = (v || fallback).trim().toUpperCase();
  if (!new RegExp(`^[A-Z]{${fallback.length}}$`).test(s)) {
    throw new Error(`${label} must be ${fallback.length} letters (e.g. ${fallback})`);
  }
  return s;
}

/**
 * The company's ISO-4217 currency. r79a (4fb8b75a step 3): `company.currency` absorbed
 * company_payroll_config.default_currency, so this field went from inert master data to the value the
 * Basic Salary form preselects. It therefore has to be validated as strictly as the field it replaced —
 * against the real lib/currencies.ts master, not merely "three letters", which would have let 'ZZZ'
 * through onto a salary form. Blank ⇒ 'MYR' (the column default); a non-ISO code is REJECTED rather than
 * clamped, matching the rest of core/admin.ts (throw-not-clamp) and surfacing as a form error.
 */
function currencyCode(v: string | undefined): string {
  const s = (v || 'MYR').trim().toUpperCase();
  if (!isCurrencyCode(s)) throw new Error(`Currency must be a valid ISO 4217 code (e.g. MYR), not “${s}”`);
  return s;
}

type Role =
  | 'employee'
  | 'manager'
  | 'hr_admin'
  | 'super_admin'
  | 'payroll_partner'
  | 'performance_comp_partner'
  | 'performance_partner'
  | 'recruiting_partner';

/** Roles that carry a company scope (ADR-0049, ADR-0142): hr_admin plus the job-function partners. Every
 *  other role is normalized to a null (group-wide / inert) company_id by assignRole. */
const SCOPABLE_ROLES = new Set<Role>(['hr_admin', 'payroll_partner', 'performance_comp_partner', 'performance_partner', 'recruiting_partner']);

/** Resolve a create-form Default Payroll Cycle name to a canonical DEFAULT_PAYROLL_CYCLES name. The picker
 *  only ever offers the six seeded names, so an unknown/blank value falls back to 'Monthly' (the column
 *  default) — never a name that isn't in the freshly-seeded catalog. Case-insensitive match. */
function resolveDefaultCycleName(v: string | undefined): string {
  const s = (v ?? '').trim();
  const match = DEFAULT_PAYROLL_CYCLES.find((c) => c.name.toLowerCase() === s.toLowerCase());
  return match ? match.name : 'Monthly';
}

export async function createCompany(
  ctx: SessionContext,
  p: {
    parentCompanyId?: string;
    displayGroup?: { field: string; id: string };
    legalName: string;
    country?: string;
    currency?: string;
    registrationNo?: string;
    /**
     * Item 3783fd87 — THE COMPANY CODE, at the moment the company is born.
     *
     * Same column, same semantics, same normalisation as the General tab's save (`updateCompany` →
     * `normNullableText`): trimmed, and blank ⇒ NULL. It is NOT a new field and NOT a second source —
     * `company.company_label` has existed since bc5d4891 and the listing has headed it "Code" since
     * defd4644; the only thing that was missing was a way to set it on the create form, which is why 7 of
     * the 13 production companies have no code and two of the six that do hold something that is not one
     * (a full legal name, and "PRIVATE CO.").
     *
     * ⚠️ DELIBERATELY NOT VALIDATED AND NOT UNIQUE. It stays nullable free text, exactly as the edit path
     * has always treated it. Requiring it here would contradict an edit form that lets you clear it and
     * would refuse every company the operator has no code for yet; adding a uniqueness constraint is a
     * DATA decision about what a code IS, which the reporter has not made and which two live rows would
     * immediately make contentious. Either is a rule change, to be asked for and then built — never
     * slipped in behind a UI round.
     */
    companyLabel?: string | null;
    defaultPayrollCycle?: string;
    /**
     * ADR-0080 D-14 — declare this company NON-STATUTORY. Required (and only accepted) when the
     * country has no registered pack. Never inferred, so a mis-keyed ISO code cannot become a tier.
     */
    nonStatutory?: boolean;
  },
) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const legalName = cleanName(p.legalName, 'Legal name');
  const country = isoCode(p.country, 'MY', 'Country');
  // ADR-0080 D-14 — F7's blanket refusal is REPLACED by the two-tier model it always pointed at.
  //
  // The old guard called requirePackFor(country) and refused any packless country outright, because
  // isoCode is a SHAPE check ('ZZ' and 'XX' pass) and a packless company fails SILENT on leave. That
  // silence is now reported (r103's packBlocked), and refusing onboarding is the wrong permanent
  // answer: a customer with a Thai plant either cannot onboard it, or misfiles Thai staff under the
  // Malaysian company to get past the refusal — silently applying MY rules to foreign employees.
  //
  // resolveCompanyTier keeps the refusal for an UNDECLARED packless country (identical outcome to
  // before, with a stated way through) and adds the declared non-statutory tier. It also refuses the
  // opposite mistake: declaring non-statutory where a pack DOES exist.
  const statutoryTier = resolveCompanyTier(country, p.nonStatutory === true);
  const currency = currencyCode(p.currency);
  // Organization Module (361e3b15): the chosen default, resolved against the standard catalog we are about to
  // seed. Defaults to 'Monthly' (the column default) so the common case is a single accept-and-move-on step.
  const defaultPayrollCycle = resolveDefaultCycleName(p.defaultPayrollCycle);
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    if (p.parentCompanyId) {
      const [parent] = await tx.select({ id: company.id }).from(company)
        .where(and(eq(company.tenantId, ctx.tenantId), eq(company.id, p.parentCompanyId),
          isNull(company.archivedAt), sql`app.principal_snapshot_current() and app.is_group_admin()`));
      if (!parent) throw Error('Choose an available parent company.');
    }
    const [row] = await tx
      .insert(company)
      .values({
        tenantId: ctx.tenantId,
        parentCompanyId: p.parentCompanyId ?? null,
        legalName,
        country,
        currency,
        statutoryTier,
        registrationNo: p.registrationNo?.trim() || null,
        // 3783fd87 — the create form's Company Code. `normNullableText` is the SAME normaliser
        // updateCompany uses for this column, so a code typed on the create form and a code typed on the
        // General tab cannot be stored differently (e.g. '' on one path and NULL on the other).
        companyLabel: normNullableText(p.companyLabel) ?? null,
        defaultPayrollCycle,
      })
      .returning({ id: company.id });
    await packFor(country)?.companyStatutory.initialize?.(ctx, tx, row.id);
    if (p.displayGroup) await saveCompanyDisplayGroupTx(tx, ctx, row.id, p.displayGroup);
    // Organization Module (361e3b15) — the actual pain fix: seed the six standard payroll cycles inside THIS
    // transaction (tx-injection, the provisionTenant/seedCompanyCatalogs precedent) so a company added via the
    // admin form is payroll-ready immediately, exactly like the account-setup / provisioning paths already are.
    await seedPayrollCycleCatalog(ctx, row.id, tx);
    // ADR-0077 slice 5 — THE PER-COMPANY INSTALL HOOK. Every module the tenant already has active gets
    // its per-company defaults for this new company, in THIS transaction.
    //
    // Without it, company #2 is born missing the defaults company #1 received when the module was
    // activated — a TOIL module bought last month simply has no policy row here, so its config screen is
    // empty and nothing accrues. That failure is invisible at creation time and surfaces weeks later as
    // "TOIL doesn't work for the new company", with nothing connecting it to the purchase.
    //
    // Tenant-WIDE grants only (`company_id IS NULL`): a grant already scoped to one company is, by
    // definition, not about this one. The tenant-level pass is NOT run here — `tenant_setting` was
    // seeded once when the module was activated and is not per company.
    const activeModules = await tx
      .select({ code: tenantModule.moduleCode })
      .from(tenantModule)
      .where(
        and(
          eq(tenantModule.tenantId, ctx.tenantId),
          isNull(tenantModule.companyId),
          inArray(tenantModule.status, ['active', 'trial']),
        ),
      );
    const installed: string[] = [];
    for (const m of activeModules) {
      for (const install of companyInstallersFor(m.code)) {
        const outcome = await install({ tx, tenantId: ctx.tenantId, companyId: row.id });
        if (outcome.seeded > 0) installed.push(m.code);
      }
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'company',
      aggregateId: row.id,
      eventType: 'company.created',
      actor: actorOf(ctx),
      // `modulesInstalled` recorded on the event so "why does the new company have a TOIL policy?" is
      // answerable from the audit log rather than by reading this function.
      payload: { legalName: p.legalName, country: p.country || 'MY', defaultPayrollCycle, modulesInstalled: installed },
    });
    return row;
  });
}

/**
 * Organization Module — Automatic Payroll Cycle Assignment (361e3b15). Change a company's default payroll
 * cycle later, from the company's General settings. Reads the prior value, validates the new name resolves to
 * an ACTIVE cycle in THAT company's own catalog (rejecting unknown/archived names — no silent invalid save),
 * writes it, then appends `company.default-payroll-cycle.set` with a before→after payload. Future-only by construction: batches snapshot their run
 * type at creation and store no cycle id, so changing the default never touches a completed run. RLS (the
 * company update policy) already requires admin-for-company, same as updateCompany.
 */
export async function setCompanyDefaultPayrollCycle(
  ctx: SessionContext,
  p: { companyId: string; cycleName: string },
) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const cycleName = (p.cycleName ?? '').replace(/\s+/g, ' ').trim();
  if (!cycleName) throw new Error('Choose a payroll cycle.');
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    const [before] = await tx
      .select({ defaultPayrollCycle: company.defaultPayrollCycle })
      .from(company)
      .where(eq(company.id, p.companyId))
      .limit(1);
    // Validate against THIS company's ACTIVE catalog (name match, case-insensitive) — an unknown or archived
    // name is rejected rather than saved, so the stored default always points at a usable cycle.
    const [match] = await tx
      .select({ name: payrollCycle.name })
      .from(payrollCycle)
      .where(
        and(
          eq(payrollCycle.companyId, p.companyId),
          isNull(payrollCycle.archivedAt),
          sql`lower(${payrollCycle.name}) = lower(${cycleName})`,
        ),
      )
      .limit(1);
    if (!match) throw new Error(`“${cycleName}” is not an active payroll cycle for this company.`);
    await tx.update(company).set({ defaultPayrollCycle: match.name }).where(eq(company.id, p.companyId));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'company',
      aggregateId: p.companyId,
      eventType: 'company.default-payroll-cycle.set',
      actor: actorOf(ctx),
      payload: { before: before?.defaultPayrollCycle ?? null, after: match.name },
    });
    return { id: p.companyId };
  });
}

/** Set (or clear) a company's parent in the group tree. Cycles are rejected by a DB trigger. */
export async function setCompanyParent(
  ctx: SessionContext,
  p: { companyId: string; parentCompanyId?: string | null; displayGroup?: { field: string; id: string } | null },
) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    if (p.displayGroup !== undefined) await saveCompanyDisplayGroupTx(tx, ctx, p.companyId, p.displayGroup);
    if (p.parentCompanyId === undefined) return { id: p.companyId };
    const [current]=await tx.select({parentCompanyId:company.parentCompanyId}).from(company).where(eq(company.id,p.companyId)).for('update');
    if(!current)throw new Error('Company is unavailable.');
    const [managed]=await tx.execute<{managed:boolean}>(sql`select app.company_organisation_managed() as managed`);
    const canonicalParent=managed?.managed?(await deriveCompanyOrganisationTx(tx,ctx,{companyId:p.companyId,asOf:todayInKualaLumpur()})).parentCompanyId:current.parentCompanyId;
    if(managed?.managed&&canonicalParent!==p.parentCompanyId)throw new Error('Group structure is managed through reviewed dated changes. Create a reviewed Group structure proposal instead.');
    if(managed?.managed||canonicalParent===p.parentCompanyId)return {id:p.companyId};
    await tx
      .update(company)
      .set({ parentCompanyId: p.parentCompanyId })
      .where(eq(company.id, p.companyId));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'company',
      aggregateId: p.companyId,
      eventType: 'company.parent.changed',
      actor: actorOf(ctx),
      payload: { parentCompanyId: p.parentCompanyId },
    });
    return { id: p.companyId };
  });
}

/** A department's Business Unit must be available to its creation company through canonical Criteria. Validates a
 *  non-empty id inside the caller's tx; returns the normalised id-or-null. Empty/blank → null (unassigned). */
async function resolveDepartmentBusinessUnitId(
  tx: Tx,
  businessUnitId: string | null | undefined,
  companyId: string,
): Promise<string | null> {
  const id = (businessUnitId ?? '').trim();
  if (!id) return null;
  const [bu] = await tx
    .select({ tenantId: businessUnit.tenantId })
    .from(businessUnit)
    .where(eq(businessUnit.id, id))
    .limit(1);
  if (!bu || !await labelUsableByCompany(tx,bu.tenantId,'business_unit',id,companyId)) throw new CrossCompanyError('business-unit');
  return id;
}

/** 6fadb036 — validate an org-head employment (department / business-unit head) belongs to the SAME company
 *  as the unit it heads (same-company guard, ADR-0071 §i). Blank ⇒ null (clears the head). */
async function resolveHeadEmploymentId(
  tx: Tx,
  headEmploymentId: string | null | undefined,
  companyId: string,
): Promise<string | null> {
  const id = (headEmploymentId ?? '').trim();
  if (!id) return null;
  const [emp] = await tx
    .select({ companyId: employment.companyId })
    .from(employment)
    .where(eq(employment.id, id))
    .limit(1);
  if (!emp || emp.companyId !== companyId) throw new CrossCompanyError('employment');
  return id;
}

export async function createDepartment(
  ctx: SessionContext,
  p: { companyId: string; name: string; parentDepartmentId?: string; businessUnitId?: string | null; description?: string },
) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const name = cleanName(p.name, 'Department name');
  const description = p.description?.trim() || null;
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    // Belt-and-braces (mirrors the RLS clamp in app.heads_department_of, migration 0121): a parent
    // department must belong to the SAME company, so a cross-company department tree — which would leak
    // employees across companies to a HOD of the parent — can never be built in the first place.
    if (p.parentDepartmentId) {
      const [parent] = await tx
        .select({ companyId: department.companyId })
        .from(department)
        .where(eq(department.id, p.parentDepartmentId))
        .limit(1);
      if (!parent || parent.companyId !== p.companyId) throw new CrossCompanyError('department');
    }
    const businessUnitId = await resolveDepartmentBusinessUnitId(tx, p.businessUnitId, p.companyId);
    const [row] = await tx
      .insert(department)
      .values({
        tenantId: ctx.tenantId,
        companyId: p.companyId,
        name,
        parentDepartmentId: p.parentDepartmentId || null,
        businessUnitId,
        description,
      })
      .returning({ id: department.id })
      .catch((e) => {
        if (isUniqueViolation(e)) throw new DuplicateError(`A department named “${name}” already exists in this company.`);
        throw e;
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'department',
      aggregateId: row.id,
      eventType: 'department.created',
      actor: actorOf(ctx),
      payload: { companyId: p.companyId, name: p.name, businessUnitId, description },
    });
    return row;
  });
}

export async function createPosition(
  ctx: SessionContext,
  p: { companyId: string; title: string; jobFamily?: string; description?: string },
) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const title = cleanName(p.title, 'Position title');
  const description = p.description?.trim() || null;
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    const [row] = await tx
      .insert(position)
      .values({ tenantId: ctx.tenantId, companyId: p.companyId, title, jobFamily: p.jobFamily?.trim() || null, description })
      .returning({ id: position.id })
      .catch((e) => {
        if (isUniqueViolation(e)) throw new DuplicateError(`A position titled “${title}” already exists in this company.`);
        throw e;
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'position',
      aggregateId: row.id,
      eventType: 'position.created',
      actor: actorOf(ctx),
      payload: { companyId: p.companyId, title: p.title, description },
    });
    return row;
  });
}

export async function createCostCenter(
  ctx: SessionContext,
  p: { companyId: string; code: string; name: string; description?: string },
) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const code = cleanName(p.code, 'Cost-center code');
  const name = cleanName(p.name, 'Cost-center name');
  const description = p.description?.trim() || null;
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    const [row] = await tx
      .insert(costCenter)
      .values({ tenantId: ctx.tenantId, companyId: p.companyId, code, name, description })
      .returning({ id: costCenter.id })
      .catch((e) => {
        if (isUniqueViolation(e)) throw new DuplicateError(`A cost center with code “${code}” already exists in this company.`);
        throw e;
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'cost-center',
      aggregateId: row.id,
      eventType: 'cost-center.created',
      actor: actorOf(ctx),
      payload: { companyId: p.companyId, code: p.code, description },
    });
    return row;
  });
}

/** Business Unit master (ADR-0068) — a FLAT, company-scoped catalog cloning the cost_center pattern
 *  end-to-end: company-scoped, DB partial-unique index (from migration 0136), DuplicateError on clash,
 *  and a DomainEvent on every write. No parent/child hierarchy (reporter decision). */
export async function createBusinessUnit(
  ctx: SessionContext,
  p: { companyId: string; code: string; name: string; description?: string },
) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const code = cleanName(p.code, 'Business-unit code');
  const name = cleanName(p.name, 'Business-unit name');
  const description = p.description?.trim() || null;
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    const [row] = await tx
      .insert(businessUnit)
      .values({ tenantId: ctx.tenantId, companyId: p.companyId, code, name, description })
      .returning({ id: businessUnit.id })
      .catch((e) => {
        if (isUniqueViolation(e)) throw new DuplicateError(`A business unit with code “${code}” already exists in this company.`);
        throw e;
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'business-unit',
      aggregateId: row.id,
      eventType: 'business-unit.created',
      actor: actorOf(ctx),
      payload: { companyId: p.companyId, code: p.code, description },
    });
    return row;
  });
}

export async function createLeaveType(
  ctx: SessionContext,
  // Leave Type master page (feedback 097de541): the add-type form now carries an optional description and a
  // create-time active/inactive status (default active). Code + name stay required.
  // Leave Unit Configuration (e4980382): whether this type is managed in Days or Hours. Optional; the service
  // defaults to 'day' so an omitted value reproduces today's behaviour. Validated against the closed set.
  // Leave type categories (030d6d8d): the category of the "+ Add New Leave" button the type is created from.
  // a32e894e Stage 1 (owner-approved plan) — the Leave types list is one A–Z list with one "+ Add New Leave", so no
  // category is asked for: an omitted category is left to the database, whose BEFORE INSERT trigger
  // leave_type_category_fill gives the rule's answer for the type's role and name (the column stays NOT NULL and
  // filled). A category that IS passed is still checked and a forged value refused. It is set only here;
  // updateLeaveType never reads or writes it (docs/adr/2026-12-17-leave-type-category.md, reversal noted there).
  // 2bea4d8e — how the days of an application are counted is asked when the type is created and is never assumed: nothing in the
  // window is chosen beforehand, and a value that is missing or unknown is refused here.
  p: { code: string; name: string; counting: 'calendar_days' | 'working_days'; category?: LeaveCategory; paid?: boolean; description?: string | null; active?: boolean; leaveUnit?: 'day' | 'hour' },
) {
  // The code is the semantic key the statutory floor / standing grants / carry-forward match on
  // (exact, uppercase). Normalize hard so 'annual' can never silently miss the EA floor.
  const code = cleanName(p.code, 'Leave-type code').toUpperCase().replace(/ /g, '_');
  if (!/^[A-Z][A-Z0-9_]{1,31}$/.test(code)) {
    throw new Error('Leave-type code must be letters, digits or underscores (e.g. ANNUAL)');
  }
  const name = cleanName(p.name, 'Leave-type name');
  // Leave Unit Configuration (e4980382): default 'day'; reject anything outside the closed { day, hour } set.
  const leaveUnit = p.leaveUnit ?? 'day';
  if (leaveUnit !== 'day' && leaveUnit !== 'hour') {
    throw new Error('Leave unit must be day or hour.');
  }
  // Untrusted text from a form field, like the category below.
  const counting: unknown = p.counting;
  if (counting !== 'calendar_days' && counting !== 'working_days') throw new LeaveTypeRuleError('Choose how leave days are counted.');
  // 030d6d8d — the category arrives from a form field, so it is checked as untrusted text against the four values.
  // a32e894e — absent (undefined) means "let the trigger decide"; anything else must be one of the four.
  const category: unknown = p.category;
  if (category !== undefined && !isLeaveCategory(category)) {
    throw new Error('Choose the category to add the leave type to: Statutory, Operational, Special / Event-Based or Extended.');
  }
  // Leave Type master page (feedback 097de541): trim the optional description; empty ⇒ null (never store "").
  const description = typeof p.description === 'string' && p.description.trim() !== '' ? p.description.trim() : null;
  // Create-time status. active=false ⇒ insert already archived (mirrors archiveLeaveType semantics). Note the
  // code-unique index is PARTIAL on archived_at IS NULL, so an inactive-created type does not hold the code —
  // same trade-off as archiving an existing type; acceptable.
  const active = p.active !== false;
  return withTenant(ctx, async (tx) => {
    // Configuration ownership precedes source reads, annual-role/Payroll locks and all mutations.
    // Participating leave commands hold the shared side; the save waits its turn, bounded (0daeb440).
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    // Name uniqueness (feedback 097de541): case-insensitive, ACTIVE types only (mirrors the partial code
    // index which only guards archived_at IS NULL). Enforced in the service — not a DB index — because
    // existing tenant data may already hold duplicate names. Gives the friendly warning the ticket asks for.
    const [dupe] = await tx
      .select({ id: leaveType.id })
      .from(leaveType)
      .where(and(isNull(leaveType.archivedAt), sql`lower(${leaveType.name}) = lower(${name})`))
      .limit(1);
    if (dupe) throw new DuplicateError(`A leave type named “${name}” already exists.`);
    // r299 (3de1453a) — the third door to a second active Annual Leave. A new row carries no role, so a
    // code that the predicate recognises as Annual Leave (the seeded one) makes it Annual Leave by the
    // code fallback. Rows sharing the SAME code are left to the partial unique code index below, so a
    // duplicate code still reads as a duplicate code rather than as this.
    if (active && isEarnedAccrualType({ role: null, code })) {
      await lockAnnualLeaveWriters(tx, ctx.tenantId);
      const others = (
        await tx
          .select({ name: leaveType.name, code: leaveType.code, role: leaveType.role })
          .from(leaveType)
          .where(isNull(leaveType.archivedAt))
      )
        .filter((r) => isEarnedAccrualType(r) && r.code.toUpperCase() !== code)
        .map((r) => r.name)
        .sort((a, b) => a.localeCompare(b));
      if (others.length > 0) {
        throw new LeaveTypeRuleError(
          `A leave type with code ${code} is Annual Leave, and ${others.join(', ')} is already your Annual Leave. Only one active leave type can be your Annual Leave.`,
        );
      }
    }
    // 2e1666ba rev 4 — a new type shows its own Leave Cycle ("Company default" is no longer offered): Anniversary Year
    // when every company of the tenant runs anniversary cycles, otherwise Calendar Year. One bounded read.
    const companyCycles = await tx.selectDistinct({ cycle: company.leaveCycle }).from(company).limit(2);
    const newTypeCycle = companyCycles.length === 1 && companyCycles[0]!.cycle === 'anniversary' ? 'a2a' : 'c2c';
    const [row] = await tx
      .insert(leaveType)
      .values({
        // ADR-0077 slice 5 — same seam as core/toil.ts: an HR-created type is tenant-scoped, and which
        // country it belongs to is slice 6's question, not one to answer by guessing here.
        tenantId: ctx.tenantId,
        code,
        name,
        description,
        paid: p.paid ?? true,
        leaveUnit,
        counting,
        // a32e894e — omitted when not given, so Drizzle sends DEFAULT and leave_type_category_fill fills it.
        ...(category === undefined ? {} : { category }),
        // r301 (83511d3b, migration 0471) — a type created from now on starts with employee cancellation of
        // approved leave SWITCHED OFF, as the reporter asked. The column default already says false; written
        // out here so this writer's intent does not depend on a default somebody may one day change.
        employeeCancelApproved: false,
        // 54667f1a (D8) — a new type starts with a minimum of 1 day, so it allows full days only (lib/leave-durations.ts).
        minDaysPerApplication: NEW_LEAVE_TYPE_MINIMUM,
        // a57a182b (D1) — sick, hospitalization and maternity leave replace approved Annual Leave, by the code: a new type has no role.
        replacesAnnualLeave: leaveTypeStartsReplacingAnnualLeave({ role: null, code }),
        yearCycleOverride: newTypeCycle,
        ...(active ? {} : { archivedAt: sql`now()` }),
      })
      .returning({ id: leaveType.id })
      .catch((e) => {
        if (isUniqueViolation(e)) throw new DuplicateError(`A leave type with code “${code}” already exists.`);
        throw e;
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-type',
      aggregateId: row.id,
      eventType: 'leave-type.created',
      actor: actorOf(ctx),
      payload: { code, name, paid: p.paid ?? true, description, active, leaveUnit, category, counting },
    });
    return row;
  });
}

// ── Job grades (ADR-0041 2E) ──────────────────────────────────────────────────────────────────────
export async function createJobGrade(
  ctx: SessionContext,
  // `description` (e3c733df): optional display-only detail, mirroring profile_option.description. Omitted
  // ⇒ NULL, so every existing caller is unchanged.
  p: { code: string; name: string; rank?: number; description?: string | null; active?: boolean; scopeCompanyIds?:string[]|null },
  existingTx?: Tx,
) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const code = cleanName(p.code, 'Grade code').toUpperCase().replace(/ /g, '_');
  if (!/^[A-Z][A-Z0-9_]{0,31}$/.test(code)) {
    throw new Error('Grade code must be letters, digits or underscores (e.g. EXEC, G1)');
  }
  const name = cleanName(p.name, 'Grade name');
  const rank = Number.isFinite(p.rank) ? Number(p.rank) : 0;
  // Trimmed, and blank collapses to NULL so an empty box and an untouched field mean the same thing in
  // the database rather than one storing '' and the other NULL.
  const description = p.description?.trim() ? p.description.trim() : null;
  return tenantMutation(ctx, existingTx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    // r224 — RESTORE INSTEAD OF DUPLICATE. Both grade uniqueness indexes are PARTIAL —
    // job_grade_code_uq (0090) and job_grade_name_uq (0183) are `... WHERE archived_at IS NULL` — so an
    // archived grade does NOT hold its code and this insert would SUCCEED, leaving the tenant with two
    // rows carrying one code: the new empty one the operator is looking at, and the archived one that
    // every historical reader (employment.grade_id, an eligibility rule's `criteria -> 'gradeIds'`,
    // grade_group_member) still points at. The index will never stop that — releasing the code on archive
    // is the whole point of the partial predicate — so the guard has to be here, in the writer.
    //
    // It is raised BEFORE the insert rather than mapped from a constraint failure for the same reason:
    // there is no constraint to fail. The error carries the archived row's id so the grid can offer the
    // restore, and restoring reuses that id, which is what keeps the history attached.
    // AN ACTIVE TWIN OUTRANKS AN ARCHIVED ONE, and this order is the whole guard. Because both indexes
    // are partial, a tenant can legally hold an ACTIVE grade and an ARCHIVED grade on the same code —
    // archive G1, create G1 again, and both rows exist. Looking for the archived twin first offered
    // "restore that grade instead" for a code that is already live, which is both wrong and unactionable:
    // restoring would then collide with the active row on the partial index and fail. The active
    // duplicate is the real error and must be reported as one, so it is tested for first.
    const [activeTwin] = await tx
      .select({ id: jobGrade.id })
      .from(jobGrade)
      .where(and(eq(jobGrade.code, code), isNull(jobGrade.archivedAt)))
      .limit(1);
    if (activeTwin) {
      throw new DuplicateError(`A grade with code “${code}” already exists.`);
    }
    const [archivedTwin] = await tx
      .select({ id: jobGrade.id, name: jobGrade.name })
      .from(jobGrade)
      .where(and(eq(jobGrade.code, code), isNotNull(jobGrade.archivedAt)))
      .limit(1);
    if (archivedTwin) {
      throw new ArchivedGradeCodeError(
        `Code “${code}” belongs to an archived grade (“${archivedTwin.name}”). Restore that grade instead of creating a second one with the same code.`,
        archivedTwin.id,
      );
    }
    const [row] = await tx
      .insert(jobGrade)
      .values({ tenantId: ctx.tenantId, code, name, rank, description, scopeCompanyIds:p.scopeCompanyIds??null, archivedAt: p.active === false ? sql`now()` : null })
      .returning({ id: jobGrade.id })
      .catch((e) => {
        // Grade Management (728a7db6): two partial-unique indexes now guard the row — map each to its own
        // friendly message so the admin knows which field clashed.
        if (uniqueViolationConstraint(e) === 'job_grade_name_uq') {
          throw new DuplicateError(`A grade named “${name}” already exists.`);
        }
        if (isUniqueViolation(e)) throw new DuplicateError(`A grade with code “${code}” already exists.`);
        throw e;
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'job-grade',
      aggregateId: row.id,
      eventType: 'job-grade.created',
      actor: actorOf(ctx),
      payload: { code, name, rank, active: p.active ?? true,scopeCompanyIds:p.scopeCompanyIds??null },
    });
    return row;
  });
}

export async function updateJobGrade(
  ctx: SessionContext,
  // 4ec5a940 — optional `reason` for the change (free-text from the config form), recorded on the audit
  // event payload only (never persisted to the aggregate row).
  // 728a7db6 — `code` is now editable too (reporter: "Update Grade Code"). Optional/undefined ⇒ leave the
  // code untouched (rank/name-only edits stay backward compatible); when present it is normalized +
  // re-validated + uniqueness-checked exactly like createJobGrade.
  // e3c733df — `description` follows the same optional/undefined rule as `code`: undefined leaves the
  // stored value alone, so a rank-or-name-only edit can never blank a description someone wrote.
  p: { id: string; name: string; rank?: number; code?: string; reason?: string | null; description?: string | null },
  existingTx?: Tx,
) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const name = cleanName(p.name, 'Grade name');
  const rank = Number.isFinite(p.rank) ? Number(p.rank) : 0;
  const reason = normalizeReason(p.reason);
  // Only touch `code` when the caller supplied one, so a name/rank edit never clears it.
  const code =
    p.code === undefined
      ? undefined
      : (() => {
          const c = cleanName(p.code, 'Grade code').toUpperCase().replace(/ /g, '_');
          if (!/^[A-Z][A-Z0-9_]{0,31}$/.test(c)) {
            throw new Error('Grade code must be letters, digits or underscores (e.g. EXEC, G1)');
          }
          return c;
        })();
  return tenantMutation(ctx, existingTx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    // 4ec5a940 — read the prior row so the audit event carries a real before→after comparison (forward-only:
    // events that predate this change keep their new-values-only payload; the log is append-only).
    const [prev] = await tx
      .select({ name: jobGrade.name, rank: jobGrade.rank, code: jobGrade.code })
      .from(jobGrade)
      .where(eq(jobGrade.id, p.id))
      .limit(1);
    await tx
      .update(jobGrade)
      .set({
        name,
        rank,
        ...(code === undefined ? {} : { code }),
        ...(p.description === undefined
          ? {}
          : { description: p.description?.trim() ? p.description.trim() : null }),
      })
      .where(eq(jobGrade.id, p.id))
      .catch((e) => {
        // 728a7db6 — same dual-index mapping as create: name clash vs code clash → distinct message.
        if (uniqueViolationConstraint(e) === 'job_grade_name_uq') {
          throw new DuplicateError(`A grade named “${name}” already exists.`);
        }
        if (isUniqueViolation(e)) throw new DuplicateError(`A grade with code “${code}” already exists.`);
        throw e;
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'job-grade',
      aggregateId: p.id,
      eventType: 'job-grade.updated',
      actor: actorOf(ctx),
      payload: {
        before: prev ? { name: prev.name, rank: prev.rank, code: prev.code } : null,
        after: { name, rank, ...(code === undefined ? (prev ? { code: prev.code } : {}) : { code }) },
        ...(reason ? { reason } : {}),
      },
    });
  });
}

/**
 * 728a7db6 — hard-delete a grade from the catalog. Reporter requires a Delete action that is BLOCKED when
 * the grade is currently in use, preserving historical records. We re-check the in-use predicate INSIDE the
 * write tx (not just the UI's disabled state) so a concurrent assignment can't slip a delete through.
 * Unused ⇒ hard delete + a `job-grade.deleted` event (the only new substrate event this feature introduces).
 *
 * b1b81a08 — the predicate now spans ALL FIVE referencing tables (employment, leave_policy,
 * leave_approval_policy, claim_policy, grade_group_member), matching listJobGrades' `inUse` byte for byte so
 * the grid's disabled Delete and this guard never disagree. Before, an approval rule or a claim limit was
 * invisible to both, so Delete rendered enabled and raised a raw 23503 foreign-key string at the admin;
 * grade_group_member CASCADES, so the delete silently dropped benefit-scheme group membership.
 *
 * 6e9a126e RELEASE THREE — `leave_policy` IS DROPPED (migration 0405), so the clause naming it did not
 * merely go stale, it made this whole query raise `relation "leave_policy" does not exist` — and the same
 * clause in listJobGrades' projection broke every read of the grade catalog. The guard is REPOINTED, not
 * removed: a grade is now also in use when an ENTITLEMENT ELIGIBILITY RULE names it. That reference lives
 * inside `criteria` JSONB with no foreign key, so unlike the other six this one can never raise 23503 —
 * the delete would simply SUCCEED and leave a dead grade id in a rule that still targets people, silently
 * narrowing (or widening) who an entitlement table reaches. RETIRED rules count too: the dated readers
 * reproduce closed years through them, so a historical rule's grade is still load-bearing.
 */
export async function deleteJobGrade(ctx: SessionContext, p: { id: string }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    const [g] = await tx
      .select({ code: jobGrade.code, name: jobGrade.name })
      .from(jobGrade)
      .where(eq(jobGrade.id, p.id))
      .limit(1);
    if (!g) throw new Error('Grade not found.');
    const [used] = await tx
      .select({
        // e7eb5d83 (0408): claim_mileage_rate.grade_id is the SIXTH referencing table — a per-grade mileage
        // rate table, another plain FK with no onDelete. Kept byte-identical to listJobGrades' predicate.
        inUse: sql<boolean>`exists (select 1 from employment e where e.grade_id = ${p.id})
          or exists (select 1 from entitlement_eligibility_rule eer
                     where eer.criteria -> 'gradeIds' @> to_jsonb(${p.id}::text))
          or exists (select 1 from leave_approval_policy lap where lap.grade_id = ${p.id})
          or exists (select 1 from claim_policy cp where cp.grade_id = ${p.id})
          or exists (select 1 from claim_mileage_rate cmr where cmr.grade_id = ${p.id})
          or exists (select 1 from grade_group_member ggm where ggm.grade_id = ${p.id})`,
      })
      .from(jobGrade)
      .where(eq(jobGrade.id, p.id))
      .limit(1);
    if (used?.inUse) {
      throw new Error(
        'This grade is in use by employees, entitlement eligibility rules, approval rules, claim limits, mileage rates or a grade group and cannot be deleted. Archive it instead.',
      );
    }
    await tx.delete(jobGrade).where(eq(jobGrade.id, p.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'job-grade',
      aggregateId: p.id,
      eventType: 'job-grade.deleted',
      actor: actorOf(ctx),
      payload: { code: g.code, name: g.name },
    });
  });
}

/**
 * Archive / restore — ONE toggle on archived_at, so "restore" has never needed a service of its own. r224
 * leans on that: the restore offered when a create hits an archived code calls this with archived:false,
 * which clears archived_at IN PLACE and therefore keeps the grade's id, its history and every reference
 * that was already pointing at it.
 */
export async function archiveJobGrade(ctx: SessionContext, p: { id: string; archived: boolean }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await tx
      .update(jobGrade)
      .set({ archivedAt: p.archived ? sql`now()` : null })
      .where(eq(jobGrade.id, p.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'job-grade',
      aggregateId: p.id,
      eventType: p.archived ? 'job-grade.archived' : 'job-grade.unarchived',
      actor: actorOf(ctx),
      payload: {},
    });
  });
}

/**
 * ADR-0038 carry-forward expiry (R4 Build #1 — mode-authoritative + validated).
 *
 * Returns the carry-expiry keys to spread into `accrual`, emitting EXACTLY one mode's pair so a switch
 * (date→months or vice-versa) never leaves a stale cross-mode key behind in the rebuilt JSONB:
 *   - 'months' mode: `{ carryForwardExpiryMode: 'months', carryForwardExpiryMonths: X }` (X ∈ 1..12). An
 *     empty/missing X ⇒ `{}` (never expires — mirrors the date "both unset" branch). Month/day keys omitted.
 *   - 'date' mode (or mode absent — back-compat): validate month/day with `isValidMonthDay` and emit
 *     `{ carryForwardExpiryMonth, carryForwardExpiryDay }`; both unset ⇒ `{}` (never expires). Months keys
 *     omitted so the writer never persists mode without months.
 *
 * Throws a plain-English error (matching the sibling `throw new Error(string)` convention in this file —
 * there is no code→i18n machinery) on an impossible calendar date or an out-of-range months value; the
 * server action's try/catch surfaces the message to the error banner.
 */
function carryExpiryAccrual(p: {
  mode?: 'date' | 'months';
  month?: number | null;
  day?: number | null;
  months?: number | null;
}): {
  carryForwardExpiryMode?: 'months';
  carryForwardExpiryMonths?: number;
  carryForwardExpiryMonth?: number;
  carryForwardExpiryDay?: number;
} {
  if (p.mode === 'months') {
    // Empty months ⇒ never expires (blank = never, matching the date branch). Do NOT persist mode-only.
    if (p.months == null || String(p.months) === '') return {};
    const x = Number(p.months);
    if (!Number.isInteger(x) || x < 1 || x > 12) {
      throw new Error('Carry-forward expiry months must be between 1 and 12.');
    }
    return { carryForwardExpiryMode: 'months', carryForwardExpiryMonths: x };
  }
  // date mode (or absent)
  const m = Number(p.month ?? 0);
  const d = Number(p.day ?? 0);
  if (m === 0 && d === 0) return {}; // both unset ⇒ never expires
  if (!isValidMonthDay(m, d)) {
    throw new Error('Carry-forward expiry must be a real calendar date (e.g. 30 April, not 31 April).');
  }
  return { carryForwardExpiryMonth: m, carryForwardExpiryDay: d };
}

/**
 * Carry-forward enhancement — JSONB-rebuild safety. createLeavePolicy/updateLeavePolicy rebuild the
 * whole `accrual` JSONB on every save, so a key the form did not submit is dropped. We therefore
 * distinguish ABSENT (`undefined`) from explicit-off (`false`): when the carry block was not rendered
 * for this policy (e.g. a non-ANNUAL edit), the action leaves `enabled` undefined and we OMIT the key
 * entirely so the back-compat `carryForwardMax > 0` default still governs. Only an explicit boolean is
 * persisted. The include-earned flag is config-only (persisted, not yet read by the engine) and follows
 * the same omit-when-undefined rule so it can't be silently lost either.
 */
function carryFlagsAccrual(
  enabled?: boolean,
  includeEarned?: boolean,
): { carryForwardEnabled?: boolean; carryForwardIncludeEarned?: boolean } {
  const out: { carryForwardEnabled?: boolean; carryForwardIncludeEarned?: boolean } = {};
  if (typeof enabled === 'boolean') out.carryForwardEnabled = enabled;
  if (typeof includeEarned === 'boolean') out.carryForwardIncludeEarned = includeEarned;
  return out;
}

/**
 * Feedback b81d3c52 — Rounding Method persistence, generalised to the SAME tri-state the bands use
 * (serviceBandsAccrual), under the JSONB-rebuild rule: `accrual` is rebuilt wholesale on every save, so a
 * key the caller did not supply is dropped. The Rounding Method now REMEMBERS itself on its own instead of
 * riding a hidden input on every unrelated form:
 *  - `undefined` (the form did not render the Rounding dropdown / posted no marker) ⇒ PRESERVE the current
 *    stored value (only meaningful on update — the caller passes it as `preserve`; create passes undefined
 *    so absent means "nothing", byte-identical to before this ticket).
 *  - `null` (the dropdown WAS rendered and 'none'/anything unrecognised was chosen) ⇒ CLEAR (omit the key),
 *    so a No-Rounding policy stays byte-identical to a row written before this feature existed.
 *  - 'up' / 'down' ⇒ SET. The resolvers read an absent key as 'none'.
 */
function roundingAccrual(
  method: string | null | undefined,
  preserve: LeaveRoundingMethod | undefined,
): { roundingMethod?: LeaveRoundingMethod } {
  if (method === undefined) return preserve ? { roundingMethod: preserve } : {};
  if (method === null) return {};
  return method === 'up' || method === 'down' ? { roundingMethod: method } : {};
}

// 6e9a126e — `validateServiceBands` MOVED to core/leave-compute.ts, unchanged, and is imported above.
// It now guards THREE writers instead of one (leave_policy here, and entitlement_template's create +
// update), and it lives next to `isWellFormedBands`, the defensive resolver whose ceiling it must match.
// Keeping a private copy here while a second writer grew its own would be the duplicate-maintenance
// defect this whole feedback item is about.

/** Leave Entitlement Rules Engine — tri-state persistence for `serviceBands` (the carryFlagsAccrual
 *  precedent, generalised): `undefined` = PRESERVE the current row's bands (only meaningful on update — the
 *  caller must pass the current value); `null` or `[]` = CLEAR (omit the key, falling back to flat
 *  annualDays); a non-empty array = REPLACE after validation. */
function serviceBandsAccrual(
  bands: ServiceBand[] | null | undefined,
  preserve: ServiceBand[] | undefined,
): { serviceBands?: ServiceBand[] } {
  if (bands === undefined) return preserve ? { serviceBands: preserve } : {};
  if (bands === null || bands.length === 0) return {};
  validateServiceBands(bands);
  return { serviceBands: bands };
}

/** Correct an existing entitlement in place (same effective date) — for fixing a mis-typed
 *  value. A change *going forward* is a new dated policy via createLeavePolicy, not this.
 *
 *  Feedback 49809272: an in-place correction now FLOWS THROUGH to already-granted balances — when the
 *  corrected values move the entitlement (days / method / bands / scope), every affected employee's
 *  CURRENT cycle is re-projected and a compensating ledger `adjustment` posted for the delta, in this
 *  same transaction (see reprojectEntitlementForPolicy in core/leave.ts for the invariants). Returns
 *  `{ affected, totalDelta }` so the action can tell the admin the blast radius. */

// ─────────────────────── Service-Based Entitlements (company × grade) ───────────────────────
// Restructure Service-Based Leave Entitlements by Company and Grade. The Service Based Entitlements
// sub-step is a company-driven table: pick a company, edit each grade's three service-band figures.
// It is backed by the SAME leave_policy store the Company Entitlements timeline uses, so existing data
// and the resolver are preserved. Writes go through createLeavePolicy / updateLeavePolicy (no new writer
// primitive) — this service only ORCHESTRATES them so the first save materialises the whole company
// scope safely.

/** Mirror resolveGradePolicy's scope + grade tiering, but return the WINNING ROW (with its full accrual
 *  JSONB) instead of the resolved days — so the seeding path can copy the config that currently RESOLVES
 *  for a (grade, company) verbatim (method / carry-forward / rounding / bands preserved, not just days).
 *  "Most generous" is compared on flat annualDays (the governing metric; a lone grade default is the
 *  common shape) — good enough to identify the one policy that governs the grade. */
type ActivePolicyRow = { id: string; gradeId: string | null; companyId: string | null; accrual: unknown; validFrom: string };
function pickResolvingPolicyRow(
  rows: ActivePolicyRow[],
  gradeId: string | null,
  companyId: string | null,
): ActivePolicyRow | null {
  const pickMax = (subset: ActivePolicyRow[]): ActivePolicyRow | null => {
    let best: ActivePolicyRow | null = null;
    let bestDays = -1;
    for (const r of subset) {
      const days = Number((r.accrual as AccrualConfig | null)?.annualDays ?? 0);
      if (days > bestDays) {
        bestDays = days;
        best = r;
      }
    }
    return best;
  };
  const within = (scope: ActivePolicyRow[]): ActivePolicyRow | null => {
    const graded = gradeId ? pickMax(scope.filter((r) => r.gradeId === gradeId)) : null;
    return graded ?? pickMax(scope.filter((r) => r.gradeId == null));
  };
  if (companyId != null) {
    const companyScope = rows.filter((r) => r.companyId === companyId);
    if (companyScope.length > 0) return within(companyScope);
  }
  return within(rows.filter((r) => r.companyId == null));
}

/** Map a stored accrual JSONB into createLeavePolicy's argument shape — a FAITHFUL FULL COPY (annualDays,
 *  service bands, method, carry-forward config + flags, rounding), so a seeded company+grade row resolves
 *  byte-identically to the row it copies (never a days-only downgrade). */
function accrualToCreateArgs(accrual: unknown): {
  annualDays: number;
  carryForwardMax: number;
  carryForwardExpiryMonth: number | null;
  carryForwardExpiryDay: number | null;
  carryForwardExpiryMode?: 'date' | 'months';
  carryForwardExpiryMonths: number | null;
  carryForwardEnabled?: boolean;
  carryForwardIncludeEarned?: boolean;
  method?: string;
  serviceBands: ServiceBand[] | null;
  roundingMethod?: string;
} {
  const acc = (accrual ?? {}) as AccrualConfig;
  return {
    annualDays: Number(acc.annualDays ?? 0),
    carryForwardMax: Math.max(0, Number(acc.carryForwardMax ?? 0)),
    carryForwardExpiryMonth: acc.carryForwardExpiryMonth ?? null,
    carryForwardExpiryDay: acc.carryForwardExpiryDay ?? null,
    carryForwardExpiryMode: acc.carryForwardExpiryMode === 'months' ? 'months' : undefined,
    carryForwardExpiryMonths: acc.carryForwardExpiryMonths ?? null,
    carryForwardEnabled: typeof acc.carryForwardEnabled === 'boolean' ? acc.carryForwardEnabled : undefined,
    carryForwardIncludeEarned: acc.carryForwardIncludeEarned,
    method: acc.method,
    serviceBands: Array.isArray(acc.serviceBands) && acc.serviceBands.length > 0 ? acc.serviceBands : null,
    roundingMethod: acc.roundingMethod,
  };
}

/**
 * Save one grade's Service-Based Entitlement for a company from the company-driven table.
 *
 * The three inputs are the days for < 2 years / 2–5 years / 5+ years service. If all three are equal AND the
 * grade's currently-resolving policy is FLAT (no bands), the row is written flat (annualDays, no bands) so a
 * flat policy stays flat; otherwise the fixed 0–2 / 2–5 / 5+ three-band shape is written (annualDays = the
 * 5+ figure, which is always set so legacy/no-band resolution and the EA floor path keep a value).
 *
 * FIRST-SAVE SAFEGUARD (ADR-0066). Writing a company-scoped row makes the resolver short-circuit to the
 * company tier and abandon the group default for EVERY other grade of that company — which would silently
 * drop the untouched grades to zero. So the first time any grade is saved for a company, the WHOLE company
 * scope is materialised first: every active grade gets a company+grade row copied verbatim from what
 * currently resolves for it, plus a company null-grade default mirroring the group null-grade default.
 * Those copies resolve byte-identically, so untouched grades keep their exact days and no balance moves.
 *
 * WRITER ROUTING (fix 4). Seeding uses createLeavePolicy (genuinely new scopes). The edited grade is then
 * updated IN PLACE via updateLeavePolicy on its own row id (keeping validFrom, so only the current-cycle
 * recalc fires and the reprojection posts the real delta). A grade first touched after seeding is copied
 * then updated the same way, so its employees are recalculated too.
 */

/** Remove an entitlement policy. Safe: the ledger references the leave *type*, not the policy,
 *  so past grants are untouched — this only stops the row from driving future grants. */

export async function assignRole(
  ctx: SessionContext,
  p: { appUserId: string; role: Role; companyId?: string },
) {
  return withTenant(ctx, async (tx) => {
    // Role grants are authority inputs: the row trigger only tries the exclusive Access lock.
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    return assignRoleTx(tx, ctx, p);
  });
}

/** The role-assignment writer inside a caller's transaction that already holds the exclusive Access lock (board
 * 0735d1b7: a login merge carries the grants HR ticked to the master in the merge's own transaction). */
export async function assignRoleTx(
  tx: Tx,
  ctx: SessionContext,
  p: { appUserId: string; role: Role; companyId?: string | null },
) {
  // SCOPABLE_ROLES (hr_admin + the two partners, ADR-0049) consume a company scope. super_admin is
  // inherently group-wide (DB CHECK enforces it); manager/employee scoping isn't implemented — so
  // normalize companyId to null for every other role rather than persist inert, misleading grants.
  // RLS additionally requires the assigner to be a group admin to mint partners (0099 tightening),
  // so this never escalates privilege.
  const companyId = SCOPABLE_ROLES.has(p.role) ? p.companyId || null : null;
  const [row] = await tx
    .insert(roleAssignment)
    .values({ tenantId: ctx.tenantId, appUserId: p.appUserId, role: p.role, companyId })
    .returning({ id: roleAssignment.id });
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'role-assignment',
    aggregateId: row.id,
    eventType: 'role.assigned',
    actor: actorOf(ctx),
    payload: { appUserId: p.appUserId, role: p.role, companyId },
  });
  return row;
}

export async function revokeRole(ctx: SessionContext, p: { roleAssignmentId: string }) {
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    await revokeRoleTx(tx, ctx, p);
  });
}

/** The role-assignment revoke inside a caller's transaction that already holds the exclusive Access lock. */
export async function revokeRoleTx(tx: Tx, ctx: SessionContext, p: { roleAssignmentId: string }) {
  const [row] = await tx
    .select()
    .from(roleAssignment)
    .where(eq(roleAssignment.id, p.roleAssignmentId))
    .limit(1);
  if (!row) throw new Error('role assignment not found');
  // Reads are tenant-wide but writes are subtree-gated (migration 0023): a delegated admin can
  // SELECT a grant they may not DELETE. Use returning() and bail if RLS removed nothing, so we
  // never log a revoke for a row that still exists.
  const deleted = await tx
    .delete(roleAssignment)
    .where(eq(roleAssignment.id, p.roleAssignmentId))
    .returning({ id: roleAssignment.id });
  if (deleted.length === 0) throw new Error('Not permitted to revoke this role assignment');
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'role-assignment',
    aggregateId: p.roleAssignmentId,
    eventType: 'role.revoked',
    actor: actorOf(ctx),
    payload: { appUserId: row.appUserId, role: row.role },
  });
}

// ── Reads ──────────────────────────────────────────────────────────

export function listPositions(
  ctx: SessionContext,
  opts: { includeArchived?: boolean; companyIds?: string[] } = {},
 outerTx?:Tx) {
  const run=(tx:Tx)=>tx
      .select({
        id: position.id,
        companyId: position.companyId,
        title: position.title,
        code: position.title,
        label: position.label,
        description: position.description,
        jobFamily: position.jobFamily,
        // f1bbc572 — the "All Companies" flag travels WITH the row so a client-side narrowing to one
        // company can keep a global label instead of dropping it on origin (the resolver in the WHERE
        // above already admits it; a picker that re-filtered on company_id alone threw it away again).
        isGlobal: position.isGlobal,
        assignedCompanyIds: labelCompanyIdsSql(position, 'position'),
        archivedAt: position.archivedAt,
        inUse: sql<boolean>`exists (select 1 from assignment a where a.position_id = position.id and a.superseded_at is null)`,
      })
      .from(position)
      .where(
        and(
          opts.includeArchived ? undefined : isNull(position.archivedAt),
          // Shared System Labels (62de487d): resolve via origin ∪ shared-in ∪ global (flag-gated).
          opts.companyIds && opts.companyIds.length
            ? visibleLabelIdsCondition(position, 'position', opts.companyIds)
            : undefined,
        ),
      )
      .orderBy(position.title);
  return outerTx?run(outerTx):withTenant(ctx,run);
}

export function listCostCenters(
  ctx: SessionContext,
  opts: { includeArchived?: boolean; companyIds?: string[] } = {},
 outerTx?:Tx) {
  const run=(tx:Tx)=>tx
      .select({
        id: costCenter.id,
        companyId: costCenter.companyId,
        code: costCenter.code,
        name: costCenter.name,
        label: costCenter.label,
        // f1bbc572 — the "All Companies" flag travels WITH the row so a client-side narrowing to one
        // company can keep a global label instead of dropping it on origin (the resolver in the WHERE
        // above already admits it; a picker that re-filtered on company_id alone threw it away again).
        isGlobal: costCenter.isGlobal,
        assignedCompanyIds: labelCompanyIdsSql(costCenter, 'cost_center'),
        archivedAt: costCenter.archivedAt,
        inUse: sql<boolean>`exists (select 1 from assignment a where a.cost_center_id = cost_center.id and a.superseded_at is null) or app.cost_allocation_label_in_use(cost_center.id)`,
      })
      .from(costCenter)
      .where(
        and(
          opts.includeArchived ? undefined : isNull(costCenter.archivedAt),
          // Shared System Labels (62de487d): resolve via origin ∪ shared-in ∪ global (flag-gated).
          opts.companyIds && opts.companyIds.length
            ? visibleLabelIdsCondition(costCenter, 'cost_center', opts.companyIds)
            : undefined,
        ),
      )
      .orderBy(costCenter.code);
  return outerTx?run(outerTx):withTenant(ctx,run);
}

/** Business Unit master list (ADR-0068), cost_center-shaped. `inUse` = at least one department links to it
 *  (the correct guard column for a future delete path). */
export function listBusinessUnits(
  ctx: SessionContext,
  opts: { includeArchived?: boolean; companyIds?: string[] } = {},
 outerTx?:Tx) {
  const run=(tx:Tx)=>tx
      .select({
        id: businessUnit.id,
        companyId: businessUnit.companyId,
        code: businessUnit.code,
        name: businessUnit.name,
        label: businessUnit.label,
        // f1bbc572 — the "All Companies" flag travels WITH the row so a client-side narrowing to one
        // company can keep a global label instead of dropping it on origin (the resolver in the WHERE
        // above already admits it; a picker that re-filtered on company_id alone threw it away again).
        isGlobal: businessUnit.isGlobal,
        assignedCompanyIds: labelCompanyIdsSql(businessUnit, 'business_unit'),
        archivedAt: businessUnit.archivedAt,
        inUse: sql<boolean>`exists (select 1 from department d where d.business_unit_id = business_unit.id)`,
      })
      .from(businessUnit)
      .where(
        and(
          opts.includeArchived ? undefined : isNull(businessUnit.archivedAt),
          // Shared System Labels (62de487d): resolve via origin ∪ shared-in ∪ global (flag-gated).
          opts.companyIds && opts.companyIds.length
            ? visibleLabelIdsCondition(businessUnit, 'business_unit', opts.companyIds)
            : undefined,
        ),
      )
      .orderBy(businessUnit.code);
  return outerTx?run(outerTx):withTenant(ctx,run);
}

// ── System Labels reads (description-bearing) ───────────────────────────────────────────────────────
// The System Labels admin page is the ONLY consumer of `description`, so it gets its own read queries that
// select the column. The general-purpose listDepartments/listPositions/listCostCenters/listBusinessUnits
// used by the hire form and People filters are deliberately left untouched (no description) — narrow scope.
//
// SCOPE (f1bbc572): `opts.companyIds` here narrows by ORIGIN company only — deliberately, because this is
// the MAINTENANCE read: the System Labels screen loads the tenant's rows unfiltered and then applies the
// origin ∪ global rule in memory (lib/system-label-scope.ts), which is what lets it show a Global row
// alongside the Global scope cell whatever company created it. Do NOT read these four as "the labels this
// company may use" — that question is answered by the resolver
// (core/system-labels.ts visibleLabelIdsCondition), which the general-purpose
// listDepartments/listPositions/listCostCenters/listBusinessUnits above pass their companyIds through.
//
// Audit columns (62de487d): the four label tables carry `created_at` but no updated_at/updated_by — the
// "Last updated" audit info the grid shows is DERIVED from the domain-event log (each create/update/archive
// already appends one; substrate discipline). Correlated subqueries over domain_event keyed by the row's
// aggregate id: latest occurred_at + the actor's display name (SYSTEM/agent events → null name). RLS on
// domain_event grants admins tenant-wide read, and this page is scopedAdmin, so the subqueries resolve.

/** The outer table's id column, FULLY QUALIFIED ("table"."id"), for correlating into the domain_event
 *  subqueries. Drizzle interpolates a bare column into sql`` unqualified ("id"), which Postgres binds to
 *  the SUBQUERY's own relations first — silently wrong in lastUpdatedAtSql (de.id) and fatally ambiguous
 *  in lastUpdatedBySql (de/au/p all carried id; now lastUpdatedByIdSql). Caught by the R17 clean-room gate. */
function qualifiedId(idCol: AnyColumn) {
  return sql.raw(`"${getTableName(idCol.table)}"."${idCol.name}"`);
}
/** Scalar SQL: the most-recent domain-event timestamp for a label row (its aggregate). The idCol is the
 *  outer table's id column, correlated into the subquery. */
function lastUpdatedAtSql(agg: string, idCol: AnyColumn) {
  return sql<string | null>`(select max(de.occurred_at) from domain_event de
    where de.aggregate_type = ${agg} and de.aggregate_id = ${qualifiedId(idCol)})`;
}
/** Scalar SQL: the login id of the actor on the most-recent domain-event for a label row. SYSTEM /
 *  agent events (no actor_id) resolve to null. The name is attached afterwards by withLastUpdatedByNames.
 *  0bf0b3f9 D3 option A: a person join here ran under the reader's row security, so a company-scoped
 *  administrator saw no name for an actor outside their companies; the id is named once per page instead. */
function lastUpdatedByIdSql(agg: string, idCol: AnyColumn) {
  return sql<string | null>`(select de.actor_id::text from domain_event de
    where de.aggregate_type = ${agg} and de.aggregate_id = ${qualifiedId(idCol)}
    order by de.occurred_at desc limit 1)`;
}
/** 0bf0b3f9 D3 option A: lastUpdatedById → lastUpdatedBy (the actor's current full name, null for SYSTEM /
 *  agent events or a login with no linked person), named through app.actor_display_names in one call per page. */
async function withLastUpdatedByNames<T extends { lastUpdatedById: string | null }>(tx: Tx, rows: readonly T[]) {
  const names = await actorDisplayNamesTx(tx, rows.map((r) => r.lastUpdatedById));
  return rows.map(({ lastUpdatedById, ...rest }) => ({
    ...rest,
    lastUpdatedBy: lastUpdatedById ? names.get(lastUpdatedById.toLowerCase()) ?? null : null,
  }));
}


export function listDepartmentsForLabels(
  ctx: SessionContext,
  opts: { companyIds?: string[] } = {},
) {
  return withTenant(ctx, async (tx) =>
    withLastUpdatedByNames(tx, boundedLabelMaintenanceRows(await tx
      .select({
        id: department.id,
        companyId: department.companyId,
        name: department.name,
        // 797e3523: optional short code shown in the System Labels grid.
        label: department.label,
        businessUnitId: department.businessUnitId,
        // 6fadb036: the department head an approval `department_head` step routes to (nullable).
        headEmploymentId: department.headEmploymentId,
        description: department.description,
        archivedAt: department.archivedAt,
        isGlobal: department.isGlobal,
        assignedCompanyIds: labelCompanyIdsSql(department, 'department'),
        createdAt: department.createdAt,
        lastUpdatedAt: lastUpdatedAtSql('department', department.id),
        lastUpdatedById: lastUpdatedByIdSql('department', department.id),
        inUse: sql<boolean>`exists (select 1 from assignment a where a.department_id = department.id and a.superseded_at is null)`,
      })
      .from(department)
      .where(
        and(labelMaintenanceCondition(department, 'department'),opts.companyIds ? opts.companyIds.length ? inArray(department.companyId,opts.companyIds) : sql`false` : undefined),
      )
      .orderBy(department.name,department.id).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1))),
  );
}

export function listPositionsForLabels(
  ctx: SessionContext,
  opts: { companyIds?: string[] } = {},
) {
  return withTenant(ctx, async (tx) =>
    withLastUpdatedByNames(tx, boundedLabelMaintenanceRows(await tx
      .select({
        id: position.id,
        companyId: position.companyId,
        title: position.title,
        // 797e3523: optional short code shown in the System Labels grid.
        label: position.label,
        jobFamily: position.jobFamily,
        description: position.description,
        archivedAt: position.archivedAt,
        isGlobal: position.isGlobal,
        assignedCompanyIds: labelCompanyIdsSql(position, 'position'),
        createdAt: position.createdAt,
        lastUpdatedAt: lastUpdatedAtSql('position', position.id),
        lastUpdatedById: lastUpdatedByIdSql('position', position.id),
        inUse: sql<boolean>`exists (select 1 from assignment a where a.position_id = position.id and a.superseded_at is null)`,
      })
      .from(position)
      .where(
        and(labelMaintenanceCondition(position, 'position'),opts.companyIds ? opts.companyIds.length ? inArray(position.companyId,opts.companyIds) : sql`false` : undefined),
      )
      .orderBy(position.title,position.id).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1))),
  );
}

export function listCostCentersForLabels(
  ctx: SessionContext,
  opts: { companyIds?: string[] } = {},
) {
  return withTenant(ctx, async (tx) =>
    withLastUpdatedByNames(tx, boundedLabelMaintenanceRows(await tx
      .select({
        id: costCenter.id,
        companyId: costCenter.companyId,
        code: costCenter.code,
        name: costCenter.name,
        // 797e3523: optional short code shown in the System Labels grid.
        label: costCenter.label,
        description: costCenter.description,
        archivedAt: costCenter.archivedAt,
        isGlobal: costCenter.isGlobal,
        assignedCompanyIds: labelCompanyIdsSql(costCenter, 'cost_center'),
        createdAt: costCenter.createdAt,
        lastUpdatedAt: lastUpdatedAtSql('cost-center', costCenter.id),
        lastUpdatedById: lastUpdatedByIdSql('cost-center', costCenter.id),
        inUse: sql<boolean>`exists (select 1 from assignment a where a.cost_center_id = cost_center.id and a.superseded_at is null) or app.cost_allocation_label_in_use(cost_center.id)`,
      })
      .from(costCenter)
      .where(
        and(labelMaintenanceCondition(costCenter, 'cost_center'),opts.companyIds ? opts.companyIds.length ? inArray(costCenter.companyId,opts.companyIds) : sql`false` : undefined),
      )
      .orderBy(costCenter.code,costCenter.id).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1))),
  );
}

export function listBusinessUnitsForLabels(
  ctx: SessionContext,
  opts: { companyIds?: string[] } = {},
) {
  return withTenant(ctx, async (tx) =>
    withLastUpdatedByNames(tx, boundedLabelMaintenanceRows(await tx
      .select({
        id: businessUnit.id,
        companyId: businessUnit.companyId,
        code: businessUnit.code,
        name: businessUnit.name,
        // 797e3523: optional short code shown in the System Labels grid.
        label: businessUnit.label,
        // 6fadb036: the BU head an approval `business_unit_head` step routes to (nullable).
        headEmploymentId: businessUnit.headEmploymentId,
        description: businessUnit.description,
        archivedAt: businessUnit.archivedAt,
        isGlobal: businessUnit.isGlobal,
        assignedCompanyIds: labelCompanyIdsSql(businessUnit, 'business_unit'),
        createdAt: businessUnit.createdAt,
        lastUpdatedAt: lastUpdatedAtSql('business-unit', businessUnit.id),
        lastUpdatedById: lastUpdatedByIdSql('business-unit', businessUnit.id),
        inUse: sql<boolean>`exists (select 1 from department d where d.business_unit_id = business_unit.id)`,
      })
      .from(businessUnit)
      .where(
        and(labelMaintenanceCondition(businessUnit, 'business_unit'),opts.companyIds ? opts.companyIds.length ? inArray(businessUnit.companyId,opts.companyIds) : sql`false` : undefined),
      )
      .orderBy(businessUnit.code,businessUnit.id).limit(SYSTEM_LABEL_MAINTENANCE_LIMIT+1))),
  );
}



// ───────────────────────── Public holiday calendar ─────────────────────────
// Holidays are country-scoped (the attendance/leave working-day counters match on company.country),
// not company-scoped — the table is keyed (tenant, country, holiday_date). Admin-only writes (RLS 0006).

/** List holidays for the tenant, newest first. Optionally filter by country, calendar year, and/or the
 *  owning company (org-scoped rows). Returns raw scope fields (state, companyId) + the joined company name
 *  so the UI can build a scope label from the static i18n key map (National / State:X / Group:<name>). */
export function listHolidays(
  ctx: SessionContext,
  opts: { country?: string; year?: number; companyId?: string; holidayGroupId?: string } = {},
) {
  return withTenant(ctx, (tx) => {
    const filters = [
      opts.country ? eq(holiday.country, opts.country) : undefined,
      opts.year ? sql`extract(year from ${holiday.holidayDate}) = ${opts.year}` : undefined,
      opts.companyId ? eq(holiday.companyId, opts.companyId) : undefined,
      opts.holidayGroupId ? eq(holiday.holidayGroupId, opts.holidayGroupId) : undefined,
    ].filter(Boolean);
    return tx
      .select({
        id: holiday.id,
        country: holiday.country,
        state: holiday.state,
        companyId: holiday.companyId,
        companyName: company.legalName,
        // R18 a519a96e: group-scoped "additional day" rows carry their owning group so the UI can badge them.
        holidayGroupId: holiday.holidayGroupId,
        holidayGroupName: holidayGroup.name,
        holidayDate: holiday.holidayDate,
        name: holiday.name,
        // Follow-on #15b (ADR-0063): surface the provisional marker so the UI can render a Tentative badge.
        tentative: holiday.tentative,
        // 66b8f5a8 — Holiday master fields (migration 0190).
        holidayCode: holiday.holidayCode,
        holidayType: holiday.holidayType,
        description: holiday.description,
        active: holiday.active,
        // 2f9fa1de (10230): the rows of one multi-state holiday share it; the screen shows one line per set
        // (lib/holiday-sets.ts groupHolidaySets). NULL = a set of its own row.
        holidaySetId: holiday.holidaySetId,
      })
      .from(holiday)
      .leftJoin(company, eq(company.id, holiday.companyId))
      .leftJoin(holidayGroup, eq(holidayGroup.id, holiday.holidayGroupId))
      .where(filters.length ? and(...filters) : undefined)
      // 2f9fa1de: a set's rows share their date; name, then state (National first) and id keep each set's rows
      // together and the order stable from one render to the next.
      .orderBy(holiday.holidayDate, holiday.name, sql`${holiday.state} nulls first`, holiday.id);
  });
}

/** Distinct years that have at least one holiday — drives the year filter UI. */
export function listHolidayYears(ctx: SessionContext) {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({ year: sql<number>`extract(year from ${holiday.holidayDate})::int` })
      .from(holiday)
      .groupBy(sql`extract(year from ${holiday.holidayDate})`)
      .orderBy(sql`extract(year from ${holiday.holidayDate}) desc`);
    return rows.map((r) => r.year);
  });
}

/** The Holidays dialog's create, in its own transaction (createHolidayTx below holds each row's write).
 *
 *  2f9fa1de — ONE HOLIDAY FOR SEVERAL STATES. `states` is the dialog's National / State multi-select: [] or [null] is
 *  National, otherwise one row per state is written (holiday_uq and holiday_scope_excl are unchanged, so every reader
 *  still reads one row per state) and the rows share a new holiday_set_id (migration 10230). A single state or National
 *  stays a set of one (holiday_set_id NULL). `state` is the older single-value input and is used when `states` is not
 *  given. National together with a state is refused, and so is a national holiday whose name is already a state
 *  holiday on that date (or the other way round): a holiday is national or for some states, never both. */
export async function createHoliday(
  ctx: SessionContext,
  // 66b9acc6 (stage 2) — `addToGroupIds`: the Holiday Groups the Holidays dialog ticked the new holiday into (the groups
  // that already have ticks in its year). Written in the SAME transaction through addGroupHolidaysTx (setGroupHolidaysTx:
  // same locks, checks and holiday-group.holidays.set event), so the holiday and its group ticks commit together.
  p: CreateHolidayInput & { states?: readonly (string | null)[]; addToGroupIds?: readonly string[] },
) {
  p = { ...p, states: p.states ? [...p.states] : undefined, addToGroupIds: p.addToGroupIds ? [...p.addToGroupIds] : undefined };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  assertHolidayAdmin(ctx);
  const country = isoCode(p.country, 'MY', 'Country');
  const scopes = nationalWhenEveryPackState(holidayScopeStates(p.states, p.state), country);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.holidayDate)) throw new Error('Holiday date must be YYYY-MM-DD');
  const name = cleanName(p.name, 'Holiday name');
  return withTenant(ctx, async (tx) => {
    const holidaySetId = scopes.length > 1 ? randomUUID() : null;
    if (!p.companyId?.trim() && !p.holidayGroupId?.trim()) {
      // The overlap read runs under the same write locks createHolidayTx takes (advisory, re-entrant in one
      // transaction), so a concurrent save cannot slip a national row in between the check and the insert.
      await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
      await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
      await assertNoNationalStateOverlapTx(tx, ctx, { country, holidayDate: p.holidayDate, name, states: scopes, exclude: [] });
    }
    // One row per state through the one writer (validation, locks, insert, holiday.created): at most one per state of
    // the country's pack, so the loop is bounded by the pack, never by data.
    const ids: string[] = [];
    const { addToGroupIds, ...row } = p;
    for (const state of scopes) ids.push((await createHolidayTx(tx, ctx, { ...row, state, holidaySetId })).id);
    // One write per group the admin ticked (bounded by the tenant's Holiday Groups, never by employees or rows).
    for (const groupId of [...new Set((addToGroupIds ?? []).map((g) => g.trim()).filter(Boolean))])
      await addGroupHolidaysTx(tx, ctx, { groupId, holidayIds: ids });
    return { id: ids[0], ids, holidaySetId };
  });
}

/** 0c726f32 — the ONE holiday writer, in the caller's transaction: validation, the Access and leave-dependency write
 *  locks, the insert and its holiday.created event. createHoliday (the Holidays dialog) and the Malaysia public holiday
 *  load (core/holiday-pack-load.ts, one background step of about ten holidays) both write through it, so a loaded
 *  holiday has the same checks and the same audit trail as a hand-added one. */
export type CreateHolidayInput = {
    country: string;
    holidayDate: string;
    name: string;
    state?: string | null;
    companyId?: string | null;
    // R18 a519a96e: set = a GROUP-scoped "additional day" that applies only to staff resolving through
    // that holiday group (or a child group inheriting from it) — the per-office extra.
    holidayGroupId?: string | null;
    // Follow-on #15b (ADR-0063): provisional date for a not-yet-gazetted holiday. Still counts as a holiday.
    // 2f9fa1de: the dialog shows it inverted, as "Gazetted Public Holiday" (gazetted = !tentative).
    tentative?: boolean;
    // 66b8f5a8 — Holiday master fields (migration 0190). All optional; defaults reproduce today's behaviour.
    holidayCode?: string | null;
    holidayType?: string;
    description?: string | null;
    active?: boolean;
    /** 2f9fa1de (migration 10230) — the set this row belongs to; null or absent = a set of its own row. */
    holidaySetId?: string | null;
    /** 2f9fa1de — internal: a new state row joining a set that is already 'optional' keeps the set's type. Nothing
     *  else may write a new 'optional' holiday. */
    allowRetiredType?: boolean;
};

/** 2f9fa1de — what the Holidays dialog offers for a new or edited holiday. 'optional' stays in HOLIDAY_TYPES (the DB
 *  CHECK is unchanged and existing optional rows keep working and counting as holidays); it is no longer offered. */
export const OFFERED_HOLIDAY_TYPES = ['public', 'company'] as const;
const OPTIONAL_RETIRED_MESSAGE =
  `Optional holidays are no longer offered. Choose Public Holiday or ${ORGANISATION_NAME_DEFAULTS.en['legalEntity.one']} Holiday.`;
// Owner decision (2f9fa1de, 20 Dec 2026): a Company Holiday belongs to a Holiday Group, never to a company. A
// company-scoped row replaces that company's whole calendar for the year (core/holidays.ts Step 1), so a new
// company-scoped Company Holiday would wipe its staff's public holidays. Existing company rows keep working as they are.
const COMPANY_HOLIDAY_SCOPE_MESSAGE =
  `A ${ORGANISATION_NAME_DEFAULTS.en['legalEntity.one']} Holiday must belong to a Holiday Group, so it never applies to everyone.`;
/** 2f9fa1de — the holiday writers check the administrator themselves. Row security on holiday (0006) checks is_admin()
 *  only on rows written (WITH CHECK), not on rows deleted (USING is tenant only), so a delete must not rely on it. */
const HOLIDAY_ADMIN_MESSAGE = 'Only an HR administrator can change holidays.';
function assertHolidayAdmin(ctx: SessionContext) {
  if (!isAdmin(ctx)) throw new Error(HOLIDAY_ADMIN_MESSAGE);
}
const NATIONAL_OR_STATES_MESSAGE = 'A holiday is either National or for one or more states, not both.';
/** 66b9acc6 (stage 3) — an EMPTY National / State selection is no longer National: the Holidays dialog now offers
 *  "Select all (National)", and saving with nothing ticked is refused here and in saveHolidayAction. */
export const HOLIDAY_STATES_REQUIRED_MESSAGE = 'Choose at least one state, or Select all for a National holiday.';
const HOLIDAY_SET_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** 2f9fa1de — the dialog's National / State choice as the rows to write: [null] is National, otherwise the distinct
 *  states in the order given. `states` wins; `state` is the older single-value input. National with a state is
 *  refused as a duplicate.
 *
 *  66b9acc6 (stage 3) — `states: []` (nothing ticked) is REFUSED rather than read as National: National is `[null]`
 *  (the dialog's "Select all (National)"), or every state of the country's pack (nationalWhenEveryPackState). The
 *  older single `state` input is unchanged: null or '' there is still National. */
function holidayScopeStates(
  states: readonly (string | null | undefined)[] | undefined,
  state: string | null | undefined,
): (string | null)[] {
  if (states !== undefined && states.length === 0) throw new Error(HOLIDAY_STATES_REQUIRED_MESSAGE);
  const cleaned = (states ?? [state ?? null]).map((s) => (typeof s === 'string' ? s.trim() : '') || null);
  const named = [...new Set(cleaned.filter((s): s is string => s !== null))];
  if (named.length && cleaned.includes(null)) throw new DuplicateError(NATIONAL_OR_STATES_MESSAGE);
  return named.length ? named : [null];
}

/** 66b9acc6 (stage 3) — every state and federal territory of the country's pack ticked IS a National holiday: one
 *  National row, not one row per state. The two are not the same — a National row also reaches staff with no state
 *  on their record — and the owner chose "all ticked = National". A country whose pack lists no states is National
 *  only, so nothing changes for it. Pure; bounded by the pack. */
function nationalWhenEveryPackState(scopes: (string | null)[], country: string): (string | null)[] {
  const pack = statesForCountries([country]);
  if (!pack.size || scopes.includes(null)) return scopes;
  // Exactly the pack: an unknown label alongside is left for the writer to refuse, never silently dropped.
  const named = new Set(scopes);
  return named.size === pack.size && [...named].every((st) => st !== null && pack.has(st)) ? [null] : scopes;
}

/** 2f9fa1de — National together with a state for the same holiday on the same date is a duplicate: a national row
 *  under this name refuses state rows, and a state row under this name refuses a national one. Company and Holiday
 *  Group rows are another scope and are not compared. One statement; `exclude` is the set being edited. */
async function assertNoNationalStateOverlapTx(
  tx: Tx,
  ctx: SessionContext,
  p: { country: string; holidayDate: string; name: string; states: readonly (string | null)[]; exclude: readonly string[] },
) {
  const national = p.states.length === 1 && p.states[0] === null;
  const [hit] = await tx.execute<{ state: string | null }>(sql`
    select state from holiday
    where tenant_id=${ctx.tenantId}::uuid and country=${p.country} and holiday_date=${p.holidayDate}::date
      and company_id is null and holiday_group_id is null
      and lower(btrim(name)) = lower(btrim(${p.name}))
      and ${national ? sql`state is not null` : sql`state is null`}
      and not (id = any(${`{${p.exclude.join(',')}}`}::uuid[]))
    limit 1`);
  if (!hit) return;
  throw new DuplicateError(
    national
      ? `“${p.name}” on ${p.holidayDate} is already a ${p.country} state holiday (${hit.state}). ${NATIONAL_OR_STATES_MESSAGE}`
      : `“${p.name}” on ${p.holidayDate} is already a ${p.country} national holiday. ${NATIONAL_OR_STATES_MESSAGE}`,
  );
}

export async function createHolidayTx(
  tx: Tx,
  ctx: SessionContext,
  p: CreateHolidayInput,
) {
  p = { ...p };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  assertHolidayAdmin(ctx);
  const country = isoCode(p.country, 'MY', 'Country');
  const name = cleanName(p.name, 'Holiday name');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.holidayDate)) throw new Error('Holiday date must be YYYY-MM-DD');
  const state = p.state?.trim() || null; // 2C: null = national (applies everywhere)
  const companyId = p.companyId?.trim() || null; // ADR-0055: set = business-group (company-subtree) scope
  const holidayGroupId = p.holidayGroupId?.trim() || null; // R18 a519a96e: set = holiday-group scope
  const tentative = p.tentative ?? false;
  // 66b8f5a8 — master fields. Empty strings ⇒ null (never store ""); type defaults to 'public'.
  const holidayCode = p.holidayCode?.trim() || null;
  const holidayType = cleanHolidayType(p.holidayType);
  const description = p.description?.trim() || null;
  const active = p.active ?? true;
  const holidaySetId = p.holidaySetId?.trim() || null;
  if (holidaySetId && !HOLIDAY_SET_ID.test(holidaySetId)) throw new Error('Unknown holiday set.');
  // 2f9fa1de — 'optional' is no longer offered for a new holiday (existing rows keep it), and a Company Holiday
  // belongs to a company or a Holiday Group, so a company's own day never applies to everyone by accident.
  if (holidayType === 'optional' && !p.allowRetiredType) throw new Error(OPTIONAL_RETIRED_MESSAGE);
  if (holidayType === 'company' && !holidayGroupId) throw new Error(COMPANY_HOLIDAY_SCOPE_MESSAGE);
  // Scope is single-axis: national, state, business-group, OR holiday-group — never two at once (mirrors
  // the DB CHECK holiday_scope_excl; thrown here so the user gets a clear message before the constraint).
  if ([state, companyId, holidayGroupId].filter(Boolean).length > 1)
    throw new Error('A holiday is scoped to a state, a company, or a holiday group — pick at most one.');
  // def44f29 — the label must be one of the country pack's states, exactly as updateHoliday requires. A
  // row for a state no employee can resolve to reaches nobody, and the edit dialog would show it as
  // national and silently clear it on the next Save; better refused at the door, in the same words.
  if (state && !statesForCountries([country]).has(state)) throw new Error(`Unknown state “${state}”.`);
  {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    let companyName: string | null = null;
    if (companyId) {
      // Cross-tenant FK guard: the FK is satisfied by any existing id, so verify the company is THIS
      // tenant's under the tenant-scoped role before trusting it (RLS on holiday alone can't catch this).
      const [c] = await tx
        .select({ name: company.legalName })
        .from(company)
        .where(and(eq(company.id, companyId), eq(company.tenantId, ctx.tenantId)))
        .limit(1);
      if (!c) throw new Error('Unknown company for this holiday scope.');
      companyName = c.name;
    }
    let groupName: string | null = null;
    if (holidayGroupId) {
      // Same cross-tenant FK guard for the group scope (mirrors the company check above).
      const [g] = await tx
        .select({ name: holidayGroup.name })
        .from(holidayGroup)
        .where(and(eq(holidayGroup.id, holidayGroupId), eq(holidayGroup.tenantId, ctx.tenantId)))
        .limit(1);
      if (!g) throw new Error('Unknown holiday group for this holiday scope.');
      groupName = g.name;
    }
    const [row] = await tx
      .insert(holiday)
      .values({
        tenantId: ctx.tenantId,
        country,
        state,
        companyId,
        holidayGroupId,
        holidayDate: p.holidayDate,
        name,
        tentative,
        holidayCode,
        holidayType,
        description,
        active,
        holidaySetId,
      })
      .returning({ id: holiday.id })
      .catch((e) => {
        if (isUniqueViolation(e)) {
          const scope = companyId
            ? `group ${companyName} `
            : holidayGroupId
              ? `${groupName} calendar `
              : state
                ? `${state} `
                : '';
          throw new DuplicateError(`A ${country} ${scope}holiday on ${p.holidayDate} already exists.`);
        }
        throw e;
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'holiday',
      aggregateId: row.id,
      eventType: 'holiday.created',
      actor: actorOf(ctx),
      // Scope-in-audit (ADR-0055 acceptance goal): carry the FULL scope, not just country/date/name.
      // 2f9fa1de: one event per row, as before; holidaySetId names the set a multi-state holiday's rows share.
      payload: {
        country,
        holidayDate: p.holidayDate,
        name,
        state,
        companyId,
        holidayGroupId,
        tentative,
        holidayCode,
        holidayType,
        description,
        active,
        holidaySetId,
      },
    });
    return row;
  }
}

/**
 * Follow-on #15b (ADR-0063) — edit an existing holiday's date, name and/or tentative flag. The missing
 * CRUD op: until now HR could only add + delete, so correcting a shifted (often last-minute gazetted) state
 * holiday meant losing the row's identity. Only the supplied fields change. Loads the before-row (throws
 * if missing), maps a collision to DuplicateError (same scope-aware message as create), and appends
 * holiday.updated {before, after}.
 *
 * def44f29 — NATIONAL / STATE IS EDITABLE HERE NOW. ADR-0063 documented scope as immutable ("a scope
 * change is delete + recreate"); the reporter's complaint was exactly that delete-and-recreate. The
 * single-axis rule (holiday_scope_excl) is what made immutability cheap, and it is kept by narrowing the
 * change to the ONE axis the Holidays screen edits: `state` may move between national (null) and one of
 * the row's country's states. A row scoped to a business group (companyId) or a holiday group
 * (holidayGroupId) is refused a state — giving it one would be a second axis — so those rows keep the
 * "delete + recreate" rule, which nothing on the screen offers anyway (the dialog shows a fixed label).
 * `country` stays immutable: the dialog shows it read-only on edit.
 *
 * 2f9fa1de — THE WHOLE SET, IN ONE TRANSACTION. `id` names any row of a holiday; every row of its set
 * (holiday_set_id, NULL = the row alone) takes the edit. `states` is the set's new National / State
 * ([] or [null] = National); `state` is the older single value. Rows whose state stays are updated, a row
 * whose state leaves the set moves to a state that joins it (so a National ↔ state move keeps the row's
 * identity, as before), what is left over is deleted or created through createHolidayTx. One event per
 * row (holiday.updated / holiday.deleted / holiday.created), each carrying holidaySetId. Switching a
 * holiday to 'optional' is refused (no longer offered); an existing optional holiday keeps working. A
 * holiday set to Company Holiday must already belong to a company or a Holiday Group.
 */
export async function updateHoliday(
  ctx: SessionContext,
  // 66b8f5a8: the master fields (holidayCode/holidayType/description/active) are EDITABLE here. Each is
  // tri-state via `undefined` = leave untouched.
  p: {
    id: string;
    holidayDate?: string;
    name?: string;
    tentative?: boolean;
    holidayCode?: string | null;
    holidayType?: string;
    description?: string | null;
    active?: boolean;
    /** def44f29 — undefined = leave unchanged; null or '' = national; a string = that state (validated
     *  against the row's country pack). Refused on a business-group / holiday-group row. */
    state?: string | null;
    /** 2f9fa1de — the set's National / State; wins over `state`. undefined = leave unchanged. */
    states?: readonly (string | null)[];
  },
) {
  p = { ...p, states: p.states ? [...p.states] : undefined };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  assertHolidayAdmin(ctx);
  // Validate up front (before any DB work), reusing create's guards so update is no laxer than create.
  if (p.holidayDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(p.holidayDate)) {
    throw new Error('Holiday date must be YYYY-MM-DD');
  }
  const nextName = p.name !== undefined ? cleanName(p.name, 'Holiday name') : undefined;
  const nextType = p.holidayType !== undefined ? cleanHolidayType(p.holidayType) : undefined;
  const requestedStates =
    p.states !== undefined ? holidayScopeStates(p.states, null) : p.state !== undefined ? holidayScopeStates(undefined, p.state) : undefined;
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    // The row and the rest of its set, in one read (a NULL set id matches nothing but the row itself).
    const befores = await tx
      .select({
        id: holiday.id,
        holidaySetId: holiday.holidaySetId,
        country: holiday.country,
        state: holiday.state,
        companyId: holiday.companyId,
        holidayGroupId: holiday.holidayGroupId,
        holidayDate: holiday.holidayDate,
        name: holiday.name,
        tentative: holiday.tentative,
        holidayCode: holiday.holidayCode,
        holidayType: holiday.holidayType,
        description: holiday.description,
        active: holiday.active,
      })
      .from(holiday)
      .where(
        sql`${holiday.id} = ${p.id}::uuid or (${holiday.tenantId} = ${ctx.tenantId}::uuid and ${holiday.holidaySetId} = (select h.holiday_set_id from holiday h where h.id = ${p.id}::uuid))`,
      )
      .orderBy(sql`${holiday.state} nulls first`, holiday.id)
      .for('update');
    const before = befores.find((r) => r.id === p.id);
    if (!before) throw new Error('Holiday not found');
    // 66b9acc6 (stage 3) — every pack state ticked is National (one row), judged against the row's own country.
    const nextStates = requestedStates && nationalWhenEveryPackState(requestedStates, before.country);

    // def44f29 — a National / State move. Checked against the BEFORE row because the refusal is about what
    // the row already is: a business-group or holiday-group row cannot take a state (single-axis,
    // holiday_scope_excl — and the DB CHECK would refuse it too, one unreadable message later). The label
    // is judged against the row's own country pack, the same vocabulary the holiday-group form validates
    // against, so a MY row cannot be given a state Malaysia does not have.
    const currentStates = befores.map((r) => r.state);
    const desired = nextStates ?? currentStates;
    const scopeChanged =
      nextStates !== undefined &&
      (nextStates.length !== currentStates.length || nextStates.some((s) => !currentStates.includes(s)));
    if (scopeChanged) {
      if (before.companyId || before.holidayGroupId)
        throw new Error(
          `This holiday belongs to a ${ORGANISATION_NAME_DEFAULTS.en['groupRoot.oneLower']} or holiday group, so its National / State cannot be changed.`,
        );
      for (const s of nextStates) if (s && !statesForCountries([before.country]).has(s)) throw new Error(`Unknown state “${s}”.`);
    }
    // 2f9fa1de — no holiday becomes 'optional' any more; one that already is may stay so.
    if (nextType === 'optional' && befores.some((r) => r.holidayType !== 'optional')) throw new Error(OPTIONAL_RETIRED_MESSAGE);
    // Switching to Company Holiday needs a Holiday Group row; a row that already is one keeps its type on any edit.
    if (nextType === 'company' && !before.holidayGroupId && befores.some((r) => r.holidayType !== 'company')) {
      throw new Error(COMPANY_HOLIDAY_SCOPE_MESSAGE);
    }
    const afterName = nextName ?? before.name;
    const afterDate = p.holidayDate ?? before.holidayDate;
    if (!before.companyId && !before.holidayGroupId && (scopeChanged || afterName !== before.name || afterDate !== before.holidayDate)) {
      await assertNoNationalStateOverlapTx(tx, ctx, {
        country: before.country, holidayDate: afterDate, name: afterName, states: desired, exclude: befores.map((r) => r.id),
      });
    }

    // Which rows stay, which move to a state that joins the set (the edited row first, so its id survives), which
    // are deleted, and which states are created.
    const wanted = new Set(desired);
    const kept = befores.filter((r) => wanted.has(r.state));
    const leaving = befores.filter((r) => !wanted.has(r.state)).sort((a, b) => Number(b.id === p.id) - Number(a.id === p.id));
    const keptStates = new Set(kept.map((r) => r.state));
    const arriving = desired.filter((s) => !keptStates.has(s));
    const moved = leaving.slice(0, arriving.length).map((row, i) => ({ row, state: arriving[i] }));
    const removed = leaving.slice(arriving.length);
    const added = arriving.slice(leaving.length);
    const holidaySetId = desired.length > 1 ? (before.holidaySetId ?? randomUUID()) : before.holidaySetId;

    if (removed.length) {
      const gone = await tx
        .delete(holiday)
        .where(inArray(holiday.id, removed.map((r) => r.id)))
        .returning({ id: holiday.id });
      for (const r of removed.filter((x) => gone.some((g) => g.id === x.id))) {
        await appendEvent(tx, {
          tenantId: ctx.tenantId,
          aggregateType: 'holiday',
          aggregateId: r.id,
          eventType: 'holiday.deleted',
          actor: actorOf(ctx),
          payload: {
            country: r.country, holidayDate: r.holidayDate, name: r.name, state: r.state, companyId: r.companyId,
            holidayGroupId: r.holidayGroupId, holidaySetId: r.holidaySetId,
          },
        });
      }
    }

    const ids: string[] = [];
    for (const { row, state } of [...kept.map((row) => ({ row, state: row.state })), ...moved]) {
      const after = {
        holidayDate: afterDate,
        name: afterName,
        tentative: p.tentative ?? row.tentative,
        holidayCode: p.holidayCode !== undefined ? p.holidayCode?.trim() || null : row.holidayCode,
        holidayType: nextType ?? row.holidayType,
        description: p.description !== undefined ? p.description?.trim() || null : row.description,
        active: p.active ?? row.active,
        state,
        holidaySetId,
      };
      await tx
        .update(holiday)
        .set({
          holidayDate: after.holidayDate,
          name: after.name,
          tentative: after.tentative,
          holidayCode: after.holidayCode,
          holidayType: after.holidayType,
          description: after.description,
          active: after.active,
          state: after.state,
          holidaySetId: after.holidaySetId,
        })
        .where(eq(holiday.id, row.id))
        .catch((e) => {
          if (isUniqueViolation(e)) {
            // The AFTER scope names the collision (mirrors create): moving a Sabah row to national collides
            // with the national row on that date, and the message must say "national", not "Sabah".
            const scope = row.companyId
              ? 'group '
              : row.holidayGroupId
                ? 'calendar '
                : after.state
                  ? `${after.state} `
                  : '';
            throw new DuplicateError(`A ${row.country} ${scope}holiday on ${after.holidayDate} already exists.`);
          }
          throw e;
        });
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'holiday',
        aggregateId: row.id,
        eventType: 'holiday.updated',
        actor: actorOf(ctx),
        // Scope-in-audit (ADR-0055): carry the scope on both sides. def44f29 — `after.state` is the NEW
        // state now (it used to copy before.state), so a national ↔ state move is readable from the ledger.
        payload: {
          before: {
            holidayDate: row.holidayDate,
            name: row.name,
            tentative: row.tentative,
            holidayCode: row.holidayCode,
            holidayType: row.holidayType,
            description: row.description,
            active: row.active,
            country: row.country,
            state: row.state,
            companyId: row.companyId,
            holidayGroupId: row.holidayGroupId,
            holidaySetId: row.holidaySetId,
          },
          after: {
            ...after,
            country: row.country,
            companyId: row.companyId,
            holidayGroupId: row.holidayGroupId,
          },
        },
      });
      ids.push(row.id);
    }
    for (const state of added) {
      const created = await createHolidayTx(tx, ctx, {
        country: before.country,
        holidayDate: afterDate,
        name: afterName,
        state,
        tentative: p.tentative ?? before.tentative,
        holidayCode: p.holidayCode !== undefined ? p.holidayCode : before.holidayCode,
        holidayType: nextType ?? before.holidayType,
        description: p.description !== undefined ? p.description : before.description,
        active: p.active ?? before.active,
        holidaySetId,
        allowRetiredType: true,
      });
      ids.push(created.id);
    }
    return { id: ids.includes(p.id) ? p.id : ids[0], ids, holidaySetId };
  });
}

/** Remove a holiday. 2f9fa1de — the whole set the row belongs to (holiday_set_id), in one statement, with one
 *  holiday.deleted event per row as before. A row without a set id is removed alone. */
export async function deleteHoliday(ctx: SessionContext, p: { id: string }) {
  p = { ...p };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  // Holiday security hotfix — RLS does not stop a tenant member's DELETE on holiday (0006: tenant-only USING), so this
  // check is what keeps a non-administrator from removing holidays.
  assertHolidayAdmin(ctx);
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    const deleted = await tx
      .delete(holiday)
      .where(
        sql`${holiday.id} = ${p.id}::uuid or (${holiday.tenantId} = ${ctx.tenantId}::uuid and ${holiday.holidaySetId} = (select h.holiday_set_id from holiday h where h.id = ${p.id}::uuid))`,
      )
      .returning({
        id: holiday.id,
        country: holiday.country,
        holidayDate: holiday.holidayDate,
        name: holiday.name,
        // Echo full scope so the holiday.deleted payload mirrors holiday.created (ADR-0055).
        state: holiday.state,
        companyId: holiday.companyId,
        holidayGroupId: holiday.holidayGroupId,
        holidaySetId: holiday.holidaySetId,
      });
    for (const { id, ...row } of deleted) {
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'holiday',
        aggregateId: id,
        eventType: 'holiday.deleted',
        actor: actorOf(ctx),
        payload: { ...row },
      });
    }
  });
}

// ───────────────────────── Holiday groups ─────────────────────────
// A holiday group is a NAMED bundle of states (pack `states` labels). It is delivered OVER the existing state
// engine: holidays are not re-tagged; the resolver (core/leave.ts) expands the assigned group to its
// member states and feeds them into the same holiday.state UNION predicate as work_state. Admin-only
// writes (RLS 0100). Assignment lives on employment.holiday_group_id (mutually exclusive with work_state).

/** Sanitise + validate a group's member states, de-duplicated.
 *
 *  ADR-0077 slice 6 — this used the UNION across every registered pack, with a comment saying
 *  per-company narrowing was a later slice. A holiday group is TENANT-level, so there is no single
 *  company to narrow by; it now narrows to the countries the tenant's companies actually operate in,
 *  which is the same rule one level up. A tenant that operates only Malaysia can no longer be given a
 *  Singapore state on a calendar its employees will never match against. See core/state-vocabulary.ts.
 *
 *  For a 'custom' calendar
 *  states supply nothing (national is NOT auto-added) so an empty list is allowed; for 'standard'/'extended'
 *  the states[] ARE the gazette state source, so at least one is required (a zero-state non-custom group ==
 *  national, which already exists) — UNLESS the group has a PARENT (R18 a519a96e): then the parent's
 *  archetype + states[] are the gazette source and the child may carry zero states of its own. */
function cleanHolidayGroupStates(
  states: string[] | undefined,
  archetype: HolidayGroupArchetype,
  hasParent: boolean,
  tenantCountries: readonly (string | null)[],
): string[] {
  const valid = statesForCountries(tenantCountries);
  const out = [...new Set((states ?? []).map((s) => (s ?? '').trim()).filter(Boolean))];
  if (archetype !== 'custom' && out.length === 0 && !hasParent)
    throw new Error('A standard or extended holiday calendar must include at least one state.');
  for (const s of out) {
    if (!valid.has(s)) throw new Error(`Unknown state “${s}”.`);
  }
  return out;
}

/**
 * The distinct countries this tenant's companies operate in — the state vocabulary a TENANT-level
 * calendar is judged against. Read inside the tx so RLS scopes it to the caller's own tenant.
 *
 * A tenant with no companies yet resolves to an empty set, which rejects every state. That is the right
 * refusal rather than an edge case to paper over: a holiday calendar keyed to states, in a tenant that
 * operates in no country, cannot match anybody.
 */
async function tenantCompanyCountries(tx: Tx): Promise<string[]> {
  const rows = await tx.selectDistinct({ country: company.country }).from(company);
  return rows.map((r) => r.country).filter((c): c is string => !!c);
}

/** R18 a519a96e — validate a prospective PARENT group inside the tx: it must exist in THIS tenant (the FK
 *  alone would accept a cross-tenant id) and must itself be parentless (single-level nesting only: base
 *  group → office groups; no chains, so no cycles are possible without recursive writes). Returns the
 *  parent's name for events/messages. */
async function assertValidParentGroup(tx: Tx, tenantId: string, parentGroupId: string): Promise<string> {
  const [parent] = await tx
    .select({ name: holidayGroup.name, parentGroupId: holidayGroup.parentGroupId })
    .from(holidayGroup)
    .where(and(eq(holidayGroup.id, parentGroupId), eq(holidayGroup.tenantId, tenantId)))
    .limit(1);
  if (!parent) throw new Error('Unknown parent holiday group.');
  if (parent.parentGroupId)
    throw new Error('A parent holiday group cannot itself inherit from another group (one level only).');
  return parent.name;
}

/** All holiday groups for the tenant (id, name, states, archetype, parent), ordered by name. The parent's
 *  name is joined via a self-alias so the UI can render the "Inherits from {name}" badge. Read-only — no
 *  event. */
export function listHolidayGroups(ctx: SessionContext) {
  const parentGroup = alias(holidayGroup, 'parent_group');
  return withTenant(ctx, (tx) =>
    tx
      .select({
        id: holidayGroup.id,
        name: holidayGroup.name,
        // 66b8f5a8 — Holiday Group master fields (migration 0190).
        code: holidayGroup.code,
        description: holidayGroup.description,
        active: holidayGroup.active,
        states: holidayGroup.states,
        archetype: holidayGroup.archetype,
        parentGroupId: holidayGroup.parentGroupId,
        parentName: parentGroup.name,
      })
      .from(holidayGroup)
      .leftJoin(parentGroup, eq(parentGroup.id, holidayGroup.parentGroupId))
      .orderBy(holidayGroup.name),
  );
}

/** 66b8f5a8 — a single holiday group by id (for the dedicated edit page), including the master fields and
 *  parent name. Read-only — no event. Returns null when not found (or not visible under RLS). */
export function getHolidayGroup(ctx: SessionContext, p: { id: string }) {
  const parentGroup = alias(holidayGroup, 'parent_group');
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        id: holidayGroup.id,
        name: holidayGroup.name,
        code: holidayGroup.code,
        description: holidayGroup.description,
        active: holidayGroup.active,
        states: holidayGroup.states,
        archetype: holidayGroup.archetype,
        parentGroupId: holidayGroup.parentGroupId,
        parentName: parentGroup.name,
      })
      .from(holidayGroup)
      .leftJoin(parentGroup, eq(parentGroup.id, holidayGroup.parentGroupId))
      .where(eq(holidayGroup.id, p.id))
      .limit(1);
    return row ?? null;
  });
}

/** 66b8f5a8 — the ids of the holidays explicitly TICKED into a group via the holiday_group_holiday junction.
 *  Drives the tick-list on the dedicated group page. Read-only — no event. */
export function listGroupHolidayIds(ctx: SessionContext, p: { groupId: string }) {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({ holidayId: holidayGroupHoliday.holidayId })
      .from(holidayGroupHoliday)
      .where(eq(holidayGroupHoliday.holidayGroupId, p.groupId));
    return rows.map((r) => r.holidayId);
  });
}

/** 66b8f5a8 — replace a group's ticked-holiday set with `holidayIds` (the reporter's tick-list). Computes
 *  the add/remove delta, applies it, and appends ONE holiday-group-holiday.set event carrying the before /
 *  after id sets (not a per-row event — the group is the aggregate). A cross-tenant/unknown holiday id is
 *  rejected (the FK + RLS backstop, but we validate for a friendly error). Idempotent: an unchanged set is a
 *  no-op that still records the (empty-delta) event for audit completeness. Runs inside the caller's tx when
 *  provided so it composes atomically with createHolidayGroup / updateHolidayGroup. */
async function setGroupHolidaysTx(
  tx: Tx,
  ctx: SessionContext,
  p: { groupId: string; holidayIds: string[] },
): Promise<void> {
  p = { ...p, holidayIds: p.holidayIds.slice() };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  // Holiday security hotfix — removing a tick is a DELETE on holiday_group_holiday, which RLS (0194) lets any tenant
  // member through. Checked here too so every caller (create, update, the public wrapper) is covered.
  assertHolidayAdmin(ctx);
  await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
  const desired = [...new Set(p.holidayIds.map((s) => s.trim()).filter(Boolean))];
  // Validate every desired id belongs to THIS tenant's holiday set (RLS already scopes, but a clear error
  // beats a raw FK violation). Skip the query when nothing is desired.
  if (desired.length) {
    const found = await tx
      .select({ id: holiday.id })
      .from(holiday)
      .where(inArray(holiday.id, desired));
    const foundIds = new Set(found.map((r) => r.id));
    for (const id of desired) if (!foundIds.has(id)) throw new Error('Unknown holiday selected for this group.');
  }
  const existing = (
    await tx
      .select({ holidayId: holidayGroupHoliday.holidayId })
      .from(holidayGroupHoliday)
      .where(eq(holidayGroupHoliday.holidayGroupId, p.groupId))
  ).map((r) => r.holidayId);
  const existingSet = new Set(existing);
  const desiredSet = new Set(desired);
  const toAdd = desired.filter((id) => !existingSet.has(id));
  const toRemove = existing.filter((id) => !desiredSet.has(id));
  if (toRemove.length) {
    await tx
      .delete(holidayGroupHoliday)
      .where(
        and(
          eq(holidayGroupHoliday.holidayGroupId, p.groupId),
          inArray(holidayGroupHoliday.holidayId, toRemove),
        ),
      );
  }
  if (toAdd.length) {
    await tx
      .insert(holidayGroupHoliday)
      .values(toAdd.map((holidayId) => ({ tenantId: ctx.tenantId, holidayGroupId: p.groupId, holidayId })))
      .onConflictDoNothing();
  }
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'holiday-group-holiday',
    aggregateId: p.groupId,
    eventType: 'holiday-group.holidays.set',
    actor: actorOf(ctx),
    payload: { before: existing, after: desired, added: toAdd, removed: toRemove },
  });
}

/** 0c726f32 — tick holidays INTO a group without unticking any: the group's current ticks plus `holidayIds`, written
 *  through setGroupHolidaysTx (same locks, same checks, same holiday-group.holidays.set event, whose `removed` is then
 *  always empty). Used by the Malaysia public holiday load's group step; a group of another tenant or a deleted group is
 *  refused. Returns the ids that were newly ticked. */
export async function addGroupHolidaysTx(
  tx: Tx,
  ctx: SessionContext,
  p: { groupId: string; holidayIds: readonly string[] },
): Promise<string[]> {
  assertHolidayAdmin(ctx);
  const [g] = await tx
    .select({ id: holidayGroup.id })
    .from(holidayGroup)
    .where(and(eq(holidayGroup.id, p.groupId), eq(holidayGroup.tenantId, ctx.tenantId)))
    .limit(1);
  if (!g) throw new Error('Holiday group not found');
  const existing = (
    await tx
      .select({ holidayId: holidayGroupHoliday.holidayId })
      .from(holidayGroupHoliday)
      .where(eq(holidayGroupHoliday.holidayGroupId, p.groupId))
  ).map((r) => r.holidayId);
  const have = new Set(existing);
  const added = [...new Set(p.holidayIds)].filter((id) => !have.has(id));
  if (!added.length) return [];
  await setGroupHolidaysTx(tx, ctx, { groupId: p.groupId, holidayIds: [...existing, ...added] });
  return added;
}

/** 66b8f5a8 — public wrapper: set a group's ticked holidays in its own transaction. */
export async function setGroupHolidays(ctx: SessionContext, p: { groupId: string; holidayIds: string[] }) {
  p = { ...p, holidayIds: p.holidayIds.slice() };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  assertHolidayAdmin(ctx);
  return withTenant(ctx, (tx) => setGroupHolidaysTx(tx, ctx, p));
}

export async function createHolidayGroup(
  ctx: SessionContext,
  // 66b8f5a8 — code/description/active are the new master fields (migration 0190); holidayIds is the
  // reporter's tick-list (persisted to the holiday_group_holiday junction). All optional/backward compatible.
  //
  // 66b9acc6 (stage 2) — `states` is optional. The screen no longer offers Member States, Kind or Parent Group: a group
  // is the holidays ticked for each year. Omitted, the group stores no states, Kind 'standard' and no parent, so a year
  // it has not saved gives National holidays only (owner decision D1); no state is required. A caller that still passes
  // `states` (API, tests) keeps the older checks, including the refusal of an empty list for a standard calendar.
  p: {
    name: string;
    states?: string[];
    archetype?: string;
    parentGroupId?: string | null;
    code?: string | null;
    description?: string | null;
    active?: boolean;
    holidayIds?: string[];
  },
) {
  p = { ...p, states: p.states?.slice(), holidayIds: p.holidayIds?.slice() };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  assertHolidayAdmin(ctx);
  const name = cleanName(p.name, 'Group name');
  const archetype = cleanArchetype(p.archetype);
  const parentGroupId = p.parentGroupId?.trim() || null;
  const code = p.code?.trim() || null;
  const description = p.description?.trim() || null;
  const active = p.active ?? true;
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    // Inside the tx: the vocabulary depends on which countries this tenant operates in.
    const states =
      p.states === undefined && p.archetype === undefined && !parentGroupId
        ? []
        : cleanHolidayGroupStates(p.states, archetype, !!parentGroupId, await tenantCompanyCountries(tx));
    let parentName: string | null = null;
    if (parentGroupId) parentName = await assertValidParentGroup(tx, ctx.tenantId, parentGroupId);
    const [row] = await tx
      .insert(holidayGroup)
      .values({ tenantId: ctx.tenantId, name, code, description, active, states, archetype, parentGroupId })
      .returning({ id: holidayGroup.id })
      .catch((e) => {
        if (isUniqueViolation(e)) throw new DuplicateError(`A holiday group named “${name}” already exists.`);
        throw e;
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'holiday-group',
      aggregateId: row.id,
      eventType: 'holiday-group.created',
      actor: actorOf(ctx),
      payload: { name, code, description, active, states, archetype, parentGroupId, parentName },
    });
    // Persist the ticked-holiday set in the SAME tx (own holiday-group.holidays.set event) so a group and
    // its selection commit or roll back together.
    if (p.holidayIds !== undefined) await setGroupHolidaysTx(tx, ctx, { groupId: row.id, holidayIds: p.holidayIds });
    return row;
  });
}

export async function updateHolidayGroup(
  ctx: SessionContext,
  // 66b8f5a8 — code/description/active (master fields) and holidayIds (tick-list) are all tri-state via
  // `undefined` = leave untouched. holidayIds present ⇒ replace the junction set in this same tx.
  p: {
    id: string;
    name?: string;
    states?: string[];
    archetype?: string;
    parentGroupId?: string | null;
    code?: string | null;
    description?: string | null;
    active?: boolean;
    holidayIds?: string[];
  },
) {
  p = { ...p, states: p.states?.slice(), holidayIds: p.holidayIds?.slice() };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  assertHolidayAdmin(ctx);
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    const [before] = await tx
      .select({
        name: holidayGroup.name,
        code: holidayGroup.code,
        description: holidayGroup.description,
        active: holidayGroup.active,
        states: holidayGroup.states,
        archetype: holidayGroup.archetype,
        parentGroupId: holidayGroup.parentGroupId,
      })
      .from(holidayGroup)
      .where(eq(holidayGroup.id, p.id))
      .limit(1);
    if (!before) throw new Error('Holiday group not found');
    const name = p.name !== undefined ? cleanName(p.name, 'Group name') : before.name;
    const code = p.code !== undefined ? p.code?.trim() || null : before.code;
    const description = p.description !== undefined ? p.description?.trim() || null : before.description;
    const active = p.active ?? before.active;
    const archetype = p.archetype !== undefined ? cleanArchetype(p.archetype) : (before.archetype as HolidayGroupArchetype);
    // parentGroupId is tri-state: undefined → keep, ''/null → clear, an id → set (validated below).
    const parentGroupId =
      p.parentGroupId !== undefined ? p.parentGroupId?.trim() || null : before.parentGroupId;
    if (parentGroupId === p.id) throw new Error('A holiday group cannot be its own parent.');
    const states =
      p.states !== undefined
        ? cleanHolidayGroupStates(p.states, archetype, !!parentGroupId, await tenantCompanyCountries(tx))
        : (before.states as string[]);
    // A standard/extended calendar still needs ≥1 gazette state even if only the archetype changed —
    // unless a parent supplies the gazette source (R18 a519a96e).
    // 66b9acc6 (stage 2) — checked only when the caller changes one of the three. The screen no longer posts them, so a
    // save from it keeps whatever is stored (a group created on the new screen stores none: National in unsaved years).
    const automaticChanged = p.states !== undefined || p.archetype !== undefined || p.parentGroupId !== undefined;
    if (automaticChanged && archetype !== 'custom' && states.length === 0 && !parentGroupId)
      throw new Error('A standard or extended holiday calendar must include at least one state.');
    let parentName: string | null = null;
    if (parentGroupId && parentGroupId !== before.parentGroupId) {
      parentName = await assertValidParentGroup(tx, ctx.tenantId, parentGroupId);
      // Single-level nesting the other way round too: a group that already has CHILDREN cannot itself
      // become a child (locked so a concurrent createHolidayGroup pointing at us can't slip through).
      const children = await tx
        .select({ id: holidayGroup.id })
        .from(holidayGroup)
        .where(eq(holidayGroup.parentGroupId, p.id))
        .for('update');
      if (children.length > 0)
        throw new Error(
          `This group is the parent of ${children.length} other group${children.length === 1 ? '' : 's'} and cannot inherit from another group (one level only).`,
        );
    }
    await tx
      .update(holidayGroup)
      .set({ name, code, description, active, states, archetype, parentGroupId })
      .where(eq(holidayGroup.id, p.id))
      .catch((e) => {
        if (isUniqueViolation(e)) throw new DuplicateError(`A holiday group named “${name}” already exists.`);
        throw e;
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'holiday-group',
      aggregateId: p.id,
      eventType: 'holiday-group.updated',
      actor: actorOf(ctx),
      payload: {
        before: {
          name: before.name,
          code: before.code,
          description: before.description,
          active: before.active,
          states: before.states,
          archetype: before.archetype,
          parentGroupId: before.parentGroupId,
        },
        after: { name, code, description, active, states, archetype, parentGroupId, parentName },
      },
    });
    // 66b8f5a8 — replace the ticked-holiday set in the SAME tx when the caller supplied one.
    if (p.holidayIds !== undefined) await setGroupHolidaysTx(tx, ctx, { groupId: p.id, holidayIds: p.holidayIds });
    return { id: p.id };
  });
}

export async function deleteHolidayGroup(ctx: SessionContext, p: { id: string }) {
  p = { ...p };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  // Holiday security hotfix — RLS does not stop a tenant member's DELETE on holiday_group (0100: tenant-only USING).
  assertHolidayAdmin(ctx);
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    // R18 a519a96e: block deleting a PARENT while child groups still inherit from it (lock the children so
    // a concurrent re-parent can't race the guard). The ON DELETE SET NULL FK is the backstop — a bypassed
    // delete detaches children rather than orphaning them — but the friendly path is to re-parent first.
    const childRefs = await tx
      .select({ id: holidayGroup.id })
      .from(holidayGroup)
      .where(eq(holidayGroup.parentGroupId, p.id))
      .for('update');
    if (childRefs.length > 0) {
      throw new InUseError(
        'holiday group',
        `This holiday group is the parent of ${childRefs.length} other group${childRefs.length === 1 ? '' : 's'}. Detach or delete them before deleting it.`,
      );
    }
    // Lock the referencing employments inside the tx so the count can't change under us between the guard
    // and the delete. The ON DELETE SET NULL FK is the DB-level backstop (a lost race can't orphan); this
    // in-tx guard gives the friendly "still assigned to N employees" UX instead of silent reassignment.
    const refs = await tx
      .select({ id: employment.id })
      .from(employment)
      .where(eq(employment.holidayGroupId, p.id))
      .for('update');
    if (refs.length > 0) {
      throw new InUseError(
        'holiday group',
        `This holiday group is still assigned to ${refs.length} employee${refs.length === 1 ? '' : 's'}. Reassign them before deleting it.`,
      );
    }
    const [datedReference]=await tx.select({id:employmentHolidayCalendar.id}).from(employmentHolidayCalendar)
      .where(eq(employmentHolidayCalendar.holidayGroupId,p.id)).limit(1);
    if(datedReference)throw new InUseError('holiday group','This holiday group is retained in dated employee calendar history. Deactivate it to prevent new selections.');
    // ADR-0086 (item 0fe1ca2e, r331) — a SECOND guard sat here: delete was also blocked when a LOCATION
    // mapped to this calendar (ADR-0067 §(b)), so a mapped calendar could not be silently un-mapped from
    // every site that used it. Migration 0484 drops `location.holiday_group_id`, so there is no site
    // reference left to protect. The employment guard above is unchanged and is now the only one.
    // R18 a519a96e: the group's OWN group-scoped "additional day" holiday rows are removed by the
    // ON DELETE CASCADE FK on holiday.holiday_group_id — deliberate (extras have no meaning without the
    // group), covered by the holiday-group.deleted event below rather than per-row holiday.deleted events.
    const [deleted] = await tx
      .delete(holidayGroup)
      .where(eq(holidayGroup.id, p.id))
      .returning({
        name: holidayGroup.name,
        states: holidayGroup.states,
        parentGroupId: holidayGroup.parentGroupId,
      });
    if (!deleted) return;
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'holiday-group',
      aggregateId: p.id,
      eventType: 'holiday-group.deleted',
      actor: actorOf(ctx),
      payload: { name: deleted.name, states: deleted.states, parentGroupId: deleted.parentGroupId },
    });
  });
}

/** R18 a519a96e — one row of a group's EFFECTIVE calendar as shown on the admin Holidays screen.
 *  `source` drives the UI: 'own' rows belong to the group itself (editable); 'inherited' rows come from
 *  the parent group's extras, the gazette, or company ad-hoc days (read-only, "Inherited" badge). */
export type EffectiveGroupHolidayRow = {
  id: string;
  country: string;
  state: string | null;
  companyId: string | null;
  companyName: string | null;
  holidayGroupId: string | null;
  holidayDate: string;
  name: string;
  tentative: boolean;
  source: 'own' | 'inherited';
};

/**
 * R18 a519a96e — the EFFECTIVE calendar of a holiday group, resolved the same way holidayDatesFor
 * composes it (resolve-at-read; nothing is copied):
 *
 *   own group-scoped extras
 *   ∪ parent group's own extras                       (when a parent is set)
 *   ∪ gazette: national ∪ base.states                 (base = parent if set, else the group; skipped for
 *                                                      a 'custom' base — custom ignores the gazette)
 *   ∪ company ad-hoc rows                             (for an 'extended'/'custom' base — shown so the admin
 *                                                      sees the full extended calendar; which of these apply
 *                                                      to a given employee depends on their company chain)
 *
 * Because the parent is read LIVE, a holiday added to the parent group appears here (and in every linked
 * location's resolution) immediately — the reporter's Step-5 auto-sync. Read-only — no event.
 */
export function listGroupEffectiveHolidays(ctx: SessionContext, p: { groupId: string; year?: number }) {
  const parentGroup = alias(holidayGroup, 'parent_group');
  return withTenant(ctx, async (tx) => {
    const [g] = await tx
      .select({
        id: holidayGroup.id,
        name: holidayGroup.name,
        states: holidayGroup.states,
        archetype: holidayGroup.archetype,
        parentGroupId: holidayGroup.parentGroupId,
        parentName: parentGroup.name,
        parentStates: parentGroup.states,
        parentArchetype: parentGroup.archetype,
      })
      .from(holidayGroup)
      .leftJoin(parentGroup, eq(parentGroup.id, holidayGroup.parentGroupId))
      .where(eq(holidayGroup.id, p.groupId))
      .limit(1);
    if (!g) throw new Error('Holiday group not found');
    // With a parent, the parent's archetype + states ARE the gazette source (the child only adds extras).
    const baseArchetype = (g.parentGroupId ? g.parentArchetype : g.archetype) as HolidayGroupArchetype;
    const baseStates: string[] = g.parentGroupId
      ? Array.isArray(g.parentStates)
        ? (g.parentStates as string[])
        : []
      : Array.isArray(g.states)
        ? (g.states as string[])
        : [];

    const scopes = [eq(holiday.holidayGroupId, g.id)];
    if (g.parentGroupId) scopes.push(eq(holiday.holidayGroupId, g.parentGroupId));
    if (baseArchetype !== 'custom') {
      // Gazette half: national ∪ the base states (custom deliberately excludes the gazette).
      scopes.push(
        and(
          isNull(holiday.companyId),
          isNull(holiday.holidayGroupId),
          baseStates.length ? or(isNull(holiday.state), inArray(holiday.state, baseStates)) : isNull(holiday.state),
        )!,
      );
    }
    if (baseArchetype !== 'standard') {
      // Extended/custom calendars union the company-defined ad-hoc days (per-employee the resolver narrows
      // these to the employee's company chain; the admin view shows them all, labelled with the company).
      scopes.push(sql`${holiday.companyId} IS NOT NULL`);
    }
    const rows = await tx
      .select({
        id: holiday.id,
        country: holiday.country,
        state: holiday.state,
        companyId: holiday.companyId,
        companyName: company.legalName,
        holidayGroupId: holiday.holidayGroupId,
        holidayDate: holiday.holidayDate,
        name: holiday.name,
        tentative: holiday.tentative,
      })
      .from(holiday)
      .leftJoin(company, eq(company.id, holiday.companyId))
      .where(
        and(
          or(...scopes),
          p.year ? sql`extract(year from ${holiday.holidayDate}) = ${p.year}` : undefined,
        ),
      )
      .orderBy(holiday.holidayDate);
    return {
      group: { id: g.id, name: g.name, parentGroupId: g.parentGroupId, parentName: g.parentName },
      rows: rows.map(
        (r): EffectiveGroupHolidayRow => ({ ...r, source: r.holidayGroupId === g.id ? 'own' : 'inherited' }),
      ),
    };
  });
}

/**
 * The logins on the Users & roles screen (0279). Hidden-by-default lifecycle, matching the
 * `includeArchived` shape listCompanies/listJobGrades use in core/read.ts.
 *
 * Two ways a row is "switched off", surfaced as one status but distinguished by cause:
 *   • archivedAt set          → "Archived by an administrator", and Restore is offered.
 *   • blockedByTermination    → "Left the company". No Restore: the unwind is clearing the end dates
 *                               on the employment record, which restores access by itself.
 *
 * blockedByTermination is derived here through isLoginBlocked(), the SAME rule app.login_blocked()
 * enforces in SQL, so the screen can never claim someone has access that the auth path refuses (or
 * vice versa). test/user-lifecycle.test.ts pins the two against each other across a matrix.
 *
 * `name`/`email` come only from the joined person. Deliberately NOT falling back to the invitation
 * email: test/pdpa-erasure.test.ts erases person rows, and surfacing a retained invitation email for
 * an erased person would re-expose exactly what erasure removed. Such a row renders as an unlinked
 * login instead.
 */
export function listUsers(ctx: SessionContext, opts: { includeArchived?: boolean } = {}) {
  return withTenant(ctx, async (tx) => {
    const users = await tx
      .select({
        id: appUser.id,
        workosUserId: appUser.workosUserId,
        personId: appUser.personId,
        name: person.fullName,
        email: person.primaryEmail,
        archivedAt: appUser.archivedAt,
      })
      .from(appUser)
      .leftJoin(person, eq(person.id, appUser.personId))
      .orderBy(person.fullName);
    const roles = await tx
      .select({
        id: roleAssignment.id,
        appUserId: roleAssignment.appUserId,
        role: roleAssignment.role,
        companyId: roleAssignment.companyId,
        company: company.legalName,
      })
      .from(roleAssignment)
      .leftJoin(company, eq(company.id, roleAssignment.companyId));
    // Every employment of every linked person, in one read, so the block predicate runs in TS.
    const personIds = users.map((u) => u.personId).filter((v): v is string => Boolean(v));
    const emps = personIds.length
      ? await tx
          .select({
            personId: employment.personId,
            resignationDate: employment.resignationDate,
            lastWorkingDate: employment.lastWorkingDate,
            terminatedOn: employment.terminatedOn,
            blacklistedAt: employment.blacklistedAt,
            employeeCode: employment.employeeCode,
            hiredOn: employment.hiredOn,
          })
          .from(employment)
          .where(inArray(employment.personId, personIds))
      : [];
    const today = todayInKualaLumpur();
    const rows = users.map((u) => {
      const mine = u.personId ? emps.filter((e) => e.personId === u.personId) : [];
      return {
        ...u,
        hasEmployment: mine.length>0,
        employeeCode: currentEmployeeCode(mine, today),
        roles: roles.filter((r) => r.appUserId === u.id),
        // Blocked purely by the employment dates — archivedAt is reported separately so the UI can
        // tell the two causes apart and only offer Restore for the manual one.
        blockedByTermination: isLoginBlocked({ archivedAt: null, employments: mine }),
      };
    });
    const visible = opts.includeArchived
      ? rows
      : rows.filter((r) => !r.archivedAt && !r.blockedByTermination);
    // The count of rows the default view omits, so the screen never silently drops a set.
    return { users: visible, hiddenCount: rows.length - visible.length };
  });
}

// ───────────────── Edit + state-aware remove (delete if unused, else archive) ─────────────────

export async function updateDepartment(
  ctx: SessionContext,
  p: { id: string; name: string; businessUnitId?: string | null; headEmploymentId?: string | null; description?: string },
) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const name = cleanName(p.name, 'Department name');
  // description always overwrites (like name), stored null when blank — no tri-state.
  const description = p.description?.trim() || null;
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLabelCriteriaTx(tx,ctx.tenantId);
    // businessUnitId + headEmploymentId are tri-state: undefined → leave the column untouched (a name-only
    // rename must NOT wipe them); null/'' → clear it; an id → set it (validated to the department's own
    // company). Fetch the department's company once when either is supplied.
    const setValues: {
      name: string;
      description: string | null;
      businessUnitId?: string | null;
      headEmploymentId?: string | null;
    } = { name, description };
    if (p.businessUnitId !== undefined || p.headEmploymentId !== undefined) {
      const [dep] = await tx
        .select({ companyId: department.companyId })
        .from(department)
        .where(eq(department.id, p.id))
        .limit(1);
      if (!dep) throw new Error('Department not found');
      if (p.businessUnitId !== undefined) {
        setValues.businessUnitId = await resolveDepartmentBusinessUnitId(tx, p.businessUnitId, dep.companyId);
      }
      if (p.headEmploymentId !== undefined) {
        // 6fadb036: the head (a `department_head` approval decider) must be an employment in the SAME
        // company as the department (mirrors ADR-0071 §i same-company guard for org-chart approvers).
        setValues.headEmploymentId = await resolveHeadEmploymentId(tx, p.headEmploymentId, dep.companyId);
      }
    }
    await tx.update(department).set(setValues).where(eq(department.id, p.id)).catch((e) => {
      if (isUniqueViolation(e)) throw new DuplicateError(`A department named “${name}” already exists in this company.`);
      throw e;
    });
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'department', aggregateId: p.id, eventType: 'department.updated', actor: actorOf(ctx), payload: setValues });
  });
}
export function archiveDepartment(ctx: SessionContext, p: { id: string; archived: boolean }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLabelCriteriaTx(tx,ctx.tenantId);
    await tx.update(department).set({ archivedAt: p.archived ? sql`now()` : null }).where(eq(department.id, p.id)).catch((e) => {
      if (isUniqueViolation(e)) throw new DuplicateError('An active department with this name already exists — rename it before unarchiving.');
      throw e;
    });
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'department', aggregateId: p.id, eventType: p.archived ? 'department.archived' : 'department.unarchived', actor: actorOf(ctx), payload: {} });
  });
}
export async function deleteDepartment(ctx: SessionContext, p: { id: string }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  assertAdminDelete(ctx);
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLabelCriteriaTx(tx,ctx.tenantId);
    const [owned] = await tx.select({ companyId: department.companyId }).from(department).where(eq(department.id, p.id)).limit(1);
    await assertAdminForCompanyTx(tx, owned?.companyId);
    const [u] = await tx.select({ n: sql<number>`count(*)::int` }).from(assignment).where(eq(assignment.departmentId, p.id));
    if ((u?.n ?? 0) > 0) throw new InUseError('department');
    await tx.delete(department).where(eq(department.id, p.id));
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'department', aggregateId: p.id, eventType: 'department.deleted', actor: actorOf(ctx), payload: {} });
  });
}

export async function updatePosition(ctx: SessionContext, p: { id: string; title: string; jobFamily?: string; description?: string }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const title = cleanName(p.title, 'Position title');
  const description = p.description?.trim() || null;
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLabelCriteriaTx(tx,ctx.tenantId);
    await tx.update(position).set({ title, jobFamily: p.jobFamily?.trim() || null, description }).where(eq(position.id, p.id)).catch((e) => {
      if (isUniqueViolation(e)) throw new DuplicateError(`A position titled “${title}” already exists in this company.`);
      throw e;
    });
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'position', aggregateId: p.id, eventType: 'position.updated', actor: actorOf(ctx), payload: { title, description } });
  });
}
export function archivePosition(ctx: SessionContext, p: { id: string; archived: boolean }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLabelCriteriaTx(tx,ctx.tenantId);
    await tx.update(position).set({ archivedAt: p.archived ? sql`now()` : null }).where(eq(position.id, p.id)).catch((e) => {
      if (isUniqueViolation(e)) throw new DuplicateError('An active position with this title already exists — rename it before unarchiving.');
      throw e;
    });
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'position', aggregateId: p.id, eventType: p.archived ? 'position.archived' : 'position.unarchived', actor: actorOf(ctx), payload: {} });
  });
}
export async function deletePosition(ctx: SessionContext, p: { id: string }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  assertAdminDelete(ctx);
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLabelCriteriaTx(tx,ctx.tenantId);
    const [owned] = await tx.select({ companyId: position.companyId }).from(position).where(eq(position.id, p.id)).limit(1);
    await assertAdminForCompanyTx(tx, owned?.companyId);
    const [u] = await tx.select({ n: sql<number>`count(*)::int` }).from(assignment).where(eq(assignment.positionId, p.id));
    if ((u?.n ?? 0) > 0) throw new InUseError('position');
    await tx.delete(position).where(eq(position.id, p.id));
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'position', aggregateId: p.id, eventType: 'position.deleted', actor: actorOf(ctx), payload: {} });
  });
}

export async function updateCostCenter(ctx: SessionContext, p: { id: string; code: string; name: string; description?: string }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const code = cleanName(p.code, 'Cost-center code');
  const name = cleanName(p.name, 'Cost-center name');
  const description = p.description?.trim() || null;
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLabelCriteriaTx(tx,ctx.tenantId);
    await tx.update(costCenter).set({ code, name, description }).where(eq(costCenter.id, p.id)).catch((e) => {
      if (isUniqueViolation(e)) throw new DuplicateError(`A cost center with code “${code}” already exists in this company.`);
      throw e;
    });
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'cost-center', aggregateId: p.id, eventType: 'cost-center.updated', actor: actorOf(ctx), payload: { code, description } });
  });
}
export function archiveCostCenter(ctx: SessionContext, p: { id: string; archived: boolean }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLabelCriteriaTx(tx,ctx.tenantId);
    await tx.update(costCenter).set({ archivedAt: p.archived ? sql`now()` : null }).where(eq(costCenter.id, p.id)).catch((e) => {
      if (isUniqueViolation(e)) throw new DuplicateError('An active cost center with this code already exists — change it before unarchiving.');
      throw e;
    });
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'cost-center', aggregateId: p.id, eventType: p.archived ? 'cost-center.archived' : 'cost-center.unarchived', actor: actorOf(ctx), payload: {} });
  });
}
export async function deleteCostCenter(ctx: SessionContext, p: { id: string }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  assertAdminDelete(ctx);
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLabelCriteriaTx(tx,ctx.tenantId);
    const [owned] = await tx.select({ companyId: costCenter.companyId }).from(costCenter).where(eq(costCenter.id, p.id)).limit(1);
    await assertAdminForCompanyTx(tx, owned?.companyId);
    const [allocated]=await tx.execute<{used:boolean}>(sql`select app.cost_allocation_label_in_use(${p.id}::uuid) as used`);
    if(allocated?.used)throw new InUseError('cost center allocation; archive the label to retain its history');
    const [u] = await tx.select({ n: sql<number>`count(*)::int` }).from(assignment).where(eq(assignment.costCenterId, p.id));
    if ((u?.n ?? 0) > 0) throw new InUseError('cost center');
    await tx.delete(costCenter).where(eq(costCenter.id, p.id));
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'cost-center', aggregateId: p.id, eventType: 'cost-center.deleted', actor: actorOf(ctx), payload: {} });
  });
}

export async function updateBusinessUnit(
  ctx: SessionContext,
  p: { id: string; code: string; name: string; headEmploymentId?: string | null; description?: string },
) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const code = cleanName(p.code, 'Business-unit code');
  const name = cleanName(p.name, 'Business-unit name');
  const description = p.description?.trim() || null;
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLabelCriteriaTx(tx,ctx.tenantId);
    // headEmploymentId is tri-state (undefined ⇒ untouched; blank ⇒ clear; id ⇒ set, same-company-validated).
    const setValues: { code: string; name: string; description: string | null; headEmploymentId?: string | null } = {
      code,
      name,
      description,
    };
    if (p.headEmploymentId !== undefined) {
      const [bu] = await tx
        .select({ companyId: businessUnit.companyId })
        .from(businessUnit)
        .where(eq(businessUnit.id, p.id))
        .limit(1);
      if (!bu) throw new Error('Business unit not found');
      setValues.headEmploymentId = await resolveHeadEmploymentId(tx, p.headEmploymentId, bu.companyId);
    }
    await tx.update(businessUnit).set(setValues).where(eq(businessUnit.id, p.id)).catch((e) => {
      if (isUniqueViolation(e)) throw new DuplicateError(`A business unit with code “${code}” already exists in this company.`);
      throw e;
    });
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'business-unit', aggregateId: p.id, eventType: 'business-unit.updated', actor: actorOf(ctx), payload: { code, description } });
  });
}
export function archiveBusinessUnit(ctx: SessionContext, p: { id: string; archived: boolean }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLabelCriteriaTx(tx,ctx.tenantId);
    await tx.update(businessUnit).set({ archivedAt: p.archived ? sql`now()` : null }).where(eq(businessUnit.id, p.id)).catch((e) => {
      if (isUniqueViolation(e)) throw new DuplicateError('An active business unit with this code already exists — change it before unarchiving.');
      throw e;
    });
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'business-unit', aggregateId: p.id, eventType: p.archived ? 'business-unit.archived' : 'business-unit.unarchived', actor: actorOf(ctx), payload: {} });
  });
}

// ── System Labels grid: atomic bulk save (Excel-style edit → one Save) ───────────────────────────────
// Feedback 62de487d. The grid lets an admin edit many rows and add new ones, then Save commits them ALL
// in ONE transaction (Requirement 4: "all changes are saved in a single transaction"). Each row keeps
// its OWN DomainEvent (department.created / position.updated / …) — SUBSTRATE DISCIPLINE: the audit
// trail stays per-aggregate, one event per changed label. Any validation failure (duplicate code /
// missing mandatory field / cross-company BU / non-group-admin trying to set Global) aborts the WHOLE
// transaction (throw → rollback) and returns the offending rows so the grid can highlight them.

export type LabelKindStr = 'department' | 'position' | 'cost_center' | 'business_unit';

/** One new row to create. `key` is the client's row key, echoed back on any error for row highlighting. */
export type LabelCreateInput = {
  companyIds?: string[];
  /** Optional initial state; omitted preserves the Active default. */
  archived?: boolean;
  key: string;
  companyId: string;
  isGlobal?: boolean;
  code?: string;
  name?: string;
  title?: string;
  jobFamily?: string;
  businessUnitId?: string | null;
  // 6fadb036: department / business-unit head (approval routing target). Ignored for other kinds.
  headEmploymentId?: string | null;
  // 797e3523: optional short code / abbreviation shown in the System Labels grid.
  label?: string;
  description?: string;
};
/** One existing row to update. `archived` toggles the soft-archive; scope (isGlobal) is applied too. */
export type LabelUpdateInput = {
  criteria?:{isGlobal:boolean;companyIds:string[]};
  key: string;
  id: string;
  isGlobal?: boolean;
  archived?: boolean;
  code?: string;
  name?: string;
  title?: string;
  jobFamily?: string;
  businessUnitId?: string | null;
  // 6fadb036: department / business-unit head (approval routing target). Ignored for other kinds.
  headEmploymentId?: string | null;
  // 797e3523: optional short code / abbreviation shown in the System Labels grid.
  label?: string;
  description?: string;
};
/**
 * One row's refusal. `message` is the diagnostic sentence (English, like every other message in this
 * module); `code` — when present — is a STABLE TOKEN the client translates before it reaches a screen
 * (`admin.systemLabels.<code>`, the app/payroll/transactions `errorKeys` precedent). Every refusal that
 * an admin can actually provoke carries one; the token is what makes the banner speak the reader's
 * language instead of the driver's.
 */
export type LabelRowError = { key: string; field?: string; message: string; code?: LabelErrorCode };

/**
 * The refusals the grid knows how to say in six languages (lib/label-error-token.ts owns the list and
 * the reason). Deliberately only the two PRIVILEGE ones: a field-level refusal — a duplicate code, a
 * blank required cell — already reaches the reader as a highlighted cell under the existing translated
 * "fix the highlighted rows" banner, while these two are about the ACTOR rather than the cell and have
 * nothing to highlight.
 */
export type LabelErrorCode = Extract<LabelErrorToken, 'globalGroupAdminOnly' | 'notAdminForCompany'>;

/** Thrown to roll the whole bulk-save transaction back; carries the per-row errors for the grid. */
export class LabelBulkError extends Error {
  rowErrors: LabelRowError[];
  constructor(rowErrors: LabelRowError[]) {
    super('One or more label rows are invalid.');
    this.name = 'LabelBulkError';
    this.rowErrors = rowErrors;
  }
}

const KIND_AGG: Record<LabelKindStr, string> = {
  department: 'department',
  position: 'position',
  cost_center: 'cost-center',
  business_unit: 'business-unit',
};

// r388 — the drizzle cause-chain walk and the SQLSTATE lookup moved to lib/db-error.ts, so the one place
// that turns a caught error into user text (lib/public-error.ts) classifies exactly as these refusals do.
const pgErrorCode = pgSqlState;

/** Postgres insufficient_privilege (42501) — either the app.guard_is_global() trigger (0157) refusing a
 *  non-group-admin's is_global=true, or an RLS policy refusing the write outright. */
function isPrivilegeError(e: unknown): boolean {
  return pgErrorCode(e) === '42501';
}

/**
 * The RLS variant of a 42501: the row's own company is not one this admin administers, so
 * `tenant_isolation`'s WITH CHECK (`app.is_admin_for(company_id)`, 0016) refuses the write. Told apart
 * from the is_global trigger by the message, because both raise insufficient_privilege.
 *
 * A company-scoped hr_admin can REACH such a row since f1bbc572: a Global label is listed for every
 * company whatever company created it. The grid renders those rows read-only (components/
 * system-labels-grid.tsx), so this is the backstop for a stale page or a grant revoked mid-session — it
 * has to name the reason rather than let the driver's text escape.
 */
function isRlsWriteRefusal(e: unknown): boolean {
  return isPrivilegeError(e) && pgErrorChain(e).some((l) => /row-level security/i.test(l.message ?? ''));
}

/**
 * The token for a label write refusal an admin may be TOLD about, or undefined when this is not one of
 * them. Exported for the server actions, which face the same two refusals outside bulkSaveLabels — the
 * Criteria popover's setGlobal / assign / unassign / copy all write the same RLS-guarded tables.
 */
export function labelFailureCode(e: unknown): LabelErrorCode | undefined {
  if (isRlsWriteRefusal(e)) return 'notAdminForCompany';
  if (isPrivilegeError(e)) return 'globalGroupAdminOnly';
  return undefined;
}

/** True when `e` is the DATABASE speaking, whose text — `Failed query: update "department" set "name" = $1 …
 *  params: …` — must never be rendered to a user. Defined in lib/db-error.ts (r388); re-exported for callers. */
export { isDatabaseError };

/** Classify a caught row failure into the per-row error the grid renders. Returns undefined for anything
 *  this function does not recognise, which the caller re-throws rather than dressing up. */
function labelRowError(e: unknown, key: string, field: string): LabelRowError | undefined {
  if (isUniqueViolation(e)) {
    const message = field === 'code'
      ? 'This code is already in use for this company. Enter a different code.'
      : 'This name is already in use for this company. Enter a different name.';
    return { key, field, message };
  }
  // Order matters: an RLS refusal is ALSO a 42501, and it is not about the Criteria cell.
  if (isRlsWriteRefusal(e))
    return { key, code: 'notAdminForCompany', message: 'This label belongs to a company you do not administer.' };
  if (isPrivilegeError(e))
    return { key, field: 'scope', code: 'globalGroupAdminOnly', message: 'Only a group admin can make a label global.' };
  // 6fadb036: CrossCompanyError('employment') comes from the head guard — highlight the Head cell.
  if (e instanceof CrossCompanyError)
    return { key, field: e.message.includes('employment') ? 'headEmploymentId' : 'businessUnitId', message: e.message };
  return undefined;
}

export async function bulkSaveLabels(
  ctx: SessionContext,
  kind: LabelKindStr,
  p: { creates: LabelCreateInput[]; updates: LabelUpdateInput[] },
  existingTx?: Tx,
): Promise<{ created: number; updated: number; createdIds: { key: string; id: string }[] }> {
 p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const agg = KIND_AGG[kind];
  return tenantMutation(ctx, existingTx, async (tx) => {
  await tx.execute(sql`select app.access_configuration_write_lock()`);
  await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLabelCriteriaTx(tx, ctx.tenantId);
    const errors: LabelRowError[] = [];
    // Maps each created draft's client key → its new server id so the grid can convert the draft row
    // into a persisted row in place (instead of leaving it as a dirty draft that re-inserts on next Save).
    const createdIds: { key: string; id: string }[] = [];
    const criteriaChanges:LabelCriteriaChange[]=[];
    const savedIds:string[]=[];
    let created = 0;
    let updated = 0;

    // Field validation shared by create + update; returns cleaned values or pushes a row error.
    const clean = (
      key: string,
      raw: string | undefined,
      field: string,
      label: string,
      required: boolean,
    ): string | null => {
      const v = (raw ?? '').trim();
      if (!v) {
        if (required) errors.push({ key, field, message: `${label} is required.` });
        return null;
      }
      return v;
    };

    for (const c of p.creates) {
      try {
        const [origin]=await tx.select({id:company.id,archivedAt:company.archivedAt,writable:sql<boolean>`app.is_admin_for(${company.id})`}).from(company).where(and(eq(company.tenantId,ctx.tenantId),eq(company.id,c.companyId))).limit(1);
        if(!origin?.writable){errors.push({key:c.key,code:'notAdminForCompany',message:'Choose a creation company you administer.'});continue;}
        if(origin.archivedAt){errors.push({key:c.key,field:'companyId',message:'Choose an active creation company.'});continue;}
        if (kind === 'department') {
          const name = clean(c.key, c.name, 'name', 'Department name', true);
          if (!name) continue;
          const businessUnitId = await resolveDepartmentBusinessUnitId(tx, c.businessUnitId, c.companyId);
          // 6fadb036: same-company-validated head (blank ⇒ null).
          const headEmploymentId = await resolveHeadEmploymentId(tx, c.headEmploymentId, c.companyId);
          const [row] = await tx
            .insert(department)
            .values({ tenantId: ctx.tenantId, companyId: c.companyId, name, businessUnitId, headEmploymentId, label: c.label?.trim() || null, description: c.description?.trim() || null, isGlobal: c.isGlobal ?? false, archivedAt: c.archived ? sql`now()` : null })
            .returning({ id: department.id });
          createdIds.push({ key: c.key, id: row.id });
          await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: agg, aggregateId: row.id, eventType: 'department.created', actor: actorOf(ctx), payload: { companyId: c.companyId, name, isGlobal: c.isGlobal ?? false, archived: c.archived ?? false } });
        } else if (kind === 'position') {
          const title = clean(c.key, c.title, 'title', 'Position title', true);
          if (!title) continue;
          const [row] = await tx
            .insert(position)
            .values({ tenantId: ctx.tenantId, companyId: c.companyId, title, jobFamily: c.jobFamily?.trim() || null, label: c.label?.trim() || null, description: c.description?.trim() || null, isGlobal: c.isGlobal ?? false, archivedAt: c.archived ? sql`now()` : null })
            .returning({ id: position.id });
          createdIds.push({ key: c.key, id: row.id });
          await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: agg, aggregateId: row.id, eventType: 'position.created', actor: actorOf(ctx), payload: { companyId: c.companyId, title, isGlobal: c.isGlobal ?? false, archived: c.archived ?? false } });
        } else if (kind === 'cost_center') {
          const code = clean(c.key, c.code, 'code', 'Cost-center code', true);
          const name = clean(c.key, c.name, 'name', 'Cost-center name', true);
          if (!code || !name) continue;
          const [row] = await tx
            .insert(costCenter)
            .values({ tenantId: ctx.tenantId, companyId: c.companyId, code, name, label: c.label?.trim() || null, description: c.description?.trim() || null, isGlobal: c.isGlobal ?? false, archivedAt: c.archived ? sql`now()` : null })
            .returning({ id: costCenter.id });
          createdIds.push({ key: c.key, id: row.id });
          await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: agg, aggregateId: row.id, eventType: 'cost-center.created', actor: actorOf(ctx), payload: { companyId: c.companyId, code, isGlobal: c.isGlobal ?? false, archived: c.archived ?? false } });
        } else {
          const code = clean(c.key, c.code, 'code', 'Business-unit code', true);
          const name = clean(c.key, c.name, 'name', 'Business-unit name', true);
          if (!code || !name) continue;
          // 6fadb036: same-company-validated head (blank ⇒ null).
          const headEmploymentId = await resolveHeadEmploymentId(tx, c.headEmploymentId, c.companyId);
          const [row] = await tx
            .insert(businessUnit)
            .values({ tenantId: ctx.tenantId, companyId: c.companyId, code, name, headEmploymentId, label: c.label?.trim() || null, description: c.description?.trim() || null, isGlobal: c.isGlobal ?? false, archivedAt: c.archived ? sql`now()` : null })
            .returning({ id: businessUnit.id });
          createdIds.push({ key: c.key, id: row.id });
          await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: agg, aggregateId: row.id, eventType: 'business-unit.created', actor: actorOf(ctx), payload: { companyId: c.companyId, code, isGlobal: c.isGlobal ?? false, archived: c.archived ?? false } });
        }
        const savedId = createdIds.find(row => row.key === c.key)!.id;
        criteriaChanges.push({kind,labelId:savedId,isGlobal:c.isGlobal??false,companyIds:c.companyIds??[c.companyId]});savedIds.push(savedId);
        created++;
      } catch (e) {
        const rowErr = labelRowError(e, c.key, kind === 'department' ? 'name' : kind === 'position' ? 'title' : 'code');
        if (!rowErr) throw e;
        errors.push(rowErr);
        if (pgErrorCode(e)) throw new LabelBulkError(errors); // see the note in the update loop below
      }
    }

    for (const u of p.updates) {
      try {
        const table={department,position,cost_center:costCenter,business_unit:businessUnit}[kind];
        const [existing]=await tx.select({id:table.id}).from(table).where(and(eq(table.tenantId,ctx.tenantId),eq(table.id,u.id))).limit(1);
        if(!existing)throw new UnknownLabelError();
        if (kind === 'department') {
          const name = clean(u.key, u.name, 'name', 'Department name', true);
          if (!name) continue;
          const set: { name: string; label: string | null; description: string | null; isGlobal?: boolean; businessUnitId?: string | null; headEmploymentId?: string | null; archivedAt?: ReturnType<typeof sql> | null } = { name, label: u.label?.trim() || null, description: u.description?.trim() || null };
          if (u.businessUnitId !== undefined || u.headEmploymentId !== undefined) {
            const [dep] = await tx.select({ companyId: department.companyId }).from(department).where(eq(department.id, u.id)).limit(1);
            if (dep) {
              if (u.businessUnitId !== undefined) set.businessUnitId = await resolveDepartmentBusinessUnitId(tx, u.businessUnitId, dep.companyId);
              // 6fadb036: tri-state head — undefined ⇒ untouched; blank ⇒ clear; id ⇒ same-company-validated.
              if (u.headEmploymentId !== undefined) set.headEmploymentId = await resolveHeadEmploymentId(tx, u.headEmploymentId, dep.companyId);
            }
          }
          if (u.archived !== undefined) set.archivedAt = u.archived ? sql`now()` : null;
          await tx.update(department).set(set).where(eq(department.id, u.id));
          await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: agg, aggregateId: u.id, eventType: 'department.updated', actor: actorOf(ctx), payload: { name, isGlobal: u.isGlobal, archived: u.archived } });
        } else if (kind === 'position') {
          const title = clean(u.key, u.title, 'title', 'Position title', true);
          if (!title) continue;
          const set: { title: string; jobFamily: string | null; label: string | null; description: string | null; isGlobal?: boolean; archivedAt?: ReturnType<typeof sql> | null } = { title, jobFamily: u.jobFamily?.trim() || null, label: u.label?.trim() || null, description: u.description?.trim() || null };
          if (u.archived !== undefined) set.archivedAt = u.archived ? sql`now()` : null;
          await tx.update(position).set(set).where(eq(position.id, u.id));
          await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: agg, aggregateId: u.id, eventType: 'position.updated', actor: actorOf(ctx), payload: { title, isGlobal: u.isGlobal, archived: u.archived } });
        } else if (kind === 'cost_center') {
          const code = clean(u.key, u.code, 'code', 'Cost-center code', true);
          const name = clean(u.key, u.name, 'name', 'Cost-center name', true);
          if (!code || !name) continue;
          const set: { code: string; name: string; label: string | null; description: string | null; isGlobal?: boolean; archivedAt?: ReturnType<typeof sql> | null } = { code, name, label: u.label?.trim() || null, description: u.description?.trim() || null };
          if (u.archived !== undefined) set.archivedAt = u.archived ? sql`now()` : null;
          await tx.update(costCenter).set(set).where(eq(costCenter.id, u.id));
          await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: agg, aggregateId: u.id, eventType: 'cost-center.updated', actor: actorOf(ctx), payload: { code, isGlobal: u.isGlobal, archived: u.archived } });
        } else {
          const code = clean(u.key, u.code, 'code', 'Business-unit code', true);
          const name = clean(u.key, u.name, 'name', 'Business-unit name', true);
          if (!code || !name) continue;
          const set: { code: string; name: string; label: string | null; description: string | null; isGlobal?: boolean; headEmploymentId?: string | null; archivedAt?: ReturnType<typeof sql> | null } = { code, name, label: u.label?.trim() || null, description: u.description?.trim() || null };
          // 6fadb036: tri-state head — undefined ⇒ untouched; blank ⇒ clear; id ⇒ same-company-validated.
          if (u.headEmploymentId !== undefined) {
            const [bu] = await tx.select({ companyId: businessUnit.companyId }).from(businessUnit).where(eq(businessUnit.id, u.id)).limit(1);
            if (bu) set.headEmploymentId = await resolveHeadEmploymentId(tx, u.headEmploymentId, bu.companyId);
          }
          if (u.archived !== undefined) set.archivedAt = u.archived ? sql`now()` : null;
          await tx.update(businessUnit).set(set).where(eq(businessUnit.id, u.id));
          await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: agg, aggregateId: u.id, eventType: 'business-unit.updated', actor: actorOf(ctx), payload: { code, isGlobal: u.isGlobal, archived: u.archived } });
        }
        savedIds.push(u.id);
        if(u.criteria)criteriaChanges.push({kind,labelId:u.id,...u.criteria});
        else if(u.isGlobal!==undefined){const table={department,position,cost_center:costCenter,business_unit:businessUnit}[kind];const [previous]=await tx.select({companyId:table.companyId,companyIds:labelCompanyIdsSql(table,kind)}).from(table).where(eq(table.id,u.id));if(previous)criteriaChanges.push({kind,labelId:u.id,isGlobal:u.isGlobal,companyIds:u.isGlobal?[]:previous.companyIds.length?previous.companyIds:[previous.companyId]});}
        updated++;
      } catch (e) {
        const rowErr = labelRowError(e, u.key, kind === 'department' ? 'name' : kind === 'position' ? 'title' : 'code');
        if (!rowErr) throw e;
        errors.push(rowErr);
        // STOP HERE IF POSTGRES SPOKE. withTenant opens ONE transaction with no savepoints, so a
        // statement the database refused has already aborted it: every later statement in this loop
        // raises 25P02 ("current transaction is aborted"), which is neither a unique nor a privilege
        // violation, so it escaped through `throw e` as a raw driver string with nothing highlighted —
        // the failure class recorded against the grades path in app/admin/settings/actions.ts. The save
        // is atomic anyway (any error rolls the whole thing back), so reporting the FIRST database
        // refusal and stopping loses nothing except a second, misleading error.
        if (pgErrorCode(e)) throw new LabelBulkError(errors);
      }
    }

    if (errors.length) throw new LabelBulkError(errors); // rollback everything — atomic save.
    await setLabelCriteriaBatch(ctx,criteriaChanges,tx);
    for(const id of savedIds)await assertLabelCriteriaCodeTx(tx,ctx.tenantId,kind,id);
    return { created, updated, createdIds };
  });
}

/** Legacy entry point is retired. Criteria is now the only configuration owner. */
export async function setCompanySharedLabels(_ctx: SessionContext, _p: {companyId:string;enabled:boolean}): Promise<never> {
  throw new Error('System Labels sharing is automatic. Change the individual code’s Criteria instead.');
}

/**
 * Update a leave type's name and (optionally) its eligibility rule (#25 visibility).
 * `eligibility` is tri-state: omit it for a name-only rename (the column is left untouched, so a
 * rename never wipes an existing rule — a real data-loss guard, since the 2A-1 seed rows carry rules);
 * pass null / all-blank to reopen the type to everyone; pass a populated object to restrict it.
 * Records who restricted a type via a before/after event (substrate discipline) — hence the
 * read-before-write SELECT inside the tx.
 */
/** 54667f1a: what the Emergency Leave box writes, or nothing when the box did not change. Read in the save's transaction, under
 *  the lock that making a leave type active or inactive takes too. */
async function emergencyLeaveOfferTx(
  tx: Tx,
  before: { role: string | null; code: string; overrideRules: unknown },
  offer: boolean,
): Promise<{ overrideRules: LeaveOverrideRule[] | null } | undefined> {
  if (leaveTypeIs(before, 'emergency')) throw new LeaveEmergencyOfferError('emergencyItself');
  const emergency = activeEmergencyTypeOf(
    await tx
      .select({ id: leaveType.id, role: leaveType.role, code: leaveType.code })
      .from(leaveType)
      .where(and(isNull(leaveType.archivedAt), or(eq(leaveType.role, 'emergency'), isNull(leaveType.role)))),
  );
  if (!emergency) throw new LeaveEmergencyOfferError('noEmergencyType');
  const stored = normalizeLeaveOverrideRules(before.overrideRules);
  const next = withEmergencyLeaveOffer(stored, emergency.id, offer);
  return next === stored ? undefined : { overrideRules: next.length > 0 ? next : null };
}

/** Day Type Inclusion (feedback ef6d7146): normalise the five-toggle re-inclusion vector. undefined ⇒
 *  untouched (tri-state). null ⇒ clear. An object is coerced to strict booleans on the closed key set; an
 *  ALL-FALSE result collapses to null — it is exactly today's working_days behaviour (nothing re-included),
 *  so storing null keeps the counting kernel on its byte-identical legacy path (normalizeDayTypeInclusion). */
function cleanDayTypeInclusion(
  v: DayTypeInclusion | null | undefined,
): DayTypeInclusion | null | undefined {
  if (v === undefined) return undefined;
  if (v == null) return null;
  const r: DayTypeInclusion = {
    offDay: v.offDay === true,
    restDay: v.restDay === true,
    publicHoliday: v.publicHoliday === true,
    companyHoliday: v.companyHoliday === true,
    shutdownDay: v.shutdownDay === true,
  };
  const anyTrue = r.offDay || r.restDay || r.publicHoliday || r.companyHoliday || r.shutdownDay;
  return anyTrue ? r : null;
}

/** Supporting-document config: the closed set of mime types an admin may allow. No generic ceiling. */
const DOC_MIME_SET = ['application/pdf', 'image/jpeg', 'image/png'] as const;
const MAX_DOC_BYTES_CEILING = 10 * 1024 * 1024; // the feedback fixes the max at 10 MB

/**
 * Custom validation messages (custom-messages migration): the fixed allow-list of rule keys an admin may
 * author an override message for. Keyed by the same camelCase field name as the rule's config column, so
 * the "which rule → which message" mapping is self-evident. Two rules exist today — the backdating limit
 * (0133) and the minimum advance-notice rule (0159); a future validation rule adds its config-field name
 * here (and the LeaveType schema comment). Each message is capped at CUSTOM_MESSAGE_MAX_LEN characters
 * (enforced in the service, not the DB).
 */
// `applyNotice` (feedback 9d8cf621) is an APPLY-TIME custom message — not a block message. It rides the
// same customMessages JSONB + merge convention so no migration/column is needed: an empty value removes the
// key (message disabled), a non-empty value stores the HR-authored notice shown to employees on the apply form.
const CUSTOM_MESSAGE_RULE_KEYS = ['backdatingLimitDays', 'minAdvanceDays', 'applyNotice', 'minDaysPerApplication'] as const;
const CUSTOM_MESSAGE_MAX_LEN = 500;

/**
 * r299 (3de1453a) — THE ACTIVE LEAVE TYPES, OTHER THAN `excludeId`, THAT ARE ANNUAL LEAVE, by name, A–Z.
 *
 * Judged by `isEarnedAccrualType` (role first, code `ANNUAL` for an unclassified row) — the predicate the
 * earned sweep itself uses — so "only one active Annual Leave" means one row the SWEEP would treat as
 * Annual Leave, not one row carrying a particular role string. `role` and `code` must both be selected.
 */
/**
 * r299 fix pass — ONE WRITER OF "WHICH TYPE IS ANNUAL LEAVE" AT A TIME, PER TENANT.
 *
 * Every door to an active Annual Leave (the switch on either service, unarchive, create with the ANNUAL
 * code) reads the other active rows and then writes. Two concurrent saves each read "none" and each wrote,
 * leaving TWO active Annual Leave types — measured 9 of 10 attempts by the r299 verifier — and Earned
 * Accrual would then post days to both. A row lock cannot help: the conflicting row is a DIFFERENT row.
 * So the check is serialised by a transaction-scoped advisory lock (the core/claims.ts lockClaimLimit
 * precedent), taken before the read; under READ COMMITTED the second writer's read then sees the first
 * writer's committed role and is refused. Released at COMMIT/ROLLBACK, never by hand.
 */
async function lockAnnualLeaveWriters(tx: Tx, tenantId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`annual-leave-writers:${tenantId}`}, 0))`);
}

async function otherActiveAnnualLeaveNames(tx: Tx, tenantId: string, excludeId: string | null): Promise<string[]> {
  await lockAnnualLeaveWriters(tx, tenantId);
  const rows = await tx
    .select({ id: leaveType.id, name: leaveType.name, code: leaveType.code, role: leaveType.role })
    .from(leaveType)
    .where(and(isNull(leaveType.archivedAt), excludeId ? sql`${leaveType.id} <> ${excludeId}` : undefined));
  return rows
    .filter((r) => isEarnedAccrualType(r))
    .map((r) => r.name)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * r299 (3de1453a) — "THIS IS OUR ANNUAL LEAVE", DECIDED IN ONE PLACE FOR BOTH OF ITS WRITERS.
 *
 * 80f9d462: no screen has this switch any more. Support uses it on request; it is still checked and recorded here.
 *
 * The switch writes `leave_type.role = 'annual'`, the fact every Annual Leave rule keys on (and, for such a type, the
 * earned run: lib/leave-earning.ts). Two services accept it — `updateLeaveType`
 * (the leave type's identity) and `setLeaveTypeRules` (because "mark it + choose Monthly Accrual" has to be ONE save
 * or the method half would be refused against the role the other half was about to write). Both call this, so there is one rule set, not two.
 *
 *   isAnnualLeave undefined ⇒ the role column is untouched (tri-state, like every other sub-form field).
 *   true  ⇒ role = 'annual'. REFUSED when the row already carries a DIFFERENT role (a type classified as
 *           Sick or Maternity leave cannot also be Annual Leave — silently overwriting it would switch its
 *           own statutory protections off), and REFUSED when ANOTHER active type is already Annual Leave,
 *           naming it. A no-op when the role is already 'annual'.
 *   false ⇒ clears the role ONLY when it is 'annual'. 54667f1a: a type that earns over the year goes on earning
 *           afterwards, as any other leave type may, so its days keep coming; REFUSED only where the type it
 *           becomes may not earn (owner decision D1) or needs HR's confirmation (D2). REFUSED on an unclassified row
 *           recognised as Annual Leave by its code, because there is no role to clear and a silent no-op
 *           would tell the administrator their save worked. A no-op on any other row.
 *
 * ⚠️ WHAT SWITCHING ON ALSO DOES, disclosed in the approved plan: `isLockedType` (updateLeaveType) then
 * locks the code (it keys on `role = 'annual'`; bcf3c0ce retired the can-apply switch it used to lock too). That is why the switch is a decision the administrator makes and no migration guesses.
 *
 * `accrualMethodAfter` is the method the row will hold once THIS save commits (the posted one on the rules
 * path, the stored one on the identity path). Refusals throw `LeaveTypeRuleError`, which both actions
 * surface verbatim (54667f1a's own refusals are a `LeaveTypeEarningError`). Returns the column patch and the
 * before/after role for the audit event. `earningSet` is the patch that keeps the method in use: a type that earned
 * as Annual Leave has earned since it was created, so nothing given to it counts as given up front.
 */
async function resolveAnnualLeaveSwitch(
  tx: Tx,
  tenantId: string,
  row: LeaveEarningRow & { id: string; name: string; code: string; createdAt: Date },
  isAnnualLeave: boolean | undefined,
  accrualMethodAfter: string | null | undefined,
): Promise<{ roleSet: { role?: LeaveTypeRole | null }; earningSet: { earningChangedAt?: Date }; roleBefore: string | null; roleAfter: string | null }> {
  const roleBefore = row.role ?? null;
  const unchanged = { roleSet: {} as { role?: LeaveTypeRole | null }, earningSet: {}, roleBefore, roleAfter: roleBefore };
  if (isAnnualLeave === undefined) return unchanged;
  if (isAnnualLeave) {
    if (roleBefore === 'annual') return unchanged;
    if (roleBefore != null && roleBefore !== '') {
      throw new LeaveTypeRuleError(
        `${row.name} is already recorded as a different kind of leave (${roleBefore}), so it cannot also be your Annual Leave.`,
      );
    }
    const others = await otherActiveAnnualLeaveNames(tx, tenantId, row.id);
    if (others.length > 0) {
      throw new LeaveTypeRuleError(
        `${others.join(', ')} is already your Annual Leave. Only one active leave type can be your Annual Leave, so ${row.name} cannot be marked as well.`,
      );
    }
    return { roleSet: { role: 'annual' as const }, earningSet: {}, roleBefore, roleAfter: 'annual' };
  }
  if (roleBefore !== 'annual') {
    if ((roleBefore == null || roleBefore === '') && isEarnedAccrualType(row)) {
      throw new LeaveTypeRuleError(
        `${row.name} is recognised as Annual Leave by its code ${row.code}, so that mark cannot be taken off it.`,
      );
    }
    return unchanged;
  }
  // r299 fix pass — clearing the role of an ANNUAL-coded type is the same silent no-op as the unclassified
  // case above: the code fallback keeps it Annual Leave and the switch comes back on. Every tenant whose
  // seeded ANNUAL received its role from migration 0387 has exactly this shape.
  if (isEarnedAccrualType({ role: null, code: row.code })) {
    throw new LeaveTypeRuleError(
      `${row.name} is recognised as Annual Leave by its code ${row.code}, so that mark cannot be taken off it.`,
    );
  }
  if (isEarnedMethod(accrualMethodAfter)) {
    const refused = earningRefusedFor({ ...row, role: null });
    if (refused) throw earningRefusedError(row.name, refused, 'method');
    if (earningNeedsConfirming({ role: null, code: row.code })) throw earningNotConfirmedError(row.name);
  }
  const keepsEarning = isEarnedMethod(accrualMethodAfter) && row.earningChangedAt == null;
  return { roleSet: { role: null }, earningSet: keepsEarning ? { earningChangedAt: row.createdAt } : {}, roleBefore, roleAfter: null };
}

/** 2e1666ba Part 3 — the Event / Lifetime Quota columns a Leave Cycle save writes: the checked numbers when the cycle
 *  is 'event' (days per event required, above 0; the two limits optional, blank ⇒ no limit; days in half days),
 *  all three cleared for any other cycle. The DB CHECK of migration 9600 is defence in depth. */
function validateEventQuotaInput(p: {
  yearCycleOverride?: string | null;
  eventDaysPerEvent?: number | null;
  eventMaxEvents?: number | null;
  eventMaxTotalDays?: number | null;
}): { eventDaysPerEvent: string | null; eventMaxEvents: number | null; eventMaxTotalDays: string | null } {
  if (p.yearCycleOverride !== EVENT_CYCLE_OVERRIDE) return { eventDaysPerEvent: null, eventMaxEvents: null, eventMaxTotalDays: null };
  const halfDays = (v: number) => Number.isFinite(v) && Number.isInteger(Math.round(v * 100) / 50);
  const perEvent = p.eventDaysPerEvent == null ? Number.NaN : Number(p.eventDaysPerEvent);
  if (!halfDays(perEvent) || perEvent <= 0 || perEvent > 366) {
    throw new LeaveTypeRuleError('Days per event must be more than 0 and at most 366, in half days (for example 3 or 2.5).');
  }
  const maxEvents = p.eventMaxEvents == null ? null : Number(p.eventMaxEvents);
  if (maxEvents != null && (!Number.isInteger(maxEvents) || maxEvents < 1 || maxEvents > 999)) {
    throw new LeaveTypeRuleError('Maximum events must be a whole number from 1 to 999, or blank for no limit.');
  }
  const maxTotal = p.eventMaxTotalDays == null ? null : Number(p.eventMaxTotalDays);
  if (maxTotal != null && (!halfDays(maxTotal) || maxTotal <= 0 || maxTotal > 9999)) {
    throw new LeaveTypeRuleError('Maximum days over service must be more than 0 and at most 9999, in half days, or blank for no limit.');
  }
  return {
    eventDaysPerEvent: perEvent.toFixed(2),
    eventMaxEvents: maxEvents,
    eventMaxTotalDays: maxTotal == null ? null : maxTotal.toFixed(2),
  };
}

/**
 * b3a88b4c · "FOLLOW RL CREDIT" — what a save may not do, asked under the leave configuration lock the entitlement table
 * writers also take. `undefined` in `p` means this save does not touch that setting.
 *   · Ticking it: only on the type approved credits are added to, on an account with Replacement Credit, while no entitlement
 *     table gives the type days now or later (the refusal names them; none is removed for HR), and while its balance is its
 *     own and counted by leave year.
 *   · While it is in force: the type cannot move to a cycle or a balance that contradicts it, and no other type may take its
 *     balance from it. Unticking is always allowed.
 */
async function assertFollowReplacementCreditTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    id: string;
    before: { name: string; yearCycleOverride: string | null; balanceSourceTypeId: string | null; followReplacementCredit: boolean };
    follow: boolean | undefined;
    cycle: string | null | undefined;
    balanceSourceTypeId: string | null | undefined;
  },
): Promise<void> {
  const { before } = p;
  if (p.balanceSourceTypeId != null && (await followingAmongTx(tx, ctx, [p.balanceSourceTypeId])).size > 0) {
    throw new ReplacementLeaveLinkError('balance_source', `Replacement Leave follows Replacement Credit, so ${before.name} cannot take its days from it.`);
  }
  const ticking = p.follow === true && !before.followReplacementCredit;
  if (ticking) {
    if ((await findReplacementLeaveTypeIdTx(tx, ctx.tenantId)) !== p.id) {
      throw new ReplacementLeaveLinkError('not_replacement_leave', `${before.name} is not the leave type approved Replacement Credits are added to.`);
    }
    if (!leaveCreditRegisterLive(ctx)) {
      throw new ReplacementLeaveLinkError('module_off', 'Replacement Credit is not switched on for this account.');
    }
    const tables = await followBlockingTablesTx(tx, p.id, todayInKualaLumpur());
    if (tables.length > 0) {
      throw new ReplacementLeaveLinkError('entitlement_table', `End ${tables.map((t) => `“${t.name}”`).join(', ')} first. ${tables.length === 1 ? 'It still gives' : 'They still give'} ${before.name} days that no credit stands behind.`, tables);
    }
    const [borrower] = await tx.select({ name: leaveType.name }).from(leaveType).where(eq(leaveType.balanceSourceTypeId, p.id)).limit(1);
    if (borrower) {
      throw new ReplacementLeaveLinkError('balance_source', `${borrower.name} takes its days from ${before.name}. Give it its own balance first.`);
    }
  } else if (p.follow === false || !followsReplacementCredit(before, ctx)) return;
  if ((p.cycle !== undefined ? p.cycle : before.yearCycleOverride) === EVENT_CYCLE_OVERRIDE) {
    throw new ReplacementLeaveLinkError('leave_cycle', `${before.name} follows Replacement Credit, so it cannot use Event / Lifetime Quota.`);
  }
  if ((p.balanceSourceTypeId !== undefined ? p.balanceSourceTypeId : before.balanceSourceTypeId) != null) {
    throw new ReplacementLeaveLinkError('balance_source', `${before.name} follows Replacement Credit, so it keeps its own balance.`);
  }
}

export async function updateLeaveType(
  ctx: SessionContext,
  p: {
    id: string;
    name: string;
    // Edit Leave Type Code (feedback a7194511): OPTIONAL new code, forwarded ONLY by the identity/rename
    // sub-form and ONLY for NON-statutory types (the UI keeps the field readOnly + name-less for statutory
    // codes, so nothing is posted for them). undefined ⇒ code column untouched (tri-state). When present and
    // different from the current code the service (a) refuses if the CURRENT code is statutory/EMERGENCY —
    // those are locked because the code is the semantic key EA-1955 matching, carry-forward and encashment
    // resolve on; (b) normalizes + shape-validates; (c) rejects a duplicate (case-insensitive, active,
    // non-self); (d) refuses renaming TO a statutory/EMERGENCY code; (e) persists it + records before/after
    // in the leave-type.updated event. All FK relations key on leave_type_id, so a code rename never orphans
    // ledger rows, requests, policies or history.
    newCode?: string;
    // Leave Type master page (feedback 097de541): optional description edited from the identity sub-form.
    // OWN tri-state (undefined = column untouched), exactly like backdatingLimitDays — the identity form posts
    // a hidden `identity=1` marker so an unrelated sub-form save never touches this column. Empty string ⇒
    // null (never store ""); an explicit null clears it.
    description?: string | null;
    eligibility?: LeaveEligibility | null;
    // Probation eligibility (d6bdbd55): OWN tri-state (undefined = probation_eligibility column untouched),
    // posted alongside the eligibility sub-form. null ⇒ clear (no restriction); 'confirmed_only' /
    // 'probation_only' set the rule. Validated against the closed set (the DB CHECK is defence-in-depth).
    probationEligibility?: ProbationEligibility | null;
    // c3d7050f: "Allow Full-Day Deduction for Half-Day Shifts", its OWN tri-state (undefined = column untouched). Read by
    // core/leave.ts for a type that counts working days; stored, and without effect, for one that counts calendar days.
    halfShiftFullDeduction?: boolean;
    // a57a182b: "Replace approved Annual Leave on the same dates", its OWN tri-state (undefined = column untouched).
    replacesAnnualLeave?: boolean;
    // Supporting-document config (claims-style flat signature; each is tri-state — undefined = leave column).
    requiresDocument?: boolean;
    mandatoryAfterDays?: number | null;
    allowedMimeTypes?: string[];
    maxDocBytes?: number;
    // df384f3d: the Reason field as one decision, its OWN tri-state (undefined = the setting and the ticks stay as stored):
    // Required or Optional, with the reasons employees can choose. The only way employee_remark_required is written, so a leave
    // type cannot be made Required without a reason to choose.
    leaveReason?: LeaveTypeReasonChoice;
    hrRemarkRequired?: boolean; // stored only this slice; not enforced
    // Configurable backdated-leave restriction (0133): how many days back a leave of this type may be applied.
    // OWN tri-state (undefined = leave column), NOT nested under touchDoc — it is a request-validation rule,
    // not a document setting, so a doc-only save must not touch it and the audit diff must label it correctly.
    backdatingLimitDays?: number | null;
    // Minimum advance-notice rule (0159): how many days BEFORE its start date a leave of this type must be
    // submitted. OWN tri-state (undefined = leave column), mirroring backdatingLimitDays above — it is a
    // request-validation rule with its own sub-form, so an unrelated save must not touch it and the audit
    // diff must label it correctly.
    minAdvanceDays?: number | null;
    // Advance Notice — calendar days or working days (7daac043, migration 0447): the UNIT the requirement
    // above is read in. It rides minAdvanceDays' tri-state marker rather than carrying its own — the two are
    // ONE decision (a unit with no figure configures the reading of a rule that does not exist), exactly as
    // maxDaysPeriod rides maxDaysPerLeaveYear's. So: minAdvanceDays undefined ⇒ BOTH columns untouched;
    // minAdvanceDays null ⇒ both cleared; a figure ⇒ the figure plus this unit (null ⇒ calendar days, the
    // reading every existing row already takes).
    minAdvanceDayType?: 'calendar_days' | 'working_days' | null;
    // Application Limits (feedback c6ffa725, migration 0335): the maximum total days an employee may APPLY
    // for of this type within one leave year, regardless of entitlement balance. OWN tri-state (undefined =
    // leave column untouched), mirroring backdatingLimitDays — it has its own sub-form, so an unrelated
    // save must not touch it and the audit diff must label it correctly. null ⇒ Unlimited, which is what
    // every existing leave type means.
    maxDaysPerLeaveYear?: number | null;
    // ad9cb5c5 (migration 0352): the PERIOD the ceiling above is measured over — 'leave_year' (the default,
    // and what null means) | 'calendar_year' | 'employment'. Rides the SAME tri-state marker as
    // maxDaysPerLeaveYear rather than carrying its own, because the two are one decision: a period without
    // a ceiling configures the window of a limit that does not exist, and migration 0352 refuses that pair
    // in the database. One marker means the sub-form cannot post half of it.
    maxDaysPeriod?: string | null;
    // Maximum Consecutive Leave (c6ffa725 revision 2, migration 0343): the OTHER half of the same request —
    // the longest SINGLE application this type allows, and the unit that figure is read in. OWN tri-state,
    // and an ALL-OR-NOTHING PAIR: both undefined ⇒ columns untouched; both null ⇒ Unlimited (what every
    // existing leave type means); a figure + a unit ⇒ Limited. A half-set pair is rejected — "maximum 3" of
    // what is not answerable, and a unit with no figure is inert configuration that looks set.
    maxConsecutiveDays?: number | null;
    maxConsecutiveUnit?: 'calendar_days' | 'working_days' | null;
    // 0a9934e0 stage 1 (migration 10170) — Minimum days per application. OWN tri-state: undefined ⇒ column
    // untouched; null ⇒ no minimum; a figure ⇒ at least 0.5 and a multiple of 0.5 (the DB CHECK restates it).
    // A maximum consecutive figure below the minimum is refused, whichever of the two this save changes.
    // 54667f1a: it also decides which durations the type allows (lib/leave-durations.ts), so this save writes them too.
    // The durations are not a setting of their own any more, and there is no other way to save them.
    minDaysPerApplication?: number | null;
    // 0a9934e0 stage 1 — Leave Duration Calculation: HR may now choose how this type counts days. OWN
    // tri-state (undefined ⇒ untouched). Refused once any application of the type exists, because cancelling part
    // of an approved leave refunds with the CURRENT counting rule (core/leave.ts countedDayWeight).
    counting?: 'calendar_days' | 'working_days';
    // Partial Leave Approval (ADR-0068): expose per_date_approval as an editable toggle. OWN tri-state
    // (undefined = leave column untouched), mirroring backdating — its own sub-form so an
    // unrelated rename/doc save never silently resets it. The gate (single-step company + full-day
    // + working-days) is enforced at requestLeave time; this only stores the opt-in.
    perDateApproval?: boolean;
    // Custom validation messages (custom-messages migration): admin-authored override text keyed by the
    // rule's config field name (currently only `backdatingLimitDays`). OWN tri-state (undefined = leave
    // column). This is a read-then-patch-then-write on a SHARED JSONB column: we merge the caller's keys
    // onto whatever is already stored so a save that touches only one rule's message never clobbers
    // another rule's message. Any future writer of this column MUST follow the same merge-in-transaction
    // convention. Each message is capped at 500 chars and only known rule keys are accepted.
    customMessages?: Record<string, string> | null;
    // bcf3c0ce (owner-approved plan) — `essViewConfig` and `formulaExplanations` are NO LONGER ACCEPTED. The
    // Employee Leave View Configuration left the screen; every line is shown with one standard explanation. The
    // columns are kept (reversible) but this service has no writer for them, so no stale save can change them.
    // Day Type Inclusion (feedback ef6d7146): the five-toggle re-inclusion vector { offDay, restDay,
    // publicHoliday, companyHoliday, shutdownDay }. OWN tri-state (undefined = day_type_inclusion column
    // untouched) — its own "Day Type Inclusion" sub-form posts `dayTypeInclusion=1`
    // so an unrelated save never resets it. null ⇒ clear (revert to the counting-mode default). An all-false
    // vector is normalised to null (≡ working_days behaviour, so the counting kernel stays on its legacy
    // byte-identical path). See core/leave.ts dayWeight / normalizeDayTypeInclusion.
    dayTypeInclusion?: DayTypeInclusion | null;
    // Leave Type Visual Configuration Enhancement (feedback 639fdf77): OPTIONAL, DISPLAY-ONLY colour theme +
    // icon shown on the employee self-service Leave tab. OWN tri-state (undefined = column untouched),
    // mirroring perDateApproval — the visual sub-form posts `visual=1` so an unrelated save
    // never resets them. color must be in the 7-token allow-list (lib/leave-visual.ts) or null/'' to clear;
    // icon must be a known icon-registry key or null/'' to clear. NEVER read for entitlement / eligibility /
    // workflow / calculation — purely cosmetic. Empty string ⇒ null (never store '').
    color?: string | null;
    icon?: string | null;
    // Leave Unit Configuration (e4980382): whether this type is managed in Days or Hours. OWN tri-state
    // (undefined = leave_unit column untouched), mirroring perDateApproval/visual — its own "Leave Unit"
    // sub-form posts `leaveUnit=1` so an unrelated save never resets it. Validated against { day, hour }.
    // Coarse labelling/reporting only — never read for entitlement / accrual / workflow / payroll.
    leaveUnit?: 'day' | 'hour';
    // Leave Year Type override (e1a51aea): this type's per-type leave-cycle override — 'a2a' (Anniversary
    // to Anniversary ⇒ the existing anniversary semantics) | 'c2c' (Calendar to Calendar ⇒ the existing
    // calendar semantics) | null (clear ⇒ follow the company cycle, today's behaviour). OWN tri-state
    // (undefined = year_cycle_override column untouched), mirroring leaveUnit — the "Leave Year Type"
    // sub-step posts `yearCycle=1` so an unrelated save never resets it. f3a64d90 added the third live
    // value 'a2c' (Anniversary to Calendar): its leave YEAR is the calendar year, and in the employee's
    // HIRE year ANNUAL builds day by day from the join date at (entitlement ÷ 365) × days worked. Saving
    // a move TO or FROM 'a2c' immediately re-corrects everyone on the type (reprojectA2cEntitlement, same
    // transaction) — HR never has to touch records one by one. Validated against the closed live set (the
    // DB CHECK, widened by migration 0310, is defence-in-depth).
    yearCycleOverride?: string | null;
    /** 2e1666ba Part 3 — the Event / Lifetime Quota, posted with the Leave Cycle sub-step: days per event (required,
     *  above 0, half days), the most events (blank ⇒ no limit) and the most days over the employment (blank ⇒ no
     *  limit). Read only when the cycle saved is 'event'; any other Leave Cycle save clears all three. */
    eventDaysPerEvent?: number | null;
    eventMaxEvents?: number | null;
    eventMaxTotalDays?: number | null;
    /** f3a64d90: tenant-local (MYT) "today" anchoring the a2c day-by-day correction fired on an override
     *  change. The action layer passes it; tests pass a fixed date. Defaults to todayInKualaLumpur(). */
    asOf?: string;
    /** Bulk-job conversion: the web save passes true so the a2c correction runs as the background A2C job
     *  (admitted in this transaction, staged and released at once). Other callers keep the inline correction. */
    a2cInBackground?: boolean;
    // bcf3c0ce (owner-approved plan) — `visibleToEmployee`, `employeeCanApply` and `essPlacement` are NO LONGER
    // ACCEPTED. Employee Visibility and Employee Tab Placement left the screen: eligibility alone decides who
    // sees and applies for a type, and the placement is the built-in default (lib/leave-groups.ts). Their
    // columns are kept (reversible) but have no writer here.
    // Edit Paid/Unpaid on rename (feedback 75953777): the paid/unpaid flag is the payroll-deduction source of
    // truth (schema paid boolean notNull default true). OWN tri-state (undefined = paid column untouched),
    // mirroring perDateApproval — the identity/rename sub-form posts an `identity=1` marker and always forwards
    // a concrete boolean, so an unrelated sub-form save omits paid and the column stays untouched (no silent
    // reset). Payroll reads this type on existing approved requests too: real changes assess all affected
    // runs, mark processed results stale and refuse closed effects atomically. Ledger days stay unchanged.
    paid?: boolean;
    // Duplicate Leave Application Restriction (feedback d5e51c34): the same-date double-booking policy for this
    // leave type. OWN tri-state (undefined = duplicate_application_policy column untouched), mirroring
    // perDateApproval — its own "Duplicate leave applications" sub-form posts `duplicatePolicy=1` so an
    // unrelated save never resets it. Validated against the closed { allow, restrict_same, restrict_any } set
    // (the DB CHECK is defence-in-depth). Enforced at requestLeave/editLeaveRequest; 'allow' = today's behaviour.
    duplicateApplicationPolicy?: 'allow' | 'restrict_same' | 'restrict_any';
    // Override Leave Application (feedback 56910869, migration 0365): what the system does when one of this
    // type's rules is not met, as an ORDERED list of (trigger, action, enabled) rules. OWN tri-state
    // (undefined = override_rules column untouched), mirroring duplicateApplicationPolicy — its own
    // "Override Leave Application" sub-form posts `overrideRules=1` so an unrelated save never resets it.
    // null (or an empty list) ⇒ no exceptions, which is today's behaviour and every existing row. Validated
    // against the closed trigger/action vocabulary AND against "at most one enabled action per trigger",
    // because two enabled actions for one trigger is a contradiction rather than a precedence question.
    overrideRules?: LeaveOverrideRule[] | null;
    /** 54667f1a: the tick box "When the minimum advance notice is not met, submit as Emergency Leave" in Minimum Advance Notice. OWN tri-state
     *  (undefined ⇒ the rules stay as stored). It is one of the rules above, stored as it always was, with the
     *  organisation's active Emergency Leave type as its target; the rules of the other trigger are not touched. Refused on
     *  Emergency Leave itself and while there is no active Emergency Leave type (core/leave-override.ts). */
    offerEmergencyLeave?: boolean;
    // Configurable Negative Leave Balance Validation (feedback 0ef0defd): whether employees may SUBMIT/EDIT a
    // leave application of this type that exceeds their available balance. OWN tri-state (undefined =
    // allow_negative_balance column untouched), mirroring duplicateApplicationPolicy — its own "Allow Negative
    // Balance" sub-form posts `negativeBalance=1` so an unrelated save never resets it. false = block over-
    // application at submission (the approved default); true = permit going negative. Enforced at
    // requestLeave/editLeaveRequest.
    allowNegativeBalance?: boolean;
    // bc512dc3 (migration 0352): how far negative is too far, as a POSITIVE magnitude (2.5 ⇒ the balance may
    // not pass -2.5). Rides the SAME `negativeBalance=1` marker as allowNegativeBalance — one switch, one
    // floor, one decision — so turning the switch off and leaving a floor behind is unrepresentable. null ⇒
    // unbounded, which is what every existing type with the switch on means today.
    maxNegativeBalance?: number | null;
    // Balance Deduction Source (feedback cdf9ca48): the leave type whose balance an application of THIS type
    // is checked against and debited from. OWN tri-state (undefined = balance_source_type_id untouched) —
    // its own "Balance Deduction Source" sub-form posts `balanceSource=1`. null ⇒ own balance (the default
    // and the way to clear it). Validated INSIDE the transaction (it needs other rows): self-reference and
    // chains in either direction are refused there.
    balanceSourceTypeId?: string | null;
    // Allow Unpaid Leave (feedback a7fab30b): whether an application of this type may exceed the available
    // balance with the excess treated as unpaid leave. OWN tri-state (undefined = allow_unpaid_leave
    // untouched), mirroring allowNegativeBalance — its own sub-form posts `allowUpl=1`. false = today's
    // behaviour. Enforced at requestLeave/editLeaveRequest, settled at approval + payroll.
    allowUnpaidLeave?: boolean;
    /** r299 (3de1453a) — the "Annual Leave" switch. OWN tri-state: undefined ⇒ `role` untouched; true ⇒
     *  role 'annual'; false ⇒ cleared only when it is 'annual'. Every refusal is in
     *  `resolveAnnualLeaveSwitch`; the before/after role rides this service's `leave-type.updated` event. */
    isAnnualLeave?: boolean;
    /** 4ec5a940 — optional free-text justification, recorded on the audit event payload only. */
    reason?: string | null;
    /**
     * r301 (board 83511d3b, migration 0471) — the Cancel Approved Leave card. ONE tri-state for the four
     * columns (the card posts `cancelApproved=1`): all undefined ⇒ untouched. `employeeCancelApproved` is the
     * switch; the three sub-settings are written only when given, and the card gives them only while the
     * switch is on — so switching it off leaves them DORMANT rather than cleared, and switching back on
     * restores what HR had set (the rounding-table containment on this same table is the precedent).
     * Validated here rather than by CHECK constraints (§6): the notice is a whole number of days 0–365, and
     * Replacement Leave refuses automatic approval (see cancelApprovedSettingOf in core/leave.ts for why).
     */
    employeeCancelApproved?: boolean;
    cancelNoticeDays?: number;
    cancelAutoApprove?: boolean;
    cancelNotify?: boolean;
    /* e0a606e2 (owner-approved plan, replaces S6b's administrator choice for leave types): no `aiSensitive` input.
     * The stored mark (leave_type.ai_sensitive, migration 9500) is never cleared here; the only change this service
     * makes to it is the rename rule below (`aiMarkRaised`). */
    /** b3a88b4c (migration 10670) — "Follow RL Credit", Replacement Leave only. OWN tri-state (undefined ⇒ column
     *  untouched); its card posts `followRlCredit=1`. Every refusal is in `assertFollowReplacementCreditTx`; recorded in
     *  this service's `leave-type.updated` event. */
    followReplacementCredit?: boolean;
    /** ba72bef2 (migration 10880) — the approval workflow this leave type's applications follow; null clears it. OWN tri-state
     *  (undefined ⇒ column untouched); its card posts `approvalWorkflow=1`. Who may choose, and what may be chosen, is
     *  core/leave-type-workflow.ts. */
    approvalTemplateId?: string | null;
    /** ea12f4c1 (migration 10910) — Entitlement Type. OWN tri-state (undefined ⇒ column untouched); Basic Information posts
     *  it with the name and code. d5444f97 — a change keeps Allow Unpaid Leave as it is and writes what the box means for the
     *  new type (`unpaidLeaveColumns`), in this same transaction and through the same payroll lock. What is refused:
     *  core/leave-no-balance.ts. */
    entitlementType?: LeaveEntitlementType;
    /** d5444f97 revision 5 — Allow Unpaid Leave, the one box of Leave Policy's Unpaid Leave, and the Entitlement Type it stood
     *  under on that page: the box means something else for each, so a page drawn before the type changed is refused. OWN
     *  tri-state (undefined ⇒ both columns untouched). */
    allowUnpaid?: { ticked: boolean; under: LeaveEntitlementType };
    /** d5444f97 revision 5 — "This leave type is unpaid" as a page opened before that box was removed still posts it. It is
     *  never written: equal to what is stored, the rest of that page is saved; else the save is refused. */
    paidOnPage?: boolean;
    /** 54667f1a, 10581fd1 — the settings that depend on each other, as the other cards of the same Save leave them
     *  (core/leave-type-tab-save.ts); one that is undefined, or a missing `sameSave`, is as stored. Read by the refusals of settings
     *  that cannot stand together, so that a state between two cards is never judged; never written here. */
    sameSave?: { accrualMethod?: string | null; yearCycleOverride?: string | null; followReplacementCredit?: boolean };
    /** 10581fd1 — this card is one of a Save that asks about the leave type's schedule itself, once, after its last card: a state
     *  between two cards must not turn a schedule off. */
    scheduleAskedLater?: boolean;
    /** ea12f4c1 — how many employees with a balance HR was told about before confirming No Balance. More than that now
     *  refuses the save and says the new number. The balances themselves are never touched. */
    noBalanceEmployees?: number;
  },
  /** 3ac01b97 — the tab's one Save runs every changed card in ONE transaction; it hands that transaction in. */
  existingTx?: Tx,
) {
  const name = cleanName(p.name, 'Leave-type name');
  // r301 (83511d3b) — Cancel Approved Leave: its OWN tri-state, one marker for the whole card.
  const touchCancelApproved =
    p.employeeCancelApproved !== undefined ||
    p.cancelNoticeDays !== undefined ||
    p.cancelAutoApprove !== undefined ||
    p.cancelNotify !== undefined;
  if (
    p.cancelNoticeDays !== undefined &&
    (!Number.isInteger(p.cancelNoticeDays) || p.cancelNoticeDays < 0 || p.cancelNoticeDays > 365)
  ) {
    throw new Error('“Allow cancellation up to … day(s) before each leave day” must be a whole number from 0 to 365.');
  }
  // Declared, not inferred — one shape, not a union per key (the TS2590 note on requestRuleSet below).
  const cancelApprovedSet: {
    employeeCancelApproved?: boolean;
    cancelNoticeDays?: number;
    cancelAutoApprove?: boolean;
    cancelNotify?: boolean;
  } = {};
  if (p.employeeCancelApproved !== undefined) cancelApprovedSet.employeeCancelApproved = p.employeeCancelApproved;
  if (p.cancelNoticeDays !== undefined) cancelApprovedSet.cancelNoticeDays = p.cancelNoticeDays;
  if (p.cancelAutoApprove !== undefined) cancelApprovedSet.cancelAutoApprove = p.cancelAutoApprove;
  if (p.cancelNotify !== undefined) cancelApprovedSet.cancelNotify = p.cancelNotify;
  const touchAnnualLeave = p.isAnnualLeave !== undefined;
  const reason = normalizeReason(p.reason);
  // Edit Leave Type Code (a7194511): normalize the optional new code exactly like createLeaveType (uppercase,
  // spaces → underscores) so the canonical semantic key never drifts, then shape-validate. The statutory-code
  // guard + uniqueness check run inside the transaction below (they need the CURRENT stored code). undefined ⇒
  // code column untouched.
  const touchCode = p.newCode !== undefined;
  let normalizedNewCode: string | undefined;
  if (touchCode) {
    normalizedNewCode = cleanName(p.newCode!, 'Leave-type code').toUpperCase().replace(/ /g, '_');
    if (!/^[A-Z][A-Z0-9_]{1,31}$/.test(normalizedNewCode)) {
      throw new Error('Leave-type code must be letters, digits or underscores (e.g. ANNUAL)');
    }
  }
  const touchEligibility = p.eligibility !== undefined;
  const nextEligibility = touchEligibility ? cleanEligibility(p.eligibility) : undefined;

  // Doc-config validation (kept minimal — the fields are a fixed, closed set).
  const touchDoc =
    p.requiresDocument !== undefined ||
    p.mandatoryAfterDays !== undefined ||
    p.allowedMimeTypes !== undefined ||
    p.maxDocBytes !== undefined ||
    p.hrRemarkRequired !== undefined;
  // Configurable backdated-leave restriction (0133): its OWN tri-state, NOT nested in touchDoc — a doc-only save
  // carries no backdating marker, so nesting it under touchDoc would drop it from the set and mislabel the audit diff.
  const touchBackdating = p.backdatingLimitDays !== undefined;
  // Minimum advance-notice rule (0159): its OWN tri-state, mirroring touchBackdating above — a save from any
  // other sub-form omits minAdvanceDays, so min_advance_days stays untouched (no silent reset).
  const touchMinAdvance = p.minAdvanceDays !== undefined;
  // Application Limits (c6ffa725): its OWN tri-state, mirroring touchBackdating — a save from any other
  // sub-form omits maxDaysPerLeaveYear, so max_days_per_leave_year stays untouched (no silent reset, and no
  // silently-imposed ceiling on a type nobody configured one for).
  const touchApplicationLimits = p.maxDaysPerLeaveYear !== undefined;
  // Maximum Consecutive Leave (c6ffa725 rev 2): its OWN tri-state, separate from touchApplicationLimits
  // above even though the two controls sit in the same card. They are different rules — "how much in a
  // year" and "how much in one go" — and sharing a marker would make a save of one silently clear the
  // other. Touched when EITHER key is present; the sub-form always posts both together.
  const touchMaxConsecutive = p.maxConsecutiveDays !== undefined || p.maxConsecutiveUnit !== undefined;
  // 0a9934e0 stage 1 — the minimum and the counting choice each have their own tri-state.
  const touchMinDays = p.minDaysPerApplication !== undefined;
  const touchCounting = p.counting !== undefined;
  // c3d7050f: the half-day shift rule, its own tri-state: only the card that shows it names it.
  const touchHalfShift = p.halfShiftFullDeduction !== undefined;
  const touchReplacesAnnual = p.replacesAnnualLeave !== undefined;
  // ba72bef2: the leave type's own approval workflow, its own tri-state. Who may choose is asked before the transaction, so
  // nobody else waits for or holds the configuration lock.
  const touchApprovalWorkflow = p.approvalTemplateId !== undefined;
  if (touchApprovalWorkflow) assertMayChooseLeaveTypeWorkflow(ctx, p.approvalTemplateId ?? null);
  // Partial Leave Approval (ADR-0068): its OWN tri-state, mirroring touchBackdating — a save
  // from any other sub-form omits perDateApproval, so per_date_approval stays untouched (no silent reset).
  const touchPartial = p.perDateApproval !== undefined;
  if (p.entitlementType !== undefined && !isLeaveEntitlementType(p.entitlementType)) {
    throw new LeaveTypeRuleError('Entitlement Type must be Balance-Based or No Balance.');
  }
  // Duplicate Leave Application Restriction (d5e51c34): OWN tri-state, mirroring touchPartial — the "Duplicate
  // leave applications" sub-form posts `duplicatePolicy=1`, any other save omits it so the column stays
  // untouched. Validate against the closed 3-value set (the DB CHECK is defence-in-depth).
  const touchDuplicatePolicy = p.duplicateApplicationPolicy !== undefined;
  if (
    touchDuplicatePolicy &&
    !['allow', 'restrict_same', 'restrict_any'].includes(p.duplicateApplicationPolicy!)
  ) {
    throw new Error('Duplicate-application policy must be allow, restrict_same, or restrict_any.');
  }
  const duplicatePolicySet = touchDuplicatePolicy
    ? { duplicateApplicationPolicy: p.duplicateApplicationPolicy }
    : {};
  // Configurable Negative Leave Balance Validation (0ef0defd): OWN tri-state, mirroring touchDuplicatePolicy —
  // the "Allow Negative Balance" sub-form posts `negativeBalance=1`, any other save omits it so
  // allow_negative_balance stays untouched (no silent reset). Plain boolean column (NOT NULL); the sub-form
  // always forwards a concrete boolean when its marker is present.
  const touchNegativeBalance = p.allowNegativeBalance !== undefined;
  const negativeBalanceSet = touchNegativeBalance
    ? {
        allowNegativeBalance: p.allowNegativeBalance,
        // bc512dc3 — the floor rides the same marker, and is FORCED to null when the switch goes off, so the
        // pair migration 0352 refuses (a floor with no permission to go negative) cannot be written.
        maxNegativeBalance:
          p.allowNegativeBalance === true && p.maxNegativeBalance != null
            ? p.maxNegativeBalance.toFixed(2)
            : null,
      }
    : {};
  // Balance Deduction Source (cdf9ca48) / Allow Unpaid Leave (a7fab30b): two OWN tri-states, mirroring
  // touchNegativeBalance. Each has its own sub-form + marker so an unrelated save never resets either. The
  // source's cross-row validation lives in the transaction below (it has to read the candidate source).
  const touchBalanceSource = p.balanceSourceTypeId !== undefined;
  // Custom validation messages (custom-messages migration): OWN tri-state, mirroring touchBackdating. The
  // fixed allow-list of rule keys — currently only the one rule that exists (backdating). A future rule
  // adds its config-field name here and to the LeaveType schema comment.
  const touchCustomMessages = p.customMessages !== undefined;
  // Day Type Inclusion (feedback ef6d7146): OWN tri-state — the "Day Type
  // Inclusion" sub-form posts `dayTypeInclusion=1`, any other save omits it so day_type_inclusion stays
  // untouched. The normaliser coerces to strict booleans and collapses an all-false vector to null (inert).
  const touchDayTypeInclusion = p.dayTypeInclusion !== undefined;
  const nextDayTypeInclusion = touchDayTypeInclusion ? cleanDayTypeInclusion(p.dayTypeInclusion) : undefined;
  // Override Leave Application (56910869): OWN tri-state, mirroring touchDayTypeInclusion. Normalised
  // through the SAME reader the engine uses, so a rule that survives the write is exactly a rule the engine
  // will act on — a shape only one of the two accepted would be configuration that silently does nothing.
  // Then validated for the contradiction the normaliser cannot express (two enabled actions on one trigger),
  // which is refused with a readable message rather than resolved by first-wins.
  const touchOverrideRules = p.overrideRules !== undefined;
  const nextOverrideRules = touchOverrideRules ? normalizeLeaveOverrideRules(p.overrideRules ?? []) : undefined;
  if (nextOverrideRules) {
    const problem = validateLeaveOverrideRules(nextOverrideRules);
    if (problem) throw new Error(problem);
  }
  // Leave Unit Configuration (e4980382): OWN tri-state, mirroring touchPartial — the "Leave Unit" sub-form
  // posts `leaveUnit=1`, any other save omits leaveUnit so leave_unit stays untouched (no silent reset).
  // Validate against the closed { day, hour } set (the DB CHECK is defence-in-depth).
  const touchLeaveUnit = p.leaveUnit !== undefined;
  if (touchLeaveUnit && p.leaveUnit !== 'day' && p.leaveUnit !== 'hour') {
    throw new Error('Leave unit must be day or hour.');
  }
  const leaveUnitSet = touchLeaveUnit ? { leaveUnit: p.leaveUnit } : {};
  // Leave Year Type override (e1a51aea): OWN tri-state, mirroring touchLeaveUnit — the "Leave Year Type"
  // sub-step posts `yearCycle=1`, any other save omits yearCycleOverride so year_cycle_override stays
  // untouched. Anything outside the closed live set is rejected; null clears (⇒ company cycle).
  // f3a64d90: 'a2c' (Anniversary to Calendar) is now IN that set — its engine semantics shipped with this
  // item (a2cFirstYearEntitledToDate + reprojectA2cEntitlement), and migration 0310 widened the DB CHECK
  // to match, so the previous explicit rejection is gone. The membership test below stays the primary
  // guard; the CHECK is defence-in-depth against a hand-crafted write.
  const touchYearCycle = p.yearCycleOverride !== undefined;
  // 2e1666ba rev 4 — the Leave Cycle card no longer offers "Company default": it posts its choice, and a type still on
  // NULL shows a required "Choose a leave cycle". A BLANK posted from that card (the action forwards it as '') is
  // therefore refused rather than read as "clear to the company cycle". `null` from any other caller still clears.
  if (p.yearCycleOverride === '') {
    throw new LeaveTypeRuleError('Choose a leave cycle for this leave type: Calendar Year, Anniversary Year, Anniversary to Calendar or Event / Lifetime Quota.');
  }
  if (touchYearCycle && p.yearCycleOverride != null) {
    if (!(LEAVE_YEAR_CYCLE_OVERRIDES as readonly string[]).includes(p.yearCycleOverride)) {
      throw new Error('Leave cycle (leave year type) must be a2a (Anniversary Year), a2c (Anniversary to Calendar), c2c (Calendar Year), event (Event / Lifetime Quota), or the company default.');
    }
  }
  // 2e1666ba Part 3 — the Event / Lifetime Quota's numbers, validated with the cycle that needs them. Saving any
  // other cycle clears them, so a type that leaves the event cycle keeps no quota nobody can see.
  const eventQuotaSet = touchYearCycle ? validateEventQuotaInput(p) : {};
  const yearCycleSet = touchYearCycle
    ? { yearCycleOverride: (p.yearCycleOverride ?? null) as LeaveYearCycleOverride | null, ...eventQuotaSet }
    : {};
  // Probation eligibility (d6bdbd55): OWN tri-state, mirroring touchLeaveUnit — posted with the eligibility
  // sub-form. undefined ⇒ column untouched; null ⇒ clear; else must be in the closed { confirmed_only,
  // probation_only } set (the DB CHECK is defence-in-depth).
  const touchProbation = p.probationEligibility !== undefined;
  if (touchProbation && p.probationEligibility != null && !PROBATION_ELIGIBILITY_VALUES.includes(p.probationEligibility)) {
    throw new Error('Probation eligibility must be confirmed_only or probation_only.');
  }
  const probationSet = touchProbation ? { probationEligibility: p.probationEligibility ?? null } : {};
  // Leave Type Visual Configuration Enhancement (639fdf77): OWN tri-state — the
  // visual sub-form posts `visual=1`, any other save omits color/icon so those columns stay untouched. Both
  // keys are touched together (one sub-form). An empty string clears (⇒ null). color is validated against the
  // 7-token allow-list; icon against the icon-registry keys — an out-of-list value is rejected.
  const touchVisual = p.color !== undefined || p.icon !== undefined;
  let nextColor: string | null | undefined;
  let nextIcon: string | null | undefined;
  if (touchVisual) {
    const rawColor = typeof p.color === 'string' ? p.color.trim() : p.color;
    const rawIcon = typeof p.icon === 'string' ? p.icon.trim() : p.icon;
    if (rawColor == null || rawColor === '') {
      nextColor = null;
    } else if (!isLeaveColorToken(rawColor)) {
      throw new Error(`Unknown leave colour theme: ${rawColor}.`);
    } else {
      nextColor = rawColor;
    }
    if (rawIcon == null || rawIcon === '') {
      nextIcon = null;
    } else if (!isLeaveIconKey(rawIcon)) {
      throw new Error(`Unknown leave icon: ${rawIcon}.`);
    } else {
      nextIcon = rawIcon;
    }
  }
  // Leave Type master page (feedback 097de541): its OWN tri-state — the identity sub-form posts `identity=1`
  // and forwards `description`; any other save omits it, so the description column stays untouched.
  const touchDescription = p.description !== undefined;
  const nextDescription =
    touchDescription
      ? typeof p.description === 'string' && p.description.trim() !== ''
        ? p.description.trim()
        : null
      : undefined;
  if (p.mandatoryAfterDays != null && (!Number.isInteger(p.mandatoryAfterDays) || p.mandatoryAfterDays < 0)) {
    throw new Error('“Required after more than N days” must be a whole number ≥ 0.');
  }
  if (p.backdatingLimitDays != null && (!Number.isInteger(p.backdatingLimitDays) || p.backdatingLimitDays < 0)) {
    throw new Error('“Backdating limit (days)” must be a whole number ≥ 0.');
  }
  if (p.minAdvanceDays != null && (!Number.isInteger(p.minAdvanceDays) || p.minAdvanceDays < 0)) {
    throw new Error('“Days before the leave” must be a whole number ≥ 0.');
  }
  // Advance Notice — calendar days or working days (7daac043): mirrors migration 0447's vocabulary CHECK.
  // Validated rather than silently coerced — an unrecognised value would fall back to calendar days at read
  // time, so accepting it here would store a rule that means something other than what the administrator
  // chose, and look correct in the audit trail while doing it. Defence in depth behind the DB CHECK.
  if (
    p.minAdvanceDayType != null &&
    p.minAdvanceDayType !== 'calendar_days' &&
    p.minAdvanceDayType !== 'working_days'
  ) {
    throw new Error('“Count” in Minimum Advance Notice must be Calendar Days or Working Days.');
  }
  // Application Limits (c6ffa725): mirrors the DB CHECK in migration 0335. A zero or negative ceiling would
  // refuse EVERY application of the type, which is a configuration mistake, not a policy — archive or hide
  // the leave type instead. Fractional figures ARE allowed (half-day leave exists), unlike the whole-day
  // rules above.
  if (
    p.maxDaysPerLeaveYear != null &&
    (!Number.isFinite(p.maxDaysPerLeaveYear) || p.maxDaysPerLeaveYear <= 0 || p.maxDaysPerLeaveYear > 9999)
  ) {
    throw new Error('“Maximum days per leave year” must be greater than 0 and no more than 9999 days.');
  }
  // ad9cb5c5: mirrors migration 0352's vocabulary CHECK. Validated rather than silently coerced — an
  // unrecognised period would fall back to leave_year at read time, so accepting it here would store a
  // figure that means something other than what the administrator chose.
  if (p.maxDaysPeriod != null && !APPLICATION_LIMIT_PERIODS.includes(p.maxDaysPeriod as ApplicationLimitPeriod)) {
    throw new Error('“Limit period” must be one of: per leave year, per calendar year, once per employment.');
  }
  // bc512dc3: mirrors migration 0352's two CHECKs. Zero is refused deliberately — "may go negative, but not
  // by any amount" is what turning the switch OFF already says, and admitting both spellings gives one
  // policy two representations that the engines can disagree about. Fractional floors are allowed, because
  // half-day leave exists and "no further than -0.5" is a real policy.
  if (
    p.maxNegativeBalance != null &&
    (!Number.isFinite(p.maxNegativeBalance) || p.maxNegativeBalance <= 0 || p.maxNegativeBalance > 9999)
  ) {
    throw new Error('“Maximum negative balance” must be greater than 0 and no more than 9999 days.');
  }
  if (p.maxNegativeBalance != null && p.allowNegativeBalance !== true) {
    throw new Error('“Maximum negative balance” only applies when a negative balance is allowed.');
  }
  // 9861b8a4 — Yes now REQUIRES a figure, because Yes is what unlocks the approval gate. Before this item
  // the switch was inert at approval, so "Yes with no floor" was merely useless; now it would mean
  // "unbounded", which is not a policy anyone should be able to set by leaving a box empty. Existing rows
  // in that state are untouched (this only guards WRITES) and the leave-type screen lists them so they can
  // be resolved deliberately — a migration that guessed a floor for them would be inventing policy.
  if (touchNegativeBalance && p.allowNegativeBalance === true && p.maxNegativeBalance == null) {
    throw new Error(
      'Allowing a negative balance now requires a “Maximum negative balance” — enter how far below zero this leave type may go, or set it back to No.',
    );
  }
  // Maximum Consecutive Leave (c6ffa725 rev 2): mirrors the four DB CHECKs in migration 0343. The pair is
  // all-or-nothing — Unlimited is (null, null) and Limited is (figure, unit) — because a cap with no unit
  // cannot be read and a unit with no cap is inert configuration that looks set. A zero or negative cap
  // would refuse EVERY application of the type, which is a configuration mistake and not a policy.
  // Fractional figures ARE allowed: half-day leave exists and "at most 2.5 working days" is expressible.
  let nextMaxConsecutiveDays: number | null | undefined;
  let nextMaxConsecutiveUnit: 'calendar_days' | 'working_days' | null | undefined;
  if (touchMaxConsecutive) {
    const rawDays = p.maxConsecutiveDays ?? null;
    const rawUnit = p.maxConsecutiveUnit ?? null;
    if (rawDays == null && rawUnit == null) {
      nextMaxConsecutiveDays = null;
      nextMaxConsecutiveUnit = null;
    } else if (rawDays == null || rawUnit == null) {
      throw new Error('“Maximum consecutive leave” needs both a maximum and a unit, or neither (Unlimited).');
    } else {
      if (!Number.isFinite(rawDays) || rawDays <= 0 || rawDays > 9999) {
        throw new Error('“Maximum consecutive leave” must be greater than 0 and no more than 9999 days.');
      }
      if (rawUnit !== 'calendar_days' && rawUnit !== 'working_days') {
        throw new Error('“Maximum consecutive leave” unit must be Calendar Days or Working Days.');
      }
      nextMaxConsecutiveDays = rawDays;
      nextMaxConsecutiveUnit = rawUnit;
    }
  }
  // 0a9934e0 stage 1 — Minimum days per application: blank is no minimum; a figure is counted in half days.
  let nextMinDays: number | null | undefined;
  if (touchMinDays) {
    const raw = p.minDaysPerApplication ?? null;
    if (raw != null && (!Number.isFinite(raw) || raw < 0.5 || raw > 9999 || Math.round(raw * 2) !== raw * 2)) {
      throw new Error('“Minimum days per application” must be at least 0.5 and in steps of 0.5 days.');
    }
    nextMinDays = raw;
  }
  if (touchCounting && p.counting !== 'calendar_days' && p.counting !== 'working_days') {
    throw new Error('Leave duration calculation must be every calendar day or working days only.');
  }
  // Custom validation messages: reject unknown rule keys and over-long messages up front. The set of
  // known keys is deliberately small (one rule today); expand it as new validation rules ship.
  if (touchCustomMessages && p.customMessages != null) {
    for (const key of Object.keys(p.customMessages)) {
      if (!CUSTOM_MESSAGE_RULE_KEYS.includes(key as (typeof CUSTOM_MESSAGE_RULE_KEYS)[number])) {
        throw new Error(`Unknown custom-message rule key: ${key}.`);
      }
      const raw = p.customMessages[key];
      if (typeof raw === 'string' && raw.trim().length > CUSTOM_MESSAGE_MAX_LEN) {
        throw new Error('Custom message must be 500 characters or fewer.');
      }
    }
  }
  if (p.allowedMimeTypes !== undefined && p.allowedMimeTypes.some((m) => !DOC_MIME_SET.includes(m as (typeof DOC_MIME_SET)[number]))) {
    throw new Error('Allowed file types must be a subset of PDF, JPG, PNG.');
  }
  if (p.maxDocBytes !== undefined && (!(p.maxDocBytes > 0) || p.maxDocBytes > MAX_DOC_BYTES_CEILING)) {
    throw new Error('Max file size must be between 0 and 10 MB.');
  }

  const docSet = {
    ...(p.requiresDocument !== undefined ? { requiresDocument: p.requiresDocument } : {}),
    ...(p.mandatoryAfterDays !== undefined ? { mandatoryAfterDays: p.mandatoryAfterDays } : {}),
    ...(p.allowedMimeTypes !== undefined ? { allowedMimeTypes: p.allowedMimeTypes } : {}),
    ...(p.maxDocBytes !== undefined ? { maxDocBytes: p.maxDocBytes } : {}),
    ...(p.hrRemarkRequired !== undefined ? { hrRemarkRequired: p.hrRemarkRequired } : {}),
  };
  // Configurable backdated-leave restriction (0133): its own set fragment, merged alongside docSet.
  const backdatingSet = touchBackdating ? { backdatingLimitDays: p.backdatingLimitDays } : {};
  // Minimum advance-notice rule (0159): its own set fragment, mirroring backdatingSet.
  // 7daac043 — the DAY TYPE rides this same marker and is cleared WITH the requirement, so the pair
  // "no requirement, but read in working days" (inert configuration that looks set) can never be written
  // from here. Same shape as maxDaysPeriod riding maxDaysPerLeaveYear above.
  const minAdvanceSet = touchMinAdvance
    ? {
        minAdvanceDays: p.minAdvanceDays,
        minAdvanceDayType: p.minAdvanceDays == null ? null : (p.minAdvanceDayType ?? null),
      }
    : {};
  // Application Limits (c6ffa725): its own set fragment, mirroring backdatingSet. It is PRE-MERGED with the
  // two fragments above rather than spread as a fourth key in the `.set({...})` below — that literal is
  // already at TypeScript's union-complexity ceiling (TS2590 "union type that is too complex to represent"),
  // and one more conditional spread tips it over. The tri-states remain three genuinely independent ones;
  // only the assembly is flattened.
  // numeric(6,2) is a STRING column to drizzle, so the figure is serialised here rather than handed over as
  // a number — the same treatment leave_policy's numeric columns get on the way in.
  const applicationLimitSet = touchApplicationLimits
    ? {
        maxDaysPerLeaveYear: p.maxDaysPerLeaveYear == null ? null : p.maxDaysPerLeaveYear.toFixed(2),
        // ad9cb5c5 — the period rides the same marker. Clearing the ceiling clears the period with it, so
        // the pair migration 0352 refuses (period set, ceiling null) cannot be written from here.
        maxDaysPeriod: p.maxDaysPerLeaveYear == null ? null : (p.maxDaysPeriod ?? null),
      }
    : {};
  // The ANNOTATION is load-bearing, not decoration. Each `touchX ? {...} : {}` fragment has the union type
  // `{} | { x: … }`, and spreading N of them into one literal multiplies out to 2^N members; the `.set({…})`
  // below spreads enough of them that TypeScript gives up with TS2590. Declaring the merged shape collapses
  // these three back to ONE member and buys the headroom this column needed.
  // Maximum Consecutive Leave (c6ffa725 rev 2): its own set fragment, PRE-MERGED into the same declared
  // shape below for the same TS2590 reason. numeric(6,2) is a STRING column to drizzle, so the figure is
  // serialised here; the unit is plain text.
  const maxConsecutiveSet = touchMaxConsecutive
    ? {
        maxConsecutiveDays: nextMaxConsecutiveDays == null ? null : nextMaxConsecutiveDays.toFixed(2),
        maxConsecutiveUnit: nextMaxConsecutiveUnit ?? null,
      }
    : {};
  const requestRuleSet: {
    backdatingLimitDays?: number | null;
    minAdvanceDays?: number | null;
    minAdvanceDayType?: 'calendar_days' | 'working_days' | null;
    maxDaysPerLeaveYear?: string | null;
    maxConsecutiveDays?: string | null;
    maxConsecutiveUnit?: 'calendar_days' | 'working_days' | null;
  } = { ...backdatingSet, ...minAdvanceSet, ...applicationLimitSet, ...maxConsecutiveSet };
  // 0a9934e0 stage 1 — numeric(6,2) is a string column to drizzle, like the maximum above.
  const minDaysSet: { minDaysPerApplication?: string | null } = touchMinDays
    ? { minDaysPerApplication: nextMinDays == null ? null : nextMinDays.toFixed(2) }
    : {};
  const countingSet: { counting?: 'calendar_days' | 'working_days' } = touchCounting ? { counting: p.counting } : {};
  // Partial Leave Approval (ADR-0068): its own set fragment.
  const partialSet = touchPartial ? { perDateApproval: p.perDateApproval } : {};
  // Leave Type master page (feedback 097de541): its own set fragment (the trimmed value, or null to clear).
  const descriptionSet = touchDescription ? { description: nextDescription ?? null } : {};
  // Leave Type Visual Configuration Enhancement (639fdf77): its own set fragment (the validated color/icon,
  // or null to clear). Display-only; nothing downstream reads these.
  const visualSet = touchVisual ? { color: nextColor ?? null, icon: nextIcon ?? null } : {};
  // Day Type Inclusion (feedback ef6d7146): its own set fragment (the normalised vector, or null to clear).
  const dayTypeInclusionSet = touchDayTypeInclusion ? { dayTypeInclusion: nextDayTypeInclusion ?? null } : {};
  // Override Leave Application (56910869): its own set fragment. An empty list stores NULL rather than `[]`
  // so "HR cleared every rule" and "HR never configured any" are the same row — one representation, one
  // reading, and the engine's Array.isArray branch never has to distinguish them.
  const overrideRulesSet = touchOverrideRules
    ? { overrideRules: nextOverrideRules && nextOverrideRules.length > 0 ? nextOverrideRules : null }
    : {};

  return inTenantTransaction(ctx, existingTx, async (tx) => {
    // Configuration ownership precedes source reads, annual-role/Payroll locks and all mutations.
    // Participating leave commands hold the shared side; the save waits its turn, bounded (0daeb440).
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    const [before] = await tx
      .select({
        name: leaveType.name,
        // Leave Type Employee Visibility (7b11f1c1): the code drives the statutory-entitlement guard below;
        // the two flags feed the before/after audit diff.
        code: leaveType.code,
        // 65f466e2 — MUST BE SELECTED. The statutory lock and the can-apply guard below read the role and
        // fall back to the code only when it is absent. Omitting it here would make `before.role` undefined
        // on every row, silently reinstating the code-only comparison this item exists to replace — and
        // nothing would fail: the guards would simply go quiet again, exactly as they have been.
        role: leaveType.role,
        // Leave Type master page (feedback 097de541): selected for the rename-uniqueness check (below) and the
        // description audit diff (MUST be here or before?.description is always undefined).
        description: leaveType.description,
        eligibility: leaveType.eligibility,
        // Probation eligibility (d6bdbd55): selected for the before/after audit diff.
        probationEligibility: leaveType.probationEligibility,
        durations: leaveType.durations,
        // c3d7050f: selected for the before/after audit diff.
        halfShiftFullDeduction: leaveType.halfShiftFullDeduction,
        // a57a182b: for its check and the audit diff.
        replacesAnnualLeave: leaveType.replacesAnnualLeave,
        requiresDocument: leaveType.requiresDocument,
        mandatoryAfterDays: leaveType.mandatoryAfterDays,
        allowedMimeTypes: leaveType.allowedMimeTypes,
        maxDocBytes: leaveType.maxDocBytes,
        // df384f3d: the Reason setting it had, for its check and the audit diff.
        employeeRemarkRequired: leaveType.employeeRemarkRequired,
        hrRemarkRequired: leaveType.hrRemarkRequired,
        // Edit Paid/Unpaid on rename (75953777): selected for the before/after audit diff.
        paid: leaveType.paid,
        // e0a606e2: the stored AI name mark and the localized names, for the rename rule (`aiMarkRaised`) and its diff.
        aiSensitive: leaveType.aiSensitive,
        i18n: leaveType.i18n,
        backdatingLimitDays: leaveType.backdatingLimitDays,
        minAdvanceDays: leaveType.minAdvanceDays,
        // Advance Notice — calendar days or working days (7daac043): selected for the before/after audit
        // diff. MUST be here or before?.minAdvanceDayType is always undefined and a switch from calendar to
        // working days records itself as a change from nothing.
        minAdvanceDayType: leaveType.minAdvanceDayType,
        // Application Limits (c6ffa725): selected for the before/after audit diff.
        maxDaysPerLeaveYear: leaveType.maxDaysPerLeaveYear,
        maxDaysPeriod: leaveType.maxDaysPeriod,
        // Maximum Consecutive Leave (c6ffa725 rev 2): the pair, selected for the before/after audit diff.
        maxConsecutiveDays: leaveType.maxConsecutiveDays,
        maxConsecutiveUnit: leaveType.maxConsecutiveUnit,
        // 0a9934e0 stage 1: the minimum (checked against the maximum) and the counting rule, for the diff.
        minDaysPerApplication: leaveType.minDaysPerApplication,
        counting: leaveType.counting,
        perDateApproval: leaveType.perDateApproval,
        // Must be selected so before?.customMessages reflects what was actually stored — without it the
        // audit diff and the read-then-patch merge would always see undefined (silently clobbering).
        customMessages: leaveType.customMessages,
        // Day Type Inclusion (ef6d7146): selected for the before/after audit diff.
        dayTypeInclusion: leaveType.dayTypeInclusion,
        // Visual config (639fdf77): selected for the before/after audit diff.
        color: leaveType.color,
        icon: leaveType.icon,
        // Leave Unit Configuration (e4980382): selected for the before/after audit diff.
        leaveUnit: leaveType.leaveUnit,
        // Leave Year Type override (e1a51aea): selected for the before/after audit diff.
        yearCycleOverride: leaveType.yearCycleOverride,
        // 2e1666ba Part 3 — the Event / Lifetime Quota, for the same diff.
        eventDaysPerEvent: leaveType.eventDaysPerEvent,
        eventMaxEvents: leaveType.eventMaxEvents,
        eventMaxTotalDays: leaveType.eventMaxTotalDays,
        // Duplicate Leave Application Restriction (d5e51c34): selected for the before/after audit diff.
        duplicateApplicationPolicy: leaveType.duplicateApplicationPolicy,
        // 54667f1a: the stored rules the Emergency Leave box is one of, and the audit diff.
        overrideRules: leaveType.overrideRules,
        // Configurable Negative Leave Balance Validation (0ef0defd): selected for the before/after audit diff.
        allowNegativeBalance: leaveType.allowNegativeBalance,
        maxNegativeBalance: leaveType.maxNegativeBalance,
        // Balance Deduction Source (cdf9ca48) / Allow Unpaid Leave (a7fab30b): selected for the audit diff.
        balanceSourceTypeId: leaveType.balanceSourceTypeId,
        allowUnpaidLeave: leaveType.allowUnpaidLeave,
        // r299 (3de1453a), 54667f1a: the stored earning method and since when it is in use, which the Annual Leave switch
        // and the settings of a type that earns over the year are judged on. This service does not write the method.
        accrualMethod: leaveType.accrualMethod,
        earningChangedAt: leaveType.earningChangedAt,
        createdAt: leaveType.createdAt,
        // r301 (83511d3b): the Cancel Approved Leave card, for the before/after audit diff.
        employeeCancelApproved: leaveType.employeeCancelApproved,
        cancelNoticeDays: leaveType.cancelNoticeDays,
        cancelAutoApprove: leaveType.cancelAutoApprove,
        cancelNotify: leaveType.cancelNotify,
        // b3a88b4c: "Follow RL Credit", for its checks and the audit diff.
        followReplacementCredit: leaveType.followReplacementCredit,
        // ba72bef2: the approval workflow it had, for the audit diff.
        approvalTemplateId: leaveType.approvalTemplateId,
        // ea12f4c1: Entitlement Type, for its checks and the audit diff.
        entitlementType: leaveType.entitlementType,
        // dea9ee30: whether the save may have to turn its schedule off. Not part of the audit diff.
        onSchedule: onScheduleSql(p.id),
      })
      .from(leaveType)
      .where(eq(leaveType.id, p.id))
      .limit(1);
    // ba72bef2 — the chosen workflow is looked at under the lock above, which making a workflow inactive and deleting one take
    // too, so a workflow that has just gone is refused here and one that is chosen here cannot go.
    const approvalWorkflow = touchApprovalWorkflow
      ? await checkLeaveTypeWorkflowChoiceTx(tx, { tenantId: ctx.tenantId, before: before?.approvalTemplateId ?? null, choice: p.approvalTemplateId ?? null })
      : null;
    // df384f3d — the Reason field and its ticked reasons, looked at under the same lock: switching a reason off takes it too.
    const leaveReasonChange = p.leaveReason && before
      ? await checkLeaveTypeReasonChoiceTx(tx, { tenantId: ctx.tenantId, leaveTypeId: p.id, before, choice: p.leaveReason })
      : null;
    // ea12f4c1 — Entitlement Type as this save leaves it.
    const noBalanceBefore = leaveTypeHasNoBalance(before);
    const noBalanceAfter = p.entitlementType !== undefined ? leaveTypeHasNoBalance(p) : noBalanceBefore;
    const entitlementTypeChanged = !!before && noBalanceAfter !== noBalanceBefore;
    // a57a182b — the tick is not on the screen of a leave type that cannot have it, so this answers a page opened before a change.
    if (p.replacesAnnualLeave === true && before && !before.replacesAnnualLeave) {
      const refused = replacesAnnualLeaveRefusedFor({ role: before.role, code: before.code, entitlementType: noBalanceAfter ? 'none' : 'balance' });
      if (refused) throw new LeaveTypeRuleError(REPLACES_ANNUAL_REFUSAL[refused]);
    }
    // d5444f97 — Allow Unpaid Leave as this save leaves it: the box HR ticked or cleared; else, when the Entitlement Type changes,
    // the box as it was. Undefined writes neither column. `paid` and `allowUnpaidLeave` alone (an older page, the services that
    // set one of them) mean the box too where the leave type has no balance, so the two columns can never disagree there.
    if (before && ((p.allowUnpaid && (p.allowUnpaid.under === 'none') !== noBalanceBefore) || (p.paidOnPage !== undefined && p.paidOnPage !== before.paid))) {
      throw new LeaveTypeNoBalanceError('page_changed', `The unpaid setting of ${before.name} changed after this page was opened. Reload the page and try again.`);
    }
    const alone = p.paid !== undefined ? !p.paid : p.allowUnpaidLeave;
    const allowsUnpaid = p.allowUnpaid?.ticked ?? (noBalanceAfter ? alone : undefined)
      ?? (before && entitlementTypeChanged ? allowsUnpaidAfterEntitlementChange(before) : undefined);
    const unpaidColumns = allowsUnpaid === undefined ? { paid: p.paid, allowUnpaidLeave: p.allowUnpaidLeave }
      : { paid: p.paid, ...unpaidLeaveColumns({ ticked: allowsUnpaid, noBalance: noBalanceAfter, wasNoBalance: noBalanceBefore }) };
    // Edit Paid/Unpaid on rename (feedback 75953777): its OWN tri-state, mirroring touchPartial — the identity/
    // rename sub-form posts a concrete `paid` boolean, any other save omits it so the paid column stays
    // untouched. Fixes the bug where paid/unpaid was immutable after creation.
    const nextPaid = unpaidColumns.paid;
    const touchPaid = nextPaid !== undefined;
    const paidSet = touchPaid ? { paid: nextPaid } : {};
    const nextAllowUnpaidLeave = unpaidColumns.allowUnpaidLeave;
    const touchAllowUpl = nextAllowUnpaidLeave !== undefined;
    const allowUplSet = touchAllowUpl ? { allowUnpaidLeave: nextAllowUnpaidLeave } : {};
    // d5444f97 — Emergency Leave takes the days no balance covers as this leave type, and payroll deducts them because it is unpaid.
    if (before && !before.paid && nextPaid === true) await assertEmergencyUnpaidKeptTx(tx, { name: before.name, code: before.code });
    // r301 (83511d3b) — Replacement Leave is never approved automatically: giving it back returns its credit to
    // the register, which migration 0469's RLS lets only an approver write, and an automatic approval runs in
    // the employee's own session. Refused at save, with the reason, rather than stored and quietly ignored.
    if (p.cancelAutoApprove === true && before && leaveTypeIs(before, 'replacement')) {
      throw new Error(
        'Replacement Leave cancellations always need approval — giving the leave back returns its credit, which only an approver can do. Choose “Requires the approver’s re-approval”.',
      );
    }
    // r299 (3de1453a) — the Annual Leave switch, decided (and refused) before anything is written.
    if (touchAnnualLeave && !before) throw new LeaveTypeRuleError('Leave type not found.');
    const annualSwitch = before
      ? await resolveAnnualLeaveSwitch(tx, ctx.tenantId, { ...before, id: p.id }, p.isAnnualLeave, before.accrualMethod)
      : { roleSet: {}, earningSet: {}, roleBefore: null, roleAfter: null };
    const roleSet: { role?: LeaveTypeRole | null } = annualSwitch.roleSet;
    // Balance Deduction Source (cdf9ca48) — refuse a configuration that has no well-defined answer, AT SAVE,
    // rather than letting it fail (or quietly mis-deduct) the first time somebody applies for leave.
    //
    // ONE HOP, ENFORCED FROM BOTH ENDS. Chains are refused, not just cycles: "A deducts from B, B deducts from
    // C" reads as though A spends C, but nothing in the request path walks the chain — and a walk would have
    // to answer what happens when the chain loops. Refusing depth > 1 removes the question entirely, and makes
    // cycles structurally impossible rather than merely detected. Both directions are checked because a chain
    // can be created from either end: by pointing at a type that already has a source, or by giving a source
    // to a type that something else already points at.
    if (touchBalanceSource && p.balanceSourceTypeId != null) {
      if (p.balanceSourceTypeId === p.id) {
        throw new Error('A leave type cannot deduct from itself. Choose a different leave type.');
      }
      const [src] = await tx
        .select({ name: leaveType.name, source: leaveType.balanceSourceTypeId, archivedAt: leaveType.archivedAt, yearCycleOverride: leaveType.yearCycleOverride, entitlementType: leaveType.entitlementType })
        .from(leaveType)
        .where(eq(leaveType.id, p.balanceSourceTypeId))
        .limit(1);
      // RLS scopes this read to the tenant, so a "not found" here also covers a cross-tenant id.
      if (!src) throw new Error('The selected balance deduction source is not a leave type of this tenant.');
      // 2e1666ba Part 3 — an Event / Lifetime Quota type has no balance to lend: its days are counted per event.
      if (src.yearCycleOverride === EVENT_CYCLE_OVERRIDE) {
        throw new Error(`${src.name} is given per event (Event / Lifetime Quota) and has no balance to deduct from. Pick a leave type that keeps a balance.`);
      }
      // ea12f4c1 — a No Balance type gives no days, so there is nothing to lend.
      if (leaveTypeHasNoBalance(src)) {
        throw new LeaveTypeNoBalanceError('source_has_no_balance', `${src.name} is No Balance, so it has no days to deduct from. Pick a leave type that keeps a balance.`, { names: [src.name] });
      }
      if (src.archivedAt) {
        throw new Error(`${src.name} is archived and cannot be used as a balance deduction source.`);
      }
      if (src.source != null) {
        throw new Error(
          `${src.name} already deducts from another leave type. Pick a leave type that keeps its own balance.`,
        );
      }
      const [borrower] = await tx
        .select({ name: leaveType.name })
        .from(leaveType)
        .where(eq(leaveType.balanceSourceTypeId, p.id))
        .limit(1);
      if (borrower) {
        throw new Error(
          `${borrower.name} already deducts from this leave type, so this one must keep its own balance.`,
        );
      }
    }
    // 2e1666ba Part 3 — EVENT / LIFETIME QUOTA, judged on the row as it will be after this save. Refused, with the
    // reason, for Annual Leave, whose days are given each leave year (role first, the seeded code when unclassified;
    // migration 11240's CHECK asks the same question), and for a type that borrows another type's balance or lends its
    // own: the quota is counted per event, so there is no balance to share.
    if (before) {
      const cycleAfter = touchYearCycle ? (p.yearCycleOverride ?? null) : before.yearCycleOverride;
      if (cycleAfter === EVENT_CYCLE_OVERRIDE) {
        const roleAfter = roleSet.role !== undefined ? roleSet.role : before.role;
        if (eventCycleRefusedFor({ role: roleAfter, code: before.code })) {
          throw new LeaveTypeRuleError(
            `${before.name}: Event / Lifetime Quota is not available for Annual Leave, because its days are given each leave year. Choose another Leave Cycle.`,
          );
        }
        const sourceAfter = touchBalanceSource ? (p.balanceSourceTypeId ?? null) : before.balanceSourceTypeId;
        if (sourceAfter != null) {
          throw new LeaveTypeRuleError(
            `${before.name} takes its balance from another leave type, so it cannot use Event / Lifetime Quota, which counts its own days. Choose another Leave Cycle.`,
          );
        }
        if (touchYearCycle && before.yearCycleOverride !== EVENT_CYCLE_OVERRIDE) {
          const [lender] = await tx
            .select({ name: leaveType.name })
            .from(leaveType)
            .where(eq(leaveType.balanceSourceTypeId, p.id))
            .limit(1);
          if (lender) {
            throw new LeaveTypeRuleError(
              `${lender.name} deducts from ${before.name}, so ${before.name} must keep a balance and cannot use Event / Lifetime Quota.`,
            );
          }
        }
      }
    }
    // b3a88b4c — "Follow RL Credit", judged on the row as it will be after this save, like the event cycle above.
    if (before) {
      await assertFollowReplacementCreditTx(tx, ctx, {
        id: p.id,
        before,
        follow: p.followReplacementCredit ?? (p.sameSave?.followReplacementCredit === false ? false : undefined),
        cycle: touchYearCycle ? (p.yearCycleOverride ?? null) : p.sameSave?.yearCycleOverride,
        balanceSourceTypeId: touchBalanceSource ? (p.balanceSourceTypeId ?? null) : undefined,
      });
    }
    // Name uniqueness on rename (feedback 097de541): only when the name actually changes (case-insensitive),
    // so an unrelated sub-form save that re-posts the current name — and any legacy duplicate that predates
    // this rule — never trips the guard. Excludes self and archived types (mirrors createLeaveType + the
    // partial code index).
    if (before && name.toLowerCase() !== before.name.toLowerCase()) {
      const [dupe] = await tx
        .select({ id: leaveType.id })
        .from(leaveType)
        .where(
          and(
            isNull(leaveType.archivedAt),
            sql`${leaveType.id} <> ${p.id}`,
            sql`lower(${leaveType.name}) = lower(${name})`,
          ),
        )
        .limit(1);
      if (dupe) throw new DuplicateError(`A leave type named “${name}” already exists.`);
    }
    // e0a606e2 (owner-approved plan) — "Keep this type's name from the AI" is no longer on the screen, so a rename is
    // the one way a type's name can come to say something about health or family. When the name changes, the stored
    // mark is off and the new name (or a stored localized name) matches the frozen word list, the type becomes
    // protected in this same update and the change is recorded in this service's leave-type.updated event. It only
    // ever raises the mark: a rename never clears it, and nothing else here writes it.
    const aiMarkRaised =
      !!before && name !== before.name && before.aiSensitive === false && seededLeaveTypeAiSensitive(name, before.i18n);
    // Edit Leave Type Code (a7194511): only act when the code actually changes (codes are canonical uppercase,
    // so this is an exact compare after normalization). Statutory codes (ANNUAL / SICK / HOSPITALIZATION /
    // MATERNITY / PATERNITY per EA-1955 + EMERGENCY) are LOCKED both ways: the CURRENT code cannot be renamed
    // (renaming would silently switch its legal entitlement / carry-forward / encashment matching off), and a
    // custom code cannot be renamed INTO a statutory code (which would silently start applying statutory rules
    // to a bespoke type). The uniqueness guard mirrors the rename-name guard above — active (non-archived),
    // non-self, case-insensitive on code — mapped to the reporter's exact message. The DB partial unique index
    // + CHECK from migration 0031 remain the backstop (the .set() below maps a 23505 to the same message).
    // 65f466e2 — THE LOCK NOW ASKS THE ROLE, NOT THE CODE.
    // LOCKED_CODES only ever matched the codes the pack SEEDS. Production's statutory types are coded EL,
    // MTL, PTL, so none of them were in this set and none of them were locked: a statutory type could be
    // renamed or altered, silently, which is the second of the three behaviours 65f466e2 found dead.
    // A classified row is judged by `before.role`; an unclassified one falls back to the code set, so a
    // tenant the backfill could not classify keeps exactly today's behaviour.
    const LOCKED_CODES = new Set<string>([...STATUTORY_APPLY_CODES, EMERGENCY_LEAVE_CODE]);
    const LOCKED_ROLES = new Set<string>([...STATUTORY_APPLY_ROLES, 'emergency']);
    const isLockedType = (row: { role?: string | null; code?: string | null } | null | undefined): boolean => {
      if (row == null) return false;
      if (row.role != null && row.role !== '') return LOCKED_ROLES.has(row.role);
      return LOCKED_CODES.has((row.code ?? '').toUpperCase());
    };
    let codeSet: { code?: string } = {};
    let codeChanged = false;
    if (touchCode && before && normalizedNewCode !== before.code) {
      if (isLockedType(before)) {
        throw new Error('statutory leave type code cannot be changed');
      }
      if (LOCKED_CODES.has(normalizedNewCode!)) {
        throw new Error('statutory leave type code cannot be changed');
      }
      const [dupeCode] = await tx
        .select({ id: leaveType.id })
        .from(leaveType)
        .where(
          and(
            isNull(leaveType.archivedAt),
            sql`${leaveType.id} <> ${p.id}`,
            sql`lower(${leaveType.code}) = lower(${normalizedNewCode})`,
          ),
        )
        .limit(1);
      if (dupeCode) throw new DuplicateError('Leave Type Code already exists. Please enter a unique code.');
      codeSet = { code: normalizedNewCode };
      codeChanged = true;
    }
    // b3a88b4c — a type that follows Replacement Credit stays the Replacement Leave type (migration 10670's CHECK).
    if (before && (p.followReplacementCredit ?? before.followReplacementCredit)
      && !leaveTypeIs({ role: roleSet.role !== undefined ? roleSet.role : before.role, code: codeSet.code ?? before.code }, 'replacement')) {
      throw new ReplacementLeaveLinkError('not_replacement_leave', `${before.name} follows Replacement Credit, so it must stay the Replacement Leave type. Untick “Follow RL Credit” first.`);
    }
    // ea12f4c1 — No Balance, judged on the type as it will be after this save: when the save turns it into one, and when it
    // already is one and this save changes what kind of leave it is (its code, or the Annual Leave switch).
    if (before && noBalanceAfter && (entitlementTypeChanged || codeChanged || roleSet.role !== undefined)) {
      await assertNoBalanceAllowedTx(tx, {
        id: p.id,
        name,
        role: roleSet.role !== undefined ? roleSet.role : before.role,
        code: codeSet.code ?? before.code,
        followReplacementCredit: p.followReplacementCredit ?? before.followReplacementCredit,
        switching: entitlementTypeChanged,
        confirmedEmployees: p.noBalanceEmployees,
      });
    }
    // 54667f1a (owner decision D1), the other direction of the refusal in `setLeaveTypeRules`: a type whose days are earned over
    // the year cannot become one whose days are not. Judged on what this save makes of it and on the method it will have.
    if (before) {
      const earning: LeaveEarningRow = { ...before, accrualMethod: p.sameSave?.accrualMethod !== undefined ? p.sameSave.accrualMethod : before.accrualMethod };
      const refused = earnsOverYear(earning) ? earningRefusedFor({
        role: roleSet.role !== undefined ? roleSet.role : before.role,
        code: codeSet.code ?? before.code,
        yearCycleOverride: touchYearCycle ? (p.yearCycleOverride ?? null)
          : p.sameSave?.yearCycleOverride !== undefined ? p.sameSave.yearCycleOverride : before.yearCycleOverride,
        entitlementType: p.entitlementType !== undefined ? p.entitlementType : before.entitlementType,
        followReplacementCredit: p.followReplacementCredit ?? p.sameSave?.followReplacementCredit ?? before.followReplacementCredit,
        balanceSourceTypeId: touchBalanceSource ? (p.balanceSourceTypeId ?? null) : before.balanceSourceTypeId,
      }) : null;
      if (refused) throw earningRefusedError(before.name, refused, 'setting');
    }
    // Custom validation messages: read-then-patch-then-write on the SHARED JSONB column. Start from what is
    // already stored, apply the caller's touched keys: a value that is empty or all-whitespace after trim is
    // treated as "not configured" and the key is REMOVED (never stored as an empty string, so it round-trips
    // to the built-in default rather than rendering a blank banner). An explicit null clears all messages.
    let nextCustomMessages: Record<string, string> | null | undefined;
    if (touchCustomMessages) {
      if (p.customMessages === null) {
        nextCustomMessages = null;
      } else {
        const merged: Record<string, string> = { ...(before?.customMessages ?? {}) };
        for (const key of Object.keys(p.customMessages!)) {
          const trimmed = (p.customMessages![key] ?? '').trim();
          if (trimmed.length === 0) delete merged[key];
          else merged[key] = trimmed;
        }
        nextCustomMessages = Object.keys(merged).length === 0 ? null : merged;
      }
    }
    const payrollHits = nextPaid !== undefined && before && nextPaid !== before.paid
      ? await lockPayrollForLeavePaidSettingTx(tx, p.id, nextPaid) : [];
    // Bulk-job conversion (drafts 5033/5036): a web save moving the type TO Anniversary-to-Calendar does not
    // change year_cycle_override here. It admits the background A2C job and names it on the type; the job's
    // release sets the override and makes every staged correction visible in ONE transaction, so readers see the
    // old type with the old figures until then and the new type with the corrected figures after. Any other
    // Leave Year Type save clears a waiting job (it is superseded and releases nothing).
    const deferredA2cJobId =
      touchYearCycle && p.a2cInBackground && ctx.userId &&
      (p.yearCycleOverride ?? null) === A2C_OVERRIDE && (before?.yearCycleOverride ?? null) !== A2C_OVERRIDE
        ? (await enqueueLeaveA2cJobTx(tx, ctx, { leaveTypeId: p.id, asOf: p.asOf ?? todayInKualaLumpur(), trigger: 'year_cycle_override', yearCycleOverride: A2C_OVERRIDE })).id
        : null;
    // 0a9934e0 stage 1 — the maximum may not be below the minimum, whichever this save changed. Both are read
    // as they will be after the save: the posted value when touched, the stored one otherwise.
    if (touchMinDays || touchMaxConsecutive) {
      const minAfter = touchMinDays ? (nextMinDays ?? null)
        : before?.minDaysPerApplication == null ? null : Number(before.minDaysPerApplication);
      const maxAfter = touchMaxConsecutive ? (nextMaxConsecutiveDays ?? null)
        : before?.maxConsecutiveDays == null ? null : Number(before.maxConsecutiveDays);
      if (minAfter != null && maxAfter != null && maxAfter < minAfter) {
        throw new Error('“Maximum consecutive leave” cannot be less than “Minimum days per application”.');
      }
    }
    // 54667f1a — the minimum decides the durations, so they are written with it: the build before this one reads the column,
    // and offers the same choices after a code rollback. A leave type that kept durations its minimum does not stand for
    // (migration 10950 left it) keeps them while its minimum is saved unchanged; another minimum brings it onto the table.
    const keepsDurations = !!before && !leaveDurationRuleOf(before).followsMinimum
      && leaveMinimumOf(before.minDaysPerApplication) === (nextMinDays ?? null);
    const nextDurations = touchMinDays && !keepsDurations ? storedDurationsFor(nextMinDays) : undefined;
    // 54667f1a — the Emergency Leave box, decided under the lock on what is stored: which type it leads to, and whether the
    // box may be saved at all.
    const emergencyOffer = p.offerEmergencyLeave !== undefined && before
      ? await emergencyLeaveOfferTx(tx, before, p.offerEmergencyLeave)
      : undefined;
    // 0a9934e0 stage 1 — the counting rule locks once the type has any application (one indexed EXISTS).
    if (touchCounting && before && p.counting !== before.counting) {
      const [used] = await tx.select({ id: leaveRequest.id }).from(leaveRequest)
        .where(eq(leaveRequest.leaveTypeId, p.id)).limit(1);
      if (used) {
        throw new Error('Leave duration calculation cannot change once this leave type has applications. Create a new leave type for a different rule.');
      }
    }
    const leaveTypeUpdate = tx.update(leaveType);
    type LeaveTypeUpdateValues = Parameters<typeof leaveTypeUpdate.set>[0];
    const leaveTypeUpdateValues: LeaveTypeUpdateValues = { name };
    // Check each patch against the native writer without inferring their exponential spread union.
    const mergeLeaveTypeUpdateValues = (patch: LeaveTypeUpdateValues): void => {
      Object.assign(leaveTypeUpdateValues, patch);
    };
    // Edit Leave Type Code (a7194511): the validated new code (only present when it actually changed for a
    // non-locked type). All downstream relations key on leave_type_id, so nothing detaches.
    mergeLeaveTypeUpdateValues(codeSet);
    mergeLeaveTypeUpdateValues((touchEligibility ? { eligibility: nextEligibility } : {}));
    mergeLeaveTypeUpdateValues(probationSet);
    mergeLeaveTypeUpdateValues((nextDurations !== undefined ? { durations: nextDurations } : {}));
    mergeLeaveTypeUpdateValues((touchHalfShift ? { halfShiftFullDeduction: p.halfShiftFullDeduction } : {}));
    mergeLeaveTypeUpdateValues((touchReplacesAnnual ? { replacesAnnualLeave: p.replacesAnnualLeave } : {}));
    mergeLeaveTypeUpdateValues((approvalWorkflow ? { approvalTemplateId: approvalWorkflow.after?.id ?? null } : {}));
    mergeLeaveTypeUpdateValues(docSet);
    mergeLeaveTypeUpdateValues(leaveReasonChange?.columns ?? {});
    mergeLeaveTypeUpdateValues(requestRuleSet);
    mergeLeaveTypeUpdateValues(minDaysSet);
    if (touchCounting && before && p.counting !== before.counting) mergeLeaveTypeUpdateValues(countingSet);
    mergeLeaveTypeUpdateValues(partialSet);
    mergeLeaveTypeUpdateValues(descriptionSet);
    mergeLeaveTypeUpdateValues(visualSet);
    mergeLeaveTypeUpdateValues(paidSet);
    if (aiMarkRaised) mergeLeaveTypeUpdateValues({ aiSensitive: true });
    mergeLeaveTypeUpdateValues(duplicatePolicySet);
    mergeLeaveTypeUpdateValues(negativeBalanceSet);
    mergeLeaveTypeUpdateValues((touchBalanceSource ? { balanceSourceTypeId: p.balanceSourceTypeId ?? null } : {}));
    mergeLeaveTypeUpdateValues(allowUplSet);
    mergeLeaveTypeUpdateValues((touchCustomMessages ? { customMessages: nextCustomMessages } : {}));
    mergeLeaveTypeUpdateValues(dayTypeInclusionSet);
    mergeLeaveTypeUpdateValues(overrideRulesSet);
    mergeLeaveTypeUpdateValues(emergencyOffer ?? {});
    mergeLeaveTypeUpdateValues(leaveUnitSet);
    mergeLeaveTypeUpdateValues((deferredA2cJobId ? { pendingYearCycleJobId: deferredA2cJobId } : touchYearCycle ? { ...yearCycleSet, pendingYearCycleJobId: null } : {}));
    // r299 (3de1453a): the Annual Leave switch's patch — empty unless the role actually moves.
    mergeLeaveTypeUpdateValues(roleSet);
    mergeLeaveTypeUpdateValues(annualSwitch.earningSet);
    // r301 (83511d3b): the Cancel Approved Leave card — empty unless that card saved.
    mergeLeaveTypeUpdateValues(cancelApprovedSet);
    // b3a88b4c: "Follow RL Credit" — empty unless its card saved.
    mergeLeaveTypeUpdateValues((p.followReplacementCredit !== undefined ? { followReplacementCredit: p.followReplacementCredit } : {}));
    // ea12f4c1: Entitlement Type — empty unless it moves.
    mergeLeaveTypeUpdateValues((entitlementTypeChanged ? { entitlementType: p.entitlementType } : {}));
    await leaveTypeUpdate
      .set(leaveTypeUpdateValues)
      .where(eq(leaveType.id, p.id))
      // Edit Leave Type Code (a7194511): DB backstop — the migration 0031 partial unique index on
      // (tenant_id, lower(code)) WHERE archived_at IS NULL is the last line of defence against a duplicate code
      // slipping past the pre-flight check (e.g. a concurrent rename). Map its 23505 to the same friendly
      // message. The only unique index this write can violate is the code index, so the mapping is unambiguous.
      .catch((e) => {
        if (isUniqueViolation(e)) {
          throw new DuplicateError('Leave Type Code already exists. Please enter a unique code.');
        }
        throw e;
      });
    if (leaveReasonChange) await writeLeaveTypeReasonsTx(tx, ctx, p.id, leaveReasonChange);
    await applyLeavePayrollEffectsTx(tx, payrollHits, 'paid_setting');
    // Anniversary to Calendar (f3a64d90) — the BACKFILL. Unlike updateLeavePolicy, this service never
    // recalculated anything; a Leave Year Type save only rewrote a column, so employees already carrying a
    // figure computed under the OLD model kept it (the reporter's YTD 7.00 / balance −6.00). The moment the
    // override moves TO or FROM 'a2c', re-correct every live employee on this type IN THE SAME TRANSACTION:
    // accrual-class rows so YTD Entitled moves, plus the compensating reversal so Balance/Available agree.
    // Idempotent, so a re-save of the same value writes nothing. A move AWAY from a2c is a no-op inside the
    // helper (the type is no longer a2c) — the ordinary calendar engines own it from the next year-open.
    //
    // Bulk-job conversion (draft 5033): for a signed-in administrator the correction no longer runs inside this
    // transaction (it held the tenant's locks over every live employee of the type). The background A2C job is
    // admitted HERE, in the same transaction, so it exists exactly when this save commits; its batches stage their
    // rows and one short release makes the whole correction visible at once (core/leave-follow-up-worker.ts).
    // A move AWAY from a2c stays a provable no-op. Other callers (no signed-in user, scripts, tests of this
    // service) keep the inline correction.
    if (
      touchYearCycle &&
      (p.yearCycleOverride ?? null) !== (before?.yearCycleOverride ?? null) &&
      ((p.yearCycleOverride ?? null) === A2C_OVERRIDE || (before?.yearCycleOverride ?? null) === A2C_OVERRIDE)
    ) {
      // Inline for every other caller; a move AWAY from a2c is a no-op inside the helper.
      if (!deferredA2cJobId) await reprojectA2cEntitlement(tx, ctx, { leaveTypeId: p.id, asOf: p.asOf ?? todayInKualaLumpur(), trigger: 'year_cycle_override' });
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-type',
      aggregateId: p.id,
      eventType: 'leave-type.updated',
      actor: actorOf(ctx),
      payload: {
        before: {
          name: before?.name ?? null,
          // Edit Leave Type Code (a7194511): record the code diff only when it actually changed.
          ...(codeChanged ? { code: before?.code ?? null } : {}),
          eligibility: before?.eligibility ?? null,
          durations: before?.durations ?? null,
          ...(touchDoc
            ? {
                requiresDocument: before?.requiresDocument ?? null,
                mandatoryAfterDays: before?.mandatoryAfterDays ?? null,
                allowedMimeTypes: before?.allowedMimeTypes ?? null,
                maxDocBytes: before?.maxDocBytes ?? null,
                hrRemarkRequired: before?.hrRemarkRequired ?? null,
              }
            : {}),
          ...(touchPaid ? { paid: before?.paid ?? null } : {}),
          ...(aiMarkRaised ? { aiSensitive: false } : {}),
          ...(touchDuplicatePolicy ? { duplicateApplicationPolicy: before?.duplicateApplicationPolicy ?? null } : {}),
          ...(touchOverrideRules || emergencyOffer ? { overrideRules: before?.overrideRules ?? null } : {}),
          ...(touchNegativeBalance
            ? {
                allowNegativeBalance: before?.allowNegativeBalance ?? null,
                maxNegativeBalance: before?.maxNegativeBalance ?? null,
              }
            : {}),
          ...(touchBalanceSource ? { balanceSourceTypeId: before?.balanceSourceTypeId ?? null } : {}),
          ...(touchAllowUpl ? { allowUnpaidLeave: before?.allowUnpaidLeave ?? null } : {}),
          ...(touchBackdating ? { backdatingLimitDays: before?.backdatingLimitDays ?? null } : {}),
          ...(touchMinAdvance
            ? {
                minAdvanceDays: before?.minAdvanceDays ?? null,
                // 7daac043 — the unit belongs in the same diff as the figure. "7" moving from calendar days
                // to working days changes the rule's meaning entirely while the FIGURE stays at 7; an audit
                // trail showing only the figure would show nothing at all. (Same reasoning as maxDaysPeriod.)
                minAdvanceDayType: before?.minAdvanceDayType ?? null,
              }
            : {}),
          ...(touchApplicationLimits
            ? {
                maxDaysPerLeaveYear: before?.maxDaysPerLeaveYear ?? null,
                maxDaysPeriod: before?.maxDaysPeriod ?? null,
              }
            : {}),
          ...(touchMaxConsecutive
            ? {
                maxConsecutiveDays: before?.maxConsecutiveDays ?? null,
                maxConsecutiveUnit: before?.maxConsecutiveUnit ?? null,
              }
            : {}),
          ...(touchMinDays ? { minDaysPerApplication: before?.minDaysPerApplication ?? null } : {}),
          ...(touchCounting ? { counting: before?.counting ?? null } : {}),
          ...(touchHalfShift ? { halfShiftFullDeduction: before?.halfShiftFullDeduction ?? null } : {}),
          ...(touchReplacesAnnual ? { replacesAnnualLeave: before?.replacesAnnualLeave ?? null } : {}),
          ...(approvalWorkflow ? { approvalWorkflow: approvalWorkflow.before?.name ?? null } : {}),
          // df384f3d: the setting and the ticked reasons by name, whenever the Reason field was saved.
          ...(leaveReasonChange?.before ?? {}),
          ...(touchPartial ? { perDateApproval: before?.perDateApproval ?? null } : {}),
          ...(touchCustomMessages ? { customMessages: before?.customMessages ?? null } : {}),
          ...(touchDayTypeInclusion ? { dayTypeInclusion: before?.dayTypeInclusion ?? null } : {}),
          ...(touchVisual ? { color: before?.color ?? null, icon: before?.icon ?? null } : {}),
          ...(touchLeaveUnit ? { leaveUnit: before?.leaveUnit ?? null } : {}),
          // A deferred move to a2c is recorded by the A2C job's release, with the change itself.
          ...(touchYearCycle && !deferredA2cJobId ? { yearCycleOverride: before?.yearCycleOverride ?? null } : {}),
          // 2e1666ba Part 3 — the Event / Lifetime Quota numbers travel with the cycle.
          ...(touchYearCycle && !deferredA2cJobId ? { eventDaysPerEvent: before?.eventDaysPerEvent ?? null, eventMaxEvents: before?.eventMaxEvents ?? null, eventMaxTotalDays: before?.eventMaxTotalDays ?? null } : {}),
          ...(touchProbation ? { probationEligibility: before?.probationEligibility ?? null } : {}),
          ...(touchDescription ? { description: before?.description ?? null } : {}),
          // r299 (3de1453a): the role the Annual Leave switch saw, recorded whenever the switch was posted.
          ...(touchAnnualLeave ? { role: annualSwitch.roleBefore } : {}),
          // r301 (83511d3b): the whole card, whenever it saved.
          ...(touchCancelApproved
            ? {
                employeeCancelApproved: before?.employeeCancelApproved ?? null,
                cancelNoticeDays: before?.cancelNoticeDays ?? null,
                cancelAutoApprove: before?.cancelAutoApprove ?? null,
                cancelNotify: before?.cancelNotify ?? null,
              }
            : {}),
          ...(p.followReplacementCredit !== undefined ? { followReplacementCredit: before?.followReplacementCredit ?? null } : {}),
          ...(entitlementTypeChanged ? { entitlementType: before?.entitlementType ?? null } : {}),
        },
        after: {
          name,
          // Edit Leave Type Code (a7194511): the persisted new code (only present when it changed).
          ...(codeChanged ? { code: normalizedNewCode } : {}),
          eligibility: touchEligibility ? nextEligibility : (before?.eligibility ?? null),
          durations: nextDurations !== undefined ? nextDurations : (before?.durations ?? null),
          ...(touchDoc
            ? {
                requiresDocument: p.requiresDocument ?? before?.requiresDocument ?? null,
                mandatoryAfterDays: p.mandatoryAfterDays !== undefined ? p.mandatoryAfterDays : (before?.mandatoryAfterDays ?? null),
                allowedMimeTypes: p.allowedMimeTypes !== undefined ? p.allowedMimeTypes : (before?.allowedMimeTypes ?? null),
                maxDocBytes: p.maxDocBytes !== undefined ? p.maxDocBytes : (before?.maxDocBytes ?? null),
                hrRemarkRequired: p.hrRemarkRequired ?? before?.hrRemarkRequired ?? null,
              }
            : {}),
          ...(touchPaid ? { paid: nextPaid ?? before?.paid ?? null } : {}),
          ...(aiMarkRaised ? { aiSensitive: true } : {}),
          ...(touchDuplicatePolicy
            ? { duplicateApplicationPolicy: p.duplicateApplicationPolicy ?? before?.duplicateApplicationPolicy ?? null }
            : {}),
          ...(touchOverrideRules || emergencyOffer ? { overrideRules: { ...overrideRulesSet, ...emergencyOffer }.overrideRules ?? null } : {}),
          ...(touchNegativeBalance
            ? {
                allowNegativeBalance: p.allowNegativeBalance ?? before?.allowNegativeBalance ?? null,
                // bc512dc3 — same reasoning: the floor moving from 2 to 20 is the whole change, and the
                // switch it rides on did not move.
                maxNegativeBalance:
                  p.allowNegativeBalance === true && p.maxNegativeBalance != null ? p.maxNegativeBalance : null,
              }
            : {}),
          ...(touchBalanceSource ? { balanceSourceTypeId: p.balanceSourceTypeId ?? null } : {}),
          ...(touchAllowUpl ? { allowUnpaidLeave: nextAllowUnpaidLeave ?? null } : {}),
          ...(touchBackdating
            ? { backdatingLimitDays: p.backdatingLimitDays !== undefined ? p.backdatingLimitDays : (before?.backdatingLimitDays ?? null) }
            : {}),
          ...(touchMinAdvance
            ? {
                minAdvanceDays: p.minAdvanceDays !== undefined ? p.minAdvanceDays : (before?.minAdvanceDays ?? null),
                // 7daac043 — the resolved next unit, cleared with the requirement exactly as the column is.
                minAdvanceDayType: p.minAdvanceDays == null ? null : (p.minAdvanceDayType ?? null),
              }
            : {}),
          ...(touchApplicationLimits
            ? {
                maxDaysPerLeaveYear:
                  p.maxDaysPerLeaveYear !== undefined ? p.maxDaysPerLeaveYear : (before?.maxDaysPerLeaveYear ?? null),
                // ad9cb5c5 — the period is part of the same decision, so it belongs in the same diff. A
                // limit that moved from per-leave-year to per-employment changed meaning entirely while its
                // FIGURE stayed at 1; an audit trail showing only the figure would show nothing at all.
                maxDaysPeriod: p.maxDaysPerLeaveYear == null ? null : (p.maxDaysPeriod ?? null),
              }
            : {}),
          ...(touchMaxConsecutive
            ? { maxConsecutiveDays: nextMaxConsecutiveDays ?? null, maxConsecutiveUnit: nextMaxConsecutiveUnit ?? null }
            : {}),
          ...(touchMinDays ? { minDaysPerApplication: nextMinDays ?? null } : {}),
          ...(touchCounting ? { counting: p.counting ?? null } : {}),
          ...(touchHalfShift ? { halfShiftFullDeduction: p.halfShiftFullDeduction ?? null } : {}),
          ...(touchReplacesAnnual ? { replacesAnnualLeave: p.replacesAnnualLeave ?? null } : {}),
          ...(approvalWorkflow ? { approvalWorkflow: approvalWorkflow.after?.name ?? null } : {}),
          ...(leaveReasonChange?.after ?? {}),
          ...(touchPartial ? { perDateApproval: p.perDateApproval ?? before?.perDateApproval ?? null } : {}),
          ...(touchCustomMessages ? { customMessages: nextCustomMessages ?? null } : {}),
          ...(touchDayTypeInclusion ? { dayTypeInclusion: nextDayTypeInclusion ?? null } : {}),
          ...(touchVisual ? { color: nextColor ?? null, icon: nextIcon ?? null } : {}),
          ...(touchLeaveUnit ? { leaveUnit: p.leaveUnit ?? before?.leaveUnit ?? null } : {}),
          ...(touchYearCycle && !deferredA2cJobId ? { yearCycleOverride: p.yearCycleOverride ?? null } : {}),
          ...(touchYearCycle && !deferredA2cJobId ? eventQuotaSet : {}),
          ...(touchProbation ? { probationEligibility: p.probationEligibility ?? null } : {}),
          ...(touchDescription ? { description: nextDescription ?? null } : {}),
          ...(touchAnnualLeave ? { role: annualSwitch.roleAfter } : {}),
          ...(touchCancelApproved
            ? {
                employeeCancelApproved: p.employeeCancelApproved ?? before?.employeeCancelApproved ?? null,
                cancelNoticeDays: p.cancelNoticeDays ?? before?.cancelNoticeDays ?? null,
                cancelAutoApprove: p.cancelAutoApprove ?? before?.cancelAutoApprove ?? null,
                cancelNotify: p.cancelNotify ?? before?.cancelNotify ?? null,
              }
            : {}),
          ...(p.followReplacementCredit !== undefined ? { followReplacementCredit: p.followReplacementCredit } : {}),
          ...(entitlementTypeChanged ? { entitlementType: p.entitlementType } : {}),
        },
        // ba72bef2 — the names above are what HR read; the ids stay for exact tracing (Technical details on the Audit Trail).
        ...(approvalWorkflow?.before ? { previousApprovalTemplateId: approvalWorkflow.before.id } : {}),
        ...(approvalWorkflow?.after ? { approvalTemplateId: approvalWorkflow.after.id } : {}),
        ...(reason ? { reason } : {}),
      },
    });
    if (before?.onSchedule && !p.scheduleAskedLater) await stopLeaveTypeScheduleTx(tx, ctx, p.id);
  });
}

/** r303 — the most per-row sentences one rounding-table refusal carries (it travels in a redirect URL). */
const MAX_ROUNDING_REFUSAL_SENTENCES = 10;

/**
 * THE TYPE-LEVEL RULE EDITOR (9816a5ad step 2). The five settings the reporter agreed to consolidate —
 * Earning Method, Carry Forward (+ expiry), Rounding, Maximum Balance, and the Leave Year Type that rides
 * with them — now live on `leave_type` and are READ by the engines via `applyLeaveTypeRules`. This is the
 * only thing that WRITES them.
 *
 * WHY IT HAD TO EXIST BEFORE STEP 3. Migration 0325 backfilled these columns and nothing has ever written
 * them since; `updateLeaveType` above sets name/code/eligibility/probation and none of the rule columns.
 * So without this function the sequence was: add columns → read them → delete the old editors
 * (`fa3f4ccb`), leaving five settings frozen at their backfilled values with no screen anywhere able to
 * change them. That gap is the reason 9816a5ad reached revision 8.
 *
 * TRI-STATE, NOT PATCH-BY-PRESENCE. Every field is `undefined ⇒ leave alone`, `null ⇒ clear`, value ⇒ set.
 * The Earning Method and Carry Forward sub-steps are separate forms editing disjoint halves of the same
 * row; a patch keyed on truthiness would let an earning-only save wipe the carry configuration, which is
 * precisely the trap the old per-policy front doors documented and worked around with hidden re-posts.
 *
 * VALIDATION MIRRORS THE 0325 CHECK CONSTRAINTS rather than trusting them. A constraint violation surfaces
 * as an opaque 23514 to the operator; these throw named, readable errors. The DB checks remain the backstop.
 */
export async function setLeaveTypeRules(
  ctx: SessionContext,
  p: {
    id: string;
    accrualMethod?: string | null;
    /** bc36c768 — the day of the month Monthly Accrual credits on, 1..31. null ⇒ clear (⇒ day 1). Stored
     *  whatever the method is: a type that switches away from monthly and back must not lose its day. */
    accrualDay?: number | null;
    carryForwardEnabled?: boolean | null;
    carryForwardMax?: number | null;
    /** 7cd914b1 — carry a percentage (0-100) of the year-end balance. null ⇒ no percentage rule. */
    carryForwardPercent?: number | null;
    carryForwardExpiryMode?: 'date' | 'months' | null;
    carryForwardExpiryMonths?: number | null;
    carryForwardExpiryMonth?: number | null;
    carryForwardExpiryDay?: number | null;
    carryForwardIncludeEarned?: boolean | null;
    /** 8fec719e — 'custom' (evaluate `roundingBands`) or null (No Rounding). The three fixed methods are
     *  no longer WRITABLE; `applyRounding` still reads them. */
    roundingMethod?: 'custom' | null;
    /** Feedback 9f5164d8 — the custom decimal threshold for 'nearest_half'. null ⇒ the standard rule. */
    roundingThreshold?: number | null;
    /** 8fec719e — the custom rounding table. null ⇒ no table. An EMPTY array is normalised to null so an
     *  emptied editor cannot leave a `[]` behind that reads as "this type carries rules" (hasAnyLeaveTypeRule
     *  tests for null, not for emptiness). */
    roundingBands?: RoundingBand[] | null;
    /**
     * 845903a3 (r313) — THE SECOND ROUNDING RULE, applied to the DISPLAYED Entitlement figure after
     * proration. Same three shapes, same validation, same normalisation as the trio above, because
     * applyRounding takes its configuration as arguments and cannot tell the two apart.
     *
     * a76bbe93 (migration 9640) — it is now the ONE rounding rule an administrator edits. Besides the
     * displayed Entitlement it rounds the days credited for leave given up front (hire grant, year-open,
     * projection kernel), so it rides `leaveTypeRuleColumns`. It still never touches an earned (accrual)
     * type's Earned to Date, which keeps the trio above; that trio is no longer edited by any screen, and
     * a save that does not post `roundingMethodRendered` leaves it exactly as stored.
     */
    entitlementRoundingMethod?: 'custom' | null;
    entitlementRoundingThreshold?: number | null;
    entitlementRoundingBands?: RoundingBand[] | null;
    maxBalanceDays?: number | null;
    /** 54667f1a — HR chose the method on the Earning Method card. It matters only when the method is the one already stored
     *  and not in use: without it, a page that posts back what it was given changes nothing. */
    startEarning?: boolean;
    /** 54667f1a (owner decision D2) — the earned method HR confirmed the warning for, on Medical, Hospitalization, Maternity
     *  and Paternity Leave. Another method than the one being saved is no confirmation. */
    confirmedEarningMethod?: string | null;
    /** 10581fd1 — as in `updateLeaveType`: the Save this card is one of asks about the schedule itself, once. */
    scheduleAskedLater?: boolean;
    /**
     * r299 (3de1453a) — the "Annual Leave" switch, posted by the Earning Method form it sits on. Same
     * tri-state and the same refusals as `updateLeaveType`'s field of that name (`resolveAnnualLeaveSwitch`
     * is shared). It is here so that switching it on and choosing Monthly Accrual is ONE save, applied in
     * ONE transaction: the earned-method refusal below is judged against the role this save WRITES.
     */
    isAnnualLeave?: boolean;
  },
  /** 3ac01b97 — as `updateLeaveType`: the tab's one Save hands its transaction in. */
  existingTx?: Tx,
) {
  const intIn = (v: number | null | undefined, lo: number, hi: number, label: string) => {
    if (v === null || v === undefined) return v;
    if (!Number.isInteger(v) || v < lo || v > hi) throw new LeaveTypeRuleError(`${label} must be a whole number between ${lo} and ${hi}.`);
    return v;
  };
  // 7cd914b1 — a percentage, in its own validator rather than decIn's 0..9999.99 range. A carry-forward
  // percentage above 100 would hand back more than the employee held, so the ceiling is the point.
  const pctIn = (v: number | null | undefined) => {
    if (v === null || v === undefined) return v;
    if (!Number.isFinite(v) || v < 0 || v > 100) {
      throw new LeaveTypeRuleError('Carry-forward percentage must be between 0 and 100.');
    }
    return Math.round(v * 100) / 100;
  };
  const decIn = (v: number | null | undefined, label: string) => {
    if (v === null || v === undefined) return v;
    if (!Number.isFinite(v) || v < 0 || v > 9999.99) throw new LeaveTypeRuleError(`${label} must be between 0 and 9999.99.`);
    return Math.round(v * 100) / 100;
  };
  // 8fec719e — the WRITABLE set is now the USER set, not the engine set. 'up' / 'down' / 'nearest_half'
  // are still evaluated by applyRounding (a value the migration did not reach must keep producing the
  // figure it always produced), but nothing may store them again: a retired choice that a hand-crafted
  // POST could still save is not retired. 'none' arrives here as null (the action maps it), so the only
  // value this accepts is 'custom'.
  if (p.roundingMethod !== undefined && p.roundingMethod !== null && !isUserRoundingMethod(p.roundingMethod)) {
    throw new LeaveTypeRuleError('Rounding must be either No Rounding or Custom Rounding.');
  }
  // 845903a3 (r313) — the same refusal for the Entitlement rule. A retired method that a hand-crafted POST
  // could still save is not retired, and that argument does not weaken because the column is newer.
  if (
    p.entitlementRoundingMethod !== undefined &&
    p.entitlementRoundingMethod !== null &&
    !isUserRoundingMethod(p.entitlementRoundingMethod)
  ) {
    throw new LeaveTypeRuleError('Entitlement rounding must be either No Rounding or Custom Rounding.');
  }
  if (p.entitlementRoundingBands !== undefined && p.entitlementRoundingBands !== null && p.entitlementRoundingBands.length > 0) {
    // The AUTHORITATIVE check, same function and same sentences as the accrual table's — the editor's live
    // warnings are a courtesy, this is what decides whether a table is storable.
    const problems = roundingBandErrors(p.entitlementRoundingBands);
    if (problems.length > 0) {
      throw new LeaveTypeRuleError(
        `Entitlement rounding table: ${problems.length} row problem(s). Check that From and To are between 0.00 and 1.00, use at most two decimals, and that no two ranges overlap.`,
      );
    }
  }
  // 8fec719e — the AUTHORITATIVE band check. The editor renders the same problems live from the same
  // function, but the editor is a courtesy: this is what decides whether a table is storable. Gaps are
  // deliberately NOT refused (see checkRoundingBands) — a part-built table must be savable, and an
  // uncovered decimal simply keeps its calculated value.
  if (p.roundingBands !== undefined && p.roundingBands !== null && p.roundingBands.length > 0) {
    const problems = roundingBandErrors(p.roundingBands);
    if (problems.length > 0) {
      // r303 (05db6aa7) — ONE SENTENCE PER PROBLEM, in the same words as the editor's own messages
      // (subStep.roundingBandBlank / Decimals / Range / Order / Overlap / Duplicate). Thrown by the service
      // and surfaced VERBATIM to the operator (the panel's submit is never disabled on a bad table), so it
      // must describe the table as the screen now labels it: From and To both typed, both INCLUDED.
      const bands = p.roundingBands;
      const range = (i: number) => `${bands[i]!.from.toFixed(2)} to ${bands[i]!.to.toFixed(2)}`;
      const say = (x: Exclude<RoundingBandProblem, { kind: 'gap' }>): string => {
        switch (x.kind) {
          case 'shape':
          case 'blank':
            return 'fill in From, To and Round To';
          case 'decimals':
            return 'use at most two decimal places';
          case 'range':
            return 'keep From, To and Round To between 0.00 and 1.00';
          case 'order':
            return 'From cannot be above To';
          case 'duplicate':
            return `${range(x.index)} is entered twice (row ${x.with + 1})`;
          case 'overlap':
            return `${range(x.index)} overlaps ${range(x.with)} (row ${x.with + 1}); two ranges cannot cover the same figure, and a range includes both its From and its To`;
        }
      };
      const sentences = problems.map((x) => (x.kind === 'gap' ? '' : `Row ${x.index + 1}: ${say(x)}.`)).filter(Boolean);
      // r303 hand-fix (verification defect 6) — the refusal travels in a redirect URL (?error=), and a table of
      // many clashing rows produced one sentence per PAIR (38k characters for 20 overlapping rows), past Node's
      // 16 KB header limit: an error page instead of the message. The first ten, then how many more.
      const shown = sentences.slice(0, MAX_ROUNDING_REFUSAL_SENTENCES);
      const more = sentences.length - shown.length;
      throw new LeaveTypeRuleError(
        `The rounding table was not saved. ${shown.join(' ')}${more > 0 ? ` And ${more} more problem${more === 1 ? '' : 's'} in the table.` : ''}`,
      );
    }
  }
  // Feedback 9f5164d8 — the reporter's four validation rules, all of which reduce to a bound on ONE number.
  // "Values between 0.000 and 1.000", "ranges must cover the whole interval", "must not overlap", "must not
  // have gaps" and "From must be less than To" are all satisfied by construction once the configuration is a
  // single boundary in (0, 1]: the down range is [0, t) and the up range is [t, 1]. A threshold of exactly 0
  // would make the down range empty (every value rounds up, which is what 'up' is for) and is refused;
  // exactly 1 is legal and means "only a whole 1.000 rounds up", the reporter's own upper bound.
  if (p.roundingThreshold !== undefined && p.roundingThreshold !== null) {
    const t = p.roundingThreshold;
    if (!Number.isFinite(t) || t <= 0 || t > 1) {
      throw new LeaveTypeRuleError('Rounding threshold must be greater than 0.000 and no more than 1.000.');
    }
    // Three decimal places, compared with a tolerance rather than an equality: 0.123 * 1000 is
    // 122.99999999999999 in binary floating point, so a strict `Math.round(x) !== x` would reject a value
    // the reporter's own table uses.
    if (Math.abs(t * 1000 - Math.round(t * 1000)) > 1e-6) {
      throw new LeaveTypeRuleError('Rounding threshold supports at most three decimal places.');
    }
  }
  if (p.carryForwardExpiryMode !== undefined && p.carryForwardExpiryMode !== null && !['date', 'months'].includes(p.carryForwardExpiryMode)) {
    throw new LeaveTypeRuleError('Carry-forward expiry mode must be a date or a number of months.');
  }
  // Leap-correct, matching isValidMonthDay in core/leave-compute.ts and 0325's own SQL: February is taken
  // from a leap year so a savable 29-Feb is not rejected here and then accepted by the engine.
  const month = intIn(p.carryForwardExpiryMonth, 1, 12, 'Carry-forward expiry month');
  const day = intIn(p.carryForwardExpiryDay, 1, 31, 'Carry-forward expiry day');
  if (month != null && day != null) {
    const last = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
    if (day > last) throw new LeaveTypeRuleError(`Carry-forward expiry day is not a real date in that month.`);
  }
  const set: Record<string, unknown> = {};
  const put = (k: string, v: unknown) => {
    if (v !== undefined) set[k] = v;
  };
  put('accrualMethod', p.accrualMethod);
  // bc36c768 — validated here rather than only by the 0375 CHECK, so an out-of-range day surfaces as a
  // readable message instead of an opaque 23514. The DB constraint remains the backstop.
  put('accrualDay', intIn(p.accrualDay, 1, 31, 'Accrual day of month'));
  put('carryForwardEnabled', p.carryForwardEnabled);
  put('carryForwardMax', decIn(p.carryForwardMax, 'Carry-forward maximum'));
  put('carryForwardPercent', pctIn(p.carryForwardPercent));
  put('carryForwardExpiryMode', p.carryForwardExpiryMode);
  put('carryForwardExpiryMonths', intIn(p.carryForwardExpiryMonths, 1, 12, 'Carry-forward expiry months'));
  put('carryForwardExpiryMonth', month);
  put('carryForwardExpiryDay', day);
  put('carryForwardIncludeEarned', p.carryForwardIncludeEarned);
  put('roundingMethod', p.roundingMethod);
  put(
    'roundingThreshold',
    p.roundingThreshold == null ? p.roundingThreshold : Math.round(p.roundingThreshold * 1000) / 1000,
  );
  // 845903a3 (r313) — the Entitlement trio, normalised identically. Written through the SAME `put` and
  // the SAME empty-table-is-null rule below, so the two rounding rules cannot drift in how they store.
  put('entitlementRoundingMethod', p.entitlementRoundingMethod);
  put(
    'entitlementRoundingThreshold',
    p.entitlementRoundingThreshold == null
      ? p.entitlementRoundingThreshold
      : Math.round(p.entitlementRoundingThreshold * 1000) / 1000,
  );
  // 8fec719e — an empty table is stored as NULL, never as `[]`. `hasAnyLeaveTypeRule` asks whether the
  // column is null, so a `[]` would keep the type "ruled" on the strength of a table with nothing in it.
  put(
    'roundingBands',
    p.roundingBands == null || p.roundingBands.length === 0
      ? p.roundingBands === undefined
        ? undefined
        : null
      : // r303 (05db6aa7) — stored EXACTLY AS TYPED, at two decimals. The check above has already refused
        // anything with a third decimal, so this only strips binary-float noise; it can never round a
        // figure somebody typed into a different one.
        p.roundingBands.map((b) => ({
          from: Math.round(b.from * 100) / 100,
          to: Math.round(b.to * 100) / 100,
          result: Math.round(b.result * 100) / 100,
        })),
  );
  // 845903a3 (r313) — the Entitlement table, stored by the identical rule: empty is NULL, never `[]`,
  // and rows are kept exactly as typed at two decimals.
  put(
    'entitlementRoundingBands',
    p.entitlementRoundingBands == null || p.entitlementRoundingBands.length === 0
      ? p.entitlementRoundingBands === undefined
        ? undefined
        : null
      : p.entitlementRoundingBands.map((b) => ({
          from: Math.round(b.from * 100) / 100,
          to: Math.round(b.to * 100) / 100,
          result: Math.round(b.result * 100) / 100,
        })),
  );
  put('maxBalanceDays', decIn(p.maxBalanceDays, 'Maximum balance days'));
  // bc36c768 — CLEARING THE NOT-CONFIGURED MARKER, and the trigger is a NON-NULL accrualMethod, nothing
  // else. Saving carry-forward, or saving the earning form while still on the "Not configured" placeholder
  // (which posts an empty method ⇒ null), leaves the type unconfigured — which is correct: neither of
  // those told us how this type earns, and until something does, granting is exactly the risk the marker
  // exists to hold off.
  const clearsUnconfigured = p.accrualMethod !== undefined && p.accrualMethod !== null;
  if (clearsUnconfigured) set.accrualUnconfigured = null;
  if (Object.keys(set).length === 0 && p.isAnnualLeave === undefined) return { unconfiguredCleared: false };

  return inTenantTransaction(ctx, existingTx, async (tx) => {
    // Configuration ownership precedes source reads, annual-role/Payroll locks and all mutations.
    // Participating leave commands hold the shared side; the save waits its turn, bounded (0daeb440).
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    // r299 (3de1453a) — WHAT THIS TYPE IS, read apart from the rule row below so the rules event keeps
    // exactly the shape it always had. `role` + `code` are what `isEarnedAccrualType` reads.
    const [identity] = await tx
      .select({ id: leaveType.id, name: leaveType.name, createdAt: leaveType.createdAt, accrualMethod: leaveType.accrualMethod, ...leaveEarningColumns, onSchedule: onScheduleSql(p.id) })
      .from(leaveType)
      .where(eq(leaveType.id, p.id))
      .limit(1);
    if (!identity) throw new LeaveTypeRuleError('Leave type not found.');
    const [before] = await tx
      .select({
        accrualMethod: leaveType.accrualMethod,
        // bc36c768 — both new columns ride the before/after payload. The marker especially: "this save is
        // what took the type out of NOT CONFIGURED" is the single most useful fact in the audit trail
        // during the reset window, and it is only legible if the transition is recorded.
        accrualDay: leaveType.accrualDay,
        accrualUnconfigured: leaveType.accrualUnconfigured,
        carryForwardEnabled: leaveType.carryForwardEnabled,
        carryForwardMax: leaveType.carryForwardMax,
        carryForwardPercent: leaveType.carryForwardPercent,
        carryForwardExpiryMode: leaveType.carryForwardExpiryMode,
        carryForwardExpiryMonths: leaveType.carryForwardExpiryMonths,
        carryForwardExpiryMonth: leaveType.carryForwardExpiryMonth,
        carryForwardExpiryDay: leaveType.carryForwardExpiryDay,
        carryForwardIncludeEarned: leaveType.carryForwardIncludeEarned,
        roundingMethod: leaveType.roundingMethod,
        roundingThreshold: leaveType.roundingThreshold,
        roundingBands: leaveType.roundingBands,
        // a76bbe93 — the Entitlement rounding trio now rounds the days credited for leave given up front, so
        // its change is a rule change like any other and the audit trail records both sides of it.
        entitlementRoundingMethod: leaveType.entitlementRoundingMethod,
        entitlementRoundingThreshold: leaveType.entitlementRoundingThreshold,
        entitlementRoundingBands: leaveType.entitlementRoundingBands,
        maxBalanceDays: leaveType.maxBalanceDays,
      })
      .from(leaveType)
      .where(eq(leaveType.id, p.id))
      .limit(1);
    if (!before) throw new LeaveTypeRuleError('Leave type not found.');

    // Order matters and is the reason both fields arrive in one call (r299): the Annual Leave switch is resolved
    // FIRST, against the method this save will leave behind, and the method is then judged against the role that
    // switch WRITES.
    const methodAfter = 'accrualMethod' in set ? (set.accrualMethod as string | null) : before.accrualMethod;
    const annualSwitch = await resolveAnnualLeaveSwitch(
      tx,
      ctx.tenantId,
      identity,
      p.isAnnualLeave,
      methodAfter,
    );
    // ea12f4c1 — this form is on Leave Policy, which a No Balance type does not have, but a page opened before it became one
    // still posts it. Annual Leave gives days (owner decision D5), so the switch is refused as `updateLeaveType` refuses it.
    if (leaveTypeHasNoBalance(identity) && annualSwitch.roleSet.role === 'annual') {
      throw new LeaveTypeNoBalanceError('statutory', `${identity.name} is No Balance, so it cannot be your Annual Leave. Change its Entitlement Type to Balance-Based first.`);
    }
    // 54667f1a — MAY THIS TYPE EARN OVER THE YEAR, JUDGED WHERE THE METHOD IS WRITTEN (lib/leave-earning.ts). It replaces
    // r299's "only Annual Leave": every leave type may, except those whose days are not earned over a year (owner decision
    // D1), and four kinds of leave once HR has confirmed the warning (D2).
    //
    // ⚠️ AN UNCHANGED STORED METHOD IS NEVER REFUSED, NEVER REWRITTEN AND NEVER STARTED. A type that already stores an
    // earned method re-posts it on every save of its rounding half. Refusing it would make the rest of the form
    // unsaveable; starting one that is not in use would give days nobody chose to give. Only a CHOICE of an earned
    // method is judged: another method than the stored one, one chosen where none was set, or `startEarning`.
    const afterSwitch = { ...identity, role: annualSwitch.roleAfter };
    const configured = before.accrualUnconfigured == null;
    const chosen = p.accrualMethod !== undefined && isEarnedMethod(p.accrualMethod)
      && (p.accrualMethod !== before.accrualMethod || !configured || (p.startEarning === true && earningNotInUse(identity)));
    const confirming = chosen && earningNeedsConfirming(afterSwitch);
    if (chosen) {
      const refused = earningRefusedFor(afterSwitch);
      if (refused) throw earningRefusedError(identity.name, refused, 'method');
      if (confirming && p.confirmedEarningMethod !== p.accrualMethod) throw earningNotConfirmedError(identity.name);
    }
    // When the type moves between days given up front and days earned over the year, the moment is kept: the days given before
    // it count towards the new method (`daysGivenBeforeEarning`), and a run may use an earned method on a type that is not the
    // Annual Leave only with it.
    const earnedBefore = configured && earnsOverYear(identity);
    const earnsAfter = (configured || clearsUnconfigured) && (chosen || earnsOverYear({ ...afterSwitch, ...annualSwitch.earningSet, accrualMethod: methodAfter }));
    const earningSet = { ...annualSwitch.earningSet, ...(earnedBefore !== earnsAfter ? { earningChangedAt: sql`now()` } : {}) };
    if (annualSwitch.roleAfter !== annualSwitch.roleBefore) {
      await tx.update(leaveType).set({ ...annualSwitch.roleSet, ...annualSwitch.earningSet }).where(eq(leaveType.id, p.id));
      // The role is the leave type's IDENTITY, not one of its rules, so its change is recorded on the same
      // event `updateLeaveType` records it on — every role change lands in `leave-type.updated`, whichever
      // form made it.
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'leave-type',
        aggregateId: p.id,
        eventType: 'leave-type.updated',
        actor: actorOf(ctx),
        payload: {
          before: { name: identity.name, role: annualSwitch.roleBefore },
          after: { name: identity.name, role: annualSwitch.roleAfter },
        },
      });
    }
    if (Object.keys(set).length === 0) return { unconfiguredCleared: false };

    // 8fec719e — THE UNRULED FALL-THROUGH GUARD. hasAnyLeaveTypeRule is a null test across the rule
    // columns, and applyLeaveTypeRules returns the LEGACY GRADE POLICY VERBATIM when it says false. So on
    // a type whose only remaining rule is its rounding, clearing rounding to NULL does not just switch
    // rounding off — it flips the type to "unruled" and silently restores its entire legacy JSONB rule
    // set: a different earning method, a different carry cap, a different balance, all under the heading
    // of a rounding change.
    //
    // The fix is to store the explicit string 'none' instead of NULL. It is a value, so the type stays
    // ruled; `isEngineRoundingMethod('none')` is false, so applyLeaveTypeRules resolves it to undefined
    // and nothing is rounded. Identical behaviour, without the fall-through. This guard belongs HERE and
    // not only in migration 0358, because the migration fixes the rows that exist on deploy day and this
    // fixes every save afterwards — the trap re-arms itself the moment someone saves No Rounding on a
    // type that has since lost its other rules.
    const merged = { ...before, ...set } as Record<string, unknown>;
    const clearsToUnruled =
      set.roundingMethod === null &&
      !hasAnyLeaveTypeRule({ ...merged, roundingMethod: null } as Parameters<typeof hasAnyLeaveTypeRule>[0]);
    if (clearsToUnruled) set.roundingMethod = 'none';

    // `earningSet` is not part of `set`: the event below keeps the shape it always had.
    await tx.update(leaveType).set({ ...set, ...earningSet }).where(eq(leaveType.id, p.id));

    // The rules decide what every employee accrues, carries and forfeits, so the change is recorded with
    // both sides. `after` is the merge, not the posted patch — a reader must see the resulting state.
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-type',
      aggregateId: p.id,
      eventType: 'leave-type.rules.updated',
      actor: actorOf(ctx),
      // 54667f1a (D2) — that HR confirmed the warning is recorded with the save it allowed.
      payload: { before, after: { ...before, ...set }, ...(confirming ? { earningWarningConfirmed: true } : {}) },
    });
    if (identity.onSchedule && !p.scheduleAskedLater) await stopLeaveTypeScheduleTx(tx, ctx, p.id);
    // bc36c768 — reported to the CALLER, not acted on here. The catch-up cohort reproject must run AFTER
    // this transaction commits (each per-employee recalc opens its own transaction and must read the
    // COMMITTED rules), so this returns the fact and the action fires the reproject. Doing it inline would
    // have every employee reproject against the pre-save configuration.
    return { unconfiguredCleared: clearsUnconfigured && before.accrualUnconfigured != null };
  });
}

export function archiveLeaveType(ctx: SessionContext, p: { id: string; archived: boolean }) {
  return withTenant(ctx, async (tx) => {
    // Configuration ownership precedes source reads, annual-role/Payroll locks and all mutations.
    // Participating leave commands hold the shared side; the save waits its turn, bounded (0daeb440).
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    // r299 (3de1453a) — RESTORING MUST NOT MAKE A SECOND ACTIVE ANNUAL LEAVE. The switch refuses to create
    // one; unarchiving is the other door to the same state (production holds an ARCHIVED "Annual Leave" that
    // migration 0387 classified by name, beside the active "*Annual Leave" the reporter will switch on). Two
    // active Annual Leave types would both be swept by Earned Accrual. Only an unarchive is checked: archiving
    // can only reduce the count.
    if (!p.archived) {
      const [row] = await tx
        .select({
          name: leaveType.name,
          code: leaveType.code,
          role: leaveType.role,
          archivedAt: leaveType.archivedAt,
          accrualMethod: leaveType.accrualMethod,
          // 54667f1a — whether a stored earned method is in use.
          earningChangedAt: leaveType.earningChangedAt,
          balanceSourceTypeId: leaveType.balanceSourceTypeId,
          yearCycleOverride: leaveType.yearCycleOverride,
          eventDaysPerEvent: leaveType.eventDaysPerEvent,
          accrualUnconfigured: leaveType.accrualUnconfigured,
          roundingMethod: leaveType.roundingMethod,
          roundingBands: leaveType.roundingBands,
          entitlementRoundingMethod: leaveType.entitlementRoundingMethod,
          entitlementRoundingBands: leaveType.entitlementRoundingBands,
          allowNegativeBalance: leaveType.allowNegativeBalance,
          maxNegativeBalance: leaveType.maxNegativeBalance,
          // 0a9934e0 — the Minimum days per application and the maximums it is checked against (same row).
          minDaysPerApplication: leaveType.minDaysPerApplication,
          maxConsecutiveDays: leaveType.maxConsecutiveDays,
          maxDaysPerLeaveYear: leaveType.maxDaysPerLeaveYear,
          durations: leaveType.durations,
          followReplacementCredit: leaveType.followReplacementCredit,
          // ea12f4c1 — the balance checks do not apply to a No Balance type.
          entitlementType: leaveType.entitlementType,
        })
        .from(leaveType)
        .where(eq(leaveType.id, p.id))
        .limit(1);
      // 9fc1a7ab — making an inactive leave type active is refused while its policy has a
      // blocking finding (core/leave-policy-review.ts — only rules the engine cannot act on as written). A new leave
      // type starts inactive, so it stays inactive until they are fixed. Warnings never refuse.
      if (row && row.archivedAt != null) {
        const blocking = leavePolicyBlockingFindings({
          ...row,
          eventDaysPerEvent: row.eventDaysPerEvent == null ? null : Number(row.eventDaysPerEvent),
          maxNegativeBalance: row.maxNegativeBalance == null ? null : Number(row.maxNegativeBalance),
          minDaysPerApplication: row.minDaysPerApplication == null ? null : Number(row.minDaysPerApplication),
          maxConsecutiveDays: row.maxConsecutiveDays == null ? null : Number(row.maxConsecutiveDays),
          maxDaysPerLeaveYear: row.maxDaysPerLeaveYear == null ? null : Number(row.maxDaysPerLeaveYear),
          durations: row.durations ?? null,
          followsReplacementCredit: followsReplacementCredit(row, ctx),
        });
        if (blocking.length > 0) throw new LeavePolicyActivationError(blocking);
      }
      if (row && row.archivedAt != null && isEarnedAccrualType(row)) {
        const others = await otherActiveAnnualLeaveNames(tx, ctx.tenantId, p.id);
        if (others.length > 0) {
          throw new LeaveTypeRuleError(
            `${row.name} is Annual Leave, and ${others.join(', ')} is already your active Annual Leave. Only one active leave type can be your Annual Leave, so ${row.name} cannot be restored while ${others.join(', ')} is active.`,
          );
        }
      }
    }
    // a32e894e revision 4 — the type Replacement Credit adds to stays active while any company has it switched on: the next
    // approved credit would otherwise find no type and create a second one (core/toil.ts ensureReplacementLeaveType).
    if (p.archived && (await leaveTypeReceivesReplacementCreditTx(tx, ctx.tenantId, p.id))) {
      const [row] = await tx.select({ name: leaveType.name }).from(leaveType).where(eq(leaveType.id, p.id)).limit(1);
      throw new LeaveTypeReplacementInUseError(row?.name ?? '');
    }
    const changed = await tx.update(leaveType).set({ archivedAt: p.archived ? sql`now()` : null }).where(eq(leaveType.id, p.id)).returning({ id: leaveType.id, onSchedule: onScheduleSql(p.id) }).catch((e) => {
      if (isUniqueViolation(e)) throw new DuplicateError('An active leave type with this code already exists — it cannot be unarchived.');
      throw e;
    });
    // Deleted meanwhile, or never this organisation's: nothing changed, so nothing is recorded as changed.
    if (changed.length === 0) throw new LeaveTypeGoneError();
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'leave-type', aggregateId: p.id, eventType: p.archived ? 'leave-type.archived' : 'leave-type.unarchived', actor: actorOf(ctx), payload: {} });
    if (p.archived && changed[0]!.onSchedule) await stopLeaveTypeScheduleTx(tx, ctx, p.id);
  });
}
/**
 * 9fc1a7ab (Stage 1) — "DUPLICATE AS NEW LEAVE TYPE": a new leave type that starts from an existing one's settings and
 * entitlement tables.
 *
 * WHAT IS COPIED: every setting on the leave type row (its rules, eligibility, application controls, the approval workflow it
 * chose (ba72bef2), display and payroll settings), the reasons ticked for it (df384f3d), and its entitlement tables as they stand now (each table's running version, with its tiers and
 * start date, as a new table of the new type; the default table points at its copy). WHAT IS NEVER COPIED: balances,
 * ledger rows, applications, generation runs or any other history; the row's identity (code, name, translated names);
 * its statutory role (only one Annual Leave may exist, and the role is what the engine's statutory rules key on); the
 * assignments that name the source under Settings > Approval Workflow; and the "who gets which table" assignments, which
 * the new type sets on Employee Assignment.
 *
 * The new type starts INACTIVE (not offered to employees, not processed) until an administrator makes it active — the
 * same state "+ Add New Leave" can create. One transaction: the type, its tables and both
 * audit events land together or not at all.
 *
 * THE COPY NEVER HOLDS A CONFIGURATION THE EXISTING WRITERS REFUSE:
 *  · 54667f1a: the copy keeps an earning method that is in use on the source, Annual Leave included. One that is not in use
 *    (lib/leave-earning.ts), or that the copy's own code would refuse or ask HR to confirm, is not copied: the copy's
 *    earning method is left "not configured" (accrual_method NULL with the bc36c768 marker, which grants and earns
 *    nothing), and Leave Policy asks for it, as the step bar says (Not completed).
 *  · A balance deduction source is re-checked as `setLeaveTypeRules` checks it: it must still exist, not be archived,
 *    not be an Event / Lifetime Quota type and not itself deduct from another. The copy then deducts from the SAME
 *    shared balance as the source; the Duplicate confirmation says so.
 *  · Each copied entitlement table passes `validateServiceBands` (`copyEntitlementTablesTx`).
 */
export async function duplicateLeaveType(
  ctx: SessionContext,
  p: { sourceId: string; code: string; name: string },
): Promise<{ id: string; tablesCopied: number; earnedMethodNotCopied: boolean }> {
  const code = cleanName(p.code, 'Leave-type code').toUpperCase().replace(/ /g, '_');
  if (!/^[A-Z][A-Z0-9_]{1,31}$/.test(code)) {
    throw new Error('Leave-type code must be letters, digits or underscores (e.g. ANNUAL)');
  }
  const name = cleanName(p.name, 'Leave-type name');
  return withTenant(ctx, async (tx) => {
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    // The columns copied are every column of the row EXCEPT the ones named here: identity (id, tenant, code, name,
    // translated names), the statutory role, the status, the creation time, a pending cycle job of the source, and
    // the default table (re-pointed at its copy below). A column added to leave_type later is copied by default,
    // which is what "duplicate the settings" means for a new setting.
    const {
      id: _id,
      tenantId: _tenantId,
      code: _code,
      name: _name,
      i18n: _i18n,
      role: _role,
      archivedAt: _archivedAt,
      createdAt: _createdAt,
      pendingYearCycleJobId: _pendingJob,
      defaultEntitlementTemplateLineageId: _defaultLineage,
      // a32e894e Stage 2 — the carry forward switch is a confirmation HR gives one leave type after seeing its
      // comparison, not a setting: the copy starts on its own carry forward and is confirmed on its own.
      carryByTableFromYear: _carryFromYear,
      carryByTableConfirmedAt: _carryConfirmedAt,
      carryByTableConfirmedBy: _carryConfirmedBy,
      // b3a88b4c — "Follow RL Credit" belongs to the account's one Replacement Leave type, which a copy never is.
      followReplacementCredit: _followReplacementCredit,
      // d5444f97 — the pay items for a resignation belong to the Annual Leave, which a copy never is. The one for a negative
      // balance is a setting like Allow Negative Balance beside it, and is copied with it.
      encashmentPayItemId: _encashmentPayItem,
      overtakenPayItemId: _overtakenPayItem,
      ...settingColumns
    } = getTableColumns(leaveType);
    const [source] = await tx
      .select({
        sourceId: leaveType.id,
        sourceDefault: leaveType.defaultEntitlementTemplateLineageId,
        sourceRole: leaveType.role,
        sourceCode: leaveType.code,
        sourceFollows: leaveType.followReplacementCredit,
        ...settingColumns,
      })
      .from(leaveType)
      .where(eq(leaveType.id, p.sourceId))
      .limit(1);
    if (!source) throw new Error('That leave type no longer exists.');
    const [dupe] = await tx
      .select({ id: leaveType.id })
      .from(leaveType)
      .where(and(isNull(leaveType.archivedAt), sql`lower(${leaveType.name}) = lower(${name})`))
      .limit(1);
    if (dupe) throw new DuplicateError(`A leave type named “${name}” already exists.`);
    const [sameCode] = await tx
      .select({ id: leaveType.id })
      .from(leaveType)
      .where(sql`upper(${leaveType.code}) = ${code}`)
      .limit(1);
    if (sameCode) throw new DuplicateError(`A leave type with code “${code}” already exists.`);
    const { sourceId, sourceDefault, sourceRole, sourceCode, sourceFollows, ...settings } = source;
    if (settings.balanceSourceTypeId != null) {
      const [src] = await tx
        .select({ name: leaveType.name, source: leaveType.balanceSourceTypeId, archivedAt: leaveType.archivedAt, yearCycleOverride: leaveType.yearCycleOverride })
        .from(leaveType)
        .where(eq(leaveType.id, settings.balanceSourceTypeId))
        .limit(1);
      // 54667f1a — Balance Deduction Source is on no screen, so no message sends HR to it: what HR can do is named instead.
      if (!src) throw new Error('The leave type this one takes its balance from no longer exists, so it cannot be duplicated. Add a new leave type instead.');
      if (src.yearCycleOverride === EVENT_CYCLE_OVERRIDE) {
        throw new Error(`This leave type takes its balance from ${src.name}, which is given per event (Event / Lifetime Quota) and has none, so it cannot be duplicated. Add a new leave type instead.`);
      }
      if (src.archivedAt) {
        throw new Error(`This leave type takes its balance from ${src.name}, which is inactive, so it cannot be duplicated. Make ${src.name} active first, or add a new leave type instead.`);
      }
      if (src.source != null) {
        throw new Error(`This leave type takes its balance from ${src.name}, which takes its own from another leave type, so it cannot be duplicated. Add a new leave type instead.`);
      }
    }
    // ea12f4c1 — a code that makes the copy one of the leave types that must give days makes it Balance-Based.
    // d5444f97 — with Allow Unpaid Leave as the source has it. The older kind of unpaid type, with a balance, is copied as it is.
    const wasNoBalance = leaveTypeHasNoBalance(settings);
    const mustGiveDays = noBalanceRefusedFor({ role: null, code })
      ? { entitlementType: 'balance' as const, ...(wasNoBalance ? unpaidLeaveColumns({ ticked: leaveTypeAllowsUnpaid(settings), noBalance: false, wasNoBalance }) : {}) }
      : {};
    // 54667f1a — the copy has no role and does not follow Replacement Credit; the source's own answer needs both.
    const copyFacts = { ...settings, ...mustGiveDays, role: null, code, followReplacementCredit: false };
    const earnedKept = settings.accrualUnconfigured == null && earnsOverYear({ ...settings, role: sourceRole, code: sourceCode, followReplacementCredit: sourceFollows })
      && earningRefusedFor(copyFacts) === null && !earningNeedsConfirming(copyFacts);
    const earnedDropped = isEarnedMethod(settings.accrualMethod) && !earnedKept;
    const earning = {
      earningChangedAt: earnedKept ? sql`now()` : null,
      ...(earnedDropped ? { accrualMethod: null, accrualUnconfigured: sql`now()` } : {}),
    };
    const [row] = await tx
      .insert(leaveType)
      .values({ ...settings, ...earning, ...mustGiveDays, tenantId: ctx.tenantId, code, name, role: null, archivedAt: sql`now()` })
      .returning({ id: leaveType.id })
      .catch((e) => {
        if (isUniqueViolation(e)) throw new DuplicateError(`A leave type with code “${code}” already exists.`);
        throw e;
      });
    await copyLeaveTypeReasonsTx(tx, ctx, { fromLeaveTypeId: sourceId, toLeaveTypeId: row.id });
    const copied = await copyEntitlementTablesTx(tx, ctx, {
      fromLeaveTypeId: sourceId,
      toLeaveTypeId: row.id,
      asOf: todayInKualaLumpur(),
    });
    const newDefault = sourceDefault ? (copied.lineageMap.get(sourceDefault) ?? null) : null;
    if (newDefault) {
      await tx.update(leaveType).set({ defaultEntitlementTemplateLineageId: newDefault }).where(eq(leaveType.id, row.id));
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-type',
      aggregateId: row.id,
      eventType: 'leave-type.created',
      actor: actorOf(ctx),
      payload: {
        code,
        name,
        active: false,
        duplicatedFrom: sourceId,
        tablesCopied: copied.lineageMap.size,
        tableVersionsCopied: copied.versionsCopied,
        earnedMethodNotCopied: earnedDropped ? settings.accrualMethod : null,
      },
    });
    return { id: row.id, tablesCopied: copied.lineageMap.size, earnedMethodNotCopied: earnedDropped };
  });
}

/** 9fc1a7ab — what the "Make inactive" question shows for ONE leave type, asked when the switch is pressed. */
export type LeaveTypeArchiveCheck = {
  leaveTypeId: string;
  name: string;
  archived: boolean;
  /** Applications for this type still waiting for a decision. Capped: more than 1,000 reads as 1,000+. */
  pendingApplications: number;
};

const ARCHIVE_CHECK_CAP = 1000;

/**
 * 9fc1a7ab — making a leave type inactive keeps every record and every application, so nothing here refuses: it tells
 * the administrator how many applications still wait, which can be decided afterwards as before. a32e894e revision 4 shows
 * that one number, so the counts of covered employees, balances and future tables it used to read are gone. Bounded, and
 * asked for one type at a time.
 */
export async function leaveTypeArchiveCheck(
  ctx: SessionContext,
  p: { leaveTypeId: string },
): Promise<LeaveTypeArchiveCheck | null> {
  return withTenant(ctx, async (tx) => {
    const [type] = await tx
      .select({ id: leaveType.id, name: leaveType.name, archivedAt: leaveType.archivedAt })
      .from(leaveType)
      .where(eq(leaveType.id, p.leaveTypeId))
      .limit(1);
    if (!type) return null;
    const [pending] = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from (
        select 1 from ${leaveRequest}
        where ${leaveRequest.leaveTypeId} = ${type.id} and ${leaveRequest.status} = 'pending'
        limit ${ARCHIVE_CHECK_CAP + 1}) x`);
    return { leaveTypeId: type.id, name: type.name, archived: type.archivedAt != null, pendingApplications: Number(pending?.n ?? 0) };
  });
}

/**
 * Delete a leave type nobody uses and nothing was ever recorded under, with its settings (items 1ae7f3ab + 4fdb69b2;
 * a32e894e revision 4).
 *
 * WHETHER it may go is `evaluateLeaveTypeDeleteTx` (core/leave-type-delete.ts), the same rule the Delete dialog showed,
 * asked again here under the configuration lock. A refusal changes nothing and says why.
 *
 * WHAT goes with it is `configReferrers()` (core/leave-type-refs.ts): its entitlement tables and their selections, its
 * approval rules in every version, its place in a shared balance. One transaction, so a partial delete is impossible, and
 * the deletion record keeps what the screens can no longer show.
 *
 * AT THE SAME MOMENT AS AN APPLICATION: an application holds the shared side of the configuration lock, so a delete that
 * meets one is refused as busy, and an application that meets a delete waits and then finds the type gone. Writers that do
 * not join that lock (an import, a sweep) are stopped by the foreign keys: their row and this delete cannot both commit,
 * and the refusal reads as "just been used", never as a database error.
 */
export async function deleteLeaveType(ctx: SessionContext, p: { id: string }) {
  assertAdminDelete(ctx);
  try {
    return await withTenant(ctx, async (tx) => {
      // Configuration ownership precedes source reads, annual-role/Payroll locks and all mutations.
      // Participating leave commands hold the shared side; the save waits its turn, bounded (0daeb440).
      await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
      const asked = await evaluateLeaveTypeDeleteTx(tx, { tenantId: ctx.tenantId, leaveTypeId: p.id, asOf: todayInKualaLumpur() });
      if (!asked) throw new LeaveTypeGoneError();
      if (asked.verdict.blockers.length > 0) throw new LeaveTypeDeleteBlockedError(asked.verdict, asked.detail);

      // What is about to go, for the deletion record: read before anything is removed.
      const [type] = await tx.select({ code: leaveType.code, name: leaveType.name }).from(leaveType).where(eq(leaveType.id, p.id));
      const tables = await tx
        .select({
          lineageId: entitlementTemplate.lineageId, name: entitlementTemplate.name,
          validFrom: entitlementTemplate.validFrom, validTo: entitlementTemplate.validTo,
        })
        .from(entitlementTemplate)
        .where(eq(entitlementTemplate.leaveTypeId, p.id))
        .orderBy(entitlementTemplate.lineageId, entitlementTemplate.validFrom);
      const approvalRules = await tx.select().from(leaveApprovalPolicy).where(eq(leaveApprovalPolicy.leaveTypeId, p.id));
      const approvalRuleVersions = await tx
        .select()
        .from(leaveApprovalRule)
        .where(eq(leaveApprovalRule.leaveTypeId, p.id))
        .orderBy(leaveApprovalRule.lineageId, leaveApprovalRule.version);

      // Delete CONFIG, in declaration order so children precede parents. entitlement_eligibility_rule reaches the type
      // through its template's lineage rather than a foreign key, which is why the declaration carries the join instead of
      // a plain column match. Tables and columns come from the declaration and go through sql.identifier; the id is bound.
      for (const ref of configReferrers()) {
        // Taken by the database with the leave type itself, below.
        if (ref.onDeleteCascade) continue;
        if (ref.viaTemplateLineage) {
          await tx.execute(
            sql`delete from ${sql.identifier(ref.table)} where ${sql.identifier(ref.column)} in (
                  select lineage_id from entitlement_template where leave_type_id = ${p.id}::uuid)`,
          );
          continue;
        }
        await tx.execute(
          sql`delete from ${sql.identifier(ref.table)} where ${sql.identifier(ref.column)} = ${p.id}::uuid`,
        );
      }

      await tx.delete(leaveType).where(eq(leaveType.id, p.id));
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'leave-type',
        aggregateId: p.id,
        eventType: 'leave-type.deleted',
        actor: actorOf(ctx),
        payload: { code: type.code, name: type.name, tables, approvalRules, approvalRuleVersions },
      });
    });
  } catch (e) {
    if (pgSqlState(e) === '23503') throw new LeaveTypeJustUsedError();
    throw e;
  }
}

// Enhance Company General Tab (bc5d4891): normalize a nullable free-text field — undefined = untouched
// (tri-state, so a caller that omits a field never wipes it), empty/whitespace = cleared (null), else trimmed.
const normNullableText = (v: string | null | undefined): string | null | undefined =>
  v === undefined ? undefined : typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

// Website validation (bc5d4891): blank clears; a non-empty value must parse as an http(s) URL. Centralized
// here so the mutation is the single source of truth (the action is a thin FormData reader).
function normalizeWebsite(v: string | null | undefined): string | null | undefined {
  if (v === undefined) return undefined;
  const s = (v ?? '').trim();
  if (s === '') return null;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    throw new Error('Website must be a valid URL, including http:// or https://.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Website must start with http:// or https://.');
  }
  return s;
}

export async function updateCompany(
  ctx: SessionContext,
  p: {
    id: string;
    legalName: string;
    registrationNo?: string;
    /** ADR-0080 D-14 — declare the company non-statutory when moving it to a country with no pack. */
    nonStatutory?: boolean;
    country?: string;
    currency?: string;
    // Company Information (bc5d4891)
    companyLabel?: string | null;
    industry?: string | null;
    website?: string | null;
    businessType?: string | null;
    // Contact Information (bc5d4891). `addressCountry` is display-only; it never overrides `country` above.
    addressLine1?: string | null;
    addressLine2?: string | null;
    addressLine3?: string | null;
    city?: string | null;
    state?: string | null;
    addressCountry?: string | null;
    postcode?: string | null;
    phone?: string | null;
    fax?: string | null;
  },
) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const legalName = cleanName(p.legalName, 'Legal name');
  const country = isoCode(p.country, 'MY', 'Country');
  const currency = currencyCode(p.currency);
  const website = normalizeWebsite(p.website);
  // Tri-state set: only include a General-tab profile field when the caller actually provided it, so an
  // omitted field is never nulled out. The action always sends the full form, so empty -> null persists.
  const put = (key: string, v: string | null | undefined) => (v === undefined ? {} : { [key]: v });
  const profileSet = {
    ...put('companyLabel', normNullableText(p.companyLabel)),
    ...put('industry', normNullableText(p.industry)),
    ...put('website', website),
    ...put('businessType', normNullableText(p.businessType)),
    ...put('addressLine1', normNullableText(p.addressLine1)),
    ...put('addressLine2', normNullableText(p.addressLine2)),
    ...put('addressLine3', normNullableText(p.addressLine3)),
    ...put('city', normNullableText(p.city)),
    ...put('state', normNullableText(p.state)),
    ...put('addressCountry', normNullableText(p.addressCountry)),
    ...put('postcode', normNullableText(p.postcode)),
    ...put('phone', normNullableText(p.phone)),
    ...put('fax', normNullableText(p.fax)),
  };
  const nextCore = { legalName, registrationNo: p.registrationNo?.trim() || null, country, currency };
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    // F7, the other half. createCompany gained requirePackFor above, but EDIT is the easier route into
    // the same state: the add-company form is a free-text 2-letter box, while the company panel renders
    // a select over the COMPLETE ISO list (components/company-panel.tsx:625, deliberately so since
    // 94ae7e1f). "Create as MY, then switch to SG" would otherwise land exactly the packless company
    // the create-side guard exists to prevent — leave engines that `continue` past every employee and a
    // holiday resolver that yields an empty calendar, with nobody told.
    //
    // Guarded on CHANGE, not on every save, and the difference is deliberate: a company already sitting
    // in a packless country (legacy data, or a direct insert) must stay editable — refusing to save its
    // phone number because of its country would be a new outage, not a fix. What is refused is MOVING a
    // company into a jurisdiction this installation cannot compute.
    //
    // ADR-0080 D-14: moving a company between countries now RE-DERIVES its tier rather than refusing.
    // Into a packed country → 'statutory'. Into a packless one → still refused unless the caller
    // declares it non-statutory, because a country change is exactly the typo-shaped mistake the
    // declaration exists to catch. A company that was already non-statutory keeps that tier when its
    // country changes to another packless one, and is PROMOTED to statutory when moved somewhere we
    // model — the tier follows the jurisdiction, never the other way round.
    const [current] = await tx
      .select({ country: company.country, statutoryTier: company.statutoryTier })
      .from(company)
      .where(eq(company.id, p.id));
    // Re-derived only when the country actually CHANGES, so an unrelated save never re-litigates the
    // tier of a company that is sitting still. The existing tier carries the declaration forward: a
    // company already declared non-statutory does not have to re-declare on every country edit.
    // An EXPLICIT declaration wins and is validated (declaring non-statutory into a packed country is
    // a user error and throws). An INHERITED tier is not a declaration, so it is only carried where it
    // can still apply: moving into a packed country PROMOTES to statutory rather than conflicting with
    // the old tier. Collapsing these two into one flag is what made the first version throw on the
    // TH → MY move it was written to allow.
    const inheritedDeclaration =
      packFor(country) ? false : current?.statutoryTier === NON_STATUTORY;
    const tierSet =
      current && current.country !== country
        ? { statutoryTier: resolveCompanyTier(country, p.nonStatutory ?? inheritedDeclaration) }
        : {};
    await tx
      .update(company)
      .set({ ...nextCore, ...tierSet, ...profileSet })
      .where(eq(company.id, p.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'company',
      aggregateId: p.id,
      eventType: 'company.updated',
      actor: actorOf(ctx),
      payload: { after: { ...nextCore, ...tierSet, ...profileSet } },
    });
  });
}
/** ADR-0040 2D-2: set a company's earned-accrual cycle ('calendar' | 'anniversary'). RLS (the company
 *  update policy) already requires admin-for-company, same as updateCompany. */
export async function setCompanyLeaveCycle(ctx: SessionContext, p: { companyId: string; cycle: string }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const cycle = p.cycle === 'anniversary' ? 'anniversary' : 'calendar';
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await tx.update(company).set({ leaveCycle: cycle }).where(eq(company.id, p.companyId));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'company',
      aggregateId: p.companyId,
      eventType: 'company.leave-cycle.set',
      actor: actorOf(ctx),
      payload: { cycle },
    });
  });
}
// 54667f1a — the company's Half-day deduction has no writer any more: the leave type's own tick decides
// (leave_type.half_shift_full_deduction). The column keeps what was stored, for applications from before the stamp (db/schema.ts).

// ─────────────────────────── Company logo (branding) ───────────────────────────
// A 1:1 logo stored in the company_logo SIDE TABLE (schema.ts). PNG/JPEG only; the mime is sniffed from
// magic bytes at the action boundary before it reaches here (SVG is excluded — scriptable). Read is
// tenant-wide (branding), WRITE is admin-of-the-company (RLS company_logo_rls WITH CHECK). updateCompany is
// UNTOUCHED — the logo is a separate mutation so the company details form stays byte-identical to today.
export const LOGO_MAX_BYTES = 2 * 1024 * 1024; // 2 MB, same cap the app uses elsewhere
export const ALLOWED_LOGO_MIME = ['image/png', 'image/jpeg'] as const;

/** Fail-closed logo validation (empty / oversized / disallowed MIME). Mirrors the claims
 *  assertValidAttachment shape so callers reject the same files with the same-shaped errors. */
function assertValidLogo(mimeType: string, content: Buffer): void {
  if (content.byteLength === 0) throw new Error('Empty file');
  if (content.byteLength > LOGO_MAX_BYTES) throw new Error('Logo exceeds 2 MB');
  if (!(ALLOWED_LOGO_MIME as readonly string[]).includes(mimeType)) {
    throw new Error('Only PNG or JPG images are allowed');
  }
}

/** Upsert a company's logo (insert-or-update on the unique company_id). Substrate: appends company.logo.set
 *  with ONLY derived, non-PII payload fields — never the bytes and never the raw user-supplied fileName
 *  (PDPA / ADR-0030 posture). */
export async function setCompanyLogo(
  ctx: SessionContext,
  p: { companyId: string; content: Buffer; fileName: string; mimeType: string; sizeBytes: number },
) {
  assertValidLogo(p.mimeType, p.content);
  return withTenant(ctx, async (tx) => {
    await tx
      .insert(companyLogo)
      .values({
        tenantId: ctx.tenantId,
        companyId: p.companyId,
        content: p.content,
        fileName: p.fileName,
        mimeType: p.mimeType,
        sizeBytes: p.sizeBytes,
        uploadedByUserId: ctx.userId ?? null,
      })
      .onConflictDoUpdate({
        target: companyLogo.companyId,
        set: {
          content: p.content,
          fileName: p.fileName,
          mimeType: p.mimeType,
          sizeBytes: p.sizeBytes,
          uploadedByUserId: ctx.userId ?? null,
          updatedAt: sql`now()`,
        },
      });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'company',
      aggregateId: p.companyId,
      eventType: 'company.logo.set',
      actor: actorOf(ctx),
      payload: { mimeType: p.mimeType, sizeBytes: p.sizeBytes },
    });
    return { companyId: p.companyId };
  });
}

/** Remove a company's logo. No-op-safe if none exists. Substrate: appends company.logo.removed (no fileName). */
export async function removeCompanyLogo(ctx: SessionContext, p: { companyId: string }) {
  assertAdminDelete(ctx);
  return withTenant(ctx, async (tx) => {
    await assertAdminForCompanyTx(tx, p.companyId);
    await tx.delete(companyLogo).where(eq(companyLogo.companyId, p.companyId));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'company',
      aggregateId: p.companyId,
      eventType: 'company.logo.removed',
      actor: actorOf(ctx),
      payload: { removed: true },
    });
    return { companyId: p.companyId };
  });
}

/** Read a company's logo bytes for the serve route (RLS scopes visibility to same-tenant members). */
export async function getCompanyLogo(
  ctx: SessionContext,
  companyId: string,
): Promise<{ content: Buffer; fileName: string; mimeType: string } | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({ content: companyLogo.content, fileName: companyLogo.fileName, mimeType: companyLogo.mimeType })
      .from(companyLogo)
      .where(eq(companyLogo.companyId, companyId))
      .limit(1);
    return row ? { content: row.content, fileName: row.fileName, mimeType: row.mimeType } : null;
  });
}

export function archiveCompany(ctx: SessionContext, p: { id: string; archived: boolean }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await tx.update(company).set({ archivedAt: p.archived ? sql`now()` : null }).where(eq(company.id, p.id));
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'company', aggregateId: p.id, eventType: p.archived ? 'company.archived' : 'company.unarchived', actor: actorOf(ctx), payload: {} });
  });
}
/**
 * f00bd1eb — a company that cannot be deleted, and which of the three reasons applies. Carries the reason
 * rather than a sentence: the action turns it into the reader's language (lib/company-delete.ts), and the
 * panel shows the same sentence before the button is ever pressed.
 */
export class CompanyInUseError extends Error {
  constructor(public readonly reason: CompanyDeleteBlock) {
    super(
      reason === 'employees'
        ? 'This company cannot be deleted because employee records have been created under this company.'
        : reason === 'payroll'
          ? 'This company cannot be deleted because payroll records exist for this company.'
          : 'This company cannot be deleted because it is still linked to other records.',
    );
    this.name = 'CompanyInUseError';
  }
}

/** f00bd1eb — the caller does not administer the company's parent (or the company itself, at a group root). */
export class CompanyDeleteForbiddenError extends Error {
  constructor() {
    super('Only an administrator for this company can delete it.');
    this.name = 'CompanyDeleteForbiddenError';
  }
}

/** f00bd1eb — no such company in this tenant (already deleted, or never visible). */
export class CompanyNotFoundError extends Error {
  constructor() {
    super('This company no longer exists.');
    this.name = 'CompanyNotFoundError';
  }
}

/**
 * Delete a company that was never used, taking its automatic setup with it (f00bd1eb).
 *
 * ## What was wrong
 *
 * The guard counted three tables (department, employment, child company); the database has forty-five
 * columns referencing `company.id`, and createCompany seeds six payroll cycles into every new company. So an
 * unused company was offered Delete, Postgres refused on the cycles, and the raw message reached the screen.
 * Nothing checked WHO was deleting: the action used getSession, this function checked no role, and the RLS
 * policy on `company` gated DELETE by tenant alone.
 *
 * ## What it does now, in one transaction
 *
 * 1. Locks the company row (FOR UPDATE), so nothing can start referencing it between the check and the
 *    delete — a foreign-key insert needs a KEY SHARE lock on the row, which this blocks.
 * 2. AUTHORISES: the caller must administer the company's parent, or the company itself at a group root —
 *    the same expression the row's WITH CHECK uses for writing it. Migration 0511 enforces the same rule as a
 *    RESTRICTIVE delete policy, so this check is the explanation and the policy is the lock.
 * 3. REFUSES with the reason from `companyDeleteBlockSqlText` (core/company-refs.ts) — the exact SQL the
 *    panel ran to decide between the confirmation and the refusal.
 * 4. Deletes the company's own setup in declaration order, then the company with RETURNING, and requires
 *    exactly one row. Zero rows means RLS refused it, and that is never reported as success.
 *
 * A foreign key that still fires at step 4 means a row the caller's RLS could not see links to the company
 * (the check in step 3 runs as the caller). That is the `other` refusal, said in words; the original error is
 * logged on the server, never shown.
 */
export async function deleteCompany(ctx: SessionContext, p: { id: string }) {
  p=structuredClone(p);ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    const rows = (await tx.execute(sql`
      select company.legal_name as "legalName", company.company_label as "code",
             company.registration_no as "registrationNo",
             CASE WHEN app.principal_snapshot_current() AND app.is_admin() THEN app.is_admin_for(coalesce(app.company_organisation_current_parent(company.id), company.id)) ELSE false END as "canDelete"
        from company where company.id = ${p.id}::uuid for update`)) as unknown as {
      legalName: string;
      code: string | null;
      registrationNo: string | null;
      canDelete: boolean;
    }[];
    const row = rows[0];
    if (!row) throw new CompanyNotFoundError();
    if (!row.canDelete) throw new CompanyDeleteForbiddenError();

    // Match the panel's retention-query execution. LOCAL restores the caller's JIT setting at transaction end.
    await tx.execute(sql`SET LOCAL jit = off`);
    const [blocked] = (await tx.execute(
      sql`select (${sql.raw(companyDeleteBlockSqlText('company.id'))}) as "reason" from company where company.id = ${p.id}::uuid`,
    )) as unknown as { reason: string | null }[];
    const reason = blocked?.reason;
    if (isCompanyDeleteBlock(reason)) throw new CompanyInUseError(reason);

    let usageSnapshotRows = 0;
    try {
      for (const ref of cascadedReferrers()) {
        if (ref.deleteFunction) {
          // A table the app role may not DELETE from (the usage metering record): migration 0511's function
          // removes the all-zero rows, re-checking the caller's authority, and says how many.
          const [r] = (await tx.execute(
            sql`select ${sql.raw(ref.deleteFunction)}(${p.id}::uuid) as "n"`,
          )) as unknown as { n: number }[];
          if (ref.table === 'usage_snapshot') usageSnapshotRows = Number(r?.n ?? 0);
          continue;
        }
        // Table and column from the declaration, through sql.identifier; the id BOUND, never interpolated.
        await tx.execute(
          sql`delete from ${sql.identifier(ref.table)} where ${sql.identifier(ref.column)} = ${p.id}::uuid`,
        );
      }
      const gone = await tx.delete(company).where(eq(company.id, p.id)).returning({ id: company.id });
      if (gone.length !== 1) throw new CompanyDeleteForbiddenError();
    } catch (e) {
      if (pgSqlState(e) === '23503') {
        console.error(`[deleteCompany] ${p.id} still referenced after the guard`, e);
        throw new CompanyInUseError('other');
      }
      throw e;
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'company',
      aggregateId: p.id,
      eventType: 'company.deleted',
      actor: actorOf(ctx),
      // The row is gone, so the event is what says which company this was.
      payload: {
        legalName: row.legalName,
        code: row.code,
        registrationNo: row.registrationNo,
        usageSnapshotRows,
      },
    });
  });
}
