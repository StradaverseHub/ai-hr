/**
 * Board 54667f1a — THE ONE ANSWER to "which durations does this leave type allow", and "is this application long enough"
 * (lib/leave-durations.ts), and the Emergency Leave box over the stored override rules (lib/leave-emergency-offer.ts).
 * Pure: no database. What the forms, submission, edit and the settings screen do with the answers is in the tests named in
 * docs/adr/2026-12-29-leave-minimum-decides-durations.md.
 *
 *   · none = full, half and hourly; 0.5 = full and half; above 0.5 = full only; and what a figure between two steps means;
 *   · a leave type that kept durations its minimum does not stand for keeps its own answer, both halves of it;
 *   · a full day on a half-day shift, charged 0.5, meets a minimum of 1 or less, and only there;
 *   · nobody else reads the column: every other reader in the source asks this file;
 *   · the box is one of the stored rules, and saving it never touches the others.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LeaveOverrideRule } from '../core/leave-override';
import {
  allowedLeaveDurations,
  durationsForMinimum,
  leaveDurationRuleOf,
  leaveMinimumOf,
  leaveMinimumRowOf,
  leaveTypeAllowsDuration,
  meetsLeaveMinimum,
  NEW_LEAVE_TYPE_MINIMUM,
  storedDurationsFor,
} from '../lib/leave-durations';
import { activeEmergencyTypeOf, offersEmergencyLeave, withEmergencyLeaveOffer } from '../lib/leave-emergency-offer';

const HALVES = ['half_day_am', 'half_day_pm'];
const ALL = [...HALVES, 'hourly'];
/** A leave type as a save of its minimum leaves it: the durations written in step. */
const saved = (min: string | null) => ({ minDaysPerApplication: min, durations: storedDurationsFor(min) });

describe('54667f1a · the minimum decides the durations', () => {
  it.each([
    [null, ALL, 'hours'],
    ['0.50', HALVES, 'half'],
    ['1.00', [], 'full'],
    ['1.50', [], 'full'],
    ['14.00', [], 'full'],
  ] as const)('a minimum of %s', (min, durations, row) => {
    expect(durationsForMinimum(min)).toEqual(durations);
    expect(leaveMinimumRowOf(min)).toBe(row);
    expect(leaveDurationRuleOf(saved(min))).toEqual({ durations, followsMinimum: true });
    expect(allowedLeaveDurations(saved(min))).toEqual(durations.length > 0 ? durations : null);
    for (const duration of ['full_day', ...ALL]) {
      expect(leaveTypeAllowsDuration(saved(min), duration), duration).toBe(duration === 'full_day' || (durations as readonly string[]).includes(duration));
    }
  });

  it('a figure between two steps, which the database does not take, reads as the step above it; none or less is no minimum', () => {
    for (const between of ['0.01', '0.25', 0.49]) expect(durationsForMinimum(between), String(between)).toEqual(HALVES);
    for (const between of ['0.51', '0.75', 0.99]) expect(durationsForMinimum(between), String(between)).toEqual([]);
    for (const none of [null, undefined, '', '0.00', 0, -1, 'x', Number.NaN]) {
      expect(leaveMinimumOf(none), String(none)).toBeNull();
      expect(durationsForMinimum(none), String(none)).toEqual(ALL);
    }
  });

  it('a new leave type starts at 1 day: full days only', () => {
    expect(NEW_LEAVE_TYPE_MINIMUM).toBe('1.00');
    expect(leaveDurationRuleOf({ minDaysPerApplication: NEW_LEAVE_TYPE_MINIMUM, durations: null })).toEqual({ durations: [], followsMinimum: true });
  });

  it('the stored list is read as what it allows: order, full days in it and unknown words change nothing', () => {
    for (const durations of [['hourly', 'half_day_pm', 'half_day_am'], ['full_day', ...ALL], [...ALL, 'quarter_day']]) {
      expect(leaveDurationRuleOf({ minDaysPerApplication: null, durations })).toEqual({ durations: ALL, followsMinimum: true });
    }
    for (const durations of [null, undefined, [], ['full_day'], 'half_day_am', { half_day_am: true }]) {
      expect(leaveDurationRuleOf({ minDaysPerApplication: '2.00', durations }), JSON.stringify(durations)).toEqual({ durations: [], followsMinimum: true });
    }
  });
});

