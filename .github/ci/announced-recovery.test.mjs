/** aihr-announced-unlaunched-recovery/v1 admission, controller binding and sequencing. Fixture transport only. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,mkdtempSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {installationFixture} from './staging-install-test-fixture.mjs';
import {installHash,installJson} from './ci-install-grant.mjs';
import {transferAndLaunchCiBuild,validatePrelaunchState} from './staging-ci-promotion.mjs';
import {strictPendingCommand} from './staging-transport.mjs';
import {WORKFLOW_ID,WORKFLOW_PATH} from './release-policy.mjs';
import {ANNOUNCED_RECOVERY_POLICY,ANNOUNCED_HOSTED_TESTS,announcedStateProbeCommand,parseAnnouncedRecords,validateAnnouncedState,announcedPendingCommand,
 requireReviewedAnnouncedController,validateAnnouncedControllerDelta,parseNameStatus,validateAnnouncedWorkflowDelta,bindAnnouncedController,sameBinding} from './announced-recovery.mjs';
const candidate='d50f6a9f51279bb523629459f5ae67acb30b409c',baseline='cf442368dd70a4b186dca825baf522c78b5b700f',buildId='ytOO14uPUYdZGmy0gPEKA';
// The 18 Dec 2026 incident, as `deploy-state.sh status` printed it.
const incident=()=>({state:'incomplete',phase:'done',ref:candidate,pid:'1234',exit_code:'0',build_id:buildId,built_ref:baseline,built_build_id:buildId,stale_build:'1'});
const records=()=>({'current.ref':baseline,'current.result':'ok','current.build_id':buildId,'current.exit_code':'0','last-ok.ref':baseline,'last-ok.build_id':buildId,'pending.ref':candidate,deploy_running:'0'});

test('the incident state is admitted, and the last complete ok record becomes the baseline',()=>{
 assert.deepEqual(validateAnnouncedState(incident(),records(),{candidate}),{policy:ANNOUNCED_RECOVERY_POLICY,candidate,baseline,baselineBuildId:buildId});
 // The admitted state is exactly the pending form the existing launch-time check already accepts.
 assert.equal(validatePrelaunchState(incident(),{baseline,baselineBuildId:buildId,candidate,announced:true}).state,'incomplete');
});
test('the normal deploy path still refuses the incomplete state',()=>{
 assert.throws(()=>validatePrelaunchState(incident(),{baseline,baselineBuildId:buildId,candidate}),/Initially ready exact baseline required/);
 // readyProductionBaseline (scripts/gate-impact-git.ts) is exercised in test/release-announced-recovery.test.ts.
});
test('pending ref mismatch refuses',()=>{
 for(const patch of [{ref:'e'.repeat(40)}])assert.throws(()=>validateAnnouncedState({...incident(),...patch},records(),{candidate}),/Pending source differs/);
 assert.throws(()=>validateAnnouncedState(incident(),{...records(),'pending.ref':'e'.repeat(40)},{candidate}),/Pending source differs/);
 assert.throws(()=>validateAnnouncedState(incident(),records(),{candidate:'e'.repeat(40)}),/Pending source differs/);
});
test('a running deploy.sh refuses, whatever the records say',()=>{
 assert.throws(()=>validateAnnouncedState(incident(),{...records(),deploy_running:'1'},{candidate}),/deploy.sh process is running/);
 for(const state of ['running','died','failed','ok','stale-build','unknown'])assert.throws(()=>validateAnnouncedState({...incident(),state},records(),{candidate}),/requires deploy state incomplete/);
 assert.throws(()=>validateAnnouncedState({...incident(),phase:'snapshot-changing'},records(),{candidate}),/kept changing/);
});
test('baseline build mismatch refuses: the running build must be the untouched last ok build',()=>{
 for(const [patch,message] of [[{build_id:'other'},/Running build differs/],[{built_build_id:'other'},/Running build differs/],[{built_ref:'-'},/baseline commit required/],[{built_ref:candidate},/baseline commit required/],[{stale_build:'0'},/still differ/]])
  assert.throws(()=>validateAnnouncedState({...incident(),...patch},records(),{candidate}),message);
 for(const patch of [{'current.result':'failed'},{'current.result':''},{'current.exit_code':'1'}])assert.throws(()=>validateAnnouncedState(incident(),{...records(),...patch},{candidate}),/complete ok deploy/);
 for(const patch of [{'current.ref':'e'.repeat(40)},{'current.build_id':'other'}])assert.throws(()=>validateAnnouncedState(incident(),{...records(),...patch},{candidate}),/Current ok record differs/);
 for(const patch of [{'last-ok.ref':'e'.repeat(40)},{'last-ok.build_id':'other'}])assert.throws(()=>validateAnnouncedState(incident(),{...records(),...patch},{candidate}),/Last ok record differs/);
});
test('record probe is read-only, bounded and parsed strictly',()=>{
 const command=announcedStateProbeCommand();
 for(const forbidden of ['deploy-state.sh pending','kv_set','> ','>>','rm ','mv '])assert(!command.includes(forbidden),forbidden);
 assert.match(command,/pgrep -f '\[d\]eploy\/deploy\\\.sh'/);
 assert.throws(()=>announcedStateProbeCommand('/tmp/x'));
 const text=Object.entries(records()).map(([k,v])=>k+'='+v).join('\n')+'\n';
 assert.deepEqual(parseAnnouncedRecords(text),records());
 assert.throws(()=>parseAnnouncedRecords(text+'current.ref=x\n'),/duplicated/);
 assert.throws(()=>parseAnnouncedRecords(text+'pending.at=1\n'),/Unexpected/);
 assert.throws(()=>parseAnnouncedRecords(text.replace('deploy_running=0\n','')),/Deploy process observation missing/);
});
test('the probe really reports only identity fields and the deploy.sh process, and never matches itself',()=>{
 const sed=String.raw`sed -n "s/^\(ref\|result\|build_id\|exit_code\)=/$f.\1=/p"`;
 assert(announcedStateProbeCommand().includes(sed));
 if(process.platform!=='linux')return;
 // GNU sed/pgrep on Linux (hosted integrity runner): run the real probe against a fixture state directory.
 const dir=mkdtempSync(join(tmpdir(),'aihr-announced-'));
 try{
  writeFileSync(join(dir,'current'),`ref=${baseline}\npid=1\nlog=/x\nstarted_at=1\nphase=done\nresult=ok\nexit_code=0\nbuild_id=${buildId}\nfinished_at=2\n`);
  writeFileSync(join(dir,'last-ok'),`ref=${baseline}\npid=1\nphase=done\nresult=\nexit_code=0\nbuild_id=${buildId}\n`);
  writeFileSync(join(dir,'pending'),`ref=${candidate}\nat=3\n`);
  const command=announcedStateProbeCommand().replace("S='/var/tmp/aihr-deploy'","S='"+dir+"'");
  // last-ok is a copy of the finished current record with result normalized empty; its extra fields are reported too.
  assert.deepEqual(parseAnnouncedRecords(execFileSync('bash',['-c',command],{encoding:'utf8'})),{...records(),'last-ok.result':'','last-ok.exit_code':'0'});
  assert.equal(validateAnnouncedState(incident(),parseAnnouncedRecords(execFileSync('bash',['-c',command],{encoding:'utf8'})),{candidate}).baseline,baseline);
  rmSync(join(dir,'pending'));assert.throws(()=>execFileSync('bash',['-c',command],{stdio:'ignore'}),'a missing record fails the probe');
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('pending is asserted for the exact candidate and never rewritten',()=>{
 const command=announcedPendingCommand(candidate);
 assert(!command.includes('deploy-state.sh pending'));assert(command.includes("test -f '/var/tmp/aihr-deploy/pending'"));assert(command.includes("= '"+candidate+"'"));
 assert(strictPendingCommand(candidate).includes("test ! -e '/var/tmp/aihr-deploy/pending'"),'Normal route still requires no prior announcement');
 assert.throws(()=>announcedPendingCommand('abc'));assert.throws(()=>announcedPendingCommand(candidate,'/tmp'));
});
test('execution requires the exact reviewed operator controller',()=>{
 const controller='c'.repeat(40);
 assert.throws(()=>requireReviewedAnnouncedController({execute:true,controller,reviewedController:undefined}),/AIHR_ANNOUNCED_REVIEWED_CONTROLLER/);
 assert.throws(()=>requireReviewedAnnouncedController({execute:true,controller,reviewedController:'d'.repeat(40)}));
 requireReviewedAnnouncedController({execute:true,controller,reviewedController:controller});
 requireReviewedAnnouncedController({execute:false,controller,reviewedController:undefined});
 assert.throws(()=>requireReviewedAnnouncedController({execute:false,controller,reviewedController:'d'.repeat(40)}));
});
test('controller delta is bounded to the route files; application, plan, grant and installer code must be unchanged',()=>{
 const base=['.github/ci/announced-recovery.mjs','.github/ci/announced-recovery.test.mjs','.github/ci/operator-release.mjs'];
 assert.deepEqual(validateAnnouncedControllerDelta([...base,'.github/ci/release-ci.mjs']),[...base,'.github/ci/release-ci.mjs'].sort());
 for(const extra of ['.github/ci/ci-install-grant.mjs','.github/ci/plan.mjs','.github/ci/release-policy.mjs','.github/ci/staging-build-install.mjs','scripts/gate-impact-git.ts','deploy/deploy.sh','package.json'])
  assert.throws(()=>validateAnnouncedControllerDelta([...base,extra]),/outside the announced-recovery delta/);
 assert.throws(()=>validateAnnouncedControllerDelta(['.github/ci/release-ci.mjs']),/Incomplete/);
});
test('controller delta is read without rename detection: renames, copies and deletions are caught',()=>{
 assert.deepEqual(parseNameStatus('M\t.github/ci/operator-release.mjs\nA\t.github/ci/announced-recovery.mjs\n'),['.github/ci/operator-release.mjs','.github/ci/announced-recovery.mjs']);
 for(const line of ['D\t.github/ci/release-ci.mjs','R100\t.github/ci/plan.mjs\t.github/ci/release-ci.mjs','C090\t.github/ci/plan.mjs\t.github/ci/release-ci.mjs','T\t.github/ci/release-ci.mjs'])
  assert.throws(()=>parseNameStatus(line),/Only added or modified/);
 assert.throws(()=>parseNameStatus(''),/nonempty/);
 // A rename of an unlisted file onto an allowlisted path, seen with --no-renames, exposes the unlisted source path.
 const base=['A\t.github/ci/announced-recovery.mjs','A\t.github/ci/announced-recovery.test.mjs','M\t.github/ci/operator-release.mjs'];
 assert.throws(()=>parseNameStatus([...base,'D\t.github/ci/plan.mjs','A\t.github/ci/gh-api-retry.mjs'].join('\n')),/Only added or modified/);
 assert.throws(()=>validateAnnouncedControllerDelta(parseNameStatus([...base,'M\t.github/ci/plan.mjs'].join('\n'))),/outside/);
 // Real git: rename detection would hide plan.mjs; --no-renames shows it.
 const dir=mkdtempSync(join(tmpdir(),'aihr-rename-'));
 try{
  const g=(...a)=>execFileSync('git',['-C',dir,'-c','user.email=t@example.invalid','-c','user.name=t',...a],{encoding:'utf8'}).trim();
  g('init','-q');mkdirSync(join(dir,'.github/ci'),{recursive:true});
  writeFileSync(join(dir,'.github/ci/plan.mjs'),'export const plan=1;\n'.repeat(20));g('add','.');g('commit','-qm','a');const a=g('rev-parse','HEAD');
  g('mv','.github/ci/plan.mjs','.github/ci/gh-api-retry.mjs');g('commit','-qm','b');const b=g('rev-parse','HEAD');
  assert.equal(g('-c','diff.renames=true','diff','--name-only','-M',a,b),'.github/ci/gh-api-retry.mjs');
  assert.throws(()=>parseNameStatus(g('diff','--name-status','--no-renames',a,b,'--')),/allowed: D\t\.github\/ci\/plan\.mjs/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('workflow may only gain the hosted tests in one integrity step',()=>{
 const before='a: 1\n        run: node --experimental-strip-types --test .github/ci/x.test.mjs\nb: 2';
 const after=before.replace('x.test.mjs','x.test.mjs '+ANNOUNCED_HOSTED_TESTS.join(' '));
 assert(validateAnnouncedWorkflowDelta(before,after));
 assert.throws(()=>validateAnnouncedWorkflowDelta(before,after.replace('b: 2','b: 3')));
 assert.throws(()=>validateAnnouncedWorkflowDelta(before,before.replace('x.test.mjs','x.test.mjs .github/ci/other.test.mjs')));
 assert.throws(()=>validateAnnouncedWorkflowDelta(before,before),/exactly one/);
 const live=readFileSync('.github/workflows/alpha-staging.yml','utf8');
 for(const t of ANNOUNCED_HOSTED_TESTS)assert(live.includes(' '+t),'hosted integrity runs '+t);
});
const gate={id:50290160997,head_sha:baseline};
test('equal controllers need no binding; a different controller needs ancestry, bounded delta and a hosted diagnostic',()=>{
 const same=bindAnnouncedController({run:gate,runId:'50290160997',verificationController:baseline,controllerRoot:'/nonexistent',git:()=>{throw Error('no git needed');}});
 assert.deepEqual(same,{kind:'REVIEWED_ANNOUNCED_RECOVERY_CONTROLLER',policy:ANNOUNCED_RECOVERY_POLICY,runId:50290160997,controller:baseline,verificationController:baseline,delta:[],verificationDiagnostic:null});
 const reviewed='f'.repeat(40),workflowBefore='run: node --experimental-strip-types --test .github/ci/x.test.mjs',workflowAfter=workflowBefore+' '+ANNOUNCED_HOSTED_TESTS.join(' ');
 const git=({ancestor=true,files=['.github/ci/announced-recovery.mjs','.github/ci/announced-recovery.test.mjs','.github/ci/operator-release.mjs','.github/workflows/alpha-staging.yml'],after=workflowAfter}={})=>(...args)=>{
  if(args[0]==='merge-base'){if(!ancestor)throw Error('not ancestor');return '';}
  if(args[0]==='diff'){assert.deepEqual(args.slice(1,3),['--name-status','--no-renames']);return files.map(f=>f.includes('\t')?f:'M\t'+f).join('\n');}
  if(args[0]==='show')return args[1].startsWith(baseline)?workflowBefore:after;
  throw Error('unexpected git '+args.join(' '));
 };
 const now=Date.now(),created=new Date(now-3600000).toISOString();
 const names=['resolve','typecheck','migrations','test','controller-tests','plan','runner-diagnostics','build','browser','verify','deployment-hold'];
 const diagnostic={run:{id:7,repository:{id:1333414856,full_name:'StradaverseHub/ai-hr'},head_repository:{id:1333414856},workflow_id:WORKFLOW_ID,path:WORKFLOW_PATH,event:'workflow_dispatch',head_sha:reviewed,status:'completed',conclusion:'success',run_attempt:1,display_title:'CI controller checks · claude/release-announced-recovery',created_at:created},
  jobs:names.map((name,i)=>({id:100+i,name,run_id:7,head_sha:reviewed,run_attempt:1,status:'completed',conclusion:['resolve','deployment-hold'].includes(name)?'success':'skipped',steps:name==='resolve'?[{name:'CI integrity regression checks',conclusion:'success'}]:[]}))};
 const args=extra=>({run:gate,runId:50290160997,verificationController:reviewed,controllerRoot:'/nonexistent',git:git(),diagnostic,...extra});
 assert.throws(()=>bindAnnouncedController(args({git:git({ancestor:false})})),/descend from the gate controller/);
 assert.throws(()=>bindAnnouncedController(args({git:git({files:['.github/ci/announced-recovery.mjs','.github/ci/announced-recovery.test.mjs','.github/ci/operator-release.mjs','.github/ci/ci-install-grant.mjs']})})),/outside/);
 assert.throws(()=>bindAnnouncedController(args({git:git({after:workflowAfter+'\nextra: 1'})})),/Workflow/);
 assert.throws(()=>bindAnnouncedController(args({diagnostic:null})),/controller-only diagnostic/);
 // The diagnostic must be the alpha-staging controller-only run on the reviewed controller, judged by the unchanged validator.
 assert.throws(()=>bindAnnouncedController(args({diagnostic:{...diagnostic,run:{...diagnostic.run,workflow_id:1}}})),/controller-only diagnostic/);
 assert.throws(()=>bindAnnouncedController(args({diagnostic:{...diagnostic,run:{...diagnostic.run,head_sha:baseline}}})),/controller-only diagnostic/);
 const bound=bindAnnouncedController(args());
 assert.equal(bound.controller,baseline);assert.equal(bound.verificationController,reviewed);assert.equal(bound.verificationDiagnostic.runId,7);
 assert.deepEqual(bound.delta,['.github/ci/announced-recovery.mjs','.github/ci/announced-recovery.test.mjs','.github/ci/operator-release.mjs','.github/workflows/alpha-staging.yml']);
 assert.throws(()=>bindAnnouncedController(args({run:{...gate,id:1}})),/Exact gate run/);
 assert(sameBinding(same,{...same}));assert.throws(()=>sameBinding(same,{...same,controller:reviewed}),/binding changed/);
});

/** Sequencing through the unchanged shared promotion: assert pending (no write), re-transfer, initialize, packet,
 * announced revalidation, launch. A deploy starting under us before launch stops everything. */
