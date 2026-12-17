/**
 * Board ba3d0460 — the screen's reading of "nothing differs" (lib/movement-record-only.ts), which decides whether the
 * New Event form offers the record-only tick, and the First Hired / Rehired caption rule (lib/movement-kind-label.ts).
 * The service diffs again on save (test/movement-record-only.test.ts); these are the screen-side rules only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { movementFormChangesNothing, type MovementRecordOnlyCurrent } from '../lib/movement-record-only';
import { movementDisplayKind, movementKindLabel } from '../lib/movement-kind-label';
import { recordOnlyMovementKind } from '../core/movement-kinds';

const current: MovementRecordOnlyCurrent = {
  departmentId: 'department-a', positionId: 'position-a', businessUnitId: null, locationId: null, gradeId: null,
  employmentType: 'full_time', managerEmploymentId: 'manager-a', basicSalary: '3500.00', currency: 'MYR',
  payMode: 'monthly', paymentTerm: 'monthly', confirmationDate: '2026-03-01', orgDivision: null,
};
/** The form as it arrives with the After column untouched: every value equals the current record. */
const untouched: Record<string, string> = {
  departmentId: 'department-a', positionId: 'position-a', businessUnitId: '', locationId: '', gradeId: '',
  employmentType: 'full_time', managerEmploymentId: 'manager-a', basicSalary: '3500', currency: 'MYR',
  payMode: 'monthly', paymentTerm: 'monthly', orgDivision: '',
};
const form = (over: Record<string, string> = {}) => {
  const values = { ...untouched, ...over };
  return (name: string) => (name in values ? values[name]! : null);
};

describe('movementFormChangesNothing (ba3d0460)', () => {
  it('finds nothing to change when the After column still matches the employee', () => {
    expect(movementFormChangesNothing(form(), current, 'transfer', '2026-12-16')).toBe(true);
    // 3500 and 3500.00 are the same salary.
    expect(movementFormChangesNothing(form({ basicSalary: '3500.00' }), current, 'increment', '2026-12-16')).toBe(true);
  });

  it.each([
    ['departmentId', 'department-b'],
    ['positionId', 'position-b'],
    ['businessUnitId', 'unit-a'],
    ['employmentType', 'contract'],
    ['basicSalary', '3600'],
    ['currency', 'SGD'],
    ['orgDivision', 'North'],
    ['managerEmploymentId', 'manager-b'],
  ])('sees a change to %s', (field, value) => {
    expect(movementFormChangesNothing(form({ [field]: value }), current, 'transfer', '2026-12-16')).toBe(false);
  });

  it('never offers a record only for a cleared Department (that is refused by name)', () => {
    expect(movementFormChangesNothing(form({ departmentId: '' }), current, 'transfer', '2026-12-16')).toBe(false);
  });

  it('treats a cleared Direct Superior as a change only on a Reporting Line Change, as the service does', () => {
    expect(movementFormChangesNothing(form({ managerEmploymentId: '' }), current, 'transfer', '2026-12-16')).toBe(true);
    expect(movementFormChangesNothing(form({ managerEmploymentId: '' }), current, 'reportingLineChange', '2026-12-16')).toBe(false);
  });

  it('ignores pay structure when the employee has no salary record yet', () => {
    expect(movementFormChangesNothing(form({ currency: 'SGD', basicSalary: '' }), { ...current, basicSalary: null }, 'transfer', '2026-12-16')).toBe(true);
  });

  it('reads a Confirmation by its Effective Date against the current Confirmation Date', () => {
    expect(movementFormChangesNothing(form(), current, 'confirmation', '2026-03-01')).toBe(true);
    expect(movementFormChangesNothing(form(), current, 'confirmation', '2026-12-16')).toBe(false);
  });
});

describe('which kinds may be saved as a record only (ba3d0460)', () => {
  it('excludes Entity Transfer and Contract Renewal and every non-comparison kind', () => {
    for (const kind of ['transfer', 'promotion', 'demotion', 'increment', 'salaryAdjustment', 'orgAssignmentChange', 'reportingLineChange', 'employmentTypeChange', 'confirmation']) {
      expect(recordOnlyMovementKind(kind), kind).toBe(true);
    }
    for (const kind of ['entityTransfer', 'contractRenewal', 'hired', 'termination', 'resignation', 'blacklist', 'groupJoinDateCorrection']) {
      expect(recordOnlyMovementKind(kind), kind).toBe(false);
    }
  });
});

describe('First Hired and Rehired captions (ba3d0460)', () => {
  const messagesOf = (loc: string) => JSON.parse(fs.readFileSync(path.resolve(__dirname, `../messages/${loc}.json`), 'utf8'));
  it('labels the first employment First Hired and a rehired period Rehired', () => {
    const detail = messagesOf('en').people.detail;
    const t = (key: string) => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], detail) as string;
    expect(movementKindLabel(movementDisplayKind({ kind: 'hired' }), null, t)).toBe('First Hired');
    expect(movementKindLabel(movementDisplayKind({ kind: 'hired', rehiredPeriod: true }), null, t)).toBe('Rehired');
    expect(movementDisplayKind({ kind: 'transfer', rehiredPeriod: true })).toBe('transfer');
  });

  it('has every new caption in all six locales', () => {
    for (const loc of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
      const m = messagesOf(loc);
      const movement = m.people.detail.movement;
      for (const value of [
        movement.eventType.hired, movement.detail.initialDetails, movement.form.recordOnly, movement.form.recordOnlyHint,
        movement.recordOnlyBadge, movement.recordOnlyNoChanges, movement.recordOnlyDetail,
        movement.recordChange.correctedValues, movement.recordChange.showBefore,
        m.people.import.movement.issues.movement_record_only,
      ]) expect(typeof value === 'string' && value.trim().length > 0, loc).toBe(true);
      expect(movement.eventType.hired, `${loc}: First Hired differs from Rehired`).not.toBe(movement.eventType.rehire);
    }
  });
});
