'use server';

import { requireAdmin } from '@/lib/authz';
import {
  leaveGenerationPreviewPage,
  leaveGenerationRunAdded,
  leaveGenerationRunEmployees,
  leaveGenerationRunResults,
  previewLeaveGenerationSummary,
  readLeaveGenerationRuns,
  type LeaveGenerationAddedPage,
  type LeaveGenerationPeoplePage,
  type LeaveGenerationPreview,
  type LeaveGenerationRequest,
  type LeaveGenerationRunRecord,
  type LeaveGenerationRunResults,
} from '@/packs/leave/service';
import { orgCriteriaFromFields } from '@/core/org-criteria';
import type { GenerationPersonStatus } from '@/lib/leave-generation-status';
import { publicErrorMessage } from '@/lib/public-error';

type Answer<T> = { ok: true; value: T } | { ok: false; error: string };

/** What the browser holds of a selection, untrusted. */
type Asked = {
  year: number;
  leaveTypeIds: string[];
  targetMode: 'criteria' | 'individual';
  criteria: Record<string, string[] | string>;
  employmentIds: string[];
  /** 790f6fbc — absent when no leave type in the run uses Monthly Accrual. The service checks it as it checks the run's. */
  untilMonth?: number;
};

/** The selection through the SAME `orgCriteriaFromFields` the form post goes through, so a check and the run read it alike. */
function requestOf(p: Asked): LeaveGenerationRequest {
  const raw = p.criteria ?? {};
  const criteria = orgCriteriaFromFields(
    (name) => {
      const v = raw[name];
      return Array.isArray(v) ? v.map(String) : v == null ? [] : [String(v)];
    },
    (name) => {
      const v = raw[name];
      return Array.isArray(v) ? (v[0] ?? null) : v == null ? null : String(v);
    },
  );
  return {
    year: Number(p.year),
    leaveTypeIds: p.leaveTypeIds ?? [],
    targetMode: p.targetMode === 'individual' ? 'individual' : 'criteria',
    criteria,
    employmentIds: p.employmentIds ?? [],
    ...(p.untilMonth == null ? {} : { untilMonth: Number(p.untilMonth) }),
  };
}

/**
 * 93249794, fed8129b — THE CHECK OF STEP 3, and the counts of step 2, in ONE call: how many employees each of the four statuses has,
 * and the first page of them.
 *
 * READ-ONLY. It runs the real calculation with `dryRun: true`: no ledger row, no domain event, no record of a run.
 *
 * ⚠️ THE WRITE ACTION IS NOT HERE. Process posts to `openLeaveYearAction` in app/admin/actions.ts, which
 * `test/leave-generate-page.test.ts` guards as the ONE route from a browser to the grant sweep.
 *
 * Guarded by `requireAdmin` like the write: the answer says who has what entitlement.
 */
export async function previewLeaveGenerationAction(p: Asked): Promise<LeaveGenerationPreview> {
  const s = await requireAdmin();
  return previewLeaveGenerationSummary(s, requestOf(p));
}

/**
 * fed8129b — ANOTHER PAGE OF THAT CHECK: the next twenty-five employees, those of one status, or those a name or an Employee ID
 * finds. `statuses` and `selection` are the check's own, given back; they choose what is listed and grant nothing. `changed`: the
 * check on the screen is out of date.
 */
export async function previewLeaveGenerationPageAction(p: {
  asked: Asked;
  statuses: string;
  selection: string;
  status: GenerationPersonStatus | null;
  /** Who they are only (step 2). */
  names?: boolean;
  search: string;
  after: string | null;
}): Promise<Answer<LeaveGenerationPeoplePage | { changed: true }>> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await leaveGenerationPreviewPage(s, {
        request: requestOf(p.asked),
        statuses: String(p.statuses ?? ''),
        selection: String(p.selection ?? ''),
        status: p.status,
        names: p.names === true,
        search: String(p.search ?? ''),
        after: p.after ? String(p.after) : null,
      }),
    };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}

/** fed8129b — EVERYBODY OF ONE PAST RUN, a page at a time, with why each was given leave or not. Null for a run that did not keep them. */
export async function readGenerationRunEmployeesAction(input: {
  runId: string;
  status: GenerationPersonStatus | null;
  search: string;
  after: string | null;
}): Promise<Answer<LeaveGenerationPeoplePage | null>> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await leaveGenerationRunEmployees(s, {
        runId: String(input?.runId ?? ''),
        status: input?.status ?? null,
        search: String(input?.search ?? ''),
        after: input?.after ? String(input.after) : null,
      }),
    };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}

/**
 * ae9af453 — VIEW RESULTS of one past run, read when its panel opens: the run's facts, and who it did not grant where the run did
 * not keep everybody. `value` is null for a run that does not exist, or that belongs to another tenant.
 */
export async function readGenerationRunAction(input: {
  runId: string;
}): Promise<Answer<LeaveGenerationRunResults | null>> {
  const s = await requireAdmin();
  try {
    return { ok: true, value: await leaveGenerationRunResults(s, { runId: String(input?.runId ?? ''), listed: true }) };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}

/** a90db304 — the employees who got leave in one run, a page at a time, for the list in its results. */
export async function readGenerationRunAddedAction(input: {
  runId: string;
  search: string;
  after: string | null;
}): Promise<Answer<LeaveGenerationAddedPage>> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await leaveGenerationRunAdded(s, {
        runId: String(input?.runId ?? ''),
        search: String(input?.search ?? ''),
        after: input?.after ? String(input.after) : null,
      }),
    };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}

/** a90db304 — the runs of one page of records again, while one of them is still running. */
export async function readGenerationRunsAction(input: {
  runIds: string[];
}): Promise<Answer<LeaveGenerationRunRecord[]>> {
  const s = await requireAdmin();
  try {
    return { ok: true, value: await readLeaveGenerationRuns(s, Array.isArray(input?.runIds) ? input.runIds.map(String) : []) };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}
