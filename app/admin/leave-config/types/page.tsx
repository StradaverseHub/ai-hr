import type { ReactNode } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { listLeaveTypes, listCompanies, listLeaveTypeApplicationRules } from '@/core/read';
// r288 (686dc512) → r299 (3de1453a) — WHAT THE EARNED SWEEP IS ACTUALLY DECIDED ON, read from the engine that
// decides it: the earned-method family, and the ONE predicate for "Earned Accrual applies to this type"
// (Annual Leave, role first). r288 imported `STANDING_LEAVE_CODES` here; the reporter's rule ("only Annual
// Leave is subject to the Earned Accrual concept") retired that constant from the sweep. Imported on the
// SERVER and handed across as plain data — the editor is a client island and the engine module pulls the
// database in.
import { EARNED_METHODS, annualLeaveSwitchState, isEarnedAccrualType } from '@/core/leave';
import { eventCycleRefusedFor, isEarnedMethod } from '@/core/leave';
import { noBalanceRefusal } from '@/core/leave-no-balance';
import { leaveTypeHasNoBalance } from '@/lib/leave-entitlement-type';
import { annualLeaveTypeOf } from '@/lib/leave-type-role';
import { listAllProfileOptions } from '@/core/profile-options';
import type { LeaveRoundingMethod, RoundingBand } from '@/core/leave-compute';
import { ErrorBanner } from '@/components/ui';
import { LeaveTypeUnsavedGuard } from '@/components/leave-type-unsaved-guard';
import { leaveConfigScreenHref, type MappedLeaveConfigScreenId } from '@/components/leave-config-map';
// 9fc1a7ab (Stage 1) — Leave Configuration: this page draws every workspace step but the Entitlement Table.
// `/admin/leave-config/policy` renders it with the LEAVE_POLICY_VIEW mark (a symbol key no URL can carry), and everything
// below follows `view`.
import { LEAVE_POLICY_VIEW } from './leave-configuration-view';
import {
  LEAVE_PAYROLL_VIEW_PARAM,
  entitlementSelectionHref,
  leaveConfigTabHref,
  leaveReviewMovedHref,
  leaveTypeIdFrom,
  leaveTypeScreenHref,
  leaveTypeSetupMovedHref,
  leaveTypeViewFrom,
  leaveWorkspaceMovedHref,
  leaveWorkspaceSectionsFor,
  type LeaveWorkspaceSection,
  type LeaveWorkspaceView,
} from '@/lib/leave-configuration-tabs';
import { ENTITLEMENT_TEMPLATES } from '@/app/admin/_redirects';
import { followsReplacementCredit } from '@/packs/leave/service';
import { entitlementTableForRuleLineage } from '@/core/entitlement-template';
import { LeaveFollowUpJobs } from '@/components/leave/leave-follow-up-jobs';
import { LeaveTypeApprovalReadout, loadLeaveTypeApprovalReadout } from '../approval-readout';
import { LeaveTypeTabs, type LeaveTypeTabsData } from './leave-type-tabs';
import { leaveTypeMetadata, leaveTypeOfAddress, replacementSetupOf } from './leave-type-identity';
import type { ReplacementLeaveCardData } from './follow-replacement-credit';
import { SavedConditionsLine, savedConditions } from './eligibility-conditions';
import { checkFollowReplacementCreditAction, checkNoBalanceAction } from './leave-type-check-actions';
import { LeaveTypeListScreen } from './leave-type-list-screen';
import { noBalanceRefusalText } from './leave-type-refusals';
import { LeaveTypeScreenHeader } from './leave-type-screen-header';
import { LeaveTypeStepLinks } from './leave-type-steps';
import { LeaveTypeApprovalRules, type ApprovalRulesEditorData, type LeaveRuleRowData } from './approval-rules-editor';
import { LEAVE_APPROVAL_FALLBACK_CHAIN, leaveRuleCatalogue, leaveRuleEmployeeLabels, loadLeaveTypeRulesView } from '@/core/leave-approval-rules';
import { listApprovalTemplates } from '@/core/leave-approval-template';
import { leaveTypePayItems } from '@/core/leave-unpaid-pay-item';
import { tableCarryCardHref } from '../entitlement-tables/table-carry-card';
import { leaveRuleGroups } from '@/lib/leave-approval-rules';
import { approvalTemplateLabels } from '../approval-chains/labels';
import { levelsSummary } from '../approval-chains/page-data';
import {
  saveLeaveTypeTabAction,
  setLeaveHalfDayFullDeductionCompaniesAction,
  setLeaveTypeRulesAction,
  updateLeaveTypeAction,
} from '../../actions';

