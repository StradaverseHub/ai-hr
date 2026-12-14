/** Server-only request authority. A sealed evaluation receipt may retain its fingerprint solely as
 * historical tested-configuration evidence; fresh issued snapshots remain mandatory for authority.
 * No plaintext persisted fingerprint/key or client capability. */
import { createHash, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { AiGatewayError, type ResolvedAiConfig } from '../lib/ai/types';
import { chatTermsCompliant, envFallbackConfig, operatorAttestedDirectProvider } from '../lib/ai/registry';
import { readOpenRouterOptions } from '../lib/ai/providers/openrouter-configuration';
import { OpenRouterTransportConfiguration } from '../lib/ai/providers/openrouter-transport';
import { assertAiPresentationPrincipalTx, assertAiPrincipalTx } from './ai-principal';
import { currentAiProviderAdminTx } from './ai-provider-authority';

const issued = new WeakSet<object>();
export const AI_PROVIDER_SNAPSHOT_MAX_AGE_MS = 300_000;
/** WP14: what a baseline holdout run evaluates — a pending direct-provider change, the saved OpenRouter
 * candidate, or the platform default (environment key and AI_DRAFT_MODEL) while the tenant uses it.
 * AI-native S8: only the platform default (the operator account) can still be evaluated. */
export type AiProviderBaselineTarget = Readonly<{ kind: 'pending'; provider: 'anthropic' | 'openai' | 'google' | 'ai_gateway' } | { kind: 'openrouter_candidate' } | { kind: 'environment' }>;
export type AiProviderSnapshot = Readonly<{
  configuration: ResolvedAiConfig;
  purpose: 'active' | 'provider_evaluation';
  candidate?: Readonly<{ id: string; version: string }>;
  baseline?: AiProviderBaselineTarget;
  fingerprint: string;
  principal: string;
  preparedAt: number;
}>;
const refuse = (): never => { throw new AiGatewayError('The current AI configuration could not be confirmed.'); };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
const principal = (ctx: SessionContext) => digest([ctx.tenantId, ctx.userId, ctx.personId ?? null, ctx.roles ?? null, ctx.grants ?? null]);
const parameters = (cfg: ResolvedAiConfig) => digest([
  cfg.provider, cfg.model, cfg.apiKey,
  cfg.provider === 'openrouter' ? readOpenRouterOptions(cfg.providerOptions) : cfg.providerOptions ?? null,
  cfg.gatewayBaseUrl ?? null,
]);

/** AI-native S8 (ADR-0023 addendum, 14 December 2026): every model call uses the one operator account read from
 * server configuration (lib/ai/registry.ts envFallbackConfig). Fresh actual login checks precede it. A company's
 * stored provider row, key or activation is never read here, so a stored key can neither serve a call nor change
 * the binding. No operator account, or an incomplete one, means no snapshot: AI is unavailable and no call is made.
 * An operator key, model or route change invalidates a prepared binding.
 */
export async function resolveAiProviderSnapshotTx(tx: Tx, ctx: SessionContext): Promise<AiProviderSnapshot | null> {
  await assertAiPrincipalTx(tx, ctx);
  const binding = readOperatorProviderBinding(ctx);
  if (!binding) return null;
  const snapshot = Object.freeze({ configuration: binding.configuration, purpose: 'active' as const, fingerprint: binding.fingerprint, principal: principal(ctx), preparedAt: Date.now() });
  issued.add(snapshot);
  return snapshot;
}

/** Checks the same operator account for display without issuing provider authority. */
export async function readAiProviderPresentationTx(tx: Tx, ctx: SessionContext): Promise<Pick<ResolvedAiConfig, 'provider' | 'model'> | null> {
  await assertAiPresentationPrincipalTx(tx, ctx);
  const binding = readOperatorProviderBinding(ctx);
  return binding ? { provider: binding.configuration.provider, model: binding.configuration.model } : null;
}

function readOperatorConfiguration(): ResolvedAiConfig | null {
  const operator = envFallbackConfig();
  if (!operator) return null;
  // An operator OpenRouter account must form a complete transport configuration; otherwise AI is unavailable.
  if (operator.provider === 'openrouter' && !OpenRouterTransportConfiguration.safeParse({ model: operator.model, apiKey: operator.apiKey, routing: operator.providerOptions?.routing }).success) return null;
  return Object.freeze({ ...operator });
}

/** S8: whether AI HR's operator account is configured and complete on this server. Reads no key into a result. */
export function hasOperatorAiAccount(): boolean {
  return readOperatorConfiguration() != null;
}

/** S8: whether the AI Centre chat can run on AI HR's operator account: the account is configured and meets the chat's
 * zero-retention and no-training rule (lib/ai/registry.ts chatTermsCompliant, the rule the chat turn applies). A direct
 * provider account needs the operator's server attestation. Screens use it so they never call the chat on when it cannot
 * run. Reads no key into a result. */
export function operatorChatAvailable(): boolean {
  const operator = readOperatorConfiguration();
  return operator != null && chatTermsCompliant(operator.provider, operatorAttestedDirectProvider());
}

function readOperatorProviderBinding(ctx: SessionContext): { configuration: ResolvedAiConfig; fingerprint: string } | null {
  const configuration = readOperatorConfiguration();
  if (!configuration) return null;
  return { configuration, fingerprint: digest(['environment-v1', ctx.tenantId, parameters(configuration)]) };
}

/** AI-native S8: a company's saved OpenRouter candidate key is never used for a model call, so a candidate
 * evaluation snapshot is refused. The stored candidate row is kept, unread, until the owner approves its purge.
 */
export async function resolveAiProviderCandidateSnapshotTx(_tx: Tx, _ctx: SessionContext, _provider: 'openrouter'): Promise<AiProviderSnapshot> {
  return refuse();
}

/** WP14: a provider_evaluation snapshot of a baseline target. Group-admin only. AI-native S8: only the operator
 * account (the platform default) can be evaluated; a company's pending key or saved candidate is never used for a
 * model call. The environment target still exists only while the tenant has no active stored row (SQL 0814 refuses
 * it otherwise), which the proposed purge of stored keys clears. */
export async function resolveAiProviderBaselineSnapshotTx(tx: Tx, ctx: SessionContext, target: AiProviderBaselineTarget): Promise<AiProviderSnapshot> {
  if (!target || typeof target !== 'object') return refuse();
  if (target.kind !== 'environment') return refuse();
  if (!(await currentAiProviderAdminTx(tx, ctx))) return refuse();
  let active: { active: boolean }[];
  try { active = await tx.execute(sql`select exists(select 1 from public.ai_provider_config where is_active) as active`) as unknown as typeof active; }
  catch { return refuse(); }
  if (active[0]?.active !== false) return refuse();
  const binding = readOperatorProviderBinding(ctx);
  if (!binding) return refuse();
  const configuration = binding.configuration, fingerprint = digest(['environment-baseline-v1', ctx.tenantId, parameters(configuration)]);
  const snapshot = Object.freeze({ configuration, purpose: 'provider_evaluation' as const,
    baseline: Object.freeze({ ...target }) as AiProviderBaselineTarget, fingerprint, principal: principal(ctx), preparedAt: Date.now() });
  issued.add(snapshot);
  return snapshot;
}

/** A candidate snapshot cannot be repurposed for HR generation; evaluation cannot use an ordinary
 * active/environment snapshot as a substitute for the explicitly reviewed stored candidate.
 */
export function assertAiProviderSnapshotFeature(snapshot: AiProviderSnapshot, feature: string): void {
  if (!issued.has(snapshot) || (snapshot.purpose === 'provider_evaluation') !== (feature === 'provider_evaluation')) return refuse();
}

/** A structural lookalike, serialized copy, changed principal or expired request is not a snapshot. */
export function assertAiProviderSnapshot(snapshot: AiProviderSnapshot, ctx: SessionContext): void {
  if (!snapshot || !issued.has(snapshot)) return refuse();
  const age = Date.now() - snapshot.preparedAt;
  if (!Number.isFinite(age) || age < 0 || age > AI_PROVIDER_SNAPSHOT_MAX_AGE_MS || !same(snapshot.principal, principal(ctx))) return refuse();
}

/** Runs inside the actual admission transaction under fresh Access ownership. The gateway also
 * passes its actual outgoing config so copying a governance object onto a retargeted key/model/route
 * does not validate only the original closure. This is not source-field/disclosure authorization.
 */
export async function assertCurrentAiProviderSnapshotTx(tx: Tx, ctx: SessionContext, prepared: AiProviderSnapshot, outgoing: ResolvedAiConfig): Promise<void> {
  assertAiProviderSnapshot(prepared, ctx);
  if (!Object.isFrozen(outgoing)) return refuse();
  try { if (!same(parameters(prepared.configuration), parameters(outgoing))) return refuse(); }
  catch { return refuse(); }
  const current = prepared.purpose === 'provider_evaluation'
    ? prepared.baseline ? await resolveAiProviderBaselineSnapshotTx(tx, ctx, prepared.baseline) : await resolveAiProviderCandidateSnapshotTx(tx, ctx, 'openrouter')
    : await resolveAiProviderSnapshotTx(tx, ctx);
  // Access ownership may have waited. Recheck request lifetime after that wait, too.
  assertAiProviderSnapshot(prepared, ctx);
  if (!current || !same(prepared.fingerprint, current.fingerprint)) return refuse();
}
