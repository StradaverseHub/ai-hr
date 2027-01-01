/**
 * fe3eb141 — "Remove Duplicate Request Subsection from Employee Details Page".
 *
 * BUILT: the Cancel Leave action (plus the leave REFERENCE and a Status column) now live on
 * Employee Leave Records, placed to the right of Final Approval Date exactly as the reporter asked.
 *
 * HELD: the removal of the Requests subsection on /leave. It is NOT a duplicate of Employee Leave
 * Records, and this file is the executable evidence for that — the r75 `4b90e548` discipline, where
 * two subsections asked to be deleted turned out to hold the only switch for multi-step approval and
 * the only editor for escalation settings.
 *
 * What the Requests subsection holds that Employee Leave Records does NOT, enumerated:
 *
 *  1. IT IS THE ORG-WIDE REGISTER. Employee Leave Records is hard-narrowed to ONE employment
 *     (`employmentIds: [selected.employmentId]`), chosen from a picker. "Show me every pending leave
 *     across the group" has no other home. §2 asserts both shapes.
 *  2. EDIT A PENDING REQUEST (`EditLeaveDialog` → `editLeaveRequest`). Subject-only. GENUINELY LOST.
 *  3. WITHDRAW A PENDING REQUEST (`CancelLeaveDialog` → `cancelOwnLeave`). Subject-only. NOT LOST.
 *  4. GIVE BACK DATES ON APPROVED LEAVE (`CancelDatesDialog` → `requestLeaveCancellation`). NOT LOST.
 *
 *     CORRECTION (afd0a87c). This file used to claim that for an HR ADMIN the Requests table was "the
 *     ONLY place their own leave can be edited, withdrawn or partly given back". That was FALSE for 3
 *     and 4. components/planned-absences.tsx gates `cancelEligible` and `selfCancelEligible` on
 *     `personId === viewerPersonId` with NO admin exclusion — only `adminCancelEligible` carries a
 *     self-ban — and planned-absences-grid.tsx renders both dialogs off those flags for every viewer.
 *     So withdrawing and giving back your own leave both still work from the dashboard calendar,
 *     bounded only by its visible week/month window. Only 2 (edit a pending request) is truly homeless
 *     for an admin, and withdraw-and-reapply is the workaround. Disclosed in the approved plan.
 *  5. ELEVEN FILTERS with no equivalent. GENUINELY LOST, disclosed and accepted.
 *  6. THE FILTERED EXPORT `/leave/export`. Its route is DELETED in the same change rather than left
 *     unreachable — an admin download nothing links to is worse than none.
 *
 * THE HOLD IS OVER. The reporter has asked plainly for the removal, with no relocation, and said they
 * will redesign Employee Leave Record separately. §3 below therefore inverts from "HELD, and here is what
 * it alone can do" into "REMOVED, and here is where each item now lives or that it is an accepted loss".
 *
 * Composition is asserted from SOURCE — the RSC pages cannot render in this suite (same precedent as
 * test/leave-inquiry-surfaces.test.ts). The gate helper is pure, so it is exercised directly.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEAVE_HISTORY_STATUS_BADGE } from '../components/leave/leave-history-cards';
import { LEVEL_KINDS } from '../lib/leave-approval-kinds';
import { canAdminCancelLeave, LEAVE_STATUS_PILL, LEAVE_STATUS_PILL_DEFAULT } from '../lib/leave-status';
import { approverKindLabelKey } from '../lib/my-leave-history';
import { leaveRequestSource } from './helpers/leave-request-source';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(root + rel, 'utf8');

const recordsPage = read('app/leave/employee-records/page.tsx');
const recordsExport = read('app/leave/employee-records/export/route.ts');
const leavePage = leaveRequestSource();
const ownHistory = read('components/leave/own-leave-history.tsx');
const leaveActionsSrc = read('app/leave/actions.ts');
const cancelDialog = read('components/leave/admin-cancel-leave-dialog.tsx');

const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;

// ── §1 BUILT: Cancel Leave on Employee Leave Records ───────────────────────────────────────────────
describe('§1 the Cancel Leave action now lives on Employee Leave Records', () => {
  it('renders the admin cancel dialog wired to the real server action', () => {
    expect(recordsPage).toContain('<AdminCancelLeaveDialog');
    expect(recordsPage).toContain('submitAction={adminCancelLeaveAction}');
    expect(recordsPage).toContain("back=\"/leave/employee-records\"");
  });

  it('places the action to the RIGHT of Final Approval Date, as specified', () => {
    // Column ORDER is the reporter's explicit instruction ("on the right side of the Final Approval
    // Date column"), so it is asserted as an order, not merely as presence.
    const finalApproval = recordsPage.indexOf("tInq('colFinalApproval')");
    const action = recordsPage.indexOf("t('colAction')");
    expect(finalApproval).toBeGreaterThan(-1);
    expect(action).toBeGreaterThan(finalApproval);
  });

  it('carries the selected employee back, so cancelling does not jump to someone else', () => {
    // /leave/employee-records picks its employee from ?emp=. A bare redirect would land on whoever
    // pickInquiryEmployee defaults to — a different person's records, right after a destructive act.
    expect(recordsPage).toContain('backEmp={selected?.employmentId}');
    expect(cancelDialog).toContain('name="backEmp"');
    expect(leaveActionsSrc).toContain("backRaw === '/leave/employee-records'");
    // Re-validated as a uuid server-side and never interpolated raw — the whitelist stays a whitelist.
    expect(leaveActionsSrc).toContain('/^[0-9a-f-]{36}$/i.test(backEmp)');
    expect(leaveActionsSrc).toContain('encodeURIComponent(backEmp)');
  });

  it('shows the outcome: both banners the redirect can produce', () => {
    expect(recordsPage).toContain("sp.toast === 'adminCancelled'");
    expect(recordsPage).toContain('{sp.error}');
    expect(leaveActionsSrc).toContain("withParam('toast=adminCancelled')");
    expect(leaveActionsSrc).toContain("revalidatePath('/leave/employee-records')");
  });

  it('answers the reporter’s question about the #reference: it is a real handle, so it is shown', () => {
    // listLeaveRequestsPage matches a uuid PREFIX in `q` (its `isRef` branch), so the id was already
    // searchable on this screen with nothing on screen to reveal it. It is now a column here and in
    // the export.
    expect(recordsPage).toContain('#{r.id.slice(0, 8)}');
    expect(recordsPage).toContain("t('filters.reference')");
    expect(recordsExport).toContain('`#${r.id.slice(0, 8)}`');
    expect(read('core/read.ts')).toContain('const isRef = !!refTerm');
  });

  it('renders a Status column, without which the missing button is unexplainable', () => {
    expect(recordsPage).toContain("sortableTh('status', t('filters.statusLabel'))");
    expect(recordsPage).toContain("t(`status.${r.status}`)");
    expect(recordsPage).toContain("t('cancelPendingBadge')");
  });

  it('the status pill palette has ONE definition, shared by both tables', () => {
    // Two screens describing the same records must not disagree about what "approved" looks like.
    // c507f512: the employee's own list is drawn on /leave itself now, so its badges are compared by value.
    expect(ownHistory).toContain('<LeaveHistoryCards entries={entries}');
    expect(recordsPage).toContain('LEAVE_STATUS_PILL');
    for (const s of ['pending', 'approved', 'rejected', 'partial']) {
      expect(LEAVE_STATUS_PILL[s]).toBeTruthy();
      expect(LEAVE_HISTORY_STATUS_BADGE[s], s).toBe(LEAVE_STATUS_PILL[s]);
    }
    expect(LEAVE_HISTORY_STATUS_BADGE.cancelled).toBe(LEAVE_STATUS_PILL_DEFAULT);
    // `cancelled` deliberately has no colour of its own and falls through to the muted default.
    expect(LEAVE_STATUS_PILL.cancelled).toBeUndefined();
    expect(LEAVE_STATUS_PILL_DEFAULT).toContain('muted');
  });

  it('renders Applied and Final Approval through the tenant timezone, not UTC', () => {
    // Both are INSTANTS. `toISOString().slice(0,10)` is UTC and this product runs at UTC+8, so the
    // previous rendering printed YESTERDAY between 00:00 and 08:00 MYT — on the very column this
    // item anchors its action to. Same class as r85's core/movement.ts fault.
    expect(recordsPage).toContain('todayInKualaLumpur(new Date(v))');
    expect(recordsPage).not.toContain("new Date(v).toISOString().slice(0, 10)");
    expect(recordsExport).toContain('todayInKualaLumpur(new Date(v))');
  });
});

// ── §2 the gate mirrors the service, and refuses what the service refuses ─────────────────────────
describe('§2 canAdminCancelLeave mirrors adminCancelLeave’s gates', () => {
  const row = (over: Partial<{ status: string; typeCode: string | null; personId: string | null }> = {}) => ({
    status: 'approved',
    typeCode: 'ANNUAL',
    personId: 'p-other',
    ...over,
  });

  it('offers the action on someone else’s pending or approved leave', () => {
    expect(canAdminCancelLeave(row({ status: 'pending' }), 'p-me')).toBe(true);
    expect(canAdminCancelLeave(row({ status: 'approved' }), 'p-me')).toBe(true);
  });

  it('never offers it on the viewer’s OWN row — the service self-bans below super_admin', () => {
    expect(canAdminCancelLeave(row({ personId: 'p-me' }), 'p-me')).toBe(false);
    // A viewer with no person (service account) is not the subject of anything.
    expect(canAdminCancelLeave(row(), null)).toBe(true);
  });

  it('never offers it on a decided row', () => {
    expect(canAdminCancelLeave(row({ status: 'rejected' }), 'p-me')).toBe(false);
    expect(canAdminCancelLeave(row({ status: 'cancelled' }), 'p-me')).toBe(false);
  });

  it('never offers it on APPROVED replacement leave — the register consume has no ledger inverse', () => {
    expect(canAdminCancelLeave(row({ status: 'approved', typeCode: 'REPLACEMENT' }), 'p-me')).toBe(false);
    // A PENDING replacement was never consumed, so it is cancellable — matching the service gate.
    expect(canAdminCancelLeave(row({ status: 'pending', typeCode: 'REPLACEMENT' }), 'p-me')).toBe(true);
  });

  it('the same four gates exist in the service, which stays the authority', () => {
    const src = read('core/leave.ts');
    expect(src).toContain('export async function adminCancelLeave');
    // The closed-payroll gate is a DB read and deliberately NOT mirrored in the pure helper: the
    // dialog surfaces that refusal as an error banner rather than hiding the button.
    const start = src.indexOf('export async function adminCancelLeave(');
    const end = src.indexOf('await applyLeavePayrollEffectsTx(tx, payrollHits', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    // Both whole-request cancellations ask payroll the same way, before they write anything.
    expect(src.slice(start, end)).toContain('const payrollHits = await lockPayrollForWholeCancellationTx(tx, req);');
    // a57a182b — what it writes is the one whole cancellation approved Sick Leave uses too.
    const writes = src.slice(start, end).indexOf('await cancelWholeLeaveTx(');
    expect(writes).toBeGreaterThan(-1);
    expect(src.slice(start, end).indexOf('lockPayrollForWholeCancellationTx')).toBeLessThan(writes);
    expect(src.slice(start, start + writes)).not.toMatch(/tx\s*\.(insert|update|delete)\(/);
    const wholeStart = src.indexOf('async function lockPayrollForWholeCancellationTx(');
    const wholeEnd = src.indexOf('\n}\n', wholeStart);
    expect(wholeStart).toBeGreaterThan(-1);
    expect(wholeEnd).toBeGreaterThan(wholeStart);
    // Only a request with no approved date may skip the question.
    expect(src.slice(wholeStart, wholeEnd)).toContain("if (req.status !== 'approved')");
    expect(src.slice(wholeStart, wholeEnd)).toContain('if (!firstApproved) return [];');
    expect(src.slice(wholeStart, wholeEnd)).toContain('return lockPayrollForLeaveCancellationTx(tx, req.id, date, [])');
    const adapterStart = src.indexOf('async function lockPayrollForLeaveCancellationTx(');
    const adapterEnd = src.indexOf('// ═', adapterStart);
    expect(adapterStart).toBeGreaterThan(-1);
    expect(adapterEnd).toBeGreaterThan(adapterStart);
    const adapter = src.slice(adapterStart, adapterEnd);
    expect(adapter).toContain('await lockPayrollForLeaveChangeTx(tx, {');
    expect(adapter).toContain("action: 'cancellation' | 'replacement' = 'cancellation'");
    expect(adapter).toContain('requestIds: [requestId], action,');
    expect(adapter).toContain('error instanceof LeavePayrollClosedError');
    expect(adapter).toContain('throw new LeaveCancellationPeriodClosedError(date)');
    expect(read('core/payroll-leave.ts')).toContain("(p.action === 'cancellation' || p.action === 'paid_setting' || p.action === 'replacement') && hits.some(hit => hit.status === 'closed')");
    expect(recordsPage).toContain('canAdminCancelLeave(r, session.personId)');
  });
});

// ── §3 REMOVED: where each capability went, or that its loss was accepted ─────────────────────────
describe('§3 the Requests subsection is REMOVED — where each of its six capabilities went', () => {
  it('1. 23e87eef restores authorized All/single inquiry separately; own History stays self-scoped', () => {
    // The later approved All employees request supersedes the old per-employee-only inquiry policy.
    // The /leave Requests subsection remains removed and is not reinstated by this separate surface.
    expect(recordsPage).toContain('await scopedAdmin()');
    // e066cf54f reads the authorized context and its records in ONE admitted read-only snapshot
    // (docs/adr/2026-11-07-leave-inquiry-presentation-read-frame.md); the records reader is still
    // handed that freshly resolved scope, never a wider employee source. Same repair as 21ed4f8c0.
    expect(recordsPage).toContain('await leaveInquirySnapshot(session,scopeIds,query,async(tx,scope)');
    // ADR 0181 Phase 4 (PR 327): the screen pages by key; it hands the same freshly resolved scope to the
    // keyset reader, whose rules are pinned below alongside the OFFSET reader the export keeps.
    expect(recordsPage).toContain('inquiry:scope,result:await leaveInquiryRecordsKeysetPageTx(tx,session,scope,query,keyset),');
    expect(recordsPage).not.toContain('leaveInquiryRecordsPageTx(');
    expect(recordsPage).not.toContain('selectInquiryEmployee(');
    const owner = read('core/leave-inquiry.ts');
    // The snapshot resolves the SAME authorized All/single context the page previously read separately.
    const snapshotFrom = owner.indexOf('export async function leaveInquirySnapshot<T>(');
    const snapshotTo = owner.indexOf('export async function leaveInquirySnapshotForContext<T>(', snapshotFrom);
    expect(snapshotFrom, 'admitted inquiry snapshot owner exists').toBeGreaterThan(-1);
    expect(snapshotTo, 'admitted inquiry snapshot owner has a closing boundary').toBeGreaterThan(snapshotFrom);
    expect(owner.slice(snapshotFrom, snapshotTo)).toContain('read(tx, await leaveInquiryContextTx(tx,session,ids,captured,ctx,selectionOnly))');
    const keysetFrom = owner.indexOf('export async function leaveInquiryRecordsKeysetPageTx(');
    const keysetTo = owner.indexOf('function checkWindow(', keysetFrom);
    expect(keysetFrom, 'keyset records reader starts').toBeGreaterThan(-1);
    expect(keysetTo, 'keyset records reader ends').toBeGreaterThan(keysetFrom);
    const keysetReader = owner.slice(keysetFrom, keysetTo);
    expect(keysetReader).toContain('scope = authorizedScope(ctx, scope, query)');
    expect(keysetReader).toContain('if(verified!.tx!==tx)throw new InquiryQueryError(\'Forbidden\')');
    expect(keysetReader).toContain('await assertInquiryPrincipalTx(tx,verified!.session)');
    expect(keysetReader).toContain('if (!scope.companyIds.length) return { rows: [], total: { count: 0, capped: false }');
    expect(keysetReader).toContain('companyIds: scope.companyIds, employmentIds: scope.selected ? [scope.selected.employmentId] : undefined');
    const from = owner.indexOf('export async function leaveInquiryRecordsPageTx(');
    const to = owner.indexOf('function checkWindow(', from);
    expect(from, 'canonical records reader starts').toBeGreaterThan(-1);
    expect(to, 'canonical records reader ends').toBeGreaterThan(from);
    const projection = owner.slice(from, to);
    expect(projection).toContain('scope = authorizedScope(ctx, scope, query)');
    expect(projection).toContain('if (!scope.companyIds.length) return { rows: [], total: 0 }');
    expect(projection).toContain('companyIds: scope.companyIds, employmentIds: scope.selected ? [scope.selected.employmentId] : undefined');
    // The Leave Application History remains a subject-only projection. c507f512: its reads are core/own-leave-screens.ts,
    // every one narrowed to the viewer's own employments.
    const ownRead = read('core/own-leave-screens.ts');
    const listRead = ownRead.slice(ownRead.indexOf('export function ownLeaveRequestList('));
    expect(listRead).toContain('const filter = { employmentIds, leaveTypeIds:');
    expect(listRead).toMatch(/listLeaveRequestsKeysetPageTx\(\s*tx, ctx,\s*\{ \.\.\.filter,/);
    expect(listRead).toContain('countLeaveRequestsByStatusTx(tx, { ...filter,');
    expect(listRead).toContain('listLeaveRequestsPageTx(tx, ctx, { employmentIds, ids: [q.openId],');
    expect(listRead).not.toContain('companyIds');
  });

  it('2. an admin edits their OWN pending request on Leave Request again, and nobody else\'s on Employee Leave Records', () => {
    // UPDATED BY c507f512 revision 5 (decision D1). From afd0a87c until December 2026 this was the one real loss for an
    // administrator: the dialog survived, built from the viewer's own rows, but an early return kept them from the page
    // that shows it. The early return is for a viewer with no employee record only now. Employee Leave Records still
    // cannot stand in, because an admin there is never the subject.
    const from = ownHistory.indexOf('const entryOf');
    const to = ownHistory.indexOf('const entries = ',from);
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    expect(ownHistory.slice(from,to)).toContain('<EditLeaveDialog');
    expect(leavePage).toContain('if (me == null) {');
    // What EditLeaveDialog is built from is still the viewer's own rows.
    expect(ownHistory).toContain('const entries = list.rows.map(entryOf);');
    // The early return really does precede the read it fences off. c7655244: that read is on Approval Status, which
    // has its own early return.
    const statusPage = read('app/leave/approval-status/page.tsx');
    const guard = statusPage.indexOf('if (me == null) {');
    const load = statusPage.indexOf('loadOwnLeaveHistory({');
    expect(guard).toBeGreaterThan(-1);
    expect(load).toBeGreaterThan(guard);
    expect(recordsPage.includes('<EditLeaveDialog')).toBe(false);
    // The service is untouched — nothing about the ability was deleted, only the surface that reached it.
    expect(read('core/leave.ts')).toContain('export async function editLeaveRequest');
  });

  it('3-4. withdraw and give-back are NOT lost — the dashboard calendar already carries both', () => {
    // This is the claim the old header got wrong. Asserted at the surviving home so it cannot rot again.
    const absences = read('components/planned-absences.tsx');
    const grid = read('components/planned-absences-grid.tsx');
    // Neither self-service gate excludes an admin; only the admin-cancel one self-bans.
    expect(absences).toContain('const cancelEligible = (personId: string, l: Leave): boolean =>');
    expect(absences).toContain('const selfCancelEligible = (personId: string, l: Leave): boolean =>');
    expect(absences).toContain('(viewerPersonId == null || personId !== viewerPersonId) &&');
    // …and the grid renders both dialogs off those flags for every viewer.
    expect(grid).toContain('<CancelLeaveDialog');
    expect(grid).toContain('<CancelDatesDialog');
    // The services stay the authority and are untouched.
    const core = read('core/leave.ts');
    expect(core).toContain('export async function cancelOwnLeave');
    expect(core).toContain('export async function requestLeaveCancellation');
  });

  it('5. the eleven filters are an ACCEPTED LOSS — gone from /leave, never present on records', () => {
    for (const f of ["name: 'bu'", "name: 'loc'", "name: 'duration'", "name: 'appliedFrom'", "name: 'appliedTo'", "name: 'pendingWith'", "name: 'approvedBy'"]) {
      expect(leavePage.includes(f), `/leave should no longer have ${f}`).toBe(false);
      expect(recordsPage.includes(f), `records never had ${f}`).toBe(false);
    }
  });

  it('6. /leave/export is DELETED, not left orphaned', () => {
    expect(existsSync(root + 'app/leave/export/route.ts')).toBe(false);
    expect(leavePage).not.toContain('/leave/export?');
    // The surviving per-employee download is untouched.
    expect(existsSync(root + 'app/leave/employee-records/export/route.ts')).toBe(true);
  });
});

// ── §4 no new strings were invented; every key used already ships in six locales ──────────────────
describe('§4 i18n', () => {
  it('every key the new columns and banners use resolves in all six locales', () => {
    const leaveKeys = ['colAction', 'cancelPendingBadge', 'adminCancelledToast'];
    const filterKeys = ['reference', 'statusLabel'];
    const statusKeys = ['pending', 'approved', 'rejected', 'cancelled'];
    for (const loc of LOCALES) {
      const msgs = JSON.parse(read(`messages/${loc}.json`));
      for (const k of leaveKeys) {
        expect(String(msgs.leave?.[k] ?? '').trim(), `${loc}.leave.${k}`).not.toBe('');
      }
      for (const k of filterKeys) {
        expect(String(msgs.leave?.filters?.[k] ?? '').trim(), `${loc}.leave.filters.${k}`).not.toBe('');
      }
      for (const k of statusKeys) {
        expect(String(msgs.leave?.status?.[k] ?? '').trim(), `${loc}.leave.status.${k}`).not.toBe('');
      }
    }
  });

  it('the two COMPUTED keys resolve — check C of i18n-coverage cannot see them', () => {
    // `t(`status.${r.status}`)` and `t(`filters.stage.${kind}`)` are computed, so the
    // coverage guard's literal-key regex is blind to them. The value sets are closed and small:
    // the four leave statuses, and the two approver kinds the source narrows to before calling t().
    // bf9cab9e: every other kind is named by the workflow's own words, and none is printed as it is stored.
    for (const loc of LOCALES) {
      const leave = JSON.parse(read(`messages/${loc}.json`)).leave;
      for (const s of ['pending', 'approved', 'rejected', 'cancelled']) {
        expect(String(leave.status?.[s] ?? '').trim(), `${loc}.leave.status.${s}`).not.toBe('');
      }
      for (const k of ['direct_manager', 'hr_admin']) {
        expect(String(leave.filters?.stage?.[k] ?? '').trim(), `${loc}.leave.filters.stage.${k}`).not.toBe('');
      }
      for (const k of ['decidedByLine', 'pendingWithLine']) {
        expect(String(leave.filters?.[k] ?? ''), `${loc}.leave.filters.${k}`).toMatch(/\{(name|stage)\}/);
      }
    }
    // And the source really does narrow to those two before computing the key.
    expect(recordsPage).toContain("if (kind === 'direct_manager' || kind === 'hr_admin') return t(`filters.stage.${kind}`);");
    // bf9cab9e: a level that asks everybody at once waits for several kinds, so the row names all of them.
    expect(recordsPage.match(/openStepKinds/g), 'the stored kinds are only ever asked for their names').toHaveLength(2);
    expect(recordsPage.match(/stageNames\(r\.openStepKinds\)/g)).toHaveLength(2);
    expect(recordsPage).not.toContain('currentStepKind');
    for (const loc of LOCALES) {
      const words = JSON.parse(read(`messages/${loc}.json`)).leaveApproval;
      for (const kind of LEVEL_KINDS) expect(String(words[approverKindLabelKey(kind)!] ?? '').trim(), `${loc} ${kind}`).not.toBe('');
    }
  });
});
