'use server';

import { publicErrorMessage } from '@/lib/public-error';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getSession } from '@/lib/session';
import { scopedAdmin } from '@/lib/scope';
import { batchHeader, createAdditionalRun, createBatch, preProcessAdvisoryForSelection, updateBatchScope, type PreProcessAdvisory } from '@/core/payroll';
import { getActivePayrollCycle } from '@/core/payroll-cycle';
import { payrollProcessEmployeeCount, payrollProcessEmployeeSelection, listEmployeesForPayrollRun, type PayrollRunEmployeeRow } from '@/core/read';
import { PAYROLL_COMPANY_REFUSED_HREF, assertPayrollCompanies, isPayrollCompanyAccessRefused, payrollScreenCompanies } from '@/core/payroll-company-access';
import {
  companiesMissingCycle,
  encodeRunGroupResult,
  saveMultiCompanyPayrollDrafts,
  startMultiCompanyPayroll,
  startResumedPayrollRun,
  type IntendedRunType,
} from '@/core/payroll-run-group';
import { unattachedHoldersOutsideSelection, type UnattachedHolderRow } from '@/core/payroll-view';
import { payrollListReturnTo } from '@/lib/return-to';

/**
 * d75b0c11 — THE RESULT SCREEN'S `?from=`, composed here because a redirect is the only way onto it.
 *
 * `/payroll/process/result` has resolved `?from=` through `payrollProcessBack` since 9066bd6c, and it has
 * never once received a value: both run actions redirect there, and neither carried the wizard's own
 * filter selection. So the terminal screen of the run flow — "Payroll Result" in the reporter's list of
 * Back destinations — always went back to a bare `/payroll`, i.e. the current period.
 *
 * The posted value is UNTRUSTED (it arrives in a FormData that anything can craft), so it is whitelisted
 * BY SHAPE, exactly as every other consumer of this parameter does; a refused value collapses to
 * `/payroll` and is then omitted entirely rather than round-tripped as a redundant default.
 *
 * ENCODED ON THE WAY OUT, and that is the whole trap this item was raised over: the value is itself a
 * query string, so appending it raw would make its own `&m=1` a parameter of the RESULT url instead, and
 * Back would render `/payroll?year=2026` with the month silently gone.
 */
function resultFromSuffix(raw: FormDataEntryValue | null): string {
  const back = payrollListReturnTo(typeof raw === 'string' ? raw : undefined);
  return back === '/payroll' ? '' : `&from=${encodeURIComponent(back)}`;
}

/** Board 3a58ec92 — where a refused request lands: Payroll Process with one plain message that names no company. */
const REFUSED = PAYROLL_COMPANY_REFUSED_HREF;

/**
 * Board 3a58ec92 — every company id a request names must be one this person administers payroll for. The client list
 * is only ever the screen's own (payroll-administered companies), so anything else is an edited request: it is refused
 * as a whole and recorded (core/payroll-company-access.ts). Redirecting callers turn the refusal into REFUSED.
 */
async function requirePayrollCompanies(s: Awaited<ReturnType<typeof getSession>>, companyIds: readonly string[], payPeriod?: string) {
  return assertPayrollCompanies(s, companyIds, { surface: 'payroll_process', ...(payPeriod && /^\d{4}-\d{2}$/.test(payPeriod) ? { payPeriod } : {}) });
}

/** Runs the check; a refusal (already recorded) answers null so the caller can redirect outside any try. */
async function refusedRedirect<T>(check: () => Promise<T>): Promise<T | null> {
  try {
    return await check();
  } catch (e) {
    if (isPayrollCompanyAccessRefused(e)) return null;
    throw e;
  }
}

/** Step 2 population (plan §2) — fetched by the client once company(ies) + period are chosen. Accepts one
 *  or more company ids so the multi-company run's Step-2 list spans every selected company (3653d14b). */
export async function fetchPayrollRunEmployees(
  companyIds: string | string[],
  payPeriod: string,
  payrollCycleId?:string,
): Promise<PayrollRunEmployeeRow[]> {
  const s = await getSession();
  const ids = (Array.isArray(companyIds) ? companyIds : [companyIds]).filter(Boolean);
  if (ids.length === 0 || !/^\d{4}-\d{2}$/.test(payPeriod)) return [];
  await requirePayrollCompanies(s, ids, payPeriod);
  return listEmployeesForPayrollRun(s, ids, payPeriod,payrollCycleId);
}

