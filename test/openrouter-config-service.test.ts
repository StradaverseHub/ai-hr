/** Real config/RLS controls authored UNRUN. No provider calls.
 * AI-native S8 (ADR-0023 addendum): the OpenRouter account, its approved routes and model are AI HR's operator settings
 * (server configuration). A company's OpenRouter key and routes are refused on the server and never used. */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { getAiConfigView, resolveActiveAiConfig, saveAiProviderConfig, setActiveProvider } from '../core/ai-config';
import { encryptSecret } from '../lib/ai/crypto';
import { readOpenRouterOptions } from '../lib/ai/providers/openrouter-configuration';
import { clearOperatorAiAccount, stubOperatorAiAccount } from './helpers/operator-ai-account';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
let b:Base;
beforeAll(async()=>{await migrateTestDb();});
beforeEach(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-local-options-test-passphrase');clearOperatorAiAccount();await resetDb();b=await seedBase();});
afterEach(()=>{vi.unstubAllEnvs();});afterAll(async()=>{await closeAll();});
const options=()=>readOpenRouterOptions({version:1,routing:{allowedProviders:['approved-a','approved-b'],allowFallbacks:false,sort:'latency'}});
const key='fixture-openrouter-key-XYZ9',operatorKey='fictional-operator-openrouter-key';
const operator=(model='fictional/model')=>stubOperatorAiAccount({provider:'openrouter',model,apiKey:operatorKey,allowedProviders:['approved-a','approved-b']});
const events=()=>owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.tenantId,b.tenantId)).orderBy(schema.domainEvent.id);
describe('OpenRouter configuration ownership after S8',()=>{
 it('refuses a company OpenRouter key and routes, and resolves AI HR’s operator account with its approved routes for every company',async()=>{
  const ctx=adminCtx(b);operator();
  await expect(saveAiProviderConfig(ctx,{provider:'openrouter',model:'fictional/model',apiKey:key,providerOptions:options()})).rejects.toMatchObject({reason:'operator_account'});
  await expect(setActiveProvider(ctx,{provider:'openrouter'})).rejects.toMatchObject({reason:'operator_account'});
  const view=await getAiConfigView(ctx);
  expect(view).toEqual({operator:{provider:'openrouter',label:'OpenRouter',model:'fictional/model',chatAvailable:true},legacyKeyStored:false});expect(JSON.stringify(view)).not.toContain(operatorKey);
  const resolved=await withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx));
  expect(resolved).toMatchObject({provider:'openrouter',model:'fictional/model',apiKey:operatorKey});expect(resolved?.providerOptions).toEqual(options());
  const other=await seedBase(),theirs=await withTenant(adminCtx(other),tx=>resolveActiveAiConfig(tx,adminCtx(other)));
  expect(theirs).toMatchObject({provider:'openrouter',model:'fictional/model',apiKey:operatorKey});expect(theirs?.providerOptions).toEqual(options());
  // A key one company stored before S8 stays invisible to another company's restricted resolver.
  await owner.db.insert(schema.aiProviderConfig).values({tenantId:b.tenantId,provider:'openrouter',model:'fictional/legacy',providerOptions:options() as unknown as Record<string,unknown>,
   apiKeyCiphertext:encryptSecret(key,b.tenantId),keyLast4:'XYZ9',isActive:true});
  const foreign=await withTenant(adminCtx(other),tx=>tx.execute(sql`select provider from app.ai_active_provider_config_v2()`));expect(foreign).toHaveLength(0);
  expect(await withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx))).toMatchObject({model:'fictional/model',apiKey:operatorKey});
 });
 it('accepts the narrow :free operator model syntax, and treats an automatic or suffixed router model as AI unavailable',async()=>{
  const ctx=adminCtx(b);operator('fictional/model:free');
  expect(await withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx))).toMatchObject({provider:'openrouter',model:'fictional/model:free'});
  for(const model of ['fictional/model:online','fictional/model:nitro','fictional/model:free:online','openrouter/free','openrouter/auto']){
   operator(model);
   expect(await withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx))).toBeNull();
   expect(await getAiConfigView(ctx)).toEqual({operator:null,legacyKeyStored:false});
   await expect(saveAiProviderConfig(ctx,{provider:'openrouter',model})).rejects.toMatchObject({reason:'operator_account'});
  }
  expect(await withTenant(ctx,tx=>tx.execute(sql`select id from public.ai_provider_config where tenant_id=${b.tenantId}::uuid and provider='openrouter'`))).toHaveLength(0);
 });
 it('refuses model-only and malformed-routing company saves without a write or event; malformed operator routing makes AI unavailable',async()=>{
  const ctx=adminCtx(b);operator();const before=await events();
  await expect(saveAiProviderConfig(ctx,{provider:'openrouter',model:'fictional/new-model'})).rejects.toMatchObject({reason:'operator_account'});
  await expect(saveAiProviderConfig(ctx,{provider:'openrouter',model:'fictional/new-model',providerOptions:{version:2,routing:options().routing}})).rejects.toMatchObject({reason:'operator_account'});
  await expect(saveAiProviderConfig(ctx,{provider:'openrouter',model:'openrouter/auto'})).rejects.toMatchObject({reason:'operator_account'});
  expect(await events()).toEqual(before);
  expect(await owner.db.select().from(schema.aiProviderConfig).where(eq(schema.aiProviderConfig.tenantId,b.tenantId))).toEqual([]);
  const resolved=await withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx));expect(resolved?.apiKey).toBe(operatorKey);expect(resolved?.providerOptions).toEqual(options());
  for(const [name,value] of [['AI_OPENROUTER_ALLOW_FALLBACKS','sometimes'],['AI_OPENROUTER_SORT','fastest'],['AI_OPENROUTER_ALLOWED_PROVIDERS',''],['AI_OPENROUTER_ALLOWED_PROVIDERS','Not A Slug!'],['AI_OPENROUTER_MODEL','']] as const){
   operator();vi.stubEnv(name,value);
   expect(await withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx))).toBeNull();
  }
  expect(JSON.stringify(await events())).not.toContain(key);expect(JSON.stringify(await events())).not.toContain(operatorKey);
 });
 it('refuses stale revoked group authority and company-scoped HR authority despite posted/retained admin roles',async()=>{
  const ctx=adminCtx(b);operator();await owner.db.delete(schema.roleAssignment).where(and(eq(schema.roleAssignment.tenantId,b.tenantId),eq(schema.roleAssignment.appUserId,b.adminUserId)));
  const command={provider:'openrouter',model:'fictional/model',apiKey:key,providerOptions:options()};
  await expect(saveAiProviderConfig(ctx,command)).rejects.toThrow();
  await expect(withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx))).rejects.toThrow();
  const [user]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:'fixture-'+randomUUID(),personId:null}).returning();
  await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:b.companyId,role:'hr_admin'});
  const scoped:SessionContext={tenantId:b.tenantId,userId:user.id,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:b.companyId}]};
  await expect(saveAiProviderConfig(scoped,command)).rejects.toThrow();await expect(getAiConfigView(scoped)).rejects.toThrow();
  await expect(withTenant(scoped,tx=>tx.insert(schema.aiProviderConfig).values({tenantId:b.tenantId,provider:'openrouter',model:'fictional/model',apiKeyCiphertext:'fixture-cipher',keyLast4:'none',providerOptions:options()}))).rejects.toThrow();
  expect(await withTenant(scoped,tx=>tx.select({id:schema.aiProviderConfig.id}).from(schema.aiProviderConfig))).toHaveLength(0);
 });
});
