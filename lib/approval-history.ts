/**
 * Approval activity history — the shared, db-free vocabulary between the read model
 * (core/read.ts listApprovalHistory → app.approval_history), the bell's History tab
 * (components/notification-center.tsx, a client component) and the /approvals/history page.
 *
 * Keep this module free of DB imports: the client bell component imports it, so anything that pulls in
 * db/client here would break the RSC boundary at `next build`.
 */
import { loopActorOf } from './ai-centre/loop-attribution';

/** The area filter vocabulary — the delegation-scope modules (lib/delegation-scope) plus the request
 *  flows that have no delegation scope yet (travel / resignation / profile / probation review). */
export const APPROVAL_HISTORY_MODULES = [
  'leave',
  'attendance',
  'claims',
  'travel',
  'resignation',
  'profile',
  'review',
] as const;
export type ApprovalHistoryModule = (typeof APPROVAL_HISTORY_MODULES)[number];

export function isApprovalHistoryModule(v: string): v is ApprovalHistoryModule {
  return (APPROVAL_HISTORY_MODULES as readonly string[]).includes(v);
}

/** aggregate_type → module label key. Note leave CANCELLATIONS live on their own aggregate. */
export const moduleOfAggregate: Record<string, ApprovalHistoryModule> = {
  'leave-request': 'leave',
  'replacement-leave-request': 'leave',
  'leave-cancellation-request': 'leave',
  'attendance-correction': 'attendance',
  'claim-request': 'claims',
  'travel-request': 'travel',
  resignation: 'resignation',
  'profile-change': 'profile',
  'employment-review': 'review',
};

/** module → the aggregate-type set passed to the SQL read function's p_aggregate_types filter. */
export const aggregateTypesOfModule: Record<ApprovalHistoryModule, string[]> = {
  leave: ['leave-request', 'leave-cancellation-request', 'replacement-leave-request'],
  attendance: ['attendance-correction'],
  claims: ['claim-request'],
  travel: ['travel-request'],
  resignation: ['resignation'],
  profile: ['profile-change'],
  review: ['employment-review'],
};

/** The coarse action FILTER vocabulary (step + per-day rows group by their outcome; employment-review
 *  decisions — confirm/extend/terminate — fall under `other`). */
export const APPROVAL_HISTORY_ACTIONS = ['approved', 'rejected', 'other'] as const;
export type ApprovalHistoryAction = (typeof APPROVAL_HISTORY_ACTIONS)[number];

export function isApprovalHistoryAction(v: string): v is ApprovalHistoryAction {
  return (APPROVAL_HISTORY_ACTIONS as readonly string[]).includes(v);
}

/** The per-row action LABEL key (i18n: approvalHistory.actionLabel.*). */
export type ApprovalHistoryActionKey =
  | 'approved'
  | 'rejected'
  | 'stepApproved'
  | 'escalated'
  | 'perDayDecision'
  | 'confirmed'
  | 'extended'
  | 'terminated';

/** Derive the display-label key for one history row. resignation.ACCEPTED reads as Approved;
 *  employment-review.decided maps its ReviewDecision (confirm/extend/terminate) to its own label. */
export function actionKeyOf(eventType: string, payload: unknown): ApprovalHistoryActionKey {
  // daa76ed4: a system move to the next level after the escalation period — never an approval.
  if(eventType==='attendance-workflow.stage.escalated')return 'escalated';
  if(eventType==='attendance-workflow.stage.decided'||eventType==='attendance-workflow.participant.decided')return (payload as {decision?:string}|null)?.decision==='rejected'?'rejected':'stepApproved';
  if (eventType === 'leave-request.step.approved' || eventType === 'leave-cancellation.step.approved') return 'stepApproved';
  // 10420: a reduced row says its own date, so it can say what was decided on it.
  if (eventType === 'leave-request.date.decided') return leaveDatesOf(payload) ? ((payload as { decision?: string }).decision === 'rejected' ? 'rejected' : 'approved') : 'perDayDecision';
  if (eventType === 'employment-review.decided') {
    const d = (payload as { decision?: string } | null)?.decision;
    if (d === 'extend') return 'extended';
    if (d === 'terminate') return 'terminated';
    return 'confirmed';
  }
  if (eventType.endsWith('.rejected')) return 'rejected';
  return 'approved'; // *.approved + resignation.accepted
}

