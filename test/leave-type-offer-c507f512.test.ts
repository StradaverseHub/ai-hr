/**
 * c507f512 revision 5 — the pure rules of lib/leave-type-offer.ts: which sentence a leave type gets, the order of the list,
 * and the credits behind Replacement Leave. That the figure is the one a real submission checks is
 * test/leave-type-offers-c507f512.test.ts; how it is drawn is test/leave-type-offers-c507f512.dom.test.tsx.
 */
import { describe, expect, it } from 'vitest';
import { leaveTypeEditOffer, leaveTypeOffer, orderLeaveTypesByOffer, replacementCreditLines, type LeaveTypeOffer, type LeaveTypeOfferFacts } from '../lib/leave-type-offer';

const facts = (over: Partial<LeaveTypeOfferFacts> = {}): LeaveTypeOfferFacts => ({
  sourceTypeId: 'a', emergencySplit: false, noBalance: false, paid: true, allowNegativeBalance: false, maxNegativeBalance: null, allowUnpaidLeave: false, balanceRule: null, eventQuota: false, available: 0, ...over,
});

describe('what stands beside a type', () => {
  it.each<[string, Partial<LeaveTypeOfferFacts>, LeaveTypeOffer]>([
    ['days left', { available: 8.5 }, { kind: 'days', days: 8.5 }],
    ['none left', {}, { kind: 'none', days: 0 }],
    ['below zero already', { available: -1.5 }, { kind: 'none', days: -1.5 }],
    ['a floor', { allowNegativeBalance: true, maxNegativeBalance: 3 }, { kind: 'advance', days: 3 }],
    ['a floor partly used', { allowNegativeBalance: true, maxNegativeBalance: 3, available: -0.75 }, { kind: 'advance', days: 2.25 }],
    ['a floor used up', { allowNegativeBalance: true, maxNegativeBalance: 3, available: -3 }, { kind: 'none', days: -3 }],
    ['below zero with no floor', { allowNegativeBalance: true }, { kind: 'none', days: 0 }],
    ['a floor of nought is no floor', { allowNegativeBalance: true, maxNegativeBalance: 0 }, { kind: 'none', days: 0 }],
    ['a floor that is switched off', { maxNegativeBalance: 3 }, { kind: 'none', days: 0 }],
    ['unpaid leave', { paid: false, allowUnpaidLeave: true }, { kind: 'unpaid', paid: false }],
    ['No Balance, whatever it kept: days, a floor, a rule that blocks, a quota', { noBalance: true, paid: false, available: 9, allowNegativeBalance: true, maxNegativeBalance: 3, balanceRule: 'block', eventQuota: true }, { kind: 'unpaid', paid: false }],
    ['No Balance with a balance below zero', { noBalance: true, paid: false, available: -2 }, { kind: 'unpaid', paid: false }],
    ['No Balance with Allow Unpaid Leave not ticked, whatever it kept', { noBalance: true, available: 9, allowNegativeBalance: true, maxNegativeBalance: 3, balanceRule: 'block', eventQuota: true }, { kind: 'paid' }],
    ['No Balance not ticked, with a balance below zero', { noBalance: true, available: -2 }, { kind: 'paid' }],
    ['paid leave with days left, unpaid after', { allowUnpaidLeave: true, available: 1 }, { kind: 'days', days: 1 }],
    ['paid leave, none left, unpaid allowed', { allowUnpaidLeave: true }, { kind: 'unpaid', paid: true }],
    ['a rule that blocks comes before everything else', { balanceRule: 'block', allowUnpaidLeave: true, allowNegativeBalance: true, maxNegativeBalance: 3 }, { kind: 'none', days: 0 }],
    ['a rule that splits', { balanceRule: 'split_unpaid' }, { kind: 'unpaid', paid: true }],
    ['an event quota used up never goes below zero', { eventQuota: true, allowNegativeBalance: true, maxNegativeBalance: 3 }, { kind: 'none', days: 0 }],
    ['an event quota used up, unpaid allowed', { eventQuota: true, allowUnpaidLeave: true }, { kind: 'unpaid', paid: true }],
    ['Emergency Leave without a source, whatever its own ledger says', { emergencySplit: true, available: 4 }, { kind: 'other_leave' }],
  ])('%s', (_name, over, expected) => {
    expect(leaveTypeOffer(facts(over))).toEqual(expected);
  });

  it('a hidden figure leaves an answer with nothing in it to read, whatever the settings are', () => {
    for (const over of [{}, { emergencySplit: true }, { allowUnpaidLeave: true, paid: false }, { eventQuota: true }]) {
      expect(leaveTypeOffer(facts({ ...over, available: null }))).toEqual({ kind: 'hidden' });
      expect(leaveTypeEditOffer(facts({ ...over, available: null }), { sourceTypeId: 'a', days: '2.00', unpaidDays: null })).toEqual({ kind: 'hidden' });
    }
  });

  // d5444f97 — paid or unpaid is no figure: a No Balance type says it whether or not HR hides the available days.
  it('a No Balance type says paid or unpaid with its days hidden too', () => {
    for (const [paid, said] of [[true, { kind: 'paid' }], [false, { kind: 'unpaid', paid: false }]] as const) {
      expect(leaveTypeOffer(facts({ noBalance: true, paid, available: null }))).toEqual(said);
      expect(leaveTypeEditOffer(facts({ noBalance: true, paid, available: null }), { sourceTypeId: 'a', days: '2.00', unpaidDays: null })).toEqual(said);
    }
  });
});

