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

/** Authored UNRUN: real app-role admission/settlement with mocked HTTP only; no live provider or activation. */
import {eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {aiModelRun} from '../db/schema';
import {resolveActiveAiConfig} from '../core/ai-config';
import {generateDraft,converse} from '../lib/ai';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {stubOperatorAiAccount} from './helpers/operator-ai-account';
let b:Base;
beforeAll(migrateTestDb);beforeEach(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-accounting-secret-01234567890123456789');await resetDb();b=await seedBase();});afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});afterAll(closeAll);
const group=():SessionContext=>({...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]});
const reported={prompt_tokens:10,completion_tokens:3,total_tokens:13,prompt_tokens_details:{cached_tokens:2}};
// AI-native S8: AI HR's operator account (server configuration), not a stored company key.
async function fictionalActive(){stubOperatorAiAccount({provider:'openrouter',model:'fictional/model',apiKey:'fictional-accounting-key',allowedProviders:['approved-a']});const cfg=await withTenant(group(),tx=>resolveActiveAiConfig(tx,group(),'pay_rule_draft'));if(!cfg)throw Error('Missing fictional configuration');return cfg;}
it.each(['draft','conversation'] as const)('settles one actual %s failed admission after a complete charged-but-invalid HTTP200 body',async operation=>{const cfg=await fictionalActive(),fetcher=vi.fn(async()=>new Response(JSON.stringify({error:{message:'PRIVATE upstream body'},usage:{...reported,cost:0.125}}),{headers:{'content-type':'application/json'}}));vi.stubGlobal('fetch',fetcher);const call=operation==='draft'?generateDraft(cfg,{system:'Synthetic',prompt:'Synthetic'}):converse(cfg,{system:['Synthetic'],turns:[{role:'user',content:'Synthetic'}],tools:[]});await expect(call).rejects.toThrow('AI provider response unavailable.');expect(fetcher).toHaveBeenCalledOnce();const rows=await owner.db.select().from(aiModelRun).where(eq(aiModelRun.tenantId,b.tenantId));expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({state:'failed',actualTokens:13,reportedInputTokens:8,reportedOutputTokens:3,reportedCachedInputTokens:2,openrouterAccountCostCredits:'0.125',providerObservationStatus:'reported'});expect(rows[0].observedRoundTripMs).toBeGreaterThanOrEqual(0);expect(JSON.stringify(rows)).not.toMatch(/PRIVATE|fictional-accounting-key|Synthetic/);});
it.each(['known-zero','cost-only','non2xx','invalid-json'] as const)('durably distinguishes %s on a failed conversation without fabricating token/cost zero',async mode=>{const cfg=await fictionalActive(),fetcher=vi.fn(async()=>new Response(mode==='invalid-json'?'{':JSON.stringify({choices:[],error:{message:'PRIVATE'},usage:mode==='known-zero'?{...reported,cost:0}:mode==='cost-only'?{cost:0.5}:{...reported,cost:999}}),{status:mode==='non2xx'?503:200,headers:{'content-type':'application/json'}}));vi.stubGlobal('fetch',fetcher);await expect(converse(cfg,{system:['Synthetic'],turns:[{role:'user',content:'Synthetic'}],tools:[]})).rejects.toThrow();expect(fetcher).toHaveBeenCalledOnce();const rows=await owner.db.select().from(aiModelRun).where(eq(aiModelRun.tenantId,b.tenantId));expect(rows).toHaveLength(1);if(mode==='known-zero')expect(rows[0]).toMatchObject({state:'failed',actualTokens:13,reportedInputTokens:8,openrouterAccountCostCredits:'0',providerObservationStatus:'reported'});else if(mode==='cost-only')expect(rows[0]).toMatchObject({state:'failed',actualTokens:null,reportedInputTokens:null,reportedOutputTokens:null,reportedCachedInputTokens:null,openrouterAccountCostCredits:'0.5',providerObservationStatus:'reported'});else expect(rows[0]).toMatchObject({state:'failed',actualTokens:null,reportedInputTokens:null,openrouterAccountCostCredits:null,observedRoundTripMs:null,providerObservationStatus:'missing'});});
// AI-native S8: the candidate-evaluation observation case is retired with company provider evaluation (evaluateProviderCandidate is unavailable).