/** The serializable row the server layer hands to the (client) bell tab and the history page. */
export type ApprovalHistoryItem = {
  id: string;
  moduleKey: ApprovalHistoryModule;
  actionKey: ApprovalHistoryActionKey;
  subjectName: string | null;
  deciderName: string | null;
  isAuto: boolean;
  onBehalfOfName: string | null;
  /** 60c7dca0 — how a leave decision was taken, when the decision recorded it (absent on older rows). With
   *  `onBehalfOfName` it reads "{name} (Approve on Behalf)", "HR, for {name}" or "Stand-in for {name}". */
  actingMode?: LeaveDecisionActingMode;
  /** 10420 — the leave dates, on the viewer's own decision for an employee outside their reporting line. The database
   *  sends that row with the name, these dates and the decision only. Absent on every other row. */
  leaveDates?: LeaveDates;
  /** ISO timestamp (serializable across the RSC boundary). */
  occurredAt: string;
};

/** 60c7dca0 — the acting modes a leave decision records (core/leave-on-behalf.ts LeaveActingMode). */
export type LeaveDecisionActingMode = 'assigned' | 'delegate' | 'administrator' | 'on_behalf';
const ACTING_MODES: readonly LeaveDecisionActingMode[] = ['assigned', 'delegate', 'administrator', 'on_behalf'];

/** 60c7dca0 — the acting mode a decision event's payload records, or null for a row that predates it. */
export function actingModeOf(payload: unknown): LeaveDecisionActingMode | null {
  const mode = payload && typeof payload === 'object' ? (payload as { actingMode?: unknown }).actingMode : undefined;
  return typeof mode === 'string' && (ACTING_MODES as readonly string[]).includes(mode) ? (mode as LeaveDecisionActingMode) : null;
}

export type LeaveDates = { startDate: string; endDate: string };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** 10420 — the leave dates a reduced decision row carries, or null. */
export function leaveDatesOf(payload: unknown): LeaveDates | null {
  const dates = payload && typeof payload === 'object' ? (payload as { leaveDates?: unknown }).leaveDates : undefined;
  if (!dates || typeof dates !== 'object') return null;
  const { startDate, endDate } = dates as Record<string, unknown>;
  return typeof startDate === 'string' && typeof endDate === 'string' && DAY.test(startDate) && DAY.test(endDate) ? { startDate, endDate } : null;
}
/** "14–18 January 2027", in the reader's language. */
export function formatLeaveDates(dates: LeaveDates, locale: string): string {
  const at = (day: string) => new Date(`${day}T00:00:00Z`);
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .formatRange(at(dates.startDate), at(dates.endDate));
}

/** The structural input shape (what listApprovalHistory returns) — kept structural so this module
 *  needs no import from core/read. */
type RawApprovalHistoryRow = {
  id: string;
  aggregateType: string;
  eventType: string;
  occurredAt: Date;
  subjectName: string | null;
  deciderName: string | null;
  isAuto: boolean;
  onBehalfOfName: string | null;
  payload: unknown;
};

export function shapeApprovalHistoryItems(rows: RawApprovalHistoryRow[]): ApprovalHistoryItem[] {
  return rows.map((r) => {
    const actingMode = actingModeOf(r.payload), leaveDates = leaveDatesOf(r.payload);
    return {
    id: r.id,
    moduleKey: moduleOfAggregate[r.aggregateType] ?? 'leave',
    actionKey: actionKeyOf(r.eventType, r.payload),
    subjectName: r.subjectName,
    // AI v2 Phase 2 P2-1: a decision an AI Centre loop made names the loop and its sponsor (its stored label), never the
    // sponsor alone; the event's actor is the tenant's agent principal, which has no person name.
    deciderName: loopActorOf(r.payload)?.label ?? r.deciderName,
    isAuto: r.isAuto,
    onBehalfOfName: r.onBehalfOfName,
    ...(actingMode ? { actingMode } : {}),
    ...(leaveDates ? { leaveDates } : {}),
    occurredAt: r.occurredAt.toISOString(),
    };
  });
}
