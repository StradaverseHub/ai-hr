import {setTimeout as delay} from 'node:timers/promises';
import {pgSqlState} from '../lib/db-error';
import {boundNativeOutcomeTransactionTx} from './module-native-outcome-bounds';
import {lockAccessConfigurationTx,lockAccessConfigurationWriteTx,tryLockAccessConfigurationTx} from './access-configuration-lock';
import {lockLeaveDependencyConfigurationTx} from './leave-dependency-lock';
import {assertWorkforceCompanyTx} from './workforce-access';
import {hireEmployee,setEmploymentInfo} from './workforce-commands';
import {queueJoinerNotice} from '../packs/performance/onehr/admin-joiner-notice';
/**
 * Create New Employee — drafts (item 6d671f44, reshaped by 06f0cb8f).
 *
 * ITEM 06f0cb8f INVERTED EXACTLY ONE CLAUSE OF THE PARAGRAPH BELOW, and left the rest standing.
 * A draft used to consume nothing at all, Employee ID included. The reporter's whole request is that the
 * ID be taken THE MOMENT the record is created — because HR knows the name and the email at the moment
 * the offer is accepted, and the number has to be theirs from then on. So `createEmployeeDraftWithReservedCode`
 * asks four questions (Company, Employee ID, Full Name, Email), issues the ID and HOLDS it on the row.
 * `completeEmployeeDraft` then hands that same held code to `hireEmployee` rather than letting it generate
 * a second one, and `discardEmployeeDraft` gives the number back when it was the last one issued.
 *
 * A HELD NUMBER CAN STILL LEAVE A GAP, and the plan says so in the reporter's own words rather than
 * pretending otherwise: if a draft is abandoned AFTER somebody else has been created behind it, its number
 * is spent and the sequence skips it. Rolling back anything other than the tip would hand out an ID that
 * is already on an employee. The alternative — settle the ID only at Activate, gapless but late — is the
 * option the plan offered as a reject path and the reporter did not take.
 *
 * A DRAFT IS CAPTURED INPUT, NOT A RECORD. Nothing is created until `completeEmployeeDraft`, and when
 * it is, it goes through the SAME writers the single-hire form and the bulk importer use —
 * `hireEmployee` → the company pack's `statutory.set` → `setCompensation` (+ the IC-derived date of
 * birth autofill) — so a wizard-created employee is indistinguishable from a hand-entered or imported
 * one, events included. This is the plan's explicit requirement ("Creation on completion must go
 * through the existing writers, not a bespoke insert") and it is what makes the r73 Decision 3 failure
 * mode — a writer silently dropping a column it predates — impossible to reintroduce here: there is no
 * second writer to fall behind.
 *
 * IT ALSO DOES NOT EMIT A MOVEMENT EVENT. The initial assignment IS the Hired row, which
 * `core/movement.ts` synthesizes from the employment itself with a pseudo-id; emitting an event for it
 * would give every new employee a spurious second history row — the exact fault r78 (`4d391ab7`) fixed
 * for the reporting line. `hireEmployee` already tags its inline `reporting-line.set` as `secondary`;
 * nothing here untags or duplicates it.
 *
 * WHY THE DRAFT IS NOT AN EMPLOYMENT WITH A FLAG — see migration 0337's header. In short: every list
 * read in the product joins `employment`, so a flag would need a new exclusion in each of them forever,
 * and the failure mode is a half-entered person appearing in a headcount or a payroll run.
 */
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { onboardingSyncDraftTx,onboardingDraftActivationContextTx } from '../packs/lifecycle/service';
import { withTenant, withTenantWriteWork, type SessionContext, type Tx } from '../db/client';
import {
  company, employeeDraft, employeeDraftHiringTemplate, employeeIdConfig, person, tenantCounter, department, position,
  costCenter, jobGrade, employment, employmentTypeEnum,
} from '../db/schema';
import { appendEvent, actorOf } from '../db/events';
// a72610af — three writers join `hireEmployee` here, and none of them is new: `setEmploymentInfo` owns
// the probation / confirmation / notice columns (HireParams accepts none of them) and `updatePerson` owns
// the profile columns. `commitEmployeeImport` composes the SAME hire-then-setEmploymentInfo-then-
// updatePerson sequence (core/import.ts, item 2983802f), so this is the established path rather than a
// second one — which is the whole point of the plan's "creation must go through the existing writers".
// r393 (685d2380 step 2) — Payment Method lands through the writer the Personnel record's own select saves
// through (`setEmploymentPaymentMethod`), and Bank Transfer is refused with the same typed error it throws.
import {
  MissingBankForTransferError,
  PersonProfileCatalogError,
  setEmploymentPaymentMethod,
  updatePerson,
} from './org';
import { isModuleEnabled } from './entitlements';
import { applyHiringTemplateTx, recordHiringTemplateUseTx } from './hiring-templates';
import { bankTransferLacksBank, isPaymentMethod } from '../lib/payment-methods';
// r393 (685d2380 step 3a) — the custom payment holder rule and its typed refusal are CLIENT-SAFE lib code
// (the pack's `setBank` re-exports the same class), so this file judges a holder without reaching into
// localization/my — the setter itself is reached only through `requirePackFor(...)`.
import { customHolderGaps, IncompleteCustomHolderError } from '../lib/custom-holder';
// r393 — the payroll policy is the Payroll pack's, so it is reached ONLY through the pack's facade (the
// drift ratchet, test/payroll-pack-drift.test.ts): never the policy implementation module directly.
import { assignPolicy, getPolicy } from '../packs/payroll/service';
import { issueLegacyEmployeeCode, setCompensation } from './comp';
import { setPersonComplianceFields } from './workforce-commands';
import { listLeaveTypes } from './read';
import { issueEmployeeCode, listConfigs, resolveEmployeeIdRule } from './employee-id-config';
// 06f0cb8f — "is this Employee ID free?" spans employment AND employee_draft now. One definition, in its
// own module, shared with core/org.ts (which cannot import this file: it is the other end of the cycle).
import { findEmployeeCodeClaim } from './employee-code-claims';
import { isDatabaseError } from '../lib/db-error';
import { labelUsableByCompany,lockLabelCriteriaTx } from './system-labels';
import { requirePackFor, packFor } from '../localization/registry';
import { normalizeEmployeeCode, requireEmployeeCode } from '../lib/employee-code';
import { resolveEmployeeIdMode, type EmployeeIdRule } from '../lib/employee-id-mode';
// a72610af — the EPF category the draft stores is the UI value; this is the SAME mapper the Personnel
// statutory action calls to turn it, and (r393, 685d2380 step 3b) the SAME raw rate and amount box strings,
// into one of the lawful KWSP enum values and the figures to persist. The client never decides the
// persisted enum, on either screen.
import { mapEpfUiMode, type EpfElectionFields } from '../lib/epf-mode-map';
import {
  DRAFT_LIST_LIMITS,
  DRAFT_ORG_LABEL_FIELDS,
  draftAssignmentCostCenter,
  draftChildReliefTable,
  draftCostAllocations,
  draftEmergencyContacts,
  draftPayItems,
  draftQualifications,
  draftCustomHolder,
  draftEpfCitizenship,
  draftFamily,
  draftLabel,
  draftProvisionalEndOn,
  draftTaxResidency,
  missingForCreation,
  missingByTab,
  type DraftTabKey,
  missingToCreate,
  stepKey,
  withSameAsPermanent,
  type EmployeeDraftData,
  type EmployeeDraftFamilyMember,
  type EmployeeDraftStatutory,
} from '../lib/employee-draft-schema';
// 759dfc7d — the family the draft captured becomes real rows at Activate. Both of these live in
// core/dependents.ts on purpose: `addDependent` and the materialisation share ONE column mapping, ONE
// set of normalisers and ONE event, so a field the Personnel screen gains cannot be dropped here.
import { assertDependentsValid, materialiseDependents, DependentValidationError, type DependentInput, type DependentValidationField } from './dependents';
// Board 2c1b2fba — the four registers, the organisation labels, the cost-centre allocation and the photo a draft
// gained. Every one is written by its EXISTING owner inside the activation transaction, after the hire, and every
// owner refusal it can make is provoked first (missingByTab + the owners' own validators) while nothing exists.
import { addEmergencyContact, addQualification } from './workforce-registers';
import { validateEmergencyContactInputTx, EmergencyContactValidationError } from './emergency-contacts';
import { validateQualificationInputTx, QualificationValidationError } from './qualifications';
import { saveEmploymentCostAllocations } from './employment-cost-allocations';
import { CostAllocationError } from '../lib/employment-cost-allocation';
import { setEmploymentPayComponent } from '../packs/payroll/service';
import { payComponentAppliesToCompany } from '../lib/pay-component-company';
import { assertPayComponentReady } from '../lib/pay-component-contract';
import { assertValidPhoto, setPersonPhotoTx } from './person-photo';
import { DraftPhotoError, draftPhotoForActivationTx } from './employee-draft-photo';
import { assertWorkforcePersonTx } from './workforce-access';
import { claimWorkEmailTx, workEmailTemplateSql, WorkEmailTakenError, type WorkEmailTemplateInForce } from './work-email-generator';
import { normalizeWorkEmail } from '../lib/work-email-rule';
import { ProfileOptionValueError } from './profile-options';
import { payComponent } from '../db/schema';
import { z } from 'zod';

/** Safe action boundary: finite reasons and schema field tokens, never captured input values. */
export const DRAFT_ACTIVATION_CODES=['draft_unavailable','permission','required_fields','invalid_data','company_changed','company_unavailable','reference_invalid','employee_code_invalid','employee_code_not_allowed','work_email_taken','profile_invalid','statutory_invalid','payroll_invalid','family_invalid','qualification_invalid'] as const;
export type DraftActivationValidationCode=typeof DRAFT_ACTIVATION_CODES[number];
export const DRAFT_ACTIVATION_FIELDS_BY_TAB={
  profile:['employeeCode','fullName','primaryEmail','dateOfBirth','passport','icNumber','nationality','salutation','religion','race','gender','maritalStatus','personalEmail','permanentState','permanentCountry','correspondenceState','correspondenceCountry','emergencyContacts','photo'],
  job:['company','department','position','costCenter','grade','reportingManager','employmentType','hiredOn','provisionalEndOn','confirmationDate','employmentPeriods','costAllocation','orgDivision','orgBranch','orgRegion','orgLine','orgSection','orgTeam','orgBase','employmentCategory'],
  bankStatutory:['bankAccount','customHolderName','customHolderId','epfMode','epfEmployeeRate','epfEmployerRate','epfEmployeeAmount','epfEmployerAmount','epfManualReason','taxResidency','epfCitizenship','subjectToHrdf','bankPayeeResidency','childReliefTable'],
  payroll:['basicSalary','monthlyAllowance','remarks','rateAmount','payMode','paymentTerm','paymentMethod','paymentMethodBank','payrollPolicyId','payItems'],
  qualification:['qualifications'],
  family:['familyMemberName','familyMemberRelationship','familyMemberDate','gender','marriageStatus','childReliefCategory','childReliefPercentage'],
} as const satisfies Record<DraftTabKey,readonly string[]>;
export type DraftActivationField=typeof DRAFT_ACTIVATION_FIELDS_BY_TAB[DraftTabKey][number];
export type DraftActivationProblem={code:DraftActivationValidationCode;fields:{tab:DraftTabKey;field:DraftActivationField}[]};
export class DraftActivationValidationError extends Error {
  readonly code:DraftActivationValidationCode;
  readonly fields:DraftActivationProblem['fields'];
  constructor(code:DraftActivationValidationCode,fields:DraftActivationProblem['fields']) {
    super('Draft activation needs correction.');this.name='DraftActivationValidationError';
    this.code=(DRAFT_ACTIVATION_CODES as readonly string[]).includes(code)?code:'invalid_data';
    this.fields=fields.filter(pointer=>Object.hasOwn(DRAFT_ACTIVATION_FIELDS_BY_TAB,pointer.tab)&&(DRAFT_ACTIVATION_FIELDS_BY_TAB[pointer.tab] as readonly string[]).includes(pointer.field)).map(pointer=>({...pointer}));
  }
}
const activationProblem=(code:DraftActivationValidationCode,tab:DraftTabKey,field:DraftActivationField):DraftActivationProblem=>({code,fields:[{tab,field}]});
/** Normalize existing typed owner refusals; unknown runtime/DB faults use the action's system reference. */
export function draftActivationValidation(error:unknown):DraftActivationProblem|null {
  if(isDatabaseError(error))return null;
  if(error instanceof PersonProfileCatalogError){
    const field=error.field;
    return (DRAFT_ACTIVATION_FIELDS_BY_TAB.profile as readonly string[]).includes(field)?activationProblem('profile_invalid','profile',field as DraftActivationField):null;
  }
  if(error instanceof DraftActivationValidationError)return {code:error.code,fields:error.fields.map(field=>({...field}))};
  // Board 59c30760: somebody took the address since the draft was saved. Which address and who has it stay here.
  if(error instanceof WorkEmailTakenError)return activationProblem('work_email_taken','profile','primaryEmail');
  if(error instanceof DraftPayrollSetupError)return activationProblem('payroll_invalid','payroll',error.reason==='payment_method_invalid'?'paymentMethod':'payrollPolicyId');
  if(error instanceof DraftStatutorySetupError)return activationProblem('statutory_invalid','bankStatutory','taxResidency');
  if(error instanceof MissingBankForTransferError)return activationProblem('payroll_invalid','payroll','paymentMethodBank');
  if(error instanceof IncompleteCustomHolderError)return activationProblem('statutory_invalid','bankStatutory',error.field==='name'?'customHolderName':'customHolderId');
  if(error instanceof DependentValidationError){
    const familyFields={fullName:'familyMemberName',relationship:'familyMemberRelationship',gender:'gender',marriageStatus:'marriageStatus',childReliefCategory:'childReliefCategory',childReliefPercentage:'childReliefPercentage'} as const satisfies Record<DependentValidationField,typeof DRAFT_ACTIVATION_FIELDS_BY_TAB.family[number]>;
    const field=error.field;
    return activationProblem('family_invalid','family',typeof field==='string'&&Object.hasOwn(familyFields,field)?familyFields[field]:'familyMemberRelationship');
  }
  // Board 2c1b2fba — the new owners' typed refusals, each to the control that names it.
  if(error instanceof EmergencyContactValidationError)return activationProblem('profile_invalid','profile','emergencyContacts');
  if(error instanceof QualificationValidationError)return activationProblem('qualification_invalid','qualification','qualifications');
  if(error instanceof CostAllocationError)return activationProblem('invalid_data','job','costAllocation');
  if(error instanceof DraftPhotoError)return activationProblem('profile_invalid','profile','photo');
  if(error instanceof ProfileOptionValueError){
    const field=ORG_LABEL_BY_CATEGORY[error.category];
    if(field)return activationProblem('invalid_data','job',field);
    if(error.category==='relationship')return activationProblem('profile_invalid','profile','emergencyContacts');
    return null;
  }
  if(!(error instanceof Error))return null;
  if(PAY_ITEM_ERRORS.has(error.name))return activationProblem('payroll_invalid','payroll','payItems');
  const simple:Record<string,DraftActivationProblem>={
    InvalidICError:activationProblem('profile_invalid','profile','icNumber'),
    PassportRequiredError:activationProblem('profile_invalid','profile','passport'),
    TaxSelectionError:activationProblem('statutory_invalid','bankStatutory','taxResidency'),
    SalaryRemarkRequiredError:activationProblem('payroll_invalid','payroll','remarks'),
  };
  if(Object.hasOwn(simple,error.name))return simple[error.name];
  if (error.name === 'NonFiniteSalaryAmountError' || error.name === 'NegativeSalaryAmountError') {
    const field = error.message.startsWith('Monthly allowance ') ? 'monthlyAllowance'
      : error.message.startsWith('Rate ') ? 'rateAmount' : 'basicSalary';
    return activationProblem('payroll_invalid', 'payroll', field);
  }
  const salaryMessages: Record<string, DraftActivationField> = {
    'Unknown pay mode': 'payMode',
    'Unknown payment term': 'paymentTerm',
    'A daily or hourly pay mode requires a rate greater than zero': 'rateAmount',
  };
  if (Object.hasOwn(salaryMessages, error.message)) return activationProblem('payroll_invalid', 'payroll', salaryMessages[error.message]);
  if(error.name==='InvalidEpfElectionError') {
    const field=(error as Error&{field?:unknown}).field;
    return activationProblem('statutory_invalid','bankStatutory',typeof field==='string'&&(DRAFT_ACTIVATION_FIELDS_BY_TAB.bankStatutory as readonly string[]).includes(field)?field as DraftActivationField:'epfMode');
  }
  if(error.message.startsWith('Employee ID ') && (error.message.endsWith('already in use')||error.message.endsWith('reserved by a draft employee record')))return activationProblem('employee_code_invalid','profile','employeeCode');
  return null;
}
const ORG_LABEL_BY_CATEGORY:Record<string,DraftActivationField|undefined>={division:'orgDivision',branch:'orgBranch',region:'orgRegion',line:'orgLine',section:'orgSection',team:'orgTeam',base:'orgBase',category:'employmentCategory'};
/** The pay item writer's typed refusals (core/pay-components.ts, lib/pay-component-contract.ts, core/pay-component-company.ts), by name. */
const PAY_ITEM_ERRORS=new Set(['FixedTransactionDateError','UnsupportedFixedCurrencyError','FixedTransactionAmountError','FixedTransactionOverlapError','FixedTransactionBackwardsError','FixedTransactionMidMonthError','FixedTransactionPaidError','FixedTransactionCycleError','PayComponentCompanyError','PayComponentCalculationPendingError']);
/** Board 2c1b2fba — the four registers' shape at the activation boundary: bounded arrays of objects whose cells are
 *  strings, or booleans for the named checkbox keys. Anything else is refused before any write. */
