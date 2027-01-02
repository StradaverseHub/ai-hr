/**
 * The signed-in person's own leave: the Leave Application History (c507f512), on its own screen Leave › Approval Status
 * (/leave/approval-status) since c7655244, and the rows of Upcoming Leave (r302) on Leave Request (/leave). Reads and
 * action owners are unchanged; what the address asks for is lib/own-leave-list.ts.
 */
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { leaveRequestDateBreakdowns, myEmployment, myEmploymentIdsAll, listLeaveTypes, employeeCancelOffers, pendingCancellationProgress } from '@/core/read';
import { leaveResubmissionRefusal, listActiveLeaveReasons, todayInKualaLumpur } from '@/packs/leave/service';
import { myUpcomingLeave, ownLeaveApprovalTrails, ownLeaveCancellations, ownLeaveRejections } from '@/core/my-leave';
import { ownLeaveRequestList, type OwnLeaveRow } from '@/core/own-leave-screens';
import { type UpcomingLeaveRow } from '@/components/leave/upcoming-leave';
import { LEAVE_HISTORY_TABS, applicationDateOutcomeRows, approvalProgress, approverKindLabelKey, approverLine, cancellationLines, isPartiallyApproved, ownLeaveWithdrawable, type HistoryLineDeps, type LeaveHistoryTab } from '@/lib/my-leave-history';
import { LEAVE_LIST_STATUSES, OWN_LEAVE_LIST_PATH, ownLeaveDatesReversed, ownLeaveListHref, ownLeaveNarrowed, ownLeaveParams, ownLeaveView, type OwnLeaveFilter, type OwnLeaveSearch } from '@/lib/own-leave-list';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { requestRefOf } from '@/lib/leave-credit-history';
import { leaveStepLevels } from '@/lib/leave-open-steps';
import { Card, pagerStepCls, pagerStepMutedCls } from '@/components/ui';
import { CancelDatesDialog } from '@/components/leave/cancel-dates-dialog';
import { EditLeaveDialog } from '@/components/leave/edit-leave-dialog';
import { CancelLeaveDialog } from '@/components/leave/cancel-leave-dialog';
import { ResubmitLeaveDialog } from '@/components/leave/resubmit-leave-dialog';
import { LeaveDateOutcome } from '@/components/leave/leave-date-outcome';
import { LeaveHistoryCards, type LeaveHistoryEntry } from '@/components/leave/leave-history-cards';
import { OwnListFilter, OwnListSort } from '@/components/leave/own-list-filter';
import { replacementNote } from '@/lib/leave-annual-replacement-words';
import { durationLabel } from '@/lib/leave-duration';
import { leaveDisplaySplit } from '@/lib/leave-split';
import { leaveTypeEditOffer, orderLeaveTypesByOffer, type LeaveTypeOfferFacts } from '@/lib/leave-type-offer';
import { requestLeaveCancellationAction, editLeaveAction, cancelOwnLeaveAction, previewLeaveDeductionAction, leaveApplySummaryAction } from '@/app/leave/actions';
import { leaveResubmissionFormAction, resubmitLeaveAction } from '@/app/leave/resubmit-actions';

type OwnSession = Awaited<ReturnType<typeof scopedSession>>['s'];
type OwnMe = Pick<NonNullable<Awaited<ReturnType<typeof myEmployment>>>,'employmentId'>;
type OwnRequestRow = Awaited<ReturnType<typeof myUpcomingLeave>>[number];

/** r397 — WHOSE records: moved verbatim out of loadOwnLeaveHistory, which calls it. */
async function ownHistoryEmploymentIds(session: OwnSession, me: OwnMe): Promise<string[]> {
  // History: the viewer's OWN requests, and only those.
  //
  // This used to be a two-branch destructure of eight names. afd0a87c emptied the admin branch of its
  // org-wide register, leaving it holding `companies` / `departments` / `employeeList` for the Employee
  // Details listing alone — and 388e53c2 moved that listing to app/leave/tracker/page.tsx, which reads
  // them there. So one path is left, and it is the self-service one. (An administrator never reaches this
  // line at all: the short page returns above.)
  //
  // 5f2e20fb — NARROWED IN SQL, not in JavaScript after the fact. The old shape read the scope-wide flat
  // list (capped at 200 rows) and then kept the viewer's own; RLS on leave_request is `can_see_employment`,
  // so a manager's subordinates filled that cap and the manager's OWN older records fell off the bottom of
  // it before the filter ever ran. Narrowing by employmentId makes the cap per-employee. This does NOT
  // resurrect the org-wide register: there is no company/status/approver dimension here, only "mine".
  //
  // The id list comes from myEmploymentIdsAll — the exact equivalent of the personId test it replaces, and
  // the reason it is not simply [me.employmentId]: a rehired person holds more than one employment and must
  // keep seeing the earlier one's records. Never allowed to be empty, because an empty `employmentIds`
  // applies NO narrowing at all in the read.
  const myEmploymentIds = (await myEmploymentIdsAll(session)).map((e) => e.employmentId);
  const historyEmploymentIds = myEmploymentIds.length > 0 ? myEmploymentIds : [me.employmentId];
  return historyEmploymentIds;
}

