'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Lock } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ORG_ASSIGNMENT_CRITERIA, type OrgAssignmentCriterionKey } from '@/core/leave-org-criteria';
import { STATUTORY_APPLY_SEEDED_CODES } from '@/lib/leave-statutory';
import { ELIGIBILITY_GENDERS, MARITAL_STATUSES } from '@/lib/person-vocabulary';
import { cn } from '@/lib/utils';
import { isStatutoryDayCountLeaveType } from '@/lib/leave-statutory';
import type { LeaveWorkspaceSection, LeaveWorkspaceStep, LeaveWorkspaceView } from '@/lib/leave-configuration-tabs';
import { LEAVE_WORKSPACE_STEPS, leaveWorkspaceSectionId, leaveWorkspaceViewOf } from '@/lib/leave-configuration-tabs';
import { LEAVE_COLOR_TOKENS, LEAVE_ICON_KEYS, leaveVisual, type LeaveColorToken, type LeaveIconKey } from '@/lib/leave-visual';
import { Field, inputCls } from '@/components/ui';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { ChipMultiSelect } from '@/components/ui/chip-multi-select';
import { DescribedSelect } from '@/components/ui/described-select';
import {
  ApplicationLimitsForm,
  BalanceSourceForm,
  EarningMethodForm,
  LeaveColourPicker,
  LeaveIconPicker,
  MaxConsecutiveForm,
  NegativeBalanceForm,
  asEligList,
  type Action,
  type EarnedSweepFacts,
  type LeaveEligibilityRule,
  type LeaveTypeRules,
} from './leave-type-sub-forms';
// 3ac01b97 — one Save per tab: the bar, the card wrapper and the tab's registry of changed cards.
import { FollowReplacementCreditCard, type CheckFollowReplacementCredit, type ReplacementLeaveCardData } from './follow-replacement-credit';
import { HalfDayCompanies, type HalfDayCompany, type SaveHalfDayCompanies } from './half-day-companies';
import { HintWithNote, PolicyBox, TitleWithNote } from './policy-box';
import { ResignationPayItemsCard, UnpaidLeaveCard } from './payroll-impact-items';
import { SectionMarker, TabCardForm, TabSaveBar, TabSavePanel, TabSaveScope, type SaveLeaveTypeTab, type TabSaveScopeValue } from './tab-save';
import { useReportLeaveTypeUnsaved } from '@/components/leave-type-unsaved';
import type { LeaveTypePayItems } from '@/core/leave-unpaid-pay-item';

/**
 * a6fe37fc ROUND 2 — THE NEW LEAVE TYPE SCREEN, five tabs, built ALONGSIDE the old one.
 *
 * The old screen (`/admin/leave/entitlements` + `components/leave-type-panel.tsx`) is UNTOUCHED and is
 * still what the menu links to; this round adds and removes nothing (migration order, Round 2). What
 * changes here is the ARRANGEMENT: the four steps and six sub-steps of the old panel become the five
 * tabs of IA §2, in the order the decisions are actually made —
 *
 *   1 identity     what the leave type is        (F6 F8 F32 + F39 arriving from Payroll impact; bcf3c0ce removed F27 F28 F30)
 *   2 eligibility  who may take it at all        (F13)
 *   3 entitlement  how many days, and who gets which table (F9 F10 F11 F12 F20 F21 F22)
 *   4 application  what an application must satisfy (F14–F19 F23 F24 F25 F29)
 *   5 approvers    who approves it               (F7, moved out of General setting)
 *
 * ⚠️ THE STORAGE-KEY RULE, AND WHY IT HAS A TEST OF ITS OWN.
 * The tab keys must NEVER be named `approval`, `display` or `calculation`. Those are the RETIRED
 * accordion keys of the pre-c979aa8b panel, and re-using one would make an administrator's stored
 * `leaveTypeCards:<id>` payload hydrate onto the WRONG tab. `test/leave-type-config-categories.test.ts`
 * asserted exactly that and was DELETED in c9e18c7e; of the 29 test files that read the old panel, NONE
 * asserts those three strings absent — so nothing would catch a wrong key here: tsc, the targeted tests
 * and the full gate all pass. `test/leave-config-types-tabs.test.ts` is that missing guard, written
 * against THIS file before a single tab was named.
 *
 * ⚠️ EVERY SUB-FORM KEEPS ITS TRI-STATE MARKER AND ITS HIDDEN `name` (IA §1.2's list, walked form by
 * form). A form that posts `updateTypeAction` without its marker does not fail to save — it saves, and
 * WIPES the columns a neighbouring form owns. No form was merged with another and none was split: 24
 * sub-forms in, 24 sub-forms out, 27 markers in, 27 markers out. (Later items removed forms deliberately —
 * bcf3c0ce took out Employee Visibility, Employee Tab Placement and Employee Leave View Configuration with
 * their four markers; test/leave-config-types-tabs.test.ts keeps the current list.)
 *
 * ⚠️ NO SERVER ACTION CHANGED SIGNATURE AND NO NEW ACTION WAS WRITTEN. One consequence is visible and
 * is deliberate rather than overlooked: `updateLeaveTypeAction` redirects to `/admin/leave/entitlements`
 * (app/admin/_redirects.ts ENTITLEMENTS), so a save made here lands back on the OLD screen. Re-pointing
 * that constant is a Round 5 act — it would move every save on the old screen too — so the note at the
 * top of the page says so instead.
 *
 * 3ac01b97 (owner-approved plan) — ONE SAVE PER TAB. Every card's own Save is gone; each tab ends in a save bar
 * (tab-save.tsx) whose Save sends every changed card, each exactly as its form posts it, to ONE new action,
 * `saveLeaveTypeTabAction`, which applies them through the same services in one transaction and answers without
 * redirecting. The four actions above keep their signatures and stay for their other callers; the forms still name
 * them as their `action`, but the bar is what sends them now.
 *
 * 69d66f90 Stage 1 (owner-approved plan, revision 2) — NO STEP BUTTONS ON ANY TAB. Leave Type and Leave Policy are each
 * one scrolling page: their sections one below the other under plain headings, one Save bar per tab that saves every
 * changed card on the tab in one transaction (all or nothing, the failing card outlined), and the unsaved / failed dots
 * on the section headings. Leave Type: Basic Information (Name, Code, the AI line), Visual Appearance, Who is eligible,
 * Who approves it. Leave Policy: Leave Cycle, Earning Method with Entitlement Rounding, the balance rules (4a310717: carry
 * forward and the tables were here too). 565e61c4: the application rules, each folded, stood below them and are a tab of
 * their own now, Application Rules, with its own Save. The Leave Cycle and the rule sections MOVED from Leave Type to
 * Leave Policy with their forms, markers and writers unchanged; the read-only copies and "Edit in Step 1" are gone. No
 * setting was added, removed or stored differently. The remembered step (`leaveTypeCards:<id>`'s activeTab / policyTab) is no
 * longer read or written: every section is on the page, so there is nothing to restore, and an old payload is ignored.
 * A link naming a section (`?openStep=`) scrolls to it and unfolds it.
 */

/** The five tabs, in walk order. THE KEYS ARE STORAGE KEYS (see the header's storage-key rule). */
export const TAB_KEYS = ['identity', 'eligibility', 'entitlement', 'application', 'approvers'] as const;
/** 2e1666ba rev 4 — the Leave Cycle values the dropdown offers (the service's closed set; no "Company default"). */
const LEAVE_CYCLE_CHOICES = ['c2c', 'a2a', 'a2c', 'event'] as const;
/** a32e894e — plus `payroll`, the Payroll Impact tab, which is not one of the storage-keyed TAB_KEYS. */
export type TabKey = (typeof TAB_KEYS)[number] | 'payroll';

/** ADR-0048: the four non-full-day durations an admin can enable on a leave type. */
const DURATION_OPTIONS = ['half_day_am', 'half_day_pm', 'hourly'] as const;

/** Supporting-document config: the closed set of allowed mime types (PDF / JPG / PNG). */
const DOC_MIME_OPTIONS = [
  { mime: 'application/pdf', label: 'fileTypePdf' as const },
  { mime: 'image/jpeg', label: 'fileTypeJpg' as const },
  { mime: 'image/png', label: 'fileTypePng' as const },
] as const;

/** The five day types, in the order the reporter listed them; mirrors core/leave.ts. */
const DAY_TYPE_INCLUSION_OPTIONS = ['offDay', 'restDay', 'publicHoliday', 'companyHoliday', 'shutdownDay'] as const;

/** Gender stays a SHORTER, deliberate list: 'undisclosed' is a valid PROFILE value but never a rule value.
 *  d272834b — drawn from the shared module instead of a hand-synced copy, for the same reason the marital
 *  list already was, and now with teeth: the GATE (core/leave.ts `eligibilityRuleList`) reads a saved list
 *  containing every option THIS PICKER offers as carrying no restriction at all. If this copy and the
 *  gate's copy ever disagreed about the option set, the form and the engine would disagree about whether a
 *  saved rule restricts anybody. */
const ELIGIBILITY_GENDER_OPTIONS = ELIGIBILITY_GENDERS;
const ELIGIBILITY_MARITAL_OPTIONS = MARITAL_STATUSES;

/** Everything one leave type stores that these tabs render. Plain, serialisable data only — the page
 *  that mounts this is a SERVER component (test/server-client-boundary.test.ts). */
export type LeaveTypeTabsData = {
  id: string;
  name: string;
  code: string;
  description: string | null;
  paid: boolean;
  eligibility: LeaveEligibilityRule | null;
  durations: string[] | null;
  requiresDocument: boolean;
  mandatoryAfterDays: number | null;
  allowedMimeTypes: string[] | null;
  maxDocBytes: number;
  employeeRemarkRequired: boolean;
  hrRemarkRequired: boolean;
  backdatingLimitDays: number | null;
  maxDaysPerLeaveYear: number | null;
  maxDaysPeriod: string | null;
  maxConsecutiveDays: number | null;
  maxConsecutiveUnit: 'calendar_days' | 'working_days' | null;
  minAdvanceDays: number | null;
  minAdvanceDayType: 'calendar_days' | 'working_days' | null;
  customMessages: Record<string, string> | null;
  dayTypeInclusion: Record<string, boolean> | null;
  color: string | null;
  icon: string | null;
  leaveUnit: string;
  yearCycleOverride: string | null;
  /** 2e1666ba Part 3 — the Event / Lifetime Quota; null unless the cycle is 'event'. Optional so older callers
   *  (and fixtures) that predate it keep compiling: absent reads as not set. */
  eventDaysPerEvent?: number | null;
  eventMaxEvents?: number | null;
  eventMaxTotalDays?: number | null;
  /** 2e1666ba Part 3 — the server's answer to core/leave.ts eventCycleRefusedFor(type): the statutory types whose
   *  days the law decides (Annual, Maternity, Paternity) may not use the Event / Lifetime Quota. Decided on the server,
   *  never re-spelt here. Optional for older callers and fixtures: absent reads as not refused. */
  eventCycleRefused?: boolean;
  probationEligibility: string | null;
  role: string | null;
  counting: string;
  /** 0a9934e0 stage 1 — Minimum days per application (null ⇒ no minimum). */
  minDaysPerApplication?: number | null;
  /** 0a9934e0 stage 1 — the type has applications, so the counting choice is shown read-only. */
  hasApplications?: boolean;
  /** c3d7050f: "Allow Full-Day Deduction for Half-Day Shifts" as stored (absent reads as off). */
  halfShiftFullDeduction?: boolean;
  perDateApproval: boolean;
  duplicateApplicationPolicy: string | null;
  overrideRules: { trigger: string; action: string; enabled: boolean }[] | null;
  allowNegativeBalance: boolean;
  maxNegativeBalance: number | null;
  balanceSourceTypeId: string | null;
  allowUnpaidLeave: boolean;
  /** r301 (83511d3b, migration 0471) — the Cancel Approved Leave card on tab 4. */
  employeeCancelApproved: boolean;
  cancelNoticeDays: number;
  cancelAutoApprove: boolean;
  cancelNotify: boolean;
  /** IA §3.1 F39 — arrives on tab 1 from the Payroll impact screen, which keeps its own copy this round. */
  sendToPayroll: boolean;
  rules: LeaveTypeRules;
};

