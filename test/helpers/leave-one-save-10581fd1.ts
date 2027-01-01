/**
 * Board 10581fd1: what the leave type screen posts for the one Save of all its steps, built the way the browser builds it: each
 * changed card with its fields, and with what those settings were when the page was drawn. All names are invented.
 */
import { listLeaveTypeApplicationRules } from '../../core/read';
import type { SessionContext } from '../../db/client';
import { drawnOfCard, leaveTypeCardFields, type LeaveTypeDrawn } from '../../lib/leave-type-card-fields';
import type { LeaveTypeTabCard } from '../../app/admin/actions';

export type Entries = [string, string][];

/** The settings as the page of this leave type is drawn with them. */
export async function drawnPage(ctx: SessionContext, leaveTypeId: string): Promise<LeaveTypeDrawn> {
  const drawn = (await listLeaveTypeApplicationRules(ctx, { drawnFor: leaveTypeId })).find((type) => type.id === leaveTypeId)?.drawn;
  if (!drawn) throw new Error('the page of the leave type was drawn without its settings');
  return drawn;
}

/** The card as the screen sends it from a page drawn with `page`. */
export function from(page: LeaveTypeDrawn, card: LeaveTypeTabCard): LeaveTypeTabCard {
  const posted = (name: string) => card.entries.find(([field]) => field === name)?.[1];
  return { ...card, drawn: { ...drawnOfCard(leaveTypeCardFields(card.kind, posted, page), page) } };
}

/** Each card of the screen, by what HR changes on it. `name` is the hidden copy every leave type card carries. */
export function cardsOf(id: string, name: string) {
  const type = (entries: Entries): LeaveTypeTabCard => ({ kind: 'type', entries: [['id', id], ['name', name], ...entries] });
  const rules = (entries: Entries): LeaveTypeTabCard => ({ kind: 'rules', entries: [['leaveTypeId', id], ...entries] });
  const yes = (on: boolean) => (on ? '1' : '0');
  return {
    details: (over: { name?: string; code: string; entitlementType?: 'none' | 'balance'; employees?: number }): LeaveTypeTabCard => ({
      kind: 'type',
      entries: [
        ['id', id], ['identity', '1'], ['visual', '1'], ['code', over.code], ['icon', ''], ['color', ''], ['name', over.name ?? name],
        ...(over.entitlementType ? ([['entitlementType', over.entitlementType], ['noBalanceEmployees', String(over.employees ?? 0)]] as Entries) : []),
      ],
    }),
    workflow: (templateId: string) => type([['approvalWorkflow', '1'], ['approvalTemplateId', templateId]]),
    perDate: (on: boolean) => type([['partialApproval', '1'], ...((on ? [['perDateApproval', 'on']] : []) as Entries)]),
    schedule: (on: boolean, hour = 0): LeaveTypeTabCard => ({
      kind: 'schedule', entries: [['id', id], ['scheduleEnabled', yes(on)], ['scheduleHour', String(hour)], ['scheduleExisting', '1'], ['scheduleNewJoiners', '1']],
    }),
    proration: (joiners: boolean, leavers: boolean): LeaveTypeTabCard => ({ kind: 'proration', entries: [['id', id], ['prorateJoiners', yes(joiners)], ['prorateLeavers', yes(leavers)]] }),
    followCredit: (on: boolean) => type([['followRlCredit', '1'], ['followRlCreditValue', yes(on)]]),
    cycle: (value: 'a2a' | 'c2c' | 'a2c' | 'event', days = '3') =>
      type([['yearCycle', '1'], ['yearCycleValue', value], ...((value === 'event' ? [['eventDaysPerEvent', days]] : []) as Entries)]),
    earning: (method: string, entries: Entries = []) => rules([['earningRendered', '1'], ['method', method], ['earningChosen', '1'], ...entries]),
    carry: (max: string) => rules([
      ['carryBlockRendered', '1'], ['carryForwardEnabled', 'on'], ['carryForwardMax', max], ['carryForwardPercent', ''], ['carryForwardExpiryMode', 'date'],
      ['carryForwardExpiryMonth', '3'], ['carryForwardExpiryDay', '31'], ['maxBalanceDays', ''],
    ]),
    unpaid: (ticked: boolean, under: 'none' | 'balance', payItemId?: string): LeaveTypeTabCard => ({
      kind: 'unpaidLeave',
      entries: [['id', id], ['name', name], ['allowUnpaidUnder', under], ['allowUnpaid', ticked ? 'yes' : 'no'], ...((payItemId === undefined ? [] : [['unpaidPayItemId', payItemId]]) as Entries)],
    }),
    negative: (max: string): LeaveTypeTabCard => ({
      kind: 'negativeBalance', entries: [['id', id], ['name', name], ['negativeBalance', '1'], ['allowNegativeBalanceValue', 'yes'], ['maxNegativeBalance', max]],
    }),
    backdating: (days: string) => type([['backdating', '1'], ['backdatingLimitDays', days]]),
    notice: (days: string) => type([['minAdvance', '1'], ['minAdvanceDays', days], ['minAdvanceDayType', 'calendar_days']]),
    defaultTable: (lineageId: string): LeaveTypeTabCard => ({ kind: 'defaultTable', entries: [['leaveTypeId', id], ['defaultTemplateLineageId', lineageId]] }),
    table: (lineageId: string, over: { name: string; days: number; from: string; carryDays?: string }): LeaveTypeTabCard => ({
      kind: 'table',
      entries: [
        ['lineageId', lineageId], ['name', over.name], ['validFrom', over.from], ['serviceBands', JSON.stringify([{ fromYears: 0, toYears: null, days: over.days }])],
        ...((over.carryDays === undefined ? [] : [['tableCarry', '1'], ['carryMethod', 'fixed'], ['carryDays', over.carryDays], ['carryPercent', ''], ['carryExpiryMode', 'date'], ['carryExpiryMonth', ''], ['carryExpiryDay', '']]) as Entries),
      ],
    }),
  };
}