const EMPTY_ADVISORY: PreProcessAdvisory = {
  missingCompensation: [],
  missingStatutory: [],
  missingBank: [],
};

/**
 * Payroll Process wizard — Validation step (R37 70764928). Runs the SAME pre-processing checks the batch
 * page and the terminal Process action enforce, but BEFORE the batch exists, over the wizard's live
 * selection (companies + period + touched employee scope). The client renders the result green/amber/red
 * and blocks advance to Process when there are blockers (missing/zero salary record — feedback 64fb5e48:
 * the Personnel Basic Salary record is authoritative; a BASIC pay item is never required).
 * Read-only — no state mutation, no event (the durable event is appended when the run is actually created).
 */
export async function validatePayrollSelection(input: {
  payrollCycleId?:string;
  companyIds: string[];
  payPeriod: string;
  employmentIds?: string[];
}): Promise<PreProcessAdvisory> {
  const s = await getSession();
  const companyIds = (input.companyIds ?? []).filter(Boolean);
  if (companyIds.length === 0 || !/^\d{4}-\d{2}$/.test(input.payPeriod)) return EMPTY_ADVISORY;
  await requirePayrollCompanies(s, companyIds, input.payPeriod);
  const employmentIds = (input.employmentIds ?? []).filter(Boolean);
  return preProcessAdvisoryForSelection(s, {
    companyIds,
    payrollCycleId:input.payrollCycleId,
    payPeriod: input.payPeriod,
    employmentIds: employmentIds.length ? employmentIds : undefined,
  });
}

/**
 * Organization Module — Automatic Payroll Cycle Assignment (361e3b15). Wizard Validation-step PRE-FLIGHT:
 * which selected companies have no active cycle of the intended run type, so the operator sees a clear
 * per-company message BEFORE submit instead of the run quietly skipping them. Reuses the exact per-company
 * gate the run applies (companiesMissingCycle). Read-only — no state mutation, no event.
 */
export async function checkPayrollCycleReadiness(input: {
  companyIds: string[];
  intendedRunType: IntendedRunType;
}): Promise<{ companyId: string; companyName: string }[]> {
  const s = await getSession();
  const companyIds = (input.companyIds ?? []).filter(Boolean);
  if (companyIds.length === 0) return [];
  await requirePayrollCompanies(s, companyIds);
  return companiesMissingCycle(s, companyIds, input.intendedRunType);
}

/**
 * Feedback d0d2c9d1 — Validation-step PRE-FLIGHT: which employees the run is about to LEAVE OUT are
 * holding transactions that have not reached a payslip, and how much.
 *
 * This is the first of the two ways RM23,170 went unpaid: `generatePayslips` only attaches on
 * `!subset && runType === 'regular'`, so narrowing a run to some employees silently strands everyone
 * else's transactions for that month. Nothing said so at any point before or after submit.
 *
 * DELIBERATELY A SEPARATE ACTION, NOT A FIELD ON PreProcessAdvisory. generateAction (app/payroll/
 * actions.ts) and app/payroll/[batchId]/page.tsx both SUM the advisory's optional arrays into a
 * `warnings` count that decides whether the ackWarnings=1 confirm dialog is demanded. Adding an array
 * there would silently change that gate for every tenant on every run — for something that is purely
 * informational. It is modelled on checkPayrollCycleReadiness above, which is informational for the
 * same reason: a narrowed run can be exactly what the operator intends.
 *
 * c11e81aa AMENDS THE OLD "[] FOR AN UNSCOPED RUN" NOTE, which read: a full regular run collects every
 * outstanding row for the month, so there is nothing to warn about. That stopped being true when a
 * transaction gained the right to NAME a Pay Cycle — a full regular run now walks past every row marked
 * "Bonus" or "Mid-Month", whoever is selected. So the run type travels with the selection, and the
 * pre-flight reports that money too rather than going silent on it. Read-only — no state, no event.
 */
