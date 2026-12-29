/**
 * r302 (board 6c9802c9) · c507f512 — the Leave Application History: its four statuses and the "who is it waiting for"
 * line. What the list's address asks for is lib/own-leave-list.ts.
 *
 * A CLIENT-SAFE LEAF (no db, no core imports), because the page (server) and the history island (client) both
 * read it — the same reason lib/leave-approval-kinds.ts exists. Pure data and pure functions only.
 */
import type { LeaveLevelKind } from './leave-approval-kinds';
import { leaveStepLevels, openLeaveSteps } from './leave-open-steps';

/** The four statuses, in the plan's order. Each is exactly one leave_request status. */
export const LEAVE_HISTORY_TABS = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type LeaveHistoryTab = (typeof LEAVE_HISTORY_TABS)[number];

export function isLeaveHistoryTab(v: unknown): v is LeaveHistoryTab {
  return typeof v === 'string' && (LEAVE_HISTORY_TABS as readonly string[]).includes(v);
}

/**
 * Approver kind → its label key under the `leaveApproval` namespace, which already ships all nine in six
 * locales (the builder and the approval read-out use the same keys). A FULL Record: a kind added to
 * LEVEL_KINDS without a label is a tsc failure here, not a raw `manager_manager` on an employee's screen —
 * and not "HR review" for every step that is not the direct manager, which is what this page printed before.
 */
export const APPROVER_KIND_LABEL_KEY: Record<LeaveLevelKind, string> = {
  direct_manager: 'manager',
  manager_manager: 'managerManager',
  third_level_manager: 'thirdLevelManager',
  fourth_level_manager: 'fourthLevelManager',
  fifth_level_manager: 'fifthLevelManager',
  department_head: 'departmentHead',
  business_unit_head: 'businessUnitHead',
  hr_admin: 'hr',
  hr_manager: 'hrManager',
  payroll: 'payroll',
  custom_role: 'customRole',
  specific_employee: 'specificEmployee',
};

/** The label key for a kind, or null for a kind this vocabulary does not know (rendered as nothing, never raw). */
export function approverKindLabelKey(kind: string | null | undefined): string | null {
  return kind ? (APPROVER_KIND_LABEL_KEY as Record<string, string>)[kind] ?? null : null;
}

/** The subset of an approval trail (core/my-leave.ts OwnApprovalTrail) this line reads. */
export type ApprovalTrailInput = {
  status: string;
  singleLevelApproverName: string | null;
  steps: readonly {
    stepIndex: number;
    kind: string;
    approverName: string | null;
    alternateNames: readonly string[];
    status: string;
    /** Present on the steps of a level that asks everybody at once (board bf9cab9e). */
    levelIndex?: number | null;
    openTogether?: boolean | null;
  }[];
};

export type PendingApprovalLine = {
  /** 1-based position of the level the request is waiting at. */
  level: number;
  /** How many levels the chain has. */
  of: number;
  /** The level's approver kind; null when the chain has no step rows and no manager to name. */
  kind: string | null;
  /** The people it is waiting for (primary first, then any-one alternates). Empty for a role kind. */
  names: string[];
  /** The level asks everybody at once: `names` are the people who have not decided yet, and all of them must. */
  everyone?: true;
  /** With `everyone`: the kinds of the steps that name nobody (a role, or a head who is not set). */
  roles?: string[];
};

/**
 * WHO a pending request is waiting for, and at which level — "Waiting for Marcus · Level 2 of 2".
 *
 * A chain with step rows waits at its open steps (lib/leave-open-steps.ts): one, or everybody of a level that is asked at
 * once who has not decided. A request with NO step rows is a single-level chain
 * (core/leave.ts generateApprovalSteps writes steps only for a multi-level chain) decided by the direct manager
 * through assertCanDecide, so it is level 1 of 1 and waits for the manager the definer read named — or, with no
 * manager, for approval without a name. Null for anything not pending.
 */
export function pendingApprovalLine(trail: ApprovalTrailInput | null | undefined): PendingApprovalLine | null {
  if (!trail || trail.status !== 'pending') return null;
  if (trail.steps.length === 0) {
    const name = trail.singleLevelApproverName;
    return { level: 1, of: 1, kind: name ? 'direct_manager' : null, names: name ? [name] : [] };
  }
  const levels = leaveStepLevels(trail.steps), open = openLeaveSteps(trail.steps);
  const [current] = open;
  if (!current) return null;
  const at = levels.findIndex((level) => level.includes(current));
  const names = [...new Set(open.flatMap(stepApproverNames))];
  return {
    level: at + 1, of: levels.length, kind: current.kind, names,
    ...(levels[at].length > 1 ? { everyone: true as const, roles: [...new Set(open.filter((s) => !stepApproverNames(s).length).map((s) => s.kind))] } : {}),
  };
}

