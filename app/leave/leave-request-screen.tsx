/**
 * 8c6b510b — THE LEAVE REQUEST SCREEN OF ONE EMPLOYEE: My Leave Balance with its Year, Apply Leave and its form, and Upcoming
 * Leave. Moved out of app/leave/page.tsx unchanged, comments included, so that two pages draw one screen:
 *
 *   · Leave Request (app/leave/page.tsx), for the signed-in person;
 *   · Leave › HR › Request on Behalf (app/leave/on-behalf/request/page.tsx), for the employee the caller may apply for.
 *
 * It reads nothing about a person: whose leave it is comes in `employmentId` and `data` (app/leave/my-leave-data.ts), which the
 * page has authorised, and with `onBehalf` the words name that employee instead of saying "my" and "you". Called as a function,
 * not mounted as a component, so that the page's own tree is what it was.
 */
import type { ComponentProps, ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { isReplacementLeaveType } from '@/core/ess-view';
import { MyLeaveDashboard, type LeaveDashboardWhy, type MyLeaveDashboardCard } from '@/components/leave/my-leave-dashboard';
import { LeaveBalanceWhy } from '@/components/why/sections';
import { leaveBalanceExplanation } from '@/core/leave-balance-explain';
import { UpcomingLeave } from '@/components/leave/upcoming-leave';
import { Card } from '@/components/ui';
import { RequestLeaveDialog } from '@/components/leave/request-leave-dialog';
import { listActiveLeaveReasons } from '@/packs/leave/service';
// Shared Leave Group display (feedback 46afcc48): the pooled allowance several leave types draw on, drawn
// as ONE balance, independent of each member type's own placement. r302: a tile in the dashboard grid. Read
// by the shared-group balance read in ./my-leave-data.ts (r397).
// r341 (8d3a7bff) — which leave-type card a shared group's ceiling belongs on, decided in one pure place.
import { planSharedGroupCeilings } from '@/lib/shared-leave-pool';
// c507f512 revision 5 — the days beside each leave type of the apply form, and the list's order.
import { leaveTypeOffer, orderLeaveTypesByOffer } from '@/lib/leave-type-offer';
import { waitingCreditDays } from './own-leave-offers';
// 46afcc48 — the shared-group context lines interpolate day figures, and a day figure is printed one way
// in this repo (4a1abc4a). Interpolating a raw Number would print "10" beside the card's "9.00".
import { formatDays } from '@/lib/day-format';
import { leaveTypeHasNoBalance } from '@/lib/leave-entitlement-type';
import type { loadMyLeave } from './my-leave-data';
import { leaveApplySummaryAction, previewLeaveDeductionAction } from './actions';

/** 2e1666ba Part 3 — the Apply form's view of a type's Event / Lifetime Quota, or null for any other type. */
function eventQuotaOptionFor(type: { entitlementType?: string | null; yearCycleOverride?: string | null; eventDaysPerEvent?: string | null; eventMaxEvents?: number | null; eventMaxTotalDays?: string | null } | undefined) {
  // ea12f4c1 — a No Balance type is given no days, so none per event: nothing is asked about the event.
  if (type?.yearCycleOverride !== 'event' || type.eventDaysPerEvent == null || leaveTypeHasNoBalance(type)) return null;
  return {
    daysPerEvent: Number(type.eventDaysPerEvent),
    maxEvents: type.eventMaxEvents ?? null,
    maxTotalDays: type.eventMaxTotalDays == null ? null : Number(type.eventMaxTotalDays),
  };
}

/** What the page adds to the Request Leave form: how it opens, who may be chosen in it, and what it sends to. */
type ApplyForm = Pick<ComponentProps<typeof RequestLeaveDialog>, 'startDefault' | 'endDefault' | 'durationDefault' | 'defaultTypeId' | 'employeeOptions' | 'submitAction' | 'approvalFlowAction'>;

export async function leaveRequestScreen({ session, employmentId, data, locale, address, form, onBehalf, betweenCards }: {
  session: SessionContext;
  /** Whose leave this is. */
  employmentId: string;
  data: Omit<Awaited<ReturnType<typeof loadMyLeave>>, 'employees' | 'canApplyOnBehalf'>;
  locale: string;
  /** The page's own address: the Year form and each card's "Why?" stay on it, with `keep` and the chosen year. */
  address: { path: string; keep: Record<string, string>; leaveYear?: string; why?: string };
  form: ApplyForm;
  /** Request on Behalf: the employee's name, which the words then say instead of "my" and "you", and whether the caller may
   *  read their leave records. The Assistant is not offered: it answers the signed-in person about their own leave. */
  onBehalf?: { name: string; readable: boolean };
  betweenCards?: ReactNode;
}) {
  const t = await getTranslations('leave');
  const tOther = onBehalf && (await getTranslations('leaveOnBehalf')), who = { name: onBehalf?.name ?? '' };
  // R37 e5a158d3: the relocated detailed balance table reuses the `me` namespace's as-at-form + table labels.
  const tMe = await getTranslations('me');
  const { leaveTypes, eligibleLeaveTypes, dashboard, replacementLedger, replacementRequests, sharedGroupBalances, upcoming, offerFacts, replacementCredits } = data;

  // Request Leave (feedback 48e69709): the apply form moved from a collapsed Card at the page bottom into a
  // modal launched from a "+" primary button in the PageHeader. These are the exact props the form used to
  // compute inline — mapped here in the RSC (t() runs server-side) and handed to the client dialog.
  //
  // ad965821 — MAPPED OFF THE ELIGIBLE SET, not the catalogue. A male employee has no Maternity row here at
  // all; an unmarried one has no Paternity row. Nothing on the screen indicates a row was removed, which is
  // the reporter's explicit ask: a hint that a leave type exists is the thing they said must not happen.
  //
  // 5206539f — AND THAT SET IS THE VIEWER'S OWN AGAIN. ad965821 rev 2 widened this to the UNION of every
  // subject a line manager could pick, because LeaveDurationFields intersects `types` with the selected
  // subject's set and a viewer-only array made the on-behalf offer eligible(manager) ∩ eligible(report).
  // With the manager's selector gone, the self-service path has exactly one subject — the viewer — so the
  // union and the intersection both collapse to `eligibleLeaveTypes`, which is what this maps.
  //
  // WHAT A PERMISSION HOLDER GETS, STATED SO IT IS NOT REDISCOVERED AS A BUG: they are offered THEIR OWN
  // eligible types for whoever they pick, and requestLeave still runs assertEligible against the SUBJECT, so
  // a type the subject does not qualify for is refused rather than filed. Widening the offer per selected
  // subject is the deleted machinery above; if a customer grants this key and needs it back, that is a
  // deliberate re-build with its own ticket, not something to leave standing "just in case".
  //
  // THE SAME LIMIT IS WRITTEN WHERE THE KEY IS DECLARED (lib/payroll-permissions.ts), because that is where
  // an operator decides to grant it — and it bites ONLY once a non-admin role holds it: hr_admin and
  // super_admin, the two default holders, get this dialog without the selector (c507f512 revision 5: the loader
  // answers no on-behalf question for them). They apply for others under Request on Behalf.
  const leaveTypeById = new Map(leaveTypes.map((type) => [type.id, type] as const));
  const offerOf = (id: string) => { const facts = offerFacts.get(id); return facts ? leaveTypeOffer(facts) : null; };
  const requestLeaveTypeOptions = eligibleLeaveTypes.map((lt) => ({
    id: lt.id,
    // 5570c6a2 — AN OPTION IS THE LEAVE TYPE'S NAME AND NOTHING ELSE.
    //
    // This used to append "· document required" (leave.documentRequiredBadge) for a type carrying
    // requiresDocument. Sitting inside the option it read as part of the type's NAME ("Caregiver Leave -
    // document required"), it made the list harder to scan, and it put an internal HR setting in front of
    // the employee. The rule used to cover BOTH employee dropdowns — this array and the Leave Credit
    // request's own list. (Until ad965821 rev 2 it was literally one array; rev 2 split them,
    // and they differed in WHICH ROWS they carried, never in what an option is.)
    //
    // 2a237f5f — THIS IS THE ONLY EMPLOYEE LEAVE-TYPE DROPDOWN LEFT. The Leave Credit request no longer has
    // one: its leave type is always Replacement Leave and is now a fixed field. So the rule has one place
    // to hold rather than two, and the badge cannot come back through the other door because there is no
    // other door.
    //
    // NOTHING ABOUT ENFORCEMENT MOVES. core/leave.ts still refuses a submission whose required document is
    // missing, app/me/actions.ts still raises that sentence (leave.documentRequired / documentRequiredAfter —
    // NOT this key, they are different strings), the general "required for some leave types" hint under the
    // attach-a-file box still stands, and HR still sets and sees the requirement on the admin leave-type
    // screen. leave.documentRequiredBadge stays in all six catalogs: nothing checks for unused keys, parity
    // is what is checked, and deleting one string from six files is churn that buys nothing.
    label: lt.name,
    durations: lt.durations ?? null,
    code: lt.code,
    // Feedback 9d8cf621: HR-authored apply-time notice for this leave type (shown under the select).
    applyNotice: (lt.customMessages as Record<string, string> | null)?.applyNotice ?? null,
    // Balance Deduction Source (cdf9ca48): lets the form drop Emergency Leave's decomposition-specific
    // controls once EL has been pointed at another type's balance — see LeaveTypeOption.borrowsBalance.
    borrowsBalance: lt.balanceSourceTypeId != null,
    // 2e1666ba Part 3 — an Event / Lifetime Quota type asks for the event's date and states its quota. Read off the
    // catalogue this page already holds (`leaveTypes`), so the apply menu's own read is unchanged.
    eventQuota: eventQuotaOptionFor(leaveTypeById.get(lt.id)),
    // c507f512 revision 5 — what stands beside the name: the days the submission will check, or what is said instead.
    // Absent when the figures could not be read; for a type whose available days HR hides it holds no figure.
    offer: offerOf(lt.id),
    // df384f3d — what this type's Reason field asks, and which reasons it offers.
    reasonRule: lt.reasonRule,
    // 559b2b0e — what an application with too little notice is submitted as, while HR's setting is on for this type.
    shortNotice: lt.shortNotice,
  }));
  // ── The leave balance dashboard (r302 · 6c9802c9) ─────────────────────────────────────────────────────
  // f03e1456 — the apply form's reason choices (Leave Settings > Leave Reasons): one read, only when the form is
  // offered. Empty until HR adds the first reason, and then the form keeps its typed box.
  const leaveReasons = requestLeaveTypeOptions.length > 0 ? await listActiveLeaveReasons(session) : [];
  // r302 — EVERY FIGURE ON THE DASHBOARD, PER LEAVE YEAR, from core/my-leave.ts: a pick off
  // leaveEntitlementBreakdown for the chosen year's cycle, and — for the cycle in force today — "You can apply
  // for" from leaveTypeApplySummary, the Apply popup's own figure (= the submit guard, test/r75). Hidden types
  // never arrive; Primary types come before Secondary. The read is where the r209 pool story (whose breakdown a
  // borrower tells) and the ec991c2a archived gate now live; this page computes no balance.
  // r397: read by the loader (./my-leave-data.ts) for the chosen leave year, with `leaveYearAsOf` = that year's
  // 31 December when it is not the current year, else today.

  // ── Replacement Leave: the per-credit register behind its card (feedback 00307068) ─────────────────────
  // Replacement Leave is a stack of separately earned credits, so its card opens a TABLE of those credits
  // rather than the Leave Summary. ONE EXTRA READ, AND ONLY WHEN IT IS RENDERED: loaded only when the dashboard
  // actually carries a Replacement Leave card (matched BY ROLE, the seeded code as the fallback — 5ff7daff).
  // r397: the loader reads the ledger (and the claims below) only when the dashboard carries that card — the
  // first card `isReplacementLeaveType` accepts, exactly the test this page made.
  // 5ff7daff — the employee's own PENDING claims, summed over `pending` rows only (an approved request is
  // already a credit on the ledger above, and counting it in both places would double it).
  const replacementPendingDays = waitingCreditDays(replacementRequests);
  const dashboardCards: MyLeaveDashboardCard[] = (dashboard?.cards ?? []).map((c) =>
    replacementLedger && isReplacementLeaveType(c)
      ? {
          ...c,
          replacement: {
            rows: replacementLedger.rows,
            leaveUnit: replacementLedger.leaveUnit,
            explanations: c.breakdown?.formulaExplanations ?? {},
            pendingDays: replacementPendingDays,
          },
          pendingInLieu: replacementPendingDays,
        }
      : c,
  );

  // ── Shared leave groups, as ONE pooled balance each (feedback 46afcc48) ──────────────────────────────
  // `sharedLeaveGroupBalances` returns only the groups HR has PLACED (Hidden groups never come back), each with
  // the genuinely drawable figure. r302: placement is ORDER now — Primary groups first, then Secondary — drawn
  // as tiles in the dashboard grid, for the chosen year (a group's cycle is the calendar year of `asOf`).
  // r397: read by the loader (./my-leave-data.ts), as of `leaveYearAsOf`.
  // Pre-translate here (t() is server-side) so the tile stays a plain presentational element.
  const sharedGroupEntriesAt = (placement: 'primary' | 'secondary') =>
    sharedGroupBalances
      .filter((g) => g.placement === placement)
      .map((g) => ({
        id: g.id,
        name: g.name,
        available: g.available,
        // The ceiling is CONTEXT beside the figure, never the figure.
        limitLabel: tMe('sharedLeaveGroups.ofLimit', { limit: formatDays(g.totalLimitDays) }),
        capLabel:
          g.maxDaysPerApplication == null
            ? null
            : tMe('sharedLeaveGroups.maxPerApplication', { days: formatDays(g.maxDaysPerApplication) }),
        membersLabel: tMe('sharedLeaveGroups.sharedAcross', { types: g.memberNames.join(', ') }),
        // ⚠️ r355 (8d3a7bff) — NO `detailsHref` / `detailsLabel` ANY MORE. 76dbcaa1 built them here as the
        // way in to /leave/shared/[groupId]; that page is deleted (it read as a configuration screen and,
        // after r341 folded the tile onto the leave-type card, repeated three of its five figures). The
        // fourth — how much of the pool has gone this year — moved onto the merged card below, which is
        // where the link used to be. These entries are the STANDALONE tiles and never carried a rendered
        // link at all (the tile at components/leave/my-leave-dashboard.tsx has no <Link>), so nothing that
        // was reachable from them is lost and their shape is otherwise untouched.
      }));
  const sharedGroupsPrimary = sharedGroupEntriesAt('primary');
  const sharedGroupsSecondary = sharedGroupEntriesAt('secondary');

  /**
   * r341 (8d3a7bff) — ONE CARD FOR THE POOL: THE GROUP'S TILE MOVES ONTO THE CARD THAT HOLDS ITS LEDGER.
   *
   * The reporter saw two cards headed "Special Leave" and asked for the second to go. Both were accurate and
   * both were about the same pot: the leave TYPE whose ledger holds the days, and the shared GROUP that caps
   * what may be taken across its seven members. Two different settings (lib/shared-leave-pool.ts records why
   * they must not be reconciled into one member list), one pot on screen — so the tile's lines move onto the
   * type's card and the tile is not drawn.
   *
   * ⚠️ AND THE FIVE MEMBERS THAT HOLD THEIR OWN DAYS KEEP THEIR CARDS, which is the half of the ticket we
   * argued back and they approved. Marriage Leave holds 177.00 days across 59 employments (re-measured
   * 2026-09-26); folding its card would hide a balance 59 people can actually spend. It gains one line naming
   * the ceiling instead. Only CPL and NDL — whose `balance_source_type_id` IS the pool — lose their cards, and
   * that happens in core/read.ts, not here.
   *
   * ⚠️ A GROUP WITH NO POOLED MEMBER STILL DRAWS ITS OWN TILE, byte-identical to before. `pnpm db:seed`
   * configures no pooled type and no shared group, so that branch is the one most tenants are on.
   */
  const ceilingPlan = planSharedGroupCeilings(dashboardCards, sharedGroupBalances);
  const sharedGroupEntryById = new Map(
    [...sharedGroupsPrimary, ...sharedGroupsSecondary].map((g) => [g.id, g] as const),
  );
  const dashboardCardsWithCeilings: MyLeaveDashboardCard[] = dashboardCards.map((c) => {
    const merged = ceilingPlan.mergedOnto.get(c.leaveTypeId);
    const also = ceilingPlan.alsoCounts.get(c.leaveTypeId) ?? [];
    if (merged == null && also.length === 0) return c;
    const entry = merged == null ? undefined : sharedGroupEntryById.get(merged.id);
    return {
      ...c,
      pooledCeiling:
        entry == null || merged == null
          ? null
          : {
              // The ceiling is CONTEXT beside the drawable figure, never in place of it (46afcc48): a card
              // promising ten days the group guard would refuse is worse than no card.
              // ⚠️ COMPOSED FROM THE KEYS THE VANISHED TILE ALREADY USED, NOT A NEW SENTENCE.
              // The tile printed `formatDays(available)` as its headline with `ofLimit` beneath it, and
              // `ofLimit` is TRANSLATED in all six catalogues ("共享额度 {limit} 天", "Baki dikongsi
              // {limit} hari", …). A new combined string would have been English-until-translated and
              // would have REPLACED a localised line — a zh employee reading English where they used to
              // read Chinese. Nothing here is new information, so nothing here needs a new word.
              availableLabel: formatDays(entry.available),
              limitLabel: tMe('sharedLeaveGroups.ofLimit', { limit: formatDays(merged.totalLimitDays) }),
              membersLine: entry.membersLabel,
              capLine: entry.capLabel,
              // r355 (8d3a7bff) — THE ONE FIGURE THE DELETED PAGE HELD ALONE, so deleting it loses nothing.
              // /leave/shared/[groupId] printed five things: the drawable pooled figure, the ceiling, the
              // per-application cap, the membership and this. The first four were already on this card
              // (r341); `usedDays` was not on any other employee surface — `sharedLeaveGroupBalances` has
              // exactly two callers, this page and the deleted one, and this page never read the field. So
              // it comes here, in the SAME key the page used (`usedThisYear`, translated in all six
              // catalogues) rather than a new English-until-translated sentence.
              //
              // ⚠️ `merged.usedDays`, NOT `entry` — the pre-translated entry carries only what the tile
              // needed. The figure is the whole cycle's pending + approved across every member type, the
              // same measure `enforceSharedLeaveGroupLimit` takes, so `availableLabel` and this line cannot
              // disagree about the same pot.
              usedLine: tMe('sharedLeaveGroups.usedThisYear', { days: formatDays(merged.usedDays) }),
            },
      ceilingLines: also.map((g) => tMe('sharedLeaveGroups.alsoCountsToward', { group: g.name })),
    };
  });

  // AI v2 W5 — each card's "Why?" opens its explanation in place, from the card's own figures (no further read). The
  // links keep the leave year and the chosen employment, never a dialog or a toast.
  const leaveDashboardWhy = async () => {
    const tWhy = await getTranslations('today.glance');
    const keep = { ...(address.leaveYear ? { leaveYear: address.leaveYear } : {}), ...address.keep };
    const href = (why?: string) => { const query = new URLSearchParams(Object.entries({ ...keep, ...(why ? { why } : {}) })); return query.size ? `${address.path}?${query}` : address.path; };
    const openId = address.why?.startsWith('leave:') ? address.why.slice('leave:'.length) : null;
    const open = dashboardCardsWithCeilings.find((c) => c.leaveTypeId === openId) ?? null;
    const why: LeaveDashboardWhy = {
      text: tWhy('why'),
      links: Object.fromEntries(dashboardCardsWithCeilings.map((c) => [c.leaveTypeId, {
        href: c.leaveTypeId === open?.leaveTypeId ? href() : href(`leave:${c.leaveTypeId}`), label: tOther ? tOther('why.linkLabel', { ...who, leaveType: c.leaveType }) : tWhy('whyLabel', { leaveType: c.leaveType }), expanded: c.leaveTypeId === open?.leaveTypeId }])),
      openId: open?.leaveTypeId ?? null,
    };
    return { why, whyPanel: open ? <LeaveBalanceWhy session={session} id={`leave-why-${open.leaveTypeId}`} closeHref={href()} leaveTypeId={open.leaveTypeId} forEmployee={onBehalf?.name} explanation={leaveBalanceExplanation(open)} /> : undefined };
  };
  // Placement is ORDER (r302), so the tiles that survive keep it: Primary groups before Secondary ones.
  const standaloneGroupIds = new Set(ceilingPlan.standalone.map((g) => g.id));
  const standaloneSharedGroups = [...sharedGroupsPrimary, ...sharedGroupsSecondary].filter((g) =>
    standaloneGroupIds.has(g.id),
  );

  /**
   * 76dbcaa1 — WHICH POOL EACH TYPE DRAWS ON, for the Request Leave picker. The reporter's requirement is
   * that the list stops reading as a flat set of every leave type in the database: the six Special Leave
   * reasons belong under one heading, because they are one entitlement.
   *
   * A LABEL ONLY. The form still posts one `leaveTypeId` and the engine still debits that type — grouping
   * the options changes what the employee reads, never what is submitted or what the shared-group guard
   * enforces. Built from `sharedLeaveGroupBalances`, so the picker and the balance card can never disagree
   * about who is in the pool.
   *
   * On Request on Behalf (8c6b510b) the groups are the chosen employee's, read for their employment. They are empty only
   * where the caller may not read that employee's leave records, which means no grouping: the flat list of names.
   */
  const groupNameByTypeId = new Map(
    sharedGroupBalances.flatMap((g) => g.members.map((m) => [m.id, g.name] as const)),
  );
  // c507f512 revision 5 — types with days first, then those that need no balance, then those with none left. The order is
  // made here, once, so nothing in the list moves while the form is open. Without figures the order stays by name.
  const requestLeaveTypeOptionsGrouped = orderLeaveTypesByOffer(
    requestLeaveTypeOptions.map((o) => ({ ...o, groupName: groupNameByTypeId.get(o.id) ?? null })),
    locale,
  );

  return (
    <>
      {/* ── r302 (6c9802c9) · THE LEAVE BALANCE DASHBOARD ─────────────────────────────────────────────────
          One card per leave type that applies to the employee — the Annual Leave type with its ring, every
          other type a smaller card with the same figures, a type with no entitlement showing Taken only — plus
          any shared leave group HR placed, all for the chosen leave year. It replaces the "My Leave Balance"
          tiles, the collapsible "My balances" table (and its As-at form and cookie), the "Shared leave
          balances" card and the "Other leave types" card. The `me-leave` tour anchor stays on this Card (the My
          Profile walkthrough lands here) and the `leave-balance` anchor on the dashboard inside it.

          12fbab87 — THE HEADING ROW IS ALWAYS DRAWN, with the Apply Leave button at its end: with no balance cards,
          and when the balance read failed (the loader answers null, app/leave/my-leave-data.ts), so applying never
          depends on the balances. Heading and button share one row; the Year choice follows the heading and, below
          1024 px (a tablet beside the menu included), stands on its own line below them. In the reading and tab order: heading, Year, Apply Leave,
          cards. */}
      <Card className="p-5" data-tour="me-leave">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="leave-balance-heading">
          <h2 className="text-sm font-semibold">{tOther ? tOther('balanceTitle', who) : t('myLeave.dashboardTitle')}</h2>
          {/* r302 (6c9802c9) — THE YEAR these balances are for. A plain GET form (works without script): it posts
              `leaveYear` and keeps the chosen employment. The options are the current leave year and earlier years
              with records — never a future year. */}
          {dashboard && (
            <form method="GET" action={address.path} className="order-last flex w-full items-center gap-1.5 lg:order-none lg:w-auto">
              {Object.entries(address.keep).map(([name, value]) => value && <input key={name} type="hidden" name={name} value={value} />)}
              <label htmlFor="leave-year" className="text-xs text-muted-foreground">
                {t('myLeave.yearLabel')}
              </label>
              <select
                id="leave-year"
                name="leaveYear"
                defaultValue={String(dashboard.selectedYear)}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
              >
                {dashboard.years.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="h-9 rounded-md border border-input bg-background px-3 text-xs font-medium text-foreground hover:bg-muted dark:hover:bg-muted/40"
              >
                {t('myLeave.yearApply')}
              </button>
            </form>
          )}
          <div className="ml-auto">
            {/* Request Leave (feedback 48e69709): primary "+" trigger opening the apply form in a modal, for the
                viewer's own leave. c507f512 revision 5 gave it back to HR administrators, who had lost it with
                8ec63139. Neither they nor a line manager gets the employee selector inside it: being a line manager is
                not a permission (5206539f), and an administrator applies for others under Request on Behalf. */}
            {/* ad965821 — and only when there is something to offer. An employee who qualifies for
                nothing gets no trigger rather than an empty form. */}
            {requestLeaveTypeOptions.length > 0 && (
              <RequestLeaveDialog
                key={employmentId}
                path={address.path}
                forEmployee={onBehalf?.name}
                // 12fbab87 (decision D2) — the button reads "Apply Leave"; the form's own title is unchanged.
                triggerLabel={t('applyLeaveButton')}
                ownEmploymentId={employmentId}
                types={requestLeaveTypeOptionsGrouped}
                // 5206539f — the per-subject type map is NOT passed any more, and the dialog's optional
                // prop is left unset rather than fed an empty object. It existed to re-draw the offer as a
                // line manager switched between reports; with that selector gone the self-service path has
                // one subject and `types` is already exactly their set.
                {...form}
                previewAction={previewLeaveDeductionAction}
                summaryAction={leaveApplySummaryAction}
                reasons={leaveReasons}
                replacementCredits={replacementCredits}
              />
            )}
            {tOther && requestLeaveTypeOptions.length === 0 && <p className="text-sm text-muted-foreground">{tOther('noLeaveTypes')}</p>}
          </div>
        </div>
        <div className="mt-3" data-tour="leave-balance">
          {dashboard ? (
            // r341 (8d3a7bff) — the cards carry any merged shared-group ceiling, and `sharedGroups` is now
            // only the groups with no pooled member to merge onto (they keep their own tile).
            <MyLeaveDashboard
              cards={dashboardCardsWithCeilings}
              sharedGroups={standaloneSharedGroups}
              locale={locale}
              emptyText={tOther?.('noBalances', who)}
              {...await leaveDashboardWhy()}
            />
          ) : (
            <p className="text-sm text-muted-foreground" data-testid="leave-balance-unavailable">{!tOther ? t('myLeave.dashboardUnavailable') : tOther(onBehalf?.readable ? 'balanceUnavailable' : 'balanceNotVisible', who)}</p>
          )}
        </div>
      </Card>

      {betweenCards}

      {/* r302 — UPCOMING LEAVE: approved and pending leave from today onwards, soonest first. This reverses
          11876072's removal of the side panel's upcoming list at the reporter's request — as a section of the
          page; the Leave Details panel itself still has no upcoming list. */}
      {upcoming && (
        <Card className="p-5">
          <h2 className="text-sm font-semibold">{t('myLeave.upcomingTitle')}</h2>
          <div className="mt-2">
            <UpcomingLeave rows={upcoming} locale={locale} emptyText={tOther?.('noUpcoming', who)} headings={onBehalf != null} />
          </div>
        </Card>
      )}
    </>
  );
}
