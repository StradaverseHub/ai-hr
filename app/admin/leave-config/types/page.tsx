import { ActionButton } from '@/components/ui/action-button';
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
import { eventCycleRefusedFor } from '@/core/leave';
import { listAllProfileOptions } from '@/core/profile-options';
import type { LeaveRoundingMethod, RoundingBand } from '@/core/leave-compute';
import { Card, ErrorBanner, Field, PageHeader, SectionHeader, btnPrimary, inputCls } from '@/components/ui';
import { LeaveTypeWorkspace } from '@/components/leave-type-workspace';
import { AddLeaveTypeCancel } from '@/components/leave-type-add-dialog';
import {
  EntitlementTablesBlock,
  loadEntitlementTablesData,
} from '../../leave/entitlements/templates/entitlement-tables-block';
// r279 (3fbf7a02) — the health CARD's import LEFT WITH ITS MOUNT (see the note where it was rendered):
// the full listing is its own page now. Its component name is not written here, because four guards grep
// this file for that specifier to prove the mount is gone. `leaveConfigHealthAll` and `tablesReachNobody`
// stay, because the rail's per-type badge below still reads that derivation.
import { leaveConfigHealthAll, tablesReachNobody } from '@/lib/leave-config-health';
import { LeaveConfigMap, leaveConfigPageHeader, leaveConfigScreenHref } from '@/components/leave-config-map';
// 9fc1a7ab (Stage 1) — Leave Configuration: this page draws BOTH workspace tabs. `/admin/leave-config/policy` renders
// it with the LEAVE_POLICY_VIEW mark (a symbol key no URL can carry), and everything below follows `view`.
import { LEAVE_POLICY_VIEW, type LeavePolicyViewMark } from './leave-configuration-view';
import {
  LEAVE_ASSIGNMENT_HREF,
  LEAVE_POLICY_HREF,
  leavePolicyPlaceFor,
  leavePolicySectionHref,
  leaveWorkspaceMovedHref,
  leaveWorkspaceSectionsFor,
  LEAVE_PAYROLL_VIEW_PARAM,
  LEAVE_PAYROLL_VIEW_VALUE,
  type LeaveWorkspaceSection,
} from '@/lib/leave-configuration-tabs';
import { ENTITLEMENT_TEMPLATES } from '@/app/admin/_redirects';
import { duplicateDropsEarnedMethod, leavePolicyFindings, type LeavePolicyStep } from '@/core/leave-policy-review';
import { leaveTypeArchiveCheck } from '@/core/admin';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { LeavePolicyReview } from '../policy/policy-review';
import { LeaveTypeArchiveCheckCard, LeaveTypeDuplicateCard } from './leave-type-status-cards';
import { LeaveFollowUpJobs } from '@/components/leave/leave-follow-up-jobs';
import { CompactBanner } from '@/components/leave/compact-banner';
import { LeaveTypesBreadcrumb } from '@/components/leave/leave-types-breadcrumb';
import { LeaveTypeApprovalReadout, loadLeaveTypeApprovalReadout } from '../approval-readout';
import { LeaveTypeTabs, type LeaveTypeTabsData } from './leave-type-tabs';
import { LeaveTypeSetup } from './setup/leave-type-setup';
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
  createLeaveTypeAction,
  deleteLeaveTypeAction,
  duplicateLeaveTypeAction,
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
 * ⚠️ THE LEFT RAIL IS RE-CREATED, NOT DROPPED. It is the only way to choose a leave type, and the first
 * draft of this item's mockup quietly removed it. It is the SAME `LeaveTypeWorkspace` the old screen
 * mounts — one component, two mount points (IA §2.3's rule), not a second implementation to drift.
 *
 * ⚠️ A SAVE MADE HERE LANDS HERE, ANCHOR AND ALL. Round 2's rule 2 still holds — no server action
 * changed signature and no new action was written — and what the cutover changed is only where they
 * RETURN: `ENTITLEMENTS` (app/admin/_redirects.ts) names this address, so `okEntitlements` /
 * `failEntitlements` land back on the exact leave type that was being configured. That constant HAD to
 * move rather than lean on the stub: those two helpers carry a `#type-<id>` fragment, and a fragment is
 * never sent to the server, so a save routed through a redirect would arrive with nothing selected. The
 * Rounds 2–4 preview note came off in the same commit.
 *
 * ⚠️ TWO PAGE-LEVEL SURFACES IA §3.1's TABLE NEVER LISTED, AND THIS SCREEN NEARLY LOST (r258 fix pass).
 * Both landed BEFORE the design's baseline (main@0c01befc) and the 32-function table was written without
 * them, so the anti-drop guard — which is keyed to that table — could not see them go. They are carried
 * here and the table now lists them as F47 / F48:
 *   · the Employee Balances link (r242 3a3f5a2d), the way in the reporter went looking for;
 *   · the "allowing a negative balance with no limit" list (r126 9861b8a4).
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
    /** 9fc1a7ab — the archive pre-check and the duplicate form for one leave type (Leave Type tab). */
    archiveCheck?: string;
    duplicate?: string;
    /** 9fc1a7ab — open this step of this leave type: Review & Activate's "Fix" links (Leave Policy tab) and a moved
     *  setting's "Edit in Step 1" (Step 1 of the Leave Type tab). */
    openStep?: string;
    openType?: string;
    /** a32e894e Stage 1 — `?view=payroll` draws the Payroll Impact tab (the fifth), from the same page. */
    view?: string;
    [LEAVE_POLICY_VIEW]?: LeavePolicyViewMark;
  }>;
}) {
  const s = await requireAdmin();
  const sp = await searchParams;
  /** 9fc1a7ab — which Leave Configuration tab this render is: Leave Type (`type`) or Leave Policy (`policy`). */
  const policyMark = sp[LEAVE_POLICY_VIEW];
  // a32e894e Stage 1 — Payroll Impact is this page's third view, picked by `?view=payroll` (no new route: the same
  // requireAdmin above, the same reads, the same writers). It only chooses which section is drawn; it grants nothing.
  const view: 'type' | 'policy' | 'payroll' = policyMark
    ? 'policy'
    : sp[LEAVE_PAYROLL_VIEW_PARAM] === LEAVE_PAYROLL_VIEW_VALUE
      ? 'payroll'
      : 'type';
  const here = view === 'policy' ? LEAVE_POLICY_HREF : leaveConfigScreenHref('leaveTypes');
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
  // 69d66f90 Stage 1 — AN OLD STEP ADDRESS OPENS THE TAB THAT DRAWS THAT SECTION NOW. Before this item the Leave Type
  // tab drew every step (`?openStep=application`), and Leave Policy's "Edit in Step 1" opened Step 1 there; a saved or
  // bookmarked address of either kind lands on the tab that holds the section today, same leave type, and scrolls to it.
  // Nothing is read before this, and the destination is guarded by the same requireAdmin.
  const moved = leaveWorkspaceMovedHref(view, sp.openType, sp.openStep);
  if (moved) redirect(moved);
  // 16282297 phase B — "+ Add New Leave" continues into the new type's three-step set-up, drawn here instead of the
  // workspace while the address names it (`?setup=<id>&step=…`, lib/leave-type-setup.ts). Asked before the workspace's
  // reads, so a set-up step costs only its own (setup/leave-type-setup.tsx).
  const setupParams = sp;
  if (view === 'type' && setupParams.setup) {
    return (
      <LeaveTypeSetup
        s={s}
        params={{ setup: setupParams.setup, step: setupParams.step, edit: setupParams.edit, error: setupParams.error }}
      />
    );
  }
  // On the Leave Type tab both edit parameters redirected away above; on the Leave Policy tab `editRule` opens the
  // benefit scheme editor of the entitlement step, as it always did.
  const { error, editTemplate, editRule } = sp;
  const t = await getTranslations('admin.leave');
  // 9fc1a7ab — the Leave Policy tab brings its own heading and tab row (policy/page.tsx), read the same way.
  const header = policyMark ? policyMark.header : await leaveConfigPageHeader('leaveTypes');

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
    // a32e894e Stage 1 — 030d6d8d's category read STOOD HERE (listLeaveTypeCategories, for the rail's groups only). The
    // rail is one A–Z list now, so the page no longer reads the category: one statement fewer.
    // 0a9934e0 stage 1 — each type's minimum days per application and whether it has applications (one statement).
    listLeaveTypeApplicationRules(s),
  ]);
  const applicationRulesById = new Map(applicationRules.map((r) => [r.id, r]));
  // a32e894e Stage 3 — the deduction pay items Unpaid Leave may be shown under: one read, only on the Payroll Impact tab.
  /**
   * a32e894e Stage 3 — the Payroll Impact tab's pay items, RESOLVED HERE per type (the approval read-out's pattern,
   * Stage 1): an async server component is never handed down through a non-children prop of the client tabs. The
   * choices are read once for the page; `PayrollImpactItems` only awaits its translations. Payroll view only.
   */
  const unpaidPayItemChoices = view === 'payroll' ? await listUnpaidPayItemChoices(s) : [];
  const payrollItemsNodes = new Map<string, ReactNode>(
    view === 'payroll'
      ? await Promise.all(
          types.map(async (lt) => [lt.id, await PayrollImpactItems({ typeId: lt.id, current: lt.unpaidPayItemId ?? null, choices: unpaidPayItemChoices })] as const),
        )
      : [],
  );
  // AI-native S6b: every type's "Keep this type's name from the AI" mark, in one read for the whole list.
  const aiMarks = await readTypeSensitivity(s, types.map((lt) => ({ kind: 'leave_type' as const, id: lt.id })));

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
    .filter((lt) => !lt.archivedAt && isEarnedAccrualType(lt))
    .map((lt) => ({ id: lt.id, name: lt.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  /** The engine's earned-method family, handed over verbatim rather than respelled in the editor. */
  const earnedMethods = [...EARNED_METHODS];

  // One page-level prep — no N+1 per type.
  // b3170ce6 — every ACTIVE choice whatever its company scope (a scoped one names its companies); inactive ones only
  // name a value a rule already holds. See lib/leave-org-eligibility-options.ts.
  const { options: orgAssignmentOptions, inactiveLabels: orgInactiveLabels } = buildOrgEligibilityOptions(
    profileOptionsAll,
    companies,
  );
  const companyOptions = companies.map((c) => ({ id: c.id, name: c.name }));

  // ⚠️ ELEVEN READS, ONCE, FOR THE WHOLE PAGE. The result is SLICED per type inside the block; a block
  // that loaded for itself would turn eleven queries into eleven times the number of leave types.
  const entitlementTablesData = await loadEntitlementTablesData(s);
  /**
   * r270 fix pass — WHICH leave type the edit link is actually for.
   *
   * `openTab` first shipped as `editRule || editTemplate ? 'entitlement' : undefined` passed to EVERY
   * panel, so arriving by one link also forced tab 3 on every OTHER leave type and made each of them
   * ignore its own stored tab for that page load. Found by the r270 verify pass.
   *
   * The server can tell exactly which type is meant: `editTemplate` is a table lineage, which carries a
   * `leaveTypeId`; `editRule` is a scheme lineage, which names a table lineage, which carries one. A
   * parameter naming something that no longer exists resolves to null and every panel keeps its own tab,
   * which is the right answer for a stale bookmark.
   */
  const editTargetLeaveTypeId = (() => {
    const byLineage = new Map(entitlementTablesData.templates.map((t) => [t.lineageId, t.leaveTypeId]));
    if (editTemplate) return byLineage.get(editTemplate) ?? null;
    if (editRule) {
      const rule = entitlementTablesData.rules.find((r) => r.lineageId === editRule);
      return rule ? (byLineage.get(rule.templateLineageId) ?? null) : null;
    }
    return null;
  })();
  // The traffic-light listing, derived from the SAME data the tabs below are sliced from, so the card
  // and each type's own tab 3 can never disagree (IA §3.1 F2 — one derivation, two places).
  const configHealth = leaveConfigHealthAll({
    leaveTypes: entitlementTablesData.leaveTypes,
    templates: entitlementTablesData.templates,
    rules: entitlementTablesData.rules,
    grades: entitlementTablesData.activeGrades,
    today: entitlementTablesData.today,
  });
  // r126 9861b8a4 — CARRIED FROM THE OLD SCREEN (r258 fix pass). Leave types set to allow a negative
  // balance with NO floor: the approval permission the switch unlocks is not active on them, so the
  // decision is left half-made and must be visible rather than buried inside each type's tab 3. It was
  // absent from IA §3.1's function table (it landed before the design's baseline, main@0c01befc), which
  // is why the anti-drop guard could not see it going missing; §3.1 now lists it as F48.
  // The predicate is the old screen's, character for character — one reading, two screens, until Round 5
  // deletes the old one.
  const negativeBalanceNeedsLimit = types.filter(
    (lt) => lt.allowNegativeBalance === true && lt.maxNegativeBalance == null && !lt.archivedAt,
  );
  /** Tab 3's Entitlement Tables, scoped to one type — the ONE node on this page that legitimately
   *  cannot be shared, because the filter IS the item. */
  const entitlementTablesSectionFor = (leaveTypeId: string) => (
    <div className="space-y-1.5">
      {/* 3a4efe9f — THE HELPER LINE IS THE SAME KEY, REWORDED, NOT A NEW ONE. `entitlementStep.tablesHint`
          used to promise "Set this leave type's days, service ranges and who receives them below", which
          stopped being true the moment the editor below it became read-only. It now says where tables are
          managed and that changes made there appear here with no second save — the sentence the approved plan
          asked for, in the place the old promise stood. Retired in place; the key is not deleted. */}
      <p className="text-xs text-muted-foreground">{t('entitlementStep.tablesHint')}</p>
      <EntitlementTablesBlock
        data={entitlementTablesData}
        leaveTypeId={leaveTypeId}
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
   * a6fe37fc ROUND 4 — TAB 5's READ-OUT, PREPARED ONCE FOR THE WHOLE PAGE.
   *
   * `loadLeaveTypeApprovalReadout` reads the tenant's active approval rules and templates in ONE
   * `loadApprovalRuleSet` call plus one escalation read per company; every leave type's answer is then
   * `decideApproval` over that set, in memory, with no I/O. A per-type read would turn this into
   * `types × companies × 2` queries on a single render — which is the exact cost the approval replay's
   * fix pass removed from the resolver (core/leave-approval-policy.ts's `ApprovalRuleSet` note).
   */
  // 9fc1a7ab — "Who approves it" is a Leave Type tab step; the Leave Policy tab does not read the approval rules.
  // On the Leave Policy tab `active: true` with no rules stands in, so neither the read-out nor the rules are read.
  const rulesView: Awaited<ReturnType<typeof loadLeaveTypeRulesView>> =
    view === 'type'
      ? await loadLeaveTypeRulesView(s)
      : { active: true, rulesByLeaveType: new Map(), adminCompanyIds: [], cutover: null };
  // After the conversion the old assignments are archived and decide nothing: the read-out is not read.
  const approvalReadout = rulesView.active ? null : await loadLeaveTypeApprovalReadout(s, companyOptions);
  /**
   * a32e894e Stage 1 — the Basic Information tab now draws Who approves it on first paint (its three steps are
   * stacked), so each type's read-out is rendered HERE, already resolved, rather than handed down as an async server
   * element inside a prop. Same component, same output: `LeaveTypeApprovalReadout` only awaits its translations. The
   * read-out data is still read ONCE above; this only lays it out per type.
   */
  const approvalReadoutNodes = new Map<string, ReactNode>(
    approvalReadout
      ? await Promise.all(
          types.map(async (lt) => [lt.id, await LeaveTypeApprovalReadout({ data: approvalReadout, leaveTypeId: lt.id })] as const),
        )
      : [],
  );
  /**
   * d2736b4c part 2 — TAB 5's PRIORITY RULES, ALSO PREPARED ONCE FOR THE PAGE. One read of every leave type's
   * current rules and the cutover; after the conversion, one catalogue read, one template read and one read of the
   * employees the rules name. Each leave type's slice is taken from the map in memory.
   */
  let rulesData: ApprovalRulesEditorData | null = null;
  if (view === 'type' && rulesView.active) {
    const allRules = [...rulesView.rulesByLeaveType.values()].flat();
    const namedEmployees = allRules.flatMap((r) => leaveRuleGroups(r.criteria).flatMap((g) => g.employeeIds ?? []));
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
  const rulesFor = (leaveTypeId: string): LeaveRuleRowData[] =>
    (rulesView.rulesByLeaveType.get(leaveTypeId) ?? []).map((r) => ({ lineageId: r.lineageId, version: r.version, priority: r.priority,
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

  // The rail's order is decided here, on the server, so the desktop list and the mobile dropdown (one
  // `items` prop) get one ordering: active types first, then archived, each A–Z case-insensitively.
  // a32e894e Stage 1 (owner-approved plan) — no grouping: the active types are ONE A–Z list (030d6d8d's category groups
  // are gone), then the removed (archived) types, A–Z, which the rail lists under "Removed leave types" at its foot.
  const workspaceItems = [...types].sort(
    (a, b) =>
      Number(!!a.archivedAt) - Number(!!b.archivedAt) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );

  /*
   * 9fc1a7ab — THE TWO STATUS CARDS (Leave Type tab only) and REVIEW & ACTIVATE (Leave Policy tab only).
   *
   * The archive pre-check is read for ONE leave type, only when its Archive button was pressed (`?archiveCheck=`);
   * the duplicate form needs nothing but the source row, already read. Review & Activate is computed per type in
   * memory from the rows and the tables data read above: no read per leave type.
   */
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const asked = (v: string | undefined) => (v && uuid.test(v) && types.some((x) => x.id === v) ? v : null);
  const archiveCheckId = view === 'type' ? asked(sp.archiveCheck) : null;
  const duplicateId = view === 'type' ? asked(sp.duplicate) : null;
  const archiveCheck = archiveCheckId
    ? await leaveTypeArchiveCheck(s, { leaveTypeId: archiveCheckId, asOf: todayInKualaLumpur() })
    : null;
  const duplicateSource = duplicateId ? types.find((x) => x.id === duplicateId) ?? null : null;
  const typeHref = (id: string, extra?: string) =>
    `${leaveConfigScreenHref('leaveTypes')}${extra ? `?${extra}` : ''}#type-${id}`;
  // 69d66f90 Stage 1 — the Leave Cycle, carry forward and the application rules are edited on the Leave Policy page
  // itself now, so each Fix / Edit link opens its place on that page (in place, without reloading, when the reader is
  // already on it: policy-review.tsx marks the link with the place). Tables and Employee Assignment keep their tabs.
  const policyStepHref = (id: string) => (step: LeavePolicyStep) => {
    const place = leavePolicyPlaceFor(step);
    return place
      ? leavePolicySectionHref(id, place)
      : step === 'assignment'
        ? `${LEAVE_ASSIGNMENT_HREF}?leaveType=${id}#type-${id}`
        : `${ENTITLEMENT_TEMPLATES}#type-${id}`;
  };
  // 69d66f90 — a link names a section of this tab, or a place inside one (`?openStep=`); the workspace scrolls to it.
  const openStepFor = (id: string): LeaveWorkspaceSection | undefined =>
    sp.openType === id && sp.openStep && (leaveWorkspaceSectionsFor(view) as readonly string[]).includes(sp.openStep)
      ? (sp.openStep as LeaveWorkspaceSection)
      : view === 'policy' && id === editTargetLeaveTypeId
        ? // 69d66f90 — the tables are a place on the one Leave Policy page: scroll to them, where the editor opens.
          ('tables' as const)
        : undefined;
  const tablesInForceList = (id: string) =>
    entitlementTablesData.templates.filter(
      (x) => x.leaveTypeId === id && x.validFrom <= entitlementTablesData.today && (x.validTo == null || x.validTo > entitlementTablesData.today),
    );
  const tablesInForceFor = (id: string) => tablesInForceList(id).length;
  /** PR 575 — the most days a year any band of a table in force gives, from the tables already read (no read). */
  const highestTableDaysFor = (id: string): number | null => {
    const days = tablesInForceList(id).flatMap((x) => x.serviceBands.map((b) => Number(b.days))).filter((d) => Number.isFinite(d));
    return days.length ? Math.max(...days) : null;
  };
  const reviewSectionFor = (lt: (typeof types)[number]) => {
    const hasDefault = lt.defaultEntitlementTemplateLineageId != null;
    // 0a9934e0 stage 1 — the minimum comes from the application-rules read above (not a listLeaveTypes column).
    const rawMinDays = applicationRulesById.get(lt.id)?.minDaysPerApplication;
    const minDaysPerApplication = rawMinDays == null ? null : Number(rawMinDays);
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
      },
      {
        tablesInForce: tablesInForceFor(lt.id),
        // Measured for active leave types only (the overlap report's own scope). With a default table, nobody is
        // left uncovered: the default reaches everyone no table selects.
        uncoveredEmployees: hasDefault ? 0 : Number(entitlementTablesData.selection.uncoveredByType[lt.id] ?? 0),
        employeesInTwoTables: Number(entitlementTablesData.selection.conflictCountByType[lt.id] ?? 0),
        highestTableDays: highestTableDaysFor(lt.id),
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
          tablesInForce: tablesInForceFor(lt.id),
        }}
        findings={findings}
        stepHref={policyStepHref(lt.id)}
        stepPlace={leavePolicyPlaceFor}
        activateAction={archiveLeaveTypeAction}
      />
    );
  };

  // 5bd47b9c stage 1 — on large screens the page is a column the height of the window's content area: one compact
  // top line (breadcrumb + the three tabs), the notices as one-line banners, then the workspace filling the rest, so
  // the page itself does not scroll. Narrower screens keep the stacked layout.
  return (
    <div className="space-y-6 lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:gap-3 lg:space-y-0 lg:overflow-hidden lg:py-3">
      <div className="lg:hidden">
      <PageHeader
        // 10b59703 — the heading is the SUBMENU ROW that opened this page ("Entitlements"), and the
        // description is the row's, read through the one helper every Leave Config page uses
        // (components/leave-config-map.tsx). The map item label ("Leave types") is the TAB below.
        title={header.title}
        description={header.description}
        // 5ca446db (r269) — THE HEADER HAS NO `actions` SLOT AT ALL, and the last thing in it was
        // DELIBERATELY REMOVED, not lost.
        //
        // 10b59703 stripped IA §3.1 F5's three header links (Entitlement tables · Configuration record ·
        // Balance record) and the + Import button, keeping the ONE link that left Leave Config —
        // r242 3a3f5a2d's Employee Balances (F47): an underlined Link at the inquiry screen's address,
        // captioned from its own action key under this page's admin.leave namespace. (Neither the href nor
        // the key is quoted here, because the guards on this page grep the SOURCE and a quoted specifier in
        // a comment reads as code — CLAUDE.md §8.) That link is gone now because the reporter asked for the
        // thing it was standing in for: a permanent "Employee Leave Inquiry" row in the Leave Config
        // fly-out (packs/leave/index.ts LEAVE_ADMIN_NAV, last child), which opens the same address.
        //
        // F47'S PROPERTY IS NOT DROPPED — IT IS STRENGTHENED, and that is the only reason removing the
        // link is safe. F47 exists because "an HR admin looking one person's balances up came to Leave
        // Config and found nothing pointing at Leave Inquiry"; a menu row present on every Leave Config
        // screen serves that strictly better than one underlined link on this one page. The three guards
        // that pinned the link (test/r266-leave-config-rows, test/leave-config-types-tabs,
        // test/entitlement-header-actions-removal) were REWRITTEN to assert the row, not deleted, and the
        // caption key under admin.leave was pruned in all six catalogues with its only reader.
        //
        // PageHeader renders nothing when `actions` is absent (components/ui.tsx), so there is no empty
        // wrapper left behind. The address itself is untouched: no route moved, no bookmark broke.
      />
      </div>
      {/* 10b59703 — the page's own tab row (Leave types · Entitlement tables · Configuration record),
          rendered by the same component that used to draw the nine-screen pill row on every page. The
          left submenu is the only way BETWEEN rows now; this row only moves within Entitlements.
          `current="leaveTypes"` because this IS that tab. */}
      <div className="lg:flex lg:shrink-0 lg:items-center lg:gap-4">
        {/* 9fc1a7ab — the same page draws the Leave Policy tab, so it hands the breadcrumb the address it is drawn at. */}
        <LeaveTypesBreadcrumb
          pathname={here}
          search={new URLSearchParams(
            Object.entries(setupParams).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
          ).toString()}
        />
        {policyMark ? (
          policyMark.map
        ) : view !== 'payroll' ? (
          <LeaveConfigMap current="leaveTypes" />
        ) : (
          // a32e894e Stage 1 — the Payroll Impact tab is this page's `?view=payroll` (no new route).
          <LeaveConfigMap current="leavePayrollImpact" />
        )}
      </div>
      <ErrorBanner message={duplicateSource ? undefined : error} />
      {archiveCheck && (
        <LeaveTypeArchiveCheckCard
          check={archiveCheck}
          cancelHref={typeHref(archiveCheck.leaveTypeId)}
          archiveAction={archiveLeaveTypeAction}
        />
      )}
      {duplicateSource && (
        <LeaveTypeDuplicateCard
          source={{ id: duplicateSource.id, name: duplicateSource.name, code: duplicateSource.code }}
          sharedBalanceFrom={
            duplicateSource.balanceSourceTypeId
              ? (types.find((x) => x.id === duplicateSource.balanceSourceTypeId)?.name ?? null)
              : null
          }
          earnedMethodNotCopied={duplicateDropsEarnedMethod(duplicateSource.accrualMethod)}
          error={error}
          cancelHref={typeHref(duplicateSource.id)}
          duplicateAction={duplicateLeaveTypeAction}
        />
      )}
      <LeaveFollowUpJobs session={s} compact />

      {/* r279 (3fbf7a02) — THE PAGE-LEVEL LEAVE BALANCE HEALTH CARD STOOD HERE, above the workspace,
          under a comment reading "it answers 'which of these can produce a balance at all', and every
          tab below assumes that question has already been asked". It is DELIBERATELY GONE,

          ⚠️ AND ITS COMPONENT NAME IS NOT SPELLED OUT ANYWHERE IN THIS FILE, deliberately: four guards
          grep this source for that specifier to prove the mount is gone (r209, r270, r266's tabs file
          and r279's own), and a quoted specifier in a comment reads to them as code — CLAUDE.md §8's
          "reword a quoted specifier" rule, learned the same way the pack drift ratchet learned it.
          and it moved rather than went away: Leave Balance Health is its own fly-out row and its own
          page now (`/admin/leave-config/balance-health`). The reporter's complaint was that the one
          screen explaining why a balance reads 0.00 was named nowhere in the menu and could only be
          found by already knowing it was there and scrolling this tab.

          ONE PLACE, NOT TWO: the card is not left here as well, because two copies of one list drift
          apart the moment either is improved — and the sentence above was the argument for it being on
          THIS tab, which is exactly the argument that no longer holds once it has an address.

          ⚠️ `configHealth` IS STILL DERIVED ON THIS PAGE and must be: the leave-type rail below reads it
          for the per-type "reaches nobody" badge (`tablesReachNobody`), and the per-type
          `LeaveConfigHealthNotice` inside each type's Entitlements tab is the scoped arm of the ternary
          in the shared tables block. Both are the warning shown BESIDE the thing it is about, which is
          the half of r209 that deliberately did not move. */}

      {/* ── F3 · Shared leave groups ── 50d9b809 — MOVED OFF THIS SCREEN, to Leave Settings › Shared Leave
          Groups (`app/admin/leave-config/shared-groups/page.tsx`), where the editor renders inline on a page
          of its own instead of as a pop-up behind a button here. The reporter found the pop-up hard to find
          and cramped. ONE PLACE, NOT TWO: no copy is left here, and the catalogue read, the strings and the
          three action imports left with it. */}

      {/* r126 9861b8a4 — THE LIST THE PLAN PROMISED, CARRIED ACROSS (r258 fix pass). Rendered only when the
          set is non-empty: a permanent empty banner is furniture, and furniture stops being read. */}
      {negativeBalanceNeedsLimit.length > 0 && (
        <CompactBanner tone="warning" summary={`${t('negativeBalanceNeedsLimitTitle')} (${negativeBalanceNeedsLimit.length})`}>
        <Card>
          <SectionHeader
            title={t('negativeBalanceNeedsLimitTitle')}
            count={negativeBalanceNeedsLimit.length}
          />
          <div className="space-y-2 px-4 py-3">
            <p className="text-xs text-muted-foreground">{t('negativeBalanceNeedsLimitHelp')}</p>
            <ul className="flex flex-wrap gap-2">
              {negativeBalanceNeedsLimit.map((lt) => (
                <li
                  key={lt.id}
                  className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-foreground"
                >
                  {lt.name}
                </li>
              ))}
            </ul>
          </div>
        </Card>
        </CompactBanner>
      )}

      {/* `data-tour="leave-config"` is the onboarding tour's anchor for the leave-config step
          (lib/module-tours.json → leave · config). Its `route` still names the OLD address, so the step
          still runs there; carrying the anchor means Round 5 repoints one route string and the tour keeps
          working, instead of a tour step that silently finds nothing. */}
      <Card data-tour="leave-config" className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
        <div className="lg:hidden">
          <SectionHeader title={t('typesSectionTitle')} count={types.length} />
        </div>
        <LeaveTypeWorkspace
          items={workspaceItems.map((lt) => ({
            id: lt.id,
            name: lt.name,
            code: lt.code,
            archived: !!lt.archivedAt,
            color: lt.color ?? null,
            icon: lt.icon ?? null,
            // The r209 finding READ rather than recomputed, so the badge and the card are one derivation.
            alert: configHealth.some((h) => h.leaveTypeId === lt.id && tablesReachNobody(h))
              ? t('workspaceReachesNobody')
              : null,
          }))}
          panels={Object.fromEntries(
            types.map((lt) => {
              const data: LeaveTypeTabsData = {
                id: lt.id,
                name: lt.name,
                code: lt.code,
                description: lt.description ?? null,
                paid: lt.paid,
                aiSensitive: aiMarks.sensitive('leave_type', lt.id),
                archived: !!lt.archivedAt,
                inUse: lt.inUse,
                cascadeApprovalRules: lt.cascadeApprovalRules ?? [],
                cascadeBalanceSourceOf: lt.cascadeBalanceSourceOf ?? [],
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
                minDaysPerApplication: (() => {
                  const raw = applicationRulesById.get(lt.id)?.minDaysPerApplication;
                  return raw == null ? null : Number(raw);
                })(),
                hasApplications: applicationRulesById.get(lt.id)?.hasApplications === true,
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
              return [
                lt.id,
                <LeaveTypeTabs
                  key={lt.id}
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
                    .map((x) => ({ id: x.id, name: x.name }))}
                  /* 9fc1a7ab — each tab draws (and so renders on the server) only its own steps' nodes. */
                  view={view}
                  entitlementTablesSection={view === 'policy' ? entitlementTablesSectionFor(lt.id) : null}
                  /* r270 (995387c6) — the schemes editor is only here now, so a link carrying either edit
                     parameter means "open tab 3", whatever tab this reader last left open. 9fc1a7ab: those
                     parameters redirect to the Entitlement Table / Employee Assignment tabs now; Review &
                     Activate's "Fix" links open a Leave Policy step the same way. */
                  openTab={openStepFor(lt.id)}
                  accrualPointer={accrualPointer}
                  reviewSection={view === 'policy' ? reviewSectionFor(lt) : null}
                  payrollItemsSection={payrollItemsNodes.get(lt.id) ?? null}
                  carryTablesHref={tableCarryCardHref(lt.id)}
                  archiveCheckHref={view === 'type' ? typeHref(lt.id, `archiveCheck=${lt.id}`) : undefined}
                  duplicateHref={view === 'type' ? typeHref(lt.id, `duplicate=${lt.id}`) : undefined}
                  /* a6fe37fc Round 4 — tab 5's read-out, sliced per type from the ONE rule set read
                     above. Server-composed and handed across the boundary as a rendered node, exactly
                     like `entitlementTablesSection`: no closure crosses it (r123). */
                  approvalReadoutSection={view === 'type' &&
                    /* d2736b4c part 2 — before the conversion: the read-out plus the conversion card; after it: the
                       leave type's editable priority rules (approval-rules-editor.tsx). */
                    <LeaveTypeApprovalRules
                      leaveTypeId={lt.id}
                      rules={rulesFor(lt.id)}
                      data={rulesData ?? { active: false } as ApprovalRulesEditorData}
                      readout={approvalReadoutNodes.get(lt.id) ?? null}
                    />
                  }
                  updateTypeAction={updateLeaveTypeAction}
                  archiveTypeAction={archiveLeaveTypeAction}
                  deleteTypeAction={deleteLeaveTypeAction}
                  setTypeRulesAction={setLeaveTypeRulesAction}
                  saveTabAction={saveLeaveTypeTabAction}
                />,
              ];
            }),
          )}
          addForm={
            /* The SAME create form and the SAME `createLeaveTypeAction` the old screen posts. Its
               redirect carries #type-<new id>, which this workspace reads to select the new type. */
            <form action={createLeaveTypeAction} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
              {/* a32e894e Stage 1 — no category field: the database fills the stored category (030d6d8d's hidden field is
                  gone with the category groups). Paid is not asked here any more (it is "Unpaid leave" on Payroll
                  Impact); a new type starts paid, exactly as the checkbox's default did. */}
              <input type="hidden" name="paid" value="on" />
              {/* A failed save redirects back with ?error= while the dialog is still open, so the
                  page-level banner would sit behind the modal — mirror it where the admin is looking. */}
              {error && (
                <div className="col-span-full">
                  <ErrorBanner message={error} />
                </div>
              )}
              <Field label={t('codeLabel')}>
                <input
                  name="code"
                  required
                  placeholder={t('codePlaceholder')}
                  title={t('codeHint')}
                  className={`${inputCls} uppercase`}
                />
              </Field>
              <Field label={t('nameLabel')}>
                <input name="name" required placeholder={t('namePlaceholder')} className={inputCls} />
              </Field>
              {/* a32e894e Stage 1 — Description is no longer asked for (saved descriptions are kept). */}
              <Field label={t('statusLabel')}>
                <select name="active" defaultValue="active" className={inputCls}>
                  <option value="active">{t('statusActive')}</option>
                  <option value="inactive">{t('statusInactive')}</option>
                </select>
              </Field>
              {/* 5dce39eb — no Leave Unit field: createLeaveTypeAction reads an absent leaveUnit as 'day', the
                  column default. a32e894e — no Paid field either (posted as the hidden `paid` above). */}
              <div className="col-span-full mt-1 flex justify-end gap-2">
                <AddLeaveTypeCancel>{t('cancel')}</AddLeaveTypeCancel>
                <ActionButton actionKind="saving" className={btnPrimary}>{t('save')}</ActionButton>
              </div>
            </form>
          }
        />
      </Card>
    </div>
  );
}