/** The people a pending step names: its approver, then its any-one alternates. */
export const stepApproverNames = (s: { approverName: string | null; alternateNames: readonly string[] }): string[] =>
  [s.approverName, ...s.alternateNames].filter((n): n is string => !!n);

// ── The pre-translated lines a history row and its View panel print ───────────────────────────────────────────
//
// Kept HERE, as pure functions over an injected translator, rather than inline in app/leave/page.tsx, so they
// can be exercised against the shipping catalogues without a request (test/r302-my-leave-history-lines.test.ts)
// — a FORMATTING_ERROR in a server-assembled string passes tsc, the suite and `next build` otherwise.

/** A translator over the `leave` namespace (next-intl's `t`, or `createTranslator` in a test). */
export type LeaveTranslate = (key: string, values?: Record<string, string | number>) => string;

export type HistoryLineDeps = {
  t: LeaveTranslate;
  /** The approver kind's own label (`leaveApproval.*` via APPROVER_KIND_LABEL_KEY), or null for an unknown kind. */
  kindLabel: (kind: string | null) => string | null;
  /** An instant in the tenant's time zone, or null. */
  fmtInstant: (d: Date | null | undefined) => string | null;
  /** Several names as one phrase: "Sarah or Ahmad", or "Sarah and Ahmad" when every one of them must approve. */
  listNames: (names: string[], everyone?: boolean) => string;
};

/** The subset of a leave request row these lines read. */
export type HistoryRowInput = { status: string; appliedOn: Date; decidedAt: Date | null };

/** core/my-leave.ts OwnPerDateOutcome, structurally. */
export type PerDateOutcomeInput = {
  approved: readonly string[];
  rejected: readonly { date: string; reason: string | null }[];
  /** r302 hand-fix — approved days since given back (core/my-leave.ts currentPerDateOutcomes). */
  cancelled?: readonly string[];
};

/** core/my-leave.ts OwnApprovalTrail, structurally. */
export type ApprovalTrailFull = {
  status: string;
  decidedByName: string | null;
  decidedAt: Date | null;
  singleLevelApproverName: string | null;
  /** r302 fix pass — 'root': a split row reading its root request's approval; 'unrecorded': a split row whose
   *  lineage was never recorded (only its own decider is known). Absent ⇒ 'own'. */
  lineage?: 'own' | 'root' | 'unrecorded';
  /** 'root' lineage: when the application was submitted. */
  submittedAt?: Date | null;
  /** The application's mixed per-date outcome, from its root's approval event. */
  perDateOutcome?: PerDateOutcomeInput | null;
  /** 60c7dca0 — who filed it on the employee's behalf (Request on Behalf); absent when the employee did. */
  submittedByName?: string | null;
  /** 60c7dca0 — how the request's own final decision was taken (no step rows), and for whom. */
  actingMode?: string | null;
  onBehalfOfName?: string | null;
  steps: readonly {
    stepIndex: number;
    kind: string;
    approverName: string | null;
    alternateNames: readonly string[];
    status: string;
    decidedByName: string | null;
    decidedAt: Date | null;
    levelIndex?: number | null;
    openTogether?: boolean | null;
    /** 60c7dca0 — how this level was decided, and for whom. Absent on levels decided before it was recorded. */
    actingMode?: string | null;
    onBehalfOfName?: string | null;
  }[];
};

/**
 * 60c7dca0 — the decider's name as the history shows it: "Aida, on behalf of Ben (Approve on Behalf)", "Aida (HR, for
 * Ben)", "Aida (stand-in for Ben)", or the name alone when the assigned approver decided or nothing was recorded.
 */
export function actingDeciderName(t: LeaveTranslate, name: string, actingMode: string | null | undefined, onBehalfOfName: string | null | undefined): string {
  if (!onBehalfOfName) return name;
  if (actingMode === 'on_behalf') return t('myLeave.actingOnBehalf', { name, approver: onBehalfOfName });
  if (actingMode === 'administrator') return t('myLeave.actingAdministrator', { name, approver: onBehalfOfName });
  if (actingMode === 'delegate') return t('myLeave.actingDelegate', { name, approver: onBehalfOfName });
  return name;
}