describe('54667f1a · a leave type that kept its durations', () => {
  it.each([
    ['one half only', null, ['half_day_am'], ['half_day_am']],
    ['hours without half days', null, ['full_day', 'hourly'], ['hourly']],
    ['half days under a minimum of 1', '1.00', HALVES, HALVES],
    ['full days only under a minimum of half a day', '0.50', null, []],
    ['full days only and no minimum: a row nobody described', null, null, []],
  ] as const)('%s: its own durations, and the minimum compared with the days charged', (_name, min, durations, allowed) => {
    const type = { minDaysPerApplication: min, durations };
    expect(leaveDurationRuleOf(type)).toEqual({ durations: allowed, followsMinimum: false });
    expect(allowedLeaveDurations(type)).toEqual(allowed.length > 0 ? allowed : null);
    // A full day charged half a day: refused by a minimum of 1, as it was, and by nothing else here.
    expect(meetsLeaveMinimum(type, { days: 0.5, duration: 'full_day' })).toBe(min !== '1.00');
  });

  it('a leave type that is not there allows full days only', () => {
    for (const none of [null, undefined]) {
      expect(leaveTypeAllowsDuration(none, 'full_day')).toBe(true);
      for (const duration of ALL) expect(leaveTypeAllowsDuration(none, duration), duration).toBe(false);
    }
  });
});

describe('54667f1a · is this application long enough', () => {
  it('a full day on a half-day shift counts as 1 day against a minimum of 1 or less, and not above', () => {
    const onHalfShift = { days: 0.5, duration: 'full_day' };
    for (const [min, meets] of [[null, true], ['0.50', true], ['1.00', true], ['1.50', false], ['2.00', false]] as const) {
      expect(meetsLeaveMinimum(saved(min), onHalfShift), String(min)).toBe(meets);
    }
    // Two dates, one of them a half day: 1.5 days, against 2 as before.
    expect(meetsLeaveMinimum(saved('2.00'), { days: 1.5, duration: 'full_day' })).toBe(false);
    expect(meetsLeaveMinimum(saved('1.50'), { days: 1.5, duration: 'full_day' })).toBe(true);
  });

  it('part of a day and an application of no days get no such favour', () => {
    for (const duration of ALL) expect(meetsLeaveMinimum(saved('1.00'), { days: 0.5, duration }), duration).toBe(false);
    expect(meetsLeaveMinimum(saved('0.50'), { days: 0.25, duration: 'hourly' })).toBe(false);
    expect(meetsLeaveMinimum(saved('1.00'), { days: 0, duration: 'full_day' })).toBe(false);
  });
});

describe('54667f1a · one owner', () => {
  const root = join(__dirname, '..');
  const sources = (dir: string): string[] =>
    readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
      return /\.tsx?$/.test(entry.name) ? [path] : [];
    });
  const code = (path: string) => readFileSync(join(root, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('no other source file looks a duration up in a leave type\'s list', () => {
    const files = ['core', 'packs', 'app', 'components', 'lib', 'localization'].flatMap(sources);
    expect(files.length).toBeGreaterThan(500);
    const asks = files.filter((path) => path !== 'lib/leave-durations.ts' && /durations(?:\s+as\s+[^)]+\))?\s*(?:\?\?\s*\[\]\)?)?\??\.(?:includes|some|every|filter|find)\(/.test(code(path)));
    // These are given the answer, not the column: the leave type lists of core/read.ts carry `allowedLeaveDurations`.
    expect(asks.sort()).toEqual([
      'app/api/mobile/v1/leave-options/route.ts',
      'core/assistant-actions/own-leave-apply-form.ts',
      'core/proposals/leave-apply.ts',
      'core/proposals/suggested.ts',
      'lib/leave-resubmission.ts',
    ]);
  });

  it('whoever reads the column reads the minimum beside it', () => {
    const readers = ['core', 'packs', 'app'].flatMap(sources).filter((path) => /durations:\s*leaveType\.durations/.test(code(path)));
    expect(readers.sort()).toEqual(['core/admin.ts', 'core/leave.ts', 'core/read.ts']);
    for (const path of readers) {
      const text = code(path);
      for (const at of text.matchAll(/durations:\s*leaveType\.durations/g)) {
        const around = text.slice(Math.max(0, at.index - 2500), at.index + 2500);
        expect(around, `${path} at ${at.index}`).toContain('minDaysPerApplication: leaveType.minDaysPerApplication');
      }
    }
  });
});

