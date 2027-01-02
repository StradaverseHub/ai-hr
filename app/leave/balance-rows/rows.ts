import { withTenant, type SessionContext, type Tx } from '@/db/client';
import { readManyOwnLeaveInputsTx, readOwnLeaveInputsTx, type DaysTaken, type OwnLeaveInputs } from '@/core/own-leave-inputs';
import { leaveBalances, leaveEntitlementBreakdown, leaveBalancesTx, leaveEntitlementBreakdownTx, leaveBalancesOfManyTx, pickName } from '@/core/read';
// r367 — the leave YEAR this row's figures belong to, as a WINDOW rather than as a four-digit label. The
// Taken drill-down needs both ends of it (Employee Leave Record filters on a leave-date window), and
// `leaveCycleEnd` is the one definition of where a cycle closes — see its header in core/leave.ts for the
// 147-row incident that exists because a cycle once had a start and no end.
import { leaveCycleEnd } from '@/core/leave';
import { deriveBalanceRow } from '@/components/leave/leave-balance-row';
// r242 — TYPE ONLY. The import is erased at compile time, so this server module pulls in no client runtime
// (the same reason `leave-cards.tsx` names this type rather than the component). It is the side-sheet's
// structural mirror of the breakdown `leaveEntitlementBreakdown` returns, and naming it here is what lets a
// row CARRY the breakdown it was derived from instead of the screen fetching one for itself.
import type { EntitlementBreakdownData } from '@/components/leave/EntitlementBreakdown';
import type { EntitlementStatus } from '@/lib/entitlement-status';
import { balanceStoryTypeId, isPoolBorrower, type SharedLeaveBalanceInfo } from '@/lib/shared-leave-balance';
// r404 — the nine Employee Leave View switches, for the self audience's gate (`selfView`).
import { ESS_VIEW_COMPONENT_KEYS } from '@/core/ess-view';

/**
 * The Employee Balances table body (feedback 20c699f8), shared by the screen and its export so a
 * downloaded file can never disagree with what was on screen when it was downloaded.
 *
 * Sources are the employee's OWN two reads (`leaveBalances` + `leaveEntitlementBreakdown`) mapped through
 * the same pure `deriveBalanceRow` — a second derivation for HR would drift from the employee's screen and
 * the figure HR quotes would be the wrong one. The one deliberate difference: `essView` is emptied, because
 * per-component ESS hiding is a rule about SELF-SERVICE, not about what HR may look at.
 *
 * r242 — THE EXPLAIN BUTTON RIDES ON THAT SAME PAIR OF READS. Each row now carries the breakdown object it
 * was derived from (plus the balance row's `available` and per-type visual), which the screen hands to the
 * existing read-only side-sheet. Nothing here is recomputed and nothing is read twice: the button explains
 * the row beside it because it is literally holding the row's own working. If you ever need another figure
 * in that panel, take it off `b` or off `bd` — the moment it comes from anywhere else, HR's explanation and
 * HR's grid start answering as of two different instants.
 */
