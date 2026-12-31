/**
 * My Absence layout restoration (feedback 56a0deb9) + Leave History card redesign (feedback 657962ec)
 * — static-source guard.
 *
 * 56a0deb9 pinned the restored /leave layout; 657962ec re-pins the SELF-SERVICE history half of it:
 *   1. the detailed Current Balance card folds behind its header (CollapsibleCardSection — CLOSED by
 *      default, cookie-persisted, SSR-read so the first paint is correct);
 *   2. the pre-R54 secondary-type "Other leave" grouped panels (Family & Personal / Education / Other)
 *      are restored, each row keeping its View Breakdown side-sheet link;
 *   3. for the SELF-SERVICE view the breakdown card and the leave history sit side by side
 *      (grid lg:grid-cols-2, stacking on small screens) — the history now a COMPACT CARD list
 *      (657962ec): each record a card with type / date range / duration / status badge and a
 *      "View details" trigger opening a slide-out panel that carries the session, stage, per-date
 *      outcomes, document link and the Edit / Cancel / Cancel-dates actions. Cards order newest first
 *      by leave start date; both columns share an equal-height lg cap and scroll within themselves.
 *      HR admins keep the full-width sortable/paginated table.
 * NO leave business logic changes: balances, breakdown calculations, history records, filters, search
 * and permissions all flow from the same reads/actions as before.
 *
 * DB-free source guard (precedent: test/my-absence-nav.test.ts): the RSC page can't render in this
 * suite, so the fold wiring, the restored section, the card/panel split and the i18n keys are asserted
 * statically.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { leaveRequestSource } from './helpers/leave-request-source';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(root + rel, 'utf8');

const leavePage = leaveRequestSource();
// c7655244 — the Leave Application History's own screen, Leave › Approval Status.
const statusPage = read('app/leave/approval-status/page.tsx');
const ownHistory = read('components/leave/own-leave-history.tsx');
const groupsCmp = read('components/leave/secondary-leave-groups.tsx');
const section = read('components/collapsible-card-section.tsx');
const historyCmp = read('components/leave/leave-history-cards.tsx');
const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;

/**
 * Where the self-service render branch ends.
 *
 * This used to be ADMIN_MARKER = '{admin && (' — the opening guard of the HR-admin inquiry surface, which
 * was the last thing on the page. 388e53c2 MOVED that surface to app/leave/tracker/page.tsx, so there is
 * no `{admin && (` left to slice at and this file had to be rewritten rather than repointed.
 *
 * ITS INTENT IS UNCHANGED and is worth restating, because it is the reason a bare `leavePage.includes()`
 * is not good enough here: 56a0deb9 split this page by role, and every assertion below is about the
 * SELF-SERVICE half specifically. A slice that silently became the whole file would pass on markup from
 * the wrong branch. So the boundary is now the comment that closes the self-service pairing, and the
 * marker's presence is asserted before anything is sliced with it.
 */
// r378 moved the own history to a page of its own; c507f512 brought it back to /leave, as a component the page draws
// in its own boundary; c7655244 gave it its own screen again, Approval Status, which draws the same component. Its markup
// is the last return of components/leave/own-leave-history.tsx.
const selfBranch = () => {
  const from = ownHistory.indexOf('<Card className="space-y-4 p-4" data-tour="leave-requests">');
  expect(from).toBeGreaterThan(-1);
  expect(statusPage).toContain('<OwnLeaveHistory');
  expect(leavePage).not.toContain('<OwnLeaveHistory');
  expect(leavePage).not.toContain('data-tour="leave-requests"');
  return ownHistory.slice(from);
};
const entriesBuilder = () => {
  const from = ownHistory.indexOf('const entryOf');
  const to = ownHistory.indexOf('const entries = ', from);
  expect(from).toBeGreaterThan(-1);
  expect(to).toBeGreaterThan(from);
  return ownHistory.slice(from, to);
};

