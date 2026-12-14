import {withAiCentreFunction,assertAiCentreRunningTx} from './ai-centre-control';
import {createUngovernedProbe} from '../lib/ai/governance';
/**
 * AI provider configuration service (ADR-0023, amended 14 December 2026 by AI-native S8).
 *
 * One AI provider account, held by AI HR (the operator), serves every company. It is read from server
 * configuration only (lib/ai/registry.ts envFallbackConfig, checked by core/ai-provider-snapshot.ts). Each company
 * keeps its own AI switches, autonomy, allowances, monthly spend limit and spend record; those owners are unchanged.
 *
 *  - A company's API key can no longer be saved or activated: `saveAiProviderConfig` and `setActiveProvider` refuse
 *    on the server before any key is read, encrypted or stored.
 *  - Keys saved before S8 stay in `ai_provider_config` (FORCE RLS, ciphertext not granted to the app role, 0059)
 *    until the owner approves their purge, but no model call reads them.
 *  - No operator account means AI is unavailable: no model call, never a fall back to a stored company key.
 *  - The settings view (`getAiConfigView`) shows only the operator's provider and model, never a key.
 */
import { governedAiConfig } from './ai-governance';
import { hasOperatorAiAccount, operatorChatAvailable, readAiProviderPresentationTx, resolveAiProviderSnapshotTx } from './ai-provider-snapshot';
import type { AiFeatureId } from '../lib/ai/features';
import { eq, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { aiProviderConfig } from '../db/schema';
import { isProvider, PROVIDER_META, validateConfig, type AiProvider, type ResolvedAiConfig, type ValidateResult } from '../lib/ai';
import { currentAiProviderAdminTx, currentAiProviderPresentationAdminTx } from './ai-provider-authority';
import { providerCandidatesPresentationTx, removeOpenRouterCandidateTx } from './ai-provider-readiness';

/** `reason` is a closed code for operator copy; the message is never shown (it is not a disclosure boundary).
 * `operator_account` (S8): the AI provider account is AI HR's, so a company key cannot be saved, activated or tested. */
export type AiConfigRefusal = 'not_admin' | 'secret_unavailable' | 'evaluate_first' | 'key_required' | 'receipt_required' | 'activation_unavailable' | 'invalid' | 'operator_account';
export class AiConfigError extends Error {
  constructor(message: string, readonly reason: AiConfigRefusal = 'invalid') {
    super(message);
    this.name = 'AiConfigError';
  }
}

/** S8: the plain refusal for any attempt to save, activate or test a company's own provider key. */
export const OPERATOR_ACCOUNT_REFUSAL = 'AI is provided by AI HR. A company API key can no longer be saved or used.';
/** S8: the plain message when AI HR's account is not configured on this server. No model call is made. */
export const AI_UNAVAILABLE_MESSAGE = 'AI is not available right now. AI HR has not set up the AI service for this installation.';

const isAdminCtx = (ctx: SessionContext) =>
  (ctx.roles ?? []).some((r) => r === 'hr_admin' || r === 'super_admin');

function assertAdmin(ctx: SessionContext) {
  if (!isAdminCtx(ctx)) throw new AiConfigError('Only an admin can manage AI configuration.', 'not_admin');
}

/** Tenant-wide configuration requires fresh group-wide authority, not a stale page role or one company's HR
 * grant. Existing RLS and withheld ciphertext grants still apply. */
async function assertConfigurationAdminTx(tx: Tx, ctx: SessionContext) {
  assertAdmin(ctx);
  if(!(await currentAiProviderAdminTx(tx,ctx)))throw new AiConfigError('Only a current group-wide administrator can manage AI configuration.', 'not_admin');
}

// ─────────────────────────────── reads ───────────────────────────────

export type AiConfigView = {
  /** The operator account serving every company (provider and model only, never a key), or null: AI unavailable.
   * `chatAvailable` is false when the AI Centre chat cannot run on it (a direct provider AI HR has not attested). */
  operator: { provider: AiProvider; label: string; model: string; chatAvailable: boolean } | null;
  /** A key this organisation saved before S8 is still stored, unused, until the owner-approved purge. */
  legacyKeyStored: boolean;
};

/** Admin-only. The settings-page model. It never selects a key or ciphertext. */
export function getAiConfigView(ctx: SessionContext): Promise<AiConfigView> {
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  return withTenant(ctx, tx => readAiConfigPresentationTx(tx, ctx), { readOnlySnapshot: true });
}

/** Shares a caller's current read-only snapshot when nested. */
export async function readAiConfigPresentationTx(tx: Tx, ctx: SessionContext): Promise<AiConfigView> {
  assertAdmin(ctx);
  if (!(await currentAiProviderPresentationAdminTx(tx, ctx))) {
    throw new AiConfigError('Only a current group-wide administrator can manage AI configuration.', 'not_admin');
  }
  // Explicit column list — the ciphertext is not even granted to the app role, but be unambiguous.
  const [stored] = await tx.select({ id: aiProviderConfig.id }).from(aiProviderConfig).limit(1);
  // Each optional read runs in its own savepoint, so a failure leaves the caller's transaction usable.
  let candidates = 0;
  try { candidates = await tx.transaction(async savepoint => (await providerCandidatesPresentationTx(savepoint, ctx)).length); }
  catch { /* An unreadable legacy candidate is still unused. */ }
  let operator: AiConfigView['operator'] = null;
  try {
    const account = await tx.transaction(savepoint => readAiProviderPresentationTx(savepoint, ctx));
    if (account) operator = { provider: account.provider, label: PROVIDER_META[account.provider].label, model: account.model, chatAvailable: operatorChatAvailable() };
  } catch { /* Render AI as unavailable without exposing why. */ }
  return { operator, legacyKeyStored: Boolean(stored) || candidates > 0 };
}

/**
 * Resolve the config to use for a generation: AI HR's operator account, governed for this company and feature, or
 * null when it is not configured. A company's stored key is never used (core/ai-provider-snapshot.ts).
 */
export async function resolveActiveAiConfig(tx: Tx, ctx: SessionContext, feature: AiFeatureId = 'hr_assistant'): Promise<ResolvedAiConfig | null> {
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  const snapshot=await resolveAiProviderSnapshotTx(tx,ctx);
  return snapshot?governedAiConfig(ctx,snapshot,feature):null;
}

/** Cheap check for gating the "Draft with AI" affordance: AI HR's operator account is configured. Admission still
 * applies each company's switches and limits when the draft is requested. */
export async function isAiConfigured(_ctx: SessionContext): Promise<boolean> {
  return hasOperatorAiAccount();
}

// ─────────────────────────────── writes (admin) ───────────────────────────────

/** S8: refused on the server. A company's own provider key is never saved, encrypted or stored. */
export async function saveAiProviderConfig(
  _ctx: SessionContext,
  _p: { provider: string; model: string; apiKey?: string; makeActive?: boolean; providerOptions?: unknown },
): Promise<void> {
  throw new AiConfigError(OPERATOR_ACCOUNT_REFUSAL, 'operator_account');
}

/** S8: refused on the server. A stored company key can no longer be made the active provider. */
export async function setActiveProvider(_ctx: SessionContext, _p: { provider: string; evaluationReceipt?: string }): Promise<void> {
  throw new AiConfigError(OPERATOR_ACCOUNT_REFUSAL, 'operator_account');
}

/** Deactivate every stored config for the tenant. Since S8 no stored config is used for a call; this only clears
 * the stored activation flag. AI HR's operator account still serves the company. */
export async function disableAi(ctx: SessionContext): Promise<void> {
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  await withTenant(ctx, async (tx) => {
    await assertConfigurationAdminTx(tx,ctx);
    await tx.update(aiProviderConfig).set({ isActive: false }).where(eq(aiProviderConfig.isActive, true));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'ai-provider-config',
      aggregateId: ctx.tenantId,
      eventType: 'ai-provider-config.disabled',
      actor: actorOf(ctx),
    });
  });
}

