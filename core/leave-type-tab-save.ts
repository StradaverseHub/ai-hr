/**
 * 3ac01b97 (owner-approved plan) — ONE SAVE PER TAB OF THE LEAVE TYPE SCREEN.
 *
 * Every card on a tab of Leave Setting › Entitlements › (a leave type) used to have its own Save, each writing
 * only that card. The tab now has one Save, and it saves every changed card on the tab TOGETHER:
 *
 *   · each card is applied by the SAME service its own Save called (`updateLeaveType`, `setLeaveTypeRules`,
 *     `setLeaveTypeDefaultTemplate`, `saveLeaveTypeSchedule`, `saveLeaveTypeProration`, and for the pay items
 *     core/leave-unpaid-pay-item.ts), with the same validation, locks and audit event —
 *     one event per card, exactly as before;
 *   · all of them run in ONE tenant transaction, in card order (the order on screen). Each card runs in its own
 *     savepoint so that every refusal is collected, not just the first; if ANY card is refused the whole
 *     transaction rolls back and nothing on the tab is saved. That is the promise "if any card has a problem,
 *     nothing on the tab is saved";
 *   · cards the administrator did not change are never sent, so their columns are not written at all.
 *
 * Tenant scope: the transaction is the session's (`withTenant`), and the leave type is read under it with an
 * explicit tenant filter before any card runs, so another tenant's leave type is refused as missing. Every card is
 * applied to THAT leave type: the id a card posted is never used.
 *
 * One name per save: only the details card (identity marker) edits the name; every other leave-type card posts the
 * name it was drawn with as its hidden `name`, because `updateLeaveType` always writes one. That posted copy can be
 * older than what is stored (the type renamed on another tab, the page not yet redrawn), and written back it would
 * undo the rename. So the details card's name is used when it is in the batch, and otherwise the name stored now —
 * never a copy a card carried.
 *
 * Work that must see COMMITTED configuration (the cohort recalculation after the earning method is set for the
 * first time, or after the default table changes) is reported to the caller, which starts it after the commit —
 * as the per-card actions do.
 */
import { and, eq } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { leaveType } from '../db/schema';
import { setLeaveTypeRules, updateLeaveType } from './admin';
import { lockLeaveDependenciesWaitTx, lockLeaveDependencyConfigurationWaitTx } from './leave-dependency-lock';
import { setLeaveTypeDefaultTemplate } from './entitlement-template';
import { assertNoEntitlementTableOverlapTx } from './entitlement-selection';
import { saveLeaveTypeProration, type LeaveTypeProrationTicks } from './leave-type-proration';
import { saveLeaveTypeSchedule, type LeaveTypeScheduleSettings } from './leave-type-schedule';
import {
  assertUnpaidPayItemTx, setLeaveTypeNegativePayItem, setLeaveTypeResignationPayItems, setLeaveTypeUnpaidPayItem, type ResignationPayItem,
} from './leave-unpaid-pay-item';
import { todayInKualaLumpur } from '../lib/hr-date';
import { leaveTypeAllowsUnpaid, leaveTypeHasNoBalance, leaveTypeUnpaidWithBalance } from '../lib/leave-entitlement-type';

/**
 * The most cards one tab holds. 54667f1a, d5444f97, 80f9d462: Leave Policy holds 7 card forms (Leave Cycle, Earning Method with
 * rounding, the Automatic Entitlement Scheduler, Allow proration, Negative Balance, Unpaid Leave, When an employee resigns) and Application Rules 11 (Application Limits, Minimum Advance Notice, how days are counted,
 * Half-day shifts, the day types also counted, Backdated leave, Attachment, Supporting Document, Reason, Apply Notice and Cancel
 * Approved Leave; acf8325b made Attachment and Reason two cards); test/69d66f90-leave-policy-one-page.dom.test.tsx counts them on the drawn pages. Until 565e61c4 all of
 * them were on Leave Policy (69d66f90 Stage 1), and until 4a310717 the default entitlement table was the twentieth: a page
 * opened before either still sends them together under `policy`, so the bound stays at 20. It refuses a hand-made request;
 * it never trims one.
 */
