'use server';

import { publicErrorMessage } from '@/lib/public-error';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import type { SaveTemplateResult } from './template-manager';
// e4238594 — the _redirects imports (ENTITLEMENTS / fail / okEntitlements) and getTranslations went with
// the 4e9a4d59 wrappers below; this file redirects to its own PAGE only. Those helpers are still used
// widely elsewhere under app/admin — nothing was removed from _redirects itself.
// 706d34e8 — the rule create/update/archive imports went with the per-rule actions (see the block below).
// The core functions still exist and are still exercised; this FILE simply no longer reaches for them.
import { previewApprovalTemplate, type ApprovalTemplatePreview } from '@/core/leave';
import { requireAdmin } from '@/lib/authz';
import { sanitizeApprovalLevels } from '@/lib/leave-approval-kinds';
import { LeaveCcConfigError, parseLeaveCcSources } from '@/lib/leave-approval-cc';
import {
  ApprovalTemplateRefusedError,
  OlderApprovalSourceError,
  assignApprovalTemplate,
  createApprovalTemplate,
  deleteApprovalTemplate,
  setApprovalTemplateActive,
  setTenantDefaultTemplate,
  unassignApprovalTemplate,
  updateApprovalTemplate,
} from '@/core/leave-approval-template';
import { LeaveWorkflowChosenError } from '@/core/leave-type-workflow';
import { LeaveWorkflowOrderInUseError } from '@/core/leave-approval-cutover';
import { olderSourceRefusal } from '../leave-config/approval-chains/labels';
import { choosingLeaveTypeWords } from '../leave-config/approval-chains/page-data';
import { leaveLockRefusal, leaveLockRefusalText } from '../leave-config/leave-busy-text';

// 0d147b78: the approval editor now lives on the Approval Workflow tab of Leave Settings; post-action
// redirects land there (the old /admin/leave-approval route 308-redirects here too).
const PAGE = '/admin/leave/approval';

// d8f83691 — THE SAVE ACTION FOR A COMPANY'S APPROVAL ESCALATION SETTINGS STOOD HERE and is gone with its editor:
// leave escalation can no longer be switched on, from a screen or by posting to an action. Not spelled here, for the
// reason given at the end of the next block. The service setLeaveEscalationPolicy stays and only switches off.

// ─── 706d34e8 (r155): THE PER-RULE WRITE PATH IS GONE FROM THIS FILE. Third and last removal here. ───
//
// What stood here, in the order it was retired:
//   1. e4238594 retired the two 4e9a4d59 wrappers (…FromEntitlementsAction) when the leave-type
//      workspace's embedded Approval Workflow sub-step was deleted as a duplicate of the Approval tab.
//   2. 241817ef step 2 (r94) retired the company base-chain action when its section left the page.
//   3. 706d34e8 now retires the two STANDALONE rule actions and the persist helpers behind them, because
//      the Approval Workflows matrix — their only remaining caller — left the page in the same commit.
//
// Each time the rule has been identical and it is worth stating once more: A SERVER ACTION WITH NO SCREEN
// IS STILL AN ADDRESSABLE ENDPOINT. Leaving these would keep a write path into leave_approval_policy that
// nothing on any screen shows — which is the silent-configuration problem 241817ef exists to end.
//
// The other two actions' identifiers are deliberately NOT spelled here: test/leave-approval-page-restructure
// .test.ts asserts this file does not contain them ANYWHERE, comments included.
//
// THE SERVICES SURVIVE. core/leave-approval-policy.ts keeps createLeaveApprovalRule /
// updateLeaveApprovalRule / archiveLeaveApprovalRule and every reader — resolveApprovalChain routes on
// these rows, core/leave-approval-consolidation.ts rewrites them, and test/leave-approval-rule-matrix.test.ts
// drives them directly. Removing a screen is not removing a service. What is gone is the HTTP-reachable
// wrapper, not the domain operation, so a future editor (or a conversion script) still has one.
//
// ASSIGNMENT IS NOW THE ONLY WRITE PATH into these rows from a screen: assignApprovalTemplateAction /
// unassignApprovalTemplateAction below, via core/leave-approval-template.ts, which inserts and archives the
// same leave_approval_policy rows with a template_id stamped on them.

