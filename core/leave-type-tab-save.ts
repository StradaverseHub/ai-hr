/**
 * 3ac01b97, 10581fd1 (owner-approved plans) — ONE SAVE FOR A LEAVE TYPE, ALL ITS STEPS TOGETHER.
 *
 * Every card of a leave type's screen (Leave Configuration › a leave type) used to have its own Save, each writing only that
 * card; then each step had one. Now the screen has one, and it saves every changed card of every step TOGETHER:
 *
 *   · each card is applied by the SAME service its own Save called (`updateLeaveType`, `setLeaveTypeRules`,
 *     `setLeaveTypeDefaultTemplate`, `updateEntitlementTemplateTx` for an open entitlement table, `saveEntitlementTableSelectionTx`
 *     for its employees (45febbb2), `saveLeaveTypeSchedule`, `saveLeaveTypeProration`, and for the pay items
 *     core/leave-unpaid-pay-item.ts), with the same validation, locks and audit event — one event per card, exactly as before;
 *   · all of them run in ONE tenant transaction, in card order (the order on screen, step after step). Each card runs in its
 *     own savepoint so that every refusal is collected, not just the first; if ANY card is refused the whole transaction rolls
 *     back and nothing is saved. That is the promise "if any card has a problem, nothing is saved";
 *   · cards the administrator did not change are never sent, so their columns are not written at all.
 *
 * SETTINGS THAT DEPEND ON EACH OTHER ARE JUDGED AS THE SAVE LEAVES THEM, never on a state between two cards:
 *   · Entitlement Type and Allow Unpaid Leave are one write (`updateLeaveType` once): the closed payroll check, the Emergency
 *     Leave check and the employees with a balance are asked about the leave type HR asked for;
 *   · the earning method, Leave Cycle and “Follow RL Credit” know each other's new value (`sameSave`);
 *   · the ticks of Allow proration come after Leave Cycle, whose change writes a row with the ticks as they were: the last row has
 *     both, and the work that starts after the commit reads it;
 *   · the employees of a table come after the table itself and after the default table: they are judged on the tables this Save leaves;
 *   · the Automatic Entitlement Scheduler is saved last, and a schedule HR did not touch is asked once, after the last card,
 *     whether the leave type can still be on it.
 *
 * NOBODY'S WORK IS WRITTEN OVER (D4). A card may come with what it was drawn with (core/leave-type-drawn.ts). All of them are
 * compared under the leave configuration lock, before the first write, because an earlier card of the same Save changes the same
 * row. A card somebody else changed meanwhile is refused. A page that sends nothing to compare is saved as it always was. The employees
 * of a table are compared there too, with the `basis` of the figures HR saw: it holds every table of the leave type and who is in it,
 * and always has to come with them (45febbb2).
 *
 * Tenant scope: the transaction is the session's (`withTenant`), and the leave type is read under it with an
 * explicit tenant filter before any card runs, so another tenant's leave type is refused as missing. Every card is
 * applied to THAT leave type: the id a card posted is never used, and a table of another leave type is refused.
 *
 * One name per save: only the details card (identity marker) edits the name; every other leave-type card posts the
 * name it was drawn with as its hidden `name`, because `updateLeaveType` always writes one. That posted copy can be
 * older than what is stored (the type renamed on another tab, the page not yet redrawn), and written back it would
 * undo the rename. So the details card's name is used when it is in the batch, and otherwise the name stored now —
 * never a copy a card carried.
 *
 * Work that must see COMMITTED configuration (the cohort recalculation after the earning method is set for the
 * first time, or after an entitlement table or the default table changes) is reported to the caller, which starts it ONCE,
 * after the commit.
 */
