/**
 * Board 54667f1a, part 1: THE RULES THEMSELVES (lib/leave-earning.ts), without a database.
 *
 *  §1 D1: which leave types may earn their days over the year;
 *  §2 what is in use, and what the credit run covers;
 *  §3 D2: which ones HR confirms a warning for;
 *  §4 days given before a type started to earn, in each leave cycle;
 *  §5 the refusals in six languages;
 *  §6 one owner: nobody else decides who may earn, and "is this the Annual Leave" is still asked where it means that.
 *
 * The engines that follow these answers are in test/leave-earning-runs-54667f1a-db.test.ts, the save in
 * test/leave-earning-settings-54667f1a-db.test.ts.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import {
  EARNED_METHODS, creditRunCovers, daysGivenBeforeEarning, earningNeedsConfirming, earningNotConfirmedError, earningNotInUse, earningRefusedError, earningRefusedFor, earnsOverYear,
  type EarningRefusal, type GivenDays, type LeaveEarningRow,
} from '../lib/leave-earning';
import { LEAVE_TYPE_ROLES } from '../lib/leave-type-role';

const CHOSEN = new Date('2026-03-10T04:00:00Z');
const STUDY: LeaveEarningRow = {
  role: null, code: 'STUDY', yearCycleOverride: 'c2c', entitlementType: 'normal', followReplacementCredit: false, balanceSourceTypeId: null, accrualMethod: 'earned_monthly', earningChangedAt: CHOSEN,
};
const ANNUAL: LeaveEarningRow = { ...STUDY, role: 'annual', code: 'AL', earningChangedAt: null };
const WITH: Record<EarningRefusal, Partial<LeaveEarningRow>> = {
  event: { yearCycleOverride: 'event' },
  no_balance: { entitlementType: 'none' },
  replacement_credit: { followReplacementCredit: true },
  balance_source: { balanceSourceTypeId: '0aaaaaaa-0000-4000-8000-000054667f1a' },
};
const REFUSALS = Object.keys(WITH) as EarningRefusal[];

describe('§1 D1: who may earn over the year', () => {
  it('any leave type, in every leave cycle that is a year', () => {
    for (const role of [null, ...LEAVE_TYPE_ROLES]) for (const yearCycleOverride of [null, 'c2c', 'a2a', 'a2c']) expect(earningRefusedFor({ ...STUDY, role, yearCycleOverride }), `${role} ${yearCycleOverride}`).toBeNull();
  });
  it.each(REFUSALS)('not one with the setting “%s”, whatever its role, but Annual Leave is never refused here', (reason) => {
    for (const role of [null, ...LEAVE_TYPE_ROLES]) expect(earningRefusedFor({ ...STUDY, ...WITH[reason], role }), String(role)).toBe(role === 'annual' ? null : reason);
    expect(earningRefusedFor({ ...STUDY, ...WITH[reason], code: 'ANNUAL' }), 'the seeded Annual Leave without a role').toBeNull();
  });
});

describe('§2 what is in use, and what the credit run covers', () => {
  it('a leave type that is not Annual Leave earns only once HR has chosen it; Annual Leave always does', () => {
    for (const accrualMethod of EARNED_METHODS) {
      const chosen = { ...STUDY, accrualMethod }, stored = { ...chosen, earningChangedAt: null }, annual = { ...ANNUAL, accrualMethod };
      expect([earnsOverYear(chosen), earningNotInUse(chosen), creditRunCovers(chosen)], accrualMethod).toEqual([true, false, true]);
      expect([earnsOverYear(stored), earningNotInUse(stored), creditRunCovers(stored)], accrualMethod).toEqual([false, true, false]);
      expect([earnsOverYear(annual), earningNotInUse(annual), creditRunCovers(annual)], accrualMethod).toEqual([true, false, true]);
    }
  });
  it('days given up front are neither earned nor “not in use”, and only Annual Leave stays in the credit run', () => {
    for (const accrualMethod of [null, 'none', 'grant_on_hire_prorated']) {
      const study = { ...STUDY, accrualMethod }, annual = { ...ANNUAL, accrualMethod };
      expect([earnsOverYear(study), earningNotInUse(study), creditRunCovers(study)], String(accrualMethod)).toEqual([false, false, false]);
      expect([earnsOverYear(annual), earningNotInUse(annual), creditRunCovers(annual)], String(accrualMethod)).toEqual([false, false, true]);
    }
  });
  it.each(REFUSALS)('a method chosen before “%s” was set some other way earns nothing', (reason) => {
    const row = { ...STUDY, ...WITH[reason] };
    expect([earnsOverYear(row), earningNotInUse(row), creditRunCovers(row)]).toEqual([false, true, false]);
  });
});

describe('§3 D2: who is asked to confirm', () => {
  it('Medical, Hospitalization, Maternity and Paternity Leave, by role, or by code where there is no role', () => {
    const asked = LEAVE_TYPE_ROLES.filter((role) => earningNeedsConfirming({ role, code: 'ANY' }));
    expect([...asked].sort()).toEqual(['hospitalization', 'maternity', 'paternity', 'sick']);
    expect(['SICK', 'HOSPITALIZATION', 'MATERNITY', 'PATERNITY', 'STUDY', 'ANNUAL'].filter((code) => earningNeedsConfirming({ role: null, code }))).toEqual(['SICK', 'HOSPITALIZATION', 'MATERNITY', 'PATERNITY']);
    expect(earningNeedsConfirming({ role: 'annual', code: 'SICK' }), 'the role decides').toBe(false);
  });
});

describe('§4 days given before a type started to earn', () => {
  const given = (days: number, effectiveOn: string, createdAt = '2026-01-01T02:00:00Z'): GivenDays => ({ days, effectiveOn, createdAt: new Date(createdAt) });
  /** 12 days a year, one a month, from `cycleStart` to 31 December of its year. */
  const at = (cycleStart: string, rows: GivenDays[], over: Partial<Parameters<typeof daysGivenBeforeEarning>[0]> = {}) =>
    daysGivenBeforeEarning({ changedAt: CHOSEN, changedOn: '2026-03-10', cycleStart, given: rows, wholeYear: 12, earnedByYearEnd: () => 13 - Number(cycleStart.slice(5, 7)), ...over });

  it('a leave year from 1 January holds them itself: nothing is added', () => {
    expect(at('2026-01-01', [given(12, '2026-01-01')])).toEqual({ ahead: 0, coveredUntil: null, keepsEarlierDays: true });
    expect(at('2027-01-01', [given(12, '2026-01-01')])).toEqual({ ahead: 0, coveredUntil: null, keepsEarlierDays: false });
  });
  it('one from 1 July: the twelve days of 1 January cover July to December, six of them ahead', () => {
    expect(at('2026-07-01', [given(12, '2026-01-01')])).toEqual({ ahead: 6, coveredUntil: '2026-12-31', keepsEarlierDays: true });
  });
  it('a grant smaller than the year covers a part, and nothing is held back for it', () => {
    expect(at('2026-07-01', [given(8, '2026-01-01')])).toEqual({ ahead: 2, coveredUntil: null, keepsEarlierDays: true });
    expect(at('2026-07-01', [given(5, '2026-01-01')])).toEqual({ ahead: 0, coveredUntil: null, keepsEarlierDays: false });
  });
  it('days given after the change, or for another year, are not among them', () => {
    expect(at('2026-07-01', [given(12, '2026-01-01', '2026-04-01T00:00:00Z')])).toEqual({ ahead: 0, coveredUntil: null, keepsEarlierDays: false });
    expect(at('2026-07-01', [given(12, '2025-01-01', '2025-01-01T00:00:00Z')])).toEqual({ ahead: 0, coveredUntil: null, keepsEarlierDays: false });
    expect(at('2027-07-01', [given(12, '2026-01-01')])).toEqual({ ahead: 0, coveredUntil: null, keepsEarlierDays: false });
  });
  it('a type that never changed has none', () => {
    expect(at('2026-07-01', [given(12, '2026-01-01')], { changedAt: null, changedOn: null })).toEqual({ ahead: 0, coveredUntil: null, keepsEarlierDays: false });
  });
});