// ──────────────── 6fadb036 (R17): reusable templates + tenant default + bulk assignment ────────────────

/**
 * Create or update a reusable approval TEMPLATE. A templateId in the form switches to update.
 *
 * r304 (board 85875e4b) — IT RETURNS ITS OUTCOME INSTEAD OF REDIRECTING, and it is still the ONE save path.
 * The template form moved into a side drawer, and a redirect reloads the page: a refused save lost every
 * unsaved edit and the reason arrived as a banner at the top of a page the administrator had scrolled away
 * from. Returning `{ ok: false, error }` keeps the drawer open with the edits in it; `{ ok: true }` carries
 * the id (a CREATE's row does not exist on the client yet, and focus has to land on it) and the name as
 * stored, for the "<name> updated" confirmation the client words in the viewer's language. This reverses
 * a6fe37fc Round 2's "no action changes signature" for THIS action only, and on purpose: there was one
 * caller (ApprovalTemplateManager — since d2736b4c, the full-page template form), it moved with the change, and keeping a redirecting twin would be two
 * save paths that disagree about what a refusal does.
 *
 * AUTHORIZATION IS UNCHANGED, LINE FOR LINE: the same `getSession()`, the same two service calls with the
 * same session and input. The service has no admin check of its own; the table's RLS policy does
 * (`WITH CHECK (… AND app.is_admin())`, db/migrations/0170), and test/r304-approval-template-save-action
 * .test.ts drives a non-admin session through this action to show it is still refused and writes nothing.
 *
 * WHAT A REFUSAL MAY SAY. A refusal the service raised ON PURPOSE (`ApprovalTemplateRefusedError`: a
 * missing name, an empty chain, an unnamed approver, a duplicate name, a template that is gone) is shown as
 * the service's own message — never a generic string and never `undefined` (the r303
 * `fail(ENTITLEMENTS, <string>)` class). ANYTHING ELSE is never shown as its own text: an RLS refusal comes
 * back from drizzle as "Failed query: insert into "leave_approval_template" … params: <tenant id>,<name>,…",
 * and before this was fixed that is exactly what a non-admin's drawer printed. It gets one localized
 * sentence instead, and the error itself goes to the server log (the app/admin/actions.ts 464b58e6 shape),
 * so the failure is still reported and nothing about it is lost.
 */
export async function saveApprovalTemplateAction(formData: FormData): Promise<SaveTemplateResult> {
  const s = await getSession();
  const templateId = str(formData.get('templateId'));
  const input = {
    name: String(formData.get('name') ?? ''),
    description: str(formData.get('description')),
    levels: parseLevels(formData),
    // d2736b4c — the CC sources, posted as one JSON field like the levels. Validated by the service.
    cc: parseJsonList(formData.get('cc')),
  };
  try {
    const saved = templateId
      ? await updateApprovalTemplate(s, templateId, input)
      : await createApprovalTemplate(s, input);
    return { ok: true, id: saved.id, name: saved.name, created: !templateId };
  } catch (e) {
    if (e instanceof OlderApprovalSourceError) return { ok: false, error: await olderSourceRefusal(e.sources) };
    if (e instanceof ApprovalTemplateRefusedError || e instanceof LeaveWorkflowOrderInUseError) return { ok: false, error: e.message };
    const busy = await leaveLockRefusalText(e);
    if (busy) return { ok: false, error: busy };
    console.error('saveApprovalTemplateAction — unexpected failure while saving an approval template:', e);
    const t = await getTranslations('leaveApproval');
    return { ok: false, error: t('templateSaveFailed') };
  }
}

