import type { ReactNode } from 'react';
import { buildOrgEligibilityOptions } from '@/lib/leave-org-eligibility-options';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { listLeaveTypes, listCompanies, listLeaveTypeApplicationRules } from '@/core/read';
import { readTypeSensitivity } from '@/core/ai-sensitivity';
// r288 (686dc512) → r299 (3de1453a) — WHAT THE EARNED SWEEP IS ACTUALLY DECIDED ON, read from the engine that
// decides it: the earned-method family, and the ONE predicate for "Earned Accrual applies to this type"
// (Annual Leave, role first). r288 imported `STANDING_LEAVE_CODES` here; the reporter's rule ("only Annual
// Leave is subject to the Earned Accrual concept") retired that constant from the sweep. Imported on the
// SERVER and handed across as plain data — the editor is a client island and the engine module pulls the
// database in.
import { EARNED_METHODS, annualLeaveSwitchState, isEarnedAccrualType } from '@/core/leave';
import { eventCycleRefusedFor, isEarnedMethod } from '@/core/leave';
import { listAllProfileOptions } from '@/core/profile-options';
import type { LeaveRoundingMethod, RoundingBand } from '@/core/leave-compute';
import { ErrorBanner } from '@/components/ui';
import { LeaveTypeUnsavedGuard } from '@/components/leave-type-unsaved-guard';
import {
  EntitlementTablesBlock,
  loadEntitlementTablesData,
} from '../../leave/entitlements/templates/entitlement-tables-block';
import { leaveConfigScreenHref } from '@/components/leave-config-map';
// 9fc1a7ab (Stage 1) — Leave Configuration: this page draws BOTH workspace tabs. `/admin/leave-config/policy` renders
// it with the LEAVE_POLICY_VIEW mark (a symbol key no URL can carry), and everything below follows `view`.
import { LEAVE_POLICY_VIEW } from './leave-configuration-view';
import {
  LEAVE_PAYROLL_VIEW_PARAM,
  LEAVE_PAYROLL_VIEW_VALUE,
  LEAVE_POLICY_HREF,
  employeeCoverageHref,
  leaveConfigTabHref,
  leavePolicyPlaceFor,
  leavePolicySectionHref,
  leaveTypeIdFrom,
  leaveTypeScreenHref,
  leaveTypeSetupMovedHref,
  leaveWorkspaceMovedHref,
  leaveWorkspaceSectionsFor,
  type LeaveWorkspaceSection,
} from '@/lib/leave-configuration-tabs';
import { ENTITLEMENT_TEMPLATES } from '@/app/admin/_redirects';
import { leavePolicyFindings, type LeavePolicyStep } from '@/core/leave-policy-review';
import { leaveTypeConfigHealth } from '@/lib/leave-config-health';
import { followsReplacementCredit } from '@/packs/leave/service';
import { leaveTypeIdForRuleLineage } from '@/core/entitlement-template';
import { LeavePolicyReview } from '../policy/policy-review';
import { LeaveFollowUpJobs } from '@/components/leave/leave-follow-up-jobs';
import { LeaveTypeApprovalReadout, loadLeaveTypeApprovalReadout } from '../approval-readout';
import { LeaveTypeTabs, type LeaveTypeTabsData } from './leave-type-tabs';
import { leaveTypeMetadata, leaveTypeOfAddress, replacementSetupOf } from './leave-type-identity';
import type { ReplacementLeaveCardData } from './follow-replacement-credit';
import { checkFollowReplacementCreditAction } from './leave-type-check-actions';
import { LeaveTypeListScreen } from './leave-type-list-screen';
import { LeaveTypeScreenHeader } from './leave-type-screen-header';
import { LeaveTypeStepLinks } from './leave-type-steps';
import { LeaveTypeApprovalRules, type ApprovalRulesEditorData, type LeaveRuleRowData } from './approval-rules-editor';
import { LEAVE_APPROVAL_FALLBACK_CHAIN, leaveRuleCatalogue, leaveRuleEmployeeLabels, loadLeaveTypeRulesView } from '@/core/leave-approval-rules';
import { listApprovalTemplates } from '@/core/leave-approval-template';
import { listUnpaidPayItemChoices } from '@/core/leave-unpaid-pay-item';
import { PayrollImpactItems } from './payroll-impact-items';
import { tableCarryCardHref } from '../entitlement-tables/table-carry-card';
import { leaveRuleGroups } from '@/lib/leave-approval-rules';
import { approvalTemplateLabels } from '../approval-chains/labels';
import { levelsSummary } from '../approval-chains/page-data';
import {
  archiveLeaveTypeAction,
  saveLeaveTypeTabAction,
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
 * each of the three views this page draws; one header stands on all five tabs (leave-type-screen-header.tsx). The rail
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
 *   · the company-wide Half-Day Deduction card is a COMPANY rule, not a property of a leave type —
 *     which is why it used to be drawn once per leave type. It went to Company rules at the cutover and
 *     to the Special Setting row at the reporter's request (r281, a73d1e14).
 *
 * ⚠️ WHAT CAME BACK, AND WHY IT IS DRAWN WHERE IT IS (r281, cdd7500b). SHARED LEAVE GROUPS is on this
 * screen again, at PAGE level, above the per-type workspace. It was taken off this screen at the cutover
 * because it sat INSIDE that workspace, where it read as a property of the selected leave type while a
 * group spans several; the reporter has since asked for it back here, and that reasoning decides the
 * mount POINT rather than the answer. Page level, not inside the workspace. The three actions moved with
 * it unchanged and return to this screen.
 *   · tab 5's read-only chain read-out is here, and the chain EDITOR is Approval chains.
 */
export const generateMetadata = ({ searchParams }: { searchParams: Promise<{ leaveType?: string }> }) => leaveTypeMetadata(searchParams);

export default async function LeaveConfigTypesPage({
  searchParams,
}: {
  /** `editTemplate` / `editRule` are the embedded Entitlement Tables' edit state — the same two params
   *  the standalone screen uses, so the one shared block reads one contract on every mount. */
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
    /** 9fc1a7ab — open this step of this leave type: Review & Activate's "Fix" links (Leave Policy tab) and a moved
     *  setting's "Edit in Step 1" (Step 1 of the Leave Type tab). */
    openStep?: string;
    openType?: string;
    /** a32e894e Stage 1 — `?view=payroll` draws the Payroll Impact tab (the fifth), from the same page. */
    view?: string;
    [LEAVE_POLICY_VIEW]?: true;
  }>;
}) {
  const s = await requireAdmin();
  const sp = await searchParams;
  // a32e894e Stage 1 — Payroll Impact is this page's third view, picked by `?view=payroll` (no new route: the same
  // requireAdmin above, the same reads, the same writers). It only chooses which section is drawn; it grants nothing.
  const view: 'type' | 'policy' | 'payroll' = sp[LEAVE_POLICY_VIEW]
    ? 'policy'
    : sp[LEAVE_PAYROLL_VIEW_PARAM] === LEAVE_PAYROLL_VIEW_VALUE
      ? 'payroll'
      : 'type';
  /*
   * 9fc1a7ab — OLD ADDRESSES KEPT AS REDIRECTS. `?editTemplate=` / `?editRule=` opened the tables block on the leave
   * type's "What they are entitled to" step. Tables are edited on the Entitlement Table tab, so `?editTemplate=` lands
   * there on the same table; that step itself is a step of the Leave Policy tab now, so `?editRule=` (a benefit
   * scheme, whose editor is still on that step) lands there with the same parameter and opens the step.
   */
  if (view === 'type' && sp.editTemplate) {
    redirect(`${ENTITLEMENT_TEMPLATES}?table=${encodeURIComponent(sp.editTemplate)}#table-${encodeURIComponent(sp.editTemplate)}`);
  }
  if (view === 'type' && sp.editRule) {
    redirect(`${LEAVE_POLICY_HREF}?editRule=${encodeURIComponent(sp.editRule)}`);
  }
  // The scheme says which leave type it belongs to, so its editor opens on that leave type's own screen. One that no
  // longer exists names none, and the page is the list.
  if (view === 'policy' && sp.editRule && !sp.leaveType) {
    const ruleTypeId = leaveTypeIdFrom(sp.editRule) ? await leaveTypeIdForRuleLineage(s, sp.editRule) : null;
    if (ruleTypeId) redirect(leaveTypeScreenHref(ruleTypeId, 'policy', { editRule: sp.editRule }));
  }
  // 69d66f90 Stage 1 — AN OLD STEP ADDRESS OPENS THE TAB THAT DRAWS THAT SECTION NOW. Before this item the Leave Type
  // tab drew every step (`?openStep=application`), and Leave Policy's "Edit in Step 1" opened Step 1 there; a saved or
  // bookmarked address of either kind lands on the tab that holds the section today, same leave type, and scrolls to it.
  // Nothing is read before this, and the destination is guarded by the same requireAdmin.
  const moved = leaveWorkspaceMovedHref(view, sp.openType ?? sp.leaveType, sp.openStep);
  if (moved) redirect(moved);
  // ef42c78b — the three-step set-up of a new leave type (16282297 phase B) is retired: a new leave type opens on these
  // same screens. An address of the old set-up opens the screen that holds its step now.
  const setupMoved = view === 'type' ? leaveTypeSetupMovedHref(sp) : null;
  if (setupMoved) redirect(setupMoved);
  // a32e894e revision 4 — WHICH LEAVE TYPE. `openType` and `duplicate` name one on older links. Asked for before anything
  // else is read: an address that names none, or one that no longer exists, is the list, which reads its own rows only.
  const asked = [sp.leaveType, sp.openType, sp.duplicate].find((value) => leaveTypeIdFrom(value));
  const type = await leaveTypeOfAddress(asked);
  if (!type) return <LeaveTypeListScreen s={s} error={sp.error} notFound={!!(sp.leaveType || asked)} />;

  // On the Leave Type tab both edit parameters redirected away above; on the Leave Policy tab `editRule` opens the
  // benefit scheme editor of the entitlement step, as it always did.
  const { error, editTemplate, editRule } = sp;
  const t = await getTranslations('admin.leave');

  // 10b59703 — the job-grade list LEFT this read with Run earned accrual, whose scope selector was its
  // only consumer here; Generate Entitlement reads it for the dialog now (generate/page.tsx).
  // 50d9b809 — `sharedGroups` LEFT this destructure WITH the editor it fed (Leave Settings › Shared Leave
  // Groups reads its own catalogue now). Name and element left together, so no later slot shifts.
  const [types, companies, profileOptionsAll, applicationRules] = await Promise.all([
    listLeaveTypes(s, { includeArchived: true }),
    listCompanies(s),
    // The picker values for the eight org fields come from the SAME master list the profile Organisation
    // Assignment screen reads. b3170ce6: read every row (one query, as before) so the page can offer every
    // ACTIVE choice whatever its company scope, and still name a saved choice that was since switched off.
    listAllProfileOptions(s),
    // 0a9934e0 stage 1 — each type's minimum days per application and whether it has applications (one statement).
    listLeaveTypeApplicationRules(s),
  ]);
  // The one leave type this screen draws. The others are read with it because its settings name them (whose balance it
  // may take, which one is the active Annual Leave). Deleted between the two reads: the list says so.
  const lt = types.find((x) => x.id === type.id);
  if (!lt) return <LeaveTypeListScreen s={s} notFound />;
  const applicationRule = applicationRules.find((r) => r.id === lt.id);
  // a32e894e Stage 3 — the Payroll Impact tab's pay items, resolved here (the approval read-out's pattern, Stage 1): an
  // async server component is never handed down through a non-children prop of the client tabs. Payroll view only.
  const payrollItemsNode: ReactNode =
    view === 'payroll'
      ? await PayrollImpactItems({ typeId: lt.id, current: lt.unpaidPayItemId ?? null, choices: await listUnpaidPayItemChoices(s) })
      : null;
  // AI-native S6b: the "Keep this type's name from the AI" mark.
  const aiMarks = await readTypeSensitivity(s, [{ kind: 'leave_type', id: lt.id }]);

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

  // b3170ce6 — every ACTIVE choice whatever its company scope (a scoped one names its companies); inactive ones only
  // name a value a rule already holds. See lib/leave-org-eligibility-options.ts.
  const { options: orgAssignmentOptions, inactiveLabels: orgInactiveLabels } = buildOrgEligibilityOptions(
    profileOptionsAll,
    companies,
  );
  const companyOptions = companies.map((c) => ({ id: c.id, name: c.name }));

  // b3a88b4c — "Follow RL Credit", and whether Replacement Leave still has settings of its own to show; null for any other
  // type. A setting that still acts is shown whatever the box says: a table that gives days, an earning method Review &
  // Activate refuses, a negative balance or a shared balance the application check still uses.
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

  // The Leave Policy tab's tables block and Review & Activate read this; the other two tabs draw no table.
  const entitlementTablesData = view === 'policy' ? await loadEntitlementTablesData(s) : null;
  /** The leave type's Entitlement Tables (Leave Policy tab): the same block the Entitlement Table tab draws, scoped. */
  const entitlementTablesSection = entitlementTablesData && (
    <div className="space-y-1.5">
      {/* 3a4efe9f — THE HELPER LINE IS THE SAME KEY, REWORDED, NOT A NEW ONE. `entitlementStep.tablesHint`
          used to promise "Set this leave type's days, service ranges and who receives them below", which
          stopped being true the moment the editor below it became read-only. It now says where tables are
          managed and that changes made there appear here with no second save — the sentence the approved plan
          asked for, in the place the old promise stood. Retired in place; the key is not deleted. */}
      <p className="text-xs text-muted-foreground">{t('entitlementStep.tablesHint')}</p>
      <EntitlementTablesBlock
        data={entitlementTablesData}
        leaveTypeId={lt.id}
        editTemplate={editTemplate}
        editRule={editRule}
        /* 3a4efe9f — THIS TAB SHOWS THE TABLES AND NO LONGER EDITS THEM. The approved responsibility matrix:
           creating, editing, stopping and deleting a table happen on the Entitlement tables tab alone; this
           tab keeps the leave type's OWN rules — earning method, proration, rounding, the default table, the
           benefit schemes and the job-grade coverage warning — every one of which stays editable here.
           `leaveTypeId` above is UNCHANGED and must stay: read-only is a second property, not the removal of
           the filter. */
        tablesReadOnly
        embeddedReturnView="policy"
        /* …and `editTemplate` keeps doing what two guards require it to do here — choosing which leave type's
           tab 3 opens — while now also highlighting the row it names, since it can no longer open an editor
           for it. Arriving from a bookmark that pointed at a table is still an answer about that table. */
        highlightTable={editTemplate}
      />
    </div>
  );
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

  // 69d66f90 Stage 1 — the Leave Cycle, carry forward and the application rules are edited on the Leave Policy page
  // itself now, so each Fix / Edit link opens its place on that page (in place, without reloading, when the reader is
  // already on it: policy-review.tsx marks the link with the place). The tables are fixed on the Entitlement Table step,
  // and ef42c78b: a check about employees opens its Employee Coverage on the employees it counted.
  const policyStepHref = (step: LeavePolicyStep, finding?: string) => {
    const place = leavePolicyPlaceFor(step);
    return place
      ? leavePolicySectionHref(lt.id, place)
      : step === 'assignment'
        ? employeeCoverageHref(lt.id, { status: finding === 'employeesUncovered' ? 'uncovered' : finding === 'employeesInTwoTables' ? 'review' : null })
        : leaveConfigTabHref(ENTITLEMENT_TEMPLATES, lt.id);
  };
  // 69d66f90 — a link names a section of this tab, or a place inside one (`?openStep=`); the page scrolls to it. The
  // benefit scheme editor (`?editRule=`) is among the tables, so an address that opens it scrolls there.
  const openStep: LeaveWorkspaceSection | undefined =
    sp.openStep && (leaveWorkspaceSectionsFor(view) as readonly string[]).includes(sp.openStep)
      ? (sp.openStep as LeaveWorkspaceSection)
      : view === 'policy' && (editRule || editTemplate)
        ? 'tables'
        : undefined;
  // REVIEW & ACTIVATE (Leave Policy tab only): computed in memory from the row and the tables data read above.
  const reviewSectionOf = (tables: NonNullable<typeof entitlementTablesData>) => {
    const inForce = tables.templates.filter(
      (x) => x.leaveTypeId === lt.id && x.validFrom <= tables.today && (x.validTo == null || x.validTo > tables.today),
    );
    /** PR 575 — the most days a year any band of a table in force gives, from the tables already read (no read). */
    const bandDays = inForce.flatMap((x) => x.serviceBands.map((b) => Number(b.days))).filter((d) => Number.isFinite(d));
    // ef42c78b — WHO IS LEFT WITHOUT A TABLE, AS THE RESOLVER HAS IT: a table a rule selects them for, else the only table
    // when nothing selects, else the default table while a version of it is in force. A default whose table has stopped
    // reaches nobody, so naming one is not enough.
    const health = tables.leaveTypes.find((x) => x.id === lt.id);
    const reach = health && leaveTypeConfigHealth({ leaveType: health, templates: tables.templates.filter((x) => x.leaveTypeId === lt.id), rules: tables.rules, grades: tables.activeGrades, today: tables.today });
    const everyoneReached = reach?.soleTableApplies === true || reach?.defaultTableApplies === true;
    // 0a9934e0 stage 1 — the minimum comes from the application-rules read above (not a listLeaveTypes column).
    const minDaysPerApplication = applicationRule?.minDaysPerApplication == null ? null : Number(applicationRule.minDaysPerApplication);
    const maxConsecutiveDays = lt.maxConsecutiveDays == null ? null : Number(lt.maxConsecutiveDays);
    const findings = leavePolicyFindings(
      {
        role: lt.role ?? null,
        code: lt.code,
        accrualMethod: lt.accrualMethod ?? null,
        yearCycleOverride: lt.yearCycleOverride ?? null,
        eventDaysPerEvent: lt.eventDaysPerEvent == null ? null : Number(lt.eventDaysPerEvent),
        accrualUnconfigured: lt.accrualUnconfigured ?? null,
        roundingMethod: lt.roundingMethod ?? null,
        roundingBands: lt.roundingBands ?? null,
        entitlementRoundingMethod: lt.entitlementRoundingMethod ?? null,
        entitlementRoundingBands: lt.entitlementRoundingBands ?? null,
        allowNegativeBalance: lt.allowNegativeBalance ?? null,
        maxNegativeBalance: lt.maxNegativeBalance == null ? null : Number(lt.maxNegativeBalance),
        minDaysPerApplication,
        maxConsecutiveDays,
        maxDaysPerLeaveYear: lt.maxDaysPerLeaveYear == null ? null : Number(lt.maxDaysPerLeaveYear),
        durations: (lt.durations as string[] | null) ?? null,
        allowUnpaidLeave: lt.allowUnpaidLeave ?? null,
        balanceSourceTypeId: lt.balanceSourceTypeId ?? null,
        overrideRules: lt.overrideRules ?? null,
        followsReplacementCredit: setup?.follows === true,
      },
      {
        daysFromCredits: setup != null,
        tablesInForce: inForce.length,
        // Measured for active leave types only (the overlap report's own scope).
        uncoveredEmployees: everyoneReached ? 0 : Number(tables.selection.uncoveredByType[lt.id] ?? 0),
        employeesInTwoTables: Number(tables.selection.conflictCountByType[lt.id] ?? 0),
        highestTableDays: bandDays.length ? Math.max(...bandDays) : null,
      },
    );
    return (
      <LeavePolicyReview
        data={{
          id: lt.id,
          name: lt.name,
          archived: !!lt.archivedAt,
          yearCycleOverride: lt.yearCycleOverride ?? null,
          accrualMethod: lt.accrualMethod ?? null,
          accrualUnconfigured: lt.accrualUnconfigured != null,
          accrualDay: lt.accrualDay ?? null,
          roundingMethod: lt.roundingMethod ?? null,
          entitlementRoundingMethod: lt.entitlementRoundingMethod ?? null,
          carryForwardEnabled: lt.carryForwardEnabled ?? null,
          carryForwardMax: lt.carryForwardMax == null ? null : Number(lt.carryForwardMax),
          carryForwardPercent: lt.carryForwardPercent == null ? null : Number(lt.carryForwardPercent),
          carryForwardExpiryMode: lt.carryForwardExpiryMode ?? null,
          carryForwardExpiryMonths: lt.carryForwardExpiryMonths ?? null,
          maxBalanceDays: lt.maxBalanceDays == null ? null : Number(lt.maxBalanceDays),
          allowNegativeBalance: lt.allowNegativeBalance ?? false,
          maxNegativeBalance: lt.maxNegativeBalance == null ? null : Number(lt.maxNegativeBalance),
          durations: (lt.durations as string[] | null) ?? null,
          backdatingLimitDays: lt.backdatingLimitDays ?? null,
          minAdvanceDays: lt.minAdvanceDays ?? null,
          minDaysPerApplication,
          maxConsecutiveDays,
          requiresDocument: lt.requiresDocument,
          employeeRemarkRequired: lt.employeeRemarkRequired,
          tablesInForce: inForce.length,
          replacement: replacement && { follows: replacement.follows, shows: replacement.shows },
        }}
        findings={findings}
        stepHref={policyStepHref}
        stepPlace={leavePolicyPlaceFor}
        activateAction={archiveLeaveTypeAction}
      />
    );
  };

  const data: LeaveTypeTabsData = {
    id: lt.id,
    name: lt.name,
    code: lt.code,
    description: lt.description ?? null,
    paid: lt.paid,
    aiSensitive: aiMarks.sensitive('leave_type', lt.id),
    eligibility: (lt.eligibility as LeaveTypeTabsData['eligibility']) ?? null,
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
    probationEligibility: lt.probationEligibility ?? null,
    role: lt.role ?? null,
    counting: lt.counting ?? 'working_days',
    // 0a9934e0 stage 1 — the minimum, and the lock on the counting choice once applications exist.
    minDaysPerApplication: applicationRule?.minDaysPerApplication == null ? null : Number(applicationRule.minDaysPerApplication),
    hasApplications: applicationRule?.hasApplications === true,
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
          current={view === 'policy' ? 'leavePolicy' : view === 'payroll' ? 'leavePayrollImpact' : 'leaveTypes'}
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
            orgAssignmentOptions={orgAssignmentOptions}
            orgInactiveLabels={orgInactiveLabels}
            /* The candidates THIS type may point at: exclude self, exclude archived, and exclude any
               type that already borrows — the service refuses chains, so offering one would only
               produce a rejected save. */
            balanceSourceOptions={types
              .filter((x) => x.id !== lt.id && !x.archivedAt && x.balanceSourceTypeId == null)
              // b3a88b4c — days that come only from credits are not shared (the service refuses it).
              .filter((x) => !followsReplacementCredit(x, s))
              .map((x) => ({ id: x.id, name: x.name }))}
            /* 9fc1a7ab — each tab draws (and so renders on the server) only its own steps' nodes. */
            view={view}
            entitlementTablesSection={entitlementTablesSection}
            /* r270 (995387c6) — the schemes editor is only here now, so a link carrying either edit
               parameter means "open tab 3", whatever tab this reader last left open. 9fc1a7ab: those
               parameters redirect to the Entitlement Table / Employee Assignment tabs now; Review &
               Activate's "Fix" links open a Leave Policy step the same way. */
            openTab={openStep}
            accrualPointer={accrualPointer}
            reviewSection={entitlementTablesData ? reviewSectionOf(entitlementTablesData) : null}
            payrollItemsSection={payrollItemsNode}
            carryTablesHref={tableCarryCardHref(lt.id)}
            /* a6fe37fc Round 4 — tab 5's read-out, sliced per type from the ONE rule set read
               above. Server-composed and handed across the boundary as a rendered node, exactly
               like `entitlementTablesSection`: no closure crosses it (r123). */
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
            updateTypeAction={updateLeaveTypeAction}
            setTypeRulesAction={setLeaveTypeRulesAction}
            saveTabAction={saveLeaveTypeTabAction}
          />
        </div>
        {/* ef42c78b — Back and Next, at the foot of every step. */}
        <LeaveTypeStepLinks
          type={type}
          current={view === 'policy' ? 'leavePolicy' : view === 'payroll' ? 'leavePayrollImpact' : 'leaveTypes'}
          className="lg:shrink-0"
        />
      </div>
    </LeaveTypeUnsavedGuard>
  );
}