/**
 * a6fe37fc — LEAVE TYPES (`/admin/leave-config/types`). The screen this whole item is about.
 *
 * ⚠️ ROUND 5 (cutover) HAS HAPPENED: this IS the screen, and the one it replaced is GONE.
 * `app/admin/leave/entitlements/page.tsx` (731 lines) is an unguarded redirect stub pointing here and
 * `components/leave-type-panel.tsx` (3,367 lines) was DELETED with it — the four steps, the two
 * `SubStepBar` mountings and the six sub-step keys IA §1.2 names as the real subject of the complaint.
 * The leaveConfig screen key's canonical `href`, the sidebar fly-out's first row, the area map's
 * `leaveTypes` entry and the `ENTITLEMENTS` redirect constant all name this address now; the KEY itself
 * is untouched, so no tenant's stored grant for the area was dropped.
 *
 * WHAT IS DIFFERENT, and it is the whole item: the four steps and six sub-steps of the old panel are
 * FIVE TABS in the order the decisions are made — what the leave type is · who is eligible · what they
 * are entitled to · how it is applied for · who approves it (IA §2). Two settings move onto the type
 * because that is what they are: *Send to payroll module* from Payroll impact (tab 1) and *Per-date
 * approval* from General setting (tab 5). Both were editable in two places through Rounds 2–4, which was
 * the deliberate price of "something works at every point"; the cutover closes that window — *Per-date
 * approval* with this commit, *Send to payroll module* with Payroll impact's own.
 *
 * a32e894e revision 4 — TWO SCREENS, ONE ADDRESS. Without a leave type in the address this page is the LIST
 * (leave-type-list-screen.tsx), and nothing of the tabs is read. `?leaveType=<id>` is that leave type's own screen, on
 * each view this page draws; one header stands on all of them (leave-type-screen-header.tsx). The rail
 * that listed every leave type beside the tabs, and loaded all their panels, is gone.
 *
 * ⚠️ A SAVE MADE HERE LANDS HERE. The actions return to this leave type by its id in the address
 * (`leaveTypeScreenHref`; `okEntitlements` / `failEntitlements` in app/admin/_redirects.ts), so the screen that was being
 * configured is drawn again, with its message.
 *
 * ⚠️ TWO PAGE-LEVEL SURFACES IA §3.1's TABLE NEVER LISTED, AND THIS SCREEN NEARLY LOST (r258 fix pass).
 * Both landed BEFORE the design's baseline (main@0c01befc) and the 32-function table was written without
 * them, so the anti-drop guard — which is keyed to that table — could not see them go. They are carried
 * here and the table now lists them as F47 / F48:
 *   · the Employee Balances link (r242 3a3f5a2d), the way in the reporter went looking for;
 *   · the "allowing a negative balance with no limit" list (r126 9861b8a4), on the list of leave types.
 * The area map and the tour anchor came across with them, for the reasons at their sites below.
 *
 * WHAT IS NOT HERE, and where it IS (IA §3.1, none of it dropped):
 *   · nothing company-wide but Half-day deduction, which is a COMPANY rule and not a property of a leave type. It had a
 *     page of its own (Special Setting, r281) until a708233b put it under the half-day shift box in Allowed durations,
 *     beside that card's form and with its own Save (half-day-companies.tsx).
 *
 * ⚠️ WHAT CAME BACK, AND WHY IT IS DRAWN WHERE IT IS (r281, cdd7500b). SHARED LEAVE GROUPS is on this
 * screen again, at PAGE level, above the per-type workspace. It was taken off this screen at the cutover
 * because it sat INSIDE that workspace, where it read as a property of the selected leave type while a
 * group spans several; the reporter has since asked for it back here, and that reasoning decides the
 * mount POINT rather than the answer. Page level, not inside the workspace. The three actions moved with
 * it unchanged and return to this screen.
 *   · tab 5's read-only chain read-out is here, and the chain EDITOR is Approval chains.
 */
