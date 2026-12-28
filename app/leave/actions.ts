'use server';

import { publicErrorMessage } from '@/lib/public-error';
import { revalidatePath } from 'next/cache';
import { leaveSelfReturnUrl,withLeaveEmploymentContext } from '@/lib/leave-return-context';
import { redirect } from 'next/navigation';
import { requestsClientNavigation, type ActionNavigation } from '@/lib/action-navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { isOwnProfileEditEmploymentTx, listLeaveTypes, myEmployment, myOwnEmploymentSubjects } from '@/core/read';
import { withTenant } from '@/db/client';
import {
  // 65f466e2 — role-aware identity, replacing a dead `code === 'EMERGENCY'` comparison.
  leaveTypeIs,
  addLeaveAttachment,
  adminCancelLeave,
  cancelOwnLeave,
  editLeaveRequest,
  requestLeave,
  requestLeaveCancellation,
  previewLeaveDeduction,
  leaveTypeApplySummary,
  validateLeaveDocument,
  isEmergencyReasonCategory,
  todayInKualaLumpur,
  // 5206539f — the typed refusal when a submission names someone the caller may not act for.
  LeaveOnBehalfNotAllowedError,
  LeaveTypeNotOfferedError,
  type LeaveDurationType,
} from '@/core/leave';
import { resolveEssView } from '@/core/ess-view';
// 296fc027 — the employee replacement-leave request path, reached through the leave-pack facade.
import {
  decideReplacementLeaveRequest,
  extendedHoursDayForEmployment,
  submitReplacementLeaveRequest,
  workedDayKindForEmployment,
  type LeaveCreditExtendedDayView,
  type ReplacementRequestLineInput,
} from '@/packs/leave/service';
import { localizeLeaveError } from '@/app/me/actions';
import { halfDayEdgeFromForm } from '@/lib/leave-duration';
import { leaveReasonFromForm } from '@/lib/leave-reason-form';
// 5ff7daff — the ONE return-URL builder every /approvals decide action redirects through, so a replacement
// leave decision keeps the approver's chosen category + sort exactly like the other nine queues do.
import { approvalsReturnUrl } from '@/lib/approvals-categories';
import type { LeaveApprovalFlow, LeaveApprovalFlowQuestion } from '@/lib/leave-approval-flow';
import { readLeaveApprovalFlow } from './approval-flow';

/** Feedback 31474452 (Step 5): read-only pre-submission preview for the Leave-tab form. Runs under the
 *  caller's own session — RLS on leave_ledger/leave_type gates disclosure exactly as requestLeave does; an
 *  out-of-scope employmentId simply yields an RLS-empty balance rather than a throw.
 *
 *  5206539f — the form now names another employment only for a holder of `leave.apply_on_behalf`, so in
 *  practice this is asked about the caller's own employment or about somebody they may act for. It is left
 *  ungated on purpose: it is a READ that discloses nothing RLS would not, and adding a permission check to a
 *  best-effort preview would refuse figures for a subject whose leave the caller can already see listed.
 *
 *  Employee apply-popup enhancement: the Employee selector is rendered ONLY on the on-behalf-of path, so a
 *  plain self-service employee reached here with an empty employmentId and ALWAYS got null — the "this will
 *  deduct N day(s)" line was silently dead for the ticket's actual user. Fall back to the caller's own
 *  employment exactly like requestLeaveAction does. includeDayRows rides along on this same call so the
 *  day-by-day panel and the deduction line come from ONE computation (no second action, no stale-response
 *  race, no extra read). */
export async function previewLeaveDeductionAction(p: {
  employmentId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  durationType: LeaveDurationType;
  /** b19e17cd — a half day on the first date, the last date or both (validated by the preview itself). */
  halfDayEdge?: 'first' | 'last' | 'both';
  /** 2e1666ba Part 3 — the event date of an Event / Lifetime Quota application (ignored for any other type). */
  eventDate?: string;
  /** c507f512 — an hourly application's window, so its days are counted too; absent ⇒ hourly is not counted here. */
  fromTime?: string;
  toTime?: string;
}) {
  const session = await getSession();
  if (!p.leaveTypeId || !p.startDate || !p.endDate) return null;
  try {
    const employmentId = p.employmentId || (await myEmployment(session))?.employmentId;
    if (!employmentId) return null;
    // Override Leave Application (56910869): the tenant-local "today" the advance-notice trigger is judged
    // against — the SAME value requestLeaveAction passes below, so the pop-out the employee is shown and the
    // rule the submission applies can never disagree about the notice given.
    return await previewLeaveDeduction(session, {
      ...p,
      employmentId,
      includeDayRows: true,
      today: todayInKualaLumpur(),
    });
  } catch {
    return null; // preview is best-effort — the submit action remains the authoritative gate
  }
}

