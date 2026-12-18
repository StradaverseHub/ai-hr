/**
 * bcf3c0ce — Remove Employee Visibility, Employee Tab Placement and Employee Leave Summary Configuration.
 *
 * Owner-approved plan, pinned DB-free here (the database halves live in test/leave-type-employee-visibility.test.ts,
 * test/leave-ess-view-config.test.ts, test/leave-grouping-visibility.test.ts and test/leave-dashboard.test.ts):
 *   1. Eligibility alone decides who sees and applies for a leave type: the apply-menu gate is isLeaveEligible only.
 *   2. Placement is the built-in default (role, then code); no type is hidden by default or by HR.
 *   3. Employees see all nine Leave Summary lines, whatever was stored.
 *   4. HR's own explanations are replaced by ONE standard explanation per line: the wording the employee panel
 *      already shows as its tooltip (leave.breakdown.summaryTip.*), so the master report and the panel agree.
 *   5. The stored columns are kept (reversible) but no screen, action or service writes them.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ESS_VIEW_COMPONENT_KEYS,
  REPLACEMENT_COLUMN_KEYS,
  resolveEssView,
  resolveEssViewForCode,
} from '../core/ess-view';
import { STANDARD_LEAVE_EXPLANATIONS, resolveLeaveFormulaForCode } from '../core/leave-formula';
import { PRIMARY_CODES, resolvePlacement } from '../lib/leave-groups';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(root + rel, 'utf8');
const codeOnly = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;

/** Leave Summary line → its summaryTip key in the catalogue (two lines carry a longer catalogue name). */
const TIP_KEY: Record<string, string> = { adjustment: 'adjustments', forfeited: 'broughtForwardForfeited' };

describe('bcf3c0ce · one standard explanation per Leave Summary line', () => {
  const en = JSON.parse(read('messages/en.json')) as { leave: { breakdown: { summaryTip: Record<string, string> } } };

  it('covers exactly the nine lines, each with non-empty wording', () => {
    expect(Object.keys(STANDARD_LEAVE_EXPLANATIONS).sort()).toEqual([...ESS_VIEW_COMPONENT_KEYS].sort());
    for (const key of ESS_VIEW_COMPONENT_KEYS) expect(STANDARD_LEAVE_EXPLANATIONS[key].trim().length, key).toBeGreaterThan(0);
  });

  it('is word-for-word the tooltip the employee panel shows (messages/en.json leave.breakdown.summaryTip)', () => {
    for (const key of ESS_VIEW_COMPONENT_KEYS) {
      expect(STANDARD_LEAVE_EXPLANATIONS[key], key).toBe(en.leave.breakdown.summaryTip[TIP_KEY[key] ?? key]);
    }
  });

  it.each(LOCALES)('%s carries a standard tooltip for every line', (loc) => {
    const tips = (JSON.parse(read(`messages/${loc}.json`)) as typeof en).leave.breakdown.summaryTip;
    for (const key of ESS_VIEW_COMPONENT_KEYS) expect(typeof tips[TIP_KEY[key] ?? key], `${loc}:${key}`).toBe('string');
  });

  it('the read returns no HR wording, so every surface falls back to the standard tooltip', () => {
    const resolved = resolveLeaveFormulaForCode({ role: 'annual', code: 'ANNUAL' }, null);
    for (const key of ESS_VIEW_COMPONENT_KEYS) expect(resolved[key], key).toBeNull();
    const read_ = codeOnly(read('core/read.ts'));
    expect(read_).toContain('formulaExplanations: resolveLeaveFormulaForCode(type, null)');
    expect(read_).not.toContain('leaveType.formulaExplanations');
  });

  it('the employee master report uses the standard wording, not stored HR text', () => {
    const src = codeOnly(read('core/employee-master-projection.ts'));
    expect(src).toContain('STANDARD_LEAVE_EXPLANATIONS[key');
    expect(src).not.toMatch(/formulaExplanations\)\.?\[?[^\]]*\.description/);
  });
});

describe('bcf3c0ce · every line visible, whatever was stored', () => {
  it('resolveEssView ignores a stored map that hid lines', () => {
    const v = resolveEssView({ available: false, taken: false, pendingApproval: false, broughtForward: false });
    for (const key of ESS_VIEW_COMPONENT_KEYS) expect(v[key], key).toBe(true);
  });

  it('Replacement Leave shows all six of its columns, whatever was stored', () => {
    const v = resolveEssViewForCode({ role: 'replacement', code: 'RL' }, { remaining: false, approvalDate: false });
    for (const key of REPLACEMENT_COLUMN_KEYS) expect(v[key], key).toBe(true);
  });
});

describe('bcf3c0ce · placement is the built-in default; nothing is hidden', () => {
  it('takes only the code and the role — HR overrides and the hidden flag are not inputs', () => {
    expect(resolvePlacement.length).toBe(2);
  });

  it('former default-hidden codes now sit with the other secondary types', () => {
    for (const code of ['UNRECORDED', 'UNPAID_MEDICAL', 'PROLONGED_ILLNESS_A', 'SUSPENSION_X']) {
      expect(resolvePlacement(code), code).toBe('secondary');
    }
  });

  it('seeded primary codes and primary roles stay primary', () => {
    for (const code of PRIMARY_CODES) expect(resolvePlacement(code)).toBe('primary');
    expect(resolvePlacement('RL', 'replacement')).toBe('primary');
    expect(resolvePlacement('EL', 'emergency')).toBe('primary');
  });
});

describe('bcf3c0ce · eligibility alone gates the employee', () => {
  it('the apply-menu predicate is isLeaveEligible only, with no stored switch', () => {
    const src = codeOnly(read('core/read.ts'));
    const at = src.indexOf('function mayAppearInApplyMenu');
    expect(at).toBeGreaterThan(-1);
    const body = src.slice(at, src.indexOf('\n}', at));
    expect(body).toContain('isLeaveEligible(');
    expect(body).not.toMatch(/employeeCanApply|visibleToEmployee|essPlacement/);
  });

  it('requestLeave no longer refuses on the stored can-apply switch', () => {
    const src = codeOnly(read('core/leave.ts'));
    expect(src).not.toContain('throw new LeaveApplyNotAllowedError(');
    expect(src).not.toMatch(/employeeCanApply/);
  });

  it('updateLeaveType writes none of the five retired columns', () => {
    const src = codeOnly(read('core/admin.ts'));
    const at = src.indexOf('export async function updateLeaveType');
    expect(at).toBeGreaterThan(-1);
    const end = src.indexOf('\nexport ', at + 10);
    const body = src.slice(at, end > -1 ? end : undefined);
    for (const col of ['essViewConfig', 'formulaExplanations', 'visibleToEmployee', 'employeeCanApply', 'essPlacement']) {
      expect(body.includes(col), col).toBe(false);
    }
  });
});