/**
 * r397 — Upcoming Leave rows, pre-translated for the client island. MOVED VERBATIM out of loadOwnLeaveHistory
 * (the display status and the row map), so the history route and the My Leave page share one projection.
 * `approvalTrails` must answer for every row in `upcomingRows`; a trail is a per-request fact
 * (ownLeaveApprovalTrails resolves each id on its own), so asking for more ids changes nothing about these.
 */
async function ownUpcomingView(
  upcomingRows: OwnRequestRow[],
  approvalTrails: Awaited<ReturnType<typeof ownLeaveApprovalTrails>>,
): Promise<UpcomingLeaveRow[]> {
  const t = await getTranslations('leave');
  const tMe = await getTranslations('me');
  /** The display status of a row: Pending Cancellation / Partially approved / the stored status. */
  const displayStatus = (r: OwnRequestRow) => {
    const pendingCancel = r.status === 'approved' && r.pendingCancellationId != null;
    const isPartial = isPartiallyApproved(r, approvalTrails.get(r.id));
    return pendingCancel
      ? { key: 'pendingCancellation', label: t('pendingCancellationStatus') }
      : isPartial
        ? { key: 'partial', label: tMe('leaveStatus.partiallyApproved') }
        : { key: r.status, label: t(`status.${r.status}`) };
  };
  // r302 — Upcoming Leave rows, pre-translated for the client island.
  const upcoming: UpcomingLeaveRow[] = upcomingRows.map((r) => {
    const st = displayStatus(r);
    return {
      id: r.id,
      leaveType: r.leaveType,
      startDate: r.startDate,
      endDate: r.endDate,
      days: Number(r.days),
      statusKey: st.key,
      statusLabel: st.label,
    };
  });
  return upcoming;
}

/**
 * r397 — Upcoming Leave, and only that: the approved and pending rows from today onwards, and the approval trails of
 * those rows alone (a split survivor is "Partially approved" by its application's outcome).
 *
 * 8c6b510b — `employmentIds`: Request on Behalf names the chosen employment, and the signed-in person's own are not asked for.
 */
export async function loadOwnUpcomingLeave({ session, me, employmentIds }: { session: OwnSession; me: OwnMe; employmentIds?: string[] }) {
  const today = todayInKualaLumpur();
  const historyEmploymentIds = employmentIds ?? await ownHistoryEmploymentIds(session, me);
  const upcomingRows = await myUpcomingLeave(session, historyEmploymentIds, today);
  // No rows ⇒ no trail can be read for any of them; ownLeaveApprovalTrails answers an empty Map for an empty list.
  const approvalTrails = upcomingRows.length > 0 ? await ownLeaveApprovalTrails(session, upcomingRows.map((r) => r.id)) : new Map();
  return ownUpcomingView(upcomingRows, approvalTrails);
}

/**
 * c507f512 — every read behind the Leave Application History, for the rows it shows and no others.
 *
 * The page of 20 comes first, in one transaction with the counts per status, the leave types to choose from and the
 * application `?request=` names (core/own-leave-screens.ts, where the own-person rule is). Then, for those rows only
 * and each as ONE read of the set: who decides them and the days inside them; and, only when such a row is on the
 * page, the dates that can be given back, the cancellations waiting, who cancelled and why something was rejected.
 */