// ── UPDATED BY r302 (board 6c9802c9) ──────────────────────────────────────────────────────────────────────────
// The approved My Leave dashboard plan REVERSES three of 56a0deb9's decisions pinned in this file: "The My
// balances card and the Other leave types card are removed", the history goes "across the full width" (no
// two-column pairing), and "The 'As at' date on the old My balances table is replaced by the Year selector".
// Each case below that pinned one of those now pins its reversal — the card, its cookie and its As-at form are
// ABSENT, and what replaced them is present — rather than being deleted. The cases about things this item did
// not change (the fold component, the short page, the shipped keys, the history builder) are untouched.
describe('56a0deb9 §1: the Current Balance card is collapsible, closed by default, cookie-persisted', () => {
  it('r302: the collapsible My balances card is GONE — no fold, no cookie, no As-at form, no table', () => {
    expect(leavePage.includes("const BALANCE_OPEN_COOKIE = 'leave_balance_open'")).toBe(false);
    expect(leavePage).not.toContain('<CollapsibleCardSection');
    expect(leavePage).not.toContain("title={t('myBalancesTitle')}");
    expect(leavePage).not.toContain('name="asOf"');
    expect(leavePage).not.toContain('<LeaveBalanceTable');
    // What replaced it: the always-open dashboard card, and the Year selector in the header.
    expect(leavePage).toContain(": t('myLeave.dashboardTitle')}</h2>");
    expect(leavePage).toContain('name="leaveYear"');
  });

  it('r302: nothing on /leave reads a cookie any more (the fold state went with the card)', () => {
    expect(leavePage).not.toMatch(/await cookies\(\)/);
    expect(leavePage).not.toContain('BALANCE_OPEN_COOKIE');
  });

  it('keeps the leave-balance tour anchor on the Card (summary bar stays visible when closed)', () => {
    expect(leavePage.includes('data-tour="leave-balance"')).toBe(true);
    // The shared fold component persists the choice per browser (cookie write on toggle).
    expect(section).toMatch(/document\.cookie/);
    expect(section).toMatch(/path=\/; max-age=31536000; samesite=lax/);
  });

  it('ships the toggle label in every locale', () => {
    for (const loc of LOCALES) {
      const msgs = JSON.parse(read(`messages/${loc}.json`)) as Record<string, Record<string, unknown>>;
      expect(msgs.leave.balancesToggle, `${loc} leave.balancesToggle`).toBeTruthy();
    }
  });

  it('388e53c2: the short page ships in every locale, and neither string takes ICU arguments', () => {
    // This page calls getTranslations FIVE times, so i18n-coverage check C skips it entirely — a typo in
    // either key would otherwise ship green and paint its own key path on the screen. Both are called with
    // NO arguments, so a stray {brace} throws FORMATTING_ERROR at render, which no gate step catches.
    for (const loc of LOCALES) {
      const m = JSON.parse(read(`messages/${loc}.json`)) as Record<string, Record<string, string>>;
      const notLinked = m.me.notLinked;
      const moved = m.leave.inquiryMovedToTracker;
      expect(notLinked, `${loc} me.notLinked`).toBeTruthy();
      expect(moved, `${loc} leave.inquiryMovedToTracker`).toBeTruthy();
      expect(m.leave.myAbsenceTitle, `${loc} leave.myAbsenceTitle`).toBeTruthy();
      // c507f512 revision 5 — the line under an administrator's title: the menu row's own name inside the one link.
      expect(m.leave.ownLeaveOnly, `${loc} leave.ownLeaveOnly`).toMatch(/<link>\{tracker\}<\/link>/);
      for (const [k, v] of [
        ['me.notLinked', notLinked],
        ['leave.inquiryMovedToTracker', moved],
        ['leave.myAbsenceTitle', m.leave.myAbsenceTitle],
      ] as const) {
        expect(String(v), `${loc} ${k}: unexpected ICU argument`).not.toMatch(/[{}]/);
      }
    }
  });
});