/** Which step of the bar each view of this page is. */
const STEP_OF_VIEW: Record<LeaveWorkspaceView, MappedLeaveConfigScreenId> = {
  type: 'leaveTypes',
  policy: 'leavePolicy',
  application: 'leaveApplicationRules',
  payroll: 'leavePayrollImpact',
};

export const generateMetadata = ({ searchParams }: { searchParams: Promise<{ leaveType?: string }> }) => leaveTypeMetadata(searchParams);

export default async function LeaveConfigTypesPage({
  searchParams,
}: {
  /** `editTemplate` / `editRule` opened a table or a benefit scheme here. Both are on the Entitlement Table step, and so
   *  is where they open now (4a310717). */
  searchParams: Promise<{
    error?: string;
    editTemplate?: string;
    editRule?: string;
    setup?: string;
    step?: string;
    edit?: string;
    /** a32e894e revision 4 — the leave type whose screen this is; without one the page is the list of leave types. */
    leaveType?: string;
    /** 9fc1a7ab — an older link that opens the Duplicate prompt of this leave type. */
    duplicate?: string;
    /** 9fc1a7ab — open this section of this leave type: older saved addresses. */
    openStep?: string;
    openType?: string;
    /** a32e894e Stage 1 — `?view=payroll` draws Payroll Impact from the same page; 565e61c4 — `?view=application` draws
     *  Application Rules. */
    view?: string;
    [LEAVE_POLICY_VIEW]?: true;
  }>;
}) {
  const s = await requireAdmin();
  const sp = await searchParams;
  // a32e894e Stage 1 / 565e61c4 — Payroll Impact and Application Rules are views of this page, picked by `?view=` (no new
  // route: the same requireAdmin above, the same leaveConfig permission). It only chooses what is drawn; it grants nothing.
  const view: LeaveWorkspaceView = sp[LEAVE_POLICY_VIEW] ? 'policy' : leaveTypeViewFrom(sp[LEAVE_PAYROLL_VIEW_PARAM]);
  /*
   * 9fc1a7ab — OLD ADDRESSES KEPT AS REDIRECTS. `?editTemplate=` / `?editRule=` opened a table, and a benefit scheme, where
   * the tables were drawn on the leave type (its "What they are entitled to" step, then Leave Policy). 4a310717: the tables
   * are on the Entitlement Table step only, so both open there: the table's own row, and for a scheme the employee
   * selection of the table it gives. A scheme that is gone opens the step, or every leave type's tables.
   */
  if (sp.editTemplate) {
    const row = encodeURIComponent(sp.editTemplate);
    redirect(
      leaveTypeIdFrom(sp.leaveType)
        ? `${leaveConfigTabHref(ENTITLEMENT_TEMPLATES, sp.leaveType, { table: sp.editTemplate })}#table-${row}`
        : `${ENTITLEMENT_TEMPLATES}?table=${row}#table-${row}`,
    );
  }
  if (sp.editRule) {
    const table = leaveTypeIdFrom(sp.editRule) ? await entitlementTableForRuleLineage(s, sp.editRule) : null;
    redirect(table ? entitlementSelectionHref(table.leaveTypeId, table.lineageId) : leaveConfigTabHref(ENTITLEMENT_TEMPLATES, sp.leaveType));
  }
  // 69d66f90 Stage 1 — AN OLD STEP ADDRESS OPENS THE PAGE THAT DRAWS THAT SECTION NOW, same leave type, and scrolls to it:
  // a section that moved to Leave Policy, and those that left it (4a310717: the tables and carry forward; 565e61c4: the
  // application rules). Nothing is read before this, and the destination is guarded by the same requireAdmin.
  const placeType = leaveTypeIdFrom(sp.openType ?? sp.leaveType);
  if (placeType && sp.openStep === 'carry') redirect(tableCarryCardHref(placeType));
  const moved = leaveWorkspaceMovedHref(view, placeType, sp.openStep);
  if (moved) redirect(moved);
  // 565e61c4 — Review & Activate is gone: its saved addresses open Basic Information.
  const reviewMoved = leaveReviewMovedHref({ view: sp[LEAVE_PAYROLL_VIEW_PARAM], leaveType: placeType, error: sp.error });
  if (reviewMoved) redirect(reviewMoved);
  // ef42c78b — the three-step set-up of a new leave type (16282297 phase B) is retired: a new leave type opens on these
  // same screens. An address of the old set-up opens the screen that holds its step now.
  const setupMoved = view === 'type' ? leaveTypeSetupMovedHref(sp) : null;
  if (setupMoved) redirect(setupMoved);
  // a32e894e revision 4 — WHICH LEAVE TYPE. `openType` and `duplicate` name one on older links. Asked for before anything
  // else is read: an address that names none, or one that no longer exists, is the list, which reads its own rows only.
  const asked = [sp.leaveType, sp.openType, sp.duplicate].find((value) => leaveTypeIdFrom(value));
  const type = await leaveTypeOfAddress(asked);
  if (!type) return <LeaveTypeListScreen s={s} error={sp.error} notFound={!!(sp.leaveType || asked)} />;
  // ea12f4c1 — a No Balance leave type has no Leave Policy: the address opens Basic Information.
  if (view === 'policy' && type.noBalance) redirect(leaveTypeScreenHref(type.id, 'type', { error: sp.error }));

  const { error } = sp;
  const t = await getTranslations('admin.leave');

  // 10b59703 — the job-grade list LEFT this read with Run earned accrual, whose scope selector was its
  // only consumer here; Generate Entitlement reads it for the dialog now (generate/page.tsx).
  // a708233b — Application Rules sets Half-day deduction, the company setting, so it reads the companies this administrator
  // manages (what the save may change) in place of every company: nothing else on that view names one.
  // 50d9b809 — `sharedGroups` LEFT this destructure WITH the editor it fed (Leave Settings › Shared Leave
  // Groups reads its own catalogue now). Name and element left together, so no later slot shifts.
  const [types, companies, applicationRules] = await Promise.all([
    listLeaveTypes(s, { includeArchived: true }),
    listCompanies(s, { adminOnly: view === 'application' }),
    // 0a9934e0 stage 1 — each type's minimum days per application and whether it has applications (one statement).
    listLeaveTypeApplicationRules(s),
  ]);
  // The one leave type this screen draws. The others are read with it because its settings name them (whose balance it
  // may take, which one is the active Annual Leave). Deleted between the two reads: the list says so.
  const lt = types.find((x) => x.id === type.id);
  if (!lt) return <LeaveTypeListScreen s={s} notFound />;
  const applicationRule = applicationRules.find((r) => r.id === lt.id);
  // d5444f97 — the Payroll Impact tab's pay items: what this leave type names and what may be chosen. Payroll view only.
  const payItems = view === 'payroll' ? await leaveTypePayItems(s, lt.id) : undefined;
  // e0a606e2 — no AI name mark read here: "Keep this type's name from the AI" left this screen (the mark stays stored).

  /**
   * r299 (3de1453a) — THE TENANT'S ACTIVE ANNUAL LEAVE, READ FROM ITS OWN ROWS.
   *
   * ⚠️ NOT HARDCODED, and that is the load-bearing part. "Your Annual Leave is *Annual Leave" names whatever
   * the tenant typed. The engine's own `type_not_swept` exit reads the same rows with the same filter
   * (`isEarnedAccrualType` AND not archived) and the same A–Z order, and so does Run Earned Accrual.
   *
   * DERIVED FROM THE READ THIS PAGE ALREADY MAKES — `types` is every leave type including the archived ones,
   * each carrying `role` — so the switch facts below cost no query. Archived rows are excluded because the
   * sweep excludes them and so does the "only one active Annual Leave" rule. On the reporting account this
   * is EMPTY until they switch "*Annual Leave" on.
   */
  const activeAnnualLeave = types
    .filter((x) => !x.archivedAt && isEarnedAccrualType(x))
    .map((x) => ({ id: x.id, name: x.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  /** The engine's earned-method family, handed over verbatim rather than respelled in the editor. */
  const earnedMethods = [...EARNED_METHODS];

  // ea12f4c1 — Entitlement Type, on Basic Information. Why this leave type can never be No Balance, by the rule the save asks;
  // and, for one that is, its saved conditions in words. The organisation choices are read only to name them.
  const noBalance = leaveTypeHasNoBalance(lt);
  const refusal =
    view === 'type' && !noBalance ? noBalanceRefusal(lt, types.filter((x) => x.balanceSourceTypeId === lt.id).map((x) => x.name)) : null;
  const noBalanceRefused = refusal ? await noBalanceRefusalText(refusal) : null;
  const conditions =
    view === 'type' && noBalance && (lt.eligibility || lt.probationEligibility) ? await savedConditions(lt, await listAllProfileOptions(s)) : [];
  const companyOptions = companies.map((c) => ({ id: c.id, name: c.name }));

  // b3a88b4c — "Follow RL Credit", and whether Replacement Leave still has settings of its own to show; null for any other
  // type. A setting that still acts is shown whatever the box says: a table that gives days, an earning method that keeps
  // the type from being made active, a negative balance or a shared balance the application check still uses.
  const setup = await replacementSetupOf(type);
  const ownTables = !!setup && setup.tables.length > 0;
  const replacement: ReplacementLeaveCardData | null = setup && {
    follows: setup.follows,
    inUse: setup.inUse,
    companies: setup.companies,
    tables: setup.tables.map((x) => ({
      ...x,
      href: `${leaveConfigTabHref(ENTITLEMENT_TEMPLATES, lt.id, { table: x.lineageId })}#table-${x.lineageId}`,
    })),
    configurationHref: leaveConfigScreenHref('leaveCreditRules'),
    shows: {
      tables: ownTables,
      earning: ownTables || (!setup.follows && isEarnedMethod(lt.accrualMethod)),
      negativeBalance: ownTables || lt.allowNegativeBalance === true,
      balanceSource: ownTables || lt.balanceSourceTypeId != null,
    },
  };

  /**
   * a6fe37fc ROUND 4 — TAB 5's READ-OUT. `loadLeaveTypeApprovalReadout` (../approval-readout.tsx owns what it reads)
   * takes the tenant's active approval rules in ONE `loadApprovalRuleSet` call; the leave type's answer is then
   * `decideApproval` over that set, in memory (core/leave-approval-policy.ts's `ApprovalRuleSet` note).
   */
  // 9fc1a7ab — "Who approves it" is a Leave Type tab step; the Leave Policy tab does not read the approval rules.
  // On the Leave Policy tab `active: true` with no rules stands in, so neither the read-out nor the rules are read.
  const rulesView: Awaited<ReturnType<typeof loadLeaveTypeRulesView>> =
    view === 'type'
      ? await loadLeaveTypeRulesView(s)
      : { active: true, rulesByLeaveType: new Map(), adminCompanyIds: [], cutover: null };
  // After the conversion the old assignments are archived and decide nothing: the read-out is not read.
  const approvalReadout = rulesView.active ? null : await loadLeaveTypeApprovalReadout(s, companyOptions);
  // a32e894e Stage 1 — Who approves it is drawn on first paint, so the read-out is rendered here, already resolved, rather
  // than handed down as an async server element inside a prop. `LeaveTypeApprovalReadout` only awaits its translations.
  const approvalReadoutNode: ReactNode = approvalReadout
    ? await LeaveTypeApprovalReadout({ data: approvalReadout, leaveTypeId: lt.id })
    : null;
  /**
   * d2736b4c part 2 — TAB 5's PRIORITY RULES: one read of the current rules and the cutover; after the conversion, one
   * catalogue read, one template read and one read of the employees this leave type's rules name.
   */
  const leaveTypeRules = rulesView.rulesByLeaveType.get(lt.id) ?? [];
  let rulesData: ApprovalRulesEditorData | null = null;
  if (view === 'type' && rulesView.active) {
    const namedEmployees = leaveTypeRules.flatMap((r) => leaveRuleGroups(r.criteria).flatMap((g) => g.employeeIds ?? []));
    const [catalogue, templates, employees, approvalLabels] = await Promise.all([
      leaveRuleCatalogue(s),
      listApprovalTemplates(s),
      leaveRuleEmployeeLabels(s, namedEmployees),
      approvalTemplateLabels(),
    ]);
    const words = approvalLabels.words;
    rulesData = {
      ...catalogue,
      active: true,
      adminCompanyIds: rulesView.adminCompanyIds,
      templates: templates.map((x) => ({ id: x.id, name: x.name, active: x.active, isTenantDefault: x.isTenantDefault,
        summary: levelsSummary(x, approvalLabels.kindLabels, words, () => null) })),
      employees,
      fallbackSummary: levelsSummary({ levels: [...LEAVE_APPROVAL_FALLBACK_CHAIN] }, approvalLabels.kindLabels, words, () => null),
      previewLabels: approvalLabels.preview,
    };
  }
  const ruleRows: LeaveRuleRowData[] = leaveTypeRules.map((r) => ({ lineageId: r.lineageId, version: r.version, priority: r.priority,
    companyIds: r.companyIds, criteria: r.criteria, minDays: r.minDays, maxDays: r.maxDays, templateId: r.templateId }));
  /**
   * 10b59703 — RUN EARNED ACCRUAL LEFT THIS TAB. It runs a calculation across employees, so by the
   * reporter's rule for that round it sits with the other run actions rather than inside a leave type's
   * configuration. R64 (7b945408 + 962077a8) had tucked it in here at the reporter's earlier request;
   * the plan says so and offers reject-and-say-so. What stays in the slot is a one-line pointer,
   * resolved through the map so it and the submenu cannot disagree about where the tool is.
   * Server-composed, like every other slot: a plain rendered node crosses the boundary.
   *
   * r281 (09386e29) — THE POINTER'S TARGET MOVED WITH THE TOOL, AND THE SENTENCE MOVED WITH THE TARGET.
   * The tool is a fly-out row and a page of its own now (it was filed under Generate Entitlement, the one
   * operation it must not be confused with). Repointing the href alone would have left a caption reading
   * "…is under Generate Entitlement" while opening somewhere else — the r270 defect, arriving by the
   * fix's own door — so `accrualMovedPointer` was reworded in all six catalogues in the same commit. It
   * no longer names a parent screen at all, because the menu now carries the tool's own name: a pointer
   * that names a location is a second signpost to keep in step, and this one has already gone stale once.
   */
  // 9fc1a7ab — drawn on the Leave Policy tab only (it sits in the entitlement step).
  const accrualPointer = view === 'policy' && (
    <p className="border-t border-border pt-3 text-xs text-muted-foreground">
      <Link href={leaveConfigScreenHref('earnedAccrual')} className="font-medium text-primary hover:underline">
        {t('entitlementStep.accrualMovedPointer')} →
      </Link>
    </p>
  );

  // 69d66f90 — a link names a section of this tab, or a place inside one (`?openStep=`); the page scrolls to it.
  const openStep: LeaveWorkspaceSection | undefined =
    sp.openStep && (leaveWorkspaceSectionsFor(view) as readonly string[]).includes(sp.openStep)
      ? (sp.openStep as LeaveWorkspaceSection)
      : undefined;

  const data: LeaveTypeTabsData = {
    id: lt.id,
    name: lt.name,
    code: lt.code,
    description: lt.description ?? null,
    paid: lt.paid,
    entitlementType: noBalance ? 'none' : 'balance',
    noBalanceRefused,
    durations: (lt.durations as string[] | null) ?? null,
    requiresDocument: lt.requiresDocument,
    mandatoryAfterDays: lt.mandatoryAfterDays ?? null,
    allowedMimeTypes: (lt.allowedMimeTypes as string[] | null) ?? null,
    maxDocBytes: lt.maxDocBytes,
    employeeRemarkRequired: lt.employeeRemarkRequired,
    hrRemarkRequired: lt.hrRemarkRequired,
    backdatingLimitDays: lt.backdatingLimitDays ?? null,
    // numeric() columns arrive as strings from the driver — Number() them, or the number
    // inputs round-trip a string and the tri-state comparisons in the action misread them.
    maxDaysPerLeaveYear: lt.maxDaysPerLeaveYear == null ? null : Number(lt.maxDaysPerLeaveYear),
    maxDaysPeriod: lt.maxDaysPeriod ?? null,
    maxConsecutiveDays: lt.maxConsecutiveDays == null ? null : Number(lt.maxConsecutiveDays),
    maxConsecutiveUnit:
      lt.maxConsecutiveUnit === 'working_days' || lt.maxConsecutiveUnit === 'calendar_days'
        ? lt.maxConsecutiveUnit
        : null,
    minAdvanceDays: lt.minAdvanceDays ?? null,
    minAdvanceDayType:
      lt.minAdvanceDayType === 'working_days' || lt.minAdvanceDayType === 'calendar_days'
        ? lt.minAdvanceDayType
        : null,
    customMessages: (lt.customMessages as Record<string, string> | null) ?? null,
    dayTypeInclusion: (lt.dayTypeInclusion as Record<string, boolean> | null) ?? null,
    color: lt.color ?? null,
    icon: lt.icon ?? null,
    leaveUnit: lt.leaveUnit ?? 'day',
    yearCycleOverride: lt.yearCycleOverride ?? null,
    // 2e1666ba Part 3 — the Event / Lifetime Quota (NULL unless the cycle is 'event').
    eventDaysPerEvent: lt.eventDaysPerEvent == null ? null : Number(lt.eventDaysPerEvent),
    eventMaxEvents: lt.eventMaxEvents ?? null,
    eventMaxTotalDays: lt.eventMaxTotalDays == null ? null : Number(lt.eventMaxTotalDays),
    // The statutory refusal is the engine's own predicate (role first, then the seeded code).
    eventCycleRefused: eventCycleRefusedFor(lt),
    role: lt.role ?? null,
    counting: lt.counting ?? 'working_days',
    // 0a9934e0 stage 1 — the minimum, and the lock on the counting choice once applications exist.
    minDaysPerApplication: applicationRule?.minDaysPerApplication == null ? null : Number(applicationRule.minDaysPerApplication),
    hasApplications: applicationRule?.hasApplications === true,
    // c3d7050f: the half-day shift rule.
    halfShiftFullDeduction: applicationRule?.halfShiftFullDeduction === true,
    perDateApproval: lt.perDateApproval ?? false,
    duplicateApplicationPolicy: lt.duplicateApplicationPolicy ?? null,
    // A plain array of plain objects — serialisable, so it may cross the boundary.
    overrideRules: lt.overrideRules ?? null,
    allowNegativeBalance: lt.allowNegativeBalance ?? false,
    maxNegativeBalance: lt.maxNegativeBalance == null ? null : Number(lt.maxNegativeBalance),
    balanceSourceTypeId: lt.balanceSourceTypeId ?? null,
    allowUnpaidLeave: lt.allowUnpaidLeave ?? false,
    // r301 (83511d3b) — the Cancel Approved Leave card.
    employeeCancelApproved: lt.employeeCancelApproved ?? false,
    cancelNoticeDays: lt.cancelNoticeDays ?? 0,
    cancelAutoApprove: lt.cancelAutoApprove ?? false,
    cancelNotify: lt.cancelNotify ?? false,
    sendToPayroll: lt.sendToPayroll ?? false,
    rules: {
      accrualMethod: lt.accrualMethod ?? null,
      accrualDay: lt.accrualDay ?? null,
      // An ISO STRING rather than the Date the column holds: a plain string is unambiguously
      // serialisable across the server/client boundary, and the tabs only ask whether it is null.
      accrualUnconfigured: lt.accrualUnconfigured ? lt.accrualUnconfigured.toISOString() : null,
      carryForwardEnabled: lt.carryForwardEnabled ?? null,
      carryForwardMax: lt.carryForwardMax == null ? null : Number(lt.carryForwardMax),
      carryForwardPercent:
        lt.carryForwardPercent == null ? null : Number(lt.carryForwardPercent),
      carryForwardExpiryMode: (lt.carryForwardExpiryMode as 'date' | 'months' | null) ?? null,
      carryForwardExpiryMonths: lt.carryForwardExpiryMonths ?? null,
      carryForwardExpiryMonth: lt.carryForwardExpiryMonth ?? null,
      carryForwardExpiryDay: lt.carryForwardExpiryDay ?? null,
      carryForwardIncludeEarned: lt.carryForwardIncludeEarned ?? null,
      roundingMethod: (lt.roundingMethod as LeaveRoundingMethod | null) ?? null,
      roundingThreshold: lt.roundingThreshold == null ? null : Number(lt.roundingThreshold),
      // jsonb — a plain array of plain objects, which is the only kind of prop a server
      // component may hand a client one. The editor validates the shape itself.
      roundingBands: (lt.roundingBands as RoundingBand[] | null) ?? null,
      // 845903a3 (r313) — the Entitlement rounding rule, loaded the same way so the editor
      // opens on what is stored rather than on an empty table that a save would then clear.
      entitlementRoundingMethod: (lt.entitlementRoundingMethod as LeaveRoundingMethod | null) ?? null,
      entitlementRoundingThreshold:
        lt.entitlementRoundingThreshold == null ? null : Number(lt.entitlementRoundingThreshold),
      entitlementRoundingBands: (lt.entitlementRoundingBands as RoundingBand[] | null) ?? null,
      maxBalanceDays: lt.maxBalanceDays == null ? null : Number(lt.maxBalanceDays),
    },
  };

  // 5bd47b9c stage 1 — on large screens the page is a column the height of the window's content area: the header and its
  // tabs stay, and the leave type's tab fills the rest and scrolls on its own above its save bar. Narrower screens scroll
  // as one page. a32e894e revision 4 — the guard wraps all of it, so the back link, the tabs, the header's controls and
  // the browser's Back button all ask before unsaved changes are lost.
  return (
    <LeaveTypeUnsavedGuard key={`${view}-${lt.id}`}>
      <div className="space-y-6 lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:gap-3 lg:space-y-0 lg:overflow-hidden lg:pb-3">
        <LeaveTypeScreenHeader
          type={type}
          current={STEP_OF_VIEW[view]}
          duplicateNow={sp.duplicate === lt.id}
          fill
        />
        <ErrorBanner message={error} />
        <LeaveFollowUpJobs session={s} compact />
        <div className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
          <LeaveTypeTabs
            type={data}
            /* r288 → r299 — a plain object of strings and string arrays, every field decided here by the
               engine's own predicate. Serialisable, so it may cross into the client island
               (test/server-client-boundary.test.ts). */
            sweep={{
              leaveTypeName: lt.name,
              annualSwitch: annualLeaveSwitchState(lt),
              otherAnnualLeaveTypeNames: activeAnnualLeave.filter((a) => a.id !== lt.id).map((a) => a.name),
              earnedMethods,
            }}
            /* The candidates THIS type may point at: exclude self, exclude archived, and exclude any
               type that already borrows — the service refuses chains, so offering one would only
               produce a rejected save. */
            balanceSourceOptions={types
              .filter((x) => x.id !== lt.id && !x.archivedAt && x.balanceSourceTypeId == null)
              // b3a88b4c — days that come only from credits are not shared (the service refuses it).
              .filter((x) => !followsReplacementCredit(x, s))
              // ea12f4c1 — a leave type that is given no days has none to share.
              .filter((x) => !leaveTypeHasNoBalance(x))
              .map((x) => ({ id: x.id, name: x.name }))}
            /* 9fc1a7ab — each tab draws (and so renders on the server) only its own steps' nodes. */
            view={view}
            /* The section an older saved address named. */
            openTab={openStep}
            accrualPointer={accrualPointer}
            halfDayCompanies={view === 'application'
              ? companies.map((c) => ({ id: c.id, name: c.name, on: c.leaveHalfDayFullDeduction }))
              : undefined}
            saveHalfDayCompaniesAction={setLeaveHalfDayFullDeductionCompaniesAction}
            payItems={payItems}
            isAnnualLeave={annualLeaveTypeOf(types)?.id === lt.id}
            /* a6fe37fc Round 4 — tab 5's read-out, sliced per type from the ONE rule set read
               above. Server-composed and handed across the boundary as a rendered node: no closure
               crosses it (r123). */
            approvalReadoutSection={view === 'type' &&
              /* d2736b4c part 2 — before the conversion: the read-out plus the conversion card; after it: the
                 leave type's editable priority rules (approval-rules-editor.tsx). */
              <LeaveTypeApprovalRules
                leaveTypeId={lt.id}
                rules={ruleRows}
                data={rulesData ?? { active: false } as ApprovalRulesEditorData}
                readout={approvalReadoutNode}
              />
            }
            replacement={replacement}
            checkFollowAction={checkFollowReplacementCreditAction}
            conditionsLine={conditions.length > 0 ? await SavedConditionsLine({ conditions }) : null}
            checkNoBalanceAction={checkNoBalanceAction}
            updateTypeAction={updateLeaveTypeAction}
            setTypeRulesAction={setLeaveTypeRulesAction}
            saveTabAction={saveLeaveTypeTabAction}
          />
        </div>
        {/* ef42c78b — Back and Next, at the foot of every step. */}
        <LeaveTypeStepLinks
          type={type}
          current={STEP_OF_VIEW[view]}
          hint={view === 'policy'}
          className="lg:shrink-0"
        />
      </div>
    </LeaveTypeUnsavedGuard>
  );
}