const DRAFT_LISTS={
  emergencyContacts:{tab:'profile',field:'emergencyContacts',checks:[] as string[]},
  qualifications:{tab:'qualification',field:'qualifications',checks:['isHighest']},
  payItems:{tab:'payroll',field:'payItems',checks:['prorate']},
  costAllocations:{tab:'job',field:'costAllocation',checks:[] as string[]},
} as const satisfies Record<keyof typeof DRAFT_LIST_LIMITS,{tab:DraftTabKey;field:DraftActivationField;checks:readonly string[]}>;
function activationData(raw:unknown):EmployeeDraftData {
  const fail=(tab:DraftTabKey,field:DraftActivationField):never=>{throw new DraftActivationValidationError('invalid_data',[{tab,field}]);};
  if(!raw || typeof raw!=='object'||Array.isArray(raw))return fail('profile','fullName');
  const data=raw as Record<string,unknown>;
  const sectionTabs={profile:'profile',employment:'job',statutory:'bankStatutory',payroll:'payroll'} as const;
  const fallback={profile:'fullName',job:'department',bankStatutory:'bankAccount',payroll:'basicSalary'} as const;
  for(const [section,tab] of Object.entries(sectionTabs)) {
    const value=data[section];if(value==null)continue;
    if(typeof value!=='object'||Array.isArray(value))return fail(tab,fallback[tab]);
    for(const [key,cell] of Object.entries(value))if(cell!=null && typeof cell!=='string')
      return fail(tab,(DRAFT_ACTIVATION_FIELDS_BY_TAB[tab] as readonly string[]).includes(key)?key as DraftActivationField:fallback[tab]);
  }
  if(data.family!=null) {
    if(!Array.isArray(data.family))return fail('family','familyMemberName');
    const checks=new Set(['isBeneficiary','isDeceased','spouseWorking','isStudent','childTaxRelief']);
    for(const member of data.family) {
      if(!member||typeof member!=='object'||Array.isArray(member))return fail('family','familyMemberName');
      for(const [key,cell] of Object.entries(member))if(cell!=null && typeof cell!==(checks.has(key)?'boolean':'string'))return fail('family','familyMemberName');
    }
  }
  for(const [list,shape] of Object.entries(DRAFT_LISTS)){
    const value=data[list];if(value==null)continue;
    if(!Array.isArray(value)||value.length>DRAFT_LIST_LIMITS[list as keyof typeof DRAFT_LIST_LIMITS])return fail(shape.tab,shape.field);
    for(const row of value){
      if(!row||typeof row!=='object'||Array.isArray(row))return fail(shape.tab,shape.field);
      for(const [key,cell] of Object.entries(row))if(cell!=null&&typeof cell!==((shape.checks as readonly string[]).includes(key)?'boolean':'string'))return fail(shape.tab,shape.field);
    }
  }
  return data as EmployeeDraftData;
}

/**
 * r393 (item 685d2380 step 2) — WHY A DRAFT'S PAYROLL SETUP WAS REFUSED, judged BEFORE `hireEmployee`.
 *
 * Activate writes the policy with `assignPolicy` after the employee exists, and that writer checks only
 * the company — not that the policy is still ACTIVE, and not whether Payroll is switched on. Preflight gives HR an actionable field before any writes; the enclosing activation transaction
 * also rolls back every owner write if a later validation or database failure occurs.
 *
 *   payment_method_invalid — a stored value that is not one of PAYMENT_METHODS (a hand-edited blob);
 *   policy_not_found       — the id names no policy this session can see (deleted, or not an id at all);
 *   policy_inactive        — the policy exists but is no longer active (only active ones are assignable);
 *   policy_other_company   — the policy belongs to a different company from the draft's. The company is
 *                            fixed on a draft from Create on (saveEmployeeDraft re-pins it), so the screen
 *                            can never pair them; this catches a blob that was.
 * Bank Transfer without a bank destination is refused with `MissingBankForTransferError` — the SAME class
 * `setEmploymentPaymentMethod` throws on the record — rather than with this one.
 */
export type DraftPayrollRefusal =
  | 'payment_method_invalid'
  | 'policy_not_found'
  | 'policy_inactive'
  | 'policy_other_company';
export class DraftPayrollSetupError extends Error {
  constructor(public readonly reason: DraftPayrollRefusal) {
    super(
      {
        payment_method_invalid: 'The payment method on this draft is not one of Bank Transfer, Cheque or Cash.',
        policy_not_found: 'The payroll policy chosen on this draft no longer exists. Choose another on the Payroll tab.',
        policy_inactive: 'The payroll policy chosen on this draft is no longer active. Choose another on the Payroll tab.',
        policy_other_company: "The payroll policy chosen on this draft belongs to a different company from the draft's.",
      }[reason],
    );
    this.name = 'DraftPayrollSetupError';
  }
}

/**
 * r393 (item 685d2380 step 3b) — WHY A DRAFT'S INCOME TAX RESIDENCY WAS REFUSED, judged BEFORE
 * `hireEmployee`. The residency is the EMPLOYER-SCOPED tax selection, and an incentive scheme (REP,
 * Knowledge Worker, C-Suites) is written by the scoped tax writer only once the employment exists; that
 * writer refuses Position C-Suites unless the EPF citizenship is PR or non-citizen. Provoked here instead,
 * with the pack's own rule (`draftTaxResidencyGap`), so Activate never stops after creating the employee.
 * The tab names the same gap first (`missingByTab` → 'taxResidency').
 */
export type DraftStatutoryRefusal = 'tax_residency_invalid' | 'tax_residency_citizenship';
export class DraftStatutorySetupError extends Error {
  constructor(public readonly reason: DraftStatutoryRefusal) {
    super(
      {
        tax_residency_invalid: 'The Income Tax Resident choice on this draft is not one of the listed choices. Choose one on the Bank & Statutory tab.',
        tax_residency_citizenship:
          'Position C-Suites needs the EPF citizenship set to Permanent resident or Non-citizen. Change one of them on the Bank & Statutory tab.',
      }[reason],
    );
    this.name = 'DraftStatutorySetupError';
  }
}

/** The three employer-scoped incentive schemes the hire-time selection cannot start on (it takes only
 *  resident / non_resident); Activate moves the selection onto one with the scoped tax write. */
const INCENTIVE_TAX_SCHEMES = new Set(['rep', 'knowledge_worker', 'c_suite']);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Standing entitlements granted on hire — the same three the hire form and the importer grant. */
const STANDING_GRANTS = new Set(['ANNUAL', 'SICK', 'HOSPITALIZATION']);

export type EmployeeDraftRow = {
  id: string;
  label: string;
  companyId: string | null;
  companyName: string | null;
  currentStep: number;
  createdByName: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** The held Employee ID (item 06f0cb8f), or null on a draft that predates the hold. */
  reservedEmployeeCode: string | null;
  /** Outstanding required fields, recomputed on read so an old draft is judged by today's rules. */
  missing: string[];
};

const asData = (v: unknown): EmployeeDraftData => (v && typeof v === 'object' ? (v as EmployeeDraftData) : {});
const str = (v: string | undefined) => {
  const s = (v ?? '').trim();
  return s === '' ? undefined : s;
};

/**
 * Which drafts a list is about (item b1b1879d): the companies the reader has selected in the top-bar
 * company scope, and whether a draft with NO company yet belongs in the view.
 *
 * REQUIRED, not optional. The defect this item fixes was a caller that simply did not pass a scope: the
 * Personnel list, its Draft card and its export all read every draft RLS allowed while the employees beside
 * them followed the selected company. A default of "unscoped" would let the next caller repeat that, so
 * every caller has to say what it is showing. `draftListScope` (app/admin/personnel/list-query.ts) is the
 * one place the screen and the export build this from the top-bar scope.
 */
export type DraftListScope = {
  /** The selected companies. Empty ⇒ nothing is selected ⇒ no drafts at all. */
  companyIds: readonly string[];
  /** A draft without a company belongs to no one company, so it is shown only on the all-companies view. */
  includeWithoutCompany: boolean;
};

function withExistingOrTenant<T>(ctx: SessionContext, existingTx: Tx | undefined, read: (tx: Tx) => Promise<T>): Promise<T> {
  return existingTx ? read(existingTx) : withTenant(ctx, read);
}

/** Drafts visible to the caller inside `scope`, most recently touched first.
 *
 *  TWO FENCES, and they answer different questions. `scope` is the VIEW: the companies picked at the top of
 *  the screen, a narrowing the reader chose and can widen again. RLS (0510, replacing 0337) is the
 *  AUTHORITY: an administrator sees a company's drafts only when they administer that company, a draft with
 *  no company only when they administer every company, and an author always sees their own. The scope can
 *  only ever be narrower than RLS; it never grants anything. */
export function listEmployeeDrafts(
  ctx: SessionContext, scope: DraftListScope, matches?: (row: EmployeeDraftSearchFields) => boolean, existingTx?: Tx,
): Promise<EmployeeDraftRow[]> {
  const where = employeeDraftScopeWhere(scope);
  if (!where) return Promise.resolve([]);
  // A caller's read snapshot (the Personnel page) composes this read; RLS still decides the rows.
  return withExistingOrTenant(ctx, existingTx, async (tx) => {
    const rows = await tx
      .select({
        ...draftSearchFields,
        id: employeeDraft.id,
        currentStep: employeeDraft.currentStep,
        createdByName: person.fullName,
        createdAt: employeeDraft.createdAt,
        updatedAt: employeeDraft.updatedAt,
        data: employeeDraft.data,
      })
      .from(employeeDraft)
      .leftJoin(company, eq(company.id, employeeDraft.companyId))
      .leftJoin(person, eq(person.id, employeeDraft.createdByPersonId))
      .where(where)
      // `id` breaks a tie on `updated_at`, so two drafts saved in the same instant keep one order.
      .orderBy(desc(employeeDraft.updatedAt), desc(employeeDraft.id));
    const visible = matches ? rows.filter(matches) : rows;
    return visible.map(({ data, ...r }) => ({ ...r, missing: missingForCreation(asData(data)) }));
  });
}

type EmployeeDraftSearchFields = Pick<EmployeeDraftRow, 'label' | 'companyId' | 'companyName' | 'reservedEmployeeCode'>;
const draftSearchFields = {
  label: employeeDraft.label,
  companyId: employeeDraft.companyId,
  companyName: company.legalName,
  reservedEmployeeCode: employeeDraft.reservedEmployeeCode,
};

function employeeDraftScopeWhere(scope: DraftListScope) {
  const ids = [...new Set(scope.companyIds)];
  // Empty scope excludes even unassigned drafts. The same RLS policy applies to every projection.
  if (ids.length === 0) return undefined;
  const selected = inArray(employeeDraft.companyId, ids);
  return scope.includeWithoutCompany ? or(selected, isNull(employeeDraft.companyId)) : selected;
}

/** Count without fetching draft forms or creator details. A literal search reuses the caller's
 * existing JavaScript predicate over four small fields, including company labels from the same RLS join. */