/** F23's choices, as the action reads them; a type that stores none allows it. */
const DUPLICATE_POLICIES = ['allow', 'restrict_same', 'restrict_any'] as const;

/**
 * 5bd47b9c stage 2 — a folding section of the application rules: closed by default, with a one-line summary of its stored
 * setting while closed (4a310717: the line keeps its place while open, so the heading and the arrow stay put). A closed
 * <details> hides its children without unmounting them, so nothing typed inside is lost. It opens by itself when a field
 * inside changes or a card inside reports a problem (data-card-problem, set by TabCardForm when its own check or the
 * server refuses it).
 *
 * 565e61c4 — the setting stands at the right of the heading, in up to two lines whose room is always kept, so a saved
 * change never makes the row taller; on a phone it stays one line under the heading.
 */
function Step1Fold({
  testId,
  id,
  title,
  summary,
  children,
}: {
  testId: string;
  /** 69d66f90 — the anchor a link opens: the fold is opened, then scrolled to. */
  id?: string;
  title: string;
  summary: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof MutationObserver === 'undefined') return;
    const check = () => {
      if (el.querySelector('[data-card-problem="true"]')) setOpen(true);
    };
    const observer = new MutationObserver(check);
    observer.observe(el, { subtree: true, attributes: true, attributeFilter: ['data-card-problem'] });
    return () => observer.disconnect();
  }, []);
  return (
    <details
      ref={ref}
      id={id}
      data-testid={testId}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      onInputCapture={() => setOpen(true)}
      onChangeCapture={() => setOpen(true)}
      className="group scroll-mt-2 rounded-lg border border-border"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 sm:py-2.5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 sm:grid sm:min-h-10 sm:grid-cols-2 sm:items-center sm:gap-x-4">
          <span className="block text-sm font-medium text-foreground">{title}</span>
          <span
            data-testid={`${testId}-summary`}
            title={summary}
            className="block truncate text-xs text-muted-foreground group-open:invisible sm:line-clamp-2 sm:whitespace-normal sm:text-right"
          >
            {summary}
          </span>
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-border p-4">{children}</div>
    </details>
  );
}

