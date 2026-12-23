/** c507f512 — the address of the Leave Application History (lib/own-leave-list.ts): what it asks for, how it is written
 *  back, and where the retired Leave Request Status address goes. No database and no clock. */
import { describe, expect, it } from 'vitest';
import { leaveHistoryRedirect, ownLeaveDatesReversed, ownLeaveNarrowed, ownLeaveParams, ownLeaveView, type OwnLeaveSearch } from '../lib/own-leave-list';

const A = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const B = '1b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const written = (sp: OwnLeaveSearch) => new URLSearchParams(ownLeaveParams(ownLeaveView(sp))).toString();

describe('what an address asks for', () => {
  it('opens on Pending, latest first, with no dates and every leave type', () => {
    expect(ownLeaveView({})).toEqual({ status: 'pending', leaveTypeIds: [], from: undefined, to: undefined, oldestFirst: false, after: undefined, before: undefined, openId: undefined });
    expect(ownLeaveNarrowed(ownLeaveView({}))).toBe(false);
    expect(written({})).toBe('');
  });

  it('each status by its own name or the older tab’s, and anything else is Pending', () => {
    for (const status of ['all', 'pending', 'approved', 'rejected', 'cancelled'] as const) {
      expect(ownLeaveView({ hStatus: status }).status).toBe(status);
      expect(ownLeaveView({ hTab: status }).status).toBe(status);
    }
    expect(ownLeaveView({ hStatus: 'rejected', hTab: 'approved' }).status).toBe('rejected');
    for (const odd of ['', 'partial', 'ALL', 'constructor', undefined]) expect(ownLeaveView({ hStatus: odd }).status, String(odd)).toBe('pending');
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
    const sp = { hStatus: 'all', hFrom: '2025-12-31', hTo: '2026-01-31', hType: [A, B], hSort: 'oldest', hAfter: A };
    expect(written(sp)).toBe(`hFrom=2025-12-31&hTo=2026-01-31&hStatus=all&hType=${encodeURIComponent(`${A},${B}`)}&hSort=oldest`);
    const view = ownLeaveView(sp);
    expect(ownLeaveView(Object.fromEntries(ownLeaveParams(view, view)))).toEqual(view);
    expect(ownLeaveView(Object.fromEntries(ownLeaveParams(view)))).toEqual({ ...view, after: undefined });
  });
});

describe('where a saved Leave Request Status address goes', () => {
  it.each([
    [{}, '/leave'],
    [{ hTab: 'pending' }, '/leave'],
    [{ hTab: 'cancelled', hFrom: '2026-01-01', hTo: '2026-02-01' }, '/leave?hFrom=2026-01-01&hTo=2026-02-01&hStatus=cancelled'],
    [{ hType: [A, 'x'] }, `/leave?hType=${A}`],
    [{ error: 'No.', toast: 'cancellationRequested', leaveYear: '2025' }, '/leave?error=No.&toast=cancellationRequested&leaveYear=2025'],
    [{ request: A }, `/leave?request=${A}`],
    // The administrators' register that once lived on /leave: bare names never filter an employee's list.
    [{ from: '2026-01-01', to: '2026-01-31', status: 'approved', type: A, q: 'x' }, '/leave'],
    [{ hFrom: '2026-02-30', hStatus: 'x', hType: 'x' }, '/leave'],
  ])('%j → %s', (sp, target) => { expect(leaveHistoryRedirect(sp as never)).toBe(target); });
});
