/**
 * Provider/model registry (ADR-0023). The display labels, the model suggestions and the operator account.
 * Model lists are SUGGESTIONS, not an allowlist — provider model ids drift, so any non-empty model string
 * is accepted and the provider rejects unknown ids at call time.
 *
 * AI-native S8 (ADR-0023 addendum, 14 December 2026): one AI provider account, held by AI HR, serves every
 * company. It is read from server configuration only (`envFallbackConfig`). A company's stored key is never
 * read for a model call.
 */
import type { AiProvider, ResolvedAiConfig } from './types';
import { readOpenRouterOptions } from './providers/openrouter-configuration';

export const PROVIDERS: AiProvider[] = ['anthropic', 'openai', 'google', 'openrouter', 'ai_gateway'];

export const PROVIDER_META: Record<
  AiProvider,
  { label: string; models: string[]; defaultModel: string; envKeyVars: string[]; envModelVar?: string }
> = {
  // S8: the operator's OpenRouter account. Its model and approved routing have no default (see operatorOpenRouter).
  openrouter: { label: 'OpenRouter', models: [], defaultModel: '', envKeyVars: ['OPENROUTER_API_KEY'], envModelVar: 'AI_OPENROUTER_MODEL' },
  // 0661 — any gateway that accepts OpenAI-style requests at a public https address. Model is free text.
  ai_gateway: { label: 'AI gateway', models: [], defaultModel: '', envKeyVars: [] },
  anthropic: {
    label: 'Anthropic (Claude)',
    models: ['claude-opus-4-8', 'claude-sonnet-4-6', 'claude-haiku-4-5'],
    defaultModel: 'claude-opus-4-8',
    envKeyVars: ['ANTHROPIC_API_KEY'],
    envModelVar: 'AI_DRAFT_MODEL',
  },
  openai: {
    label: 'OpenAI',
    models: ['gpt-5.5', 'gpt-4o', 'gpt-4o-mini'],
    defaultModel: 'gpt-5.5',
    envKeyVars: ['OPENAI_API_KEY'],
    envModelVar: 'AI_OPENAI_MODEL',
  },
  google: {
    label: 'Google (Gemini)',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'],
    defaultModel: 'gemini-2.5-flash',
    envKeyVars: ['GOOGLE_API_KEY', 'GEMINI_API_KEY'],
    envModelVar: 'AI_GOOGLE_MODEL',
  },
};

/** The operator account's provider precedence. OpenRouter comes first: no installation read its key before S8,
 * and it is the provider whose requests enforce zero data retention and report their own cost. */
export const OPERATOR_PROVIDER_ORDER: readonly AiProvider[] = Object.freeze(['openrouter', 'anthropic', 'openai', 'google']);

/** The operator's OpenRouter routing settings: the approved provider list, fallbacks and sort are operator-level,
 * never a company's. */
export const OPERATOR_OPENROUTER_ROUTING_VARS = Object.freeze({
  allowedProviders: 'AI_OPENROUTER_ALLOWED_PROVIDERS',
  allowFallbacks: 'AI_OPENROUTER_ALLOW_FALLBACKS',
  sort: 'AI_OPENROUTER_SORT',
});

/** The operator's own statement that its DIRECT provider account (Anthropic, OpenAI or Google) has zero data
 * retention and no training terms. It names the provider it covers; the chat refuses a direct provider without it. */
export const OPERATOR_DIRECT_TERMS_VAR = 'AI_OPERATOR_ZDR_ATTESTED_PROVIDER';

export function isProvider(v: unknown): v is AiProvider {
  return typeof v === 'string' && (PROVIDERS as string[]).includes(v);
}

export function defaultModelFor(provider: AiProvider): string {
  return PROVIDER_META[provider].defaultModel;
}

const env = (name: string) => process.env[name]?.trim() ?? '';