export const LEAVE_TYPE_TAB_MAX_CARDS = 20;

type UpdateLeaveTypeParams = Parameters<typeof updateLeaveType>[1];
type SetLeaveTypeRulesParams = Parameters<typeof setLeaveTypeRules>[1];

/** One changed card, already read from what it posted (app/admin/actions.ts reads each card's form). */
export type LeaveTypeTabCommand =
  | { kind: 'type'; identity: boolean; params: UpdateLeaveTypeParams }
  | { kind: 'rules'; params: SetLeaveTypeRulesParams }
  | { kind: 'defaultTable'; templateLineageId: string | null }
  /** d5444f97 — Leave Policy's Unpaid Leave: Allow Unpaid Leave (`allowUnpaid`) and the pay item it needs. A page opened before
   *  the section had one box posts `paidOnPage` too. An absent pay item was not on the page: what is stored stays. */
  | { kind: 'unpaidLeave'; params: UpdateLeaveTypeParams; payItemId?: string | null }
  /** d5444f97 — Leave Policy's Negative Balance with its pay item. Null clears the item; absent leaves it as stored. */
  | { kind: 'negativeBalance'; params: UpdateLeaveTypeParams & { allowNegativeBalance: boolean; maxNegativeBalance: number | null }; payItemId?: string | null }
  /** d5444f97 — Leave Policy's "When an employee resigns", on Annual Leave. */
  | { kind: 'resignationPayItems'; payItemIds: Record<ResignationPayItem, string | null> }
  /** d5444f97 — the pay item of a negative balance alone, from a Payroll Impact page opened before that step was removed. */
  | { kind: 'negativePayItem'; payItemId: string | null }
  /** dea9ee30, 80f9d462 — Leave Policy's Automatic Entitlement Scheduler. */
  | { kind: 'schedule'; settings: LeaveTypeScheduleSettings }
  /** 80f9d462 — Allow proration, under the scheduler: who gets only a part of the year's leave. */
  | { kind: 'proration'; ticks: LeaveTypeProrationTicks };

/** A refusal of the whole request, before any card ran. */
export class LeaveTypeTabError extends Error {
  constructor(
    public readonly code: 'invalid' | 'notFound',
    message: string,
  ) {
    super(message);
    this.name = 'LeaveTypeTabError';
  }
}

export type LeaveTypeTabFailure = { index: number; error: unknown };
export type LeaveTypeTabOutcome =
  | { ok: true; unconfiguredCleared: boolean; defaultTableSaved: boolean }
  | { ok: false; failures: LeaveTypeTabFailure[] };

