import { describe, expect, it } from 'vitest';
import { DEFAULT_REMEMBERED_MFA_POLICY, effectiveRememberDays, readStoredRememberedMfaPolicy, validateRememberedMfaPolicy, validateRememberedMfaState } from '../lib/remembered-mfa-policy';
import { rememberedMfaCopy } from '../lib/remembered-mfa-copy';
describe('remembered MFA policy and vocabulary', () => {
  it('defaults to on with 30 days and refuses unbounded, ambiguous or pre-switch shapes on write', () => {
    expect(DEFAULT_REMEMBERED_MFA_POLICY).toEqual({ enabled: true, rememberDays: 30 });
    for (const enabled of [true, false]) for (const rememberDays of [1, 7, 30, 90]) expect(validateRememberedMfaPolicy({ enabled, rememberDays })).toEqual({ enabled, rememberDays });
    for (const value of [{ rememberDays: 30 }, { enabled: true, rememberDays: 0 }, { enabled: false, rememberDays: 0 }, { enabled: true, rememberDays: 91 },
      { enabled: true, rememberDays: 1.5 }, { enabled: 'true', rememberDays: 30 }, { enabled: true, rememberDays: '30' }, { enabled: true, rememberDays: 30, bypass: true },
      { enabled: false, rememberDays: 30, mfa: false }]) expect(() => validateRememberedMfaPolicy(value)).toThrow('invalid');
  });
  it('reads policies saved before the switch: 0 is off with the default days kept, n is on with n days', () => {
    expect(readStoredRememberedMfaPolicy({ rememberDays: 0 })).toEqual({ enabled: false, rememberDays: 30 });
    expect(readStoredRememberedMfaPolicy({ rememberDays: 90 })).toEqual({ enabled: true, rememberDays: 90 });
    expect(readStoredRememberedMfaPolicy({ enabled: false, rememberDays: 12 })).toEqual({ enabled: false, rememberDays: 12 });
    for (const value of [{ rememberDays: -1 }, { rememberDays: 91 }, { rememberDays: 30, extra: 1 }, null]) expect(() => readStoredRememberedMfaPolicy(value)).toThrow('invalid');
    expect(validateRememberedMfaState({ policy: { rememberDays: 0 }, revision: 3 })).toEqual({ policy: { enabled: false, rememberDays: 30 }, revision: 3 });
  });
  it('off means a code at every sign-in; on keeps the saved days', () => {
    expect(effectiveRememberDays({ enabled: false, rememberDays: 90 })).toBe(0);
    expect(effectiveRememberDays({ enabled: true, rememberDays: 14 })).toBe(14);
  });
  it('provides complete nonempty copy in all six locales, with the expiry placeholder intact', () => {
    const en = rememberedMfaCopy('en');
    for (const locale of ['en', 'ms', 'zh', 'ta', 'th', 'vi']) {
      const copy = rememberedMfaCopy(locale); expect(Object.keys(copy).sort()).toEqual(Object.keys(en).sort());
      expect(Object.values(copy).every(value => value.trim())).toBe(true);
      expect(copy.rememberWeb).toContain('{days}'); expect(copy.rememberNative).toContain('{days}');
    }
  });
});