export function countEmployeeDrafts(
  ctx: SessionContext, scope: DraftListScope, matches?: (row: EmployeeDraftSearchFields) => boolean, existingTx?: Tx,
): Promise<number> {
  const where = employeeDraftScopeWhere(scope);
  if (!where) return Promise.resolve(0);
  return withExistingOrTenant(ctx, existingTx, async (tx) => {
    if (matches) {
      const rows = await tx.select(draftSearchFields).from(employeeDraft)
        .leftJoin(company, eq(company.id, employeeDraft.companyId)).where(where);
      return rows.reduce((count, row) => count + Number(matches(row)), 0);
    }
    const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(employeeDraft).where(where);
    return Number(row.count);
  });
}

export type EmployeeDraftDetail = {
  id: string;
  data: EmployeeDraftData;
  currentStep: number;
  companyId: string | null;
  /** The held Employee ID. THE AUTHORITY on which ID this draft owns — `data.profile.employeeCode` is
   *  only a mirror of it, kept so the form can render the value without a second prop. */
  reservedEmployeeCode: string | null;
  /** Board 85115f2d — the template that filled this draft in: its name on that day, and the fields it could not fill. */
  hiringTemplate: { name: string; unfilled: string[] } | null;
};

export function getEmployeeDraft(ctx: SessionContext, id: string): Promise<EmployeeDraftDetail | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        id: employeeDraft.id,
        data: employeeDraft.data,
        currentStep: employeeDraft.currentStep,
        companyId: employeeDraft.companyId,
        reservedEmployeeCode: employeeDraft.reservedEmployeeCode,
        hiringTemplateName: employeeDraftHiringTemplate.templateName,
        hiringTemplateUnfilled: employeeDraftHiringTemplate.unfilled,
      })
      .from(employeeDraft)
      .leftJoin(employeeDraftHiringTemplate, eq(employeeDraftHiringTemplate.draftId, employeeDraft.id))
      .where(eq(employeeDraft.id, id))
      .limit(1);
    return row
      ? {
          id: row.id,
          data: asData(row.data),
          currentStep: row.currentStep,
          companyId: row.companyId,
          reservedEmployeeCode: row.reservedEmployeeCode,
          hiringTemplate: row.hiringTemplateName === null ? null : { name: row.hiringTemplateName, unfilled: row.hiringTemplateUnfilled ?? [] },
        }
      : null;
  });
}

/**
 * Create or update a draft. Returns its id so the wizard can keep saving into the same one.
 *
 * `label` and `companyId` are DERIVED from the payload here rather than passed in, so the list can
 * never show a name the draft does not actually contain.
 *
 * ON A RESERVED DRAFT (item 06f0cb8f) TWO VALUES ARE PINNED and the client cannot move them: the COMPANY,
 * because it is the numbering rule the held ID came from and a draft pointing at a different company
 * would be holding a number from a sequence it no longer belongs to; and the EMPLOYEE ID mirror in
 * `data.profile.employeeCode`, because the held code lives in its own column and a payload disagreeing
 * with it would show HR one ID while another was being kept for them. The continue form renders both
 * read-only, so this is the server refusing to be told otherwise rather than a rule HR can trip over.
 */
/** Creation defaults are persisted once. Historical drafts never gain the cohort marker on update. */
async function draftCreationDefaultsTx(tx:Tx,ctx:SessionContext,input:EmployeeDraftData,existing?:EmployeeDraftData):Promise<EmployeeDraftData>{
 const next=structuredClone(input);
 if(existing?.statutory?.subjectToSkbbk!==undefined&&next.statutory?.subjectToSkbbk===undefined)next.statutory={...next.statutory,subjectToSkbbk:existing.statutory.subjectToSkbbk};
 const cohort=existing ? existing.creationDefaultsVersion : 1;
 delete next.creationDefaultsVersion;
 if(cohort!==1)return next;
 next.creationDefaultsVersion=1;
 if(next.statutory?.subjectToSkbbk!==undefined)return next;
 const companyId=next.employment?.companyId;
 if(!companyId)return next;
 const [row]=await tx.select({country:company.country}).from(company).where(and(eq(company.id,companyId),eq(company.tenantId,ctx.tenantId),sql`app.is_admin_for(${company.id})`));
 const value=row?packFor(row.country)?.client.statutory.creationDefaults?.subjectToSkbbk:undefined;
 if(value!==undefined)next.statutory={...next.statutory,subjectToSkbbk:value?'yes':'no'};
 return next;
}

// Keep the native tenant ordering, with bounded admission before borrowing any
// connection. The command itself retains its fresh authority and transaction.
function queueDraftWrite<T>(tenantId:string,write:()=>Promise<T>){return withTenantWriteWork(tenantId,write);}

export async function saveEmployeeDraft(
  ctx: SessionContext,
  p: { id?: string; data: EmployeeDraftData; currentStep: number;
    // Board 59c30760: the form says the work email is the one it filled in. The template and the name decide whether it is.
    workEmailGenerated?: boolean;
    // Activation asks for itself, after the attempted draft is saved.
    workEmailChecked?: boolean },
  outerTx?:Tx,
): Promise<{ id: string }> {
  assertAdmin(ctx);
  const currentStep = Math.min(Math.max(Math.trunc(p.currentStep) || 1, 1), 20);
  const run=async(tx:Tx)=>{
    // One draft's values: shared Access (an activation holding the exclusive lock keeps it). The draft row lock
    // serialises two saves of the same draft; a new draft is an insert. A held Employee ID is pinned, never claimed.
    await lockAccessConfigurationTx(tx,ctx.tenantId);
    // Board 59c30760: the work email template of the company this save is for (a held Employee ID pins the stored one) comes with the row.
    const posted=str(p.data.employment?.companyId),savedCompany=posted&&UUID_RE.test(posted)?posted:null;
    const asksWorkEmail=!p.workEmailChecked&&normalizeWorkEmail(p.data.profile?.primaryEmail)!=='';
    const [existing]=p.id?await tx.select({id:employeeDraft.id,companyId:employeeDraft.companyId,reservedEmployeeCode:employeeDraft.reservedEmployeeCode,data:employeeDraft.data,
      workEmailTemplate:asksWorkEmail?workEmailTemplateSql(sql`case when employee_draft.reserved_employee_code is not null then employee_draft.company_id else ${savedCompany}::uuid end`):sql<WorkEmailTemplateInForce|null>`null::jsonb`}).from(employeeDraft).where(and(eq(employeeDraft.id,p.id),eq(employeeDraft.tenantId,ctx.tenantId))).for('update'):[];
    if(p.id&&!existing)throw new DraftActivationValidationError('draft_unavailable',[]);
    let data =
      existing?.reservedEmployeeCode
        ? {
            ...p.data,
            profile: { ...(p.data.profile ?? {}), employeeCode: existing.reservedEmployeeCode },
            employment: { ...(p.data.employment ?? {}), companyId: existing.companyId ?? undefined },
          }
        : p.data;
    data=await draftCreationDefaultsTx(tx,ctx,data,existing?asData(existing.data):undefined);
    const label = draftLabel(data);
    const companyId = str(data.employment?.companyId) ?? null;
    // Only a new or changed address: a draft that shares one from before keeps it, and the rest of the draft is saved.
    let workEmail: { workEmailTemplateId: string } | null = null;
    if (asksWorkEmail && normalizeWorkEmail(data.profile?.primaryEmail) !== normalizeWorkEmail(existing ? asData(existing.data).profile?.primaryEmail : undefined)) {
      const template = existing ? existing.workEmailTemplate
        : savedCompany ? (await tx.execute<{ template: WorkEmailTemplateInForce | null }>(sql`select ${workEmailTemplateSql(sql`${savedCompany}::uuid`)} as template`))[0]?.template : null;
      workEmail = await claimWorkEmailTx(tx, ctx, { template, email: data.profile?.primaryEmail, fullName: data.profile?.fullName, generated: p.workEmailGenerated, except: { draftId: p.id } });
    }
    let id = p.id;
    if (id) {
      // RLS decides whether this row is even visible; `returning` tells us whether it applied.
      const updated = await tx
        .update(employeeDraft)
        .set({ label, companyId, data, currentStep, updatedAt: new Date() })
        .where(eq(employeeDraft.id, id))
        .returning({ id: employeeDraft.id });
      if (updated.length === 0) throw new DraftActivationValidationError('draft_unavailable',[]);
    } else {
      const [row] = await tx
        .insert(employeeDraft)
        .values({
          tenantId: ctx.tenantId,
          companyId,
          createdByPersonId: ctx.personId ?? null,
          label,
          data,
          currentStep,
        })
        .returning({ id: employeeDraft.id });
      id = row.id;
    }
    // One event per explicit save (the wizard saves on a button press, not on a keystroke), so the
    // audit trail records that a draft was worked on without recording what was typed into it.
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-draft',
      aggregateId: id,
      eventType: p.id ? 'employee-draft.updated' : 'employee-draft.created',
      actor: actorOf(ctx),
      payload: { currentStep, step: stepKey(currentStep), companyId, hasLabel: label !== '', ...workEmail },
    });
    await onboardingSyncDraftTx(ctx,tx,id,'save');
    return { id };
  };
  if (outerTx) return run(outerTx);
  if (!p.id) return withTenant(ctx, run);

  return queueDraftWrite(ctx.tenantId, () => withTenant(ctx, run));
}

/**
 * The Employee ID rule in force for one company RIGHT NOW (item bd271009).
 *
 * Read at every decision point rather than stored on the draft: an administrator may edit the setup
 * screen between a draft being saved and being created, and a remembered rule would let the wizard
 * promise a number the engine would not issue.
 */
export async function employeeIdRuleFor(ctx: SessionContext, companyId: string,outerTx?:Tx): Promise<EmployeeIdRule> {
  return resolveEmployeeIdRule(await listConfigs(ctx,undefined,outerTx), companyId);
}

/**
 * Is this Employee ID already taken? Powers the Create screen's on-blur look-ahead (item bd271009), so a
 * clash is named while HR is still in the field instead of at the final button.
 *
 * IT CONSULTS BOTH TABLES SINCE 06f0cb8f (`findEmployeeCodeClaim`): an ID held by an unfinished Draft is
 * taken, which is the whole point of holding it. `excludeDraftId` lets a draft ignore its own hold.
 *
 * ADVISORY ONLY. `hireEmployee`'s `assertEmployeeCodeUnique`, the reservation check inside
 * `createEmployeeDraftWithReservedCode`, and the two unique indexes remain the authority — this read can
 * go stale between the blur and the create, and is allowed to.
 */
export async function isEmployeeCodeTaken(
  ctx: SessionContext,
  raw: string,
  opts: { excludeDraftId?: string } = {},
): Promise<boolean> {
  const code = normalizeEmployeeCode(raw);
  if (!code) return false;
  return withTenant(
    ctx,
    async (tx) => (await findEmployeeCodeClaim(tx, ctx.tenantId, code, opts)) !== null,
  );
}

/**
 * Create the Draft and TAKE its Employee ID, in one transaction (item 06f0cb8f).
 *
 * This is the reporter's simplified first screen: four questions, then the record exists and its number
 * is theirs. Everything else — profile details, department, salary, bank — is filled in afterwards on the
 * continue form and checked at Activate.
 *
 * THE RULE IS RESOLVED FROM THE LIVE SETUP, exactly as `completeEmployeeDraft` has always done, and for
 * the same reason: a rule remembered on a draft would go stale the moment an administrator edited the
 * setup screen. That decision now happens HERE instead of at the end, which is the actual behaviour
 * change — the ID is judged, issued and held while HR is still looking at the form that asked for it.
 */
/** 06f0cb8f — how many taken running numbers the auto path will step over before giving up. Bounded so a
 *  namespace somebody is actively filling makes the create FAIL with a sentence rather than hang. */
const MAX_AUTO_CODE_SKIPS = 50;

