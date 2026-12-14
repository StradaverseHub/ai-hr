/** AI-native S8: AI HR's one operator AI account comes from server configuration only (lib/ai/registry.ts
 * envFallbackConfig). Tests set it here, with obviously fictional values, instead of storing a company key.
 * Every call first clears all operator settings, so a value left over from the machine or another test never
 * decides which account is used. Undo with `vi.unstubAllEnvs()` (afterEach) or `clearOperatorAiAccount()`. */
import { vi } from 'vitest';

/** Every server setting that chooses or shapes the operator account. */
export const OPERATOR_AI_SETTINGS = Object.freeze([
  'OPENROUTER_API_KEY', 'AI_OPENROUTER_MODEL', 'AI_OPENROUTER_ALLOWED_PROVIDERS', 'AI_OPENROUTER_ALLOW_FALLBACKS', 'AI_OPENROUTER_SORT',
  'ANTHROPIC_API_KEY', 'AI_DRAFT_MODEL', 'OPENAI_API_KEY', 'AI_OPENAI_MODEL', 'GOOGLE_API_KEY', 'GEMINI_API_KEY', 'AI_GOOGLE_MODEL',
  'AI_OPERATOR_ZDR_ATTESTED_PROVIDER',
] as const);

export type OperatorAiAccount =
  | Readonly<{ provider: 'openrouter'; model: string; apiKey?: string; allowedProviders: readonly string[]; allowFallbacks?: boolean; sort?: 'latency' | 'price' }>
  | Readonly<{ provider: 'anthropic' | 'openai' | 'google'; model?: string; apiKey?: string; attestTerms?: boolean }>;

const DIRECT = Object.freeze({
  anthropic: { key: 'ANTHROPIC_API_KEY', model: 'AI_DRAFT_MODEL' },
  openai: { key: 'OPENAI_API_KEY', model: 'AI_OPENAI_MODEL' },
  google: { key: 'GOOGLE_API_KEY', model: 'AI_GOOGLE_MODEL' },
} as const);

/** Clears every operator setting: AI is then unavailable on this server. */
export function clearOperatorAiAccount(): void {
  for (const name of OPERATOR_AI_SETTINGS) vi.stubEnv(name, '');
}

/** Sets the operator account. The key defaults to an obviously fictional value naming the provider. */
export function stubOperatorAiAccount(account: OperatorAiAccount): void {
  clearOperatorAiAccount();
  if (account.provider === 'openrouter') {
    vi.stubEnv('OPENROUTER_API_KEY', account.apiKey ?? 'fictional-operator-openrouter-key');
    vi.stubEnv('AI_OPENROUTER_MODEL', account.model);
    vi.stubEnv('AI_OPENROUTER_ALLOWED_PROVIDERS', account.allowedProviders.join(','));
    if (account.allowFallbacks !== undefined) vi.stubEnv('AI_OPENROUTER_ALLOW_FALLBACKS', String(account.allowFallbacks));
    if (account.sort) vi.stubEnv('AI_OPENROUTER_SORT', account.sort);
    return;
  }
  const names = DIRECT[account.provider];
  vi.stubEnv(names.key, account.apiKey ?? `fictional-operator-${account.provider}-key`);
  if (account.model) vi.stubEnv(names.model, account.model);
  if (account.attestTerms) vi.stubEnv('AI_OPERATOR_ZDR_ATTESTED_PROVIDER', account.provider);
}
