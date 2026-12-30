import {todayInKualaLumpur} from '@/lib/hr-date';
import {resignationInbox} from '@/packs/lifecycle/service';
import {ResignationCaseCard} from '@/components/resignation/case-card';
import {contractSharedWorkPage} from '@/packs/contracts/service';
import {ContractWorkSection} from '@/app/lifecycle/contracts/work-section';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import type {ActionNavigation} from '@/lib/action-navigation';
import { Pager } from '@/components/pager';
import { parsePageQuery, pageState } from '@/lib/pagination';
import {AttendanceUnclockedEvidence} from '@/components/attendance-unclocked-evidence';
import {LeaveCreditClaimReviewNotice} from '@/components/leave/leave-credit-claim-review';
import {leaveCreditClaimReviewBlocks} from '@/lib/leave-credit-claim-review';
import { hasPendingAttendanceParticipantAssignment } from '@/packs/attendance/service';
import { pendingRewardReviews } from '@/packs/rewards/service';
import { probationTaskList } from '@/packs/probation/service';
import { probationTaskLabel } from '@/lib/probation-task-labels';
import { formatMinutesToHM } from '@/lib/overtime-duration';
import { hoursValues } from '@/lib/replacement-credit-settings';
import { Fragment } from 'react';
import Link from 'next/link';
import { redirect,notFound } from 'next/navigation';
import {parseAssignedApprovalFocus,assignedApprovalCategory,type AssignedApprovalFocus,type AssignedApprovalKind} from '@/lib/assigned-approval-focus';
import {isCurrentAssignedApproval} from '@/core/assigned-approval-focus';
import { getLocale, getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { isAdmin, isGroupAdmin } from '@/lib/authz';
import { listLeaveRequests, listPendingLeaveCancellations, leaveRequestDateBreakdowns } from '@/core/read';
// 1e9145d4 adds dayTypesForPairs to this EXISTING direct import. app/approvals/page.tsx is already an
// audited kernel-contract entry on the attendance pack's drift allowlist (the approvals inbox is
// cross-module substrate awaiting an approvals contract, ADR-0080 open decision 6) — this widens no
// allowlist and copies no new pattern.
import { AttendanceWorkflowProgress } from '@/components/attendance-workflow-progress';
import { dayTypesForPairs, listAttendanceCorrections, type PlanOtDayType } from '@/packs/attendance/service';
// r261 stage three — the tenant's answer to "who approves a profile change?" (ess.profile_change_approver),
// read the quiet page way and resolved by the one shared interpretation.
import { isModuleEnabledOrFalse } from '@/core/entitlements';
// r260 stage two (9583deac) — the shared approve/reject control whose Reject cannot be submitted
// without a reason, and the declaration that names each proposed field the way both screens name it.
import {
  PROFILE_REQUEST_OPTION_NAMESPACE,
  formatProposedValue,
  requestableField,
} from '@/lib/profile-requestable-fields';
import { listPendingClaims, listPendingClaimsPage } from '@/packs/claims/service';
import { listResignationRequests } from '@/core/offboarding';
import { listReviews, pendingManagerReviewsFor } from '@/core/employment-review';
// 5ff7daff — the approver's queue for employee replacement-leave claims, reached through the leave-pack
// facade (a core/ file may not import a pack implementation; this page reads the facade like every other
// leave surface does). The service and its decide half have existed since 296fc027 with NO caller: the
// section below is the caller they were missing, and the reason production held zero credits.
import { leaveResubmissionNotes, listPendingReplacementLeaveRequests } from '@/packs/leave/service';
import { LeaveResubmissionLine } from '@/components/leave/resubmission-line';
import { requestRefOf } from '@/lib/leave-credit-history';
import { decideReplacementLeaveRequestAction } from '@/app/leave/actions';
import { myOwnEmploymentSubjects } from '@/core/read';
import {listPendingTasks} from '@/core/approvals-inbox';
import {approvalsLeaveTurn} from '@/core/account-task-bundle';
import { outsideCancellationRow, outsideLeaveRow, type LeaveApprovalRow, type LeaveCancellationApprovalRow } from '@/app/approvals/outside-rows';
import { Button, Card, EmployeeCode, ErrorBanner, PageHeader, SectionHeader, inputCls } from '@/components/ui';
import {
  approveClaimAction,
  approveCorrectionAction,
  decideLeaveCancellationAction,
  decideResignationAction,
  submitManagerEvaluationAction,
} from '@/app/approvals/actions';
import { ReviewDecideForm } from '@/app/approvals/review-decide-form';
import { LeaveDateBreakdown } from './leave-date-breakdown';
import { LeaveDecideControls } from './leave-decide-controls';
// 33bf1a2d: the leave-request table cells shared with My Leave → Requests (app/leave/page.tsx), so the two
// tables can no longer drift apart the way they had before this round.
import {
  LeaveAttachmentCell,
  LeaveDaysCell,
  LeaveEmployeeCell,
  LeaveTypeCell,
} from '@/components/leave/leave-request-cells';
// r353 cbfa8b0b — the SAME assessment the employee's own request table runs, so the approver's warning
// and the employee's eligible minutes come from one computation rather than two readings of one row.
import { assessExtendedClaim } from '@/lib/extended-hours';
import { durationLabel } from '@/lib/leave-duration';
import { ApprovalsSortControl } from '@/app/approvals/sort-control';
import { AttentionOnArrival } from '@/app/approvals/attention-on-arrival';
import { CategoryPanel } from '@/app/approvals/category-panel';
import { parseApprovalSort, sortApprovalRows, type ApprovalSort } from '@/lib/approvals-sort';
import {
  approvalsReturnUrl,
  correctionsRowFilter,
  parseApprovalCategory,
  sectionVisible,
  type ApprovalSection,
} from '@/lib/approvals-categories';
import { decidedStatusCounts } from '@/core/approvals-summary';
import { APPROVAL_SECTION_ID, approvalRowDomId } from '@/lib/approvals-focus';
import {
  BulkSelectionProvider,
  BulkSelectAllToggle,
  BulkSectionSelectAll,
  BulkRowCheckbox,
} from './bulk-selection';
import { isOvertimeCorrection, type BulkRow, type BulkCategory } from '@/lib/approvals-bulk';
import { OvertimeApplicationCard, overtimeApplicationGroups } from '@/app/approvals/overtime-application-card';
// fef49b9a — the SHARED paid/unpaid derivation. The manager's list and the employee's own history must
// not each do their own subtraction; that is how two screens come to disagree about one request.
import { leaveDisplaySplit } from '@/lib/leave-split';
import { listLeaveTypes } from '@/core/read';
// AI v2 W6: the approver recommendation beside each assigned leave request, and the "Passes every check" filter.
import { LeaveRecommendationRow, PassingFilter, passingIds, readApprovalRecommendations } from '@/app/approvals/leave-recommendations';

/** Category-panel return params (2dec6406): every decide form carries the current category + sort so the
 *  action's redirect lands back on the SAME filtered view (success and error paths alike). */
type NavParams = { category: string; sort: string };

function NavFields({ nav }: { nav: NavParams }) {
  return (
    <>
      <input type="hidden" name="category" value={nav.category} />
      <input type="hidden" name="sort" value={nav.sort} />
    </>
  );
}

function DecideButtons({
  action,
  id,
  disabled,
  labels,
  nav,
  rejectReasonLabel,
  workflowStage,
  workflowParticipant,
  remarksLabel,
}: {
  action: (fd: FormData) => Promise<ActionNavigation>;
  id: string;
  disabled?: boolean;
  labels: { yourRequest: string; approve: string; reject: string };
  nav: NavParams;
  rejectReasonLabel?: string;
  workflowStage?: number;
  workflowParticipant?: string | null;
  remarksLabel?: string;
}) {
  if (disabled) {
    return <span className="text-xs text-muted-foreground">{labels.yourRequest}</span>;
  }
  return (
    <div data-approval-surface className="flex items-center justify-end gap-2">
      <ActionNavigateForm action={action}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="workflowStage" value={workflowStage ?? ''} />
        <input type="hidden" name="workflowParticipant" value={workflowParticipant ?? ''} />
        <input type="hidden" name="decision" value="approved" />
        <NavFields nav={nav} />
        {remarksLabel && <label className="block text-xs">{remarksLabel}<textarea name="remarks" maxLength={1000} className="block min-h-20 w-full rounded border border-border bg-background p-2" /></label>}
        <Button type="submit" size="sm" data-action-approval>
          {labels.approve}
        </Button>
      </ActionNavigateForm>
      {rejectReasonLabel ? <details><summary className="cursor-pointer text-sm">{labels.reject}</summary>      <ActionNavigateForm action={action}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="workflowStage" value={workflowStage ?? ''} />
        <input type="hidden" name="workflowParticipant" value={workflowParticipant ?? ''} />
        <input type="hidden" name="decision" value="rejected" />
        <NavFields nav={nav} />
        {rejectReasonLabel && <label className="block text-xs">{rejectReasonLabel}<textarea name="rejectReason" required maxLength={1000} className="block min-h-20 w-full rounded border border-border bg-background p-2" /></label>}
        <Button type="submit" size="sm" variant="outline">
          {labels.reject}
        </Button>
      </ActionNavigateForm></details> :       <ActionNavigateForm action={action}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="workflowStage" value={workflowStage ?? ''} />
        <input type="hidden" name="workflowParticipant" value={workflowParticipant ?? ''} />
        <input type="hidden" name="decision" value="rejected" />
        <NavFields nav={nav} />
        <Button type="submit" size="sm" variant="outline">
          {labels.reject}
        </Button>
      </ActionNavigateForm>}

    </div>
  );
}

/** One inbox for everything awaiting a decision: leave, attendance corrections and (admin-only)
 *  profile changes. The decide authz lives in the services — this page only assembles the
 *  queues; RLS already trims each list to what the viewer may see. */
export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sort?: string; category?: string; leaveFilter?:string|string[]; claimsPage?:string;claimsSize?:string;resignationPage?:string;resignationSize?:string;contractPage?:string;contractSize?:string;task?:string|string[];requestId?:string|string[] }>;

}) {
  const { s, scopeIds } = await scopedSession();
  const admin=isAdmin(s),manager=(s.roles??[]).includes('manager');
  // An HR role decides only for the companies it was given for, so only a group-wide one decides every row on this page.
  const decidesAll=isGroupAdmin(s);
  const attendanceOn=isModuleEnabledOrFalse(s,'attendance'),claimsOn=isModuleEnabledOrFalse(s,'claims');
  const {error,sort:sortParam,category:categoryParam,claimsPage,claimsSize,resignationPage,resignationSize,contractPage,contractSize,task,requestId,leaveFilter}=await searchParams;

  let focus:AssignedApprovalFocus|null;
  try{focus=parseAssignedApprovalFocus(task,requestId);}catch{notFound();}
  if(focus&&!await isCurrentAssignedApproval(s,focus,{attendance:attendanceOn,claims:claimsOn}))notFound();
  const include=(kind:AssignedApprovalKind)=>focus===null||focus.kind===kind;
  const focusedId=(kind:AssignedApprovalKind)=>focus?.kind===kind?focus.id:undefined;
  // Exact current assignment may sit outside the selected company UX filter. RLS and the
  // existing full reader remain authoritative; a URL cannot supply an assignment.
  const queueScope=focus?undefined:scopeIds;
  // WP-A1: the task list's Performance and Rewards sources are NOT read here. This page renders no
  // performance queue (that work opens on /performance), and its Rewards card already comes from the
  // very queue the Rewards provider projects — reading them again would admit a viewer to an inbox
  // with nothing on it, or count one Rewards unit twice.
  // Probation Approve steps: the same bounded owner the task list's Probation source reads (migration 5751).
  const contractQuery=parsePageQuery({page:contractPage,size:['200','all'].includes(contractSize??'')?'100':contractSize});
  const resignationQuery=parsePageQuery({page:resignationPage,size:['200','all'].includes(resignationSize??'')?'100':resignationSize});
  const probationOn=isModuleEnabledOrFalse(s,'lifecycle')||!!s.entitlements?.scopedModules.lifecycle?.length;
  const [rewardReviews,probationApprovals,assignedAttendance,assignedTasks,resignationWork,contractWork]=await Promise.all([
    !focus&&isModuleEnabledOrFalse(s,'rewards')?pendingRewardReviews(s,scopeIds):Promise.resolve([]),
    !focus&&probationOn?probationTaskList(s,{category:'approval',companyIds:scopeIds}):Promise.resolve({count:0,capped:false,items:[]}),
    focus?Promise.resolve(focus.kind==='attendance'):attendanceOn?hasPendingAttendanceParticipantAssignment(s):Promise.resolve(false),
    !focus&&!admin&&!manager?listPendingTasks(s,scopeIds,{attendance:attendanceOn,claims:claimsOn,performance:false,rewards:false,probation:false},{noticeAcknowledgements:false}):Promise.resolve([]),
    !focus&&probationOn?resignationInbox(s,{kind:'approvals',companyIds:scopeIds,limit:resignationQuery.limit,offset:resignationQuery.offset}):Promise.resolve({items:[],total:0,cases:[],actionableTotal:0,fyiTotal:0}),
    !focus&&probationOn?contractSharedWorkPage(s,{category:'approvals',companyIds:scopeIds,limit:contractQuery.limit,offset:contractQuery.offset}):Promise.resolve({items:[],total:0}),
  ]);
  if(!focus&&!admin&&!manager&&!resignationWork.total&&!contractWork.total&&!rewardReviews.length&&!probationApprovals.items.length&&!assignedAttendance&&!assignedTasks.length)redirect('/approvals/history'); // 10420: their own past decisions; that page goes Home when there are none
  const attendanceOnly=!admin&&!manager&&!resignationWork.total&&!contractWork.total&&!rewardReviews.length&&!probationApprovals.items.length&&assignedAttendance&&assignedTasks.every(task=>task.kind==='attendance');
  if(admin&&categoryParam==='profileChanges')redirect('/admin/personnel/profile-changes');
  // Approvals sort (09cda965): display-only ordering, read from ?sort= so it survives reload + bulk
  // selection. Default (latest-first) matches every loader's existing desc(createdAt).
  const sort = parseApprovalSort(sortParam);
  // Category panel (2dec6406): the selected approval area. Unknown values AND admin-only categories for a
  // non-admin viewer coerce to 'all' (the full inbox — today's page, unchanged).
  const parsedCategory = parseApprovalCategory(focus?assignedApprovalCategory(focus.kind):categoryParam, { admin, resignationAccess:resignationWork.total>0 });
  const category = attendanceOnly && !['all','attendance','overtime'].includes(parsedCategory) ? 'all' : parsedCategory;
  const t = await getTranslations('approvals');
  const tOnBehalf = await getTranslations('leaveOnBehalf');
  const tResignation=await getTranslations('resignationJourney');
  // L5: the Probation category names each step the same way /tasks does (lib/probation-task-labels.ts).
  const tProbation = await getTranslations('probation');
  const tCredit = await getTranslations('replacementRequest');
  const tCreditReview=await getTranslations('replacementRequest.formulaReview');
  const tClock = await getTranslations('attendance.clockData');
  const tHistory = await getTranslations('attendanceHistory');
  const tLeave = await getTranslations('leave'); // Emergency Leave (0106) — group label for EL child rows
  // r260 — Personnel Management's own field labels, so a proposed profile change is named in the
  // approver's queue exactly as the employee reads it on their record and HR reads it on the card.
  const tPeople = await getTranslations('people.detail');
  // r260 — the option WORDS behind a proposed select (gender, marital status, PCB category) live in the
  // namespace the employee picked them in. Resolved through the SHARED renderer so this queue and My
  // Profile cannot end up describing one request two ways.
  const tMeOptions = await getTranslations(PROFILE_REQUEST_OPTION_NAMESPACE);
  // fef49b9a — the tenant's own name for unpaid leave, resolved once for the whole page rather than per
  // row. Undefined when the tenant has no UNPAID type; leaveDisplaySplit then uses the translated label.
  const unpaidTypeName = attendanceOnly ? undefined : (await listLeaveTypes(s)).find((lt) => lt.code === 'UNPAID')?.name;
  const decideLabels = {
    yourRequest: t('yourRequest'),
    approve: t('approve'),
    reject: t('reject'),
  };
  // Partial Leave Approval (0131): leave reject now requires a reason — its own label set for the textarea.
  const leaveDecideLabels = {
    approve: t('approve'),
    reject: t('reject'),
    rejectReason: t('rejectReasonPlaceholder'),
  };
  // Approvals sort (09cda965): the four option labels for the top-right Sort dropdown.
  const sortLabels = {
    sortBy: t('sortBy'),
    latest: t('sortLatest'),
    oldest: t('sortOldest'),
    name_asc: t('sortNameAsc'),
    name_desc: t('sortNameDesc'),
  } satisfies { sortBy: string } & Record<ApprovalSort, string>;


  // b833a077 (r362) — `travel` stood between `corrections` and `profileChanges` in this destructuring and
  // `listTravelRequests` in the Promise.all below. My Travel was removed completely: no form can create a
  // travel request any more, so there is no queue to decide. The travel_request rows are kept for audit.
  // 10420 — beside the two leave lists: the leave requests and cancellations that wait for this viewer while the employee
  // is outside their reporting line, and (for a manager or a company's HR, whose list also shows requests that wait for
  // somebody else) which requests are theirs to decide now. One statement. An employee without either role is read only
  // when their own task list has leave work in it.
  const leaveFocus = focus?.kind === 'leave' ? { task: 'leave.application' as const, id: focus.id }
    : focus?.kind === 'leaveCancellation' ? { task: 'leave.cancellation' as const, id: focus.id } : undefined;
  const readsLeaveTurn = focus ? leaveFocus !== undefined
    : !attendanceOnly && (admin || manager || assignedTasks.some((task) => task.kind === 'leave' || task.kind === 'leaveCancellation'));
  const [leave, leaveCancellations, replacementRequests, loadedCorrections, claimResult, resignations, leaveTurnRead] = await Promise.all([
    // 8cb7b089 pre-fix: cap the 200-row limit over PENDING rows only. Without the status filter, a pending
    // request older than the 200 most recent rows of ANY status silently never reached this inbox — quietly
    // incomplete before, actively misleading once calendar pills deep-link straight to this section.
    attendanceOnly||!include('leave') ? Promise.resolve([]) : listLeaveRequests(s, queueScope, focus?1:200, { status: 'pending',requestId:focusedId('leave') }),
    attendanceOnly||!include('leaveCancellation') ? Promise.resolve([]) : listPendingLeaveCancellations(s, queueScope,undefined,focusedId('leaveCancellation')),
    // 5ff7daff: same reporting-line scope as every other queue on this page; RLS trims it further.
    attendanceOnly||!include('replacementLeave') ? Promise.resolve([]) : listPendingReplacementLeaveRequests(s, { companyIds: queueScope,requestId:focusedId('replacementLeave') }),
    // r292 — THE INBOX IS A CORE SCREEN AND MUST SURVIVE A TENANT THAT DECLINED THE OPTIONAL PACKS.
    // `listAttendanceCorrections` and `listPendingClaims` are now service-gated (core/module-gate.ts), so
    // calling them unconditionally would throw ModuleNotEnabledError here and take /approvals down for a
    // tenant without Attendance or Claims. Omitting the queue is also the RIGHT answer on its own terms: a
    // customer who did not buy Claims has no claims to decide. `isModuleEnabledOrFalse` (the PAGE form) is
    // used rather than the throwing one for the reason its header gives — a resolver outage must degrade
    // one queue, not the whole inbox.
    attendanceOn&&include('attendance') ? listAttendanceCorrections(s, { companyIds: queueScope, status: 'pending',requestId:focusedId('attendance') }) : Promise.resolve([]),
    // Claims: the same row set as listPendingClaims (no company-switcher filter), paged.
    claimsOn && !attendanceOnly&&include('claim')
      ? focus
        ? listPendingClaims(s,{requestId:focusedId('claim')}).then(rows=>({rows,page:pageState(parsePageQuery(),rows.length,rows.length)}))
        : listPendingClaimsPage(s,{page:claimsPage,size:claimsSize,sort})
      : Promise.resolve({rows:[],page:pageState(parsePageQuery(),0,0)}),
    admin&&include('resignation') ? listResignationRequests(s, { status: 'pending',requestId:focusedId('resignation'),asHr:true }) : Promise.resolve([]),
    readsLeaveTurn ? approvalsLeaveTurn(s, { decisions: (manager || admin) && !decidesAll && !focus, only: leaveFocus }) : Promise.resolve(null),
  ]);
  const claims=claimResult.rows;
  const corrections = attendanceOnly&&!focus ? loadedCorrections.filter(row => (row.workflow?.routingVersion === 3 || row.workflow?.routingVersion === 4) && row.canDecide && row.personId !== s.personId) : loadedCorrections;
  // 1e9145d4 — the kind of day each OVERTIME row is asking for, so a rest-day or public-holiday plan is
  // impossible to miss while saying no is still cheap. Resolved through scheduleFor (the same resolver the
  // clocking path uses), and ONLY for overtime rows: a clock-time correction is about punches, not about
  // what the day is worth. This is also the reason the item does NOT add escalation above four hours —
  // overtime has no second approval level, so the answer is to put the fact in front of the one approver.
  // r292: guarded for the same reason as the queue above — `dayTypesForPairs` opens a tenant transaction
  // even for an empty pair list, so an unconditional call would refuse on a tenant without Attendance.
  const otDayTypes = attendanceOn
    ? await dayTypesForPairs(
        s,
        corrections
          .filter(isOvertimeCorrection)
          .filter(c => (c.workflow?.routingVersion !== 3 && c.workflow?.routingVersion !== 4) || admin || manager)
          .map((c) => ({ employmentId: c.employmentId, date: c.attendanceDate })),
      )
    : new Map<string, PlanOtDayType>();
  // "Long plan": four hours or more. That is the threshold the rejected auto-escalation rule named, kept
  // as a MARKER rather than a gate — the plan's explicit decision.
  const LONG_PLAN_MINUTES = 4 * 60;

  // Employment-review queues (0110): the manager stage (assigned to the caller's own employment, even
  // without the `manager` platform role) + the HR stage (admin-only).
  const tReview = await getTranslations('review');
  const own=!focus&&!attendanceOnly&&s.personId?await myOwnEmploymentSubjects(s,{profileEdit:true}):[];
  const [managerReviews,hrReviews]=await Promise.all([
    focus?.kind==='managerReview'?listReviews(s,{status:'pending_manager',requestId:focus.id}):Promise.all(own.map(subject=>pendingManagerReviewsFor(s,subject.employmentId))).then(rows=>[...new Map(rows.flat().map(row=>[row.id,row])).values()]),
    admin&&include('hrReview')?listReviews(s,{status:'pending_hr',requestId:focusedId('hrReview'),asHr:true}):Promise.resolve([]),
  ]);

  // A request that waits for the viewer as an outside approver is shown once, with the fields approved for that. (A
  // stand-in's own list can already hold it.)
  const outsideLeave = leaveTurnRead?.outside.requests ?? [];
  const listedLeave = leave.filter((r) => r.status === 'pending' && !outsideLeave.some((own) => own.id === r.id));
  const pendingLeave: LeaveApprovalRow[] = [...listedLeave, ...outsideLeave.map(outsideLeaveRow)];
  // ADR-0068 §6: eagerly fetch the per-date breakdown for each visible PENDING leave row. A non-empty result
  // means this is a per-date-approval request → render the per-date decision modal trigger instead of the
  // whole-request approve/reject. An empty result → the ordinary single control. RLS scopes each breakdown
  // to the viewer. ADR-0181 1.4: one set read for every pending row (one transaction, one statement), not one
  // read per row; a failed read still fails the page.
  const breakdowns = await leaveRequestDateBreakdowns(s, listedLeave.map((r) => r.id));
  for (const r of outsideLeave) breakdowns.set(r.id, r.dates.map((d) => ({ id: d.leaveDate, leaveDate: d.leaveDate, days: d.days, status: d.status, rejectReason: null, decidedAt: null, decidedBy: null })));
  // Partial Leave Approval — single-request model (ADR-0068): the per-date expander's label set.
  const locale = await getLocale();
  const dateBreakdownLabels = {
    viewDateBreakdown: t('viewDateBreakdown'),
    dateBreakdown: t('dateBreakdown'),
    dateColumn: t('date'),
    dayColumn: t('dayColumn'),
    daysColumn: t('daysColumn'),
    decisionColumn: t('decisionColumn'),
    reasonColumn: t('reasonColumn'),
    approve: t('approve'),
    reject: t('reject'),
    rejectReason: t('rejectReasonPlaceholder'),
    submitDecisions: t('submitDecisions'),
    statusPending: t('dateStatus.pending'),
    statusApproved: t('dateStatus.approved'),
    statusRejected: t('dateStatus.rejected'),
    employeeRemark: t('employeeRemark'),
    closeDialog: t('closeDialog'),
  };
  const mine = (personId: string | null) => s.personId != null && personId === s.personId;
  // Partial Leave Cancellation (ADR-0065): exclude the viewer's OWN cancellation requests (self-approval ban).
  const outsideCancellations = leaveTurnRead?.outside.cancellations ?? [];
  const pendingCancellations: LeaveCancellationApprovalRow[] = [
    ...leaveCancellations.filter((c) => !mine(c.personId) && !outsideCancellations.some((own) => own.id === c.id)), ...outsideCancellations.map(outsideCancellationRow)];
  if(focus){
    const focusedRows={leave:pendingLeave,leaveCancellation:pendingCancellations,attendance:corrections,claim:claims,
      resignation:resignations,managerReview:managerReviews,hrReview:hrReviews,replacementLeave:replacementRequests}[focus.kind];
    if(!focusedRows.some(row=>row.id===focus.id))notFound();
  }
  // Whose turn it is. A leave request or cancellation shows its decide controls to the person who decides it now,
  // answered by the owner of the task list (the current step's approver, its alternates, the stand-in rules and the
  // self-approval ban), as the phone does; never guessed from the step's kind. A group-wide administrator may clear any
  // step but their own request. The focused task and an employee's own task list already carry that answer; a manager's
  // and a company HR Admin's came with the lists above.
  const leaveTurn = decidesAll ? null
    : focus ? { leave: new Set([focus.id]), cancellations: new Set([focus.id]) }
      : leaveTurnRead?.decides
        ?? { leave: new Set(assignedTasks.filter((task) => task.kind === 'leave').map((task) => task.id)),
          cancellations: new Set(assignedTasks.filter((task) => task.kind === 'leaveCancellation').map((task) => task.id)) };
  const decidesLeave = (id: string) => leaveTurn === null || leaveTurn.leave.has(id);
  const decidesCancellation = (id: string) => leaveTurn === null || leaveTurn.cancellations.has(id);
  // The step's own name, as the approval template names it. A request without steps waits for the direct manager.
  const tChain = await getTranslations('leaveApproval');
  const stepNames: Partial<Record<string, string>> = {
    direct_manager: t('stageManager'),
    manager_manager: tChain('managerManager'),
    third_level_manager: tChain('thirdLevelManager'),
    fourth_level_manager: tChain('fourthLevelManager'),
    fifth_level_manager: tChain('fifthLevelManager'),
    department_head: tChain('departmentHead'),
    business_unit_head: tChain('businessUnitHead'),
    hr_admin: t('stageHr'),
    hr_manager: tChain('hrManager'),
    payroll: tChain('payroll'),
    custom_role: tChain('customRole'),
    specific_employee: t('stageSelectedEmployee'),
  };
  const stageLabel = (kind: string | null) => stepNames[kind ?? 'direct_manager'] ?? t('stageHr');
  /** Whose turn it is. A level that asks everybody at once names all who have not answered (bf9cab9e). */
  const waitingLabel = (r: { currentStepKind: string | null; openStepKinds: string[] }) =>
    r.openStepKinds.length > 1 ? new Intl.ListFormat(locale, { type: 'conjunction' }).format(new Set(r.openStepKinds.map(stageLabel))) : stageLabel(r.currentStepKind);
  const rm = (n: number) => `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2 })}`;

  // Category panel (2dec6406) — ONE population per category, taken from the SAME in-memory lists the
  // sections render (no SQL pending count anywhere), so panel badge = Pending card = section heading by
  // construction. Attendance vs Overtime is a ROW split of the one corrections list via the shared
  // isOvertimeCorrection predicate.
  const pendingCounts = {
    leave: pendingLeave.length,
    leaveCancellation: pendingCancellations.length,
    replacementLeave: replacementRequests.length,
    attendance: corrections.filter((c) => !isOvertimeCorrection(c)).length,
    overtime: corrections.filter(isOvertimeCorrection).length,
    claim: claimResult.page.total,
    resignations: resignations.length+resignationWork.actionableTotal,
    managerReviews: managerReviews.length,
    hrReviews: hrReviews.length,
    rewards: rewardReviews.length,
    probation: probationApprovals.items.length,
    contracts: contractWork.total,
  };
  // The All badge / unfiltered header total — now INCLUDING the two review queues, so header, All badge
  // and the All Pending card are one number.
  const allPending = Object.values(pendingCounts).reduce((a, b) => a + b, 0);

  // Which sections render under the selected category; the corrections section additionally row-filters.
  const focusedSection=focus?({leave:'leave',leaveCancellation:'leaveCancellation',attendance:'corrections',claim:'claims',resignation:'resignations',managerReview:'managerReviews',hrReview:'hrReviews',replacementLeave:'replacementLeave'} as const)[focus.kind]:null;
  const visible = (section: ApprovalSection) => focusedSection?section===focusedSection:(!attendanceOnly || section === 'corrections') && sectionVisible(category, section);
  const rowFilter = correctionsRowFilter(category);

  // The three DECIDED buckets for the summary cards (approved / rejected / cancelled). Pending never comes
  // from SQL — it is the sum of the visible sections' in-memory counts below. null → the card shows a dash
  // (categories without that state, and both review queues which decide confirm/extend instead).
  const decided = attendanceOnly||focus ? { approved: null, rejected: null, cancelled: null } : await decidedStatusCounts(s, scopeIds, category);

  // Approvals sort (09cda965): order EACH per-type section's already-loaded rows in the render layer
  // (no loader ORDER BY rewrite). Sort is stable + keyed on request id, so counts/permissions/visible
  // rows are unchanged and a re-sort preserves the (bulk-approval) selection keyed by id. Each section
  // names its own createdAt / display-name fields.
  const allSortedLeave = sortApprovalRows(pendingLeave, sort, { id: (r) => r.id, name: (r) => r.employee, createdAt: (r) => r.appliedOn });
  // AI v2 W6: the approver recommendation for each visible leave request assigned to this viewer, while its
  // worker may run (./leave-recommendations.tsx). "Passes every check" narrows the leave table to the requests
  // whose recommendation passed every check; it never selects or decides anything by itself.
  const recommendations = await readApprovalRecommendations(s, visible('leave') ? allSortedLeave.filter((r) => !r.outsideCompany).map((r) => r.id) : []);
  const passing = passingIds(recommendations);
  // c507f512: how the earlier application of a resubmission ended, one read for the rows that are one, under the viewer's
  // own access. A row that waits for them from outside their reporting line carries the reference only (outside-rows.ts).
  const earlierApplications = await leaveResubmissionNotes(s, visible('leave') ? allSortedLeave.filter((r) => r.resubmittedFromId).map((r) => r.id) : []);
  const leaveFilterPassing = !focus && leaveFilter === 'passing' && passing.size > 0;
  const sortedLeave = leaveFilterPassing ? allSortedLeave.filter((r) => passing.has(r.id)) : allSortedLeave;
  const recommendationRecordId = (id: string) => {
    const view = recommendations.views.get(id);
    return view?.kind === 'recommendation' ? view.recordId ?? undefined : undefined;
  };
  const sortedCancellations = sortApprovalRows(pendingCancellations, sort, { id: (r) => r.id, name: (r) => r.employee, createdAt: (r) => r.createdAt });
  const sortedReplacement = sortApprovalRows(replacementRequests, sort, { id: (r) => r.id, name: (r) => r.employee, createdAt: (r) => r.createdAt.toISOString() });
  const sortedClaims = claims;
  const sortedCorrections = sortApprovalRows(corrections, sort, { id: (r) => r.id, name: (r) => r.employee, createdAt: (r) => r.createdAt });

  const sortedResignations = sortApprovalRows(resignations, sort, { id: (r) => r.id, name: (r) => r.employee, createdAt: (r) => r.createdAt });
  const sortedManagerReviews = sortApprovalRows(managerReviews, sort, { id: (r) => r.id, name: (r) => r.employee, createdAt: (r) => r.createdAt });
  const sortedHrReviews = sortApprovalRows(hrReviews, sort, { id: (r) => r.id, name: (r) => r.employee, createdAt: (r) => r.createdAt });

  // Category panel (2dec6406): the corrections section is ONE shared Card, so attendance vs overtime is a
  // ROW-level filter of its already-sorted rows. Its SectionHeader count reads the filtered array so the
  // heading always equals the panel badge.
  const visibleCorrections = sortedCorrections.filter(rowFilter);
  // 9f7e15ef — the dates of one overtime application are one card; every other request keeps its own row.
  const { applications: overtimeApplications, others: correctionRows } = overtimeApplicationGroups(visibleCorrections);

  // The header total = the sum of the VISIBLE sections' counts (the current view's pending workload). On
  // the unfiltered view this equals allPending — header, All badge and All Pending card are one number.
  const total =
    (visible('leave') ? pendingLeave.length : 0) +
    (visible('leaveCancellation') ? pendingCancellations.length : 0) +
    (visible('replacementLeave') ? replacementRequests.length : 0) +
    (visible('claims') ? claimResult.page.total : 0) +
    (visible('corrections') ? visibleCorrections.length : 0) +
    (visible('resignations') ? pendingCounts.resignations : 0) +
    (visible('managerReviews') ? managerReviews.length : 0) +
    (visible('hrReviews') ? hrReviews.length : 0) +
    (visible('rewards') ? rewardReviews.length : 0) +
    (visible('probation') ? probationApprovals.items.length : 0) +
    (visible('contracts') ? contractWork.total : 0);

  // Return params every decide form posts back, so the redirect keeps the selected category + sort.
  const nav: NavParams = { category: category === 'all' ? '' : category, sort: sortParam ?? '' };

  // Bulk approval (fb99474b): which pending rows are BULK-selectable. Exactly the rows that today show a
  // single one-click approve/reject — i.e. NOT the viewer's own request, NOT a leave request or cancellation
  // that waits for somebody else, and NOT a per-date leave request (that one needs the per-date modal). Reviews,
  // profile changes and resignations are out of v1 scope (richer per-item decide flows) — no checkbox. Every
  // id here is re-checked server-side through assertCanDecide, so this is the UI filter, not the guard.
  // 2dec6406: rows come from the VISIBLE, row-FILTERED sections only — BulkSectionSelectAll keys off the
  // provider rows by type, so a filtered select-all can never touch hidden rows of the other sub-type.
  const leaveBulkActionable = (r: (typeof sortedLeave)[number]) =>
    !mine(r.personId) && decidesLeave(r.id) && (breakdowns.get(r.id)?.length ?? 0) === 0;
  const bulkRows: BulkRow[] = [
    ...(visible('leave')
      ? sortedLeave.filter(leaveBulkActionable).map((r) => ({ id: r.id, type: 'leave' as const, category: 'leave' as const, ...(recommendationRecordId(r.id) ? { recommendationRecordId: recommendationRecordId(r.id) } : {}) }))
      : []),
    ...(visible('leaveCancellation')
      ? sortedCancellations.filter((c) => decidesCancellation(c.id)).map((c) => ({ id: c.id, type: 'leaveCancellation' as const, category: 'leaveCancellation' as const }))
      : []),
    ...(visible('claims')
      ? sortedClaims.filter((c) => !mine(c.personId)).map((c) => ({ id: c.id, type: 'claim' as const, category: 'claim' as const }))
      : []),
    ...(visible('corrections')
      ? visibleCorrections
          .filter((c) => !mine(c.personId) && c.canDecide !== false)
          .map((c) => ({
            id: c.id,
            type: 'attendance' as const,
            ...(c.workflow ? {expectedStageIndex:c.workflow.currentStage, ...(c.workflow.currentParticipantSlot ? { expectedParticipantSlot: c.workflow.currentParticipantSlot } : {})} : {}),
            category: (isOvertimeCorrection(c) ? 'overtime' : 'attendance') as BulkCategory,
          }))
      : []),
  ];

  // Summary card (2dec6406): dash for buckets the selected category does not have.
  const bucket = (n: number | null) => (n == null ? '—' : n);
  const summaryCards: { key: string; label: string; value: number | string }[] = [
    { key: 'pending', label: t('summaryPending'), value: total },
    { key: 'approved', label: t('summaryApproved'), value: bucket(decided.approved) },
    { key: 'rejected', label: t('summaryRejected'), value: bucket(decided.rejected) },
    { key: 'cancelled', label: t('summaryCancelled'), value: bucket(decided.cancelled) },
  ];

  const claimSelectionScope = !focus && claimsOn && visible('claims') ? [...scopeIds].sort().join(',') : undefined;
  return (
    <BulkSelectionProvider rows={bulkRows} sort={sortParam ?? ''} category={nav.category}
      key={JSON.stringify([s.userId, scopeIds, nav.category, focus?.id])}
      claimSelectionScope={claimSelectionScope}
      claimsOutsidePage={claimSelectionScope !== undefined && claimResult.page.total > claims.length}>
    <div className={`flex w-full min-w-0 flex-col gap-6 lg:flex-row lg:items-start${bulkRows.length > 0 ? ' pb-24' : ''}`}>
      {/* 2dec6406: internal approval-task panel — INSIDE the page, between the main sidebar and the content.
          Sticky + independently scrollable on lg; below lg the same markup stacks above the content. */}
      {!focus&&<aside className="w-full shrink-0 lg:sticky lg:top-0 lg:max-h-screen lg:w-60 lg:overflow-y-auto">
        <CategoryPanel category={category} sort={sortParam} counts={pendingCounts} allCount={allPending} admin={admin} attendanceOnly={attendanceOnly} resignationAccess={resignationWork.total>0} resignationFyiCount={resignationWork.fyiTotal} />
      </aside>}
    <div className="min-w-0 flex-1 space-y-6">
      {/* 8cb7b089: on arrival at /approvals#approvals-leave(-cancellation) — the calendar pill deep-links —
          scroll to, focus, and briefly highlight the target section. Renders nothing itself. */}
      <AttentionOnArrival />
      {visible('rewards') && rewardReviews.length > 0 && <Card><SectionHeader title={t('rewards')} count={rewardReviews.length} /><ul className="divide-y divide-border">{rewardReviews.map(r => <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"><span>{r.cycle} · {r.name}</span><Link href={`/rewards/${r.id}?view=approvals`} className="font-medium text-primary hover:underline">{t('reviewRewards')}</Link></li>)}</ul></Card>}
      {visible('contracts')&&<ContractWorkSection items={contractWork.items} total={contractWork.total} pager={<Pager maxPageSize={100} state={pageState(contractQuery,contractWork.total,contractWork.items.length)} basePath="/approvals" params={{category,sort:sortParam}} paramNames={{page:"contractPage",size:"contractSize"}}/>}/>}
      {visible('probation') && probationApprovals.items.length > 0 && <Card aria-label={t('probation')}><SectionHeader title={t('probation')} count={probationApprovals.items.length} /><ul className="divide-y divide-border">{probationApprovals.items.map(item => <li key={item.partId} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"><span><span className="font-medium">{item.employeeName}</span> · {tProbation(probationTaskLabel(item.kind, item.partType).title, probationTaskLabel(item.kind, item.partType).values)}{item.dueOn && <span className="text-muted-foreground"> · {t('probationDue', { date: item.dueOn })}</span>}</span><Link href={item.href} className="font-medium text-primary hover:underline">{tProbation(probationTaskLabel(item.kind, item.partType).action, probationTaskLabel(item.kind, item.partType).values)}</Link></li>)}</ul>{probationApprovals.capped && <p className="border-t border-border p-4 text-sm text-muted-foreground">{t('probationCapped', { shown: probationApprovals.items.length })} <Link href="/lifecycle/probation?mine=1" className="font-medium text-primary hover:underline">{t('probationSeeAll')}</Link></p>}</Card>}

      <div data-tour="approvals-intro">
        <PageHeader
          title={t('title')}
          description={focus?t('focusedDescription'):total === 0 ? resignationWork.fyiTotal>0?tResignation('fyiDescription'):t('emptyDescription') : t('pendingDescription', { total })}
          // Header actions row (09cda965): Sort dropdown sits top-right. The bulk-approval item (fb99474b)
          // drops its global "Select all" toggle INTO this same flex row, to the LEFT of the sort control.
          actions={
            <div className="flex items-center gap-3" data-approvals-header-actions>
              <BulkSelectAllToggle />
              <ApprovalsSortControl value={sort} labels={sortLabels} />
            </div>
          }
        />
      </div>
      <ErrorBanner message={error} />
      {focus&&<Link href="/approvals" className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline">{t('viewAllAssigned')}</Link>}

      {/* 2dec6406: the four summary cards — Pending from the same in-memory lists as the badges/headings;
          Approved / Rejected / Cancelled from decidedStatusCounts, updating with the selected category. */}
      {!focus&&<div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {summaryCards.map((c) => (
          <Card key={c.key} className="p-5">
            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{c.label}</div>
            <div className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">{c.value}</div>
          </Card>
        ))}
      </div>}

      {/* 8cb7b089: stable section id (from the shared APPROVAL_SECTION_ID constant — the calendar pill href
          is built from the same source), scroll-mt for the floating shell, tabIndex so the arrival island
          can move focus here. data-tour stays — it drives the onboarding tour. */}
      {visible('leave') && (
      <Card
        id={APPROVAL_SECTION_ID.leave}
        tabIndex={-1}
        className="scroll-mt-24 overflow-hidden"
        data-tour="approvals-leave"
      >
        <SectionHeader title={t('leaveRequests')} count={pendingLeave.length} />
        {pendingLeave.length > 0 && (
          // R23: quick path to the team's planned absences, so an approver can check for clashes.
          <div className="flex justify-end border-b border-border px-4 py-1.5">
            <Link href="/leave" className="text-xs text-primary underline-offset-2 hover:underline">
              {t('teamCalendar')}
            </Link>
          </div>
        )}
        {recommendations.active && (() => {
          const all = approvalsReturnUrl({ category: nav.category, sort: nav.sort });
          return <PassingFilter active={leaveFilterPassing} count={passing.size} total={allSortedLeave.length}
            href={{ all: `${all}#${APPROVAL_SECTION_ID.leave}`, passing: `${all}${all.includes('?') ? '&' : '?'}leaveFilter=passing#${APPROVAL_SECTION_ID.leave}` }} />;
        })()}
        {pendingLeave.length === 0 ? (
          <p className="px-4 py-5 text-center text-sm text-muted-foreground">{t('noPendingLeave')}</p>
        ) : (
          <div className="overflow-x-auto" data-approvals-table-scroll="">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="w-8 px-4 py-2">
                  <BulkSectionSelectAll type="leave" />
                </th>
                <th className="px-4 py-2 font-medium">{t('code')}</th>
                <th className="px-4 py-2 font-medium">{t('employee')}</th>
                <th className="px-4 py-2 font-medium">{t('type')}</th>
                <th className="px-4 py-2 font-medium">{t('dates')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('days')}</th>
                {/* 33bf1a2d: Attachment — whether the employee filed a supporting document, so the approver
                    can open it without first drilling into the request. */}
                <th className="px-4 py-2 font-medium">{t('attachment')}</th>
                <th className="px-4 py-2 text-right font-medium" data-tour="approvals-decide">
                  {t('action')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sortedLeave.map((r) => (
                <Fragment key={r.id}>
                {/* a34eedde: stable per-row DOM id so the arrival island can flash the exact request
                    a calendar pill deep-linked to (hash `approvals-leave--<id>`). */}
                <tr id={approvalRowDomId(r.id)} tabIndex={-1} className="scroll-mt-24">
                  <td className="px-4 py-2.5">{leaveBulkActionable(r) && <BulkRowCheckbox id={r.id} type="leave" />}</td>
                  <td className="px-4 py-2.5">
                    <EmployeeCode code={r.employeeCode} />
                  </td>
                  {/* 33bf1a2d: the SHARED employee cell (avatar + name), same as My Leave → Requests. The
                      /personnel link is Approval Items' own — an approver checking history — and stays. */}
                  <td className="px-4 py-2.5">
                    <LeaveEmployeeCell
                      name={r.employee}
                      href={r.outsideCompany ? undefined : `/personnel/${r.employmentId}`}
                      linkTitle={t('viewHistory')}
                      company={r.outsideCompany}
                    />
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {/* 33bf1a2d: the SHARED leave-type chip. Emergency Leave (0106) — EL children are
                        ordinary ANNUAL/UNPAID requests sharing a parent_group_id; the tag rides on the
                        shared cell so both surfaces show the two halves as one EL. */}
                    <LeaveTypeCell
                      typeCode={r.typeCode}
                      typeName={r.leaveType}
                      groupLabel={r.isEmergencyGroup ? tLeave('emergency.groupLabel') : null}
                    >
                      {/* Phase-B #13 (ADR-0062): the EA s.37 paid-allowance decision for a maternity request.
                          FALSE ⇒ the allowance was withheld → the 98-day leave is granted UNPAID (with a reason);
                          TRUE ⇒ paid; NULL on a maternity row ⇒ inputs unconfirmed → defaulted to paid.
                          Approver-only context, so it rides as a child rather than forking the shared cell. */}
                      {r.typeCode === 'MATERNITY' && !r.outsideCompany && (
                        <div className="mt-0.5 text-xs">
                          {r.allowanceEligible === false ? (
                            <span className="text-amber-700 dark:text-amber-400">
                              {tLeave('maternity.allowanceWithheld', {
                                reason: tLeave(`maternity.reason.${r.maternityReason ?? 'qualifying_service'}`),
                              })}
                            </span>
                          ) : r.allowanceEligible === true ? (
                            <span className="text-muted-foreground">{tLeave('maternity.allowancePaid')}</span>
                          ) : (
                            <span className="text-muted-foreground">{tLeave('maternity.allowanceUnconfirmed')}</span>
                          )}
                        </div>
                      )}
                      {r.stepCount > 0 && (
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {r.openLevel ? t('askedTogether', r.openLevel) : <>{stageLabel(r.currentStepKind)} ·{' '}
                          {t('stepOfN', { n: (r.currentStepIndex ?? 0) + 1, total: r.stepCount })}</>}
                        </div>
                      )}
                    </LeaveTypeCell>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                    <time dateTime={r.startDate} className="whitespace-nowrap">{r.startDate}</time>{' → '}<time dateTime={r.endDate} className="whitespace-nowrap">{r.endDate}</time>
                    {/* R17 600be8ac ask #1: surface the applicant's own words so the approver's summary shows
                        WHY the leave was requested, not just the dates. Prefer the mandatory remark, else reason. */}
                    {(r.employeeRemark || r.reason) && (
                      <div className="mt-0.5 max-w-[16rem] whitespace-normal text-xs text-muted-foreground/80">
                        <span className="font-medium text-foreground/60">{t('employeeRemark')}:</span>{' '}
                        {r.employeeRemark || r.reason}
                      </div>
                    )}
                    {/* 60c7dca0 — filed for the employee by someone else (Leave › Request on Behalf). */}
                    {r.submittedByName && (
                      <div className="mt-0.5 max-w-[16rem] whitespace-normal text-xs text-muted-foreground/80" data-submitted-on-behalf>
                        {tOnBehalf('submittedOnBehalfBy', { name: r.submittedByName })}
                      </div>
                    )}
                    {(r.resubmittedFrom || r.resubmittedFromId) && (
                      <LeaveResubmissionLine reference={r.resubmittedFrom ?? requestRefOf(r.resubmittedFromId!)} outcome={earlierApplications.get(r.id)?.outcome} />
                    )}
                  </td>
                  {/* 33bf1a2d: the SHARED days cell — day count + the ADR-0048 duration label (which the
                      approver did NOT get before: a half-day request read as a bare "0.5") + the 0129
                      hourly window.
                      r80 follow-up: the applicant's remaining-balance sub-line (R23 2F-3, "13.5d left")
                      is GONE at the reporter's request — the Days column shows just the days. The balance
                      itself is untouched: it is still on the row's projection, still on the employee's
                      /personnel record one click away via the name link, and no calculation moved. */}
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    <LeaveDaysCell
                      days={r.days}
                      durationSuffix={durationLabel(tLeave, r.durationType, r.hours, r.halfDayEdge)}
                      durationType={r.durationType}
                      fromTime={r.fromTime}
                      toTime={r.toTime}
                      // fef49b9a — so a manager sees what they are approving BEFORE opening it. It stays
                      // ONE request with one approve action; only the day breakdown is shown.
                      splitRows={leaveDisplaySplit({
                        leaveTypeName: r.leaveType,
                        days: r.days,
                        unpaidDays: r.unpaidDays,
                        unpaidTypeName,
                        unpaidFallbackLabel: tLeave('unpaidPortionLabel'),
                      })}
                    />
                  </td>
                  {/* 33bf1a2d: Attachment. `hasDocument` is already part of the shared leave-request
                      projection in core/read.ts, so this column adds NO query and no per-row fetch. */}
                  <td className="px-4 py-2.5">
                    {r.outsideCompany && r.hasDocument ? (
                      // 10420: this approver is told that a document is attached; HR opens it.
                      <div className="text-xs" data-document-with-hr="">
                        <div>{t('documentAttached')}</div>
                        <div className="text-muted-foreground">{t('documentAskHr')}</div>
                      </div>
                    ) : (
                    <LeaveAttachmentCell
                      href={r.hasDocument ? `/me/leave/attachment/${r.id}?inline=1` : null}
                      label={t('viewDocument')}
                    />
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    {mine(r.personId) ? (
                      <span className="flex justify-end text-xs text-muted-foreground">{decideLabels.yourRequest}</span>
                    ) : !decidesLeave(r.id) ? (
                      // Waiting for somebody else: the viewer sees whose step it is, not buttons.
                      <span className="flex justify-end text-xs text-muted-foreground">{waitingLabel(r)}</span>
                    ) : (breakdowns.get(r.id)?.length ?? 0) > 0 ? (
                      // Partial Leave Approval — single-request model (ADR-0068): this request has per-date
                      // sub-rows → an explicit "Review dates" action (d6429eb4 renamed the LABEL only; the
                      // key `viewDateBreakdown` and the flow are untouched) opens the per-date decision
                      // MODAL (R18 7e532d23 — reporter's expected UX; one inbox row, one batch submit).
                      <div className="flex justify-end">
                        <LeaveDateBreakdown
                          requestId={r.id}
                          dates={breakdowns.get(r.id)!}
                          locale={locale}
                          remark={r.employeeRemark || r.reason}
                          labels={dateBreakdownLabels}
                          nav={nav}
                          recommendationRecordId={recommendationRecordId(r.id)}
                        />
                      </div>
                    ) : (
                      // Ordinary request (no per-date rows): one approve/reject control (reject requires a reason).
                      <LeaveDecideControls id={r.id} labels={leaveDecideLabels} nav={nav} recommendationRecordId={recommendationRecordId(r.id)} />
                    )}
                  </td>
                </tr>
                {/* AI v2 W6: the recommendation under its request, full width (8 columns), or nothing. */}
                <LeaveRecommendationRow leaveRequestId={r.id} recommendations={recommendations} columns={8} />
                </Fragment>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Card>
      )}

      {/* Partial Leave Cancellation (ADR-0065): pending employee requests to give back a subset of approved
          leave dates. Each card shows the ORIGINAL dates, the date(s) to cancel (highlighted), the remaining
          dates, days, and reason, with Approve/Reject. Self-requests are excluded above (self-approval ban). */}
      {visible('leaveCancellation') && (
      <Card id={APPROVAL_SECTION_ID.leaveCancellation} tabIndex={-1} className="scroll-mt-24 overflow-hidden">
        <SectionHeader title={t('leaveCancellationTitle')} count={pendingCancellations.length} />
        {pendingCancellations.length === 0 ? (
          <p className="px-4 py-5 text-center text-sm text-muted-foreground">{t('noPendingCancellations')}</p>
        ) : (
          <div className="overflow-x-auto" data-approvals-table-scroll="">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="w-8 px-4 py-2">
                  <BulkSectionSelectAll type="leaveCancellation" />
                </th>
                <th className="px-4 py-2 font-medium">{t('code')}</th>
                <th className="px-4 py-2 font-medium">{t('employee')}</th>
                <th className="px-4 py-2 font-medium">{t('type')}</th>
                <th className="px-4 py-2 font-medium">{t('originalDates')}</th>
                <th className="px-4 py-2 font-medium">{t('datesToCancel')}</th>
                <th className="px-4 py-2 font-medium">{t('remainingDates')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('days')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sortedCancellations.map((c) => (
                // a34eedde: same per-row DOM id convention for cancellation rows (hash
                // `approvals-leave-cancellation--<cancellationId>`).
                <tr key={c.id} id={approvalRowDomId(c.id)} tabIndex={-1} className="scroll-mt-24">
                  <td className="px-4 py-2.5">
                    {decidesCancellation(c.id) && <BulkRowCheckbox id={c.id} type="leaveCancellation" />}
                  </td>
                  <td className="px-4 py-2.5">
                    <EmployeeCode code={c.employeeCode} />
                  </td>
                  {/* 33bf1a2d (r80 follow-up): the leave-CANCELLATION queue was left on the pre-r77 look —
                      a bare bold name and plain type text — while the leave-request table directly above it
                      had been restyled. Both queues now render the SAME shared cells, so the two tables on
                      this one screen match and can no longer drift apart. */}
                  <td className="px-4 py-2.5">
                    <LeaveEmployeeCell
                      name={c.employee}
                      href={c.outsideCompany ? undefined : `/personnel/${c.employmentId}`}
                      linkTitle={t('viewHistory')}
                      company={c.outsideCompany}
                    />
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {/* A cancellation row carries no parent_group_id, so no Emergency Leave (0106) tag —
                        the chip + icon are the same palette (styleFor) as every other leave surface. */}
                    <LeaveTypeCell typeCode={c.typeCode} typeName={c.leaveType}>
                      {/* r301 (83511d3b) — the leave's state while the cancellation waits, and the LEVEL it is
                          waiting at in the copy of the original request's approval chain (stepCount 0 ⇒ a
                          single-level chain, which has no level to show). */}
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="inline-flex rounded-full bg-orange-50 px-2 py-0.5 text-[11px] font-medium text-orange-800 dark:bg-orange-500/10 dark:text-orange-400">
                          {tLeave('pendingCancellationStatus')}
                        </span>
                        {c.stepCount > 0 && (
                          <span>
                            {c.openLevel ? t('askedTogether', c.openLevel) : <>{stageLabel(c.currentStepKind)} ·{' '}
                            {t('stepOfN', { n: (c.currentStepIndex ?? 0) + 1, total: c.stepCount })}</>}
                          </span>
                        )}
                      </div>
                    </LeaveTypeCell>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                    {c.originalStart} → {c.originalEnd}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {c.cancelDates.map((d) => (
                        <span
                          key={d}
                          className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium tabular-nums text-amber-700 dark:bg-amber-500/10 dark:text-amber-400"
                        >
                          {d}
                        </span>
                      ))}
                    </div>
                    {c.reason && <div className="mt-1 text-xs text-muted-foreground">{c.reason}</div>}
                  </td>
                  <td className="px-4 py-2.5 text-xs tabular-nums text-muted-foreground">
                    {c.remainingDates.length > 0 ? c.remainingDates.join(', ') : '—'}
                  </td>
                  {/* The SHARED days cell. A cancellation has no duration type / hourly window of its own
                      (it gives back whole dates off an approved request), so it renders the day count and
                      nothing else — the same as every other Days column on this screen. */}
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    <LeaveDaysCell days={c.requestedDays} />
                  </td>
                  <td className="px-4 py-2.5">
                    {/* The same rule as the leave table above: buttons for the person whose turn it is, the step's
                        name for everyone else. The service (decideLeaveCancellation) stays the authority. */}
                    {!decidesCancellation(c.id) ? (
                      <span className="flex justify-end text-xs text-muted-foreground">{waitingLabel(c)}</span>
                    ) : (
                      <DecideButtons action={decideLeaveCancellationAction} id={c.id} labels={decideLabels} nav={nav} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Card>
      )}

      {/* 5ff7daff — REPLACEMENT LEAVE REQUESTS. The queue that did not exist: `decideReplacementLeaveRequest`
          shipped in 296fc027 with no caller anywhere, so an employee's claim was submitted and then sat
          unseen, and not one credit was ever minted in production. This section is that caller.

          It sits in the Leave group beside the other two leave queues because that is where an approver
          looks, and it is deliberately NOT bulk-selectable: every other bulk kind is a single fact to accept
          or refuse, while a replacement claim is a LIST OF WORKED DATES whose whole point is that they are
          checked line by line. Approving here mints one credit per worked date with the expiry counted from
          this decision — see core/replacement-request.ts. */}
      {visible('replacementLeave') && (
      <Card className="overflow-hidden">
        <SectionHeader title={t('replacementLeaveTitle')} count={replacementRequests.length} />
        {replacementRequests.length === 0 ? (
          <p className="px-4 py-5 text-center text-sm text-muted-foreground">{t('noPendingReplacement')}</p>
        ) : (
          <div className="overflow-x-auto" data-approvals-table-scroll="">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">{t('code')}</th>
                <th className="px-4 py-2 font-medium">{t('employee')}</th>
                <th className="px-4 py-2 font-medium">{t('replacementDatesWorked')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('days')}</th>
                <th className="px-4 py-2 font-medium">{t('reason')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sortedReplacement.map((r) => (
                <tr key={r.id} id={approvalRowDomId(r.id)} tabIndex={-1} className="scroll-mt-24">
                  <td className="px-4 py-2.5">
                    <EmployeeCode code={r.employeeCode} />
                  </td>
                  <td className="px-4 py-2.5">
                    <LeaveEmployeeCell
                      name={r.employee}
                      href={`/personnel/${r.employmentId}`}
                      linkTitle={t('viewHistory')}
                    />
                  </td>
                  {/* Every worked date, with its own figure — the reporter asked to see the claim line by
                      line, and a manager approving time already worked has to be able to check each one. */}
                  <td className="px-4 py-2.5">
                    <div className="flex flex-col gap-1">
                      {/* r336 cbfa8b0b — THE CREDIT SOURCE IS NAMED ON EVERY ROW, and for a Section B row the
                          four facts an approver needs to check it are printed beside the claim: the scheduled
                          shift end, the actual clock-out, the window the employee claimed and the minutes
                          that earned the credit. It is shown rather than inferred because it is not
                          inferable — an Hour-unit Section A claim also carries a from/to pair, so "has times"
                          was never the question. A line written before r336 reads as Section A, which is what
                          it was (core/replacement-request.ts's claimLineView maps NULL to that). */}
                      {r.dates.map((d) => (
                        <div key={d.workedDate} className="tabular-nums text-xs text-muted-foreground">
                          <span className="font-medium text-foreground/80">{d.workedDate}</span>
                          {' · '}
                          <span data-testid="approval-credit-source">
                            {d.sourceType === 'extended_hours' ? t('creditSourceExtended') : t('creditSourceNonWorkingDay')}
                          </span>
                          {d.sourceType === 'extended_hours' ? (
                            <span data-testid="approval-credit-extended-detail">
                              {d.shiftEnd ? ` · ${t('creditShiftEnd')} ${d.shiftEnd.slice(0, 5)}` : ''}
                              {/* ⚠️ r353 — THE ABSENCE IS PRINTED NOW. This used to render nothing at all when
                                  `actualClockOut` was NULL, so a claim with no clock-out behind it and a claim
                                  the approver had simply not read looked identical on the row. */}
                              {' · '}
                              {d.actualClockOut ? `${t('creditClockOut')} ${d.actualClockOut.slice(0, 5)}` : t('creditClockOutNone')}
                              {d.fromTime && d.toTime ? ` · ${d.fromTime.slice(0, 5)} → ${d.toTime.slice(0, 5)}` : ''}
                              {d.eligibleMinutes != null ? ` · ${t('creditEligibleMinutes', { duration: tCredit('hours', hoursValues(d.eligibleMinutes)) })}` : ''}
                              {/* ⚠️⚠️ r353 cbfa8b0b · MONEY · THE WARNING THAT REPLACED A KERNEL CONTROL.
                                  Until r353 `eligibleExtendedMinutes` CLIPPED the claim to this clock-out and
                                  CAPPED it at the attendance engine's measured figure, so a claim that ran past
                                  what was recorded quietly shrank — and the reporter's own example shrank to
                                  zero. The owner reversed both: the employee's window is the claim. Replacement
                                  leave blocks overtime pay for the same hours (ADR-0033) and converts to cash on
                                  expiry, so THIS APPROVER IS NOW THE ONLY CHECK, which is why the difference is
                                  drawn as a warning rather than left to be noticed among the times above.

                                  DERIVED, NOT STORED — no migration. `assessExtendedClaim` is the SAME function
                                  that produced the eligible minutes on the employee's own screen, run here over
                                  the two times already on the claim line, so the two surfaces cannot disagree
                                  about one row. "No record" and "clocked out earlier" are told apart because
                                  they are different questions for an approver: one is a missing fact, the other
                                  is a contradicted one. */}
                              {(() => {
                                if (!d.fromTime || !d.toTime) return null;
                                const a = assessExtendedClaim({
                                  claimStart: d.fromTime,
                                  claimEnd: d.toTime,
                                  shiftEnd: d.shiftEnd,
                                  actualClockOut: d.actualClockOut,
                                });
                                if (a.hasClockOut && !a.exceedsClockOut) return null;
                                return (
                                  <span
                                    className="mt-1 block rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                                    data-testid="approval-credit-clock-out-warning"
                                  >
                                    {a.hasClockOut
                                      ? t('creditWarnPastClockOut', {
                                          claimEnd: d.toTime.slice(0, 5),
                                          clockOut: (d.actualClockOut ?? '').slice(0, 5),
                                        })
                                      : t('creditWarnNoClockOut', { date: d.workedDate })}
                                  </span>
                                );
                              })()}
                            </span>
                          ) : (
                            (d.fromTime && d.toTime ? ` · ${d.fromTime.slice(0, 5)} → ${d.toTime.slice(0, 5)}` : '')
                          )}
                          {' · '}
                          <span>{tCreditReview('requestedCredit')}</span>{' '}
                          {r.unit === 'hour'
                            ? `${(d.hours ?? 0).toFixed(2)} ${tLeave('breakdown.replacement.unitHour')}`
                            : `${(d.days ?? 0).toFixed(2)} ${tLeave('breakdown.replacement.unitDay')}`}
                          <LeaveCreditClaimReviewNotice review={d.claimReview??null}/>
                        </div>
                      ))}
                    </div>
                  </td>
                  {/* The banked figure is ALWAYS days — an Hour request is converted over the standard day by
                      the service — so the hour total rides alongside rather than replacing it. */}
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    <div className="font-medium">{r.dates.some(d=>leaveCreditClaimReviewBlocks(d.claimReview))?tCreditReview('creditUnavailable'):r.dates.some(d=>d.claimReview?.basis==='formula')?`${tCreditReview('requestedCredit')} · ${r.totalDays.toFixed(2)}`:r.totalDays.toFixed(2)}</div>
                    {r.unit === 'hour' && (
                      <div className="text-xs text-muted-foreground">
                        {r.totalHours.toFixed(2)} {tLeave('breakdown.replacement.unitHour')}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">{r.reason ?? '\u2014'}</td>
                  <td className="px-4 py-2.5">
                    {mine(r.personId) ? (
                      <span className="flex justify-end text-xs text-muted-foreground">{decideLabels.yourRequest}</span>
                    ) : (
                      // Posts to decideReplacementLeaveRequestAction — the action that had no caller. It takes
                      // `requestId` (not the `id` DecideButtons posts), and `returnTo` is read BY VALUE so the
                      // decision lands back on this filtered inbox rather than on My Leave (AGENTS.md rule 17).
                      <div className="flex items-center justify-end gap-2">
                        <ActionNavigateForm action={decideReplacementLeaveRequestAction}>
                          <input type="hidden" name="requestId" value={r.id} />
                          <input type="hidden" name="decision" value="approved" />
                          <input type="hidden" name="returnTo" value="approvals" />
                          <NavFields nav={nav} />
                          <Button type="submit" size="sm" disabled={r.dates.some(d=>leaveCreditClaimReviewBlocks(d.claimReview))}>
                            {decideLabels.approve}
                          </Button>
                        </ActionNavigateForm>
                        <ActionNavigateForm action={decideReplacementLeaveRequestAction}>
                          <input type="hidden" name="requestId" value={r.id} />
                          <input type="hidden" name="decision" value="rejected" />
                          <input type="hidden" name="returnTo" value="approvals" />
                          <NavFields nav={nav} />
                          <Button type="submit" size="sm" variant="outline">
                            {decideLabels.reject}
                          </Button>
                        </ActionNavigateForm>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Card>
      )}

      {visible('claims') && (
      <Card className="overflow-hidden">
        <SectionHeader title={t('claims')} count={claimResult.page.total} />
        {!focus&&<Pager basePath="/approvals" params={{category:categoryParam,sort:sortParam}} paramNames={{page:'claimsPage',size:'claimsSize'}} state={claimResult.page} />}
        {claims.length === 0 ? (
          <p className="px-4 py-5 text-center text-sm text-muted-foreground">{t('noPendingClaims')}</p>
        ) : (
          <div className="overflow-x-auto" data-approvals-table-scroll="">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="w-8 px-4 py-2">
                  <BulkSectionSelectAll type="claim" />
                </th>
                <th className="px-4 py-2 font-medium">{t('code')}</th>
                <th className="px-4 py-2 font-medium">{t('employee')}</th>
                <th className="px-4 py-2 font-medium">{t('type')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('amount')}</th>
                <th className="px-4 py-2 font-medium">{t('dates')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sortedClaims.map((c) => (
                <tr key={c.id} id={approvalRowDomId(c.id)} tabIndex={-1} className="scroll-mt-24">
                  <td className="px-4 py-2.5">{!mine(c.personId) && <BulkRowCheckbox id={c.id} type="claim" />}</td>
                  <td className="px-4 py-2.5">
                    <EmployeeCode code={c.employeeCode} />
                  </td>
                  <td className="px-4 py-2.5 font-medium">{c.claimantName}</td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {c.typeName}
                    {c.attachments.map((a) => (
                      <a key={a.id} href={`/claims/attachment/${a.id}?inline=1`} target="_blank" rel="noopener noreferrer" className="ml-2 text-xs text-primary underline-offset-2 hover:underline">
                        ↗ {t('receipt')}
                      </a>
                    ))}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{rm(c.amount)}</td>
                  <td className="px-4 py-2.5 tabular-nums text-muted-foreground">{c.incurredOn}</td>
                  <td className="px-4 py-2.5">
                    <DecideButtons action={approveClaimAction} id={c.id} disabled={mine(c.personId)} labels={decideLabels} rejectReasonLabel={t('rejectReasonPlaceholder')} nav={nav} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Card>
      )}

      {/* 2dec6406: ONE shared section for clock-time corrections AND overtime — the attendance / overtime
          panel entries row-filter it (visibleCorrections), and the heading count reads the filtered array
          so heading = badge. */}
      {visible('corrections') && (
      <Card className="overflow-hidden" data-tour="approvals-corrections">
        <SectionHeader title={t('attendanceCorrections')} count={visibleCorrections.length} />
        {visibleCorrections.length === 0 ? (
          <p className="px-4 py-5 text-center text-sm text-muted-foreground">{t('noPendingCorrections')}</p>
        ) : (<>
          {overtimeApplications.map((rows) => (
            <OvertimeApplicationCard key={rows[0].overtimeApplicationId} rows={rows} dayTypes={otDayTypes} decidable={(c) => !mine(c.personId) && c.canDecide !== false} own={mine(rows[0].personId)} />
          ))}
          {correctionRows.length > 0 && (
          <div className="overflow-x-auto" data-approvals-table-scroll="">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="w-8 px-4 py-2">
                  <BulkSectionSelectAll type="attendance" />
                </th>
                <th className="px-4 py-2 font-medium">{t('code')}</th>
                <th className="px-4 py-2 font-medium">{t('employee')}</th>
                <th className="px-4 py-2 font-medium">{t('date')}</th>
                <th className="px-4 py-2 font-medium">{t('proposed')}</th>
                <th className="px-4 py-2 font-medium">{t('reason')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {correctionRows.map((c) => (
                <tr key={c.id} id={approvalRowDomId(c.id)} tabIndex={-1} className="scroll-mt-24">
                  <td className="px-4 py-2.5">{!mine(c.personId) && <BulkRowCheckbox id={c.id} type="attendance" />}</td>
                  <td className="px-4 py-2.5">
                    <EmployeeCode code={c.employeeCode} />
                  </td>
                  <td className="px-4 py-2.5 font-medium">{c.employee}</td>
                  <td className="px-4 py-2.5 tabular-nums text-muted-foreground">{c.attendanceDate}</td>
                  <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                    {(c.proposedCheckIn || c.clockChanges) && <p className="text-xs text-muted-foreground">{t('originalTimes')}: {c.originalClockSnapshot == null ? t('originalNotRecorded') : c.originalClockSnapshot.attendanceId == null ? t('originalNoRecord') : `${c.originalClockSnapshot.originalCheckIn ?? '—'} → ${c.originalClockSnapshot.originalCheckOut ?? '—'}`}</p>}
                    <AttendanceUnclockedEvidence work={c.originalClockSnapshot?.unclockedWork}/>
                    {(c.plannedStartTime || c.plannedEndTime) && <p className="text-xs text-muted-foreground">
                      {tHistory('plannedWindow')}: {c.plannedStartTime?.slice(0,5) ?? tHistory('notRecorded')} → {c.plannedEndTime?.slice(0,5) ?? tHistory('notRecorded')}
                      {c.plannedStartTime && c.plannedEndTime && c.plannedEndTime <= c.plannedStartTime ? ` (${tHistory('nextDay')})` : ''}
                    </p>}
                    {c.clockChanges && <div><p className="font-medium">{tClock('proposed')}</p>{c.clockChanges.entries.length ? <ul>{c.clockChanges.entries.map((entry,i)=><li key={i}>{entry.punchAt} · {tClock(entry.direction)}</li>)}</ul> : <p>{tClock('empty')}</p>}</div>}
                    {c.proposedCheckIn
                      ? `${c.proposedCheckIn.slice(0, 5)}${c.proposedCheckOut ? ` → ${c.proposedCheckOut.slice(0, 5)}` : ''}`
                      : ''}
                    {c.adminAmendment&&<p className="mt-1 rounded bg-muted p-2 text-xs">{tClock('administratorAmendment')}: {c.adminAmendment.checkIn??'—'} → {c.adminAmendment.checkOut??'—'} · {c.adminAmendment.reason}</p>}
                    {c.requestedOtMinutes != null
                      ? `${c.proposedCheckIn ? ' · ' : ''}${t('otHoursLabel')} ${formatMinutesToHM(c.requestedOtMinutes)}`
                      : ''}
                    {/* 1e9145d4 — the two facts an overtime approver must not have to work out for
                        themselves. An ordinary working day gets no chip: a marker on everything marks
                        nothing. No new section, no new column — this rides in the Proposed cell that
                        already carries the hours. */}
                    {c.requestedOtMinutes != null && (
                      <span className="ml-1.5 inline-flex flex-wrap gap-1 align-middle">
                        {otDayTypes.get(`${c.employmentId}|${c.attendanceDate}`) === 'rest_day' && (
                          <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-400">
                            {t('otDayRestDay')}
                          </span>
                        )}
                        {otDayTypes.get(`${c.employmentId}|${c.attendanceDate}`) === 'holiday' && (
                          <span className="rounded-full bg-violet-50 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:bg-violet-500/10 dark:text-violet-400">
                            {t('otDayHoliday')}
                          </span>
                        )}
                        {c.requestedOtMinutes >= LONG_PLAN_MINUTES && (
                          <span className="rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:bg-sky-500/10 dark:text-sky-400">
                            {t('otLongPlan')}
                          </span>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {c.reason ?? '—'}
                    {c.hasAttachment && <div className="mt-1"><LeaveAttachmentCell href={`/attendance/requests/attachment/${c.id}?inline=1`} label={t('attachment')} /></div>}
                    {c.workflow && <AttendanceWorkflowProgress workflow={c.workflow} status={c.status} />}
                  </td>
                  <td className="px-4 py-2.5">
                    <DecideButtons
                      workflowStage={c.workflow?.currentStage}
                      workflowParticipant={c.workflow?.currentParticipantSlot}
                      action={approveCorrectionAction}
                      rejectReasonLabel={t('rejectReasonPlaceholder')}
                      id={c.id}
                      disabled={mine(c.personId) || c.canDecide === false}
                      remarksLabel={(c.workflow?.routingVersion === 2 || (c.workflow?.routingVersion === 3 || c.workflow?.routingVersion === 4)) ? tHistory('remarks') : undefined}
                      labels={c.canDecide === false && !mine(c.personId) ? {...decideLabels, yourRequest: tHistory('pendingStage')} : decideLabels}
                      nav={nav}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          )}
        </>)}
      </Card>
      )}


      {visible('resignations')&&resignationWork.total>0&&<section aria-label={t('resignations')} className="space-y-4"><div className="flex flex-wrap gap-3 text-sm text-muted-foreground"><span>{tResignation('decisionCount',{count:resignationWork.actionableTotal})}</span><span>{tResignation('fyiCount',{count:resignationWork.fyiTotal})}</span></div>{resignationWork.cases.map(value=><ResignationCaseCard key={value.id} initial={value} today={todayInKualaLumpur()} fyi={!resignationWork.items.some(item=>item.caseId===value.id&&item.kind!=='fyi'&&item.actionable)}/>)}<Pager maxPageSize={100} state={pageState(resignationQuery,resignationWork.total,resignationWork.items.length)} basePath="/approvals" params={{category,sort:sortParam,claimsPage,claimsSize}} paramNames={{page:"resignationPage",size:"resignationSize"}}/></section>}
      {admin && visible('resignations') && (resignations.length>0||!resignationWork.items.length) && (
        <Card className="overflow-hidden">
          <SectionHeader title={t('resignations')} count={resignations.length} />
          {resignations.length === 0 ? (
            <p className="px-4 py-5 text-center text-sm text-muted-foreground">{t('noPendingResignations')}</p>
          ) : (
            <div className="overflow-x-auto" data-approvals-table-scroll="">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">{t('code')}</th>
                  <th className="px-4 py-2 font-medium">{t('employee')}</th>
                  <th className="px-4 py-2 font-medium">{t('lastWorkingDay')}</th>
                  <th className="px-4 py-2 font-medium">{t('reason')}</th>
                  <th className="px-4 py-2 text-right font-medium">{t('action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sortedResignations.map((r) => (
                  <tr key={r.id} id={approvalRowDomId(r.id)} tabIndex={-1} className="scroll-mt-24">
                    <td className="px-4 py-2.5">
                      <EmployeeCode code={r.employeeCode} />
                    </td>
                    <td className="px-4 py-2.5 font-medium">
                      <Link
                        href={`/personnel/${r.employmentId}`}
                        className="underline-offset-2 hover:text-primary hover:underline"
                        title={t('viewHistory')}
                      >
                        {r.employee}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-muted-foreground">{r.lastWorkingDay}</td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {r.reason ?? '—'}
                      {/* #42cff598: one "View document" link per attached supporting document (RLS-scoped). */}
                      {r.documents.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                          {r.documents.map((d) => (
                            <a
                              key={d.id}
                              href={`/me/resignation/attachment/${d.id}?inline=1`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-xs text-primary underline-offset-2 hover:underline"
                              title={d.fileName}
                            >
                              {t('viewDocument')}
                            </a>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <DecideButtons
                        action={decideResignationAction}
                        id={r.id}
                        disabled={mine(r.personId)}
                        labels={decideLabels}
                        nav={nav}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </Card>
      )}

      {/* Employment review — manager stage (0110). Visible to the assigned Direct Manager (even without
          the `manager` platform role) and to admins. */}
      {visible('managerReviews') && (
      <Card className="overflow-hidden">
        <SectionHeader title={tReview('managerStage')} count={managerReviews.length} />
        {managerReviews.length === 0 ? (
          <p className="px-4 py-5 text-center text-sm text-muted-foreground">{tReview('noManagerReviews')}</p>
        ) : (
          <ul className="divide-y divide-border">
            {sortedManagerReviews.map((r) => (
              <li key={r.id} id={approvalRowDomId(r.id)} tabIndex={-1} className="scroll-mt-24 px-4 py-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center">
                    {/* Employee ID left-of-name (feedback 38668d9b) */}
                    {r.employeeCode && <EmployeeCode code={r.employeeCode} className="mr-1.5" />}
                    <Link href={`/personnel/${r.employmentId}`} className="font-medium underline-offset-2 hover:text-primary hover:underline">
                      {r.employee}
                    </Link>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {tReview(`reviewType.${r.reviewType}` as 'reviewType.probation')} · {tReview('dueDate')} {r.dueDate}
                  </span>
                </div>
                <ActionNavigateForm action={submitManagerEvaluationAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="id" value={r.id} />
                  <NavFields nav={nav} />
                  <label className="text-xs text-muted-foreground">
                    {tReview('recommendation.label')}
                    <select name="recommendation" required className={`${inputCls} mt-1`}>
                      <option value="recommend_confirm">{tReview('recommendation.recommend_confirm')}</option>
                      <option value="recommend_extend">{tReview('recommendation.recommend_extend')}</option>
                      <option value="recommend_terminate">{tReview('recommendation.recommend_terminate')}</option>
                    </select>
                  </label>
                  <input name="comments" placeholder={tReview('managerComments')} className={`${inputCls} flex-1`} />
                  <Button type="submit" size="sm">
                    {tReview('submitEvaluation')}
                  </Button>
                </ActionNavigateForm>
              </li>
            ))}
          </ul>
        )}
      </Card>
      )}

      {/* Employment review — HR decision stage (0110, admin-only). */}
      {admin && visible('hrReviews') && (
        <Card className="overflow-hidden">
          <SectionHeader title={tReview('hrStage')} count={hrReviews.length} />
          {hrReviews.length === 0 ? (
            <p className="px-4 py-5 text-center text-sm text-muted-foreground">{tReview('noHrReviews')}</p>
          ) : (
            <ul className="divide-y divide-border">
              {sortedHrReviews.map((r) => (
                <li key={r.id} id={approvalRowDomId(r.id)} tabIndex={-1} className="scroll-mt-24 px-4 py-3">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="flex items-center">
                      {/* Employee ID left-of-name (feedback 38668d9b) */}
                      {r.employeeCode && <EmployeeCode code={r.employeeCode} className="mr-1.5" />}
                      <Link href={`/personnel/${r.employmentId}`} className="font-medium underline-offset-2 hover:text-primary hover:underline">
                        {r.employee}
                      </Link>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {tReview(`reviewType.${r.reviewType}` as 'reviewType.probation')}
                    </span>
                  </div>
                  {r.managerRecommendation && (
                    <div className="mb-2 text-xs text-muted-foreground">
                      {tReview('recommendation.label')}: {tReview(`recommendation.${r.managerRecommendation}` as 'recommendation.recommend_confirm')}
                      {r.managerComments ? ` · ${r.managerComments}` : ''}
                    </div>
                  )}
                  {/* R4 Build #4: progressive-disclosure HR-decision form — selecting Confirm / Extend /
                      Terminate reveals only that decision's fields. Advisory (records decision + letter). */}
                  <ReviewDecideForm reviewId={r.id} nav={nav} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
    </div>
    </BulkSelectionProvider>
  );
}