import { and, eq } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { leaveType } from '../db/schema';
import { setLeaveTypeRules, updateLeaveType } from './admin';
import { lockLeaveDependenciesWaitTx, lockLeaveDependencyConfigurationWaitTx } from './leave-dependency-lock';
import { EntitlementTableEditError, setLeaveTypeDefaultTemplate, updateEntitlementTemplateTx } from './entitlement-template';
import { assertNoEntitlementTableOverlapTx, assertSelectionStillAsSeenTx, saveEntitlementTableSelectionTx, type SavedSelection, type SaveSelectionInput } from './entitlement-selection';
import { EmployeeSelectionError } from './employee-selection';
import { LeaveTypeNoBalanceError } from './leave-no-balance';
import { leaveTypeDrawnOf, leaveTypeDrawnSql } from './leave-type-drawn';
import { saveLeaveTypeProration, type LeaveTypeProrationTicks } from './leave-type-proration';
import { onScheduleSql, saveLeaveTypeSchedule, stopLeaveTypeScheduleTx, type LeaveTypeScheduleSettings } from './leave-type-schedule';
import {
  assertUnpaidPayItemTx, setLeaveTypeNegativePayItem, setLeaveTypeResignationPayItems, setLeaveTypeUnpaidPayItem, type ResignationPayItem,
} from './leave-unpaid-pay-item';
import { todayInKualaLumpur } from '../lib/hr-date';
import { LeavePayrollBusyError, LeavePayrollClosedError } from '../packs/payroll/service';
import { allowsUnpaidAfterEntitlementChange, leaveTypeAllowsUnpaid, leaveTypeHasNoBalance, leaveTypeUnpaidWithBalance } from '../lib/leave-entitlement-type';
import { cardStillAsDrawn, LEAVE_TYPE_TAB_MAX_CARDS, tableField, type LeaveTypeDrawn } from '../lib/leave-type-card-fields';

type UpdateLeaveTypeParams = Parameters<typeof updateLeaveType>[1];
type SetLeaveTypeRulesParams = Parameters<typeof setLeaveTypeRules>[1];
type EditTableParams = Parameters<typeof updateEntitlementTemplateTx>[2];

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
  | { kind: 'proration'; ticks: LeaveTypeProrationTicks }
  /** 10581fd1 — the entitlement table open for editing: its name, days, carry forward and the date they count from. */
  | { kind: 'table'; params: Pick<EditTableParams, 'lineageId' | 'name' | 'serviceBands' | 'carry' | 'validFrom'> }
  /** 45febbb2 — who is in that table: the choice of its Employee Selection, with the `basis` of the figures HR saw. */
  | { kind: 'selection'; templateLineageId: string; selection: SaveSelectionInput['selection']; basis: string };

/** 10581fd1 (D4) — what a card was drawn with: the settings it writes, by name, and their texts then. */
export type LeaveTypeCardDrawn = { fields: readonly string[]; values: LeaveTypeDrawn };

/** 10581fd1 (D4) — somebody else changed this card's settings after the page was drawn. */
export class LeaveTypeCardChangedError extends Error {
  constructor() {
    super('Another administrator changed this section after you opened the page, so nothing was saved.');
    this.name = 'LeaveTypeCardChangedError';
  }
}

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
  | {
      ok: true;
      unconfiguredCleared: boolean;
      defaultTableSaved: boolean;
      /** The entitlement tables that were edited moved balances, as their own Save says (`entitlement_template_updated`). */
      tableSaved: boolean;
      /** 45febbb2 — the employees of a table were saved, and how many they are; null when they were not among the cards. */
      selectionSaved: SavedSelection | null;
      /** What is stored now, for the page's next Save; null when the request sent nothing to compare. */
      drawn: LeaveTypeDrawn | null;
    }
  | { ok: false; failures: LeaveTypeTabFailure[] };

/** Thrown inside the transaction after the last card when any card was refused, so that it rolls back. */
class TabRolledBack extends Error {}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * The details card that changes the Entitlement Type together with the Unpaid Leave card.
 *  · `ticked`: the box HR set, undefined where HR did not touch it and it is carried over as it always was
 *    (`allowsUnpaidAfterEntitlementChange`). The card says for which Entitlement Type its box was read (`under`): the chosen one, or
 *    the stored one, and then a box that is as stored is one nobody touched;
 *  · `endsTicked`: the box as this Save leaves it;
 *  · `boxDecides`: whether HR's box is what makes the leave paid or unpaid. It is for a leave type that becomes No Balance; one that
 *    becomes Balance-Based is paid.
 */