describe('beside a type on Edit', () => {
  const own = { sourceTypeId: 'a', days: '1.50', unpaidDays: null };
  it('gives the application’s own days back to every type that spends the same balance, and to no other', () => {
    expect(leaveTypeEditOffer(facts({ available: 3 }), own)).toEqual({ kind: 'days', days: 4.5 });
    expect(leaveTypeEditOffer(facts({ available: 0 }), own)).toEqual({ kind: 'days', days: 1.5 });
    expect(leaveTypeEditOffer(facts({ available: 3, sourceTypeId: 'b' }), own)).toEqual({ kind: 'days', days: 3 });
  });
  it('gives back the paid part alone of an application that was split into paid and unpaid days', () => {
    expect(leaveTypeEditOffer(facts({ available: 0 }), { sourceTypeId: 'a', days: '5.00', unpaidDays: '1.00' })).toEqual({ kind: 'days', days: 4 });
  });
  it('gives no days back for an application that was paid without a balance', () => {
    expect(leaveTypeEditOffer(facts({ available: 3 }), { sourceTypeId: 'a', days: '2.00', unpaidDays: '0.00' })).toEqual({ kind: 'days', days: 3 });
  });
  it('says the same for a No Balance type, and gives no days back to it', () => {
    expect(leaveTypeEditOffer(facts({ noBalance: true, available: 4 }), { sourceTypeId: 'a', days: '2.00', unpaidDays: '0.00' })).toEqual({ kind: 'paid' });
    expect(leaveTypeEditOffer(facts({ noBalance: true, paid: false, available: 4, eventQuota: true }), { sourceTypeId: 'a', days: '2.00', unpaidDays: '2.00' })).toEqual({ kind: 'unpaid', paid: false });
  });
  it('asks no override rule, as the service asks none there, and says nothing for a quota that depends on a date', () => {
    expect(leaveTypeEditOffer(facts({ sourceTypeId: 'b', balanceRule: 'block', allowUnpaidLeave: true }), own)).toEqual({ kind: 'unpaid', paid: true });
    expect(leaveTypeEditOffer(facts({ eventQuota: true, available: 3 }), own)).toBeNull();
    expect(leaveTypeEditOffer(facts({ emergencySplit: true }), own)).toBeNull();
  });
});