/** 4ba2e127 — who would approve the application on the form, level by level. Read-only. The employee is authorised as
 *  requestLeaveAction's submission authorises them, and a refusal looks like a failed read. */
export async function previewLeaveApprovalFlowAction(question: LeaveApprovalFlowQuestion): Promise<LeaveApprovalFlow | null> {
  return readLeaveApprovalFlow(await getSession(), question, { requestOnBehalf: false });
}

/** Employee apply-popup entitlement summary (Taken / Pending / Balance / Available) for the currently-selected
 *  leave type. Read-only and best-effort — a failure renders nothing, never blocking the form.
 *
 *  ESS gating is decided HERE, not in core, because the consumers answer it differently:
 *   - Pending is gated on the resolved `pendingApproval` key, Taken on `taken`, Available on `available` —
 *     each on the key that names it, exactly as §1 of ENTITLEMENT_PANEL_SECTIONS gates the same four rows;
 *   - Balance is gated on Available AND Taken being visible. It carries no ess-view key of its own (§1
 *     documents "Balance has no essKey"), but feedback 082fa566 made it the row Available is visibly derived
 *     FROM, so leaving it ungated would hand back the gross figure HR had just hidden — the same leak
 *     deriveBalanceRow closes on the balance table with the same two-key test;
 *   - and gating is skipped ENTIRELY when the resolved employment is not the caller's own — the admin/HR
 *     on-behalf read, which core/read.ts already documents as never gated (EntitlementBreakdown's
 *     applyEssConfig=false convention).
 *  A gated figure comes back null and renders as a dash. */
export async function leaveApplySummaryAction(p: { employmentId: string; leaveTypeId: string; eventDate?: string }) {
  const session = await getSession();
  if (!p.leaveTypeId) return null;
  try {
    const me = await myEmployment(session);
    const employmentId = p.employmentId || me?.employmentId;
    if (!employmentId) return null;
    // 2e1666ba Part 3 — an Event / Lifetime Quota type's figures are for the event the employee named (a new event
    // before a date is entered); `eventDate` is ignored for every other type.
    const s = await leaveTypeApplySummary(session, { employmentId, leaveTypeId: p.leaveTypeId, eventDate: p.eventDate || null });
    const ownSelected=employmentId===me?.employmentId||(await myOwnEmploymentSubjects(session,{profileEdit:true})).some(row=>row.employmentId===employmentId);
    if (!ownSelected) {
      // 2e1666ba Part 3 — `eventQuota` only for an Event / Lifetime Quota type; every other type keeps the exact shape.
      return { pending: s.pending, taken: s.taken, balance: s.balance, available: s.available, expiringSoon: s.expiringSoon, ...(s.eventQuota ? { eventQuota: s.eventQuota } : {}) };
    }
    const view = resolveEssView(s.essViewConfig);
    return {
      pending: view.pendingApproval ? s.pending : null,
      taken: view.taken ? s.taken : null,
      balance: view.available && view.taken ? s.balance : null,
      available: view.available ? s.available : null,
      // 3fb1a611 (r299) — Replacement Leave only (null for every other type). Gated with Available: it is a
      // part OF the available figure (the unused credit that runs out soonest), so hiding one and showing the
      // other would leak what HR chose to hide.
      expiringSoon: view.available ? s.expiringSoon : null,
      // 2e1666ba Part 3 — the event quota IS this type's Available figure, so it is gated with it; absent for
      // every other type.
      ...(view.available && s.eventQuota ? { eventQuota: s.eventQuota } : {}),
    };
  } catch {
    return null;
  }
}

