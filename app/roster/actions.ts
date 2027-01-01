'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { isAdmin } from '@/lib/authz';
import { rosterFormCopyTargets, rosterFormGenerationTargets } from './command-targets';
import {
  assertRosterAdmin,
  assertRosterDatesWritable,
  assignShiftBulk,
  clearRoster,
  RosterAdminRequiredError,
  setRestDay,
} from '@/core/roster';
import { enqueueRosterAssignJob, enqueueRosterCopyJob, enqueueRosterGenerateJob, RosterBulkJobError } from '@/core/roster-bulk-job';
import { ROSTER_BRUSH_INLINE_CELLS, ROSTER_BULK_ALREADY_RUNNING, rosterReadableError } from '@/lib/roster-bulk-job';
import { accrueToil, ToilFirstScheduleConsentRequiredError } from '@/core/toil';
import { confirmRosterReplacements, rosterBrushDays, RosterReplacementConfirmationNeeded, saveEmployeeRosterDays } from '@/core/roster-replacement-holidays';
import { REPLACEMENT_ANSWER_FIELD, type RosterReplacementQuestion, type RosterReplacementRow } from '@/lib/roster-replacement';
import { requestsClientNavigation, type ActionNavigation } from '@/lib/action-navigation';

/**
 * 274894d1 — nothing was saved: the change moves a public holiday, and HR has to see the new date first. The screen shows the
 * question and posts again with `confirmed: question.digest`. The digest is no permission: the second post passes every check of the
 * first one, the answer is worked out again, and another answer comes back as another question.
 */
export type RosterQuestion = { ok: false; question: RosterReplacementQuestion };
type RosterRefusal = { ok: false; error: string; question?: undefined };
type RosterAnswer = { confirmed?: string; ask?: boolean };
/** `rows`: what moved with the save. `notes`: public holidays that got no replacement public holiday, and why. */
export type CellResult = { ok: true; rows?: RosterReplacementRow[]; notes?: RosterReplacementRow[] } | RosterRefusal | RosterQuestion;

/**
 * 23390097 BLOCKER — NOTHING IN THIS FILE MAY PRINT THE DATABASE'S OWN WORDS.
 *
 * Every roster write action reports failure by handing `(e as Error).message` to the caller: the three
 * cell actions return it for `toast.error`, and Generate / Copy encode it into `?error=`, which
 * app/roster/page.tsx renders in ErrorBanner. drizzle wraps a driver failure as
 * `Failed query: insert into "roster_assignment" … params: <tenant uuid>,<employment uuid>,…`, so a
 * refused write printed the statement and the identifiers straight onto an HR screen.
 *
 * `assertRosterAdmin` (below, first line of all five actions) closes the case that made this reachable
 * for anyone who is not an administrator. This is the backstop for every OTHER way the driver can
 * refuse — a company-scoped hr_admin reaching across companies, a constraint, a lost connection — where
 * the write genuinely fails and the message still must not be raw SQL.
 *
 * Same shape as core/location.ts's typed errors and the RAW_SQL negative in test/location-branch.ts:
 * an error we RAISED speaks for itself and passes through; anything that smells of the driver is
 * replaced. It never swallows a refusal — the action still reports failure — only its wording.
 */
// The driver-text check itself lives in lib/roster-bulk-job.ts (rosterReadableError), shared with the background
// roster worker so a job's stored refusal is the same sentence this file would have shown.
function readableError(e: unknown): string {
  const message = e instanceof Error ? e.message : '';
  return rosterReadableError(message);
}
/** A roster bulk job refused at admission because the tenant already runs one: said in the reader's language. */
async function admissionError(e: unknown): Promise<string> {
  if (e instanceof RosterBulkJobError && e.message === ROSTER_BULK_ALREADY_RUNNING) return (await getTranslations('bulkJobs.roster'))('otherRunning');
  return readableError(e);
}

export type AccrueToilResult =
  | { ok: true; daysCredited: number; warning?: string; premiumEquivalentWarning?: string }
  // Phase-B #14: a First-Schedule election refused for want of per-election consent — the UI prompts for the
  // employee's agreement and retries with firstScheduleConsent:true.
  | { ok: false; needsConsent: true }
  | { ok: false; error: string };

/** ADR-0033 — bank a worked rest day as time in lieu from the roster variance card. Phase-B #14: a
 *  First-Schedule (≤ RM4,000) election requires explicit per-election consent (`firstScheduleConsent`); the
 *  service refuses without it so the UI can prompt for the employee's agreement before retrying. */
