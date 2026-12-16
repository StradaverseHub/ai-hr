/** Actual app-role custody and governance for a fictional provider transport.
 * This suite supplies its own synthetic review boundary.
 * AI-native S8 (ADR-0023 addendum): AI HR's operator account serves every company, so a company's OpenRouter
 * candidate can no longer be saved, evaluated or promoted. The cases that proved that retired flow were replaced by
 * the server-side refusals below; a candidate stored before S8 is never used.
 */
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import { resolveActiveAiConfig, saveAiProviderConfig, setActiveProvider } from '../core/ai-config';
import { activateOpenRouterCandidateTx, evaluateProviderCandidate, providerCandidatesTx, saveOpenRouterCandidateTx } from '../core/ai-provider-readiness';
import { encryptSecret } from '../lib/ai/crypto';
import { assertAiProviderSnapshotFeature, resolveAiProviderCandidateSnapshotTx, resolveAiProviderSnapshotTx } from '../core/ai-provider-snapshot';
import { governedAiConfig } from '../core/ai-governance';
import { readOpenRouterOptions } from '../lib/ai/providers/openrouter-configuration';
import { assertProviderDataContractReviewed } from '../lib/ai/provider-data-reviews';
import { PROVIDER_DATA_TRANSFORM_SOURCE_DIGEST } from '../lib/ai/provider-data-source-manifest';
import { syntheticConsent, syntheticConsentFor, syntheticProviderTransport, evaluateSyntheticCandidate } from './provider-evaluation-fixture';
import { clearOperatorAiAccount, stubOperatorAiAccount } from './helpers/operator-ai-account';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
const blockedProviderFetch = vi.hoisted(() => vi.fn<typeof fetch>(async () => {
  throw new Error('Provider network is disabled in this fixture');
}));
const syntheticProtocolContracts = vi.hoisted(() => ['synthetic_protocol_echo_v1', 'synthetic_protocol_tools_v1']);

// Keep real review for every other request and for this request outside the paired test transport.
// The real privacy request, snapshot, accounting and one-use dispatch guards still execute.
vi.mock('../lib/ai/provider-data-reviews', async importActual => {
  const actual = await importActual<typeof import('../lib/ai/provider-data-reviews')>();
  const {PROVIDER_DATA_TRANSFORM_SOURCE_DIGEST} = await import('../lib/ai/provider-data-source-manifest');
  const {isSyntheticProviderTransportInstalled} = await import('./provider-evaluation-fixture');
  return {...actual, assertProviderDataContractReviewed(contract: string, digest: string) {
    if (syntheticProtocolContracts.includes(contract) &&
      digest === PROVIDER_DATA_TRANSFORM_SOURCE_DIGEST && globalThis.fetch === blockedProviderFetch &&
      isSyntheticProviderTransportInstalled()) return;
    actual.assertProviderDataContractReviewed(contract, digest);
  }};
});

let base: Base;
beforeAll(migrateTestDb);
beforeEach(async () => {
  blockedProviderFetch.mockClear();
  vi.stubGlobal('fetch', blockedProviderFetch);
  vi.stubEnv('AI_CONFIG_SECRET', 'fictional-provider-readiness-test-passphrase');
  clearOperatorAiAccount();
  await resetDb(); base = await seedBase();
});
afterEach(() => {
  vi.unstubAllGlobals();
  expect(blockedProviderFetch).not.toHaveBeenCalled();
});
afterAll(async () => { await closeAll(); vi.unstubAllEnvs(); });
const options = (route = 'approved-a') => readOpenRouterOptions({ version: 1, routing: { allowedProviders: [route], allowFallbacks: false, sort: 'latency' } });
/** A candidate key saved before S8, written directly: no service can save one any more. */
const legacyCandidate = () => owner.db.execute(sql`insert into public.ai_provider_candidate(tenant_id,provider,model,api_key_ciphertext,key_last4,provider_options,updated_by_user_id)
  values(${base.tenantId}::uuid,'openrouter','fictional/legacy',${encryptSecret('fictional-legacy-candidate-key',base.tenantId)},'-key',${JSON.stringify(options())}::jsonb,${base.adminUserId}::uuid)`);
