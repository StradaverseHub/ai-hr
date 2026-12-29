'use server';

/**
 * Create New Employee wizard — server actions (item 6d671f44).
 *
 * These take TYPED ARGUMENTS, not FormData, because the wizard is one long-lived client form whose
 * state spans several steps: serialising it to FormData and back on every save would be a second
 * representation of the draft to keep in step with `EmployeeDraftData`. The services re-validate
 * everything (`missingForCreation`, then each writer's own gates), so nothing here is trusted.
 */
import { revalidatePath } from 'next/cache';
import {randomBytes} from 'node:crypto';
import type {DraftActivateActionResult,DraftDeleteActionResult} from '@/lib/draft-action-result';
import { requireAdmin } from '@/lib/authz';
import { pgSqlState } from '@/lib/db-error';
import {
  saveAndCompleteEmployeeDraft,
  draftActivationValidation,
  createEmployeeDraftWithReservedCode,
  discardEmployeeDraft,
  isEmployeeCodeTaken,
  saveEmployeeDraft,
} from '@/core/employee-draft';
import { normalizeEmployeeCode } from '@/lib/employee-code';
import { HiringTemplateError } from '@/core/hiring-templates';
import { suggestWorkEmail, WorkEmailTakenError, type WorkEmailSuggestion } from '@/core/work-email-generator';
import type { WorkEmailRefusal } from '@/lib/work-email-rule';
import { hireHandoffPrefill, linkHireDraft } from '@/packs/recruitment/service';
import { getTranslations } from 'next-intl/server';
import type { EmployeeDraftData } from '@/lib/employee-draft-schema';
import { DraftPhotoError, removeEmployeeDraftPhoto, setEmployeeDraftPhoto } from '@/core/employee-draft-photo';
import { profilePhotoMime } from '@/core/person-photo';
import { WorkforceAccessError } from '@/core/workforce-access';
import { PHOTO_MAX_BYTES } from '@/lib/profile-photo-limits';

/**
 * The short Create screen (item 06f0cb8f). Four fields in, a Draft with a HELD Employee ID out.
 *
 * The service does the validating, the rule resolution and the reservation in ONE transaction — this
 * action only carries the four values across and revalidates the two screens the new row appears on
 * (the employee list, where Drafts are now rows, and this route, which the caller is about to reopen
 * with `?draft=`).
 */
export async function createDraftAction(p: {
  companyId: string;
  fullName: string;
  primaryEmail: string;
  employeeIdMode?: string;
  employeeCode?: string;
  /** Recruitment slice 3 — the application this draft starts the hire for. Re-checked here, never trusted. */
  recruitmentApplicationId?: string;
  /** Board 85115f2d — the Hiring Default Template to fill the draft in from. Absent = none, as before. */
  hiringTemplateId?: string;
  /** Board 59c30760 — the form filled in the work email. The server decides from the template and the name whether it did. */
  workEmailGenerated?: boolean;
}): Promise<{ id: string; employeeCode: string } | { refused: string } | { workEmail: WorkEmailRefusal }> {
  const s = await requireAdmin();
  const { recruitmentApplicationId, ...draft } = p;
  if (recruitmentApplicationId) {
    // Before anything is created: this administrator may start the hire, the application is at Onboarding or hired and
    // not yet linked, and the draft is for the application's own company (the link refuses any other company).
    const hire = await hireHandoffPrefill(s, recruitmentApplicationId);
    if (hire.companyId !== draft.companyId) throw new Error('Keep the company of the application this new hire comes from.');
  }
  // The employee draft is created ONLY here, by the existing personnel writer, when HR saves.
  // 85115f2d — a refused template (switched off, deactivated or deleted since the form was opened) comes back as a value:
  // the reason thrown by a server action never reaches the browser in production. Nothing was created and no Employee ID used.
  let out: { id: string; employeeCode: string };
  try {
    out = await createEmployeeDraftWithReservedCode(s, draft);
  } catch (error) {
    // 59c30760 — somebody has the address. Nothing was created; the form shows the next free one, or says so under a typed one.
    if (error instanceof WorkEmailTakenError) return { workEmail: { email: error.email, suggestion: error.suggestion } };
    if (!(error instanceof HiringTemplateError)) throw error;
    return { refused: (await getTranslations('hiringDefaults.templates'))(`problem.${error.problem}`) };
  }
  if (recruitmentApplicationId) {
    try {
      await linkHireDraft(s, recruitmentApplicationId, out.id, out.employeeCode);
    } catch (error) {
      // The draft is HR's record and stays; only the back-link failed (for example a concurrent second hand-off).
      // Kind and SQLSTATE only: a database error's message carries its bound values.
      console.error('[Recruitment hire hand-off: draft created, link refused]', error instanceof Error ? error.name : typeof error, pgSqlState(error) ?? '');
    }
  }
  revalidatePath('/admin/personnel');
  revalidatePath('/admin/personnel/new');
  return out;
}

export async function saveDraftAction(
  id: string | undefined,
  data: EmployeeDraftData,
  currentStep: number,
  /** Board 59c30760 — as on the create form above. */
  workEmailGenerated?: boolean,
): Promise<{ id: string } | { workEmail: WorkEmailRefusal }> {
  const s = await requireAdmin();
  let out: { id: string };
  try {
    out = await saveEmployeeDraft(s, { id: id || undefined, data, currentStep, workEmailGenerated: workEmailGenerated === true });
  } catch (error) {
    if (!(error instanceof WorkEmailTakenError)) throw error;
    return { workEmail: { email: error.email, suggestion: error.suggestion } };
  }
  revalidatePath('/admin/personnel/new');
  return out;
}