export async function loadOwnLeaveHistory({ session, sp, locale }: { session: OwnSession; sp: OwnLeaveSearch; locale: string }) {
  const today = todayInKualaLumpur();
  const view = ownLeaveView(sp);
  const list = await ownLeaveRequestList(session, {
    status: view.status === 'all' ? null : view.status,
    leaveTypeIds: view.leaveTypeIds,
    from: view.from,
    to: view.to,
    oldestFirst: view.oldestFirst,
    after: view.after,
    before: view.before,
    openId: view.openId,
    locale,
  });
  const shown = [...list.rows, ...(list.opened && !list.rows.includes(list.opened) ? [list.opened] : [])];
  const ids = (rows: OwnLeaveRow[]) => rows.map((r) => r.id);
  const withStatus = (status: LeaveHistoryTab) => shown.filter((r) => r.status === status);
  const [approved, cancelled, rejected] = [withStatus('approved'), withStatus('cancelled'), withStatus('rejected')];
  const waiting = shown.flatMap((r) => (r.pendingCancellationId ? [r.pendingCancellationId] : []));
  const [approvalTrails, dateBreakdowns, cancellations, rejections] = await Promise.all([
    // r302 (6c9802c9) — WHO: the names of the people who decide the viewer's OWN requests (migration 0472; person RLS
    // hides them from an employee, and it is not widened). An id that is not the viewer's simply comes back absent.
    shown.length > 0 ? ownLeaveApprovalTrails(session, ids(shown)) : new Map() as Awaited<ReturnType<typeof ownLeaveApprovalTrails>>,
    shown.length > 0 ? leaveRequestDateBreakdowns(session, ids(shown)) : new Map() as Awaited<ReturnType<typeof leaveRequestDateBreakdowns>>,
    cancelled.length > 0 ? ownLeaveCancellations(session, ids(cancelled)) : new Map() as Awaited<ReturnType<typeof ownLeaveCancellations>>,
    rejected.length > 0 ? ownLeaveRejections(session, ids(rejected)) : new Map() as Awaited<ReturnType<typeof ownLeaveRejections>>,
  ]);
  const [cancelOffers, cancelProgress] = await Promise.all([
    // r301 (83511d3b) — Cancel Approved Leave: the offer per approved row (null ⇒ no button), and where each pending
    // cancellation stands in its copied approval chain.
    approved.length > 0 ? employeeCancelOffers(session, approved, today) : new Map() as Awaited<ReturnType<typeof employeeCancelOffers>>,
    waiting.length > 0 ? pendingCancellationProgress(session, waiting) : new Map() as Awaited<ReturnType<typeof pendingCancellationProgress>>,
  ]);
  return { view, list, shown, approvalTrails, dateBreakdowns, cancellations, rejections, cancelOffers, cancelProgress };
}
export type OwnLeaveHistoryData = Awaited<ReturnType<typeof loadOwnLeaveHistory>>;

/** A row split off by a partial cancellation that carries the day of the split, not the day it was applied for. */
function standsBySplit(r: OwnLeaveRow, trail: { lineage: 'own' | 'root' | 'unrecorded'; submittedAt: Date | null }): boolean {
  if (trail.lineage === 'own') return false;
  return trail.submittedAt == null || todayInKualaLumpur(trail.submittedAt) !== todayInKualaLumpur(new Date(r.appliedOn));
}

/** What stands in the list's place while it is read, so the screen does not jump when it arrives. */
export function OwnLeaveHistoryLoading() {
  return (
    <Card className="space-y-4 p-4" aria-busy="true" data-testid="leave-history-loading">
      <div aria-hidden className="h-14 animate-pulse rounded-md bg-muted/50 motion-reduce:animate-none" />
      <div aria-hidden className="h-5 w-56 animate-pulse rounded-md bg-muted/50 motion-reduce:animate-none" />
      <div aria-hidden className="h-40 animate-pulse rounded-md bg-muted/40 motion-reduce:animate-none" />
    </Card>
  );
}

/**
 * c507f512 — the filter row, the list and its pager. Streamed in its own boundary: `data` is started by the page
 * beside its other reads and awaited here, so a slow list never holds the page heading back.
 *
 * Every link and form here writes the whole view (lib/own-leave-list.ts) plus `keep`, the page's own state, so
 * filtering, sorting and paging never reset the chosen employment or a holiday warning still on screen.
 */