export async function accrueToilAction(input: {
  employmentId: string;
  workedDate: string;
  firstScheduleConsent?: boolean;
}): Promise<AccrueToilResult> {
  const s = await getSession();
  try {
    const r = await accrueToil(s, input);
    revalidatePath('/roster');
    return {
      ok: true,
      daysCredited: r.daysCredited,
      warning: r.complianceWarning,
      premiumEquivalentWarning: r.premiumEquivalentWarning,
    };
  } catch (e) {
    if (e instanceof ToilFirstScheduleConsentRequiredError) return { ok: false, needsConsent: true };
    // Same treatment as its neighbours: this message is toasted too, and the file's rule is that none of
    // them may be the driver's. No GATING is added here — who may bank a rest day in lieu is TOIL's
    // question, not the roster's, and answering it in this file would be a different change.
    return { ok: false, error: readableError(e) };
  }
}

/** Apply a "brush" to one (employee, date) cell of the roster grid: a shift id, 'rest', or 'clear'.
 *  Returns the outcome to the client island (no navigation).
 *
 *  23390097 — BOTH rights are re-checked here, in order: may this session write the roster at all
 *  (`assertRosterAdmin`), then may it write this date (`assertRosterDatesWritable`). The grid renders a
 *  supervisor a read-only month and disables past cells for everyone else, but a missing button is an
 *  affordance, not a guard — this action id ships in the supervisor's own bundle and is a POST endpoint. */
export async function assignCellAction(input: { employmentId: string; shiftDate: string; brush: string } & RosterAnswer): Promise<CellResult> {
  const s = await getSession();
  const { employmentId, shiftDate, brush, confirmed, ask } = input;
  try {
    assertRosterAdmin(s);
    assertRosterDatesWritable(s, [shiftDate]);
    return cellResult(await saveEmployeeRosterDays(s, { employmentId, shiftDates: [shiftDate], brush, confirmed, ask }));
  } catch (e) {
    return { ok: false, error: readableError(e) };
  }
}
/** What the screen has to say after the save is named only when there is something: a plain day answers `{ ok: true }`, as ever. */
function cellResult(answer: Awaited<ReturnType<typeof saveEmployeeRosterDays>>): CellResult {
  if (answer.kind === 'confirm') return { ok: false, question: answer.question };
  return { ok: true, ...(answer.rows.length ? { rows: answer.rows } : {}), ...(answer.notes.length ? { notes: answer.notes } : {}) };
}

export type BulkAssignResult = { ok: true; jobId?: string; notes?: RosterReplacementRow[] } | RosterRefusal | RosterQuestion;

/** Bulk-apply a brush to many employees across a date range (the roster-grid bulk bar).
 *  Administrators only, re-checked here — see assignCellAction.
 *
 *  A SMALL brush (at most ROSTER_BRUSH_INLINE_CELLS employee-days) is written here, inline, exactly as before: one
 *  short transaction for a shift brush, one per cell for rest and clear, no job and no notice. A larger brush runs as
 *  a background roster job (core/roster-bulk-worker.ts): one employee's rows per step in short transactions, the same
 *  writers and events, and the same all-or-nothing refusal for a shift brush. The grid waits for the job
 *  (components/roster-grid.tsx) and reports its outcome exactly as it reported this action's.
 *
 *  274894d1 — a brush that moves a public holiday of anybody asks first, with one list. Confirmed, it runs as the background job
 *  whatever its size: the job saves each employee's replacement public holidays with their days, and no request walks over them. */
export async function bulkAssignAction(input: {
  employmentIds: string[];
  shiftDates: string[];
  brush: string;
  companyId?: string | null;
  operationKey?: string;
} & RosterAnswer): Promise<BulkAssignResult> {
  const s = await getSession();
  const { confirmed, ask, ...bulk } = input;
  const queue = async (): Promise<BulkAssignResult> => {
    try {
      const job = await enqueueRosterAssignJob(s, { ...bulk, replacement: { confirmed, ask } });
      return { ok: true, jobId: job.id };
    } catch (e) {
      if (e instanceof RosterReplacementConfirmationNeeded) return { ok: false, question: e.question };
      return { ok: false, error: await admissionError(e) };
    }
  };
  if (input.employmentIds.length * input.shiftDates.length > ROSTER_BRUSH_INLINE_CELLS) return queue();
  try {
    assertRosterAdmin(s);
    assertRosterDatesWritable(s, input.shiftDates);
    const { rows, notes } = await confirmRosterReplacements(s, rosterBrushDays(bulk), { confirmed, ask });
    if (rows.length) return await queue();
    if (input.brush === 'clear') {
      for (const employmentId of input.employmentIds) {
        for (const shiftDate of input.shiftDates) await clearRoster(s, { employmentId, shiftDate });
      }
    } else if (input.brush === 'rest') {
      for (const employmentId of input.employmentIds) {
        for (const shiftDate of input.shiftDates) await setRestDay(s, { employmentId, shiftDate });
      }
    } else {
      await assignShiftBulk(s, { employmentIds: input.employmentIds, shiftDates: input.shiftDates, shiftId: input.brush });
    }
    return { ok: true, ...(notes.length ? { notes } : {}) };
  } catch (e) {
    if (e instanceof RosterReplacementConfirmationNeeded) return { ok: false, question: e.question };
    return { ok: false, error: readableError(e) };
  }
}

