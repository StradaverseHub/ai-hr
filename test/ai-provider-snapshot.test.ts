/** TEST ONLY: synthetic privacy-review seam for this legacy gateway-control suite. The new
 * disclosure assertion/consumption is isolated so the original protocol, capture, source, admission,
 * spend and accounting controls below are still exercised. Actual binding/transfer/revocation and
 * provider egress dispatch remain real. Dedicated provider-privacy-request, provider-data-review-gate
 * and ai-private-analysis suites exercise the real default-block/review policy separately. This
 * fixture grants no production review status and admits no real provider data. */
vi.mock('../lib/ai/provider-privacy-request', async importActual => {
  const actual = await importActual<typeof import('../lib/ai/provider-privacy-request')>();
  return { ...actual, assertProviderPrivacyRequest: () => {}, consumeProviderPrivacyRequest: () => {} };
});

/** Actual current-config admission cases, authored UNRUN. Fake keys; mocked callbacks/transports only.
 * AI-native S8: the configuration is AI HR's operator account (server settings, test/helpers/operator-ai-account.ts);
 * a company's stored key is never read, so it can neither serve a call nor change a prepared binding. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as tenantDb from '../db/client';
import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import { resolveActiveAiConfig } from '../core/ai-config';
import { governedAiConfig } from '../core/ai-governance';
import { resolveAiProviderSnapshotTx, AI_PROVIDER_SNAPSHOT_MAX_AGE_MS } from '../core/ai-provider-snapshot';
import { generateDraft, converse } from '../lib/ai';
import { defaultModelFor } from '../lib/ai/registry';
import { openrouterAdapter } from '../lib/ai/providers/openrouter';
import { readOpenRouterOptions } from '../lib/ai/providers/openrouter-configuration';
import { encryptSecret } from '../lib/ai/crypto';
import { clearOperatorAiAccount, stubOperatorAiAccount } from './helpers/operator-ai-account';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
let base: Base;
beforeAll(migrateTestDb);
beforeEach(async () => {
  vi.stubEnv('AI_CONFIG_SECRET', 'fictional-provider-snapshot-test-passphrase');
  stubOperatorAiAccount({ provider: 'openai', apiKey: 'fixture-platform-key' });
  await resetDb(); base = await seedBase();
});
afterAll(async () => { await closeAll(); vi.unstubAllEnvs(); });
const routes = (provider = 'approved-a') => readOpenRouterOptions({ version: 1, routing: { allowedProviders: [provider], allowFallbacks: false, sort: 'latency' } });
const allRows = () => owner.db.select().from(schema.aiModelRun).where(eq(schema.aiModelRun.tenantId, base.tenantId));
const rows = async () => (await allRows()).filter(row => row.featureId !== 'provider_evaluation');
async function prepared() {
  const ctx = adminCtx(base);
  const cfg = await withTenant(ctx, tx => resolveActiveAiConfig(tx, ctx, 'pay_rule_draft'));
  if (!cfg) throw Error('Missing fixture config');
  return cfg;
}
/** AI HR's operator OpenRouter account, as the owner sets it on the server. */
const operatorOpenRouter = (change: Partial<{ model: string; apiKey: string; route: string }> = {}) => stubOperatorAiAccount({ provider: 'openrouter',
  model: change.model ?? 'fictional/model', apiKey: change.apiKey ?? 'fixture-operator-key', allowedProviders: [change.route ?? 'approved-a'] });
async function configure() {
  operatorOpenRouter();
  return prepared();
}
const run = (cfg: Awaited<ReturnType<typeof prepared>>, invoked: () => void) => cfg.governance!.run({ operation: 'draft', reservedTokens: 10 }, async record => {
  invoked(); record({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }); return 'fictional result';
});