export async function checkUnattachedForSelection(input: {
  companyIds: string[];
  payPeriod: string;
  employmentIds?: string[];
  /** The run type Step 1's chosen cycle maps to. Absent in resume mode, where it is already fixed. */
  intendedRunType?: IntendedRunType;
}): Promise<UnattachedHolderRow[]> {
  const s = await getSession();
  await requirePayrollCompanies(s, (input.companyIds ?? []).filter(Boolean), input.payPeriod);
  return unattachedHoldersOutsideSelection(s, input);
}

/**
 * Payroll Process wizard (Step 1–2 → terminal action). Creation is the TERMINAL wizard action — no
 * eager batch creation on Step-3 entry, no auto-prefill orchestration (plan §"CUT"). Redirects to the
 * existing draft batch page, now presented as Step 3 of 3, with a compact one-shot holiday-warning
 * code list in the query string (the domain event remains the durable record).
 */
export async function createRunAction(formData: FormData) {
  const s = await getSession();
  const companyId = String(formData.get('companyId'));
  const payPeriod = String(formData.get('payPeriod'));
  const payrollCycleId = String(formData.get('payrollCycleId') || '');
  const paymentDate = String(formData.get('paymentDate') || '');
  const submittedEmploymentIds = formData.getAll('employmentIds').map(String).filter(Boolean);
  if (!(await refusedRedirect(() => requirePayrollCompanies(s, [companyId], payPeriod)))) redirect(REFUSED);

  // ADR-0069: resolve the selected cycle server-side and derive runType/remarks from the ROW — the client
  // only submits the id, and a stale/cross-company/archived id can never reach the kernel (defence in
  // depth; RLS already scopes the read, this rejects with a friendly redirect instead of a raw throw).
  const cycle = payrollCycleId ? await getActivePayrollCycle(s, payrollCycleId, companyId) : null;
  if (!cycle) {
    redirect(`/payroll/process?error=${encodeURIComponent('Select a valid, active payroll cycle for this company.')}`);
  }

  // Same guard as the legacy create form: intersect submitted ids with the chosen company's employees so
  // a stale/cross-company id can never reach createBatch/createAdditionalRun and silently under-set the run.
  const employmentIds = await payrollProcessEmployeeSelection(s, companyId, submittedEmploymentIds);
  // Scope rule (plan): ANY filter use or manual deselect ⇒ submit the resolved explicit snapshot. NO
  // filters and nobody deselected ⇒ submit no scope at all (today's whole-company dynamic default). The
  // client only ever posts employmentIds when the user actually narrowed the set (see step-selection.tsx).
  const scope = employmentIds.length ? { employmentIds } : undefined;

  let batchId = '';
  let holidayWarnings: unknown[] = [];
  try {
    if (cycle.runType === 'regular') {
      // c11e81aa — the run records the cycle it was opened under, not merely its behaviour.
      const r = await createBatch(s, { companyId, payPeriod, scope, paymentDate: paymentDate || undefined, payrollCycleId: cycle.id });
      batchId = r.batchId;
      holidayWarnings = r.holidayWarnings ?? [];
    } else {
      // Non-regular runs (off_cycle / bonus / adjustment) map straight through; the resolved cycle carries
      // any preset label (e.g. 'Advance Salary' / 'Mid-Month') in its remarks, snapshotted onto the batch.
      const r = await createAdditionalRun(s, {
        companyId,
        payPeriod,
        runType: cycle.runType,
        remarks: cycle.remarks ?? undefined,
        scope,
        paymentDate: paymentDate || undefined,
        // c11e81aa — three default cycles are run_type 'off_cycle'; only this id tells them apart, and
        // only this id lets the run collect the transactions the operator named it on.
        payrollCycleId: cycle.id,
      });
      batchId = r.batchId;
    }
  } catch (e) {
    redirect(`/payroll/process?error=${encodeURIComponent(publicErrorMessage(e))}`);
  }
  revalidatePath('/payroll');
  // Compact one-shot codes 'country|state|year|loaded|required' (';'-joined) — the domain event appended
  // inside createBatch remains the durable record; this query param only carries the warning to Step 3
  // for the ONE render right after creation (the page itself displays no persistent warning banner today).
  const hw = holidayWarnings.length
    ? `&hw=${encodeURIComponent(
        (holidayWarnings as { country: string; state: string | null; year: number; loaded: number; required: number }[])
          .map((w) => `${w.country}|${w.state ?? ''}|${w.year}|${w.loaded}|${w.required}`)
          .join(';'),
      )}`
    : '';
  redirect(`/payroll/${batchId}?from=process${hw}`);
}

