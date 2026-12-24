'use server';

import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import type { SessionContext } from '@/db/client';
import {
  applyLeaveAdjustmentBatch,
  previewLeaveAdjustmentBatch,
  reverseLeaveAdjustmentBatch,
  type AdjustmentCriteria,
} from '@/core/leave-adjustment';
import { orgCriteriaFromFields } from '@/core/org-criteria';
import { listEmployeePickOptions } from '@/core/read';
import { inAppHref, type ActionNavigation } from '@/lib/action-navigation';
import { mergeEmploymentSelection } from '@/lib/employment-selection';
import { ADJUSTMENTS_HISTORY_HREF, ADJUSTMENTS_HREF } from '@/lib/leave-adjustment-list';
import { publicErrorMessage } from '@/lib/public-error';
import {
  listAdjustmentAudience,
  readLeaveAdjustmentDetails,
  reviewAdjustmentBalances,
  type AdjustmentAudience,
  type AdjustmentEmployeePage,
  type AdjustmentReviewPage,
  type LeaveAdjustmentDetailsPage,
} from '@/packs/leave/service';

/**
 * 491c499f — the Leave Adjustments screen's writes; 18103ba4 added the read the step flow needs, and 864b2f2d the reads
 * of the details drawer, View Employees and the review.
 *
 * Every one goes through `requireAdmin()` rather than a bare session: this screen moves days on and off
 * employee balances in bulk, and the route registration in lib/permissions.ts is what makes that guard
 * checkable by test/function-access.test.ts. RLS still scopes which employments the write can reach; the
 * guard is the fail-fast layer in front of it.
 */

/**
 * Read the criteria the form posted through the SHARED reader.
 *
 * 18103ba4 deleted the hand-rolled version that used to live here. It listed the field names itself, so
 * every axis added to `core/org-criteria.ts` had to be remembered in a second place — and the one that got
 * forgotten would post fine, resolve to nothing, and narrow nobody. `orgCriteriaFromFields` is the same
 * reader the Notice Board uses, which is the point: one set of names, one meaning, so "Finance + Executive"
 * selects the same people on both screens.
 */
function criteriaFrom(fd: FormData): AdjustmentCriteria {
  return orgCriteriaFromFields(
    (name) => fd.getAll(name).map(String),
    (name) => {
      const v = fd.get(name);
      return v == null ? null : String(v);
    },
  );
}

/**
 * r288 (8521e160) — TWO WAYS IN, ONE LIST OUT. Step ② now offers a picker (hidden `employmentIds` inputs,
 * the MultiSelectPopover form contract) BESIDE the pasted block, which is KEPT: it is how a bulk
 * adjustment is set up today.
 *
 * `mergeEmploymentSelection` is the SAME function the screen's live matched count calls on the SAME two
 * fields, so the population confirmed on screen cannot differ from the one this batch adjusts. Do not
 * inline either half — that seam is the dangerous part, because two fields parsed two ways leaves both
 * halves' tests green while the screen and the write disagree about who is affected.
 *
 * r289 — THE THIRD ARGUMENT IS THE POPULATION, and it is why this is now async. A pasted `EMP-0008` only
 * becomes an employment id against a list of employments, and it must be the SAME list step ②'s picker was
 * filled from or the screen and the write would read one reference as two different people. The read is
 * `listEmployeePickOptions` — `listCompanies` → `listEmployees`, exactly what the page does. An unresolved
 * token is NOT dropped: it reaches `resolveAdjustmentTargets` as typed and covers nobody, because a typo
 * that silently shrank a bulk adjustment would look exactly like one that worked.
 */
const idsFrom = async (s: SessionContext, fd: FormData): Promise<string[]> =>
  mergeEmploymentSelection(
    fd.getAll('employmentIds').map(String),
    String(fd.get('employmentIdsRaw') ?? ''),
    await listEmployeePickOptions(s),
  );

/**
 * 18103ba4 — the amount and its DIRECTION arrive as two fields and are recomposed into the ONE signed
 * number `applyLeaveAdjustmentBatch` has always taken.
 *
 * The reporter asked Step 1 for "Add Leave / Deduct Leave" and Step 3 for a plain "Adjustment Amount",
 * replacing 491c499f's single signed box whose help text explained that a minus sign meant "take away".
 * The recomposition lives HERE, at the boundary, rather than in the core: the ledger, the batch row, the
 * reversal and `test/leave-adjustment-batch.test.ts` all keep speaking signed days, so nothing about how
 * an adjustment is stored or undone changed with the UI.
 *
 * `Math.abs` because the direction is now the radio's job — a negative amount typed into a box labelled
 * "Add" would otherwise be a second, contradictory way of saying "deduct".
 */
function signedDays(fd: FormData): number {
  const amount = Math.abs(Number(String(fd.get('days') ?? '')));
  return fd.get('adjustmentType') === 'deduct' ? -amount : amount;
}

/** An address with the feedback its page shows (lib/action-navigation.ts). */
const withFeedback = (href: string, key: 'toast' | 'error', message: string): ActionNavigation =>
  ({ navigate: `${href}${href.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(message)}` });

