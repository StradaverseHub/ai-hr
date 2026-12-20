/**
 * Simplify employee leave visibility and application setting (feedback 464b58e6) — RETIRED by bcf3c0ce.
 *
 * 464b58e6 reduced "Employee Visibility" to one tick box ("Employees can apply") and left hiding to Employee Tab
 * Placement. bcf3c0ce (owner-approved plan) removed both controls: eligibility alone decides who sees and applies
 * for a leave type. What this file now pins:
 *
 *   1. THE FORM↔ACTION CONTRACT, still spanning both files: no form on the leave type screen (or the set-up
 *      wizard) posts `employeeCanApply`, `visibleToEmployee` or `placementValue`, and app/admin/actions.ts reads
 *      none of them — so a stale form can never write those columns again.
 *   2. lib/leave-statutory, kept for the Code lock and as the client mirror of core/leave.ts: its literals and
 *      its verdict still match the service, so the mirror cannot drift while it exists.
 *
 * What the columns now MEAN (nothing) is exercised on real fixtures in test/leave-type-employee-visibility.test.ts.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  STATUTORY_APPLY_CODES,
  STATUTORY_APPLY_ROLES,
  isStatutoryApplyType,
} from '../core/leave';
import {
  STATUTORY_APPLY_ROLE_NAMES,
  STATUTORY_APPLY_SEEDED_CODES,
  isStatutoryApplyLeaveType,
} from '../lib/leave-statutory';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(root + rel, 'utf8');
const screenFiles = [
  'app/admin/leave-config/types/page.tsx',
  'app/admin/leave-config/types/leave-type-tabs.tsx',
  'app/admin/leave-config/types/leave-type-sub-forms.tsx',
  'app/admin/leave-config/types/setup/basic-step.tsx',
  'app/admin/leave-config/types/setup/leave-type-setup.tsx',
];
const screen = screenFiles.map((f) => read(f)).join('\n');
const actions = read('app/admin/actions.ts');
/** Strip block + line comments: the comments beside these changes deliberately name what is gone. */
const codeOnly = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// ── 1. the forms and the action they post to ──────────────────────────────────────────────────────────
describe('bcf3c0ce · no form posts the retired visibility settings, and the action reads none of them', () => {
  it.each(['employeeCanApply', 'visibleToEmployee', 'placementValue', 'employeeCanApplyLocked'])(
    'the leave type screen and the set-up wizard carry no %s',
    (field) => {
      expect(codeOnly(screen)).not.toContain(field);
    },
  );

  it.each(["fd.get('employeeCanApply')", "fd.get('visibleToEmployee')", "fd.get('placementValue')", "fd.get('visibility')", "fd.get('placement')"])(
    'app/admin/actions.ts no longer reads %s',
    (read_) => {
      expect(codeOnly(actions)).not.toContain(read_);
    },
  );

  it('the Code-field lock stays CODE-only', () => {
    const at = codeOnly(screen).indexOf('const codeLocked =');
    expect(at).toBeGreaterThan(-1);
    const line = codeOnly(screen).slice(at, at + 200);
    expect(line).toContain('STATUTORY_APPLY_SEEDED_CODES');
    expect(line).toContain("code === 'EMERGENCY'");
  });
});

// ── 2. the client-safe mirror ─────────────────────────────────────────────────────────────────────────
describe('lib/leave-statutory — role first, seeded codes as the fallback', () => {
  it('locks a classified type whatever the tenant calls it (the reported failure)', () => {
    // Production's maternity type is coded MTL. The old code-literal list said "not statutory", the service
    // said "statutory", and HR met the disagreement only after pressing Save.
    expect(isStatutoryApplyLeaveType({ role: 'maternity', code: 'MTL' })).toBe(true);
    expect(isStatutoryApplyLeaveType({ role: 'paternity', code: 'PTL' })).toBe(true);
  });

  it('does not lock an ordinary custom type', () => {
    expect(isStatutoryApplyLeaveType({ role: null, code: 'HAJI' })).toBe(false);
    expect(isStatutoryApplyLeaveType({ role: '', code: 'HAJI' })).toBe(false);
  });

  it('falls back to the seeded code only when the row is unclassified', () => {
    expect(isStatutoryApplyLeaveType({ role: null, code: 'ANNUAL' })).toBe(true);
    // Role WINS: a row classified as replacement is not statutory-to-apply even if it is coded ANNUAL.
    expect(isStatutoryApplyLeaveType({ role: 'replacement', code: 'ANNUAL' })).toBe(false);
  });

  it('an absent type is not statutory (nothing to lock)', () => {
    expect(isStatutoryApplyLeaveType(null)).toBe(false);
    expect(isStatutoryApplyLeaveType(undefined)).toBe(false);
    expect(isStatutoryApplyLeaveType({})).toBe(false);
  });

  it('MIRROR PIN: the literals match core/leave.ts exactly (both directions)', () => {
    expect([...STATUTORY_APPLY_ROLE_NAMES].sort()).toEqual([...STATUTORY_APPLY_ROLES].sort());
    expect([...STATUTORY_APPLY_SEEDED_CODES].sort()).toEqual([...STATUTORY_APPLY_CODES].sort());
  });

  it('VERDICT PIN: the client helper answers exactly as the service does', () => {
    // Stronger than pinning the inputs: the two implementations must agree on the ANSWER, or the screen
    // locks a switch the service would allow (or offers one it will refuse).
    const roles = [...STATUTORY_APPLY_ROLES, 'emergency', 'replacement', null, ''];
    const codes = [...STATUTORY_APPLY_CODES, 'EMERGENCY', 'MTL', 'PTL', 'EL', 'HAJI', null, ''];
    for (const role of roles) {
      for (const code of codes) {
        expect(isStatutoryApplyLeaveType({ role, code }), `role=${role} code=${code}`).toBe(
          isStatutoryApplyType({ role, code }),
        );
      }
    }
  });
});