const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
const messages = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));

describe('§5 what a refused save says', () => {
  it('the service says it in English, with the leave type’s name and the way out', () => {
    for (const reason of REFUSALS) {
      const method = earningRefusedError('Study Leave', reason, 'method'), setting = earningRefusedError('Study Leave', reason, 'setting');
      expect([method.reason, method.direction, setting.direction]).toEqual([reason, 'method', 'setting']);
      for (const { message } of [method, setting]) { expect(message).toContain('Study Leave'); expect(message).toContain('“Yearly Accrual” on the 1st day of the year'); expect(message).not.toContain('Full Entitlement'); }
    }
    expect(earningNotConfirmedError('Medical Leave').reason).toBe('not_confirmed');
  });
  it.each(LOCALES)('%s: every reason, in both directions, with nothing left unfilled', (locale) => {
    const errors: string[] = [];
    const t = createTranslator({ locale, messages: messages(locale), namespace: 'admin.leave.subStep', onError: (e) => errors.push(String(e)) }) as unknown as (key: string, values?: Record<string, string>) => string;
    const said = REFUSALS.flatMap((reason) => {
      const why = t(`earningRefused.${reason}`);
      return [why, t('earningSettingRefused', { type: 'Study Leave', reason: why })];
    });
    said.push(t('earningNotConfirmed'), t('earningStrandedNote', { type: 'Study Leave', method: t('earningByMonth') }), t('earningNotInUse', { method: t('earningDaily') }));
    expect(errors).toEqual([]);
    expect(new Set(said).size).toBe(said.length);
    for (const line of said) expect(line).not.toMatch(/[{}]|subStep/);
    for (const line of [said[1]!, said.at(-2)!]) expect(line).toContain('Study Leave');
  });
});

