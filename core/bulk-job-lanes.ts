/** Background work lanes (ADR 0181 J1, docs/plans/2026-11-24-database-read-cost-phase-0-1.md). A lane is a named
 * subset of the bulk-job kinds in core/bulk-job-handlers.ts. A worker process started with AIHR_WORKER_LANE serves
 * only its lane, so a payroll run never waits behind an import's units. With AIHR_WORKER_LANE unset a process serves
 * every lane (the behaviour before lanes, and the rollback).
 *
 * This module is the one owner of "which lane runs a kind". It imports nothing, so the web can read it at admission
 * (core/bulk-job.ts) and the release check can read it (scripts/check-import-worker.ts) without loading any handler.
 * Every handler kind is in exactly one lane; test/bulk-job-lanes.test.ts enforces that against BULK_JOB_HANDLERS, so a
 * new kind must be placed here when its handler is added.
 *
 * The singleton ticks (Bank, Individual Transaction, reward plan companies, probation reconciliation), the Contract
 * schedule admission and the Rewards data sync admission run only in a process that serves the default lane (an all-lane process does). They stay
 * exactly once through their existing advisory locks and SKIP LOCKED claims either way. */
export const WORKER_LANES=['payroll','tax','import','export','integration','default'] as const;
export type WorkerLane=(typeof WORKER_LANES)[number];

export const BULK_JOB_LANES:Readonly<Record<WorkerLane,readonly string[]>>=Object.freeze({
 // Payroll processing (its settle runs inside the same kind) and payroll history.
 payroll:Object.freeze(['payroll_process','payroll_history']),
 // Tax reprocessing, draft tax readiness and the tax basis group.
 tax:Object.freeze(['payroll_reprocess','payroll_draft_tax_readiness','payroll_tax_basis_group']),
 // File imports that load employee, register, leave, movement, attendance, fixed transaction and Form TP3 data, with
 // their checks and reverts (they lock the same records as the import they belong to).
 import:Object.freeze(['employee_import','employee_import_revert','register_import','leave_ledger','movement_import','movement_check',
  'movement_import_revert','clocking_import','fixed_transaction_import','tp3_import']),
 export:Object.freeze(['payroll_transaction_export','personnel_details_export','attendance_breakdown_export']),
 // 4972accf — API Builder (10660): sending employee data to a customer's own receiver. Its own lane, so a slow receiver
 // never delays an export or payroll (a dedicated child is optional: the all-lane worker serves it otherwise).
 integration:Object.freeze(['api_delivery_run']),
 // Everything else: leave and TOIL sweeps, rosters, attendance recompute, lifecycle recovery, rewards, contracts, the
 // smaller imports and the Payroll Process list's outstanding-employee refresh.
 default:Object.freeze(['lifecycle_personnel_completion_preview','lifecycle_personnel_completion_recovery','lifecycle_manager_recovery',
  'reward_plan_reviews','reward_person_history',
  // e19d105a — Reward Desk Data Centre: the cycle refresh from Employee Core, one review per step (upkeep, not payroll).
  'reward_cycle_refresh',
  // 182c7136 — the Rewards nightly employee-data sync (native system kind, admitted by the worker like the Contract schedule).
  'reward_data_sync',
  // 36a2e10b + a40dcebd — a branch rating or YER Branch change reaching open reviews: one review per step.
  'reward_branch_recalc',
  // 5932fc04 — Data Centre › IR / ER cases: the upload's save, one chunk of accepted rows per step.
  'reward_er_case_upload',
  'leave_generation','leave_accrual','leave_recalc','leave_a2c','toil_expiry','toil_year_close',
  'roster_bulk','schedule_group_bulk','attendance_recompute_preview','attendance_recompute','system_label_import','section_import',
  'recruitment_candidate_import','contract_preview','contract_automation','contract_setup','contract_schedule','contract_scheduled_automation',
  'contract_posting_apply',
  // a1a80747 — the Payroll Process list's stored outstanding answer: upkeep, never ahead of payroll processing.
  'payroll_run_outstanding_refresh',
  // 0735d1b7 — Security Center By Batch Send Invitation: one invitation and one email per step.
  'account_invitation_batch',
  // bdaae643 (8230; retired by 8450, board bdaae643 revision 2) — the installed re-tag kind; its handler finishes with nothing to do.
  'company_business_unit_retag',
  // 87757bca — Group structure publication (8630): user-started, employee steps of about 100 ms.
  'company_organisation_publication',
  // AI-native S7 — an agent skill run (9540): one bounded unit per finalize call, a few steps per run.
  'ai_agent_run',
  // 6e7d2d2f — a confirmed Payroll Transaction Submission into Individual Transaction (10180): one row per step.
  'payroll_txn_submission_transfer',
  // 6e7d2d2f — a Transaction Submission file of more than 2,000 rows into its draft (10210): one chunk of rows per step.
  'payroll_txn_submission_import',
  // 6e7d2d2f — what Individual Transaction would answer for each row before a transfer (10490): 100 rows per step.
  'payroll_txn_submission_check',
  // 0c726f32 — the Malaysia public holiday load (10220): about ten holidays per step, then the Holiday Group ticks.
  'holiday_pack_load',
  // 94b2edd0 — the overtime rules switch-over check (10440): read-only, one employee's month per step.
  'overtime_rules_comparison',
  // cd72cebb — Auto Pre-Planned Overtime (10460): one employee per step, about 30 looked at together; idle employees take no lock.
  'auto_preplanned_overtime',
  // cd72cebb — the check before a shift's overtime windows end (10470): one employee per step, read-only, no exclusive lock.
  'shift_ot_window_comparison',
  // 77cc26d7 — closing attendance (11230): the check reads 25 employees per step; the close marks, waits and stores in short steps.
  'attendance_close_check','attendance_close']),
});