describe('56a0deb9 §2: the secondary-type "Other leave" breakdown section is restored', () => {
  it('r302: placement is ORDER now — Primary before Secondary, Secondary by its lib/leave-groups group', () => {
    // The "Other leave types" card is removed; every type sits in the one dashboard, ordered on the server.
    const myLeave = read('core/my-leave.ts');
    expect(myLeave).toMatch(/import \{ PRIMARY_CODES, SECONDARY_GROUPS, resolveSecondaryGroup \} from '\.\.\/lib\/leave-groups'/);
    expect(myLeave).toContain("(a.placement === 'primary' ? 0 : 1) - (b.placement === 'primary' ? 0 : 1)");
    expect(myLeave).toContain('resolveSecondaryGroup(c.code)');
    expect(leavePage).not.toContain('secondaryGroups');
  });

  it('r302: the Other leave types card is GONE from /leave', () => {
    expect(leavePage.includes('<SecondaryLeaveGroups')).toBe(false);
    expect(leavePage.includes("heading={tMe('otherLeaveHeading')}")).toBe(false);
    expect(leavePage.includes('secondaryBreakdownCard')).toBe(false);
  });

  it('each dashboard card keeps the ESS-gated figures + the breakdown side-sheet on /leave', () => {
    const dashboard = read('components/leave/my-leave-dashboard.tsx');
    // 1f6fd6d8's question — "does HR still show this employee ANY line of the Leave Summary" — still gates the
    // side-sheet, per card; the figures are gated on the server (core/my-leave.ts), so a hidden one never
    // reaches the island.
    expect(dashboard).toContain('essViewHasAnyVisibleRow(c.essView)');
    expect(dashboard).toContain('<LeaveDetailsPanel');
    expect(dashboard).toContain('action="/leave"');
    expect(dashboard).toContain('applyEssConfig');
    expect(dashboard).toContain('DAY_DASH');
  });

  it('the component reproduces the old grouped-panel markup (open details per group, visual chip, dash for hidden)', () => {
    expect(groupsCmp).toMatch(/<details key=\{group\}[^>]*open>/);
    expect(groupsCmp).toMatch(/<summary/);
    expect(groupsCmp).toContain('leaveVisual({ color: b.color, icon: b.icon, code: b.code })');
    // REPOINTED by 4a1abc4a, not weakened. The claim is unchanged — a row shows the remaining figure at
    // 2dp and an ESS-HIDDEN one shows a DASH rather than a number — but the inline expression it was
    // written against became a call to the shared lib/day-format helper, whose null case IS that dash.
    // Checked here as the import plus the call, so the guard still fails if the dash behaviour is lost.
    expect(groupsCmp).toContain("from '@/lib/day-format'");
    expect(groupsCmp).toContain('{formatDays(b.remaining)}');
    expect(groupsCmp, 'no private toFixed beside the shared formatter').not.toContain('toFixed(');
    // Server-safe: no 'use client' (the RSC passes the side-sheet link in as a node).
    expect(groupsCmp.trimStart().startsWith("'use client'")).toBe(false);
  });

  it('the me-namespace keys it reuses still ship in every locale', () => {
    for (const loc of LOCALES) {
      const me = (JSON.parse(read(`messages/${loc}.json`)) as { me: Record<string, unknown> }).me;
      expect(me.otherLeaveHeading, `${loc} me.otherLeaveHeading`).toBeTruthy();
      const groups = me.leaveGroups as Record<string, unknown>;
      for (const g of ['family_personal', 'education', 'other']) {
        expect(groups?.[g], `${loc} me.leaveGroups.${g}`).toBeTruthy();
      }
    }
  });
});