const config = () => withTenant(adminCtx(base), tx => resolveActiveAiConfig(tx, adminCtx(base)));
const runs = () => owner.db.select().from(schema.aiModelRun).where(eq(schema.aiModelRun.tenantId, base.tenantId));
const receipts = async () => owner.db.execute(sql`select id,consumed_at,promoted_at from ai_provider_protocol_evaluation where tenant_id=${base.tenantId}::uuid`);


describe('provider readiness after S8: no company candidate is saved, evaluated or promoted', () => {
  it('keeps fictional review exact and confined to the installed no-network transport', async () => {
    const actual = await vi.importActual<typeof import('../lib/ai/provider-data-reviews')>('../lib/ai/provider-data-reviews');
    const staleDigest = PROVIDER_DATA_TRANSFORM_SOURCE_DIGEST.replace(/^./, value => value === '0' ? '1' : '0');
    const assertRealReview = () => {
      for (const contract of syntheticProtocolContracts) {
        const review = () => assertProviderDataContractReviewed(contract, PROVIDER_DATA_TRANSFORM_SOURCE_DIGEST);
        if (actual.providerDataReviewStatus(contract) === 'pending') expect(review).toThrow();
        else expect(review).not.toThrow();
      }
    };
    assertRealReview();
    const mock = syntheticProviderTransport();
    try {
      for (const contract of syntheticProtocolContracts) {
        expect(() => assertProviderDataContractReviewed(contract, PROVIDER_DATA_TRANSFORM_SOURCE_DIGEST)).not.toThrow();
        expect(() => assertProviderDataContractReviewed(contract, staleDigest)).toThrow();
      }
      expect(() => assertProviderDataContractReviewed('fictional_readiness_unknown_v1', PROVIDER_DATA_TRANSFORM_SOURCE_DIGEST)).toThrow();
    } finally { mock.restore(); }
    assertRealReview();
  });
  it('refuses a company candidate save, evaluation and activation on the server: nothing is stored, sent or billed (S8)', async () => {
    stubOperatorAiAccount({provider:'openai',model:'fictional-direct',apiKey:'fictional-operator-openai-key'});
    const ctx = adminCtx(base), mock = syntheticProviderTransport();
    try {
      await expect(saveAiProviderConfig(ctx,{provider:'openrouter',model:'fictional/model',apiKey:'fixture-only-key',providerOptions:options()})).rejects.toMatchObject({reason:'operator_account'});
      await expect(withTenant(ctx,tx=>saveOpenRouterCandidateTx(tx,ctx,{model:'fictional/model',apiKey:'fixture-only-key',providerOptions:options()}))).rejects.toMatchObject({code:'unavailable'});
      await expect(evaluateProviderCandidate(ctx,await syntheticConsentFor(ctx))).rejects.toMatchObject({name:'AiProviderReadinessError',code:'unavailable'});
      await expect(setActiveProvider(ctx,{provider:'openrouter',evaluationReceipt:'fictional-receipt'})).rejects.toMatchObject({reason:'operator_account'});
      await expect(withTenant(ctx,tx=>activateOpenRouterCandidateTx(tx,ctx,'fictional-receipt'))).rejects.toMatchObject({code:'unavailable'});
      expect(mock.draft).not.toHaveBeenCalled(); expect(mock.conversation).not.toHaveBeenCalled();
      expect(await runs()).toEqual([]); expect(await receipts()).toEqual([]);
      expect(await owner.db.execute(sql`select id from ai_provider_candidate where tenant_id=${base.tenantId}::uuid`)).toHaveLength(0);
      // The operator account is unchanged by every refused attempt.
      expect(await config()).toMatchObject({provider:'openai',model:'fictional-direct',apiKey:'fictional-operator-openai-key'});
    } finally { mock.restore(); }
    // The shared fixture's evaluation helper reaches the same refusal, with nothing recorded.
    await expect(evaluateSyntheticCandidate(ctx)).rejects.toMatchObject({code:'unavailable'});
    expect(await runs()).toEqual([]); expect(await receipts()).toEqual([]);
  });
  it('still requires exact affirmative human consent before anything else', async () => {
    const mock = syntheticProviderTransport(), syntheticConsent = await syntheticConsentFor(adminCtx(base));
    try {
      for (const input of [{...syntheticConsent,syntheticProbeConsent:false},{...syntheticConsent,review:{...syntheticConsent.review,accountDefaultsReviewed:false}},{...syntheticConsent,extra:true}]) {
        await expect(evaluateProviderCandidate(adminCtx(base),input as never)).rejects.toMatchObject({code:'consent_required'});
      }
      expect(mock.draft).not.toHaveBeenCalled(); expect(mock.conversation).not.toHaveBeenCalled();
      expect(await runs()).toEqual([]); expect(await receipts()).toEqual([]);
    } finally { mock.restore(); }
  });
  it('never uses a candidate key saved before S8: its snapshot and evaluation refuse, and the operator account serves calls', async () => {
    await legacyCandidate(); const ctx=adminCtx(base), mock=syntheticProviderTransport();
    try {
      await expect(withTenant(ctx,tx=>resolveAiProviderCandidateSnapshotTx(tx,ctx,'openrouter'))).rejects.toThrow('The current AI configuration could not be confirmed.');
      const legacy=await withTenant(ctx,async tx=>(await providerCandidatesTx(tx,ctx))[0]);
      expect(legacy).toMatchObject({provider:'openrouter',model:'fictional/legacy',keyLast4:'-key'});
      await expect(evaluateProviderCandidate(ctx,{...syntheticConsent,candidateId:legacy.id,candidateVersion:legacy.version})).rejects.toMatchObject({code:'unavailable'});
      expect(mock.draft).not.toHaveBeenCalled(); expect(mock.conversation).not.toHaveBeenCalled();
      expect(await runs()).toEqual([]); expect(await receipts()).toEqual([]);
      expect(await config()).toBeNull();
      stubOperatorAiAccount({provider:'openrouter',model:'fictional/operator',apiKey:'fictional-operator-openrouter-key',allowedProviders:['approved-b']});
      const cfg=await config();
      expect(cfg).toMatchObject({provider:'openrouter',model:'fictional/operator',apiKey:'fictional-operator-openrouter-key',providerOptions:options('approved-b')});
      expect(JSON.stringify(cfg)).not.toContain('fictional-legacy-candidate-key');
    } finally { mock.restore(); }
  });
  it('blocks the operator account snapshot on provider evaluation', async () => {
    stubOperatorAiAccount({provider:'openrouter',model:'fictional/model',allowedProviders:['approved-a']});
    const ctx=adminCtx(base), active=(await withTenant(ctx,tx=>resolveAiProviderSnapshotTx(tx,ctx)))!;
    expect(active.purpose).toBe('active');
    expect(()=>assertAiProviderSnapshotFeature(active,'provider_evaluation')).toThrow();
    expect(()=>governedAiConfig(ctx,active,'provider_evaluation')).toThrow();
    expect(()=>assertAiProviderSnapshotFeature(active,'hr_assistant')).not.toThrow();
  });
  it('withholds custody tables/ciphertext from ordinary app-role SELECT', async () => {
    await legacyCandidate(); const ctx=adminCtx(base);
    for(const table of ['ai_provider_candidate','ai_provider_protocol_evaluation']) {
      await expect(withTenant(ctx,tx=>tx.execute(sql.raw(`select * from ${table}`)))).rejects.toThrow();
    }
  });
});