export async function createEmployeeDraftWithReservedCode(
  ctx: SessionContext,
  p: {
    companyId: string;
    fullName: string;
    primaryEmail: string;
    employeeIdMode?: string;
    employeeCode?: string;
    /** Board 85115f2d — the Hiring Default Template to fill the draft in from. Absent: exactly the path without templates. */
    hiringTemplateId?: string;
    /** Board 59c30760: the form says the work email is the one it filled in. The template and the name decide whether it is. */
    workEmailGenerated?: boolean;
  },
): Promise<{ id: string; employeeCode: string }> {
  assertAdmin(ctx);
  const companyId = str(p.companyId);
  if (!companyId) throw new Error('Cannot create the employee record yet: company');

  const rule = await employeeIdRuleFor(ctx, companyId);
  let data: EmployeeDraftData = {
    profile: {
      fullName: str(p.fullName),
      primaryEmail: str(p.primaryEmail),
      employeeCode: str(p.employeeCode),
      employeeIdMode: str(p.employeeIdMode),
    },
    employment: { companyId },
  };
  // The client renders the same four rules; the client is not trusted, so re-run them here.
  const missing = missingToCreate(data, { employeeIdRule: rule });
  if (missing.length > 0) throw new Error(`Cannot create the employee record yet: ${missing.join(', ')}`);

  const decision = resolveEmployeeIdMode(rule, {
    chosen: str(p.employeeIdMode),
    hasCode: str(p.employeeCode) !== undefined,
  });
  const typedCode = str(p.employeeCode);
  // Same refusal `completeEmployeeDraft` has made since bd271009, moved to the screen that now asks:
  // HR typed an ID on purpose and must be told it will not be used, rather than have it quietly dropped.
  if (typedCode && decision.forcedBecause === 'manualNotAllowed') {
    throw new Error(
      `Employee ID "${typedCode}" was entered by hand, but the selected company's Employee ID Auto Running Number Setup does not allow manual entry. Remove it and the next running number will be issued automatically.`,
    );
  }

  return withTenant(ctx, async (tx) => {
    // Shared Access; the Workforce check joins it. Exclusivity used to be the only thing serialising "is this
    // Employee ID free across employments and drafts" with the reservation insert. The per-code claim lock from
    // 5001 (taken inside findEmployeeCodeClaim and held to commit) now does: a concurrent claimer of the same ID
    // waits, then sees this draft's reservation and gets the same refusal. A running number is issued under its
    // counter row lock, so two creates never take the same number, and employee_draft_reserved_code_uq remains.
    await lockAccessConfigurationTx(tx,ctx.tenantId);
    // Board 59c30760: the company's work email template, or null, comes with the permission. Then the address, before a number
    // is taken: a refusal leaves the counter alone, and without a template nothing more is asked.
    const workEmailTemplate = await assertWorkforceCompanyTx(tx,ctx,companyId,'maintain',workEmailTemplateSql(sql`${companyId}::uuid`));
    const workEmail = await claimWorkEmailTx(tx, ctx, { template: workEmailTemplate, email: data.profile?.primaryEmail, fullName: data.profile?.fullName, generated: p.workEmailGenerated });
    // Board 85115f2d — the template is judged and copied here, BEFORE a number is taken: a refused one leaves the
    // counter alone. What HR typed on this form is laid over the template's values.
    const template = p.hiringTemplateId ? await applyHiringTemplateTx(tx, ctx, { templateId: p.hiringTemplateId, companyId, typed: data }) : null;
    if (template) data = template.data;
    let code: string;
    let configId: string | null = null;
    let number: number | null = null;
    if (decision.mode === 'manual') {
      code = requireEmployeeCode(typedCode);
      const claim = await findEmployeeCodeClaim(tx, ctx.tenantId, code);
      if (claim === 'employment') throw new Error(`Employee ID "${code}" is already in use`);
      if (claim === 'draft') throw new Error(`Employee ID "${code}" is reserved by a draft employee record`);
    } else {
      // Auto. The counter advances INSIDE this transaction, so a refusal further down rolls it back —
      // the same atomicity `hireEmployee` has always had, now anchored to Create instead of to the hire.
      // 06f0cb8f — THE AUTO BRANCH MUST ASK THE SAME QUESTION THE MANUAL ONE DOES.
      //
      // Found in verification. A running number and a hand-keyed code live in the same namespace: this
      // tenant has 22 employments at ISEDECOR numbered A0001..A0014 by hand plus assorted others, and a
      // company WITH a setup can still carry legacy codes from before it. So a counter sitting at 4 can
      // issue ABC0005 when an employment already holds ABC0005 — and because nothing checked, HR was shown
      // that number as "issued and reserved for you" and only found out at Activate, when hireEmployee's
      // own uniqueness check refused. The reservation was never usable and the work is lost late.
      //
      // Skipping a taken number is the right answer rather than failing: the counter is a sequence, gaps in
      // it are already accepted (see the release rule above), and the alternative is a create HR cannot
      // complete without an administrator editing the counter by hand. Bounded, because an unbounded loop
      // against a namespace someone is actively filling is how a create hangs instead of failing.
      let issued = await issueEmployeeCode(tx, ctx.tenantId, companyId);
      for (let attempt = 0; issued && attempt < MAX_AUTO_CODE_SKIPS; attempt += 1) {
        if ((await findEmployeeCodeClaim(tx, ctx.tenantId, issued.code)) === null) break;
        issued = await issueEmployeeCode(tx, ctx.tenantId, companyId);
        if (attempt === MAX_AUTO_CODE_SKIPS - 1 && issued && (await findEmployeeCodeClaim(tx, ctx.tenantId, issued.code)) !== null) {
          throw new Error(
            `The next ${MAX_AUTO_CODE_SKIPS} running numbers for this company are already taken by existing ` +
              `employees or draft records. Check the Employee ID Auto Running Number Setup — its counter is ` +
              `behind the IDs already in use.`,
          );
        }
      }
      if (issued) {
        ({ code, configId, number } = issued);
      } else {
        // A RACE, NOT THE NO-SETUP CASE. Auto mode is only reachable when a rule resolved with
        // `hasConfig` (see `resolveEmployeeIdMode`) — a company with no setup is forced to Manual and the
        // ID is required, which is bd271009's rule and is deliberately not relaxed here: falling silently
        // through to EMP-#### is where the unrecognised IDs used to come from. We land here only if the
        // setup was deactivated between reading the rule and opening this transaction. Issuing the legacy
        // number rather than throwing mirrors `hireEmployee`'s own fallback, so the outcome is an ID that
        // is merely unfashionable instead of a create that fails for reasons HR cannot see.
        // `reserved_config_id` stays null, and the release path reads that null to know it is
        // `tenant_counter` that has to be rolled back.
        const legacy = await issueLegacyEmployeeCode(tx, ctx.tenantId);
        code = legacy.code;
        number = legacy.number;
      }
    }
    data.profile!.employeeCode = code;
    Object.assign(data,await draftCreationDefaultsTx(tx,ctx,data));

    // `employee_draft_reserved_code_uq` (0415) is the race net the check above cannot be: two
    // administrators pressing Create on the same hand-keyed ID in the same second both pass the read and
    // serialize HERE. Caught so the loser gets the sentence the winner's clash would have given them,
    // rather than a raw 23505 — mirroring `isEmployeeCodeUniqueViolation` in core/org.ts.
    let row: { id: string };
    try {
      [row] = await tx
        .insert(employeeDraft)
        .values({
          tenantId: ctx.tenantId,
          companyId,
          createdByPersonId: ctx.personId ?? null,
          label: draftLabel(data),
          data,
          currentStep: 1,
          reservedEmployeeCode: code,
          reservedAt: new Date(),
          reservedConfigId: configId,
          reservedNumber: number,
        })
        .returning({ id: employeeDraft.id });
    } catch (e) {
      if (isReservedCodeUniqueViolation(e)) {
        throw new Error(`Employee ID "${code}" is reserved by a draft employee record`);
      }
      throw e;
    }

    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-draft',
      aggregateId: row.id,
      eventType: 'employee-draft.created',
      actor: actorOf(ctx),
      // The reserved code IS on the audit trail, unlike the rest of the payload: an Employee ID that
      // exists but belongs to nobody yet is exactly the thing somebody will later have to account for.
      payload: { companyId, reservedEmployeeCode: code, mode: decision.mode, hasLabel: true, ...(template ? { templateId: template.id } : {}), ...workEmail },
    });
    if (template) await recordHiringTemplateUseTx(tx, ctx, { template, companyId, draftId: row.id });
    await onboardingSyncDraftTx(ctx,tx,row.id,'save');
    return { id: row.id, employeeCode: code };
  });
}

export type EmployeeDraftDiscardResult = {
  draftId: string;
  reservedEmployeeCode: string | null;
  released: boolean;
  eventId: string;
};

export function discardEmployeeDraft(
  ctx: SessionContext, id: string, outerTx: Tx, options: { returnResult: true },
): Promise<EmployeeDraftDiscardResult>;
export function discardEmployeeDraft(ctx: SessionContext, id: string, outerTx?: Tx): Promise<void>;
/** Optional composition uses the caller's transaction without opening a savepoint. A captured result
 * identifies this native delete/event attempt; it is not proof of commit or a custody witness. */
export async function discardEmployeeDraft(
  ctx: SessionContext, id: string, outerTx?: Tx, options?: { returnResult: true },
): Promise<void | EmployeeDraftDiscardResult> {
  assertAdmin(ctx);
  const capture = options?.returnResult === true;
  if (capture && !outerTx) throw new Error('Draft discard result requires an enclosing transaction.');
  const accessBusy = new Error('Draft discard is waiting for Workforce access.');
  const run = async (tx: Tx): Promise<void | EmployeeDraftDiscardResult> => {
    await boundNativeOutcomeTransactionTx(tx);
    // Match create/save: authority precedes Onboarding's audit and case locks.
    // The closed delete port repeats this native barrier; taking it here prevents
    // a discard from holding audit custody while another writer holds authority.
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    const [row] = await tx
      .select({
        reservedEmployeeCode: employeeDraft.reservedEmployeeCode,
        reservedConfigId: employeeDraft.reservedConfigId,
        reservedNumber: employeeDraft.reservedNumber,
      })
      .from(employeeDraft)
      .where(eq(employeeDraft.id, id))
      .limit(1);
    await onboardingSyncDraftTx(ctx,tx,id,'discard');
    let deleted: { id: string }[];
    try {
      deleted = await tx.execute<{ id: string }>(sql`select id from app.native_employee_draft_discard_delete(${id}::uuid)`);
    } catch (error) {
      const { pgErrorChain } = await import('../lib/db-error');
      // Translate only this closed port's dedicated zero-DELETE refusal. Counter, audit and
      // authority errors retain their native meaning and escape the enclosing transaction.
      if (pgErrorChain(error).some(link => link.code === 'P0002' && link.message === 'Draft delete not found')) {
        throw new Error('Draft not found (or not visible).');
      }
      throw error;
    }
    if (deleted.length === 0) throw new Error('Draft not found (or not visible).');
    const released = row ? await releaseReservedNumber(tx, ctx.tenantId, row) : false;
    const event = {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-draft',
      aggregateId: id,
      eventType: 'employee-draft.discarded',
      actor: actorOf(ctx),
      // `released: false` on a draft that held a number is the GAP, recorded rather than hidden — it is
      // the answer to "why does the sequence skip 0042".
      payload: row?.reservedEmployeeCode
        ? { reservedEmployeeCode: row.reservedEmployeeCode, released }
        : {},
    };
    const eventId = capture ? await appendEvent(tx, event, { returnId: true }) : await appendEvent(tx, event);
    if (capture) {
      if (!eventId) throw new Error('Draft discard event reference missing.');
      return { draftId: deleted[0].id, reservedEmployeeCode: row?.reservedEmployeeCode ?? null, released, eventId };
    }
  };
  if (outerTx) return run(outerTx);
  return queueDraftWrite(ctx.tenantId, async () => {
    for (const backoff of [75, 200, 400, 800]) {
      let transactionLockFailure: unknown;
      try {
        return await withTenant(ctx, async tx => {
          // Give up the connection while another transaction holds the tenant fence.
          // The native port still checks policy generation and executes the delete.
          if (!await tryLockAccessConfigurationTx(tx, ctx.tenantId)) throw accessBusy;
          try {
            const result = await run(tx);
            // Seal this transaction's audit events inside the retried body (audit-chain commit seal migration), so a wait on the
            // tenant's audit-chain key still ends in an in-body lock failure that is retried, never at COMMIT.
            await tx.execute(sql`select app.domain_event_chain_flush(${ctx.tenantId}::uuid)`);
            return result;
          } catch (error) {
            // The effects (including Onboarding, number release and audit) all
            // belong to this transaction. Capture only a PostgreSQL lock failure
            // inside its body, so a commit or transport failure cannot trigger replay.
            if (pgSqlState(error) === '55P03') transactionLockFailure = error;
            throw error;
          }
        });
      } catch (error) {
        if (error !== accessBusy && (transactionLockFailure === undefined || error !== transactionLockFailure)) throw error;
        await delay(backoff);
      }
    }
    return withTenant(ctx, run);
  });
}

/**
 * Give a held number back — ONLY when it is still the tip of its sequence (item 06f0cb8f).
 *
 * THE TRADE-OFF, STATED PLAINLY, because the plan states it to the reporter in the same words: reserving
 * a number early can leave a GAP. If somebody else was created behind this draft, the number in front is
 * already on an employee and rolling the counter back would hand the NEXT hire an ID that exists. So the
 * rollback is conditional in SQL — `where current_running_number = reserved_number` — and any other case
 * simply leaves the gap. That is a documented cost, not a silent failure: the discard event records
 * `released: false`.
 *
 * Returns whether the number was actually given back.
 */
async function releaseReservedNumber(
  tx: Tx,
  tenantId: string,
  r: { reservedEmployeeCode: string | null; reservedConfigId: string | null; reservedNumber: number | null },
): Promise<boolean> {
  if (!r.reservedEmployeeCode || r.reservedNumber == null) return false;
  if (r.reservedConfigId) {
    // Row-locked so a concurrent issue cannot slip between the read and the write and be un-issued.
    const rolled = await tx
      .update(employeeIdConfig)
      .set({
        currentRunningNumber: sql`${employeeIdConfig.currentRunningNumber} - ${employeeIdConfig.increment}`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(employeeIdConfig.id, r.reservedConfigId),
          eq(employeeIdConfig.tenantId, tenantId),
          eq(employeeIdConfig.currentRunningNumber, r.reservedNumber),
        ),
      )
      .returning({ id: employeeIdConfig.id });
    return rolled.length > 0;
  }
  // The legacy per-tenant EMP-#### counter (core/comp.ts). Same shape, same condition: only at the tip.
  const rolled = await tx
    .update(tenantCounter)
    .set({ value: sql`${tenantCounter.value} - 1` })
    .where(
      and(
        eq(tenantCounter.tenantId, tenantId),
        eq(tenantCounter.kind, 'employee_code'),
        eq(tenantCounter.value, r.reservedNumber),
      ),
    )
    .returning({ tenantId: tenantCounter.tenantId });
  return rolled.length > 0;
}

/** Save exactly this caller's input under the Draft lock, then activate in an inner savepoint.
 * Business failure rolls back all activation owners while committing the attempted Draft for reopening.
 * Throw only AFTER the outer save commits; a failed savepoint rollback aborts the outer transaction. */
export async function saveAndCompleteEmployeeDraft(ctx:SessionContext,p:{id?:string;data:EmployeeDraftData;currentStep:number;workEmailChecked?:boolean},outerTx?:Tx):Promise<{employmentId:string}> {
  // The work email is judged once, by the activation below, so a taken one keeps the attempted Draft like any other refusal.
  p={...structuredClone(p),workEmailChecked:true};ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  if(!(ctx.roles??[]).some(role=>role==='super_admin'||role==='hr_admin'))throw new DraftActivationValidationError('permission',[]);
  if(p.id&&!UUID_RE.test(p.id))throw new DraftActivationValidationError('draft_unavailable',[]);
  const run=async(tx:Tx)=>{
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    // saveEmployeeDraft acquires and retains this exact row's lock before pinning or saving input.
    const saved=await saveEmployeeDraft(ctx,p,tx);
    // Explicit custody owns the whole transaction: no activation savepoint may hide a failure or
    // give the native rows/event a subtransaction xmin instead of its top-level receipt witness.
    if(outerTx)return {ok:true as const,value:await completeEmployeeDraftTx(tx,ctx,saved.id)};
    try {
      const value=await tx.transaction(activationTx=>completeEmployeeDraftTx(activationTx,ctx,saved.id));
      return {ok:true as const,value};
    } catch(error) {
      // Drizzle rolls back the activation savepoint before this catch executes. No business write
      // survives a typed refusal or a late SQL/audit failure; only the saved Draft remains available.
      return {ok:false as const,error};
    }
  };
  // Default wizard behaviour still commits the attempted Draft after a failed activation savepoint.
  // An enclosing Assistant custody owner instead throws before its top-level transaction can commit.
  const outcome=outerTx?await run(outerTx):await withTenant(ctx,run);
  if(!outcome.ok)throw outcome.error;
  return outcome.value;
}

/** Exact native initial facts, excluding generated IDs, audit timestamps and speculative counters.
 * Every supported activation owner below uses the supplied Tx: hire/assignment/tax/compensation/leave,
 * Draft save/delete and audit/outbox rows. No provider/network/file effect is invoked. Rollback leaves
 * normal database sequence gaps possible, but no business row/event or ID reservation is committed. */