describe('54667f1a · the Emergency Leave box over the stored rules', () => {
  const EL = '0aaaaaaa-0000-4000-8000-000054667f1a';
  const OTHER = '0bbbbbbb-0000-4000-8000-000054667f1a';
  const convert = (over: Partial<LeaveOverrideRule> = {}): LeaveOverrideRule => ({ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', enabled: true, ...over });
  const split: LeaveOverrideRule = { trigger: 'insufficient_balance', action: 'split_unpaid', enabled: true };

  it('is ticked for an enabled conversion that leads to Emergency Leave, chosen or not, and for nothing else', () => {
    expect(offersEmergencyLeave([convert()], EL)).toBe(true);
    expect(offersEmergencyLeave([split, convert({ targetLeaveTypeId: EL })], EL)).toBe(true);
    for (const rules of [[], [split], [convert({ enabled: false })], [convert({ targetLeaveTypeId: OTHER })], [{ trigger: 'advance_notice_not_met', action: 'block', enabled: true } as LeaveOverrideRule]]) {
      expect(offersEmergencyLeave(rules, EL), JSON.stringify(rules)).toBe(false);
    }
  });

  it('ticking writes the one rule with Emergency Leave as its target; unticking takes it away; the other rules stay', () => {
    const chosen = convert({ targetLeaveTypeId: EL });
    expect(withEmergencyLeaveOffer([], EL, true)).toEqual([chosen]);
    expect(withEmergencyLeaveOffer([split], EL, true)).toEqual([chosen, split]);
    expect(withEmergencyLeaveOffer([split, convert()], EL, false)).toEqual([split]);
    // Something else was stored for the notice: ticking replaces it, whatever it was.
    expect(withEmergencyLeaveOffer([convert({ targetLeaveTypeId: OTHER }), split], EL, true)).toEqual([chosen, split]);
  });

  it('a box that did not change gives back the rules it was drawn from, to the last key', () => {
    for (const [rules, offer] of [[[convert()], true], [[convert({ enabled: false }), split], false], [[convert({ targetLeaveTypeId: OTHER })], false], [[], false]] as [LeaveOverrideRule[], boolean][]) {
      expect(withEmergencyLeaveOffer(rules, EL, offer)).toBe(rules);
    }
  });

  it('finds the active Emergency Leave type as the engine does: a recorded role first, then the code, then the lowest id', () => {
    const byCode = { id: '1', role: null, code: 'EMERGENCY', archivedAt: null };
    const byRole = { id: '9', role: 'emergency', code: 'EL', archivedAt: null };
    expect(activeEmergencyTypeOf([byCode, byRole])?.id).toBe('9');
    expect(activeEmergencyTypeOf([{ ...byRole, archivedAt: new Date(0) }, byCode])?.id).toBe('1');
    expect(activeEmergencyTypeOf([{ ...byRole, id: '8' }, byRole, { ...byRole, id: '7' }])?.id).toBe('7');
    expect(activeEmergencyTypeOf([{ ...byRole, archivedAt: '2026-01-01' }, { id: '2', role: 'annual', code: 'ANNUAL', archivedAt: null }])).toBeNull();
  });
});
