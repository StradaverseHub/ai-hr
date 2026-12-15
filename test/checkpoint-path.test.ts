/** AI-native rebuild, slice S3a part 1 — the one change path (core/checkpoint/path.ts) against migration 9510, with real
 * transactions: idempotent confirm, a double submit from two connections, every confirm-time refusal, the refusal
 * recorded in its own transaction, the lock order (the owner's lock before the record row) and the approver flow.
 * Fictional people and a test contract owner only (test/helpers/checkpoint-fixture.ts); no tool contract, no provider. */
import {randomUUID} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {client,withTenant} from '../db/client';
import {lockAccessConfigurationWriteTx} from '../core/access-configuration-lock';
import {ChangeGuardRefusal,commitMandateChange,confirmChange,declineChange,openChangeAsApprover,prepareChange,type ChangePreview,type ChangeRun} from '../core/checkpoint/path';
import {actingServer,inActingStep} from './helpers/agent-run-fixture';
import {ChangeReviewError,changeReviewsToApproveTx,myChangeReviewsTx} from '../core/checkpoint/record';
import {AiAllowanceError} from '../lib/ai/types';
import {closeAll,migrateTestDb,owner,resetDb} from './harness';
import {
 TEST_CONTRACT,ageReview,agentCtx,agentMandateFor,backendPid,checkpointWorld,knobs,mandate,mandateRunCard,personRun,signal,storedReview,testOwner,testServer,waitsOnLock,
 type CheckpointWorld,type OwnerKnobs,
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

const input=(employmentId:string,value='fictional-change')=>({employmentId,value});
async function prepareAlice(run:ChangeRun=personRun()){
 const prepared=await prepareChange(world.alice.ctx,testServer(k),testOwner(k),run,input(world.alice.employmentId));
 expect(prepared.record.state).toBe('prepared');expect(prepared.record.decision).toEqual({answer:'ask_me',reason:'dial_ask_first'});
 return prepared.record.id;
}
/** Every statement the application pool sends while `work` runs, transaction bookkeeping included. */
async function sentDuring<T>(work:()=>Promise<T>):Promise<{result:T;marks:string[]}>{
 const options=(client as unknown as {options:{debug?:unknown}}).options,previous=options.debug,seen:string[]=[];
 options.debug=(_connection:number,text:string)=>{seen.push(text.trim().toLowerCase());};
 try{
  const result=await work();
  const marks=seen.map((text):string|null=>/^(begin|start transaction)\b/.test(text)?'begin':/^commit\b/.test(text)?'commit'
   :/^rollback\b/.test(text)&&!/^rollback\s+to\b/.test(text)?'rollback':text.includes('app.ai_change_review_lock(')?'lock'
   :text.includes('app.ai_change_review_close(')?'close':text.includes('app.ai_change_review_complete(')?'complete':null)
   .filter((mark):mark is string=>mark!==null);
  return {result,marks};
 }finally{options.debug=previous;}
}

describe('prepare',()=>{
 it('records "ask me" with its sealed input, replays the same run step, and carries no "do it"',async()=>{
  const run=personRun(),first=await prepareChange(world.alice.ctx,testServer(k),testOwner(k),run,input(world.alice.employmentId));
  expect(first.replayed).toBe(false);
  expect(first.record).toMatchObject({state:'prepared',starterUserId:world.alice.userId,companyId:world.alice.companyId,
   subjectEmploymentId:world.alice.employmentId,runKind:'person',expiresAt:expect.any(String)});
  expect(Object.keys(first.record)).not.toContain('intentDigest');expect(Object.keys(first.record)).not.toContain('reviewedDigest');
  const again=await prepareChange(world.alice.ctx,testServer(k),testOwner(k),run,input(world.alice.employmentId));
  expect(again).toMatchObject({replayed:true,record:{id:first.record.id}});
  expect(await storedReview(first.record.id)).toMatchObject({state:'prepared',pending:1});
  // The unusual check is read only when "do it" is otherwise possible; "do it" itself is not carried out in S3.
  expect(k.calls.unusual).toBe(0);
  await expect(prepareChange(world.alice.ctx,testServer(k),testOwner(k),personRun(1,'do_and_tell'),input(world.alice.employmentId)))
   .rejects.toMatchObject({code:'not_enabled'});
  expect(k.calls.unusual).toBe(1);
  k.unusual=true;
  const unusual=await prepareChange(world.alice.ctx,testServer(k),testOwner(k),personRun(1,'do_and_tell'),input(world.alice.employmentId));
  expect(unusual.record).toMatchObject({decision:{answer:'ask_me',reason:'unusual'},unusualVersion:'checkpoint_test.unusual:v1',facts:{unusual:true}});
 });
 it('closes a refusal at birth with no sealed input',async()=>{
  const suggest=await prepareChange(world.alice.ctx,testServer(k),testOwner(k),personRun(1,'suggest'),input(world.alice.employmentId));
  expect(suggest.record).toMatchObject({state:'refused',closedReason:null,decision:{answer:'refuse',reason:'suggest_only'}});
  k.allowed.delete(world.alice.userId);
  const none=await prepareChange(world.alice.ctx,testServer(k),testOwner(k),personRun(),input(world.alice.employmentId));
  expect(none.record).toMatchObject({state:'refused',decision:{answer:'refuse',reason:'no_authority'}});
  for(const id of [suggest.record.id,none.record.id])expect(await storedReview(id)).toMatchObject({pending:0,reviewed_digest:null});
 });
 it('bounds each starter at 20 waiting records',async()=>{
  for(let i=0;i<20;i++)await prepareAlice();
  await expect(prepareChange(world.alice.ctx,testServer(k),testOwner(k),personRun(),input(world.alice.employmentId))).rejects.toMatchObject({code:'admission'});
  // Another starter is unaffected.
  const bob=await prepareChange(world.bob.ctx,testServer(k),testOwner(k),personRun(),input(world.bob.employmentId));
  expect(bob.record.state).toBe('prepared');
 },60_000);
});

describe('confirm',()=>{
 it('commits once and returns the same receipt for the same confirm key; another key finds it closed',async()=>{
  const id=await prepareAlice(),key=randomUUID();
  const first=await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,key);
  expect(first).toMatchObject({outcome:'committed',replayed:false,record:{state:'committed',decidedAs:'starter',decidedByUserId:world.alice.userId,
   receiptKind:'checkpoint_test',receiptTargetId:k.receipts[0]}});
  const again=await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,key);
  expect(again).toMatchObject({outcome:'committed',replayed:true,record:{receiptTargetId:k.receipts[0]}});
  expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,randomUUID())).toMatchObject({outcome:'closed',record:{state:'committed'}});
  expect(k.calls.commit).toBe(1);expect(k.receipts).toHaveLength(1);
  expect(await storedReview(id)).toMatchObject({state:'committed',pending:0,confirm_key:key,receipt_target_id:k.receipts[0]});
  // Only the starter may confirm "ask me"; anyone else learns nothing.
  await expect(confirmChange(world.bob.ctx,testServer(k),testOwner(k),id,randomUUID())).rejects.toMatchObject({code:'not_yours'});
 });

 it('opens a sealed input far longer than a short text at confirm',async()=>{
  // A real contract input (ids, dates, a reason) seals to hundreds of characters; the sealed parts are read back to the
  // pending table's own bounds, not a short-text limit.
  const prepared=await prepareChange(world.alice.ctx,testServer(k),testOwner(k),personRun(),input(world.alice.employmentId,'f'.repeat(1500)));
  const [row]=await owner.client<{length:number}[]>`select length(ciphertext) as length from app.ai_change_review_pending where review_id=${prepared.record.id}::uuid`;
  expect(row.length).toBeGreaterThan(2000);
  expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),prepared.record.id,randomUUID())).toMatchObject({outcome:'committed'});
  expect(k.calls.commit).toBe(1);
 });

 it('serialises a double submit from two connections on the owner\'s exclusive lock: one commit, the second sees it',async()=>{
  k.lockMode='X';
  for(const sameKey of [true,false]){
   k.calls.commit=0;
   const id=await prepareAlice(),firstKey=randomUUID(),secondKey=sameKey?firstKey:randomUUID();
   const inCommit=signal(),release=signal(),secondReady=signal();let secondPid=0;
   k.inCommit=async()=>{inCommit.resolve();await release.promise;};
   k.beforeLock=async(tx,call)=>{if(call%2===0){secondPid=await backendPid(tx);secondReady.resolve();}};
   k.calls.lock=0;
   const first=confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,firstKey);
   let second:ReturnType<typeof confirmChange>|undefined;
   try{
    await inCommit.promise;
    second=confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,secondKey);
    await secondReady.promise;
    expect(await waitsOnLock(secondPid),'the second submit waits behind the first').toBe(true);
   }finally{release.resolve();}
   expect(await first).toMatchObject({outcome:'committed',replayed:false});
   expect(await second).toMatchObject(sameKey?{outcome:'committed',replayed:true}:{outcome:'closed',record:{state:'committed'}});
   expect(k.calls.commit).toBe(1);
   k.inCommit=undefined;k.beforeLock=undefined;
  }
 },30_000);

 it('answers busy to a double submit on an owner that only shares Access: the row is never waited on, and nothing doubles',async()=>{
  k.lockMode='S';
  for(const sameKey of [true,false]){
   k.calls.commit=0;
   const id=await prepareAlice(),firstKey=randomUUID(),secondKey=sameKey?firstKey:randomUUID();
   const inCommit=signal(),release=signal();
   k.inCommit=async()=>{inCommit.resolve();await release.promise;};
   const first=confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,firstKey);
   try{
    await inCommit.promise;
    const started=Date.now();
    expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,secondKey)).toEqual({outcome:'busy'});
    expect(Date.now()-started).toBeLessThan(4000);
   }finally{release.resolve();}
   expect(await first).toMatchObject({outcome:'committed',replayed:false});
   // Read again afterwards, the second card finds the one commit.
   expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,secondKey))
    .toMatchObject(sameKey?{outcome:'committed',replayed:true}:{outcome:'closed',record:{state:'committed'}});
   expect(k.calls.commit).toBe(1);
   k.inCommit=undefined;
  }
 },30_000);

 it('holds the tenant\'s AI-control lock only for the write: free during the owner\'s preview, held through the commit',async()=>{
  const tryControl=async()=>{
   const [row]=await owner.client.begin(tx=>tx`select pg_try_advisory_xact_lock(hashtext('ai-control'),hashtext(${world.base.tenantId}::text)) as free`);
   return row.free===true;
  };
  const free:boolean[]=[];
  k.inPreview=async()=>{free.push(await tryControl());};
  const id=await prepareAlice();
  expect(free,'prepare: during the owner\'s preview').toEqual([true]);
  let inCommit:boolean|undefined;
  k.inCommit=async()=>{inCommit=await tryControl();};
  expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,randomUUID())).toMatchObject({outcome:'committed'});
  expect(free,'confirm: during the owner\'s preview').toEqual([true,true]);
  expect(inCommit,'confirm: during the owner\'s write').toBe(false);
 });

 const refusals:readonly (readonly [string,string,(o:OwnerKnobs,w:CheckpointWorld)=>void])[]=[
  ['stale','the owner\'s preview changed',o=>{o.version=2;}],
  ['owner_refused','the owner refuses the confirmer now',(o,w)=>{o.allowed.delete(w.alice.userId);}],
  ['access_changed','the server\'s guard refuses now',o=>{o.guardFails=true;}],
  ['stale','the subject moved company',(o,w)=>{o.company.set(w.alice.employmentId,w.otherCompanyId);}],
 ];
 it.each(refusals)('refuses %s when %s, records it, and writes nothing',async(reason,_why,change)=>{
  const id=await prepareAlice();change(k,world);
  const result=await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,randomUUID());
  expect(result).toMatchObject({outcome:'refused',reason,recorded:true,record:{state:'refused',closedReason:reason}});
  expect(await storedReview(id)).toMatchObject({state:'refused',closed_reason:reason,pending:0,confirm_key:null});
  expect(k.calls.commit).toBe(0);
  // Ended: a later confirm finds it closed and writes nothing.
  expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,randomUUID())).toMatchObject({outcome:'closed'});
  expect(k.calls.commit).toBe(0);
 });
 it('refuses version_changed, recorded, before it reads a sealed input that today\'s schema no longer accepts',async()=>{
  const id=await prepareAlice();
  const revised={...testOwner(k),revision:2,parseInput:():never=>{throw new TypeError('input');}};
  expect(await confirmChange(world.alice.ctx,testServer(k),revised,id,randomUUID())).toMatchObject({outcome:'refused',reason:'version_changed',recorded:true});
  expect(await storedReview(id)).toMatchObject({state:'refused',closed_reason:'version_changed',pending:0});
  expect(k.calls.lock).toBe(0);expect(k.calls.commit).toBe(0);
 });
 it('records a typed guard refusal (a pause as ai_stopped) and throws any other guard failure without recording it',async()=>{
  const paused=await prepareAlice(),faulted=await prepareAlice(),fault=new Error('Fictional statement timeout');
  k.guardError=new ChangeGuardRefusal('ai_stopped');
  expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),paused,randomUUID())).toMatchObject({outcome:'refused',reason:'ai_stopped',recorded:true});
  // A fault (a statement timeout, a lost connection) is not the guard's answer: the card stays open for a retry.
  k.guardError=fault;
  await expect(confirmChange(world.alice.ctx,testServer(k),testOwner(k),faulted,randomUUID())).rejects.toBe(fault);
  expect(await storedReview(faulted)).toMatchObject({state:'prepared',pending:1});
  k.guardError=undefined;
  expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),faulted,randomUUID())).toMatchObject({outcome:'committed'});
  expect(k.calls.commit).toBe(1);
 });
 it('records a pause the owner reports itself, at its preview or its write, as ai_stopped',async()=>{
  for(const at of ['preview','write'] as const){
   const id=await prepareAlice();
   const pause=async()=>{throw new AiAllowanceError('paused');};
   if(at==='preview')k.inPreview=pause;else k.inCommit=pause;
   try{
    expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,randomUUID()),at)
     .toMatchObject({outcome:'refused',reason:'ai_stopped',recorded:true});
   }finally{k.inPreview=undefined;k.inCommit=undefined;}
   expect(await storedReview(id),at).toMatchObject({state:'refused',closed_reason:'ai_stopped',pending:0});
  }
 });
 it('refuses version_changed when the contract revision moved',async()=>{
  const id=await prepareAlice();
  const result=await confirmChange(world.alice.ctx,testServer(k),{...testOwner(k),revision:2},id,randomUUID());
  expect(result).toMatchObject({outcome:'refused',reason:'version_changed',recorded:true});
 });
 it('refuses ai_stopped when the AI Centre stopped after prepare',async()=>{
  const id=await prepareAlice();
  await owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${world.base.tenantId},true)`;
   await tx`insert into teras_mandate_control(tenant_id,stopped,changed_by_user_id) values(${world.base.tenantId}::uuid,true,${world.base.adminUserId}::uuid)`;
  });
  expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,randomUUID())).toMatchObject({outcome:'refused',reason:'ai_stopped',recorded:true});
  expect(k.calls.commit).toBe(0);
 });
 it('closes an expired record as expired, not refused',async()=>{
  const id=await prepareAlice();await ageReview(id);
  expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,randomUUID())).toMatchObject({outcome:'refused',reason:'expired',
   recorded:true,record:{state:'expired',closedReason:null}});
  expect(k.calls.commit).toBe(0);
 });

 it('rolls the confirm transaction back and records the refusal in a second, short transaction',async()=>{
  const id=await prepareAlice();k.version=2;
  const {result,marks}=await sentDuring(()=>confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,randomUUID()));
  expect(result).toMatchObject({outcome:'refused',reason:'stale',recorded:true});
  const lock=marks.indexOf('lock'),rolled=marks.indexOf('rollback',lock),close=marks.indexOf('close');
  expect(lock,JSON.stringify(marks)).toBeGreaterThanOrEqual(0);
  expect(rolled,JSON.stringify(marks)).toBeGreaterThan(lock);
  expect(marks.slice(lock,rolled)).not.toContain('commit');
  expect(close,JSON.stringify(marks)).toBeGreaterThan(rolled);
  expect(marks.slice(rolled,close)).toContain('begin');
  expect(marks.indexOf('commit',close)).toBeGreaterThan(close);
  expect(marks).not.toContain('complete');
 });

 it('takes the owner\'s lock before the record row: a confirm waiting on the owner holds no row lock',async()=>{
  const id=await prepareAlice(),holding=signal(),release=signal(),ready=signal();let pid=0;
  const holder=withTenant(world.group,async tx=>{await lockAccessConfigurationWriteTx(tx,world.base.tenantId);holding.resolve();await release.promise;});
  let confirming:ReturnType<typeof confirmChange>|undefined;
  try{
   await holding.promise;
   k.beforeLock=async tx=>{pid=await backendPid(tx);ready.resolve();};
   confirming=confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,randomUUID());
   await ready.promise;
   expect(await waitsOnLock(pid),'the confirm waits on the owner\'s lock').toBe(true);
   // While it waits, the record row is free: another transaction takes it without waiting, and lets it go.
   const [row]=await owner.client.begin(tx=>tx`select id from app.ai_change_review where id=${id}::uuid for update nowait`);
   expect(String(row.id)).toBe(id);
  }finally{release.resolve();await holder;}
  expect(await confirming).toMatchObject({outcome:'committed'});
 },20_000);

 it('answers busy, records nothing and never waits when the record row is held',async()=>{
  const id=await prepareAlice(),held=signal(),release=signal();
  const holder=owner.client.begin(async tx=>{await tx`select id from app.ai_change_review where id=${id}::uuid for update`;held.resolve();await release.promise;});
  try{
   await held.promise;
   const started=Date.now();
   expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,randomUUID())).toEqual({outcome:'busy'});
   expect(await declineChange(world.alice.ctx,id)).toEqual({outcome:'busy'});
   expect(Date.now()-started).toBeLessThan(4000);
  }finally{release.resolve();await holder;}
  expect(await storedReview(id)).toMatchObject({state:'prepared',pending:1});expect(k.calls.commit).toBe(0);
  expect(await declineChange(world.alice.ctx,id)).toMatchObject({outcome:'closed',record:{state:'declined',decidedAs:'starter'}});
  expect(await storedReview(id)).toMatchObject({state:'declined',pending:0});
 },20_000);
});

describe('send to approver',()=>{
 /** What an approver's card carries: the digest of the preview it opened. */
 const shownBy=(opened:Readonly<{preview:ChangePreview}>)=>{
  if(!opened.preview.allowed)throw Error('expected the approver\'s preview');
  return {shownDigest:opened.preview.reviewedDigest};
 };
 /** A mandate run's card for Bob, written by S4's acting step under Alice's agent mandate (agent-run-fixture). */
 async function prepareMandate(){
  k.decision=true;k.approvers=[{userId:world.bob.userId,source:'step_approver',stepId:randomUUID()}];
  try{
   const prepared=await mandateRunCard(world,k,world.alice,input(world.alice.employmentId));
   expect(prepared.record).toMatchObject({state:'prepared',runKind:'mandate',mandateId:prepared.mandateId,runId:prepared.runId,
    starterUserId:world.alice.userId,decision:{answer:'send_to_approver',reason:'other_decider'},facts:{holdsAuthority:false,otherDecider:true}});
   return prepared.record.id;
  }finally{k.decision=false;k.approvers=[];}
 }
 it('reaches the approver, who opens it under their own preview and confirms it; the starter cannot',async()=>{
  const id=await prepareMandate();
  const waiting=await withTenant(world.bob.ctx,tx=>changeReviewsToApproveTx(tx));
  expect(waiting.rows.map(row=>row.id)).toEqual([id]);
  expect((await withTenant(world.alice.ctx,tx=>changeReviewsToApproveTx(tx))).rows).toEqual([]);
  // Not opened yet: no confirm is possible without the approver's own preview.
  const opened=await openChangeAsApprover(world.bob.ctx,testServer(k),testOwner(k),id);
  expect(opened.preview.allowed).toBe(true);
  await expect(openChangeAsApprover(world.alice.ctx,testServer(k),testOwner(k),id)).rejects.toMatchObject({code:'not_yours'});
  await expect(confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,randomUUID())).rejects.toBeInstanceOf(ChangeReviewError);
  expect(k.calls.commit).toBe(0);
  const done=await confirmChange(world.bob.ctx,testServer(k),testOwner(k),id,randomUUID(),{},shownBy(opened));
  expect(done).toMatchObject({outcome:'committed',record:{state:'committed',decidedAs:'approver',decidedByUserId:world.bob.userId}});
  const [approver]=await owner.client`select state from app.ai_change_review_approver where review_id=${id}::uuid`;
  expect(approver.state).toBe('acted');
  expect((await withTenant(world.bob.ctx,tx=>changeReviewsToApproveTx(tx))).rows).toEqual([]);
  const mine=await withTenant(world.alice.ctx,tx=>myChangeReviewsTx(tx));
  expect(mine.rows.map(row=>[row.id,row.state])).toEqual([[id,'committed']]);
 });
 it('keeps no approver preview while the server\'s AI gate refuses or the AI Centre is stopped (S3 re-review item a)',async()=>{
  const id=await prepareMandate();
  const opened=async()=>(await owner.client<{opened_digest:string|null;state:string}[]>`select opened_digest,state from app.ai_change_review_approver
   where review_id=${id}::uuid`)[0];
  // The server's own AI gate (for the Assistant, its module and per-action pause) refuses: the approver's preview is not kept.
  const gated={...testServer(k),aiGateTx:async()=>{throw new ChangeGuardRefusal('ai_stopped');}};
  await expect(openChangeAsApprover(world.bob.ctx,gated,testOwner(k),id)).rejects.toMatchObject({code:'ai_stopped'});
  expect(await opened()).toEqual({opened_digest:null,state:'open'});
  // The AI Centre stopped: nothing is kept either, and nothing can be confirmed without it.
  await owner.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${world.base.tenantId},true)`;
   await tx`insert into teras_mandate_control(tenant_id,stopped,changed_by_user_id) values(${world.base.tenantId}::uuid,true,${world.base.adminUserId}::uuid)`;
  });
  await expect(openChangeAsApprover(world.bob.ctx,testServer(k),testOwner(k),id)).rejects.toMatchObject({reason:'paused'});
  expect(await opened()).toEqual({opened_digest:null,state:'open'});
  expect(k.calls.commit).toBe(0);
 });
 it('refuses mandate_ended when the mandate no longer covers the change',async()=>{
  const id=await prepareMandate();
  const opened=await openChangeAsApprover(world.bob.ctx,testServer(k),testOwner(k),id);
  k.mandate='ended';
  expect(await confirmChange(world.bob.ctx,testServer(k),testOwner(k),id,randomUUID(),{},shownBy(opened)))
   .toMatchObject({outcome:'refused',reason:'mandate_ended',recorded:true});
  expect(k.calls.commit).toBe(0);
  const [approver]=await owner.client`select state from app.ai_change_review_approver where review_id=${id}::uuid`;
  expect(approver.state).toBe('stale');
 });
 it('refuses stale when the approver confirms against a preview other than the one they opened',async()=>{
  const id=await prepareMandate();
  const opened=await openChangeAsApprover(world.bob.ctx,testServer(k),testOwner(k),id);
  k.version=3;
  expect(await confirmChange(world.bob.ctx,testServer(k),testOwner(k),id,randomUUID(),{},shownBy(opened))).toMatchObject({outcome:'refused',reason:'stale'});
  expect(k.calls.commit).toBe(0);
 });
 it('answers reopen to the older of two cards and records nothing: a tab drawn on other facts never commits what a later tab showed',async()=>{
  const id=await prepareMandate();
  const tabA=await openChangeAsApprover(world.bob.ctx,testServer(k),testOwner(k),id);
  k.version=4;
  const tabB=await openChangeAsApprover(world.bob.ctx,testServer(k),testOwner(k),id);
  expect(shownBy(tabA).shownDigest).not.toBe(shownBy(tabB).shownDigest);
  // Tab A showed the old facts while the change's current preview still matches tab B: tab A is drawn again (S3 change
  // request folded in by S4: an unrecorded 'reopen'), so it never commits what tab B showed, and the card stays good.
  expect(await confirmChange(world.bob.ctx,testServer(k),testOwner(k),id,randomUUID(),{},shownBy(tabA))).toEqual({outcome:'reopen'});
  expect(k.calls.commit).toBe(0);
  expect(await storedReview(id)).toMatchObject({state:'prepared'});
  const [approver]=await owner.client`select state from app.ai_change_review_approver where review_id=${id}::uuid`;
  expect(approver.state).toBe('open');
  // Tab B, drawn on the current facts, commits.
  expect(await confirmChange(world.bob.ctx,testServer(k),testOwner(k),id,randomUUID(),{},shownBy(tabB))).toMatchObject({outcome:'committed'});
  expect(k.calls.commit).toBe(1);
  // Two tabs drawn on the same facts are the same card.
  const again=await prepareMandate();
  const first=await openChangeAsApprover(world.bob.ctx,testServer(k),testOwner(k),again);
  await openChangeAsApprover(world.bob.ctx,testServer(k),testOwner(k),again);
  expect(await confirmChange(world.bob.ctx,testServer(k),testOwner(k),again,randomUUID(),{},shownBy(first))).toMatchObject({outcome:'committed'});
 });
 it('refuses an approver\'s confirm that does not say what its card showed, and records nothing',async()=>{
  const id=await prepareMandate();
  await openChangeAsApprover(world.bob.ctx,testServer(k),testOwner(k),id);
  await expect(confirmChange(world.bob.ctx,testServer(k),testOwner(k),id,randomUUID())).rejects.toMatchObject({code:'malformed'});
  await expect(confirmChange(world.bob.ctx,testServer(k),testOwner(k),id,randomUUID(),{},{shownDigest:'not-a-digest'})).rejects.toMatchObject({code:'malformed'});
  expect(await storedReview(id)).toMatchObject({state:'prepared',pending:1});expect(k.calls.commit).toBe(0);
 });
 it('lets the approver decline it, which ends it for everyone',async()=>{
  const id=await prepareMandate();
  expect(await declineChange(world.bob.ctx,id)).toMatchObject({outcome:'closed',record:{state:'declined',decidedAs:'approver'}});
  expect(await storedReview(id)).toMatchObject({state:'declined',pending:0});
  const [approver]=await owner.client`select state from app.ai_change_review_approver where review_id=${id}::uuid`;
  expect(approver.state).toBe('acted');
 });
});