export type EmployeeDraftActivationPreview={
 compensation:{basicSalary:string;monthlyAllowance:string;currency:string;payMode:string;paymentTerm:string;rateAmount:string|null;validFrom:string;remarks:string|null};
 openingLeaveGrants:{leaveTypeId:string;code:string;name:string;entryType:string;days:string;effectiveOn:string}[];
};
export async function previewSavedEmployeeDraftActivationTx(tx:Tx,supplied:SessionContext,p:{id:string;data:EmployeeDraftData;currentStep:number}):Promise<EmployeeDraftActivationPreview>{
 const ctx={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(g=>({...g}))};
 // Configuration and retained source locks precede the rollback-only savepoint, so they survive it.
 await tx.execute(sql`select app.access_configuration_write_lock()`);await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);await lockAccessConfigurationWriteTx(tx,ctx.tenantId);await lockLabelCriteriaTx(tx,ctx.tenantId);
 const [draft]=await tx.select({id:employeeDraft.id}).from(employeeDraft).where(and(eq(employeeDraft.id,p.id),eq(employeeDraft.tenantId,ctx.tenantId))).for('update');if(!draft)throw new DraftActivationValidationError('draft_unavailable',[]);
 const lifecycle=await onboardingDraftActivationContextTx(ctx,tx);if(lifecycle.willSynchronize)throw new DraftActivationValidationError('invalid_data',[]);
 await tx.execute(sql`savepoint ai_employee_draft_activation_preview`);
 try{
  const done=await saveAndCompleteEmployeeDraft(ctx,p,tx);
  const compensationRows=await tx.execute<EmployeeDraftActivationPreview['compensation']>(sql`select basic_salary as "basicSalary",monthly_allowance as "monthlyAllowance",currency,pay_mode as "payMode",payment_term as "paymentTerm",rate_amount as "rateAmount",valid_from::text as "validFrom",remarks from compensation where tenant_id=${ctx.tenantId}::uuid and employment_id=${done.employmentId}::uuid and valid_to is null and superseded_at is null`);if(compensationRows.length!==1)throw new DraftActivationValidationError('payroll_invalid',[]);
  const grantRows=await tx.execute<EmployeeDraftActivationPreview['openingLeaveGrants'][number]>(sql`select l.leave_type_id as "leaveTypeId",t.code,t.name,l.entry_type::text as "entryType",l.days,l.effective_on::text as "effectiveOn" from leave_ledger l join leave_type t on t.id=l.leave_type_id and t.tenant_id=l.tenant_id where l.tenant_id=${ctx.tenantId}::uuid and l.employment_id=${done.employmentId}::uuid order by l.leave_type_id,l.entry_type,l.effective_on,l.days`);
  return{compensation:{...compensationRows[0]},openingLeaveGrants:Array.from(grantRows).map(row=>({...row}))};
 }finally{
  await tx.execute(sql`rollback to savepoint ai_employee_draft_activation_preview`);
  await tx.execute(sql`release savepoint ai_employee_draft_activation_preview`);
 }
}

/** Activate one locked Draft through canonical owners in a single explicit transaction.
 * A validation/reference/owner/derived-tax/audit failure rolls back every write and keeps the held code.
 * Concurrent or repeated attempts see the removed Draft and refuse rather than creating another employee.
 */
export async function completeEmployeeDraft(
  ctx: SessionContext,
  id: string,
): Promise<{ employmentId: string }> {
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  if(!(ctx.roles??[]).some(role=>role==='super_admin'||role==='hr_admin'))throw new DraftActivationValidationError('permission',[]);
  if(!UUID_RE.test(id))throw new DraftActivationValidationError('draft_unavailable',[]);
  return withTenant(ctx,tx=>completeEmployeeDraftTx(tx,ctx,id));
}

