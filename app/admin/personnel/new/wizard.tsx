'use client';
import {useDerivedOrganisation} from '@/components/derived-organisation-fields';
import {BusinessGroupBox,useBusinessGroupState} from '@/components/business-group-field';
import {ORGANISATION_ASSIGNMENT_FIELD_IDS,ORGANISATION_ASSIGNMENT_GRID,ORGANISATION_ASSIGNMENT_GROUPS,ORGANISATION_GROUP_HEADING,ORGANISATION_LABEL_CATEGORY,ORGANISATION_TEXT_BOX,type OrganisationAssignmentField,type OrganisationLabelField} from '@/lib/organisation-assignment-layout';

/**
 * A DRAFT EMPLOYEE RECORD — the same tabs an activated employee opens (item 6d671f44, reshaped by
 * 06f0cb8f, moved onto tabs by 759dfc7d work item 2).
 *
 * THE FILE IS STILL CALLED `wizard.tsx` AND IT IS NO LONGER A WIZARD. The five-step form is gone: no
 * step strip, no Back, no order imposed on the person filling it in. What is here instead is
 * `ClientTabs` — literally the shell (components/personnel-tabs.tsx) the activated employee's record
 * uses — showing six of that record's own tabs. The filename is kept only because four tests address
 * this module by path; this header is the correction. Board 2c1b2fba added a NEXT button at the foot of
 * each tab (hidden on the last): it is navigation only — it calls the shell's own `selectTab` with
 * `nextDraftTab(tab)`, saves nothing, validates nothing, and every tab stays directly clickable.
 *
 * IT IS NOT THE CREATION FORM EITHER. The record already exists by the time this screen opens: Create
 * (`create-form.tsx`) asked four questions and reserved the Employee ID. What is left is everything an
 * employment actually needs, and none of it is blocking anything — HR fills it in over the following days
 * and presses ACTIVATE when it is complete.
 *
 * SIX TABS: Profile · Employment · Bank & Statutory · Payroll · Qualification · Family (board 2c1b2fba
 * added Qualification, in the reporter's order, with Family last), labelled from `people.wizard.tabs.*`,
 * which test/draft-record-tabs.test.ts pins EQUAL to `people.detail.tabs.*` in all six locales — so the
 * words on a draft and the words on the record it becomes cannot drift. The cards inside each tab carry
 * the record's own section names the same way (`people.wizard.sections.*`, pinned against the same
 * detail keys). The tabs a draft does NOT get — Career Movement, Attendance, Leave, Documents and the
 * retired Others — are ABSENT rather than empty: they describe things that have happened to an
 * employment, and a draft has none. See DRAFT_TABS in lib/employee-draft-schema.ts.
 *
 * WHAT MAKES IT A DRAFT SURVIVED THE MOVE, and each half is asserted rather than hoped for:
 *   - SAVE DRAFT works from any tab and DOES NOT VALIDATE. A draft that refused to save until it was
 *     complete would not be a draft, and the reporter's ask is "keep what I have and come back to it".
 *   - Nothing is validated until Activate, which re-runs ONE shared rule
 *     (`lib/employee-draft-schema` `missingByTab`) that the server runs again before it creates anything.
 *   - The screen keeps saying what is outstanding, BY TAB, immediately above the button it governs, and
 *     each name is a link that moves the shell to that tab (`selectRef`).
 *   - A "Draft — pending activation" badge sits in the record header, so the status is a LABEL ON THE
 *     RECORD rather than a different kind of screen.
 *
 * THE DRAFT IS STILL ONE jsonb BLOB — route A of the plan, and route B stays rejected. A draft creates no
 * person and no employment, which is what keeps it out of headcount, payroll, leave and every report, and
 * out of RLS's way. Real rows in a 'draft' state would invert that invariant and every consumer would
 * have to learn to exclude them. So these tabs read and write `employee_draft.data`. The one exception is
 * the PHOTO (board 2c1b2fba): bytes do not belong in a JSON blob, so it is kept in its own table beside
 * the draft (`DraftPhoto`) and is still moved onto the person only at Activate.
 *
 * TWO THINGS ARE READ-ONLY HERE, and the server refuses to be told otherwise (`saveEmployeeDraft` pins
 * them): the COMPANY, because it decided which numbering rule the held ID came from, and the EMPLOYEE ID
 * itself, which is held on the row and belongs to this record already. Picked the wrong company? Discard
 * and start again — it is four fields.
 *
 * THE ORG CASCADE MOVED HERE, IT WAS NOT REWRITTEN. The old inline hire form narrowed Business Unit /
 * Department / Position / Cost Centre by the chosen company using a pure-DOM inline script that
 * embedded `hireOptionVisible` via `Function.prototype.toString`. In a client component the same pure
 * rule can simply be called, so the script is gone and the rule is not duplicated. The server-side
 * `CrossCompanyError` guard in `core/org.ts` remains the last line of defence, exactly as before.
 */

import { Fragment, useEffect, useMemo, useRef, useState, useTransition, type Dispatch, type MutableRefObject, type ReactNode, type SetStateAction } from 'react';
import { useRouter } from 'next/navigation';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import type {DraftActivateActionResult,DraftDeleteActionResult} from '@/lib/draft-action-result';
import type { WorkEmailRefusal } from '@/lib/work-email-rule';
import {draftActivationMessageKey,draftActivationFieldLabels,draftFailureReference} from '@/lib/draft-activation-presentation';
import { useTranslations } from 'next-intl';
import { Badge, Button, Card, EmployeeCode, SectionHeader, inputCls } from '@/components/ui';
import { PersonnelField } from '@/components/personnel-field';
import { TemplateFields } from '@/components/hiring-template-fields';
import { hiringTemplateFieldLabelKey, hiringTemplateFieldTab, stillUnfilled, type HiringTemplateScope } from '@/lib/hiring-template-schema';
import { personnelInput, personnelControl, personnelDisplay, personnelFormChoices, personnelFormLabel } from '@/lib/personnel-form-contract';
// 759dfc7d work item 2 — the SAME tab shell app/admin/personnel/[employmentId] uses, not a copy of it.
// A second strip would be a second set of tab behaviours to keep in step: the unsaved-changes guard, the
// `?tab=` written into the address bar on every switch (and read back on load, `openingTab` below), and
// the guided-tour reveal.
//
// WHAT KEEPS A HALF-TYPED VALUE ACROSS A TAB SWITCH IS NOT THE SHELL — say it here because the plausible
// wrong answer is easy to write down. `data` lives in `useState` in THIS component, above <ClientTabs>,
// and every input on every tab is controlled from it, so a value is in the record the moment it is typed
// and the panel is only a view of it. The shell does keep hidden panels mounted, which is what preserves
// the DOM state of the activated record's UNCONTROLLED server-rendered forms; unmounting them would cost
// this screen nothing. test/draft-record-tabs.dom.test.tsx proves the mechanism that is real, by reading a
// value back from the header and the outstanding list while the panel it was typed into is hidden.
import { ClientTabs } from '@/components/personnel-tabs';
// 35b7af0a group 1 — the Gender + Marital Status field group, shared with the Personnel profile card.
import { PersonDetailsFields } from '@/components/person-details-fields';
// 35b7af0a group 2 — the Pay Mode / Payment Term / Rate group, shared with the Personnel Payroll tab.
import { PayStructureFields, type PayModeOption } from '@/components/pay-structure-fields';
// 35b7af0a group 3 — the Date of Birth + read-only Age group, shared with the Personnel profile card.
import { BirthDateFields } from '@/components/birth-date-fields';
// 35b7af0a group 4 — the EPF Number + EPF Citizenship group, shared with the Personnel Bank & Statutory tab.
import { EpfRegistrationFields } from '@/components/epf-registration-fields';
// 35b7af0a group 5 — the Bank + Bank Account Number group, shared with the Personnel Bank Information card.
import { BankAccountFields } from '@/components/bank-account-fields';
import { TaxCategoryField } from '@/components/tax-category-field';
import { SocsoEisFields } from '@/components/socso-eis-fields';
// 35b7af0a group 8 — the Nationality picker and the nationality-gated Identity No, shared with the
// Personnel profile card's identity block.
import { IdentityNumberField, NationalityPicker } from '@/components/identity-fields';
// a72610af — the field groups this screen gained, every one of them the SHARED control the Personnel
// record renders, in its `controlled` branch. Not one of them is a copy: the labels, the option lists and
// the value encodings live in the component, so the draft and the record cannot word a question
// differently. See each component's header for what it is and why it could be shared.
import { PersonNameFields, PersonContactExtraFields } from '@/components/person-name-fields';
// da7463b4 — the two address blocks and the tick that pairs them, both the SHARED controls the Personnel
// Contact & Address card renders. See components/address-fields.tsx for why they were extracted rather
// than copied: this item IS a drift complaint, and a second address form would be the same complaint again.
import {
  AddressBlockFields,
  CorrespondenceAddressTitle,
  CorrespondencePhoneFields,
  PermanentAddressTitle,
  SameAsPermanentTick,
} from '@/components/address-fields';
import { PassportFields, PassportSectionTitle } from '@/components/passport-fields';
import { ConfirmationDateField, EmploymentPeriodField } from '@/components/employment-period-fields';
import { EpfElectionControlled } from '@/components/epf-election';
// r393 (685d2380 step 3b) — the Income Tax Resident select, shared with the Personnel Income Tax (PCB) card.
import { IncomeTaxResidentField } from '@/components/tax-residency-field';
// r393 (685d2380 step 3b) — the record's Statutory (Malaysia) legends, hints and the two plain switches, in a
// component that speaks the record's namespace (this screen must stay single-namespace — see that file).
import {
  EpfContributionSection,
  IncomeTaxSection,
  OthersStatutoryBody,
  SocsoEisSection,
  TaxNumberField,
} from '@/components/statutory-sections';
// r393 (685d2380 step 3b) — the client-safe pack seam: the draft's still-needed list names a refused EPF box
// or income tax residency with the pack's OWN rules (localization/registry.client.ts).
import { clientPackFor } from '@/localization/registry.client';
import { EmployerBearsSwitch } from '@/components/employer-bears-fields';
import {
  ChildReliefModeField,
  ChildReliefModeHint,
  DisabledReliefField,
  DisabledReliefHints,
  HrdfSubjectField,
} from '@/components/tax-relief-fields';
import { type ComboboxOption } from '@/components/ui/combobox';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { legacyChoice } from '@/components/ui/choice-options';
// r393 (685d2380 step 2) — Payment Method and Payroll Policy, the SAME field groups the Personnel record's
// Payroll tab renders (form mode there, controlled here), so the two screens offer the same answers in the
// same words.
import { PaymentMethodField } from '@/components/payment-method-field';
// r393 (685d2380 step 3a) — the custom payment holder group, shared with the Bank Information card.
import { CustomHolderFields } from '@/components/custom-holder-fields';
import {
  PayrollPolicyField,
  PayrollPolicyHint,
  type AssignablePolicyOption,
} from '@/components/payroll-policy-field';
import { hireOptionVisible } from '@/lib/hire-form-filter';
import { ArrowRight } from 'lucide-react';
import { ProfileOptionSelectControlled } from '@/components/profile-option-select';
import {
  DEFAULT_EMPLOYMENT_TYPE,
  DRAFT_CHILD_RELIEF_CATEGORIES,
  DRAFT_TABS,
  draftChildReliefKey,
  draftCostAllocations,
  draftEmergencyContacts,
  draftFamily,
  draftPayItems,
  draftQualifications,
  nextDraftTab,
  type DraftChildReliefCategory,
  draftProvisionalEndOn,
  draftShowsEndDateBox,
  draftTaxResidency,
  missingByTab,
  missingForCreation,
  noBasicSalaryAmount,
  openingTab,
  stepNumber,
  withSameAsPermanent,
  type DraftTabKey,
  type EmployeeDraftData,
  type EmployeeDraftFamilyMember,
} from '@/lib/employee-draft-schema';
// 759dfc7d — the Family tab, the first of the active record's tabs a draft gets (plan work item 1).
import { DraftFamilyStep } from './family-step';
// Board 2c1b2fba — the registers and the photo this item put on the draft, each the record's own fields.
import { DraftEmergencyContacts } from './draft-emergency-contacts';
import { DraftQualifications } from './draft-qualifications';
import { DraftPayItems, type DraftPayComponentOption } from './draft-pay-items';
import { DraftCostAllocations } from './draft-cost-allocations';
import { DraftPhoto } from './draft-photo';
import { saveDraftAction, discardDraftAction, createEmployeeAction, suggestWorkEmailAction } from './actions';
import { useWorkEmail, WorkEmailRow, type WorkEmail, type WorkEmailInputProps } from '@/components/work-email-field';

type Option = { id: string; label: string; companies?: string; businessUnitId?: string; buCompanies?: string };
type CatalogOption = { value: string; label: string };
/** Board 2c1b2fba — the eight organisation label catalogs, keyed by their `profile_option` category. */
export type OrgLabelCatalogs = Record<'division' | 'branch' | 'region' | 'line' | 'section' | 'team' | 'base' | 'category', CatalogOption[]>;
/** The declared child-relief grid's field ids, category × share — the record's own descriptors
 *  (components/identity-tax-card.tsx carries the same literal map). */
