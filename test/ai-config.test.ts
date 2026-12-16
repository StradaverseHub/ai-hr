/**
 * AI provider configuration (ADR-0023, amended by AI-native S8 on 14 December 2026). Tests the security-critical surface:
 *   - AES-256-GCM secret-at-rest: round-trips, refuses cross-tenant (AAD) and tampered tokens;
 *   - the app role CANNOT read the ciphertext column of a legacy stored key (column REVOKE, 0059);
 *   - S8: a company key save or activation is refused on the server and stores nothing;
 *   - S8: the view shows AI HR's operator account and never a key; a stored company key is never used;
 *   - S8: with no operator account AI is unavailable even when a company key is stored; removal still works.
 *
 * Deterministic env: set the master secret and clear every operator setting the dev shell might export,
 * so the operator account is exactly what each test states.
 */
process.env.AI_CONFIG_SECRET = 'ai-hr-test-master-passphrase-0123456789';

import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { decryptSecret, encryptSecret, isSecretStorable, keyLast4 } from '../lib/ai/crypto';
import {
  AiConfigError,
  getAiConfigView,
  isAiConfigured,
  removeAiProviderConfig,
  resolveActiveAiConfig,
  saveAiProviderConfig,
  setActiveProvider,
} from '../core/ai-config';
import { hireEmployee } from '../core/org';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { clearOperatorAiAccount, stubOperatorAiAccount } from './helpers/operator-ai-account';

describe('AES-256-GCM secret-at-rest', () => {
  it('round-trips, hides the plaintext, and binds to the tenant (AAD)', () => {
    const tenant = '11111111-1111-1111-1111-111111111111';
    const token = encryptSecret('sk-live-secret-9999', tenant);
    expect(token).not.toContain('sk-live-secret-9999');
    expect(decryptSecret(token, tenant)).toBe('sk-live-secret-9999');
  });

  it('refuses to decrypt under a different tenant', () => {
    const token = encryptSecret('sk-live-secret-9999', 'tenant-A');
    expect(() => decryptSecret(token, 'tenant-B')).toThrow();
  });

  it('refuses a tampered token', () => {
    const token = encryptSecret('sk-live-secret-9999', 'tenant-A');
    const tampered = token.slice(0, 18) + (token[18] === 'A' ? 'B' : 'A') + token.slice(19);
    expect(() => decryptSecret(tampered, 'tenant-A')).toThrow();
  });

  it('isSecretStorable + keyLast4', () => {
    expect(isSecretStorable()).toBe(true);
    expect(keyLast4('sk-abcd6789')).toBe('6789');
  });
});

