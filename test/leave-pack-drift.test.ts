/**
 * Leave pack drift guard (ADR-0080 D9/D11 criterion 4, retrofit ladder rung 6 — second-largest module).
 *
 * Rule: files outside the leave pack surface never import the pack's implementation modules
 * (`core/leave`, `core/leave-*`, `core/toil`, `core/benefit-scheme`) directly — they import the
 * facade, `packs/leave/service`. The always-allowed importers are the pack surface itself: the
 * `packs/leave/` wiring + facade, the ten implementation files (they import each other), and the
 * pack's own routes (the My Absence self-service home + the leave/TOIL admin config screens +
 * the /me own-attachment back-compat route). test/ is never scanned — leave tests exercise the
 * implementation directly by design.
 *
 * `core/holidays.ts` is NOT a boundary here: the editable holiday system is shared spine (consumed by
 * attendance + leave + payroll, ADR-0080 open decision 3), so importing it is not a leave-boundary
 * crossing. See packs/leave/index.ts.
 *
 * Ratchet semantics on the seeded allowlist (test/pack-drift-allowlist.json "leave", audited
 * 2026-07-24): the list may only SHRINK. Every entry is kernel-contract debt (D9) — a legitimate
 * cross-module consumer (the two strict cross-pack edges: the attendance pack's approved-leave/TOIL
 * reads and the country pack's LeaveEligibility type; the payroll encashment advisory; dashboards /
 * analytics / approvals / ESS / offboarding readers; client widgets that cannot use the server
 * facade; overnight sweeps + seed) that gets a narrow kernel contract, a client-safe pack entry, or a
 * spine-vocabulary move at a later rung; the who/why table lives in packs/leave/index.ts. A new
 * importer outside the list fails; an entry whose file stopped importing fails until it is removed.
 *
 * The pack has TEN boundary modules, not one directory (physical file moves are optional per D11), so
 * the rung-1 helper runs once per module and the results are unioned against the single shared
 * allowlist (same shape as test/attendance-pack-drift.test.ts).
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runImportRatchet } from './helpers/import-ratchet';
import allowlists from './pack-drift-allowlist.json';

const ADR = 'docs/adr/0080-country-packs-as-installable-modules.md';
const root = fileURLToPath(new URL('..', import.meta.url));

/** The pack's implementation modules (extensionless, as import specifiers resolve them). */
const BOUNDARIES = [
  'core/leave',
  'core/leave-approval-policy',
  // r90 (241817ef) — the approval-rule conversion. Added to BOTH lists deliberately, and the pairing is
  // the point: as a BOUNDARY it becomes guarded like its siblings, so a future file importing it directly
  // is caught; in ALWAYS_ALLOWED it may import them back, because leave implementation files import each
  // other freely. Adding it to ALWAYS_ALLOWED alone would have silenced the failure while leaving the new
  // module itself unguarded — an unguarded leave-pack module is precisely the drift ADR-0080 D9 exists to
  // stop. This is NOT an entry in pack-drift-allowlist.json, which is audited debt and only ever shrinks.
  'core/leave-approval-consolidation',
  'core/leave-approval-template',
  // d2736b4c part 2 — leave type tab 5 priority rules. In BOTH lists for the reason every note above gives: as a
  // BOUNDARY it is guarded like its siblings; in ALWAYS_ALLOWED it may import the pack back. No allowlist entry: its
  // outside consumers (app/admin/leave-config/) are already always-allowed.
  'core/leave-approval-rules',
  'core/leave-compute',
  'core/leave-encashment',
  'core/leave-escalation',
  'core/leave-formula',
  'core/leave-import',
  // 3f15ffdb (r362) — LEAVE HISTORY DATA IMPORT: the RECORD half of a migration, beside the BALANCE half
  // above. In BOTH lists for the reason every note here gives: as a BOUNDARY it is guarded like its
  // siblings, so a future file importing it directly is caught; in ALWAYS_ALLOWED it may import them back,
  // because leave implementation files import each other freely. It is NOT an entry in
  // pack-drift-allowlist.json — that list is audited debt and only ever shrinks, and this module's only
  // outside consumer (app/admin/leave-config/) is already always-allowed below.
  'core/leave-history-import',
  // db55d08a (r369) — LEAVE B/F DATA IMPORT: the OPENING-FIGURE third of a migration, beside the BALANCE
  // and RECORD halves above. In BOTH lists for the reason every note here gives: as a BOUNDARY it is
  // guarded like its siblings, so a future file importing it directly is caught; in ALWAYS_ALLOWED it may
  // import them back, because leave implementation files import each other freely. ALWAYS_ALLOWED alone
  // would silence the failure and leave the new module unguarded, which is the drift D9 exists to stop.
  // It is NOT an entry in pack-drift-allowlist.json — that list is audited debt and only ever shrinks,
  // and this module's only outside consumer (app/admin/leave-config/) is already always-allowed below.
  'core/leave-bf-import',
  // 56910869 — the Override Leave Application rule vocabulary. In BOTH lists for the reason the 241817ef
  // note above gives: as a BOUNDARY it is guarded like its siblings, so a future file importing it directly
  // is caught; in ALWAYS_ALLOWED it may import them back. Its outside importers (core/admin, core/read,
  // app/admin/actions, components/leave-type-panel) are ALREADY audited debt on the leave allowlist for
  // importing core/leave itself, so this adds no entry — the list only shrinks.
  'core/leave-override',
  // 491c499f — the bulk Leave Adjustments writer. In BOTH lists for the reason the r90 note above gives:
  // as a BOUNDARY it is guarded like its siblings, so a future file importing it directly is caught; in
  // ALWAYS_ALLOWED it may import them back, because leave implementation files import each other freely.
  // ALWAYS_ALLOWED alone would have silenced the failure and left this module unguarded, which is the
  // drift D9 exists to stop. It is re-exported from packs/leave/service like every other pack module.
  'core/leave-adjustment',
  // 864b2f2d — the reads beside it (the list, one adjustment's details, the review). BOTH lists, no allowlist entry, for the
  // same reason; outside callers reach them through packs/leave/service.
  'core/leave-adjustment-reads',
  // 7ee0135e revision 3 — the leave benefit date's service (Profile > Leave). BOTH lists, no allowlist entry, for the same
  // reason; the page and its actions reach it through packs/leave/service.
  'core/leave-benefit-date',
  'core/toil',
  // 296fc027 — the replacement-leave eligibility resolver. In BOTH lists for the reason the notes above
  // give: as a BOUNDARY it is guarded like its siblings, so a future file importing it directly is caught;
  // in ALWAYS_ALLOWED it may import them back. Its outside importer (app/admin/actions) is ALREADY audited
  // debt on the leave allowlist for importing core/leave itself, so this adds no entry — the list only
  // shrinks.
  'core/replacement-eligibility',
  // b3a88b4c — Replacement Leave follows Replacement Credit: the one resolver, the audience read and the refusals. BOTH
  // lists, no allowlist entry, for the reason the notes above give; outside callers reach it through packs/leave/service.
  'core/replacement-leave-link',
  // cc6006e7 (23 December 2026) — the shared employee selection engine (moved out of core/entitlement-selection, below),
  // Replacement Credit Configuration's service and the credit details read. BOTH lists, no allowlist entry, for the reason
  // the notes above give; outside callers reach them through packs/leave/service.
  'core/employee-selection',
  'core/replacement-credit-settings',
  'core/replacement-credit-details',
  // 939767d3 — HR's Replacement Credit screen: whose credits it may show, and its Audit History. In BOTH lists, same reasoning.
  'core/replacement-credit-scope',
  'core/leave-credit-movements',
  // 08baa4ba — the credits whose days HR enters. In BOTH lists, same reasoning; outside callers reach it through packs/leave/service.
  'core/leave-credit-declared',
  // 296fc027 Step 2 — the employee replacement-leave request path. In BOTH lists, same reasoning.
  'core/replacement-request',
  // r343 cbfa8b0b — the single-table Leave Credit request (Day Type as an input, adjudicated against the
  // roster). In BOTH lists for the reason every note above gives: as a BOUNDARY it is guarded like its
  // siblings, so a future file importing it directly is caught; in ALWAYS_ALLOWED it may import them back,
  // because leave implementation files import each other freely. No pack-drift-allowlist entry is added —
  // its only outside consumer is app/leave/, which is already always-allowed below.
  'core/leave-credit-request',
  // r389 bc3e203d — the employee's own Leave Credit History read. In BOTH lists for the reason every note
  // above gives: as a BOUNDARY it is guarded like its siblings, so a future file importing it directly is
  // caught; in ALWAYS_ALLOWED it may import them back. No pack-drift-allowlist entry — its outside callers
  // (app/leave/credit/page.tsx and its export route) reach it through packs/leave/service.
  'core/leave-credit-history',
  'core/leave-inquiry',
  // 73772a36 — the Leave Management workspace's reads (header, entitlement overview, details). BOTH lists, same
  // reasoning as its sibling above; outside callers reach it through packs/leave/service.
  'core/leave-management',
  // 9fc1a7ab — the checks of a leave type's rules (the step bar and the activation guard in archiveLeaveType). BOTH
  // lists, same reasoning as its siblings; it reads the rounding validator of core/leave-compute.
  'core/leave-policy-review',
  // ea12f4c1 — the rules of a No Balance leave type (who may be one, who still has a balance). BOTH lists, no allowlist
  // entry, same reasoning as its siblings; its outside importers are core/admin and app/admin/, which import the pack already.
  'core/leave-no-balance',
  'core/leave-split-review',
  'core/benefit-scheme',
  // 6e9a126e — the entitlement redesign's new layer + its archive reader. In BOTH lists, same reasoning as
  // the notes above: as BOUNDARIES they are guarded like their siblings, and in ALWAYS_ALLOWED they may
  // import the pack back, because leave implementation files import each other freely. No allowlist entry
  // is added — the only outside importer is app/admin/leave/, which is already always-allowed.
  'core/entitlement-template',
  'core/entitlement-archive',
  // c8052ae3 — the record of the leave_ledger rows the Medical / Hospitalization reset removes. In BOTH
  // lists for the reason every note above gives. No allowlist entry: its only outside reader is
  // app/admin/leave/, already always-allowed, and the correction script imports db/schema directly rather
  // than this module precisely so an operator one-off never becomes a leave-pack consumer.
  'core/leave-ledger-archive',
  // 3ac01b97 — one Save per leave type tab: runs the changed cards' existing leave services (entitlement-template,
  // leave-approval-rules, core/admin's leave type writers) in one transaction. In BOTH lists for the reason every note
  // above gives. No allowlist entry: its only outside importer, app/admin/actions.ts, is already audited debt there.
  'core/leave-type-tab-save',
  // 16282297 — entitlement tables own their selection (the selection write, the overlap check, the panel's reads). In
  // BOTH lists for the reason every note above gives. No allowlist entry: its outside importers are app/admin/leave/
  // (always allowed) and core/leave-type-tab-save (pack implementation); everything else reaches it through
  // packs/leave/service.
  'core/entitlement-selection',
  // 4a310717 — what saving a selection would do, read by the selection above for its panel. In BOTH lists for the reason
  // every note above gives. No allowlist entry: only core/entitlement-selection imports it.
  'core/entitlement-selection-check',
  // ef42c78b — who is covered by which entitlement table (the Entitlement Table step's counts, list and one employee). In
  // BOTH lists for the reason every note above gives. No allowlist entry: the screens reach it through packs/leave/service.
  'core/entitlement-coverage',
  // 1472380d (31 December 2026): employees in more than one entitlement table (the read and Follow This Table), and the one owner of
  // whom a version of a table's selection names or leaves out. New leave implementation files, guarded and allowed for the reason
  // every note above gives. No allowlist entry: outside the leave files, everybody goes through packs/leave/service.
  'core/entitlement-overlap',
  'core/entitlement-rule-people',
  // The same item: a table created with its employees. Its only outside caller is its server action, through packs/leave/service.
  'core/entitlement-table-create',
  // 470dbc9d (31 December 2026): everybody the entitlement tables of some leave types hold, for a Generate Entitlement run over them.
  // In BOTH lists for the reason every note above gives. No allowlist entry: only core/leave-generation imports it.
  'core/entitlement-table-people',
  // 60c7dca0 — Request on Behalf / Approve on Behalf (permission, picker, approver queue, acting label). In BOTH lists
  // for the reason every note above gives. No allowlist entry: its outside callers (app/leave/on-behalf/) are
  // always-allowed and reach it through packs/leave/service.
  'core/leave-on-behalf',
  // 8c6b510b — what Approve on Behalf shows for the chosen approver (read only). In BOTH lists for the reason every note above
  // gives. No allowlist entry: its one outside caller, app/leave/on-behalf/approve, reaches it through packs/leave/service.
  'core/leave-on-behalf-approvals',
  // 40efe4ea — HR > Application History (the applications of HR's companies and who each one waits for, read only). In BOTH
  // lists for the reason every note above gives. No allowlist entry: its outside callers (app/leave/application-status and
  // app/api/leave/application-status) reach it through packs/leave/service.
  'core/leave-application-status',
  // 46df174c — what HR decides on Leave > HR > Application History. In BOTH lists for the reason every note above gives. No
  // allowlist entry: its one outside caller, app/leave/application-status, reaches it through packs/leave/service.
  'core/leave-application-decisions',
  // ff39792c — Leave > Leave Calendar (approved leave by day and who sees whom, read only). In BOTH lists for the reason every
  // note above gives. No allowlist entry: its one outside caller, app/leave/calendar, reaches it through packs/leave/service.
  'core/leave-calendar',
  // f03e1456 — Leave Settings > Leave Reasons (the list and the application's reason decision, which core/leave.ts
  // calls). In BOTH lists for the reason every note above gives. No allowlist entry: outside callers reach it through
  // packs/leave/service.
  'core/leave-reason',
  // 10420 — a request that waits for an approver outside the reporting line (its reads and the decision turn core/leave.ts
  // runs inside). In BOTH lists for the reason every note above gives. No allowlist entry: outside callers reach it through
  // packs/leave/service.
  'core/leave-outside-approver',
  // bf9cab9e — the people above an employee for a Direct Superior level (one read of app.leave_superiors, 10830). In BOTH
  // lists for the reason every note above gives. No new allowlist entry: its one outside reader, core/notifications.ts, was
  // on the list already.
  'core/leave-superiors',
  // c507f512 — Edit & Resubmit: whether an own application may be resubmitted, the form's read and the submission, which
  // calls core/leave.ts requestLeave. In BOTH lists for the reason every note above gives. No allowlist entry: outside
  // callers reach it through packs/leave/service.
  'core/leave-resubmission',
  // a57a182b — approved Sick Leave takes its dates out of approved Annual Leave: which applications meet, and what a stored one says
  // about it. In BOTH lists for the reason every note above gives. No allowlist entry: outside callers go through packs/leave/service.
  'core/leave-annual-replacement',
  // a32e894e Stage 2 — carry forward per entitlement table: the pure switch (leave-table-carry) and its service
  // (table-carry: comparison, confirmation). BOTH lists, no allowlist entry, for the reason the notes above give.
  'core/leave-table-carry',
  'core/table-carry',
  // a32e894e Stage 3 — the unpaid-leave pay item write (on Leave Policy since d5444f97). Same discipline.
  'core/leave-unpaid-pay-item',
  // a32e894e revision 4 — whether a leave type can be deleted (the Delete dialog and core/admin's deleteLeaveType). BOTH
  // lists, no allowlist entry, for the reason the notes above give.
  'core/leave-type-delete',
  // c3d7050f: how one Emergency Leave application is shared between Sick Leave, Annual Leave and unpaid days (pure, called
  // by core/leave.ts). BOTH lists, no allowlist entry, for the reason the notes above give.
  'core/leave-emergency-split',
  // ba72bef2: the approval workflow a leave type chooses for itself, whom a workflow covers, and the confirmation's comparison of
  // who approves before and after. BOTH lists, no allowlist entry: its importers outside the pack (core/admin, app/admin/actions) are already on it.
  'core/leave-type-workflow',
  'core/leave-type-workflow-change',
  'core/leave-workflow-coverage',
  // df384f3d: the leave reasons ticked for a leave type (migration 10930): what a save may store and what Leave Reasons may
  // switch off. BOTH lists, no allowlist entry: its importers outside the pack (core/admin, core/read) are already on it.
  'core/leave-type-reasons',
  // 86f2a191: the approval workflows as one ordered list: the resolver, the service of its pages, the values "Who it applies to" may
  // hold, the conversion, and the fields both writers of a workflow share. BOTH lists, no allowlist entry: their importers outside
  // the pack are its own routes and the operator form of the conversion.
  'core/leave-workflow-order',
  'core/leave-workflow-list',
  'core/leave-workflow-values',
  'core/leave-workflow-conversion',
  'core/leave-approval-template-fields',
  // dea9ee30: a leave type's Automatic Entitlement Scheduler: what a save may store, when the system turns it off, and what the
  // section shows. BOTH lists, no allowlist entry: its one importer outside the pack, core/admin, is already on it. The run
  // (core/leave-entitlement-scheduler) is a driver like core/leave-cohort-run, and reaches the pack through packs/leave/service.
  'core/leave-type-schedule',
  // 10581fd1: the stored settings of a leave type as short texts, for the page that is drawn with them and the one Save that
  // compares them (core/leave-type-tab-save). BOTH lists, no allowlist entry: its one importer outside the pack, core/read, is
  // already on it.
  'core/leave-type-drawn',
  // 10581fd1: the one read of the settings three steps of a leave type are drawn from. BOTH lists, no allowlist entry: its one
  // importer outside the pack, app/admin/leave-config, is always allowed.
  'core/leave-type-screen',
  // dea9ee30: whether Daily Accrual days may wait for the month end, and when they are added. BOTH lists, no allowlist entry: its one
  // importer outside the pack, core/read, is already on it.
  'core/leave-daily-schedule',
  // 80f9d462: who gets only a part of the year's leave, New Joiners and Resignees: the save of the two ticks, and what the section
  // shows. BOTH lists, no allowlist entry: its importers outside the pack (core/read, app/admin/actions) are already on it. The column
  // the engines read is core/leave-proration-rules, a statement part without a rule in it, like core/leave-recorded-days.
  'core/leave-type-proration',
];