export async function requestLeaveAction(formData: FormData, inlineErrors = false) {
  const session = await getSession();
  let selectedOwnReturnId:string|undefined;
  const postedEmploymentId = String(formData.get('employmentId') ?? '').trim();
  const leaveTypeId = String(formData.get('leaveTypeId'));
  const durationType = (String(formData.get('durationType') || 'full_day') as LeaveDurationType);
  // Hourly-leave time window (0129): the form now posts a From/To window (not a raw hours number) for hourly
  // leave; the service derives hours from the span. Empty ⇒ undefined ⇒ the service throws its mandatory gate.
  const fromTime = String(formData.get('fromTime') ?? '').trim();
  const toTime = String(formData.get('toTime') ?? '').trim();
  // Emergency Leave (Phase-B #12): category routes the cascade (illness → paid SICK first); the consent
  // checkbox gates an UNPAID child. Both are inert for non-EL types.
  const reasonCategoryRaw = String(formData.get('reasonCategory') ?? '').trim();
  const reasonCategory = isEmergencyReasonCategory(reasonCategoryRaw) ? reasonCategoryRaw : undefined;
  const unpaidConsent = String(formData.get('unpaidConsent') ?? '') === 'on';
  // Override Leave Application (56910869): the employee's confirmation of the rule(s) that will CHANGE this
  // application, one `trigger:action` token per rule (the form posts one hidden field per rule it showed).
  // getAll, not get: two rules can fire on one application and consent to one is not consent to the other.
  // Forwarded unconditionally — the SERVICE is the gate, and it refuses a converting rule whose token is
  // missing, so a client that skips the pop-out cannot submit a silently-converted application.
  const overrideConsent = formData.getAll('overrideConsent').map(String).filter((v) => v !== '');
  // Phase-B #13 (ADR-0062): maternity-only s.37 paid-allowance facts. Inert for non-maternity types (the
  // service only reads them for a MATERNITY request). Empty inputs ⇒ undefined ⇒ conservative paid default.
  const survivingChildrenRaw = String(formData.get('survivingChildren') ?? '').trim();
  const confinementDateRaw = String(formData.get('confinementDate') ?? '').trim();
  // 2e1666ba Part 3 — the event an Event / Lifetime Quota application is for; the service requires it for such a
  // type and ignores it for any other.
  const eventDateRaw = String(formData.get('eventDate') ?? '').trim();
  // Supporting-document config: read the optional file + remark (mirrors /me's myRequestLeave). The remark
  // is required server-side only when the selected type sets employeeRemarkRequired; an empty box → undefined.
  const file = formData.get('document');
  const hasFile = file instanceof File && file.size > 0;
  const employeeRemark = String(formData.get('employeeRemark') ?? '').trim() || undefined;
  // Resolve the selected type once, off the FULL catalogue rather than off an eligibility-filtered read.
  // Not a policy statement: the dropdown that produced this post is eligibility-filtered (ad965821) and
  // requestLeave re-runs assertEligible server-side regardless. All this lookup needs is the localized name
  // (for errors) and the mime/size config (for the orphan-prevention pre-check), and a posted type that is
  // NOT in the caller's eligible set must still resolve to those, or the refusal would name nothing.
  const locale = await getLocale();
  const types = await listLeaveTypes(session, { locale });
  const selected = types.find((t) => t.id === leaveTypeId);
  // Emergency Leave (0106) edge: EL short-circuits to requestEmergencyLeave, which decomposes into
  // ANNUAL+UNPAID child rows that hard-code employeeRemark:null and never carry a document. Attaching here
  // would dangle a file on a hidden child. So for EL we hide the fields (LeaveDurationFields) AND ignore any
  // posted file/remark here as a server-side backstop against a stale form.
  // Balance Deduction Source (cdf9ca48): the short-circuit only happens while EL has NO configured balance
  // source. Once HR points it at another type's balance it goes through the ordinary single-request path,
  // which persists a real EMERGENCY row that CAN carry a document and a remark — so this backstop must
  // narrow with it, otherwise it would silently discard an attachment the form legitimately offered.
  // 65f466e2 — ask the ROLE. This read `code === 'EMERGENCY'`, which is false on every tenant that did not
  // take the pack's code verbatim (production's is `EL`), so the backstop below silently never engaged.
  const isEL = leaveTypeIs(selected, 'emergency') && selected?.balanceSourceTypeId == null;
  const attach = hasFile && !isEL;
  // Phase-B #15: a non-blocking holiday-completeness warning is surfaced via ?warn= when the request's
  // (state, year) has fewer than the s.60D minimum of 11 gazetted holidays loaded.
  let warnQuery = '';
  // 6aee1d91 — the subject of the refusal, hoisted so the catch below can explain a zero balance for the
  // right person. Assigned only once the employment is resolved; a refusal before that point (an unresolved
  // type, a bad file) has no balance to explain and falls through to the plain message.
  let refusedEmploymentId: string | undefined;
  let refusedOnBehalf = false;
  try {
    if(formData.getAll('employmentId').length>1)throw Error('Choose one employment.');
    // Match the canonical IDs previously returned by the employment inventory.
    if (
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(postedEmploymentId) &&
      await withTenant(session, (tx) => isOwnProfileEditEmploymentTx(tx, session, postedEmploymentId))
    ) {
      selectedOwnReturnId = postedEmploymentId;
    }
    // Orphan-prevention: validate the file BEFORE requestLeave commits the row + event, so a
    // disallowed/oversized file is rejected with no committed pending request left behind.
    if (attach) {
      if (!selected) {
        // The posted type isn't in the active list, so its mime/size rule cannot be resolved and nothing is
        // attached. HR has made it inactive (or it no longer exists): the same answer requestLeave gives below
        // for the post without a file (a32e894e).
        throw new LeaveTypeNotOfferedError();
      }
      validateLeaveDocument(
        { allowedMimeTypes: selected.allowedMimeTypes, maxDocBytes: selected.maxDocBytes },
        { mimeType: file.type || 'application/octet-stream', sizeBytes: file.size },
      );
    }
    // Self-service apply (item 69088c13): the ESS form no longer renders the Employee selector, so no
    // employmentId is posted. Fall back to the signed-in viewer's own employment (mirrors /me's myRequestLeave)
    // so a self-service submit still binds to the logged-in employee. The on-behalf path still posts an
    // explicit employmentId from the selector, which takes precedence.
    //
    // 5206539f — AND THAT POSTED VALUE IS NO LONGER TRUSTED. It used to reach requestLeave unchecked, so a
    // hand-crafted post could file leave against anyone the caller could see. requestLeave now refuses a
    // subject who is not the caller unless the caller holds `leave.apply_on_behalf` (LeaveOnBehalfNotAllowedError,
    // localized below). This line is unchanged on purpose: the fallback is what a self-service submit relies
    // on, and re-deriving the employment here would only move the check to the weaker of the two places.
    const ownEmploymentId = selectedOwnReturnId ?? (await myEmployment(session))?.employmentId;
    const employmentId = postedEmploymentId || ownEmploymentId;
    if (!employmentId) {
      throw new Error('No employment on record for this account.');
    }
    refusedEmploymentId = employmentId;
    refusedOnBehalf = employmentId !== ownEmploymentId;
    const res = await requestLeave(session, {
      employmentId,
      leaveTypeId,
      startDate: String(formData.get('startDate')),
      endDate: String(formData.get('endDate')),
      // f03e1456 — the reason field: a listed reason (its id) or, while the tenant has none, the typed box as before.
      // (`keepReason` belongs to the edit form; requestLeave has no such input.)
      ...leaveReasonFromForm(formData),
      hasDocument: attach,
      employeeRemark: isEL ? undefined : employeeRemark,
      durationType,
      // b19e17cd — the half days on the first and last dates of a multi-day full-day leave (the service decides).
      halfDayEdge: halfDayEdgeFromForm(formData),
      fromTime: durationType === 'hourly' && fromTime !== '' ? fromTime : undefined,
      toTime: durationType === 'hourly' && toTime !== '' ? toTime : undefined,
      reasonCategory,
      unpaidConsent,
      overrideConsent,
      survivingChildren: survivingChildrenRaw !== '' ? Number(survivingChildrenRaw) : undefined,
      confinementDate: confinementDateRaw !== '' ? confinementDateRaw : undefined,
      eventDate: eventDateRaw !== '' ? eventDateRaw : undefined,
      // Configurable backdated-leave restriction (0133): tenant-local (MYT) "today" for the boundary. The
      // on-behalf admin path bypasses the limit anyway (isAdmin override), but pass it for correctness/parity.
      today: todayInKualaLumpur(),
    });
    if (attach && file instanceof File) {
      // Same server-action session that just created the row, so the new pending request is visible to this
      // RLS session (transitively, also for the on-behalf-of admin). Order matters: addLeaveAttachment
      // requires status==='pending', which is exactly the state requestLeave leaves it in.
      await addLeaveAttachment(session, {
        leaveRequestId: res.leaveRequestId,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        content: Buffer.from(await file.arrayBuffer()),
      });
    }
    const w = res.holidayWarnings?.[0];
    if (w) {
      warnQuery = `?warnHoliday=1&loaded=${w.loaded}&state=${encodeURIComponent(w.state ?? '')}&year=${w.year}`;
    }
  } catch (e) {
    // 5206539f — the on-behalf refusal is translated HERE rather than inside the shared localizeLeaveError,
    // and that is not a shortcut: this action is the ONLY caller that can post an employmentId at all
    // (/me resolves the caller's own employment server-side and posts none), so this is the one surface on
    // which the error can arise. Everything else still falls through to the shared localizer, whose last
    // resort is the raw English service message — which is exactly what a permission refusal must not show.
    if (e instanceof LeaveOnBehalfNotAllowedError) {
      const tErr = await getTranslations('leave.errors');
      if (inlineErrors) return {error:tErr('applyOnBehalfNotAllowed')};
      redirect(withLeaveEmploymentContext(`/leave?error=${encodeURIComponent(tErr('applyOnBehalfNotAllowed'))}`,selectedOwnReturnId));
    }
    const message = await localizeLeaveError(e, selected?.name, refusedEmploymentId ? {
      ctx: session, employmentId: refusedEmploymentId, leaveTypeId, subject: refusedOnBehalf ? 'other' : 'self',
    } : undefined);
    if (inlineErrors) return {error:message};
    redirect(withLeaveEmploymentContext(
      `/leave?error=${encodeURIComponent(
        message,
      )}`,selectedOwnReturnId,
    ));
  }
  revalidatePath('/leave');
  // Success confirmation (feedback 45c781e2) — until now a successful submission was SILENT: the dialog
  // closed and the page refreshed, which is indistinguishable from having dismissed it. It rides the
  // redirect rather than being raised in the client, so it fires only on CONFIRMED success — this line is
  // reached only after the service call returned without throwing, and the failure path above redirects to
  // ?error= instead. Appended rather than assigned, because the holiday-warning query may already be set
  // and a submission can legitimately produce both.
  //
  // Duplicate success notification (feedback 29710798): this used to redirect with the OPAQUE MARKER
  // `?toast=leaveSubmitted`, which two separate listeners answered — the globally-mounted ToastFromQuery
  // (app/layout.tsx) fired the raw marker text, and a second /leave-only client component fired the
  // translated sentence. Two toasts, one submission. The marker is gone: this now carries the already-
  // LOCALISED message, the house convention every other redirect here follows (ToastFromQuery renders the
  // raw query string, so never pass an i18n key), leaving exactly one emitter and the right words in it.
  //
  // c7655244 — an application for oneself offers a link to Approval Status, where it now waits (components/ui/toast-trigger.tsx
  // knows the destination by name; its words come along already translated). One filed for somebody else does not: that
  // list shows the signed-in person's own applications only.
  const [tToast, tNav] = await Promise.all([getTranslations('leave'), getTranslations('nav')]);
  const done = encodeURIComponent(tToast('submittedToast'))
    + (refusedOnBehalf ? '' : `&toastLink=leaveApprovalStatus&toastLinkLabel=${encodeURIComponent(tNav('leaveApprovalStatus'))}`);
  if (inlineErrors) return {redirectTo:withLeaveEmploymentContext(`/leave${warnQuery}${warnQuery ? '&' : '?'}toast=${done}`,selectedOwnReturnId)};
  redirect(withLeaveEmploymentContext(`/leave${warnQuery}${warnQuery ? '&' : '?'}toast=${done}`,selectedOwnReturnId));
}