export type EmployeeBalanceRow = {
  leaveTypeId: string;
  leaveType: string;
  code: string;
  /** Leave-year/cycle the breakdown reconstructed against; null when no breakdown resolved. */
  entitlementYear: string | null;
  /**
   * r367 — THE SAME CYCLE, AS ITS TWO DATES. `entitlementYear` above is this window's opening year and is
   * what the grid PRINTS; these are what a link can filter on. Carried rather than re-derived so the
   * records the drill-down lists are the records the figure beside it was computed from — the whole point
   * of the item (Employee Balances and Employee Leave Record must agree for one employee, code and year).
   * Both null exactly when `entitlementYear` is null: no breakdown resolved, so there is no cycle to name.
   */
  cycleStart: string | null;
  cycleEnd: string | null;
  /** r279 — the EARNED TO DATE column. Field name unchanged (it is a stored ESS component key); only the
   *  label moved, and the carry it used to include came out. See components/leave/leave-balance-row.ts. */
  ytdEntitled: number | null;
  /** r279 — the FULL ENTITLEMENT column: `bd.eligibleDays`, the same figure the Explain button beside this
   *  row already shows as Eligible. Carried off the SAME `bd` as every other figure here, so the grid and
   *  the panel cannot quote two different full-year allowances. */
  fullEntitlement: number | null;
  /** 39136455 — the pooled TRANSFER, between Adjustment and Balance. Carried off the same
   *  `deriveBalanceRow` the employee's own grid uses, so HR's column and the employee's cannot disagree
   *  about how many days moved.
   *  2a57a007 — POSITIVE ON BOTH HALVES now (the pool's row used to carry a minus); the sign, and why the
   *  pooled-balance invariant is unaffected by it, are decided and explained in core/read.ts. */
  share: number | null;
  pendingShare: number | null;
  /** 31e39d74 — why YTD Entitled reads what it reads. Same value the employee's own screen shows, through
   *  the same `deriveBalanceRow`, so HR and the employee are never told two different stories about a 0.00. */
  entitlementStatus: EntitlementStatus;
  /** r209 — WHICH entitlement table this employee actually resolved to, so HR can confirm the right one was
   *  chosen instead of inferring it from the day count. Already computed by the breakdown (the winning
   *  template's name); it simply had no reader on this screen. null ⇒ nothing resolved, which the status
   *  beside it now explains in words. */
  entitlementTemplateName: string | null;
  /** 2a57a007 (r340) — THE POOL THIS ROW'S DAYS COME FROM, on a BORROWER's row only (null on the pool's own
   *  row and on every unpooled type). It is what the Entitlement caption names INSTEAD of an entitlement
   *  table, and it is also the fact that suppresses r209's red "no entitlement table" diagnostic for this one
   *  row — see `entitlementStatusCaption` (lib/shared-leave-balance.ts), which both the screen and the export
   *  read so the two cannot tell the same row apart differently. */
  entitlementFromPool: string | null;
  /** r209 — set when this row's figures are another leave type's pool (`balance_source_type_id`). HR's grid
   *  needs it for the same reason the employee's does: two rows carrying one balance read as two. */
  sharedBalance: SharedLeaveBalanceInfo | null;
  broughtForward: number | null;
  taken: number | null;
  pending: number;
  adjustment: number | null;
  overutilized: number | null;
  /** Brought-forward days lost this cycle: cap excess at year open + any expiry lapse realised by `asOf`. */
  forfeitedBf: number | null;
  balance: number | null;
  /** r242 — THE EXPLANATION PANEL'S DATA, AND IT IS THE VERY BREAKDOWN THIS ROW WAS DERIVED FROM.
   *
   *  The Explain button on HR's grid opens the same read-only side-sheet (`EntitlementBreakdown`) that /me
   *  and the personnel record already open. It is fed from `bd` below — the object `deriveBalanceRow` was
   *  handed one line earlier — so the panel and the row it sits on cannot describe different arithmetic.
   *  A second `leaveEntitlementBreakdown` call for the panel would be a THIRD source in the sense this
   *  file's header forbids: it would answer at a different instant, and HR would quote whichever of the
   *  two happened to be on screen. null ⇒ nothing resolved for the type, and the button is not offered. */
  breakdown: EntitlementBreakdownData | null;
  /** r242 — `PanelSummary.available`: leaveBalances' own `available` (ledger balance − pending), the one
   *  panel line that is NOT taken from the breakdown. Carried off the same `b` the figures above came
   *  from, exactly as /leave and /admin/personnel pass it. */
  available: number;
  /** r242 — display-only per-type theming (639fdf77) for the panel header. Already on the balance row. */
  visual: { color: string | null; icon: string | null; code: string | null };
  /** r303 (31492f74) — the HR explanation switch for the Explain panel, carrying whose pool the row's figures
   *  are (`sharedBalance` off the same balance row). Always set: this screen is HR's.
   *  2a57a007 (r340) — and `entitlementFromPool`, the one fact the panel cannot derive for itself: for a
   *  borrower the breakdown it is handed IS the pool's, so the borrower's row and the pool's own row look
   *  identical from inside the panel. Structural mirror of `HrLeaveSummaryExplanation`
   *  (components/leave/EntitlementBreakdown.tsx), which is where the consequence is documented.
   *  `leaveYearUse`: what joins Leave Taken, which counts leave, and the days deducted from this balance (`LeaveYearUse`). */
  hrExplanation: { sharedBalance: SharedLeaveBalanceInfo | null; entitlementFromPool: string | null; leaveYearUse?: { withoutBalance: number; noLongerShared: number } };
  /** HR's rows only: the parts of this leave year's leave that keep Leave Taken and Share from being the days deducted from the balance. */
  leaveYearUse?: LeaveYearUse;
  /** HR's rows only: leave was taken under this leave type, or from its balance by another one, in whatever leave year. Leave Taken says
   *  only the leave year shown, and a leave type whose leave is all in an earlier one still has records (`hasAnyFigure`). */
  everTaken?: boolean;
};