async function completeEmployeeDraftTx(tx:Tx,ctx:SessionContext,id:string):Promise<{employmentId:string}> {
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  await tx.execute(sql`select app.access_configuration_write_lock()`);
  await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
  await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
  const [draft]=await tx.select().from(employeeDraft).where(and(eq(employeeDraft.id,id),eq(employeeDraft.tenantId,ctx.tenantId))).for('update');
  if(!draft)throw new DraftActivationValidationError('draft_unavailable',[]);
  const data=activationData(draft.data);

  // da7463b4 — "SAME AS PERMANENT ADDRESS" IS RE-APPLIED HERE, ON THE SERVER, and that is the point of
  // it. The wizard applies the same function as the form is typed so the screen shows what is stored;
  // this call makes the SERVER the authority, so a draft blob that was hand-edited (or written by an
  // older build) to hold a ticked flag beside a diverged correspondence address activates as the flag
  // says, not as the stale copy says. Idempotent by construction — see `withSameAsPermanent`.
  const p = withSameAsPermanent(data.profile);
  const e = data.employment ?? {};
  const s = data.statutory ?? {};
  const pay = data.payroll ?? {};

  // ── Employee ID (item bd271009, reshaped by 06f0cb8f) ──────────────────────────────────────────
  // A RESERVED DRAFT'S ID IS SETTLED. It was judged against the live setup at Create, issued, and has
  // been held on the row ever since — so it is used verbatim and the numbering rule is NOT consulted
  // again. Re-resolving it here is what would break the reporter's guarantee: an administrator editing
  // the setup between Create and Activate could otherwise change, or refuse, an ID HR has already been
  // shown and may already have printed on an offer letter.
  //
  // A DRAFT WITH NO RESERVATION — every draft written before this item, including the one sitting on
  // production — still takes the bd271009 path below, unchanged, so it activates exactly as it always
  // would have. That is why this is a fork and not a replacement.
  const chosenCompanyId = str(e.companyId);
  const reservedCode = str(draft.reservedEmployeeCode ?? undefined);
  const rule = !reservedCode && chosenCompanyId ? await employeeIdRuleFor(ctx, chosenCompanyId,tx) : null;

  // The client renders the same rules, but the client is not trusted: re-run them here. BOTH rules run —
  // the four Create fields and everything Activate needs — so nothing that used to be checked before an
  // employee existed has stopped being checked. The Employee ID is judged only when it is not already
  // held AND a company is known: demanding an ID before the company that decides its rule has been
  // chosen would report a fault the reporter cannot act on.
  const judgeTheId = !reservedCode && chosenCompanyId !== undefined;
  const missing = [
    ...missingToCreate(data, judgeTheId ? { employeeIdRule: rule } : {}),
    ...missingForCreation(data),
  ];
  // r393 (685d2380 step 2) — the Payment Method refusals are TYPED, and they are raised ahead of the
  // generic list so the caller gets the same error the record's own select would give. `missingByTab`
  // names the bank gap on the Payroll tab with the SAME predicate (`paymentMethodBank`), so on the screen
  // this can only fire for a blob that was never shown there.
  const paymentMethod = str(pay.paymentMethod);
  if (paymentMethod !== undefined && !isPaymentMethod(paymentMethod)) {
    throw new DraftPayrollSetupError('payment_method_invalid');
  }
  if (paymentMethod === 'bank_transfer' && bankTransferLacksBank(s)) throw new MissingBankForTransferError();
  // r393 (685d2380 step 3a) — A TICKED CUSTOM HOLDER BOX WITH NOTHING IN IT, refused with the SAME typed
  // error `pack.statutory.setBank` throws. That setter can only run once the statutory row exists, which is
  // after `hireEmployee` has written within the activation transaction, so its refusal is provoked HERE, where nothing has been written yet.
  // `missingByTab` names the same gap on the Bank & Statutory tab (`customHolderName` / `customHolderId`).
  const holder = draftCustomHolder(s);
  const [holderGap] = customHolderGaps(holder);
  if (holderGap) throw new IncompleteCustomHolderError(holderGap);
  const holderOn = holder.enableCustomHolderName || holder.enableCustomHolderId;
  if(missing.length>0) {
    const fields:DraftActivationProblem['fields']=[];
    for(const [tab,names] of Object.entries(missingByTab(data)))for(const field of names)
      if((DRAFT_ACTIVATION_FIELDS_BY_TAB[tab as DraftTabKey] as readonly string[]).includes(field))fields.push({tab:tab as DraftTabKey,field:field as DraftActivationField});
    for(const field of missingToCreate(data,judgeTheId?{employeeIdRule:rule}:{}))fields.push({tab:field==='company'?'job':'profile',field:field as DraftActivationField});
    throw new DraftActivationValidationError('required_fields',fields);
  }

  const companyId = chosenCompanyId!;
  if(!UUID_RE.test(companyId))throw new DraftActivationValidationError('company_unavailable',[{tab:'job',field:'company'}]);
  if(draft.companyId && draft.companyId!==companyId)throw new DraftActivationValidationError('company_changed',[{tab:'job',field:'company'}]);
  // Join the Criteria owner before company/reference locks; hireEmployee reuses this transaction.
  await lockLabelCriteriaTx(tx,ctx.tenantId);
  const [companyRow]=await tx.select({country:company.country,archivedAt:company.archivedAt,workEmailTemplate:workEmailTemplateSql(sql`${companyId}::uuid`)}).from(company)
    .where(and(eq(company.id,companyId),sql`app.is_admin_for(${company.id})`)).for('share');
  if(!companyRow || companyRow.archivedAt)throw new DraftActivationValidationError('company_unavailable',[{tab:'job',field:'company'}]);
  // Board 59c30760: a new employee gets an address nobody has, however long ago the draft was saved. The draft itself holds it.
  await claimWorkEmailTx(tx,ctx,{template:companyRow.workEmailTemplate,email:p.primaryEmail,fullName:p.fullName,except:{draftId:id}});

  // r393 (685d2380 step 2) — THE PAYROLL POLICY, judged before anything is created (see
  // DraftPayrollSetupError). ONLY WHERE PAYROLL IS SWITCHED ON for this company: the Payroll tab does not
  // show the picker otherwise ("It appears only where Payroll is switched on"), so a policy stored while it
  // was on is IGNORED rather than refused — refusing would hold Activate back over a field HR cannot see,
  // let alone clear — and the employee activates on the Monthly default, exactly as one with no pick.
  // A service asks the STRICT form: an entitlements outage must surface as an error, never read as
  // "payroll off" and silently drop the HR-chosen policy (test/module-catalog-drift.test.ts).
  const payrollOn = isModuleEnabled(ctx, 'payroll', companyId);
  const policyId = payrollOn ? str(pay.payrollPolicyId) : undefined;
  if (policyId !== undefined) {
    const policy = UUID_RE.test(policyId) ? await getPolicy(ctx, policyId,tx,true) : null;
    if (!policy) throw new DraftPayrollSetupError('policy_not_found');
    if (policy.companyId !== companyId) throw new DraftPayrollSetupError('policy_other_company');
    if (policy.status !== 'active') throw new DraftPayrollSetupError('policy_inactive');
  }
  const hiredOn = str(e.hiredOn)!;
  if (!(employmentTypeEnum.enumValues as readonly string[]).includes(str(e.employmentType)!)) {
    throw new DraftActivationValidationError('invalid_data', [{ tab: 'job', field: 'employmentType' }]);
  }

  const decision = resolveEmployeeIdMode(rule, {
    chosen: p.employeeIdMode,
    hasCode: str(p.employeeCode) !== undefined,
  });
  const typedCode = str(p.employeeCode);
  // "Allow manual override" is OFF for this company's setup — obeyed for the first time (the switch has
  // been stored and displayed since 0261 and read by nothing). Refusing LOUDLY rather than quietly
  // dropping the typed value: HR typed an ID on purpose and must be told it will not be used.
  if(!reservedCode && typedCode && decision.forcedBecause==='manualNotAllowed')throw new DraftActivationValidationError('employee_code_not_allowed',[{tab:'profile',field:'employeeCode'}]);
  // The held code, NEVER blank — handing `hireEmployee` an empty value would run the generator and
  // advance the counter a second time, giving the employee a different ID from the one that has been
  // reserved for them since Create. On an unreserved (pre-06f0cb8f) draft the bd271009 rule still
  // decides: in Auto mode we send NO code, so `hireEmployee` runs the generator, and a code left behind
  // by someone who switched Manual → Auto is ignored rather than used.
  const employeeCodeToIssue = reservedCode ?? (decision.mode === 'manual' ? typedCode : undefined);
  if(employeeCodeToIssue)try{requireEmployeeCode(employeeCodeToIssue);}catch{throw new DraftActivationValidationError('employee_code_invalid',[{tab:'profile',field:'employeeCode'}]);}

  // Board 2c1b2fba — the ASSIGNMENT's single cost centre is the allocation's only row when that row is 100%
  // (today's behaviour, and what Payroll's filter, the Personnel export and analytics read); otherwise none.
  const assignmentCostCenterId=draftAssignmentCostCenter(data);
  // Lock selected references; canonical shared-label eligibility remains the authority.
  const references=[['department',str(e.departmentId),department,'department'],['position',str(e.positionId),position,'position'],['cost_center',assignmentCostCenterId,costCenter,'costAllocation']] as const;
  for(const [kind,referenceId,table,field] of references) {
    if(!referenceId)continue;
    if(!UUID_RE.test(referenceId))throw new DraftActivationValidationError('reference_invalid',[{tab:'job',field}]);
    const [reference]=await tx.select({id:table.id}).from(table).where(and(eq(table.id,referenceId),eq(table.tenantId,ctx.tenantId),isNull(table.archivedAt))).for('share');
    if(!reference || !(await labelUsableByCompany(tx,ctx.tenantId,kind,referenceId,companyId)))throw new DraftActivationValidationError('reference_invalid',[{tab:'job',field}]);
  }
  const gradeId=str(e.gradeId),managerId=str(e.reportingManagerEmploymentId);
  if(gradeId) {
    if(!UUID_RE.test(gradeId))throw new DraftActivationValidationError('reference_invalid',[{tab:'job',field:'grade'}]);
    const [grade]=await tx.select({id:jobGrade.id}).from(jobGrade).where(and(eq(jobGrade.id,gradeId),eq(jobGrade.tenantId,ctx.tenantId),isNull(jobGrade.archivedAt))).for('share');
    if(!grade)throw new DraftActivationValidationError('reference_invalid',[{tab:'job',field:'grade'}]);
  }
  if(managerId) {
    if(!UUID_RE.test(managerId))throw new DraftActivationValidationError('reference_invalid',[{tab:'job',field:'reportingManager'}]);
    const [manager]=await tx.select({id:employment.id}).from(employment).where(and(eq(employment.id,managerId),eq(employment.tenantId,ctx.tenantId))).for('share');
    if(!manager)throw new DraftActivationValidationError('reference_invalid',[{tab:'job',field:'reportingManager'}]);
  }


  // The company's country pack owns the IC rules (ADR-0080 D1/D6) — resolved from the COMPANY, never
  // from a hardcoded jurisdiction, and fail-loud when the country resolves nothing.
  const country=companyRow.country;
  const pack = requirePackFor(country);
  if ((str(p.nationality)||[p.passportNumber,p.passportIssueDate,p.passportExpiryDate,p.passportIssuingCountry,p.passportIssuingCountryCode,p.passportRemark].some(value=>str(value)))&&!pack.statutory.validatePassport({personId:ctx.personId??"00000000-0000-0000-0000-000000000000",...p},p.nationality))throw new DraftActivationValidationError("profile_invalid",[{tab:"profile",field:"passport"}]);
  const icNumber = str(p.icNumber);
  // Optional (item e3ce0d4d — a non-Malaysian passport holder has no IC) but validated when supplied,
  // because an invalid IC stored now is a payroll fault later.
  if (icNumber && !pack.statutory.validateIC(icNumber))throw new DraftActivationValidationError('profile_invalid',[{tab:'profile',field:'icNumber'}]);

  const nationality = str(p.nationality);

  // ── The EPF election and the income tax residency, judged BEFORE anything is created (r393, 685d2380
  // step 3b) ───────────────────────────────────────────────────────────────────────────────────────
  // The draft's raw box strings go through the SAME `mapEpfUiMode` the Active statutory action calls
  // (percent → decimal, ringgit unscaled, blank → null, unused boxes nulled), and the result is asked of the
  // pack's OWN rule, `validateEpfElection` — the one `pack.statutory.set` applies below. That writer can only
  // run after `hireEmployee` has written within the activation transaction, so a below-floor rate, a rate over 100%, a negative amount, a
  // manual category with no figure or no reason is refused HERE, with the same `InvalidEpfElectionError`,
  // while nothing has been written. `str()` trims, so a blank or whitespace box is null, never 0.
  const epfElection: EpfElectionFields = mapEpfUiMode(
    str(s.epfMode),
    str(s.epfEmployeeRate),
    str(s.epfEmployerRate),
    str(s.epfEmployeeAmount),
    str(s.epfEmployerAmount),
    str(s.epfManualReason),
  );
  pack.statutory.validateEpfElection(epfElection);
  // The residency: an explicit `taxResidency` wins; a pre-r393 draft's `isResident` is mapped forward only
  // when there is none (`draftTaxResidency`, the function the tab's select shows). "Not subject to income
  // tax" makes it moot, exactly as on the record, so it is neither judged nor moved off the hire default.
  const taxNone = (s.taxCategory ?? '').trim() === 'none';
  const residency = draftTaxResidency(s);
  const explicitResidency = str(s.taxResidency) !== undefined;
  if (!taxNone && pack.client.statutory.draftTaxResidencyGap?.(residency, draftEpfCitizenship(s.epfCitizenship))) {
    const known = (pack.client.payroll.taxSelectionSchemes ?? []).includes(residency ?? '');
    throw new DraftStatutorySetupError(known ? 'tax_residency_citizenship' : 'tax_residency_invalid');
  }

  // ── The family, judged BEFORE anything is created (item 759dfc7d) ───────────────────────────────
  // `materialiseDependents` needs the PERSON written by `hireEmployee` in this transaction. So every refusal the dependent writer is capable of has to be provoked HERE, while the
  // cost of one is still nothing: a gender outside the set, a relationship that is neither built-in nor
  // an active catalog option, a relief share that is neither 100 nor 50. The name / relationship /
  // date-format rules were already covered by `missingForCreation` above — between the two, nothing the
  // writer can reject survives to the far side of the hire.
  const family = draftFamilyToDependents(data);
  await assertDependentsValid(ctx, family,tx);

  // ── Board 2c1b2fba — the new sections, judged BEFORE anything is created ──────────────────────────
  // `missingForCreation` above already refused every shape gap (names, dates, percentages, one Primary, one
  // Highest, overlaps, bounds). What needs the database is asked of the owners' own validators here, so a refusal
  // names the right tab while nothing exists; the single transaction is still the guarantee that a later owner
  // refusal leaves nothing behind and the held Employee ID with the draft.
  const contacts = draftEmergencyContacts(data).map(draftContactInput);
  for (const contact of contacts) await validateEmergencyContactInputTx(tx, null, contact);
  const qualifications = draftQualifications(data).map(draftQualificationInput);
  for (const qualification of qualifications) await validateQualificationInputTx(tx, qualification);
  const allocationRows = draftCostAllocations(data).map((r) => ({ costCenterId: (r.costCenterId ?? '').trim(), percentage: (r.percentage ?? '').trim() }));
  for (const row of allocationRows) {
    // The allocation owner parses ids with zod's strict uuid; ask the same question here, before the hire.
    if (!z.uuid().safeParse(row.costCenterId).success) throw new DraftActivationValidationError('reference_invalid', [{ tab: 'job', field: 'costAllocation' }]);
    const [active] = await tx.select({ id: costCenter.id }).from(costCenter).where(and(eq(costCenter.id, row.costCenterId), eq(costCenter.tenantId, ctx.tenantId), isNull(costCenter.archivedAt))).for('share');
    if (!active || !(await labelUsableByCompany(tx, ctx.tenantId, 'cost_center', row.costCenterId, companyId)))
      throw new DraftActivationValidationError('reference_invalid', [{ tab: 'job', field: 'costAllocation' }]);
  }
  // Pay items appear only where Payroll is switched on and are IGNORED otherwise (the Payroll policy rule above).
  const payItems = payrollOn ? draftPayItems(data).map((it) => draftPayItemInput(it, hiredOn)) : [];
  if (payItems.length) {
    const ids = [...new Set(payItems.map((it) => it.componentId))];
    if (ids.some((componentId) => !UUID_RE.test(componentId))) throw new DraftActivationValidationError('payroll_invalid', [{ tab: 'payroll', field: 'payItems' }]);
    const components = await tx.select({ id: payComponent.id, code: payComponent.code, pendingInputKind: payComponent.pendingInputKind, appliedCompanyIds: payComponent.appliedCompanyIds, archivedAt: payComponent.archivedAt })
      .from(payComponent).where(and(eq(payComponent.tenantId, ctx.tenantId), inArray(payComponent.id, ids)));
    for (const componentId of ids) {
      const component = components.find((c) => c.id === componentId);
      if (!component || component.archivedAt || !payComponentAppliesToCompany(component, companyId)) throw new DraftActivationValidationError('payroll_invalid', [{ tab: 'payroll', field: 'payItems' }]);
      assertPayComponentReady(component);
    }
  }
  const photo = await draftPhotoForActivationTx(tx, ctx, id);
  if (photo) {
    try { assertValidPhoto(photo.mimeType, photo.content); } catch { throw new DraftPhotoError('invalid'); }
  }
  // The starting organisation labels, judged by `hireEmployee` against their catalogs before its row is written.
  const employmentInformation = Object.fromEntries(DRAFT_ORG_LABEL_FIELDS.flatMap((field) => {
    const value = str(e[field]);
    return value ? [[field, value]] : [];
  })) as Partial<Record<(typeof DRAFT_ORG_LABEL_FIELDS)[number], string>>;

  // Board 2c1b2fba — bank payee residency (judged by `missingByTab`: one of the two choices) and the declared
  // child-relief grid, carried only while the mode is "Auto (from table)", the grid the record shows.
  const payeeResidencyRaw = str(s.bankPayeeResidency);
  const payeeResidency = payeeResidencyRaw === 'resident' || payeeResidencyRaw === 'non_resident' ? payeeResidencyRaw : undefined;
  const childReliefGrid = (s.childReliefMode ?? '').trim() === 'auto_table' ? (draftChildReliefTable(s) ?? undefined) : undefined;
  const types = await listLeaveTypes(ctx,{},tx);
  const { employmentId, personId } = await hireEmployee(ctx, {
    // r393 (685d2380 step 3b) — the hire-time selection takes only resident / non_resident; an incentive
    // scheme starts as resident (it IS a resident category) and is moved onto its scheme by the scoped tax
    // write below. A pre-r393 draft reads exactly as before: isResident 'no' ⇒ non_resident.
    initialTaxScheme:residency==='non_resident'?'non_resident':'resident',
    // 35b7af0a group 8 — the nationality is seeded on the person HERE, at creation, because everything
    // downstream keys on it: the Personnel screen decides NRIC-vs-passport from `person.nationality`, and
    // before this the wizard left it NULL, so a hire it created showed NO Identity No card at all and the
    // number it had just collected was invisible until somebody set a nationality by hand. Undefined on a
    // draft saved before this change ⇒ null ⇒ byte-identical to what the wizard always did.
    person: {
      fullName: str(p.fullName)!,
      primaryEmail: str(p.primaryEmail)!,
      phone: str(p.phone),
      nationality,
    },
    // The ID the draft has been holding since Create (item 06f0cb8f) — so the counter does NOT advance
    // again here, and the employee gets the number HR was promised. On an unreserved pre-06f0cb8f draft
    // this is bd271009's answer instead, and blank ⇒ hireEmployee generates the next code, which is that
    // item's rule that such a draft consumes no Employee ID until this call.
    employeeCode: employeeCodeToIssue,
    // Without this the two-table uniqueness check would refuse the activation on the grounds that the ID
    // is taken — by the very draft being activated.
    fromEmployeeDraftId: reservedCode ? id : undefined,
    companyId,
    departmentId: str(e.departmentId)!,
    positionId: str(e.positionId),
    costCenterId: assignmentCostCenterId,
    gradeId: str(e.gradeId) ?? null,
    // Board 2c1b2fba — starting values on the hired employment row (and so in `employment.hired`).
    ...(Object.keys(employmentInformation).length ? { employmentInformation } : {}),
    reportingManagerEmploymentId: str(e.reportingManagerEmploymentId),
    employmentType: (str(e.employmentType) ?? 'full_time') as 'full_time' | 'part_time' | 'contract' | 'intern',
    hiredOn,
    // r392 (685d2380 step 1) — NOT the stored box any more for every type. `draftProvisionalEndOn` is the
    // SAME function the Employment tab's read-only "Probation ends on" line renders, so the date HR saw is
    // the date this employee gets: full_time → Group Join Date + Probation Period (a pre-r392 draft with no
    // period keeps its stored date); part_time → null whatever is stored; contract / intern → the stored
    // Contract / Internship End Date. Its format was already judged by `missingForCreation` above.
    provisionalEndOn: draftProvisionalEndOn(e).date,
    grantLeaveTypes: types
      .filter((t) => STANDING_GRANTS.has(t.code))
      .map((t) => ({ id: t.id, code: t.code, yearCycleOverride: t.yearCycleOverride })),
  },tx);

  // r393 (685d2380 step 3a) — the four holder keys decide whether a statutory row is created ONLY through
  // their effective value: an un-ticked box is not carried anywhere, so it must not conjure a row either
  // (an absent tick is what every draft before this change has). A ticked one needs the row, because
  // `setBank` below refuses without one.
  //
  // r393 (685d2380 step 3b) — the five EPF box keys likewise count only through what the category USES: a
  // rate left in a box after switching to Auto lands nowhere (`mapEpfUiMode` nulls it), so it must not
  // conjure a row on its own.
  if (icNumber || hasAnyStatutory(withoutChildReliefGrid(withoutUnusedEpfBoxes(withoutCustomHolder(s), epfElection))) || holderOn || childReliefGrid !== undefined) {
    const currentStatutory=s.subjectToSkbbk===undefined?await pack.statutory.get(ctx,personId,tx):null;
    await pack.statutory.set(ctx, {
      personId,
      // Item 35524d1f — null, not ''. The setter used to reject a blank IC, so a draft carrying any statutory
      // detail (an EPF number, a bank account) but no Identity No failed HERE, after hireEmployee had already
      // written the employee in this transaction. Nothing in the wizard marks Identity No required, and e3ce0d4d made it
      // optional for passport holders; the statutory row is now stored with a null IC instead.
      icNumber: icNumber ?? null,
      epfNumber: str(s.epfNumber),
      // 35b7af0a group 8 — the SAME IC-derived default `setStatutoryAction` applies on the Personnel card
      // (PERKESO registers locals under their MyKad). It lives in the WRITER, not only in the shared field
      // group, because the group's controlled mode DISPLAYS a default without committing it: an HR user who
      // never touches the box would otherwise create a hire showing a SOCSO number and storing none. Group 7
      // could not do this at all — the default keys on nationality and the wizard did not collect one.
      socsoNumber: pack.statutory.defaultSocsoEisNumber({
        socsoNumber: str(s.socsoNumber),
        icNumber,
        nationality,
      }),
      taxNumber: str(s.taxNumber),
      taxCategory: numOrUndef(s.taxCategory),
      ...(!['','1','2','3'].includes(s.taxCategory??'')?{taxCircumstance:s.taxCategory}:{}),
      numChildren: numOrUndef(s.numChildren),
      // 35b7af0a group 7 — the wizard now sends the CATEGORY, matching the Personnel screen and item
      // a7271737's consolidation. setStatutoryProfileMY derives the legacy booleans from it.
      //
      // BACK-COMPAT, and it is the whole reason this is not a one-line swap: a draft saved BEFORE this
      // change carries the legacy `eisEligible: 'yes' | 'no'` and no categories at all. Map it forward
      // so that draft still creates exactly the employee it always would have — 'no' is the scheme off,
      // anything else is the automatic derivation, which is what boolOrUndef(...)===false meant.
      socsoCategory: str(s.socsoCategory) as 'auto' | 'first' | 'second' | 'none' | undefined,
      eisCategory:
        (str(s.eisCategory) as 'auto' | 'none' | undefined) ??
        (boolOrUndef(s.eisEligible) === false ? 'none' : undefined),
      // Board f9b437f4 — "Date first registered with PERKESO". Blank or absent (a draft saved before this field) is no
      // date: the setter keeps what is stored, which for a new person is nothing, and the payroll estimates it. The
      // setter refuses a date that is not real or after today, inside this transaction, so nothing is created.
      perkesoFirstRegisteredOn: str(s.perkesoFirstRegisteredOn),
      // Board f9b437f4 revision 3 — "Malaysian Permanent Resident". Blank or absent (a draft saved before this field) is
      // not sent: the setter keeps what is stored, which for a new person is No.
      socsoEisPermanentResident: boolOrUndef(s.socsoEisPermanentResident),
      // r393 (685d2380 step 3b) — the legacy mirror of the residency, from the effective value: every choice
      // but Non-Resident is resident (the setter's own rule for the scoped column). A pre-r393 draft's
      // `isResident` maps to the same boolean it always did; no residency at all stays undefined (⇒ true).
      isResident: residency === undefined ? undefined : residency !== 'non_resident',
      epfCitizenship: draftEpfCitizenship(s.epfCitizenship),
      // r393 (685d2380 step 3b) — "Subject to SKBBK". Absent ⇒ undefined ⇒ the setter's false, the column
      // default for a new employee, so a draft saved before this change is unchanged.
      subjectToSkbbk: boolOrUndef(s.subjectToSkbbk)??currentStatutory?.subjectToSkbbk,
      // a72610af — the EPF CATEGORY, through the same mapper the Personnel statutory action uses, and
      // (r393, 685d2380 step 3b) WITH the rate and amount boxes and the reason: `epfElection` above, already
      // judged by the pack's own rule before `hireEmployee`, so the setter cannot refuse it here.
      //
      // ⚠️ RETIRED, NOT DELETED (r393): this call used to read
      //     `...mapEpfUiMode(epfUiModeNeedsAmount(str(s.epfMode)) ? 'auto' : str(s.epfMode), null, null, null, null, null)`
      // — no rates, no amounts, and a manual category silently DOWNGRADED to Auto, because the only judge of
      // a figure ran after the employee existed and a refusal there would strand a half-activated hire. With
      // `validateEpfElection` asked first, the downgrade would now only hide a choice HR made on purpose.
      ...epfElection,
      // a72610af — the four employer-bears switches. Absent ⇒ undefined ⇒ the writer's `?? false`, which
      // is the column default, so a draft saved before this change creates a byte-identical employee.
      employerBearsEpf: boolOrUndef(s.employerBearsEpf),
      employerBearsSocso: boolOrUndef(s.employerBearsSocso),
      employerBearsEis: boolOrUndef(s.employerBearsEis),
      employerBearsSkbbk: boolOrUndef(s.employerBearsSkbbk),
      bankName: str(s.bankName),
      bankAccountNo: str(s.bankAccountNo),
    },tx);
  }

  // ── The custom payment holder (r393, item 685d2380 step 3a) ───────────────────────────────────────
  // `pack.statutory.set` does not write these four columns; `setBank` is their only writer — the Active
  // Bank Information card's own. Called ONLY when a tick is on, so a draft with no holder activates exactly
  // as it always did (the four columns stay at their defaults: false / null). It is a partial-but-total
  // write of the bank columns too, so it is handed the SAME bank name and account number just stored.
  // Judged before `hireEmployee` (the pre-flight above), so it cannot refuse here.
  // Board 2c1b2fba — and for a chosen bank payee residency, whose only writer is this same setter.
  if (holderOn || payeeResidency !== undefined) {
    await pack.statutory.setBank(ctx, {
      personId,
      bankName: str(s.bankName) ?? null,
      bankAccountNo: str(s.bankAccountNo) ?? null,
      ...holder,
      ...(payeeResidency !== undefined ? { bankPayeeResidency: payeeResidency } : {}),
    },tx);
  }

  // ── Payment Method and Payroll Policy (r393, item 685d2380 step 2) ─────────────────────────────
  // AFTER the statutory write, and that order is load-bearing for the first: `setEmploymentPaymentMethod`
  // refuses Bank Transfer unless the employee's STATUTORY row holds both a bank name and an account
  // number, and that row is the one written just above. Both were judged before `hireEmployee` (the
  // payment method by `bankTransferLacksBank`, the policy by the pre-flight), so neither can refuse here
  // for a reason that was knowable earlier. Each is called only when the draft carries a value: blank is
  // "Not specified" / the Monthly default, which is what a new employment already is.
  if (paymentMethod !== undefined) {
    await setEmploymentPaymentMethod(ctx, { employmentId, effectiveDate:hiredOn, paymentMethod: paymentMethod as 'bank_transfer' | 'cheque' | 'cash' },tx);
  }
  if (policyId !== undefined) {
    await assignPolicy(ctx, { employmentId, policyId },tx);
  }

  // ── The passport block (item a72610af) ──────────────────────────────────────────────────────────
  // CALLED ONLY WHEN THE DRAFT CARRIES ONE, which is what keeps this path no stricter than the two other
  // ways of creating an employee. `setPassportProfileMY` makes the number/issue/expiry trio MANDATORY for
  // a non-Malaysian WHENEVER IT IS CALLED — so calling it unconditionally would refuse to activate any
  // foreign hire whose passport HR does not yet have, which is precisely the drift
  // lib/employee-draft-schema.ts's header warns about. `commitEmployeeImport` guards it the same way
  // (`if (row.passport)`), for the same reason. The all-or-nothing rule on a passport somebody DID start
  // is judged by `missingForCreation` above, before anything was created.
  const passport = {
    passportNumber: str(p.passportNumber),
    passportIssueDate: str(p.passportIssueDate),
    passportExpiryDate: str(p.passportExpiryDate),
    passportIssuingCountry: str(p.passportIssuingCountry),
    passportIssuingCountryCode: str(p.passportIssuingCountryCode),
    passportRemark: str(p.passportRemark),
  };
  if (Object.values(passport).some((v) => v !== undefined)) {
    await pack.statutory.setPassport(ctx, { personId, ...passport },tx);
  }

  // ── The tax reliefs and the child-relief mode (item a72610af) ───────────────────────────────────
  // A SECOND WRITER OVER THE SAME TABLE, and the ORDER IS LOAD-BEARING — it is the same order
  // lib/personnel-tab-sections.ts declares for the Personnel screen's consolidated save, for the same
  // reason. `setTaxProfileMY` is a TOTAL overwrite of the tax columns: it re-derives `is_resident` from
  // the residency it is given and writes taxNumber / taxCategory / numChildren whether or not the caller
  // meant to. So it runs AFTER the statutory write and is handed that write's own values back, or a draft
  // that carried a tax number and an OKU claim would activate with the tax number silently dropped.
  //
  // ⚠️ RETIRED, NOT DELETED (r393, 685d2380 step 3b) — this note used to say: "`taxResidency` is DERIVED
  // from the draft's `isResident`, because the draft has never collected the four-way residency the column
  // stores. resident ⇔ true; the three incentive statuses are set on the record." The draft now collects the
  // full list (`taxResidency`), and `draftTaxResidency` maps a pre-r393 `isResident` forward only when no
  // choice was made — so a draft saved before this change sends exactly the value it always sent.
  //
  // r393 — ALSO CALLED for "Employer bears tax contribution" and for an explicit residency, the two tax
  // fields the draft gained. A draft with none of the new keys reaches this call exactly when it used to.
  //
  // THE INCENTIVE SCHEMES ARE EMPLOYER-SCOPED. REP, Knowledge Worker and C-Suites live on the employment's
  // tax selection, which `hireEmployee` started as Resident; so for those three this is the SCOPED write the
  // Active Income Tax (PCB) card makes (`employmentId` + `expectedCompanyId`), which moves the selection onto
  // the scheme. Its one refusal that depends on the draft (C-Suites without PR / non-citizen EPF citizenship)
  // was provoked before `hireEmployee`. "Not subject to income tax" keeps the old person-only write.
  const taxReliefs = {
    disabledIndividual: boolOrUndef(s.disabledIndividual),
    disabledSpouse: boolOrUndef(s.disabledSpouse),
    childReliefMode: str(s.childReliefMode),
  };
  const employerBearsTax = boolOrUndef(s.employerBearsTax);
  const taxScheme = taxNone ? (residency === 'non_resident' ? 'non_resident' : 'resident') : (residency ?? 'resident');
  const scopedTax = !taxNone && INCENTIVE_TAX_SCHEMES.has(taxScheme);
  if (Object.values(taxReliefs).some((v) => v !== undefined) || employerBearsTax !== undefined || explicitResidency || childReliefGrid !== undefined) {
    await pack.statutory.setTax(ctx, {
      personId,
      ...(scopedTax ? { employmentId, expectedCompanyId: companyId } : {}),
      ...taxReliefs,
      ...(childReliefGrid !== undefined ? { childReliefTable: childReliefGrid } : {}),
      employerBearsTax,
      // Pass-through of everything this setter would otherwise reset to a default.
      taxNumber: str(s.taxNumber) ?? null,
      taxCategory: numOrUndef(s.taxCategory),
      ...(!['','1','2','3'].includes(s.taxCategory??'')?{taxCircumstance:s.taxCategory}:{}),
      numChildren: numOrUndef(s.numChildren),
      taxResidency: taxScheme,
    },tx);
  }

  // ── The training levy switch (item a72610af) ────────────────────────────────────────────────────
  // Its own partial-save writer, and a TRI-STATE: absent means "follow the company's HRDF registration
  // default", which is what every employee does until somebody overrides them, so an absent value is not
  // written at all rather than being written as a No. Feedback 57840a6e is the whole reason that
  // distinction is drawn this carefully — a control that wrote an explicit No by default excluded a
  // company's staff from the levy for ever.
  const hrdf = boolOrUndef(s.subjectToHrdf);
  if (hrdf !== undefined) {
    await pack.statutory.setOthersStatutory(ctx, { personId, subjectToHrdf: hrdf },tx);
  }

  // Gender / marital status / date of birth are compliance-gated fields with their own writer. An
  // explicitly typed DOB wins; otherwise the IC derives one, exactly as setIcAction and the importer
  // do (`dobOnlyIfEmpty` guarantees a real value is never overwritten).
  const typedDob = str(p.dateOfBirth);
  const derivedDob = icNumber ? pack.statutory.dobFromIC(icNumber) : null;
  const dob = typedDob ?? derivedDob ?? undefined;
  if (str(p.gender) || str(p.maritalStatus) || dob) {
    await setPersonComplianceFields(ctx, {
        employmentId,
        ...(str(p.gender) ? { gender: str(p.gender) } : {}),
        ...(str(p.maritalStatus) ? { maritalStatus: str(p.maritalStatus) } : {}),
        ...(dob ? { dateOfBirth: dob, dobOnlyIfEmpty: !typedDob } : {}),
      },tx);

  }

  // ── The profile fields (item a72610af) ──────────────────────────────────────────────────────────
  // Through `updatePerson`, the writer the Personnel Profile tab saves through and the one
  // `commitEmployeeImport` already uses for its address block — so a value typed on a draft is written by
  // the code that owns the column, and audited by the `person.updated` event that code appends.
  //
  // CALLED ONLY WHEN THE DRAFT CARRIES AT LEAST ONE, so a draft saved before this change produces a
  // byte-identical employee and no spurious second `person.updated` event on every activation.
  //
  // THE CORE TRIO IS PASSED THROUGH, not omitted: `updatePerson` REWRITES fullName / primaryEmail /
  // phone on every call (they are not presence-gated the way the profile fields are), so leaving `phone`
  // out would blank the number `hireEmployee` had just stored. The importer passes it for the same reason.
  //
  // Owner refusals propagate so activation rolls back completely. The three catalog-backed values
  // (salutation, religion, race) are offered to HR as the tenant's ACTIVE options, exactly as nationality
  // already is, so a value that can be picked is one `assertProfileValueAllowed` accepts — and if one is
  // somehow refused, the honest outcome is the documented one in this function's header (the entire activation rolls back and the draft is kept) rather than silently dropping
  // something HR typed, which is the failure test/draft-activation-field-survival.test.ts exists against.
  const profileFields = {
    salutation: str(p.salutation),
    firstName: str(p.firstName),
    lastName: str(p.lastName),
    preferredName: str(p.preferredName),
    religion: str(p.religion),
    race: str(p.race),
    homePhone: str(p.homePhone),
    personalEmail: str(p.personalEmail),
    // ── item da7463b4 — the Permanent and Correspondence address blocks ───────────────────────────
    // THROUGH THE SAME WRITER AS EVERYTHING ELSE IN THIS OBJECT, which is the whole of what was needed:
    // `updatePerson` has accepted all sixteen of these columns since 3a25f5ee/bf953339 (they are what
    // `setContactAddressAction` posts on the activated record, and what `commitEmployeeImport` writes
    // for its address block), so the draft carrying them costs NO migration and NO second update path.
    //
    // THE CORRESPONDENCE SIDE HAS ALREADY BEEN DERIVED at the top of this function when the draft's
    // "same as permanent" tick is on, so what is written here is what the screen showed.
    permanentAddressLine1: str(p.permanentAddressLine1),
    permanentAddressLine2: str(p.permanentAddressLine2),
    permanentAddressLine3: str(p.permanentAddressLine3),
    permanentPostcode: str(p.permanentPostcode),
    permanentCity: str(p.permanentCity),
    permanentState: str(p.permanentState),
    permanentCountry: str(p.permanentCountry),
    correspondenceAddressLine1: str(p.correspondenceAddressLine1),
    correspondenceAddressLine2: str(p.correspondenceAddressLine2),
    correspondenceAddressLine3: str(p.correspondenceAddressLine3),
    correspondencePostcode: str(p.correspondencePostcode),
    correspondenceCity: str(p.correspondenceCity),
    correspondenceState: str(p.correspondenceState),
    correspondenceCountry: str(p.correspondenceCountry),
    correspondenceMobilePhone: str(p.correspondenceMobilePhone),
    correspondenceHomePhone: str(p.correspondenceHomePhone),
  };
  if (Object.values(profileFields).some((v) => v !== undefined)) {
    await updatePerson(ctx, {
      personId,
      fullName: str(p.fullName)!,
      primaryEmail: str(p.primaryEmail)!,
      phone: str(p.phone) ?? null,
      via: 'employee-draft',
      ...profileFields,
    },tx);
  }

  // ── Probation, confirmation and the two notice periods (item a72610af) ──────────────────────────
  // `HireParams` accepts none of these: the columns live on `employment` and `setEmploymentInfo` is their
  // writer. The importer has done exactly this hire-then-setEmploymentInfo pair since item 2983802f.
  //
  // ONLY THE FIELDS THE DRAFT ACTUALLY CARRIES are sent — `undefined` means "leave as-is" to that writer,
  // and it REFUSES an empty write set ("Nothing to change."), so a draft with none of them must not call
  // it at all. Its own validation (whole numbers ≥ 0, a known unit, a confirmation date not before the
  // hire date) is restated by `missingByTab`, so those refusals are provoked on the tab rather than here,
  // after the hire has written inside this transaction.
  const employmentInfo: Record<string, string> = {};
  for (const [k, v] of Object.entries({
    probationValue: str(e.probationValue),
    probationUnit: str(e.probationUnit),
    extendedProbationValue: str(e.extendedProbationValue),
    extendedProbationUnit: str(e.extendedProbationUnit),
    confirmationDate: str(e.confirmationDate),
    noticeBeforeConfirmationValue: str(e.noticeBeforeConfirmationValue),
    noticeBeforeConfirmationUnit: str(e.noticeBeforeConfirmationUnit),
    noticeAfterConfirmationValue: str(e.noticeAfterConfirmationValue),
    noticeAfterConfirmationUnit: str(e.noticeAfterConfirmationUnit),
  })) {
    if (v !== undefined) employmentInfo[k] = v;
  }
  if (Object.keys(employmentInfo).length > 0) {
    await setEmploymentInfo(ctx, { employmentId, ...employmentInfo },tx);
  }

  // r374 (item 7dbaf677) — A BLANK INITIAL BASIC SALARY IS AN EXPLICIT ZERO, written out rather than
  // relied on. `Number('')` and `Number('   ')` are both 0 and not NaN, so this line always DID store
  // 0.00 for a blank — but it read as if a blank were a parse accident, and the draft rule now lets a
  // blank through on purpose (a Director paid quarterly fees). A junk string still reaches
  // `setCompensation` as NaN and is refused there by `NonFiniteSalaryAmountError`; `missingByTab` keeps
  // that case red on the tab so it never gets this far, which matters because the salary owner participates in the same activation transaction.
  const basicDigits = (pay.basicSalary ?? '').replace(/[,_]/g, '').trim();
  await setCompensation(ctx, {
    employmentId,
    basicSalary: basicDigits === '' ? 0 : Number(basicDigits),
    monthlyAllowance: salaryNumberOrUndef(pay.monthlyAllowance),
    payMode: str(pay.payMode),
    paymentTerm: str(pay.paymentTerm),
    rateAmount: salaryNumberOrUndef(pay.rateAmount),
    effectiveFrom: hiredOn,
    remarks: str(pay.remarks),
  },tx);

  // Family inserts and its canonical derived-tax sync share the activation transaction. A later
  // member or tax-owner refusal keeps the Draft/number and rolls back all preceding hire facts.
  await materialiseDependents(ctx, { personId, members: family },tx);

  // ── Board 2c1b2fba — the new sections, each through its existing owner, in this transaction ─────────
  // Photo: the record's owner write (`person.photo.set`, no PII), after the record's own authority check. The draft
  // row's deletion below removes the draft photo (ON DELETE CASCADE).
  if (photo) {
    await assertWorkforcePersonTx(tx, ctx, personId, 'maintain');
    await setPersonPhotoTx(tx, ctx, { personId, content: photo.content, fileName: photo.fileName, mimeType: photo.mimeType, sizeBytes: photo.sizeBytes });
  }
  // Emergency contacts — `addEmergencyContact` (Workforce maintain on the person; `emergency-contact.added`).
  // Primary last, so the owner's single-primary transfer cannot demote the one HR chose.
  for (const contact of [...contacts].sort((a, b) => Number(a.priority === 'primary') - Number(b.priority === 'primary'))) {
    await addEmergencyContact(ctx, { personId, ...contact }, tx);
  }
  // Qualifications — `addQualification` (Workforce maintain on the employment; at most one Highest).
  for (const qualification of qualifications) await addQualification(ctx, { employmentId, ...qualification }, tx);
  // Cost Center Allocation — `saveEmploymentCostAllocations`, effective from the Group Join Date, revision 0 of a
  // brand-new employment, the employee-import composition (`writeNewEmployeeCostAllocationsTx`) with HR's own source.
  if (allocationRows.length) {
    await saveEmploymentCostAllocations(ctx, { employmentId, effectiveDate: hiredOn, expectedRevision: 0, operation: 'replace', rows: allocationRows }, { existingTx: tx, source: 'manual' });
  }
  // Pay items — `setEmploymentPayComponent`, exactly as an item added on the record (Payroll pack facade).
  for (const item of payItems) await setEmploymentPayComponent(ctx, { employmentId, ...item }, tx);

  // Only now: the draft has become an employee, so it stops existing as a draft. THE RESERVATION GOES
  // WITH IT — deleting the row releases the held code, and it must, because the employment now carries
  // that same code and two live claims on one ID is the state the hold exists to prevent. Deliberately
  // NOT `releaseReservedNumber`: the number was SPENT, not abandoned, so the counter stays where it is.
  await onboardingSyncDraftTx(ctx,tx,id,'active',{employmentId,personId});
  const deleted=await tx.delete(employeeDraft).where(eq(employeeDraft.id,id)).returning({id:employeeDraft.id});
  if(deleted.length!==1)throw new DraftActivationValidationError('draft_unavailable',[]);
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employee-draft',
      aggregateId: id,
      eventType: 'employee-draft.completed',
      actor: actorOf(ctx),
      subjectEmploymentId: employmentId,
      payload: { employmentId, companyId, ...(reservedCode ? { reservedEmployeeCode: reservedCode } : {}) },
    });
  // OneHR's new joiner notice, off until switched on; a failed email never undoes the add.
  await queueJoinerNotice(tx,[employmentId]);
  return { employmentId };
}