/** 864b2f2d — a refusal is answered, not redirected, so the page keeps everything HR entered; an adjustment made opens the
 *  list. The toast carries both counts, because they differ whenever a frozen encashment snapshot was skipped. */
export async function applyLeaveAdjustmentAction(formData: FormData): Promise<ActionNavigation | { refused: string }> {
  const s = await requireAdmin();
  const targetMode = formData.get('targetMode') === 'individual' ? 'individual' : 'criteria';
  const t = await getTranslations('admin.leaveAdjustments');
  try {
    const res = await applyLeaveAdjustmentBatch(s, {
      leaveTypeIds: formData.getAll('leaveTypeIds').map(String).filter(Boolean),
      days: signedDays(formData),
      effectiveOn: String(formData.get('effectiveOn') ?? ''),
      reason: String(formData.get('reason') ?? ''),
      targetMode,
      criteria: targetMode === 'criteria' ? criteriaFrom(formData) : undefined,
      employmentIds: targetMode === 'individual' ? await idsFrom(s, formData) : undefined,
    });
    return withFeedback(ADJUSTMENTS_HREF, 'toast', t('appliedToast', { written: res.written, targeted: res.targeted }));
  } catch (e) {
    return { refused: publicErrorMessage(e) };
  }
}

/**
 * 18103ba4 — Step 2's live matched count and Step 4's automatic validation, in one call. READ-ONLY: no
 * DomainEvent, no row, nothing written (the `countEmployeesInScopeAction` precedent on the Entitlements
 * page). Guarded by `requireAdmin` like the writes, because the answer is a headcount broken down by
 * criteria and that is not public.
 *
 * The criteria arrive as a loose `Record` from the browser and are normalised through the SAME
 * `orgCriteriaFromFields` the form post goes through, rather than trusted as-is. A count computed from a
 * differently-parsed criteria object than the one the write will use is worse than no count at all.
 */
export async function previewLeaveAdjustmentAction(p: AudienceInput & { leaveTypeIds: string[] }) {
  const s = await requireAdmin();
  return previewLeaveAdjustmentBatch(s, { leaveTypeIds: p.leaveTypeIds ?? [], ...audienceOf(p) });
}

/** Who the page is asking about, as the browser holds it. */
type AudienceInput = {
  effectiveOn: string;
  targetMode: 'criteria' | 'individual';
  criteria: Record<string, string[] | string>;
  employmentIds: string[];
};
function audienceOf(p: AudienceInput): AdjustmentAudience {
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
    effectiveOn: String(p.effectiveOn ?? ''),
    targetMode: p.targetMode === 'individual' ? 'individual' : 'criteria',
    criteria,
    employmentIds: Array.isArray(p.employmentIds) ? p.employmentIds.map(String) : [],
  };
}

type Answer<T> = { ok: true; value: T } | { ok: false; error: string };
async function answer<T>(read: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { ok: true, value: await read() };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}

/** 864b2f2d — View Employees: a page of the people the adjustment would reach. */
export async function listAdjustmentAudienceAction(p: AudienceInput & { search: string; after: unknown }): Promise<Answer<AdjustmentEmployeePage>> {
  const s = await requireAdmin();
  return answer(() => listAdjustmentAudience(s, { ...audienceOf(p), search: p.search, after: p.after }));
}

/** 864b2f2d — Review & Process: a page of balances before and after. `days` is signed. */
export async function getAdjustmentReviewAction(
  p: AudienceInput & { leaveTypeIds: string[]; days: number; search: string; after: unknown },
): Promise<Answer<AdjustmentReviewPage>> {
  const s = await requireAdmin();
  return answer(() => reviewAdjustmentBalances(s, {
    ...audienceOf(p), leaveTypeIds: (p.leaveTypeIds ?? []).map(String), days: Number(p.days), search: p.search, after: p.after,
  }));
}

/** 864b2f2d — the details drawer: one adjustment and a page of its employees. */
export async function readLeaveAdjustmentDetailsAction(p: { id: string; search: string; after: string | null }): Promise<Answer<LeaveAdjustmentDetailsPage>> {
  const s = await requireAdmin();
  return answer(() => readLeaveAdjustmentDetails(s, p ?? {}));
}

/** Returns to the list it was pressed on, filters and page kept (`returnTo`, only ever one of this module's lists). */
export async function reverseLeaveAdjustmentAction(formData: FormData): Promise<ActionNavigation> {
  const s = await requireAdmin();
  const asked = inAppHref(formData.get('returnTo')) ?? '';
  const back = [ADJUSTMENTS_HREF, ADJUSTMENTS_HISTORY_HREF].includes(asked.split('?')[0]) ? asked : ADJUSTMENTS_HREF;
  const t = await getTranslations('admin.leaveAdjustments');
  try {
    const res = await reverseLeaveAdjustmentBatch(s, { batchId: String(formData.get('batchId') ?? '') });
    return withFeedback(back, 'toast', t('reversedToast', { count: res.reversed }));
  } catch (e) {
    return withFeedback(back, 'error', publicErrorMessage(e));
  }
}
