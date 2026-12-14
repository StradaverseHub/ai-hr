import {withAiCentreFunction,assertAiCentreRunningTx} from './ai-centre-control';
import {aiCentreActivity} from '../lib/ai/centre-activity';
/** Explicit admin-controlled candidate evaluation. No HR fields, arbitrary prompts, endpoints or tools.
 * AI-native S8 (ADR-0023 addendum, 14 December 2026): AI HR's operator account serves every company, so a company's
 * candidate key can no longer be saved, evaluated or promoted. Saved candidates stay readable as metadata and
 * removable until the owner approves their purge. */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../db/client';
import { readOpenRouterOptions, type OpenRouterOptions } from '../lib/ai/providers/openrouter-configuration';
import { OpenRouterModel } from '../lib/ai/providers/openrouter-transport';
import type { ProviderProtocolSummary } from '../lib/ai/provider-protocol';
import { currentAiProviderAdminTx, currentAiProviderPresentationAdminTx } from './ai-provider-authority';

import { AiProviderReadinessError } from '../lib/ai/provider-readiness-error';
export { AiProviderReadinessError } from '../lib/ai/provider-readiness-error';
const unavailable = (): never => { throw new AiProviderReadinessError('unavailable'); };
async function authority(tx: Tx, ctx: SessionContext) {
 if (!(await currentAiProviderAdminTx(tx, ctx))) return unavailable();
 if(aiCentreActivity(ctx.tenantId))await assertAiCentreRunningTx(tx,ctx);
}
export type AiProviderCandidateView = Readonly<{ id: string; version: string; provider: 'openrouter'; model: string; keyLast4: string; providerOptions: OpenRouterOptions; updatedAt: string }>;
export async function providerCandidatesTx(tx: Tx, ctx: SessionContext): Promise<AiProviderCandidateView[]> {
  await authority(tx, ctx);
  return readProviderCandidatesTx(tx);
}

/** Candidate metadata for settings display, within the same snapshot as active settings. */
export async function providerCandidatesPresentationTx(tx: Tx, ctx: SessionContext): Promise<AiProviderCandidateView[]> {
  if (!(await currentAiProviderPresentationAdminTx(tx, ctx))) return unavailable();
  return readProviderCandidatesTx(tx);
}

async function readProviderCandidatesTx(tx: Tx): Promise<AiProviderCandidateView[]> {
  try {
    const rows = await tx.execute<{ id: string; version_token: string; provider: string; model: string; key_last4: string; provider_options: unknown; updated_at: Date }>(sql`select * from app.ai_provider_candidate_view_v1()`);
    return rows.map(row => {
      if (row.provider !== 'openrouter' || !OpenRouterModel.safeParse(row.model).success) return unavailable();
      return Object.freeze({ id: row.id, version: row.version_token, provider: 'openrouter' as const, model: row.model, keyLast4: row.key_last4,
        providerOptions: readOpenRouterOptions(row.provider_options), updatedAt: new Date(row.updated_at).toISOString() });
    });
  } catch { return unavailable(); }
}

/** AI-native S8 (ADR-0023 addendum): a company's OpenRouter candidate key is no longer saved. Refused on the server
 * before any key is read, encrypted or stored; AI HR's operator account serves every company. */
export async function saveOpenRouterCandidateTx(_tx: Tx, _ctx: SessionContext,
  _p: { model: string; apiKey?: string; providerOptions: OpenRouterOptions }): Promise<string> {
  return unavailable();
}

const Consent = z.object({ provider: z.literal('openrouter'), candidateId: z.guid(), candidateVersion: z.guid(), review: z.object({ version: z.literal(1),
  accountDefaultsReviewed: z.literal(true), externalProcessingReviewed: z.literal(true) }).strict(), syntheticProbeConsent: z.literal(true) }).strict();
export type ProviderEvaluationConsent = z.infer<typeof Consent>;
export type ProviderEvaluationResult = Readonly<{ receipt: string; expiresAt: string; candidateId: string; candidateVersion: string; summary: ProviderProtocolSummary }>;

/** AI-native S8: a company's saved candidate key is never used for a model call, so candidate evaluation is
 * refused on the server (the candidate snapshot owner refuses too). No synthetic request is sent or billed. */
export async function evaluateProviderCandidate(...args:Parameters<typeof evaluateProviderCandidateActivity>):Promise<Awaited<ReturnType<typeof evaluateProviderCandidateActivity>>>{
 args=structuredClone(args);
 return withAiCentreFunction(args[0],'read:operation_provider_readiness',()=>evaluateProviderCandidateActivity(...args));
}
async function evaluateProviderCandidateActivity(_ctx: SessionContext, input: ProviderEvaluationConsent): Promise<ProviderEvaluationResult> {
  if (!Consent.safeParse(input).success) throw new AiProviderReadinessError('consent_required');
  return unavailable();
}

/** AI-native S8: a stored candidate can no longer be promoted to the company's active provider. */
export async function activateOpenRouterCandidateTx(_tx: Tx, _ctx: SessionContext, _receipt: unknown): Promise<{ rowId: string; evaluationId: string }> {
  return unavailable();
}
export async function removeOpenRouterCandidateTx(tx: Tx, ctx: SessionContext): Promise<string | null> {
  await authority(tx, ctx);
  try { const [row] = await tx.execute<{ id: string | null }>(sql`select app.ai_provider_candidate_remove_v1() as id`); return row?.id ?? null; }
  catch { return unavailable(); }
}
