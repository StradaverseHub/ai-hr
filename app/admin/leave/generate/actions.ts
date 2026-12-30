'use server';

import { requireAdmin } from '@/lib/authz';
import {
  leaveGenerationRunAdded,
  leaveGenerationRunResults,
  previewLeaveGeneration,
  readLeaveGenerationRuns,
  type LeaveGenerationAddedPage,
  type LeaveGenerationResult,
  type LeaveGenerationRunRecord,
  type LeaveGenerationRunResults,
} from '@/packs/leave/service';
import { orgCriteriaFromFields } from '@/core/org-criteria';
import { publicErrorMessage } from '@/lib/public-error';

/**
 * 93249794 — Step ③'s live matched count and Step ④'s validation, in ONE call.
 *
 * READ-ONLY. It runs `previewLeaveGeneration`, which runs `openLeaveYear` with `dryRun: true`: no ledger
 * row, no domain event, no processing-log row. The `previewLeaveAdjustmentAction` /
 * `countEmployeesInScopeAction` precedent — a server action that answers rather than writes.
 *
 * ⚠️ THE WRITE ACTION IS NOT HERE. Process posts to `openLeaveYearAction` in app/admin/actions.ts, which
 * `test/leave-generate-page.test.ts` guards as the ONE route from a browser to the grant sweep. Adding a
 * second write action here would leave that guard asserting a fiction while the real path went unwatched.
 *
 * Guarded by `requireAdmin` like the write, because the answer is a per-employee entitlement breakdown and
 * that is emphatically not public. The route is registered in lib/permissions.ts, which is what makes the
 * guard checkable by test/function-access.test.ts.
 *
 * The criteria arrive as a loose `Record` from the browser and are normalised through the SAME
 * `orgCriteriaFromFields` the form post goes through, rather than trusted as-is. A preview computed from a
 * differently-parsed criteria object than the one the run will use is worse than no preview at all — and
 * this preview's whole claim is that it cannot differ from the run.
 */
export async function previewLeaveGenerationAction(p: {
  year: number;
  leaveTypeIds: string[];
  targetMode: 'criteria' | 'individual';
  criteria: Record<string, string[] | string>;
  employmentIds: string[];
  /** 790f6fbc — absent when no leave type in the run uses Monthly Accrual. The service checks it as it checks the run's. */
  untilMonth?: number;
}): Promise<LeaveGenerationResult> {
  const s = await requireAdmin();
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
  return previewLeaveGeneration(s, {
    year: Number(p.year),
    leaveTypeIds: p.leaveTypeIds ?? [],
    targetMode: p.targetMode === 'individual' ? 'individual' : 'criteria',
    criteria,
    employmentIds: p.employmentIds ?? [],
    ...(p.untilMonth == null ? {} : { untilMonth: Number(p.untilMonth) }),
  });
}

/**
 * ae9af453 — VIEW RESULTS of one past run, read when its panel opens: the run's facts and the employees it did not grant, from
 * the stored log. `value` is null for a run that does not exist, or that belongs to another tenant.
 */
export async function readGenerationRunAction(input: {
  runId: string;
}): Promise<{ ok: true; value: LeaveGenerationRunResults | null } | { ok: false; error: string }> {
  const s = await requireAdmin();
  try {
    return { ok: true, value: await leaveGenerationRunResults(s, { runId: String(input?.runId ?? '') }) };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}

/** a90db304 — the employees who got leave in one run, a page at a time, for the list in its results. */
export async function readGenerationRunAddedAction(input: {
  runId: string;
  search: string;
  after: string | null;
}): Promise<{ ok: true; value: LeaveGenerationAddedPage } | { ok: false; error: string }> {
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
}): Promise<{ ok: true; value: LeaveGenerationRunRecord[] } | { ok: false; error: string }> {
  const s = await requireAdmin();
  try {
    return { ok: true, value: await readLeaveGenerationRuns(s, Array.isArray(input?.runIds) ? input.runIds.map(String) : []) };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}