/** The pack surface (see packs/leave/index.ts header): wiring/facade, implementation, routes. */
const ALWAYS_ALLOWED = [
  'packs/leave/', // the pack itself: wiring (index.ts) + service facade
  'core/leave.ts', // implementation files import each other freely
  'core/leave-approval-policy.ts',
  'core/leave-approval-consolidation.ts', // r90 241817ef — see the BOUNDARIES note above
  'core/leave-approval-template.ts',
  'core/leave-approval-rules.ts', // d2736b4c part 2 — see the BOUNDARIES note above
  'core/leave-compute.ts',
  'core/leave-encashment.ts',
  'core/leave-escalation.ts',
  'core/leave-formula.ts',
  'core/leave-import.ts',
  'core/leave-history-import.ts', // 3f15ffdb (r362) — see the BOUNDARIES note above
  'core/leave-bf-import.ts', // db55d08a (r369) — see the BOUNDARIES note above
  'core/leave-override.ts', // 56910869 — see the BOUNDARIES note above
  'core/leave-adjustment.ts', // 491c499f — see the BOUNDARIES note above
  'core/leave-adjustment-reads.ts', // 864b2f2d — see the BOUNDARIES note above
  'core/leave-benefit-date.ts', // 7ee0135e — see the BOUNDARIES note above
  'core/toil.ts',
  'core/replacement-eligibility.ts', // 296fc027 — see the BOUNDARIES note above
  'core/replacement-leave-link.ts', // b3a88b4c — see the BOUNDARIES note above
  'core/employee-selection.ts', // cc6006e7 — see the BOUNDARIES note above
  'core/replacement-credit-settings.ts', // cc6006e7 — see the BOUNDARIES note above
  'core/replacement-credit-details.ts', // cc6006e7 — see the BOUNDARIES note above
  'core/replacement-credit-scope.ts', // 939767d3 — see the BOUNDARIES note above
  'core/leave-credit-movements.ts', // 939767d3 — see the BOUNDARIES note above
  'core/leave-credit-declared.ts', // 08baa4ba — see the BOUNDARIES note above
  'core/replacement-request.ts', // 296fc027 Step 2 — see the BOUNDARIES note above
  'core/leave-credit-request.ts', // r343 cbfa8b0b — see the BOUNDARIES note above
  'core/leave-inquiry.ts',
  'core/leave-management.ts', // 73772a36 — see the BOUNDARIES note above
  'core/leave-policy-review.ts', // 9fc1a7ab — see the BOUNDARIES note above
  'core/leave-no-balance.ts', // ea12f4c1 — see the BOUNDARIES note above
  'core/leave-split-review.ts',
  'core/leave-credit-history.ts', // r389 bc3e203d — see the BOUNDARIES note above
  'core/benefit-scheme.ts',
  'core/entitlement-template.ts', // 6e9a126e — see the BOUNDARIES note above
  'core/entitlement-archive.ts', // 6e9a126e — see the BOUNDARIES note above
  'core/leave-ledger-archive.ts', // c8052ae3 — see the BOUNDARIES note above
  'core/leave-type-tab-save.ts', // 3ac01b97 — see the BOUNDARIES note above
  'core/entitlement-selection.ts', // 16282297 — see the BOUNDARIES note above
  'core/entitlement-selection-check.ts', // 4a310717 — see the BOUNDARIES note above
  'core/entitlement-coverage.ts', // ef42c78b — see the BOUNDARIES note above
  'core/entitlement-overlap.ts', // 1472380d: see the BOUNDARIES note above
  'core/entitlement-rule-people.ts', // 1472380d: see the BOUNDARIES note above
  'core/entitlement-table-create.ts', // 1472380d: see the BOUNDARIES note above
  'core/entitlement-table-people.ts', // 470dbc9d: see the BOUNDARIES note above
  'core/leave-on-behalf.ts', // 60c7dca0 — see the BOUNDARIES note above
  'core/leave-on-behalf-approvals.ts', // 8c6b510b — see the BOUNDARIES note above
  'core/leave-application-status.ts', // 40efe4ea — see the BOUNDARIES note above
  'core/leave-application-decisions.ts', // 46df174c — see the BOUNDARIES note above
  'core/leave-calendar.ts', // ff39792c — see the BOUNDARIES note above
  'core/leave-reason.ts', // f03e1456 — see the BOUNDARIES note above
  'core/leave-outside-approver.ts', // 10420 — see the BOUNDARIES note above
  'core/leave-superiors.ts', // bf9cab9e — see the BOUNDARIES note above
  'core/leave-resubmission.ts', // c507f512 — see the BOUNDARIES note above
  'core/leave-annual-replacement.ts', // a57a182b — see the BOUNDARIES note above
  'core/leave-table-carry.ts', // a32e894e — see the BOUNDARIES note above
  'core/table-carry.ts', // a32e894e — see the BOUNDARIES note above
  'core/leave-unpaid-pay-item.ts', // a32e894e Stage 3 — see the BOUNDARIES note above
  'core/leave-type-delete.ts', // a32e894e revision 4 — see the BOUNDARIES note above
  'core/leave-emergency-split.ts', // c3d7050f: see the BOUNDARIES note above
  'core/leave-type-workflow.ts', // ba72bef2: see the BOUNDARIES note above
  'core/leave-type-workflow-change.ts', // ba72bef2: see the BOUNDARIES note above
  'core/leave-workflow-coverage.ts', // ba72bef2: see the BOUNDARIES note above
  'core/leave-type-reasons.ts', // df384f3d: see the BOUNDARIES note above
  'core/leave-workflow-order.ts', // 86f2a191: see the BOUNDARIES note above
  'core/leave-workflow-list.ts', // 86f2a191: see the BOUNDARIES note above
  'core/leave-workflow-values.ts', // 86f2a191: see the BOUNDARIES note above
  'core/leave-workflow-conversion.ts', // 86f2a191: see the BOUNDARIES note above
  'core/leave-approval-template-fields.ts', // 86f2a191: see the BOUNDARIES note above
  // 86f2a191: the operator form of the conversion (per account, dry run unless told to apply), as the plan asks. Part of the feature.
  'scripts/convert-leave-workflow-order.ts',
  'core/leave-type-schedule.ts', // dea9ee30: see the BOUNDARIES note above
  'core/leave-type-drawn.ts', // 10581fd1: see the BOUNDARIES note above
  'core/leave-type-screen.ts', // 10581fd1: see the BOUNDARIES note above
  'core/leave-daily-schedule.ts', // dea9ee30: see the BOUNDARIES note above
  'core/leave-type-proration.ts', // 80f9d462: see the BOUNDARIES note above
  // a90db304: which reason code an error of a generation run becomes. Part of core/leave-generation, which it is read by, and it
  // names the engines' own refusals. Not a BOUNDARY: the drivers (core/leave-cohort-worker) read it too.
  'core/leave-generation-failure.ts',
  // fed8129b: core/leave-generation's own parts, which read what it stored: why each line of a run is what it is, and its employees a
  // page at a time. Implementation, like the file they were written beside.
  'core/leave-generation-log.ts',
  'core/leave-generation-list.ts',
  // 470dbc9d: whom a run failed for, and the choices to generate again with. The same.
  'core/leave-generation-failed.ts',
  // a32e894e Stage 2 — the operator form of the pack's own read-only carry forward comparison (owner: "a CLI form for
  // operators is OK"). Part of the feature, like the screen that shows the same comparison; it writes nothing.
  'scripts/table-carry-compare.ts',
  'core/leave-generation.ts', // 93249794 — a leave SERVICE (it drives openLeaveYear), so it is pack
  // implementation, not a consumer. Declared here rather than allowlisted, following entitlement-template's
  // precedent: the allowlist is audited debt that may only shrink.
  'app/leave/', // the My Absence self-service home (balances/apply/history/export)
  'app/admin/leave/', // leave config: type master, entitlements, rules, approval, payroll, import, audit
  // a6fe37fc Round 2 — THE SAME SCREENS AT THEIR NEW ADDRESS, not new debt. IA §2.0 moves all ten
  // leave-config screens under /admin/leave-config, so this prefix is the sibling of the line above
  // and Rounds 3-5 land here too. Declared in ALWAYS_ALLOWED — the structural statement of which
  // directories are legitimate leave-pack consumers — and deliberately NOT in
  // test/pack-drift-allowlist.json, which is audited debt that may only shrink (AGENTS 15).
  // The old prefix stays until Round 6 deletes the last page under it.
  'app/admin/leave-config/',
  'app/admin/leave-approval/', // approval templates + workflow matrix
  'app/admin/toil/', // TOIL policy admin
  'app/me/leave/', // own-attachment download route (kept for /me?tab=leave back-compat)
];