describe('ai-config service', () => {
  let base: Base;
  beforeAll(async () => {
    await migrateTestDb();
  });
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    clearOperatorAiAccount();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    await closeAll();
  });

  async function nonAdminCtx(): Promise<SessionContext> {
    const a = adminCtx(base);
    const e = await hireEmployee(a, {
      person: { fullName: 'Reg Ular', primaryEmail: 'reg@acme.test' },
      companyId: base.companyId,
      departmentId: base.deptA,
      employmentType: 'full_time',
      hiredOn: '2026-01-01',
    });
    const uid = await createAppUser(base.tenantId, e.personId, 'employee');
    return { tenantId: base.tenantId, userId: uid, roles: ['employee'], personId: e.personId };
  }

  const eventTypes = async () => {
    const rows = await owner.db
      .select({ type: schema.domainEvent.eventType })
      .from(schema.domainEvent)
      .where(eq(schema.domainEvent.tenantId, base.tenantId));
    return rows.map((r) => r.type);
  };
  const storedRows = () => owner.db.select().from(schema.aiProviderConfig).where(eq(schema.aiProviderConfig.tenantId, base.tenantId));
  /** A key this company saved before S8: written directly, as no service can save one any more. */
  const legacyStoredKey = (provider: 'anthropic' | 'openai', key: string) => owner.db.insert(schema.aiProviderConfig).values({
    tenantId: base.tenantId, provider, model: provider === 'openai' ? 'fictional-legacy-model' : 'claude-fictional-legacy',
    apiKeyCiphertext: encryptSecret(key, base.tenantId), keyLast4: keyLast4(key), isActive: true,
  });

  it('refuses an administrator’s key save and activation on the server and stores nothing', async () => {
    const a = adminCtx(base);
    stubOperatorAiAccount({ provider: 'anthropic', model: 'claude-opus-4-8' });
    await expect(saveAiProviderConfig(a, { provider: 'anthropic', model: 'claude-opus-4-8', apiKey: 'fictional-company-anthropic-xyz', makeActive: true }))
      .rejects.toMatchObject({ name: 'AiConfigError', reason: 'operator_account' });
    await expect(saveAiProviderConfig(a, { provider: 'openrouter', model: 'fictional/model', apiKey: 'fictional-company-openrouter-key',
      providerOptions: { version: 1, routing: { allowedProviders: ['approved-a'], allowFallbacks: false, sort: 'latency' } } }))
      .rejects.toMatchObject({ reason: 'operator_account' });
    await expect(setActiveProvider(a, { provider: 'anthropic' })).rejects.toMatchObject({ reason: 'operator_account' });
    expect(await storedRows()).toEqual([]);
    const [candidates] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from public.ai_provider_candidate where tenant_id=${base.tenantId}::uuid`);
    expect(candidates.n).toBe(0);
    expect(await eventTypes()).not.toContain('ai-provider-config.saved');
    expect(await eventTypes()).not.toContain('ai-provider-config.candidate-saved');
  });

  it('shows AI HR’s operator account without any key, and resolves that account for a call', async () => {
    const a = adminCtx(base);
    stubOperatorAiAccount({ provider: 'anthropic', model: 'claude-opus-4-8', apiKey: 'fictional-operator-anthropic-xyz' });
    const view = await getAiConfigView(a);
    expect(view).toEqual({ operator: { provider: 'anthropic', label: 'Anthropic (Claude)', model: 'claude-opus-4-8', chatAvailable: false }, legacyKeyStored: false });
    // The view object carries NO secret material at all.
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('fictional-operator-anthropic-xyz');
    expect(serialized.toLowerCase()).not.toContain('ciphertext');

    const cfg = await withTenant(a, (tx) => resolveActiveAiConfig(tx, a));
    expect(cfg).toMatchObject({ provider: 'anthropic', model: 'claude-opus-4-8', apiKey: 'fictional-operator-anthropic-xyz' });
    expect(await isAiConfigured(a)).toBe(true);
  });

  it('the ciphertext column of a legacy stored key is not readable by the app role', async () => {
    const a = adminCtx(base);
    await legacyStoredKey('anthropic', 'fictional-legacy-1234');
    // The query must fail: ai_hr_app has no column-level SELECT on api_key_ciphertext. drizzle wraps
    // the Postgres error, so assert on the canonical cause (42501 = insufficient_privilege).
    const err = await withTenant(a, (tx) => tx.execute(sql`select api_key_ciphertext from ai_provider_config`)).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeTruthy();
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    const text = `${cause?.message ?? ''} ${(err as Error).message}`.toLowerCase();
    expect(cause?.code === '42501' || text.includes('permission denied')).toBe(true);
  });

  it('never uses a stored active company key: the operator account serves the call', async () => {
    const a = adminCtx(base);
    await legacyStoredKey('openai', 'fictional-legacy-openai-bbbb');
    stubOperatorAiAccount({ provider: 'anthropic', model: 'claude-opus-4-8', apiKey: 'fictional-operator-anthropic-aaaa' });

    const cfg = await withTenant(a, (tx) => resolveActiveAiConfig(tx, a));
    expect(cfg).toMatchObject({ provider: 'anthropic', model: 'claude-opus-4-8', apiKey: 'fictional-operator-anthropic-aaaa' });
    expect(JSON.stringify(cfg)).not.toContain('fictional-legacy-openai-bbbb');
    const view = await getAiConfigView(a);
    expect(view).toEqual({ operator: { provider: 'anthropic', label: 'Anthropic (Claude)', model: 'claude-opus-4-8', chatAvailable: false }, legacyKeyStored: true });
    expect(JSON.stringify(view)).not.toContain('bbbb');
  });

  it('non-admins cannot view or save AI configuration', async () => {
    const e = await nonAdminCtx();
    await expect(getAiConfigView(e)).rejects.toBeInstanceOf(AiConfigError);
    await expect(
      saveAiProviderConfig(e, { provider: 'anthropic', model: 'claude-opus-4-8', apiKey: 'sk-x' }),
    ).rejects.toBeInstanceOf(AiConfigError);
  });

  it('with no operator account AI is unavailable even with a stored key, and the stored key can still be removed', async () => {
    const a = adminCtx(base);
    await legacyStoredKey('anthropic', 'fictional-legacy-z-1234');

    expect(await withTenant(a, (tx) => resolveActiveAiConfig(tx, a))).toBeNull();
    expect(await isAiConfigured(a)).toBe(false);
    expect(await getAiConfigView(a)).toEqual({ operator: null, legacyKeyStored: true });

    await removeAiProviderConfig(a, { provider: 'anthropic' });
    expect(await owner.db.select().from(schema.aiProviderConfig)
      .where(and(eq(schema.aiProviderConfig.tenantId, base.tenantId), eq(schema.aiProviderConfig.provider, 'anthropic')))).toEqual([]);
    expect(await eventTypes()).toContain('ai-provider-config.removed');
    expect(await getAiConfigView(a)).toEqual({ operator: null, legacyKeyStored: false });
  });
});
