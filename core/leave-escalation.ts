/**
 * R51 722904dc/71b9143a — leave approval ESCALATION sweep. Finds pending leave requests whose open
 * approval step has sat unanswered past the company's configured number of WORKING days
 * (company.escalation_enabled / escalate_after_days, migration 0287) and appends ONE
 * `leave-request.escalation-due` event per (group, step). The notification registry
 * (core/notifications.ts) projects that event into a bell notification for the configured target — the
 * next approver in the chain by default — re-checking at dispatch time that the step is genuinely still
 * pending, so an approver who acted in the meantime produces no alert.
 *
 * Runs inside scripts/review-sweep.ts (the existing nightly job — no second cron), shaped on
 * sweepReviewReminders (core/employment-review.ts).
 *
 * Idempotency: NO ledger table. The domain_event log is the "already chased" memory — before firing we
 * probe for an existing escalation-due event with the same (groupKey, stepIndex), the same pattern
 * closeReplacementLeaveYear (core/toil.ts) and the aged-forfeit sweep (core/leave.ts) already use.
 * groupKey = parentGroupId ?? requestId, which coalesces the ANNUAL + UNPAID pair an Emergency-Leave
 * submission decomposes into: one stuck approver ⇒ ONE alert, not two. Each step fires once EVER —
 * if the request advances and the NEXT step goes quiet, that new (group, step) gets its own single chase.
 *
 * bf9cab9e — a level that asks everybody at once has several open steps. Each is chased on its own: every
 * person's clock starts when the level opened, one person's answer neither stops nor restarts another's, and
 * the alert goes to the next LEVEL, never to somebody asked in the same one.
 *
 * Requests that resolve to a SINGLE-APPROVER chain generate no leave_approval_step rows
 * (generateApprovalSteps returns early), so they produce no candidates here — per the approved decision,
 * escalation is not offered for single-approver requests in this release (the sole approver is very often
 * the HR admin "escalation" would notify). r79 0322: that used to be a per-company opt-out
 * (company.leave_multi_approval); it is now the resolved chain being one level long, so the same company
 * can escalate on one leave type and not on another. Nothing here changed — this reads leave_approval_step
 * rows and knows nothing about how they came to exist. The settings themselves (company.escalation_*) are
 * untouched by r79; only the SCREEN they are edited on moved.
 *
 * Delegation is deliberately NOT special-cased: escalation triggers on nobody having decided. If a
 * stand-in decides the step in time, the step is no longer pending and nothing fires.
 */
import { and, eq, isNotNull, asc } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import {
  company,
  domainEvent,
  employment,
  leaveApprovalStep,
  leaveRequest,
  leaveRequestDate,
  leaveType,
} from '../db/schema';
import { leaveWorkingDaysCounterTx, todayInKualaLumpur } from './leave';
import { holidayDatesFor } from './holidays';
import { leaveStepLevels } from '../lib/leave-open-steps';

/** The ONE place to change when a per-company timezone lands. leave_request.created_at and
 *  leave_approval_step.decided_at are timestamptz while all day-counting is ISO-date maths; at UTC+8 a
 *  timestamp before 08:00 local falls on the PREVIOUS UTC date, so every timestamptz → calendar-date
 *  conversion here goes through this zone (there is no timezone column on tenant or company today). */
export const HR_LOCAL_TZ = 'Asia/Kuala_Lumpur';

/** A timestamptz as an ISO yyyy-mm-dd calendar date in HR_LOCAL_TZ (en-CA yields yyyy-mm-dd). Shared with the
 *  Automatic-tier approval chasers (core/automatic-chasers.ts, WP13), which generalise this sweep's clock. */
export function localDate(ts: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: HR_LOCAL_TZ }).format(ts);
}

/** A step's stored alternates (NULL, or the jsonb list the submission wrote). */
const storedApprovers = (alternates: unknown): unknown[] => (Array.isArray(alternates) ? alternates : []);

/** Pure ISO date + days (UTC string maths — no TZ drift, mirrors employment-review's subtractDays). */
export function addDaysIso(isoDate: string, days: number): string {
  const t = Date.UTC(Number(isoDate.slice(0, 4)), Number(isoDate.slice(5, 7)) - 1, Number(isoDate.slice(8, 10)));
  return new Date(t + days * 86_400_000).toISOString().slice(0, 10);
}

/** WP13 — the escalation's clock for one requester, shared with the Automatic-tier chasers
 *  (core/automatic-chasers.ts): elapsed FULL working days in (fromDate, today] on the requester's own roster
 *  minus their holidays, from the same owners the sweep below uses. Null when the roster has no working dates
 *  (the sweep's empty-roster skip). Both dates are HR-local ISO dates. */
export async function elapsedWorkingDaysTx(tx: Tx, employmentId: string, fromDate: string, today: string): Promise<number | null> {
  const roster = await leaveWorkingDaysCounterTx(tx, employmentId);
  if (!roster.hasWorkingDates) return null;
  if (fromDate >= today) return 0;
  const holidays = await holidayDatesFor(tx, { employmentId, startDate: fromDate, endDate: today });
  return roster(addDaysIso(fromDate, 1), today, holidays);
}