/**
 * THE LEAVE OF ONE LEAVE YEAR, AND THE BALANCE IT WAS DEDUCTED FROM. Leave Taken and Share count leave: also unpaid leave, leave without a balance,
 * and leave that was deducted from another leave type's balance while the two were linked. The balance counts what was deducted from it: also
 * what a leave type took that shares it no longer, or not for this employee. Leave Taken + Share - `withoutBalance` + `noLongerShared` is what was deducted.
 */
export type LeaveYearUse = { withoutBalance: DaysTaken[]; noLongerShared: { leaveTypeId: string; leaveType: string; days: number }[] };

/**
 * r404 (42e55e2b) — WHO IS READING THE ROWS. `'hr'` is Employee Balances and its export, and is the default,
 * so every caller that predates the audience is byte-identical. `'self'` is My Leave › Leave Details
 * (app/leave/details), where the employee reads THEIR OWN rows; see `selfView` below for exactly what changes.
 *
 * ⚠️ THE AUDIENCE IS NOT A SCOPE. It decides which leave types are listed and which figures are blanked; it
 * never decides WHOSE rows these are. `employmentId` does, and on the self page it comes from
 * `myEmployment(session)` and nothing else — RLS does not confine an HR admin or a manager to their own rows,
 * so a self page that took the id off the address would show HR anyone's balances under "your own record".
 */
export type BalanceAudience = 'hr' | 'self';

/**
 * r404 — A ROW AS THE EMPLOYEE MAY SEE IT. Every figure HR's row carries, but any figure the leave type's
 * Employee Leave View Configuration hides is `null` (the grid prints "—", the file an empty cell), never the
 * number. `available` and `pending` widen to nullable for that reason, which is why this is its own type
 * rather than `EmployeeBalanceRow`: HR's screen hands `available` to the Explain panel as a number and must
 * keep compiling exactly as it did.
 */
export type SelfBalanceRow = Omit<EmployeeBalanceRow, 'available' | 'pending'> & {
  available: number | null;
  pending: number | null;
};

/**
 * r404 — THE NINE ESS SWITCHES, APPLIED TO HR'S ROW. Pure, so it is unit-tested on its own.
 *
 * Column → switch. `deriveBalanceRow` (the employee's own /me grid) already gates four of these the same way
 * (available, taken, eligible, balance = available ∧ taken); this map is that rule made complete for the
 * sixteen-column table, and it is STRICTER, never looser:
 *   Entitlement ← eligible          Earned to Date ← ytdEntitled      Brought Forward ← broughtForward
 *   Taken, Share ← taken            Pending Approval ← pendingApproval
 *   Pending Share ← available ∧ pendingApproval (deriveBalanceRow: available only)
 *   Adjustment ← adjustment         Overutilized, Available Balance ← available
 *   Forfeited BF ← forfeited        Balance ← available ∧ taken
 * The resolved entitlement TABLE's name rides `eligible` (it is the caption of the Entitlement figure).
 *
 * THE EXPLAIN PANEL IS WITHHELD WHOLE WHEN ANY SWITCH IS OFF. The panel receives the full breakdown object as
 * a client prop, and its step-by-step sentences cross-reference figures (Available's sentence prints Taken
 * and Pending); `applyEssConfig` hides lines, not the numbers inside other lines' sentences or the RSC
 * payload. So a row with anything hidden gets no Explain button (an em dash), rather than a panel that can
 * be read for the figure the grid blanks. Production hides nothing today (plan, "GOOD TO KNOW").
 */
export function selfView(hr: EmployeeBalanceRow, essView: Record<string, boolean> | null | undefined): SelfBalanceRow {
  const on = (k: string) => essView?.[k] !== false;
  const showAvailable = on('available');
  const showTaken = on('taken');
  const showEligible = on('eligible');
  const showPending = on('pendingApproval');
  const allVisible = ESS_VIEW_COMPONENT_KEYS.every((k) => on(k));
  return {
    ...hr,
    fullEntitlement: showEligible ? hr.fullEntitlement : null,
    entitlementTemplateName: showEligible ? hr.entitlementTemplateName : null,
    ytdEntitled: on('ytdEntitled') ? hr.ytdEntitled : null,
    broughtForward: on('broughtForward') ? hr.broughtForward : null,
    taken: showTaken ? hr.taken : null,
    share: showTaken ? hr.share : null,
    pending: showPending ? hr.pending : null,
    pendingShare: showAvailable && showPending ? hr.pendingShare : null,
    adjustment: on('adjustment') ? hr.adjustment : null,
    overutilized: showAvailable ? hr.overutilized : null,
    forfeitedBf: on('forfeited') ? hr.forfeitedBf : null,
    balance: showAvailable && showTaken ? hr.balance : null,
    available: showAvailable ? hr.available : null,
    breakdown: allVisible ? hr.breakdown : null,
  };
}

