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

/** Authored UNRUN. Actual app-role admission/settlement, no provider request or reported capability proof. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {aiModelRun} from '../db/schema';
import {resolveActiveAiConfig} from '../core/ai-config';
import {generateDraft,converse} from '../lib/ai';
import {openrouterAdapter} from '../lib/ai/providers/openrouter';
import {hireEmployee} from '../core/org';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {stubOperatorAiAccount} from './helpers/operator-ai-account';
let b:Base;
beforeAll(migrateTestDb);beforeEach(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-accounting-secret-01234567890123456789');await resetDb();b=await seedBase();});afterEach(()=>{vi.unstubAllEnvs();});afterAll(async()=>{await closeAll();vi.unstubAllEnvs();});
const operatorAccount=()=>stubOperatorAiAccount({provider:'openrouter',model:'fictional/model',apiKey:'fictional-accounting-key',allowedProviders:['approved-a']});
const group=():SessionContext=>({...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]});
async function admit(provider='openrouter'){return withTenant(group(),async tx=>{const [row]=await tx.execute<{run_id:string;allowed:boolean}>(sql`select * from app.ai_admit('hr_assistant','draft',${provider},'fictional/model',100,false)`);expect(row.allowed).toBe(true);return row.run_id;});}
const snapshot=async(id:string)=>(await owner.db.select().from(aiModelRun).where(eq(aiModelRun.id,id)))[0];
function settle(tx:Tx,id:string,p:{succeeded?:boolean;tokens:number|null;status:string;input?:number|null;output?:number|null;cached?:number|null;cost?:number|null;elapsed?:number|null}){return tx.execute(sql`select app.ai_settle_observed(${id}::uuid,${p.succeeded??true},${p.tokens}::bigint,${p.status},${p.input??null}::bigint,${p.output??null}::bigint,${p.cached??null}::bigint,${p.cost??null}::numeric,${p.elapsed??null}::double precision)`);}
describe('atomic actual model-run accounting settlement',()=>{
 it('persists explicit zero account credits and exact provider counters once, preserving quota totals',async()=>{const id=await admit();await withTenant(group(),tx=>settle(tx,id,{tokens:13,status:'reported',input:8,output:3,cached:2,cost:0,elapsed:24.5}));const after=await snapshot(id);expect(after).toMatchObject({state:'completed',actualTokens:13,reservedTokens:100,reportedInputTokens:8,reportedOutputTokens:3,reportedCachedInputTokens:2,openrouterAccountCostCredits:'0',observedRoundTripMs:24.5,providerObservationStatus:'reported'});await expect(withTenant(group(),tx=>settle(tx,id,{tokens:13,status:'reported',input:8,output:3,cached:2,cost:50,elapsed:30}))).rejects.toThrow();expect(await snapshot(id)).toEqual(after);});
 it('retains known account charge while usage stays NULL on a failed draft, never replacing unknown usage with zero',async()=>{const id=await admit();await withTenant(group(),tx=>settle(tx,id,{succeeded:false,tokens:null,status:'reported',cost:0.5,elapsed:15}));expect(await snapshot(id)).toMatchObject({state:'failed',actualTokens:null,reportedInputTokens:null,reportedOutputTokens:null,reportedCachedInputTokens:null,openrouterAccountCostCredits:'0.5',observedRoundTripMs:15,providerObservationStatus:'reported'});});
 it.each(['missing','conflicting','invalid'])('stores %s observation as NULL details while preserving canonical pre-dispatch quota zero',async status=>{const id=await admit('openai');await withTenant(group(),tx=>settle(tx,id,{succeeded:false,tokens:0,status}));expect(await snapshot(id)).toMatchObject({actualTokens:0,reportedInputTokens:null,reportedOutputTokens:null,reportedCachedInputTokens:null,openrouterAccountCostCredits:null,observedRoundTripMs:null,providerObservationStatus:status});});
 it('rejects a differently authenticated same-tenant user and a foreign tenant with identical pending state',async()=>{const id=await admit(),before=await snapshot(id),a=await hireEmployee(group(),{person:{fullName:'Fictional Accounting Actor',primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'}),userId=await createAppUser(b.tenantId,a.personId,'hr_admin'),other:SessionContext={tenantId:b.tenantId,userId,personId:a.personId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]};await expect(withTenant(other,tx=>settle(tx,id,{tokens:null,status:'missing'}))).rejects.toThrow();const foreign=await seedBase();await expect(withTenant(adminCtx(foreign),tx=>settle(tx,id,{tokens:null,status:'missing'}))).rejects.toThrow();expect(await snapshot(id)).toEqual(before);});
 it('refuses cross-provider reported cost and inconsistent counters without consuming the pending run',async()=>{const openai=await admit('openai'),before=await snapshot(openai);await expect(withTenant(group(),tx=>settle(tx,openai,{tokens:null,status:'reported',cost:1}))).rejects.toThrow();expect(await snapshot(openai)).toEqual(before);const id=await admit();for(const p of [{tokens:12,status:'reported',input:8,output:3,cached:2},{tokens:0,status:'missing',cost:0},{tokens:1,status:'reported',input:1},{tokens:null,status:'reported',cost:-1}]){const prior=await snapshot(id);await expect(withTenant(group(),tx=>settle(tx,id,p))).rejects.toThrow();expect(await snapshot(id)).toEqual(prior);}});
 it('rolls canonical settlement and all observation fields back together on an outer transaction failure, then permits one retry',async()=>{const id=await admit(),before=await snapshot(id);await expect(withTenant(group(),async tx=>{await settle(tx,id,{tokens:13,status:'reported',input:8,output:3,cached:2,cost:0.125,elapsed:2});throw Error('owned accounting rollback');})).rejects.toThrow('owned accounting rollback');expect(await snapshot(id)).toEqual(before);await withTenant(group(),tx=>settle(tx,id,{tokens:13,status:'reported',input:8,output:3,cached:2,cost:0.125,elapsed:2}));expect((await snapshot(id)).state).toBe('completed');});
 it('adds no direct app-role write privilege and enforces NULL/status constraints for storage owner fixtures',async()=>{const id=await admit(),before=await snapshot(id);await expect(withTenant(group(),tx=>tx.update(aiModelRun).set({openrouterAccountCostCredits:'123'}).where(eq(aiModelRun.id,id)))).rejects.toThrow();expect(await snapshot(id)).toEqual(before);await expect(owner.db.update(aiModelRun).set({openrouterAccountCostCredits:'123',providerObservationStatus:null}).where(eq(aiModelRun.id,id))).rejects.toThrow();expect(await snapshot(id)).toEqual(before);});
 it.each(['completed','charged-failure','unreported-failure'] as const)('wires trusted adapter observation through actual gateway admission and atomic %s settlement',async kind=>{
  // AI-native S8: a fictional operator account (server configuration), not a live key or a stored company key.
  operatorAccount();
  const current=await withTenant(group(),tx=>resolveActiveAiConfig(tx,group(),'pay_rule_draft'));expect(current).not.toBeNull();const caller=vi.fn(),adapter=vi.spyOn(openrouterAdapter,'generate').mockImplementation(async(_cfg,args)=>{
   if(kind==='unreported-failure')throw Error('fictional interruption before terminal response');
   const usage={inputTokens:8,outputTokens:3,cachedInputTokens:2};args.onUsage?.(usage);args.onUsage?.(usage);
   const observation={version:1 as const,provider:'openrouter' as const,accountCostUnit:'openrouter_account_credits' as const,usage,accountCostCredits:0,elapsedMs:12};args.onObservation?.(observation);args.onObservation?.(observation);
   if(kind==='charged-failure')throw Error('fictional charged response refusal');return 'Fictional accepted draft';
  });
  try{const pending=generateDraft(current!,{system:'Synthetic instruction',prompt:'Synthetic text',onObservation:caller});if(kind==='completed')await expect(pending).resolves.toBe('Fictional accepted draft');else await expect(pending).rejects.toThrow();expect(caller).not.toHaveBeenCalled();}finally{adapter.mockRestore();}
  const rows=await owner.db.select().from(aiModelRun).where(eq(aiModelRun.tenantId,b.tenantId));expect(rows).toHaveLength(1);const row=rows[0];if(kind==='unreported-failure')expect(row).toMatchObject({state:'failed',actualTokens:null,providerObservationStatus:'missing',reportedInputTokens:null,openrouterAccountCostCredits:null,observedRoundTripMs:null});else expect(row).toMatchObject({state:kind==='completed'?'completed':'failed',actualTokens:13,reportedInputTokens:8,reportedOutputTokens:3,reportedCachedInputTokens:2,openrouterAccountCostCredits:'0',observedRoundTripMs:12,providerObservationStatus:'reported'});expect(JSON.stringify(row)).not.toContain('fictional-accounting-key');expect(JSON.stringify(row)).not.toContain('Synthetic text');
 });

 it('attaches a trusted conversation observation after strict input capture, never accepts a caller-supplied observation',async()=>{
  operatorAccount();const current=await withTenant(group(),tx=>resolveActiveAiConfig(tx,group(),'pay_rule_draft'));const caller=vi.fn();const adapter=vi.spyOn(openrouterAdapter,'converse').mockImplementation(async(_cfg,args)=>{args.onObservation?.({version:1,provider:'openrouter',accountCostUnit:'openrouter_account_credits',usage:{inputTokens:8,outputTokens:3,cachedInputTokens:2},accountCostCredits:0.25,elapsedMs:4});return{text:'Fictional conversation',toolCalls:[],stop:'end',usage:{inputTokens:8,outputTokens:3,cachedInputTokens:2},usageReported:true};});
  try{await expect(converse(current!,{system:['Synthetic instruction'],turns:[{role:'user',content:'Synthetic text'}],tools:[],onObservation:caller})).rejects.toThrow();expect(adapter).not.toHaveBeenCalled();await expect(converse(current!,{system:['Synthetic instruction'],turns:[{role:'user',content:'Synthetic text'}],tools:[]})).resolves.toMatchObject({text:'Fictional conversation'});}finally{adapter.mockRestore();}expect(caller).not.toHaveBeenCalled();const rows=await owner.db.select().from(aiModelRun).where(eq(aiModelRun.tenantId,b.tenantId));expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({operation:'conversation',state:'completed',actualTokens:13,reportedInputTokens:8,reportedOutputTokens:3,reportedCachedInputTokens:2,openrouterAccountCostCredits:'0.25',observedRoundTripMs:4,providerObservationStatus:'reported'});
 });

});
