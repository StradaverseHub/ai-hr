/** Authored UNRUN; coordinated spend draft required. Fictional fixed-total transport capability
 * isolates ledger acceptance. These tests DO NOT establish any real provider price ceiling. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {grantAssistant} from '../core/assistant-grant';
import {setAiSpendBudget,aiSpendStatusTx} from '../core/ai-spend-management';
import {installSyntheticSpendCapability} from './ai-spend-fixture';
import {adminCtx,closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
let b:Base,ctx:SessionContext,root:string,fixture:Awaited<ReturnType<typeof installSyntheticSpendCapability>>;
/** Spend administration is GROUP-admin only at every layer: setAiSpendBudget/aiSpendStatusTx check isGroupAdmin
 * (grants), the Control Tower page only renders it for a group admin, and app.ai_spend_budget_save/ai_spend_status
 * require app.is_group_admin(). A real group-wide hr_admin session carries that grant; a roles-only context does not. */
const groupAdmin=(base:Base):SessionContext=>({...adminCtx(base),grants:[{role:'hr_admin',companyId:null}]});
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>{fixture?.restore();vi.restoreAllMocks();vi.unstubAllEnvs();});
beforeEach(async()=>{await resetDb();b=await seedBase();vi.stubEnv('AI_CONFIG_SECRET','fictional-spend-ledger-key');
 // AI-native S8: no saved company candidate exists to serve as the root. The source root is one native Assistant task
 // (the operator account serves it); the allocation ledger itself is unchanged.
 await setModule(b.tenantId,'assistant','active');ctx={...await entitledCtx(b,['hr_admin']),grants:[{role:'hr_admin',companyId:null}]};await grantAssistant(ctx,{appUserId:b.adminUserId});
 root=await withTenant(ctx,async tx=>(await tx.execute<{root:string}>(sql`select app.ai_spend_task_issue('hr_assistant','assistant_question',null::uuid,'question') as root`))[0].root);fixture=await installSyntheticSpendCapability(ctx,{provider:'openrouter',model:'fictional/model',reservedNanos:'1000000',monthlyNanos:'1000000',rootNanos:'1000000'});
});
async function reserve(options:{root?:string;digest?:string;kind?:'agent'|'evaluation';lateFailure?:boolean}={}){return withTenant(ctx,async tx=>{
 const[r]=await tx.execute<{run_id:string}>(sql`select * from app.ai_admit('hr_assistant','draft','openrouter','fictional/model',32)`);
 await tx.execute(sql`select app.ai_spend_reserve(${r.run_id}::uuid,${options.root??root}::uuid,${options.kind??'agent'},${options.digest??fixture.digest},${'a'.repeat(64)},1000000::bigint,${'c'.repeat(64)})`);
 if(options.lateFailure)throw Error('Fictional later admission persistence failure');return r.run_id;
});}
const rows=()=>owner.db.execute<{run_id:string;reserved_nanos:string;confirmed_nanos:string|null;state:string}>(sql`select run_id,reserved_nanos::text,confirmed_nanos::text,state from app.ai_spend_reservation where tenant_id=${b.tenantId}::uuid`);
describe('actual app-role USD allocation ledger',()=>{
 it('serializes competing actual admissions so only one consumes the last allocation',async()=>{const outcomes=await Promise.allSettled([reserve(),reserve()]);expect(outcomes.filter(row=>row.status==='fulfilled')).toHaveLength(1);expect(outcomes.filter(row=>row.status==='rejected')).toHaveLength(1);expect(await rows()).toMatchObject([{reserved_nanos:'1000000',confirmed_nanos:null,state:'held'}]);const[r]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from ai_model_run where tenant_id=${b.tenantId}::uuid`);expect(r.n).toBe(1);});
 it('rolls the original token admission and monetary reservation back after a later failure, then permits explicit retry',async()=>{await expect(reserve({lateFailure:true})).rejects.toThrow('Fictional later');expect(await rows()).toEqual([]);expect(await reserve()).toMatch(/^[a-f0-9-]+$/);});
 it('keeps unknown cost held after failed token settlement and across month boundaries',async()=>{const id=await reserve();await withTenant(ctx,async tx=>{await tx.execute(sql`select app.ai_settle(${id}::uuid,false,null)`);await tx.execute(sql`select app.ai_spend_settle(${id}::uuid,null)`);});await owner.db.execute(sql`update app.ai_spend_reservation set created_at='2020-01-01' where run_id=${id}::uuid`);await expect(reserve()).rejects.toThrow();expect(await rows()).toMatchObject([{state:'held',confirmed_nanos:null}]);await expect(withTenant(ctx,tx=>tx.execute(sql`select app.ai_spend_settle(${id}::uuid,0)`))).rejects.toThrow();});
 it('lifetime root exposure survives settlement and month rollover; changing a random posted root cannot reset it',async()=>{const id=await reserve();await owner.db.execute(sql`select app._ai_spend_confirm_verified_receipt(${id}::uuid,1000000)`);await owner.db.execute(sql`update app.ai_spend_reservation set created_at='2020-01-01' where run_id=${id}::uuid`);await expect(reserve()).rejects.toThrow();await expect(reserve({root:randomUUID()})).rejects.toThrow();expect(await rows()).toHaveLength(1);});
 it('shares one lifetime allowance between repeated uses of the same persisted source root; an evaluation claim on a task root is refused',async()=>{
  // AI-native S8: provider evaluation roots are retired, so a native task root admits only agent use.
  await setAiSpendBudget(ctx,{kind:'tenant',monthlyUsd:'0.002',rootUsd:'0.002'});await reserve();await expect(reserve({kind:'evaluation'})).rejects.toThrow();expect(await rows()).toHaveLength(1);await reserve();expect(await rows()).toHaveLength(2);await expect(reserve()).rejects.toThrow();const[rootRow]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from app.ai_spend_root where tenant_id=${b.tenantId}::uuid and root_id=${root}::uuid`);expect(rootRow.n).toBe(1);});
 it('rejects uncertified, expired and arbitrary caller price assertions without preserving partial admission',async()=>{await expect(reserve({digest:'0'.repeat(64)})).rejects.toThrow();await owner.db.execute(sql`update app.ai_spend_capability set verified_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where digest=${fixture.digest}`);await expect(reserve()).rejects.toThrow();expect(await rows()).toEqual([]);});
 it('a verified-owner breach preserves actual amount and pauses strict admission; app cannot mint a zero receipt or read private targets',async()=>{const id=await reserve();await owner.db.execute(sql`select app._ai_spend_confirm_verified_receipt(${id}::uuid,1000001)`);expect(await rows()).toMatchObject([{state:'breach',confirmed_nanos:'1000001'}]);await setAiSpendBudget(ctx,{kind:'tenant',monthlyUsd:'100',rootUsd:'100'});await expect(reserve()).rejects.toThrow();await expect(withTenant(ctx,tx=>tx.execute(sql`select app._ai_spend_confirm_verified_receipt(${id}::uuid,0)`))).rejects.toThrow();await expect(withTenant(ctx,tx=>tx.execute(sql`select * from app.ai_spend_capability`))).rejects.toThrow();});
 it('administration changes allocations only and preserves null confirmed cost versus actual held allocation',async()=>{await setAiSpendBudget(ctx,{kind:'tenant',monthlyUsd:'1.000000001',rootUsd:'0.000000001'});const status=await withTenant(ctx,tx=>aiSpendStatusTx(tx,ctx));expect(status).toMatchObject({certifiedLiveRoutes:0,heldNanos:'0',confirmedNanos:null,budgets:[{monthlyNanos:'1000000001',rootNanos:'1'}]});await expect(reserve()).rejects.toThrow();const other=groupAdmin(await seedBase());expect(await withTenant(other,tx=>aiSpendStatusTx(tx,other))).toMatchObject({budgets:[],heldNanos:'0',confirmedNanos:null});});
});