/** An OpenRouter key with no explicit model or no valid approved provider list is an incomplete operator account:
 * AI is unavailable (null). It never falls through to another provider's key. The snapshot owner re-checks the
 * complete transport configuration before any call. */
function operatorOpenRouter(apiKey: string): ResolvedAiConfig | null {
  const model = env('AI_OPENROUTER_MODEL');
  const fallbacks = env(OPERATOR_OPENROUTER_ROUTING_VARS.allowFallbacks).toLowerCase();
  const sort = env(OPERATOR_OPENROUTER_ROUTING_VARS.sort).toLowerCase() || 'latency';
  if (!model || !['', 'true', 'false'].includes(fallbacks)) return null;
  try {
    const providerOptions = readOpenRouterOptions({ version: 1, routing: {
      allowedProviders: env(OPERATOR_OPENROUTER_ROUTING_VARS.allowedProviders).split(/[\s,]+/).filter(Boolean),
      allowFallbacks: fallbacks === 'true',
      sort,
    } });
    return { provider: 'openrouter', model, apiKey, providerOptions };
  } catch { return null; }
}

/** Every OpenRouter operator setting. Any one of them, set, chooses OpenRouter as the operator account. */
export const OPERATOR_OPENROUTER_SETTINGS: readonly string[] = Object.freeze([
  ...PROVIDER_META.openrouter.envKeyVars, PROVIDER_META.openrouter.envModelVar!, ...Object.values(OPERATOR_OPENROUTER_ROUTING_VARS),
]);

/**
 * The operator account (S8). This is the ONLY account any model call uses, for every company.
 *
 * Any non-empty OpenRouter setting (OPERATOR_OPENROUTER_SETTINGS) chooses OpenRouter: the account is then complete
 * OpenRouter or nothing. A missing or invalid key, model or approved provider list makes AI unavailable; it never
 * falls through to a direct provider's key, which would drop OpenRouter's zero-retention request flags. With no
 * OpenRouter setting at all, the first direct provider in OPERATOR_PROVIDER_ORDER whose key is set is used, with its
 * model (the env model override, else the default). Null means AI is unavailable, and no stored company key is used.
 */
export function envFallbackConfig(): ResolvedAiConfig | null {
  if (OPERATOR_OPENROUTER_SETTINGS.some((name) => env(name))) {
    const apiKey = env('OPENROUTER_API_KEY');
    return apiKey ? operatorOpenRouter(apiKey) : null;
  }
  for (const provider of OPERATOR_PROVIDER_ORDER) {
    if (provider === 'openrouter') continue;
    const meta = PROVIDER_META[provider];
    const keyVar = meta.envKeyVars.find((v) => env(v));
    if (!keyVar) continue;
    const model = (meta.envModelVar && env(meta.envModelVar)) || meta.defaultModel;
    return { provider, model, apiKey: env(keyVar) };
  }
  return null;
}

/** True when the operator account is configured on the server. */
export function hasEnvFallback(): boolean {
  return envFallbackConfig() != null;
}

/** The direct provider the operator attested (zero data retention, no training) on the server, or null. */
export function operatorAttestedDirectProvider(): 'anthropic' | 'openai' | 'google' | null {
  const value = env(OPERATOR_DIRECT_TERMS_VAR).toLowerCase();
  return value === 'anthropic' || value === 'openai' || value === 'google' ? value : null;
}

/** The AI Centre chat's terms rule: zero data retention and no training, decided from configuration alone. An
 * OpenRouter route sends both on every request; a direct provider account is compliant only when the operator attested
 * that provider's terms on the server; an OpenAI-style gateway's upstream is unknown, so it is not. The chat turn
 * (core/teras-wiring/turn.ts compliantProvider) and the screens that say whether chat can run use this one rule. */
export function chatTermsCompliant(provider: AiProvider, attested: 'anthropic' | 'openai' | 'google' | null): boolean {
  if (provider === 'openrouter') return true;
  return (provider === 'anthropic' || provider === 'openai' || provider === 'google') && attested === provider;
}