describe('§6 one owner', () => {
  const files = ['core', 'packs', 'app', 'components', 'lib', 'mobile', 'scripts'].flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/node_modules|\.next/.test(f)).map((f) => join(root, f)));
  const code = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const using = (pattern: RegExp) => files.filter((f) => f !== 'lib/leave-earning.ts' && pattern.test(code(f))).sort();

  it('every place that shows or gives earned days asks lib/leave-earning.ts', () => {
    expect(files.length).toBeGreaterThan(1000);
    expect(using(/\b(earnsOverYear|creditRunCovers|earningNotInUse|earningRefusedFor|earningNeedsConfirming)\(|filter\(earnsOverYear\)/)).toEqual([
      'app/admin/leave-config/earned-accrual/page.tsx',
      'app/admin/leave-config/types/leave-type-list-screen.tsx',
      'app/admin/leave-config/types/page.tsx',
      'core/admin.ts',
      'core/leave-benefit-date-reached.ts',
      'core/leave-benefit-date.ts',
      'core/leave-config-health-input.ts',
      'core/leave-entitlement-scheduler.ts',
      // fed8129b: how a stored line of a run reads, moved out of the file below.
      'core/leave-generation-log.ts',
      'core/leave-generation.ts',
      'core/leave-policy-review.ts',
      'core/leave-type-schedule.ts',
      'core/leave.ts',
      'core/read.ts',
      'lib/leave-schedule.ts',
      'scripts/reset-entitlement-configuration.ts',
    ]);
  });
  it('nobody joins “is this the Annual Leave” and “does it store an earned method” into one question again', () => {
    expect(using(/isEarnedAccrualType\([^)]*\)\s*&&\s*isEarnedMethod\(|isEarnedMethod\([^)]*\)\s*&&\s*!?isEarnedAccrualType\(/)).toEqual([]);
  });
  it('nobody else reads when HR chose the method to decide whether it is in use', () => {
    // The save alone asks, to record the day the Annual Leave switch goes off a type that keeps earning.
    expect(using(/earningChangedAt\s*(!=|==|!==|===)\s*null/)).toEqual(['core/admin.ts']);
  });
});
