'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArchiveRestore, ChevronDown, Copy, Lock, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ORG_ASSIGNMENT_CRITERIA, type OrgAssignmentCriterionKey } from '@/core/leave-org-criteria';
import { STATUTORY_APPLY_SEEDED_CODES } from '@/lib/leave-statutory';
import { ELIGIBILITY_GENDERS, MARITAL_STATUSES } from '@/lib/person-vocabulary';
import { cn } from '@/lib/utils';
import { isStatutoryDayCountLeaveType } from '@/lib/leave-statutory';
import type { LeaveWorkspaceStep, LeaveWorkspaceView } from '@/lib/leave-configuration-tabs';
import { LEAVE_WORKSPACE_STEPS, leaveTypeStepHref, leaveWorkspaceStacked } from '@/lib/leave-configuration-tabs';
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
import { TabCardForm, TabSaveBar, TabSavePanel, TabSaveScope, type SaveLeaveTypeTab, type TabSaveScopeValue } from './tab-save';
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
 */

/** The five tabs, in walk order. THE KEYS ARE STORAGE KEYS (see the header's storage-key rule). */
export const TAB_KEYS = ['identity', 'eligibility', 'entitlement', 'application', 'approvers'] as const;
/** 2e1666ba rev 4 — the Leave Cycle values the dropdown offers (the service's closed set; no "Company default"). */
const LEAVE_CYCLE_CHOICES = ['c2c', 'a2a', 'a2c', 'event'] as const;
/** 9fc1a7ab — plus `review`, the Leave Policy tab's last step (Review & Activate), which has no card of its own to
 *  save and so is not one of the storage-keyed TAB_KEYS. Same union as lib/leave-configuration-tabs.ts's
 *  LeaveWorkspaceStep. */
export type TabKey = (typeof TAB_KEYS)[number] | 'review' | 'payroll';

/**
 * The RETIRED step / sub-step keys a stored `leaveTypeCards:<id>` payload may still hold, and the tab
 * each one's CONTENT now lives on. Without this an administrator who last used the old screen is snapped
 * back to tab 1 by the new one.
 *
 *  · `general`  → the old General step. Its Details and Leave Year Type sub-steps are tab 1; its Earning
 *                 and Carry Forward sub-steps moved to tab 3, so `generalSubStep` refines it below.
 *  · `ess`      → the old Condition step: Criteria is tab 2, Leave Application Rules is tab 4, so
 *                 `essSubStep` refines it below.
 *  · `entitlement` → the same content, the same name: the tables and Run Accrual are tab 3.
 *  · `custom`   → Custom Settings held the view configuration, visibility, placement and visual — tab 1.
 *  · `eligibility` → the step b8fcae73 retired. The old panel sent it to Entitlement because that is
 *                 where its per-company policy timeline went; that timeline no longer exists anywhere
 *                 (6e9a126e), so the honest destination is the tab that now answers the question its
 *                 name asks.
 *  · `workflow` → the Approval Workflow sub-step e4238594 removed. The old panel had nowhere to send it
 *                 and fell back to Details; tab 5 is where that question is answered now.
 */
const RETIRED_STEP_TO_TAB: Record<string, TabKey> = {
  general: 'identity',
  ess: 'eligibility',
  entitlement: 'entitlement',
  custom: 'identity',
  eligibility: 'eligibility',
};
const RETIRED_GENERAL_SUB_STEP_TO_TAB: Record<string, TabKey> = {
  details: 'identity',
  yearType: 'identity',
  earning: 'entitlement',
  // 0a9934e0 stage 1 — carry forward is set in Step 1 now.
  carry: 'identity',
  workflow: 'approvers',
};
const RETIRED_ESS_SUB_STEP_TO_TAB: Record<string, TabKey> = {
  criteria: 'eligibility',
  rules: 'application',
};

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

/** 5bd47b9c stage 2 — an always-open Step 1 section (A Basic Information, B Visual Appearance, C Leave Cycle). */
function Step1Section({ testId, title, children }: { testId: string; title: string; children: ReactNode }) {
  return (
    <section data-testid={testId} className="space-y-3 rounded-lg border border-border p-4">
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      {children}
    </section>
  );
}

