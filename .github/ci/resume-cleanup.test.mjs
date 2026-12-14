/** aihr-cleanup-after-resume/v1 operator policy and sequencing. Fabricated fixtures and fake ports only; never SSH or staging. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,readFileSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {installationFixture} from './staging-install-test-fixture.mjs';
import {stagingInstallerCommand} from './staging-ci-promotion.mjs';
import {sweepPlanSha256,SWEEP_PLAN_KIND,SWEEP_RESULT_KIND,SWEEP_RUN_KIND,SWEEP_COMMIT_KIND,OWNED_SWEEP_POLICY} from './owned-build-sweep.mjs';
import {cleanupAfterResume,requireSweepInstaller,admitResumeCleanupEvidence,validateSweepPlanReply,RESUME_CLEANUP_POLICY,RESUME_CLEANUP_RECORD} from './resume-cleanup.mjs';

const OLD='00000000-0000-4000-8000-000000000002',INSTALLER=readFileSync(new URL('./staging-build-install.mjs',import.meta.url),'utf8');
const id=(device,inode)=>({device,inode});
function fixture(){
 const f=installationFixture(Date.now()-3*3600000),grant=f.grant;
 const plan={format:1,kind:SWEEP_PLAN_KIND,policy:OWNED_SWEEP_POLICY,parent:'/home/fixture/.aihr-ci-builds',parentDirectory:id(1,2),anchorInstallId:grant.installId,
  running:{buildId:grant.build.nextBuildId,directory:id(1,10)},previous:{buildId:grant.baselineBuildId,directory:id(1,11)},
  remove:[{installId:OLD,directory:id(1,20),authorizationSha256:'a'.repeat(64),children:[{name:'next',directory:id(1,21),buildId:'older-build',state:'retained-after-activation'},{name:'packet',directory:id(1,22),buildId:'old-build',state:'packet'}]}],
  keep:[{entry:grant.installId,reason:'Anchor installation of the running build; its previous build stays retained'}],releaseAuthorized:false};
 const runtime={installId:grant.installId,nextBuildId:grant.build.nextBuildId,pid:'4321',healthStatus:200,compiledByteInventorySha256:'c'.repeat(64),migrationLedger:{rows:2}};
 const state={plan,runtime,checksum:'',installer:INSTALLER,held:{releaseAuthorized:false,batch:'01234567-1234-4234-9234-0123456789ab',epoch:7,candidate:grant.source,phase:'arrived'},
  status:{state:'ok',ref:grant.source,built_ref:grant.source,stale_build:'0',build_id:grant.build.nextBuildId,built_build_id:grant.build.nextBuildId}};
 const lease={protocol:'aihr-staging-queue/v1',candidate:grant.source,batch:state.held.batch,epoch:7,token:'9'.repeat(64),releaseAuthorized:false};
 const events=[],saved={};
 const sweepReply=commit=>({format:1,kind:SWEEP_RUN_KIND,policy:OWNED_SWEEP_POLICY,planSha256:commit.planSha256,
  removed:state.plan.remove.map(i=>({installId:i.installId,children:i.children,result:{kind:SWEEP_RESULT_KIND,installId:i.installId,planSha256:commit.planSha256,auditEvidenceRetained:true,verifiedAbsent:i.children.map(c=>c.name),intentSha256:'e'.repeat(64)}})),
  kept:state.plan.keep,runtimeBefore:state.runtime,runtimeAfter:state.runtimeAfter??state.runtime,freeBytesBefore:6*1024**3,freeBytesAfter:8*1024**3,ownedResourceCleanupVerified:true,releaseHandbackVerified:false,releaseAuthorized:false});
 const ports={
  leaseAssert:()=>{events.push('lease');return state.held;},
  status:()=>{events.push('status');return state.status;},
  checksum:()=>{events.push('checksum');return state.checksum;},
  installer:()=>{events.push('installer');return state.installer;},
  plan:()=>{events.push('plan');return {kind:'OWNED_BUILD_SWEEP_PLANNED_NOT_EXECUTED',plan:state.plan,planSha256:state.planSha256??sweepPlanSha256(state.plan),runtime:state.runtime,freeBytes:6*1024**3,releaseAuthorized:false};},
  sweep:commit=>{events.push(['sweep',commit]);return (state.mutate??(r=>r))(sweepReply(commit));},
 };
 const options=(execute=true,extra={})=>({execute,candidate:grant.source,grant,lease,ports,save:(name,value)=>{assert(!(name in saved),'write-once evidence: '+name);saved[name]=structuredClone(value);},frozen:()=>events.push('frozen'),...extra});
 return {grant,plan,state,lease,events,saved,ports,options};
}
const attempt=saved=>Object.entries(saved).find(([name])=>name.startsWith('resume-cleanup-'))?.[1];
const sweeps=events=>events.filter(e=>Array.isArray(e));

test('verify plans only; execute commits exactly the observed plan digest and records every removal',async()=>{
 const v=fixture(),planned=await cleanupAfterResume(v.options(false));
 assert.equal(planned.result,'PLANNED_NOT_EXECUTED');assert.equal(planned.policy,RESUME_CLEANUP_POLICY);assert.deepEqual(sweeps(v.events),[]);assert.equal(v.saved[RESUME_CLEANUP_RECORD],undefined);
 assert.equal(attempt(v.saved).checks.plan.removeCount,1);
 const s=fixture(),result=await cleanupAfterResume(s.options(true));
 assert.equal(result.result,'SWEPT');assert.deepEqual(s.events.filter(e=>e!=='frozen').map(e=>Array.isArray(e)?e[0]:e),['lease','status','checksum','installer','plan','sweep','checksum']);
 assert.deepEqual(sweeps(s.events)[0][1],{format:1,kind:SWEEP_COMMIT_KIND,planSha256:sweepPlanSha256(s.plan)});
 assert.deepEqual(s.saved[RESUME_CLEANUP_RECORD].removed,[{installId:OLD,children:[{name:'next',buildId:'older-build',state:'retained-after-activation'},{name:'packet',buildId:'old-build',state:'packet'}],intentSha256:'e'.repeat(64)}]);
 assert.equal(s.saved[RESUME_CLEANUP_RECORD].freeBytesAfter,8*1024**3);assert.equal(attempt(s.saved).result,'SWEPT');
});

test('nothing to remove records completion without a sweep call',async()=>{
 const s=fixture();s.state.plan={...s.plan,remove:[]};
 assert.equal((await cleanupAfterResume(s.options(true))).result,'NOTHING_TO_REMOVE');assert.deepEqual(sweeps(s.events),[]);assert.equal(s.saved[RESUME_CLEANUP_RECORD].result,'NOTHING_TO_REMOVE');
});

test('refuses without a lease, outside arrived..capturing, or on any other deploy record',async()=>{
 const none=fixture();await assert.rejects(cleanupAfterResume({...none.options(true),lease:null}),/held staging lease/);assert.deepEqual(none.events,[]);
 for(const phase of ['claimed','installing']){const s=fixture();s.state.held={...s.state.held,phase};await assert.rejects(cleanupAfterResume(s.options(true)),/only after arrival and before handback/);assert.deepEqual(sweeps(s.events),[]);}
 for(const patch of [{state:'failed'},{stale_build:'1'},{built_build_id:'other'},{ref:'c'.repeat(40)}]){const s=fixture();s.state.status={...s.state.status,...patch};await assert.rejects(cleanupAfterResume(s.options(true)),/arrived candidate/);assert.deepEqual(sweeps(s.events),[]);}
 const other=fixture();other.state.held={...other.state.held,epoch:8};await assert.rejects(cleanupAfterResume(other.options(true)),/batch\/epoch\/candidate differs/);
});

test('refuses a dirty target source before planning and after sweeping',async()=>{
 const s=fixture();s.state.checksum='>f.st...... app/page.tsx\n';await assert.rejects(cleanupAfterResume(s.options(true)),/checksum differs/);assert(!s.events.includes('plan'));
 const after=fixture();let n=0;after.ports.checksum=()=>n++?'>f fixture\n':'';await assert.rejects(cleanupAfterResume(after.options(true)),/checksum differs/);
 assert.equal(attempt(after.saved).result,'REFUSED');assert.equal(after.saved[RESUME_CLEANUP_RECORD],undefined);
});

test('a candidate installer without the sweep modes refuses standalone and is SKIPPED inside resume-arrival',async()=>{
 const s=fixture();s.state.installer=INSTALLER.replace("'cleanup-session','sweep-plan','sweep']","'cleanup-session']");
 await assert.rejects(cleanupAfterResume(s.options(true)),/predates aihr-cleanup-after-resume/);assert(!s.events.includes('plan'));
 const o=fixture();o.state.installer=s.state.installer;const skipped=await cleanupAfterResume(o.options(true,{optional:true}));
 assert.equal(skipped.result,'SKIPPED_INSTALLER_PREDATES_ROUTE');assert(!o.events.includes('plan'));assert.equal(o.saved[RESUME_CLEANUP_RECORD],undefined);
 assert.deepEqual(requireSweepInstaller(INSTALLER),{sweepInstaller:true});
});

test('refuses a plan that is not anchored on this installation or would touch the running or previous build',async()=>{
 const cases={
  otherAnchor:p=>({...p,anchorInstallId:OLD}),
  runningMoved:p=>({...p,running:{...p.running,buildId:'other'}}),
  previousMoved:p=>({...p,previous:{...p.previous,buildId:'other'}}),
  removesAnchor:p=>({...p,remove:[{...p.remove[0],installId:p.anchorInstallId}]}),
  removesRunningBuild:p=>({...p,remove:[{...p.remove[0],children:[{...p.remove[0].children[0],buildId:p.running.buildId}]}]}),
  removesPreviousBuild:p=>({...p,remove:[{...p.remove[0],children:[{...p.remove[0].children[1],buildId:p.previous.buildId}]}]}),
  removesActiveDirectory:p=>({...p,remove:[{...p.remove[0],children:[{...p.remove[0].children[0],directory:p.running.directory}]}]}),
  removesPreviousDirectory:p=>({...p,remove:[{...p.remove[0],children:[{...p.remove[0].children[0],directory:p.previous.directory}]}]}),
  foreignChild:p=>({...p,remove:[{...p.remove[0],children:[{...p.remove[0].children[0],name:'audit'}]}]}),
  duplicate:p=>({...p,remove:[p.remove[0],p.remove[0]]}),
 };
 for(const [name,mutate]of Object.entries(cases)){const s=fixture();s.state.plan=mutate(s.plan);await assert.rejects(cleanupAfterResume(s.options(true)),Error,name);assert.deepEqual(sweeps(s.events),[],name);}
 const forged=fixture();forged.state.planSha256='0'.repeat(64);await assert.rejects(cleanupAfterResume(forged.options(true)),/plan digest differs/);
 const sick=fixture();sick.state.runtime={...sick.state.runtime,healthStatus:503};await assert.rejects(cleanupAfterResume(sick.options(true)),/healthy running anchor build/);
 assert.throws(()=>validateSweepPlanReply({kind:'OWNED_BUILD_SWEEP_PLANNED_NOT_EXECUTED',plan:{},planSha256:'',freeBytes:1,releaseAuthorized:true},{grant:fixture().grant}),/Exact owned sweep plan reply/);
});

test('refuses a sweep result that differs from the observed plan or shows a changed runtime',async()=>{
 const cases={
  otherDigest:r=>({...r,planSha256:'1'.repeat(64)}),
  fewer:r=>({...r,removed:[]}),
  partial:r=>({...r,removed:[{...r.removed[0],result:{...r.removed[0].result,verifiedAbsent:['next']}}]}),
  noAudit:r=>({...r,removed:[{...r.removed[0],result:{...r.removed[0].result,auditEvidenceRetained:false}}]}),
  restarted:r=>({...r,runtimeAfter:{...r.runtimeAfter,pid:'9999'}}),
  rebuilt:r=>({...r,runtimeAfter:{...r.runtimeAfter,compiledByteInventorySha256:'d'.repeat(64)}}),
  unverified:r=>({...r,ownedResourceCleanupVerified:false}),
 };
 for(const [name,mutate]of Object.entries(cases)){
  const s=fixture();s.state.mutate=mutate;await assert.rejects(cleanupAfterResume(s.options(true)),Error,name);
  assert.equal(attempt(s.saved).result,'REFUSED',name);assert.equal(attempt(s.saved).checks.sweep.result,'FAIL',name);assert.equal(s.saved[RESUME_CLEANUP_RECORD],undefined,name);
 }
});

test('standalone admission requires this run\'s completed resume arrival and no earlier cleanup',t=>{
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'resume-cleanup-')));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const {grant}=fixture(),candidate=grant.source,controller='b'.repeat(40),write=(name,value)=>writeFileSync(join(directory,name),JSON.stringify(value),{mode:0o600});
 const arrived={kind:'RESUME_ARRIVAL_ATTEMPT',mode:'resume-arrival',result:'ARRIVED',candidate,controller,runId:123,evidenceDirectory:directory,startedAt:'s',finishedAt:'f',arrival:{nextBuildId:grant.build.nextBuildId}};
 write('installation-grant.json',grant);
 assert.throws(()=>admitResumeCleanupEvidence({directory,candidate,controller,runId:'123'}),/missing: resume-arrival.json/);
 write('resume-arrival.json',{...arrived,result:'REFUSED'});assert.throws(()=>admitResumeCleanupEvidence({directory,candidate,controller,runId:'123'}),/completed resume-arrival/);
 rmSync(join(directory,'resume-arrival.json'));write('resume-arrival.json',arrived);
 assert.equal(admitResumeCleanupEvidence({directory,candidate,controller,runId:'123'}).grant.installId,grant.installId);
 assert.throws(()=>admitResumeCleanupEvidence({directory,candidate,controller:'c'.repeat(40),runId:'123'}),/completed resume-arrival/);
 for(const name of ['owned-cleanup.json',RESUME_CLEANUP_RECORD]){write(name,{});assert.throws(()=>admitResumeCleanupEvidence({directory,candidate,controller,runId:'123'}),/already/);rmSync(join(directory,name));}
});

test('operator commands for the sweep modes are exact and never stage or activate',()=>{
 const {grant}=fixture();
 for(const mode of ['sweep-plan','sweep'])assert.equal(stagingInstallerCommand(mode,grant.source,grant.installId,grant.build.buildRecordId),
  'cd /opt/ai-hr && /opt/node22/bin/node --env-file=.env.production --import tsx .github/ci/staging-build-install.mjs '+mode+' '+grant.source+' '+grant.installId+' '+grant.build.buildRecordId);
 assert.throws(()=>stagingInstallerCommand('sweep',grant.source,'../'+grant.installId,grant.build.buildRecordId));
});