// Partial Leave Cancellation (ADR-0065): an employee gives back a SUBSET of an approved leave's dates. The
// checkboxes post one `cancelDate` value per ticked future working day. requestLeaveCancellation re-runs every
// gate server-side (subject-only, approved+full_day+non-EL+non-REPLACEMENT, per-date future, closed-period,
// pending-overlap) so a stale form can't slip a bad date through. Revalidate /leave, /approvals, /leave/tracker
// and / so the manager's inbox, the Leave Calendar and the dashboard's away count all pick up the new request.
export async function requestLeaveCancellationAction(formData: FormData) {
  const session = await getSession();
  const leaveRequestId = String(formData.get('leaveRequestId'));
  const cancelDates = formData.getAll('cancelDate').map((d) => String(d)).filter(Boolean);
  const reason = String(formData.get('reason') ?? '').trim() || undefined;
  let result: Awaited<ReturnType<typeof requestLeaveCancellation>> | undefined;
  try {
    // R5 Build #2 (Fix B): pass MYT "today" so the per-date "hasn't started yet" gate uses Malaysia time
    // (mirrors requestLeaveAction). Import already present at the top of this file.
    result = await requestLeaveCancellation(session, { leaveRequestId, cancelDates, reason, today: todayInKualaLumpur() });
  } catch (e) {
    // r301 (83511d3b): every refusal now says exactly why — localizeLeaveError maps each one to its own message.
    redirect(leaveSelfReturnUrl(formData, 'error', await localizeLeaveError(e)));
  }
  revalidatePath('/leave');
  revalidatePath('/approvals');
  revalidatePath('/'); // the dashboard's Team Away Today count
  revalidatePath('/leave/tracker'); // a00c4f64 — the calendar itself lives here now
  // r301 (83511d3b) — approved automatically by the leave type setting: the days are already back.
  if (result?.status === 'approved') redirect(leaveSelfReturnUrl(formData, 'toast', 'cancellationApproved'));
  redirect(leaveSelfReturnUrl(formData, 'toast', 'cancellationRequested'));
}