function seams({runningAt=null}={}){
 const f=installationFixture(),grant=f.grant,evidence={...f.evidence,evidenceDirectory:'/private/original-ci-evidence'},events=[],saved={};
 let revalidations=0;
 const ack={installId:grant.installId,packetDirectory:'/home/fixture/.aihr-ci-builds/'+grant.installId+'/packet',authorizationSha256:installHash(Buffer.from(installJson(grant)+'\n')),releaseAuthorized:false};
 const pendingCommand=announcedPendingCommand(candidate);
 const options={grant,evidence,official:{buildLaunchCommand:(source,dir,state,baked,attempt)=>'detached --testing-build-record='+baked+' --ci-build='+attempt},
  ssh:command=>{events.push(command===pendingCommand?'assert-pending':command.endsWith(' initialize')?'initialize':'launch');return command.endsWith(' initialize')?JSON.stringify(ack):'started';},
  transferSource:()=>events.push('source'),transferPacket:()=>events.push('packet'),frozen:()=>{},
  revalidate:async()=>{revalidations++;events.push('revalidate');validateAnnouncedState(incident(),{...records(),deploy_running:revalidations===runningAt?'1':'0'},{candidate});},
  save:(name,value)=>{saved[name]=value;},pendingCommand};
 return {events,saved,options,grant};
}
test('accepted path re-transfers the source and launches the gate-verified packet without rewriting pending',async()=>{
 const s=seams();await transferAndLaunchCiBuild(s.options);
 assert.deepEqual(s.events,['revalidate','assert-pending','source','initialize','packet','revalidate','launch']);
 assert.equal(s.saved['launch.json'].testingBuildRecordId,s.grant.build.buildRecordId);
});
test('a deploy observed at either revalidation never launches',async()=>{
 for(const at of [1,2]){const s=seams({runningAt:at});await assert.rejects(transferAndLaunchCiBuild(s.options),/deploy.sh process is running/);assert(!s.events.includes('launch'));}
});