/**
 * THE DRAFT'S FAMILY → THE DEPENDENT WRITER'S INPUT, field for field (item 759dfc7d).
 *
 * EXPORTED SO IT CAN BE TESTED WITHOUT A DATABASE, and tested it is: `test/employee-draft-family.test.ts`
 * §2 walks `DependentInput`'s own keys and fails if any one of them is not carried across. That is the
 * point of the function existing at all rather than being an inline object literal — a field that the
 * Personnel screen gains and this mapping forgets is exactly the silent drop the reporter is describing
 * ("The system should retain all information already entered during Draft status"), and an inline literal
 * gives a test nothing to walk.
 *
 * The conversions are the only judgement here, and each is the same one the rest of this file already
 * makes: '' means absent (`str`) and a number arrives as the `<select>`'s string (`numOrUndef`). Nothing
 * is dropped for being empty — `null` is passed through so the writer stores a null rather than skipping
 * a column.
 *
 * AN UNTICKED CHECKBOX IS `false`, NOT `undefined`, FOR EVERY ONE OF THE FIVE — including the three the
 * register stores as a tri-state (`spouseWorking`, `isStudent`, `childTaxRelief`). The draft's form only
 * writes a checkbox ON CHANGE, so a box HR looked at and left alone is simply missing from the blob;
 * mapping that absence to `null` made the SAME GESTURE store a different thing on the two screens,
 * because the Personnel Family tab posts a `__present` marker beside each box and turns an unticked one
 * into `false`. For `childTaxRelief` that is not a cosmetic difference: `isChildReliefEligible`
 * short-circuits on `childTaxRelief != null`, so a null falls through to the age/student inference and a
 * child HR deliberately did not claim would still be counted into `num_children` — and therefore into
 * PCB — the moment child_relief_mode is switched to 'auto'. `false` is the explicit opt-out that gesture
 * means. The relationship gating stays the writer's: `extraColumnsForAdd` nulls whichever of the three
 * does not belong to the member's panel, so a `false` on a field this form never rendered cannot land.
 */
