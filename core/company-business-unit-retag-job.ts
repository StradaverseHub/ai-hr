/**
 * Board bdaae643 revision 2 — the retired background re-tag of an Organization page Business Unit change
 * ('company_business_unit_retag', installed by migration 8230). The owner reversed that change: a company's Business
 * Unit and parent company are prepared, checked and published again on Group structure and organisation tags
 * (core/company-organisation.ts), whose publication re-tags employees in the same transaction.
 *
 * Migration 8450 refuses to install while any re-tag of this kind is queued, running, owed or stopped, and revokes the
 * application's grant on its SQL entry points, so nothing can queue a new one. The kind stays installed (8230's
 * bulk_job_kind row and any finished jobs are history), and the worker readiness check requires every installed kind to
 * be served (scripts/check-import-worker.ts). This handler serves it: a job of the kind finishes with nothing to do and
 * changes nothing.
 */
import type {BulkJobHandler} from './bulk-job-worker';

export const COMPANY_BUSINESS_UNIT_RETAG_JOB='company_business_unit_retag';

export const companyBusinessUnitRetagJobHandler:BulkJobHandler<Record<string,never>>={
 kind:COMPANY_BUSINESS_UNIT_RETAG_JOB,
 mode:'per-step',
 maxStepsPerChunk:25,
 transientStepLimit:20,
 phaseOf:()=>'employees',
 stepRef:()=>'retired',
 async prepare(){return {steps:[],plan:{retired:true},counters:{total:0}};},
 async applyStepTx(){return {result:{retired:true},counters:{unchanged:1}};},
 async finalize(){return {result:{retired:true,changed:0,unchanged:0}};},
};
