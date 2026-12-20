/** Board a8ccc5ab — the shared reporting period (lib/reporting-period.ts): presets on boundary days, Custom range
 * validation, the reset (bare) address and the period label. Pure; the HR date is passed in. */
import { describe, expect, it } from 'vitest';
import {
  formatReportingPeriod,
  inReportingPeriod,
  parseReportingPeriod,
  presetWindow,
  reportingPeriodParams,
  wholeCalendarYear,
} from '../lib/reporting-period';

describe('a8ccc5ab reporting period presets', () => {
  it('names calendar years and months on 1 January', () => {
    expect(presetWindow('thisYear', '2026-01-01')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(presetWindow('lastYear', '2026-01-01')).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(presetWindow('thisMonth', '2026-01-01')).toEqual({ from: '2026-01-01', to: '2026-01-31' });
    // Last month on 1 January is December of the year before.
    expect(presetWindow('lastMonth', '2026-01-01')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });

  it('names calendar years and months on 31 December', () => {
    expect(presetWindow('thisYear', '2026-12-31')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(presetWindow('thisMonth', '2026-12-31')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(presetWindow('lastMonth', '2026-12-31')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });

  it('knows February in a leap year on 1 March', () => {
    expect(presetWindow('lastMonth', '2028-03-01')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(presetWindow('lastMonth', '2027-03-01')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(presetWindow('thisMonth', '2028-02-29')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('is This Year when the address names no period (the reset address)', () => {
    expect(parseReportingPeriod({}, '2026-06-15')).toEqual({ ok: true, period: { preset: 'thisYear', from: '2026-01-01', to: '2026-12-31' } });
    expect(reportingPeriodParams({ preset: 'thisYear', from: '2026-01-01', to: '2026-12-31' })).toEqual({});
    expect(reportingPeriodParams({ preset: 'lastMonth', from: '2026-05-01', to: '2026-05-31' })).toEqual({ period: 'lastMonth' });
    expect(reportingPeriodParams({ preset: 'custom', from: '2026-02-03', to: '2026-02-09' })).toEqual({ period: 'custom', from: '2026-02-03', to: '2026-02-09' });
  });
});

describe('a8ccc5ab custom range validation', () => {
  const today = '2026-06-15';
  it('applies a valid range, including a single day', () => {
    expect(parseReportingPeriod({ period: 'custom', from: '2025-12-30', to: '2026-01-02' }, today))
      .toEqual({ ok: true, period: { preset: 'custom', from: '2025-12-30', to: '2026-01-02' } });
    expect(parseReportingPeriod({ period: 'custom', from: '2026-03-03', to: '2026-03-03' }, today).ok).toBe(true);
  });
  it('refuses a missing date', () => {
    expect(parseReportingPeriod({ period: 'custom', from: '2026-01-01' }, today)).toMatchObject({ ok: false, reason: 'missing', from: '2026-01-01', to: '' });
    expect(parseReportingPeriod({ period: 'custom', to: '2026-01-01' }, today)).toMatchObject({ ok: false, reason: 'missing' });
    expect(parseReportingPeriod({ period: 'custom' }, today)).toMatchObject({ ok: false, reason: 'missing' });
  });
  it('refuses a date that is not a calendar day', () => {
    expect(parseReportingPeriod({ period: 'custom', from: '2026-02-30', to: '2026-03-01' }, today)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(parseReportingPeriod({ period: 'custom', from: '2027-02-29', to: '2027-03-01' }, today)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(parseReportingPeriod({ period: 'custom', from: 'yesterday', to: '2026-03-01' }, today)).toMatchObject({ ok: false, reason: 'invalid' });
  });
  it('refuses From after To', () => {
    expect(parseReportingPeriod({ period: 'custom', from: '2026-03-02', to: '2026-03-01' }, today)).toMatchObject({ ok: false, reason: 'order' });
  });
  it('refuses an unknown or repeated period, and a range longer than ten years', () => {
    expect(parseReportingPeriod({ period: 'forever' }, today)).toMatchObject({ ok: false, reason: 'unknownPeriod' });
    expect(parseReportingPeriod({ period: ['thisYear', 'lastYear'] }, today)).toMatchObject({ ok: false, reason: 'unknownPeriod' });
    expect(parseReportingPeriod({ period: 'custom', from: '2000-01-01', to: '2026-01-01' }, today)).toMatchObject({ ok: false, reason: 'tooLong' });
  });
  it('ignores From and To for a preset', () => {
    expect(parseReportingPeriod({ period: 'lastYear', from: '2026-03-02', to: '2026-03-01' }, today))
      .toEqual({ ok: true, period: { preset: 'lastYear', from: '2025-01-01', to: '2025-12-31' } });
  });
});

describe('a8ccc5ab period helpers', () => {
  it('labels the period with both dates', () => {
    expect(formatReportingPeriod({ from: '2026-01-01', to: '2026-12-31' }, 'en')).toBe('1 January 2026 – 31 December 2026');
  });
  it('recognises a whole calendar year only', () => {
    expect(wholeCalendarYear({ from: '2025-01-01', to: '2025-12-31' })).toBe(2025);
    expect(wholeCalendarYear({ from: '2025-01-01', to: '2025-12-30' })).toBeNull();
    expect(wholeCalendarYear({ from: '2025-01-01', to: '2026-12-31' })).toBeNull();
  });
  it('includes both ends', () => {
    const p = { from: '2026-01-01', to: '2026-01-31' };
    expect([inReportingPeriod('2025-12-31', p), inReportingPeriod('2026-01-01', p), inReportingPeriod('2026-01-31', p), inReportingPeriod('2026-02-01', p)])
      .toEqual([false, true, true, false]);
  });
});
