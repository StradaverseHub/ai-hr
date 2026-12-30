'use client';
import {EMPLOYMENT_INFORMATION_ROW,EMPLOYMENT_INFORMATION_HEADER,EMPLOYMENT_INFORMATION_BESIDE_A_BOX} from '@/lib/employment-information-layout';
import {formatDmy} from '@/lib/date-display';
import { MOVEMENT_EMPLOYMENT_PERIODS, type MovementEmploymentPeriods, type MovementEmploymentPeriodField } from '@/lib/movement-employment-periods';
import { ActionButton } from '@/components/ui/action-button';
import {DerivedOrganisationFields,useDerivedOrganisation} from '@/components/derived-organisation-fields';
import {BusinessGroupBox} from '@/components/business-group-field';
import {businessGroupState} from '@/lib/business-group-state';
import {ORGANISATION_TEXT_BOX} from '@/lib/organisation-assignment-layout';
import {cn} from '@/lib/utils';

// Movement tab redesign (78853b97), comparison redesign (08913328) — client half of "New Event".
//
// The event-type select still drives the form, but for the CHANGE kinds (Transfer, Promotion, Demotion,
// Increment, Salary Adjustment, Organisation Assignment Change, Employment Type Change, Reporting Line
// Change) it now renders a Current / After (New) comparison instead of a short list of type-specific
// pickers. The left column is the employee's current record, read-only; the right column is pre-filled
// with the same values, and HR edits only what moves. The dispatcher (core/movement.ts) diffs the two, so
// an untouched field writes nothing — no phantom assignment version, no history row that says nothing.
//
// The LIFECYCLE kinds (Confirmation, Probation Extension, Resignation, Termination, Blacklist, Secondment,
// Acting Position) keep their dedicated inputs: a before/after grid would be meaningless for them.
//
// Every option list is pre-loaded and pre-translated by the server page; this island owns only the form
// state. The tab shell injects the hidden `tab` field on submit, so the save lands back on the Movement tab.
import { startTransition, useEffect, useReducer, useRef, useState, useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { legacyChoice } from '@/components/ui/choice-options';
import { organisationChoiceLabels, sortChoicesByLabel } from '@/lib/organisation-choice-label';
import { personnelWorkflowControl, personnelWorkflowInput, personnelFormLabel, personnelFormCatalog, personnelFormChoices } from '@/lib/personnel-form-contract';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { DatabaseErrorText } from '@/components/database-error-text';
import { MovementRefusalText } from './movement-refusal-text';
import { DateField } from '@/components/ui/date-field';
import { CurrencySelect } from '@/components/currency-select';
import { PAY_MODE_OPTIONS, PAYMENT_TERM_OPTIONS } from '@/components/pay-structure-fields';
import { createMovementEventAction, editMovementEventAction,saveMovementPageAction } from './actions';

import { HistoryMovementPayFields } from './history-movement-pay-fields';
import { HistoryMovementDateFields } from './history-movement-date-fields';
import type {MovementPageContext} from '@/lib/personnel-movement-navigation';
import {MOVEMENT_FORM_IDS, movementFormFields} from '@/lib/movement-form-contract';
import {isComparisonKind} from '@/core/movement-kinds';
import {recordOnlyMovementKind} from '@/core/movement-kinds';
import {movementFormChangesNothing,type MovementRecordOnlyCurrent} from '@/lib/movement-record-only';
import {MOVEMENT_PENDING_INPUT_FIELDS,type MovementPendingFormValues} from '@/lib/movement-pending-input';
import {MOVEMENT_DOCUMENT_MIME_TYPES,defaultMovementFieldRule,type MovementFieldRule,type MovementRuleField} from '@/lib/movement-field-rules';
import {RehireEventForm,type RehireFormProps} from './rehire-form';
const movementField=(name:keyof typeof MOVEMENT_FORM_IDS)=>MOVEMENT_FORM_IDS[name];
export type MovementOption = { id: string; name: string };
/** b7b22514 — a Direct Superior candidate, carrying the company that decides whether an Entity Transfer
 *  may leave the employee reporting to them. */
export type MovementManagerOption = MovementOption & { companyId: string };
/** b7b22514 — one destination company's org pickers, so the grid can re-scope without a round trip. */
export type MovementOrgScope = {
  departments: MovementOption[];
  positions: MovementOption[];
  businessUnits: MovementOption[];
  locations: MovementOption[];
};

/** The employee's current record, as the server read it — ids for pickers, text for the flat columns. */
export type MovementCurrentValues = MovementEmploymentPeriods & {
  groupJoinDate?:string|null;
  joinDate?:string|null;
  contractStartDate?:string|null;
  extendedConfirmationDate?:string|null;
  tenderResignationDate?:string|null;
  resignationDate?:string|null;
  lastWorkingDate?:string|null;
  companyName: string | null;
  /** b7b22514 — the raw id, because Entity Transfer makes Company an editable field and a select needs a
   *  value, not a label. Every other kind still renders `companyName` read-only. */
  companyId: string;
  departmentId: string | null;
  positionId: string | null;
  businessUnitId: string | null;
  locationId: string | null;
  employmentType: string | null;
  gradeId: string | null;
  managerEmploymentId: string | null;
  basicSalary: string | null;
  currency: string | null;
  payMode: string | null;
  paymentTerm: string | null;
  /** Board 3d0e6c77 — the per-day / per-hour rate of the salary record in force. */
  rateAmount?: string | null;
  paymentMethod?:string|null;
  orgDivision: string | null;
  employmentCategory: string | null;
  orgRegion: string | null;
  orgBranch: string | null;
  orgTeam: string | null;
  orgSection: string | null;
  orgLine: string | null;
  orgBase: string | null;
  /** 2260a06b — the Employee Type end dates (optional: older callers may not supply them). */
  confirmationDate?: string | null;
  contractEndDate?: string | null;
  internshipEndDate?: string | null;
};

// Literal styling tokens (documents-manager precedent — never import a server module into this bundle).
const inputCls =
  'flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm shadow-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20';
const btnPrimary =
  'inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 active:scale-[0.98] disabled:opacity-50';
const btnGhost =
  'inline-flex h-9 items-center justify-center gap-2 rounded-md border border-border bg-transparent px-4 py-2 text-sm font-medium transition hover:bg-accent';

/**
 * 476f23ed — the FALLBACK order of the built-in kinds. The list the form actually offers now comes from
 * the server as `types` (the tenant's Movement Settings catalogue, already filtered to the active ones and
 * already labelled). This constant remains only as the ordering the catalogue follows and as the safety
 * net for a render with no types at all — it mirrors core/movement-kinds.ts MOVEMENT_KINDS.
 */
const KINDS = [
  'transfer',
  // b7b22514 — Entity Transfer sits next to Transfer because that is what it is: the same form, the same
  // validations, plus the one field no other event may move.
  'entityTransfer',
  'promotion',
  'demotion',
  'increment',
  'salaryAdjustment',
  'confirmation',
  'probationExtension',
  'secondment',
  'actingPosition',
  'resignation',
  'termination',
  'blacklist',
  'orgAssignmentChange',
  'reportingLineChange',
  'employmentTypeChange',
  // 89ea527b — the two employment-date movements. Neither is a comparison kind: each moves exactly one date,
  // and that date IS the effective date (the `confirmation` pattern), so a Current/After grid would just
  // restate the field above it.
  'joinDateChange',
  'groupJoinDateCorrection',
] as const;

/** 89ea527b — kinds whose Effective Date is the VALUE being set, not the day a separate change takes effect.
 *  They get an explicit hint, because "Effective Date" alone reads as "when does this apply" and here the
 *  answer is "this IS the new date".
 *  3ced1040 — Confirmation belongs here too, and now needs the hint more than either of the others: it is
 *  the only one that ALSO shows the comparison grid, so without a word the date reads as "when the pay
 *  rise applies" rather than "the day this person is confirmed". It is both. */
const DATE_VALUE_KINDS: readonly string[] = [
  'joinDateChange',
  'groupJoinDateCorrection',
  'confirmation',
  // b7b22514 — an Entity Transfer's effective date is BOTH: the day the move takes effect AND the
  // employee's new Join Date with the company they are moving to. It needs the hint more than Confirmation
  // does, because the date it silently writes is one HR used to have to type on a second screen.
  'entityTransfer',
];

/** What Group structure says: while another date or company is read, the last answer stays on screen. Nothing before the
 *  first one. */
const shownAnswer = (read: ReturnType<typeof useDerivedOrganisation>) => (read.loading ? read.last ?? { data: undefined, failed: false } : read);

/** 66a63bd6 — the movement being corrected. Absent = the New Event form, unchanged. */
export type MovementEditTarget = {
  movementId: string;
  kind: string;
  effectiveDate: string;
  endDate: string | null;
  remarks: string | null;
  /** Destination types whose canonical validators will run when the event is replaced. */
  allowedKinds: string[];
  /** A processed (not yet closed) payroll run covered this period; payslips are never reprocessed. */
  payrollWarning: boolean;
  /** 646355e5 — closed 'YYYY-MM' periods a correction would sit behind; non-empty requires acknowledgement. */
  payrollClosedPeriods?: string[];
  /** All closed months for date/type changes that reach an earlier payroll window. */
  availableClosedPayrollPeriods?: string[];
  /** Present only for an authorized pending intent; omission must not become today's default. */
  pendingInput?: MovementPendingFormValues;
  pendingUnavailable?: boolean;
  /** Board ba3d0460 — the event being corrected was saved as a record only. */
  recordOnly?: boolean;
};

/**
 * Personnel postings (ADR 2026-11-15 decision 4, screen 8) — the pending posting this New Event form is prefilled from.
 * Absent = the New Event form, unchanged. Present: the event type is the posting's, only the posting's fields are
 * offered (dates and remarks), and the submit either applies the event and approves the posting (approver group) or
 * keeps the corrections on the posting for approval (everyone else who can record events). The server decides both.
 */
export type MovementPostingTarget = {
  id: string;
  label: string;
  revision: number;
  kind: string;
  effectiveDate: string;
  endDate: string | null;
  remarks: string | null;
  canApprove: boolean;
  /** Pre-translated by the server page (personnelPostings namespace); the island adds no translation namespace. */
  labels: { banner: string; hint: string; leaveHint: string; submit: string };
};

export function MovementNewEvent({
  employmentId,
  today,
  isBlacklisted,
  current,
  closedPayrollPeriods = [],
  departments,
  positions,
  businessUnits,
  grades,
  locations,
  managers,
  employmentTypes,
  profileOptions,
  terminationReasons,
  types,
  companies,
  orgByCompany,
  cancelHref,
  pageContext,
  edit,
  posting,
  postingAction,
  rehire,
  historyOnly = false,
  historyPayAllowed = false,
  correctionAccess,
}: {
  /** Board 87938611 — the viewer's Edit (record/maintain) and Delete permission for an Information corrected event a
   *  refusal names; absent: the refusal offers only the link to its line. */
  correctionAccess?: { canCorrect: boolean; canDelete: boolean };
  employmentId: string;
  today: string;
  isBlacklisted: boolean;
  current: MovementCurrentValues;
  closedPayrollPeriods?: string[];
  departments: MovementOption[];
  positions: MovementOption[];
  businessUnits: MovementOption[];
  grades: MovementOption[];
  locations: MovementOption[];
  managers: MovementManagerOption[];
  /** Pre-translated by the server page (reuses the existing people.detail labels). */
  employmentTypes: { value: string; label: string }[];
  profileOptions:Record<string,{value:string;label:string}[]>;
  /**
   * ae9350f2 — the built-in exit-reason catalogue (core/termination-reason.ts), pre-translated and grouped
   * by category on the server. `typeLabel` is the turnover classification the code derives, shown read-only
   * beside the picker so HR can see what the exit will be reported as without being able to contradict it.
   */
  terminationReasons: { code: string; category: string; categoryLabel: string; label: string; typeLabel: string; active?: boolean }[];
  /**
   * 476f23ed — the event types this organisation offers, from Movement Settings. `code` is what the ledger
   * records; `label` is the organisation's own name (null = use the shipped translation); `behaviourKind`
   * is the built-in kind whose behaviour it carries, and it — not the code — decides which fields this form
   * asks for. That is how a tenant's own "Redeployment" gets the Transfer form without the form knowing
   * anything about Redeployment.
   */
  types?: {
    code: string;
    label: string | null;
    behaviourKind: string;
    historyOnly?: boolean;
    description?: string | null;
    /** 1d58019a Step 2 — a Termination type's ticked reasons; null/absent = every active reason. */
    reasonCodes?: string[] | null;
    /** 1d58019a Step 2 — a comparison type's Field Controls, present only when it has any (absent = today). */
    rules?: MovementFieldRule[];
  }[];
  /**
   * b7b22514 — the legal entities an Entity Transfer may move this employee to: the current one (always
   * first, it is the select's initial value) followed by every company the actor ADMINISTERS. That set is
   * the same one the writer accepts, so what the form offers and what the service permits cannot drift.
   */
  companies?: MovementOption[];
  /**
   * b7b22514 — each of those companies' org pickers, keyed by company id. Picking a destination re-scopes
   * the Department / Position / Business Unit / Location selects to it IN THE BROWSER, so an incoherent
   * cross-company placement is never offered — rather than offered and then refused on save.
   */
  orgByCompany?: Record<string, MovementOrgScope>;
  cancelHref: string;
  pageContext?:MovementPageContext;
  edit?: MovementEditTarget;
  posting?: MovementPostingTarget;
  postingAction?: (previous: string | null, data: FormData) => Promise<string | null>;
  /** Board 511aa74a — present only when this employee may be rehired (Resigned, nothing current). The
   *  Rehired type then renders its own form (a new employment, core/rehire.ts), never the movement writer. */
  rehire?: Omit<RehireFormProps, 'kindCode'>;
  historyOnly?: boolean;
  historyPayAllowed?: boolean;
}) {
  const t = useTranslations('people.detail.movement');
  const tPay = useTranslations('people.detail');
  const tRoot = useTranslations();
  const tOrganisation = useTranslations('derivedOrganisation');
  const label=(id:string)=>personnelFormLabel(id,(key,fallback)=>tRoot.has(key)?tRoot(key):fallback);
  // 476f23ed — the catalogue, with the built-in list as the fallback for a render that was given none.
  const catalog: NonNullable<typeof types> =
    types?.length ? types : KINDS.map((k) => ({ code: k, label: null, behaviourKind: k }));
  const byCode = new Map(catalog.map((c) => [c.code, c]));
  /** What a code DOES. Every branch below asks this, never the code itself. */
  const behaviourOf = (k: string): string => byCode.get(k)?.behaviourKind ?? k;
  const forwardTypes = catalog.filter(option => !option.historyOnly);
  const [kind, setKind] = useState<string>(posting?.kind ?? edit?.kind ??
    (historyOnly ? catalog[0]?.code : forwardTypes[0]?.code) ?? 'transfer');
  const behaviour = behaviourOf(kind);
  const [correctionDate, setCorrectionDate] = useState(posting?.effectiveDate ?? edit?.effectiveDate ?? today);
  const proposedMonth = (/^\d{4}-\d{2}-\d{2}$/.test(correctionDate) ? correctionDate : edit?.effectiveDate ?? today).slice(0,7);
  const correctionClosedPeriods = [...new Set([
    ...(edit?.payrollClosedPeriods ?? []),
    ...(edit?.availableClosedPayrollPeriods ?? closedPayrollPeriods).filter(period => period >= proposedMonth),
  ])].sort();
  const saved = edit?.pendingInput;
  const [lifecycleTargets,setLifecycleTargets]=useState<Record<string,string>>({});
  const after = {...current,...saved};
  // 2260a06b — the end-date row follows the Employee Type picked in this form (Contract → Contract End Date,
  // Intern → Internship End Date, Full-Time / Part-Time → neither), so the select is tracked here.
  const [afterType, setAfterType] = useState<string>(after.employmentType ?? '');
  const typeChanges = afterType !== (current.employmentType ?? '');
  const initialFields=useRef<Map<string,string>|null>(null);
  const touched=useRef(new Set<string>());
  const [pageError,pageAction,pagePending]=useActionState(async(previous:string|null,data:FormData)=>{
    if(saved)for(const key of MOVEMENT_PENDING_INPUT_FIELDS){
      if(Object.prototype.hasOwnProperty.call(saved,key)||touched.current.has(key))continue;
      if(String(data.get(key)??'')===(initialFields.current?.get(key)??''))data.delete(key);
    }
    return saveMovementPageAction(previous,data);
  },null);
  const [postingError,postingFormAction,postingPending]=useActionState(async(previous:string|null,data:FormData)=>
    posting&&postingAction?postingAction(previous,data):previous,null);
  const submitPendingCorrection=async(data:FormData)=>{
    for(const key of MOVEMENT_PENDING_INPUT_FIELDS){
      if(Object.prototype.hasOwnProperty.call(saved,key)||touched.current.has(key))continue;
      if(String(data.get(key)??'')===(initialFields.current?.get(key)??''))data.delete(key);
    }
    await editMovementEventAction(data);
  };

  // Static-key label map with a humanized fallback for future kinds — no dynamic t() keys, so a raw
  // key can never render in any locale.
  const kindLabel = (k: string): string => {
    // 476f23ed — the organisation's own name wins; null means they never renamed it.
    const configured = byCode.get(k)?.label;
    if (configured) return configured;
    switch (k) {
      case 'transfer': return t('eventType.transfer');
      case 'entityTransfer': return t('eventType.entityTransfer');
      case 'promotion': return t('eventType.promotion');
      case 'demotion': return t('eventType.demotion');
      case 'increment': return t('eventType.increment');
      case 'salaryAdjustment': return t('eventType.salaryAdjustment');
      case 'confirmation': return t('eventType.confirmation');
      case 'probationExtension': return t('eventType.probationExtension');
      case 'secondment': return t('eventType.secondment');
      case 'actingPosition': return t('eventType.actingPosition');
      case 'historicalHire': return t('eventType.historicalHire');
      case 'resignation': return t('eventType.resignation');
      case 'termination': return t('eventType.termination');
      case 'blacklist': return t('eventType.blacklist');
      case 'orgAssignmentChange': return t('eventType.orgAssignmentChange');
      case 'reportingLineChange': return t('eventType.reportingLineChange');
      case 'employmentTypeChange': return t('eventType.employmentTypeChange');
      case 'joinDateChange': return t('eventType.joinDateChange');
      case 'groupJoinDateCorrection': return t('eventType.groupJoinDateCorrection');
      case 'rehire': return t('eventType.rehire');
      default: return k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
    }
  };

  const isComparison = isComparisonKind(behaviour);
  /**
   * b7b22514 — ENTITY TRANSFER. The destination company is form STATE, not just a submitted value, because
   * picking it has to re-scope the org pickers below it: the department list of the company they are
   * LEAVING is exactly the list they must not choose from.
   *
   * `scopeCompanyId` is therefore the company whose labels the grid offers — the chosen destination on an
   * Entity Transfer, the employee's own company on every other kind. When the destination has no entry in
   * `orgByCompany` (an actor who does not administer it, so it was never loaded) the fall-back is the
   * props the page already passes, which are the current company's: the same lists the form has always
   * shown, never a wider set.
   */
  const isEntityTransfer = behaviour === 'entityTransfer';
  const [destCompanyId, setDestCompanyId] = useState<string>(saved?.companyId ?? current.companyId);
  const scopeCompanyId = isEntityTransfer ? destCompanyId : current.companyId;
  const derivedOrganisation=useDerivedOrganisation({companyId:scopeCompanyId,asOf:correctionDate});
  const scopeChanged = scopeCompanyId !== current.companyId;
  const scoped: MovementOrgScope = orgByCompany?.[scopeCompanyId] ?? {
    departments,
    positions,
    businessUnits,
    locations,
  };
  /** What HR has picked in the searchable lists, by slot: see select() below. */
  const [picks, setPicks] = useState<Record<string, string>>({});
  // The Direct Superior must belong to the company the employee lands in — the service refuses anything
  // else, so the picker must not offer it.
  const scopedManagers = managers.filter((m) => !scopeChanged || m.companyId === scopeCompanyId);
  // ae9350f2 — Termination now has a structured exit block. The old free `terminationType` picker is GONE:
  // the reason is the single thing HR picks and the classification is derived from it server-side, so the
  // two can never be saved in contradiction (a Misconduct exit filed as "voluntary" is a real data fault,
  // and nothing in the record says which of the two the user meant).
  const isTermination = behaviour === 'termination';
  const isResignation = behaviour === 'resignation';
  const showBlacklist = behaviour === 'blacklist';
  const showEndDate = movementFormFields(behaviour).includes('endDate');
  const showEffectiveDate = movementFormFields(behaviour).includes('effectiveDate');
  const [terminationReason, setTerminationReason] = useState<string>(saved?.terminationReasonCode ?? '');
  // 1d58019a — a switched-off reason is never offered for a new termination, but one this movement already
  // carries stays selectable so correcting it does not force a different reason. The service enforces both.
  // 1d58019a Step 2 — and only the reasons THIS Termination type offers, when it ticks a list (the service
  // refuses any other for a new termination, or for a correction that changes the reason).
  const typeReasonCodes = byCode.get(kind)?.reasonCodes ?? null;
  const offeredReasons = terminationReasons.filter(
    (r) =>
      r.code === saved?.terminationReasonCode ||
      (r.active !== false && (!typeReasonCodes || typeReasonCodes.includes(r.code))),
  );
  // "Resignation Date — mandatory for resignation cases" (the reporter's rule). Shown only for that reason,
  // because for a dismissal or a contract expiry there is no resignation to date.
  const showResignationDate = isTermination && terminationReason === 'resignation';
  const terminationTypeLabel =
    terminationReasons.find((r) => r.code === terminationReason)?.typeLabel ?? null;

  const payModeLabel = (v: string | null): string | null =>
    v == null ? null : PAY_MODE_OPTIONS.includes(v as 'monthly') ? tPay(`payMode_${v}` as 'payMode_monthly') : v;
  const paymentTermLabel = (v: string | null): string | null =>
    v == null ? null : PAYMENT_TERM_OPTIONS.includes(v as 'monthly') ? tPay(`paymentTerm_${v}` as 'paymentTerm_monthly') : v;

  const periodUnitLabel = (field: MovementEmploymentPeriodField, value: string | null | undefined): string | null => {
    if (!value) return null;
    const choice = personnelFormChoices(movementField(field)).find(option => option.value === value);
    return choice ? tRoot(choice.labelKey) : value;
  };

  const nameOf = (options: MovementOption[], id: string | null): string | null =>
    id ? (options.find((o) => o.id === id)?.name ?? null) : null;
  const dash = (v: string | null | undefined) => (v == null || v === '' ? '—' : v);

  /**
   * 1d58019a Step 2 (ADR-0166) — the type's FIELD CONTROLS. Absent (`typeRules` undefined) means the type has
   * none and the grid is exactly today's. Otherwise: an excluded field is not drawn (so not posted); an
   * included, non-editable one shows its current value as text and posts nothing; a Required to Change field
   * is marked and checked before submit; a field with File Enabled gets a document input. The server
   * enforces every one of these on its own (core/movement.ts assertMovementFieldRulesTx).
   */
  const typeRules = isComparisonKind(behaviour) ? byCode.get(kind)?.rules : undefined;
  const ruleFor = (field: MovementRuleField): MovementFieldRule =>
    behaviour === 'entityTransfer' && field === 'companyId'
      ? { field, included: true, editable: true, mustChange: true, document: typeRules?.find((r) => r.field === field)?.document ?? 'none' }
      : typeRules?.find((r) => r.field === field) ?? defaultMovementFieldRule(field);
  const [ruleError, setRuleError] = useState<string | null>(null);
  // Board 154511c4 — "Record history": HR enters what the employee had BEFORE the effective date; the record on
  // the date stays as it is (core/movement-history-command.ts). New comparison movements only.
  const [historyMode, setHistoryMode] = useState(historyOnly);
  const changeHistoryMode = (enabled: boolean) => {
    setHistoryMode(enabled);
    if (!enabled && byCode.get(kind)?.historyOnly) setKind(forwardTypes[0]?.code ?? 'transfer');
  };
  const [historyCompany, setHistoryCompany] = useState('');
  const historyScope = orgByCompany?.[historyCompany || current.companyId] ?? { departments, positions, businessUnits, locations };
  const historyOrganisation = useDerivedOrganisation({ companyId: historyCompany || current.companyId, asOf: correctionDate });

  /**
   * FORMS HOLD STILL — the Business Group row is there from the first paint and keeps its place whatever Group structure
   * answers. HR chooses only while nothing is published (`choose`), and only then is anything posted, as before.
   * A choice made by HR stays on screen while another date or company is read. Whether it is saved depends on that answer,
   * so Save waits for it; a list nobody touched posts nothing until then.
   */
  const groupRead = shownAnswer(derivedOrganisation);
  const businessGroup = businessGroupState(groupRead);
  const groupRule = ruleFor('businessUnitId');
  const groupChoosable = isComparison && !posting && !historyMode && groupRule.included && groupRule.editable;
  const groupPick = picks[`businessUnitId-${scopeCompanyId}`];
  const groupPicked = groupPick !== undefined && groupPick !== (scoped.businessUnits.some((o) => o.id === after.businessUnitId) ? after.businessUnitId : '');
  const groupPosted = groupChoosable && businessGroup.kind === 'choose' && (!derivedOrganisation.loading || groupPicked);
  const historyRead = shownAnswer(historyOrganisation);
  const historyGroup = businessGroupState(historyRead);
  // Also when nothing is on screen for this company yet: HR chose there before, went to another company and came back.
  const groupUnknown = ({ kind }: ReturnType<typeof businessGroupState>) => kind === 'choose' || kind === 'waiting';
  const groupPending = historyMode
    ? historyOrganisation.loading && groupUnknown(historyGroup) && !!picks[`history.businessUnitId-${historyCompany}`]
    : derivedOrganisation.loading && groupUnknown(businessGroup) && groupChoosable && groupPicked;
  /** The form changes the Business Group: false again once Group structure has taken the choice over. */
  const groupChanged = groupPicked && groupPosted;

  /**
   * Board ba3d0460 — RECORD ONLY. When the After column still matches the employee's record, the event would change
   * nothing; it may then be saved only as a record-only event, with an explicit tick (Save waits for it). The form
   * re-reads its own values after every change (a searchable pick updates a hidden input without a change event, hence
   * `pick`, `touchedPick` and the form's click and key handlers); the service diffs again on save and honours the tick
   * only if nothing differs.
   * Entity Transfer and Contract Renewal never offer it, and an Edit offers it only for a record-only event. A type
   * whose Field Controls mark a field Required to Change never offers it either: that rule asks for a change.
   * Where it can be offered it has its place from the first paint and keeps it, so Save and what is below never move.
   */
  const formRef = useRef<HTMLFormElement | null>(null);
  const [formVersion, formChanged] = useReducer((version: number) => version + 1, 0);
  const [changesNothing, setChangesNothing] = useState(false);
  const [recordOnlyTicked, setRecordOnlyTicked] = useState(edit?.recordOnly === true);
  const recordOnlyOffered = isComparisonKind(behaviour) && recordOnlyMovementKind(behaviour) && !historyMode && !posting
    && (!edit || edit.recordOnly === true) && !typeRules?.some((rule) => rule.mustChange);
  useEffect(() => {
    const form = formRef.current;
    if (!form || !recordOnlyOffered) { setChangesNothing(false); return; }
    const data = new FormData(form);
    setChangesNothing(movementFormChangesNothing((name) => {
      const value = data.get(name);
      return typeof value === 'string' ? value : null;
    }, current as MovementRecordOnlyCurrent, behaviour, correctionDate));
  }, [formVersion, recordOnlyOffered, behaviour, correctionDate, current, afterType, destCompanyId, groupChanged]);
  const recordOnlyShown = recordOnlyOffered && changesNothing;

  /** One comparison row: the field label, the read-only current value, and the editable new value. */
  /** Board 3d0e6c77 — `ruleOf` draws a row whose field has no Field Control of its own (the Rate follows Pay Mode's):
   *  it is shown and editable exactly when that field is, and takes no document. */
  const row = (field: MovementRuleField | 'rateAmount', key: string, label: string, currentDisplay: string | null, control: React.ReactNode, ruleOf?: MovementRuleField) => {
    const rule = ruleOf ? { ...ruleFor(ruleOf), mustChange: false, document: 'none' as const } : ruleFor(field as MovementRuleField);
    if (!rule.included) return null;
    const readOnly = !rule.editable||!isComparison;
    // The Business Group has a caption under its box, so the two texts beside it line up with the box and not with the
    // middle of the row. While nobody can choose one, what belongs to choosing keeps its room and is off.
    const isGroup = field === 'businessUnitId';
    const off = isGroup && businessGroup.kind !== 'choose';
    // Not editable for this type: the current value, read-only, and nothing posted.
    const value = readOnly ? (
      <span data-testid={`readonly-${field}`} className={cn('text-sm text-muted-foreground', isGroup && `${ORGANISATION_TEXT_BOX} h-9`)}>
        {isGroup ? <span className="line-clamp-2 break-words leading-tight">{dash(currentDisplay)}</span> : dash(currentDisplay)}
      </span>
    ) : control;
    return (
      <div
        key={key}
        data-field={field}
        data-must-change={rule.mustChange && !off ? 'true' : undefined}
        className={cn(EMPLOYMENT_INFORMATION_ROW, isGroup && 'sm:items-start')}
      >
        <div className={cn('text-xs font-medium text-muted-foreground', isGroup && `${EMPLOYMENT_INFORMATION_BESIDE_A_BOX} sm:flex-col sm:items-start sm:justify-center`)}>
          {label}
          {rule.mustChange && (
            <span className={cn('mt-0.5 block font-normal text-primary', off && 'invisible')}>{t('form.mustChange')}</span>
          )}
        </div>
        <div className={cn('text-sm text-foreground', isGroup && EMPLOYMENT_INFORMATION_BESIDE_A_BOX)}>{dash(currentDisplay)}</div>
        <div className={isGroup ? 'flex min-w-0 flex-col gap-1.5' : 'space-y-1.5'}>
          {isGroup ? (
            // An Entity Transfer to another company keeps nothing of the group the employee had.
            <BusinessGroupBox state={businessGroup} stored={scopeChanged || !current.businessUnitId ? null : dash(currentDisplay)}
              chooseCaption={tOrganisation('preparation')}>{value}</BusinessGroupBox>
          ) : value}
          {!readOnly && rule.document !== 'none' && (
            <label className={cn('flex flex-col gap-1 text-xs text-muted-foreground', off && 'invisible')}>
              {rule.document === 'required' ? t('form.documentRequired') : t('form.documentOptional')}
              <input
                type="file"
                name={`document.${field}`}
                disabled={isGroup && !groupPosted}
                accept={MOVEMENT_DOCUMENT_MIME_TYPES.join(',')}
                aria-label={`${label}: ${rule.document === 'required' ? t('form.documentRequired') : t('form.documentOptional')}`}
                className="text-xs"
              />
            </label>
          )}
        </div>
      </div>
    );
  };

  /**
   * b7b22514 — two things were added here, and both exist only because the option list can now CHANGE
   * while the form is open (an Entity Transfer re-scoping to the destination company).
   *
   * `key` forces a REMOUNT when the scope changes, and the same scope-qualified slot holds the pick (see
   * CONTROLLED MODE below): a value chosen from one company's list is never carried into another's.
   *
   * `preselect` refuses to pre-fill an id the new list does not contain, and the empty row is what that
   * empties INTO. An empty Department is refused by name ("Department is required"), which is the honest
   * outcome.
   *
   * de4294b2 — the reference pickers are A to Z. Display only: the value posted under the same name is the id
   * it always was. 9d152a92 — each is a ChoiceSelect: fewer than 5 choices in the scoped list is a plain
   * select, 5 or more opens with a search box (decided when the list mounts, so again on a company change).
   *
   * CROSS-COMPANY ISOLATION: the field is given the sanitized `preselect` (empty when the id is not in the
   * scoped list), never the raw after.* value, and no legacy row, and it keeps the scopeCompanyId remount key:
   * on an Entity Transfer the leaving company's department/position is blanked, never submitted.
   *
   * CONTROLLED: each pick is held in `picks`, keyed by its slot. A select() slot carries the scope company, so
   * a pick made for one company is never offered as the value under another. A non-matching search shows
   * "No results found" (the reporter's approved behaviour).
   *
   * TOUCHED: a searchable pick changes its hidden input through React state, so no bubbling change event
   * reaches onChangeCapture below. The pick handler records the field instead, exactly as a native select did.
   *
   * `posted` false: the list is on screen and posts nothing (the Business Group, while its answer is read).
   */
  const pick = (slot: string, field: keyof typeof MOVEMENT_FORM_IDS | null) => (next: string) => {
    setPicks((previous) => ({ ...previous, [slot]: next }));
    formChanged();
    if (field) touched.current.add(personnelWorkflowControl(movementField(field),'movement').name);
  };
  /** 9d152a92 — the same for every other counted list (any of them is the search box at 5 or more choices): record
   *  the field as touched, as the bubbling change event of the native select did, then act. */
  const touchedPick = (field: keyof typeof MOVEMENT_FORM_IDS, then?: (next: string) => void) => (next: string) => {
    touched.current.add(personnelWorkflowControl(movementField(field),'movement').name);
    formChanged();
    then?.(next);
  };
  const select = (
    name: keyof typeof MOVEMENT_FORM_IDS,
    value: string | null,
    options: MovementOption[],
    emptyLabel: string | null,
    posted = true,
  ) => {
    const preselect = options.some((o) => o.id === value) ? (value ?? '') : '';
    const slot = `${name}-${scopeCompanyId}`;
    return (
      <ChoiceSelect
        key={slot}
        name={posted ? personnelWorkflowControl(movementField(name),'movement').name : undefined}
        value={picks[slot] ?? preselect}
        options={sortChoicesByLabel(options.map((o) => ({ value: o.id, label: o.name })))}
        blank={emptyLabel ?? t('form.selectPlaceholder')}
        searchPlaceholder={t('form.searchPlaceholder')}
        noResultsLabel={t('form.noResults')}
        className={inputCls}
        onChange={pick(slot, name)}
      />
    );
  };

  /** de4294b2 — the organisation labels: duplicate labels are still qualified by organisationChoiceLabels, then A to Z.
   *  9d152a92 — counted like every list (fewer than 5 labels stays plain); a stored label no longer offered
   *  stays as its "(existing value)" row, as it did. */
  const text = (name: 'orgDivision'|'employmentCategory'|'orgRegion'|'orgBranch'|'orgTeam'|'orgSection'|'orgLine'|'orgBase', value: string | null) => {
    const options = sortChoicesByLabel(organisationChoiceLabels(personnelFormCatalog(movementField(name),profileOptions)).map((o) => ({ value: o.value, label: o.displayLabel })));
    return (
      <ChoiceSelect
        key={name}
        name={personnelWorkflowControl(movementField(name),'movement').name}
        value={picks[name] ?? value ?? ''}
        options={options}
        blank={tPay('optionNotSet')}
        legacy={legacyChoice(value, options, (stored) => `${stored} ${tPay('optionLegacySuffix')}`)}
        searchPlaceholder={t('form.searchPlaceholder')}
        noResultsLabel={t('form.noResults')}
        className={inputCls}
        onChange={pick(name, name)}
      />
    );
  };

  // The requested field order, top to bottom (feedback 08913328).
  /** The caption of a Before choice above its list. The Business Group's box and line are there whatever Group structure
   *  answers; without a value it says that nothing is recorded. */
  const historyField = (field: keyof typeof MOVEMENT_FORM_IDS, list: React.ReactNode) => {
    const caption = <span className="text-xs font-medium text-muted-foreground">{label(movementField(field))}</span>;
    return field === 'businessUnitId' ? (
      <div key={field} data-field={`history.${field}`} className="min-w-0 space-y-1 text-sm">
        {caption}
        <BusinessGroupBox state={historyGroup} stored={t('form.historyUnchanged')} chooseCaption={tOrganisation('preparation')}>{list}</BusinessGroupBox>
      </div>
    ) : <label key={field} className="block space-y-1 text-sm">{caption}{list}</label>;
  };
  /** Board 154511c4 — one Before choice of "Record history" (blank = not recorded). 9d152a92 — every list,
   *  Company and Employment Type included, follows the 5-choice rule (this replaces de4294b2's native-only
   *  Company and Employment Type): fewer than 5 choices is a plain select, 5 or more opens with a search box. */
  const historySelect = (field: 'companyId' | 'departmentId' | 'positionId' | 'businessUnitId' | 'locationId' | 'employmentType', options: MovementOption[]) => historyField(field,
    field === 'companyId' || field === 'employmentType' ? (
      // Company (it re-scopes the pickers below) and Employment Type (a short curated order) keep their order.
      <ChoiceSelect key={field}
        name={`history.${field}`} defaultValue={field === 'companyId' ? historyCompany : ''} className={inputCls}
        onChange={field === 'companyId' ? setHistoryCompany : undefined}
        blank={t('form.historyUnchanged')}
        options={options.map((o) => ({ value: o.id, label: o.name }))}
        searchPlaceholder={t('form.searchPlaceholder')}
        noResultsLabel={t('form.noResults')} />
    ) : (
      // de4294b2 — the placement lists are A to Z; still remounted (blank) on a company change.
      <ChoiceSelect key={historyCompany}
        name={`history.${field}`} value={picks[`history.${field}-${historyCompany}`] ?? ''}
        onChange={pick(`history.${field}-${historyCompany}`, null)}
        options={sortChoicesByLabel(options.map((o) => ({ value: o.id, label: o.name })))}
        aria-label={field === 'businessUnitId' ? label(movementField(field)) : undefined}
        blank={t('form.historyUnchanged')}
        searchPlaceholder={t('form.searchPlaceholder')}
        noResultsLabel={t('form.noResults')}
        className={inputCls} />
    ),
  );
  const dateContext=(field:string,title:string,before:string|null|undefined,afterValue=before)=>
    <div key={field} data-employment-information={field} className={EMPLOYMENT_INFORMATION_ROW}>
      <div className="text-xs font-medium text-muted-foreground">{title}</div>
      <div className="text-sm">{before===undefined?t('detail.notRecorded'):before?formatDmy(before):'—'}</div>
      <div className="text-sm">{afterValue===undefined?t('detail.notRecorded'):afterValue?formatDmy(afterValue):'—'}</div>
    </div>;
  const comparisonRows: React.ReactNode[] = [
    dateContext('groupJoinDate',tRoot('people.detail.employmentInfo.groupJoinDate'),current.groupJoinDate,behaviour==='groupJoinDateCorrection'?correctionDate:current.groupJoinDate),
    dateContext('joinDate',tRoot('people.detail.employmentInfo.joinDate'),current.joinDate,['joinDateChange','entityTransfer'].includes(behaviour)?correctionDate:current.joinDate),
    dateContext('contractStartDate',label('employment.employment_dates_and_service.contractstartdate'),current.contractStartDate,afterType==='contract'&&current.employmentType!=='contract'?correctionDate:current.contractStartDate),
    dateContext('extendedConfirmationDate',tRoot('people.import.movement.currentFields.extendedConfirmationDate'),current.extendedConfirmationDate,behaviour==='probationExtension'?lifecycleTargets.endDate??edit?.endDate??null:current.extendedConfirmationDate),
    // 7da649d3 — a Termination's "Tender Resignation Date" box fills the tender date, and its Effective Date becomes the
    // employee's Resignation Date (owner decision 2026-11-25), so the comparison shows both before saving.
    dateContext('tenderResignationDate',label('employment.employment_dates_and_service.tenderresignationdate'),current.tenderResignationDate,behaviour==='resignation'?lifecycleTargets.tenderResignationDate??saved?.tenderResignationDate??edit?.effectiveDate??null:showResignationDate?lifecycleTargets.resignationDate??saved?.resignationDate??current.tenderResignationDate:current.tenderResignationDate),
    dateContext('resignationDate',label('employment.employment_dates_and_service.resignationdate'),current.resignationDate,behaviour==='resignation'?lifecycleTargets.resignationEffectiveDate??saved?.resignationEffectiveDate??null:isTermination?correctionDate:current.resignationDate),
    dateContext('lastWorkingDate',label('employment.employment_dates_and_service.lastworkingdate'),current.lastWorkingDate,['resignation','termination'].includes(behaviour)?lifecycleTargets.endDate??lifecycleTargets.lastWorkingDate??edit?.endDate??correctionDate:current.lastWorkingDate),
    /**
     * b7b22514 — THE ONE PLACE COMPANY IS EDITABLE, and only on this one event type. Everywhere else it
     * stays the read-only note it has always been: moving an employee between legal entities re-homes
     * their statutory registration, payroll policy, approval routing and every company-scoped org label,
     * so it is a movement HR records deliberately, never a field they can nudge while doing something
     * else. The service ignores a submitted companyId on every other kind, so this is a rule and not
     * merely an absent control.
     */
    row(
      'companyId', 'company', label(movementField('companyId')),
      current.companyName,
      isEntityTransfer ? (
        // 9d152a92 — the 5-choice rule (replacing de4294b2's native-only Company): 5 or more companies to move
        // to opens with a search box. Picking one still re-scopes every org picker below it.
        <ChoiceSelect
          {...personnelWorkflowControl(movementField('companyId'), 'movement', 'edit')}
          value={destCompanyId}
          onChange={touchedPick('companyId', setDestCompanyId)}
          className={inputCls}
          options={(companies?.length ? companies : [{ id: current.companyId, name: current.companyName ?? '' }]).map(
            (c) => ({ value: c.id, label: c.name }),
          )}
          searchPlaceholder={t('form.searchPlaceholder')}
          noResultsLabel={t('form.noResults')}
        />
      ) : (
        <span className="text-sm text-muted-foreground">{t('form.companyReadOnly')}</span>
      ),
    ),
    row('businessUnitId', 'businessUnit', label(movementField('businessUnitId')), nameOf(businessUnits, current.businessUnitId),
      select('businessUnitId', after.businessUnitId, scoped.businessUnits, t('form.none'), groupPosted)),
    row('orgDivision', 'orgDivision', label(movementField('orgDivision')), current.orgDivision, text('orgDivision', after.orgDivision)),
    row('departmentId', 'department', label(movementField('departmentId')), nameOf(departments, current.departmentId),
      select('departmentId', after.departmentId, scoped.departments, null)),
    row('positionId', 'position', label(movementField('positionId')), nameOf(positions, current.positionId),
      select('positionId', after.positionId, scoped.positions, t('form.none'))),
    row('gradeId', 'grade', label(movementField('gradeId')), nameOf(grades, current.gradeId),
      select('gradeId', after.gradeId, grades, t('form.none'))),
    row('employmentCategory', 'category', label(movementField('employmentCategory')), current.employmentCategory,
      text('employmentCategory', after.employmentCategory)),
    row('orgRegion', 'orgRegion', label(movementField('orgRegion')), current.orgRegion, text('orgRegion', after.orgRegion)),
    row('orgBranch', 'orgBranch', label(movementField('orgBranch')), current.orgBranch, text('orgBranch', after.orgBranch)),
    row('orgTeam', 'orgTeam', label(movementField('orgTeam')), current.orgTeam, text('orgTeam', after.orgTeam)),
    row('orgSection', 'orgSection', label(movementField('orgSection')), current.orgSection, text('orgSection', after.orgSection)),
    row('orgLine', 'orgLine', label(movementField('orgLine')), current.orgLine, text('orgLine', after.orgLine)),
    row('orgBase', 'orgBase', label(movementField('orgBase')), current.orgBase, text('orgBase', after.orgBase)),
    row('locationId', 'location', label(movementField('locationId')), nameOf(locations, current.locationId),
      select('locationId', after.locationId, scoped.locations, t('form.none'))),
    row('employmentType', 'employmentType', label(movementField('employmentType')),
      employmentTypes.find((o) => o.value === current.employmentType)?.label ?? null,
      <ChoiceSelect {...personnelWorkflowControl(movementField('employmentType'), 'movement', 'edit')} defaultValue={after.employmentType ?? ''} onChange={touchedPick('employmentType', setAfterType)} className={inputCls}
        options={employmentTypes} searchPlaceholder={t('form.searchPlaceholder')} noResultsLabel={t('form.noResults')} />),
    afterType === 'contract' ? row('contractEndDate', 'contractEndDate', label(movementField('contractEndDate')), current.contractEndDate ? formatDmy(current.contractEndDate) : null,
      <>
        <DateField key={`contractEndDate-${typeChanges}`} {...personnelWorkflowControl(movementField('contractEndDate'), 'movement', 'edit')} label={label(movementField('contractEndDate'))}
          defaultValue={typeChanges ? (saved?.contractEndDate ?? '') : (after.contractEndDate ?? '')} className={inputCls} />
        {typeChanges && <p className="text-xs text-muted-foreground">{t('form.endDateRequiredContract')}</p>}
      </>) : null,
    afterType === 'intern' ? row('internshipEndDate', 'internshipEndDate', label(movementField('internshipEndDate')), current.internshipEndDate ? formatDmy(current.internshipEndDate) : null,
      <>
        <DateField key={`internshipEndDate-${typeChanges}`} {...personnelWorkflowControl(movementField('internshipEndDate'), 'movement', 'edit')} label={label(movementField('internshipEndDate'))}
          defaultValue={typeChanges ? (saved?.internshipEndDate ?? '') : (after.internshipEndDate ?? '')} className={inputCls} />
        {typeChanges && <p className="text-xs text-muted-foreground">{t('form.endDateRequiredIntern')}</p>}
      </>) : null,
    row('confirmationDate', 'confirmationDate', label(movementField('confirmationDate')), current.confirmationDate ? formatDmy(current.confirmationDate) : null,
      behaviour === 'confirmation'
        ? <span className="text-sm text-muted-foreground">{formatDmy(correctionDate)}</span>
        : <DateField {...personnelWorkflowControl(movementField('confirmationDate'), 'movement')}
            aria-label={label(movementField('confirmationDate'))} defaultValue={after.confirmationDate ?? ''} className={inputCls} />),
    ...MOVEMENT_EMPLOYMENT_PERIODS.flatMap(period => [
      row(period.value, period.value, label(movementField(period.value)), current[period.value] ?? null,
        <input {...personnelWorkflowInput(movementField(period.value), 'movement')} className={inputCls}
          aria-label={label(movementField(period.value))} defaultValue={after[period.value] ?? ''} />),
      row(period.unit, period.unit, label(movementField(period.unit)),
        periodUnitLabel(period.unit, current[period.unit]),
        <ChoiceSelect {...personnelWorkflowControl(movementField(period.unit), 'movement')} className={inputCls}
          aria-label={label(movementField(period.unit))}
          defaultValue={after[period.unit] ?? ''} onChange={touchedPick(period.unit)} blank={tRoot('people.detail.employmentInfo.unit')}
          options={personnelFormChoices(movementField(period.unit)).map(option=>({value:option.value,label:tRoot(option.labelKey)}))}
          searchPlaceholder={t('form.searchPlaceholder')} noResultsLabel={t('form.noResults')} />),
    ]),
    row('managerEmploymentId', 'manager', label(movementField('managerEmploymentId')), nameOf(managers, current.managerEmploymentId),
      select('managerEmploymentId', after.managerEmploymentId, scopedManagers, t('form.none'))),
    row('basicSalary', 'basicSalary', label(movementField('basicSalary')), current.basicSalary,
      <input
        {...personnelWorkflowInput(movementField('basicSalary'), 'movement', 'edit')}
        defaultValue={after.basicSalary ?? ''}
        className={inputCls}
      />),
    row('paymentMethod','paymentMethod',label(movementField('paymentMethod')),current.paymentMethod?tRoot(`people.detail.paymentMethod_${current.paymentMethod}`):null,
      <ChoiceSelect {...personnelWorkflowControl(movementField('paymentMethod'),'movement','edit')} defaultValue={after.paymentMethod??''} onChange={touchedPick('paymentMethod')} className={inputCls}
        blank={t('form.none')} options={personnelFormChoices(movementField('paymentMethod')).map(choice=>({value:choice.value,label:tRoot(choice.labelKey)}))}
        searchPlaceholder={t('form.searchPlaceholder')} noResultsLabel={t('form.noResults')} />),
    row('currency', 'currency', label(movementField('currency')), current.currency,
      <CurrencySelect name={personnelWorkflowControl(movementField('currency'), 'movement', 'edit').name} value={after.currency} onChange={touchedPick('currency')} />),
    // Labels via the KNOWN option lists only — a stored value outside them falls back to itself rather
    // than rendering a raw i18n key (same rule as the event-type label map above).
    row('payMode', 'payMode', label(movementField('payMode')), payModeLabel(current.payMode),
      <ChoiceSelect {...personnelWorkflowControl(movementField('payMode'), 'movement', 'edit')} defaultValue={after.payMode ?? 'monthly'} onChange={touchedPick('payMode')} className={inputCls}
        options={PAY_MODE_OPTIONS.map((m) => ({ value: m, label: tPay(`payMode_${m}` as 'payMode_monthly') }))}
        searchPlaceholder={t('form.searchPlaceholder')} noResultsLabel={t('form.noResults')} />),
    row('paymentTerm', 'paymentTerm', label(movementField('paymentTerm')), paymentTermLabel(current.paymentTerm),
      <ChoiceSelect {...personnelWorkflowControl(movementField('paymentTerm'), 'movement', 'edit')} defaultValue={after.paymentTerm ?? 'monthly'} onChange={touchedPick('paymentTerm')} className={inputCls}
        options={PAYMENT_TERM_OPTIONS.map((f) => ({ value: f, label: tPay(`paymentTerm_${f}` as 'paymentTerm_monthly') }))}
        searchPlaceholder={t('form.searchPlaceholder')} noResultsLabel={t('form.noResults')} />),
    // Board 3d0e6c77 — the per-day / per-hour rate a daily or hourly salary change carries (blank keeps the current rate).
    row('rateAmount', 'rateAmount', label(movementField('rateAmount')), current.rateAmount ?? null,
      <input {...personnelWorkflowInput(movementField('rateAmount'), 'movement', 'edit')} defaultValue={after.rateAmount ?? ''} className={inputCls} />,
      'payMode'),
  ];

  const kindOptions: readonly string[] = posting ? [posting.kind] : edit ? edit.allowedKinds : (historyMode ? catalog : forwardTypes).map((c) => c.code);
  const savedScope=isEntityTransfer?saved?.companyId??current.companyId:current.companyId;
  const savedOrg=orgByCompany?.[savedScope]??{departments,positions,businessUnits,locations};
  const referenceChoices={companyId:companies??[{id:current.companyId,name:current.companyName??''}],
    departmentId:savedOrg.departments,positionId:savedOrg.positions,businessUnitId:savedOrg.businessUnits,
    locationId:savedOrg.locations,gradeId:grades,managerEmploymentId:managers.filter(m=>savedScope===current.companyId||m.companyId===savedScope)};
  const missingSavedReference=saved&&Object.entries(referenceChoices).some(([key,options])=>{
    const value=Reflect.get(saved,key);return value!=null&&value!==''&&!options.some(option=>option.id===value);
  });
  const missingSavedScalar=saved&&((saved.employmentType!=null&&!employmentTypes.some(o=>o.value===saved.employmentType))||
    (saved.terminationReasonCode!=null&&!terminationReasons.some(o=>o.code===saved.terminationReasonCode)));
  if(edit?.pendingUnavailable||missingSavedReference||missingSavedScalar)return <div className="p-4">
    <p role="alert" className="mb-3 text-sm text-destructive">{t('form.pendingTargetUnavailable')}</p>
    <a href={cancelHref} className={btnGhost}>{t('form.cancel')}</a>
  </div>;

  if (behaviour === 'rehire' && !edit && !historyMode && !posting) {
    return (
      <div>
        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {label(movementField('kind'))}
            <ChoiceSelect {...personnelWorkflowControl(movementField('kind'), 'movement', 'edit')} form="movement-rehire-type" value={kind} onChange={setKind} className={inputCls}
              options={kindOptions.map((k) => ({ value: k, label: kindLabel(k) }))}
              searchPlaceholder={t('form.searchPlaceholder')} noResultsLabel={t('form.noResults')} />
            {byCode.get(kind)?.description && (
              <span data-testid="movement-type-description" className="text-xs text-muted-foreground">
                {byCode.get(kind)!.description}
              </span>
            )}
          </label>
        </div>
        <button type="button" className={`${btnGhost} mx-4 mb-3`} onClick={() => changeHistoryMode(true)}>
          {t('form.recordHistory')}
        </button>
        {rehire ? (
          <RehireEventForm {...rehire} kindCode={kind} />
        ) : (
          <p role="alert" className="px-4 pb-4 text-sm text-destructive">{t('rehire.unavailable')}</p>
        )}
      </div>
    );
  }

  return (
    // 03877e — the page form is NOT given `action`: React resets a form after every `action` submission,
    // so a refused save used to come back with the date and every other entry wiped (production: HR saw
    // today's date beside an error about the 2024 date they had typed). onSubmit below hands the data to
    // pageAction itself, which keeps what the user entered on screen next to the explanation.
    <form aria-busy={pagePending||postingPending} action={posting && postingAction ? postingFormAction : pageContext ? undefined : saved ? submitPendingCorrection : edit ? editMovementEventAction : createMovementEventAction}
      ref={form=>{formRef.current=form;if(saved&&form&&!initialFields.current)initialFields.current=new Map(Array.from(new FormData(form).entries()).filter((entry):entry is [string,string]=>typeof entry[1]==='string'));}}
      // Not in the capture phase: the form would draw itself again before a tick hears of its own press, and put it back.
      onClick={formChanged}
      onKeyUp={formChanged}
      onSubmit={event=>{
        if(pagePending||postingPending||groupPending){event.preventDefault();return;}
        // Every path that ends without preventDefault must go through here: with no `action` on a page form,
        // returning early would let the browser post the form natively instead.
        const submitPage=()=>{
          if(!pageContext||(posting&&postingAction))return;
          event.preventDefault();
          const pageData=new FormData(event.currentTarget,(event.nativeEvent as SubmitEvent).submitter);
          startTransition(()=>pageAction(pageData));
        };
        // A posting carries only dates and remarks: the comparison grid and its Field Controls are not offered.
        if (posting) {submitPage();return;}
        // A history entry changes nothing from its date onward, so Required to Change does not apply to it.
        if (historyMode) {submitPage();return;}
        // 1d58019a Step 2 — Required to Change, checked before the round trip (the server checks it too).
        if (!typeRules) {submitPage();return;}
        const data = new FormData(event.currentTarget);
        const unchanged = typeRules.find((r) => {
          if (!r.mustChange||(r.field==='businessUnitId'&&(derivedOrganisation.data?.managed||derivedOrganisation.data?.status!=='legacy'))) return false;
          const posted = data.get(r.field);
          if (posted == null) return true;
          const before = r.field === 'companyId' ? current.companyId : (current as Record<string, string | null>)[r.field] ?? '';
          return r.field === 'basicSalary'
            ? Number(String(posted)) === Number(before ?? NaN)
            : String(posted).trim() === (before ?? '');
        });
        if (unchanged) {
          event.preventDefault();
          setRuleError(t('form.mustChangeRefused', { field: label(movementField(unchanged.field)) }));
        } else {
          setRuleError(null);
          submitPage();
        }
      }}
      onChangeCapture={event=>{
        formChanged();
        const target: EventTarget = event.target;
        if(target instanceof HTMLInputElement&&['tenderResignationDate','resignationEffectiveDate','resignationDate','endDate','lastWorkingDate'].includes(target.name))setLifecycleTargets(previous=>({...previous,[target.name]:target.value}));
        if (!saved) return;
        if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) {
          if (target.name) touched.current.add(target.name);
        }
      }}>
      {pageContext&&<><input type="hidden" name="movementPage" value={edit?'edit':'new'}/><input type="hidden" name="showCorrected" value={pageContext.showCorrected??''}/><input type="hidden" name="from" value={pageContext.from??''}/></>}
      {pageError&&<p role="alert" className="border-b border-border bg-destructive/10 px-4 py-3 text-sm text-destructive"><MovementRefusalText message={pageError} employmentId={employmentId} context={pageContext} correctionAccess={correctionAccess}/></p>}
      {postingError&&<p role="alert" className="border-b border-border bg-destructive/10 px-4 py-3 text-sm text-destructive"><DatabaseErrorText message={postingError}/></p>}
      {posting&&<>
        <input type="hidden" name="postingId" value={posting.id}/>
        <input type="hidden" name="postingRevision" value={posting.revision}/>
        <input type="hidden" name="postingIntent" value={posting.canApprove?'approve':'edit'}/>
        <div data-testid="movement-posting-banner" className="space-y-1 border-b border-border bg-muted/40 px-4 py-3 text-sm">
          <p className="font-medium">{posting.labels.banner}</p>
          <p>{posting.labels.hint}</p>
          <p className="text-xs text-muted-foreground">{posting.labels.leaveHint}</p>
        </div>
      </>}
      <input type="hidden" name="employmentId" value={employmentId} />
      {edit && <input type="hidden" name="movementId" value={edit.movementId} />}
      {ruleError && (
        <p role="alert" className="border-b border-border bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {ruleError}
        </p>
      )}

      {edit && (
        // The one thing HR must understand before saving: this does not quietly rewrite the old entry.
        <p className="border-b border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
          {t('form.editHint')}
        </p>
      )}
      {edit?.payrollWarning && !correctionClosedPeriods.length && (
        <p className="border-b border-border bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          {t('form.payrollWarning')}
        </p>
      )}
      {!!correctionClosedPeriods.length && (
        <div className="border-b border-border bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="font-medium">{t('form.closedPayrollTitle', { periods: correctionClosedPeriods.join(', ') })}</p>
          <p className="mt-1">{t('form.closedPayrollBody')}</p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {label(movementField('kind'))}
          <ChoiceSelect {...personnelWorkflowControl(movementField('kind'), 'movement', 'edit')} value={kind} onChange={setKind} className={inputCls}
            options={kindOptions.map((k) => ({ value: k, label: kindLabel(k) }))}
            searchPlaceholder={t('form.searchPlaceholder')} noResultsLabel={t('form.noResults')} />
          {/* 1d58019a — the organisation's note for this event type, from Movement Settings. */}
          {byCode.get(kind)?.description && (
            <span data-testid="movement-type-description" className="text-xs text-muted-foreground">
              {byCode.get(kind)!.description}
            </span>
          )}
        </label>

        {(showEffectiveDate || historyMode) && (
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {label(movementField('effectiveDate'))}
            <DateField
              {...personnelWorkflowControl(movementField('effectiveDate'), 'movement', 'record')}

              defaultValue={posting?.effectiveDate ?? edit?.effectiveDate ?? today}
              onChange={event => setCorrectionDate(event.target.value)}
              className={inputCls}
              label={label(movementField('effectiveDate'))}
            />
            {!historyMode && isTermination && (
              <span className="text-xs text-muted-foreground">{t('form.terminationEffectiveDateHint')}</span>
            )}
            {!historyMode && DATE_VALUE_KINDS.includes(behaviour) && (
              <span className="text-xs text-muted-foreground">
                {behaviour === 'joinDateChange'
                  ? t('form.joinDateChangeHint')
                  : behaviour === 'confirmation'
                    ? t('form.confirmationHint')
                    : isEntityTransfer
                      ? t('form.entityTransferDateHint')
                      : t('form.groupJoinDateCorrectionHint')}
              </span>
            )}
          </label>
        )}

        {!edit && !saved && !posting && (
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input name="recordHistory" type="checkbox" value="1" className="mt-1" checked={historyMode}
              disabled={historyOnly} onChange={(event) => changeHistoryMode(event.target.checked)} />
            {historyOnly && <input type="hidden" name="historicalPageMode" value="1" />}
            <span>{t('form.recordHistory')}
              {historyMode && <span className="mt-1 block text-xs text-muted-foreground">{t('form.recordHistoryHint')}</span>}
            </span>
          </label>
        )}

        {!historyMode && showEndDate && (
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {/* ae9350f2 — for a Termination this slot IS the Last Working Day, and it is mandatory. Same
                column, same meaning as on a Resignation; only the label differs so it reads as what it is. */}
            {label((isTermination||isResignation) ? 'employment_history.event_information.lastworkingdate' : movementField('endDate'))}
            <DateField
              {...personnelWorkflowControl((isTermination||isResignation) ? 'employment_history.event_information.lastworkingdate' : movementField('endDate'), 'movement', 'edit', {movementEndDate:behaviour==='probationExtension'||isTermination})}

              defaultValue={posting?.endDate ?? edit?.endDate ?? ''}
              className={inputCls}
              label={label((isTermination||isResignation) ? 'employment_history.event_information.lastworkingdate' : movementField('endDate'))}
            />
            {(isTermination||isResignation) && <span className="text-xs text-muted-foreground">{t('form.lastWorkingDayHint')}</span>}
          </label>
        )}

        {!historyMode && isResignation && <>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {label(movementField('tenderResignationDate'))}
            <DateField {...personnelWorkflowControl(movementField('tenderResignationDate'),'movement','record')} defaultValue={saved?.tenderResignationDate ?? edit?.effectiveDate ?? ''} className={inputCls} label={label(movementField('tenderResignationDate'))} />
            <span className="text-xs text-muted-foreground">{t('form.tenderResignationDateHint')}</span>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {label(movementField('resignationEffectiveDate'))}
            <DateField {...personnelWorkflowControl(movementField('resignationEffectiveDate'),'movement','record')} defaultValue={saved?.resignationEffectiveDate ?? ''} className={inputCls} label={label(movementField('resignationEffectiveDate'))} />
          </label>
          <p className="text-xs text-muted-foreground sm:col-span-2">{t('form.resignationLifecycleHint')}</p>
        </>}

        {!historyMode && isTermination && (
          <>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {label(movementField('terminationReasonCode'))}
              <ChoiceSelect
                {...personnelWorkflowControl(movementField('terminationReasonCode'), 'movement', 'record')}

                value={terminationReason}
                onChange={touchedPick('terminationReasonCode', setTerminationReason)}
                className={inputCls}
                blank={t('form.terminationReasonPlaceholder')}
                // One optgroup per category — the Voluntary / Involuntary split the reporter asked for. Deduped on
                // the fly so the grouping comes from the catalogue's own order, not a second list. With 5 or more
                // reasons the category is each row's second line in the search box.
                options={[...new Set(offeredReasons.map((r) => r.category))].flatMap((cat) => {
                  const group = offeredReasons.find((r) => r.category === cat)!.categoryLabel;
                  return offeredReasons.filter((r) => r.category === cat).map((r) => ({ value: r.code, label: r.label, group }));
                })}
                searchPlaceholder={t('form.searchPlaceholder')}
                noResultsLabel={t('form.noResults')}
              />
              {/* Read-only, not a second control: the classification is DERIVED from the reason server-side. */}
              {terminationTypeLabel && (
                <span className="text-xs text-muted-foreground">
                  {t('form.terminationTypeDerived', { type: terminationTypeLabel })}
                </span>
              )}
            </label>

            {showResignationDate && (
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {label(movementField('resignationDate'))}
                <DateField {...personnelWorkflowControl(movementField('resignationDate'), 'movement', 'record')} defaultValue={saved?.resignationDate ?? ''} className={inputCls} label={label(movementField('resignationDate'))} />
                {/* 7da649d3 — this box stores the TENDER resignation date; its label key now reads so. */}
                <span className="text-xs text-muted-foreground">{t('form.tenderResignationDateHint')}</span>
              </label>
            )}

            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {label(movementField('terminationNoticeDays'))}
              <input
                {...personnelWorkflowInput(movementField('terminationNoticeDays'), 'movement', 'edit')}
                defaultValue={saved?.terminationNoticeDays ?? ''}
                className={inputCls}
              />
            </label>
          </>
        )}

        {!historyMode && showBlacklist && (
          // The folded-in Blacklist box: Set / Clear map to the same audited service the old card used.
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {label(movementField('blacklisted'))}
            <ChoiceSelect {...personnelWorkflowControl(movementField('blacklisted'), 'movement', 'edit')} defaultValue={saved?.blacklisted ?? (isBlacklisted ? 'false' : 'true')} onChange={touchedPick('blacklisted')} className={inputCls}
              options={personnelFormChoices(movementField('blacklisted')).map(choice=>({value:choice.value,label:tPay(choice.labelKey.slice(14))}))}
              searchPlaceholder={t('form.searchPlaceholder')} noResultsLabel={t('form.noResults')} />
          </label>
        )}

        <label className="flex flex-col gap-1 text-xs text-muted-foreground sm:col-span-2">
          {label(movementField('remarks'))}
          <input {...personnelWorkflowInput(movementField('remarks'), 'movement', 'edit', { historicalHireRemarks: !historyMode && behaviour === 'historicalHire' })} maxLength={200} defaultValue={posting?.remarks ?? edit?.remarks ?? ''} className={inputCls} />
        </label>

        {edit && (
          // Audit-trail requirement 4: WHY the record was corrected, alongside the who/what/when the
          // ledger already captures.
          // bd89ccd8 — MANDATORY now. A correction rolls the movement back before replaying it, so it
          // leaves the same `employment.movement.reversed` entry a plain rollback does; ten of the eleven
          // reversals on production carried no reason, and that is the audit gap. `required` here only
          // spares the round trip — editMovementEvent refuses a blank reason on its own.
          <label className="flex flex-col gap-1 text-xs text-muted-foreground sm:col-span-2">
            {label(movementField('reason'))}
            <input {...personnelWorkflowInput(movementField('reason'), 'movement', 'record')} maxLength={200} className={inputCls} />
          </label>
        )}
      </div>

      {historyMode && (
        <div className="space-y-3 border-t border-border px-4 py-3">
          <h3 className="text-sm font-medium">{tRoot('people.detail.employmentInfo.assignmentGroup')}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {historySelect('companyId', companies?.length ? companies : [{ id: current.companyId, name: current.companyName ?? '' }])}
            {historySelect('departmentId', historyScope.departments)}
            {historySelect('positionId', historyScope.positions)}
            {historySelect('businessUnitId', historyScope.businessUnits)}
            {historySelect('locationId', historyScope.locations)}
          </div>
          <h3 className="text-sm font-medium">{tRoot('people.detail.employmentInfo.title')}</h3>
          {historySelect('employmentType', personnelFormChoices(movementField('employmentType')).map(choice => ({
            id: choice.value, name: tRoot(choice.labelKey),
          })))}
          <HistoryMovementDateFields behaviour={behaviour} />
          {historyPayAllowed && <HistoryMovementPayFields />}
        </div>
      )}

      {!historyMode&&!isComparison&&!posting&&<section className="border-t border-border" aria-label={t('detail.eventInformation')}>
        <div className={EMPLOYMENT_INFORMATION_HEADER}><div>{t('detail.field')}</div><div>{t('detail.beforeChanges')}</div><div>{t('detail.afterChanges')}</div></div>
        {comparisonRows}
      </section>}

      {isComparison && (posting ? null : (
        // Personnel postings carry only dates and remarks, so a posting offers no comparison grid.
        // Board 154511c4 — hidden (not unmounted) while recording history: the server ignores these After values then.
        <fieldset className="border-t border-border" hidden={historyMode} disabled={historyMode}>
          <div className={EMPLOYMENT_INFORMATION_HEADER}>
            <div className="font-medium">{t('detail.field')}</div>
            <div className="font-medium">{t('detail.beforeChanges')}</div>
            <div className="font-medium">{t('detail.afterChanges')}</div>
          </div>
          {comparisonRows}
          <p className="px-4 py-3 text-xs text-muted-foreground">
            {/* b7b22514 — an Entity Transfer needs to say what the other kinds do not: that the org
                choices above it now belong to the DESTINATION company, and that group service is not
                affected. Both are things HR would otherwise have to find out by trying it. */}
            {isEntityTransfer ? t('form.entityTransferHint') : t('form.comparisonHint')}
          </p>
        </fieldset>
      ))}

      {recordOnlyOffered && (
        <label data-testid="movement-record-only"
          className={cn('mx-4 mt-4 flex items-start gap-3 rounded-md border border-primary/40 bg-primary/5 px-3 py-2.5 text-sm', !changesNothing && 'invisible')}>
          <input type="checkbox" name="recordOnly" value="1" className="mt-0.5 h-4 w-4 accent-primary" disabled={!changesNothing}
            checked={changesNothing && recordOnlyTicked} onChange={(event) => setRecordOnlyTicked(event.target.checked)} />
          <span>
            <span className="font-medium text-foreground">{t('form.recordOnly')}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">{t('form.recordOnlyHint')}</span>
          </span>
        </label>
      )}
      <div className="flex items-center justify-end gap-2 border-t border-border p-4">
        <a href={cancelHref} className={btnGhost}>
          {t('form.cancel')}
        </a>
        {posting ? (
          <ActionButton actionKind="saving" className={btnPrimary}>
            {posting.labels.submit}
          </ActionButton>
        ) : behaviour === 'termination' && !edit && !historyMode ? (
          <ConfirmSubmit
            title={t('form.terminateConfirmTitle')}
            description={t('form.terminateConfirmDescription')}
            confirmLabel={t('form.save')}
            size="sm"
          >
            {t('form.save')}
          </ConfirmSubmit>
        ) : (
          <ActionButton actionKind="saving" className={btnPrimary} disabled={groupPending || (recordOnlyShown && !recordOnlyTicked)}>{edit ? t('form.saveCorrection') : t('form.save')}</ActionButton>
        )}
      </div>
      {/* The parent company, the reference date and the version. Folded, and there before the answer: its height is not
          known until then, and another card stands below this one. */}
      <details className="border-t border-border px-4 py-3 text-sm">
        <summary className="cursor-pointer">{tOrganisation('title')}</summary>
        <div className="mt-2">
          <DerivedOrganisationFields state={historyMode
            ? { data: historyRead.data, failed: historyRead.failed, loading: historyGroup.kind === 'waiting' }
            : { data: groupRead.data, failed: groupRead.failed, loading: businessGroup.kind === 'waiting' }} />
        </div>
      </details>
    </form>
  );
}