export type EscalationSweepResult = {
  escalated: number;
  /** Companies skipped because their resolved working-day roster is empty (escalation could never fire —
   *  elapsed working days is permanently zero). Counted, never fatal. */
  skippedEmptyRosterCompanies: number;
};

/**
 * One nightly pass. `today` is injectable for tests and defaults to the KL local date (the cron runs
 * 03:00 MYT, which is still "yesterday" in UTC — a UTC slice would count a day short).
 *
 * The waiting clock for a step starts at the LATEST of:
 *   - the previous step's decision (else the request's submission) — the moment the request actually
 *     landed on THIS approver's desk;
 *   - the newest per-date decision on the request (ADR-0068): an approver who has decided some of the
 *     requested dates is demonstrably working the request and must not be chased.
 * Requests whose clock started before company.escalation_updated_at are grandfathered (no day-one burst
 * when HR first flips the switch, or later shortens the threshold).
 */
export async function sweepLeaveApprovalEscalations(
  ctx: SessionContext,
  opts: { today?: string } = {},
): Promise<EscalationSweepResult> {
  const today = opts.today ?? todayInKualaLumpur();
  return withTenant(ctx, async (tx) => {
    // Pending requests in escalation-enabled companies, once for each of their OPEN steps (migration 10920).
    const candidates = await tx
      .select({
        requestId: leaveRequest.id,
        employmentId: leaveRequest.employmentId,
        parentGroupId: leaveRequest.parentGroupId,
        createdAt: leaveRequest.createdAt,
        startDate: leaveRequest.startDate,
        endDate: leaveRequest.endDate,
        leaveTypeName: leaveType.name,
        companyId: company.id,
        escalateAfterDays: company.escalateAfterDays,
        escalationTarget: company.escalationTarget,
        escalationTargetRole: company.escalationTargetRole,
        escalationUpdatedAt: company.escalationUpdatedAt,
        stepIndex: sql<number>`open_step.step_index`,
        stepKind: sql<string>`open_step.approver_kind`,
      })
      .from(leaveRequest)
      .innerJoin(employment, eq(employment.id, leaveRequest.employmentId))
      .innerJoin(company, eq(company.id, employment.companyId))
      .innerJoin(leaveType, eq(leaveType.id, leaveRequest.leaveTypeId))
      .innerJoin(sql`lateral app.leave_open_steps(${leaveRequest.id}) as open_step`, sql`true`)
      .where(
        and(
          eq(leaveRequest.status, 'pending'),
          eq(company.escalationEnabled, true),
          isNotNull(company.escalateAfterDays),
        ),
      )
      .orderBy(asc(leaveRequest.createdAt), asc(leaveRequest.id), sql`open_step.step_index`);

    // Dated rotation calendars differ between employees in the same company.
    // Resolve once per requester; holidays remain scoped to that requester.
    const rosterByEmployment = new Map<string, Awaited<ReturnType<typeof leaveWorkingDaysCounterTx>>>();
    const emptyRosterCompanies = new Set<string>();
    const firedThisRun = new Set<string>();
    let escalated = 0;

    for (const r of candidates) {
      if (r.escalateAfterDays == null) continue;
      let roster = rosterByEmployment.get(r.employmentId);
      if (!roster) {
        roster = await leaveWorkingDaysCounterTx(tx,r.employmentId);
        rosterByEmployment.set(r.employmentId,roster);
      }

      if (!roster.hasWorkingDates) {
        emptyRosterCompanies.add(r.companyId);
        console.warn(`leave-escalation: company ${r.companyId} has an empty working-day roster — skipped`);
        continue;
      }

      // The request's levels as they stand; the late step's own one, what was decided before it, and who comes next.
      const levels = leaveStepLevels(await tx
        .select({
          stepIndex: leaveApprovalStep.stepIndex,
          status: leaveApprovalStep.status,
          levelIndex: leaveApprovalStep.levelIndex,
          openTogether: leaveApprovalStep.openTogether,
          decidedAt: leaveApprovalStep.decidedAt,
          kind: leaveApprovalStep.approverKind,
          // r293 phase 3 — snapshotted WITH the kind, for the same reason the kind is snapshotted: a
          // fixed next level routes to a person, and the chase must reach whoever the REQUEST was
          // routed to, not whoever the template names by the time the notification is dispatched.
          employmentId: leaveApprovalStep.approverEmploymentId,
          // r293 phase 4 — and its alternates, so an any-one level is chased to everyone who can clear
          // it. Chasing only the primary would leave the person who CAN act unaware the step is stuck.
          alternates: leaveApprovalStep.approverAlternates,
        })
        .from(leaveApprovalStep)
        .where(eq(leaveApprovalStep.leaveRequestId, r.requestId)));
      const late = levels.findIndex((level) => level.some((step) => step.stepIndex === r.stepIndex));

      // Clock start = latest of (decision of an earlier level | submission) and the newest per-date decision.
      // Raw sql`max(...)` aggregates are NOT column-mapped by drizzle — they come back as strings.
      const [perDate] = await tx
        .select({ decidedAt: sql<Date | string | null>`max(${leaveRequestDate.decidedAt})` })
        .from(leaveRequestDate)
        .where(eq(leaveRequestDate.leaveRequestId, r.requestId));
      let clockStart = r.createdAt;
      for (const t of [...levels.slice(0, late).flat().map((step) => step.decidedAt), perDate?.decidedAt]) {
        if (t == null) continue;
        const d = t instanceof Date ? t : new Date(t);
        if (d.getTime() > clockStart.getTime()) clockStart = d;
      }

      // Grandfathering (approved decision 6): only requests that START waiting after the settings were
      // saved are chased — flipping the switch on must not alert for every already-old request at once.
      if (r.escalationUpdatedAt != null && clockStart.getTime() < r.escalationUpdatedAt.getTime()) continue;

      // Elapsed FULL working days the approver has sat on it: working days in (clockStart, today], both
      // as HR_LOCAL_TZ calendar dates. A request created at 01:00 local (17:00 UTC the previous day)
      // counts from the LOCAL date.
      const clockDate = localDate(clockStart);
      if (clockDate >= today) continue;
      const holidays = await holidayDatesFor(tx, {
        employmentId: r.employmentId,
        startDate: clockDate,
        endDate: today,
      });
      const elapsed = roster(addDaysIso(clockDate, 1), today, holidays);
      if (elapsed < r.escalateAfterDays) continue;

      // Once per (group, step) EVER — the domain_event log is the dedup ledger. groupKey coalesces the
      // Emergency-Leave sibling pair into one alert.
      const groupKey = r.parentGroupId ?? r.requestId;
      const runKey = `${groupKey}:${r.stepIndex}`;
      if (firedThisRun.has(runKey)) continue;
      const [already] = await tx
        .select({ id: domainEvent.id })
        .from(domainEvent)
        .where(
          and(
            eq(domainEvent.tenantId, ctx.tenantId),
            eq(domainEvent.eventType, 'leave-request.escalation-due'),
            sql`${domainEvent.payload} ->> 'groupKey' = ${groupKey}`,
            sql`(${domainEvent.payload} ->> 'stepIndex')::int = ${r.stepIndex}`,
          ),
        )
        .limit(1);
      if (already) continue;

      // WHO to notify is snapshotted here (targetKind); WHETHER to notify is re-decided fresh at
      // dispatch time by the registry resolver (the step may have been decided since).
      // bf9cab9e — a next level that asks everybody at once is told as a whole: its other people travel as alternates do.
      const [next, ...nextToo] = levels[late + 1] ?? [];
      const nextOthers = [...storedApprovers(next?.alternates), ...nextToo.flatMap((step) =>
        [step.employmentId ? { kind: step.kind, employmentId: step.employmentId } : step.kind, ...storedApprovers(step.alternates)])];
      const nextKind = next?.kind ?? null;
      const targetKind =
        r.escalationTarget === 'specific_role' ? (r.escalationTargetRole ?? null) : nextKind;
      // Only a NEXT-LEVEL target can carry a person; a configured role never does.
      const targetEmploymentId = r.escalationTarget === 'specific_role' ? null : (next?.employmentId ?? null);
      const targetAlternates = r.escalationTarget === 'specific_role' ? null : (nextOthers.length ? nextOthers : null);

      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'leave-request',
        aggregateId: r.requestId,
        eventType: 'leave-request.escalation-due',
        actor: actorOf(ctx),
        subjectEmploymentId: r.employmentId,
        payload: {
          groupKey,
          leaveRequestId: r.requestId,
          stepIndex: r.stepIndex,
          currentKind: r.stepKind,
          nextKind, // null ⇒ the stuck step is the LAST one; the resolver falls back to HR admins
          targetKind,
          targetEmploymentId,
          targetAlternates,
          daysWaiting: elapsed,
          leaveTypeName: r.leaveTypeName,
          startDate: r.startDate,
          endDate: r.endDate,
        },
      });
      firedThisRun.add(runKey);
      escalated += 1;
    }

    // One summary event per run that did work (the sweep convention — zero-work runs append nothing).
    if (escalated > 0) {
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'leave-escalation-sweep',
        aggregateId: ctx.tenantId, // tenant-level virtual aggregate (mirrors the reminder sweep)
        eventType: 'leave-approval.escalations.swept',
        actor: actorOf(ctx),
        payload: {
          today,
          escalated,
          ...(emptyRosterCompanies.size
            ? { emptyRosterCompanies: [...emptyRosterCompanies] }
            : {}),
        },
      });
    }
    return { escalated, skippedEmptyRosterCompanies: emptyRosterCompanies.size };
  });
}