type OneWrite = {
  details: LeaveTypeTabCommand;
  box: Extract<LeaveTypeTabCommand, { kind: 'unpaidLeave' }>;
  ticked: boolean | undefined;
  endsTicked: boolean;
  boxDecides: boolean;
};
function oneWriteOf(commands: readonly LeaveTypeTabCommand[], type: { paid: boolean; allowUnpaidLeave: boolean; entitlementType: string }): OneWrite | null {
  const before = leaveTypeHasNoBalance(type);
  const details = commands.find((c) => c.kind === 'type' && c.identity && c.params.entitlementType !== undefined && leaveTypeHasNoBalance(c.params) !== before);
  const box = commands.find((c): c is OneWrite['box'] => c.kind === 'unpaidLeave');
  if (!details || !box) return null;
  const set = box.params.allowUnpaid;
  const forChosen = set !== undefined && (set.under === 'none') !== before;
  const ticked = set !== undefined && (forChosen || set.ticked !== leaveTypeAllowsUnpaid(type)) ? set.ticked : undefined;
  const carried = allowsUnpaidAfterEntitlementChange(type);
  return { details, box, ticked, endsTicked: ticked ?? carried, boxDecides: !before && ticked !== undefined && ticked !== carried };
}

/** Which of the two cards a refusal of their one write is about: the box where its page is out of date, and where it decides what was
 *  refused; else the Entitlement Type. */
function refusesTheBox(error: unknown, boxDecides: boolean): boolean {
  if (error instanceof LeaveTypeNoBalanceError) return error.reason === 'page_changed' || (error.reason === 'emergency_unpaid' && boxDecides);
  return boxDecides && (error instanceof LeavePayrollBusyError || error instanceof LeavePayrollClosedError);
}