/**
 * r404 — "LEAVE TYPES WITH NOTHING AT ALL ARE LEFT OUT" (the plan; the reporter's sample hides CGL, EXM, GD).
 * Read off HR's UNGATED row, so whether a row is listed never depends on which figures are hidden from it: a
 * type whose every figure is hidden but which holds days is still listed (as dashes), exactly as /leave still
 * draws its card. A retired type that still holds days has a non-zero Balance and stays.
 */
export function hasAnyFigure(hr: EmployeeBalanceRow): boolean {
  return [
    hr.fullEntitlement,
    hr.ytdEntitled,
    hr.broughtForward,
    hr.taken,
    hr.pending,
    hr.adjustment,
    hr.share,
    hr.pendingShare,
    hr.overutilized,
    hr.forfeitedBf,
    hr.balance,
    hr.available,
  ].some((v) => v != null && v !== 0) || hr.everTaken === true;
}

type BalanceRead = Awaited<ReturnType<typeof leaveBalancesTx>>[number];
type BreakdownRead = NonNullable<Awaited<ReturnType<typeof leaveEntitlementBreakdownTx>>>;

/** The leave taken by the date of the rows, and the name of a leave type, for the screens that print one that is not theirs. */
type LeaveTakenRead = { days: readonly DaysTaken[]; nameOf?: (leaveTypeId: string) => string | undefined };

/** The sum of some days, in the two decimals the columns store; never -0. */
const daysIn = (parts: readonly { days: number }[]) => Math.round(parts.reduce((sum, part) => sum + part.days, 0) * 100) / 100 || 0;

/**
 * LEAVE TAKEN AND SHARE OF THE LEAVE YEAR SHOWN, for HR (the page, its details and explanation, Leave History and the file of leave balances).
 * The balance read counts the leave of every leave year up to the date, which is what its other readers ask for; beside an entitlement of one
 * leave year it was too much. The leave year is the breakdown's, so for a shared balance it is the leave year of the leave type that
 * holds it, also in the rows of the ones that use it: their days are parts of that one balance.
 */
function ofLeaveYear(b: BalanceRead, bd: BreakdownRead, taken: LeaveTakenRead): { b: BalanceRead; use: LeaveYearUse } {
  const inYear = taken.days.filter((part) => part.on >= bd.cycleStart);
  const daysOf = (parts: readonly DaysTaken[], leaveTypeId: string) => daysIn(parts.filter((part) => part.filedTypeId === leaveTypeId));
  const balanceTypeId = balanceStoryTypeId(b);
  const contributions = b.sharedBalance?.contributions?.map((c) => ({ ...c, share: daysOf(inYear, c.leaveTypeId) }));
  const sharing = new Set([balanceTypeId, ...(contributions ?? []).map((c) => c.leaveTypeId)]);
  const own = daysOf(inYear, b.leaveTypeId);
  const notSharing = inYear.filter((part) => part.balanceTypeId === balanceTypeId && !sharing.has(part.filedTypeId));
  return {
    b: {
      ...b,
      taken: own,
      ...(b.sharedBalance ? {
        sharedBalance: { ...b.sharedBalance, contributions },
        share: b.leaveTypeId === balanceTypeId ? daysIn((contributions ?? []).map((c) => ({ days: c.share }))) : own,
      } : {}),
    },
    use: {
      withoutBalance: inYear.filter((part) => sharing.has(part.filedTypeId) && part.balanceTypeId !== balanceTypeId),
      noLongerShared: [...new Set(notSharing.map((part) => part.filedTypeId))]
        .map((leaveTypeId) => ({ leaveTypeId, leaveType: taken.nameOf?.(leaveTypeId) ?? '', days: daysOf(notSharing, leaveTypeId) }))
        .filter((c) => c.days !== 0),
    },
  };
}

/** One row, as every surface that shows it has it. `bd` is the breakdown of `balanceStoryTypeId(b)`, as at the same date. `taken`: for HR, the
 *  leave taken by that date, which is then counted for the leave year shown; without it Leave Taken and Share stay the balance read's own. */
