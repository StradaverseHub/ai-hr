/**
 * Board a4c7243d, STAGE 1 — clearer entitlement tables, no change to any figure.
 *
 * Pure (no database): the Service Duration wording, the reporter's validation messages over the SAME rules, the
 * Maximum Balance warning, the per-tier employee bucketing, and the "Not used yet" notice derived from the engine's
 * own overlay. Expected values are written out independently, never read back from the code under test.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  composeEntitlement,
  isWellFormedBands,
  serviceBandRangeMessage,
  serviceBandRangeProblem,
  validateServiceBands,
  type ServiceBand,
} from '../core/leave-compute';
import { serviceYearsAt } from '../lib/completed-years';
import {
  leaveTypeOwnTierRules,
  maxBalanceBelowEntitlement,
  ownCarryMessage,
  serviceDurationHelpMessage,
  serviceDurationMessage,
  tierCountsFromYears,
  tierSettingsNotUsed,
} from '../app/admin/leave/entitlements/templates/entitlement-tier-display';

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
const catalogue = (loc: string) => JSON.parse(read(`messages/${loc}.json`));

/** The reporter's four tiers: 0 to <2, 2 to <5, 5 to <10, 10 onwards. */
const REPORTER: ServiceBand[] = [
  { fromYears: 0, toYears: 2, days: 14, carryForwardDays: 5, maxBalanceDays: 20 },
  { fromYears: 2, toYears: 5, days: 16, carryForwardDays: 5, maxBalanceDays: 12 },
  { fromYears: 5, toYears: 10, days: 18 },
  { fromYears: 10, toYears: null, days: 20 },
];

/** A tiny ICU renderer for {name} placeholders, so the English sentence can be asserted word for word. */
const fill = (msg: string, values: Record<string, unknown>) => msg.replace(/\{(\w+)\}/g, (_, k) => String(values[k]));
const en = catalogue('en').admin.entitlementTemplates as Record<string, string>;

describe('Service Duration in plain words', () => {
  it('reads "0 to less than 2 years" … "10 years onwards"', () => {
    const labels = REPORTER.map((b) => {
      const m = serviceDurationMessage(b);
      return fill(en[m.key], m.values);
    });
    expect(labels).toEqual(['0 to less than 2 years', '2 to less than 5 years', '5 to less than 10 years', '10 years onwards']);
  });

  it('the line under From / To says who the range covers', () => {
    const range = serviceDurationHelpMessage({ fromYears: 2, toYears: 5 });
    expect(fill(en[range.key], range.values)).toBe('Employees with 2 years of service up to, but not including, 5 years.');
    const open = serviceDurationHelpMessage({ fromYears: 10, toYears: null });
    expect(fill(en[open.key], open.values)).toBe('Employees with 10 years of service and above.');
  });

  it('the reporter\'s column names replace "Max brought forward" and "Max entitled + brought forward"', () => {
    expect(en.bandCarry).toBe('Carry Forward Days');
    expect(en.bandMaxBalance).toBe('Maximum Balance');
    expect(en.maxBalanceNote).toMatch(/separate limit/);
    expect(en.maxBalanceNote).toMatch(/not Entitled Days plus Carry Forward Days/);
    expect(JSON.stringify(catalogue('en'))).not.toMatch(/Max entitled \+ brought forward/i);
  });
});

