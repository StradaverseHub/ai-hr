'use server';

import { requireAdmin } from '@/lib/authz';
import {
  leaveGenerationRunAdded,
  leaveGenerationRunEmployees,
  leaveGenerationRunFailed,
  leaveGenerationRunResults,
  leaveGenerationSelectionPage,
  readLeaveGenerationRuns,
  type LeaveGenerationAddedPage,
  type LeaveGenerationFailedPage,
  type LeaveGenerationPeoplePage,
  type LeaveGenerationRequest,
  type LeaveGenerationRunRecord,
  type LeaveGenerationRunResults,
  type LeaveGenerationSelectionPage,
} from '@/packs/leave/service';
import { orgCriteriaFromFields } from '@/core/org-criteria';
import { generationTargetMode, type GenerationPersonStatus, type GenerationTargetMode } from '@/lib/leave-generation-status';
import { publicErrorMessage } from '@/lib/public-error';

type Answer<T> = { ok: true; value: T } | { ok: false; error: string };

/** What the browser holds of a selection, untrusted. */
type Asked = {
  year: number;
  leaveTypeIds: string[];
  targetMode: GenerationTargetMode;
  criteria: Record<string, string[] | string>;
  employmentIds: string[];
};

/** The selection through the SAME `orgCriteriaFromFields` the form post goes through, so the list and the run read it alike. */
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
    leaveTypeIds: (p.leaveTypeIds ?? []).map(String),
    targetMode: generationTargetMode(p.targetMode),
    criteria,
    employmentIds: (p.employmentIds ?? []).map(String),
  };
}

/**
 * 470dbc9d — WHO IS SELECTED: how many employees a run with these choices would be for, and one page of them, or the ones a name or an
 * Employee ID finds. Step 2 lists them and step 3 says their number. Nothing is worked out and nothing is written; the run selects
 * them again when it starts.
 *
 * ⚠️ THE WRITE ACTION IS NOT HERE. Process posts to `openLeaveYearAction` in app/admin/actions.ts, which
 * `test/leave-generate-page.test.ts` guards as the ONE route from a browser to the grant sweep.
 */
export async function selectGenerationEmployeesAction(p: {
  asked: Asked;
  search: string;
  after: string | null;
}): Promise<Answer<LeaveGenerationSelectionPage>> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await leaveGenerationSelectionPage(s, { request: requestOf(p.asked), search: String(p.search ?? ''), after: p.after ? String(p.after) : null }),
    };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}

/** 470dbc9d — WHOM ONE PAST RUN FAILED FOR, a page at a time, with why and what to do. Null for a run that is not there. */
export async function readGenerationRunFailedAction(input: {
  runId: string;
  reason: string | null;
  search: string;
  after: string | null;
}): Promise<Answer<LeaveGenerationFailedPage | null>> {
  const s = await requireAdmin();
  try {
    return {
      ok: true,
      value: await leaveGenerationRunFailed(s, {
        runId: String(input?.runId ?? ''),
        reason: input?.reason ? String(input.reason) : null,
        search: String(input?.search ?? ''),
        after: input?.after ? String(input.after) : null,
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