function balanceRowOf(read: BalanceRead, bd: BreakdownRead | null, taken?: LeaveTakenRead): EmployeeBalanceRow {
  const { b, use } = taken && bd ? ofLeaveYear(read, bd, taken) : { b: read, use: undefined };
  // r209 — a BORROWER's figures are the pool's, so its entitlement story must be the pool's too
  // (`balanceStoryTypeId`). Reading its own empty breakdown here printed "YTD Entitled 0.00" and a red
  // "create an entitlement table for it" beside a balance the employee can spend — on this screen, in
  // its export, and in the side-sheet. Identity for every type that is not in a pool.
  const row = deriveBalanceRow({ ...b, essView: {} }, bd);
  /**
   * 2a57a007 — A BORROWER'S DAYS ARE REPORTED UNDER SHARE, AND THEREFORE NOT ALSO UNDER TAKEN.
   *
   * 690d4400 and 39136455 between them made `taken` the days FILED UNDER THIS CODE, which was right and
   * must not be reverted: before it, the Emergency Leave row printed the POOL's taken figure. But a
   * borrower's `share` is the very same days seen from the pool's side, so the row printed one day twice —
   * Taken 1.00 AND Share 1.00 — and a reader adding the columns found two days of Emergency Leave where
   * one was taken. Pending Approval and Pending Share are the identical pair, one decision earlier.
   *
   * ⚠️ WHICH LAYER, AND WHY THIS ONE. The zero happens HERE, in the Employee Balances row builder, which
   * is a DISPLAY layer shared by the screen and its export (so the downloaded file cannot disagree with
   * the screen it exports — this file's header states that invariant). It deliberately does NOT happen in
   * core/read.ts: `leaveBalances(...).taken` is `takenFiledBy`, still the honest answer to "how many days
   * of Emergency Leave did this person take", and it is what the /me grid, the Explain panel's Taken line
   * and every future consumer must keep reading. Nor in `deriveBalanceRow`, which is the pure mapping the
   * employee's own grid shares: this is a decision about ONE screen's two adjacent columns, not about what
   * a leave-balance row means.
   *
   * The POOL's row is untouched — its Taken is its own applications, and its Share is what it lent out.
   */
  const borrower = isPoolBorrower({ leaveTypeId: b.leaveTypeId, sharedBalance: row.sharedBalance });
  /**
   * 2a57a007 (r340) — THE POOL THIS ROW BORROWS FROM, NAMED ONCE AND READ THREE TIMES: the Entitlement
   * caption on the grid, the same caption in the export, and the Explain panel's statement of whose
   * figures it is showing (`hrExplanation` below). Null on the pool's own row and on every unpooled type.
   */
  const fromPool = borrower ? (row.sharedBalance?.sourceLeaveTypeName ?? null) : null;
  return {
    leaveTypeId: b.leaveTypeId,
    leaveType: row.leaveType,
    code: b.code ?? '',
    entitlementYear: bd ? bd.cycleStart.slice(0, 4) : null,
    cycleStart: bd ? bd.cycleStart : null,
    cycleEnd: bd ? leaveCycleEnd(bd.cycleStart) : null,
    /**
     * 2a57a007 (r340) — A BORROWER'S ENTITLEMENT IS ITS OWN, AND IT IS NOTHING.
     *
     * `bd` above is the POOL's breakdown, deliberately (see `balanceStoryTypeId`, and read the r209 note
     * it carries before touching that). But Entitlement and Earned to Date are statements about THIS
     * leave type, and taking them off the pool's breakdown printed the reporter's screen: Emergency
     * Leave 7.00 / 2.50, beside a Balance of 0.00, naming Annual Leave's entitlement table as if it were
     * its own. Both of those cannot be true and the false one is the entitlement — `core/read.ts` already
     * sets a borrower's `accrued` and `balance` to 0.00 for exactly this reason ("it has no entitlement
     * and no balance of its own, which is the honest statement").
     *
     * r279's PROPERTY IS UNCHANGED AND IS WHY THE NON-BORROWER HALF READS `row.` AND NOTHING ELSE: one
     * breakdown, one `deriveBalanceRow`, never a second resolver
     * (test/r279-earned-and-full-entitlement.test.ts pins both halves of each expression by name — it was
     * UPDATED for this item, because the decision it pinned is the one this item reverses).
     *
     * UNCONDITIONAL, not `row.x == null ? null : 0` like `taken` below, and the difference is deliberate:
     * `taken`'s null is an ESS-HIDDEN figure, which must never become a 0.00 claim, whereas these two
     * read null only when NO breakdown resolved — and a borrower's own entitlement is 0.00 whether or
     * not the POOL resolved one. This builder empties `essView` (see the file header), so no ESS gate
     * reaches here; if it ever gains an ESS-gated caller, gate these the way `taken` is gated.
     */
    ytdEntitled: borrower ? 0 : row.ytdEntitled,
    fullEntitlement: borrower ? 0 : row.fullEntitlement,
    share: row.share,
    pendingShare: row.pendingShare,
    entitlementStatus: row.entitlementStatus,
    // 2a57a007 (r340) — and it does NOT name the pool's table. "Entitlement table: Executive Annual
    // Leave" on the Emergency row claimed a table this type does not have and must never have; the
    // caption `entitlementFromPool` drives says where the days actually come from instead.
    entitlementTemplateName: borrower ? null : (bd?.entitlementTemplateName ?? null),
    // 2a57a007 (r340) — the pool's NAME, which is the whole of what a borrower has to say about its own
    // entitlement. Off `row.sharedBalance` (the descriptor `leaveBalances` attached), never re-derived.
    entitlementFromPool: fromPool,
    sharedBalance: row.sharedBalance,
    broughtForward: row.broughtForward,
    // 2a57a007 — see `borrower` above: a borrower's days print under Share / Pending Share only.
    // `row.taken` (null) stays null — an ESS-hidden figure must not become a 0.00 claim.
    taken: borrower ? (row.taken == null ? null : 0) : row.taken,
    pending: borrower ? 0 : b.pending,
    adjustment: row.adjustment,
    overutilized: row.overutilized,
    // What the yearly expiry should have taken is worked out with today's balance and leave, and both can change after it ran. For HR it is
    // never less than what was really taken, in one entry or in several: the entries are what the details list under this figure.
    forfeitedBf: bd ? (taken ? Math.max(bd.forfeited, bd.forfeitedThisCycle) : bd.forfeited) : null,
    balance: row.balance,
    // r242 — the SAME `bd` that produced every figure above, handed on rather than re-read.
    breakdown: bd,
    available: b.available,
    visual: { color: b.color, icon: b.icon, code: b.code },
    // 2a57a007 (r340) — AND THE PANEL IS TOLD THE SAME FACT, off the same local, because the panel is the
    // plan's THIRD surface and it was reading the pool's Entitlement under a grid row that reads 0.00.
    // See components/leave/LeaveDetailsPanel.tsx: the figures below the statement stay the POOL's whole
    // closing column (zeroing them there would break the identity §1 adds up to and trip the explain
    // module's sum-guards); what the panel gains is the borrower's own fact, said before they are read.
    hrExplanation: {
      sharedBalance: row.sharedBalance, entitlementFromPool: fromPool,
      ...(use ? { leaveYearUse: { withoutBalance: daysIn(use.withoutBalance), noLongerShared: daysIn(use.noLongerShared) } } : {}),
    },
    ...(use ? { leaveYearUse: use, everTaken: read.taken !== 0 || read.share !== 0 } : {}),
  };
}