// HR Admin Leave Cancellation on behalf of an employee (feedback 22e68ff0). Immediate, no approval workflow:
// adminCancelLeave re-runs every gate server-side (HR-only, self-ban, pending|approved status, approved-
// REPLACEMENT block, closed-payroll block) so a stale form can't slip through. The `back` field lands the
// caller back where they started — '/leave/tracker' from the calendar, '/leave' from Leave Management — with the
// record list refreshed. We pass the real HR actor via cancelledByEmploymentId (deciderEmploymentId pattern).
export async function adminCancelLeaveAction(formData: FormData) {
  const session = await getSession();
  const leaveRequestId = String(formData.get('leaveRequestId'));
  const reason = String(formData.get('reason') ?? '').trim() || undefined;
  // Whitelist the return surface so a crafted form can't redirect off-app. fe3eb141 adds Employee
  // Leave Records, which selects its employee via `?emp=` — that id is carried back (re-validated as
  // a uuid here, never interpolated raw) so cancelling does not silently jump to another employee.
  const backRaw = String(formData.get('back') ?? '');
  const backEmp = String(formData.get('backEmp') ?? '');
  let back: string;
  // a00c4f64: the calendar's return surface is '/leave/tracker', not '/' — the dashboard no longer
  // renders it. An old form still posting '/' falls through to '/leave', which is a real page.
  if (backRaw === '/leave/tracker') back = '/leave/tracker?calendar=1';
  else if (backRaw === '/leave/employee-records') {
    back = /^[0-9a-f-]{36}$/i.test(backEmp)
      ? `/leave/employee-records?emp=${encodeURIComponent(backEmp)}`
      : '/leave/employee-records';
  } else back = '/leave';
  const withParam = (kv: string) => `${back}${back.includes('?') ? '&' : '?'}${kv}`;
  try {
    const me = await myEmployment(session);
    await adminCancelLeave(session, { leaveRequestId, reason, cancelledByEmploymentId: me?.employmentId });
  } catch (e) {
    redirect(withParam(`error=${encodeURIComponent(await localizeLeaveError(e))}`));
  }
  revalidatePath('/leave');
  revalidatePath('/leave/employee-records');
  revalidatePath('/approvals');
  revalidatePath('/'); // the dashboard's Team Away Today count
  revalidatePath('/leave/tracker'); // a00c4f64 — the calendar itself lives here now
  redirect(withParam('toast=adminCancelled'));
}