/**
 * 23390097 — the row Edit panel: ONE employee, several ticked dates, one shift.
 *
 * It routes through saveEmployeeRosterDays (274894d1), which saves the dates with the same per-date primitives as assignRosterRow and,
 * in the same transaction, the replacement public holidays they move; a change that moves one is asked about first. NOT
 * bulkAssignAction. The bulk primitives write a single summary
 * event with a shift id and counts — no per-date row and no previous shift — and requirement 10 asks the
 * Audit Trail for exactly those. One employee × at most 31 dates is bounded, so the per-date events the
 * bulk path exists to avoid are affordable here. saveEmployeeRosterDays re-checks BOTH rights itself — the
 * administrator right and the past-date right — and this action asserts the first one again so that the
 * refusal is decided in the same place as its two siblings, whatever the core entry point does.
 */
export async function rowAssignAction(input: {
  employmentId: string;
  shiftDates: string[];
  brush: string;
} & RosterAnswer): Promise<CellResult> {
  const s = await getSession();
  try {
    assertRosterAdmin(s);
    const answer = await saveEmployeeRosterDays(s, input);
    if (answer.kind === 'saved') revalidatePath('/roster');
    return cellResult(answer);
  } catch (e) {
    return { ok: false, error: readableError(e) };
  }
}

/**
 * a57f0584 rev 2 — SAVE, from the per-employee Edit SCREEN.
 *
 * The row editor used to be a panel at the foot of /roster that called `rowAssignAction` from the client
 * and patched the grid optimistically. It is now a page of its own, so the save is a FORM POST that
 * redirects back to the roster (the "own page, return to the list" shape of the TP1 declaration form and
 * app/admin/attendance/schedule-assignment/[employmentId]). Nothing about WHO may write or WHAT is
 * written changes: this is a thin wrapper over `rowAssignAction`, which is still the only entry point and
 * still re-checks the administrator right and the past-date right through `assignRosterRow`.
 *
 * A REFUSAL COMES BACK TO THE EDIT SCREEN, not to the roster, and carries the reason plus what was
 * ticked — the administrator does not re-tick eleven dates because the save was refused. Same contract as
 * shift-actions.ts's errTarget.
 */
export async function saveRosterRowAction(formData: FormData) {
  const employmentId = String(formData.get('employmentId') ?? '');
  const brush = String(formData.get('brush') ?? '');
  const shiftDates = formData.getAll('shiftDates').map(String).filter(Boolean);
  // The roster's own query string (month + filters), round-tripped so both ways out land where the
  // administrator was. Parsed through URLSearchParams rather than concatenated: it arrives from a form
  // field and ends up in a Location header.
  const listQuery = new URLSearchParams(String(formData.get('listQuery') ?? ''));
  const editQuery = new URLSearchParams(listQuery);

  // Outside the try on purpose: redirect() signals by throwing, and a catch here would swallow it.
  if (shiftDates.length === 0) {
    editQuery.set('error', 'noDates');
    redirect(`/roster/edit/${employmentId}?${editQuery.toString()}`);
  }
  const r = await rowAssignAction({ employmentId, shiftDates, brush });
  if (!r.ok) {
    // 274894d1 — this form post is the way without scripts (components/roster-replacement-submit.tsx asks on the page itself). It
    // cannot show the question, so it saves nothing and says what to do; the dates and the shift stay chosen.
    editQuery.set('error', r.question ? (await getTranslations('roster.replacement'))('again') : r.error);
    for (const d of shiftDates) editQuery.append('picked', d);
    editQuery.set('brush', brush);
    redirect(`/roster/edit/${employmentId}?${editQuery.toString()}`);
  }
  listQuery.set('rowSaved', String(shiftDates.length));
  redirect(`/roster?${listQuery.toString()}`);
}

/** R7 Phase 2 — generate a roster window from a shift's weekly pattern: shift + scope (explicit employees
 *  or a whole department; department wins when both are posted) + date range → the thin generator over the
 *  existing bulk primitives. Success redirects to the window's first week with a summary banner.
 *
 *  ADMINISTRATORS ONLY, refused HERE and not merely hidden. app/roster/page.tsx renders this form only for
 *  an admin, but a form action is a POST endpoint like any other; without this line a supervisor's POST
 *  reached the generator, was refused by RLS, and the raw `Failed query: insert into "roster_assignment"
 *  … params: …` came back in `?error=` and was rendered in ErrorBanner. */