export const WORKER_LANE_ENV='AIHR_WORKER_LANE';

/** A worker started for lanes also advertises one marker per lane in its heartbeat kinds (bulk_job_worker.kinds), so
 * admission can tell "this lane's worker is live but older than this kind" from "this lane's worker is down" through
 * the existing app.bulk_job_worker_ready, with no SQL change. A marker never names a bulk_job_kind row. */
export const LANE_MARKER_PREFIX='lane:';
export const laneMarker=(lane:WorkerLane)=>`${LANE_MARKER_PREFIX}${lane}`;

/** Every kind this build knows, in lane order. */
export const BULK_JOB_LANE_KINDS:readonly string[]=Object.freeze(WORKER_LANES.flatMap(lane=>BULK_JOB_LANES[lane]));

const laneByKind=new Map<string,WorkerLane>(WORKER_LANES.flatMap(lane=>BULK_JOB_LANES[lane].map(kind=>[kind,lane] as const)));
export const isLaneKind=(kind:string)=>laneByKind.has(kind);
/** The lane that runs a kind. A kind this build does not list (a test fixture, or a kind from a newer migration)
 * belongs to the default lane, the lane for "everything not listed". */
export function bulkJobLaneOf(kind:string):WorkerLane{return laneByKind.get(kind)??'default';}

/** The lanes a worker process serves: AIHR_WORKER_LANE names one lane; unset (or empty) means all lanes. An unknown
 * value refuses to start with a message naming the setting, before any connection opens. */
export function workerLanesFromEnv(env:Record<string,string|undefined>):readonly WorkerLane[]{
 const raw=env[WORKER_LANE_ENV]?.trim();
 if(!raw)return WORKER_LANES;
 if(!(WORKER_LANES as readonly string[]).includes(raw))throw new Error(`${WORKER_LANE_ENV} must be one of ${WORKER_LANES.join(', ')}, or unset for all lanes.`);
 return [raw as WorkerLane];
}

/** Whether a process serving these lanes runs the singleton ticks (only the default lane does). */
export function lanesRunSingletonTicks(lanes:readonly WorkerLane[]){return lanes.includes('default');}

/** The handlers of the given lanes, in their registration order. Pure: the caller passes BULK_JOB_HANDLERS. */
export function laneHandlers<H extends {kind:string}>(handlers:readonly H[],lanes:readonly WorkerLane[]):H[]{
 const served=new Set(lanes);
 return handlers.filter(handler=>served.has(bulkJobLaneOf(handler.kind)));
}

/** Lane coverage problems for the release check (scripts/check-import-worker.ts): kinds are every bulk_job_kind row, live is each live worker's
 * advertised kinds, declaredLanes is AIHR_WORKER_LANES. */
export function laneCoverageProblems(kinds:readonly string[],live:readonly (readonly string[])[],declaredLanes:readonly string[]):string[]{
 const problems:string[]=[];
 for(const lane of WORKER_LANES){
  const servers=live.filter(advertised=>advertised.includes(laneMarker(lane)));
  if(!servers.length){
   if(declaredLanes.includes(lane))problems.push(`Worker lane "${lane}" is declared in AIHR_WORKER_LANES but no live worker serves it.`);
   continue;
  }
  const expected=kinds.filter(kind=>isLaneKind(kind)&&bulkJobLaneOf(kind)===lane);
  for(const advertised of servers){
   const missing=expected.filter(kind=>!advertised.includes(kind));
   if(missing.length)problems.push(`A live "${lane}" lane worker does not serve ${missing.map(k=>`"${k}"`).join(', ')}: it runs an older release, so these jobs are refused until it is updated.`);
  }
 }
 return problems;
}