describe('the reporter\'s validation messages, over the same rules', () => {
  const v = (bands: ServiceBand[]) => () => validateServiceBands(bands);

  it('an overlap names itself and where the next tier should start', () => {
    const bands: ServiceBand[] = [
      { fromYears: 0, toYears: 5, days: 10 },
      { fromYears: 2, toYears: null, days: 20 },
    ];
    expect(serviceBandRangeProblem(bands)).toEqual({ code: 'overlap', index: 1, startAt: 5 });
    expect(v(bands)).toThrow(
      'Service bands: This service-year range overlaps with another entitlement tier. The next entitlement tier should start at 5 years.',
    );
  });

  it('a gap is still REFUSED, with the gap message', () => {
    const bands: ServiceBand[] = [
      { fromYears: 0, toYears: 2, days: 10 },
      { fromYears: 3, toYears: null, days: 20 },
    ];
    expect(serviceBandRangeProblem(bands)).toEqual({ code: 'gap', index: 1, startAt: 2 });
    expect(v(bands)).toThrow(
      'There is a gap between these service-year ranges. Some employees may not have an applicable entitlement tier. The next entitlement tier should start at 2 years.',
    );
    // The resolver agrees it is malformed, so refusing it is the only honest answer.
    expect(isWellFormedBands(bands)).toBe(false);
  });

  it('only the final tier may have no upper limit', () => {
    const bands: ServiceBand[] = [
      { fromYears: 0, toYears: null, days: 10 },
      { fromYears: 2, toYears: null, days: 20 },
    ];
    expect(serviceBandRangeProblem(bands)).toEqual({ code: 'openNotLast', index: 0 });
    expect(v(bands)).toThrow('Only the final entitlement tier can have no upper limit.');
  });

  it('the first tier starts at 0 and the last is open-ended', () => {
    expect(v([{ fromYears: 1, toYears: null, days: 20 }])).toThrow('The first entitlement tier should start at 0 years.');
    expect(v([{ fromYears: 0, toYears: 5, days: 20 }])).toThrow(/The final entitlement tier should have no upper limit/);
  });

  it('"To" not above "From" is refused in plain words', () => {
    expect(v([{ fromYears: 0, toYears: 0, days: 20 } as ServiceBand])).toThrow(/must be a whole number greater than its "From" years/);
  });

  it('every table the old rules accepted is still accepted, and every one they refused is still refused', () => {
    // Same rules: the defensive resolver (unchanged) is the oracle over a grid of small shapes.
    const shapes: ServiceBand[][] = [];
    const tos = [1, 2, 3, null] as const;
    for (const a of tos) for (const b of [0, 1, 2, 3]) for (const c of tos) {
      shapes.push([
        { fromYears: 0, toYears: a, days: 1 },
        { fromYears: b, toYears: c, days: 1 },
      ]);
    }
    for (const s of shapes) {
      const validOk = (() => {
        try {
          validateServiceBands(s);
          return true;
        } catch {
          return false;
        }
      })();
      expect(validOk, JSON.stringify(s)).toBe(isWellFormedBands(s));
    }
    expect(serviceBandRangeProblem(REPORTER)).toBeNull();
    expect(() => validateServiceBands(REPORTER)).not.toThrow();
  });

  it('the English refusal and the editor share the reporter\'s sentences', () => {
    const overlap = serviceBandRangeMessage({ code: 'overlap', index: 1, startAt: 5 });
    expect(overlap).toBe(`${en.rangeOverlap} ${fill(en.rangeNextStart, { years: 5 })}`);
    expect(serviceBandRangeMessage({ code: 'gap', index: 1, startAt: 2 })).toBe(`${en.rangeGap} ${fill(en.rangeNextStart, { years: 2 })}`);
    expect(serviceBandRangeMessage({ code: 'openNotLast', index: 0 })).toBe(en.rangeOpenNotLast);
    expect(serviceBandRangeMessage({ code: 'firstNotZero', index: 0 })).toBe(en.rangeFirstNotZero);
    expect(serviceBandRangeMessage({ code: 'lastNotOpen', index: 0 })).toBe(en.rangeLastNotOpen);
  });
});

describe('Maximum Balance below the tier\'s entitled days is warned about', () => {
  it('warns only where the limit would cap the entitlement itself', () => {
    expect(REPORTER.map(maxBalanceBelowEntitlement)).toEqual([false, true, false, false]);
    expect(maxBalanceBelowEntitlement({ days: 14, maxBalanceDays: 14 })).toBe(false);
    expect(maxBalanceBelowEntitlement({ days: 14, maxBalanceDays: null })).toBe(false);
    expect(maxBalanceBelowEntitlement({ days: null, maxBalanceDays: 3 })).toBe(false);
  });
});

describe('employees per tier', () => {
  it('exactly 2, 5 and 10 years fall in the higher tier, as the engine matches', () => {
    // Completed years on the anniversary, counted independently with the engine's own counter.
    const asOf = '2026-12-18';
    const hires = ['2026-01-01', '2024-12-18', '2024-12-19', '2021-12-18', '2016-12-18', '2016-12-19', '2001-06-01'];
    const byYears: Record<string, number> = {};
    for (const h of hires) {
      const y = serviceYearsAt(h, asOf);
      byYears[y] = (byYears[y] ?? 0) + 1;
    }
    // 0y, 2y, 1y, 5y, 10y, 9y, 25y
    expect(tierCountsFromYears(REPORTER, byYears)).toEqual([2, 1, 2, 2]);
  });

  it('no counts is zero per tier, never a missing cell', () => {
    expect(tierCountsFromYears(REPORTER, null)).toEqual([0, 0, 0, 0]);
    expect(tierCountsFromYears(REPORTER, {})).toEqual([0, 0, 0, 0]);
  });
});

