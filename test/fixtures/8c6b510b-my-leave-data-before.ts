/**
 * 8c6b510b — TEST-ONLY FIXTURE: app/leave/my-leave-data.ts's loader EXACTLY as it stood at 0da5f4919c, before the leave rows
 * were read once. Only the import paths and the function's name differ. Call it through `beforeOneRead`, which also gives the
 * readers behind it the statements and the transactions of their own that they had.
 */
import { withIndependentTransactions, type SessionContext } from '../../db/client';
import { withStagedHomeReads } from '../../core/calendar-window-inputs';
import { listEmployees, listLeaveTypes, listEligibleLeaveTypesFor, myEmployment } from '../../core/read';
import { canApplyLeaveOnBehalf } from '../../core/leave';
import { myLeaveDashboard } from '../../core/my-leave';
import { sharedLeaveGroupBalances } from '../../core/leave-shared-group';
import { loadOwnUpcomingLeave } from '../../components/leave/own-leave-history';
import { isReplacementLeaveType } from '../../core/ess-view';
import { creditedLeaveType, leaveOfferFacts, ownCreditLines, readCreditRegister, readCreditRegisterForForm, readLeaveTypePositions } from '../../app/leave/own-leave-offers';

type Me = Pick<NonNullable<Awaited<ReturnType<typeof myEmployment>>>,'employmentId'>;

/** The page's own expression (app/leave/page.tsx before r397), kept as one function so both uses agree. */
function leaveYearAsOfFor(dashboard: { selectedYear: number; currentYear: number }, today: string): string {
  return dashboard.selectedYear !== dashboard.currentYear ? `${dashboard.selectedYear}-12-31` : today;
}

/**
 * The asOf `sharedLeaveGroupBalances` will be asked for, when it is decided WITHOUT reading anything: an absent,
 * malformed or current-year `?leaveYear=` makes `resolveSelectedLeaveYear` return the current year before it
 * looks at the offered years at all, so `leaveYearAsOfFor` is `today`. Null ⇒ only the dashboard can say.
 */
function leaveYearAsOfWithoutReading(rawYear: string | undefined, today: string): string | null {
  const currentYear = Number(today.slice(0, 4));
  const resolvesToCurrentUnread = rawYear == null || !/^\d{4}$/.test(rawYear) || Number(rawYear) === currentYear;
  return resolvesToCurrentUnread ? today : null;
}

