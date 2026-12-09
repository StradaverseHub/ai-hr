import { z } from 'zod';
import { todayInKualaLumpur } from './hr-date';

export const passwordRequirementsSchema = z.object({
  minLength: z.number().int().min(1).max(128), maxLength: z.number().int().min(1).max(128),
  uppercase: z.boolean(), lowercase: z.boolean(), numbers: z.boolean(), special: z.boolean(),
  historyEnabled: z.boolean(), historyCount: z.number().int().min(1).max(100),
  lockoutEnabled: z.boolean(), failedAttempts: z.number().int().min(1).max(100),
  autoUnlock: z.boolean(), unlockMinutes: z.number().int().min(1).max(10080),
  forceFirstChange: z.boolean(), firstResetVerification: z.boolean(),
}).strict().refine(value => value.minLength <= value.maxLength && (!value.autoUnlock || value.lockoutEnabled));
export type PasswordRequirements = z.infer<typeof passwordRequirementsSchema>;
export const NEW_PASSWORD_REQUIREMENTS: PasswordRequirements = {
  minLength: 8, maxLength: 32, uppercase: false, lowercase: false, numbers: false, special: false,
  historyEnabled: false, historyCount: 5, lockoutEnabled: false, failedAttempts: 5,
  autoUnlock: false, unlockMinutes: 15, forceFirstChange: true, firstResetVerification: false,
};
/** No requirements means the installed legacy contract remains authoritative until explicit save. */
export const LEGACY_PASSWORD_REQUIREMENTS: PasswordRequirements = {...NEW_PASSWORD_REQUIREMENTS, minLength:14, maxLength:128, historyEnabled:true, historyCount:100};
/** Board 9a318f96: each rule a new password must meet, one owner for the server check below and the sign-in page's
 * live checklist. `characters` covers what the page cannot list (128 UTF-16 units, 512 bytes, no NUL). */
export type PasswordRule='minLength'|'maxLength'|'uppercase'|'lowercase'|'numbers'|'special'|'notIdentifier'|'characters';
export function passwordRuleResults(password:string, requirements:PasswordRequirements, username='',email=''):{rule:PasswordRule;met:boolean}[] {
 const length=Array.from(password).length,lower=password.toLowerCase();
 const rules:{rule:PasswordRule;met:boolean}[]=[
  {rule:'minLength',met:length>=requirements.minLength},{rule:'maxLength',met:length<=requirements.maxLength},
 ];
 if(requirements.uppercase)rules.push({rule:'uppercase',met:/[A-Z]/.test(password)});
 if(requirements.lowercase)rules.push({rule:'lowercase',met:/[a-z]/.test(password)});
 if(requirements.numbers)rules.push({rule:'numbers',met:/[0-9]/.test(password)});
 if(requirements.special)rules.push({rule:'special',met:/[^A-Za-z0-9\s]/.test(password)});
 rules.push({rule:'notIdentifier',met:!(username&&lower.includes(username.toLowerCase()))&&!(email&&lower.includes(email.toLowerCase()))});
 rules.push({rule:'characters',met:password.length<=128&&new TextEncoder().encode(password).length<=512&&!password.includes('\u0000')});
 return rules;
}
export function passwordMeetsRequirements(password:string, requirements:PasswordRequirements, username='',email='') {
 return passwordRuleResults(password,requirements,username,email).every(r=>r.met);
}
/** What the sign-in page shows a person choosing a new password (board 9a318f96). Sent only once the person is
 * identified (a matched password, a valid recovery link or invitation), for their own organisation. `history` is the
 * number of earlier passwords that cannot be reused, 'all' under the legacy contract, or null when history is off. */
export type PasswordRulesView={requirements:PasswordRequirements;history:number|'all'|null;expiry:{interval:number;unit:'days'|'months'}|null;username:string;email:string};
export function passwordRulesView(policy:PasswordPolicy,username:string,email:string):PasswordRulesView {
 const requirements=policy.requirements??LEGACY_PASSWORD_REQUIREMENTS;
 return {requirements,history:policy.requirements?(policy.requirements.historyEnabled?policy.requirements.historyCount:null):'all',
  expiry:policy.enabled?{interval:policy.interval,unit:policy.unit}:null,username,email};
}
const policySchema = z.object({
  enabled: z.boolean(),
  interval: z.number().int().min(1).max(3650),
  unit: z.enum(['days', 'months']),
  requirements: passwordRequirementsSchema.optional(),
}).strict().refine(value => value.unit !== 'months' || value.interval <= 120);
export type PasswordPolicy = z.infer<typeof policySchema>;
export const DEFAULT_PASSWORD_POLICY: PasswordPolicy = { enabled: false, interval: 90, unit: 'days' };
export function validatePasswordPolicy(value: unknown): PasswordPolicy {
  const parsed = policySchema.safeParse(value);
  if (!parsed.success) throw new Error('invalid');
  return parsed.data;
}
export const passwordPolicyKey = (tenantId: string) => `password-policy:${tenantId}`;
export type PasswordPolicyState = { policy: PasswordPolicy; revision: number };
export function passwordExpired(changedAt: number | undefined, policy: PasswordPolicy, now = Date.now()) {
  if (!policy.enabled) return false;
  // Legacy credentials have no trustworthy change date: require a change when enabled.
  if (!Number.isSafeInteger(changedAt) || changedAt! <= 0 || changedAt! > now) return true;
  let due: number;
  if (policy.unit === 'days') due = changedAt! + policy.interval * 86_400_000;
  else {
    // Preserve the MYT wall-clock time and clamp month ends (31 January -> 28/29 February).
    const [year, month, day] = todayInKualaLumpur(new Date(changedAt!)).split('-').map(Number);
    const target = new Date(Date.UTC(year, month - 1 + policy.interval, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    const start = Date.UTC(year, month - 1, day) - 8 * 3600_000;
    due = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(day, lastDay)) - 8 * 3600_000 + (changedAt! - start);
  }
  return now >= due;
}