describe('"Not used yet" — said exactly where the engine ignores the tier values today', () => {
  const bandWithBoth = REPORTER[0];

  it('a leave type with no rule of its own uses the tier values, so nothing is said', () => {
    expect(leaveTypeOwnTierRules(null)).toBeNull();
    expect(leaveTypeOwnTierRules({})).toBeNull();
    expect(tierSettingsNotUsed(null, REPORTER)).toBeNull();
    // …and the engine agrees: the tier's carry and maximum balance are what it resolves.
    const out = composeEntitlement({ floorDays: 0, templateBand: bandWithBoth, rules: {} });
    expect(out.policy?.carryMax).toBe(5);
    expect(out.policy?.maxBalanceDays).toBe(20);
  });

  it('a ruled type: the type\'s own carry forward applies to everyone, and the notice quotes it', () => {
    const rules = { accrualMethod: 'earned_daily', carryForwardMax: '5', carryForwardEnabled: true };
    const own = leaveTypeOwnTierRules(rules);
    expect(own).toEqual({ carry: { kind: 'days', days: 5 }, maxBalanceDays: null });
    const notice = tierSettingsNotUsed(own, REPORTER);
    expect(notice).toEqual({ carry: { kind: 'days', days: 5 }, maxBalance: { days: null } });
    const c = ownCarryMessage(notice!.carry!);
    expect(fill(en.tierCarryNotUsed, { setting: fill(en[c.key], { days: '5' }) })).toBe(
      "Not used yet: this leave type's own carry forward setting applies to everyone (5 days).",
    );
    // The engine is the oracle: a tier carrying 7 and a 3-day maximum still resolves to the type's 5 and no cap.
    const out = composeEntitlement({
      floorDays: 0,
      templateBand: { fromYears: 0, toYears: null, days: 14, carryForwardDays: 7, maxBalanceDays: 3 },
      rules,
    });
    expect(out.policy?.carryMax).toBe(5);
    expect(out.policy?.maxBalanceDays).toBeNull();
  });

  it('percentage, off, and the type\'s own maximum balance are described as the engine resolves them', () => {
    expect(leaveTypeOwnTierRules({ carryForwardPercent: '50', carryForwardMax: '10' })?.carry).toEqual({ kind: 'percent', percent: 50, capDays: 10 });
    expect(leaveTypeOwnTierRules({ carryForwardPercent: '50' })?.carry).toEqual({ kind: 'percent', percent: 50, capDays: null });
    expect(leaveTypeOwnTierRules({ roundingMethod: 'up', carryForwardEnabled: false })?.carry).toEqual({ kind: 'off' });
    expect(leaveTypeOwnTierRules({ accrualMethod: 'earned_daily', maxBalanceDays: '30' })?.maxBalanceDays).toBe(30);
  });

  it('no tier value typed, no notice — even on a ruled type', () => {
    const own = leaveTypeOwnTierRules({ accrualMethod: 'earned_daily', carryForwardMax: '5' });
    expect(tierSettingsNotUsed(own, [{ carryForwardDays: null, maxBalanceDays: null }])).toBeNull();
    expect(tierSettingsNotUsed(own, [{ maxBalanceDays: 12 }])).toEqual({ carry: null, maxBalance: { days: null } });
  });
});

describe('the words, in every catalogue', () => {
  const KEYS = [
    'bandCarry',
    'bandMaxBalance',
    'bandCeiling',
    'gridColService',
    'durationRange',
    'durationOpen',
    'durationHelpRange',
    'durationHelpOpen',
    'tierColService',
    'tierColEmployees',
    'tierFrom',
    'tierTo',
    'tierYears',
    'tierNoUpperLimit',
    'maxBalanceNote',
    'maxBelowDays',
    'maxBelowDaysTier',
    'rangeOverlap',
    'rangeGap',
    'rangeNextStart',
    'rangeOpenNotLast',
    'rangeFirstNotZero',
    'rangeLastNotOpen',
    'tierCarryNotUsed',
    'tierMaxNotUsed',
    'ownCarryOff',
    'ownCarryDays',
    'ownCarryPercent',
    'ownCarryPercentCapped',
    'ownMaxNone',
  ];
  const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  it('resolve non-empty, translated, with the same placeholders as English', () => {
    for (const loc of LOCALES) {
      const cat = catalogue(loc).admin.entitlementTemplates as Record<string, string>;
      for (const k of KEYS) {
        expect(typeof cat[k], `${loc}.${k}`).toBe('string');
        expect(cat[k].length, `${loc}.${k}`).toBeGreaterThan(0);
        expect(placeholders(cat[k]), `${loc}.${k} placeholders`).toEqual(placeholders(en[k]));
        if (loc !== 'en') expect(cat[k], `${loc}.${k} is still English`).not.toBe(en[k]);
      }
      const summary = catalogue(loc).admin.leaveTypeSetup.tierSummary as string;
      expect(placeholders(summary), `${loc}.tierSummary`).toEqual(['days', 'duration']);
    }
  });
});