/**
 * 0c66303a — THE SAME ROWS FOR THE FILE OF LEAVE BALANCES: these leave types of each of these employees, every employee read together. The two
 * reads behind a row are HR's own (the options below are the ones `employeeBalanceRows` gives them for HR), so the file and the Leave
 * Entitlement tab cannot disagree about a figure. A file shows no working, so its rows do not hold on to the breakdown they came from.
 */
export async function employeeBalanceRowsOfManyTx(tx: Tx, ctx: SessionContext, typesOf: ReadonlyMap<string, readonly string[]>, asOf: string, locale: string): Promise<Map<string, EmployeeBalanceRow[]>> {
  const out = new Map<string, EmployeeBalanceRow[]>();
  const employmentIds = [...typesOf.keys()];
  if (employmentIds.length === 0) return out;
  const inputs = await readManyOwnLeaveInputsTx(tx, { employmentIds, leaveTypeIds: [...new Set([...typesOf.values()].flat())], asOf });
  const readOf = await leaveBalancesOfManyTx(tx, ctx, employmentIds, locale, { includeHidden: true, includeArchived: true, includeIneligible: true }, inputs);
  for (const [employmentId, typeIds] of typesOf) {
    const { balances, breakdown } = await readOf(employmentId);
    const wanted = balances.filter((b) => typeIds.includes(b.leaveTypeId));
    const stories = new Map<string, BreakdownRead | null>();
    for (const b of wanted) { const id = balanceStoryTypeId(b); if (!stories.has(id)) stories.set(id, await breakdown(id)); }
    const taken = { days: inputs.of(employmentId).daysTaken(asOf) };
    out.set(employmentId, wanted.map((b) => ({ ...balanceRowOf(b, stories.get(balanceStoryTypeId(b)) ?? null, taken), breakdown: null })));
  }
  return out;
}