const CHILD_RELIEF_GRID_FIELDS: Record<DraftChildReliefCategory, Record<'full' | 'half', string>> = {
  under_18: { full: 'bank_statutory.income_tax_pcb.childrelieftable_under_18_full', half: 'bank_statutory.income_tax_pcb.childrelieftable_under_18_half' },
  study_preu: { full: 'bank_statutory.income_tax_pcb.childrelieftable_study_preu_full', half: 'bank_statutory.income_tax_pcb.childrelieftable_study_preu_half' },
  study_tertiary: { full: 'bank_statutory.income_tax_pcb.childrelieftable_study_tertiary_full', half: 'bank_statutory.income_tax_pcb.childrelieftable_study_tertiary_half' },
  disabled: { full: 'bank_statutory.income_tax_pcb.childrelieftable_disabled_full', half: 'bank_statutory.income_tax_pcb.childrelieftable_disabled_half' },
  disabled_study: { full: 'bank_statutory.income_tax_pcb.childrelieftable_disabled_study_full', half: 'bank_statutory.income_tax_pcb.childrelieftable_disabled_study_half' },
};
type EmploymentPatch = Partial<NonNullable<EmployeeDraftData['employment']>>;
type StatutoryPatch = Partial<NonNullable<EmployeeDraftData['statutory']>>;
const EMPTY_ORG_CATALOGS: OrgLabelCatalogs = { division: [], branch: [], region: [], line: [], section: [], team: [], base: [], category: [] };
/** A legacy draft's Monthly Allowance is shown (read-only) only when it actually holds an amount. */
const holdsAmount = (v: string | undefined) => {
  const raw = (v ?? '').trim();
  return raw !== '' && Number(raw.replace(/[,_]/g, '')) !== 0;
};