export async function OwnLeaveHistory({ data, session, locale, leaveTypes, eligibleTypeIds, offerFacts, offerEmploymentId, leaveReasons, keep }: {
  data: Promise<OwnLeaveHistoryData>;
  session: OwnSession;
  locale: string;
  /** The whole catalogue, inactive types too, and what this person may apply for: the Edit form offers what they may
   *  apply for, plus the row's own type. */
  leaveTypes: Awaited<ReturnType<typeof listLeaveTypes>>;
  eligibleTypeIds: ReadonlySet<string>;
  /** c507f512 revision 5 — the days left of each type they may apply for, already read by the page for one employment. The
   *  Edit form of that employment's rows says them beside the type; a row of an earlier employment shows the names. */
  offerFacts: ReadonlyMap<string, LeaveTypeOfferFacts>;
  offerEmploymentId: string;
  /** Reasons the page already read for its apply form; null when it did not. */
  leaveReasons: Awaited<ReturnType<typeof listActiveLeaveReasons>> | null;
  keep: [string, string][];
}) {
  const { view, list, shown, approvalTrails, dateBreakdowns, cancellations, rejections, cancelOffers, cancelProgress } = await data;
  const t = await getTranslations('leave');
  const tMe = await getTranslations('me');
  const tPage = await getTranslations('pagination');
  const tReplaced = await getTranslations('leave.annualReplacement');
  const typeById = new Map(list.leaveTypes.map((lt) => [lt.id, lt]));
  const unpaidTypeName = leaveTypes.find((lt) => lt.code === 'UNPAID' && lt.archivedAt == null)?.name;
  // f03e1456 — the Edit form's reason choices, only when a row here can be edited.
  const editReasons = shown.some(ownLeaveWithdrawable) ? (leaveReasons ?? (await listActiveLeaveReasons(session))) : [];
  const tApproval = await getTranslations('leaveApproval');
  const fmtInstant = (d: Date | null | undefined): string | null => (d ? formatDmyTime(d) : null);
  const listNames = (names: string[], everyone = false): string => {
    try {
      return new Intl.ListFormat(locale, { type: everyone ? 'conjunction' : 'disjunction' }).format(names);
    } catch {
      return names.join(' / ');
    }
  };
  // The approver KIND's own label (lib/my-leave-history.ts → `leaveApproval.*`). This replaces the old stage
  // line that called every step which was not the direct manager's "HR review".
  const kindLabel = (kind: string | null): string | null => {
    const key = approverKindLabelKey(kind);
    return key ? tApproval(key) : null;
  };
  // The row's Approver cell, the View panel's approval progress and a cancellation's who/when — pure functions
  // in lib/my-leave-history.ts over this request's translator, so they are tested against the six catalogues.
  const lineDeps: HistoryLineDeps = { t: (key, values) => t(key, values), kindLabel, fmtInstant, listNames };
  // Each of the viewer's OWN records becomes a plain, pre-translated entry for the LeaveHistoryCards client island:
  // the row shows the plan's columns, and the slide-out panel carries the session, the approval progress, per-date
  // outcomes, the document link and the action dialogs — same gates (item c9a19e34 edit/cancel by status, ADR-0065
  // cancel dates), same server actions; the services re-assert subject and status. Presentation only.
  const returnContext = new URLSearchParams([...ownLeaveParams(view, view), ...keep]).toString();
  const entryOf = (r: OwnLeaveRow): LeaveHistoryEntry => {
    const type = typeById.get(r.leaveTypeId);
    const leaveTypeName = type?.name ?? r.leaveType;
    // "Partially approved" display badge (R17 600be8ac ask #4): display-derived; DB status stays 'approved'.
    // r302 fix pass (verifier defect 4): also when the APPLICATION's approval rejected a date — a row split off by
    // a partial cancellation no longer holds the rejected date's own record, so it reads its root's outcome.
    const trail = approvalTrails.get(r.id);
    const isPartial = isPartiallyApproved(r, trail);
    const rejection = r.status === 'rejected' ? rejections.get(r.id) : undefined;
    const applicationOutcome = trail?.perDateOutcome ?? null;
    const dateRows = applicationOutcome ? applicationDateOutcomeRows(applicationOutcome) : (dateBreakdowns.get(r.id) ?? []);
    const cancellation = cancellationLines(r, cancellations.get(r.id), lineDeps);
    // Session labelling: half-day/hourly rows get the ADR-0048 duration label (hourly shows its stored
    // hours + 0129 time window, slice-guarded for the Postgres seconds); full-day rows read "Full day".
    const sessionSuffix = durationLabel(t, r.durationType, r.hours, r.halfDayEdge);
    const hourlyWindow =
      r.durationType === 'hourly' && r.fromTime && r.toTime
        ? ` (${r.fromTime.slice(0, 5)}–${r.toTime.slice(0, 5)})`
        : '';
    // The balance this application's own days wait on: an edit is checked with them given back.
    const editOffer = (id: string) => {
      const facts = r.employmentId === offerEmploymentId ? offerFacts.get(id) : undefined;
      if (!facts) return null;
      const sourceTypeId = leaveTypes.find((lt) => lt.id === r.leaveTypeId)?.balanceSourceTypeId ?? r.leaveTypeId;
      return leaveTypeEditOffer(facts, { sourceTypeId, days: r.days, unpaidDays: r.unpaidDays });
    };
    const actions =
      ownLeaveWithdrawable(r) ? (
        <>
          <EditLeaveDialog
            leaveRequestId={r.id}
            // ad965821 — the eligible set UNION this request's OWN type. The narrowing has to reach the Edit
            // box too or "no indication they exist" would hold on the apply form and fail one click away;
            // the union is the deliberate exception, because an employee who no longer qualifies for the type
            // they already filed under must still be able to edit the request they already have.
            // a32e894e — and so must one whose type HR has made inactive: `leaveTypes` carries the inactive types for
            // this (the eligible set never holds one). Without its own type in the list the select falls back to the
            // first option, and saving would move the application to that type.
            types={orderLeaveTypesByOffer(leaveTypes
              .filter((lt) => eligibleTypeIds.has(lt.id) || lt.id === r.leaveTypeId)
              .map((lt) => ({
                id: lt.id,
                label: lt.name,
                durations: lt.durations ?? null,
                code: lt.code,
                offer: editOffer(lt.id),
                reasonRule: lt.reasonRule,
              })), locale)}
            current={{
              leaveTypeId: r.leaveTypeId,
              durationType: (r.durationType ?? 'full_day') as
                | 'full_day'
                | 'half_day_am'
                | 'half_day_pm'
                | 'hourly',
              startDate: r.startDate,
              endDate: r.endDate,
              halfDayEdge: r.halfDayEdge,
              fromTime: r.fromTime,
              toTime: r.toTime,
              reason: r.reason,
              employeeRemark: r.employeeRemark,
            }}
            submitAction={editLeaveAction}
            returnContext={returnContext}
            reasons={editReasons}
          />
          <CancelLeaveDialog leaveRequestId={r.id} submitAction={cancelOwnLeaveAction} returnContext={returnContext} />
        </>
      ) : (cancelOffers.get(r.id) ?? null) !== null ? (
        // r301: no button at all when the leave type does not allow it (or the leave has unpaid days, or a
        // cancellation is already waiting) — cancelOffers answers null for every one of those.
        <CancelDatesDialog
          leaveRequestId={r.id}
          candidateDates={cancelOffers.get(r.id) ?? []}
          submitAction={requestLeaveCancellationAction}
          returnContext={returnContext}
        />
      ) : null;
    // r301 (83511d3b) — PENDING CANCELLATION. leave_request.status stays 'approved' (no new enum value); the
    // pending leave_cancellation_request row is what the employee sees as the leave's state, with its
    // progress through the copied approval levels — levels only, never an approver's name.
    const pendingCancellation =
      r.status === 'approved' && r.pendingCancellationId ? (cancelProgress.get(r.pendingCancellationId) ?? null) : null;
    // c507f512 — EDIT & RESUBMIT, by the same rule the submission refuses by (core/leave-resubmission.ts): one of the
    // button, the application it was resubmitted as, or why neither (use Apply for Leave).
    const facts = list.resubmission.get(r.id);
    const refusal = facts ? leaveResubmissionRefusal(facts) : null;
    const openHref = (id: string) => ownLeaveListHref([...new URLSearchParams(returnContext), ['request', id]]);
    const resubmitNote = refusal === 'apply_for_leave'
      ? t(facts!.emergencyPart ? 'resubmit.useApplyEmergency' : facts!.importedHistory ? 'resubmit.useApplyImported' : 'resubmit.useApplyPreviousEmployment')
      : refusal === 'partly_approved' || (isPartial && r.status === 'approved') ? t('resubmit.useApplyPartly') : null;
    // a57a182b — what approved Sick Leave did to this application, or what this one did, in the place of who decided it.
    const note = replacementNote(list.replacements.get(r.id), (key, values) => tReplaced(key, values));
    const replaced = note !== null && r.status === 'cancelled' && !!list.replacements.get(r.id)?.replacedBy;
    const cancelLevels = leaveStepLevels(pendingCancellation?.levels ?? []), waitingAt = cancelLevels.findIndex((level) => level.some((step) => step.status === 'pending'));
    return {
      id: r.id,
      // An application brought in from another system keeps the reference it had there.
      applicationId: list.references.get(r.id) ?? requestRefOf(r.id),
      leaveType: leaveTypeName,
      typeVisual: { color: type?.color ?? null, icon: type?.icon ?? null, code: type?.code ?? null },
      // The recorded EL submission proves origin; cancellation survivors also carry a group ID.
      groupLabel: r.isEmergencyGroup ? t('emergency.groupLabel') : null,
      startDate: r.startDate,
      endDate: r.endDate,
      days: Number(r.days),
      // r302 — the date submitted (tenant-local) and the employee's own reason, for the row and for View.
      // r302 fix pass: a row split off by a partial cancellation was created by the split, so its application's
      // submission is its root request's (the trail's `submittedAt`), matching the approval progress in View.
      // r302 hand-fix (second verification, defect 4): a split whose lineage was not recorded (before r299) was
      // CREATED by the split, so its own creation is not when the application was submitted — no date, not a wrong one.
      appliedOn: trail?.lineage === 'unrecorded' ? null : todayInKualaLumpur(trail?.submittedAt ?? new Date(r.appliedOn)),
      // c507f512 — the list is ordered by when each record was made. A row a split makes keeps its application's time
      // and stands with it (core/leave.ts, since October 2026). An older one stands by the split's own date, which is
      // not its Submitted date, so it says so.
      separatedLine: trail && standsBySplit(r, trail) ? t('applications.separatedOn', { date: formatDmy(new Date(r.appliedOn)) }) : null,
      reason: r.reason ?? null,
      // fef49b9a — the paid/unpaid breakdown, derived ONCE by lib/leave-split.ts and pre-translated here
      // because LeaveHistoryCards is a client island that translates nothing. `unpaidTypeName` comes from
      // the tenant's OWN unpaid leave type (resolved above) rather than a hardcoded string, so a tenant
      // that renamed it sees its own name; the fallback is a translated label.
      splitRows: (() => {
        const rows = leaveDisplaySplit({
          leaveTypeName,
          days: r.days,
          unpaidDays: r.unpaidDays,
          unpaidTypeName,
          unpaidFallbackLabel: t('unpaidPortionLabel'),
        });
        return rows.length > 1 ? rows : null;
      })(),
      sessionSuffix,
      sessionLabel: `${sessionSuffix ?? t('duration.full_day')}${hourlyWindow}`,
      statusKey: pendingCancellation ? 'pendingCancellation' : isPartial ? 'partial' : r.status,
      statusLabel: pendingCancellation
        ? t('pendingCancellationStatus')
        : isPartial
          ? tMe('leaveStatus.partiallyApproved')
          : t(`status.${r.status}`),
      cancelProgress: pendingCancellation
        ? {
            steps: [
              {
                label: t('cancelProgress.requested', {
                  date: formatDmy(new Date(pendingCancellation.requestedAt)),
                }),
                state: 'done' as const,
              },
              ...(cancelLevels.length === 0
                ? [{ label: t('cancelProgress.waiting'), state: 'current' as const }]
                : cancelLevels.map((level, i) => ({
                    label:
                      i === waitingAt
                        ? t('cancelProgress.levelWaiting', { level: i + 1 })
                        : level[0].status === 'approved'
                          ? t('cancelProgress.levelApproved', { level: i + 1 })
                          : t('cancelProgress.levelUpcoming', { level: i + 1 }),
                    state:
                      i === waitingAt
                        ? ('current' as const)
                        : level[0].status === 'approved'
                          ? ('done' as const)
                          : ('upcoming' as const),
                  }))),
              { label: t('cancelProgress.cancelled'), state: 'upcoming' as const },
            ],
            dates: t('cancelProgress.dates', { dates: pendingCancellation.cancelDates.map((d) => formatDmy(d)).join(', ') }),
            note: cancelLevels.length > 0 ? t('cancelProgress.sameChainNote') : null,
          }
        : null,
      // r302 (6c9802c9) — WHO it is waiting for and at which level ("Waiting for Marcus Manager · Level 2 of
      // 2"), or who decided it; the step-by-step progress for View; a rejection's reason; a cancellation's who
      // and when. This replaces 567333b7's stage line, which labelled every step that was not the direct
      // manager's "HR review" and could name nobody to an employee (the name read came back null through
      // person RLS — test/r302-my-leave-approver-names.test.ts). Names now come from migration 0472.
      // c507f512 — a cancelled row says when as well as who.
      replacement: note && {
        adjusted: note.adjusted,
        text: note.text,
        links: note.others.map((other) => ({ href: openHref(other.id), text: tReplaced('view'),
          label: tReplaced('viewLabel', { type: list.replacements.get(r.id)?.replacedBy ? tReplaced('approvedLeave') : tReplaced('annualLeave'), period: other.period }) })),
      },
      approverLine: replaced ? null : (cancellations.get(r.id)?.cancelledAt ? cancellation?.lines[0] : null) ?? approverLine(r, trail, cancellations.get(r.id), lineDeps),
      approvalProgress: approvalProgress(r, trail, cancellations.get(r.id), lineDeps),
      rejectionReason: rejection?.reason ?? null,
      // r302 fix pass (verifier defect 7): a per-date rejection's dates and reasons, formatted by the island —
      // never the event's audit string of raw ISO dates.
      rejectedDates: rejection && rejection.dates.length > 0 ? rejection.dates : null,
      // a57a182b — nobody asked for it to be cancelled: the line under the status says what took its dates.
      cancellation: replaced ? null : cancellation,
      // Partial Leave Cancellation (ADR-0065): a pending give-back request shows a pill in the panel.
      cancelPendingLabel: r.pendingCancellationId ? t('cancelPendingBadge') : null,
      documentHref: r.hasDocument ? `/me/leave/attachment/${r.id}?inline=1` : null,
      documentLabel: r.hasDocument ? tMe('viewDocument') : null,
      actions,
      resubmit: facts && refusal === null ? (
        <ResubmitLeaveDialog
          originalId={r.id}
          reference={requestRefOf(r.id)}
          ended={r.status === 'rejected'
            ? {
                status: 'rejected',
                on: trail?.decidedAt ? formatDmy(trail.decidedAt) : null,
                reason: rejection?.reason
                  ?? (rejection?.dates.map((d) => (d.reason ? `${formatDmy(d.date)}: ${d.reason}` : formatDmy(d.date))).join('; ') || null),
              }
            : { status: 'cancelled', line: replaced ? note!.text : cancellation?.lines[0] ?? null }}
          returnContext={returnContext}
          formAction={leaveResubmissionFormAction}
          submitAction={resubmitLeaveAction}
          previewAction={previewLeaveDeductionAction}
          summaryAction={leaveApplySummaryAction}
        />
      ) : null,
      resubmittedAs: facts?.resubmittedAs
        ? { applicationId: requestRefOf(facts.resubmittedAs.id), href: openHref(facts.resubmittedAs.id), statusLabel: t(`status.${facts.resubmittedAs.status}`) }
        : null,
      resubmitNote,
      resubmissionOf: r.resubmittedFromId ? { applicationId: requestRefOf(r.resubmittedFromId), href: openHref(r.resubmittedFromId) } : null,
      dateOutcome:
        dateRows.length > 0 ? (
          <LeaveDateOutcome
            dates={dateRows}
            locale={locale}
            labels={{
              title: tMe('dateBreakdown.title'),
              approved: tMe('dateBreakdown.approved'),
              rejected: tMe('dateBreakdown.rejected'),
              pending: tMe('dateBreakdown.pending'),
              cancelled: tMe('dateBreakdown.cancelled'),
              reason: tMe('dateBreakdown.reason'),
            }}
          />
        ) : null,
    };
  };
  const entries = list.rows.map(entryOf);
  const opened = list.opened;
  const openEntry = opened ? (entries.find((e) => e.id === opened.id) ?? entryOf(opened)) : null;

  // ── The filter row ──────────────────────────────────────────────────────────────────────────────────────────
  // The counts follow the dates and the leave type and ignore the status, so each one is what choosing it would show.
  const address = (over: Partial<OwnLeaveFilter>, page: { after?: string; before?: string } = {}) =>
    ownLeaveListHref([...ownLeaveParams({ ...view, ...over }, page), ...keep]);
  const every = LEAVE_HISTORY_TABS.reduce((n, status) => n + list.counts[status], 0);
  const statusText = (status: (typeof LEAVE_LIST_STATUSES)[number]) => (status === 'all' ? t('applications.all') : t(`status.${status}`));
  const typeOptions = [
    { value: '', label: t('applications.all') },
    ...list.leaveTypes.map((lt) => ({ value: lt.id, label: lt.name })),
  ];
  // An older link may name several types at once, or one never applied for: the box says what the list is showing.
  const typeValue = view.leaveTypeIds.join(',');
  if (!typeOptions.some((o) => o.value === typeValue)) {
    typeOptions.push({
      value: typeValue,
      label: view.leaveTypeIds.map((id) => typeById.get(id)?.name ?? leaveTypes.find((lt) => lt.id === id)?.name ?? '—').join(', '),
    });
  }
  const reversed = ownLeaveDatesReversed(view);

  // ── What the status leaves out ──────────────────────────────────────────────────────────────────────────────
  const COUNT_KEY = { pending: 'countPending', approved: 'countApproved', rejected: 'countRejected', cancelled: 'countCancelled' } as const;
  const others = LEAVE_HISTORY_TABS.filter((status) => status !== view.status && list.counts[status] > 0)
    .map((status) => t(`applications.${COUNT_KEY[status]}`, { count: list.counts[status] }));
  const EMPTY: Record<LeaveHistoryTab, string> = {
    pending: t('myLeave.emptyPending'),
    approved: t('myLeave.emptyApproved'),
    rejected: t('myLeave.emptyRejected'),
    cancelled: t('myLeave.emptyCancelled'),
  };
  // c7655244 — with no applications at all, the way to apply is on My Leave Balance (Leave Request); when the filters hide
  // the applications there are, the way back is Clear filters.
  const narrowed = ownLeaveNarrowed(view);
  const noApplications = !narrowed && every === 0;
  const emptyText = narrowed ? t('filters.emptyFiltered') : noApplications || view.status === 'all' ? t('approvalStatus.empty') : EMPTY[view.status];
  const clearHref = address({ status: 'all', leaveTypeIds: [], from: undefined, to: undefined });
  const balanceQuery = new URLSearchParams(keep.filter(([k]) => k === 'employmentId'));
  const balanceHref = balanceQuery.size ? `/leave?${balanceQuery}` : '/leave';
  const emptyActionCls = 'inline-flex min-h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted pointer-coarse:min-h-11';

  const step = (label: string, href: string | null) => (href ? <Link href={href} className={pagerStepCls}>{label}</Link> : <span className={pagerStepMutedCls}>{label}</span>);

  return (
    <Card className="space-y-4 p-4" data-tour="leave-requests">
      <OwnListFilter
        action={OWN_LEAVE_LIST_PATH}
        fields={[
          { kind: 'date', name: 'hFrom', label: t('applications.from'), value: view.from ?? null },
          { kind: 'date', name: 'hTo', label: t('applications.to'), value: view.to ?? null },
          {
            kind: 'select',
            name: 'hStatus',
            label: t('applications.status'),
            value: view.status === 'all' ? '' : view.status,
            options: LEAVE_LIST_STATUSES.map((status) => ({
              value: status === 'all' ? '' : status,
              label: `${statusText(status)} (${status === 'all' ? every : list.counts[status]})`,
            })),
          },
          { kind: 'select', name: 'hType', label: t('applications.leaveType'), value: typeValue, options: typeOptions },
        ]}
        hidden={[...(view.oldestFirst ? [['hSort', 'oldest'] as [string, string]] : []), ...keep]}
        clearHref={clearHref}
        applyLabel={t('applications.apply')}
        clearLabel={t('applications.clear')}
        testId="leave-history-filter"
      />
      {reversed && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400" data-testid="leave-history-dates-reversed">
          {t('applications.datesReversed')}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{t('historyHeading')}</h2>
        <OwnListSort
          label={t('applications.sort')}
          value={view.oldestFirst ? 'oldest' : 'latest'}
          options={[
            { value: 'latest', label: t('applications.latestFirst'), href: address({ oldestFirst: false }) },
            { value: 'oldest', label: t('applications.oldestFirst'), href: address({ oldestFirst: true }) },
          ]}
          testId="leave-history-sort"
        />
      </div>

      <LeaveHistoryCards entries={entries} openEntry={openEntry} locale={locale} />
      {entries.length === 0 && !reversed && (
        <div className="flex flex-wrap items-center gap-3" data-testid="leave-history-empty">
          <p className="text-sm text-muted-foreground">{emptyText}</p>
          {noApplications
            ? <Link href={balanceHref} className={emptyActionCls} data-testid="leave-history-empty-balance">{t('approvalStatus.toBalance')}</Link>
            : <Link href={clearHref} className={emptyActionCls} data-testid="leave-history-empty-clear">{t('approvalStatus.clearFilters')}</Link>}
        </div>
      )}

      {view.status !== 'all' && others.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground" data-testid="leave-history-others">
          <span>{t('applications.onlyStatus', { status: statusText(view.status) })}</span>
          <span>{t('applications.alsoHave', { list: new Intl.ListFormat(locale, { type: 'conjunction' }).format(others) })}</span>
          <Link href={address({ status: 'all' })} scroll={false} className="font-medium text-primary underline-offset-2 hover:underline">{t('applications.showAll')}</Link>
        </p>
      )}

      {(list.hasPrev || list.hasNext) && (
        <div className="flex items-center justify-end gap-3 text-sm" data-testid="leave-history-pager">
          {step(tPage('first'), list.hasPrev ? address({}) : null)}
          {step(tPage('previous'), list.hasPrev && list.rows.length > 0 ? address({}, { before: list.rows[0].id }) : null)}
          {step(tPage('next'), list.hasNext && list.rows.length > 0 ? address({}, { after: list.rows[list.rows.length - 1].id }) : null)}
        </div>
      )}
    </Card>
  );
}