// Edit / cancel own leave by status (item c9a19e34): an employee edits or withdraws their OWN PENDING leave
// from the Leave Application History on /leave. Both re-run every gate server-side (subject-only + status='pending'). The
// listLeaveTypes lookup supplies the localized type name for any validation error message.
export async function editLeaveAction(formData: FormData) {
  const session = await getSession();
  const leaveTypeId = String(formData.get('leaveTypeId'));
  const durationType = String(formData.get('durationType') || 'full_day') as LeaveDurationType;
  const fromTime = String(formData.get('fromTime') ?? '').trim();
  const toTime = String(formData.get('toTime') ?? '').trim();
  try {
    await editLeaveRequest(session, {
      leaveRequestId: String(formData.get('leaveRequestId')),
      leaveTypeId,
      startDate: String(formData.get('startDate')),
      endDate: String(formData.get('endDate')),
      // f03e1456 — a listed reason, the recorded reason kept as it is, or the typed box as before.
      ...leaveReasonFromForm(formData),
      employeeRemark: (formData.get('employeeRemark') as string) || undefined,
      durationType,
      // b19e17cd — set, changed or removed (the Edit dialog always posts the two fields).
      halfDayEdge: halfDayEdgeFromForm(formData),
      fromTime: durationType === 'hourly' && fromTime !== '' ? fromTime : undefined,
      toTime: durationType === 'hourly' && toTime !== '' ? toTime : undefined,
      today: todayInKualaLumpur(),
    });
  } catch (e) {
    const locale = await getLocale();
    // a32e894e — inactive types too: an application of one can still be changed, and a refusal must name its type.
    const types = await listLeaveTypes(session, { locale, includeArchived: true });
    const selected = types.find((t) => t.id === leaveTypeId);
    redirect(leaveSelfReturnUrl(formData, 'error', await localizeLeaveError(e, selected?.name)));
  }
  revalidatePath('/leave');
  redirect(leaveSelfReturnUrl(formData, 'toast', (await getTranslations('leave'))('updatedToast')));
}

export async function cancelOwnLeaveAction(formData: FormData) {
  const session = await getSession();
  const leaveRequestId = String(formData.get('leaveRequestId'));
  try {
    await cancelOwnLeave(session, { leaveRequestId });
  } catch (e) {
    redirect(leaveSelfReturnUrl(formData, 'error', await localizeLeaveError(e)));
  }
  revalidatePath('/leave');
  revalidatePath('/approvals');
  revalidatePath('/leave/tracker'); // a00c4f64 — this action is also posted from the calendar's pills
  redirect(leaveSelfReturnUrl(formData, 'toast', (await getTranslations('leave'))('withdrawnToast')));
}

// Item r80 (Request subsection on Employee Details): `decideLeaveAction` used to live here — the Leave
// page's OWN approve/reject path, from the era when /leave rendered inline decide buttons. Consultant
// feedback #8/#10 removed those buttons (see the header comment on app/leave/page.tsx: "approvals live in
// the Approvals inbox"), but left this exported server action behind with no caller anywhere in the repo.
// Because every export of a 'use server' module is a callable endpoint, that vestige was still a second
// way IN to the leave decision — exactly the duplication the reporter asked to end. It is gone; leave is
// approved and rejected ONLY through Approval Items (app/approvals/actions.ts → core/leave decideLeave,
// single and bulk). Nothing else moved: the Requests table this page still carries has never held an
// approve or reject control — see the enumeration recorded in test/leave-requests-not-approvals.test.ts.

