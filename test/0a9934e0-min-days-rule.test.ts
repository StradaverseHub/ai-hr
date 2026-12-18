/**
 * Board 0a9934e0 stage 1 — the pure Minimum days per application rule shared by submission and edit
 * (core/leave.ts assertMinDaysPerApplication). No database: the DB-backed paths are in
 * test/0a9934e0-min-days-per-application-db.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { assertMinDaysPerApplication, LeaveMinDaysPerApplicationError, LeaveTypeApplicationTooLongError } from '../core/leave';

const type = (over: Partial<Parameters<typeof assertMinDaysPerApplication>[0]> = {}) => ({
  name: 'Fictional Study Leave',
  role: null,
  code: 'FSL',
  minDaysPerApplication: '2.00',
  customMessages: null,
  ...over,
});

describe('0a9934e0 stage 1 · assertMinDaysPerApplication', () => {
  it('no minimum refuses nothing', () => {
    expect(() => assertMinDaysPerApplication(type({ minDaysPerApplication: null }), 0.5)).not.toThrow();
  });

  it('at the minimum passes; below it is refused by class and payload', () => {
    expect(() => assertMinDaysPerApplication(type(), 2)).not.toThrow();
    expect(() => assertMinDaysPerApplication(type(), 2.5)).not.toThrow();
    let caught: unknown;
    try {
      assertMinDaysPerApplication(type(), 1.5);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(LeaveMinDaysPerApplicationError);
    expect(caught).not.toBeInstanceOf(LeaveTypeApplicationTooLongError);
    expect(caught).toMatchObject({ leaveTypeName: 'Fictional Study Leave', minDays: 2, requestedDays: 1.5, customMessage: undefined });
  });

  it('a half day is refused when the minimum is above 0.5, and allowed at 0.5', () => {
    expect(() => assertMinDaysPerApplication(type({ minDaysPerApplication: '1.00' }), 0.5)).toThrow(LeaveMinDaysPerApplicationError);
    expect(() => assertMinDaysPerApplication(type({ minDaysPerApplication: '0.50' }), 0.5)).not.toThrow();
  });

  it('uses HR wording verbatim when set', () => {
    expect(() =>
      assertMinDaysPerApplication(type({ customMessages: { minDaysPerApplication: 'Fictional: two days at least.' } }), 1),
    ).toThrow('Fictional: two days at least.');
  });

  it('Emergency Leave is exempt, by role or by its seeded code', () => {
    expect(() => assertMinDaysPerApplication(type({ role: 'emergency', code: 'EL' }), 0.5)).not.toThrow();
    expect(() => assertMinDaysPerApplication(type({ role: null, code: 'EMERGENCY' }), 0.5)).not.toThrow();
  });
});
