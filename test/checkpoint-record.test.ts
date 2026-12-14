/** AI-native rebuild, slice S3a part 1 — the review record (migration 9510): tenant and company isolation and every
 * reader, the application role's lack of any table access, one statement per reader, person erasure, and the retention
 * tick (the runner, SKIP LOCKED, and a restricted owner under forced row security). Fictional people only. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {pgSqlState} from '../lib/db-error';
import {erasePersonPii} from '../core/pdpa';
import {confirmChange,prepareChange,type ChangeRun} from '../core/checkpoint/path';
import {
 adminChangeReviewsTx,changeReviewCardTx,changeReviewsToApproveTx,myChangeReviewsTx,nominateChangeReviewTx,type ChangeReviewPage,
} from '../core/checkpoint/record';
import {CHANGE_REVIEW_MAINTAINED_RELATIONS,retireExpiredChangeReviewsTx} from '../core/checkpoint/expiry';
import {runAiRetentionTick} from '../scripts/ai-retention-runner';
import {closeAll,migrateTestDb,owner,resetDb} from './harness';
import {observeStatements} from './helpers/statement-observer';
import {
 ageReview,agentCtx,checkpointWorld,knobs,mandate,personRun,signal,storedReview,testOwner,testServer,
 type CheckpointWorld,type OwnerKnobs,type Person,
} from './helpers/checkpoint-fixture';

let world:CheckpointWorld;
let k:OwnerKnobs;
beforeAll(migrateTestDb);
afterAll(closeAll);
afterEach(()=>vi.unstubAllEnvs());
beforeEach(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-change-review-storage-master-passphrase-12345');
 await resetDb();world=await checkpointWorld();k=knobs(world);
});

const ids=(page:ChangeReviewPage)=>page.rows.map(row=>row.id);
async function prepareAs(person:Person,o:OwnerKnobs=k){
 const prepared=await prepareChange(person.ctx,testServer(o),testOwner(o),personRun(),{employmentId:person.employmentId,value:'fictional-change'});
 expect(prepared.record.state).toBe('prepared');
 return prepared.record.id;
}
async function prepareForApprover(){
 k.decision=true;k.approvers=[{userId:world.bob.userId,source:'step_approver',stepId:randomUUID()}];
 const mandateId=await mandate(world.base.tenantId,world.alice);
 const run:ChangeRun={kind:'mandate',runId:randomUUID(),step:1,dial:'ask_first',outsideText:false,mandateId,mandate:'covers'};
 const prepared=await prepareChange(await agentCtx(world.base.tenantId),testServer(k),testOwner(k),run,
  {employmentId:world.alice.employmentId,value:'fictional-approval'});
 expect(prepared.record.decision.answer).toBe('send_to_approver');
 k.decision=false;k.approvers=[];
 return prepared.record.id;
}
const state=(work:Promise<unknown>)=>work.then(()=>'ok',error=>pgSqlState(error)??String(error));

describe('readers and isolation',()=>{
 it('shows each reader exactly its records: the starter, an approver, a company and a group administrator, never another tenant',async()=>{
  const mine=await prepareAs(world.alice),bobs=await prepareAs(world.bob),asked=await prepareForApprover();
  const other=await checkpointWorld(),otherKnobs=knobs(other),foreign=await prepareAs(other.alice,otherKnobs);
  // Non-vacuity: the company administrator's workforce scope is exactly the first company; the group administrator is one.
  const [scope]=await withTenant(world.scoped,tx=>tx.execute<{companies:string[];group:boolean}>(sql`select
   app.access_workforce_companies('workforce.view')::text[] as companies,app.is_group_admin() as "group"`));
  expect(scope).toEqual({companies:[world.base.companyId],group:false});

  expect(ids(await withTenant(world.alice.ctx,tx=>myChangeReviewsTx(tx)))).toEqual([asked,mine]);
  expect(ids(await withTenant(world.alice.ctx,tx=>myChangeReviewsTx(tx,{waitingOnly:true})))).toEqual([asked,mine]);
  expect(ids(await withTenant(world.bob.ctx,tx=>myChangeReviewsTx(tx)))).toEqual([bobs]);
  expect(ids(await withTenant(world.bob.ctx,tx=>changeReviewsToApproveTx(tx)))).toEqual([asked]);
  expect(ids(await withTenant(world.alice.ctx,tx=>changeReviewsToApproveTx(tx)))).toEqual([]);
  expect(ids(await withTenant(world.scoped,tx=>adminChangeReviewsTx(tx)))).toEqual([asked,mine]);
  expect(ids(await withTenant(world.scoped,tx=>adminChangeReviewsTx(tx,{companyId:world.otherCompanyId})))).toEqual([]);
  expect(ids(await withTenant(world.group,tx=>adminChangeReviewsTx(tx)))).toEqual([asked,bobs,mine]);
  expect(ids(await withTenant(world.group,tx=>adminChangeReviewsTx(tx,{companyId:world.otherCompanyId})))).toEqual([bobs]);
  expect(ids(await withTenant(world.alice.ctx,tx=>adminChangeReviewsTx(tx)))).toEqual([]);
  expect(ids(await withTenant(other.group,tx=>adminChangeReviewsTx(tx)))).toEqual([foreign]);
  // The agent principal reads none of them.
  const agent=await agentCtx(world.base.tenantId);
  expect(ids(await withTenant(agent,tx=>myChangeReviewsTx(tx)))).toEqual([]);
  expect(ids(await withTenant(agent,tx=>adminChangeReviewsTx(tx)))).toEqual([]);

  const card=(ctx:SessionContext,id:string)=>withTenant(ctx,tx=>changeReviewCardTx(tx,id));
  expect(await card(world.alice.ctx,mine)).toMatchObject({viewer:'starter',approverState:null,record:{id:mine}});
  expect(await card(world.bob.ctx,asked)).toMatchObject({viewer:'approver',approverState:'open',record:{id:asked}});
  expect(await card(world.scoped,mine)).toMatchObject({viewer:'administrator'});
  expect(await card(world.group,bobs)).toMatchObject({viewer:'administrator'});
  for(const [ctx,id] of [[world.bob.ctx,mine],[world.alice.ctx,bobs],[world.scoped,bobs],[other.group,mine],[world.group,foreign],[agent,mine]] as const)
   expect(await card(ctx,id)).toBeNull();
  // Custody is the starter's and the approver's only; anyone else, another tenant included, learns nothing.
  for(const [ctx,id] of [[world.bob.ctx,mine],[world.scoped,mine],[world.group,mine],[other.alice.ctx,mine],[world.alice.ctx,foreign]] as const)
   await expect(withTenant(ctx,tx=>nominateChangeReviewTx(tx,id))).rejects.toMatchObject({code:'not_yours'});
  expect((await withTenant(world.bob.ctx,tx=>nominateChangeReviewTx(tx,asked))).part).toBe('approver');
 });

 it('pages newest first on an exact keyset and never returns a digest or key',async()=>{
  const first=await prepareAs(world.alice),second=await prepareAs(world.alice);
  const one=await withTenant(world.alice.ctx,tx=>myChangeReviewsTx(tx,{limit:1}));
  expect(ids(one)).toEqual([second]);expect(one.next).not.toBeNull();
  const two=await withTenant(world.alice.ctx,tx=>myChangeReviewsTx(tx,{limit:1,before:one.next}));
  expect(ids(two)).toEqual([first]);
  const three=await withTenant(world.alice.ctx,tx=>myChangeReviewsTx(tx,{limit:1,before:two.next}));
  expect(three).toEqual({rows:[],next:null});
  const [raw]=await withTenant(world.alice.ctx,tx=>tx.execute<{mine:unknown;card:unknown}>(sql`select
   app.ai_change_review_mine(false,null,null,10) as mine,app.ai_change_review_card(${first}::uuid) as card`));
  const text=JSON.stringify(raw);
  expect(text).toContain(first);
  for(const hidden of ['intent_digest','reviewed_digest','prepare_key','confirm_key'])expect(text).not.toContain(hidden);
 });

 it('reads each list and card in one statement',async()=>{
  const mine=await prepareAs(world.alice);await prepareForApprover();
  const reads:readonly (readonly [string,SessionContext,(tx:Tx)=>Promise<unknown>])[]=[
   ['mine',world.alice.ctx,tx=>myChangeReviewsTx(tx)],
   ['waiting',world.alice.ctx,tx=>myChangeReviewsTx(tx,{waitingOnly:true})],
   ['to approve',world.bob.ctx,tx=>changeReviewsToApproveTx(tx)],
   ['company administrator',world.scoped,tx=>adminChangeReviewsTx(tx)],
   ['group administrator',world.group,tx=>adminChangeReviewsTx(tx)],
   ['card',world.scoped,tx=>changeReviewCardTx(tx,mine)],
  ];
  for(const [name,ctx,read] of reads){
   const observed=await observeStatements(()=>withTenant(ctx,read));
   expect(observed.statements.filter(s=>s.sql.includes('app.ai_change_review_')).length,name).toBe(1);
  }
 });

 it('gives the application role no table and no private function',async()=>{
  const id=await prepareAs(world.alice);
  const tries=[
   sql`select id from app.ai_change_review`,
   sql`select review_id from app.ai_change_review_pending`,
   sql`select review_id from app.ai_change_review_approver`,
   sql`update app.ai_change_review set state='expired' where id=${id}::uuid`,
   sql`delete from app.ai_change_review_pending where review_id=${id}::uuid`,
   sql`insert into app.ai_change_review_approver(tenant_id,review_id,approver_user_id,source,step_id,state,expires_at)
    values(${world.base.tenantId}::uuid,${id}::uuid,${world.bob.userId}::uuid,'delegate',${randomUUID()}::uuid,'open',now()+interval '1 hour')`,
   sql`select app._ai_change_review_person()`,
   sql`select app._ai_change_review_approver_json(${world.base.tenantId}::uuid,${id}::uuid,${world.alice.userId}::uuid)`,
  ];
  for(const statement of tries)expect(await state(withTenant(world.alice.ctx,tx=>tx.execute(statement)))).toBe('42501');
  expect(await storedReview(id)).toMatchObject({state:'prepared',pending:1});
 });
});

describe('person erasure',()=>{
 it('drops the person\'s digests, refuses a waiting record as erased, and leaves other people\'s records alone',async()=>{
  const waiting=await prepareAs(world.alice),done=await prepareAs(world.alice),bobs=await prepareAs(world.bob);
  expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),done,randomUUID())).toMatchObject({outcome:'committed'});
  const result=await erasePersonPii(world.group,{subjectEmploymentId:world.alice.employmentId,scope:'contact',
   reason:'Fictional privacy request',requestRef:'fictional-change-review-erasure'});
  expect(result.erased).toContain('aiChangeReviews');
  expect(await storedReview(waiting)).toMatchObject({state:'refused',closed_reason:'erased',intent_digest:null,reviewed_digest:null,prepare_key:null,pending:0});
  expect(await storedReview(done)).toMatchObject({state:'committed',closed_reason:null,intent_digest:null,reviewed_digest:null,prepare_key:null,
   receipt_target_id:k.receipts[0]});
  for(const id of [waiting,done])expect((await storedReview(id)).erased_at).not.toBeNull();
  const kept=await storedReview(bobs);
  expect(kept).toMatchObject({state:'prepared',pending:1,erased_at:null});expect(kept.intent_digest).toMatch(/^[a-f0-9]{64}$/);
  // Erased is final: the owner's own session cannot write it back either.
  await expect(owner.db.execute(sql`update app.ai_change_review set state='expired' where id=${waiting}::uuid`)).rejects.toThrow();
  expect(await storedReview(waiting)).toMatchObject({state:'refused',closed_reason:'erased'});
 });
});

describe('retention',()=>{
 const retire=()=>owner.db.transaction(tx=>retireExpiredChangeReviewsTx(tx as unknown as Tx),{isolationLevel:'read committed'});
 it('closes expired waiting records in the retention runner and keeps live ones and every record as audit',async()=>{
  const expired=await prepareAs(world.alice),live=await prepareAs(world.alice);await ageReview(expired);
  const first=await runAiRetentionTick(owner);
  expect(first).toMatchObject({changeReviews:1,backlog:false,oldestExpiredAgeSeconds:null});
  expect(await storedReview(expired)).toMatchObject({state:'expired',closed_reason:null,pending:0});
  expect(await storedReview(live)).toMatchObject({state:'prepared',pending:1});
  expect((await runAiRetentionTick(owner)).changeReviews).toBe(0);
  const [rows]=await owner.client`select count(*)::int as n from app.ai_change_review`;
  expect(rows.n).toBe(2);
 });
 it('skips a record being confirmed instead of waiting for it',async()=>{
  const id=await prepareAs(world.alice);await ageReview(id);
  const held=signal(),release=signal();
  const holder=owner.client.begin(async tx=>{await tx`select id from app.ai_change_review where id=${id}::uuid for update`;held.resolve();await release.promise;});
  try{
   await held.promise;
   const started=Date.now();
   expect(await retire()).toBe(0);
   expect(Date.now()-started).toBeLessThan(3000);
  }finally{release.resolve();await holder;}
  expect(await retire()).toBe(1);
 },20_000);
 it('refuses the application role',async()=>{
  await expect(withTenant(world.group,tx=>retireExpiredChangeReviewsTx(tx))).rejects.toThrow('Change review retention could not be confirmed.');
 });
 it('works for a restricted owner under forced row security, which sees and closes only what has expired',async()=>{
  const expired=await prepareAs(world.alice),live=await prepareAs(world.alice);await ageReview(expired);
  const role='ai_change_review_owner_'+randomUUID().replaceAll('-',''),rollback=new Error('rollback-restricted-change-review-owner');
  let verified=false;
  await expect(owner.db.transaction(async tx=>{
   await tx.execute(sql.raw(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`));
   await tx.execute(sql.raw(`GRANT USAGE ON SCHEMA public,app TO ${role}`));
   await tx.execute(sql.raw(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO ${role}`));
   for(const table of CHANGE_REVIEW_MAINTAINED_RELATIONS)await tx.execute(sql.raw(`ALTER TABLE ${table} OWNER TO ${role}`));
   const [shape]=await tx.execute<Record<string,boolean>>(sql`select r.rolsuper as super,r.rolbypassrls as bypass,
    (select bool_and(c.relrowsecurity and c.relforcerowsecurity and c.relowner=r.oid) from pg_catalog.pg_class c
     where c.oid in ('app.ai_change_review'::regclass,'app.ai_change_review_pending'::regclass,'app.ai_change_review_approver'::regclass)) as forced_owned
    from pg_catalog.pg_roles r where r.rolname=${role}`);
   expect(shape).toEqual({super:false,bypass:false,forced_owned:true});
   await tx.execute(sql.raw(`SET LOCAL SESSION AUTHORIZATION ${role}`));
   const visible=async()=>(await tx.execute<{id:string}>(sql`select id from app.ai_change_review order by id`)).map(row=>String(row.id));
   expect(await visible()).toEqual([expired]);
   expect(await tx.execute(sql`select review_id from app.ai_change_review_pending`)).toHaveLength(1);
   expect(await retireExpiredChangeReviewsTx(tx as unknown as Tx)).toBe(1);
   expect(await tx.execute(sql`select review_id from app.ai_change_review_pending`)).toEqual([]);
   expect(await tx.execute(sql`update app.ai_change_review set state='expired',closed_at=now() where id=${live}::uuid returning id`)).toEqual([]);
   expect(await tx.execute(sql`delete from app.ai_change_review where id=${expired}::uuid returning id`)).toEqual([]);
   expect(await visible()).toEqual([expired]);
   await tx.execute(sql`RESET SESSION AUTHORIZATION`);
   expect((await tx.execute<{state:string}>(sql`select state from app.ai_change_review where id=${expired}::uuid`))[0]?.state).toBe('expired');
   expect((await tx.execute<{state:string}>(sql`select state from app.ai_change_review where id=${live}::uuid`))[0]?.state).toBe('prepared');
   verified=true;
   throw rollback;
  })).rejects.toBe(rollback);
  expect(verified).toBe(true);
 },30_000);
});