/**
 * 3fb1a611 (r299) · the kind of day a date worked is for the signed-in employee, for the chip beside each date
 * on the Leave Credit request form. Best-effort (null on anything unexpected) and never the control — the
 * submit action's service refuses an ordinary working day regardless.
 */
export async function leaveCreditDayKindAction(
  workedDate: string,
): Promise<'workday' | 'rest_day' | 'off_day' | 'holiday' | null> {
  const session = await getSession();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workedDate)) return null;
  try {
    const me = await myEmployment(session);
    if (!me) return null;
    return await workedDayKindForEmployment(session, me.employmentId, workedDate);
  } catch {
    return null;
  }
}

/**
 * r336 cbfa8b0b · Section B's four read-only facts for one date — the scheduled shift end, the actual
 * clock-out and the measured extended minutes the row's credit is derived from.
 *
 * Best-effort (null on anything unexpected) and NEVER the control, exactly like `leaveCreditDayKindAction`
 * above: the submit action's service re-resolves all of it, and the approval re-resolves it again against
 * the live attendance row. What this is for is that the employee sees the day's real times before they
 * type a window, rather than guessing and being refused after the round trip.
 */
export async function leaveCreditExtendedDayAction(workedDate: string): Promise<LeaveCreditExtendedDayView | null> {
  const session = await getSession();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workedDate)) return null;
  try {
    const me = await myEmployment(session);
    if (!me) return null;
    return await extendedHoursDayForEmployment(session, me.employmentId, workedDate);
  } catch {
    return null;
  }
}

/**
 * 296fc027 · Submit an employee replacement-leave request.
 *
 * The form posts one repeated field per worked-date row (`workedDate`, plus `days` OR `fromTime`/`toTime`
 * depending on the unit), which is the plain HTML shape — `getAll` zips them back into rows by INDEX. That
 * is safe here because every row renders all of its own inputs unconditionally for the chosen unit, so the
 * arrays are the same length by construction; a row with a blank date is dropped before zipping so a
 * half-filled row cannot shift the alignment of the ones after it.
 *
 * EVERY CONTROL IS THE SERVICE'S. This action validates nothing about eligibility, the employee-request
 * switch or the First Schedule floor — it shapes the form data and lets core/replacement-request.ts refuse
 * it. That is deliberate: an action is one POST away from being called directly, so a check here would be
 * a check that can be skipped.
 */
export async function submitReplacementLeaveRequestAction(formData: FormData) {
  const session = await getSession();
  const unit = String(formData.get('unit') ?? 'day') === 'hour' ? ('hour' as const) : ('day' as const);

  // ── r336 cbfa8b0b · TWO SECTIONS, TWO SETS OF FIELD NAMES ────────────────────────────────────────────
  // Section A posts `aWorkedDate` + `aDays`; Section B posts `bWorkedDate` + `bStart` + `bEnd`. They are
  // deliberately NOT one shared `workedDate` list: this zip is BY INDEX, and a shared list would be longer
  // than either section's own value list the moment both sections had rows, silently shifting every row
  // after the first onto the wrong days or the wrong window. With separate names each array is the same
  // length as its own section's rows by construction, which is the property the zip needs.
  //
  // THE LEGACY NAMES ARE STILL READ, and that is not dead code: `workedDate`/`days`/`fromTime`/`toTime` are
  // what the pre-r336 form posted, and a browser holding a cached page would otherwise post a request this
  // action silently read as empty. They map to Section A with NO `sourceType`, which is exactly what the
  // service calls a legacy line (migration 0487's header).
  const aDates = formData.getAll('aWorkedDate').map(String);
  const aDays = formData.getAll('aDays').map(String);
  const bDates = formData.getAll('bWorkedDate').map(String);
  const bStarts = formData.getAll('bStart').map(String);
  const bEnds = formData.getAll('bEnd').map(String);
  const legacyDates = formData.getAll('workedDate').map(String);
  const legacyDays = formData.getAll('days').map(String);
  const legacyFrom = formData.getAll('fromTime').map(String);
  const legacyTo = formData.getAll('toTime').map(String);

  const lines: ReplacementRequestLineInput[] = [
    ...aDates.map((workedDate, i) => ({
      workedDate: workedDate.trim(),
      days: Number(aDays[i] ?? 0),
      sourceType: 'non_working_day' as const,
    })),
    ...bDates.map((workedDate, i) => ({
      workedDate: workedDate.trim(),
      // The claimed window. The CREDIT is not posted at all — the service derives it from the attendance
      // record, so there is no figure here for a client to get wrong or to lie about.
      fromTime: (bStarts[i] ?? '').trim(),
      toTime: (bEnds[i] ?? '').trim(),
      sourceType: 'extended_hours' as const,
    })),
    ...legacyDates.map((workedDate, i) => ({
      workedDate: workedDate.trim(),
      days: unit === 'day' ? Number(legacyDays[i] ?? 0) : undefined,
      fromTime: unit === 'hour' ? (legacyFrom[i] ?? '').trim() : undefined,
      toTime: unit === 'hour' ? (legacyTo[i] ?? '').trim() : undefined,
    })),
  ].filter((l) => l.workedDate !== '');

  try {
    const employmentId = (await myEmployment(session))?.employmentId;
    if (!employmentId) throw new Error('No employment on record for this account.');
    await submitReplacementLeaveRequest(session, {
      employmentId,
      leaveTypeId: String(formData.get('leaveTypeId') ?? '') || null,
      unit,
      lines,
      reason: String(formData.get('reason') ?? '').trim() || undefined,
      firstScheduleConsent: formData.get('firstScheduleConsent') === 'on',
      today: todayInKualaLumpur(),
    });
  } catch (e) {
    redirect(`/leave/credit?error=${encodeURIComponent(publicErrorMessage(e))}`);
  }
  revalidatePath('/leave');
  const t = await getTranslations('replacementRequest');
  redirect(`/leave/credit?toast=${encodeURIComponent(t('submittedToast'))}`);
}

