import { z } from 'zod';

export const MAX_REMEMBERED_MFA_DAYS = 90;
export const DEFAULT_REMEMBERED_MFA_DAYS = 30;
export const DEFAULT_REMEMBERED_MFA_POLICY: RememberedMfaPolicy = { enabled: true, rememberDays: DEFAULT_REMEMBERED_MFA_DAYS };
/**
 * Remembering devices can be switched off (board fb2641b9). The authenticator itself is never optional:
 * off means "ask for the code at every sign-in". The days are kept while off so switching back on restores them.
 */
const policySchema = z.object({ enabled: z.boolean(), rememberDays: z.number().int().min(1).max(MAX_REMEMBERED_MFA_DAYS) }).strict();
/** Records written before the switch existed: { rememberDays: 0..90 }, where 0 meant "every sign-in". Read only. */
const legacySchema = z.object({ rememberDays: z.number().int().min(0).max(MAX_REMEMBERED_MFA_DAYS) }).strict();
export type RememberedMfaPolicy = z.infer<typeof policySchema>;
export type RememberedMfaPolicyState = { policy: RememberedMfaPolicy; revision: number };
export const rememberedMfaPolicyKey = (tenantId: string) => `remembered-mfa-policy:${tenantId}`;
/** Validates a policy to be written. Only the current shape is accepted. */
export function validateRememberedMfaPolicy(value: unknown): RememberedMfaPolicy {
  const parsed = policySchema.safeParse(value);
  if (!parsed.success) throw new Error('invalid');
  return parsed.data;
}
/** Reads a stored policy, mapping the pre-switch shape onto the current one. */
export function readStoredRememberedMfaPolicy(value: unknown): RememberedMfaPolicy {
  const current = policySchema.safeParse(value);
  if (current.success) return current.data;
  const legacy = legacySchema.safeParse(value);
  if (!legacy.success) throw new Error('invalid');
  return legacy.data.rememberDays === 0
    ? { enabled: false, rememberDays: DEFAULT_REMEMBERED_MFA_DAYS }
    : { enabled: true, rememberDays: legacy.data.rememberDays };
}
export function validateRememberedMfaState(value: { policy: unknown; revision: number }): RememberedMfaPolicyState {
  if (!Number.isSafeInteger(value.revision) || value.revision < 0) throw new Error('invalid');
  return { policy: readStoredRememberedMfaPolicy(value.policy), revision: value.revision };
}
/** Days a device may be remembered for; 0 means the authenticator code is asked at every sign-in. */
export function effectiveRememberDays(policy: RememberedMfaPolicy) {
  return policy.enabled ? policy.rememberDays : 0;
}
