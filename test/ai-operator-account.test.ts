/** TEST ONLY: the same synthetic privacy-review seam as the other gateway-control suites (for example
 * ai-run-accounting-settlement). Provider data review is not what this suite is about; provider-privacy-request,
 * provider-data-review-gate and ai-private-analysis exercise the real policy. It grants no production review status. */
vi.mock('../lib/ai/provider-privacy-request', async importActual => {
  const actual = await importActual<typeof import('../lib/ai/provider-privacy-request')>();
  return { ...actual, assertProviderPrivacyRequest: () => {}, consumeProviderPrivacyRequest: () => {} };
});

/** AI-native S8 (ADR-0023 addendum, 14 December 2026): one AI provider account, held by AI HR, serves every company.
 * Real app-role resolution, admission, settlement and RLS; only the provider adapters or HTTP are replaced, and every
 * key is an obviously fictional value. */
import {createHash,randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {and,eq,inArray,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {aiModelRun,aiProviderConfig,domainEvent} from '../db/schema';
import {AI_UNAVAILABLE_MESSAGE,OPERATOR_ACCOUNT_REFUSAL,getAiConfigView,isAiConfigured,resolveActiveAiConfig,saveAiProviderConfig,setActiveProvider,testConnection} from '../core/ai-config';
import {saveOpenRouterCandidateTx} from '../core/ai-provider-readiness';
import {operatorChatAvailable,resolveAiProviderSnapshotTx} from '../core/ai-provider-snapshot';
import {envFallbackConfig} from '../lib/ai/registry';
import {setAiFeature,setAiFeatureCap} from '../core/ai-management';
import {setAiSpendBudget} from '../core/ai-spend-management';
import {grantAssistant} from '../core/assistant-grant';
import {bindStrictAiSpendRoot,governedAiConfig} from '../core/ai-governance';
import {generateDraft} from '../lib/ai';
import type {AiAdapter} from '../lib/ai/types';
import {encryptSecret} from '../lib/ai/crypto';
import {aiSpendConfigurationDigest} from '../lib/ai/spend-receipt';
import {FIXED_METERED_CARRIER_SOURCE_DIGEST,FIXED_METERED_INVARIANTS} from '../lib/ai/providers/openrouter-fixed-metered-carrier';
import {anthropicAdapter} from '../lib/ai/providers/anthropic';
import {googleAdapter} from '../lib/ai/providers/google';
import {openaiAdapter} from '../lib/ai/providers/openai';
import {createOpenRouterAdapter,openrouterAdapter} from '../lib/ai/providers/openrouter';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {clearOperatorAiAccount,stubOperatorAiAccount} from './helpers/operator-ai-account';

let a:Base,b:Base;
const OPERATOR_KEY='fictional-operator-openrouter-key',STORED_KEY='fictional-company-stored-key';
const operatorOpenRouter=()=>stubOperatorAiAccount({provider:'openrouter',model:'fictional/operator-model',apiKey:OPERATOR_KEY,allowedProviders:['approved-a']});
const group=async(base:Base):Promise<SessionContext>=>({...await entitledCtx(base),grants:[{role:'hr_admin',companyId:null}]});
const draftArgs=(text:string)=>({system:'Synthetic instruction only.',prompt:text,maxTokens:16});
const runs=(base:Base)=>owner.db.select().from(aiModelRun).where(eq(aiModelRun.tenantId,base.tenantId));
/** A company key saved before S8: an encrypted, ACTIVE stored row (it is never read for a call any more). */
async function storeLegacyKey(base:Base,provider:'openai'|'anthropic'='openai'){
  await owner.db.insert(aiProviderConfig).values({tenantId:base.tenantId,provider,model:'fictional-company-model',providerOptions:{},apiKeyCiphertext:encryptSecret(STORED_KEY,base.tenantId),keyLast4:'-key',isActive:true});
}
/** Every adapter call is recorded; none reaches a network. */
function adapters(){
  const generate=(adapter:AiAdapter)=>vi.spyOn(adapter,'generate').mockImplementation(async(cfg,args)=>{
    const usage={inputTokens:8,outputTokens:3,cachedInputTokens:0};args.onUsage?.(usage);
    // Each tenant's call reports its own account cost, so attribution can be told apart.
    if(cfg.provider==='openrouter')args.onObservation?.({version:1,provider:'openrouter',accountCostUnit:'openrouter_account_credits',usage,accountCostCredits:args.prompt.includes('second company')?0.5:0.25,elapsedMs:5});
    return 'Fictional operator draft';
  });
  const all:readonly AiAdapter[]=[anthropicAdapter,openaiAdapter,googleAdapter,openrouterAdapter];
  return {
    generate:{anthropic:generate(anthropicAdapter),openai:generate(openaiAdapter),google:generate(googleAdapter),openrouter:generate(openrouterAdapter)},
    validate:all.map(adapter=>vi.spyOn(adapter,'validate').mockResolvedValue({ok:true})),
  };
}

beforeAll(migrateTestDb);afterAll(closeAll);
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();});
beforeEach(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-s8-operator-account-secret-0123456789');clearOperatorAiAccount();await resetDb();a=await seedBase();b=await seedBase();});

describe('AI-native S8: one operator account for every company',()=>{
  it('uses the operator account for a company that still has a stored key, and leaves the stored key untouched',async()=>{
    await storeLegacyKey(a,'openai');
    stubOperatorAiAccount({provider:'anthropic',model:'fictional-operator-model',apiKey:'fictional-operator-anthropic-key'});
    const ctx=await group(a),spies=adapters();
    const cfg=await withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx,'pay_rule_draft'));
    expect(cfg).toMatchObject({provider:'anthropic',model:'fictional-operator-model',apiKey:'fictional-operator-anthropic-key'});
    expect(await generateDraft(cfg!,draftArgs('Synthetic first company text'))).toBe('Fictional operator draft');
    expect(spies.generate.anthropic).toHaveBeenCalledOnce();
    expect(spies.generate.anthropic.mock.calls[0][0]).toMatchObject({provider:'anthropic',apiKey:'fictional-operator-anthropic-key'});
    for(const provider of ['openai','google','openrouter'] as const)expect(spies.generate[provider]).not.toHaveBeenCalled();
    expect(await runs(a)).toMatchObject([{provider:'anthropic',model:'fictional-operator-model',state:'completed',userId:a.adminUserId}]);
    expect(JSON.stringify(await runs(a))).not.toContain(STORED_KEY);
    // No deletion in S8: the stored row is still there, still marked active, and still unread.
    expect(await owner.db.select({provider:aiProviderConfig.provider,isActive:aiProviderConfig.isActive}).from(aiProviderConfig).where(eq(aiProviderConfig.tenantId,a.tenantId))).toEqual([{provider:'openai',isActive:true}]);
    // The administrator's screen model names AI HR's account, never the stored key.
    const view=await getAiConfigView(ctx);
    // A direct account AI HR has not attested serves every feature but cannot run the AI Centre chat; the view says so.
    expect(view).toEqual({operator:{provider:'anthropic',label:'Anthropic (Claude)',model:'fictional-operator-model',chatAvailable:false},legacyKeyStored:true});
    expect(JSON.stringify(view)).not.toContain('-key');
  });

  it('refuses a company key save, activation, candidate save and typed-key test on the server, storing nothing',async()=>{
    operatorOpenRouter();
    const ctx=await group(a),spies=adapters();
    for(const attempt of [
      ()=>saveAiProviderConfig(ctx,{provider:'openai',model:'gpt-5.5',apiKey:'fictional-typed-company-key',makeActive:true}),
      ()=>saveAiProviderConfig(ctx,{provider:'openrouter',model:'fictional/model',apiKey:'fictional-typed-company-key',providerOptions:{version:1,routing:{allowedProviders:['approved-a'],allowFallbacks:false,sort:'latency'}}}),
      ()=>saveAiProviderConfig(ctx,{provider:'anthropic',model:'fictional-model'}),
      ()=>setActiveProvider(ctx,{provider:'openai'}),
    ])await expect(attempt()).rejects.toMatchObject({name:'AiConfigError',reason:'operator_account',message:'AI is provided by AI HR. A company API key can no longer be saved or used.'});
    await expect(withTenant(ctx,tx=>saveOpenRouterCandidateTx(tx,ctx,{model:'fictional/model',apiKey:'fictional-typed-company-key',providerOptions:{version:1,routing:{allowedProviders:['approved-a'],allowFallbacks:false,sort:'latency'}}}))).rejects.toMatchObject({code:'unavailable'});
    expect(await testConnection(ctx,{provider:'openai',model:'gpt-5.5',apiKey:'fictional-typed-company-key'})).toEqual({ok:false,error:OPERATOR_ACCOUNT_REFUSAL});
    for(const spy of spies.validate)expect(spy).not.toHaveBeenCalled();
    expect(await owner.db.select().from(aiProviderConfig).where(eq(aiProviderConfig.tenantId,a.tenantId))).toEqual([]);
    expect(await owner.db.execute(sql`select id from public.ai_provider_candidate where tenant_id=${a.tenantId}::uuid`)).toHaveLength(0);
    expect(await owner.db.select().from(domainEvent).where(and(eq(domainEvent.tenantId,a.tenantId),inArray(domainEvent.eventType,['ai-provider-config.saved','ai-provider-config.candidate-saved','ai-provider-config.activated'])))).toEqual([]);
    expect(await runs(a)).toEqual([]);
    // The browser route that posted a key is gone; the screen has no form to post.
    expect(existsSync('app/admin/ai/actions.ts')).toBe(false);
  });

  it('with no operator account makes no model call and says so plainly, even when a stored key exists',async()=>{
    await storeLegacyKey(a,'openai');
    const ctx=await group(a),spies=adapters();
    expect(await withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx,'pay_rule_draft'))).toBeNull();
    expect(await withTenant(ctx,tx=>resolveAiProviderSnapshotTx(tx,ctx))).toBeNull();
    expect(await isAiConfigured(ctx)).toBe(false);
    expect(await getAiConfigView(ctx)).toEqual({operator:null,legacyKeyStored:true});
    expect(await testConnection(ctx,{provider:'openai',model:'fictional-company-model'})).toEqual({ok:false,error:'AI is not available right now. AI HR has not set up the AI service for this installation.'});
    expect(AI_UNAVAILABLE_MESSAGE).toBe('AI is not available right now. AI HR has not set up the AI service for this installation.');
    // An incomplete OpenRouter operator account is unavailable too; it never falls back to another key.
    vi.stubEnv('OPENROUTER_API_KEY',OPERATOR_KEY);vi.stubEnv('ANTHROPIC_API_KEY','fictional-operator-anthropic-key');
    expect(await withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx,'pay_rule_draft'))).toBeNull();
    expect(await isAiConfigured(ctx)).toBe(false);
    for(const provider of ['anthropic','openai','google','openrouter'] as const)expect(spies.generate[provider]).not.toHaveBeenCalled();
    for(const spy of spies.validate)expect(spy).not.toHaveBeenCalled();
    expect(await runs(a)).toEqual([]);
  });

  it('treats any OpenRouter setting as choosing OpenRouter: without a complete OpenRouter account AI is unavailable, never a direct key',async()=>{
    const ctx=await group(a),spies=adapters();
    const anthropic='fictional-operator-anthropic-key';
    const cases:readonly Readonly<Record<string,string>>[]=[
      // Review case: model and approved list set, the OpenRouter key missing, an old Anthropic key still on the server.
      {AI_OPENROUTER_MODEL:'fictional/operator-model',AI_OPENROUTER_ALLOWED_PROVIDERS:'approved-a',ANTHROPIC_API_KEY:anthropic},
      // Partly set OpenRouter configurations next to a direct key.
      {AI_OPENROUTER_SORT:'price',OPENAI_API_KEY:'fictional-operator-openai-key'},
      {AI_OPENROUTER_ALLOW_FALLBACKS:'false',GOOGLE_API_KEY:'fictional-operator-google-key',AI_OPERATOR_ZDR_ATTESTED_PROVIDER:'google'},
      {OPENROUTER_API_KEY:OPERATOR_KEY,AI_OPENROUTER_ALLOWED_PROVIDERS:'approved-a',ANTHROPIC_API_KEY:anthropic},
      {OPENROUTER_API_KEY:OPERATOR_KEY,AI_OPENROUTER_MODEL:'fictional/operator-model',AI_OPENROUTER_ALLOWED_PROVIDERS:'approved-a',AI_OPENROUTER_ALLOW_FALLBACKS:'sometimes',ANTHROPIC_API_KEY:anthropic},
    ];
    for(const settings of cases){
      clearOperatorAiAccount();for(const[name,value] of Object.entries(settings))vi.stubEnv(name,value);
      const label=Object.keys(settings).join('+');
      expect(envFallbackConfig(),label).toBeNull();
      expect(await isAiConfigured(ctx),label).toBe(false);
      expect(operatorChatAvailable(),label).toBe(false);
      expect(await withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx,'pay_rule_draft')),label).toBeNull();
      expect(await getAiConfigView(ctx),label).toEqual({operator:null,legacyKeyStored:false});
    }
    // Control: with no OpenRouter setting at all, the direct key is the operator account; chat needs AI HR's attestation.
    clearOperatorAiAccount();vi.stubEnv('ANTHROPIC_API_KEY',anthropic);
    expect(envFallbackConfig()).toMatchObject({provider:'anthropic',apiKey:anthropic});
    expect(operatorChatAvailable()).toBe(false);
    vi.stubEnv('AI_OPERATOR_ZDR_ATTESTED_PROVIDER','anthropic');
    expect(operatorChatAvailable()).toBe(true);
    expect((await getAiConfigView(ctx)).operator).toMatchObject({provider:'anthropic',chatAvailable:true});
    // A complete OpenRouter account wins over a direct key and runs the chat without an attestation.
    operatorOpenRouter();vi.stubEnv('ANTHROPIC_API_KEY',anthropic);
    expect(envFallbackConfig()).toMatchObject({provider:'openrouter',apiKey:OPERATOR_KEY});
    expect(operatorChatAvailable()).toBe(true);
    for(const provider of ['anthropic','openai','google','openrouter'] as const)expect(spies.generate[provider]).not.toHaveBeenCalled();
    expect(await runs(a)).toEqual([]);
  });

  it('keeps each company’s own switch, allowance and USD spend limit: they refuse that company only',async()=>{
    operatorOpenRouter();
    const ctxA=await group(a),ctxB=await group(b),spies=adapters();
    const draft=async(ctx:SessionContext,text:string)=>generateDraft((await withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx,'pay_rule_draft')))!,draftArgs(text));
    // Allowance: one request a day for the first company; the second company is not affected.
    await setAiFeatureCap(ctxA,{feature:'pay_rule_draft',dailyRequests:1,monthlyTokens:null});
    expect(await draft(ctxA,'Synthetic first company text')).toBe('Fictional operator draft');
    await expect(draft(ctxA,'Synthetic first company text')).rejects.toMatchObject({name:'AiAllowanceError',reason:'daily_limit'});
    expect(spies.generate.openrouter).toHaveBeenCalledOnce();
    expect(await draft(ctxB,'Synthetic second company text')).toBe('Fictional operator draft');
    expect(spies.generate.openrouter).toHaveBeenCalledTimes(2);
    // Switch: the first company turns the feature off.
    await setAiFeatureCap(ctxA,{feature:'pay_rule_draft',dailyRequests:null,monthlyTokens:null});
    await setAiFeature(ctxA,'pay_rule_draft',false);
    await expect(draft(ctxA,'Synthetic first company text')).rejects.toMatchObject({name:'AiAllowanceError',reason:'paused'});
    expect(await draft(ctxB,'Synthetic second company text')).toBe('Fictional operator draft');
    expect(spies.generate.openrouter).toHaveBeenCalledTimes(3);
    // USD spend limit: a monthly limit of zero stops the first company before any provider call.
    await setAiFeature(ctxA,'pay_rule_draft',true);
    await setAiSpendBudget(ctxA,{kind:'tenant',monthlyUsd:'0',rootUsd:''});
    await expect(draft(ctxA,'Synthetic first company text')).rejects.toThrow();
    expect(await draft(ctxB,'Synthetic second company text')).toBe('Fictional operator draft');
    expect(spies.generate.openrouter).toHaveBeenCalledTimes(4);
    expect((await runs(a)).filter(run=>run.state==='completed')).toHaveLength(1);
    expect((await runs(b)).filter(run=>run.state==='completed')).toHaveLength(3);
  });

  it('records two companies’ spend on the shared account separately, each with its own reported cost',async()=>{
    operatorOpenRouter();
    const ctxA=await group(a),ctxB=await group(b),spies=adapters();
    const draft=async(ctx:SessionContext,text:string)=>generateDraft((await withTenant(ctx,tx=>resolveActiveAiConfig(tx,ctx,'pay_rule_draft')))!,draftArgs(text));
    await draft(ctxA,'Synthetic first company text');await draft(ctxA,'Synthetic first company text');await draft(ctxB,'Synthetic second company text');
    // Both companies used the one operator account.
    expect(spies.generate.openrouter.mock.calls.map(call=>(call[0] as {apiKey:string}).apiKey)).toEqual([OPERATOR_KEY,OPERATOR_KEY,OPERATOR_KEY]);
    const first=await runs(a),second=await runs(b);
    expect(first).toHaveLength(2);expect(second).toHaveLength(1);
    for(const run of first)expect(run).toMatchObject({provider:'openrouter',model:'fictional/operator-model',state:'completed',userId:a.adminUserId,actualTokens:11,openrouterAccountCostCredits:'0.25'});
    expect(second[0]).toMatchObject({provider:'openrouter',model:'fictional/operator-model',state:'completed',userId:b.adminUserId,actualTokens:11,openrouterAccountCostCredits:'0.5'});
    // Each company reads only its own spend record.
    expect((await withTenant(ctxA,tx=>tx.select({tenantId:aiModelRun.tenantId}).from(aiModelRun))).map(row=>row.tenantId)).toEqual([a.tenantId,a.tenantId]);
    expect((await withTenant(ctxB,tx=>tx.select({tenantId:aiModelRun.tenantId}).from(aiModelRun))).map(row=>row.tenantId)).toEqual([b.tenantId]);
  });
});