export function draftFamilyToDependents(data: EmployeeDraftData): DependentInput[] {
  return draftFamily(data).map(
    (m: EmployeeDraftFamilyMember): DependentInput => ({
      fullName: (m.fullName ?? '').trim(),
      relationship: (m.relationship ?? '').trim(),
      dateOfBirth: str(m.dateOfBirth) ?? null,
      gender: str(m.gender) ?? null,
      icOrPassport: str(m.icOrPassport) ?? null,
      isBeneficiary: m.isBeneficiary ?? false,
      phone: str(m.phone) ?? null,
      remarks: str(m.remarks) ?? null,
      passportNumber: str(m.passportNumber) ?? null,
      residentialAddress: str(m.residentialAddress) ?? null,
      isDeceased: m.isDeceased ?? false,
      deceasedOn: str(m.deceasedOn) ?? null,
      marriageDate: str(m.marriageDate) ?? null,
      marriageStatus: str(m.marriageStatus) ?? null,
      spouseWorking: m.spouseWorking ?? false,
      occupation: str(m.occupation) ?? null,
      companyName: str(m.companyName) ?? null,
      employerAddress: str(m.employerAddress) ?? null,
      isStudent: m.isStudent ?? false,
      schoolName: str(m.schoolName) ?? null,
      studyLevel: str(m.studyLevel) ?? null,
      studyCountry: str(m.studyCountry) ?? null,
      childReliefCategory: str(m.childReliefCategory) ?? null,
      childTaxRelief: m.childTaxRelief ?? false,
      childReliefPercentage: numOrUndef(m.childReliefPercentage) ?? null,
    }),
  );
}

/** Board 2c1b2fba — one draft emergency contact as `EmergencyContactInput` ('' ⇒ null; priority defaults to 'other'). */
function draftContactInput(c: ReturnType<typeof draftEmergencyContacts>[number]) {
  return {
    fullName: (c.fullName ?? '').trim(),
    relationship: str(c.relationship) ?? null,
    mobilePhone: str(c.mobilePhone) ?? null,
    homePhone: str(c.homePhone) ?? null,
    address: str(c.address) ?? null,
    remarks: str(c.remarks) ?? null,
    priority: str(c.priority) ?? 'other',
  };
}
/** Board 2c1b2fba — one draft qualification as `QualificationInput`. */
function draftQualificationInput(q: ReturnType<typeof draftQualifications>[number]) {
  return {
    qualification: (q.qualification ?? '').trim(),
    description: str(q.description) ?? null,
    fromYm: str(q.fromYm) ?? null,
    toYm: str(q.toYm) ?? null,
    institute: str(q.institute) ?? null,
    major: str(q.major) ?? null,
    graduationDate: str(q.graduationDate) ?? null,
    result: str(q.result) ?? null,
    isHighest: q.isHighest === true,
  };
}
/** Board 2c1b2fba — one draft pay item as the writer's input. The amount is the typed ringgit figure, parsed once;
 *  nothing here computes money. A blank start is the Group Join Date (the screen's default). */
function draftPayItemInput(it: ReturnType<typeof draftPayItems>[number], hiredOn: string) {
  return {
    componentId: (it.componentId ?? '').trim(),
    amount: Number((it.amount ?? '').replace(/[,_]/g, '').trim()),
    effectiveFrom: str(it.effectiveFrom) ?? hiredOn,
    effectiveTo: str(it.effectiveTo) ?? null,
    currency: 'MYR',
    prorateOverride: typeof it.prorate === 'boolean' ? it.prorate : null,
    remarks: str(it.remarks) ?? null,
  };
}
/** Board 2c1b2fba — the declared child-relief grid keys never decide whether a statutory row is created on their
 *  own; the grid is carried only under "Auto (from table)" (`childReliefGrid`). */
function withoutChildReliefGrid(s: EmployeeDraftStatutory): EmployeeDraftStatutory {
  return Object.fromEntries(Object.entries(s).filter(([key]) => !key.startsWith('childReliefTable_'))) as EmployeeDraftStatutory;
}

/** The statutory section without its four custom-holder keys — they count toward "is there a statutory
 *  row to create" only through `draftCustomHolder`'s effective value (see the call site). */
function withoutCustomHolder(s: EmployeeDraftStatutory): EmployeeDraftStatutory {
  const rest = { ...s };
  delete rest.enableCustomHolderName;
  delete rest.customHolderName;
  delete rest.enableCustomHolderId;
  delete rest.customHolderId;
  return rest;
}
/** r393 (685d2380 step 3b) — the statutory section without the EPF box keys the chosen category does not
 *  use (`mapEpfUiMode` nulled them, so they land nowhere and must not decide whether a row is created). */
function withoutUnusedEpfBoxes(s: EmployeeDraftStatutory, epf: EpfElectionFields): EmployeeDraftStatutory {
  const rest = { ...s };
  if (epf.epfEmployeeRate == null) delete rest.epfEmployeeRate;
  if (epf.epfEmployerRate == null) delete rest.epfEmployerRate;
  if (epf.epfEmployeeAmount == null) delete rest.epfEmployeeAmount;
  if (epf.epfEmployerAmount == null) delete rest.epfEmployerAmount;
  if (epf.epfManualReason == null) delete rest.epfManualReason;
  return rest;
}
function hasAnyStatutory(s: Record<string, string | undefined>): boolean {
  return Object.values(s).some((v) => (v ?? '').trim() !== '');
}
/** Preserve an invalid supplied salary amount as NaN for the canonical owner's finite-number refusal.
 * Blank remains unspecified; silently converting junk to undefined would discard captured Payroll input.
 */
function salaryNumberOrUndef(v: string | undefined): number | undefined {
  const digits = (v ?? '').replace(/[,_]/g, '').trim();
  return digits === '' ? undefined : Number(digits);
}
function numOrUndef(v: string | undefined): number | undefined {
  const s = (v ?? '').replace(/[,_]/g, '').trim();
  if (s === '') return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}
function boolOrUndef(v: string | undefined): boolean | undefined {
  const s = (v ?? '').trim().toLowerCase();
  if (s === '') return undefined;
  return ['true', 'yes', 'y', '1'].includes(s);
}
// r393 (685d2380 step 3b) — `citizenship()` moved to lib/employee-draft-schema.ts as `draftEpfCitizenship`,
// unchanged, so the tab's C-Suite check reads the value Activate stores.

/**
 * Postgres 23505 on the reservation index specifically.
 *
 * TWO TRAPS, both of which make a naive version silently never match. The driver wraps the Postgres
 * error inside `cause` (the top-level error is a "Failed query:" envelope with no code at all), so the
 * chain has to be walked. And `postgres.js` names the field `constraint_name`, not the `constraint` that
 * node-postgres uses — `core/org.ts`'s twin only appears to work because it falls back to `?? true` and
 * therefore matches ANY unique violation. Both spellings are accepted here so this cannot regress into
 * quietly re-throwing the raw error the day the driver changes.
 */
function isReservedCodeUniqueViolation(e: unknown): boolean {
  type PgErr = { code?: string; constraint?: string; constraint_name?: string; cause?: unknown };
  let cur = e as PgErr | null | undefined;
  for (let i = 0; cur && i < 4; i++) {
    const name = cur.constraint_name ?? cur.constraint ?? '';
    if (cur.code === '23505' && name.includes('reserved_code')) return true;
    cur = cur.cause as PgErr | null | undefined;
  }
  return false;
}

function assertAdmin(ctx: SessionContext): void {
  const roles = ctx.roles ?? [];
  if (!(roles.includes('super_admin') || roles.includes('hr_admin'))) {
    throw new Error('Only an admin can create employees.');
  }
}
