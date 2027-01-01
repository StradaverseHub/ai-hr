import { sql } from 'drizzle-orm';
// `review:sweep` (0110) — automated probation/contract/internship review opener, run out-of-band
// (CLI/cron) like accrue-earned.ts. Enumerates tenants with the owner role, then runs sweepDueReviews
// per tenant with the legacy no-login hr_admin engine context; engine effects use `system`.
// The orchestrator resolves a named tenant principal separately and attributes its effects to it. Then dispatches
// notifications IN THE SAME SCRIPT — otherwise the "notify manager + HR ~1 month prior" headline is dead
// in a no-admin-traffic window (dispatchNotifications is otherwise only invoked opportunistically when an
// admin renders a page). Notifications are gated behind the per-tenant `notifications` MODULE (off ⇒
// dispatch no-ops). Conditional email is queued here and delivered by the separate minute email sweep.
// r83b 941c9dac: the same pass also APPLIES FUTURE-DATED MOVEMENTS (sweepDueMovements) — a promotion or
// transfer keyed with a future effective date is held Pending and takes effect on the morning of that
// date. Same job for the same reason: a second cron line is a second thing to forget to install.
// They run FIRST, before the reviews, so a leaver whose date has passed never gets a review the same night.
// Board 7ee0135e: straight after them, a LEAVE BENEFIT DATE that has arrived gives the days of today's Job Grade's table.
// Board 80f9d462: and the leave of everybody whose LAST DAY was recorded in the past weeks, where the save could not correct it.
// r237 (ADR-0084 §2.5): the SAME nightly pass also runs the READINESS NUDGE AGENT, and folding it in
// rather than adding a cron line is a deliberate reading of this file's own advice — "a second cron line
// is a second thing to forget to install". r230 is the proof: the anomaly sweep sat BUILT, DOCUMENTED and
// never installed in the crontab for six weeks. The nudge agent is additionally OFF per tenant by default
// (notifications.readiness_nudge_enabled), so an installed job with no opted-in tenant sends nothing.
// The named scheduled principal is not admitted to model spend: readiness uses templates and claims triage
// cannot draft. A configured provider alone does not make nightly AI available.
// R51 722904dc/71b9143a: the SAME nightly pass also drives LEAVE APPROVAL ESCALATION
// (sweepLeaveApprovalEscalations) — leave requests whose current approval step has sat pending past the
// company's configured working-day threshold get a bell notification for the next approver. One job, no
// second cron line to drift.
// ADR-0151 §4.5 (0672): the ORCHESTRATOR pass runs as the tenant's named agent principal, not as this
// script's anonymous hr_admin context. The principal holds no grant; it runs only the specialists an
// administrator switched on (attributed by their switch-on event), and every effect names both. The
// deterministic engine jobs above it (reviews, escalation, movements, dispatch) stay system jobs.
// WP13 (R18): the SAME pass runs the Automatic-tier chasers (overdue approvals; reviews undecided after their end
// date) under the same principal, each only behind its own attributed switch in AI management. Template-only,
// no model. They run before dispatch so tonight's reminders are projected in this pass.
// WP11 (R5, ADR-0151 §4.6d): the SAME principal then maintains Assistant promotions — retiring expired and
// exhausted ones and any live promotion whose measured action outcomes regressed (lib/ai/
// promotion-outcome-regression.ts). Deterministic, no model and no spend (owner decision 2); its counts
// are recorded in job_run.result. Before this, expiry was enforced only at read time.
// AI v2 W8: the SAME principal then runs the five loops at the Prepare level (core/loops/run.ts): each only behind its
// own switch (off by default) and the tenant stop switch, reading through the native owners under its sponsor's current
// authority, preparing cards a person confirms, and verifying its earlier cards. Deterministic, no model and no spend.
// Owner decision (11 Nov 2026): after every tenant, the SAME pass starts the morning summaries people started on Today —
// each `daily_digest` mandate in force with nothing prepared yet today — as a child process (scripts/daily-digest-sweep.ts,
// core/digest/run.ts runDueDailyDigests), because the digest's module graph needs the server runtime this plain-Node
// script must not load. The runner re-checks both keys, the stop switch and each grantor's current authority, and records
// every run. Counts and links only. One cron line still runs everything.
// Idempotent: a re-run opens nothing already open (and escalation fires once per (group, step) ever).
// Schedule daily, e.g.
//   0 3 * * *  cd /opt/ai-hr && node --env-file=.env.production --import tsx scripts/review-sweep.ts
import { createDb, withTenant, type SessionContext } from '../db/client';
import { describeSkips, loadSweepScope } from '../core/sweep-scope';
import { sweepDueReviews, sweepReviewReminders } from '../core/employment-review';
import { followLineManagersToday } from '../packs/performance/onehr/line-change';
import { sweepLeaveApprovalEscalations } from '../core/leave-escalation';
import { sweepAttendanceWorkflowEscalations } from '../core/attendance-workflow-escalation';
import { startNightlyAutoPreplannedOvertime } from '../packs/attendance/service';
import { sweepDueMovements } from '../core/movement-apply';
import { sweepReachedLeaveBenefitDates } from '../core/leave-benefit-date-reached';
import { sweepLeaveForLastDays } from '../core/leave-last-day';
import { sweepRewardAccessLeavers, sweepRewardAccessRequestLapses } from '../packs/rewards/access-leaver-sweep';
import { sweepSupportTickets } from '../packs/support-tickets/sweep';
import { sweepPayrollTxnSubmissionRetention } from '../core/payroll-txn-submission-retention';
import { runAutomaticChasers, runHrOrchestrator } from '../core/hr-orchestrator';
import { engineWorkingDayCalendar } from '../core/automatic-chasers';
import { maintainModuleAgentReleasesAsScheduledAgent } from '../core/module-agent-maintenance';
import { agentContext, agentSwitchStatesTx, attributedEnablements, ensureAgentPrincipal } from '../core/agent-principal';
import { drainNotificationProjection } from '../core/orchestrator-harness';
import { dispatchNotificationsFromSweep } from '../core/notifications';
import { todayInKualaLumpur } from '../core/leave';
import { recordJobRun } from '../core/job-run';
import { sweepCsfSettle } from '../packs/strategy-scorecard/onehr/csf-signing-settle';
import { isModuleEnabled, resolveEntitlementsTx } from '../core/entitlements';
import { NOTIFICATION_ROLE_MISSING, notificationDowngradeReady } from './lib/notification-sweep-role';
import { queueEmployeeLoopDigests } from '../core/loops/employee-action-digest';
import { runLoopsForTenant } from '../core/loops/run';
import { runPayrollAuditLoop } from '../core/payroll-audit/run';
import { runPayrollLearning } from '../core/payroll-learning/recompute';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