/** Remove a provider's stored config + key entirely. */
export async function removeAiProviderConfig(ctx: SessionContext, p: { provider: string }): Promise<void> {
  p=structuredClone(p);
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  if (!isProvider(p.provider)) throw new AiConfigError('Unknown AI provider.');
  await withTenant(ctx, async (tx) => {
    await assertConfigurationAdminTx(tx,ctx);
    if (p.provider === 'openrouter') {
      const candidateId = await removeOpenRouterCandidateTx(tx, ctx);
      if (candidateId) await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'ai-provider-candidate', aggregateId: candidateId,
        eventType: 'ai-provider-config.candidate-removed', actor: actorOf(ctx), payload: { provider: p.provider } });
    }
    const [row] = await tx
      .select({ id: aiProviderConfig.id })
      .from(aiProviderConfig)
      .where(eq(aiProviderConfig.provider, p.provider as AiProvider))
      .limit(1);
    if (!row) return;
    await tx.delete(aiProviderConfig).where(eq(aiProviderConfig.id, row.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'ai-provider-config',
      aggregateId: row.id,
      eventType: 'ai-provider-config.removed',
      actor: actorOf(ctx),
      payload: { provider: p.provider },
    });
  });
}

/**
 * Admin "Test connection": a cheap live metadata probe of AI HR's operator account, for the provider and model it
 * serves. S8: a typed company key or a routing override is refused and never sent to a provider. Metadata does not
 * establish generation, tool behaviour or account privacy. Returns a GENERIC reason — never raw provider text.
 * No domain event (a read-shaped probe).
 */