describe('56a0deb9 §3: breakdown + history side by side for self-service; admin keeps the table', () => {
  it('c7655244: the history runs across the FULL width of Approval Status; Leave Request is the dashboard, the way to Approval Status, then Upcoming Leave', () => {
    const self = selfBranch();
    expect(self).not.toContain('lg:grid-cols-2');
    expect(self).not.toContain('secondaryBreakdownCard');
    expect(self).toContain('data-tour="leave-requests"');
    expect(statusPage.indexOf('<OwnLeaveHistory\n')).toBeGreaterThan(-1);
    // Leave Request, top to bottom: the dashboard (My Leave Balance is the first thing) → the line → Upcoming Leave.
    // UPDATED BY 8c6b510b: the screen draws what the page hands it between its two cards, and that is this line.
    const screen = read('app/leave/leave-request-screen.tsx');
    const dashAt = screen.indexOf('data-tour="me-leave"');
    const lineAt = screen.indexOf('{betweenCards}');
    const upcomingAt = screen.indexOf("{t('myLeave.upcomingTitle')}");
    const page = read('app/leave/page.tsx');
    expect(page.indexOf('data-testid="leave-approval-status-line"')).toBeGreaterThan(page.indexOf('betweenCards: '));
    expect(page.indexOf('betweenCards: ')).toBeGreaterThan(-1);
    expect(dashAt).toBeGreaterThan(-1);
    expect(lineAt).toBeGreaterThan(dashAt);
    expect(upcomingAt).toBeGreaterThan(lineAt);
  });

  it('the self-service history keeps every ported affordance — now via the card entries builder', () => {
    const builder = entriesBuilder();
    for (const kept of [
      "tMe('leaveStatus.partiallyApproved')", // partial badge
      // r302 — the pending stage line ("Manager review" / "HR review" for every other kind) is replaced by the
      // approver line (who, and at which level) and the step-by-step progress, labelled by the step's KIND.
      'approverLine(r, trail, cancellations.get(r.id), lineDeps)',
      'approvalProgress: approvalProgress(r, trail, cancellations.get(r.id), lineDeps)',
      "tMe('viewDocument')", // own attachment link
      "t('cancelPendingBadge')", // ADR-0065 give-back pill
      '<EditLeaveDialog',
      '<CancelLeaveDialog',
      '<CancelDatesDialog',
      '<LeaveDateOutcome',
    ]) {
      expect(builder.includes(kept), kept).toBe(true);
    }
    // c7655244 — "No leave applications found.", with the way to apply or Clear filters beside it.
    expect(ownHistory).toContain("t('approvalStatus.empty')");
    expect(selfBranch()).toContain('{emptyText}');
  });

  it('nothing on this page is about somebody else — an administrator has their own leave here (c507f512 revision 5)', () => {
    // INVERTED TWICE, and the second inversion is 388e53c2's. 56a0deb9 gave the admin the org-wide
    // sortable request table; afd0a87c removed it and left them the Employee Details listing; the
    // reporter then asked for that listing to open from Team Leave Tracker instead, because the sidebar
    // kept "My Leave" lit while they read somebody else's record. So NOTHING admin-facing is left here.
    for (const gone of [
      "sortableTh('name'",
      '<AdminCancelLeaveDialog',
      '<Pager',
      'pageState(pq, total, history.length)',
      'colSpan={7}',
      // The listing itself, and every fragment of it.
      '<LeaveInquiryNav',
      'inquiryPageWindow',
      'listEmployeesPage',
      'employeeFilterFields',
    ]) {
      expect(leavePage.includes(gone), `still on /leave: ${gone}`).toBe(false);
    }
    // UPDATED BY c507f512 revision 5 (decision D1): the short card is for a viewer with no employee profile only, and its
    // sentence is the one /me already shows. An administrator with a record gets the page, and the line under the title
    // says whose leave it is and where the others are.
    expect(leavePage).toContain('if (me == null) {');
    expect(leavePage).toContain("{tMe('notLinked')}</p>");
    expect(leavePage).toContain("t.rich('ownLeaveOnly', {");
    expect(leavePage).not.toContain('inquiryMovedToTracker');
    expect(leavePage).toContain("<h1 className=\"text-lg font-semibold\">{t('myAbsenceTitle')}</h1>");
  });

  it('AN UNLINKED ORDINARY ACCOUNT GETS THAT PAGE TOO — not empty cards and a dead button', () => {
    // The half of 388e53c2 that is a bug fix rather than a move. Every read on this page is keyed by
    // `me.employmentId`, so before this an unlinked employee saw empty balance cards, an empty history and
    // a live "+ Request Leave" button that could not work. The guard is `me == null` FIRST, so it catches
    // every viewer and not only administrators, and it is an early return so the reads never run.
    const guardAt = leavePage.indexOf('if (me == null) {');
    expect(guardAt, 'the short-page guard').toBeGreaterThan(-1);
    // …and it comes BEFORE the self-service reads it protects.
    // r302: the balance read is the per-year dashboard read now (it calls leaveBalances inside core/my-leave.ts).
    // UPDATED BY r397: the reads are made by ONE loader call (app/leave/my-leave-data.ts); the call comes after the
    // guard, and the loader holds the reads.
    expect(leavePage.indexOf('await loadMyLeave('), 'the loader call').toBeGreaterThan(guardAt);
    const loader = read('app/leave/my-leave-data.ts');
    for (const r of ['myLeaveDashboard(session', 'loadOwnUpcomingLeave({', 'listEmployees(session']) {
      expect(loader.indexOf(r), r).toBeGreaterThan(-1);
    }
  });

  it('8ec63139: the admin no longer gets their OWN breakdown card', () => {
    // The self-service branch still calls it; the admin-side call is gone (it was the third face of My
    // Balances on a page that stopped being about the viewer).
    expect(leavePage.includes('{admin && secondaryBreakdownCard()')).toBe(false);
    // r302: the breakdown card is gone for everyone. c507f512 revision 5: the dashboard that replaced it is one card for
    // every viewer, never a second one for administrators.
    expect(leavePage.split('<MyLeaveDashboard').length - 1).toBe(1);
    expect(leavePage).toContain('{dashboard && (');
    expect(leavePage).not.toMatch(/\{admin && [^}]*<MyLeaveDashboard/);
  });

  it('exactly one leave-requests tour anchor survives — the self-service card', () => {
    // afd0a87c — was 2 (one per role branch). The admin branch's anchor went with its table. The tour
    // step that targeted it is dropped from lib/module-tours.json in the same change, because `roles` is
    // an allow-list and cannot express "every viewer EXCEPT an admin"; leaving it would strand the step
    // on an anchor an admin never renders, and onboarding-tour.tsx retries 25 x 140ms before falling back
    // to a centred card — a ~3.5s dead pause.
    expect(ownHistory.split('data-tour="leave-requests"').length - 1).toBe(1);
    expect(leavePage).not.toContain('data-tour="leave-requests"');
    // c7655244 — the list is read on Approval Status, after its own short-page guard, and not on Leave Request at all.
    expect(leavePage).not.toContain('loadOwnLeaveHistory(');
    expect(statusPage.indexOf('if (me == null) {')).toBeGreaterThan(-1);
    expect(statusPage.indexOf('if (me == null) {')).toBeLessThan(statusPage.indexOf('loadOwnLeaveHistory({'));
    const tours = JSON.parse(read('lib/module-tours.json')) as { leave: { steps: { id: string }[] } };
    expect(tours.leave.steps.map((s) => s.id)).not.toContain('requests');
  });
});