export function LeaveTypeTabs({
  type,
  sweep,
  orgAssignmentOptions,
  orgInactiveLabels,
  balanceSourceOptions,
  accrualPointer,
  approvalReadoutSection,
  openTab,
  view,
  halfDayCompanies,
  saveHalfDayCompaniesAction,
  payItems = NO_PAY_ITEMS,
  isAnnualLeave = false,
  replacement = null,
  checkFollowAction,
  updateTypeAction,
  setTypeRulesAction,
  saveTabAction,
}: {
  type: LeaveTypeTabsData;
  /**
   * r288 (686dc512) → r299 (3de1453a) — where this type stands on the "Annual Leave" switch, which other
   * active type (if any) already is Annual Leave, and the engine's earned-method family, all decided on the
   * server by the engine's own predicate (see `EarnedSweepFacts`).
   *
   * It is a prop of the TABS rather than a field of `LeaveTypeTabsData` on purpose: most of it is a fact
   * about the tenant and about the engine, not a column of this leave type, and folding it into the
   * per-type data object would invite a future edit to derive it per type on the client.
   */
  sweep: EarnedSweepFacts;
  /**
   * r270 (995387c6) — THE TAB THE URL ASKED FOR. 69d66f90 Stage 1: every section of the tab is on the page, so this
   * is the section (or a place inside one) the page scrolls to and unfolds.
   *
   * It is deliberately NOT persisted: arriving by such a link is a one-off errand, and writing it to
   * storage would move the tab an administrator chose for every later visit.
   */
  openTab?: LeaveWorkspaceSection;
  /**
   * 9fc1a7ab (Stage 1) — WHICH LEAVE CONFIGURATION TAB this workspace is drawn on. `type` (the Leave Type tab) shows
   * the leave type, Who is eligible and Who approves it; `policy` (the Leave Policy tab) shows the rules: cycle, earning,
   * rounding and balance; `application` (565e61c4) shows the application rules. Every card keeps its own form, marker and
   * writer; only the tab it is drawn on changed. Absent ⇒ the tab that draws `openTab`, else Leave Type (the component's
   * own tests mount it that way).
   */
  view?: LeaveWorkspaceView;
  /** a708233b — Half-day deduction, the company setting under the half-day shift box: every company this administrator
   *  manages and whether it is on there (the `application` view reads them), and the action that saves the whole choice. */
  halfDayCompanies?: HalfDayCompany[];
  saveHalfDayCompaniesAction?: SaveHalfDayCompanies;
  /** d5444f97 — the Payroll Impact tab's pay items: what is saved on this leave type and what may be chosen
   *  (core/leave-unpaid-pay-item.ts). Read only where that tab is drawn. */
  payItems?: LeaveTypePayItems;
  /** d5444f97 — whether this is the leave type that counts as Annual Leave (`annualLeaveTypeOf`), the only one with "When
   *  an employee resigns". The server decides again on save. */
  isAnnualLeave?: boolean;
  /** The ACTIVE picker values for each of the eight org fields, keyed by profile_option category. A choice limited
   *  to particular companies carries their names as `description` (b3170ce6). */
  orgAssignmentOptions: Record<string, { value: string; label: string; description?: string }[]>;
  /** b3170ce6 — names of INACTIVE values per category (value → label), used only to show a value a rule already
   *  holds; never offered as a new choice. */
  orgInactiveLabels?: Record<string, Record<string, string>>;
  /** The types THIS one may draw its balance from — prepared once at page level, not per panel. */
  balanceSourceOptions: { id: string; name: string }[];
  /** 10b59703 — WHERE Run Earned Accrual WENT. The tool itself is out of the leave type entirely (it runs
   *  a calculation over employees rather than defining one type's rules); this slot carries the one-line
   *  pointer the page composes, so the tab still opens the tool in one click. Server-composed like the
   *  other slots.
   *  r281 (09386e29) — the pointer's target moved again, to the tool's own fly-out row and page; the page
   *  resolves it through the map, so nothing here names an address. */
  accrualPointer?: ReactNode;
  /**
   * a6fe37fc ROUND 4 — tab 5's READ-ONLY chain read-out: which chain reaches THIS leave type and
   * its ordered steps, per company. Server-composed, because it resolves through `decideApproval` — THE matcher — over a rule set
   * this page reads ONCE, and a client-side copy of that ranking is the drift IA §2.3 forbids.
   * READ-ONLY by design (IA §2.2): `e4238594` removed a per-leave-type Approval Workflow EDITOR from
   * this exact panel as a duplicate of the Approval screen's, and this is the answer that sub-step
   * never gave, not the sub-step coming back.
   */
  approvalReadoutSection?: ReactNode;
  /**
   * b3a88b4c — Replacement Leave on an account with Replacement Credit: the "Follow RL Credit" box, and which of the type's
   * own settings still have something to show. Its days come from credits, so without an entitlement table the earning
   * method, rounding, negative balance and balance source cards are not drawn (and so post nothing). Null: any other leave type, and an account without Replacement Credit, where the tab is as it always was.
   */
  replacement?: ReplacementLeaveCardData | null;
  checkFollowAction?: CheckFollowReplacementCredit;
  updateTypeAction: Action;
  setTypeRulesAction: Action;
  /** 3ac01b97 — the tab's one Save (`saveLeaveTypeTabAction`): every changed card on the tab, in one transaction. */
  saveTabAction: SaveLeaveTypeTab;
}) {
  const t = useTranslations('admin.leave');
  const tTabs = useTranslations('admin.leaveConfigTypes');
  const tMapItem = useTranslations('admin.leaveConfigMap.item');
  const tFollow = useTranslations('admin.followReplacementCredit');
  // The eight criterion labels REUSE the existing profile_option category labels (already shipped in all
  // six locales) — zero new keys.
  const tOrg = useTranslations('admin.profileOptions.category');

  const {
    id,
    name,
    code,
    paid,
    eligibility,
    durations,
    requiresDocument,
    mandatoryAfterDays,
    allowedMimeTypes,
    maxDocBytes,
    employeeRemarkRequired,
    hrRemarkRequired,
    backdatingLimitDays,
    maxDaysPerLeaveYear,
    maxDaysPeriod,
    maxConsecutiveDays,
    maxConsecutiveUnit,
    minAdvanceDays,
    minAdvanceDayType,
    customMessages,
    dayTypeInclusion,
    color,
    icon,
    yearCycleOverride,
    eventDaysPerEvent = null,
    eventMaxEvents = null,
    eventMaxTotalDays = null,
    eventCycleRefused = false,
    probationEligibility,
    role,
    counting,
    minDaysPerApplication = null,
    hasApplications = false,
    halfShiftFullDeduction = false,
    perDateApproval,
    duplicateApplicationPolicy,
    overrideRules,
    allowNegativeBalance,
    maxNegativeBalance,
    balanceSourceTypeId,
    allowUnpaidLeave,
    employeeCancelApproved,
    cancelNoticeDays,
    cancelAutoApprove,
    cancelNotify,
    sendToPayroll,
    rules,
  } = type;

  // 0a9934e0 stage 1 — the Leave Duration Calculation choice as currently picked (the ticks show only for working
  // days), the minimum as currently typed (for the half-day warning), and the read-only lines tabs 3 and 4 show for
  // the settings that moved to Step 1.
  const [countingChoice, setCountingChoice] = useState<string>(counting === 'working_days' ? 'working_days' : 'calendar_days');
  const [minDaysDraft, setMinDaysDraft] = useState<string>(minDaysPerApplication == null ? '' : String(minDaysPerApplication));
  const minDaysDraftNumber = minDaysDraft.trim() === '' ? null : Number(minDaysDraft);
  const halfDaysAllowed = (durations ?? []).some((d) => d === 'half_day_am' || d === 'half_day_pm');
  const halfDayRefused =
    minDaysDraftNumber != null && Number.isFinite(minDaysDraftNumber) && minDaysDraftNumber > 0.5 && halfDaysAllowed;
  const maxConsecutiveSummary =
    maxConsecutiveDays == null
      ? t('conditionStep.maxConsecutiveUnlimited')
      : `${maxConsecutiveDays} ${t(maxConsecutiveUnit === 'working_days' ? 'conditionStep.maxConsecutiveUnitWorking' : 'conditionStep.maxConsecutiveUnitCalendar')}`;
  const includedDayTypes = DAY_TYPE_INCLUSION_OPTIONS.filter((k) => dayTypeInclusion?.[k] === true);
  const durationSummary =
    counting !== 'working_days'
      ? tTabs('step1Rules.durationCalendar')
      : includedDayTypes.length === 0
        ? tTabs('step1Rules.durationWorking')
        : `${tTabs('step1Rules.durationWorking')} · ${t('dayTypeInclusion.summaryCounts', { list: includedDayTypes.map((k) => t(`dayTypeInclusion.${k}`)).join(', ') })}`;
  // 5bd47b9c stage 2 — the one-line summaries the folded rule sections show while closed.
  const overridesOn = (overrideRules ?? []).filter((r) => r.enabled).length;
  const limitsSummary = [
    tTabs('step1Layout.limitsSummary', {
      min: minDaysPerApplication == null ? tTabs('step1Rules.minDaysPlaceholder') : tTabs('step1Rules.valueDays', { n: minDaysPerApplication }),
      max: maxConsecutiveSummary,
    }),
    ...(maxDaysPerLeaveYear == null ? [] : [`${t('conditionStep.applicationLimitYearLabel')}: ${tTabs('step1Rules.valueDays', { n: maxDaysPerLeaveYear })}`]),
    ...(overridesOn === 0 ? [] : [tTabs('step1Layout.overridesOn', { count: overridesOn })]),
  ].join(' · ');
  const allowedHalves = (['half_day_am', 'half_day_pm'] as const).filter((d) => durations?.includes(d));
  // c3d7050f: the half-day shift rule is about days a leave type counts by the work schedule. Read from the SAVED choice, as
  // the service does, not from the one being picked above it. A type that counts calendar days keeps a stored tick, unused.
  const halfShiftApplies = counting === 'working_days';
  const allowedDurationsSummary = [
    [
      t('duration_full_day'),
      ...(allowedHalves.length === 2 ? [tTabs('review.row.halfDay')] : allowedHalves.map((d) => t(`duration_${d}`))),
      ...(durations?.includes('hourly') ? [t('duration_hourly')] : []),
    ].join(', '),
    ...(halfShiftApplies && halfShiftFullDeduction ? [t('halfShiftSummary')] : []),
  ].join(' · ');
  const documentSummary = !requiresDocument
    ? tTabs('review.notRequired')
    : mandatoryAfterDays == null
      ? tTabs('review.required')
      : tTabs('step1Layout.documentAfter', { n: mandatoryAfterDays });
  const duplicatePolicy = DUPLICATE_POLICIES.find((p) => p === duplicateApplicationPolicy) ?? 'allow';
  const duplicatePolicyLabel = (p: (typeof DUPLICATE_POLICIES)[number]) =>
    p === 'allow' ? t('duplicatePolicyAllow') : p === 'restrict_same' ? t('duplicatePolicyRestrictSame') : t('duplicatePolicyRestrictAny');
  const timingSummary =
    code === 'EMERGENCY'
      ? tTabs('step1Layout.timingSummaryEmergency')
      : backdatingLimitDays == null && minAdvanceDays == null
        ? t('advanceNoticeSectionHelp')
        : tTabs('step1Layout.timingSummary', {
          back: backdatingLimitDays == null ? tTabs('step1Rules.valueNotSet') : tTabs('step1Rules.valueDays', { n: backdatingLimitDays }),
          advance: minAdvanceDays == null ? tTabs('step1Rules.valueNotSet') : tTabs('step1Rules.valueDays', { n: minAdvanceDays }),
        });
  const fieldsSummary = tTabs('step1Layout.fieldsSummary', {
    attachment: requiresDocument ? tTabs('step1Rules.required') : tTabs('step1Rules.optional'),
    reason: employeeRemarkRequired ? tTabs('step1Rules.required') : tTabs('step1Rules.optional'),
  });

  // The Code field is editable ONLY for custom (non-statutory) types: the five seeded statutory codes —
  // plus EMERGENCY — are the semantic keys the leave/payroll engine matches on, so renaming one would
  // silently switch those rules off. Mirrors the service guard as a local literal.
  const codeLocked =
    (STATUTORY_APPLY_SEEDED_CODES as readonly string[]).includes(code) || code === 'EMERGENCY';

  /** 9fc1a7ab / 69d66f90 — the sections this workspace tab draws, in page order. The page always names its tab; with no
   *  `view` (the component's own tests) the tab is the one that draws the section asked for, else Leave Type — one tab,
   *  one page, one Save, as on the real pages. */
  const shownView: LeaveWorkspaceView = view ?? leaveWorkspaceViewOf(openTab) ?? 'type';
  const steps: readonly LeaveWorkspaceStep[] = LEAVE_WORKSPACE_STEPS[shownView];
  /** Drawn: a section of this tab. Every section of the tab is on the page (69d66f90: no step buttons, nothing hidden). */
  const drawn = (key: TabKey) => (steps as readonly string[]).includes(key);
  const typeTabDrawn = drawn('identity') || drawn('eligibility') || drawn('approvers');
  const sectionId = (section: LeaveWorkspaceSection) => leaveWorkspaceSectionId(section, id);
  const [unsaved, setUnsaved] = useState<Record<string, number>>({});
  // 5bd47b9c — the rail's unsaved dot and "Leave without saving?" read this type's total.
  useReportLeaveTypeUnsaved(id, Object.values(unsaved).reduce((sum, n) => sum + n, 0));
  /** Bumped by a tab's "Discard changes": every section of the tab is drawn again from what is stored. */
  const [discards, setDiscards] = useState<Record<string, number>>({});
  // 2e1666ba — the Leave Cycle choice. Rev 4: the dropdown (DescribedSelect) is controlled by it, and it decides whether
  // the Event / Lifetime Quota numbers are asked for. A type with no cycle of its own (NULL, "Company default" before
  // rev 4) starts blank: the field asks HR to choose one and will not save blank.
  const storedCycle = yearCycleOverride != null && (LEAVE_CYCLE_CHOICES as readonly string[]).includes(yearCycleOverride) ? yearCycleOverride : '';
  const [cycleChoice, setCycleChoice] = useState<string>(storedCycle);
  const [applyNoticeEnabled, setApplyNoticeEnabled] = useState<boolean>(!!customMessages?.applyNotice);
  // r301 (83511d3b) — the Cancel Approved Leave switch: its three settings are greyed out until it is ticked.
  const [cancelApprovedOn, setCancelApprovedOn] = useState<boolean>(employeeCancelApproved);
  // Role first, seeded code as the fallback — the same reading core/leave.ts leaveTypeIs gives the service.
  const isEmergencyType = role ? role === 'emergency' : code === 'EMERGENCY';
  // b3a88b4c — what the Leave Policy tab draws of this type's own settings (everything, except for Replacement Leave).
  const shows = replacement?.shows ?? { tables: true, earning: true, negativeBalance: true, balanceSource: true };
  const isReplacementType = role ? role === 'replacement' : code === 'REPLACEMENT';
  // d5444f97 — the pay item cards are drawn afresh from what is stored once a save has changed it.
  const savedPayItems = [paid, ...Object.values(payItems.saved).map((item) => item?.id)].join();
  /*
   * r258 restored a Rename toggle here so that a stray keystroke could not rename a leave type. 73cbffa1
   * (owner-approved plan) retires it: the identity fields are always shown, and the toggle's safety is
   * replaced by a Save / Discard pair that stays DISABLED until something in the section changes, an
   * "Unsaved changes" marker, and the existing "Save changes?" confirmation. 3ac01b97 moved that pair into the
   * tab's one save bar (tab-save.tsx); the confirmation still guards Name, Code and Paid. See LeaveTypeIdentityForm.
   */

  /**
   * 69d66f90 Stage 1 — OPEN A SECTION. A link names a section of this tab, or a place inside one (an old `?openStep=`
   * address): every folded section around it (and the place itself, when it is a fold) is opened, then it is scrolled into
   * view. Returns whether the place is on this page.
   */
  const revealSection = useCallback(
    (section: string): boolean => {
      if (typeof document === 'undefined') return false;
      const el = document.getElementById(leaveWorkspaceSectionId(section as LeaveWorkspaceSection, id));
      if (!el) return false;
      if (el instanceof HTMLDetailsElement) el.open = true;
      for (let fold = el.parentElement?.closest('details') ?? null; fold; fold = fold.parentElement?.closest('details') ?? null) {
        fold.open = true;
      }
      if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return true;
    },
    [id],
  );
  // The section the address asked for (not remembered: arriving by a link is a one-off errand).
  useEffect(() => {
    if (openTab) revealSection(openTab);
  }, [openTab, revealSection]);
  /** A link that names a place on this page (`data-leave-section`) scrolls there instead of reloading the page; a modified
   *  click (new tab, new window) and a link to another tab keep their address. ef42c78b: heard on the document, before the
   *  link itself. */
  useEffect(() => {
    const onPlaceLinkClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.('a[data-leave-section]');
      const place = link?.getAttribute('data-leave-section');
      if (place && revealSection(place)) event.preventDefault();
    };
    document.addEventListener('click', onPlaceLinkClick, true);
    return () => document.removeEventListener('click', onPlaceLinkClick, true);
  }, [revealSection]);

  const reportUnsaved = useCallback((tab: string, changed: number) => {
    setUnsaved((prev) => ((prev[tab] ?? 0) === changed ? prev : { ...prev, [tab]: changed }));
  }, []);
  const discardTab = (tab: string) => {
    setDiscards((prev) => ({ ...prev, [tab]: (prev[tab] ?? 0) + 1 }));
    // The choices whose state lives up here rather than in a card go back to what is stored too.
    if (tab === 'policy') setCycleChoice(storedCycle);
    if (tab === 'application') {
      setCountingChoice(counting === 'working_days' ? 'working_days' : 'calendar_days');
      setMinDaysDraft(minDaysPerApplication == null ? '' : String(minDaysPerApplication));
      setApplyNoticeEnabled(!!customMessages?.applyNotice);
      setCancelApprovedOn(employeeCancelApproved);
    }
  };
  /** 9fc1a7ab — a section's name. Leave Policy and Application Rules are one section each, named as their tab is; the Leave
   *  Type sections keep their names. */
  const stepLabel = (key: LeaveWorkspaceStep) =>
    key === 'entitlement' || key === 'application' ? tTabs(`policyTab.${key}`) : tTabs(`tab.${key}`);
  /** 69d66f90 — the Save scope's tabs: one per tab drawn (each is one save panel). */
  const saveTabs = [
    ...(typeTabDrawn ? [{ key: 'identity', label: tMapItem('leaveTypes') }] : []),
    ...(drawn('entitlement') ? [{ key: 'policy', label: tMapItem('leavePolicy') }] : []),
    ...(drawn('application') ? [{ key: 'application', label: tMapItem('leaveApplicationRules') }] : []),
    ...(drawn('payroll') ? [{ key: 'payroll', label: tMapItem('leavePayrollImpact') }] : []),
  ];
  // Rebuilt each render, like the tabs' other props; the panels keep nothing that depends on its identity.
  const saveScope: TabSaveScopeValue = {
    leaveTypeId: id,
    saveTab: saveTabAction,
    tabs: saveTabs,
    unsaved,
    report: reportUnsaved,
    discard: discardTab,
    goTo: (tab) => {
      const panel = document.getElementById(`type-${id}`)?.querySelector(`[data-tab-save-panel="${tab}"]`);
      if (panel && typeof (panel as HTMLElement).scrollIntoView === 'function') (panel as HTMLElement).scrollIntoView({ block: 'start' });
    },
  };

  // Composable labels for the eligibility values (avoids a key-per-permutation matrix across 6 locales).
  const genderLabel = (g: string) =>
    g === 'male' ? t('eligibilityGenderMale') : g === 'female' ? t('eligibilityGenderFemale') : null;
  const maritalLabel = (m: string) =>
    m === 'single'
      ? t('eligibilityMaritalSingle')
      : m === 'married'
        ? t('eligibilityMaritalMarried')
        : m === 'divorced'
          ? t('eligibilityMaritalDivorced')
          : m === 'widowed'
            ? t('eligibilityMaritalWidowed')
            : m === 'separated'
              ? t('eligibilityMaritalSeparated')
              : m === 'other'
                ? t('eligibilityMaritalOther')
                : null;
  // ChipMultiSelect DROPS any defaultSelected absent from its options, so an option list that omitted a
  // stored value would let a plain Save erase a rule nobody meant to touch. Union what is stored on.
  // b3170ce6: `labelFor` names a stored value that is no longer offered (default: the value itself).
  const withStored = <O extends { value: string; label: string }>(
    options: O[],
    stored: string[],
    labelFor: (v: string) => string = (v) => v,
  ) => [
    ...options,
    ...stored.filter((v) => !options.some((o) => o.value === v)).map((v) => ({ value: v, label: labelFor(v) })),
  ];
  // b3170ce6 — an org value a rule holds that is no longer offered stays selected (so Save never drops it) and reads
  // as its catalogue name marked "(inactive)" when the catalogue still knows it; an unknown value shows as stored.
  const orgCriterionOptions = (category: string, key: OrgAssignmentCriterionKey) => {
    const inactive = orgInactiveLabels?.[category] ?? {};
    return withStored(orgAssignmentOptions[category] ?? [], asEligList(eligibility?.[key]), (v) =>
      inactive[v] ? t('eligibilityInactiveChoice', { label: inactive[v] }) : v,
    );
  };

  const dayTypeLabel = (k: string) => t(`dayTypeInclusion.${k}`);

  return (
    // a32e894e revision 4 — the leave type's name, code, Status switch, Duplicate and Delete stand above the tabs, in the one
    // header all five share (leave-type-screen-header.tsx). 5bd47b9c: on large screens that header stays and the form
    // scrolls on its own between it and the save bar (sticky at the bottom of that scroll area).
    <div
      id={`type-${id}`}
      className="space-y-3 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col lg:gap-3 lg:space-y-0"
    >
      {/* 3ac01b97 / a32e894e / 69d66f90 Stage 1 — EACH TAB IS ONE PAGE WITH ONE SAVE. Its sections are drawn one below the
          other, under their headings, inside ONE TabSavePanel whose bar saves every changed card on the tab in one
          transaction. Keyed on the tab's discards, so "Discard changes" redraws every section of the tab from what is
          stored. The section gates keep their keys (`drawn('identity')`…), which are the deep-link and storage keys. */}
      <TabSaveScope value={saveScope}>
      <div data-testid="leave-type-scroll-body" className="space-y-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-1">
        {/* ── LEAVE TYPE · what the leave is: Basic Information, Visual Appearance, Who is eligible, Who approves it ── */}
        {typeTabDrawn && (
        <TabSavePanel key={`identity-${discards.identity ?? 0}`} tab="identity">
        <div className="space-y-4">
        {/* ── TAB 1 · The leave type ─────────────────────────────────────────────────────────────── */}
        {drawn('identity') && (
          <section data-step-section="identity" id={sectionId('identity')} className="scroll-mt-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {tTabs('tab.identity')}
                <SectionMarker section="identity" />
              </CardTitle>
            </CardHeader>
            <CardContent id={`tab-identity-${id}`} className="space-y-4">
              <p className="text-xs text-muted-foreground">{tTabs('tabHint.identity')}</p>
              {/* F6 + F32 — code, name, icon and colour, always shown (73cbffa1 retired the Rename toggle; 5dce39eb
                  removed Reason and Leave Unit; a32e894e removed Description and Paid). Keyed on the stored values so a
                  successful save, which re-renders this page with new props, remounts the form clean
                  (snapshot = what is stored). */}
              <LeaveTypeIdentityForm
                key={[code, name, icon ?? '', color ?? ''].join('\u0001')}
                id={id}
                code={code}
                codeLocked={codeLocked}
                name={name}
                icon={icon}
                color={color}
                updateTypeAction={updateTypeAction}
              />
              {/* e0a606e2 (owner-approved plan, replaces 808b50ea for leave types) — "Keep this type's name from the
                  AI" is no longer on this screen. The stored mark (leave_type.ai_sensitive) is kept and still read by
                  every AI turn; a new type is stored protected, and a rename to a health or family name protects it in
                  the service (updateLeaveType). See docs/adr/2026-12-28-leave-type-ai-name-mark-no-box.md. */}

              {/* bcf3c0ce (owner-approved plan) — Employee Visibility, Employee Tab Placement and Employee Leave
                  View Configuration are gone. Eligibility alone decides who sees and applies for the type, so
                  this one line of help (not a setting) points HR to where that is set. */}
              <p data-testid="employee-access-note" className="text-xs text-muted-foreground">
                {tTabs('employeeAccessNote')}
              </p>
            </CardContent>
          </Card>
          </section>
        )}

        {/* ── TAB 2 · Who is eligible ────────────────────────────────────────────────────────────── */}
        {drawn('eligibility') && (
          <section data-step-section="eligibility" id={sectionId('eligibility')} className="scroll-mt-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {tTabs('tab.eligibility')}
                <SectionMarker section="eligibility" />
              </CardTitle>
            </CardHeader>
            <CardContent id={`tab-eligibility-${id}`} className="space-y-4">
              <p className="text-xs text-muted-foreground">{tTabs('tabHint.eligibility')}</p>
              {/* b3a88b4c (owner decision D4) — these conditions rest while the type follows Replacement Credit. */}
              {replacement?.follows ? (
                <p role="note" data-testid="eligibility-not-used" className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-foreground">
                  {tFollow('conditionsNotUsed')}{' '}
                  <Link href={replacement.configurationHref} className="text-primary underline underline-offset-4">
                    {tFollow('openConfiguration')}
                  </Link>
                </p>
              ) : null}
              {/* F13 — the gate: gender, marital status, minimum service, probation and the eight
                  organisation-assignment axes. ONE form, ONE `eligibility=1` marker. Saving stays an
                  explicit Save: a mis-click quietly changing who may take leave is not worth one click. */}
              <div className="space-y-1.5">
                <span className="text-sm font-medium text-foreground">{t('eligibilityTitle')}</span>
                <TabCardForm kind="type" action={updateTypeAction} className="space-y-3 rounded-lg bg-background p-3">
                  <input type="hidden" name="id" value={id} />
                  {/* preserve the name — this form does not edit it */}
                  <input type="hidden" name="name" value={name} />
                  {/* marker: tells the action to touch the eligibility column (tri-state guard) */}
                  <input type="hidden" name="eligibility" value="1" />
                  <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {/* No <Field> wrapper on the chip pickers: ChipMultiSelect owns its caption, so no
                        <label> element exists to re-activate the trigger after an outside click. */}
                    <ChipMultiSelect
                      name="maritalStatus"
                      label={t('eligibilityMaritalLabel')}
                      options={withStored(
                        ELIGIBILITY_MARITAL_OPTIONS.map((m) => ({ value: m, label: maritalLabel(m) ?? m })),
                        asEligList(eligibility?.maritalStatus),
                      )}
                      defaultSelected={asEligList(eligibility?.maritalStatus)}
                      addPlaceholder={t('eligibilityChipAddPlaceholder')}
                      removeLabelFor={(label) => t('chipRemoveAria', { name: label })}
                    />
                    <ChipMultiSelect
                      name="gender"
                      label={t('eligibilityGenderLabel')}
                      options={withStored(
                        ELIGIBILITY_GENDER_OPTIONS.map((g) => ({ value: g, label: genderLabel(g) ?? g })),
                        asEligList(eligibility?.gender),
                      )}
                      defaultSelected={asEligList(eligibility?.gender)}
                      addPlaceholder={t('eligibilityChipAddPlaceholder')}
                      removeLabelFor={(label) => t('chipRemoveAria', { name: label })}
                    />
                    <Field label={t('eligibilityMinServiceLabel')}>
                      <div className="flex items-center gap-1.5">
                        <input
                          name="minServiceMonths"
                          type="number"
                          min="0"
                          step="1"
                          defaultValue={eligibility?.minServiceMonths ?? ''}
                          placeholder={t('eligibilityProbationNone')}
                          className={cn(inputCls, 'min-w-0 flex-1')}
                        />
                        {/* cn(), not a template string: `inputCls` ends in w-full and Tailwind resolves
                            same-property conflicts by stylesheet order, so a concatenated w-28 loses. */}
                        <select
                          name="minServiceUnit"
                          defaultValue={eligibility?.minServiceUnit ?? 'months'}
                          aria-label={t('eligibilityMinServiceUnitLabel')}
                          className={cn(inputCls, 'w-28 shrink-0')}
                        >
                          <option value="months">{t('expiryUnitMonths')}</option>
                          <option value="days">{t('expiryUnitDays')}</option>
                        </select>
                      </div>
                    </Field>
                    <Field label={t('eligibilityProbationLabel')}>
                      <select
                        name="probation"
                        defaultValue={probationEligibility ?? ''}
                        aria-label={t('eligibilityProbationLabel')}
                        className={inputCls}
                      >
                        <option value="">{t('eligibilityProbationNone')}</option>
                        <option value="confirmed_only">{t('eligibilityProbationConfirmedOnly')}</option>
                        <option value="probation_only">{t('eligibilityProbationProbationOnly')}</option>
                      </select>
                    </Field>
                    {/* One picker per org field, driven by the single ORG_ASSIGNMENT_CRITERIA descriptor.
                        Options are the ACTIVE catalogue values unioned with anything already stored. */}
                    {ORG_ASSIGNMENT_CRITERIA.map((c) => (
                      <ChipMultiSelect
                        key={c.key}
                        name={c.key}
                        label={tOrg(c.labelKey)}
                        options={orgCriterionOptions(c.category, c.key)}
                        defaultSelected={asEligList(eligibility?.[c.key])}
                        addPlaceholder={t('eligibilityChipAddPlaceholder')}
                        searchPlaceholder={t('eligibilitySearchPlaceholder')}
                        noResultsLabel={t('eligibilityNoResults')}
                        removeLabelFor={(label) => t('chipRemoveAria', { name: label })}
                      />
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">{t('eligibilityMultiHint')}</p>
                </TabCardForm>
                <p className="text-xs text-muted-foreground">{t('eligibilityHelp')}</p>
                <p className="text-xs text-muted-foreground">{t('eligibilityUndisclosedNote')}</p>
              </div>
            </CardContent>
          </Card>
          </section>
        )}

        {/* ── TAB 5 · Who approves it ────────────────────────────────────────────────────────────── */}
        {drawn('approvers') && (
          <section data-step-section="approvers" id={sectionId('approvers')} className="scroll-mt-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {tTabs('tab.approvers')}
                <SectionMarker section="approvers" />
              </CardTitle>
            </CardHeader>
            <CardContent id={`tab-approvers-${id}`} className="space-y-4">
              <p className="text-xs text-muted-foreground">{tTabs('tabHint.approvers')}</p>
              {/* a6fe37fc ROUND 4 — THE READ-OUT ROUND 2 DEFERRED, and the reason this tab can answer
                  its own title. Server-composed above (app/admin/leave-config/approval-readout.tsx):
                  which chain reaches this leave type, where it came from, its ordered steps, and
                  how many other rules can route a particular employee elsewhere.
                  READ-ONLY — every control that CHANGES a chain is on Approval chains, which it links
                  to. It sits FIRST because it is the question the tab is named after; the per-date
                  switch below is a property of the leave type, not of the chain. */}
              {approvalReadoutSection}
              {/* F7 — per-date (partial) approval. IT ARRIVES HERE FROM *General setting*, where it sat
                  four steps from anything else about approval, and it is genuinely a property of the
                  leave type. Same form, same `partialApproval=1` marker, same column. The old screen
                  KEEPS ITS COPY this round; Round 5 is where it stops being editable in two places. */}
              <div className="space-y-1.5">
                <span className="text-sm font-medium text-foreground">{t('partialApprovalSectionTitle')}</span>
                <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg bg-background p-3">
                  <input type="hidden" name="id" value={id} />
                  {/* preserve the name — this form does not edit it */}
                  <input type="hidden" name="name" value={name} />
                  {/* marker: tells the action to touch the per_date_approval column (tri-state guard) */}
                  <input type="hidden" name="partialApproval" value="1" />
                  <label className="flex items-center gap-2 text-xs text-foreground">
                    <input
                      type="checkbox"
                      name="perDateApproval"
                      defaultChecked={perDateApproval}
                      className="size-3.5 rounded border-border"
                    />
                    {t('perDateApprovalLabel')}
                  </label>
                  {/* The type is structurally ineligible (REPLACEMENT or calendar-counted), so the flag
                      has no effect even when set. Said out loud rather than silently ignored. */}
                  {(code === 'REPLACEMENT' || counting !== 'working_days') && (
                    <p className="text-xs text-amber-600 dark:text-amber-400">
                      {code === 'REPLACEMENT'
                        ? t('perDateApprovalNoteReplacement')
                        : t('perDateApprovalNoteCounting')}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">{t('perDateApprovalMultiStepNote')}</p>
                </TabCardForm>
                <p className="text-xs text-muted-foreground">{t('perDateApprovalHelp')}</p>
              </div>
            </CardContent>
          </Card>
          </section>
        )}
        </div>
        <TabSaveBar />
        </TabSavePanel>
        )}

        {/* ── LEAVE POLICY · how it works: Leave Cycle, earning and rounding, and the balance rules. One card, one Save
            (69d66f90 Stage 1). 4a310717: how much leave employees receive (the tables, the default table, carry forward) is
            set on the Entitlement Table step alone. 565e61c4: the application rules are the next tab. ────────────────── */}
        {drawn('entitlement') && (
        <TabSavePanel key={`policy-${discards.policy ?? 0}`} tab="policy">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {stepLabel('entitlement')}
              <SectionMarker section="entitlement" />
            </CardTitle>
          </CardHeader>
          <CardContent>
          <section data-step-section="entitlement" id={sectionId('entitlement')} className="scroll-mt-2">
            <div id={`tab-entitlement-${id}`} className="space-y-4">
              <p className="text-sm text-muted-foreground">{shows.tables ? tTabs('policyTabHint.entitlement') : tFollow('policyHint')}</p>
              {replacement && checkFollowAction ? (
                // Keyed on the stored box, so a save draws the card again from what is stored.
                <FollowReplacementCreditCard
                  key={replacement.follows ? 'following' : 'own-rules'}
                  id={id}
                  name={name}
                  data={replacement}
                  action={updateTypeAction}
                  check={checkFollowAction}
                />
              ) : null}
              {/* Two columns on a wide screen: the cycle and the balance source beside the earning method with its rounding
                  (one form, one save), then the negative balance beside unpaid leave. In one column they stand in the order
                  they are decided: cycle, earning, rounding, balance source, negative balance, unpaid leave. */}
              <div className="grid items-start gap-4 lg:grid-cols-2 lg:grid-rows-[auto_1fr]">
              {/* F8 — the leave year cycle. Its own form and its own `yearCycle=1` marker: the cycle is
                  decided BEFORE the rules that operate inside it. 69d66f90 Stage 1: edited here, first on Leave Policy
                  (it moved from the Leave Type tab's Basic Information; same form, marker and writer). */}
              <PolicyBox testId="step1-leave-cycle" id={sectionId('cycle')} title={tTabs('step1Layout.cycleTitle')} hint={t('subStep.yearTypeHelp')} more={[t('subStep.yearTypeMore')]}>
                <TabCardForm kind="type" action={updateTypeAction} className="space-y-3 rounded-lg">
                  <input type="hidden" name="id" value={id} />
                  {/* preserve the name — this form does not edit it */}
                  <input type="hidden" name="name" value={name} />
                  {/* marker: tells the action to touch the year_cycle_override column (tri-state guard) */}
                  <input type="hidden" name="yearCycle" value="1" />
                  {/* 2e1666ba rev 4 — four cycles, each described inside the list; no "Company default". A type still on
                      NULL shows the required "Choose a leave cycle" and cannot be saved blank. Event / Lifetime Quota
                      is greyed out, with no reason, for the statutory types (eventCycleRefused, decided on the server). */}
                  <DescribedSelect
                    label={t('subStep.yearTypeLabel')}
                    name="yearCycleValue"
                    value={cycleChoice}
                    onValueChange={setCycleChoice}
                    placeholder={t('subStep.yearTypeChoose')}
                    required
                    showChosenDescription={false}
                    testId="leave-cycle-field"
                    options={[
                      { value: 'c2c', label: t('subStep.yearTypeC2c'), description: t('subStep.yearTypeC2cHelp') },
                      { value: 'a2a', label: t('subStep.yearTypeA2a'), description: t('subStep.yearTypeA2aHelp') },
                      { value: 'a2c', label: t('subStep.yearTypeA2c'), description: t('subStep.yearTypeA2cHelp') },
                      {
                        value: 'event',
                        label: t('subStep.yearTypeEvent'),
                        description: t('subStep.yearTypeEventOptionHelp'),
                        // b3a88b4c — a type that follows Replacement Credit is not given per event (the service refuses it).
                        disabled: (eventCycleRefused || replacement?.follows === true) && cycleChoice !== 'event',
                      },
                    ]}
                  />
                  {cycleChoice === 'event' ? (
                    <div data-testid="event-quota-fields" className="grid gap-2 sm:grid-cols-3">
                      <Field label={t('subStep.eventDaysPerEvent')}>
                        <input
                          type="number"
                          name="eventDaysPerEvent"
                          min="0.5"
                          max="366"
                          step="0.5"
                          required
                          defaultValue={eventDaysPerEvent ?? ''}
                          aria-label={t('subStep.eventDaysPerEvent')}
                          className={cn(inputCls, 'w-28')}
                        />
                      </Field>
                      <Field label={t('subStep.eventMaxEvents')}>
                        <input
                          type="number"
                          name="eventMaxEvents"
                          min="1"
                          max="999"
                          step="1"
                          defaultValue={eventMaxEvents ?? ''}
                          placeholder={t('subStep.eventNoLimit')}
                          aria-label={t('subStep.eventMaxEvents')}
                          className={cn(inputCls, 'w-28')}
                        />
                      </Field>
                      <Field label={t('subStep.eventMaxTotalDays')}>
                        <input
                          type="number"
                          name="eventMaxTotalDays"
                          min="0.5"
                          max="9999"
                          step="0.5"
                          defaultValue={eventMaxTotalDays ?? ''}
                          placeholder={t('subStep.eventNoLimit')}
                          aria-label={t('subStep.eventMaxTotalDays')}
                          className={cn(inputCls, 'w-28')}
                        />
                      </Field>
                      <p className="text-xs text-muted-foreground sm:col-span-3">{t('subStep.eventQuotaHelp')}</p>
                    </div>
                  ) : null}
                </TabCardForm>
              </PolicyBox>

              {/* F9 — how days are earned, and how the figure is tidied. */}
              {shows.earning && (
              <div id={sectionId('earning')} data-testid="policy-earning" className="min-w-0 scroll-mt-2 lg:col-start-2 lg:row-span-2 lg:row-start-1">
                <EarningMethodForm
                  t={t}
                  rules={rules}
                  action={setTypeRulesAction}
                  leaveTypeId={id}
                  sweep={sweep}
                />
              </div>
              )}

              {/* F20 F21 F22 — the BALANCE rules. They were on the old Condition step's application-rule
                  grid; they are not application rules, they are what an application is measured against. */}
              {shows.balanceSource && (
              <PolicyBox testId="policy-balance-source" title={t('balanceSourceSectionTitle')} hint={t('balanceSourceHelp')} more={[t('balanceSourceMore')]}>
                <BalanceSourceForm
                  t={t}
                  id={id}
                  name={name}
                  balanceSourceTypeId={balanceSourceTypeId}
                  options={balanceSourceOptions}
                  action={updateTypeAction}
                />
              </PolicyBox>
              )}
              </div>
              <div id={sectionId('balance')} data-testid="policy-balance" className="grid scroll-mt-2 items-start gap-4 lg:grid-cols-2">
                {shows.negativeBalance && (
                <PolicyBox testId="policy-negative-balance" title={t('negativeBalanceSectionTitle')} more={[t('negativeBalanceMore'), t('maxNegativeBalanceMore')]}>
                  <NegativeBalanceForm
                    t={t}
                    id={id}
                    name={name}
                    allowNegativeBalance={allowNegativeBalance}
                    maxNegativeBalance={maxNegativeBalance}
                    action={updateTypeAction}
                  />
                </PolicyBox>
                )}
                <PolicyBox testId="policy-unpaid-leave" title={t('allowUplSectionTitle')} hint={t('allowUplHelp')} more={[t('allowUplMore')]}>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg">
                    <input type="hidden" name="id" value={id} />
                    {/* preserve the name — this form does not edit it */}
                    <input type="hidden" name="name" value={name} />
                    {/* marker: tells the action to touch the allow_unpaid_leave column (tri-state guard) */}
                    <input type="hidden" name="allowUpl" value="1" />
                    <Field label={t('allowUplLabel')}>
                      <select name="allowUnpaidLeaveValue" defaultValue={allowUnpaidLeave ? 'yes' : 'no'} className={cn(inputCls, 'max-w-md')}>
                        <option value="no">{tTabs('review.no')}</option>
                        <option value="yes">{tTabs('review.yes')}</option>
                      </select>
                    </Field>
                  </TabCardForm>
                </PolicyBox>
              </div>
              {/* F12 — Run Earned Accrual USED TO MOUNT HERE (R64). 10b59703 moved it off the leave
                    type, because it processes entitlement rather than defining it, and r281 gave it a menu
                    row of its own; what sits last here is the pointer to it, where the button was. */}
              {shows.earning && <div>{accrualPointer}</div>}
            </div>
          </section>
          </CardContent>
          <TabSaveBar />
        </Card>
        </TabSavePanel>
        )}

        {/* ── APPLICATION RULES · what an application must meet (565e61c4). One card, one Save. It stood below the policy rules
            on Leave Policy (69d66f90); each rule keeps its own form, marker and service path. A page opened before the update
            still sends these cards under the tab name `policy`, which core/leave-type-tab-save.ts accepts. ──────────── */}
        {drawn('application') && (
        <TabSavePanel key={`application-${discards.application ?? 0}`} tab="application">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {stepLabel('application')}
              <SectionMarker section="application" />
            </CardTitle>
          </CardHeader>
          <CardContent>
          <section data-step-section="application" id={sectionId('application')} className="scroll-mt-2">
            {/* 4a310717: every rule is a folded section that says what is saved, in the order an application meets them. A fold
                opens by itself when a card inside changes or reports a problem, and when a link names it. Two stand beside each
                other on a wide screen, and opening one moves only the rows below it. Each holds everything about its rule. */}
            <div id={`tab-application-${id}`} className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2 lg:gap-x-4">
              <Step1Fold testId="step1-application-timing" title={tTabs('step1Rules.timingTitle')} summary={timingSummary}>
                {code === 'EMERGENCY' && (
                  <p className="text-xs text-muted-foreground">{tTabs('step1Rules.timingEmergency')}</p>
                )}
                <div className="space-y-3">
              {/* F17 — advance notice and its unit. `minAdvance=1`. Hidden for Emergency Leave for the same reason as
                  backdating. a32e894e Stage 1: its custom message box is gone too (see backdating below). */}
              {code !== 'EMERGENCY' && (
                <PolicyBox title={t('advanceNoticeSectionTitle')} hint={t('advanceNoticeSectionHelp')} more={[t('advanceNoticeSectionMore'), t('minAdvanceDayTypeHelp')]}>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg">
                    <input type="hidden" name="id" value={id} />
                    {/* preserve the name — this form does not edit it */}
                    <input type="hidden" name="name" value={name} />
                    {/* marker: tells the action to touch min_advance_days (tri-state guard) */}
                    <input type="hidden" name="minAdvance" value="1" />
                    <Field label={t('minAdvanceDaysLabel')}>
                      <input
                        name="minAdvanceDays"
                        type="number"
                        min="0"
                        step="1"
                        defaultValue={minAdvanceDays ?? ''}
                        className={`${inputCls} w-full`}
                      />
                    </Field>
                    {/* REUSES the two option labels Maximum Consecutive Leave already offers, so the
                        same choice never reads as two different ones on one screen. */}
                    <Field label={t('minAdvanceDayTypeLabel')}>
                      <select
                        name="minAdvanceDayType"
                        defaultValue={minAdvanceDayType ?? 'calendar_days'}
                        className={`${inputCls} w-full`}
                      >
                        <option value="calendar_days">{t('conditionStep.maxConsecutiveUnitCalendar')}</option>
                        <option value="working_days">{t('conditionStep.maxConsecutiveUnitWorking')}</option>
                      </select>
                    </Field>
                  </TabCardForm>
                </PolicyBox>
              )}
              {/* F16 — backdating. `backdating=1`. Hidden for Emergency Leave: EL is inherently retroactive and is
                  never guarded, so the field would be a value HR could set and the engine would ignore.
                  a32e894e Stage 1 (owner-approved plan) — the custom message box is GONE. The employee sees the
                  standard message, which names the rule and the limit (core/leave.ts no longer passes the stored
                  text); the action forwards the message key only when a form carries the field, so this card's save
                  keeps any saved text in the database. */}
              {code !== 'EMERGENCY' && (
                <PolicyBox title={t('backdatingSectionTitle')} hint={t('backdatingSectionHelp')} more={[t('backdatingSectionMore')]}>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg">
                    <input type="hidden" name="id" value={id} />
                    {/* preserve the name — this form does not edit it */}
                    <input type="hidden" name="name" value={name} />
                    {/* marker: tells the action to touch backdating_limit_days (tri-state guard) */}
                    <input type="hidden" name="backdating" value="1" />
                    <Field label={t('backdatingLimitDaysLabel')}>
                      <input
                        name="backdatingLimitDays"
                        type="number"
                        min="0"
                        step="1"
                        defaultValue={backdatingLimitDays ?? ''}
                        className={`${inputCls} w-full`}
                      />
                    </Field>
                  </TabCardForm>
                </PolicyBox>
              )}
                </div>
              </Step1Fold>

              <Step1Fold testId="step1-duration-calculation" title={tTabs('step1Rules.durationTitle')} summary={durationSummary}>
                <HintWithNote about={tTabs('step1Rules.durationTitle')} hint={tTabs('step1Rules.durationHelp')} more={[tTabs('step1Rules.durationMore')]} />
                {hasApplications ? (
                  <div data-testid="counting-locked" className="rounded-lg border border-border bg-background px-4 py-2">
                    <TitleWithNote
                      title={counting === 'working_days' ? tTabs('step1Rules.durationWorking') : tTabs('step1Rules.durationCalendar')}
                      more={[tTabs('step1Rules.durationLockedMore')]}
                    />
                    <p className="text-xs text-muted-foreground">{tTabs('step1Rules.durationLocked')}</p>
                  </div>
                ) : (
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-1.5 rounded-lg border border-border bg-background p-3">
                    <input type="hidden" name="id" value={id} />
                    {/* preserve the name — this form does not edit it */}
                    <input type="hidden" name="name" value={name} />
                    {/* marker: tells the action to touch counting (tri-state guard) */}
                    <input type="hidden" name="counting" value="1" />
                    {(['calendar_days', 'working_days'] as const).map((opt) => (
                      <label key={opt} className="flex items-center gap-2 text-xs text-foreground">
                        <input
                          type="radio"
                          name="countingValue"
                          value={opt}
                          defaultChecked={(counting === 'working_days' ? 'working_days' : 'calendar_days') === opt}
                          onChange={() => setCountingChoice(opt)}
                          className="size-3.5 border-border"
                        />
                        {opt === 'working_days' ? tTabs('step1Rules.durationWorking') : tTabs('step1Rules.durationCalendar')}
                      </label>
                    ))}
                  </TabCardForm>
                )}
                {/* While every calendar day counts the ticks are greyed out in their place. `inert`, never `disabled`: a
                    disabled tick posts nothing, and the action would read that as cleared. */}
                <div data-testid="inclusion-ticks" inert={countingChoice !== 'working_days'} className={cn('space-y-2', countingChoice !== 'working_days' && 'opacity-50')}>
              {/* F24 — which day types are counted when a leave's duration is calculated.
                  `dayTypeInclusion=1`. Always editable here: the old screen put a summary behind an
                  Edit button, which is the extra click #165baee5 removed from the criteria form. */}
              <PolicyBox title={t('dayTypeInclusion.sectionTitle')} hint={tTabs('step1Rules.durationAlsoCount')} more={[tTabs('step1Rules.durationRestOffNote')]}>
                <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg">
                  <input type="hidden" name="id" value={id} />
                  {/* preserve the name — this form does not edit it */}
                  <input type="hidden" name="name" value={name} />
                  {/* marker: tells the action to touch day_type_inclusion (tri-state guard) */}
                  <input type="hidden" name="dayTypeInclusion" value="1" />
                  <div className="flex flex-col gap-1.5">
                    {DAY_TYPE_INCLUSION_OPTIONS.map((k) => (
                      <label key={k} className="flex items-center gap-2 text-xs text-foreground">
                        <input
                          type="checkbox"
                          name={`dayType_${k}`}
                          defaultChecked={dayTypeInclusion?.[k] === true}
                          className="size-3.5 rounded border-border"
                        />
                        {dayTypeLabel(k)}
                      </label>
                    ))}
                  </div>
                </TabCardForm>
              </PolicyBox>
                </div>
                {includedDayTypes.length > 0 && (
                  <p
                    role={countingChoice === 'working_days' ? undefined : 'note'}
                    aria-hidden={countingChoice === 'working_days' ? true : undefined}
                    data-testid={countingChoice === 'working_days' ? undefined : 'inclusion-not-applied'}
                    className={cn(
                      'rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-foreground',
                      countingChoice === 'working_days' && 'invisible',
                    )}
                  >
                    {tTabs('step1Rules.durationTicksNotApplied')}
                  </p>
                )}
                {isStatutoryDayCountLeaveType({ role, code }) && (
                  <p data-testid="duration-statutory-note" className="text-xs text-muted-foreground">{t('dayTypeInclusion.statutoryNote')}</p>
                )}
              </Step1Fold>

              <Step1Fold testId="step1-application-fields" title={tTabs('step1Rules.fieldsTitle')} summary={fieldsSummary}>
                <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg border border-border bg-background p-3">
                  <input type="hidden" name="id" value={id} />
                  {/* preserve the name — this form does not edit it */}
                  <input type="hidden" name="name" value={name} />
                  {/* marker: tells the action to touch requires_document and employee_remark_required (tri-state) */}
                  <input type="hidden" name="applicationFields" value="1" />
                  {(
                    [
                      { field: 'requiresDocumentValue', label: tTabs('step1Rules.attachmentLabel'), on: requiresDocument },
                      { field: 'employeeRemarkRequiredValue', label: tTabs('step1Rules.reasonLabel'), on: employeeRemarkRequired },
                    ] as const
                  ).map((row) => (
                    <fieldset key={row.field} className="space-y-1">
                      <legend className="text-xs font-medium text-foreground">{row.label}</legend>
                      <div className="flex gap-4">
                        {(['required', 'optional'] as const).map((opt) => (
                          <label key={opt} className="flex items-center gap-1.5 text-xs text-foreground">
                            <input
                              type="radio"
                              name={row.field}
                              value={opt}
                              defaultChecked={(row.on ? 'required' : 'optional') === opt}
                              className="size-3.5 border-border"
                            />
                            {tTabs(`step1Rules.${opt}`)}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  ))}
                </TabCardForm>
                <p className="text-xs text-muted-foreground">{tTabs('step1Rules.fieldsHelp', { place: t('documentSectionTitle') })}</p>
                {/* F29 — the message an employee sees on the apply form. `applyNotice=1`. */}
                <PolicyBox title={t('applyNoticeSectionTitle')} hint={t('applyNoticeHelp')}>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg">
                    <input type="hidden" name="id" value={id} />
                    {/* preserve the name — this form does not edit it */}
                    <input type="hidden" name="name" value={name} />
                    {/* marker: tells the action to touch the applyNotice custom-message key (tri-state) */}
                    <input type="hidden" name="applyNotice" value="1" />
                    <label className="flex items-center gap-2 text-xs text-foreground">
                      <input
                        type="checkbox"
                        name="enableApplyNotice"
                        checked={applyNoticeEnabled}
                        onChange={(e) => setApplyNoticeEnabled(e.target.checked)}
                        className="size-3.5 rounded border-border"
                      />
                      {t('applyNoticeEnableLabel')}
                    </label>
                    {/* Greyed out while the message is off: a disabled box posts nothing, as when it was not drawn. */}
                    <textarea
                      name="customMessageApplyNotice"
                      maxLength={500}
                      rows={3}
                      defaultValue={customMessages?.applyNotice ?? ''}
                      placeholder={t('applyNoticePlaceholder')}
                      aria-label={t('applyNoticeSectionTitle')}
                      disabled={!applyNoticeEnabled}
                      className={cn(inputCls, 'disabled:cursor-not-allowed disabled:opacity-50')}
                    />
                  </TabCardForm>
                </PolicyBox>
              </Step1Fold>

              {/* F14 — allowed durations (full day is always available). `durations=1`. */}
              <Step1Fold testId="step1-allowed-durations" title={t('allowedDurationsLabel')} summary={allowedDurationsSummary}>
                <p className="text-xs text-muted-foreground">{t('allowedDurationsHelp')}</p>
                <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg">
                  <input type="hidden" name="id" value={id} />
                  {/* preserve the name — this form does not edit it */}
                  <input type="hidden" name="name" value={name} />
                  {/* marker: tells the action to touch the durations column (tri-state guard) */}
                  <input type="hidden" name="durations" value="1" />
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input type="checkbox" checked disabled className="size-3.5 rounded border-border" />
                    {t('duration_full_day')}
                  </label>
                  {DURATION_OPTIONS.map((d) => (
                    <label key={d} className="flex items-center gap-2 text-xs text-foreground">
                      <input
                        type="checkbox"
                        name="duration"
                        value={d}
                        defaultChecked={durations?.includes(d) ?? false}
                        className="size-3.5 rounded border-border"
                      />
                      {t(`duration_${d}`)}
                    </label>
                  ))}
                  {/* c3d7050f: what a full day on a half-day shift deducts. `halfShift=1`, its own marker inside this card's form:
                      greyed out, neither the marker nor the box is sent, so saving the card keeps what is stored. */}
                  <div data-testid="half-shift-deduction" className="space-y-2 border-t border-border pt-3">
                    {halfShiftApplies && <input type="hidden" name="halfShift" value="1" />}
                    <label className={cn('flex items-center gap-2 text-xs font-semibold', halfShiftApplies ? 'text-foreground' : 'text-muted-foreground')}>
                      <input
                        type="checkbox"
                        name="halfShiftFullDeduction"
                        defaultChecked={halfShiftFullDeduction}
                        disabled={!halfShiftApplies}
                        aria-describedby={`half-shift-help-${id}`}
                        className="size-3.5 shrink-0 rounded border-border"
                      />
                      {t('halfShiftLabel')}
                    </label>
                    <p id={`half-shift-help-${id}`} className="text-xs text-muted-foreground">
                      {t(halfShiftApplies ? 'halfShiftHelp' : 'halfShiftNotNeeded')}
                    </p>
                  </div>
                </TabCardForm>
                {/* a708233b: the company setting stands outside the card's form: it saves by itself, for every leave type. */}
                {halfDayCompanies && saveHalfDayCompaniesAction && (
                  <HalfDayCompanies companies={halfDayCompanies} saveAction={saveHalfDayCompaniesAction} />
                )}
              </Step1Fold>

              {/* F15 — supporting document. `document=1`. */}
              <Step1Fold testId="step1-supporting-document" title={t('documentSectionTitle')} summary={documentSummary}>
                <p className="text-xs text-muted-foreground">{t('documentSectionHelp')}</p>
                <TabCardForm kind="type" action={updateTypeAction} className="space-y-3 rounded-lg">
                  <input type="hidden" name="id" value={id} />
                  {/* preserve the name — this form does not edit it */}
                  <input type="hidden" name="name" value={name} />
                  {/* marker: tells the action to touch the document columns (tri-state guard) */}
                  <input type="hidden" name="document" value="1" />
                  {/* 0a9934e0 stage 1 — Required / Optional for the attachment and the reason are set in Application Fields (69d66f90:
                      the read-only copies that stood here are gone). These details apply when the attachment is Required there. */}
                  <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-1">
                    <Field label={t('mandatoryAfterDaysLabel')}>
                      <input
                        name="mandatoryAfterDays"
                        type="number"
                        min="0"
                        step="1"
                        defaultValue={mandatoryAfterDays ?? ''}
                        className={`${inputCls} w-full`}
                      />
                    </Field>
                    <Field label={t('maxFileSizeLabel')}>
                      <input
                        name="maxFileSizeMb"
                        type="number"
                        min="1"
                        max="10"
                        step="1"
                        defaultValue={Math.round(maxDocBytes / (1024 * 1024))}
                        className={`${inputCls} w-full`}
                      />
                    </Field>
                  </div>
                  <div className="space-y-1">
                    <span className="text-xs text-muted-foreground">{t('allowedFileTypesLabel')}</span>
                    <div className="flex flex-wrap gap-3">
                      {DOC_MIME_OPTIONS.map((o) => (
                        <label key={o.mime} className="flex items-center gap-1.5 text-xs text-foreground">
                          <input
                            type="checkbox"
                            name="allowedMimeType"
                            value={o.mime}
                            defaultChecked={allowedMimeTypes?.includes(o.mime) ?? false}
                            className="size-3.5 rounded border-border"
                          />
                          {t(o.label)}
                        </label>
                      ))}
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-foreground">
                    <input
                      type="checkbox"
                      name="hrRemarkRequired"
                      defaultChecked={hrRemarkRequired}
                      className="size-3.5 rounded border-border"
                    />
                    {t('hrRemarkRequiredLabel')}
                  </label>
                </TabCardForm>
              </Step1Fold>

              <Step1Fold testId="step1-application-limits" id={sectionId('applicationLimits')} title={tTabs('step1Rules.limitsTitle')} summary={limitsSummary}>
                <p className="text-xs text-muted-foreground">{tTabs('step1Rules.limitsHint')}</p>
                <div className="space-y-3">
                {code !== 'EMERGENCY' ? (
                  <PolicyBox title={tTabs('step1Rules.minDaysLabel')} hint={tTabs('step1Rules.minDaysHelp')} more={[tTabs('step1Rules.minDaysMore'), tTabs('step1Rules.minDaysMessageHelp')]}>
                    <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg">
                      <input type="hidden" name="id" value={id} />
                      {/* preserve the name — this form does not edit it */}
                      <input type="hidden" name="name" value={name} />
                      {/* marker: tells the action to touch min_days_per_application (tri-state guard) */}
                      <input type="hidden" name="minDays" value="1" />
                      <Field label={tTabs('step1Rules.minDaysLabel')}>
                        <input
                          name="minDaysPerApplication"
                          type="number"
                          min="0.5"
                          step="0.5"
                          defaultValue={minDaysPerApplication ?? ''}
                          placeholder={tTabs('step1Rules.minDaysPlaceholder')}
                          onChange={(e) => setMinDaysDraft(e.currentTarget.value)}
                          className={`${inputCls} w-full`}
                        />
                      </Field>
                      {/* Its place is kept for a type that allows half days, so nothing moves while the figure is typed. */}
                      {halfDaysAllowed && (
                        <p
                          role={halfDayRefused ? 'status' : undefined}
                          aria-hidden={halfDayRefused ? undefined : true}
                          data-testid={halfDayRefused ? 'min-days-half-day-warning' : undefined}
                          className={cn('rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-foreground', !halfDayRefused && 'invisible')}
                        >
                          {tTabs('step1Rules.halfDayWarning', { min: halfDayRefused ? (minDaysDraftNumber ?? 0) : 1 })}
                        </p>
                      )}
                      <Field label={t('customMessageLabel')}>
                        <textarea
                          name="customMessageMinDays"
                          maxLength={500}
                          rows={2}
                          defaultValue={customMessages?.minDaysPerApplication ?? ''}
                          placeholder={t('customMessagePlaceholder')}
                          className={inputCls}
                        />
                      </Field>
                    </TabCardForm>
                  </PolicyBox>
                ) : (
                  <p className="text-xs text-muted-foreground">{tTabs('step1Rules.minDaysEmergency')}</p>
                )}
              {/* F19 — how much in ONE GO, and the unit it is read in. `maxConsecutive=1`. */}
              <PolicyBox title={t('conditionStep.maxConsecutiveTitle')} more={[t('conditionStep.maxConsecutiveHelp')]}>
                <MaxConsecutiveForm
                  t={t}
                  id={id}
                  name={name}
                  maxConsecutiveDays={maxConsecutiveDays}
                  maxConsecutiveUnit={maxConsecutiveUnit}
                  action={updateTypeAction}
                />
              </PolicyBox>
                {/* F18 — how much of this type in a YEAR. `applicationLimits=1`. */}
                <PolicyBox title={t('conditionStep.applicationLimitYearLabel')} more={[t('conditionStep.applicationLimitHelp'), t('conditionStep.applicationLimitPeriodHelp')]}>
                  <ApplicationLimitsForm
                    t={t}
                    id={id}
                    name={name}
                    maxDaysPerLeaveYear={maxDaysPerLeaveYear}
                    maxDaysPeriod={maxDaysPeriod}
                    action={updateTypeAction}
                  />
                </PolicyBox>

                {/* F25 — what happens when one of the rules above is not met. `overrideRules=1`, and the
                    whole set is REPLACED on save (a partial write is how a rule HR believes they turned
                    off stays on). The two triggers are the closed set core/leave.ts already detects. */}
                <PolicyBox title={t('overrideSectionTitle')} hint={t('overrideSectionHelp')} more={[t('overrideSectionMore')]}>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg">
                    <input type="hidden" name="id" value={id} />
                    {/* preserve the name — this form does not edit it */}
                    <input type="hidden" name="name" value={name} />
                    {/* marker: tells the action to touch the override_rules column (tri-state guard) */}
                    <input type="hidden" name="overrideRules" value="1" />
                    {(
                      [
                        { trigger: 'advance_notice_not_met', actions: ['convert_to_emergency', 'block'] },
                        { trigger: 'insufficient_balance', actions: ['split_unpaid', 'block'] },
                      ] as const
                    ).map((row) => {
                      const stored = (overrideRules ?? []).find((r) => r.trigger === row.trigger);
                      const actions: readonly string[] = row.actions;
                      const currentAction = actions.includes(stored?.action ?? '') ? (stored!.action as string) : '';
                      return (
                        <div
                          key={row.trigger}
                          className="space-y-1.5 border-t border-border pt-2 first:border-t-0 first:pt-0"
                        >
                          <Field label={t(`overrideTrigger.${row.trigger}`)}>
                            <select
                              name={`override_${row.trigger}`}
                              defaultValue={currentAction}
                              aria-label={t(`overrideTrigger.${row.trigger}`)}
                              className={`${inputCls} w-full`}
                            >
                              <option value="">{t('overrideActionNone')}</option>
                              {row.actions.map((a) => (
                                <option key={a} value={a}>
                                  {t(`overrideAction.${a}`)}
                                </option>
                              ))}
                            </select>
                          </Field>
                          {/* DEFAULT OFF. An unticked box does not post, and the action reads absent as
                              enabled:false — configuring a rule and enabling it are two acts. */}
                          <label className="flex items-start gap-2 text-xs text-foreground">
                            <input
                              type="checkbox"
                              name={`overrideOn_${row.trigger}`}
                              defaultChecked={stored?.enabled === true}
                              className="mt-0.5 size-3.5 rounded border-border"
                            />
                            <span>{t('overrideEnabledLabel')}</span>
                          </label>
                        </div>
                      );
                    })}
                  </TabCardForm>
                </PolicyBox>
                </div>
              </Step1Fold>

              {/* F23 — may an employee double-book a date. `duplicatePolicy=1`. */}
              <Step1Fold testId="step1-duplicate-applications" title={t('duplicatePolicySectionTitle')} summary={duplicatePolicyLabel(duplicatePolicy)}>
                <p className="text-xs text-muted-foreground">{t('duplicatePolicyHelp')}</p>
                <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg">
                  <input type="hidden" name="id" value={id} />
                  {/* preserve the name — this form does not edit it */}
                  <input type="hidden" name="name" value={name} />
                  {/* marker: tells the action to touch duplicate_application_policy (tri-state guard) */}
                  <input type="hidden" name="duplicatePolicy" value="1" />
                  <div className="space-y-1.5">
                    {DUPLICATE_POLICIES.map((opt) => (
                      <label key={opt} className="flex items-start gap-2 text-xs text-foreground">
                        <input
                          type="radio"
                          name="duplicatePolicyValue"
                          value={opt}
                          defaultChecked={duplicatePolicy === opt}
                          className="mt-0.5 size-3.5 border-border"
                        />
                        <span>{duplicatePolicyLabel(opt)}</span>
                      </label>
                    ))}
                  </div>
                </TabCardForm>
              </Step1Fold>

              {/* r301 (board 83511d3b) — Cancel Approved Leave. `cancelApproved=1`, its own card like every card
                  here. Hidden for Emergency Leave, as backdating and advance notice are: the service reads
                  today's behaviour for it whatever is stored (cancelApprovedSettingOf). The three settings
                  under the switch post ONLY while it is ticked (a disabled fieldset posts nothing), so switching
                  it off leaves them as they were (dormant) and switching it back on restores them. */}
              {!isEmergencyType && (
                <Step1Fold
                  testId="step1-cancellation"
                  title={t('cancelApprovedSectionTitle')}
                  summary={employeeCancelApproved ? tTabs('step1Layout.cancelOn') : tTabs('step1Layout.cancelOff')}
                >
                  <HintWithNote about={t('cancelApprovedSectionTitle')} hint={t('cancelApprovedSectionHelp')} more={[t('cancelApprovedOffNote')]} />
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg">
                    <input type="hidden" name="id" value={id} />
                    {/* preserve the name — this form does not edit it */}
                    <input type="hidden" name="name" value={name} />
                    {/* marker: tells the action to touch the four cancel-approved columns (tri-state guard) */}
                    <input type="hidden" name="cancelApproved" value="1" />
                    <label className="flex items-center gap-2 text-xs text-foreground">
                      <input
                        type="checkbox"
                        name="employeeCancelApproved"
                        checked={cancelApprovedOn}
                        onChange={(e) => setCancelApprovedOn(e.target.checked)}
                        className="size-3.5 rounded border-border"
                      />
                      {t('cancelApprovedAllowLabel')}
                    </label>
                    <fieldset disabled={!cancelApprovedOn} className={cn('space-y-2 border-l-2 border-border pl-3', !cancelApprovedOn && 'opacity-50')}>
                      <label className="flex flex-wrap items-center gap-2 text-xs text-foreground">
                        {t('cancelApprovedNoticeBefore')}
                        <input
                          name="cancelNoticeDays"
                          type="number"
                          min="0"
                          max="365"
                          step="1"
                          defaultValue={cancelNoticeDays}
                          className={cn(inputCls, 'w-20')}
                        />
                        {t('cancelApprovedNoticeAfter')}
                      </label>
                      <p className="text-xs text-muted-foreground">{t('cancelApprovedNoticeHelp')}</p>
                      <Field label={t('cancelApprovedApprovalLabel')}>
                        <select
                          name="cancelApproval"
                          defaultValue={cancelAutoApprove && !isReplacementType ? 'auto' : 'reapproval'}
                          className={`${inputCls} w-full`}
                        >
                          <option value="reapproval">{t('cancelApprovedApprovalReapprove')}</option>
                          {/* Replacement Leave refuses automatic approval (core/admin.ts updateLeaveType) —
                              said here instead of offered and then refused after Save. */}
                          {!isReplacementType && <option value="auto">{t('cancelApprovedApprovalAuto')}</option>}
                        </select>
                      </Field>
                      <p className="text-xs text-muted-foreground">
                        {isReplacementType ? t('cancelApprovedReplacementNote') : t('cancelApprovedApprovalHelp')}
                      </p>
                      <label className="flex items-center gap-2 text-xs text-foreground">
                        <input
                          type="checkbox"
                          name="cancelNotify"
                          defaultChecked={cancelNotify}
                          className="size-3.5 rounded border-border"
                        />
                        {t('cancelApprovedNotifyLabel')}
                      </label>
                      <p className="text-xs text-muted-foreground">{t('cancelApprovedNotifyHelp')}</p>
                    </fieldset>
                  </TabCardForm>
                </Step1Fold>
              )}
            </div>
          </section>
          </CardContent>
          <TabSaveBar />
        </Card>
        </TabSavePanel>
        )}

        {/* ── a32e894e Stage 1 · Payroll Impact (tab 5) ──────────────────────────────────────────────────────────
            One Save for all its cards. F39 "Send to payroll module" (`payrollImpact=1`) arrived here from Step 1 unchanged —
            it is still the only place it is edited. "Unpaid leave" is the leave type's Paid setting, shown the way
            round the reporter asked for, on its own card (`paidSetting=1`): ticked ⇒ paid = false ⇒ payroll counts the
            days taken as unpaid exactly as before (core/payroll.ts unpaidDaysByEmployment). A change still asks "Save
            changes?" first, as the Paid switch did, and the service's payroll lock checks still run. */}
        {drawn('payroll') && (
          <TabSavePanel key={`payroll-${discards.payroll ?? 0}`} tab="payroll">
          <Card>
            <CardHeader>
              <CardTitle>{tMapItem('leavePayrollImpact')}</CardTitle>
            </CardHeader>
            <CardContent id={`tab-payroll-${id}`} className="space-y-4">
              <p className="text-xs text-muted-foreground">{tTabs('tabHint.payroll')}</p>
              <div data-testid="payroll-unpaid-section" className="space-y-1.5">
                <span className="text-sm font-medium text-foreground">{t('unpaidLeaveTitle')}</span>
                {/* d5444f97 — the pay item the deduction is shown under is on the same card, and is needed while it is ticked. */}
                <UnpaidLeaveCard
                  key={`unpaid-${savedPayItems}`}
                  payItems={payItems}
                  unpaid={!paid}
                  confirmFields={UNPAID_CONFIRM_FIELDS}
                  action={updateTypeAction}
                >
                  {(onUnpaid) => (
                    <>
                      <input type="hidden" name="id" value={id} />
                      {/* preserve the name — this form does not edit it */}
                      <input type="hidden" name="name" value={name} />
                      {/* marker: tells the action to touch the paid column (tri-state guard) */}
                      <input type="hidden" name="paidSetting" value="1" />
                      <label className="flex items-center gap-2 text-sm text-foreground">
                        <input
                          type="checkbox"
                          name="unpaid" defaultChecked={!paid}
                          onChange={(event) => onUnpaid(event.target.checked)}
                          className="size-4 rounded border-border"
                        />
                        {t('unpaidLeaveLabel')}
                      </label>
                    </>
                  )}
                </UnpaidLeaveCard>
                <p className="text-xs text-muted-foreground">{t('unpaidLeaveHelp')}</p>
              </div>
              <div data-testid="payroll-send-section" className="space-y-1.5">
                <span className="text-sm font-medium text-foreground">{t('payrollPerTypeTitle')}</span>
                <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg bg-background p-3">
                  <input type="hidden" name="id" value={id} />
                  {/* preserve the name — this form does not edit it */}
                  <input type="hidden" name="name" value={name} />
                  {/* marker: tells the action to touch send_to_payroll (tri-state guard) */}
                  <input type="hidden" name="payrollImpact" value="1" />
                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input
                      type="checkbox"
                      name="sendToPayroll"
                      defaultChecked={sendToPayroll}
                      className="size-4 rounded border-border"
                    />
                    {t('sendToPayrollLabel')}
                  </label>
                </TabCardForm>
                <p className="text-xs text-muted-foreground">{t('sendToPayrollHelp')}</p>
              </div>
              {isAnnualLeave ? (
                <ResignationPayItemsCard key={`resignation-${savedPayItems}`} payItems={payItems} action={updateTypeAction} />
              ) : null}
            </CardContent>
            <TabSaveBar />
          </Card>
          </TabSavePanel>
        )}
      </div>
      </TabSaveScope>
    </div>
  );
}

/** 3ac01b97 — the details card's fields whose change still asks "Save changes?" (Name, Code). a32e894e: Paid moved to
 *  the Payroll Impact tab's "Unpaid leave" card, which keeps its own confirmation (UNPAID_CONFIRM_FIELDS). */
const IDENTITY_CONFIRM_FIELDS = ['code', 'name'];
/** a32e894e — "Unpaid leave" still asks "Save changes?" before the tab saves, as the Paid switch did. */
const UNPAID_CONFIRM_FIELDS = ['unpaid'];
/** d5444f97 — what the Payroll Impact tab draws when its page read no pay items (the other tabs never draw it). */
const NO_PAY_ITEMS: LeaveTypePayItems = { deductions: [], earnings: [], saved: { unpaid: null, encashment: null, overtaken: null, negative: null } };

/** A stored token, or '' when nothing valid is stored (⇒ "Default"). */
const asIconKey = (v: string | null): LeaveIconKey | '' =>
  v && (LEAVE_ICON_KEYS as readonly string[]).includes(v) ? (v as LeaveIconKey) : '';
const asColorToken = (v: string | null): LeaveColorToken | '' =>
  v && (LEAVE_COLOR_TOKENS as readonly string[]).includes(v) ? (v as LeaveColorToken) : '';

/**
 * 73cbffa1 — TAB 1's IDENTITY FORM, ALWAYS SHOWN. TWO markers, one submit: `identity=1` (name / code; a32e894e: no
 * longer description or paid) and `visual=1` (icon / color). The service applies several markers in one transaction and writes
 * ONE leave-type.updated event.
 *
 * 5dce39eb (owner-approved plan) — "Reason for change" and "Leave Unit" are GONE from this form, and with them
 * the `leaveUnit=1` marker. With the select gone, a marker left behind would make every identity save write
 * 'day' over an Hour type; without it a save here leaves leave_unit untouched, so an Hour type stays Hour.
 * The event simply carries no reason. e0a606e2: "Keep this type's name from the AI" is no longer drawn here (nor
 * anywhere on this screen); this form never posts the AI mark, so an identity save leaves it as stored, except that
 * the service protects the type when a rename gives it a health or family name.
 *
 * ⚠️ WHAT REPLACED THE RENAME TOGGLE. 3ac01b97 (owner-approved plan) moved this card's Save and Discard into the tab's
 * one save bar (tab-save.tsx): Save is greyed out until something on the tab changes, the bar counts the changed
 * cards, and a change to the Name or Code still opens the "Save changes?" confirmation before
 * anything is saved (`confirmFields`). Discard changes resets every field, the two pickers included.
 *
 * Layout: Name and Code side by side; then Visual Appearance. The locked statutory code is a read-only input with NO `name`,
 * so it is never posted.
 */
function LeaveTypeIdentityForm({
  id,
  code,
  codeLocked,
  name,
  icon,
  color,
  updateTypeAction,
}: {
  id: string;
  code: string;
  codeLocked: boolean;
  name: string;
  icon: string | null;
  color: string | null;
  updateTypeAction: Action;
}) {
  const t = useTranslations('admin.leave');
  const [selIcon, setSelIcon] = useState<LeaveIconKey | ''>(asIconKey(icon));
  const [selColor, setSelColor] = useState<LeaveColorToken | ''>(asColorToken(color));
  const tTabs = useTranslations('admin.leaveConfigTypes');
  // 5bd47b9c stage 2 — the live preview of how the type will look to employees (the same resolver the employee
  // screens use), following the name as it is typed.
  const [nameDraft, setNameDraft] = useState<string>(name);
  const preview = leaveVisual({ icon: selIcon || null, color: selColor || null, code });
  const PreviewIcon = preview.Icon;

  // 3ac01b97 — a change to the Name or Code still asks "Save changes?" before the tab saves; the other fields here do
  // not (a32e894e: Paid's confirmation went with it to the Payroll Impact tab).
  return (
    <TabCardForm kind="type" confirmFields={IDENTITY_CONFIRM_FIELDS} action={updateTypeAction} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      {/* marker: tells the action to touch name / code (tri-state guard); description only if posted, and paid never
          (a32e894e — it has its own `paidSetting=1` card on Payroll Impact) */}
      <input type="hidden" name="identity" value="1" />
      {/* marker: tells the action to touch the color + icon columns (tri-state guard). The pickers below
          always render their hidden `icon` / `color` inputs, open or closed. */}
      <input type="hidden" name="visual" value="1" />
      {/* 5bd47b9c stage 2 — A. Basic Information: Name and Code side by side (required). a32e894e: no Description or
          Paid. Same names and markers as before. */}
      <fieldset data-testid="step1-basic-info" className="space-y-3 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-medium text-foreground">{tTabs('step1Layout.basicTitle')}</legend>
        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
          <Field label={t('nameLabel')} required requiredAriaLabel={tTabs('step1Layout.required')}>
            <input
              name="name"
              defaultValue={name}
              aria-label={t('nameLabel')}
              onChange={(e) => setNameDraft(e.currentTarget.value)}
              className={`${inputCls} w-full`}
            />
          </Field>
          <Field label={t('codeLabel')} required requiredAriaLabel={tTabs('step1Layout.required')}>
            {codeLocked ? (
              // No `name` attr ⇒ nothing posted ⇒ the code column is untouched (tri-state).
              <span className="relative block">
                <input
                  value={code}
                  readOnly
                  aria-label={t('codeLabel')}
                  title={t('codeReadOnlyHint')}
                  className={`${inputCls} w-full cursor-not-allowed pr-8 opacity-70`}
                />
                <Lock
                  aria-hidden
                  className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                />
              </span>
            ) : (
              <input
                name="code"
                defaultValue={code}
                aria-label={t('codeLabel')}
                title={t('codeEditableHint')}
                className={`${inputCls} w-full`}
              />
            )}
          </Field>
          {/* a32e894e Stage 1 (owner-approved plan) — Description and Paid are no longer here. Description is not
              shown or asked for (saved text is kept; the action leaves it alone when the field is absent). Paid is the
              Payroll Impact tab's "Unpaid leave", the same setting on its own card (`paidSetting=1`). */}
        </div>
      </fieldset>
      {/* 5bd47b9c stage 2 — B. Visual Appearance: Icon and Colour together, a live preview, and the note that they are
          appearance only. */}
      <fieldset data-testid="step1-visual" className="space-y-3 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-medium text-foreground">{tTabs('step1Layout.visualTitle')}</legend>
        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
          <LeaveIconPicker t={t} value={selIcon} onChange={setSelIcon} color={selColor} code={code} />
          <LeaveColourPicker t={t} value={selColor} onChange={setSelColor} />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{tTabs('step1Layout.previewLabel')}</span>
          <span
            data-testid="leave-visual-preview"
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium',
              preview.chipClass || 'bg-muted text-foreground',
            )}
          >
            <PreviewIcon aria-hidden className="size-3.5" />
            {nameDraft.trim() === '' ? name : nameDraft}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">{tTabs('step1Layout.visualNote')}</p>
      </fieldset>
    </TabCardForm>
  );
}
