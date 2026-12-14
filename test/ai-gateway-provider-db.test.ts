/** General AI gateway provider (0661) against the real database: the storage check.
 * AI-native S8: a company can no longer save a gateway (or any) provider key; one saved before S8 is never used,
 * and AI HR's operator account (never a gateway) serves the company. */
process.env.AI_CONFIG_SECRET = 'ai-hr-test-master-passphrase-0123456789';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { resolveActiveAiConfig, saveAiProviderConfig } from '../core/ai-config';
import { encryptSecret } from '../lib/ai/crypto';
import { clearOperatorAiAccount, stubOperatorAiAccount } from './helpers/operator-ai-account';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

describe('general AI gateway provider (0661)', () => {
  let base: Base;
  beforeAll(async () => { await migrateTestDb(); });
  beforeEach(async () => { await resetDb(); base = await seedBase(); clearOperatorAiAccount(); });
  afterEach(() => { vi.unstubAllEnvs(); });
  afterAll(async () => { await closeAll(); });
  it('refuses a company gateway save, never uses a gateway stored before S8, and keeps the database address check', async () => {
    const a = { ...adminCtx(base), grants: [{ role: 'hr_admin', companyId: null }] } as SessionContext;
    for (const baseUrl of ['https://router.flatkey.ai/v1', 'http://router.flatkey.ai/v1', 'https://10.0.0.5/v1', 'https://ai.internal/v1'])
      await expect(saveAiProviderConfig(a, { provider: 'ai_gateway', model: 'gpt-5.5', apiKey: 'sk-gateway-1234', makeActive: true, providerOptions: { version: 1, baseUrl } }))
        .rejects.toMatchObject({ name: 'AiConfigError', reason: 'operator_account' });
    expect(await owner.db.select().from(schema.aiProviderConfig).where(eq(schema.aiProviderConfig.tenantId, base.tenantId))).toEqual([]);

    const [row] = await owner.db.insert(schema.aiProviderConfig).values({ tenantId: base.tenantId, provider: 'ai_gateway', model: 'gpt-5.5',
      providerOptions: { version: 1, baseUrl: 'https://router.flatkey.ai/v1' }, apiKeyCiphertext: encryptSecret('sk-gateway-1234', base.tenantId), keyLast4: '1234', isActive: true }).returning();
    expect(await withTenant(a, tx => resolveActiveAiConfig(tx, a))).toBeNull();
    stubOperatorAiAccount({ provider: 'openai', model: 'gpt-5.5', apiKey: 'fictional-operator-openai-key' });
    const resolved = await withTenant(a, tx => resolveActiveAiConfig(tx, a));
    expect(resolved).toMatchObject({ provider: 'openai', model: 'gpt-5.5', apiKey: 'fictional-operator-openai-key' });
    expect(resolved?.gatewayBaseUrl).toBeUndefined();
    // The database check refuses what the application would refuse, and keeps options off direct providers.
    await expect(owner.db.update(schema.aiProviderConfig).set({ providerOptions: { version: 1, baseUrl: 'https://127.0.0.1/v1' } }).where(eq(schema.aiProviderConfig.id, row.id))).rejects.toMatchObject({ cause: { code: '23514' } });
    await expect(owner.db.execute(sql`update ai_provider_config set provider='openai' where id=${row.id}::uuid`)).rejects.toMatchObject({ cause: { code: '23514' } });
  });
});