describe('657962ec §1, as c507f512 leaves it: one row per application, by submission, twenty at a time', () => {
  it('replaces the dense list with the LeaveHistoryCards island fed by pre-built entries', () => {
    const self = selfBranch();
    // c507f512: no tabs and no count heading — the Status box carries the counts — and the entry a link opens.
    expect(self).toContain('<LeaveHistoryCards entries={entries} openEntry={openEntry} locale={locale} />');
    expect(self).toContain("{t('historyHeading')}");
    expect(ownHistory).toContain('const entries = list.rows.map(entryOf);');
    // The old heading pair is gone.
    expect(leavePage.includes("t('myRequestsTitle')")).toBe(false);
  });

  it('orders by SUBMISSION in the read itself, and reads the details of the shown rows as sets', () => {
    // UPDATED BY c507f512: the plan sorts by submission date, latest first, with Oldest First beside it, and pages by
    // twenty. The order is still made in SQL and nothing re-sorts a page in JavaScript.
    const read20 = read('core/own-leave-screens.ts');
    expect(read20).toContain("sort: 'applied', dir: q.oldestFirst ? 'asc' : 'desc'");
    expect(read20).toContain('export const OWN_LEAVE_PAGE_ROWS = 20;');
    expect(ownHistory).not.toMatch(/\.sort\(/);
    // ADR-0181 1.4: one set read for the rows on the page, never one per row. It was the five newest; the plan asks
    // for every row shown.
    expect(ownHistory).toContain('leaveRequestDateBreakdowns(session, ids(shown))');
    expect(ownHistory).not.toContain('leaveRequestDateBreakdown(session, r.id)');
  });

  it('the card face carries ONLY the essentials — actions, document link and outcomes are panel-only', () => {
    const from = historyCmp.indexOf('data-testid="leave-history-row"');
    const to = historyCmp.indexOf('<Drawer', from);
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    const cardPart = historyCmp.slice(from, to);
    expect(cardPart).toContain("t('applications.viewDetails')");
    expect(cardPart).toContain('statusLabel'); // status badge
    // The Duration column prints the day figure without the panel's "Duration:" prefix, and who it waits for is a
    // small line under the status (c507f512; it was a column of its own).
    expect(cardPart).toContain("duration(e, 'myLeave.daysValue')");
    expect(cardPart).toContain('e.approverLine');
    expect(cardPart).toContain('e.applicationId');
    for (const absent of ['.actions', '.dateOutcome', '.documentHref', '.stageLabel', '.cancelPendingLabel']) {
      expect(cardPart.includes(absent), `on card face: ${absent}`).toBe(false);
    }
  });

  it('the detail panel is a slide-out side-sheet carrying the full record + the relocated actions', () => {
    const panelPart = historyCmp.slice(historyCmp.indexOf('<Drawer'));
    // c507f512 — the shared, wider drawer (components/ui/drawer.tsx) instead of a private copy of the sheet.
    expect(historyCmp).toContain("import { Drawer } from '@/components/ui/drawer';");
    expect(historyCmp).not.toContain('@radix-ui/react-dialog');
    for (const kept of [
      "t('details.title')",
      "t('applications.applicationId')",
      "t('details.leaveType')",
      "t('details.duration')",
      "t('details.session')",
      "t('details.status')",
      "t('details.attachment')",
      // r302: the stage line became the approval progress, with the reason, the date submitted, a rejection's
      // reason and a cancellation's who and when beside it.
      'selected.approvalProgress',
      'selected.rejectionReason',
      'selected.cancellation',
      "t('myLeave.reason')",
      "t('myLeave.submitted')",
      'selected.cancelPendingLabel',
      'selected.documentHref',
      'selected.dateOutcome',
      'selected.actions',
    ]) {
      expect(panelPart.includes(kept), `in panel: ${kept}`).toBe(true);
    }
    // The RSC hands the panel the SAME action dialogs the old list rendered inline (same server actions).
    const builder = entriesBuilder();
    expect(builder).toContain('submitAction={editLeaveAction}');
    expect(builder).toContain('submitAction={cancelOwnLeaveAction}');
    expect(builder).toContain('submitAction={requestLeaveCancellationAction}');
  });

  it('r302: no equal-height column cap — there is one column, and the history is not capped inside it', () => {
    // The cap existed to keep two side-by-side columns level; with the pairing gone it would only clip the
    // history. The table scrolls sideways on its own at narrow widths instead (leave-history-cards.tsx).
    expect(leavePage).not.toContain('COLUMN_CAP');
    expect(selfBranch()).not.toContain('max-h-');
    expect(historyCmp).toContain('overflow-x-auto');
  });

  it('ships the card + detail-view keys in every locale', () => {
    for (const loc of LOCALES) {
      const leave = (JSON.parse(read(`messages/${loc}.json`)) as { leave: Record<string, unknown> }).leave;
      // c507f512 — the count heading went with the tabs; the counts are in the Status box.
      expect(leave.historyCount, `${loc} leave.historyCount removed`).toBeUndefined();
      expect(leave.historyHeading, `${loc} leave.historyHeading`).toBeTruthy();
      expect(leave.viewDetails, `${loc} leave.viewDetails`).toBeTruthy();
      // 4a1abc4a — the duration line no longer formats its own number. It takes `{v}` (the shared day
      // formatter's output) and, where the language distinguishes them, a `{cat}` plural category computed
      // at the SAME precision the figure is shown in. See lib/day-format.ts dayPluralCategory.
      expect(leave.durationLine, `${loc} leave.durationLine`).toContain('{v}');
      const details = leave.details as Record<string, unknown>;
      for (const k of ['title', 'leaveType', 'duration', 'session', 'status', 'attachment']) {
        expect(details?.[k], `${loc} leave.details.${k}`).toBeTruthy();
      }
      // The superseded heading key is gone everywhere.
      expect(leave.myRequestsTitle, `${loc} leave.myRequestsTitle removed`).toBeUndefined();
    }
  });
});
