// 2e1666ba Part 3 — which leave types may NOT use the Event / Lifetime Quota cycle.
//
// One predicate, core/leave.ts eventCycleRefusedFor, answers this for the settings writer (core/admin.ts
// updateLeaveType) and for the settings screen (app/admin/leave-config/types/page.tsx passes its answer to the
// client tabs as `eventCycleRefused`). leave_type_event_quota_statutory_check asks the same question in the database
// (migration 9600, and 11240 since): role first, the seeded code only when the type has no role. The service and the
// CHECK are exercised against a real database in test/2e1666ba-event-quota-db.test.ts.
//
// 2bea4d8e (owner-approved plan, change 2 and D2): Annual Leave alone. Maternity and Paternity Leave may use it since.
import { describe, expect, it } from 'vitest';
import { EVENT_CYCLE_REFUSED_ROLES, eventCycleRefusedFor } from '../core/leave';

describe('eventCycleRefusedFor — Annual Leave, whose days are given each leave year', () => {
  it('names Annual Leave and nothing else', () => {
    expect([...EVENT_CYCLE_REFUSED_ROLES]).toEqual(['annual']);
  });

  it.each([
    [{ role: 'annual', code: 'AL' }, true],
    // No role: the seeded code decides, in any letter case.
    [{ role: null, code: 'ANNUAL' }, true],
    [{ role: null, code: 'annual' }, true],
    [{ role: '', code: 'Annual' }, true],
  ] as const)('%o is refused', (lt, refused) => {
    expect(eventCycleRefusedFor(lt)).toBe(refused);
  });

  it.each([
    [{ role: 'marriage', code: 'MARRIAGE' }, false],
    [{ role: null, code: 'COMPASSIONATE' }, false],
    [{ role: 'maternity', code: 'ML' }, false],
    [{ role: 'paternity', code: 'PL' }, false],
    [{ role: null, code: 'MATERNITY' }, false],
    [{ role: '', code: 'paternity' }, false],
    // A role wins over the code: a type classified as something else is not refused for its code alone.
    [{ role: 'marriage', code: 'ANNUAL' }, false],
    [{ role: null, code: null }, false],
  ] as const)('%o may use it', (lt, refused) => {
    expect(eventCycleRefusedFor(lt)).toBe(refused);
  });

  it('no type at all is not refused', () => {
    expect(eventCycleRefusedFor(null)).toBe(false);
    expect(eventCycleRefusedFor(undefined)).toBe(false);
  });
});