/**
 * Item bd271009 — is this hand-keyed Employee ID already taken? Called on blur so the clash is named
 * while HR is still looking at the field, instead of surfacing as a refusal at the very last button.
 *
 * ADVISORY. `hireEmployee` re-checks and the tenant-wide unique index is the real net; a "free" answer
 * here can be overtaken by a concurrent hire and that is accepted, because the cost is the old behaviour
 * (a clear refusal at create) rather than a bad ID.
 */
export async function checkEmployeeCodeAction(code: string): Promise<{ code: string; taken: boolean }> {
  const s = await requireAdmin();
  const normalized = normalizeEmployeeCode(code);
  return { code: normalized, taken: normalized === '' ? false : await isEmployeeCodeTaken(s, normalized) };
}

/**
 * Board 59c30760 — the address the Work email field fills in, on this form, on a draft and on an existing employee. It reads
 * only. The service judges the right to edit the work email of that company or employee, chooses the template from the company
 * and answers every refusal as a value. The address is not held: the save asks again.
 */
export async function suggestWorkEmailAction(p: { companyId?: string; employmentId?: string; fullName?: string; draftId?: string }): Promise<WorkEmailSuggestion> {
  const s = await requireAdmin();
  const fullName = typeof p?.fullName === 'string' ? p.fullName : '';
  // Only what the service needs is passed on, so nothing else a browser adds can reach it.
  if (typeof p?.employmentId === 'string') return suggestWorkEmail(s, { employmentId: p.employmentId, fullName });
  return suggestWorkEmail(s, { companyId: String(p?.companyId ?? ''), fullName, draftId: typeof p?.draftId === 'string' ? p.draftId : undefined });
}

/** Unknown failures are private server diagnostics; the browser receives only a reportable reference. */
function draftFailure(operation: 'activate' | 'delete', error: unknown): {ok:false;kind:'system';reference:string} {
  const reference = `DRAFT-${randomBytes(4).toString('hex').toUpperCase()}`;
  console.error(`[Draft ${operation} failure ${reference}]`, error);
  return {ok:false,kind:'system',reference};
}
function refreshDraftRoutes(): void {
  // Persistence already committed. A cache-refresh fault must not turn a completed action into a
  // reported rollback; the client navigates and refreshes its destination after ok:true.
  try { revalidatePath('/admin/personnel'); revalidatePath('/admin/personnel/new'); }
  catch (error) { console.error('[Draft committed; route refresh failed]',error); }
}
export async function discardDraftAction(id: string): Promise<DraftDeleteActionResult> {
  const session = await requireAdmin();
  try {
    await discardEmployeeDraft(session, id);
    refreshDraftRoutes();
    return {ok:true};
  } catch(error) { return draftFailure('delete',error); }
}

/**
 * ACTIVATE (item 06f0cb8f — this was "Create Employee" on the old Review step). Saves whatever is on
 * screen FIRST (so the draft on the server is what gets activated — never a stale copy from an earlier
 * step), then completes it, which turns the held Employee ID into a real employment carrying that ID.
 */
export async function createEmployeeAction(
  id: string | undefined,
  data: EmployeeDraftData,
  currentStep: number,
): Promise<DraftActivateActionResult> {
  const session = await requireAdmin();
  try {
    const result = await saveAndCompleteEmployeeDraft(session,{id:id || undefined,data,currentStep});
    refreshDraftRoutes();
    return {ok:true,...result};
  } catch(error) {
    const validation = draftActivationValidation(error);
    return validation ? {ok:false,kind:'validation',...validation} : draftFailure('activate',error);
  }
}

/**
 * Board 2c1b2fba — the draft's profile photo (Upload photo in the header card). The same rules as the record's
 * upload (PNG or JPEG sniffed from the bytes, at most 2 MB) and the same authority (HR administrator with Workforce
 * maintain for the draft's company), both enforced by core/employee-draft-photo.ts. Returns a finite refusal code;
 * never a database message. The photo is not part of the draft JSON, so Save draft does not carry it.
 */
export type DraftPhotoActionResult = {ok:true}|{ok:false;error:'invalid'|'too_large'|'type'|'permission'|'unavailable'};
function draftPhotoRefusal(error: unknown): DraftPhotoActionResult {
  if (error instanceof DraftPhotoError) return {ok:false,error:error.reason};
  if (error instanceof WorkforceAccessError) return {ok:false,error:'permission'};
  console.error('[Draft photo failure]', error instanceof Error ? error.name : typeof error, pgSqlState(error) ?? '');
  return {ok:false,error:'unavailable'};
}
export async function uploadDraftPhotoAction(formData: FormData): Promise<DraftPhotoActionResult> {
  const s = await requireAdmin();
  const draftId = String(formData.get('draftId') ?? '');
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) return {ok:false,error:'invalid'};
  if (file.size > PHOTO_MAX_BYTES) return {ok:false,error:'too_large'};
  try {
    const content = Buffer.from(await file.arrayBuffer());
    const mimeType = profilePhotoMime(content);
    if (!mimeType) return {ok:false,error:'type'};
    await setEmployeeDraftPhoto(s, { draftId, content, fileName: file.name, mimeType, sizeBytes: content.byteLength });
    return {ok:true};
  } catch (error) { return draftPhotoRefusal(error); }
}
export async function removeDraftPhotoAction(draftId: string): Promise<DraftPhotoActionResult> {
  const s = await requireAdmin();
  try {
    await removeEmployeeDraftPhoto(s, draftId);
    return {ok:true};
  } catch (error) { return draftPhotoRefusal(error); }
}