/** Coordinator ruling 2: a reviewed USD spend profile is fingerprinted with the account key, and that binding is kept.
 * A company with a USD limit whose profile was registered for its old stored key is REFUSED on the operator account
 * (never silently allowed) until the profile is re-registered for the operator account. Fixture shape as in
 * ai-reviewed-metered-carrier-db: fictional release-owned records and mocked HTTP only. */
describe('AI-native S8: a USD-limited company needs its spend profile re-registered',()=>{
  const model='fictional/reviewed-metered',endpoint='fictional/exact-endpoint',secret='ab'.repeat(32),signer='fictional-s8-reviewed-signer',reserved='14208000';
  const providerOptions={version:1 as const,routing:{allowedProviders:[endpoint],allowFallbacks:false,sort:'latency' as const}};
  const args={system:'Synthetic review only',prompt:'Synthetic fixed question',maxTokens:64,timeoutMs:1000};
  let ctx:SessionContext;
  beforeEach(async()=>{
    const[installed]=await owner.db.execute<{ready:boolean}>(sql`select to_regprocedure('app.ai_spend_reviewed_metered_carrier(text,text,text,text,text,text,text)') is not null as ready`);expect(installed.ready).toBe(true);
    vi.stubEnv('AI_SPEND_RECEIPT_KEY_ID',signer);vi.stubEnv('AI_SPEND_RECEIPT_SIGNING_KEY',secret);
    await setModule(a.tenantId,'assistant','active');ctx=await group(a);await grantAssistant(ctx,{appUserId:a.adminUserId});
    stubOperatorAiAccount({provider:'openrouter',model,apiKey:OPERATOR_KEY,allowedProviders:[endpoint],allowFallbacks:false,sort:'latency'});
    await owner.db.execute(sql`insert into app.ai_spend_budget(tenant_id,scope_key,kind,monthly_nanos,root_nanos,updated_by) values(${a.tenantId}::uuid,'tenant','tenant',1000000000,1000000000,${ctx.userId}::uuid)`);
    await owner.db.execute(sql`insert into app.ai_spend_receipt_verifier(key_id,secret,valid_from) values(${signer},decode(${secret},'hex'),now()-interval '1 minute') on conflict(key_id) do update set secret=excluded.secret,enabled=true,valid_from=excluded.valid_from,retired_at=null`);
  });
  async function register(configurationDigest:string){
    const capabilityDigest=createHash('sha256').update('FICTIONAL-TEST-ONLY:'+configurationDigest+randomUUID()).digest('hex');
    const reviewedAt=new Date(Date.now()-60000).toISOString(),expiresAt=new Date(Date.now()+3600000).toISOString();
    await owner.db.execute(sql`insert into app.ai_spend_capability(digest,provider,model,operation,max_request_nanos,source_digest,verified_at,expires_at,semantics) values(${capabilityDigest},'openrouter',${model},'draft',${reserved}::bigint,${FIXED_METERED_CARRIER_SOURCE_DIGEST},${reviewedAt}::timestamptz,${expiresAt}::timestamptz,'complete_inference_usd_ceiling_v1')`);
    const invariants=JSON.stringify(Object.fromEntries(FIXED_METERED_INVARIANTS.map(name=>[name,true])));
    await owner.db.execute(sql`insert into app.ai_spend_reviewed_metered_carrier_catalog(capability_digest,tenant_id,carrier,configuration_digest,model,operation,endpoint_slug,native_context_tokens,completion_tokens,prompt_usd_per_million,completion_usd_per_million,native_contract_digest,endpoint_revision_digest,documentation_digest,source_digest,workspace_control_digest,review_evidence_digest,independent_evidence_digest,invariants,reviewed_at,expires_at)
      values(${capabilityDigest},${a.tenantId}::uuid,'openrouter_fixed_metered_text_v1',${configurationDigest},${model},'draft',${endpoint},4096,128,3,15,${'e'.repeat(64)},${'f'.repeat(64)},${'1'.repeat(64)},${FIXED_METERED_CARRIER_SOURCE_DIGEST},${'b'.repeat(64)},${'c'.repeat(64)},${'d'.repeat(64)},${invariants}::jsonb,${reviewedAt}::timestamptz,${expiresAt}::timestamptz)`);
    return capabilityDigest;
  }
  function transport(){
    const fetcher=vi.fn<typeof fetch>().mockImplementation(async(_url,init)=>new Response(init?.method==='POST'?`{"id":"gen-s8-fixture","model":"${model}","choices":[{"index":0,"finish_reason":"stop","message":{"role":"assistant","content":"Synthetic answer"}}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2,"cost":0.001}}`:`{"data":{"id":"gen-s8-fixture","model":"${model}","is_byok":false,"streamed":false,"total_cost":0.001}}`,{headers:{'content-type':'application/json'}}));
    const adapter=createOpenRouterAdapter(fetcher);vi.spyOn(openrouterAdapter,'generate').mockImplementation((configuration,input)=>adapter.generate(configuration,input));return fetcher;
  }
  const configuration=()=>withTenant(ctx,async tx=>{
    const snapshot=await resolveAiProviderSnapshotTx(tx,ctx);if(!snapshot)throw Error('Expected the fictional operator account');
    const[row]=await tx.execute<{root:string}>(sql`select app.ai_spend_task_issue('hr_assistant','assistant_question',null::uuid,'question') as root`);
    return bindStrictAiSpendRoot(governedAiConfig(ctx,snapshot,'hr_assistant'),{rootTaskId:row.root,kind:'agent'});
  });
  const reservations=()=>owner.db.execute<{capability:string;state:string}>(sql`select capability_digest as capability,state from app.ai_spend_reservation where tenant_id=${a.tenantId}::uuid`);

  it('is refused on a profile registered for the company’s old key, then admitted once re-registered for the operator account',async()=>{
    const fetcher=transport();
    // Registered before S8, for the company's own stored key: same model and routes, different key.
    await register(aiSpendConfigurationDigest({provider:'openrouter',model,apiKey:STORED_KEY,providerOptions}));
    await expect(generateDraft(await configuration(),args)).rejects.toThrow('The current reviewed AI spend capability could not be confirmed.');
    expect(fetcher).not.toHaveBeenCalled();expect(await reservations()).toEqual([]);
    expect((await runs(a)).filter(run=>run.state==='completed')).toEqual([]);
    // Release step: re-register the profile for the operator account (digest computed from the server settings).
    const operatorDigest=aiSpendConfigurationDigest({provider:'openrouter',model,apiKey:OPERATOR_KEY,providerOptions});
    const capability=await register(operatorDigest);
    expect(await generateDraft(await configuration(),args)).toBe('Synthetic answer');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await reservations()).toEqual([{capability,state:'confirmed'}]);
  });
});