type DigestTotals = { tenants: number; due: number; prepared: number; stopped: number; failed: number; cappedTenants: number; failedTenants: number };
/** Runs scripts/daily-digest-sweep.ts as a child, echoing its output, and returns its counts (null when it failed). */
function runMorningSummaries(): Promise<{ ok: boolean; totals: DigestTotals | null }> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--conditions=react-server', ...process.execArgv, fileURLToPath(new URL('./daily-digest-sweep.ts', import.meta.url))],
      { stdio: ['ignore', 'pipe', 'inherit'], env: process.env });
    let out = '';
    child.stdout.on('data', chunk => { out += String(chunk); process.stdout.write(chunk); });
    child.once('error', () => resolve({ ok: false, totals: null }));
    child.once('close', code => {
      const line = out.split('\n').reverse().find(row => row.startsWith('daily-digest:sweep result '));
      let totals: DigestTotals | null = null;
      try { totals = line ? JSON.parse(line.slice('daily-digest:sweep result '.length)) as DigestTotals : null; } catch { totals = null; }
      resolve({ ok: code === 0, totals });
    });
  });
}

async function main() {
  const startedAt = Date.now();
  const ownerUrl = process.env.MIGRATION_DATABASE_URL;
  if (!ownerUrl) {
    console.error('review:sweep requires MIGRATION_DATABASE_URL (the owner role) to enumerate tenants.');
    process.exit(1);
  }
  // MYT, not UTC — see accrue-earned.ts. Scheduled 03:00 local, which is the previous day in UTC, so a
  // review due today would be missed by a day.
  const today = todayInKualaLumpur();
  const owner = createDb(ownerUrl);
  // Probed once. Without the downgrade edge every tenant's projection fails at SET ROLE, which used to discard that
  // tenant's whole summary line; now the projection alone is skipped and counted as a failure (exit 1 remains).
  const downgradeReady = await notificationDowngradeReady(owner.db);
  if (!downgradeReady) console.error(`review:sweep — ${NOTIFICATION_ROLE_MISSING}`);
  // ADR-0077 slice 9 — standing is consulted BEFORE any transaction opens. A tenant that is not in
  // good standing is stepped over, not attempted: withTenant would refuse the writes anyway, and
  // discovering that as a read-only error would report a suspended customer as a nightly failure.
  const scope = await loadSweepScope(owner.db);
  const tenants = scope.run;
  console.log(`review:sweep — ${tenants.length} tenant(s) in scope, today ${today}` +
    (scope.skipped.length > 0 ? `, ${scope.skipped.length} skipped` : ''));
  for (const line of describeSkips(scope)) console.log(line);

  let totalOpened = 0;
  let totalEndedEarlier = 0;
  let totalReminders = 0;
  let totalEscalated = 0;
  let totalAttendanceEscalated = 0;
  let totalChases = 0;
  let chaserTenants = 0;
  let totalMovements = 0;
  let totalNudges = 0;
  let totalNudgesSettled = 0;
  let totalAwaitingReview = 0;
  let totalChangedBeforeSend = 0;
  let nudgeTenants = 0;
  let triageTenants = 0;
  let totalQueries = 0;
  let triageCandidates = 0;
  let triageCalls = 0;
  let triageCleared = 0;
  let triageRejected = 0;
  let triagePrincipalNotAdmittedTenants = 0;
  let triageNoProviderTenants = 0;
  let triageCappedTenants = 0;
  let failures = 0;
  let notificationCappedTenants = 0;
  let notificationsCreated = 0;
  let notificationProjectionBlockedTenants = 0;
  let agentPromotionsRetired = 0;
  let agentPromotionsOutcomeRegressed = 0;
  let agentPromotionMaintenanceFailedTenants = 0;
  let loopRuns = 0;
  let loopCardsOpened = 0;
  let loopCardsReopened = 0;
  let loopCasesClosed = 0;
  let loopRunsStopped = 0;
  let loopRunsFailed = 0;
  let totalSupportTicketsAutoClosed = 0;
  let totalCsfPlansFrozen = 0;
  let totalSupportTicketUploadsCleared = 0;
  let totalTxnSubmissionsPurged = 0;
  let totalLeaveDatesReached = 0;
  let totalLeaveDatesCorrected = 0;
  let totalLeaveDatesFailed = 0;
  const totalLastDays = { looked: 0, corrected: 0, waiting: 0, failed: 0 };
  for (const t of tenants) {
    try {
      // Engine jobs retain the legacy no-login context: actorOf stamps system.
      // The orchestrator uses the named tenant principal resolved below, without model spend.
      //
      // A REAL snapshot, not `entitlementsExempt: 'sweeps'`, because this sweep calls
      // `dispatchNotifications`, which is gated on the BILLABLE `notifications` module. The exempt
      // marker makes `isModuleEnabled` answer TRUE unconditionally, so an exempt context would have
      // dispatched notifications for every tenant on the box — including tenants that never bought the
      // module. That is the exact enforcement bypass ADR-0077 slice 3 exists to close, and it fails
      // silently in the direction nobody notices: the customer gets a feature, not an error.
      //
      // (No live regression today — NOTIFICATIONS_ENABLED is on in the demo deployment and the backfill
      // grants the module to every pre-existing tenant at env value — but the first tenant provisioned
      // WITHOUT notifications would have received them anyway, via this cron only.)
      //
      // Safe on the owner connection: RLS does not bind the owner role, so the snapshot query sees the
      // tenant's rows. The other three sweeps below it are core/ungated surfaces, but resolving once per
      // tenant is cheap and keeps every gated call this loop makes honest as more gates land.
      const entitlements = await owner.db.transaction((tx) => resolveEntitlementsTx(tx, t.id));
      const ctx: SessionContext = { tenantId: t.id, roles: ['hr_admin'], entitlements };
      let autoOvertimeFailed = false;
      // 941c9dac — put every future-dated movement whose effective date has arrived into effect. Safe to
      // run twice on the same day: due-ness is read from the ledger, and applying appends the record that
      // removes the movement from the due set (migration 0329 makes that unique).
      // FIRST, before the reviews: an employee whose termination arrived while the job was off must be closed off
      // before the opener looks, or a leaver gets a review and its notices minutes before leaving.
      const { applied: movementsApplied, failed: movementsFailed } = await sweepDueMovements(ctx, { today }, owner.withTenant);
      // A manager whose line starts today takes over the open OneHR assessments; a line changed today or earlier already has.
      const followed = await followLineManagersToday(ctx, owner.withTenant);
      if (followed > 0) console.log(`  · Reviews: ${followed} moved to the line manager who starts today.`);
      const { opened, endedEarlier } = await sweepDueReviews(ctx, { today });
      totalEndedEarlier += endedEarlier;
      if (endedEarlier > 0) console.log(`  · Reviews: ${endedEarlier} not opened, their end date passed more than a month ago; HR can start them by hand.`);
      // 6522d26a Fn 2 — chase still-open reviews at the configured cadence (default 30/14/7 days before
      // the end date). Idempotent per (review, offset); runs AFTER the opener so a just-opened review is
      // eligible on the same day when already inside a window.
      const { reminders } = await sweepReviewReminders(ctx, { today });
      // R51 722904dc/71b9143a — chase leave approval steps sitting past the company's escalation
      // threshold (once per (group, step) ever; the escalation-due events fan out below).
      const { escalated } = await sweepLeaveApprovalEscalations(ctx, { today });
      // daa76ed4 — Attendance Escalation Approval: move a v4 request to its next level once the level's calendar
      // days have passed with no decision (bounded indexed batches; never approves, rejects or passes the final level).
      // Before dispatch so the next approver's notice is projected in this pass.
      const attendanceEscalation = await sweepAttendanceWorkflowEscalations(ctx, { today });
      if (attendanceEscalation.cappedOut) console.error('  ⚠ attendance escalation reached the per-run cap; more remain.');
      // Board 7ee0135e: leave that HR set to follow a benefit effective date steps to today's Job Grade's table on that day. After
      // the movements, because a grade that changed this morning has ended its date. Safe to run twice, a missed night is caught
      // up, and nothing it does stops the rest of the sweep.
      let leaveDates = { reached: 0, corrected: 0, failed: 0 };
      try {
        leaveDates = await sweepReachedLeaveBenefitDates(ctx, { today }, owner.withTenant);
      } catch (e) {
        leaveDates.failed += 1;
        console.error(`  ⚠ Leave benefit dates could not be read: ${(e as Error).message}`);
      }
      if (leaveDates.reached || leaveDates.failed) console.log(`  · Leave benefit dates: ${leaveDates.reached} arrived, ${leaveDates.corrected} employee(s) corrected${leaveDates.failed ? ` — ${leaveDates.failed} COULD NOT be applied and stay due` : ''}`);
      totalLeaveDatesReached += leaveDates.reached;
      totalLeaveDatesCorrected += leaveDates.corrected;
      totalLeaveDatesFailed += leaveDates.failed;
      // Board 80f9d462: leave follows an employee's last day in the save that records it. This is for the ones that save could not
      // correct: a movement applied just now, and a leave year that was held for review. Safe to run twice.
      let lastDays = { looked: 0, corrected: 0, waiting: 0, failed: 0 };
      try {
        lastDays = await sweepLeaveForLastDays(ctx, { today }, owner.withTenant);
      } catch (e) {
        lastDays.failed += 1;
        console.error(`  ⚠ Employees whose last day changed could not be read: ${(e as Error).message}`);
      }
      if (lastDays.corrected || lastDays.waiting || lastDays.failed) console.log(`  · Last days: leave of ${lastDays.corrected} employee(s) corrected${lastDays.waiting ? `, ${lastDays.waiting} held for review` : ''}${lastDays.failed ? ` — ${lastDays.failed} COULD NOT be corrected and are tried again` : ''}`);
      totalLastDays.looked += lastDays.looked;
      totalLastDays.corrected += lastDays.corrected;
      totalLastDays.waiting += lastDays.waiting;
      totalLastDays.failed += lastDays.failed;
      // Board cd72cebb: Auto Pre-Planned Overtime. Queues the one background job that keeps the next 14 days of plans in line
      // with each employee's shift; after the movements, so tonight's transfers are seen. It never stops the rest of the sweep.
      if (isModuleEnabled(ctx, 'attendance')) {
        try {
          const autoOvertime = await startNightlyAutoPreplannedOvertime(ctx);
          if (autoOvertime === 'queued' || autoOvertime === 'already_queued') console.log('  · Auto Pre-Planned Overtime: run queued');
          if (autoOvertime === 'no_sponsor') console.error('  ⚠ Auto Pre-Planned Overtime is on, but no administrator who saved it still has group-wide HR access. No plans are made until the setting is saved again.');
        } catch (e) {
          autoOvertimeFailed = true;
          console.error(`  ⚠ Auto Pre-Planned Overtime could not be queued: ${(e as Error).message}`);
        }
      }
      // Board b47378d2: Reward Desk access of leavers turns Inactive and open review cycles are re-projected (owner connection).
      const rewardAccess = isModuleEnabled(ctx, 'rewards') ? await sweepRewardAccessLeavers(ctx, owner.withTenant) : null;
      if (rewardAccess && (rewardAccess.deactivated || rewardAccess.projected)) console.log(`  · Reward Desk access: ${rewardAccess.deactivated} leaver grant(s) made Inactive, ${rewardAccess.projected} access row(s) re-projected`);
      // b47378d2: stale Reward Desk access requests lapse here, not inside the Access page read.
      const rewardLapsed = isModuleEnabled(ctx, 'rewards') ? await sweepRewardAccessRequestLapses(ctx, owner.withTenant) : 0;
      if (rewardLapsed) console.log(`  · Reward Desk access: ${rewardLapsed} stale access request(s) lapsed`);
      // OneHR CSF: a plan the approver has signed freezes once nobody is left to wait for (an emptied seat, a branch manager who left). Off with the CSF setting.
      const csfSettle = isModuleEnabled(ctx, 'performance') ? await sweepCsfSettle(ctx, owner.withTenant) : null;
      if (csfSettle?.frozen) console.log(`  · CSF signing: ${csfSettle.frozen} plan(s) frozen`);
      for (const line of csfSettle?.failed ?? []) console.error(`  ⚠ CSF signing could not be settled: ${line}`);
      totalCsfPlansFrozen += csfSettle?.frozen ?? 0;
      // Board 773bab8f: Support Tickets Resolved for 7 days close automatically (the writer is told), and staged files
      // never sent are cleared. Owner connection, bounded batches; before dispatch so the close notices go out tonight.
      const supportTickets = isModuleEnabled(ctx, 'support_tickets') ? await sweepSupportTickets(ctx, owner.withTenant) : null;
      if (supportTickets && (supportTickets.autoClosed || supportTickets.uploadsCleared)) console.log(`  · Support Tickets: ${supportTickets.autoClosed} ticket(s) closed after 7 days Resolved, ${supportTickets.uploadsCleared} unsent file(s) cleared`);
      totalSupportTicketsAutoClosed += supportTickets?.autoClosed ?? 0;
      totalSupportTicketUploadsCleared += supportTickets?.uploadsCleared ?? 0;
      // Board 6e7d2d2f (owner, 19 Dec 2026): Transaction Submissions older than seven years lose their rows, versions and
      // attachments (the header and its audit history stay). Owner connection, bounded batches; whether or not Payroll is
      // on today, since the rule is about data already kept.
      const txnSubmissions = await sweepPayrollTxnSubmissionRetention(ctx, owner.withTenant, { today });
      if (txnSubmissions.purged) console.log(`  · Transaction Submission: ${txnSubmissions.purged} submission(s) older than 7 years removed (${txnSubmissions.lines} row(s), ${txnSubmissions.attachments} file(s))`);
      totalTxnSubmissionsPurged += txnSubmissions.purged;
      // ADR-0084 §2.5 — chase incomplete records. Runs BEFORE dispatch so the nudge events it appends
      // become notifications in this same pass rather than waiting a day for the next admin page load.
      // Returns `disabled` for a tenant that has not switched it on, which is the default and is not a
      // failure; those tenants are simply not counted below.
      // Attribution is read inside the principal's own transaction (it may read only those switch events).
      const principalId = await ensureAgentPrincipal(owner.db, t.id);
      const switches = await withTenant(agentContext(t.id, principalId, entitlements), tx => agentSwitchStatesTx(tx, agentContext(t.id, principalId, entitlements)));
      const enablements = attributedEnablements(switches);
      const unattributed = switches.filter(s => s.state === 'unattributed').map(s => s.feature);
      if (unattributed.length > 0) console.error(`  ⚠ ${unattributed.join(', ')} switched on without a named administrator — not run; switch it off and on again in AI management.`);
      // No attributed scheduled feature: no orchestrator pass tonight. An administrator's refresh in the Control Tower still
      // observes readiness under their own login.
      // Each pass carries only the switch-ons it relies on, so every stamped effect names exactly its own authority.
      const orchestratorEnablements = enablements.filter(e => e.feature === 'readiness_reminders' || e.feature === 'claims_triage');
      const chaserEnablements = enablements.filter(e => e.feature === 'approval_chasers' || e.feature === 'review_chasers' || e.feature === 'clock_reminders' || e.feature === 'document_reminders' || e.feature === 'lifecycle_chasers');
      const orchestration = orchestratorEnablements.length > 0
        ? await runHrOrchestrator(agentContext(t.id, principalId, entitlements, orchestratorEnablements)) : null;
      const chasers = chaserEnablements.length > 0
        ? await runAutomaticChasers(agentContext(t.id, principalId, entitlements, chaserEnablements), { today, calendar: engineWorkingDayCalendar(ctx) }) : null;
      const approvalRun = chasers?.approvals, reviewRun = chasers?.reviews, followupRun=chasers?.followups;
      const chaseSent = (approvalRun?.status === 'succeeded' ? approvalRun.value.sent : 0)
        + (reviewRun?.status === 'succeeded' ? reviewRun.value.sent : 0)
        + (followupRun?.status === 'succeeded' ? followupRun.value.sent : 0);
      if (chasers) chaserTenants++;
      totalChases += chaseSent;
      for (const run of [approvalRun, reviewRun, followupRun]) if (run?.status === 'failed') console.error(`  Automatic chaser failed: ${run.error.name}: ${run.error.message}`);
      for (const run of [approvalRun, reviewRun, followupRun]) {
        if (run?.status !== 'succeeded') continue;
        const capped = Object.entries(run.value.byAction).filter(([, c]) => c?.cappedOut).map(([id]) => id);
        if (capped.length) console.error(`  ⚠ ${capped.join(', ')} reached the per-run cap; more remain.`);
        if (run.value.stopped) console.error(`  ⚠ ${'specialist' in run.value?run.value.specialist:'followups'} stopped: its switch changed during the run.`);
      }
      const nudge = orchestration?.nudge.status === 'succeeded' ? orchestration.nudge.value
        : { disabled: true, sent: 0, settled: 0, cooled: 0, orphaned: 0, cappedOut: false, awaitingReview: 0, changed: 0 };
      const triage = orchestration?.triage.status === 'succeeded' ? orchestration.triage.value
        : { disabled: true, queried: 0, candidates: 0, cleared: 0, rejected: 0, notConfigured: false, modelBlockReason: null, asked: 0, cappedOut: false };
      if (!nudge.disabled) nudgeTenants++;
      if (!triage.disabled) triageTenants++;
      totalQueries += triage.queried;
      triageCandidates += triage.candidates;
      triageCalls += triage.asked;
      triageCleared += triage.cleared;
      triageRejected += triage.rejected;
      triagePrincipalNotAdmittedTenants += Number(triage.modelBlockReason === 'principal_not_admitted');
      triageNoProviderTenants += Number(triage.modelBlockReason === 'no_provider');
      triageCappedTenants += Number(triage.cappedOut);
      if (orchestration?.failed) console.error('  Orchestrator requires attention: a step failed.');
      // WP11: promotion maintenance as the same named principal. A failure here is reported and counted,
      // never silently skipped, and does not stop this tenant's notification dispatch below.
      let releases = { retired: 0, outcomeRegressed: 0 };
      let releasesFailed = false;
      try {
        releases = await maintainModuleAgentReleasesAsScheduledAgent(agentContext(t.id, principalId, entitlements));
      } catch (e) {
        releasesFailed = true;
        agentPromotionMaintenanceFailedTenants++;
        console.error(`  Assistant promotion maintenance failed: ${(e as Error).message}`);
      }
      agentPromotionsRetired += releases.retired;
      agentPromotionsOutcomeRegressed += releases.outcomeRegressed;

      // AI v2 W8: the loops, as the same named principal. A switched-off loop does not run; a sponsor who lost their
      // authority or a failed owner read is recorded by the loop and counted here, never silently skipped.
      const digestGeneration = isModuleEnabled(ctx, 'notifications')
        ? await owner.withTenant(ctx, async tx => (await tx.execute<{ generation: number | null }>(
          sql`select app.ai_centre_assert_running() as generation`))[0]?.generation ?? null)
        : null;
      const loops = await runLoopsForTenant({ tenantId: t.id, principalId, entitlements, today });
      if (digestGeneration !== null) {
        try {
          await queueEmployeeLoopDigests(ctx, owner, { principalId, today, generation: digestGeneration, runs: loops });
        } catch {
          failures++;
          console.error('  Employee loop digest could not be queued.');
        }
      }
      for (const loop of loops) {
        if (loop.status === 'ran') {
          loopRuns++;
          loopCardsOpened += loop.totals.opened;
          loopCardsReopened += loop.totals.reopened;
          loopCasesClosed += loop.totals.closed;
          if (loop.totals.capped) console.error(`  ⚠ ${loop.workerId} reached its per-company card cap; more remain for the next run.`);
        } else if (loop.status === 'sponsor_lost') {
          loopRunsStopped++;
          console.error(`  ⚠ ${loop.workerId} stopped: its sponsor no longer holds administrator access. Switch it off and on again in AI Centre.`);
        } else if (loop.status === 'failed') {
          loopRunsFailed++;
          console.error(`  ${loop.workerId} failed: an owner read did not complete; no card was changed.`);
        }
      }
      // AI v2 P2-2b: the payroll Audit loop, as the same principal, behind its own switch. Captures and findings only.
      const audit = await runPayrollAuditLoop({ tenantId: t.id, principalId, entitlements, today }).catch(() => null);
      if (audit?.status === 'ran') {
        loopRuns++;
        loopCardsOpened += audit.findingsOpened;
        if (audit.failed) { loopRunsFailed++; console.error(`  loop_payroll_audit could not complete ${audit.failed} compan${audit.failed === 1 ? 'y' : 'ies'}; nothing was written for them.`); }
      } else if (audit?.status === 'sponsor_lost') {
        loopRunsStopped++;
        console.error('  ⚠ loop_payroll_audit stopped: its sponsor no longer holds administrator access. Switch it off and on again in AI Centre.');
      } else if (audit === null) {
        loopRunsFailed++;
        console.error('  loop_payroll_audit failed before it reached a company.');
      }

      // Payroll history learning (P1, migration 2012): the backstop for the payroll tick, every company learning is on for,
      // under each company's sponsor; and the leaver retention purge. Deterministic statistics only, no model.
      const learning = await runPayrollLearning({ tenantId: t.id, principalId, entitlements, trigger: 'sweep' }).catch(() => null);
      if (learning === null) { loopRunsFailed++; console.error('  payroll history learning failed before it reached a company.'); }
      else if (learning.stopped) console.log('  payroll history learning: the stop switch is on, so nothing was learned (the leaver retention purge still ran).');
      else for (const c of learning.companies) {
        if (c.status === 'sponsor_lost') { loopRunsStopped++; console.error('  ⚠ payroll history learning stopped for a company: its sponsor no longer administers its payroll; an administrator of its payroll must switch learning on again.'); }
        else if (c.status === 'failed') { loopRunsFailed++; console.error('  payroll history learning could not complete a company; nothing was written for it.'); }
      }

      // Project the new started/reminder/escalation/nudge events into notifications now — gated on the
      // tenant's `notifications` entitlement, which the snapshot above makes this context answer truthfully.
      const notificationsOn = isModuleEnabled(ctx, 'notifications') || (entitlements.scopedModules.notifications ?? []).some(companyId => isModuleEnabled(ctx, 'notifications', companyId));
      const projectionBlocked = notificationsOn && !downgradeReady;
      const projection = projectionBlocked ? { created: 0, cappedOut: false }
        : await drainNotificationProjection(limit => dispatchNotificationsFromSweep(ctx,owner,{limit}));
      if (projectionBlocked) {
        notificationProjectionBlockedTenants++;
        console.error('  Notifications NOT projected: the sweep login cannot switch to ai_hr_app.');
      }
      notificationsCreated += projection.created;
      if (projection.cappedOut) {
        notificationCappedTenants++;
        console.error('  Notification queue reached its batch limit; more work may remain.');
      }
      if (orchestration?.failed || chasers?.failed || projection.cappedOut || projectionBlocked || releasesFailed || loops.some(loop => loop.status === 'failed') || audit === null || (audit?.status === 'ran' && audit.failed > 0)
        || learning === null || learning.companies.some(c => c.status === 'failed') || attendanceEscalation.failed > 0 || attendanceEscalation.cappedOut || autoOvertimeFailed || leaveDates.failed > 0 || lastDays.failed > 0 || (csfSettle?.failed.length ?? 0) > 0) failures++;
      totalOpened += opened;
      totalReminders += reminders;
      totalEscalated += escalated;
      totalAttendanceEscalated += attendanceEscalation.escalated;
      totalMovements += movementsApplied;
      totalNudges += nudge.sent;
      totalNudgesSettled += nudge.settled;
      totalAwaitingReview += nudge.awaitingReview;
      totalChangedBeforeSend += nudge.changed;
      console.log(
        `  ✓ ${t.name} (${t.id}): ${opened} review(s) opened, ${reminders} reminder(s), ${escalated} escalation(s), ${attendanceEscalation.escalated} attendance escalation(s), ${movementsApplied} movement(s) applied` +
          (chasers ? `, ${chaseSent} automatic chase(s) using fixed templates` : ', chasers off') +
          `, ${loops.filter(loop => loop.status === 'ran').length} loop(s) run` +
          (movementsFailed > 0 ? ` — ${movementsFailed} movement(s) COULD NOT be applied` : '') +
          // Every nudge counter is printed, not just the flattering one: `orphaned` means a real gap with
          // nobody to tell, and `cappedOut` means work was left undone. A sweep that reports only what it
          // did reads as complete when it was truncated (AGENTS: no silent caps).
          (releases.retired > 0
            ? `, ${releases.retired} Assistant promotion(s) retired` +
              (releases.outcomeRegressed > 0 ? ` (${releases.outcomeRegressed} on measured outcome regression)` : '')
            : '') +
          (nudge.disabled
            ? ', nudges off'
            : `, ${nudge.sent} nudge(s) using fixed templates [principal_not_admitted]` +
              (nudge.cooled > 0 ? `, ${nudge.cooled} in cooldown` : '') +
              (nudge.settled > 0 ? `, ${nudge.settled} outcome(s) judged` : '') +
              (nudge.orphaned > 0 ? ` — ⚠ ${nudge.orphaned} gap(s) with NO ONE to notify` : '') +
              (nudge.awaitingReview > 0 ? `, ${nudge.awaitingReview} awaiting correction review (not chased)` : '') +
              (nudge.changed > 0 ? `, ${nudge.changed} changed before sending` : '') +
              (nudge.cappedOut ? ' — ⚠ CAPPED, more remain' : '')) +
          // Same rule as the nudge counters: every one is printed, including the unflattering ones. A
          // discarded proposal is the adjudicator refusing a question we would otherwise have put in
          // front of an employee, and it is the number this feature is measured on.
          (triage.disabled
            ? ', triage off'
            : triage.modelBlockReason
              ? `, triage not run [${triage.modelBlockReason}]; ${triage.asked} model call(s)`
              : `, triage ${triage.candidates} claim(s)` +
              (triage.queried > 0 ? ` — ${triage.queried} question(s) raised` : ' — none to ask about') +
              (triage.cleared > 0 ? `, ${triage.cleared} read and clear` : '') +
              (triage.rejected > 0 ? `, ⚠ ${triage.rejected} discarded` : '') +
              (triage.modelBlockReason ? ` [${triage.modelBlockReason}]` : '') +
              (triage.cappedOut ? ' — ⚠ CAPPED, more remain' : '')),
      );
    } catch (e) {
      failures += 1;
      console.error(`  ✗ ${t.name} (${t.id}): ${(e as Error).message}`);
    }
  }
  // Morning summaries for every tenant in scope, in their own server-runtime child (see the note at the top).
  const morning = await runMorningSummaries();
  if (!morning.ok) { failures++; console.error('review:sweep — morning summaries did not all complete; see the lines above.'); }
  console.log(
    `review:sweep done — ${totalOpened} review(s) opened, ${totalReminders} reminder(s), ${totalEscalated} escalation(s), ${totalChases} automatic chase(s) across ${chaserTenants} opted-in tenant(s), ${totalMovements} movement(s) applied, ${totalNudges} nudge(s) across ${nudgeTenants} opted-in tenant(s), ${totalNudgesSettled} nudge outcome(s) judged, ${totalQueries} claim question(s) across ${triageTenants} opted-in tenant(s), across ${tenants.length} tenant(s), ${failures} failure(s).` +
      (scope.skipped.length > 0 ? ` ${scope.skipped.length} tenant(s) skipped for standing.` : ''),
  );
  // 0280 run log, in its OWN try/catch — see accrue-earned.ts. NOTE for anyone reading the screen: a
  // 'success' here does not prove delivery. In-app rows and conditional email jobs are projections;
  // the separate email sweep records relay acceptance, rejection or uncertainty, never human receipt.
  // `dispatchNotifications` is gated on the per-tenant `notifications` MODULE (not, as this note used to
  // say, on NOTIFICATIONS_ENABLED, which no application code reads) and no-ops for a tenant without it,
  // while the run still records success.
  try {
    await recordJobRun(owner.db, {
      jobKey: 'review.sweep',
      startedAt,
      tenantsProcessed: tenants.length,
      tenantsFailed: failures,
      tenantsSkipped: scope.skipped.length,
      result: {
        opened: totalOpened,
        reviewsEndedEarlier: totalEndedEarlier,
        reminders: totalReminders,
        escalated: totalEscalated,
        attendanceEscalated: totalAttendanceEscalated,
        automaticChases: totalChases,
        chaserTenants,
        movementsApplied: totalMovements,
        nudgesSent: totalNudges,
        nudgeOutcomesJudged: totalNudgesSettled,
        readinessAwaitingReview: totalAwaitingReview,
        readinessChangedBeforeSend: totalChangedBeforeSend,
        nudgeTenants,
        triageTenants,
        triageCandidates,
        triageCalls,
        triageQueries: totalQueries,
        triageCleared,
        triageRejected,
        triagePrincipalNotAdmittedTenants,
        triageNoProviderTenants,
        triageCappedTenants,
        notificationsCreated,
        notificationCappedTenants,
        notificationProjectionBlockedTenants,
        agentPromotionsRetired,
        agentPromotionsOutcomeRegressed,
        agentPromotionMaintenanceFailedTenants,
        loopRuns,
        loopCardsOpened,
        loopCardsReopened,
        loopCasesClosed,
        loopRunsStopped,
        loopRunsFailed,
        digestsPrepared: morning.totals?.prepared ?? 0,
        digestsStopped: morning.totals?.stopped ?? 0,
        digestsFailed: (morning.totals?.failed ?? 0) + (morning.totals?.failedTenants ?? 0) + (morning.totals ? 0 : 1),
        digestsCappedTenants: morning.totals?.cappedTenants ?? 0,
        supportTicketsAutoClosed: totalSupportTicketsAutoClosed,
        csfPlansFrozen: totalCsfPlansFrozen,
        supportTicketUploadsCleared: totalSupportTicketUploadsCleared,
        txnSubmissionsPurged: totalTxnSubmissionsPurged,
        leaveBenefitDatesReached: totalLeaveDatesReached,
        leaveBenefitDatesCorrected: totalLeaveDatesCorrected,
        leaveBenefitDatesFailed: totalLeaveDatesFailed,
        leaveLastDaysLooked: totalLastDays.looked,
        leaveLastDaysCorrected: totalLastDays.corrected,
        leaveLastDaysWaiting: totalLastDays.waiting,
        leaveLastDaysFailed: totalLastDays.failed,
      },
    });
  } catch (e) {
    console.error(`review:sweep — could not write the run log: ${(e as Error).message}`);
  }
  await owner.client.end();
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
