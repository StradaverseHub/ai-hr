import {fixtureOpenRouterTransport as createOpenRouterTransport} from './helpers/provider-egress-fixture';
/** AI-native S5 — the streamed reviewed carrier profile. A streamed request is admitted only under a record reviewed for
 * streamed delivery (its own source digest), and a whole one only under the unchanged whole-delivery digest. Fictional
 * control records and mocked HTTP only: this certifies no real model, endpoint, price or workspace. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {captureReviewedMeteredCarrier,currentReviewedMeteredEnvelope,FIXED_METERED_CARRIER_SOURCE_DIGEST,FIXED_METERED_INVARIANTS,FIXED_METERED_STREAM_CARRIER_SOURCE_DIGEST,issueReviewedMeteredProof,streamedMeteredCarrier,withReviewedMeteredDispatch} from '../lib/ai/providers/openrouter-fixed-metered-carrier';
import {captureReviewedFreeCarrier,currentReviewedFreeEnvelope,FIXED_FREE_CARRIER_SOURCE_DIGEST,FIXED_FREE_INVARIANTS,issueReviewedFreeProof} from '../lib/ai/providers/openrouter-fixed-free-carrier';
import {aiSpendConfigurationDigest} from '../lib/ai/spend-receipt';
import {conversationInputDigest} from '../lib/ai/conversation-input';
import type {ConverseArgs,ResolvedAiConfig} from '../lib/ai/types';

const cfg:ResolvedAiConfig={provider:'openrouter',model:'fictional/model',apiKey:'fictional-key',providerOptions:{version:1,routing:{allowedProviders:['fictional/endpoint'],allowFallbacks:false,sort:'latency'}}};
const args:ConverseArgs={system:['Synthetic only'],turns:[{role:'user',content:'Synthetic question'}],tools:[],maxTokens:64,timeoutMs:1000};
const meter={semantics:'all_native_input_and_all_generated_output_v1' as const,nativeContextTokens:4096,completionTokens:128,promptUsdPerMillion:3,completionUsdPerMillion:15,nativeContractDigest:'e'.repeat(64),endpointRevisionDigest:'f'.repeat(64),documentationDigest:'1'.repeat(64)};
const record=(sourceDigest:string,operation:'draft'|'conversation'='conversation')=>({carrier:'openrouter_fixed_metered_text_v1',meterContract:meter,capabilityDigest:'a'.repeat(64),sourceDigest,configurationDigest:aiSpendConfigurationDigest(cfg),model:cfg.model,operation,endpointSlug:'fictional/endpoint',workspaceControlDigest:'b'.repeat(64),reviewEvidenceDigest:'c'.repeat(64),independentEvidenceDigest:'d'.repeat(64),expiresAt:new Date(Date.now()+60000).toISOString(),invariants:Object.fromEntries(FIXED_METERED_INVARIANTS.map(key=>[key,true]))});
const request=(delivery?:'stream')=>Object.freeze({operation:'conversation' as const,reservedTokens:100,inputDigest:conversationInputDigest(args),...(delivery?{delivery}:{})});
const route=()=>({model:cfg.model,apiKey:cfg.apiKey,routing:(cfg.providerOptions as {routing:unknown}).routing});
const streamBody=()=>new Response(['{"id":"gen-fictional","model":"fictional/model","choices":[{"index":0,"delta":{"role":"assistant","content":"Synthetic"},"finish_reason":"stop"}]}',
 '{"id":"gen-fictional","model":"fictional/model","choices":[{"index":0,"delta":{"content":""},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2,"prompt_tokens_details":{"cached_tokens":0},"cost":0}}','[DONE]'].map(event=>'data: '+event+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}});
const wholeBody=()=>new Response(JSON.stringify({id:'gen-fictional',model:cfg.model,choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'Synthetic'}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2,cost:0}}),{headers:{'content-type':'application/json'}});
beforeEach(()=>{vi.stubEnv('AI_SPEND_RECEIPT_KEY_ID','');vi.stubEnv('AI_SPEND_RECEIPT_SIGNING_KEY','');});afterEach(()=>vi.unstubAllEnvs());

describe('the streamed reviewed carrier profile',()=>{
 it('is a separate source digest that leaves the whole-delivery digest unchanged, for conversations only',()=>{
  expect(FIXED_METERED_STREAM_CARRIER_SOURCE_DIGEST).toMatch(/^[a-f0-9]{64}$/);expect(FIXED_METERED_STREAM_CARRIER_SOURCE_DIGEST).not.toBe(FIXED_METERED_CARRIER_SOURCE_DIGEST);
  expect(streamedMeteredCarrier(captureReviewedMeteredCarrier(record(FIXED_METERED_STREAM_CARRIER_SOURCE_DIGEST)))).toBe(true);
  expect(streamedMeteredCarrier(captureReviewedMeteredCarrier(record(FIXED_METERED_CARRIER_SOURCE_DIGEST,'draft')))).toBe(false);
  expect(()=>captureReviewedMeteredCarrier(record(FIXED_METERED_STREAM_CARRIER_SOURCE_DIGEST,'draft'))).toThrow();
 });
 it('certifies a request only for the delivery its record was reviewed for',()=>{
  const streamed=captureReviewedMeteredCarrier(record(FIXED_METERED_STREAM_CARRIER_SOURCE_DIGEST)),whole=captureReviewedMeteredCarrier(record(FIXED_METERED_CARRIER_SOURCE_DIGEST));
  for(const [profile,req] of [[streamed,request()],[whole,request('stream')]] as const){const proof=issueReviewedMeteredProof(profile,cfg,req);expect(()=>currentReviewedMeteredEnvelope(cfg,req,proof)).toThrow();}
  for(const [profile,req] of [[streamed,request('stream')],[whole,request()]] as const){const proof=issueReviewedMeteredProof(profile,cfg,req);expect(currentReviewedMeteredEnvelope(cfg,req,proof)).toMatchObject({reservedNanos:'14208000'});}
 });
 it('sends one streamed POST under the streamed profile and refuses a whole body there before HTTP',async()=>{
  const req=request('stream'),proof=issueReviewedMeteredProof(captureReviewedMeteredCarrier(record(FIXED_METERED_STREAM_CARRIER_SOURCE_DIGEST)),cfg,req);currentReviewedMeteredEnvelope(cfg,req,proof);
  const fetcher=vi.fn<typeof fetch>().mockResolvedValue(streamBody());
  const result=await withReviewedMeteredDispatch(proof,cfg,req,()=>createOpenRouterTransport(fetcher)(route(),args,undefined,undefined,{onEvent:()=>{}}));
  expect(result.completion.text).toBe('Synthetic');expect(fetcher).toHaveBeenCalledTimes(1);
  const body=JSON.parse(String(fetcher.mock.calls[0][1]?.body));expect(body.stream).toBe(true);expect(body.provider).toMatchObject({only:['fictional/endpoint'],max_price:{prompt:3,completion:15,request:0}});
  const second=request('stream'),again=issueReviewedMeteredProof(captureReviewedMeteredCarrier(record(FIXED_METERED_STREAM_CARRIER_SOURCE_DIGEST)),cfg,second);currentReviewedMeteredEnvelope(cfg,second,again);
  const refused=vi.fn<typeof fetch>().mockResolvedValue(wholeBody());
  await expect(withReviewedMeteredDispatch(again,cfg,second,()=>createOpenRouterTransport(refused)(route(),args))).rejects.toThrow();expect(refused).not.toHaveBeenCalled();
 });
 it('refuses a streamed body under the whole-delivery profile before HTTP',async()=>{
  const req=request(),proof=issueReviewedMeteredProof(captureReviewedMeteredCarrier(record(FIXED_METERED_CARRIER_SOURCE_DIGEST)),cfg,req);currentReviewedMeteredEnvelope(cfg,req,proof);
  const fetcher=vi.fn<typeof fetch>().mockResolvedValue(streamBody());
  await expect(withReviewedMeteredDispatch(proof,cfg,req,()=>createOpenRouterTransport(fetcher)(route(),args,undefined,undefined,{onEvent:()=>{}}))).rejects.toThrow();expect(fetcher).not.toHaveBeenCalled();
 });
 it('has no streamed free profile: a streamed request under the free carrier is refused',()=>{
  const free={...cfg,model:'fictional/model:free'},profile=captureReviewedFreeCarrier({capabilityDigest:'a'.repeat(64),sourceDigest:FIXED_FREE_CARRIER_SOURCE_DIGEST,configurationDigest:aiSpendConfigurationDigest(free),model:free.model,operation:'conversation',endpointSlug:'fictional/endpoint',workspaceControlDigest:'b'.repeat(64),reviewEvidenceDigest:'c'.repeat(64),independentEvidenceDigest:'d'.repeat(64),expiresAt:new Date(Date.now()+60000).toISOString(),invariants:Object.fromEntries(FIXED_FREE_INVARIANTS.map(key=>[key,true]))});
  const streamed=request('stream'),proof=issueReviewedFreeProof(profile,free,streamed);expect(()=>currentReviewedFreeEnvelope(free,streamed,proof)).toThrow();
  const whole=request(),wholeProof=issueReviewedFreeProof(profile,free,whole);expect(currentReviewedFreeEnvelope(free,whole,wholeProof)).toMatchObject({reservedNanos:'1'});
 });
});
