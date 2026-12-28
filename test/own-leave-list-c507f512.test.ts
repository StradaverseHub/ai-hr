/** c507f512, c7655244 — the address of the Leave Application History (lib/own-leave-list.ts): what it asks for, how it is
 *  written back, and where its earlier addresses go (Leave Request Status, and Leave Request while the list stood on it).
 *  No database and no clock. */
import { describe, expect, it } from 'vitest';
import { asksForOwnLeaveList, leaveHistoryRedirect, ownLeaveDatesReversed, ownLeaveListHref, ownLeaveNarrowed, ownLeaveParams, ownLeaveView, type OwnLeaveSearch } from '../lib/own-leave-list';

const A = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const B = '1b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const written = (sp: OwnLeaveSearch) => new URLSearchParams(ownLeaveParams(ownLeaveView(sp))).toString();

describe('what an address asks for', () => {
  it('c7655244 (D1): opens on every status, latest first, with no dates and every leave type', () => {
    expect(ownLeaveView({})).toEqual({ status: 'all', leaveTypeIds: [], from: undefined, to: undefined, oldestFirst: false, after: undefined, before: undefined, openId: undefined });
    expect(ownLeaveNarrowed(ownLeaveView({}))).toBe(false);
    expect(written({})).toBe('');
  });

  it('each status by its own name or the older tab’s, and anything else is every status', () => {
    for (const status of ['all', 'pending', 'approved', 'rejected', 'cancelled'] as const) {
      expect(ownLeaveView({ hStatus: status }).status).toBe(status);
      expect(ownLeaveView({ hTab: status }).status).toBe(status);
    }
    expect(ownLeaveView({ hStatus: 'rejected', hTab: 'approved' }).status).toBe('rejected');
    for (const odd of ['', 'partial', 'ALL', 'constructor', undefined]) expect(ownLeaveView({ hStatus: odd }).status, String(odd)).toBe('all');
    // Pending is one choice away, and an address that names it keeps it.
    expect(written({ hStatus: 'pending' })).toBe('hStatus=pending');
    expect(written({ hTab: 'pending' })).toBe('hStatus=pending');
  });

  it('several leave types, repeated or joined, once each', () => {
    expect(ownLeaveView({ hType: [A, `${B},${A.toUpperCase()}`] }).leaveTypeIds).toEqual([A, B]);
  });

  it('one place to continue from, never two', () => {
    expect(ownLeaveView({ hAfter: A, hBefore: B })).toMatchObject({ after: A, before: undefined });
    expect(ownLeaveView({ hBefore: B })).toMatchObject({ after: undefined, before: B });
  });

  it('knows a period that ends before it starts, and a one-day period is not one', () => {
    expect(ownLeaveDatesReversed({ from: '2026-01-01', to: '2025-12-31' })).toBe(true);
    expect(ownLeaveDatesReversed({ from: '2026-01-01', to: '2026-01-01' })).toBe(false);
    expect(ownLeaveDatesReversed({ from: '2026-01-01', to: undefined })).toBe(false);
  });

  it('is written back so that it reads the same, and a new filter starts at the first page', () => {
    const sp = { hStatus: 'approved', hFrom: '2025-12-31', hTo: '2026-01-31', hType: [A, B], hSort: 'oldest', hAfter: A };
    expect(written(sp)).toBe(`hFrom=2025-12-31&hTo=2026-01-31&hStatus=approved&hType=${encodeURIComponent(`${A},${B}`)}&hSort=oldest`);
    expect(written({ hStatus: 'all' }), 'every status is the opening view, so it is not written').toBe('');
    const view = ownLeaveView(sp);
    expect(ownLeaveView(Object.fromEntries(ownLeaveParams(view, view)))).toEqual(view);
    expect(ownLeaveView(Object.fromEntries(ownLeaveParams(view)))).toEqual({ ...view, after: undefined });
  });
});

describe('c7655244 — where a saved address of the list goes: Approval Status, with its view kept', () => {
  const L = '/leave/approval-status';
  it.each([
    [{}, L],
    [{ hTab: 'pending' }, `${L}?hStatus=pending`],
    [{ hStatus: 'all' }, L],
    [{ hTab: 'cancelled', hFrom: '2026-01-01', hTo: '2026-02-01' }, `${L}?hFrom=2026-01-01&hTo=2026-02-01&hStatus=cancelled`],
    [{ hType: [A, 'x'] }, `${L}?hType=${A}`],
    [{ hSort: 'oldest', hBefore: B }, `${L}?hSort=oldest&hBefore=${B}`],
    // The message a save left and the chosen employment come along; the leave year belongs to Leave Request.
    [{ error: 'No.', toast: 'cancellationRequested', leaveYear: '2025', employmentId: B }, `${L}?error=No.&toast=cancellationRequested&employmentId=${B}`],
    [{ request: A }, `${L}?request=${A}`],
    // The administrators' register that once lived on /leave: bare names never filter an employee's list.
    [{ from: '2026-01-01', to: '2026-01-31', status: 'approved', type: A, q: 'x' }, L],
    [{ hFrom: '2026-02-30', hStatus: 'x', hType: 'x' }, L],
  ])('%j → %s', (sp, target) => { expect(leaveHistoryRedirect(sp as never)).toBe(target); });

  it('knows a Leave Request address that asks for the list, by any of its parameters, and no other', () => {
    for (const name of ['request', 'hStatus', 'hTab', 'hType', 'hFrom', 'hTo', 'hSort', 'hAfter', 'hBefore']) {
      expect(asksForOwnLeaveList({ [name]: 'x' }), name).toBe(true);
    }
    for (const sp of [{}, { apply: '1' }, { leaveYear: '2025' }, { from: '2026-01-01', status: 'approved', type: A }, { hStatus: [] }]) {
      expect(asksForOwnLeaveList(sp as never), JSON.stringify(sp)).toBe(false);
    }
  });

  it('writes the list address with and without parameters', () => {
    expect(ownLeaveListHref()).toBe(L);
    expect(ownLeaveListHref([['hStatus', 'pending'], ['request', A]])).toBe(`${L}?hStatus=pending&request=${A}`);
  });
});