/**
 * 296fc027 · Decide one (line-manager approval only — `assertCanDecide`, never the multi-level chain).
 * Approving here is what MINTS the credits, with the expiry counted from this moment.
 *
 * 5ff7daff GAVE IT A CALLER. Until this round it had none — it was written, tested and deployed with no
 * screen anywhere reaching it, which is why production held zero replacement-leave credits. The approver's
 * queue on /approvals is that caller, so the action now has to land back where the decision was made.
 *
 * `returnTo` IS READ BY VALUE, NOT BY PRESENCE (AGENTS.md rule 17). The approvals forms also post the
 * `category` and `sort` hidden fields that every decide form on that page carries, and hidden fields are
 * submitted whatever they contain — so branching on "is category present" would read an unfiltered inbox
 * (category='') as a My Leave submission. An explicit value is the only reading that cannot be wrong, and
 * anything else (including the field's absence) keeps the original /leave redirect exactly.
 */
export async function decideReplacementLeaveRequestAction(formData: FormData) {
  const session = await getSession();
  const requestId = String(formData.get('requestId') ?? '');
  const decision = String(formData.get('decision') ?? '') === 'approved' ? ('approved' as const) : ('rejected' as const);
  const toApprovals = String(formData.get('returnTo') ?? '') === 'approvals';
  // ADR 0181 decision 4: from an <ActionNavigateForm> the action returns where to go; the client navigates in-app and
  // re-reads the shell's approval facts, so the app frame is not drawn again. A plain form keeps the redirects below.
  const client = requestsClientNavigation(formData);
  const nav = {
    category: String(formData.get('category') || '') || undefined,
    sort: String(formData.get('sort') || '') || undefined,
  };
  try {
    await decideReplacementLeaveRequest(session, {
      requestId,
      decision,
      note: String(formData.get('note') ?? '').trim() || undefined,
    });
  } catch (e) {
    const message = publicErrorMessage(e);
    const failed = toApprovals ? approvalsReturnUrl({ ...nav, error: message }) : `/leave?error=${encodeURIComponent(message)}`;
    if (client) return { navigate: failed } satisfies ActionNavigation;
    redirect(failed);
  }
  if (client) {
    const tApprovals = await getTranslations('approvals');
    return {
      navigate: toApprovals
        ? approvalsReturnUrl({ ...nav, toast: tApprovals(decision === 'approved' ? 'replacementApproved' : 'replacementRejected') })
        : '/leave',
      refreshShellApprovals: true,
    } satisfies ActionNavigation;
  }
  // The employee's own My Leave card shows the pending figure, so it goes stale on every decision too.
  revalidatePath('/leave');
  if (toApprovals) {
    // Same shell refresh the other decide actions do (836118c4): the nav badge and the bell's Task count
    // are computed in the ROOT layout, so a page-only revalidate leaves both stale until a hard reload.
    revalidatePath('/approvals');
    revalidatePath('/', 'layout');
    // NAMED tApprovals, not t. `t` is already bound to the `replacementRequest` namespace earlier in this
    // file, and test/leave-i18n-key-resolution.test.ts resolves a key by mapping VARIABLE NAME → namespace.
    // A second `const t` here rebinds that name for the whole file, so the earlier `t('submittedToast')`
    // — correctly `replacementRequest.submittedToast`, which exists — was reported as the missing
    // `approvals.submittedToast`. The key was never missing; the identifier was shadowed. Adding the key
    // to `approvals` would have silenced a working guard with an entry no call site reads.
    const tApprovals = await getTranslations('approvals');
    redirect(approvalsReturnUrl({ ...nav, toast: tApprovals(decision === 'approved' ? 'replacementApproved' : 'replacementRejected') }));
  }
  redirect('/leave');
}