/** core/my-leave.ts OwnCancellation, structurally. */
export type CancellationInput = {
  cancelledAt: Date | null;
  cancelledByName: string | null;
  automatic: boolean;
  requestedAt: Date | null;
  reason: string | null;
};

export type ProgressStepLine = {
  label: string;
  detail: string | null;
  state: 'done' | 'current' | 'upcoming' | 'rejected';
};

/**
 * The row's Approver cell. Pending: WHO it waits for and at which level — a person's name when the level names
 * one, the kind's label for a role ("Waiting for HR · Level 2 of 2"), else "Waiting for approval". Decided: who
 * decided it. Cancelled: who cancelled it (or that it was approved automatically). Null when nothing is known.
 */
export function approverLine(
  row: HistoryRowInput,
  trail: ApprovalTrailFull | null | undefined,
  cancellation: CancellationInput | null | undefined,
  { t, kindLabel, listNames }: HistoryLineDeps,
): string | null {
  if (row.status === 'pending') {
    const line = pendingApprovalLine(trail);
    if (!line) return null;
    if (line.everyone) {
      const who = [...line.names, ...line.roles!.flatMap((kind) => kindLabel(kind) ?? [])];
      if (who.length) return t('myLeave.waitingForName', { name: listNames(who, true), level: line.level, of: line.of });
    } else if (line.names.length > 0) return t('myLeave.waitingForName', { name: listNames(line.names), level: line.level, of: line.of });
    const role = kindLabel(line.kind);
    return role
      ? t('myLeave.waitingForRole', { role, level: line.level, of: line.of })
      : t('myLeave.waitingForApproval', { level: line.level, of: line.of });
  }
  if (row.status === 'cancelled') {
    if (cancellation?.automatic) return t('myLeave.cancelledAutomatically');
    return cancellation?.cancelledByName ? t('myLeave.cancelledBy', { name: cancellation.cancelledByName }) : null;
  }
  const decider = trail?.decidedByName;
  if (!decider) return null;
  // 60c7dca0 — the final decision's acting record: the request's own (no steps) or the last decided level's.
  // In a level that asks everybody at once (bf9cab9e) the last to decide need not be the last in order: it is the one who
  // rejected, else the latest decision of the person the request itself names.
  const decidedLevel = leaveStepLevels(trail?.steps ?? []).map((level) => level.filter((st) => st.status === 'approved' || st.status === 'rejected'))
    .filter((level) => level.length > 0).at(-1) ?? [];
  const lastDecided = decidedLevel.find((st) => st.status === 'rejected')
    ?? decidedLevel.filter((st) => st.decidedByName === decider).sort((a, b) => Number(b.decidedAt) - Number(a.decidedAt))[0] ?? decidedLevel.at(-1);
  const name = trail?.steps?.length
    ? actingDeciderName(t, decider, lastDecided?.actingMode, lastDecided?.onBehalfOfName)
    : actingDeciderName(t, decider, trail?.actingMode, trail?.onBehalfOfName);
  return row.status === 'rejected' ? t('myLeave.rejectedBy', { name }) : t('myLeave.approvedBy', { name });
}

/**
 * The View panel's approval progress: Submitted → each level (its kind, the person, the decision and its time)
 * → the outcome. The level a pending request waits at is `current` — the one the panel highlights. A level that asks
 * everybody at once has a line for each of its approvers, all with the level's number (board bf9cab9e).
 *
 * r302 fix pass (verifier defect 3) — a row split off by a partial cancellation is given its ROOT request's trail
 * (core/my-leave.ts ownLeaveApprovalTrails), so its chain, its decision and its Submitted time are the
 * application's. A split row whose lineage was never recorded shows only "Approved by <name>" from its own
 * decision, with no level numbering and no Submitted time (the row's own creation is the split, not the
 * application): never a partial chain presented as the chain.
 */
