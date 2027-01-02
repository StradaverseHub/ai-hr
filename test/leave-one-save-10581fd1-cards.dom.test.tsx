/**
 * Board 10581fd1 (part 2) — HOW MANY CARDS ONE SAVE CAN HOLD. The Save refuses a request with more cards than a leave type's screen has
 * (lib/leave-type-card-fields.ts LEAVE_TYPE_TAB_MAX_CARDS), so that number has to be the screen's. It is counted here on the shipping
 * steps, for each kind of leave type: a card added to a step fails this test, and never the Save of somebody who changed them all.
 *
 * Entitlement Table is a server drawing; its parts are put together here as the server does (test/helpers/leave-one-save-screen.tsx),
 * and the screen the server really draws is counted by test/leave-one-save-10581fd1-rendered.test.ts. Fictional values.
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
vi.mock('../app/admin/leave/entitlements/templates/actions', () => ({ setLeaveTypeDefaultTemplateAction: vi.fn(), updateEntitlementTemplateAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/create-actions', () => ({ checkNewEntitlementTableAction: vi.fn(), createEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', () => ({ searchEntitlementSelectionAction: vi.fn(), saveEntitlementSelectionAction: vi.fn(), listEntitlementSelectionSourcesAction: vi.fn(), listEntitlementTableEmployeesAction: vi.fn() }));

import en from '../messages/en.json';
import type { ReplacementLeaveCardData } from '../app/admin/leave-config/types/follow-replacement-credit';
import type { LeaveTypeStepProps, LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { LeaveTypeScreenView } from '../lib/leave-configuration-tabs';
import { LEAVE_TYPE_TAB_MAX_CARDS } from '../lib/leave-type-card-fields';
import { OneLeaveType, OneSaveServer, STANDARD_TABLE, at, inWords, leaveLeaveType, openLeaveType, stepBox, storedAnnual } from './helpers/leave-one-save-screen';

afterEach(() => {
  cleanup();
  leaveLeaveType();
});

/** The cards of every step the leave type has, each step opened by its own address, Entitlement Table with a table open for editing. */
async function counted(type: Partial<LeaveTypeTabsData>, props: Partial<LeaveTypeStepProps> = {}): Promise<Partial<Record<LeaveTypeScreenView, number>>> {
  const server = new OneSaveServer(en, storedAnnual(type));
  server.props = props;
  const cards: Partial<Record<LeaveTypeScreenView, number>> = {};
  for (const view of ['type', 'policy', 'application', 'tables'] as const) {
    if (view === 'tables' && type.entitlementType === 'none') continue;
    render(inWords('en', en, <OneLeaveType server={server} {...openLeaveType(server, at(view, view === 'tables' ? { editTemplate: STANDARD_TABLE } : undefined))} />));
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    // A table is open in a drawer, drawn outside the step's box but marked as the step's.
    expect(stepBox(view)).not.toBeNull();
    cards[view] = document.querySelectorAll(`[data-leave-step="${view}"] [data-tab-card]`).length;
    cleanup();
  }
  return cards;
}
const credit = (follows: boolean, shows: ReplacementLeaveCardData['shows']): Partial<LeaveTypeStepProps> => ({
  replacement: { follows, inUse: 1, companies: 1, tables: [], configurationHref: '/admin/leave-config/leave-credit/rules', shows },
  checkFollowAction: async () => { throw new Error('Not asked in these tests'); },
});
const EVERYTHING = { tables: true, earning: true, negativeBalance: true };
const NOTHING = { tables: false, earning: false, negativeBalance: false };
/** A leave type without days of its own has no scheduler and no ticks of Allow proration (leave-type-settings.tsx). */
const NO_DAYS: Partial<LeaveTypeStepProps> = { schedule: null, proration: null };

describe('the cards of a leave type, all steps together', () => {
  it('Annual Leave has the most: the number the Save accepts', async () => {
    const cards = await counted({}, { isAnnualLeave: true });
    expect(cards).toEqual({ type: 3, policy: 7, application: 11, tables: 2 });
    expect(Object.values(cards).reduce((sum, n) => sum + n, 0)).toBe(LEAVE_TYPE_TAB_MAX_CARDS);
  });

  it.each<[string, Partial<LeaveTypeTabsData>, Partial<LeaveTypeStepProps>, Partial<Record<LeaveTypeScreenView, number>>]>([
    ['a leave type with a balance', {}, {}, { type: 3, policy: 6, application: 11, tables: 2 }],
    ['Annual Leave whose settings are all open', { yearCycleOverride: 'event', allowNegativeBalance: true, allowUnpaidLeave: true, requiresDocument: true, employeeCancelApproved: true, customMessages: { applyNotice: 'Fictional message' } }, { isAnnualLeave: true }, { type: 3, policy: 7, application: 11, tables: 2 }],
    ['one that has applications: the days are counted as before', { hasApplications: true }, {}, { type: 3, policy: 6, application: 10, tables: 2 }],
    ['No Balance', { entitlementType: 'none' }, NO_DAYS, { type: 3, policy: 1, application: 11 }],
    ['Replacement Leave with rules of its own', { role: 'replacement', code: 'REPLACEMENT' }, credit(false, EVERYTHING), { type: 3, policy: 7, application: 11, tables: 2 }],
    ['Replacement Leave that follows Replacement Credit', { role: 'replacement', code: 'REPLACEMENT' }, { ...credit(true, NOTHING), ...NO_DAYS }, { type: 3, policy: 3, application: 11, tables: 2 }],
    ['Emergency Leave', { role: 'emergency', code: 'EMERGENCY' }, {}, { type: 3, policy: 6, application: 8, tables: 2 }],
  ])('%s has no more', async (_, type, props, expected) => {
    const cards = await counted(type, props);
    expect(cards).toEqual(expected);
    expect(Object.values(cards).reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(LEAVE_TYPE_TAB_MAX_CARDS);
  });
});