export async function saveLeaveTypeTab(
  ctx: SessionContext,
  p: {
    leaveTypeId: string;
    commands: LeaveTypeTabCommand[];
    /** 16282297 — which tab's Save this is, from a page of before 10581fd1: 'entitlement' (the retired Leave Policy step) always
     *  asks the entitlement table overlap guard below, and 'policy' (69d66f90) with the default table too. The one Save names no
     *  tab: what the batch holds decides. A card is applied whatever tab names it. */
    tab?: string;
    /** 10581fd1 (D4) — what each card was drawn with, in the order of `commands`; absent for a card that sent nothing. */
    drawn?: readonly (LeaveTypeCardDrawn | null)[];
  },
): Promise<LeaveTypeTabOutcome> {
  const leaveTypeId = String(p?.leaveTypeId ?? '');
  if (!UUID.test(leaveTypeId)) throw new LeaveTypeTabError('invalid', 'Choose a leave type.');
  const commands = Array.isArray(p?.commands) ? p.commands : [];
  if (commands.length === 0 || commands.length > LEAVE_TYPE_TAB_MAX_CARDS) {
    throw new LeaveTypeTabError('invalid', 'Nothing to save.');
  }
  const drawnOf = (index: number) => p.drawn?.[index] ?? null;
  const compares = commands.some((_, index) => drawnOf(index) !== null);
  // One name per save (see the header): the details card's, when it is in the batch.
  const renamedTo = commands.find((c): c is Extract<LeaveTypeTabCommand, { kind: 'type' }> => c.kind === 'type' && c.identity)
    ?.params.name;
  // 54667f1a, 10581fd1 — the earning method, the cycle and “Follow RL Credit” as this Save leaves them, when their cards are among
  // these: changing the method to Yearly Accrual on the 1st day and the cycle to a quota is one Save, whichever is written first.
  const typeCards = commands.filter((c): c is Extract<LeaveTypeTabCommand, { kind: 'type' }> => c.kind === 'type');
  const sameSave: UpdateLeaveTypeParams['sameSave'] = {
    accrualMethod: commands.find((c): c is Extract<LeaveTypeTabCommand, { kind: 'rules' }> => c.kind === 'rules' && c.params.accrualMethod !== undefined)?.params.accrualMethod,
    yearCycleOverride: typeCards.find((c) => c.params.yearCycleOverride !== undefined)?.params.yearCycleOverride,
    followReplacementCredit: typeCards.find((c) => c.params.followReplacementCredit !== undefined)?.params.followReplacementCredit,
  };
  // 10581fd1 — the scheduler's card after every other one, on the leave type as they leave it; 45febbb2: before it the employees of a
  // table, on the tables as they are then. The others keep their order.
  const turn = (c: LeaveTypeTabCommand) => (c.kind === 'schedule' ? 2 : c.kind === 'selection' ? 1 : 0);
  const inOrder = [...commands.entries()].sort(([, a], [, b]) => turn(a) - turn(b));
  const schedulerSent = commands.some((c) => c.kind === 'schedule');

  const failures: LeaveTypeTabFailure[] = [];
  let unconfiguredCleared = false;
  let defaultTableSaved = false;
  let tableSaved = false;
  let selectionSaved: SavedSelection | null = null;
  let drawnNow: LeaveTypeDrawn | null = null;
  try {
    await withTenant(ctx, async (tx) => {
      const thisType = and(eq(leaveType.tenantId, ctx.tenantId), eq(leaveType.id, leaveTypeId));
      // 0daeb440 — every card takes this lock first. Taken here once, the save waits its turn once: a refusal is the whole save's
      // (LeaveDependencyUnavailable), not one card's after another, each having waited as long.
      // The scheduler and the ticks under it need the settings to hold still, not to themselves (core/leave-type-schedule.ts,
      // core/leave-type-proration.ts), so background work is not in their way. Two such saves hold it together, so what they compare is
      // held still by the leave type's own row.
      if (commands.every((c) => c.kind === 'schedule' || c.kind === 'proration')) {
        await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, []);
        if (compares) await tx.select({ id: leaveType.id }).from(leaveType).where(thisType).for('no key update');
      } else await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
      const [type] = await tx
        .select({
          id: leaveType.id, name: leaveType.name, paid: leaveType.paid, allowUnpaidLeave: leaveType.allowUnpaidLeave,
          entitlementType: leaveType.entitlementType, allowNegativeBalance: leaveType.allowNegativeBalance, maxNegativeBalance: leaveType.maxNegativeBalance,
          onSchedule: onScheduleSql(leaveTypeId), drawn: leaveTypeDrawnSql(compares ? leaveTypeId : null),
        })
        .from(leaveType)
        .where(thisType)
        .limit(1);
      if (!type) throw new LeaveTypeTabError('notFound', 'That leave type does not exist.');
      // 10581fd1 (D4) — every card against what is stored, before anything is written. A table that has ended or was deleted
      // meanwhile has nothing to compare with, and says that instead.
      if (compares) {
        const stored = leaveTypeDrawnOf(type.drawn) ?? {};
        for (const [index, command] of commands.entries()) {
          const own = drawnOf(index);
          if (own === null || cardStillAsDrawn(own.fields, own.values, stored)) continue;
          const ended = command.kind === 'table' && !Object.hasOwn(stored, tableField(command.params.lineageId));
          failures.push({ index, error: ended ? new EntitlementTableEditError('ended', 'That entitlement table has no running version to edit.') : new LeaveTypeCardChangedError() });
        }
      }
      // 45febbb2 — so is who is in a table, on what HR saw: the table's own card, written first, changes what that is made of.
      for (const [index, command] of commands.entries()) {
        if (command.kind !== 'selection') continue;
        try {
          await assertSelectionStillAsSeenTx(tx, ctx, { leaveTypeId, templateLineageId: command.templateLineageId, basis: command.basis });
        } catch (error) {
          if (!(error instanceof EmployeeSelectionError)) throw error;
          failures.push({ index, error });
        }
      }
      if (failures.length > 0) throw new TabRolledBack('Another administrator changed a section; nothing is written.');
      const nameToWrite = renamedTo ?? type.name;
      const noBalanceNow = leaveTypeHasNoBalance(type);
      // 10581fd1 — the Entitlement Type and the box that says what it means for pay, changed together, are one write: between two
      // writes the leave type would be something nobody asked for, and be refused, or hold payroll, for it.
      const oneWrite = oneWriteOf(commands, type);
      // Card order is the order on screen, step after step. Bounded by LEAVE_TYPE_TAB_MAX_CARDS: one step per changed card, never
      // per employee or per company.
      for (const [index, command] of inOrder) {
        try {
          await tx.transaction(async (savepoint) => {
            switch (command.kind) {
              case 'type': {
                const withBox = oneWrite?.details === command
                  ? {
                    ...(oneWrite.ticked === undefined ? {} : { allowUnpaid: { ticked: oneWrite.ticked, under: noBalanceNow ? 'none' as const : 'balance' as const } }),
                    paidOnPage: oneWrite.box.params.paidOnPage ?? command.params.paidOnPage,
                  } : {};
                await updateLeaveType(
                  ctx,
                  {
                    ...command.params, ...withBox, id: leaveTypeId, name: command.identity ? command.params.name : nameToWrite,
                    sameSave, scheduleAskedLater: true,
                  },
                  savepoint,
                );
                return;
              }
              case 'rules': {
                const saved = await setLeaveTypeRules(ctx, { ...command.params, id: leaveTypeId, scheduleAskedLater: true }, savepoint);
                if (saved?.unconfiguredCleared) unconfiguredCleared = true;
                return;
              }
              case 'defaultTable':
                await setLeaveTypeDefaultTemplate(ctx, { leaveTypeId, templateLineageId: command.templateLineageId }, savepoint);
                defaultTableSaved = true;
                return;
              case 'table':
                await updateEntitlementTemplateTx(savepoint, ctx, { ...command.params, leaveTypeId });
                tableSaved = true;
                return;
              case 'selection':
                // Its table was refused in this same Save: the employees would be judged on a table that is not written.
                if (failures.some((f) => commands[f.index]?.kind === 'table')) return;
                selectionSaved = await saveEntitlementTableSelectionTx(savepoint, ctx, { templateLineageId: command.templateLineageId, selection: command.selection });
                return;
              case 'unpaidLeave': {
                // The box is written, locked and recorded only when it changed, or when the page may be out of date: the service
                // then refuses it (`page_changed`). While no day may be unpaid, the pay item is not on the screen and stays as saved.
                const { allowUnpaid, paidOnPage } = command.params;
                const together = oneWrite?.box === command ? oneWrite : null;
                const ticked = together ? together.endsTicked : allowUnpaid?.ticked ?? leaveTypeAllowsUnpaid(type);
                const outdated = (allowUnpaid !== undefined && allowUnpaid.under !== (noBalanceNow ? 'none' : 'balance'))
                  || (paidOnPage !== undefined && paidOnPage !== type.paid);
                if (!together && (ticked !== leaveTypeAllowsUnpaid(type) || outdated)) {
                  await updateLeaveType(ctx, { ...command.params, id: leaveTypeId, name: nameToWrite, sameSave, scheduleAskedLater: true }, savepoint);
                }
                // Their one write was refused: the leave type is not what the pay item would be asked of.
                if (together && failures.some((f) => f.index === index || commands[f.index] === together.details)) return;
                if (command.payItemId !== undefined && (ticked || (!together && leaveTypeUnpaidWithBalance(type)))) {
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
                  await updateLeaveType(ctx, { ...command.params, id: leaveTypeId, name: nameToWrite, sameSave, scheduleAskedLater: true }, savepoint);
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
              // After every other card, so it is judged on the leave type this same Save leaves.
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
          failures.push({ index: oneWrite?.details === command && refusesTheBox(error, oneWrite.boxDecides) ? commands.indexOf(oneWrite.box) : index, error });
        }
      }
      // 16282297 — THE OVERLAP CHECK the selection save runs, after the cards and inside the same transaction, so it reads what
      // would be committed (the default table choice included: the default is never a conflict). An employee inside two of this
      // type's tables refuses the whole Save, by name. 10581fd1 — asked by what the batch holds: the earning method's card, as
      // since 69d66f90. The default table and an edit of a table are not asked, as they never were on their own step: neither
      // decides who is in which table, and an overlap that is there already must not keep HR from correcting a table's days.
      // A page of before 10581fd1 that names its tab is asked as it was, for the default table it still sends.
      const asksOverlap = p.tab === 'entitlement' || commands.some((c) => c.kind === 'rules' || (c.kind === 'defaultTable' && p.tab === 'policy'));
      if (failures.length === 0 && asksOverlap) {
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
      if (failures.length > 0) throw new TabRolledBack('A card was refused; nothing is saved.');
      // 10581fd1 — a leave type that was on a schedule HR did not touch: asked once, about the leave type as the Save leaves it.
      if (type.onSchedule && !schedulerSent) await stopLeaveTypeScheduleTx(tx, ctx, leaveTypeId);
      if (compares) {
        const [now] = await tx.select({ drawn: leaveTypeDrawnSql(leaveTypeId) }).from(leaveType).where(thisType).limit(1);
        drawnNow = leaveTypeDrawnOf(now?.drawn);
      }
    });
  } catch (e) {
    if (e instanceof TabRolledBack) return { ok: false, failures };
    throw e;
  }
  return { ok: true, unconfiguredCleared, defaultTableSaved, tableSaved, selectionSaved, drawn: drawnNow };
}