/**
 * Payroll Process wizard — RESUME a draft batch, and now RUN it. Called from Step 3's terminal button in
 * resume mode: it re-sets the existing draft's employee-selection scope (never re-creates the batch), then
 * calculates the run and lands on the SAME result page a fresh multi-company run lands on. The scope is
 * only posted when the admin actually narrowed the set (any filter use or manual deselect — the client
 * posts employmentIds only then, mirroring createRunAction's touched rule); an untouched selection leaves
 * the whole-company default. The cross-company intersection + orphan cleanup live in updateBatchScope.
 *
 * 7076f8af — THE RESUME PATH IS TERMINAL NOW. It used to end by handing the operator back to
 * `/payroll/<id>?from=process`, the long run screen, which is why repointing Reset alone would not have
 * satisfied the reporter: reset would have sent them into the flow and the flow would have delivered them
 * straight back out to the screen they were trying to leave. A resumed run therefore reports its outcome
 * the way every other run does — succeeded / failed, with a reason.
 *
 * The single-company outcome is wrapped in the EXISTING `RunGroupResult` shape rather than a second result
 * format, so `/payroll/process/result` renders it with no change of its own: one row, the same counts, the
 * same friendly reason vocabulary. `summarize` derives the header figures, so this cannot disagree with the
 * multi-company run about what "partial" or "failed" means.
 *
 * The try/catch around the generation is deliberate and mirrors startMultiCompanyPayroll's HAZARD 2: a
 * generation that throws (most often PreProcessBlockedError — somebody in scope has no salary record) must
 * render as a REASON ROW on the result page, not as a thrown error page. Note redirect() signals by
 * THROWING, so every redirect here is placed outside the try that could swallow it.
 */
export async function resumeRunAction(formData: FormData) {
  const s = await getSession();
  const batchId = String(formData.get('batchId'));
  const touched = String(formData.get('filtersTouched')) === 'true';
  const submittedEmploymentIds = formData.getAll('employmentIds').map(String).filter(Boolean);
  const scope = touched && submittedEmploymentIds.length ? { employmentIds: submittedEmploymentIds } : undefined;
  // Board 3a58ec92 — the run must belong to a company this person administers payroll for, before anything is written.
  const before = await batchHeader(s, batchId);
  if (before && !(await refusedRedirect(() => requirePayrollCompanies(s, [before.batch.companyId], before.batch.payPeriod)))) redirect(REFUSED);
  try {
    // Only re-set scope when the admin actually touched the selection; an untouched resume leaves the
    // existing scope as-is (no needless write, no spurious removal cleanup).
    if (touched) {
      await updateBatchScope(s, { batchId, scope });
    }
  } catch (e) {
    redirect(`/payroll/process?resume=${batchId}&error=${encodeURIComponent(publicErrorMessage(e))}`);
  }

  // Re-read the batch AFTER the scope write: the persisted scope is the authority on who this run covers
  // (updateBatchScope intersects out cross-company ids and normalises an empty selection back to
  // whole-company), so the "selected" count on the result page is the run's own figure, never the client's.
  const data = await batchHeader(s, batchId);
  if (!data) {
    redirect(`/payroll/process?error=${encodeURIComponent('That payroll run is no longer available.')}`);
  }
  const batch = data.batch;
  const persistedScope = (batch.scope ?? null) as { employmentIds?: string[] } | null;
  const administered = await refusedRedirect(() => requirePayrollCompanies(s, [batch.companyId], batch.payPeriod));
  if (!administered) redirect(REFUSED);
  const companyName = administered.get(batch.companyId) ?? batch.companyId;
  const employeesSelected = persistedScope?.employmentIds?.length
    ? persistedScope.employmentIds.length
    : await payrollProcessEmployeeCount(s, batch.companyId);

  // The run processes as a background job; the result page follows it and then reports the outcome exactly as
  // before — succeeded with the run's own counts, or failed with a reason row (a generation that throws, most often
  // PreProcessBlockedError, is a reason, not a thrown error page). The run-group record survives a refresh.
  let groupId: string;
  try {
    ({ groupId } = await startResumedPayrollRun(s, { batchId, companyId: batch.companyId, companyName, payPeriod: batch.payPeriod, employeesSelected }));
  } catch (e) {
    redirect(`/payroll/process?resume=${batchId}&error=${encodeURIComponent(publicErrorMessage(e))}`);
  }

  revalidatePath('/payroll');
  revalidatePath(`/payroll/${batchId}`);
  redirect(`/payroll/process/result?g=${groupId}${resultFromSuffix(formData.get('from'))}`);
}