export function employeeBalanceRows(
  ctx: SessionContext,
  employmentId: string,
  asOf: string,
  locale: string,
  filter?: { q?: string; typeIds?: string[]; dir?: 'asc' | 'desc' },
  opts?: { audience?: 'hr'; requestedTypeIds?: string[]; tx?: Tx; includeIneligible?: boolean; /** 0c66303a — the employment's own leave rows, read by the caller in `tx`: the balance read is answered from them. */ inputs?: OwnLeaveInputs },
): Promise<EmployeeBalanceRow[]>;
export function employeeBalanceRows(
  ctx: SessionContext,
  employmentId: string,
  asOf: string,
  locale: string,
  filter: { q?: string; typeIds?: string[]; dir?: 'asc' | 'desc' },
  opts: { audience: 'self'; tx?: Tx; onTypesRead?: (leaveTypeIds: string[]) => void },
): Promise<SelfBalanceRow[]>;
export async function employeeBalanceRows(
  ctx: SessionContext,
  employmentId: string,
  asOf: string,
  locale: string,
  filter: { q?: string; typeIds?: string[]; dir?: 'asc' | 'desc' } = {},
  opts: { audience?: BalanceAudience; requestedTypeIds?: string[]; tx?: Tx; includeIneligible?: boolean; inputs?: OwnLeaveInputs; onTypesRead?: (leaveTypeIds: string[]) => void } = {},
): Promise<EmployeeBalanceRow[] | SelfBalanceRow[]> {
  const self = opts.audience === 'self';
  const hrTx = self ? undefined : opts.tx;
  if (!self && !hrTx) return withTenant(ctx, (tx) => employeeBalanceRows(ctx, employmentId, asOf, locale, filter, { ...opts, audience: 'hr', tx }));
  // HR's Leave Taken and Share are those of the leave year shown, so HR's rows always have the dated leave behind them, in one statement that
  // also answers the balance read below. The employee's own Leave Details explains the whole balance, earlier leave years included: it stays as it is.
  const inputs = hrTx ? opts.inputs ?? await readOwnLeaveInputsTx(hrTx, employmentId, asOf) : undefined;
  // 994a5287: `includeHidden` — this is HR's own screen, so a leave type HR has hidden from EMPLOYEE
  // self-service must still be listed here. Without it the reporter's "some Leave Types may not appear"
  // reproduced exactly: a visible_to_employee=false type was absent from these rows. The eligible-but-
  // inactive types (0.00, no ledger entry) were already handled inside leaveBalances since R18.
  //
  // 3ddae357: `asOf` — the SAME date the breakdown below already took. It was threaded into one read and
  // not the other, so five columns moved with the As-at date and four (Taken, Pending Approval,
  // Overutilized, Balance) answered for the whole record whatever date was typed. Passing it here is the
  // whole of the fix on this side: `deriveBalanceRow` maps whatever it is handed and needs no change,
  // which is exactly the property to preserve — HR's screen and the employee's own screen keep ONE
  // derivation.
  //
  // ec991c2a: `includeArchived` for the SAME reason and with the same boundary. Archiving a leave type
  // retires it from the employee's own list; it does not delete the balance sitting under it, and this is
  // the screen HR opens to answer "what does this person hold". Production has ANNUAL archived with 759
  // days across 55 employments — an admin screen that stopped showing those days would be a worse defect
  // than the one this item fixes.
  // d272834b — `includeIneligible: true` joins `includeHidden` / `includeArchived`, same call, same asOf.
  // This is the HR screen the item's remediation is read from: the 55 employments holding a net 98-day
  // Maternity balance they were never eligible for are findable here and nowhere the employee can see.
  //
  // r404 (42e55e2b) — THE SELF AUDIENCE READS THE SAME FUNCTION WITH THE EMPLOYEE'S OWN FLAGS: hidden types
  // stay hidden (visible_to_employee=false — production's Emergency Leave), ineligible types stay out (the
  // default every employee screen uses), and archived types are KEPT for the reason ec991c2a gives above: a
  // retired type still holding days is days the employee holds. The pool's Share is computed inside
  // `leaveBalances` BEFORE its visibility filter, so the hidden Emergency Leave's days still appear in Annual
  // Leave's Share column and its "EL" badge — the plan says so in as many words.
  const balanceOptions = self ? { includeHidden: false, includeArchived: true, includeIneligible: false, asOf } : { includeHidden: true, includeArchived: true, includeIneligible: true, asOf };
  // faec69d3 — `includeIneligible: false` is an HR OPT-IN for the Leave Management overview, which lists only the
  // types that apply to the employee and names the ineligible ones that still hold days in a line under its table
  // instead. Omitted, HR reads exactly as above (Employee Balances and its export are unchanged).
  if (!self && opts.includeIneligible === false) balanceOptions.includeIneligible = false;
  const balances = opts.tx ? await leaveBalancesTx(opts.tx, ctx, employmentId, locale, balanceOptions, inputs) : await leaveBalances(ctx, employmentId, locale, balanceOptions);
  // 6c8fb705 — Leave Details offers the leave years of every type the employee may see, whatever is searched for and
  // whether or not it holds anything on this date. Told here rather than read again.
  opts.onTypesRead?.(balances.map((b) => b.leaveTypeId));
  // r303 (31492f74): `derivation: true` — this is an HR screen, and its Explain panel prints the per-line working.
  // Same read, same date; the working rides on the very `bd` every figure in the row comes from.
  const selectedBalances = opts.requestedTypeIds ? balances.filter(b => opts.requestedTypeIds!.includes(b.leaveTypeId)) : balances;
  const storyIds = [...new Set(selectedBalances.flatMap(b => [b.leaveTypeId, balanceStoryTypeId(b)]))];
  const breakdowns = await Promise.all(
    storyIds.map((id) => opts.tx ? leaveEntitlementBreakdownTx(opts.tx, ctx, employmentId, id, asOf, locale, { derivation: true }) : leaveEntitlementBreakdown(ctx, employmentId, id, asOf, locale, { derivation: true })),
  );
  const byType = new Map(breakdowns.filter((x) => x != null).map((x) => [x!.leaveTypeId, x!]));

  const typeIds = filter.typeIds ?? [];
  const needle = filter.q?.trim().toLowerCase();
  const taken = inputs && {
    days: inputs.daysTaken(asOf),
    nameOf: (leaveTypeId: string) => { const type = inputs.types.find((t) => t.id === leaveTypeId); return type && pickName(type.name, type.i18n, locale); },
  };
  const rows = selectedBalances
    .map((b) => balanceRowOf(b, byType.get(balanceStoryTypeId(b)) ?? null, taken))
    .filter((r) => (typeIds.length ? typeIds.includes(r.leaveTypeId) : true))
    // Search is on the leave CODE, with the type name folded in so searching "Annual" also works — a
    // code-only match would strand anyone who knows the type by name and not by its three letters.
    .filter((r) => (needle ? `${r.code} ${r.leaveType}`.toLowerCase().includes(needle) : true));

  // Default A→Z by leave code; rows with no code fall back to the type name so they do not clump under ''.
  const key = (r: EmployeeBalanceRow) => r.code || r.leaveType;
  const mul = filter.dir === 'desc' ? -1 : 1;
  const sorted = rows.sort((a, b) => mul * key(a).localeCompare(key(b), locale, { sensitivity: 'base' }));
  if (!self) return sorted;
  // r404 — THE SELF AUDIENCE IS HR'S ROW, NARROWED, AND NEVER A SECOND DERIVATION. The figures above came off
  // the very expression HR's screen prints; the employee's version drops the types with nothing at all
  // (`hasAnyFigure`, read on the ungated row) and then blanks what the leave type hides (`selfView`, with the
  // borrower's OWN type's switches — `b.essView` — not the pool's). test/r404-leave-details.test.ts pins the
  // equivalence field for field against an HR session for the same employee and date.
  const essByType = new Map(balances.map((b) => [b.leaveTypeId, b.essView] as const));
  const storyByType = new Map(balances.map((b) => [b.leaveTypeId, balanceStoryTypeId(b)] as const));
  const allOn = (ess: Record<string, boolean> | null | undefined) => ESS_VIEW_COMPONENT_KEYS.every((k) => ess?.[k] !== false);
  return sorted.filter(hasAnyFigure).map((r) => {
    const v = selfView(r, essByType.get(r.leaveTypeId));
    // A borrower row's Explain data is the POOL's breakdown (`balanceStoryTypeId`), so the pool's switches
    // gate it too: a pool that hides a figure must not have it read off a borrower's panel. A pool this
    // read did not return (hidden or ineligible) withholds the panel rather than being presumed visible.
    const story = storyByType.get(r.leaveTypeId);
    if (v.breakdown && story && story !== r.leaveTypeId && (!essByType.has(story) || !allOn(essByType.get(story)))) {
      return { ...v, breakdown: null };
    }
    return v;
  });
}
