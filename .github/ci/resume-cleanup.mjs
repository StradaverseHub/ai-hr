/** aihr-cleanup-after-resume/v1 — operator side of the owned old-build sweep (owned-build-sweep.mjs on the server).
 *
 * A release that finishes through aihr-resume-arrival/v1 skips the normal owned cleanup (its grant expired), so its
 * previous build and CI packet stay under ~/.aihr-ci-builds/<installId>; earlier resumed installations' bytes stay
 * too. This route runs only after a verified resume arrival, under the same held lease and through the coordinator
 * guard. It asks the candidate's own installer (`sweep-plan`, read-only) which installations other than the running
 * one hold owned old builds that are provably neither the running build nor the immediately previous retained build,
 * records that plan, proves the target source again with the zero-difference checksum, then commits exactly that
 * plan digest (`sweep`). The server refuses if anything changed and records every removal. It never deletes the
 * anchor installation, the running build, the previous build or any audit record, and grants no release authority.
 * Pure policy and sequencing only; operator-release.mjs supplies the SSH ports. */
import assert from 'node:assert/strict';
import {existsSync,lstatSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {validateInstallGrant,installHash,installJson} from './ci-install-grant.mjs';
import {validateZeroDifferenceChecksum} from './resume-arrival.mjs';
import {OWNED_SWEEP_POLICY,SWEEP_PLAN_KIND,SWEEP_RESULT_KIND,SWEEP_RUN_KIND,SWEEP_COMMIT_KIND,sweepPlanSha256} from './owned-build-sweep.mjs';

export const RESUME_CLEANUP_POLICY='aihr-cleanup-after-resume/v1';
/** Phases after arrival and before handback; the lease is still held. */
export const RESUME_CLEANUP_PHASES=['arrived','accepting','capturing'];
export const RESUME_CLEANUP_RECORD='resume-cleanup.json';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const identityValue=value=>value&&Object.keys(value).sort().join(',')==='device,inode'&&Number.isSafeInteger(value.device)&&Number.isSafeInteger(value.inode);
const authorization=grant=>installHash(Buffer.from(installJson(grant)+'\n'));

/** The installer that answers is the candidate's own copy in /opt/ai-hr (the zero-difference checksum proves it). A
 * candidate from before this route has no sweep modes; the route then removes nothing. */
export function requireSweepInstaller(source){
 assert(typeof source==='string'&&source.includes("'cleanup-session','sweep-plan','sweep']")&&source.includes("if(mode==='sweep-plan')return planOwnedSweepMode(")&&source.includes("from './owned-build-sweep.mjs'"),
  'Candidate installer has no sweep-plan/sweep modes; this candidate predates '+RESUME_CLEANUP_POLICY+' and cannot sweep owned builds');
 return {sweepInstaller:true};
}
/** Standalone admission: this run's evidence directory must record a completed resume arrival and no cleanup yet. */
export function admitResumeCleanupEvidence({directory,candidate,controller,runId}){
 assert(!existsSync(join(directory,RESUME_CLEANUP_RECORD)),'Retained evidence already records '+RESUME_CLEANUP_RECORD);
 for(const name of ['owned-cleanup.json','final-source-arrival.json'])assert(!existsSync(join(directory,name)),'Normal owned cleanup already ran for this installation ('+name+')');
 const read=name=>{const path=join(directory,name);assert(existsSync(path),'Retained evidence missing: '+name);const st=lstatSync(path);
  assert(st.isFile()&&!st.isSymbolicLink()&&st.size>0&&st.size<=64*1024**2,'Bounded regular retained evidence required: '+name);return JSON.parse(readFileSync(path,'utf8'));};
 const arrived=read('resume-arrival.json'),grant=read('installation-grant.json');
 assert(arrived.kind==='RESUME_ARRIVAL_ATTEMPT'&&arrived.mode==='resume-arrival'&&arrived.result==='ARRIVED'&&arrived.candidate===candidate&&arrived.controller===controller&&arrived.runId===Number(runId)&&arrived.evidenceDirectory===directory,
  'Only a completed resume-arrival for this candidate, controller and run can sweep owned builds');
 validateInstallGrant(grant,{allowExpired:true});
 assert(grant.source===candidate&&grant.runId===Number(runId)&&arrived.arrival?.nextBuildId===grant.build.nextBuildId,'Resume arrival differs from the installation grant');
 return {grant,arrived:{startedAt:arrived.startedAt,finishedAt:arrived.finishedAt,nextBuildId:arrived.arrival.nextBuildId}};
}
export function validateCleanupLease(held,{lease,candidate}){
 assert(lease&&lease.candidate===candidate,'Matching held staging lease required');
 assert(held?.releaseAuthorized===false&&held.batch===lease.batch&&held.epoch===lease.epoch&&held.candidate===candidate,'Held lease batch/epoch/candidate differs');
 assert(RESUME_CLEANUP_PHASES.includes(held.phase),'Owned sweep runs only after arrival and before handback; lease phase is '+held.phase);
 return {batch:held.batch,epoch:held.epoch,candidate:held.candidate,phase:held.phase};
}
export function validateDeployedRecord(status,{grant,candidate}){
 assert(status?.state==='ok'&&status.ref===candidate&&status.built_ref===candidate&&status.stale_build==='0'&&status.build_id===grant.build.nextBuildId&&status.built_build_id===grant.build.nextBuildId,
  'Deploy record must be the arrived candidate and its original CI build');
 return {state:status.state,ref:status.ref,built_ref:status.built_ref,build_id:status.build_id,stale_build:status.stale_build};
}
function validateRuntime(runtime,grant){
 assert(runtime&&runtime.installId===grant.installId&&runtime.nextBuildId===grant.build.nextBuildId&&runtime.healthStatus===200&&/^[1-9][0-9]*$/.test(runtime.pid??'')&&/^[a-f0-9]{64}$/.test(runtime.compiledByteInventorySha256??''),
  'Installer runtime proof must show the healthy running anchor build');
 return runtime;
}
/** The server's read-only plan: anchored on THIS installation, protecting its running and previous builds. */
export function validateSweepPlanReply(reply,{grant}){
 assert(reply?.kind==='OWNED_BUILD_SWEEP_PLANNED_NOT_EXECUTED'&&reply.releaseAuthorized===false&&Number.isSafeInteger(reply.freeBytes)&&reply.freeBytes>=0,'Exact owned sweep plan reply required');
 const plan=reply.plan;
 assert(plan?.kind===SWEEP_PLAN_KIND&&plan.policy===OWNED_SWEEP_POLICY&&plan.releaseAuthorized===false&&reply.planSha256===sweepPlanSha256(plan),'Owned sweep plan digest differs');
 assert(plan.anchorInstallId===grant.installId&&plan.running?.buildId===grant.build.nextBuildId&&plan.previous?.buildId===grant.baselineBuildId&&identityValue(plan.running.directory)
  &&(plan.previous.directory===null||identityValue(plan.previous.directory)),'Owned sweep must be anchored on this installation, its running build and its previous build');
 const protectedBuilds=[plan.running.buildId,plan.previous.buildId],protectedDirectories=[plan.running.directory,plan.previous.directory].filter(Boolean);
 assert(Array.isArray(plan.remove)&&Array.isArray(plan.keep)&&new Set(plan.remove.map(i=>i.installId)).size===plan.remove.length,'Exact removal list required');
 for(const installation of plan.remove){
  assert(UUID.test(installation.installId)&&installation.installId!==grant.installId&&identityValue(installation.directory)&&/^[a-f0-9]{64}$/.test(installation.authorizationSha256??''),'Removal names a foreign or the anchor installation');
  assert(Array.isArray(installation.children)&&installation.children.length>0&&installation.children.length<=2&&new Set(installation.children.map(c=>c.name)).size===installation.children.length,'Exact removal children required');
  for(const child of installation.children){
   assert(['next','packet'].includes(child.name)&&identityValue(child.directory)&&!protectedDirectories.some(d=>isDeepStrictEqual(d,child.directory))&&!protectedBuilds.includes(child.buildId),'Removal would touch the running or immediately previous build');
   assert(child.name==='packet'?child.state==='packet':['retained-after-activation','staged-never-activated'].includes(child.state),'Unknown removal child state');
  }
 }
 return {plan,planSha256:reply.planSha256,runtime:validateRuntime(reply.runtime,grant),freeBytes:reply.freeBytes};
}
export function validateSweepRunReply(reply,{grant,plan,planSha256,runtime}){
 assert(reply?.kind===SWEEP_RUN_KIND&&reply.policy===OWNED_SWEEP_POLICY&&reply.planSha256===planSha256&&reply.ownedResourceCleanupVerified===true&&reply.releaseHandbackVerified===false&&reply.releaseAuthorized===false,'Exact owned sweep result required');
 assert(Array.isArray(reply.removed)&&reply.removed.length===plan.remove.length,'Owned sweep removed a different set of installations');
 reply.removed.forEach((removed,i)=>{
  const planned=plan.remove[i];
  assert(removed.installId===planned.installId&&isDeepStrictEqual(removed.children,planned.children)&&removed.result?.kind===SWEEP_RESULT_KIND&&removed.result.installId===planned.installId
   &&removed.result.planSha256===planSha256&&removed.result.auditEvidenceRetained===true&&isDeepStrictEqual(removed.result.verifiedAbsent,planned.children.map(c=>c.name)),'Owned sweep result differs from the observed plan: '+planned.installId);
 });
 validateRuntime(reply.runtimeBefore,grant);validateRuntime(reply.runtimeAfter,grant);
 assert(reply.runtimeAfter.pid===runtime.pid&&reply.runtimeAfter.compiledByteInventorySha256===runtime.compiledByteInventorySha256,'Running service or compiled build changed during the owned sweep');
 assert(Number.isSafeInteger(reply.freeBytesBefore)&&Number.isSafeInteger(reply.freeBytesAfter),'Free-space measurements required');
 return {removed:reply.removed.map(r=>({installId:r.installId,children:r.children.map(c=>({name:c.name,buildId:c.buildId,state:c.state})),intentSha256:r.result.intentSha256})),
  freeBytesBefore:reply.freeBytesBefore,freeBytesAfter:reply.freeBytesAfter,runtimeAfter:reply.runtimeAfter};
}

/** Sequencing. `ports`: installer() reads the candidate installer source; checksum(); plan(); sweep(commit). Standalone
 * callers also pass leaseAssert() and status(). `optional` (inside resume-arrival) records a SKIPPED result instead of
 * refusing when the candidate predates this route; an unchanged arrival never depends on the sweep. */
export async function cleanupAfterResume({execute,candidate,grant,lease,ports,save,frozen,optional=false,now=()=>new Date()}){
 validateInstallGrant(grant,{allowExpired:true});
 const mode=execute?'cleanup-after-resume':'verify-cleanup-after-resume',startedAt=now().toISOString();
 const record={format:1,kind:'RESUME_CLEANUP_ATTEMPT',policy:RESUME_CLEANUP_POLICY,mode,candidate,installId:grant.installId,authorizationSha256:authorization(grant),startedAt,checks:{},releaseAuthorized:false};
 const check=async(name,run)=>{
  try{const value=await run();record.checks[name]={result:'PASS',...value};return value;}
  catch(error){record.checks[name]={result:'FAIL',error:String(error?.message??error)};throw error;}
 };
 try{
  assert(lease,'Owned sweep requires the matching held staging lease (the installer runs only through the coordinator guard)');
  if(ports.leaseAssert)await check('lease',()=>validateCleanupLease(ports.leaseAssert(),{lease,candidate}));
  if(ports.status)await check('deployRecord',()=>validateDeployedRecord(ports.status(),{grant,candidate}));
  frozen();
  await check('sourceChecksum',()=>validateZeroDifferenceChecksum(ports.checksum()));
  try{await check('sweepInstaller',()=>requireSweepInstaller(ports.installer()));}
  catch(error){if(!optional)throw error;record.result='SKIPPED_INSTALLER_PREDATES_ROUTE';return record;}
  const planned=await check('plan',()=>{const value=validateSweepPlanReply(ports.plan(),{grant});return {...value,removeCount:value.plan.remove.length,keepCount:value.plan.keep.length};});
  record.plan=planned.plan;record.planSha256=planned.planSha256;
  if(!execute){record.result='PLANNED_NOT_EXECUTED';return record;}
  if(planned.plan.remove.length===0){record.result='NOTHING_TO_REMOVE';save(RESUME_CLEANUP_RECORD,record);return record;}
  // The commit binds exactly the plan observed above; the server recomputes it and refuses any drift.
  frozen();
  const swept=await check('sweep',()=>validateSweepRunReply(ports.sweep({format:1,kind:SWEEP_COMMIT_KIND,planSha256:planned.planSha256}),{grant,plan:planned.plan,planSha256:planned.planSha256,runtime:planned.runtime}));
  await check('finalSourceChecksum',()=>validateZeroDifferenceChecksum(ports.checksum()));
  record.result='SWEPT';record.removed=swept.removed;record.freeBytesBefore=swept.freeBytesBefore;record.freeBytesAfter=swept.freeBytesAfter;
  save(RESUME_CLEANUP_RECORD,record);
  return record;
 }catch(error){record.result='REFUSED';record.error=String(error?.message??error);throw error;}
 finally{record.finishedAt=now().toISOString();save('resume-cleanup-'+mode+'-'+startedAt.replace(/[^0-9]/g,'')+'.json',record);}
}