export async function testConnection(...args:Parameters<typeof testConnectionActivity>):Promise<ValidateResult>{
 args=structuredClone(args);
 return withAiCentreFunction(args[0],'read:provider_connection_test',()=>testConnectionActivity(...args));
}
async function testConnectionActivity(
  ctx: SessionContext,
  p: { provider: string; model: string; apiKey?: string; providerOptions?: unknown },
): Promise<ValidateResult> {
  p=structuredClone(p);
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  if (p.apiKey?.trim() || p.providerOptions !== undefined) return { ok: false, error: OPERATOR_ACCOUNT_REFUSAL };
  if (!isProvider(p.provider)) return { ok: false, error: 'Unknown AI provider.' };
  const model = p.model?.trim();
  if (!model) return { ok: false, error: 'A model is required.' };

  const prepared:ResolvedAiConfig|ValidateResult=await withTenant(ctx, async (tx) => {
    await assertConfigurationAdminTx(tx,ctx);
    let active: ResolvedAiConfig | null;
    try { active = await resolveActiveAiConfig(tx, ctx); }
    catch { return { ok: false, error: AI_UNAVAILABLE_MESSAGE }; }
    if (!active) return { ok: false, error: AI_UNAVAILABLE_MESSAGE };
    if (active.provider !== p.provider || active.model !== model) return { ok: false, error: 'Only the AI service provided by AI HR can be checked.' };
    return { ...active };
  });
  if(!('provider' in prepared))return prepared;
  // Admission commits before transport. A crash retains a pending metadata-only probe record.
  const cfg=prepared;
  return validateConfig(createUngovernedProbe(cfg,async(request,call)=>{
    if(request.operation!=='probe')throw new AiConfigError('Connection check unavailable.');
    const id=await withTenant(ctx,async tx=>{
      await assertConfigurationAdminTx(tx,ctx);
      await assertAiCentreRunningTx(tx,ctx);
      const [row]=await tx.execute<{id:string}>(sql`select app.ai_probe_start(${cfg.provider},${cfg.model}) as id`);
      if(!row?.id)throw new AiConfigError('Connection check could not be recorded.');return row.id;
    });
    let succeeded=false;
    try{const result=await call(()=>{},()=>{});await withTenant(ctx,tx=>assertAiCentreRunningTx(tx,ctx));succeeded=!!result&&typeof result==='object'&&'ok' in result&&result.ok===true;return result;}
    finally{await withTenant(ctx,tx=>tx.execute(sql`select app.ai_settle(${id}::uuid,${succeeded},null::bigint)`));}
  }));
}