// d2736b4c — `duplicateApprovalTemplateAction` STOOD HERE and is retired with the drawer's Duplicate button,
// its only caller. Copy now opens the Add page prefilled from the template (`/new?copyFrom=`), and saving
// that goes through saveApprovalTemplateAction like every other template save, so nothing is created until
// the administrator saves. The service `duplicateApprovalTemplate` is untouched.

/** ba72bef2 (D6) — a workflow a leave type has chosen stays: the refusal names those leave types, so HR knows where to choose
 *  another. Any other refusal keeps the words it had. */
async function templateRefusal(e: unknown): Promise<string> {
  if (!(e instanceof LeaveWorkflowChosenError)) return publicErrorMessage(await leaveLockRefusal(e));
  const t = await getTranslations('leaveApprovalTemplates.chosen');
  const { namesOf } = await choosingLeaveTypeWords();
  return t(e.act, { names: namesOf(e.leaveTypes) });
}

/** Activate / deactivate a template. Deactivation is blocked while a leave type has chosen it, or an active rule references it. */
export async function setApprovalTemplateActiveAction(formData: FormData) {
  const s = await getSession();
  const templateId = String(formData.get('templateId') ?? '');
  const active = String(formData.get('active') ?? '0') === '1';
  try {
    await setApprovalTemplateActive(s, templateId, active);
  } catch (e) {
    redirect(`${PAGE}?error=${encodeURIComponent(await templateRefusal(e))}`);
  }
  redirect(`${PAGE}?toast=${encodeURIComponent(active ? 'Template restored' : 'Template archived')}`);
}

/** Delete a template (only when nothing references it). */
export async function deleteApprovalTemplateAction(formData: FormData) {
  const s = await requireAdmin();
  const templateId = String(formData.get('templateId') ?? '');
  try {
    await deleteApprovalTemplate(s, templateId);
  } catch (e) {
    redirect(`${PAGE}?error=${encodeURIComponent(await templateRefusal(e))}`);
  }
  redirect(`${PAGE}?toast=${encodeURIComponent('Template deleted')}`);
}

/** Set (or clear) the tenant's single org-wide default template. */
export async function setTenantDefaultTemplateAction(formData: FormData) {
  const s = await getSession();
  const templateId = str(formData.get('templateId')); // absent = clear
  try {
    await setTenantDefaultTemplate(s, templateId);
  } catch (e) {
    redirect(`${PAGE}?error=${encodeURIComponent(publicErrorMessage(await leaveLockRefusal(e)))}`);
  }
  redirect(`${PAGE}?toast=${encodeURIComponent(templateId ? 'Default flow set' : 'Default flow cleared')}`);
}

/** Bulk-assign a template to many companies × many leave types × many populations in one action
 *  (multi-select). bb3938b9 — the population and the leave-duration condition are optional: posting none of
 *  them keeps the pre-existing "applies to everyone, any duration" assignment shape. */
export async function assignApprovalTemplateAction(formData: FormData) {
  const s = await getSession();
  const templateId = String(formData.get('templateId') ?? '');
  const companyIds = formData.getAll('companyIds').map(String).filter(Boolean);
  const leaveTypeIds = formData.getAll('leaveTypeIds').map(String).filter(Boolean);
  // 22de47c4 — the employee scope is chosen as a named POPULATION, not as job grades (the service maps each
  // to the grade group + employment type it stands for). 6e9a126e release three moved the source of those
  // populations from benefit schemes to entitlement eligibility rules; what is posted is a rule LINEAGE id,
  // because a rule edit closes the running version and inserts a successor.
  const eligibilityRuleIds = formData.getAll('eligibilityRuleIds').map(String).filter(Boolean);
  const minDays = numOrNull(formData.get('minDays'));
  const maxDays = numOrNull(formData.get('maxDays'));
  try {
    await assignApprovalTemplate(s, { templateId, companyIds, leaveTypeIds, eligibilityRuleIds, minDays, maxDays });
  } catch (e) {
    redirect(`${PAGE}?error=${encodeURIComponent(publicErrorMessage(await leaveLockRefusal(e)))}`);
  }
  redirect(`${PAGE}?toast=${encodeURIComponent('Template assigned')}`);
}