/** Thrown inside the transaction after the last card when any card was refused, so that it rolls back. */
class TabRolledBack extends Error {}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function saveLeaveTypeTab(
  ctx: SessionContext,
  p: {
    leaveTypeId: string;
    commands: LeaveTypeTabCommand[];
    /** 16282297 — which tab's Save this is. 'entitlement' (the retired Leave Policy step, still accepted from an old
     *  page) and 'policy' (69d66f90: the Leave Policy tab's one Save) add the entitlement table overlap guard below.
     *  'payroll' was Payroll Impact, whose cards are on Leave Policy (d5444f97): a page opened before that still saves them.
     *  565e61c4: 'application' (Application Rules) adds nothing: none of its cards decides who gets which table. A card is
     *  applied whichever tab names it, so an older page's application cards under 'policy' save as they did. */
    tab?: string;
  },
): Promise<LeaveTypeTabOutcome> {
  const leaveTypeId = String(p?.leaveTypeId ?? '');
  if (!UUID.test(leaveTypeId)) throw new LeaveTypeTabError('invalid', 'Choose a leave type.');
  const commands = Array.isArray(p?.commands) ? p.commands : [];
  if (commands.length === 0 || commands.length > LEAVE_TYPE_TAB_MAX_CARDS) {
    throw new LeaveTypeTabError('invalid', 'Nothing to save.');
  }
  // One name per save (see the header): the details card's, when it is in the batch.
  const renamedTo = commands.find((c): c is Extract<LeaveTypeTabCommand, { kind: 'type' }> => c.kind === 'type' && c.identity)
    ?.params.name;

  // 54667f1a — the earning method this Save leaves, when its card is among them: Leave Cycle and Balance Deduction Source are
  // judged against it, so changing the method to Yearly Accrual on the 1st day and the cycle to a quota is one Save.
  const earningMethodAfter = commands.find((c): c is Extract<LeaveTypeTabCommand, { kind: 'rules' }> => c.kind === 'rules' && c.params.accrualMethod !== undefined)
    ?.params.accrualMethod;

  const failures: LeaveTypeTabFailure[] = [];
  let unconfiguredCleared = false;
  let defaultTableSaved = false;
  try {
    await withTenant(ctx, async (tx) => {
      // 0daeb440 — every card takes this lock first. Taken here once, the save waits its turn once: a refusal is the whole save's
      // (LeaveDependencyUnavailable), not one card's after another, each having waited as long.
      // The scheduler's section alone needs the settings to hold still, not to itself (core/leave-type-schedule.ts,
      // core/leave-type-proration.ts), so background work is not in its way.
      if (commands.every((c) => c.kind === 'schedule' || c.kind === 'proration')) await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, []);
      else await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
      const [type] = await tx
        .select({
          id: leaveType.id, name: leaveType.name, paid: leaveType.paid, allowUnpaidLeave: leaveType.allowUnpaidLeave,
          entitlementType: leaveType.entitlementType, allowNegativeBalance: leaveType.allowNegativeBalance, maxNegativeBalance: leaveType.maxNegativeBalance,
        })
        .from(leaveType)
        .where(and(eq(leaveType.tenantId, ctx.tenantId), eq(leaveType.id, leaveTypeId)))
        .limit(1);
      if (!type) throw new LeaveTypeTabError('notFound', 'That leave type does not exist.');
      const nameToWrite = renamedTo ?? type.name;
      // Card order is the order on screen. Bounded by LEAVE_TYPE_TAB_MAX_CARDS: one step per changed card, never
      // per employee or per company.
      for (const [index, command] of commands.entries()) {
        try {
          await tx.transaction(async (savepoint) => {
            switch (command.kind) {
              case 'type':
                await updateLeaveType(
                  ctx,
                  { ...command.params, id: leaveTypeId, name: command.identity ? command.params.name : nameToWrite, earningMethodAfter },
                  savepoint,
                );
                return;
              case 'rules': {
                const saved = await setLeaveTypeRules(ctx, { ...command.params, id: leaveTypeId }, savepoint);
                if (saved?.unconfiguredCleared) unconfiguredCleared = true;
                return;
              }
              case 'defaultTable':
                await setLeaveTypeDefaultTemplate(ctx, { leaveTypeId, templateLineageId: command.templateLineageId }, savepoint);
                defaultTableSaved = true;
                return;
              case 'unpaidLeave': {
                // The box is written, locked and recorded only when it changed, or when the page may be out of date: the service
                // then refuses it (`page_changed`). While no day may be unpaid, the pay item is not on the screen and stays as saved.
                const { allowUnpaid, paidOnPage } = command.params;
                const ticked = allowUnpaid?.ticked ?? leaveTypeAllowsUnpaid(type);
                const outdated = (allowUnpaid !== undefined && allowUnpaid.under !== (leaveTypeHasNoBalance(type) ? 'none' : 'balance'))
                  || (paidOnPage !== undefined && paidOnPage !== type.paid);
                if (ticked !== leaveTypeAllowsUnpaid(type) || outdated) {
                  await updateLeaveType(ctx, { ...command.params, id: leaveTypeId, name: nameToWrite }, savepoint);
                }
                if (command.payItemId !== undefined && (ticked || leaveTypeUnpaidWithBalance(type))) {
                  await setLeaveTypeUnpaidPayItem(ctx, { leaveTypeId, payItemId: command.payItemId }, savepoint);
                }
                return;
              }
              case 'negativeBalance': {
                // The pay item's writer reads the setting this same save leaves, so both are set in one go. Not allowed, the
                // item is not on the screen and stays as saved.
                const { allowNegativeBalance, maxNegativeBalance } = command.params;
                const maximum = allowNegativeBalance ? maxNegativeBalance : null;
                const stored = type.maxNegativeBalance == null ? null : Number(type.maxNegativeBalance);
                if (allowNegativeBalance !== type.allowNegativeBalance || maximum !== stored) {
                  await updateLeaveType(ctx, { ...command.params, id: leaveTypeId, name: nameToWrite }, savepoint);
                }
                if (allowNegativeBalance && command.payItemId !== undefined) {
                  await setLeaveTypeNegativePayItem(ctx, { leaveTypeId, payItemId: command.payItemId }, savepoint);
                }
                return;
              }
              case 'resignationPayItems':
                await setLeaveTypeResignationPayItems(ctx, { leaveTypeId, payItemIds: command.payItemIds }, savepoint);
                return;
              case 'negativePayItem':
                await setLeaveTypeNegativePayItem(ctx, { leaveTypeId, payItemId: command.payItemId }, savepoint);
                return;
              // After Leave Cycle and Earning Method, so it is judged against what this same Save leaves.
              case 'schedule':
                await saveLeaveTypeSchedule(ctx, { leaveTypeId, ...command.settings }, savepoint);
                return;
              // After Leave Cycle: a change of it writes a row with the ticks as they were, and this one stands on top.
              case 'proration':
                await saveLeaveTypeProration(ctx, { leaveTypeId, ...command.ticks }, savepoint);
                return;
              default:
                throw new LeaveTypeTabError('invalid', 'That card cannot be saved here.');
            }
          });
        } catch (error) {
          failures.push({ index, error });
        }
      }
      // 16282297 — THE ENTITLEMENT TAB'S SAVE RUNS THE SAME OVERLAP CHECK the selection save runs, after its cards and
      // inside the same transaction, so it reads what would be committed (the default table choice included: the
      // default is never a conflict). An employee inside two of this type's tables refuses the whole tab, by name.
      // 69d66f90 Stage 1 — the Leave Policy tab saves every section in one go (`tab: 'policy'`). The guard runs when
      // the batch holds the earning method's rules card or the default table (4a310717: sent only by a page opened before
      // it moved to the Entitlement Table step), exactly the cards the retired entitlement step's Save carried that can
      // change who receives which table; a save of application rules alone is not refused for an overlap it cannot have
      // caused.
      const tablesTouched = commands.some((c) => c.kind === 'rules' || c.kind === 'defaultTable');
      if (failures.length === 0 && (p.tab === 'entitlement' || (p.tab === 'policy' && tablesTouched))) {
        try {
          await assertNoEntitlementTableOverlapTx(tx, { leaveTypeId, asOf: todayInKualaLumpur() });
        } catch (error) {
          failures.push({ index: -1, error });
        }
      }
      // d5444f97 (D2) — a leave type that is unpaid, or allows unpaid leave, has a pay item: asked when Unpaid Leave was changed, on
      // its card or by any other card that turns one of the two on. A leave type saved without one before is reminded on the
      // screen, and holds no other setting back. Read after the cards, so it is what would be committed.
      const unpaidTouched = commands.some((c) => c.kind === 'unpaidLeave' || (c.kind === 'type' && (c.params.paid === false || c.params.allowUnpaidLeave === true || c.params.allowUnpaid?.ticked === true)));
      if (failures.length === 0 && unpaidTouched) {
        try {
          await assertUnpaidPayItemTx(tx, ctx, leaveTypeId);
        } catch (error) {
          failures.push({ index: -1, error });
        }
      }
      if (failures.length > 0) throw new TabRolledBack('A card was refused; nothing on the tab is saved.');
    });
  } catch (e) {
    if (e instanceof TabRolledBack) return { ok: false, failures };
    throw e;
  }
  return { ok: true, unconfiguredCleared, defaultTableSaved };
}