export async function loadMyLeaveBefore(p: {
  session: SessionContext;
  scopeIds: string[] | undefined;
  me: Me;
  sp: { leaveYear?: string };
  locale: string;
  today: string;
  /** An HR administrator's page: their own records, and no employee list. */
  ownOnly?: boolean;
  /** Request on Behalf: `me` is the chosen employee's employment, already authorised by the page. `readable`: the caller may
   *  read that employee's leave records. */
  onBehalf?: { readable: boolean };
}) {
  const { session, scopeIds, me, sp, locale, today, onBehalf } = p;
  const ownOnly = p.ownOnly === true || onBehalf != null;
  const readable = onBehalf?.readable ?? true;

  // Chain 1 — the catalogue, then the on-behalf question that needs the viewer's company from it.
  // MOVED FROM app/leave/page.tsx with the read (r397), comments and all.
  const catalogueP = Promise.all([
    ownOnly ? ([] as Awaited<ReturnType<typeof listEmployees>>) : listEmployees(session, scopeIds),
    // Employee apply-popup enhancement: pass the viewer's locale so listLeaveTypes localizes `name` through
    // pickName. Without it the list is always English, which also makes an alphabetical sort meaningless
    // outside English. Admin master screens deliberately keep passing no locale (they edit the English name).
    //
    // ad965821 — THE FULL CATALOGUE IS STILL READ, and deliberately: two consumers on this page need it and
    // would break silently on the narrowed list. (1) `unpaidTypeName` (components/leave/own-leave-history.tsx), which supplies the
    // tenant's own name for unpaid leave to the fef49b9a balance split — UNPAID is a plausible hidden or
    // not-can-apply type, so filtering it away would drop that name from the breakdown. (2) the
    // EditLeaveDialog list, which must keep a request's OWN type selectable even when the employee no
    // longer qualifies for it. What it no longer feeds is the apply dropdown.
    //
    // a32e894e — INACTIVE TYPES INCLUDED, in the same one read, for the history alone: a waiting application stays in
    // its own type after HR makes that type inactive, and its Edit form must still offer it (own-leave-history.tsx
    // offers the eligible types plus the row's own one, and takes the unpaid name from active types only). Nothing a
    // person chooses from or sees a balance of comes from this list: the apply menu is the line below, the balances
    // are the dashboard's own reads, and both leave inactive types out (ec991c2a).
    listLeaveTypes(session, { locale, includeArchived: true }),
    // …which now comes from HERE: the types this employee actually qualifies for, resolved through the ONE
    // gate in core/read.ts (conditions + employee_can_apply + hidden placement). An ineligible type is
    // ABSENT — no message, no greyed row, no badge, no count. requestLeave still refuses the submission.
    listEligibleLeaveTypesFor(session, me.employmentId, locale),
  ]).then(([employees, leaveTypes, eligibleLeaveTypes]) => {
    // Sort ONCE, at the source (app/leave/page.tsx explains why), before anything reads them.
    const byName = (a: { name: string }, b: { name: string }) =>
      a.name.localeCompare(b.name, locale, { sensitivity: 'base' });
    leaveTypes.sort(byName);
    eligibleLeaveTypes.sort(byName);
    return { employees, leaveTypes, eligibleLeaveTypes };
  });
  const canApplyOnBehalfP = catalogueP.then(({ employees }) => {
    if (ownOnly) return false;
    // Company-scoped: the viewer's OWN company, off the employee list (`me` does not carry the id).
    const myCompanyId = employees.filter((e) => !e.terminatedOn).find((e) => e.employmentId === me.employmentId)?.companyId ?? null;
    return canApplyLeaveOnBehalf(session, myCompanyId);
  });

  // c507f512 revision 5 — the figure beside each type the person may apply for, one read for all of them. Its own failure
  // leaves the names without figures (own-leave-offers.ts); it never fails the page.
  const positionsP = catalogueP.then(({ eligibleLeaveTypes }) => readable ? readLeaveTypePositions(session, me.employmentId, eligibleLeaveTypes.map((lt) => lt.id)) : null);

  // Chain 2 — the dashboard, then what its cards and its selected year decide.
  // 12fbab87 — A FAILED DASHBOARD READ NO LONGER FAILS THE PAGE. It answers null: the balance card says its figures could
  // not be read, and its heading row, with the Apply Leave button, is still drawn. What the dashboard would have decided
  // falls back to what no dashboard means: no Replacement Leave card (the apply form then reads its credits itself, as
  // for a type with no card) and the shared groups as of today, which name the apply list's pool headings.
  const dashboardP = !readable ? Promise.resolve(null) : myLeaveDashboard(session, me.employmentId, { today, year: sp.leaveYear, locale })
    .catch((error: unknown) => {
      console.error('[leave] the leave balance dashboard could not be read', error);
      return null;
    });
  const cardRegisterP = dashboardP.then((dashboard) =>
    dashboard?.cards.some((c) => isReplacementLeaveType(c)) ? readCreditRegister(session, me.employmentId) : null);
  // The credits the apply form lists under Replacement Leave: the card's own rows, or, where the type is offered and has
  // no card, the same two reads made for the form.
  const creditLinesP = Promise.all([catalogueP, positionsP, cardRegisterP]).then(async ([{ leaveTypes, eligibleLeaveTypes }, positions, cardRegister]) => {
    const type = positions && creditedLeaveType(session, leaveTypes.filter((lt) => lt.archivedAt == null), new Set(eligibleLeaveTypes.map((lt) => lt.id)));
    if (!type) return null;
    const register = cardRegister ?? await readCreditRegisterForForm(session, me.employmentId);
    return ownCreditLines(type, positions, register, today);
  });
  const sharedFor = async (asOf: string) => (readable ? sharedLeaveGroupBalances(session, me.employmentId, { locale, asOf }) : []);
  const knownAsOf = leaveYearAsOfWithoutReading(sp.leaveYear, today);
  const earlySharedP = knownAsOf != null ? sharedFor(knownAsOf) : null;
  // Should the early read be discarded below, its failure must not surface as an unhandled rejection; when it
  // IS used, it is awaited through `sharedP` and fails the page exactly as the sequential read did.
  earlySharedP?.catch(() => undefined);
  const sharedP = dashboardP.then((dashboard) => {
    const asOf = dashboard ? leaveYearAsOfFor(dashboard, today) : today;
    // The early read is used only when it was asked for the very asOf the dashboard now names.
    return earlySharedP != null && asOf === knownAsOf ? earlySharedP : sharedFor(asOf);
  });

  // Chain 3 — Upcoming Leave (no input from the chains above).
  const upcomingP = !readable ? Promise.resolve(null)
    : onBehalf ? loadOwnUpcomingLeave({ session, me, employmentIds: [me.employmentId] })
      : loadOwnUpcomingLeave({ session, me });

  const [catalogue, canApplyOnBehalf, dashboard, cardRegister, sharedGroupBalances, upcoming, positions, replacementCredits] =
    await Promise.all([
      catalogueP,
      canApplyOnBehalfP,
      dashboardP,
      cardRegisterP,
      sharedP,
      upcomingP,
      positionsP,
      creditLinesP,
    ]);
  return {
    employees: catalogue.employees,
    leaveTypes: catalogue.leaveTypes,
    eligibleLeaveTypes: catalogue.eligibleLeaveTypes,
    canApplyOnBehalf,
    dashboard,
    leaveYearAsOf: dashboard ? leaveYearAsOfFor(dashboard, today) : today,
    replacementLedger: cardRegister?.[0] ?? null,
    replacementRequests: cardRegister?.[1] ?? [],
    sharedGroupBalances,
    upcoming,
    /** By leave type: what the list says beside it is worked out from these (lib/leave-type-offer.ts). Server only. */
    offerFacts: leaveOfferFacts(catalogue.leaveTypes, positions),
    replacementCredits,
  };
}

export const beforeOneRead = <T>(read: () => Promise<T>): Promise<T> => withIndependentTransactions(() => withStagedHomeReads(read));