export function approvalProgress(
  row: HistoryRowInput,
  trail: ApprovalTrailFull | null | undefined,
  cancellation: CancellationInput | null | undefined,
  { t, kindLabel, fmtInstant, listNames }: HistoryLineDeps,
): ProgressStepLine[] {
  if (trail?.lineage === 'unrecorded') {
    const lines: ProgressStepLine[] = [];
    if (trail.decidedByName && (row.status === 'approved' || row.status === 'cancelled')) {
      const at = fmtInstant(trail.decidedAt);
      lines.push({
        label: t('myLeave.approvedBy', { name: trail.decidedByName }),
        detail: at ? t('myLeave.progressApprovedAt', { date: at }) : null,
        state: 'done',
      });
    }
    if (row.status === 'cancelled') {
      lines.push({ label: t('myLeave.progressOutcomeCancelled'), detail: fmtInstant(cancellation?.cancelledAt), state: 'done' });
    }
    return lines;
  }
  const out: ProgressStepLine[] = [
    {
      // 60c7dca0 — filed by someone else for the employee (Request on Behalf): say who.
      label: trail?.submittedByName ? t('myLeave.progressSubmittedOnBehalf', { name: trail.submittedByName }) : t('myLeave.progressSubmitted'),
      detail: fmtInstant(trail?.submittedAt ?? row.appliedOn),
      state: 'done',
    },
  ];
  const levelLabel = (level: number, kind: string | null, names: string[]) => {
    const role = kindLabel(kind);
    if (role && names.length > 0) return t('myLeave.progressLevelNamed', { level, role, name: listNames(names) });
    if (role) return t('myLeave.progressLevel', { level, role });
    if (names.length > 0) return t('myLeave.progressLevelPerson', { level, name: listNames(names) });
    return t('myLeave.progressLevelOnly', { level });
  };
  const decidedAt = (key: 'myLeave.progressApprovedAt' | 'myLeave.progressRejectedAt', d: Date | null) => {
    const date = fmtInstant(d);
    return date ? t(key, { date }) : null;
  };
  const steps = trail?.steps ?? [];
  const open = row.status === 'pending' ? openLeaveSteps(steps) : [];
  if (steps.length > 0) {
    leaveStepLevels(steps).forEach((level, i) => level.forEach((st) => {
      if (st.status === 'approved') {
        out.push({ label: levelLabel(i + 1, st.kind, st.decidedByName ? [actingDeciderName(t, st.decidedByName, st.actingMode, st.onBehalfOfName)] : []), detail: decidedAt('myLeave.progressApprovedAt', st.decidedAt), state: 'done' });
      } else if (st.status === 'rejected') {
        out.push({ label: levelLabel(i + 1, st.kind, st.decidedByName ? [actingDeciderName(t, st.decidedByName, st.actingMode, st.onBehalfOfName)] : []), detail: decidedAt('myLeave.progressRejectedAt', st.decidedAt), state: 'rejected' });
      } else {
        const current = open.includes(st);
        out.push({
          label: levelLabel(i + 1, st.kind, stepApproverNames(st)),
          detail: current ? t('myLeave.progressWaiting') : row.status === 'pending' ? t('myLeave.progressNotReached') : null,
          state: current ? 'current' : 'upcoming',
        });
      }
    }));
  } else if (row.status === 'pending') {
    // A single-level chain has no step rows (core/leave.ts generateApprovalSteps): level 1 of 1.
    const line = pendingApprovalLine(trail);
    out.push({ label: levelLabel(1, line?.kind ?? null, line?.names ?? []), detail: t('myLeave.progressWaiting'), state: 'current' });
  } else if (trail?.decidedAt) {
    out.push({
      label: levelLabel(1, null, trail.decidedByName ? [actingDeciderName(t, trail.decidedByName, trail.actingMode, trail.onBehalfOfName)] : []),
      detail: decidedAt(row.status === 'rejected' ? 'myLeave.progressRejectedAt' : 'myLeave.progressApprovedAt', trail.decidedAt),
      state: row.status === 'rejected' ? 'rejected' : 'done',
    });
  }
  if (row.status === 'pending') out.push({ label: t('myLeave.progressOutcomeApproved'), detail: null, state: 'upcoming' });
  else if (row.status === 'approved') out.push({ label: t('myLeave.progressOutcomeApproved'), detail: fmtInstant(row.decidedAt), state: 'done' });
  else if (row.status === 'rejected') out.push({ label: t('myLeave.progressOutcomeRejected'), detail: fmtInstant(row.decidedAt), state: 'rejected' });
  else if (row.status === 'cancelled') out.push({ label: t('myLeave.progressOutcomeCancelled'), detail: fmtInstant(cancellation?.cancelledAt), state: 'done' });
  return out;
}