describe('ADR-0080 D9: leave pack import ratchet (rung 6)', () => {
  const allowlist = allowlists['leave'];
  const perBoundary = BOUNDARIES.map((boundary) =>
    runImportRatchet({
      root,
      scan: ['app', 'components', 'core', 'db', 'i18n', 'lib', 'localization', 'middleware.ts', 'packs', 'scripts'],
      boundary,
      allowedImporters: (rel) => ALWAYS_ALLOWED.some((a) => (a.endsWith('/') ? rel.startsWith(a) : rel === a)),
      allowlist,
    }),
  );
  // Union across the ten boundary modules; violations/stale are derived against the union so an
  // allowlist entry importing ANY boundary module is live, and stale only when it imports none.
  const importers = [...new Set(perBoundary.flatMap((r) => r.importers))].sort();
  const importerSet = new Set(importers);
  const allowed = new Set(allowlist);
  const violations = importers.filter((f) => !allowed.has(f));
  const stale = allowlist.filter((f) => !importerSet.has(f));

  it('no NEW file imports the leave pack implementation directly (the debt may not grow)', () => {
    expect(
      violations,
      `These files import the leave pack's implementation directly but are not in the audited ` +
        `kernel-contract-debt allowlist (test/pack-drift-allowlist.json "leave"). Leave services are ` +
        `consumed through the pack facade: import from packs/leave/service instead — see ${ADR} ` +
        `(D9/D11) and packs/leave/index.ts. The allowlist only ever shrinks; do not add entries.\n` +
        violations.join('\n'),
    ).toEqual([]);
  });

  it('allowlist entries that no longer import the pack are removed (the ratchet only shrinks)', () => {
    expect(
      stale,
      `These test/pack-drift-allowlist.json "leave" entries no longer import any leave ` +
        `implementation module — congratulations, the debt shrank. Lock the win in by REMOVING them ` +
        `(${ADR}, D9):\n` +
        stale.join('\n'),
    ).toEqual([]);
  });
});
