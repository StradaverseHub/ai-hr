/** Synthetic transport fixture ONLY. Real canonical governance/storage still run in DB tests. */
import { vi } from 'vitest';
import type { SessionContext } from '../db/client';
import { openrouterAdapter } from '../lib/ai/providers/openrouter';
import { stubOperatorAiAccount } from './helpers/operator-ai-account';

let activeTransport: {draft: typeof openrouterAdapter.generate; conversation: typeof openrouterAdapter.converse} | undefined;
export function isSyntheticProviderTransportInstalled() {
  return activeTransport !== undefined && activeTransport.draft === openrouterAdapter.generate && activeTransport.conversation === openrouterAdapter.converse;
}
export function syntheticProviderTransport() {
  const usage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
  const draft = vi.spyOn(openrouterAdapter, 'generate').mockImplementation(async (_cfg, args) => {
    const marker = /eval_[a-f0-9-]+/.exec(args.prompt)?.[0];
    if (!marker) throw Error('Missing synthetic marker');
    args.onUsage?.(usage); return marker;
  });
  const conversation = vi.spyOn(openrouterAdapter, 'converse').mockImplementation(async (_cfg, args) => {
    const marker = /eval_[a-f0-9-]+/.exec(JSON.stringify(args.turns))?.[0];
    if (!marker) throw Error('Missing synthetic marker');
    if (args.turns.length === 1) return { text: '', stop: 'tool_use', toolCalls: [{ id: 'synthetic-call', name: 'integration_echo', input: { marker } }], usage, usageReported: true };
    return { text: marker, stop: 'end', toolCalls: [], usage, usageReported: true };
  });
  const transport = { draft, conversation, restore() {
    if (activeTransport === transport) activeTransport = undefined;
    draft.mockRestore(); conversation.mockRestore();
  } };
  activeTransport = transport;
  return transport;
}
export const syntheticConsent = { provider: 'openrouter', review: { version: 1, accountDefaultsReviewed: true, externalProcessingReviewed: true }, syntheticProbeConsent: true } as const;
/** AI-native S8: a company candidate can no longer be saved, so the consent names fixed fictional candidate ids.
 * It is still a well-formed consent: evaluation validates it first, then refuses on the server ('unavailable'). */
export const SYNTHETIC_CANDIDATE = Object.freeze({ id: '00000000-0000-4000-8000-0000000005a1', version: '00000000-0000-4000-8000-0000000005a2' });
export async function syntheticConsentFor(_ctx: SessionContext) {
  return { ...syntheticConsent, candidateId: SYNTHETIC_CANDIDATE.id, candidateVersion: SYNTHETIC_CANDIDATE.version };
}
/** AI-native S8: attempts the retired candidate evaluation with a valid consent and the synthetic transport
 * installed. The server refuses (AiProviderReadinessError 'unavailable') before any transport call or spend. */
export async function evaluateSyntheticCandidate(ctx: SessionContext) {
  const { evaluateProviderCandidate } = await import('../core/ai-provider-readiness');
  const mock = syntheticProviderTransport();
  try { return await evaluateProviderCandidate(ctx, await syntheticConsentFor(ctx)); }
  finally { mock.restore(); }
}
/** AI-native S8: a company no longer activates its own OpenRouter candidate. This now sets AI HR's operator
 * OpenRouter account (server configuration) with the stated model and approved routing, which is what every
 * call then uses. Undo with vi.unstubAllEnvs(). */
export function activateSyntheticCandidate(_ctx: SessionContext, account: Readonly<{ model?: string; allowedProviders?: readonly string[]; apiKey?: string }> = {}) {
  stubOperatorAiAccount({ provider: 'openrouter', model: account.model ?? 'fictional/model', allowedProviders: account.allowedProviders ?? ['approved-a'],
    ...(account.apiKey ? { apiKey: account.apiKey } : {}) });
}