/** A cancelled request's who and when, when it was asked for, and the reason on record. Null when unknown. */
export function cancellationLines(
  row: { status: string },
  cancellation: CancellationInput | null | undefined,
  { t, fmtInstant }: HistoryLineDeps,
): { lines: string[]; reason: string | null } | null {
  const c = row.status === 'cancelled' ? cancellation : undefined;
  if (!c) return null;
  const lines: string[] = [];
  const at = fmtInstant(c.cancelledAt);
  if (at) {
    lines.push(
      c.automatic
        ? t('myLeave.cancelledAutomaticallyAt', { date: at })
        : c.cancelledByName
          ? t('myLeave.cancelledByAt', { name: c.cancelledByName, date: at })
          : t('myLeave.cancelledAt', { date: at }),
    );
  }
  const requested = fmtInstant(c.requestedAt);
  if (requested) lines.push(t('myLeave.cancellationRequestedAt', { date: requested }));
  return lines.length > 0 || c.reason ? { lines, reason: c.reason } : null;
}

// ── The application's per-date outcome (r302 fix pass, verifier defect 4) ─────────────────────────────────────
//
// A per-date leave with a date rejected is "Partially approved". Giving back an approved date splits the request
// into rows and moves each date's record to the row that holds the date, so the rejected date — and with it the
// badge and the reason — stayed on whichever row kept its span (often the cancelled original) and vanished from
// the survivors. Every row of one application now reads the application's outcome from its root's approval event.

/** "Partially approved": an approved row whose own dates include a rejected one, or whose application's approval
 *  rejected a date. */
export function isPartiallyApproved(
  row: { status: string; hasRejectedDates?: boolean | null },
  trail: Pick<ApprovalTrailFull, 'perDateOutcome'> | null | undefined,
): boolean {
  return row.status === 'approved' && (row.hasRejectedDates === true || (trail?.perDateOutcome?.rejected.length ?? 0) > 0);
}

/**
 * The status an employee reads for one of their OWN rows: Pending Cancellation (an approved row with a give-back
 * waiting; leave_request.status stays 'approved'), else Partially approved (isPartiallyApproved), else the stored
 * status — the rule components/leave/own-leave-history.tsx ownUpcomingView applies, for the native detail (M07).
 * test/mobile-v2-leave.test.ts pins the two against each other.
 */
export type OwnLeaveStatusKey = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'partial' | 'pendingCancellation';
export function ownLeaveStatusKey(
  row: { status: string; pendingCancellationId?: string | null; hasRejectedDates?: boolean | null },
  trail: Pick<ApprovalTrailFull, 'perDateOutcome'> | null | undefined,
): OwnLeaveStatusKey | string {
  if (row.status === 'approved' && row.pendingCancellationId != null) return 'pendingCancellation';
  return isPartiallyApproved(row, trail) ? 'partial' : row.status;
}

/**
 * The Withdraw (and Edit) gate on the employee's OWN row: a plain PENDING request, not grouped, not an Emergency or
 * Replacement application. The service (cancelOwnLeave) re-asserts subject and status; this decides only whether
 * the action is offered — on Leave Request (/leave) and in the native detail (M07), from one place.
 */
export function ownLeaveWithdrawable(row: { status: string; parentGroupId: string | null; typeCode: string | null }): boolean {
  return row.status === 'pending' && row.parentGroupId == null && row.typeCode !== 'EMERGENCY' && row.typeCode !== 'REPLACEMENT';
}

/** The application's per-date outcome as rows for the date breakdown (components/leave/leave-date-outcome.tsx),
 *  ascending by date. */
export function applicationDateOutcomeRows(outcome: PerDateOutcomeInput): {
  id: string;
  leaveDate: string;
  days: string;
  status: 'approved' | 'rejected' | 'cancelled';
  rejectReason: string | null;
}[] {
  return [
    ...outcome.approved.map((d) => ({ id: `approved:${d}`, leaveDate: d, days: '', status: 'approved' as const, rejectReason: null })),
    ...outcome.rejected.map((r) => ({ id: `rejected:${r.date}`, leaveDate: r.date, days: '', status: 'rejected' as const, rejectReason: r.reason })),
    // r302 hand-fix — a day given back after the approval reads Cancelled, never Approved.
    ...(outcome.cancelled ?? []).map((d) => ({ id: `cancelled:${d}`, leaveDate: d, days: '', status: 'cancelled' as const, rejectReason: null })),
  ].sort((a, b) => a.leaveDate.localeCompare(b.leaveDate));
}