describe('prepared provider configuration binding', () => {
  it('admits an unchanged actual configuration with honestly reported zero usage', async () => {
    const cfg = await configure(), callback = vi.fn();
    expect(Object.isFrozen(cfg)).toBe(true);
    await expect(run(cfg, callback)).resolves.toBe('fictional result');
    expect(callback).toHaveBeenCalledTimes(1);
    expect((await rows())[0]).toMatchObject({ state: 'completed', actualTokens: 0 });
    expect(JSON.stringify(await rows())).not.toContain('fixture-operator-key');
  });
  it.each(['model', 'key', 'routes', 'provider', 'unset'] as const)('refuses a prepared operator %s change before callback and before creating any admission', async change => {
    const cfg = await configure(), ctx = adminCtx(base);
    if (change === 'model') operatorOpenRouter({ model: 'fictional/new-model' });
    if (change === 'key') operatorOpenRouter({ apiKey: 'fixture-rotated-key' });
    if (change === 'routes') operatorOpenRouter({ route: 'approved-b' });
    if (change === 'provider') stubOperatorAiAccount({ provider: 'openai', model: 'fictional-direct-model', apiKey: 'fixture-other-key' });
    if (change === 'unset') clearOperatorAiAccount();
    const callback = vi.fn();
    await expect(run(cfg, callback)).rejects.toThrow('current AI configuration');
    expect(callback).not.toHaveBeenCalled(); expect(await rows()).toEqual([]);
    // With no operator account AI is unavailable: nothing to prepare, no call.
    if (change === 'unset') { expect(await withTenant(ctx, tx => resolveActiveAiConfig(tx, ctx, 'pay_rule_draft'))).toBeNull(); return; }
    // New explicit preparation uses the actual new state, not a silent retarget of cfg.
    await expect(run(await prepared(), callback)).resolves.toBe('fictional result');
    expect(callback).toHaveBeenCalledTimes(1);
  });
  it('ignores a stored company key with identical parameters: it neither serves a call nor changes the operator binding', async () => {
    const operator = await prepared();
    await owner.db.insert(schema.aiProviderConfig).values({ tenantId: base.tenantId, provider: 'openai', model: defaultModelFor('openai'),
      apiKeyCiphertext: encryptSecret('fixture-company-key', base.tenantId), keyLast4: '-key', isActive: true });
    const again = await prepared(), callback = vi.fn();
    expect(again).toMatchObject({ provider: 'openai', model: 'gpt-5.5', apiKey: 'fixture-platform-key' });
    await expect(run(operator, callback)).resolves.toBe('fictional result');
    expect(callback).toHaveBeenCalledTimes(1);
    const recorded = await rows();
    expect(recorded).toHaveLength(1); expect(recorded[0]).toMatchObject({ provider: 'openai', model: 'gpt-5.5', state: 'completed' });
    expect(JSON.stringify(recorded)).not.toContain('fixture-company-key');
  });
  it('refuses environment key rotation, expired snapshots and serialized/lookalike snapshots', async () => {
    const cfg = await prepared(), callback = vi.fn();
    vi.stubEnv('OPENAI_API_KEY', 'fixture-platform-rotated');
    await expect(run(cfg, callback)).rejects.toThrow('current AI configuration');
    const ctx = adminCtx(base), snapshot = (await withTenant(ctx, tx => resolveAiProviderSnapshotTx(tx, ctx)))!;
    expect(() => governedAiConfig(ctx, { ...snapshot }, 'pay_rule_draft')).toThrow('current AI configuration');
    const current = await prepared();
    const future = Date.now() + AI_PROVIDER_SNAPSHOT_MAX_AGE_MS + 1;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(future);
    try { await expect(run(current, callback)).rejects.toThrow('current AI configuration'); }
    finally { clock.mockRestore(); }
    expect(callback).not.toHaveBeenCalled(); expect(await rows()).toEqual([]);
  });
  it('refuses copied governance on a different outgoing key/model/route before draft or conversation transport', async () => {
    const cfg = await configure();
    const draft = vi.spyOn(openrouterAdapter, 'generate'), chat = vi.spyOn(openrouterAdapter, 'converse');
    try {
      await expect(generateDraft({ ...cfg, apiKey: 'retargeted-key' }, { system: 'fixture', prompt: 'private fixture text' })).rejects.toThrow('current AI configuration');
      await expect(converse({ ...cfg, model: 'fictional/retargeted-model' }, { system: ['fixture'], tools: [], turns: [{ role: 'user', content: 'private fixture text' }] })).rejects.toThrow('current AI configuration');
      await expect(generateDraft({ ...cfg, providerOptions: routes('approved-b') }, { system: 'fixture', prompt: 'private fixture text' })).rejects.toThrow('current AI configuration');
      expect(draft).not.toHaveBeenCalled(); expect(chat).not.toHaveBeenCalled(); expect(await rows()).toEqual([]);
    } finally { draft.mockRestore(); chat.mockRestore(); }
  });
  it('captures the actual transport config before a retained caller mutates it during asynchronous admission', async () => {
    const cfg = await configure(), mutable = { ...cfg };
    let release!: () => void, entered!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const reached = new Promise<void>(resolve => { entered = resolve; });
    const original = tenantDb.withTenant;
    const boundary = vi.spyOn(tenantDb, 'withTenant').mockImplementationOnce(async (ctx, fn) => { entered(); await held; return original(ctx, fn); });
    const transport = vi.spyOn(openrouterAdapter, 'generate').mockImplementation(async (actual, args) => {
      expect(actual.provider).toBe('openrouter'); expect(actual.model).toBe('fictional/model');
      expect(actual.apiKey).toBe('fixture-operator-key'); expect(actual.providerOptions).toEqual(routes());
      expect(Object.isFrozen(actual)).toBe(true);
      args.onUsage?.({ inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 });
      return 'fictional result';
    });
    const pending = generateDraft(mutable, { system: 'fixture', prompt: 'fixture' });
    try {
      await reached;
      mutable.provider = 'openai'; mutable.model = 'retargeted'; mutable.apiKey = 'retargeted'; mutable.providerOptions = routes('approved-b');
      release(); await expect(pending).resolves.toBe('fictional result');
      expect(transport).toHaveBeenCalledTimes(1);
    } finally { release(); await pending.catch(() => {}); boundary.mockRestore(); transport.mockRestore(); }
  });
});