/** Unassign a template from one (company, leave-type) — archives the assignment row. */
export async function unassignApprovalTemplateAction(formData: FormData) {
  const s = await getSession();
  const ruleId = String(formData.get('ruleId') ?? '');
  const companyId = String(formData.get('companyId') ?? '');
  try {
    await unassignApprovalTemplate(s, ruleId, companyId);
  } catch (e) {
    redirect(`${PAGE}?error=${encodeURIComponent(publicErrorMessage(await leaveLockRefusal(e)))}`);
  }
  redirect(`${PAGE}?toast=${encodeURIComponent('Assignment removed')}`);
}

// r79 0322 — setLeaveMultiApprovalAction is GONE. It posted a hard-coded value="1" from the Assign Template
// screen, so it could only ever turn the flag ON; the flag itself no longer gates anything.

/**
 * The posted chain, in either of the two shapes a screen can send.
 *
 * r293 phase 3 — the TEMPLATE builder now posts JSON, because a level can carry a named approver and a
 * comma-separated list of kinds has nowhere to put one. The CSV shape is still accepted, unchanged, for
 * the two surfaces that still send it.
 *
 * ⚠️ NOTHING IS VALIDATED HERE, DELIBERATELY. `sanitizeApprovalLevels` (lib/leave-approval-kinds.ts) is
 * the one place that decides what a posted level MEANS — it drops unknown kinds, drops a named-approver
 * level with nobody named, and strips a stray employment id off a dynamic one. A second opinion in the
 * action is how the form and the service come to disagree about what was saved. A malformed JSON body is
 * returned as an empty chain, which the service refuses by name ("a template needs at least one step")
 * rather than saving a silently shortened one.
 */
/** d2736b4c — Preview on the template page: resolve the DRAFT levels and CC for one employee. Read-only.
 *  HR admins only (the page's own guard); the employee is read under the caller's RLS, so a company-scoped
 *  admin can preview only employees they can see. Arguments come from the client and are re-validated. */
export async function previewApprovalTemplateAction(input: {
  employmentId: string;
  levels: unknown[];
  cc: unknown[];
}): Promise<{ ok: true; preview: ApprovalTemplatePreview | null } | { ok: false; error: string }> {
  const s = await requireAdmin();
  const t = await getTranslations('leaveApprovalTemplates');
  const employmentId = typeof input?.employmentId === 'string' ? input.employmentId.trim() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employmentId)) return { ok: false, error: t('preview.idle') };
  try {
    const levels = sanitizeApprovalLevels(Array.isArray(input.levels) ? input.levels : []);
    const cc = parseLeaveCcSources(input.cc ?? []);
    return { ok: true, preview: await previewApprovalTemplate(s, { employmentId, levels, cc }) };
  } catch (e) {
    if (e instanceof LeaveCcConfigError) return { ok: false, error: e.message };
    console.error('previewApprovalTemplateAction — unexpected failure:', e);
    return { ok: false, error: t('preview.failed') };
  }
}

function parseJsonList(v: FormDataEntryValue | null): unknown[] {
  const raw = typeof v === 'string' ? v.trim() : '';
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    // Not an array: passed through as-is so the service refuses it rather than silently saving none.
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [raw];
  }
}

function parseLevels(formData: FormData): unknown[] {
  const raw = String(formData.get('levels') ?? '').trim();
  if (raw.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return raw
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}
function str(v: FormDataEntryValue | null): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  return s ? s : null;
}
function numOrNull(v: FormDataEntryValue | null): number | null {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
// 706d34e8 — employmentTypeOrNull() and its EmploymentType alias went with the per-rule save that was
// their only caller. The Assign Template path never parsed an employment type from the form: it derives
// one from the chosen population inside core/leave-approval-template.ts (22de47c4).