describe('the order of the list', () => {
  const type = (label: string, offer: LeaveTypeOffer | null, groupName: string | null = null) => ({ label, offer, groupName });
  const names = (types: { label: string }[]) => types.map((t) => t.label);
  const DAYS = (days: number): LeaveTypeOffer => ({ kind: 'days', days });
  const NONE: LeaveTypeOffer = { kind: 'none', days: 0 };

  it('days first, then those that need no balance, then none left, by name inside each', () => {
    const list = [type('Unpaid', { kind: 'unpaid', paid: false }), type('Study', NONE), type('Medical', DAYS(13)), type('Emergency', { kind: 'other_leave' }), type('Annual', DAYS(1)), type('Travel', { kind: 'advance', days: 2 }), type('Birthday', NONE)];
    expect(names(orderLeaveTypesByOffer(list, 'en'))).toEqual(['Annual', 'Medical', 'Emergency', 'Travel', 'Unpaid', 'Birthday', 'Study']);
    expect(names(list)[0], 'the list it was given is not changed').toBe('Unpaid');
  });

  it('keeps a shared group together, in the place of its best member', () => {
    const list = [type('Study', NONE), type('Marriage', NONE, 'Special Leave'), type('Compassionate', DAYS(3), 'Special Leave'), type('Unpaid', { kind: 'unpaid', paid: false }), type('Annual', DAYS(5)), type('Work', DAYS(5))];
    expect(names(orderLeaveTypesByOffer(list, 'en'))).toEqual(['Annual', 'Compassionate', 'Marriage', 'Work', 'Unpaid', 'Study']);
  });

  it('keeps two groups apart even when a type carries a group’s name', () => {
    const list = [type('B1', DAYS(1), 'Special'), type('Special', DAYS(1)), type('A1', DAYS(1), 'Special')];
    expect(names(orderLeaveTypesByOffer(list, 'en'))).toEqual(['Special', 'A1', 'B1']);
  });

  it('a hidden figure stands by its name among those with days, so its place tells nothing', () => {
    const list = [type('Zoo', { kind: 'hidden' }), type('Birthday', { kind: 'hidden' }), type('Medical', DAYS(2)), type('Study', NONE)];
    expect(names(orderLeaveTypesByOffer(list, 'en'))).toEqual(['Birthday', 'Medical', 'Zoo', 'Study']);
  });

  it('a type with nothing beside it stands between those with days and those with none', () => {
    const list = [type('Birthday', NONE), type('Bereavement', null), type('Medical', DAYS(2))];
    expect(names(orderLeaveTypesByOffer(list, 'en'))).toEqual(['Medical', 'Bereavement', 'Birthday']);
  });

  it('without figures it is the order by name it always was, in the reader’s language', () => {
    expect(names(orderLeaveTypesByOffer([type('Örtlich', null), type('Zoo', null), type('annual', null), type('Medical', null)], 'en'))).toEqual(['annual', 'Medical', 'Örtlich', 'Zoo']);
  });
});

describe('the credits behind Replacement Leave', () => {
  const row = (workedDate: string, expiresOn: string, remaining: number, status = 'active') => ({ workedDate, expiresOn, remaining, status, id: 'secret', otMinutes: 480 });
  const lines = (rows: ReturnType<typeof row>[], balance: number, waitingDays = 0) => replacementCreditLines({ leaveTypeId: 'rl', rows, balance, waitingDays, today: '2026-12-26' });

  it('lists what is left and can still be used, and nothing else of the register', () => {
    const rows = [row('2026-10-17', '2027-01-16', 1), row('2026-11-28', '2027-03-02', 0.5), row('2026-11-01', '2027-02-01', 0), row('2026-09-01', '2026-12-25', 1), row('2026-10-01', '2027-01-01', 1, 'reversed'), row('2026-08-01', '2026-12-26', 1)];
    expect(lines(rows, 3.5, 1)).toEqual({
      leaveTypeId: 'rl', waitingDays: 1, otherDays: 1,
      credits: [{ workedDate: '2026-10-17', remaining: 1, expiresOn: '2027-01-16' }, { workedDate: '2026-11-28', remaining: 0.5, expiresOn: '2027-03-02' }, { workedDate: '2026-08-01', remaining: 1, expiresOn: '2026-12-26' }],
    });
  });

  it('always adds up to the balance, days no credit stands for included, above and below zero', () => {
    for (const balance of [0, 0.3, 2, -1.25]) {
      const { credits, otherDays } = lines([row('2026-10-17', '2027-01-16', 0.1), row('2026-10-18', '2027-01-17', 0.2)], balance);
      expect(credits.reduce((sum, credit) => sum + credit.remaining, 0) + otherDays).toBeCloseTo(balance, 10);
      expect(Number.isInteger(Math.round(otherDays * 100_000) / 1000), `${otherDays} has two decimals`).toBe(true);
    }
  });
});
