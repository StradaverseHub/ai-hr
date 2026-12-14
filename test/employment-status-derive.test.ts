/**
 * Employee Status — System-Controlled Lifecycle Management (R43 c26c3ce5). Unit tests for the PURE deriver
 * deriveEmploymentStatus: it computes the displayed status from the lifecycle dates + today with no stored
 * column, so it can never drift. Covers each bucket, the priority order, and boundary dates.
 */
import { describe, expect, it } from 'vitest';
import { deriveEmploymentStatus, EMPLOYMENT_STATUSES, type EmploymentStatusInput } from '../core/employment-status';

const TODAY = '2026-07-15';
type Dates = Omit<EmploymentStatusInput, 'hiredOn'>;
/** An employment that joined the group before the 7595a9c5 cut-over (R81's ladder). */
const derive = (emp: Dates, today: string) => deriveEmploymentStatus({ hiredOn: '2020-01-01', ...emp }, today);
/** An employment that joined from 1 January 2027 (recorded Confirmation Date only). */
const joined2027 = (emp: Dates, today: string) => deriveEmploymentStatus({ hiredOn: '2027-01-04', ...emp }, today);

describe('deriveEmploymentStatus', () => {
  it('probation — today is before the confirmation date', () => {
    expect(derive({ confirmationDate: '2026-09-01' }, TODAY)).toBe('probation');
  });

  it('probation — uses finalConfirmationDate (extended) over the normal confirmation date', () => {
    // Normal confirmation already passed, but the extended (final) one is still in the future ⇒ still probation.
    expect(
      derive({ confirmationDate: '2026-06-01', finalConfirmationDate: '2026-09-01' }, TODAY),
    ).toBe('probation');
  });

  it('active — past the confirmation date with no resignation recorded', () => {
    expect(derive({ confirmationDate: '2026-03-01' }, TODAY)).toBe('active');
  });

  // 7595a9c5 — the reporter's four cases, for a Group Join Date from 1 January 2027 (9040 cut-over). Probation follows
  // the RECORDED confirmation only.
  describe('7595a9c5 — joined from 1 January 2027: Probation follows the recorded Confirmation Date only', () => {
    const T = '2027-07-15';
    it('blank Confirmation Date ⇒ probation, and stays probation however long ago they joined', () => {
      expect(joined2027({}, T)).toBe('probation');
      expect(joined2027({ confirmationDate: null, finalConfirmationDate: null }, '2040-01-01')).toBe('probation');
    });
    it('the probation end and hire-time dates do not stand in for a confirmation', () => {
      expect(joined2027({ probationEndDate: '2027-04-01' }, T)).toBe('probation');
      // A contract employee whose provisional end is the CONTRACT end: a recorded past confirmation decides.
      expect(joined2027({ confirmationDate: '2027-03-01', provisionalEndOn: '2028-12-31' }, T)).toBe('active');
      expect(joined2027({ provisionalEndOn: '2027-04-01' }, T)).toBe('probation');
    });
    it('Confirmation Date today ⇒ active', () => {
      expect(joined2027({ confirmationDate: T }, T)).toBe('active');
    });
    it('Confirmation Date in the past ⇒ active', () => {
      expect(joined2027({ confirmationDate: '2027-02-01' }, T)).toBe('active');
    });
    it('Confirmation Date in the future ⇒ probation, then active on that day with nothing saved', () => {
      const emp = { confirmationDate: '2027-08-01' };
      expect(joined2027(emp, T)).toBe('probation');
      expect(joined2027(emp, '2027-07-31')).toBe('probation');
      expect(joined2027(emp, '2027-08-01')).toBe('active');
    });
    it('an extension: the extended (final) date counts, also when it is the only confirmation recorded', () => {
      expect(joined2027({ confirmationDate: '2027-06-01', finalConfirmationDate: '2027-10-01' }, '2027-09-30')).toBe('probation');
      expect(joined2027({ confirmationDate: '2027-06-01', finalConfirmationDate: '2027-10-01' }, '2027-10-01')).toBe('active');
      expect(joined2027({ finalConfirmationDate: '2027-03-01' }, T)).toBe('active');
    });
    it('serving notice, resigned and blacklisted keep their precedence over a blank Confirmation Date', () => {
      expect(joined2027({ resignationDate: '2027-08-31' }, T)).toBe('active_serving_notice');
      expect(joined2027({ resignationDate: '2027-07-01' }, T)).toBe('resigned');
      expect(joined2027({ blacklistedAt: '2027-05-01' }, T)).toBe('blacklisted');
    });
  });

  // Owner, 14 December 2026: "Should not change old data". Joined before 2027, R81's ladder still decides.
  describe('joined before 1 January 2027: R81 unchanged', () => {
    it('active — no confirmation date recorded at all', () => {
      expect(derive({}, TODAY)).toBe('active');
    });
    it('a past probation end or provisional end reads Active; a future one reads Probation', () => {
      expect(derive({ probationEndDate: '2026-01-01' }, TODAY)).toBe('active');
      expect(derive({ provisionalEndOn: '2026-01-01' }, TODAY)).toBe('active');
      expect(derive({ provisionalEndOn: '2026-12-31' }, TODAY)).toBe('probation');
    });
    it('a recorded confirmation still wins over the fallbacks', () => {
      expect(derive({ confirmationDate: '2026-03-01', provisionalEndOn: '2027-12-31' }, TODAY)).toBe('active');
    });
  });

  describe('the cut-over boundary is the Group Join Date', () => {
    it('31 December 2026 keeps R81; 1 January 2027 takes the recorded-confirmation rule', () => {
      expect(deriveEmploymentStatus({ hiredOn: '2026-12-31' }, '2027-07-15')).toBe('active');
      expect(deriveEmploymentStatus({ hiredOn: '2027-01-01' }, '2027-07-15')).toBe('probation');
    });
    it('an unknown join date reads as an earlier joiner (old data is never moved)', () => {
      expect(deriveEmploymentStatus({ hiredOn: null }, '2027-07-15')).toBe('active');
      expect(deriveEmploymentStatus({ hiredOn: undefined }, '2027-07-15')).toBe('active');
    });
  });

  it('active_serving_notice — a resignation date is set and today is before it', () => {
    expect(
      derive({ confirmationDate: '2026-03-01', resignationDate: '2026-08-31' }, TODAY),
    ).toBe('active_serving_notice');
  });

  it('active_serving_notice — a future last-working / terminatedOn also counts', () => {
    expect(derive({ lastWorkingDate: '2026-08-01' }, TODAY)).toBe('active_serving_notice');
    expect(derive({ terminatedOn: '2026-08-01' }, TODAY)).toBe('active_serving_notice');
  });

  it('resigned — today is on or after the resignation date', () => {
    expect(derive({ resignationDate: '2026-07-01' }, TODAY)).toBe('resigned');
  });

  it('resigned — today equals the resignation date (boundary is inclusive)', () => {
    expect(derive({ resignationDate: TODAY }, TODAY)).toBe('resigned');
  });

  it('resigned — a past last-working or terminatedOn ends the lifecycle', () => {
    expect(derive({ lastWorkingDate: '2026-01-01' }, TODAY)).toBe('resigned');
    expect(derive({ terminatedOn: '2026-01-01' }, TODAY)).toBe('resigned');
  });

  it('resigned — earliest of the end dates decides (one past date resigns even if another is future)', () => {
    expect(
      derive({ resignationDate: '2026-12-01', lastWorkingDate: '2026-01-01' }, TODAY),
    ).toBe('resigned');
  });

  it('blacklisted — overrides every date-derived bucket', () => {
    // Would be probation by dates, but blacklist wins.
    expect(
      derive({ confirmationDate: '2026-09-01', blacklistedAt: '2026-05-01' }, TODAY),
    ).toBe('blacklisted');
    // Would be resigned by dates, but blacklist still wins.
    expect(
      derive({ resignationDate: '2026-01-01', blacklistedAt: '2026-05-01' }, TODAY),
    ).toBe('blacklisted');
  });

  it('confirmation boundary — on the confirmation date itself the employee is no longer on probation', () => {
    expect(derive({ confirmationDate: TODAY }, TODAY)).toBe('active');
  });

  it('exposes the canonical bucket order for pickers/legends', () => {
    expect(EMPLOYMENT_STATUSES).toEqual(['probation', 'active', 'active_serving_notice', 'resigned', 'blacklisted', 'withhold']);
  });
});