/**
 * Payroll Process wizard — MULTI-COMPANY run (feedback 3653d14b, Phase 1). Called from Step 2's confirm
 * button when the admin selected one, several, or ALL companies in Step 1. Composes the existing per-company
 * primitives via `startMultiCompanyPayroll` (NO kernel change) and lands on the new Step-3 result page.
 *
 * "All my companies" is resolved to the screen's own company list here (board 3a58ec92: the payroll-administered
 * companies within scopedAdmin's role-covered scope ∩ the company_scope cookie) — matching the UI's list and never
 * wider — and every explicit id is refused unless payroll-administered, then re-checked inside the orchestrator
 * (hazard 1). The per-company
 * failure handling (hazard 2 — one company failing never aborts the run) lives there too.
 */
export async function runMultiCompanyAction(formData: FormData) {
  return submitRunGroup(formData,'process');
}
export async function savePayrollDraftsAction(formData:FormData) {
  return submitRunGroup(formData,'draft');
}
async function submitRunGroup(formData:FormData,mode:'draft'|'process') {
  // scopedAdmin() redirects non-admins and returns the session + the active company scope (the same set the
  // page's multi-select is bounded to). Using it here keeps "all" consistent between the UI and the run.
  const { s, scopeIds } = await scopedAdmin();
  const payPeriod = String(formData.get('payPeriod'));
  const payrollCycleId = String(formData.get('payrollCycleId') || '');
  const paymentDate = String(formData.get('paymentDate') || '');
  const selectAll = String(formData.get('selectAll')) === 'true';
  const submittedCompanyIds = formData.getAll('companyIds').map(String).filter(Boolean);
  const employmentIds = formData.getAll('employmentIds').map(String).filter(Boolean);

  if (!/^\d{4}-\d{2}$/.test(payPeriod)) {
    redirect(`/payroll/process?error=${encodeURIComponent('Select a valid payroll month.')}`);
  }

  // "All my companies" resolves server-side to the screen's own list (board 3a58ec92: the companies this person
  // administers payroll for within the active admin scope); the client list is only a hint. An explicit selection
  // naming any other company is refused as a whole and recorded, and the orchestrator re-checks every id again.
  const companyIds = selectAll ? (await payrollScreenCompanies(s, scopeIds)).map((company) => company.id) : submittedCompanyIds;
  if (companyIds.length === 0) {
    redirect(`/payroll/process?error=${encodeURIComponent('Select at least one company to process.')}`);
  }
  if (!(await refusedRedirect(() => requirePayrollCompanies(s, companyIds, payPeriod)))) redirect(REFUSED);

  const input = {
    companyIds,
    payPeriod,
    payrollCycleId,
    paymentDate,
    employmentIds,
    explicitSelection:String(formData.get('filtersTouched'))==='true',
  };
  // Drafts are saved here and reported on the redirect; a run admits each company's processing job and the result
  // page follows the run group until every job has finished.
  let destination: string;
  try {
    destination = mode==='draft'
      ? `r=${encodeRunGroupResult(await saveMultiCompanyPayrollDrafts(s, input))}`
      : `g=${(await startMultiCompanyPayroll(s, input)).groupId}`;
  } catch (e) {
    // A whole-run failure (e.g. an invalid session) is rare — per-company failures are caught inside the
    // orchestrator and reported as rows. Surface anything that escapes as a Step-1 error banner.
    redirect(`/payroll/process?error=${encodeURIComponent(publicErrorMessage(e))}`);
  }
  revalidatePath('/payroll');
  redirect(`/payroll/process/result?${destination}${resultFromSuffix(formData.get('from'))}`);
}
