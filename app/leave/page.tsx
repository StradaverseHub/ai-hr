// r397 — the page's reads, started together (app/leave/my-leave-data.ts documents each one and the graph).
import { loadMyLeave } from './my-leave-data';
import Link from 'next/link';
import { redirect,notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { isAdmin } from '@/lib/authz';
import { viewerEmployment } from '@/lib/viewer';
import { myOwnEmploymentSubjects } from '@/core/read';
// 5206539f — `leave.apply_on_behalf` is resolved by the SAME function requestLeave's own gate calls
// (the on-behalf permission read, asked in ./my-leave-data.ts since r397), so the selector below and the refusal in the
// service can never answer differently.
import { todayInKualaLumpur } from '@/core/leave';
// c7655244 — the Leave Application History left this page for Leave › Approval Status (/leave/approval-status). An address
// of this page that still asks for the list is forwarded there.
import { OWN_LEAVE_LIST_PATH, asksForOwnLeaveList, leaveHistoryRedirect, type OwnLeaveSearch } from '@/lib/own-leave-list';
import { Card, PageHeader } from '@/components/ui';
// 388e53c2 — the Employee Details listing, its left-side rail, its filter panel and the People status
// vocabulary all LEFT this page with the HR-admin inquiry surface. They live on app/leave/tracker/page.tsx
// now, which is the Team Leave Tracker row the reporter asked to enter them from. Nothing was deleted:
// the listing is the same code with its base path repointed. (Naming the moved components literally here
// would defeat the guards that assert none of them survived on this page — prose is not exempt.)
import { leaveApplyPrefill } from '@/lib/leave-apply-prefill';
// 8c6b510b — My Leave Balance, Apply Leave and Upcoming Leave: one screen, which Request on Behalf draws too.
import { leaveRequestScreen } from './leave-request-screen';
import { requestLeaveAction, previewLeaveApprovalFlowAction } from './actions';

// afd0a87c — LEAVE_STATUSES / LEAVE_DURATIONS / PENDING_STAGES were the whitelists for the retired
// request table's status, Days-column and "Pending with" filters. They narrowed a tampered query value to
// nothing before it could reach SQL; with no filter left to tamper with, they have no subject. The same
// vocabularies still live where the reads use them (core/read.ts listLeaveRequestsPage, ADR-0048).

// c7655244 · 12fbab87 — ONE COLUMN, IN THIS ORDER: the title, My Leave Balance with its Year and the Apply Leave button
// on its heading row, the line that leads to Approval Status, then Upcoming Leave. c507f512 had put the Leave Application
// History between the title and the balances; it is a screen of its own again, Leave › Approval Status
// (/leave/approval-status), and both /leave/history and an address here carrying the list's parameters open it. Asking
// for replacement credit is on its own screen, Replacement Credit Request (/leave/credit), with the reason it is not offered.

// Self-service Leave page (consultant feedback #8/#10): Balance + History + Apply only. Team
// availability lives on the Dashboard (the "Planned absences" timeline); approvals live in the
// Approvals inbox. So this page no longer carries the team-availability calendar, the status-filter
// chips, or inline approve/reject — keeping the employee/manager view focused on their own leave.
export default async function LeavePage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    // Partial Leave Cancellation (ADR-0065): success toast after a cancellation request is submitted.
    toast?: string;
    // Phase-B #15: non-blocking holiday-completeness warning surfaced after a request was created.
    warnHoliday?: string;
    loaded?: string;
    state?: string;
    year?: string;
    // afd0a87c — the org-wide request table's query contract (q / page / size / company / bu / dept / loc /
    // duration / type / status / from / to / appliedFrom / appliedTo / approvedBy / pendingWith / sort /
    // dir) is GONE with the table. Declaring params nothing reads would advertise a filter that silently
    // does nothing. A saved admin link carrying them still lands on this page — Next ignores unknown
    // search params — it simply arrives unfiltered, which is disclosed in the approved plan.
    //
    // 388e53c2 - `emp` and the `ed*` listing params went to app/leave/tracker/page.tsx WITH the Employee
    // Details listing that read them. Declaring a param nothing on this page reads would advertise a
    // filter that silently does nothing. Their PREFIX is unchanged over there, so every admin link
    // already saved keeps working against its new base path.
    // r302 (6c9802c9) — the LEAVE YEAR the dashboard shows. Not `year`: that name is already the holiday
    // warning banner's (see `warnHoliday` above). Narrowed to an offered year in core/my-leave.ts; anything
    // else is the current year. It replaces R37's `asOf`, which went with the My balances card.
    leaveYear?: string;
    // 2166ef79 — the date the Request Leave dialog OPENS ON. My Attendance offers "request leave instead"
    // on an absent day and sends the employee here with `?apply=1&start=YYYY-MM-DD`, so the absent date is
    // carried across rather than retyped. `apply=1` (a46fe0c0) already opens the dialog; this fills it in.
    // Read here rather than inside the dialog because `startDefault` is already a prop it takes — the
    // alternative was a second dialog, which the plan explicitly rules out.
    start?: string;
    // The Leave Application History's own view (`hStatus`, `hFrom`, `hTo`, `hType`, `hSort`, `hAfter`, `hBefore`, the
    // older `hTab`, and `request`) is OwnLeaveSearch (lib/own-leave-list.ts). The list is on Approval Status since
    // c7655244: an address of this page carrying any of them is forwarded there, below.
    /**
     * 76dbcaa1 — the leave type a named Apply action asked to open the Request Leave form on.
     *
     * ⚠️ `applyType`, NOT `type`. The retired admin register owned bare `from`/`to`/`type` on THIS path,
     * and test/leave-filter-panel.test.ts keeps them inert so a saved admin link cannot quietly start
     * filtering — or, here, quietly start preselecting a leave type. The prefix is the whole point of
     * that rule and it applies to a new parameter exactly as it applies to an old one.
     */
    apply?: string;
    applyType?: string;
    // Issue 10 — the end date and duration a leave application prepared in chat opens the form on (Edit), parsed by
    // lib/leave-apply-prefill.ts. Seeds only, prefixed like applyType for the same reason.
    applyEnd?: string;
    applyDuration?: string;
    // AI v2 W2 slice 2 — a replacement credit card prepared in chat. The form is on /leave/credit now (c507f512), so
    // these four are only handed on to it.
    credit?: string;
    creditDate?: string;
    creditStart?: string;
    creditEnd?: string;
    employmentId?:string|string[];
    // AI v2 W5 — the dashboard card whose "Why?" panel is open (`leave:<leave type id>`).
    why?: string;
  } & OwnLeaveSearch>;
}) {
  const { s: session, scopeIds } = await scopedSession();
  const t = await getTranslations('leave');
  // R37 e5a158d3: the relocated detailed balance table reuses the `me` namespace's as-at-form + table labels.
  const tMe = await getTranslations('me');
  const nav = await getTranslations('nav');
  const admin = isAdmin(session);
  // R5 Build #2 (Fix B): MYT "today" so the "hasn't started yet" cut-off matches the service (Malaysia time),
  // not a UTC clock that would allow/block a day near KL midnight. The default-date on the apply form uses it too.
  const today = todayInKualaLumpur();
  const sp = await searchParams;
  const applyStart = /^\d{4}-\d{2}-\d{2}$/.test(sp.start ?? '') ? sp.start! : today;
  // c507f512 — the Credit Request form moved to its own screen. A chat card or a saved link still opens it, filled in.
  if (sp.credit === '1') {
    const query = new URLSearchParams();
    for (const key of ['credit', 'creditDate', 'creditStart', 'creditEnd'] as const) if (typeof sp[key] === 'string') query.set(key, sp[key]);
    redirect(`/leave/credit?${query}`);
  }
  // c7655244 — the list's parameters belong to Approval Status now. Links, bookmarks and notices written while the list
  // stood here (c507f512) open it there with their view kept. `?apply=1` is this page's own: it opens the apply form here.
  // A temporary redirect, so that browsers keep no answer for this address.
  if (sp.apply !== '1' && asksForOwnLeaveList(sp)) redirect(leaveHistoryRedirect(sp));
  // R37 e5a158d3: the balance view is the viewer's OWN detailed table (was an all-employee pivot). Resolved
  // BEFORE anything else because it is what decides whether this page has a subject at all.
  // r397 — through `viewerEmployment` (lib/viewer.ts), the React `cache()`d seam over THIS SAME read: the root
  // layout's notice slot asks it with the same per-request session object, so one request now pays for the
  // employment lookup once instead of twice. Same function, same argument, same row.
  const selection=sp.employmentId;
  if(Array.isArray(selection))notFound();
  const me=selection!==undefined?(await myOwnEmploymentSubjects(session,{profileEdit:true})).find(row=>row.employmentId===selection)??null:await viewerEmployment(session);
  if(selection!==undefined&&!me)notFound();

  // ── The short page (feedback 388e53c2) ───────────────────────────────────────────────────────────────
  // An account that is not linked to an employee profile gets the heading and one sentence instead of the page, and NONE
  // of the reads below run for it: this is an early return, not a hidden block. Every read here is keyed by
  // `me.employmentId`, so such a viewer would otherwise get empty cards and an Apply button that could not work. The
  // sentence is me.notLinked, the one /me has shown for this condition since long before this page.
  //
  // c507f512 revision 5 (decision D1) — AN HR ADMINISTRATOR IS NO LONGER SENT AWAY. From 8ec63139 and 388e53c2 until
  // December 2026 this card also stood in for their own applications, balances and Apply button. With an employee record
  // they now have the page every employee has, for their own leave. The one thing kept from the card is the way to other
  // employees' leave, Team Leave Tracker, here and in the line under the title.
  if (me == null) {
    return (
      <div className="mx-auto max-w-2xl">
        <Card className="p-8 text-center">
          <h1 className="text-lg font-semibold">{t('myAbsenceTitle')}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{tMe('notLinked')}</p>
          {admin && <Link href="/leave/tracker" className="mt-4 inline-flex min-h-9 items-center rounded-md border border-input px-4 text-sm font-medium hover:bg-muted">{nav('teamLeaveTracker')}</Link>}
        </Card>
      </div>
    );
  }

  // Everything from here down is the viewer's OWN leave, whoever they are. `admin` changes two things only: the line under
  // the title, and that no employee list is read, so an administrator's form has nobody else to apply for.
  const locale = await getLocale();
  // r397 — EVERY READ BELOW IS MADE BY ONE LOADER, app/leave/my-leave-data.ts, which starts the independent ones
  // together instead of one after another. The calls themselves — which function, with which arguments, gated
  // on what — are unchanged and are documented there, read for read, with the dependency graph between them.
  // This page keeps every derivation it always made from their results; it no longer makes the reads.
  const data = await loadMyLeave({ session, scopeIds, me, sp, locale, today, ownOnly: admin });
  const { employees, canApplyOnBehalf } = data;
  // Sort ONCE, at the source: every consumer on this page maps off one of these two arrays (the
  // request-leave dialog options, the two edit-leave dialog lists), so one sort makes them agree instead of
  // one popup being ordered and another not. NOT pushed into core/read.ts listLeaveTypes — the admin master
  // listing has its own ordering. r397: the sort is made in the loader, the moment the reads return and before
  // anything consumes them — the same `byName` comparator, so both arrays arrive here already ordered.
  const active = employees.filter((e) => !e.terminatedOn);

  // Employee selector visibility (item 69088c13; the deciding question REPLACED by 5206539f): only an
  // on-behalf applicant needs to pick WHO the leave is for, and who that is is now A NAMED PERMISSION.
  //
  // WHAT THIS REPLACES, AND WHY BOTH HALVES HAD TO GO. The question used to be
  // a reporting-lines read — "does anyone report to you", counted off the viewer's direct reports. That is
  // not a permission, it is an accident of the org chart; and the list it opened was built from `active`
  // (every employee in the viewer's scope), not from those reports, so a line manager was offered people who
  // did not report to him at all. A line manager now holds nothing by virtue of being one: no selector, and
  // Request Leave files for them. A customer who wants a particular role to file on behalf grants
  // `leave.apply_on_behalf` to it (lib/payroll-permissions.ts), which needs no deploy.
  //
  // THIS READ IS THE COURTESY, NOT THE CONTROL. core/leave.ts requestLeave resolves the SAME permission
  // through the SAME function and throws LeaveOnBehalfNotAllowedError for any subject the caller may not act
  // for, so a hand-crafted post is refused whatever this screen chose to render.
  //
  // Company-scoped: an override row may be granted for one company of a group, so the viewer's OWN company
  // (off the already-loaded employee list — `me` does not carry the id) is what this question is asked in.
  // r397: asked by the loader (./my-leave-data.ts), in the viewer's own company taken off the same employee list.
  // WHO a holder may pick: everyone in their scope, with THE VIEWER LEADING THE LIST. That ordering is the
  // one ad965821 rule that survives — LeaveDurationFields defaults employmentId to the first option, so
  // without it a holder opening Request Leave would be applying for whoever `listEmployees` returned first
  // before touching anything.
  //
  // 5206539f — the per-subject narrowing that used to sit here is DELETED, not adapted: the extra read
  // that resolved an eligible-type map for every selectable employment, the filter that dropped anyone
  // with an empty eligible set, and the fallback that added the viewer back when that filter had removed
  // them. Every line of it existed to make a LINE MANAGER's list of reports behave, and there is no such
  // list any more. What is left is one subject on the self-service path — the viewer — whose own eligible
  // set is `eligibleLeaveTypes` and can never be empty while the trigger below renders.
  const requestLeaveEmployeeOptions = [
    ...active.filter((e) => e.employmentId === me.employmentId),
    ...active.filter((e) => e.employmentId !== me.employmentId),
  ].map((e) => ({ id: e.employmentId, name: e.name }));

  return (
    // Layout (feedback 026e16b9): the container cap goes to 100rem so this page — whose Employee Details
    // listing is one of the three inquiry tabs — uses the width a wide monitor actually has, and matches
    // Employee Balances and Employee Leave Record rather than being 6xl where they are wider. Presentation
    // only; nothing about the data, filters or pagination changes.
    <div className="mx-auto max-w-[100rem] space-y-6">
      {/* The submission success toast (45c781e2) is NOT raised here any more — feedback 29710798. This page
          mounted its own listener for `?toast=leaveSubmitted` while the globally-mounted ToastFromQuery
          (app/layout.tsx) answered the same param, so one submission produced two pop-ups. requestLeaveAction
          now redirects with the already-localised sentence, which the global listener alone renders. */}
      <div data-tour="leave-intro">
        <PageHeader
          title={t('myAbsenceTitle')}
          description={admin
            ? t.rich('ownLeaveOnly', {
                tracker: nav('teamLeaveTracker'),
                link: (chunks) => <Link href="/leave/tracker" className="font-medium text-primary underline-offset-2 hover:underline">{chunks}</Link>,
              })
            : t('requestDescription')}
        />
      </div>

      {sp.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
          {sp.error}
        </div>
      )}

      {sp.toast === 'cancellationRequested' && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400">
          {t('cancelRequestedToast')}
        </div>
      )}
      {/* r301 (83511d3b) — the leave type approves cancellations automatically: already cancelled, days back. */}
      {sp.toast === 'cancellationApproved' && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400">
          {t('cancelAutoApprovedToast')}
        </div>
      )}

      {/* HR Admin Leave Cancellation (feedback 22e68ff0): success banner after an on-behalf cancellation. */}
      {sp.toast === 'adminCancelled' && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400">
          {t('adminCancelledToast')}
        </div>
      )}

      {sp.warnHoliday && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400">
          {t('errors.holidaysIncomplete', {
            loaded: sp.loaded ?? '0',
            state: sp.state || '—',
            year: sp.year ?? '',
          })}
        </div>
      )}

      {await leaveRequestScreen({
        session,
        employmentId: me.employmentId,
        data,
        locale,
        address: { path: '/leave', keep: { ...(typeof sp.employmentId === 'string' ? { employmentId: sp.employmentId } : {}) }, leaveYear: sp.leaveYear, why: sp.why },
        form: {
          // 2166ef79 — `?start=` when My Attendance sent the employee here to explain an absent
          // day, otherwise today, exactly as before. Shape-checked, never passed through raw: this
          // value seeds a date input and rides no further.
          startDefault: applyStart,
          // Issue 10 — the end date and duration, when a chat card's Edit sent the employee here. Seeds only.
          ...leaveApplyPrefill(sp, applyStart),
          // 76dbcaa1 — `?type=` when a named Apply action sent the employee here (the Special
          // Leave details screen has one per reason). Shape-checked like `?start=` above and never
          // trusted: LeaveDurationFields falls back to the first option if the id is not one the
          // subject may take, so a stale or hand-typed link cannot preselect an ineligible type.
          defaultTypeId: typeof sp.applyType === 'string' && /^[0-9a-f-]{36}$/i.test(sp.applyType) ? sp.applyType : null,
          employeeOptions: canApplyOnBehalf ? requestLeaveEmployeeOptions : undefined,
          submitAction: requestLeaveAction,
          approvalFlowAction: previewLeaveApprovalFlowAction,
        },
        betweenCards: (
          // c7655244 — the way to the Leave Application History, which left this page for Approval Status.
          <p className="text-sm text-muted-foreground" data-testid="leave-approval-status-line">
            {t.rich('approvalStatus.leaveRequestLine', {
              screen: nav('leaveApprovalStatus'),
              link: (chunks) => <Link href={OWN_LEAVE_LIST_PATH} className="font-medium text-primary underline-offset-2 hover:underline">{chunks}</Link>,
            })}
          </p>
        ),
      })}

      {/* Feedback 8ec63139: the HR admin's own full-width "Other leave" breakdown card (56a0deb9) is gone —
          it was the third face of My Balances on a page that is now about employees, not the viewer. The
          self-service pairing above is untouched. */}
      {/* ── The HR-admin leave inquiry has MOVED (feedback 388e53c2) ──────────────────────────────────
          Employee Details — the employee listing you search, narrow and page through, whose rows open
          Employee Balances — now opens from the Team Leave Tracker row instead of from here. See
          app/leave/tracker/page.tsx: the listing is the same code with its base path repointed, and the
          other two inquiry screens keep their addresses untouched.

          WHY IT MOVED, since this page is where a reader will come looking for it: the sidebar lights a
          row by path PREFIX, so every /leave/* screen kept "My Leave" lit while an HR administrator read
          somebody else's leave record. The reporter's screenshot was of exactly that. Rather than dress
          the symptom up, the entry point moved to the row that should have been lit all along.

          afd0a87c — THE ORG-WIDE LEAVE-REQUEST TABLE IS GONE, and this note is kept as the record of why
          it survived twice before. It was held in 8ec63139 (the reporter had just asked for a filter on
          every one of its columns) and again in r80 (reported as a duplicate of Approval Items, which it
          was not). The reporter then asked plainly for the removal itself, with no relocation, and said
          they will redesign Employee Leave Record separately. Two capabilities went with it and have no
          other home, both disclosed in that plan and accepted: the org-wide register over every status
          with its eleven filters, and an HR admin editing their OWN pending application (that one is back:
          c507f512 revision 5 gives an administrator this page for their own leave).

          WHAT DID NOT GO: withdrawing and giving back dates on your own leave still work from the leave
          calendar — components/planned-absences.tsx gates those on personId === viewerPersonId with no
          admin exclusion. AdminCancelLeaveDialog over someone else's leave lives on Employee Leave Record
          and on that calendar. */}
    </div>
  );
}