describe('the person-confirm guarantee for a person\'s card (S3, kept by S4)',()=>{
 it('never records "do it" for a person\'s run, even at "do and tell" with every low-risk fact',async()=>{
  await expect(prepareChange(world.alice.ctx,testServer(k),testOwner(k),personRun(1,'do_and_tell'),input(world.alice.employmentId)))
   .rejects.toMatchObject({code:'not_enabled'});
  const [rows]=await owner.client`select count(*)::int as n from app.ai_change_review`;
  expect(rows.n).toBe(0);expect(k.calls.commit).toBe(0);
 });
 it('is confirmed only by its starter as a person: never another person, the agent principal or a session acting for an agent',async()=>{
  const id=await prepareAlice();
  await expect(confirmChange(world.bob.ctx,testServer(k),testOwner(k),id,randomUUID())).rejects.toMatchObject({code:'not_yours'});
  await expect(confirmChange(await agentCtx(world.base.tenantId),testServer(k),testOwner(k),id,randomUUID())).rejects.toBeInstanceOf(ChangeReviewError);
  // Alice's own agent, mid-step under her mandate: its commit writer refuses a person's card, and so does the person's
  // own writer in a transaction that acts for the agent.
  const mandateId=await agentMandateFor(world,world.alice);
  await inActingStep(world.alice.ctx,{mandateId,companyId:world.alice.companyId,contract:TEST_CONTRACT},async step=>{
   await expect(commitMandateChange(step.ctx,actingServer(step.act,{mandate:()=>'covers'}),testOwner(k),id,randomUUID()))
    .rejects.toBeInstanceOf(ChangeReviewError);
   await expect(confirmChange(step.ctx,{guardTx:async(tx,ctx)=>{await step.act.fenceTx(tx);await step.act.stepTx(tx,ctx);}},testOwner(k),id,randomUUID()))
    .rejects.toBeInstanceOf(ChangeReviewError);
  });
  expect(await storedReview(id)).toMatchObject({state:'prepared',pending:1});
  expect(await confirmChange(world.alice.ctx,testServer(k),testOwner(k),id,randomUUID()))
   .toMatchObject({outcome:'committed',record:{state:'committed',decidedAs:'starter',decidedByUserId:world.alice.userId}});
 });
});

describe('sessions the path refuses',()=>{
 it('refuses a person run from the agent principal and a mandate run from a person',async()=>{
  const agent=await agentCtx(world.base.tenantId);
  await expect(prepareChange(agent,testServer(k),testOwner(k),personRun(),input(world.alice.employmentId))).rejects.toBeInstanceOf(ChangeReviewError);
  const mandateId=await mandate(world.base.tenantId,world.alice);
  const run:ChangeRun={kind:'mandate',runId:randomUUID(),step:1,dial:'ask_first',outsideText:false,mandateId,mandate:'covers'};
  await expect(prepareChange(world.alice.ctx,testServer(k),testOwner(k),run,input(world.alice.employmentId))).rejects.toBeInstanceOf(ChangeReviewError);
  const [rows]=await owner.client`select count(*)::int as n from app.ai_change_review`;
  expect(rows.n).toBe(0);
 });
 it('refuses a subject of another tenant',async()=>{
  const other=await checkpointWorld();
  k.company.set(other.alice.employmentId,other.alice.companyId);
  await expect(prepareChange(world.alice.ctx,testServer(k),testOwner(k),personRun(),input(other.alice.employmentId))).rejects.toMatchObject({code:'not_yours'});
 });
});