export function EmployeeWizard({
  today,
  draftId,
  reservedEmployeeCode,
  initialData,
  initialStep,
  initialTab,
  companies,
  businessUnits,
  departments,
  positions,
  costCenters,
  grades,
  managers,
  nationalityOptions,
  profileOptions,
  relationshipOptions,
  countryOptions,
  stateOptions,
  payrollOn = false,
  payrollPolicies = [],
  orgLabelOptions = EMPTY_ORG_CATALOGS,
  emergencyRelationshipOptions = [],
  qualificationLevelOptions = [],
  payComponents = [],
  hasPhoto = false,
  workEmailOffered = false,
  hiringTemplate = null,
}: {
  today: string;
  draftId: string;
  /** The Employee ID held for this record since Create (item 06f0cb8f). Null only on a draft written
   *  before that item — it then behaves exactly as it always did and is issued an ID at Activate. */
  reservedEmployeeCode: string | null;
  initialData: EmployeeDraftData;
  initialStep: number;
  /** 759dfc7d — the `?tab=` the shell itself wrote into the address bar, read back by the server page.
   *  Present on a reload or a shared link, absent when the draft is opened from the Personnel list; the
   *  stored `initialStep` is the fallback, and an unknown value is ignored (`openingTab`). */
  initialTab?: string;
  companies: Option[];
  businessUnits: Option[];
  departments: Option[];
  positions: Option[];
  costCenters: Option[];
  grades: Option[];
  managers: Option[];
  /** 35b7af0a group 8 — the tenant's nationality catalog (System Labels > Profile Options), the SAME list
   *  the Personnel profile card offers. PLAIN DATA, like every other prop crossing this boundary. */
  nationalityOptions: ComboboxOption[];
  /** a72610af — the tenant's ACTIVE Salutation / Religion / Race options, read the SAME way the Personnel
   *  profile card reads them, so a value HR can pick here is one `updatePerson` will accept at Activate.
   *  Trimmed to value+label+id: this is a client component and a catalog row's sort order and active flag
   *  would be columns in the browser bundle that nothing on the page reads. */
  profileOptions: { salutation: ComboboxOption[]; religion: ComboboxOption[]; race: ComboboxOption[] };
  /** 759dfc7d — the `dependentRelationship` and `country` catalogs the Family step needs, resolved on the
   *  server exactly as the Personnel Family tab resolves them. Empty is meaningful for the first: the step
   *  falls back to the five built-in relationships, so an unseeded tenant never sees a blank dropdown. */
  relationshipOptions: { value: string; label: string }[];
  countryOptions: { value: string; label: string }[];
  /** da7463b4 — the `state` catalog the two address blocks need, read exactly as the Personnel Contact &
   *  Address card reads it (active options only). `countryOptions` above is the SAME country catalog that
   *  card uses, so the address blocks share it rather than resolving a second copy of one list. */
  stateOptions: { value: string; label: string }[];
  /** r393 (685d2380 step 2) — is Payroll switched on for this draft's company? Decides whether the Payroll
   *  tab shows the Payroll Policy picker at all (the record's own rule). Absent ⇒ off. */
  payrollOn?: boolean;
  /** r393 — the draft company's ACTIVE payroll policies (`listAssignablePolicies`), plain data. Blank in
   *  the picker is the Monthly default. Empty when Payroll is off. */
  payrollPolicies?: AssignablePolicyOption[];
  /** Board 2c1b2fba — the eight organisation label catalogs (division … category), active options for the
   *  draft's company, read once by page.tsx with the rest (`listAllProfileOptions`). Absent ⇒ all empty. */
  orgLabelOptions?: OrgLabelCatalogs;
  /** Board 2c1b2fba — the `relationship` catalog the record's Emergency contact dialog offers. */
  emergencyRelationshipOptions?: CatalogOption[];
  /** Board 2c1b2fba — the `qualificationLevel` catalog the record's Qualification dialog offers. */
  qualificationLevelOptions?: CatalogOption[];
  /** Board 2c1b2fba — the READY pay item catalogue for the draft's company; read only when Payroll is on.
   *  Empty ⇒ the Pay items section is not shown (the record's rule). */
  payComponents?: DraftPayComponentOption[];
  /** Board 2c1b2fba — does the draft already hold a photo (`hasEmployeeDraftPhoto`)? */
  hasPhoto?: boolean;
  /** Board 85115f2d — the Hiring Default Template this draft was filled in from, and the fields it could not fill in. */
  hiringTemplate?: { name: string; unfilled: string[] } | null;
  /** Board 59c30760 — an email address template covers the draft's company: the field has its Generate Email button. */
  workEmailOffered?: boolean;
}) {
  const t = useTranslations('people.wizard');
  const tRoot=useTranslations();
  const router = useRouter();
  const id = draftId;
  const [data, setData] = useState<EmployeeDraftData>(initialData);
  // WHICH TAB IS OPEN, MIRRORED — the shell owns it, this copy exists only so a save can record it as
  // `employee_draft.current_step` and a draft picked up two days later reopens where it was left. The
  // shell tells us on every switch (`onTabChange`); `selectTabRef` is the other direction, for the
  // outstanding-list links.
  // WHERE THE SCREEN OPENS: the `?tab=` in the address bar if it names one of these six tabs, otherwise
  // the stored step. Resolved ONCE here and used for both the shell's `defaultTab` and this mirror, so a
  // Save pressed on a URL-opened tab writes the number of the tab actually on screen.
  const openingKey = openingTab(initialTab, initialStep);
  const [tab, setTab] = useState<DraftTabKey>(openingKey);
  const selectTabRef = useRef<((key: DraftTabKey) => void) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const mutationRef=useRef(false);
  const mountedRef=useRef(true);
  useEffect(()=>{mountedRef.current=true;return()=>{mountedRef.current=false;};},[]);
  const deleteTriggerRef=useRef<HTMLButtonElement>(null);
  const [operation,setOperation]=useState<'save'|'activate'|'delete'|null>(null);
  const [leaving,setLeaving]=useState(false);
  const [deleteTarget,setDeleteTarget]=useState<{id:string;name:string;code:string}|null>(null);
  const [deleteError,setDeleteError]=useState<string|null>(null);
  const [activationFields,setActivationFields]=useState<{tab:DraftTabKey;label:string}[]>([]);
  const busy=pending||operation!==null||leaving;
  const beginMutation=(next:'save'|'activate'|'delete')=>{
    if(mutationRef.current||leaving)return false;
    mutationRef.current=true;setOperation(next);setError(null);setActivationFields([]);return true;
  };
  const finishMutation=()=>{mutationRef.current=false;setOperation(null);};
  const withReference=(message:string,value:unknown)=>{const reference=draftFailureReference(value);return reference?`${message} ${t('failureReference',{reference})}`:message;};

  // FIXED FOR THE LIFE OF THIS DRAFT (item 06f0cb8f). The company decided which numbering rule the held
  // Employee ID came from, so it is read from the draft and never written back — there is no company
  // picker on this screen at all, and `saveEmployeeDraft` re-pins it server-side.
  const companyId = data.employment?.companyId ?? '';
  const employeeCode = reservedEmployeeCode ?? data.profile?.employeeCode ?? '';
  const employmentType = data.employment?.employmentType ?? DEFAULT_EMPLOYMENT_TYPE;
  // Advisory outstanding fields and owner refusals name the same declared controls.
  const missingFieldLabel=(key:DraftTabKey,field:string)=>
    draftActivationFieldLabels([{tab:key,field}],(labelKey,fallback)=>tRoot.has(labelKey)?tRoot(labelKey):fallback,employmentType)[0]?.label
      ?? t('validationFields.details');


  // r393 (685d2380 step 3b) — the pack's statutory rules (EPF election, income tax residency), so the tab
  // names what Activate would refuse. 'MY' for the same reason SocsoEisFields is handed country="MY" below.
  const statutoryRules = clientPackFor('MY')?.statutory;
  const missing = useMemo(() => missingByTab(data, statutoryRules), [data, statutoryRules]);
  const outstanding = useMemo(() => missingForCreation(data, statutoryRules), [data, statutoryRules]);

  // Board 59c30760 — a draft has an address already, so it changes only when HR presses Generate Email. A save that finds the
  // address taken writes nothing: the next free one is on the form, or the typed one is marked, and the banner leads there.
  const workEmail=useWorkEmail({
    about:()=>data.profile?.fullName?.trim()??'',
    ask:()=>suggestWorkEmailAction({companyId,fullName:data.profile?.fullName,draftId:id}),
    fill:primaryEmail=>{setData(d=>({...d,profile:{...d.profile,primaryEmail}}));setSaved(false);},
    typedAtFirst:true,
  });
  const refuseWorkEmail=(refusal:WorkEmailRefusal,button:string)=>{
    workEmail.refused(refusal,button);
    setError(refusal.suggestion?tRoot('people.workEmail.replaced',{email:refusal.email,button}):tRoot('people.workEmail.taken'));
    setActivationFields(draftActivationFieldLabels([{tab:'profile',field:'primaryEmail'}],(key,fallback)=>tRoot.has(key)?tRoot(key):fallback,employmentType));
  };

  /** SAVE. Deliberately unvalidated, from whichever tab is open — that is the whole of what a draft is. */
  const saveDraft = () => {
    if(deleteTarget||!beginMutation('save'))return;
    startTransition(async()=>{
      try {
        const result=workEmail.generated?await saveDraftAction(id,data,stepNumber(tab),true):await saveDraftAction(id,data,stepNumber(tab));
        if(!mountedRef.current)return;
        if(result&&'workEmail' in result){refuseWorkEmail(result.workEmail,t('saveDraft'));return;}
        setSaved(true);router.refresh();
      } catch {if(mountedRef.current)setError(t('saveFailed'));}
      finally {if(mountedRef.current)finishMutation();}
    });
  };
  const openDelete=()=>{
    if(busy||mutationRef.current)return;
    setDeleteError(null);
    setDeleteTarget({id,name:data.profile?.fullName?.trim()||t('untitledDraft'),code:reservedEmployeeCode??''});
  };
  const closeDelete=()=>{if(!mutationRef.current){setDeleteTarget(null);setDeleteError(null);}};
  const confirmDelete=()=>{
    const target=deleteTarget;
    if(!target||target.id!==id||!beginMutation('delete'))return;
    setDeleteError(null);
    startTransition(async()=>{
      let result:DraftDeleteActionResult;
      try {result=await discardDraftAction(target.id);}
      catch {if(mountedRef.current){setDeleteError(t('deleteFailed'));finishMutation();}return;}
      if(!mountedRef.current)return;
      if(result?.ok){
        setLeaving(true);setDeleteTarget(null);
        router.push('/admin/personnel');router.refresh();return;
      }
      setDeleteError(withReference(t('deleteFailed'),result?.reference));finishMutation();
    });
  };
  /** ACTIVATE. Only a confirmed owner result becomes navigation; validation stays on this Draft. */
  const activate=()=>{
    if(deleteTarget||!beginMutation('activate'))return;
    startTransition(async()=>{
      let result:DraftActivateActionResult;
      try {result=await createEmployeeAction(id,data,stepNumber(tab));}
      catch {if(mountedRef.current){setError(t('activationFailed'));finishMutation();}return;}
      if(!mountedRef.current)return;
      if(result?.ok){
        setLeaving(true);router.push(`/admin/personnel/${result.employmentId}?from=personnel`);router.refresh();return;
      }
      if(result?.kind==='validation'){
        if(result.code==='work_email_taken'&&workEmailOffered){
          // Activate names no address. One this form filled in gets the next free one, as it does on Save.
          const next=workEmail.generated?await suggestWorkEmailAction({companyId,fullName:data.profile?.fullName,draftId:id}).catch(()=>null):null;
          if(!mountedRef.current)return;
          refuseWorkEmail({email:data.profile?.primaryEmail??'',suggestion:next?.ok?next.email:null},t('activate'));
          finishMutation();return;
        }
        setError(tRoot(draftActivationMessageKey(result.code)));
        setActivationFields(draftActivationFieldLabels(result.fields,(key,fallback)=>tRoot.has(key)?tRoot(key):fallback,employmentType));
      }else setError(withReference(t('activationFailed'),result?.reference));
      finishMutation();
    });
  };

  const tabLabel = useDraftTabLabels();

  return (
    <div className="space-y-6">
      {/* THE RECORD THAT ALREADY EXISTS (item 06f0cb8f) — its held Employee ID, its name and its company,
          the three things Create settled. Shown at the top, unmissable and unmoving, because the single
          biggest change this item makes is that HR is now editing something rather than filling in a form
          that might yet become something. `EmployeeCode` is the same monospaced treatment the employee
          list and the profile screen give the ID, so the number reads as identical in all three places. */}
      <Card className="flex flex-wrap items-center gap-x-8 gap-y-3 px-4 py-3">
        {/* Board 2c1b2fba — the record header's photo and its Upload photo control (PNG/JPG, 2 MB). Stored
            beside the draft, not in its JSON, and moved onto the person at Activate. */}
        <DraftPhoto draftId={id} name={data.profile?.fullName?.trim() || t('untitledDraft')} hasPhoto={hasPhoto} />
        <div>
          <div className="text-xs font-medium text-muted-foreground">{t('fields.employeeCode')}</div>
          <div className="mt-0.5">
            {employeeCode ? (
              <EmployeeCode code={employeeCode} />
            ) : (
              // A draft from before this item holds no ID; it is issued at Activate, as it always was.
              <span className="text-sm text-muted-foreground">{t('employeeId.issuedAtActivate')}</span>
            )}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-xs font-medium text-muted-foreground">{t('fields.fullName')}</div>
          <div className="mt-0.5 truncate text-sm font-medium">
            {data.profile?.fullName?.trim() || t('untitledDraft')}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-xs font-medium text-muted-foreground">{t('fields.company')}</div>
          <div className="mt-0.5 truncate text-sm">
            {companies.find((c) => c.id === companyId)?.label ?? '—'}
          </div>
        </div>
        {/* 759dfc7d work item 2 — THE STATUS IS A LABEL ON THE RECORD, which is the plan's own sentence:
            "shown as a label on the record — Draft, pending activation — rather than as a different kind
            of screen". It sits in the header beside the ID, the name and the company, so what is
            different about this record is one badge rather than a whole other layout. `ml-auto` puts it
            at the far end of the header row, where the activated record's own status chip sits. */}
        <Badge variant="warning" className="ml-auto normal-case">
          {t('draftStatus')}
        </Badge>
        <p className="basis-full text-xs text-muted-foreground">{t('companyFixedAfterCreate')}</p>
      </Card>

      {hiringTemplate && <FilledFromTemplate template={hiringTemplate} initialData={initialData} data={data} tabLabel={tabLabel} openTab={(key) => selectTabRef.current?.(key)} />}

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
          <p>{error}</p>
          {activationFields.length>0&&<ul className="mt-2 space-y-1">{activationFields.map(field=><li key={field.tab+field.label}><button type="button" className="text-left underline underline-offset-2" onClick={()=>selectTabRef.current?.(field.tab)}>{tabLabel[field.tab]} — {field.label}</button></li>)}</ul>}
        </div>
      )}

      {/* THE FORM ITSELF — every tab and every field, shared with the Hiring Default Template page
          (`DraftFormTabs` below). This record keeps the values; the form only shows and changes them. */}
      <fieldset disabled={busy} className="min-w-0 border-0 p-0">
      <DraftFormTabs
        mode="draft"
        companyName={companies.find((c) => c.id === companyId)?.label ?? ''}
        today={today}
        data={data}
        setData={setData}
        onEdit={() => setSaved(false)}
        openingKey={openingKey}
        selectTabRef={selectTabRef}
        onTabChange={setTab}
        businessUnits={businessUnits}
        departments={departments}
        positions={positions}
        costCenters={costCenters}
        grades={grades}
        managers={managers}
        nationalityOptions={nationalityOptions}
        profileOptions={profileOptions}
        relationshipOptions={relationshipOptions}
        countryOptions={countryOptions}
        stateOptions={stateOptions}
        payrollOn={payrollOn}
        payrollPolicies={payrollPolicies}
        orgLabelOptions={orgLabelOptions}
        emergencyRelationshipOptions={emergencyRelationshipOptions}
        qualificationLevelOptions={qualificationLevelOptions}
        payComponents={payComponents}
        workEmail={workEmailOffered?workEmail:null}
      />
      </fieldset>

      {/* WHAT ACTIVATE IS STILL WAITING FOR — the plan's "the screen still says what is outstanding".
          Named in place, immediately above the button it governs, and visible from EVERY tab rather than
          on a step at the end; a disabled button that does not say why is the thing this replaces.
          `tabLabel[k]`, not a computed key: the outstanding list names the same tab the strip does,
          and it names it with the record's word for it. The name is the way to reach it — the button
          calls the shell's OWN `selectTab` through `selectRef`, so a jump is the identical switch a
          click on the strip is. That matters beyond tidiness: the draft registers no unsaved-changes
          scope today (nothing here is written until Save), and routing through the shell means it
          inherits the prompt automatically on the day one is added, instead of being the one path
          around it. */}
      {outstanding.length > 0 && (
        <div className="rounded-lg border border-border px-4 py-3 text-sm">
          <div className="font-medium">{t('activateNeeds')}</div>
          <ul className="mt-1.5 space-y-0.5 text-xs text-amber-700 dark:text-amber-400">
            {DRAFT_TABS.filter((k) => missing[k].length > 0).map((k) => (
              <li key={k}>
                <button
                  type="button"
                  className="font-medium underline underline-offset-2"
                  onClick={() => selectTabRef.current?.(k)}
                >
                  {tabLabel[k]}
                </button>
                {' — '}
                {missing[k].map(field=>missingFieldLabel(k,field)).join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* BACK IS GONE with the wizard it belonged to. A draft is filled in over days in whatever order suits
          whoever is filling it in, so the tabs above are the navigation; the Next button at the foot of
          each tab (board 2c1b2fba) is a convenience that only moves to the following tab. What is here is
          the three things that act on the whole record: Save, Discard, Activate. */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Deliberately UNVALIDATED: a draft that refused to save until it was complete would not be
            a draft. The reporter's whole ask is "keep what I have and come back to it". */}
        <Button variant="secondary" onClick={() => saveDraft()} disabled={busy||!!deleteTarget}>
          {operation==='save' ? t('saving') : t('saveDraft')}
        </Button>
        {saved && <span className="text-xs text-emerald-600 dark:text-emerald-400">{t('draftSaved')}</span>}
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            ref={deleteTriggerRef}
            onClick={openDelete}
            disabled={busy}
            className="text-sm text-muted-foreground hover:text-foreground"
          >
            {t('deleteRecord')}
          </button>
          <Button onClick={activate} disabled={busy||!!deleteTarget||outstanding.length>0}>
            {operation==='activate' ? t('activating') : t('activate')}
          </Button>
        </div>
      </div>
      {/* The one consequence of Discard that is not obvious, said where the button is: a held number is
          only returned when it is the last one issued. Discarding after somebody else has been created
          behind this draft leaves a gap in the sequence. */}
      <p className="text-xs text-muted-foreground">{t('discardReleasesTip')}</p>
      {deleteTarget&&<AlertDialog.Root open onOpenChange={open=>{if(!open)closeDelete();}}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay data-draft-delete-backdrop className="fixed inset-0 z-50 bg-black/50" onClick={event=>{if(event.target===event.currentTarget)closeDelete();}} />
          <AlertDialog.Content
            aria-busy={operation==='delete'}
            onEscapeKeyDown={event=>{if(mutationRef.current)event.preventDefault();}}
            onCloseAutoFocus={event=>{event.preventDefault();deleteTriggerRef.current?.focus();}}
            className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg"
          >
            <AlertDialog.Title className="text-base font-semibold">{t('deleteRecordTitle')}</AlertDialog.Title>
            <AlertDialog.Description className="mt-2 break-words text-sm text-muted-foreground">{t('deleteRecordDescription',{name:deleteTarget.name,code:deleteTarget.code||t('deleteNoHeldCode')})}</AlertDialog.Description>
            {deleteError&&<p role="alert" className="mt-3 text-sm text-destructive">{deleteError}</p>}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <AlertDialog.Cancel asChild><Button type="button" variant="outline" disabled={busy}>{t('deleteRecordCancel')}</Button></AlertDialog.Cancel>
              <Button type="button" variant="destructive" onClick={confirmDelete} disabled={busy}>{operation==='delete'?t('deletingRecord'):t('deleteRecordConfirm')}</Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>}

    </div>
  );
}

/**
 * THE TAB LABELS — one STATIC `t()` per tab, never a computed key built from the tab name.
 *
 * A template key is invisible to test/i18n-coverage.test.ts check C, and these six keys are the whole
 * point of the change: they carry the ACTIVE RECORD'S OWN WORDS onto the draft (pinned equal to
 * `people.detail.tabs.*` in all six locales by test/draft-record-tabs.test.ts). Written as a Record so
 * TypeScript refuses a tab with no label, and so the ORDER still comes from DRAFT_TABS rather than
 * from whatever order somebody typed them in here.
 */
function useDraftTabLabels(): Record<DraftTabKey, string> {
  const t = useTranslations('people.wizard');
  return {
    profile: t('tabs.profile'),
    job: t('tabs.job'),
    bankStatutory: t('tabs.bankStatutory'),
    payroll: t('tabs.payroll'),
    qualification: t('tabs.qualification'),
    family: t('tabs.family'),
  };
}

/**
 * Board 85115f2d — which template filled this draft in, and what it could not fill in. The second line is here only when
 * something was still open as the draft was opened, and every field on it keeps its place: one that HR chooses gets a tick,
 * whose space is kept from the start, so nothing on the page moves while the list gets shorter.
 */
function FilledFromTemplate({ template, initialData, data, tabLabel, openTab }: {
  template: { name: string; unfilled: string[] };
  initialData: EmployeeDraftData;
  data: EmployeeDraftData;
  tabLabel: Record<DraftTabKey, string>;
  openTab: (key: DraftTabKey) => void;
}) {
  const t = useTranslations('people.wizard');
  const tRoot = useTranslations();
  const [listed] = useState(() => stillUnfilled(initialData, template.unfilled));
  const open = new Set(stillUnfilled(data, listed));
  return (
    <div className="space-y-2" data-filled-from-template>
      <p className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800 [overflow-wrap:anywhere] dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-300">
        {t.rich('template.filledFrom', { name: template.name, b: (chunks) => <strong>{chunks}</strong> })}
      </p>
      {listed.length > 0 && (
        <div role="note" data-template-unfilled className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          <p>{t('template.unfilled', { count: listed.length })}</p>
          <ul className="mt-1 space-y-1">
            {listed.map((id) => {
              const key = hiringTemplateFieldLabelKey(id);
              const tab = hiringTemplateFieldTab(id);
              return (
                <li key={id} className="flex items-baseline gap-2">
                  <button type="button" className="text-left underline underline-offset-2" onClick={() => openTab(tab)}>{tabLabel[tab]} — {key && tRoot.has(key) ? tRoot(key) : id}</button>
                  <span className={`shrink-0 text-xs ${open.has(id) ? 'invisible' : ''}`} aria-hidden={open.has(id) || undefined} data-now-filled={!open.has(id)}>✓ {t('template.nowFilled')}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Who is filling the form in: HR on one Draft Employee, or an administrator on a Hiring Default Template. */
export type DraftFormMode = 'draft' | 'template';

/** The choices the form offers, read by the server page. The same lists serve a draft and a template. */
export type DraftFormCatalogs = {
  businessUnits: Option[];
  departments: Option[];
  positions: Option[];
  costCenters: Option[];
  grades: Option[];
  managers: Option[];
  nationalityOptions: ComboboxOption[];
  profileOptions: { salutation: ComboboxOption[]; religion: ComboboxOption[]; race: ComboboxOption[] };
  relationshipOptions: CatalogOption[];
  countryOptions: CatalogOption[];
  stateOptions: CatalogOption[];
  payrollOn: boolean;
  payrollPolicies: AssignablePolicyOption[];
  orgLabelOptions: OrgLabelCatalogs;
  emergencyRelationshipOptions: CatalogOption[];
  qualificationLevelOptions: CatalogOption[];
  payComponents: DraftPayComponentOption[];
};

/**
 * Board 85115f2d — THE DRAFT'S SIX TABS AS ONE FORM, used by the Draft Employee page above and by the Hiring
 * Default Template page. It is the same form, not a copy: a field added to a tab here appears in both places.
 *
 * IT HOLDS NO VALUES. `data` and `setData` belong to the page around it, because that page saves them; `onEdit`
 * tells the page that something changed. The page also owns the opening tab and is told of every switch.
 */
export function DraftFormTabs({
  mode,
  templateScope = 'all',
  companyName = '',
  readOnly = false,
  today,
  data,
  setData,
  onEdit,
  openingKey,
  selectTabRef,
  onTabChange,
  businessUnits,
  departments,
  positions,
  costCenters,
  grades,
  managers,
  nationalityOptions,
  profileOptions,
  relationshipOptions,
  countryOptions,
  stateOptions,
  payrollOn,
  payrollPolicies,
  orgLabelOptions,
  emergencyRelationshipOptions,
  qualificationLevelOptions,
  payComponents,
  workEmail = null,
}: DraftFormCatalogs & {
  mode: DraftFormMode;
  /** Board 59c30760 — a draft whose company the Auto Email Address Generator covers. A template holds no address. */
  workEmail?: WorkEmail | null;
  /** Template mode only. For all companies, the fields whose choices differ by company are grey. */
  templateScope?: HiringTemplateScope;
  /** The Company as text: the draft's own, or what a template's "For" says. */
  companyName?: string;
  /** A template's View page: every tab opens and nothing can be changed. */
  readOnly?: boolean;
  today: string;
  data: EmployeeDraftData;
  setData: Dispatch<SetStateAction<EmployeeDraftData>>;
  onEdit: () => void;
  openingKey: DraftTabKey;
  selectTabRef: MutableRefObject<((key: DraftTabKey) => void) | null>;
  onTabChange?: (key: DraftTabKey) => void;
}) {
  const t = useTranslations('people.wizard');
  const tRoot=useTranslations();

  // The Business Unit is a FILTER on the department list, not a stored field — the assignment writer
  // takes a department, and the department carries its own BU. Kept in component state, never in the
  // draft, so a saved draft cannot carry a value nothing will ever read.
  const [businessUnitId, setBusinessUnitId] = useState('');

  // Board 85115f2d — A TEMPLATE SHOWS WHAT IT HOLDS. An unset choice reads "Not set" instead of the default a draft starts
  // from, nothing is required, and an empty Group Join Date stays empty (the employee starts on the day it is created).
  // Which fields are grey is decided once, by `TemplateFields` around the tabs, for every shared control.
  const template = mode === 'template';
  const allCompanies = template && templateScope === 'all';
  const notSet = tRoot('people.detail.optionNotSet');

  const companyId = data.employment?.companyId ?? '';
  const joinDate = (template ? data.employment?.hiredOn || undefined : data.employment?.hiredOn) ?? today;
  /** What the two date boxes show: a draft's day falls back to today, a template's empty date is shown empty. */
  const shownJoinDate = template ? (data.employment?.hiredOn ?? '') : joinDate;
  const derivedOrganisation=useDerivedOrganisation({companyId,asOf:joinDate});
  const businessGroupAnswer=useBusinessGroupState(derivedOrganisation,companyId);
  // A template for every company has no company to ask about: the field is grey there, as every list that differs by company.
  const businessGroup=allCompanies?{kind:'choose'} as const:businessGroupAnswer;
  useEffect(()=>{if(derivedOrganisation.data&&(derivedOrganisation.data.managed||derivedOrganisation.data.status!=='legacy'))setBusinessUnitId(derivedOrganisation.data.businessUnitId??'');},[derivedOrganisation.data]);
  // 8590615a — the single provisional/lifecycle end date the wizard captures MEANS the contract end date
  // when the hire is a contract hire, so it is labelled that way (the field itself is unchanged).
  // r392 (685d2380 step 1) — and it is SHOWN only where the type needs one: Contract ("Contract End Date")
  // and Intern ("Internship End Date"). Full-Time works its probation end out from the Probation Period
  // (`draftProvisionalEndOn`, the same function Activate calls) and Part-Time carries none.
  const employmentType = data.employment?.employmentType ?? (template ? '' : DEFAULT_EMPLOYMENT_TYPE);
  const isContractHire = employmentType === 'contract';
  const showsEndDateBox = draftShowsEndDateBox(employmentType);
  const endDate = draftProvisionalEndOn(data.employment);
  /**
   * r374 (item 7dbaf677) — IS THERE NO INITIAL BASIC SALARY? The Payroll tab's whole conditional rule.
   *
   * `noBasicSalaryAmount` is the SAME predicate `missingByTab` decides the requirement with, imported
   * rather than restated: a screen that marked Remarks required on its own reading of the box would
   * either ask for a reason the rule does not want, or hold Activate back over a field it never
   * starred. True for blank, whitespace and zero; false for a junk or negative amount, which are
   * refused outright and are not this case.
   */
  const noBasicSalary = noBasicSalaryAmount(data.payroll?.basicSalary);
  const askWhyNoSalary = noBasicSalary && !template;

  const emailField = (generator?: WorkEmailInputProps) => (
    <PersonnelField fieldId={"profile.contact_and_permanent_address.primaryemail"} mode="draft">
      <input {...personnelInput("profile.contact_and_permanent_address.primaryemail", 'draft')}

        className={inputCls}
        {...generator}
        value={data.profile?.primaryEmail ?? ''}
        onChange={(e) => { set('profile', { primaryEmail: e.target.value }); if (generator) workEmail?.typed(); }}
      />
    </PersonnelField>
  );

  const set = <K extends Exclude<keyof EmployeeDraftData, 'creationDefaultsVersion'>>(section: K, patch: Partial<NonNullable<EmployeeDraftData[K]>>) => {
    onEdit();
    setData((d) => {
      const merged = { ...(d[section] ?? {}), ...patch };
      // da7463b4 — "same as permanent address" is a RULE, not a button: while it is ticked the
      // correspondence block is re-derived from the permanent one on EVERY profile edit, so correcting a
      // permanent line later moves the correspondence line with it. Applied to the STORED data rather
      // than only at render, so what is on screen is what a Save writes; `completeEmployeeDraft` applies
      // the same function again at Activate and is the authority.
      const next = section === 'profile' ? withSameAsPermanent(merged as EmployeeDraftData['profile']) : merged;
      return { ...d, [section]: next };
    });
  };

  /** 759dfc7d — family needs its own setter: `set` MERGES an object into a section, and merging into a
   *  LIST is how a removed member comes back (index 2 of a shorter array survives the spread). The whole
   *  array is replaced instead. */
  const setFamily = (family: EmployeeDraftFamilyMember[]) => {
    onEdit();
    setData((d) => ({ ...d, family }));
  };
  /** Board 2c1b2fba — the same whole-array rule for the four registers this item added. */
  const setList = <K extends 'emergencyContacts' | 'qualifications' | 'payItems' | 'costAllocations'>(
    key: K,
    list: NonNullable<EmployeeDraftData[K]>,
  ) => {
    onEdit();
    setData((d) => ({ ...d, [key]: list }));
  };

  const visible = (o: Option, withBu: boolean) =>
    hireOptionVisible({
      optCompanies: o.companies ?? '',
      optBusinessUnit: withBu ? (o.businessUnitId ?? '') : null,
      optBuCompanies: o.buCompanies ?? '',
      selectedCompany: companyId,
      selectedBusinessUnit: withBu ? businessUnitId : '',
    });

  /** Zero-visible-options empty state (feedback d61f0ff2), carried over from the old inline form: a
   *  select whose company may use NONE of its options says so, instead of presenting a bare
   *  placeholder that reads as a bug. */
  const orgEmpty = (opts: Option[]) =>
    companyId !== '' && opts.length > 0 && opts.every((o) => !visible(o, false));

  const tabLabel = useDraftTabLabels();
  const tabs = DRAFT_TABS.map((key) => ({ key, label: tabLabel[key] }));
  /** Board 2c1b2fba — the five child-relief categories in the record's words, one static key each. */
  const childReliefCategoryLabel: Record<DraftChildReliefCategory, string> = {
    under_18: tRoot('people.detail.family.childReliefCat_under_18'),
    study_preu: tRoot('people.detail.family.childReliefCat_study_preu'),
    study_tertiary: tRoot('people.detail.family.childReliefCat_study_tertiary'),
    disabled: tRoot('people.detail.family.childReliefCat_disabled'),
    disabled_study: tRoot('people.detail.family.childReliefCat_disabled_study'),
  };

  /** Board 2c1b2fba — one of the organisation labels, captioned by its own field descriptor and offered from the catalogs
   *  active for the draft's company. Activate lands it as the employment's STARTING value
   *  (`assertEmploymentInformationLabelsTx` judges it first). A catalog with no options gives a plain text box. */
  const organisationLabelCell = (key: OrganisationLabelField) => {
    const fieldId = ORGANISATION_ASSIGNMENT_FIELD_IDS[key];
    const options = orgLabelOptions[ORGANISATION_LABEL_CATEGORY[key]];
    const value = data.employment?.[key] ?? '';
    return (
      <PersonnelField fieldId={fieldId} mode="draft">
        {options.length > 0 ? (
          <ProfileOptionSelectControlled
            personnelFieldId={fieldId}
            value={value}
            options={options}
            placeholder={template ? notSet : t('selectPrompt')}
            legacySuffix={tRoot('people.detail.optionLegacySuffix')}
            onChange={(v) => set('employment', { [key]: v } as EmploymentPatch)}
          />
        ) : (
          <input {...personnelControl(fieldId, 'draft')} className={inputCls}
            value={value} onChange={(e) => set('employment', { [key]: e.target.value } as EmploymentPatch)} />
        )}
      </PersonnelField>
    );
  };
  const organisationGroupLabel: Record<(typeof ORGANISATION_ASSIGNMENT_GROUPS)[number]['key'], string> = {
    organisation: tRoot('people.detail.employmentInfo.orgGroup'),
    job: tRoot('people.detail.employmentInfo.assignmentGroupJob'),
    other: tRoot('people.detail.employmentInfo.assignmentGroupOther'),
  };
  /** Board f15cbbcc — every Organisation Assignment field, once; `ORGANISATION_ASSIGNMENT_GROUPS` says where it goes. */
  const organisationCells: Record<OrganisationAssignmentField, ReactNode> = {
    // The company is text, never a control (bd271009, 06f0cb8f): it is FIXED once the draft exists, because the held
    // Employee ID came from this company's numbering rule. A template takes it from "For".
    company: (
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          {personnelFormLabel('employment.organisation_assignment.companyname', (key, fallback) => (tRoot.has(key) ? tRoot(key) : fallback))}
        </span>
        <span {...personnelDisplay('employment.organisation_assignment.companyname')} className={ORGANISATION_TEXT_BOX}>
          <span className="min-w-0 break-words">{companyName || '—'}</span>
        </span>
        <span className="text-xs text-muted-foreground">
          {template ? tRoot('hiringDefaults.templateForm.companyFromAbove') : t('companyFixedForDraft')}
        </span>
      </div>
    ),
    businessUnit: (
      <PersonnelField fieldId={"employment.organisation_assignment.businessunitname"} mode="draft">
        <BusinessGroupBox state={businessGroup} chooseCaption={<>
          {orgEmpty(businessUnits) && <span className="mb-1 block">{t('orgLabelsEmptyForCompany')}</span>}
          {t('hints.businessUnit')}
        </>}>
          {/* 9d152a92 — every list on these steps follows the 5-choice rule: fewer than 5 choices is a plain
              select, 5 or more opens with a search box (decided when the step opens). */}
          <ChoiceSelect {...personnelControl("employment.organisation_assignment.businessunitname", 'draft')}
            className={inputCls}
            value={businessUnitId}
            onChange={setBusinessUnitId}
            blank={template ? notSet : t('none')}
            options={businessUnits.filter((b) => visible(b, false)).map((b) => ({ value: b.id, label: b.label }))}
          />
        </BusinessGroupBox>
      </PersonnelField>
    ),
    orgDivision: organisationLabelCell('orgDivision'),
    department: (
      <PersonnelField fieldId={"employment.organisation_assignment.departmentname"} mode="draft">
        <ChoiceSelect {...personnelControl("employment.organisation_assignment.departmentname", 'draft')}
          className={inputCls}
          value={data.employment?.departmentId ?? ''}
          onChange={(next) => set('employment', { departmentId: next })}
          blank={template ? notSet : t('selectPrompt')}
          options={departments.filter((d) => visible(d, true)).map((d) => ({ value: d.id, label: d.label }))}
        />
        {orgEmpty(departments) && <p className="mt-1 text-xs text-muted-foreground">{t('orgLabelsEmptyForCompany')}</p>}
      </PersonnelField>
    ),
    orgBranch: organisationLabelCell('orgBranch'),
    orgRegion: organisationLabelCell('orgRegion'),
    position: (
      <PersonnelField fieldId={"employment.organisation_assignment.positionname"} mode="draft">
        <ChoiceSelect {...personnelControl("employment.organisation_assignment.positionname", 'draft')}
          className={inputCls}
          value={data.employment?.positionId ?? ''}
          onChange={(next) => set('employment', { positionId: next })}
          blank={template ? notSet : t('none')}
          options={positions.filter((p) => visible(p, false)).map((p) => ({ value: p.id, label: p.label }))}
        />
        {orgEmpty(positions) && <p className="mt-1 text-xs text-muted-foreground">{t('orgLabelsEmptyForCompany')}</p>}
      </PersonnelField>
    ),
    grade: (
      <PersonnelField fieldId={"employment.organisation_assignment.gradename"} mode="draft">
        <ChoiceSelect {...personnelControl("employment.organisation_assignment.gradename", 'draft')}
          className={inputCls}
          value={data.employment?.gradeId ?? ''}
          onChange={(next) => set('employment', { gradeId: next })}
          blank={template ? notSet : t('none')}
          options={grades.map((g) => ({ value: g.id, label: g.label }))}
        />
      </PersonnelField>
    ),
    // a72610af — THE `??` in `employmentType` IS A GUARD, NOT A DEFAULT. The value is SEEDED INTO the draft server-side
    // (`withEmploymentDefaults`, applied by page.tsx), so what is shown is what is stored; the expression only falls back
    // if that seed is somehow skipped, and it reads the SHARED constant so the two can never disagree.
    employmentType: (
      <PersonnelField fieldId={"employment.organisation_assignment.employmenttype"} mode="draft">
        <ChoiceSelect {...personnelControl("employment.organisation_assignment.employmenttype", 'draft')}
          className={inputCls}
          value={employmentType}
          onChange={(next) => set('employment', { employmentType: next })}
          {...(template ? { blank: notSet } : {})}
          options={personnelFormChoices('employment.organisation_assignment.employmenttype').map(choice=>({value:choice.value,label:tRoot(choice.labelKey)}))}
        />
      </PersonnelField>
    ),
    employmentCategory: organisationLabelCell('employmentCategory'),
    orgSection: organisationLabelCell('orgSection'),
    orgTeam: organisationLabelCell('orgTeam'),
    orgLine: organisationLabelCell('orgLine'),
    orgBase: organisationLabelCell('orgBase'),
  };

  /**
   * THE PANELS, ONE PER TAB — the SAME fields the wizard's five steps carried, regrouped under the SAME
   * card names the activated record uses, plus (board 2c1b2fba) the record's sections a draft lacked.
   *
   * NOTHING WAS RE-ASKED AND NOTHING WAS DROPPED IN THE MOVE. Every control below is the one that was on
   * the step of the same name a commit ago, including the shared field groups 35b7af0a consolidated
   * (Nationality + Identity No, Date of Birth + Age, Gender + Marital Status, Bank, EPF, SOCSO/EIS, Tax
   * Category, Pay Mode/Term/Rate) — those already render the RECORD'S OWN labels, because they are the
   * record's own components. What this change adds around them is the record's tab names and the
   * record's card names, so the two screens finally read as one.
   *
   * THE CARDS PER TAB AND WHY THEY ARE SPLIT THAT WAY: the activated record puts the person's name and
   * identity on "Personal details" and the e-mail and phone on "Contact & address"; it puts the bank on
   * "Bank Information", EPF/SOCSO/EIS on "Statutory (Malaysia)" and the tax fields on "Identification &
   * Tax"; and it groups Employment under "Organisation" and "Employment Dates". The draft now does the
   * same, and `people.wizard.sections.*` is pinned to the record's own keys so the words cannot drift.
   *
   * WHAT IS DELIBERATELY NOT HERE: TP3, CP38, encashment and compensation revisions — each describes
   * something that happens to an employment after it exists. Emergency contacts, pay items, qualifications,
   * the cost-centre allocation, the organisation labels, bank payee residency and the declared child-relief
   * table arrived with board 2c1b2fba, because the activation path now writes each one through its owner.
   * Adding a control for a field `completeEmployeeDraft` cannot write is exactly the silent drop this item
   * exists to prevent, so a field arrives on this screen only when the activation path can carry it.
   */
  const panels: Partial<Record<DraftTabKey, ReactNode>> = {
    profile: (
      <>
        <Card>
          <SectionHeader title={t('sections.personalDetails')} />
          <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
            {/* Full Name and Email were asked at Create and are STILL editable here — the plan pins
                only the Company and the Employee ID, and a name typed with a typo must not cost HR the
                whole record. The Employee ID block that used to sit above them is gone from this screen:
                the ID is settled, and it is shown in the header card, where it cannot be mistaken for a
                field. */}
            {/* a72610af — Salutation, First / Last / Preferred Name, Religion and Race are the SHARED
                group the Personnel Personal Details card renders (components/person-name-fields.tsx).
                Full Name goes in its `afterSalutation` slot so the SIX fields appear in exactly the order
                that card shows them (item 8c284478 put Salutation first deliberately) — the draft and the
                record now read as one form rather than two arrangements of the same questions.
                EVERY ONE OF THEM OPTIONAL: `missingByTab` judges none, because item 06f0cb8f split
                creation from completion precisely so details stop blocking creation. */}
            <PersonNameFields
              mode="controlled"
              value={data.profile ?? {}}
              catalogs={profileOptions}
              onChange={(patch) => set('profile', patch)}
              afterSalutation={
                <PersonnelField fieldId={"profile.personal_details.fullname"} mode="draft">
                  <input {...personnelInput("profile.personal_details.fullname", 'draft')}
                    className={inputCls}
                    value={data.profile?.fullName ?? ''}
                    onChange={(e) => set('profile', { fullName: e.target.value })}
                  />
                </PersonnelField>
              }
            />
            {/* 35b7af0a group 8 — Nationality and the Identity No (NRIC) are the SAME field group the
                Personnel profile card renders (components/identity-fields.tsx). The wizard had a BARE
                Identity No box and did not ask for a nationality AT ALL, so every hire it created arrived
                with person.nationality NULL — and item 357faecf gates the Personnel screen's NRIC card on
                exactly that column, so the number the wizard had just collected was HIDDEN the moment HR
                opened the new employee, until somebody set a nationality by hand. Asked here, immediately
                above the field it governs, because the Identity No disappears for a passport holder (who
                has no NRIC) and a control that vanishes for no visible reason reads as a bug. */}
            <NationalityPicker
              mode="controlled"
              value={data.profile?.nationality}
              options={nationalityOptions}
              onChange={(nationality) => set('profile', { nationality })}
            />
            {/* da7463b4 — THE DATE OF BIRTH AND AGE NOW FILL THEMSELVES FROM THE NRIC HERE TOO.
                They already did on the activated record (item 354a500d) and in the bulk importer
                (feedback b9fd8fd5) and not on the draft, so the Age beside it read "Not Available" for
                the whole time a record was a draft — the exact "the draft screen is not the employee
                screen" complaint this item is. The decision is the SHARED one
                (`deriveDobFromIcInput` + `nextAutofilledDob`, components/ic-dob-autofill.tsx), reached
                through the country pack (`identity.dobFromIC`), never by importing localization/my. */}
            <IdentityNumberField
              mode="controlled"
              nationality={data.profile?.nationality}
              icNumber={data.profile?.icNumber}
              onChange={(icNumber) => set('profile', { icNumber })}
              dateOfBirth={data.profile?.dateOfBirth}
              onDateOfBirthChange={(dateOfBirth) => set('profile', { dateOfBirth })}
            />
            {/* 35b7af0a group 3 — Date of Birth is the SAME field group the Personnel profile card renders
                (components/birth-date-fields.tsx), and it brings the Age with it. The wizard had a bare date
                box and NO age, because the age counter lived in core/leave.ts — a server module a client
                component cannot import — so "Age (auto-calculated)", which the reporter listed as a Profile
                field, simply did not exist at hire. The counter now lives in lib/completed-years.ts and both
                screens read it. Age is display-only: no draft key, no column, recomputed on every render.
                The wizard's own guidance about deriving a blank DOB from the identity number is passed in as
                the hint, so nothing is lost by sharing the field. */}
            <BirthDateFields
              mode="controlled"
              dateOfBirth={data.profile?.dateOfBirth}
              today={today}
              hint={t('hints.dateOfBirth')}
              onChange={(v) => set('profile', { dateOfBirth: v })}
            />
            {/* 35b7af0a group 1 — Gender and Marital Status are no longer the wizard's own selects with
                the wizard's own labels. They are the SAME field group the Personnel profile card renders
                (components/person-details-fields.tsx), drawing on the master lists in
                lib/person-vocabulary.ts. This is not only de-duplication: the wizard's private copy had
                fallen four marital values and one gender value behind the profile screen, so HR could not
                hire anybody as divorced, widowed, separated or undisclosed — while a leave rule written
                for exactly those values was already possible (#12129e77). One list, one set of labels,
                and a value HR can pick here is by construction one core/profile.ts will accept. */}
            <PersonDetailsFields
              mode="controlled"
              gender={data.profile?.gender}
              maritalStatus={data.profile?.maritalStatus}
              onGenderChange={(v) => set('profile', { gender: v })}
              onMaritalStatusChange={(v) => set('profile', { maritalStatus: v })}
            />
          </div>
          {/* a72610af — THE PASSPORT BLOCK, the SAME six fields the Personnel Identity Information card
              renders (components/passport-fields.tsx), under the same heading and in the same order.
              It sits inside Personal Details because that is where the record keeps it.

              OPTIONAL FOR EVERYBODY HERE, including a non-Malaysian. `setPassportProfileMY` makes the
              trio mandatory for a non-Malaysian WHENEVER IT IS CALLED, and `completeEmployeeDraft` calls
              it only when the draft carries a passport value — so this screen never becomes stricter than
              `hireEmployee` or the bulk importer. The one rule it does carry is all-or-nothing, judged by
              `missingByTab` on this tab, where a refusal costs nothing.

              THE ISSUING COUNTRY LIST IS THE NATIONALITY CATALOG, not the country one, because that is
              what the Personnel card is fed (its own comment calls the value a demonym). Passing the
              country catalog here instead would have HR storing "Malaysia" on a draft and "Malaysian" on
              the record — two spellings in one column, which is exactly the drift this item is closing. */}
          <div className="border-t border-border p-4">
            <PassportSectionTitle className="mb-3 text-sm font-medium text-foreground" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <PassportFields
                mode="controlled"
                value={data.profile ?? {}}
                countryOptions={nationalityOptions}
                onChange={(patch) => set('profile', patch)}
              />
            </div>
          </div>
        </Card>
        <Card>
          <SectionHeader title={t('sections.contactAddress')} />
          {/* THE TWO FIELDS CREATE ASKED FOR, still editable — the plan pins only the Company and the
              Employee ID, and an e-mail typed with a typo must not cost HR the whole record. They sit
              under the record's own "Contact & address" heading rather than beside the name, which is
              where the activated record keeps them. */}
          <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
            {workEmail
              ? <WorkEmailRow className="sm:col-span-2" workEmail={workEmail} hint="press">{emailField}</WorkEmailRow>
              : emailField()}
            {/* da7463b4 — `perm-mobile-phone`, the id the activated record's Contact & Address card gives
                this same field. Two fields on this tab are now labelled "Mobile Phone Number" (this one and
                the Correspondence block's own, exactly as on the record), so the id is what tells them
                apart — and it is the id the "same as permanent" pairing is declared against. */}
            <PersonnelField fieldId={"profile.contact_and_permanent_address.phone"} mode="draft">
              <input {...personnelInput("profile.contact_and_permanent_address.phone", 'draft')}
                id="perm-mobile-phone"
                className={inputCls}
                value={data.profile?.phone ?? ''}
                onChange={(e) => set('profile', { phone: e.target.value })}
              />
            </PersonnelField>
            {/* a72610af — Home Phone and Personal E-mail, the SHARED pair the Personnel Contact & Address
                card renders. The e-mail beside them above is the WORK address (`primaryEmail`, the login);
                these two are the employee's own, and the record has always kept both. */}
            <PersonContactExtraFields
              mode="controlled"
              value={data.profile ?? {}}
              homePhoneId="perm-home-phone"
              onChange={(patch) => set('profile', patch)}
            />
          </div>
          {/* ── da7463b4 — THE TWO ADDRESS BLOCKS, the SAME seven fields the Personnel Contact & Address
              card renders (components/address-fields.tsx), under the same two headings, in the same
              order, validated against the same two catalogs.

              NOTHING NEW WAS MODELLED FOR THIS. Every column already exists on `person` (item 3a25f5ee,
              migration 0213; the correspondence phone pair bf953339, migration 0304) and every value
              lands through `updatePerson`, the writer the record's own card saves through. The draft
              simply never carried them, so an address typed here had nowhere to go — the reporter's
              complaint, which is about drift rather than about a missing feature. This item adds NO
              column and NO migration.

              WHY THE TICK IS BETWEEN THEM AND NOT BESIDE THEM: it governs the block below it. Same
              placement as the record's card. What it MEANS here is stronger than there — see
              SameAsPermanentAddressControlled. */}
          <div className="border-t border-border p-4">
            <PermanentAddressTitle className="mb-3 text-sm font-medium text-foreground" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <AddressBlockFields
                mode="controlled"
                side="perm"
                value={{
                  addressLine1: data.profile?.permanentAddressLine1,
                  addressLine2: data.profile?.permanentAddressLine2,
                  addressLine3: data.profile?.permanentAddressLine3,
                  postcode: data.profile?.permanentPostcode,
                  city: data.profile?.permanentCity,
                  state: data.profile?.permanentState,
                  country: data.profile?.permanentCountry,
                }}
                stateOptions={stateOptions}
                countryOptions={countryOptions}
                onChange={(patch) =>
                  set('profile', {
                    ...(patch.addressLine1 !== undefined ? { permanentAddressLine1: patch.addressLine1 ?? '' } : {}),
                    ...(patch.addressLine2 !== undefined ? { permanentAddressLine2: patch.addressLine2 ?? '' } : {}),
                    ...(patch.addressLine3 !== undefined ? { permanentAddressLine3: patch.addressLine3 ?? '' } : {}),
                    ...(patch.postcode !== undefined ? { permanentPostcode: patch.postcode ?? '' } : {}),
                    ...(patch.city !== undefined ? { permanentCity: patch.city ?? '' } : {}),
                    ...(patch.state !== undefined ? { permanentState: patch.state ?? '' } : {}),
                    ...(patch.country !== undefined ? { permanentCountry: patch.country ?? '' } : {}),
                  })
                }
              />
            </div>
          </div>
          <div className="border-t border-border p-4">
            <SameAsPermanentTick
              checked={data.profile?.sameAsPermanent === 'yes'}
              onChange={(on) => set('profile', { sameAsPermanent: on ? 'yes' : '' })}
            />
          </div>
          <div className="border-t border-border p-4">
            <CorrespondenceAddressTitle className="mb-3 text-sm font-medium text-foreground" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <AddressBlockFields
                mode="controlled"
                side="corr"
                disabled={data.profile?.sameAsPermanent === 'yes'}
                value={{
                  addressLine1: data.profile?.correspondenceAddressLine1,
                  addressLine2: data.profile?.correspondenceAddressLine2,
                  addressLine3: data.profile?.correspondenceAddressLine3,
                  postcode: data.profile?.correspondencePostcode,
                  city: data.profile?.correspondenceCity,
                  state: data.profile?.correspondenceState,
                  country: data.profile?.correspondenceCountry,
                }}
                stateOptions={stateOptions}
                countryOptions={countryOptions}
                onChange={(patch) =>
                  set('profile', {
                    ...(patch.addressLine1 !== undefined ? { correspondenceAddressLine1: patch.addressLine1 ?? '' } : {}),
                    ...(patch.addressLine2 !== undefined ? { correspondenceAddressLine2: patch.addressLine2 ?? '' } : {}),
                    ...(patch.addressLine3 !== undefined ? { correspondenceAddressLine3: patch.addressLine3 ?? '' } : {}),
                    ...(patch.postcode !== undefined ? { correspondencePostcode: patch.postcode ?? '' } : {}),
                    ...(patch.city !== undefined ? { correspondenceCity: patch.city ?? '' } : {}),
                    ...(patch.state !== undefined ? { correspondenceState: patch.state ?? '' } : {}),
                    ...(patch.country !== undefined ? { correspondenceCountry: patch.country ?? '' } : {}),
                  })
                }
              />
              {/* bf953339 — the Correspondence block's OWN Mobile/Home pair, as on the record. Disabled
                  with the rest of the block while the tick is on, because they are copied with it. */}
              <CorrespondencePhoneFields
                mobile={data.profile?.correspondenceMobilePhone}
                home={data.profile?.correspondenceHomePhone}
                disabled={data.profile?.sameAsPermanent === 'yes'}
                onChange={(patch) => set('profile', patch)}
              />
            </div>
          </div>
        </Card>
        {/* Board 2c1b2fba — EMERGENCY CONTACT, the record's Profile register (its own card, its own Add,
            the record's fields and the one-Primary rule). Held in the draft until Activate writes each
            contact through `addEmergencyContact`. */}
        <DraftEmergencyContacts
          title={t('sections.emergencyContact')}
          contacts={draftEmergencyContacts(data)}
          onChange={(list) => setList('emergencyContacts', list)}
          relationshipOptions={emergencyRelationshipOptions}
        />
      </>
    ),
    job: (
      <>
        <Card>
          <SectionHeader title={t('sections.organisation')} />
          {/* Board f15cbbcc — the three groups of the Employment tab, from the one shared list, so a field sits in the
              same place before and after hiring. */}
          <div className="space-y-4 p-4">
            {ORGANISATION_ASSIGNMENT_GROUPS.map((group, index) => (
              <section key={group.key} data-organisation-group={group.key} aria-label={organisationGroupLabel[group.key]} className={`space-y-3 ${index ? 'border-t border-border pt-4' : ''}`}>
                <h3 className={ORGANISATION_GROUP_HEADING}>{organisationGroupLabel[group.key]}</h3>
                <div className={ORGANISATION_ASSIGNMENT_GRID}>
                  {group.fields.map((field) => <Fragment key={field}>{organisationCells[field]}</Fragment>)}
                </div>
              </section>
            ))}
          </div>
        </Card>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Board 2c1b2fba — DIRECT SUPERIOR IN ITS OWN CARD, as on the record (`directSuperiorTitle`). The
              control, its candidates and its stored key are unchanged; only its place moved. */}
          <Card>
            <SectionHeader title={t('sections.directSuperior')} />
            <div className="grid grid-cols-1 gap-4 p-4">
              {/* r392 (685d2380 step 1) — "Direct Superior", the Personnel record's word for it, found by
                  SEARCHING (Employee ID or part of a name). No `name`, so nothing is posted by a hidden input — the
                  pick is written into the draft state under the STORED key it has always had
                  (`reportingManagerEmploymentId`), which `completeEmployeeDraft` hands `hireEmployee` unchanged.
                  The people offered are unchanged too: page.tsx still reads
                  `listManagerCandidates(session, { companyIds: scopeIds })`. 9d152a92 — the 5-choice rule: with
                  fewer than 5 candidates it is a plain select; a stored id no longer offered still shows. */}
              <PersonnelField fieldId={"employment.direct_superior_and_history.superioremploymentid"} mode="draft">
                {(() => {
                  const superiorOptions = managers.map((m) => ({ value: m.id, label: m.label }));
                  const superior = data.employment?.reportingManagerEmploymentId ?? '';
                  return (
                    <ChoiceSelect {...personnelControl("employment.direct_superior_and_history.superioremploymentid", 'draft')}
                      className={inputCls}
                      value={superior}
                      options={superiorOptions}
                      blank={template ? notSet : t('directSuperiorNone')}
                      legacy={legacyChoice(superior, superiorOptions, (stored) => `${stored} `)}
                      searchPlaceholder={t('directSuperiorSearch')}
                      noResultsLabel={t('directSuperiorNoResults')}
                      onChange={(v) => set('employment', { reportingManagerEmploymentId: v })}
                    />
                  );
                })()}
              </PersonnelField>
            </div>
          </Card>
          {/* Board 2c1b2fba — COST CENTER ALLOCATION replaces the single Cost Center select, as on the record:
              one or more cost centres with percentages, at most 100% in total, effective from the Group Join
              Date. A legacy single `costCenterId` reads as one row at 100% (`draftCostAllocations`) and is
              only written as a list when HR changes it and saves. */}
          {allCompanies ? <OneCompanyOnly title={t('sections.costCenterAllocation')} note={tRoot('hiringDefaults.templateForm.companyOnly')} /> : (
          <DraftCostAllocations
            title={t('sections.costCenterAllocation')}
            rows={draftCostAllocations(data)}
            onChange={(rows) => setList('costAllocations', rows)}
            choices={costCenters.filter((c) => visible(c, false)).map((c) => ({ id: c.id, label: c.label }))}
            allCostCenters={costCenters.map((c) => ({ id: c.id, label: c.label }))}
            emptyNote={orgEmpty(costCenters) && (
              <p className="text-xs text-muted-foreground">{t('orgLabelsEmptyForCompany')}</p>
            )}
          />
          )}
        </div>
        <Card>
          <SectionHeader title={t('sections.employmentDates')} />
          <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
            {/* a72610af — same correction as the Employment Type select above: today's date is SEEDED
                into the draft by page.tsx, so this `??` is a guard rather than the screen's only
                statement of it. Before that it showed today and stored nothing. */}
            {/* r392 (685d2380 step 1) — labelled "Group Join Date", the Personnel record's name for the
                column this lands in. NOTHING MOVED: `hireEmployee` has always written BOTH hired_on (shown
                as Group Join Date) and join_date (the Join Date for the current company) from this one
                value, and the hint says so. The draft key stays `hiredOn`. */}
            <PersonnelField fieldId={"employment.employment_dates_and_service.hiredon"} mode="draft">
              <input {...personnelInput("employment.employment_dates_and_service.hiredon", 'draft')}

                className={inputCls}
                value={shownJoinDate}
                onChange={(e) => set('employment', { hiredOn: e.target.value })}
              />
              {/* 89ea527b — Group Join Date and Join Date are the same day at creation and become
                  movement-only afterwards. The wizard captures the one date, as the ticket asks. */}
              <p className="mt-1 text-xs text-muted-foreground">{template ? tRoot('hiringDefaults.templateForm.joinDateHint') : t('hints.groupJoinDate')}</p>
            </PersonnelField>
            {/* Board 2c1b2fba — JOIN DATE, read-only, as the record lays the card out: a new employee starts
                the group and the company on the same day (`hireEmployee` writes join_date = hired_on), so it
                mirrors the Group Join Date. After activation it moves only through a movement event. */}
            <PersonnelField fieldId="employment.employment_dates_and_service.joindate" mode="draft">
              <input {...personnelDisplay('employment.employment_dates_and_service.joindate')} readOnly disabled
                className={`${inputCls} bg-muted/50`} value={shownJoinDate} />
              <p className="mt-1 text-xs text-muted-foreground">{t('hints.joinDate')}</p>
            </PersonnelField>
            {/* 8590615a — for a CONTRACT hire this one date is the contract end date, so it says so. The
                field, its state and its draft key are unchanged (`provisionalEndOn`); only the label and the
                hint switch, and `hireEmployee` copies a contract hire's value into
                `employment.contract_end_date` as well, which is what closes the two-homes gap.

                r392 (685d2380 step 1) — THE BOX EXISTS ONLY FOR CONTRACT AND INTERN (`draftShowsEndDateBox`).
                For Full-Time the end of probation is worked out from the Probation Period below and shown
                as a read-only line; Part-Time carries no end date (Activate sends null whatever is stored).
                Literal `t()` calls per type, never a computed key (test/i18n-coverage.test.ts check C). */}
            {showsEndDateBox && (
              <PersonnelField fieldId={isContractHire ? 'employment.employment_dates_and_service.contractenddate' : 'employment.draft_only_employment_fields.internshipenddate'} mode="draft">
                <input {...personnelInput(isContractHire ? 'employment.employment_dates_and_service.contractenddate' : 'employment.draft_only_employment_fields.internshipenddate', 'draft')}

                  className={inputCls}
                  value={data.employment?.provisionalEndOn ?? ''}
                  onChange={(e) => set('employment', { provisionalEndOn: e.target.value })}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {isContractHire ? t('hints.contractEndDate') : t('hints.internshipEndDate')}
                </p>
              </PersonnelField>
            )}
            {/* a72610af — PROBATION, EXTENDED PROBATION, THE CONFIRMATION DATE AND THE TWO NOTICE
                PERIODS, each the SHARED control the Personnel Employment Dates card renders
                (components/employment-period-fields.tsx). All OPTIONAL.

                THEY DO NOT LAND THROUGH `hireEmployee` — `HireParams` accepts none of them. The columns
                live on `employment` and `setEmploymentInfo` writes them, which is why the draft could
                not carry them before: `completeEmployeeDraft` now composes hire-then-setEmploymentInfo,
                the same pair `commitEmployeeImport` has used since item 2983802f.

                THE EXTENDED CONFIRMATION DATE IS NOT HERE and must not be added. Item d27961e3 made
                probation extensions Movement-only: `setEmploymentInfo` honours that date solely under the
                `probationExtension` movement tag and silently ignores an untagged save, so a box for it
                on this screen would appear to work and do nothing. */}
            {/* Board 2c1b2fba — THE RECORD'S TWO GROUPS: "Probation Information" (period, when it ends,
                extension, confirmation) and "Notice Period Information" (the two notice periods). Same
                controls and draft keys as before; only the headings and the grouping are new. */}
            <div className="sm:col-span-2" data-probation-group>
              <h3 className="mb-3 text-sm font-medium text-foreground">{t('sections.probationGroup')}</h3>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <EmploymentPeriodField
                  mode="controlled"
                  labelKey="probationPeriod"
                  value={data.employment?.probationValue}
                  unit={data.employment?.probationUnit}
                  onChange={(patch) =>
                    set('employment', {
                      ...(patch.value !== undefined ? { probationValue: patch.value } : {}),
                      ...(patch.unit !== undefined ? { probationUnit: patch.unit } : {}),
                    })
                  }
                />
                <EmploymentPeriodField
                  mode="controlled"
                  labelKey="extendedProbationPeriod"
                  value={data.employment?.extendedProbationValue}
                  unit={data.employment?.extendedProbationUnit}
                  onChange={(patch) =>
                    set('employment', {
                      ...(patch.value !== undefined ? { extendedProbationValue: patch.value } : {}),
                      ...(patch.unit !== undefined ? { extendedProbationUnit: patch.unit } : {}),
                    })
                  }
                />
                <ConfirmationDateField
                  mode="controlled"
                  value={data.employment?.confirmationDate}
                  onChange={(confirmationDate) => set('employment', { confirmationDate })}
                />
                {/* r392 (685d2380 step 1) — FULL-TIME ONLY: when probation ends, READ-ONLY, from the SAME
                    `draftProvisionalEndOn` that `completeEmployeeDraft` hands `hireEmployee`, so the date on
                    this line is the date the employee is created with. A pre-r392 draft with no period keeps
                    the end date it already holds, and the line says that is where it came from. */}
                {employmentType === 'full_time' && (!template || endDate.date) && (
                  <p className="self-end text-sm text-muted-foreground sm:col-span-2 lg:col-span-3" data-probation-ends>
                    {endDate.source === 'period' && endDate.date
                      ? t('probationEndsOn', { date: endDate.date })
                      : endDate.source === 'stored' && endDate.date
                        ? t('probationEndsOnStored', { date: endDate.date })
                        : t('probationEndsNone')}
                  </p>
                )}
              </div>
            </div>
            <div className="sm:col-span-2" data-notice-group>
              <h3 className="mb-3 text-sm font-medium text-foreground">{t('sections.noticeGroup')}</h3>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <EmploymentPeriodField
                  mode="controlled"
                  labelKey="noticeBeforeConfirmation"
                  value={data.employment?.noticeBeforeConfirmationValue}
                  unit={data.employment?.noticeBeforeConfirmationUnit}
                  onChange={(patch) =>
                    set('employment', {
                      ...(patch.value !== undefined ? { noticeBeforeConfirmationValue: patch.value } : {}),
                      ...(patch.unit !== undefined ? { noticeBeforeConfirmationUnit: patch.unit } : {}),
                    })
                  }
                />
                <EmploymentPeriodField
                  mode="controlled"
                  labelKey="noticeAfterConfirmation"
                  value={data.employment?.noticeAfterConfirmationValue}
                  unit={data.employment?.noticeAfterConfirmationUnit}
                  onChange={(patch) =>
                    set('employment', {
                      ...(patch.value !== undefined ? { noticeAfterConfirmationValue: patch.value } : {}),
                      ...(patch.unit !== undefined ? { noticeAfterConfirmationUnit: patch.unit } : {}),
                    })
                  }
                />
              </div>
            </div>
          </div>
        </Card>
      </>
    ),
    bankStatutory: (
      <>
        <Card>
          <SectionHeader title={t('sections.bank')} />
          <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
            {/* 35b7af0a group 5 — Bank and Bank Account Number are the SAME field group the Personnel Bank
                Information card renders (components/bank-account-fields.tsx). The wizard's Bank was a
                FREE-TEXT box where that card has been a pick-from-the-BNM-catalog select since item
                ef720d3a — so a hire could be created with "may bank" typed by hand, which reads fine to a
                human, shows unremarkably on the Personnel screen, and only surfaces when the first salary
                payment file is built for that employee. A bank name already typed into a draft is
                preserved as its own option rather than silently rewritten. The all-or-nothing rule stays
                the wizard's hint (missingByTab enforces it). */}
            <BankAccountFields
              mode="controlled"
              bankName={data.statutory?.bankName}
              bankAccountNo={data.statutory?.bankAccountNo}
              hint={t('hints.bankAccount')}
              onChange={(patch) => set('statutory', patch)}
            />
          </div>
          {/* Board 2c1b2fba — BANK PAYEE RESIDENCY, the record's select (components/bank-info-card.tsx): its
              three answers, its help text, in the record's words (`maybankPayment.*`). Blank = not recorded.
              Lands through `pack.statutory.setBank` at Activate; never inferred from tax residency. */}
          <div className="px-4 pb-4" data-bank-payee-residency>
            <PersonnelField fieldId="bank_statutory.bank_information.bankpayeeresidency" mode="draft">
              <ChoiceSelect {...personnelControl('bank_statutory.bank_information.bankpayeeresidency', 'draft')}
                aria-label={tRoot('maybankPayment.payeeResidency')} className={inputCls}
                value={data.statutory?.bankPayeeResidency ?? ''}
                onChange={(next) => set('statutory', { bankPayeeResidency: next })}
                blank={tRoot('maybankPayment.notRecorded')}
                options={[
                  { value: 'resident', label: tRoot('maybankPayment.resident') },
                  { value: 'non_resident', label: tRoot('maybankPayment.nonResident') },
                ]} />
              <p className="mt-1 text-xs text-muted-foreground">{tRoot('maybankPayment.residencyHelp')}</p>
            </PersonnelField>
          </div>
          {/* r393 (685d2380 step 3a) — the custom payment holder, the SAME field group the Active profile's
              Bank Information card renders (components/custom-holder-fields.tsx). Ticking one opens its box;
              a ticked box left blank is listed as still needed (`missingByTab`) and refused before the
              employee is created. Everything entered lands through `pack.statutory.setBank` at Activate. */}
          <div className="px-4 pb-4" data-custom-holder>
            <CustomHolderFields
              mode="controlled"
              value={{
                enableCustomHolderName: data.statutory?.enableCustomHolderName,
                customHolderName: data.statutory?.customHolderName,
                enableCustomHolderId: data.statutory?.enableCustomHolderId,
                customHolderId: data.statutory?.customHolderId,
              }}
              onChange={(patch) => set('statutory', patch)}
            />
          </div>
        </Card>
        {/* r393 (item 685d2380 step 3b) — STATUTORY (MALAYSIA) IN THE ACTIVE PROFILE'S OWN THREE SECTIONS:
            EPF contribution, SOCSO & EIS information and Income Tax (PCB), with the same legends, fields,
            choices and wording (app/admin/personnel/[employmentId]/page.tsx statutoryCard + IdentityTaxCard),
            every control the SHARED one in its controlled branch. The "Identification & Tax" card the draft
            had is gone (its `sections.identityTax` key is retired, not deleted), and the training levy moved
            to its own Others Statutory card below, as on the record. What each value does at Activate, and
            which refusals are provoked before the employee is created, is in core/employee-draft.ts. */}
        <Card>
          <SectionHeader title={t('sections.statutoryMalaysia')} />
          <div className="flex flex-col gap-6 p-4">
            <EpfContributionSection>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* 35b7af0a group 4 — EPF Number and EPF Citizenship are the SAME field group the Personnel
                    Bank & Statutory tab renders (components/epf-registration-fields.tsx). The wizard's private
                    copy had drifted in wording and carried a fourth "— Not set —" citizenship option that
                    cannot be stored: `epf_citizenship` is NOT NULL DEFAULT 'citizen', so leaving it blank at
                    hire produced 'citizen' anyway and the profile screen then showed "Malaysian citizen" for a
                    foreign worker whose recruiter had deliberately left it unset. Three real choices now, the
                    same three on both screens. The default is DISPLAYED, not written into the draft —
                    completeEmployeeDraft creates the statutory row only when some statutory field is non-blank
                    (hasAnyStatutory), so writing 'citizen' just because the field was shown would conjure a
                    statutory row for every hire that has none today. */}
                <EpfRegistrationFields
                  mode="controlled"
                  epfNumber={data.statutory?.epfNumber}
                  epfCitizenship={data.statutory?.epfCitizenship}
                  onChange={(patch) => set('statutory', patch)}
                />
                {/* a72610af, r393 (685d2380 step 3b) — THE WHOLE EPF ELECTION: the seven categories and the
                    rate and amount boxes the Personnel EPF card shows, from the SAME component
                    (components/epf-election.tsx, controlled branch). The boxes are stored as the strings
                    typed; Activate sends them through the SAME `mapEpfUiMode` the record's form does, after
                    the pack's own rule has judged them. A refused box is named on the still-needed list. */}
                <EpfElectionControlled
                  value={{
                    epfMode: data.statutory?.epfMode,
                    epfEmployeeRate: data.statutory?.epfEmployeeRate,
                    epfEmployerRate: data.statutory?.epfEmployerRate,
                    epfEmployeeAmount: data.statutory?.epfEmployeeAmount,
                    epfEmployerAmount: data.statutory?.epfEmployerAmount,
                    epfManualReason: data.statutory?.epfManualReason,
                  }}
                  onChange={(patch) => set('statutory', patch)}
                />
              </div>
              {/* a72610af — the EMPLOYER BEARS switches. The contribution is still computed and reported IN
                  FULL on both legs; what changes is who funds the EMPLOYEE's share — the employer, out of
                  cost, instead of a deduction from net pay. Each is the SAME switch the Personnel card
                  renders, and (r393) now sits in the SAME section it does: EPF here, the other three under
                  SOCSO & EIS. */}
              <EmployerBearsSwitch
                mode="controlled"
                field="employerBearsEpf"
                value={data.statutory?.employerBearsEpf}
                onChange={(employerBearsEpf) => set('statutory', { employerBearsEpf })}
              />
            </EpfContributionSection>

            {/* r393 (685d2380 step 3b) — the record's SOCSO & EIS fieldset (components/statutory-sections.tsx,
                which speaks the record's namespace): the registration fields, then Eligibility — "Subject to
                SKBBK", stored 'yes' / 'no'; absent and 'no' both land as the new-employee default, off — and
                the three employer-bears switches, beside the scheme they belong to as on the record. */}
            <SocsoEisSection
              subjectToSkbbk={data.statutory?.subjectToSkbbk}
              onSubjectToSkbbk={(subjectToSkbbk) => set('statutory', { subjectToSkbbk })}
              employerBears={
                <>
                  <EmployerBearsSwitch
                    mode="controlled"
                    field="employerBearsSocso"
                    value={data.statutory?.employerBearsSocso}
                    onChange={(employerBearsSocso) => set('statutory', { employerBearsSocso })}
                  />
                  <EmployerBearsSwitch
                    mode="controlled"
                    field="employerBearsEis"
                    value={data.statutory?.employerBearsEis}
                    onChange={(employerBearsEis) => set('statutory', { employerBearsEis })}
                  />
                  <EmployerBearsSwitch
                    mode="controlled"
                    field="employerBearsSkbbk"
                    value={data.statutory?.employerBearsSkbbk}
                    onChange={(employerBearsSkbbk) => set('statutory', { employerBearsSkbbk })}
                  />
                </>
              }
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {/* 35b7af0a group 7 — SOCSO/EIS is the SAME group the Personnel Bank & Statutory tab renders
                    (components/socso-eis-fields.tsx). The wizard was a whole consolidation behind: item
                    a7271737 made the CATEGORY the single per-scheme control on that screen, and the wizard
                    still offered the legacy "EIS eligible" yes/no with no SOCSO category at all — so a hire
                    created here could not be put in SOCSO First or Second category, and the same employee
                    opened on Personnel a minute later showed a different question with more answers. The
                    number also now defaults to a Malaysian employee's IC exactly as that card does. */}
                <SocsoEisFields
                  mode="controlled"
                  value={{
                    socsoNumber: data.statutory?.socsoNumber,
                    socsoCategory: data.statutory?.socsoCategory,
                    eisCategory: data.statutory?.eisCategory,
                    perkesoFirstRegisteredOn: data.statutory?.perkesoFirstRegisteredOn,
                    socsoEisPermanentResident: data.statutory?.socsoEisPermanentResident,
                  }}
                  // Board f9b437f4 — the PERKESO entry date that decides a foreign worker's Auto SOCSO category.
                  perkesoFirstRegistered
                  // Board f9b437f4 revision 3 — the Permanent Resident tick and the "Auto: ..." lines, from the Profile
                  // step's date of birth and Nationality and the Group Join Date this hire will have.
                  autoExplain={{ dateOfBirth: data.profile?.dateOfBirth, groupJoinDate: joinDate, asOf: today }}
                  icNumber={data.profile?.icNumber}
                  // 35b7af0a group 8 — the wizard now ASKS for the nationality (Profile step), so the
                  // IC-derived number default fires here exactly as it does on the Personnel card. It had to
                  // be `undefined` before: defaultSocsoEisNumber keys on nationality, and inferring
                  // "Malaysian" from a 12-digit IC would have filed a foreign worker's SOCSO number silently.
                  // `completeEmployeeDraft` applies the same default server-side, so a number merely shown
                  // here is also the number stored.
                  nationality={data.profile?.nationality}
                  country="MY"
                  onChange={(patch) => set('statutory', patch)}
                />
              </div>
            </SocsoEisSection>

            {/* r393 (685d2380 step 3b) — the record's Income Tax (PCB) section: Tax information, Children (PCB
                relief) and "Employer bears tax contribution" (stored 'yes' / 'no'; lands through
                `pack.statutory.setTax` at Activate). */}
            <IncomeTaxSection
              employerBearsTax={data.statutory?.employerBearsTax}
              onEmployerBearsTax={(employerBearsTax) => set('statutory', { employerBearsTax })}
              taxInformation={
                <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <TaxNumberField
                    value={data.statutory?.taxNumber}
                    onChange={(taxNumber) => set('statutory', { taxNumber })}
                  />
                  {/* 35b7af0a group 6 — Tax Category is the SAME control the Personnel Identification & Tax
                      card renders (components/tax-category-field.tsx). The wizard's private select labelled its
                      options "1", "2" and "3"; the Personnel card has always named the five circumstances they
                      stand for. Whoever creates the hire now sees exactly what whoever edits it sees, which is
                      the point of this item — a category picked wrongly here is invisible afterwards and is
                      simply the wrong monthly tax until somebody notices. */}
                  <TaxCategoryField
                    mode="controlled"
                    value={data.statutory?.taxCategory}
                    onChange={(taxCategory) => set('statutory', { taxCategory })}
                    notSetLabel={t('notSet')}
                  />
                  {/* r393 (685d2380 step 3b) — THE FULL LIST of income tax residency choices, the SAME select
                      the Personnel Income Tax (PCB) card renders (components/tax-residency-field.tsx). It
                      replaces the old Yes/No "Tax resident" (`isResident`, kept in the blob as legacy and
                      mapped forward by `draftTaxResidency` when no choice has been made, so a draft saved
                      before this change shows — and activates on — what it always would have). Under "Not
                      subject to income tax" it is disabled and shows that instead, as on the record. */}
                  <IncomeTaxResidentField
                    none={data.statutory?.taxCategory === 'none'}
                    value={draftTaxResidency(data.statutory) ?? ''}
                    onChange={(taxResidency) => set('statutory', { taxResidency })}
                    notSetLabel={t('notSet')}
                  />
                  {/* a72610af — THE TWO DISABILITY RELIEFS (OKU), the SAME controls the Personnel Income Tax
                      (PCB) card renders (components/tax-relief-fields.tsx). Both default to "No", so a draft
                      nobody has touched claims nothing.

                      WHY THEY BELONG AT HIRE rather than only afterwards: monthly tax is worked out from the
                      year to date, so setting a relief later makes the month of the change absorb the whole
                      year-to-date correction. Set here, there is no correction to absorb. */}
                  <DisabledReliefField
                    mode="controlled"
                    field="disabledIndividual"
                    value={data.statutory?.disabledIndividual}
                    onChange={(disabledIndividual) => set('statutory', { disabledIndividual })}
                  />
                  <DisabledReliefField
                    mode="controlled"
                    field="disabledSpouse"
                    value={data.statutory?.disabledSpouse}
                    onChange={(disabledSpouse) => set('statutory', { disabledSpouse })}
                  />
                </div>
                <DisabledReliefHints />
                </>
              }
              childRelief={
                <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {/* a72610af — HOW CHILD RELIEF IS MAINTAINED, the SAME control the Personnel card renders. */}
                  <ChildReliefModeField
                    mode="controlled"
                    value={data.statutory?.childReliefMode}
                    onChange={(childReliefMode) => set('statutory', { childReliefMode })}
                  />
                  {/* The head count typed on a draft, kept as it was. The figures the record works out from
                      the saved family (the qualifying-children count and the relief amount) appear once the
                      employee exists — the plan's "Good to know" says so. */}
                  <PersonnelField fieldId={"bank_statutory.income_tax_pcb.numchildren"} mode="draft">
                    <input {...personnelInput("bank_statutory.income_tax_pcb.numchildren", 'draft')}


                      className={inputCls}
                      value={data.statutory?.numChildren ?? ''}
                      onChange={(e) => set('statutory', { numChildren: e.target.value })}
                    />
                  </PersonnelField>
                </div>
                {/* 99b2d6c0 (r336) — the same explanation of "Auto (from table)" the Personnel card now
                    carries, on the screen where the mode is FIRST chosen. */}
                <ChildReliefModeHint />
                {/* Board 2c1b2fba — THE DECLARED CHILD-RELIEF TABLE, under "Auto (from table)" exactly where
                    the record's Income Tax (PCB) card shows it (components/identity-tax-card.tsx): the five
                    LHDN categories × 100% / 50%, whole numbers of zero or more, the record's own captions.
                    (The approved plan's wording said "Manual"; the record shows the grid under Auto (from
                    table), and the draft follows the record.) The boxes are stored as typed
                    (`draftChildReliefKey`) and handed to `pack.statutory.setTax` at Activate. */}
                {(data.statutory?.childReliefMode ?? '').trim() === 'auto_table' && (
                  <div className="rounded-md border border-border bg-card/60 p-3" data-child-relief-table>
                    <p className="mb-2 text-xs text-muted-foreground">{tRoot('people.detail.childReliefTableNote')}</p>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                          <tr>
                            <th className="py-1.5 pr-4 font-medium">{tRoot('people.detail.childReliefTableCategoryCol')}</th>
                            <th className="py-1.5 pr-4 font-medium">{tRoot('people.detail.childReliefTableFullCol')}</th>
                            <th className="py-1.5 font-medium">{tRoot('people.detail.childReliefTableHalfCol')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {DRAFT_CHILD_RELIEF_CATEGORIES.map((category) => (
                            <tr key={category} className="border-t border-border">
                              <td className="py-1.5 pr-4 align-middle">{childReliefCategoryLabel[category]}</td>
                              {(['full', 'half'] as const).map((share) => {
                                const fieldId = CHILD_RELIEF_GRID_FIELDS[category][share];
                                const key = draftChildReliefKey(category, share);
                                return (
                                  <td key={share} className="py-1.5 pr-4">
                                    <input {...personnelInput(fieldId, 'draft')}
                                      aria-label={personnelFormLabel(fieldId, (k, fallback) => (tRoot.has(k) ? tRoot(k) : fallback))}
                                      className={`${inputCls} max-w-24`}
                                      value={data.statutory?.[key] ?? ''}
                                      onChange={(e) => set('statutory', { [key]: e.target.value } as StatutoryPatch)} />
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
                </>
              }
            />
          </div>
        </Card>
        {/* r393 (685d2380 step 3b) — OTHERS STATUTORY, its own card as on the record (below Statutory
            (Malaysia), the reporter-specified order there). a72610af — the per-employee TRAINING LEVY switch
            (HRD Corp / HRDF). A TRI-STATE whose default option is not "unset" but "follow the company's HRDF
            registration default", which is what every employee does until somebody overrides them. Feedback
            57840a6e is why that distinction matters: a control that wrote an explicit No by default excluded a
            whole company's staff from the levy for ever. */}
        <Card>
          <SectionHeader title={t('sections.othersStatutory')} />
          <OthersStatutoryBody>
            <HrdfSubjectField
              mode="controlled"
              value={data.statutory?.subjectToHrdf}
              onChange={(subjectToHrdf) => set('statutory', { subjectToHrdf })}
            />
          </OthersStatutoryBody>
        </Card>
      </>
    ),
    payroll: (
      <>
      <Card data-compensation-card>
        <SectionHeader title={t('sections.compensation')} />
        <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
            {/* r374 (item 7dbaf677) — THE FLOOR IS ZERO, AND BLANK IS ALLOWED.
                The floor here used to be one sen (a min of 0.01 — DELIBERATELY NOT WRITTEN AS THE
                ATTRIBUTE, so a census grep for that floor across app/ and components/ does not get a
                false hit from this sentence; CLAUDE.md §8 says the same about the import ratchet). It
                was the only such floor on a basic salary anywhere in the tree, and with `missingByTab`
                demanding an amount above zero it kept Activate switched off until somebody typed one.
                A Director paid Director Fees quarterly has no monthly basic, so HR had to invent a
                figure. `min="0"` keeps the browser refusing a NEGATIVE amount — which `setCompensation`
                also refuses now, so the box and the service agree — while leaving blank and zero
                reachable. The placeholder says so in the box itself. */}
            <PersonnelField fieldId={"payroll.basic_salary_and_salary_history.basicsalary"} mode="draft">
              <input {...personnelInput("payroll.basic_salary_and_salary_history.basicsalary", 'draft')}



                placeholder={template ? notSet : t('fields.basicSalaryBlankPlaceholder')}
                className={inputCls}
                value={data.payroll?.basicSalary ?? ''}
                onChange={(e) => set('payroll', { basicSalary: e.target.value })}
              />
            </PersonnelField>
            {/* Board 2c1b2fba — THE MONTHLY ALLOWANCE BOX IS GONE, as it is from the record: recurring amounts
                are Pay items now (below). A LEGACY draft that still holds an amount shows it READ-ONLY with a
                note, so nothing disappears without warning; Activate still carries it (core/employee-draft.ts)
                until HR moves it into a Pay item. */}
            {holdsAmount(data.payroll?.monthlyAllowance) && (
              <PersonnelField fieldId={"payroll.draft_initial_monthly_allowance.monthlyallowance"} mode="draft">
                <input {...personnelDisplay("payroll.draft_initial_monthly_allowance.monthlyallowance")} readOnly disabled
                  className={`${inputCls} bg-muted/50`} value={data.payroll?.monthlyAllowance ?? ''} data-legacy-monthly-allowance />
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{t('hints.legacyMonthlyAllowance')}</p>
              </PersonnelField>
            )}
            {/* 35b7af0a group 2 — Pay Mode, Payment Term and Rate are the SAME component the Personnel
                Payroll tab and the salary-history edit flow already used
                (components/pay-structure-fields.tsx). The wizard's private copy had drifted in wording
                (its Payment Term said "Fortnightly" where every other screen says "Bi-Weekly") and never
                carried the rule: it showed a bare Rate box on every hire, including monthly ones where a
                rate means nothing. Now the box appears only for a non-monthly pay mode, is labelled
                "per day" / "per hour", and is required for daily/hourly — the same rule
                `missingByTab` already enforced invisibly and `setCompensation` enforces server-side.

                CLEARING THE RATE ON A SWITCH BACK TO MONTHLY is a wizard-only concern, hence the patch
                here rather than inside the shared component. On the Personnel form the Rate input simply
                unmounts and stops being submitted; the wizard holds a DRAFT object, so a rate typed under
                "hourly" would otherwise sit invisibly in the draft and reach setCompensation on create. */}
            <PayStructureFields
              mode="controlled"
              payMode={(data.payroll?.payMode ?? 'monthly') as PayModeOption}
              paymentTerm={data.payroll?.paymentTerm ?? 'monthly'}
              rateAmount={data.payroll?.rateAmount ?? ''}
              stored={{ payMode: data.payroll?.payMode, paymentTerm: data.payroll?.paymentTerm }}
              /* r374 — the reporter's requirement 3 names Pay Mode and Payment Term alongside Remarks
                 when there is no basic amount. They are marked required ON SCREEN and NOT by presence:
                 both are <select>s that always carry a value, and this very screen displays "Monthly"
                 for a draft that stores neither field (the `?? 'monthly'` above, with no matching
                 write) — so a presence rule would refuse a draft that looks complete. CLAUDE.md §8. */
              markRequired={noBasicSalary}
              requiredAriaLabel={t('requiredField')}
              onChange={(patch) =>
                set('payroll', {
                  ...patch,
                  ...(patch.payMode === 'monthly' ? { rateAmount: '' } : {}),
                  // "Not set", offered on a template only.
                  ...(patch.payMode !== undefined && !patch.payMode ? { payMode: undefined, rateAmount: '' } : {}),
                })
              }
            />
            {/* r374 — REMARKS IS WHERE THE REASON GOES, and with no basic amount it is compulsory. That
                is the reporter's own condition (expected_behavior 4-5) and the only thing left of the
                refusal they rejected: a mistyped zero and a deliberate one are indistinguishable on the
                day they are saved, months before any run, and this one sentence tells them apart. The
                star and the hint below are driven by the SAME predicate `missingByTab` uses. */}
            <PersonnelField
              fieldId={"payroll.basic_salary_and_salary_history.remarks"} mode="draft" context={{noBasicSalary}}
            >
              <input {...personnelInput("payroll.basic_salary_and_salary_history.remarks", 'draft')}
                className={inputCls}
                placeholder={askWhyNoSalary ? t('fields.remarksNoBasicPlaceholder') : undefined}
                value={data.payroll?.remarks ?? ''}
                onChange={(e) => set('payroll', { remarks: e.target.value })}
              />
            </PersonnelField>
            {/* SAID WHERE IT IS NEEDED, not after a save is refused. The outstanding list above the
                Activate button names the tab and the field; this names the RULE, on the tab, the moment
                the amount goes blank or to zero. */}
            {askWhyNoSalary && (
              <p className="text-xs text-amber-700 sm:col-span-2 dark:text-amber-400">
                {t('hints.noBasicSalary')}
              </p>
            )}
            {/* r393 (685d2380 step 2), moved by board 2c1b2fba — PAYMENT METHOD, the record's own select, now
                inside Basic Salary and REQUIRED: blank ("Not specified") keeps Activate switched off and is
                listed as still needed (`missingByTab` → `paymentMethod`), until HR picks Bank Transfer,
                Cheque or Cash. Bank Transfer also needs the bank and the account number from the Bank &
                Statutory tab (`paymentMethodBank`, the SAME predicate the record's writer refuses with), and
                the hint beside the select says so where the choice is made. The separate "How this employee
                is paid" card it used to sit in would now be empty, so it is gone. */}
            <div className="flex flex-col gap-1.5" data-payment-method>
              <PaymentMethodField
                mode="controlled"
                value={data.payroll?.paymentMethod}
                onChange={(paymentMethod) => set('payroll', { paymentMethod })}
                markRequired
                requiredAriaLabel={t('requiredField')}
              />
              <p className="text-xs text-muted-foreground">{t('hints.paymentMethodBankTransfer')}</p>
            </div>
        </div>
      </Card>
      {/* Board 2c1b2fba — PAY ITEMS, the record's section, shown where the record shows it: Payroll on for
          the draft's company AND a non-empty ready catalogue. Lines are held in the draft and written by
          `setEmploymentPayComponent` at Activate, starting on the Group Join Date by default. */}
      {allCompanies && <OneCompanyOnly title={t('sections.payItems')} note={tRoot('hiringDefaults.templateForm.companyOnly')} />}
      {!allCompanies && payrollOn && payComponents.length > 0 && (
        <DraftPayItems
          title={t('sections.payItems')}
          items={draftPayItems(data)}
          onChange={(list) => setList('payItems', list)}
          components={payComponents}
          groupJoinDate={shownJoinDate}
        />
      )}
      {/* r393 — THE PAYROLL POLICY, only where Payroll is switched on for this company (the record's
          `payrollOn` rule). The list is the record's: this company's active policies, blank = the Monthly
          default. The company is fixed on a draft (see the header), so a pick can never be left pointing
          at another company's policy by this screen; Activate refuses one that a blob somehow carries. */}
      {(allCompanies || payrollOn) && (
        <Card>
          <SectionHeader title={t('sections.payrollPolicy')} />
          <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2" data-payroll-policy>
            <PayrollPolicyField
              mode="controlled"
              value={data.payroll?.payrollPolicyId}
              policies={payrollPolicies}
              onChange={(payrollPolicyId) => set('payroll', { payrollPolicyId })}
            />
            <PayrollPolicyHint className="text-xs text-muted-foreground sm:col-span-2" />
          </div>
        </Card>
      )}
      </>
    ),
    /* 759dfc7d work item 1 — FAMILY, the one tab of the activated record a draft could never have had,
       because `employee_dependent` is keyed to a person and a draft creates none. It is edited into the
       draft's own blob and materialised into real rows at Activate. It brings its OWN card (titled from
       `people.detail.family.title`, the record's own key) because it is a register with a table and a
       dialog rather than a grid of fields. */
    /* Board 2c1b2fba — QUALIFICATION, the record's register: optional, at most one Highest, written by
       `addQualification` at Activate. Its own card, titled with the record's own heading. */
    qualification: (
      <DraftQualifications
        title={t('sections.qualification')}
        qualifications={draftQualifications(data)}
        onChange={(list) => setList('qualifications', list)}
        levelOptions={qualificationLevelOptions}
      />
    ),
    family: template ? (
      <OneCompanyOnly title={tRoot('people.detail.family.title')} note={tRoot('hiringDefaults.templateForm.perPerson')} />
    ) : (
      <DraftFamilyStep
        members={draftFamily(data)}
        onChange={setFamily}
        relationshipOptions={relationshipOptions}
        countryOptions={countryOptions}
      />
    ),
  };

  /**
   * Board 2c1b2fba — THE NEXT BUTTON at the foot of every tab but the last, in DRAFT_TABS order (Profile →
   * Employment → Bank & Statutory → Payroll → Qualification → Family). NAVIGATION ONLY: it moves the shell
   * through its OWN guarded `selectTab` (the same path the strip and the outstanding list take), saves
   * nothing and validates nothing, and the strip stays clickable in any order. Values survive the move for
   * the reason given at the ClientTabs import: `data` lives above the shell.
   */
  const withNext = (key: DraftTabKey, panel: ReactNode) => {
    const next = nextDraftTab(key);
    return (
      <div className="space-y-6">
        {/* A fieldset around the tab's own fields, not around the strip: a View page can still change tab. */}
        {readOnly ? <fieldset disabled className="min-w-0 space-y-6 border-0 p-0">{panel}</fieldset> : panel}
        {next && (
          <div className="flex justify-end" data-next-tab={next}>
            <Button type="button" onClick={() => selectTabRef.current?.(next)} title={tabLabel[next]}>
              {t('next')}
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          </div>
        )}
      </div>
    );
  };
  const panelsWithNext = Object.fromEntries(
    DRAFT_TABS.map((key) => [key, withNext(key, panels[key])]),
  ) as Partial<Record<DraftTabKey, ReactNode>>;

  /* THE RECORD'S OWN TAB SHELL. `defaultTab` reopens the draft where it was left — `openingTab` prefers the
     `?tab=` the shell itself wrote into the address bar (so a reloaded or shared link opens the tab it names,
     exactly as the activated record does) and falls back to the stored `current_step`, including the retired
     5, mapped onto a tab that still exists. `onTabChange` mirrors the switch back so the next save records
     it; `selectRef` is how the draft's outstanding list moves the shell, through the shell's OWN guarded
     switch rather than around it. `emptyLabel` can never actually show here (every one of the six tabs has a
     panel), and is passed because the shell requires a real string rather than a placeholder. */
  const form = (
    <ClientTabs
      tabs={tabs}
      panels={panelsWithNext}
      emptyLabel={t('tabs.empty')}
      defaultTab={openingKey}
      ariaLabel={t('progressLabel')}
      selectRef={selectTabRef}
      onTabChange={onTabChange}
    />
  );
  return template ? <TemplateFields scope={templateScope}>{form}</TemplateFields> : form;
}

/** Board 85115f2d — a section a template cannot hold keeps its place and its title, and says why it is empty. */
function OneCompanyOnly({ title, note }: { title: string; note: string }) {
  return (
    <Card data-template-section-locked>
      <SectionHeader title={title} />
      <p className="p-4 text-sm text-muted-foreground">{note}</p>
    </Card>
  );
}