export async function generateRosterAction(formData: FormData): Promise<RosterCommandReply> {
  const s = await getSession();
  const companyId = String(formData.get('companyId') ?? '');
  const from = String(formData.get('from') ?? '');
  const answer = commandAnswer(formData);
  // Outside the try on purpose: redirect() signals by throwing, and a catch here would swallow it.
  if (!isAdmin(s)) return commandRefused(answer.client, companyId, new RosterAdminRequiredError());
  let jobId: string;
  try {
    // Server-side admission of the posted targets (company write scope, fresh team scope, permitted
    // population) before the job is queued; a department still wins over the employee selection. The
    // generator itself runs in the background roster job, and the page shows its progress; when it ends the
    // page opens the same summary banner (or error) this action used to redirect to.
    const targets = await rosterFormGenerationTargets(s, formData);
    jobId = (await enqueueRosterGenerateJob(s, {
      companyId,
      input: { shiftId: String(formData.get('shiftId') ?? ''), ...targets, from, to: String(formData.get('to') ?? '') },
      ...(answer.confirmed ? { replacement: { confirmed: answer.confirmed } } : {}),
    })).id;
  } catch (e) {
    return commandRefused(answer.client, companyId, e);
  }
  return commandQueued(answer.client, `/roster?companyId=${companyId}&month=${from.slice(0, 7)}&rosterJob=${jobId}`);
}

/**
 * 274894d1 — GENERATE AND COPY ANSWER THEIR FORM TWO WAYS. With scripts, components/roster-replacement-submit.tsx posts the form's own
 * fields and gets the answer back: where to go (the page keeps its frame, lib/action-navigation.ts), a sentence, or the question with
 * every public holiday that moves; what was filled in stays. A plain form post redirects as before, and a change that needs a
 * confirmation saves nothing and says so.
 */
export type RosterCommandReply = void | ActionNavigation | { error: string } | { question: RosterReplacementQuestion };
/** The two as the `action` of a plain form, whose reply nobody reads. */
export type RosterFormAction = (formData: FormData) => Promise<void>;
const commandAnswer = (formData: FormData) => ({
  client: requestsClientNavigation(formData),
  confirmed: String(formData.get(REPLACEMENT_ANSWER_FIELD) ?? '') || null,
});
async function commandRefused(client: boolean, companyId: string, e: unknown): Promise<RosterCommandReply> {
  const asked = e instanceof RosterReplacementConfirmationNeeded ? e.question : null;
  if (client && asked) return { question: asked };
  const error = asked ? (await getTranslations('roster.replacement'))('again') : await admissionError(e);
  if (client) return { error };
  redirect(`/roster?companyId=${companyId}&error=${encodeURIComponent(error)}`);
}
function commandQueued(client: boolean, href: string): RosterCommandReply {
  if (client) return { navigate: href };
  revalidatePath('/roster');
  redirect(href);
}

/** R17 3e8350db — "Copy roster schedules from previous weeks or months". Copies every roster row from a
 *  source window forward onto a target window that starts at `targetFrom`, preserving each row's day-offset.
 *  Scope is the whole company's active employees (posted as employmentIds) so a manager copies exactly the
 *  team they see on the grid; RLS still gates each write. Success lands on the target week with a banner.
 *
 *  ADMINISTRATORS ONLY, refused here, for the same reason as generateRosterAction above. */
export async function copyRosterAction(formData: FormData): Promise<RosterCommandReply> {
  const s = await getSession();
  const answer = commandAnswer(formData);
  const companyId = String(formData.get('companyId') ?? '');
  const targetFrom = String(formData.get('targetFrom') ?? '');
  if (!isAdmin(s)) return commandRefused(answer.client, companyId, new RosterAdminRequiredError());
  let jobId: string;
  try {
    // Every posted employee is admitted against the current scope; an empty post is bounded to it. The copy
    // runs in the background roster job; the page shows its progress, then the same banner as before.
    const employmentIds = await rosterFormCopyTargets(s, formData);
    jobId = (await enqueueRosterCopyJob(s, {
      companyId,
      sourceFrom: String(formData.get('sourceFrom') ?? ''),
      sourceTo: String(formData.get('sourceTo') ?? ''),
      targetFrom,
      employmentIds,
      ...(answer.confirmed ? { replacement: { confirmed: answer.confirmed } } : {}),
    })).id;
  } catch (e) {
    return commandRefused(answer.client, companyId, e);
  }
  return commandQueued(answer.client, `/roster?companyId=${companyId}&month=${targetFrom.slice(0, 7)}&rosterJob=${jobId}`);
}
