'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArchiveRestore, ChevronDown, Copy, Lock, Trash2 } from 'lucide-react';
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
import { Button, Field, inputCls } from '@/components/ui';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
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
import { SectionMarker, TabCardForm, TabSaveBar, TabSavePanel, TabSaveScope, type SaveLeaveTypeTab, type TabSaveScopeValue } from './tab-save';
import { useReportLeaveTypeUnsaved } from '@/components/leave-type-unsaved';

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
 * Who approves it. Leave Policy: Leave Cycle, Earning Method with Entitlement Rounding, Carry Forward, the tables, the
 * balance rules, the application rules (Application Limits, Duration Calculation, Application Timing, Application Fields,
 * then the others) and Review & Activate last. The Leave Cycle and the rule sections MOVED from Leave Type to Leave
 * Policy with their forms, markers and writers unchanged; the read-only copies and "Edit in Step 1" are gone. No setting
 * was added, removed or stored differently. The remembered step (`leaveTypeCards:<id>`'s activeTab / policyTab) is no
 * longer read or written: every section is on the page, so there is nothing to restore, and an old payload is ignored.
 * A link naming a section (`?openStep=`, Review & Activate's Fix) scrolls to it and unfolds it.
 */

/** The five tabs, in walk order. THE KEYS ARE STORAGE KEYS (see the header's storage-key rule). */
export const TAB_KEYS = ['identity', 'eligibility', 'entitlement', 'application', 'approvers'] as const;
/** 2e1666ba rev 4 — the Leave Cycle values the dropdown offers (the service's closed set; no "Company default"). */
const LEAVE_CYCLE_CHOICES = ['c2c', 'a2a', 'a2c', 'event'] as const;
/** 9fc1a7ab — plus `review`, the Leave Policy tab's last step (Review & Activate), which has no card of its own to
 *  save and so is not one of the storage-keyed TAB_KEYS. Same union as lib/leave-configuration-tabs.ts's
 *  LeaveWorkspaceStep. */
export type TabKey = (typeof TAB_KEYS)[number] | 'review' | 'payroll';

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
  /** AI-native S6b: "Keep this type's name from the AI" (leave_type.ai_sensitive). Absent ⇒ shown ticked, so a save
   *  from a screen that did not read the mark never clears it. */
  aiSensitive?: boolean;
  archived: boolean;
  inUse: boolean;
  cascadeApprovalRules: string[];
  cascadeBalanceSourceOf: string[];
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

/** 5bd47b9c stage 2 — an always-open section (69d66f90: the Leave Cycle, first on Leave Policy). `id` is its anchor. */
function Step1Section({ testId, id, title, children }: { testId: string; id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} data-testid={testId} className="scroll-mt-2 space-y-3 rounded-lg border border-border p-4">
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      {children}
    </section>
  );
}

/**
 * 5bd47b9c stage 2 — a folding Step 1 section (D-H leave rules, I Payroll Impact): closed by default, with a one-line
 * summary of its stored setting while closed. A closed <details> hides its children without unmounting them, so nothing
 * typed inside is lost. It opens by itself when a field inside changes or a card inside reports a problem
 * (data-card-problem, set by TabCardForm when its own check or the server refuses it).
 */
function Step1Fold({
  testId,
  id,
  title,
  summary,
  children,
}: {
  testId: string;
  /** 69d66f90 — the anchor a link opens (Review & Activate's Fix): the fold is opened, then scrolled to. */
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
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block text-sm font-medium text-foreground">{title}</span>
          <span data-testid={`${testId}-summary`} className="block truncate text-xs text-muted-foreground group-open:hidden">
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
  entitlementTablesSection,
  accrualPointer,
  approvalReadoutSection,
  openTab,
  view,
  reviewSection,
  payrollItemsSection,
  carryTablesHref,
  archiveCheckHref,
  duplicateHref,
  updateTypeAction,
  archiveTypeAction,
  deleteTypeAction,
  setTypeRulesAction,
  saveTabAction,
}: {
  type: LeaveTypeTabsData;
  /**
   * r288 (686dc512) → r299 (3de1453a) — where this type stands on "This is our Annual Leave", which other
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
   * is the section (or a place inside one: core/leave-policy-review.ts's Fix targets) the page scrolls to and unfolds.
   *
   * The schemes editor left `/admin/leave-config/entitlement-tables` this round, so the explain panel's
   * "Open scheme" link and every rule/table save now come HERE carrying `?editRule=` / `?editTemplate=`.
   * The embedded block that reads those two parameters lives on tab 3 — so without this the link opened
   * the right leave type on whatever tab `leaveTypeCards:<id>` last remembered (tab 1 for anyone who has
   * never switched), and the editor the caller asked for was mounted but not on screen. A control that
   * silently does nothing is the defect the item was raised to remove, not one to introduce.
   *
   * It is deliberately NOT persisted: arriving by such a link is a one-off errand, and writing it to
   * storage would move the tab an administrator chose for every later visit.
   */
  openTab?: LeaveWorkspaceSection;
  /**
   * 9fc1a7ab (Stage 1) — WHICH LEAVE CONFIGURATION TAB this workspace is drawn on. `type` (the Leave Type tab) shows
   * the leave type, Who is eligible and Who approves it; `policy` (the Leave Policy tab) shows the rules — cycle and
   * earning, rounding, carry forward and balance, application rules — and Review & Activate. Every card keeps its
   * own form, marker and writer; only the tab it is drawn on changed. Absent ⇒ every tab's sections, each tab in its
   * own save panel (the component's own tests mount it that way).
   */
  view?: LeaveWorkspaceView;
  /** 9fc1a7ab — the Leave Policy tab's Review & Activate step, composed on the server (the whole policy on one page,
   *  its checks and the links that fix them). Read-only: activation is the leave type's own status control. */
  reviewSection?: ReactNode;
  /** a32e894e Stage 3 — the Payroll Impact tab's pay items (Unpaid Leave's deduction pay item; Taken Leave and Negative
   *  Leave "Not used by payroll today"), composed on the server with its own form (payroll-impact-items.tsx). */
  payrollItemsSection?: ReactNode;
  /** a32e894e Stage 2 — where carry forward lives now: this type's Entitlement tables, at the comparison. Resolved on
   *  the server through leaveConfigScreenHref (components/leave-config-map is server-only), so the link and the menu
   *  give one answer. Absent: the note shows no link. */
  carryTablesHref?: string;
  /** 9fc1a7ab — where Archive goes first: the page's archive check for this type (employees still covered,
   *  future-dated table versions, pending applications, balances), which then posts the existing archive action. */
  archiveCheckHref?: string;
  /** 9fc1a7ab — where "Duplicate as new leave type" opens (the page's duplicate form for this type). */
  duplicateHref?: string;
  /** The ACTIVE picker values for each of the eight org fields, keyed by profile_option category. A choice limited
   *  to particular companies carries their names as `description` (b3170ce6). */
  orgAssignmentOptions: Record<string, { value: string; label: string; description?: string }[]>;
  /** b3170ce6 — names of INACTIVE values per category (value → label), used only to show a value a rule already
   *  holds; never offered as a new choice. */
  orgInactiveLabels?: Record<string, Record<string, string>>;
  /** The types THIS one may draw its balance from — prepared once at page level, not per panel. */
  balanceSourceOptions: { id: string; name: string }[];
  /** THIS TYPE'S Entitlement Tables + eligibility rules — the SAME shared block the all-types screen
   *  mounts, filtered to one type (IA §2.3: one component, two mount points, never two implementations). */
  entitlementTablesSection?: ReactNode;
  /** 10b59703 — WHERE Run Earned Accrual WENT. The tool itself is out of the leave type entirely (it runs
   *  a calculation over employees rather than defining one type's rules); this slot carries the one-line
   *  pointer the page composes, so the tab still opens the tool in one click. Server-composed like the
   *  other slots.
   *  r281 (09386e29) — the pointer's target moved again, to the tool's own fly-out row and page; the page
   *  resolves it through the map, so nothing here names an address. */
  accrualPointer?: ReactNode;
  /**
   * a6fe37fc ROUND 4 — tab 5's READ-ONLY chain read-out: which chain reaches THIS leave type, its
   * ordered steps and the escalation, per company. Server-composed for the same reason
   * `entitlementTablesSection` is: it resolves through `decideApproval` — THE matcher — over a rule set
   * this page reads ONCE, and a client-side copy of that ranking is the drift IA §2.3 forbids.
   * READ-ONLY by design (IA §2.2): `e4238594` removed a per-leave-type Approval Workflow EDITOR from
   * this exact panel as a duplicate of the Approval screen's, and this is the answer that sub-step
   * never gave, not the sub-step coming back.
   */
  approvalReadoutSection?: ReactNode;
  updateTypeAction: Action;
  archiveTypeAction: Action;
  deleteTypeAction: Action;
  setTypeRulesAction: Action;
  /** 3ac01b97 — the tab's one Save (`saveLeaveTypeTabAction`): every changed card on the tab, in one transaction. */
  saveTabAction: SaveLeaveTypeTab;
}) {
  const t = useTranslations('admin.leave');
  const tTabs = useTranslations('admin.leaveConfigTypes');
  const tMapItem = useTranslations('admin.leaveConfigMap.item');
  // The eight criterion labels REUSE the existing profile_option category labels (already shipped in all
  // six locales) — zero new keys.
  const tOrg = useTranslations('admin.profileOptions.category');

  const {
    id,
    name,
    code,
    paid,
    aiSensitive = true,
    archived,
    inUse,
    cascadeApprovalRules,
    cascadeBalanceSourceOf,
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
  const halfDayRefused =
    minDaysDraftNumber != null &&
    Number.isFinite(minDaysDraftNumber) &&
    minDaysDraftNumber > 0.5 &&
    (durations ?? []).some((d) => d === 'half_day_am' || d === 'half_day_pm');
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
  const carryPercent = Number(rules.carryForwardPercent ?? 0);
  const carryMax = Number(rules.carryForwardMax ?? 0);
  const carrySummary =
    carryPercent > 0
      ? tTabs('step1Rules.carryPercent', { n: carryPercent })
      : (rules.carryForwardEnabled ?? carryMax > 0)
        ? tTabs('step1Rules.carryFixed', { n: carryMax })
        : tTabs('step1Rules.carryNone');
  // 5bd47b9c stage 2 — the one-line summaries the folded rule sections show while closed.
  const limitsSummary = tTabs('step1Layout.limitsSummary', {
    min: minDaysPerApplication == null ? tTabs('step1Rules.minDaysPlaceholder') : tTabs('step1Rules.valueDays', { n: minDaysPerApplication }),
    max: maxConsecutiveSummary,
  });
  const timingSummary =
    code === 'EMERGENCY'
      ? tTabs('step1Layout.timingSummaryEmergency')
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
  /** 808b50ea — the AI name card's form id: the box under Name posts with that card (HTML `form` attribute). */
  const aiFormId = `ai-sensitive-${id}`;

  /** 9fc1a7ab / 69d66f90 — the sections this workspace tab draws, in page order. The page always names its tab; with no
   *  `view` (the component's own tests) the tab is the one that draws the section asked for, else Leave Type — one tab,
   *  one page, one Save, as on the real pages. */
  const shownView: LeaveWorkspaceView = view ?? leaveWorkspaceViewOf(openTab) ?? 'type';
  const steps: readonly LeaveWorkspaceStep[] = LEAVE_WORKSPACE_STEPS[shownView];
  /** Drawn: a section of this tab. Every section of the tab is on the page (69d66f90: no step buttons, nothing hidden). */
  const drawn = (key: TabKey) => (steps as readonly string[]).includes(key);
  const typeTabDrawn = drawn('identity') || drawn('eligibility') || drawn('approvers');
  const policyTabDrawn = drawn('entitlement') || drawn('application') || drawn('review');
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
  // 5bd47b9c stage 2 — the chosen cycle in words, from the same labels the dropdown shows.
  const CYCLE_KEYS: Record<string, string> = { c2c: 'C2c', a2a: 'A2a', a2c: 'A2c', event: 'Event' };
  const cycleLabel = (v: string) => (CYCLE_KEYS[v] ? t(`subStep.yearType${CYCLE_KEYS[v]}`) : v);
  const cycleHelp = (v: string) =>
    v === 'event' ? t('subStep.yearTypeEventOptionHelp') : CYCLE_KEYS[v] ? t(`subStep.yearType${CYCLE_KEYS[v]}Help`) : '';
  const [applyNoticeEnabled, setApplyNoticeEnabled] = useState<boolean>(!!customMessages?.applyNotice);
  // r301 (83511d3b) — the Cancel Approved Leave switch: its three settings are shown only while it is ticked.
  const [cancelApprovedOn, setCancelApprovedOn] = useState<boolean>(employeeCancelApproved);
  // Role first, seeded code as the fallback — the same reading core/leave.ts leaveTypeIs gives the service.
  const isEmergencyType = role ? role === 'emergency' : code === 'EMERGENCY';
  const isReplacementType = role ? role === 'replacement' : code === 'REPLACEMENT';
  /*
   * r258 restored a Rename toggle here so that a stray keystroke could not rename a leave type. 73cbffa1
   * (owner-approved plan) retires it: the identity fields are always shown, and the toggle's safety is
   * replaced by a Save / Discard pair that stays DISABLED until something in the section changes, an
   * "Unsaved changes" marker, and the existing "Save changes?" confirmation. 3ac01b97 moved that pair into the
   * tab's one save bar (tab-save.tsx); the confirmation still guards Name, Code and Paid. See LeaveTypeIdentityForm.
   */

  /**
   * 69d66f90 Stage 1 — OPEN A SECTION. A link names a section of this tab, or a place inside one (Review & Activate's
   * Fix and Edit links, an old `?openStep=` address): every folded section around it (and the place itself, when it is a
   * fold) is opened, then it is scrolled into view. Returns whether the place is on this page.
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
  /** A Fix / Edit link to a place on this page scrolls there instead of reloading the page; a modified click (new tab,
   *  new window) and a link to another tab keep their address. */
  const onPlaceLinkClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element | null)?.closest?.('a[data-leave-section]');
    const place = link?.getAttribute('data-leave-section');
    if (place && revealSection(place)) event.preventDefault();
  };

  const reportUnsaved = useCallback((tab: string, changed: number) => {
    setUnsaved((prev) => ((prev[tab] ?? 0) === changed ? prev : { ...prev, [tab]: changed }));
  }, []);
  const discardTab = (tab: string) => {
    setDiscards((prev) => ({ ...prev, [tab]: (prev[tab] ?? 0) + 1 }));
    // The switches whose state lives up here rather than in a card go back to what is stored too (69d66f90: they are
    // all on the Leave Policy tab now).
    if (tab === 'policy') {
      setCycleChoice(storedCycle);
      setCountingChoice(counting === 'working_days' ? 'working_days' : 'calendar_days');
      setMinDaysDraft(minDaysPerApplication == null ? '' : String(minDaysPerApplication));
      setApplyNoticeEnabled(!!customMessages?.applyNotice);
      setCancelApprovedOn(employeeCancelApproved);
    }
  };
  /** 9fc1a7ab — a section's name. The two Leave Policy sections are named for what they hold there ("Earning and
   *  balance", "Application rules"); the Leave Type sections keep their names. */
  const stepLabel = (key: LeaveWorkspaceStep) =>
    key === 'entitlement' || key === 'application' || key === 'review' ? tTabs(`policyTab.${key}`) : tTabs(`tab.${key}`);
  /** 69d66f90 — the Save scope's tabs: one per tab drawn (each is one save panel). */
  const saveTabs = [
    ...(typeTabDrawn ? [{ key: 'identity', label: tMapItem('leaveTypes') }] : []),
    ...(policyTabDrawn ? [{ key: 'policy', label: tMapItem('leavePolicy') }] : []),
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
    // 69d66f90 — a link inside the workspace that names a place on this page (Review & Activate's Fix and Edit links)
    // scrolls there, unfolding it, instead of reloading the page.
    <div
      id={`type-${id}`}
      onClickCapture={onPlaceLinkClick}
      className={cn('space-y-3 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col lg:gap-3 lg:space-y-0', archived && 'opacity-60')}
    >
      {/* 5bd47b9c stage 1 — on large screens the identity line stays fixed above the form, which scrolls on its own between
          it and the save bar (sticky at the bottom of that scroll area). 69d66f90: no step buttons under it, on any tab. */}
      <div data-testid="leave-type-fixed-header" className="space-y-3 lg:shrink-0">
      {/* Workspace header: the selected type's identity. */}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="truncate text-sm font-medium text-foreground">{name}</span>
        <span className="text-xs text-muted-foreground">{code}</span>
        {archived && (
          <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            {t('removedBadge')}
          </span>
        )}
        {/* 9fc1a7ab — the leave type's status in words. Active: offered to employees and processed. Inactive: not
            offered and not processed (today's archived state; a new type starts here until it passes Review &
            Activate). */}
        {view ? (
          <span data-testid="leave-type-status" className="text-xs text-muted-foreground">
            {tTabs('status.label')}: {archived ? tTabs('status.inactive') : tTabs('status.active')}
          </span>
        ) : null}
      </div>
      </div>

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
              {/* 73cbffa1 — the type-level actions moved to the section's top-right corner. They post their
                  OWN actions, carry no tri-state marker and touch no configuration column; they stay
                  SIBLING forms of the identity form below, never nested inside it.
                  a32e894e Stage 1 (owner-approved plan) — Delete and Copy on EVERY leave type; no Archive button.
                    · no records: Delete asks "Delete Leave Type?" and removes it, as before (deleteLeaveType).
                    · records (applications, balances, history): Delete opens the same pre-check card, worded as a
                      delete, whose confirm posts the EXISTING archive action: the type leaves the list and the apply
                      screens, and its history is kept for audit and payroll. Nothing a person took is ever erased.
                    · a removed type: Restore (the existing unarchive; the one-Annual-Leave rule still applies).
                  Copy is 9fc1a7ab's Duplicate under the reporter's name. */}
              <div className="flex items-center gap-1">
                {archived ? (
                  <form action={archiveTypeAction}>
                    <input type="hidden" name="id" value={id} />
                    <input type="hidden" name="archived" value="false" />
                    <Button type="submit" size="sm" variant="ghost" data-testid="leave-type-restore">
                      <ArchiveRestore aria-hidden className="size-3.5" />
                      {t('restore')}
                    </Button>
                  </form>
                ) : inUse && archiveCheckHref ? (
                  // The pre-check names what is still attached (employees covered, later table versions, pending
                  // applications, balances) and then confirms the delete.
                  <Button asChild size="sm" variant="ghost" className="text-destructive hover:text-destructive">
                    <Link href={archiveCheckHref} data-testid="leave-type-delete">
                      <Trash2 aria-hidden className="size-3.5" />
                      {t('delete')}
                    </Link>
                  </Button>
                ) : inUse ? (
                  <form action={archiveTypeAction}>
                    <input type="hidden" name="id" value={id} />
                    <input type="hidden" name="archived" value="true" />
                    <ConfirmSubmit
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      title={t('deleteLeaveTypeTitle')}
                      description={[t('deleteLeaveTypeBody'), t('deleteLeaveTypeHistory')].join('\n\n')}
                      confirmLabel={t('deleteConfirmLabel')}
                    >
                      <Trash2 aria-hidden className="size-3.5" />
                      {t('delete')}
                    </ConfirmSubmit>
                  </form>
                ) : (
                  <form action={deleteTypeAction}>
                    <input type="hidden" name="id" value={id} />
                    {/* The confirmation NAMES what a delete cascades rather than counting it, because one
                        branch of that cascade changes a leave type that is NOT being deleted. */}
                    <ConfirmSubmit
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      title={t('deleteLeaveTypeTitle')}
                      description={[
                        t('deleteLeaveTypeBody'),
                        cascadeApprovalRules.length > 0
                          ? t('deleteTypeCascadeRules', { names: cascadeApprovalRules.join(', ') })
                          : null,
                        cascadeBalanceSourceOf.length > 0
                          ? t('deleteTypeCascadeBalanceSource', { names: cascadeBalanceSourceOf.join(', ') })
                          : null,
                      ]
                        .filter(Boolean)
                        .join('\n\n')}
                      confirmLabel={t('deleteConfirmLabel')}
                    >
                      <Trash2 aria-hidden className="size-3.5" />
                      {t('delete')}
                    </ConfirmSubmit>
                  </form>
                )}
                {duplicateHref ? (
                  <Button asChild size="sm" variant="ghost">
                    <Link href={duplicateHref} data-testid="leave-type-duplicate">
                      <Copy aria-hidden className="size-3.5" />
                      {tTabs('duplicate.button')}
                    </Link>
                  </Button>
                ) : null}
              </div>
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
                aiSensitive={aiSensitive}
                aiFormId={aiFormId}
                updateTypeAction={updateTypeAction}
              />
              {/* 808b50ea (owner decision 21 Dec 2026) — "Keep this type's name from the AI" left the More Settings
                  section, which is gone, and is drawn as one line under Name in Basic Information. It is still its
                  OWN card: this form carries the same `aiSensitivity=1` marker, `id` and preserved `name`, and the box
                  under Name belongs to it through the HTML `form` attribute (it cannot sit inside this <form>, because
                  the details card around it is a form too). So the details card never posts the mark, and the mark is
                  sent, by the tab's one Save, only when the box changed. Keyed on the stored mark so a save remounts it
                  clean. */}
              <TabCardForm
                kind="type"
                key={aiSensitive ? 'ai-on' : 'ai-off'}
                id={aiFormId}
                data-testid="ai-sensitive-card"
                action={updateTypeAction}
              >
                <input type="hidden" name="id" value={id} />
                {/* preserve the name — this form does not edit it */}
                <input type="hidden" name="name" value={name} />
                {/* marker: tells the action to touch the AI sensitive mark (tri-state guard, AI-native S6b) */}
                <input type="hidden" name="aiSensitivity" value="1" />
              </TabCardForm>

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
                  which chain reaches this leave type, where it came from, its ordered steps, the
                  escalation, and how many other rules can route a particular employee elsewhere.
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

        {/* ── LEAVE POLICY · how it works: Leave Cycle, earning, carry forward, tables, balance, application rules, and
            Review & Activate last. One page, one Save (69d66f90 Stage 1). ─────────────────────────────────────────── */}
        {policyTabDrawn && (
        <TabSavePanel key={`policy-${discards.policy ?? 0}`} tab="policy">
        <div className="space-y-4">
        {/* ── TAB 3 · Earning and balance ────────────────────────────────────────────────────────── */}
        {drawn('entitlement') && (
          <section data-step-section="entitlement" id={sectionId('entitlement')} className="scroll-mt-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {stepLabel('entitlement')}
                <SectionMarker section="entitlement" />
              </CardTitle>
            </CardHeader>
            <CardContent id={`tab-entitlement-${id}`} className="space-y-4">
              <p className="text-xs text-muted-foreground">{tTabs('policyTabHint.entitlement')}</p>
              {/* 6aee1d91 — THE SEPARATION THE REPORTER ASKED FOR, at the top of the tab and in the approved
                  words: tab 2 decides whether an employee may take this leave type at all; the benefit
                  schemes below decide which entitlement table they get. Both mounts of the tables block
                  render this same key (the unscoped Entitlement tables screen reads it too). */}
              {view === 'policy' ? null : <p
                role="note"
                data-testid="scheme-explainer"
                className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-foreground"
              >
                {tTabs('entitlementStep.schemeExplainer')}
              </p>}
              {/* F8 — the leave year cycle. Its own form and its own `yearCycle=1` marker: the cycle is
                  decided BEFORE the rules that operate inside it. 69d66f90 Stage 1: edited here, first on Leave Policy
                  (it moved from the Leave Type tab's Basic Information; same form, marker and writer). */}
              <Step1Section testId="step1-leave-cycle" id={sectionId('cycle')} title={tTabs('step1Layout.cycleTitle')}>
                <TabCardForm kind="type" action={updateTypeAction} className="space-y-2 rounded-lg bg-background p-3">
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
                    testId="leave-cycle-field"
                    options={[
                      { value: 'c2c', label: t('subStep.yearTypeC2c'), description: t('subStep.yearTypeC2cHelp') },
                      { value: 'a2a', label: t('subStep.yearTypeA2a'), description: t('subStep.yearTypeA2aHelp') },
                      { value: 'a2c', label: t('subStep.yearTypeA2c'), description: t('subStep.yearTypeA2cHelp') },
                      {
                        value: 'event',
                        label: t('subStep.yearTypeEvent'),
                        description: t('subStep.yearTypeEventOptionHelp'),
                        disabled: eventCycleRefused && cycleChoice !== 'event',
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
                {/* 5bd47b9c stage 2 — the chosen cycle named in words, with its one-line explanation (no internal code). */}
                {cycleChoice !== '' && (
                  <p data-testid="leave-cycle-chosen" className="text-xs text-foreground">
                    <span className="font-medium">{cycleLabel(cycleChoice)}</span>
                    {' — '}
                    <span className="text-muted-foreground">{cycleHelp(cycleChoice)}</span>
                  </p>
                )}
                <p className="text-xs text-muted-foreground">{t('subStep.yearTypeHelp')}</p>
              </Step1Section>

              {/* F9 — how days are earned, and how the figure is tidied. MOVED HERE from General setting:
                  this is the first half of "how many days" and the tables below are the second. */}
              <div id={sectionId('earning')} data-testid="policy-earning" className="scroll-mt-2 space-y-1.5">
                <span className="text-sm font-medium text-foreground">{t('subStep.earning')}</span>
                <EarningMethodForm
                  t={t}
                  rules={rules}
                  action={setTypeRulesAction}
                  leaveTypeId={id}
                  sweep={sweep}
                />
                <p className="text-xs text-muted-foreground">{t('subStep.earningHelp')}</p>
              </div>
              {/* a32e894e Stage 2 — CARRY FORWARD LEFT THE LEAVE TYPE (owner decision, 21 December 2026): each entitlement
                  table has its own now. The section (69d66f90: on Leave Policy, after the earning method) says where it went; the form
                  (CarryPolicyForm, leave-type-sub-forms.tsx) is no longer mounted. The type's stored carry forward is
                  unchanged and keeps applying until HR confirms the type on the Entitlement tables tab. */}
              <Step1Fold testId="step1-carry-forward" id={sectionId('carry')} title={tTabs('step1Rules.carryTitle')} summary={tTabs('step1Rules.carryInTablesSummary')}>
                <p data-testid="carry-in-tables-note" className="text-xs text-muted-foreground">
                  {tTabs('step1Rules.carryInTables', { current: carrySummary })}{' '}
                  {carryTablesHref ? (
                    <Link href={carryTablesHref} className="font-medium text-primary hover:underline">
                      {tTabs('step1Rules.carryInTablesLink')}
                    </Link>
                  ) : null}
                </p>
              </Step1Fold>
              {/* F11 — the tables themselves and the rules that say who receives them, filtered to this
                  type. The SAME shared block the all-types screen mounts (IA §2.3), which also renders
                  this type's health finding. Each server-composed slot is the SOLE child of its wrapper:
                  two key-less page-created elements in one child array is a React key warning. */}
              <div id={sectionId('tables')} data-testid="policy-tables" className="scroll-mt-2">{entitlementTablesSection}</div>
              {/* F20 F21 F22 — the BALANCE rules. They were on the old Condition step's application-rule
                  grid; they are not application rules, they are what an application is measured against. */}
              <div id={sectionId('balance')} data-testid="policy-balance" className="scroll-mt-2 space-y-4">
                <div className="space-y-2 rounded-lg border border-border bg-background p-3">
                  <span className="text-sm font-medium text-foreground">{t('negativeBalanceSectionTitle')}</span>
                  <NegativeBalanceForm
                    t={t}
                    id={id}
                    name={name}
                    allowNegativeBalance={allowNegativeBalance}
                    maxNegativeBalance={maxNegativeBalance}
                    action={updateTypeAction}
                  />
                  <p className="text-xs text-muted-foreground">{t('negativeBalanceHelp')}</p>
                </div>
                <div className="rounded-lg border border-border bg-background p-3">
                  <BalanceSourceForm
                    t={t}
                    id={id}
                    name={name}
                    balanceSourceTypeId={balanceSourceTypeId}
                    options={balanceSourceOptions}
                    action={updateTypeAction}
                  />
                </div>
                <div className="space-y-1.5 rounded-lg border border-border bg-background p-3">
                  <span className="text-sm font-medium text-foreground">{t('allowUplSectionTitle')}</span>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2">
                    <input type="hidden" name="id" value={id} />
                    {/* preserve the name — this form does not edit it */}
                    <input type="hidden" name="name" value={name} />
                    {/* marker: tells the action to touch the allow_unpaid_leave column (tri-state guard) */}
                    <input type="hidden" name="allowUpl" value="1" />
                    <span className="text-xs font-medium text-foreground">{t('allowUplLabel')}</span>
                    <div className="space-y-1.5">
                      {(['no', 'yes'] as const).map((opt) => (
                        <label key={opt} className="flex items-start gap-2 text-xs text-foreground">
                          <input
                            type="radio"
                            name="allowUnpaidLeaveValue"
                            value={opt}
                            defaultChecked={opt === (allowUnpaidLeave ? 'yes' : 'no')}
                            className="mt-0.5 size-3.5 border-border"
                          />
                          <span>{opt === 'yes' ? t('allowUplYes') : t('allowUplNo')}</span>
                        </label>
                      ))}
                    </div>
                  </TabCardForm>
                  <p className="text-xs text-muted-foreground">{t('allowUplHelp')}</p>
                </div>
              </div>
              {/* F12 — Run Earned Accrual USED TO MOUNT HERE (R64). 10b59703 moved it off the leave
                    type, because it processes entitlement rather than defining it, and r281 gave it a menu
                    row of its own; what sits last on this tab is the pointer to it, where the button was. */}
              <div>{accrualPointer}</div>
            </CardContent>
          </Card>
          </section>
        )}

        {/* ── TAB 4 · Application rules ──────────────────────────────────────────────────────────── */}
        {drawn('application') && (
          <section data-step-section="application" id={sectionId('application')} className="scroll-mt-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {stepLabel('application')}
                <SectionMarker section="application" />
              </CardTitle>
            </CardHeader>
            <CardContent id={`tab-application-${id}`} className="space-y-4">
              <p className="text-xs text-muted-foreground">{tTabs('tabHint.application')}</p>
              {/* 69d66f90 Stage 1 (owner-approved plan, revision 2) — THE APPLICATION RULES ARE EDITED HERE, on Leave Policy.
                  0a9934e0 / 5bd47b9c had put them in Step 1 of the Leave Type tab, with read-only copies here and "Edit in
                  Step 1"; the four folding sections moved here unchanged (each keeps its own form, marker and service path),
                  first in the order the plan gives: Application Limits, Duration Calculation, Application Timing,
                  Application Fields, then the rules that were already here. A fold opens by itself when a card inside changes
                  or reports a problem, and when a link names it. */}
              <Step1Fold testId="step1-application-limits" id={sectionId('applicationLimits')} title={tTabs('step1Rules.limitsTitle')} summary={limitsSummary}>
                <p className="text-xs text-muted-foreground">{tTabs('step1Rules.limitsHint')}</p>
                {code !== 'EMERGENCY' ? (
                  <div className="space-y-2 rounded-lg border border-border bg-background p-3">
                    <TabCardForm kind="type" action={updateTypeAction} className="space-y-2">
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
                      <p className="text-xs text-muted-foreground">{tTabs('step1Rules.minDaysHelp')}</p>
                      {halfDayRefused && (
                        <p role="status" data-testid="min-days-half-day-warning" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-foreground">
                          {tTabs('step1Rules.halfDayWarning', { min: minDaysDraftNumber ?? 0 })}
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
                      <p className="text-xs text-muted-foreground">{tTabs('step1Rules.minDaysMessageHelp')}</p>
                    </TabCardForm>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">{tTabs('step1Rules.minDaysEmergency')}</p>
                )}
              {/* F19 — how much in ONE GO, and the unit it is read in. `maxConsecutive=1`. */}
              <div className="space-y-2 rounded-lg border border-border bg-background p-3">
                <span className="text-sm font-medium text-foreground">
                  {t('conditionStep.maxConsecutiveTitle')}
                </span>
                <MaxConsecutiveForm
                  t={t}
                  id={id}
                  name={name}
                  maxConsecutiveDays={maxConsecutiveDays}
                  maxConsecutiveUnit={maxConsecutiveUnit}
                  action={updateTypeAction}
                />
                <p className="text-xs text-muted-foreground">{t('conditionStep.maxConsecutiveHelp')}</p>
              </div>
              </Step1Fold>

              <Step1Fold testId="step1-duration-calculation" title={tTabs('step1Rules.durationTitle')} summary={durationSummary}>
                {hasApplications ? (
                  <div data-testid="counting-locked" className="space-y-1 rounded-lg border border-border bg-background p-3 text-xs">
                    <p className="font-medium text-foreground">
                      {counting === 'working_days' ? tTabs('step1Rules.durationWorking') : tTabs('step1Rules.durationCalendar')}
                    </p>
                    <p className="text-muted-foreground">{tTabs('step1Rules.durationLocked')}</p>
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
                {countingChoice !== 'working_days' && Object.values(dayTypeInclusion ?? {}).some((v) => v === true) && (
                  <p role="note" data-testid="inclusion-not-applied" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-foreground">
                    {tTabs('step1Rules.durationTicksNotApplied')}
                  </p>
                )}
                <div data-testid="inclusion-ticks" hidden={countingChoice !== 'working_days'} className="space-y-2">
                  <p className="text-xs text-muted-foreground">{tTabs('step1Rules.durationAlsoCount')}</p>
              {/* F24 — which day types are counted when a leave's duration is calculated.
                  `dayTypeInclusion=1`. Always editable here: the old screen put a summary behind an
                  Edit button, which is the extra click #165baee5 removed from the criteria form. */}
              <div className="space-y-2 rounded-lg border border-border bg-background p-3">
                <span className="text-sm font-medium text-foreground">
                  {t('dayTypeInclusion.sectionTitle')}
                </span>
                <TabCardForm kind="type" action={updateTypeAction} className="space-y-2">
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
              </div>
                  <p className="text-xs text-muted-foreground">{tTabs('step1Rules.durationRestOffNote')}</p>
                </div>
                <p className="text-xs text-muted-foreground">{tTabs('step1Rules.durationHelp')}</p>
                {isStatutoryDayCountLeaveType({ role, code }) && (
                  <p data-testid="duration-statutory-note" className="text-xs text-muted-foreground">{t('dayTypeInclusion.statutoryNote')}</p>
                )}
              </Step1Fold>

              <Step1Fold testId="step1-application-timing" title={tTabs('step1Rules.timingTitle')} summary={timingSummary}>
                {code === 'EMERGENCY' && (
                  <p className="text-xs text-muted-foreground">{tTabs('step1Rules.timingEmergency')}</p>
                )}
              {/* F16 — backdating. `backdating=1`. Hidden for Emergency Leave: EL is inherently retroactive and is
                  never guarded, so the field would be a value HR could set and the engine would ignore.
                  a32e894e Stage 1 (owner-approved plan) — the custom message box is GONE. The employee sees the
                  standard message, which names the rule and the limit (core/leave.ts no longer passes the stored
                  text); the action forwards the message key only when a form carries the field, so this card's save
                  keeps any saved text in the database. */}
              {code !== 'EMERGENCY' && (
                <div className="space-y-2 rounded-lg border border-border bg-background p-3">
                  <span className="text-sm font-medium text-foreground">{t('backdatingSectionTitle')}</span>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2">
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
                  <p className="text-xs text-muted-foreground">{t('backdatingSectionHelp')}</p>
                </div>
              )}
              {/* F17 — advance notice and its unit. `minAdvance=1`. Hidden for Emergency Leave for the same reason as
                  backdating. a32e894e Stage 1: its custom message box is gone too (see backdating above). */}
              {code !== 'EMERGENCY' && (
                <div className="space-y-2 rounded-lg border border-border bg-background p-3">
                  <span className="text-sm font-medium text-foreground">{t('advanceNoticeSectionTitle')}</span>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2">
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
                    <p className="text-xs text-muted-foreground">{t('minAdvanceDayTypeHelp')}</p>
                  </TabCardForm>
                  <p className="text-xs text-muted-foreground">{t('advanceNoticeSectionHelp')}</p>
                </div>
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
              </Step1Fold>

              {/* A multi-column flow rather than a grid: a grid row is as tall as its tallest card, which
                  stranded empty space under the short ones. Each card carries `break-inside-avoid`. */}
              <div className="columns-1 gap-3 md:columns-2 xl:columns-3">
                {/* F14 — allowed durations (full day is always available). `durations=1`. */}
                <div className="mb-3 break-inside-avoid space-y-2 rounded-lg border border-border bg-background p-3">
                  <span className="text-sm font-medium text-foreground">{t('allowedDurationsLabel')}</span>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2">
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
                  </TabCardForm>
                  <p className="text-xs text-muted-foreground">{t('allowedDurationsHelp')}</p>
                </div>

                {/* F15 — supporting document. `document=1`. */}
                <div className="mb-3 break-inside-avoid space-y-2 rounded-lg border border-border bg-background p-3">
                  <span className="text-sm font-medium text-foreground">{t('documentSectionTitle')}</span>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2">
                    <input type="hidden" name="id" value={id} />
                    {/* preserve the name — this form does not edit it */}
                    <input type="hidden" name="name" value={name} />
                    {/* marker: tells the action to touch the document columns (tri-state guard) */}
                    <input type="hidden" name="document" value="1" />
                    {/* 0a9934e0 stage 1 — Required / Optional for the attachment and the reason are set in Application Fields
                        above (69d66f90: the read-only copies that stood here are gone). These details apply when the
                        attachment is Required there. */}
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
                  <p className="text-xs text-muted-foreground">{t('documentSectionHelp')}</p>
                </div>

                {/* F18 — how much of this type in a YEAR. `applicationLimits=1`. */}
                <div className="mb-3 break-inside-avoid space-y-2 rounded-lg border border-border bg-background p-3">
                  <span className="text-sm font-medium text-foreground">
                    {t('conditionStep.applicationLimitsTitle')}
                  </span>
                  <ApplicationLimitsForm
                    t={t}
                    id={id}
                    name={name}
                    maxDaysPerLeaveYear={maxDaysPerLeaveYear}
                    maxDaysPeriod={maxDaysPeriod}
                    action={updateTypeAction}
                  />
                  <p className="text-xs text-muted-foreground">{t('conditionStep.applicationLimitHelp')}</p>
                </div>

                {/* F25 — what happens when one of the rules above is not met. `overrideRules=1`, and the
                    whole set is REPLACED on save (a partial write is how a rule HR believes they turned
                    off stays on). The two triggers are the closed set core/leave.ts already detects. */}
                <div className="mb-3 break-inside-avoid space-y-2 rounded-lg border border-border bg-background p-3">
                  <span className="text-sm font-medium text-foreground">{t('overrideSectionTitle')}</span>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2">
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
                  <p className="text-xs text-muted-foreground">{t('overrideSectionHelp')}</p>
                </div>

                {/* F23 — may an employee double-book a date. `duplicatePolicy=1`. */}
                <div className="mb-3 break-inside-avoid space-y-2 rounded-lg border border-border bg-background p-3">
                  <span className="text-sm font-medium text-foreground">{t('duplicatePolicySectionTitle')}</span>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2">
                    <input type="hidden" name="id" value={id} />
                    {/* preserve the name — this form does not edit it */}
                    <input type="hidden" name="name" value={name} />
                    {/* marker: tells the action to touch duplicate_application_policy (tri-state guard) */}
                    <input type="hidden" name="duplicatePolicy" value="1" />
                    <div className="space-y-1.5">
                      {(['allow', 'restrict_same', 'restrict_any'] as const).map((opt) => {
                        const current = ['allow', 'restrict_same', 'restrict_any'].includes(
                          duplicateApplicationPolicy ?? '',
                        )
                          ? (duplicateApplicationPolicy as string)
                          : 'allow';
                        return (
                          <label key={opt} className="flex items-start gap-2 text-xs text-foreground">
                            <input
                              type="radio"
                              name="duplicatePolicyValue"
                              value={opt}
                              defaultChecked={current === opt}
                              className="mt-0.5 size-3.5 border-border"
                            />
                            <span>
                              {opt === 'allow'
                                ? t('duplicatePolicyAllow')
                                : opt === 'restrict_same'
                                  ? t('duplicatePolicyRestrictSame')
                                  : t('duplicatePolicyRestrictAny')}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </TabCardForm>
                  <p className="text-xs text-muted-foreground">{t('duplicatePolicyHelp')}</p>
                </div>

                {/* F29 — the message an employee sees on the apply form. `applyNotice=1`. It is about
                    applying, so it lands here rather than in the old Custom Settings step. */}
                <div className="mb-3 break-inside-avoid space-y-2 rounded-lg border border-border bg-background p-3">
                  <span className="text-sm font-medium text-foreground">{t('applyNoticeSectionTitle')}</span>
                  <TabCardForm kind="type" action={updateTypeAction} className="space-y-2">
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
                    {applyNoticeEnabled && (
                      <textarea
                        name="customMessageApplyNotice"
                        maxLength={500}
                        rows={3}
                        defaultValue={customMessages?.applyNotice ?? ''}
                        placeholder={t('applyNoticePlaceholder')}
                        className={inputCls}
                      />
                    )}
                  </TabCardForm>
                  <p className="text-xs text-muted-foreground">{t('applyNoticeHelp')}</p>
                </div>

                {/* r301 (board 83511d3b) — Cancel Approved Leave. `cancelApproved=1`, its own card like every card
                    here. Hidden for Emergency Leave, as backdating and advance notice are: the service reads
                    today's behaviour for it whatever is stored (cancelApprovedSettingOf). The three settings
                    under the switch post ONLY while it is ticked, so switching it off leaves them as they were
                    (dormant) and switching it back on restores them. */}
                {!isEmergencyType && (
                  <div className="mb-3 break-inside-avoid space-y-2 rounded-lg border border-border bg-background p-3">
                    <span className="text-sm font-medium text-foreground">{t('cancelApprovedSectionTitle')}</span>
                    <p className="text-xs text-muted-foreground">{t('cancelApprovedSectionHelp')}</p>
                    <TabCardForm kind="type" action={updateTypeAction} className="space-y-2">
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
                      {cancelApprovedOn ? (
                        <div className="space-y-2 border-l-2 border-border pl-3">
                          <label className="flex flex-wrap items-center gap-2 text-xs text-foreground">
                            {t('cancelApprovedNoticeBefore')}
                            <input
                              name="cancelNoticeDays"
                              type="number"
                              min="0"
                              max="365"
                              step="1"
                              defaultValue={cancelNoticeDays}
                              className={`${inputCls} w-20`}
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
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">{t('cancelApprovedOffNote')}</p>
                      )}
                    </TabCardForm>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
          </section>
        )}

        {/* ── 9fc1a7ab · Review & Activate (Leave Policy tab) ────────────────────────────────────────────
            The whole policy with its checks and a link to fix each, the last section of the page (69d66f90). Server-composed
            and read-only: it saves nothing, and its Activate button is its own form. */}
        {drawn('review') && (
          <section data-step-section="review" id={sectionId('review')} className="scroll-mt-2">
            <div id={`tab-review-${id}`} data-testid="leave-policy-review">
              {reviewSection}
            </div>
          </section>
        )}
        </div>
        <TabSaveBar />
        </TabSavePanel>
        )}

        {/* ── a32e894e Stage 1 · Payroll Impact (tab 5) ──────────────────────────────────────────────────────────
            Two cards, one Save. F39 "Send to payroll module" (`payrollImpact=1`) arrived here from Step 1 unchanged —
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
                <TabCardForm
                  kind="type"
                  key={paid ? 'paid' : 'unpaid'}
                  confirmFields={UNPAID_CONFIRM_FIELDS}
                  action={updateTypeAction}
                  className="space-y-2 rounded-lg bg-background p-3"
                >
                  <input type="hidden" name="id" value={id} />
                  {/* preserve the name — this form does not edit it */}
                  <input type="hidden" name="name" value={name} />
                  {/* marker: tells the action to touch the paid column (tri-state guard) */}
                  <input type="hidden" name="paidSetting" value="1" />
                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input type="checkbox" name="unpaid" defaultChecked={!paid} className="size-4 rounded border-border" />
                    {t('unpaidLeaveLabel')}
                  </label>
                </TabCardForm>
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
              {/* a32e894e Stage 3 — the pay items: its own form and Save, server-composed (no closure crosses). */}
              {payrollItemsSection ? <div>{payrollItemsSection}</div> : null}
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
 * The event simply carries no reason. "Keep this type's name from the AI" has its own form with its own
 * `aiSensitivity=1` marker; this form never carries that marker, so an identity save leaves the AI mark exactly as it
 * is (absent marker = column untouched). 808b50ea: its box is DRAWN here, under Name, but belongs to that other form
 * through the HTML `form` attribute, so `new FormData(thisForm)` never includes it.
 *
 * ⚠️ WHAT REPLACED THE RENAME TOGGLE. 3ac01b97 (owner-approved plan) moved this card's Save and Discard into the tab's
 * one save bar (tab-save.tsx): Save is greyed out until something on the tab changes, the bar counts the changed
 * cards, and a change to the Name or Code still opens the "Save changes?" confirmation before
 * anything is saved (`confirmFields`). Discard changes resets every field, the two pickers included.
 *
 * Layout: Name and Code side by side, the AI line under them; then Visual Appearance. The locked statutory code is a read-only input with NO `name`,
 * so it is never posted.
 */
function LeaveTypeIdentityForm({
  id,
  code,
  codeLocked,
  name,
  icon,
  color,
  aiSensitive,
  aiFormId,
  updateTypeAction,
}: {
  id: string;
  code: string;
  codeLocked: boolean;
  name: string;
  icon: string | null;
  color: string | null;
  /** 808b50ea — the stored AI name mark, and the id of the separate card form its box under Name posts with. */
  aiSensitive: boolean;
  aiFormId: string;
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
          {/* 808b50ea — "Keep this type's name from the AI", one line under Name. `form={aiFormId}` makes the box part
              of the AI card's own form (rendered beside this one), so this details card never posts it. Keyed on the
              stored mark so a save that changes it redraws the box from what is stored. */}
          <div data-testid="ai-sensitive-line" className="space-y-0.5 sm:col-span-2">
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                key={aiSensitive ? 'ai-on' : 'ai-off'}
                type="checkbox"
                name="aiSensitive"
                form={aiFormId}
                defaultChecked={aiSensitive}
                className="size-4 rounded"
              />
              {t('aiSensitiveLabel')}
            </label>
            <p className="pl-6 text-xs text-muted-foreground">{t('aiSensitiveHelp')}</p>
          </div>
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