/**
 * a32e894e Stage 1 — one step's panel. On a tab with step buttons each step is its own TabSavePanel (its own Save bar,
 * shown while its step is chosen). On the Basic Information tab (`stacked`) the three steps are drawn one after another
 * inside ONE TabSavePanel with one Save, so each step is a plain section here. Module level, so its identity is stable.
 */
function StepPanel({ stacked, tab, hidden, children }: { stacked: boolean; tab: string; hidden: boolean; children: ReactNode }) {
  if (stacked) return <div data-step-section={tab}>{children}</div>;
  return (
    <TabSavePanel tab={tab} hidden={hidden}>
      {children}
    </TabSavePanel>
  );
}

/** a32e894e Stage 1 — the Basic Information tab's one save panel around its three sections, or nothing elsewhere. */
function StackedPanel({ stacked, children }: { stacked: boolean; children: ReactNode }) {
  if (!stacked) return <>{children}</>;
  return (
    <TabSavePanel tab="identity">
      <div className="space-y-4">{children}</div>
      <TabSaveBar />
    </TabSavePanel>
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
  title,
  summary,
  children,
}: {
  testId: string;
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
      data-testid={testId}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      onInputCapture={() => setOpen(true)}
      onChangeCapture={() => setOpen(true)}
      className="group rounded-lg border border-border"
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

/** 0a9934e0 stage 1 — a setting that moved to Step 1, shown read-only where it used to be edited, with a way there.
 *  No input: a moved setting is edited in exactly one place. */
function MovedToStepOne({
  testId,
  label,
  value,
  note,
  editLabel,
  onEdit,
  editHref,
}: {
  testId: string;
  label: string;
  value: string;
  note: string;
  editLabel: string;
  onEdit: () => void;
  /** 9fc1a7ab — on the Leave Policy tab, Step 1 is on the Leave Type tab (another page): the button is a link there. */
  editHref?: string;
}) {
  return (
    <div data-testid={testId} className="mb-3 break-inside-avoid flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border bg-background p-3 text-xs">
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium text-foreground">{label}</p>
        <p className="text-foreground">{value}</p>
        <p className="text-muted-foreground">{note}</p>
      </div>
      {editHref ? (
        <Button asChild size="sm" variant="outline">
          <Link href={editHref} data-testid={`${testId}-edit`}>
            {editLabel}
          </Link>
        </Button>
      ) : (
        <Button type="button" size="sm" variant="outline" onClick={onEdit}>
          {editLabel}
        </Button>
      )}
    </div>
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
   * r270 (995387c6) — THE TAB THE URL ASKED FOR, and the only thing that outranks stored state.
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
  openTab?: LeaveWorkspaceStep;
  /**
   * 9fc1a7ab (Stage 1) — WHICH LEAVE CONFIGURATION TAB this workspace is drawn on. `type` (the Leave Type tab) shows
   * the leave type, Who is eligible and Who approves it; `policy` (the Leave Policy tab) shows the rules — cycle and
   * earning, rounding, carry forward and balance, application rules — and Review & Activate. Every card keeps its
   * own form, marker and writer; only the tab it is drawn on changed. Absent ⇒ all five steps, as before (the
   * component's own tests mount it that way).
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

  /** 9fc1a7ab — the steps this workspace tab draws, in walk order, and the one storage field it remembers its step
   *  in (the Leave Type and Leave Policy tabs share `leaveTypeCards:<id>`; each keeps its own field so neither moves
   *  the other's place). */
  // a32e894e — with no `view` (the component's own tests) every step is drawn, Payroll Impact's included.
  const steps: readonly LeaveWorkspaceStep[] = view ? LEAVE_WORKSPACE_STEPS[view] : [...TAB_KEYS, 'payroll'];
  /** a32e894e Stage 1 — the Basic Information tab: no step buttons, its steps one after another, one Save. */
  const stacked = view ? leaveWorkspaceStacked(view) : false;
  const storageField = view === 'policy' ? 'policyTab' : 'activeTab';
  const firstStep = steps[0] as LeaveWorkspaceStep;
  /** 9fc1a7ab × 0a9934e0 — Step 1 (with the leave cycle and the rules moved there) is drawn on the Leave Type tab only.
   *  On the Leave Policy tab a moved setting's "Edit in Step 1" opens it there, for this leave type. */
  const stepOneHref = view && !steps.includes('identity') ? leaveTypeStepHref(id, 'identity') : undefined;
  const [activeTab, setActiveTab] = useState<TabKey>(openTab && steps.includes(openTab) ? openTab : firstStep);
  /*
   * 3ac01b97 — CHANGES ARE KEPT UNTIL YOU LEAVE THE LEAVE TYPE. A tab used to be drawn only while it was the active
   * one, so switching away threw its unsaved edits away. A tab the administrator has left stays mounted, hidden, so
   * its edits survive a trip to another tab; the bar on every tab names the tabs that still hold unsaved changes.
   * Leaving the leave type (picking another one in the list) unmounts this whole component, which is where they go.
   * A tab never opened is still not drawn at all.
   */
  const [leftTabs, setLeftTabs] = useState<ReadonlySet<LeaveWorkspaceStep>>(() => new Set());
  const [unsaved, setUnsaved] = useState<Record<string, number>>({});
  // 5bd47b9c — the tabs whose last Save failed, for their step's marker.
  const [failedTabs, setFailedTabs] = useState<ReadonlySet<string>>(() => new Set());
  // 5bd47b9c — the rail's unsaved dot and "Leave without saving?" read this type's total.
  useReportLeaveTypeUnsaved(id, Object.values(unsaved).reduce((sum, n) => sum + n, 0));
  /** Bumped by a tab's "Discard changes": the tab's content is drawn again from what is stored. */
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
   * Hydration. The payload is the SAME `leaveTypeCards:<id>` the old panel writes, because both screens
   * are live until Round 5 and an administrator moving between them should land where they were.
   *
   * Order: this screen's own `activeTab` wins; failing that the retired keys are REMAPPED (never
   * ignored), most specific first — a `generalSubStep` of `earning` says tab 3 even though its step says
   * tab 1. Anything unrecognised leaves tab 1, which is the walk's first step.
   */
  useEffect(() => {
    // r270 — an explicit tab in the URL beats stored state. Without this early return the effect runs
    // after mount and puts the reader back on their remembered tab, which is exactly the silent
    // no-op the "Open scheme" link was repointed to avoid.
    if (openTab && steps.includes(openTab)) return;
    // 9fc1a7ab — a remembered step that this workspace tab does not draw is not a place to land: stay on its first.
    const show = (key: TabKey) => {
      if (steps.includes(key)) setActiveTab(key);
    };
    try {
      const raw = window.localStorage.getItem(`leaveTypeCards:${id}`);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, unknown> | null;
      if (!parsed || typeof parsed !== 'object') return;
      const stored = parsed[storageField];
      if (typeof stored === 'string' && (steps as readonly string[]).includes(stored)) {
        setActiveTab(stored as LeaveWorkspaceStep);
        return;
      }
      if (view === 'policy') return;
      if (typeof parsed.activeTab === 'string' && (TAB_KEYS as readonly string[]).includes(parsed.activeTab)) {
        show(parsed.activeTab as TabKey);
        return;
      }
      const step = typeof parsed.activeStep === 'string' ? parsed.activeStep : null;
      const generalSub = typeof parsed.generalSubStep === 'string' ? parsed.generalSubStep : null;
      const essSub = typeof parsed.essSubStep === 'string' ? parsed.essSubStep : null;
      if (step === 'general' && generalSub && RETIRED_GENERAL_SUB_STEP_TO_TAB[generalSub]) {
        show(RETIRED_GENERAL_SUB_STEP_TO_TAB[generalSub]);
        return;
      }
      if (step === 'ess' && essSub && RETIRED_ESS_SUB_STEP_TO_TAB[essSub]) {
        show(RETIRED_ESS_SUB_STEP_TO_TAB[essSub]);
        return;
      }
      if (step && RETIRED_STEP_TO_TAB[step]) {
        show(RETIRED_STEP_TO_TAB[step]);
        return;
      }
      // The pre-step accordion shape { key: boolean } — first open card wins, in step order.
      const firstOpen = Object.keys(RETIRED_STEP_TO_TAB).find((k) => parsed[k] === true);
      if (firstOpen) show(RETIRED_STEP_TO_TAB[firstOpen]);
    } catch {
      /* storage unavailable / malformed ⇒ default tab 1 */
    }
    // `steps`, `storageField` and `view` are fixed for the life of this mount (one workspace tab per page).
  }, [id, openTab]);

  // a32e894e — on the Basic Information tab every step is on the page, so a link naming one (Review & Activate's
  // "Fix", "Edit in Step 1") scrolls it into view instead of choosing it.
  useEffect(() => {
    if (!stacked || !openTab) return;
    const el = document.getElementById(`tab-${openTab}-${id}`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start' });
  }, [stacked, openTab, id]);

  /**
   * Persist. The stored payload is MERGED, never replaced: the old screen's `activeStep` /
   * `generalSubStep` / `essSubStep` are still live keys for as long as that screen exists, and
   * overwriting the object here would silently reset it to step 1 for anyone who goes back.
   */
  const selectTab = (key: LeaveWorkspaceStep) => {
    if (key !== activeTab) setLeftTabs((prev) => (prev.has(activeTab) ? prev : new Set(prev).add(activeTab)));
    setActiveTab(key);
    try {
      const raw = window.localStorage.getItem(`leaveTypeCards:${id}`);
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown> | null) : null;
      const base = parsed && typeof parsed === 'object' ? parsed : {};
      // 9fc1a7ab — each view remembers its own step: the Leave Policy tab under `policyTab`, so choosing a policy
      // step never moves the Leave Type tab (and the reverse).
      window.localStorage.setItem(
        `leaveTypeCards:${id}`,
        JSON.stringify(view === 'policy' ? { ...base, policyTab: key } : { ...base, activeTab: key }),
      );
    } catch {
      /* storage write blocked ⇒ the runtime switch still works, it is simply not remembered */
    }
  };

  const reportUnsaved = useCallback((tab: string, changed: number) => {
    setUnsaved((prev) => ((prev[tab] ?? 0) === changed ? prev : { ...prev, [tab]: changed }));
  }, []);
  const reportFailed = useCallback((tab: string, failed: boolean) => {
    setFailedTabs((prev) => {
      if (prev.has(tab) === failed) return prev;
      const next = new Set(prev);
      if (failed) next.add(tab);
      else next.delete(tab);
      return next;
    });
  }, []);
  const discardTab = (tab: string) => {
    setDiscards((prev) => ({ ...prev, [tab]: (prev[tab] ?? 0) + 1 }));
    // The three switches whose state lives up here rather than in a card go back to what is stored too.
    if (tab === 'identity') setCycleChoice(storedCycle);
    if (tab === 'application') {
      setApplyNoticeEnabled(!!customMessages?.applyNotice);
      setCancelApprovedOn(employeeCancelApproved);
    }
  };
  /** 9fc1a7ab — a step's name. On the Leave Policy tab the rules step and the application step are named for what
   *  they hold there; everywhere else the existing five names stand. */
  const stepLabel = (key: LeaveWorkspaceStep) =>
    view === 'policy' ? tTabs(`policyTab.${key}`) : tTabs(`tab.${key}`);
  /** a32e894e — the Save scope's tabs: the Basic Information tab saves as one (its first step's key); elsewhere one per
   *  step, Review & Activate excepted (it saves nothing). */
  const saveTabs = stacked
    ? [{ key: 'identity', label: tMapItem('leaveTypes') }]
    : steps.filter((key) => key !== 'review').map((key) => ({ key, label: stepLabel(key) }));
  /** 9fc1a7ab — where the attachment details are edited, named from the step the reader is on: the application step of
   *  this workspace when it draws one (step 4 of the five), otherwise its step on the Leave Policy tab. */
  const attachmentDetailsPlace = (() => {
    const own = steps.indexOf('application');
    if (own >= 0) return tTabs('step1Rules.fieldsPlaceStep', { n: own + 1, name: stepLabel('application') });
    return tTabs('step1Rules.fieldsPlaceOtherTab', {
      n: LEAVE_WORKSPACE_STEPS.policy.indexOf('application') + 1,
      name: tTabs('policyTab.application'),
      tab: tMapItem('leavePolicy'),
    });
  })();
  // Rebuilt each render, like the tabs' other props; the panels keep nothing that depends on its identity.
  const saveScope: TabSaveScopeValue = {
    leaveTypeId: id,
    saveTab: saveTabAction,
    tabs: saveTabs,
    unsaved,
    report: reportUnsaved,
    reportFailed,
    discard: discardTab,
    goTo: (tab) => selectTab(tab as LeaveWorkspaceStep),
  };
  /** Drawn: the active tab, and every tab the administrator has left (its edits are kept). Never a step this
   *  workspace tab does not show (9fc1a7ab). */
  // `activeTab` is always one of this view's steps and `leftTabs` only ever holds an earlier `activeTab`, so a step
  // of the other view is never drawn here.
  // a32e894e — on the Basic Information tab every step is drawn, and none is hidden.
  const drawn = (key: TabKey) => (stacked ? (steps as readonly string[]).includes(key) : key === activeTab || leftTabs.has(key));
  const hiddenStep = (key: TabKey) => !stacked && activeTab !== key;

  const tabBtn = (active: boolean) =>
    cn(
      'flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition-colors',
      active
        ? 'border-transparent bg-accent font-semibold text-accent-foreground'
        : 'border-border text-muted-foreground hover:bg-accent/60 hover:text-foreground',
    );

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
    <div id={`type-${id}`} className={cn('space-y-3 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col lg:gap-3 lg:space-y-0', archived && 'opacity-60')}>
      {/* 5bd47b9c stage 1 — on large screens the identity line and the five steps stay fixed above the form, which
          scrolls on its own between them and the save bar (sticky at the bottom of that scroll area). */}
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

      {/* The steps, numbered in the order the decisions are made. a32e894e Stage 1: not on the Basic Information tab
          (its steps are one page) nor on a tab of one step (Payroll Impact). */}
      {!stacked && steps.length > 1 ? (
      <ol aria-label={tTabs('tabsLabel')} className="flex flex-wrap items-center gap-1.5">
        {steps.map((key, i) => {
          const tabActive = activeTab === key;
          return (
            <li key={key} className="flex items-center gap-1.5">
              {i > 0 && <span aria-hidden className="hidden h-px w-3 bg-border sm:block" />}
              <button
                type="button"
                onClick={() => selectTab(key)}
                aria-current={tabActive ? 'step' : undefined}
                aria-controls={tabActive ? `tab-${key}-${id}` : undefined}
                className={tabBtn(tabActive)}
              >
                <span
                  aria-hidden
                  className={cn(
                    'flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] tabular-nums',
                    tabActive ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {i + 1}
                </span>
                {stepLabel(key)}
                {/* 5bd47b9c — a failed Save outranks unsaved changes; both are named for screen readers. */}
                {failedTabs.has(key) ? (
                  <span data-testid={`step-marker-failed-${key}`} className="size-2 shrink-0 rounded-full bg-destructive" title={tTabs('stepFailed')}>
                    <span className="sr-only">{tTabs('stepFailed')}</span>
                  </span>
                ) : (unsaved[key] ?? 0) > 0 ? (
                  <span data-testid={`step-marker-unsaved-${key}`} className="size-2 shrink-0 rounded-full bg-amber-500" title={tTabs('stepUnsaved')}>
                    <span className="sr-only">{tTabs('stepUnsaved')}</span>
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
      ) : null}
      </div>

      {/* 3ac01b97 — each tab is a TabSavePanel (its changed cards, and the bar's Save) inside one scope (which tabs hold
          unsaved changes). The panels below keep the tabs' original indentation so their content reads unchanged. */}
      <TabSaveScope value={saveScope}>
      <div data-testid="leave-type-scroll-body" className="space-y-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-1">
        {/* a32e894e Stage 1 — on the Basic Information tab the three steps below sit in ONE save panel, one after another,
            with one Save (StackedPanel); elsewhere it draws its children as they are. Keyed on the tab's discards so
            "Discard changes" redraws all three sections from what is stored. */}
        <StackedPanel key={`stacked-${stacked ? (discards.identity ?? 0) : 0}`} stacked={stacked}>
        {/* ── TAB 1 · The leave type ─────────────────────────────────────────────────────────────── */}
        {drawn('identity') && (
          <StepPanel key={`identity-${discards.identity ?? 0}`} stacked={stacked} tab="identity" hidden={hiddenStep('identity')}>
          <Card>
            <CardHeader>
              <CardTitle>{tTabs('tab.identity')}</CardTitle>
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

              {/* F8 — the leave year cycle. Its own form and its own `yearCycle=1` marker: the cycle is
                  decided BEFORE the rules that operate inside it, and it is a property of the type. */}
              <Step1Section testId="step1-leave-cycle" title={tTabs('step1Layout.cycleTitle')}>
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

              {/* bcf3c0ce (owner-approved plan) — Employee Visibility, Employee Tab Placement and Employee Leave
                  View Configuration are gone. Eligibility alone decides who sees and applies for the type, so
                  this one line of help (not a setting) points HR to where that is set. */}
              <p data-testid="employee-access-note" className="text-xs text-muted-foreground">
                {tTabs('employeeAccessNote')}
              </p>

              {/* 5bd47b9c stage 2 (owner-approved plan) — Step 1 in its final sections: A Basic Information and B Visual
                  Appearance (the identity form), C Leave Cycle, then the leave rules D-H as folding sections with a one-line
                  summary, I Payroll Impact folded (808b50ea removed J More Settings; its one setting is under Name). A fold opens by itself when a card inside changes or
                  reports a problem. 0a9934e0 stage 1 built D-H, in the plan's order. The settings MOVED here from tabs 3 and 4 (each keeps its own form, marker and
                  service path), so each is edited in one place; tabs 3 and 4 show a read-only line with "Edit in Step 1". */}
              <Step1Fold testId="step1-application-limits" title={tTabs('step1Rules.limitsTitle')} summary={limitsSummary}>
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

              {/* a32e894e Stage 2 — CARRY FORWARD LEFT THE LEAVE TYPE (owner decision, 21 December 2026): each entitlement
                  table has its own now. The section stays in its place with one line saying where it went; the form
                  (CarryPolicyForm, leave-type-sub-forms.tsx) is no longer mounted. The type's stored carry forward is
                  unchanged and keeps applying until HR confirms the type on the Entitlement tables tab. */}
              <Step1Fold testId="step1-carry-forward" title={tTabs('step1Rules.carryTitle')} summary={tTabs('step1Rules.carryInTablesSummary')}>
                <p data-testid="carry-in-tables-note" className="text-xs text-muted-foreground">
                  {tTabs('step1Rules.carryInTables', { current: carrySummary })}{' '}
                  {carryTablesHref ? (
                    <Link href={carryTablesHref} className="font-medium text-primary hover:underline">
                      {tTabs('step1Rules.carryInTablesLink')}
                    </Link>
                  ) : null}
                </p>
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
                <p className="text-xs text-muted-foreground">{tTabs('step1Rules.fieldsHelp', { place: attachmentDetailsPlace })}</p>
              </Step1Fold>

              {/* a32e894e Stage 1 — I Payroll Impact LEFT Step 1: "Send to payroll module" and Paid (as "Unpaid leave") are
                  the Payroll Impact tab now, after Employee Assignment. Same cards, markers and writers. */}

            </CardContent>
            {stacked ? null : <TabSaveBar />}
          </Card>
          </StepPanel>
        )}

        {/* ── TAB 2 · Who is eligible ────────────────────────────────────────────────────────────── */}
        {drawn('eligibility') && (
          <StepPanel key={`eligibility-${discards.eligibility ?? 0}`} stacked={stacked} tab="eligibility" hidden={hiddenStep('eligibility')}>
          <Card>
            <CardHeader>
              <CardTitle>{tTabs('tab.eligibility')}</CardTitle>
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
            {stacked ? null : <TabSaveBar />}
          </Card>
          </StepPanel>
        )}

        {/* ── TAB 3 · What they are entitled to ──────────────────────────────────────────────────── */}
        {drawn('entitlement') && (
          <TabSavePanel key={`entitlement-${discards.entitlement ?? 0}`} tab="entitlement" hidden={activeTab !== 'entitlement'}>
          <Card>
            <CardHeader>
              <CardTitle>{stepLabel('entitlement')}</CardTitle>
            </CardHeader>
            <CardContent id={`tab-entitlement-${id}`} className="space-y-4">
              <p className="text-xs text-muted-foreground">{view === 'policy' ? tTabs('policyTabHint.entitlement') : tTabs('tabHint.entitlement')}</p>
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
              {/* F9 — how days are earned, and how the figure is tidied. MOVED HERE from General setting:
                  this is the first half of "how many days" and the tables below are the second. */}
              <div className="space-y-1.5">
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
              {/* F10 — a32e894e Stage 2: carry forward is set on each entitlement table below (it had moved to Step 1 in
                  0a9934e0 stage 1). One read-only line says so; nothing to edit here. */}
              <p data-testid="carry-in-tables" className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{t('subStep.carry')}</span> · {tTabs('step1Rules.carryInTablesSummary')}
              </p>
              {/* F11 — the tables themselves and the rules that say who receives them, filtered to this
                  type. The SAME shared block the all-types screen mounts (IA §2.3), which also renders
                  this type's health finding. Each server-composed slot is the SOLE child of its wrapper:
                  two key-less page-created elements in one child array is a React key warning. */}
              <div>{entitlementTablesSection}</div>
              {/* F20 F21 F22 — the BALANCE rules. They were on the old Condition step's application-rule
                  grid; they are not application rules, they are what an application is measured against. */}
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
              {/* F12 — Run Earned Accrual USED TO MOUNT HERE (R64). 10b59703 moved it off the leave
                    type, because it processes entitlement rather than defining it, and r281 gave it a menu
                    row of its own; what sits last on this tab is the pointer to it, where the button was. */}
              <div>{accrualPointer}</div>
            </CardContent>
            <TabSaveBar />
          </Card>
          </TabSavePanel>
        )}

        {/* ── TAB 4 · How it is applied for ──────────────────────────────────────────────────────── */}
        {drawn('application') && (
          <TabSavePanel key={`application-${discards.application ?? 0}`} tab="application" hidden={activeTab !== 'application'}>
          <Card>
            <CardHeader>
              <CardTitle>{stepLabel('application')}</CardTitle>
            </CardHeader>
            <CardContent id={`tab-application-${id}`} className="space-y-4">
              <p className="text-xs text-muted-foreground">{tTabs('tabHint.application')}</p>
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
                    {/* 0a9934e0 stage 1 — Required / Optional for the attachment and the reason MOVED to Step 1's
                        Application Fields. These details apply when the attachment is Required there. */}
                    <MovedToStepOne testId="moved-attachment" label={tTabs('step1Rules.attachmentLabel')} value={requiresDocument ? tTabs('step1Rules.required') : tTabs('step1Rules.optional')} onEdit={() => selectTab('identity')} editHref={stepOneHref} editLabel={tTabs('step1Rules.movedEdit')} note={tTabs('step1Rules.movedNote')} />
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
                    <MovedToStepOne testId="moved-reason" label={tTabs('step1Rules.reasonLabel')} value={employeeRemarkRequired ? tTabs('step1Rules.required') : tTabs('step1Rules.optional')} onEdit={() => selectTab('identity')} editHref={stepOneHref} editLabel={tTabs('step1Rules.movedEdit')} note={tTabs('step1Rules.movedNote')} />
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

                {/* PR 575 — the Minimum days per application is edited in Step 1's Application Limits too; Review & Activate's
                    Application rules "Edit" opens this step, so the minimum is shown here with its way to Step 1. Emergency
                    Leave has no minimum. */}
                {code !== 'EMERGENCY' && (
                  <MovedToStepOne testId="moved-min-days" label={tTabs('step1Rules.minDaysLabel')} value={minDaysPerApplication == null ? tTabs('step1Rules.minDaysPlaceholder') : tTabs('step1Rules.valueDays', { n: minDaysPerApplication })} onEdit={() => selectTab('identity')} editHref={stepOneHref} editLabel={tTabs('step1Rules.movedEdit')} note={tTabs('step1Rules.movedNote')} />
                )}

                {/* F19 — 0a9934e0 stage 1: Maximum Consecutive Leave MOVED to Step 1's Application Limits. */}
                <MovedToStepOne testId="moved-max-consecutive" label={t('conditionStep.maxConsecutiveTitle')} value={maxConsecutiveSummary} onEdit={() => selectTab('identity')} editHref={stepOneHref} editLabel={tTabs('step1Rules.movedEdit')} note={tTabs('step1Rules.movedNote')} />

                {/* F16 — 0a9934e0 stage 1: backdating MOVED to Step 1's Application Timing. */}
                {code !== 'EMERGENCY' && (
                  <MovedToStepOne testId="moved-backdating" label={t('backdatingSectionTitle')} value={backdatingLimitDays == null ? tTabs('step1Rules.valueNotSet') : tTabs('step1Rules.valueDays', { n: backdatingLimitDays })} onEdit={() => selectTab('identity')} editHref={stepOneHref} editLabel={tTabs('step1Rules.movedEdit')} note={tTabs('step1Rules.movedNote')} />
                )}

                {/* F17 — 0a9934e0 stage 1: advance notice MOVED to Step 1's Application Timing. */}
                {code !== 'EMERGENCY' && (
                  <MovedToStepOne testId="moved-min-advance" label={t('advanceNoticeSectionTitle')} value={minAdvanceDays == null ? tTabs('step1Rules.valueNotSet') : tTabs('step1Rules.valueDays', { n: minAdvanceDays })} onEdit={() => selectTab('identity')} editHref={stepOneHref} editLabel={tTabs('step1Rules.movedEdit')} note={tTabs('step1Rules.movedNote')} />
                )}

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

                {/* F24 — 0a9934e0 stage 1: Day Type Inclusion MOVED to Step 1's Leave Duration Calculation. */}
                <MovedToStepOne testId="moved-day-type-inclusion" label={tTabs('step1Rules.durationTitle')} value={durationSummary} onEdit={() => selectTab('identity')} editHref={stepOneHref} editLabel={tTabs('step1Rules.movedEdit')} note={tTabs('step1Rules.movedNote')} />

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
            <TabSaveBar />
          </Card>
          </TabSavePanel>
        )}

        {/* ── TAB 5 · Who approves it ────────────────────────────────────────────────────────────── */}
        {drawn('approvers') && (
          <StepPanel key={`approvers-${discards.approvers ?? 0}`} stacked={stacked} tab="approvers" hidden={hiddenStep('approvers')}>
          <Card>
            <CardHeader>
              <CardTitle>{tTabs('tab.approvers')}</CardTitle>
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
            {stacked ? null : <TabSaveBar />}
          </Card>
          </StepPanel>
        )}

        </StackedPanel>

        {/* ── a32e894e Stage 1 · Payroll Impact (tab 5) ──────────────────────────────────────────────────────────
            Two cards, one Save. F39 "Send to payroll module" (`payrollImpact=1`) arrived here from Step 1 unchanged —
            it is still the only place it is edited. "Unpaid leave" is the leave type's Paid setting, shown the way
            round the reporter asked for, on its own card (`paidSetting=1`): ticked ⇒ paid = false ⇒ payroll counts the
            days taken as unpaid exactly as before (core/payroll.ts unpaidDaysByEmployment). A change still asks "Save
            changes?" first, as the Paid switch did, and the service's payroll lock checks still run. */}
        {drawn('payroll') && (
          <TabSavePanel key={`payroll-${discards.payroll ?? 0}`} tab="payroll" hidden={activeTab !== 'payroll'}>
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

        {/* ── 9fc1a7ab · Review & Activate (Leave Policy tab) ────────────────────────────────────────────
            The whole policy on one page with its checks and a link to fix each. Server-composed and read-only: it
            saves nothing, so it is not a TabSavePanel and has no save bar. */}
        {drawn('review') && (
          <div hidden={activeTab !== 'review'} id={`tab-review-${id}`} data-testid="leave-policy-review">
            {reviewSection}
          </div>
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
