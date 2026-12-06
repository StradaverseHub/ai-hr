/** aihr-owned-build-sweep/v1 planning and orchestration on a real private fixture tree. Fabricated grants and builds only;
 * never staging, SSH or a service. The end-to-end case drives the actual sweep-install.py through the same port. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync,lstatSync,symlinkSync,realpathSync,renameSync,readdirSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {installationFixture} from './staging-install-test-fixture.mjs';
import {installHash,installJson} from './ci-install-grant.mjs';
import {planOwnedSweep,executeOwnedSweep,sweepPlanSha256,retainSweepAudit,SWEEP_COMMIT_KIND,SWEEP_RESULT_KIND,OWNED_SWEEP_POLICY,SWEEP_AUDIT_RECORDS} from './owned-build-sweep.mjs';

const SCRIPT=fileURLToPath(new URL('./sweep-install.py',import.meta.url));
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const identity=path=>{const st=lstatSync(path);return {device:st.dev,inode:st.ino};};
const save=(path,value)=>writeFileSync(path,installJson(value)+'\n',{mode:0o600});
const base=installationFixture(Date.now()-3*3600000).grant;

/** One installation as the installer leaves it. `state`: activated (resumed, bytes retained), staged (verified, never
 * activated), partial (unpack without any installer record), cleaned (normal cleanup finished). */
function install(parent,{n,baseline,next,state,packet=true,records=true}){
 const installId=uuid(n),directory=join(parent,installId);mkdirSync(directory,{mode:0o700});
 const audit=Object.fromEntries(SWEEP_AUDIT_RECORDS.map(([name])=>[name,Buffer.from('original '+name+' for '+next+'\n')]));
 const build={...base.build,nextBuildId:next,...Object.fromEntries(SWEEP_AUDIT_RECORDS.map(([name,key])=>[key,installHash(audit[name])]))};
 const grant={...base,installId,baselineBuildId:baseline,build};
 const authorization=Buffer.from(installJson(grant)+'\n');writeFileSync(join(directory,'authorization.json'),authorization,{mode:0o600});
 const authorizationSha256=installHash(authorization);
 let packetDirectory=null;
 if(packet){mkdirSync(join(directory,'packet'),{mode:0o700});mkdirSync(join(directory,'packet/bytes'),{mode:0o700});packetDirectory=identity(join(directory,'packet'));
  if(records)for(const [name]of SWEEP_AUDIT_RECORDS)writeFileSync(join(directory,'packet',name),audit[name],{mode:0o600});
  writeFileSync(join(directory,'packet/bytes/build-bundle.tar.gz'),'fictional archive bytes '+next);}
 save(join(directory,'store.json'),{format:1,installId,directory:identity(directory),packetDirectory:packetDirectory??{device:1,inode:1}});
 if(state!=='cleaned'){
  mkdirSync(join(directory,'next'),{mode:0o755});writeFileSync(join(directory,'next/BUILD_ID'),(state==='activated'?baseline:next)+'\n');writeFileSync(join(directory,'next/server.js'),'compiled '+next);
 }
 const tuple={source:grant.source,installId,buildRecordId:grant.build.buildRecordId,nextBuildId:next,authorizationSha256};
 if(state==='staged'||state==='activated')save(join(directory,'verified.json'),{format:1,kind:'CI_BUILD_STAGED_AND_VERIFIED_NOT_ACTIVE',...tuple,stagedDirectory:identity(join(directory,'next')),releaseAuthorized:false});
 return {installId,directory,grant,authorizationSha256,tuple};
}
function activate(installation,source){
 // The installer's atomic exchange: the staged directory becomes the active build, the old active build is retained.
 const {directory,grant,tuple}=installation,staged=join(directory,'next'),active=join(source,'.next');
 const swap=join(source,'.swap');renameSync(active,swap);renameSync(staged,active);renameSync(swap,staged);
 writeFileSync(join(staged,'BUILD_ID'),grant.baselineBuildId+'\n');
 save(join(directory,'activated.json'),{format:1,kind:'CI_BUILD_BYTES_ACTIVATED_NOT_FULL_ARRIVAL',...tuple,activation:{activeBuildId:grant.build.nextBuildId,retainedBuildId:grant.baselineBuildId,activeDirectory:identity(active),retainedDirectory:identity(staged)}});
}
/** B1 → B2 → B3 → B4 (running). The anchor (n=4) is the resumed installation of B4; its `next` holds B3. */
function world(t){
 const root=realpathSync(mkdtempSync(join(tmpdir(),'owned-sweep-')));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const parent=join(root,'.aihr-ci-builds'),source=join(root,'opt-ai-hr');mkdirSync(parent,{mode:0o700});mkdirSync(source);
 mkdirSync(join(source,'.next'));writeFileSync(join(source,'.next/BUILD_ID'),'B0\n');
 const chain=[];
 for(const [n,baseline,next]of [[1,'B0','B1'],[2,'B1','B2'],[3,'B2','B3'],[4,'B3','B4']]){const i=install(parent,{n,baseline,next,state:'staged'});activate(i,source);chain.push(i);}
 const [first,old,previous,anchor]=chain;
 rmSync(join(first.directory,'next'),{recursive:true});rmSync(join(first.directory,'packet'),{recursive:true});save(join(first.directory,'cleanup-result.json'),{kind:'OWNED_INSTALL_BYTES_ABSENT_AUDIT_RETAINED'});
 const retried=install(parent,{n:5,baseline:'B3',next:'B4',state:'staged'});            // same CI build B4, fresh installId
 const partial=install(parent,{n:6,baseline:'B4',next:'B9',state:'partial'});             // unpack died before verified.json
 const interrupted=install(parent,{n:7,baseline:'B4',next:'B8',state:'staged'});save(join(interrupted.directory,'cleanup-authorized.json'),{kind:'OWNED_CI_INSTALL_CLEANUP_AFTER_VERIFIED_ARRIVAL'});
 const noRecords=install(parent,{n:8,baseline:'B4',next:'B7',state:'staged',records:false});
 writeFileSync(join(parent,'notes.txt'),'not an installation');
 const outside=join(root,'outside');mkdirSync(outside,{mode:0o700});writeFileSync(join(outside,'sentinel'),'preserve');symlinkSync(outside,join(parent,uuid(9)));
 const running={buildId:'B4',directory:identity(join(source,'.next'))},previousBuild={buildId:'B3',directory:identity(join(anchor.directory,'next'))};
 const plan=()=>planOwnedSweep({parent,anchorInstallId:anchor.installId,running,previous:previousBuild});
 return {root,parent,source,outside,first,old,previous,anchor,retried,partial,interrupted,noRecords,running,previousBuild,plan};
}
const commit=plan=>({format:1,kind:SWEEP_COMMIT_KIND,planSha256:sweepPlanSha256(plan)});
/** A pure stand-in for sweep-install.py: remove exactly the intent's children and answer like the real script. */
function fakeRemover(directory,planSha256){
 const bytes=readFileSync(join(directory,'owned-sweep-intent-'+planSha256+'.json')),intent=JSON.parse(bytes);
 for(const child of intent.children)rmSync(join(directory,child.name),{recursive:true});
 const result=fakeResult(intent,bytes,planSha256);save(join(directory,'owned-sweep-result-'+planSha256+'.json'),result);return result;
}
function fakeResult(intent,bytes,planSha256){
 return {format:1,kind:SWEEP_RESULT_KIND,policy:OWNED_SWEEP_POLICY,installId:intent.installId,planSha256,intentSha256:installHash(bytes),authorizationSha256:intent.authorizationSha256,
  runningBuildId:intent.runningBuildId,previousBuildId:intent.previousBuildId,activeDirectory:intent.activeDirectory,verifiedAbsent:intent.children.map(c=>c.name),auditEvidenceRetained:true,releaseHandbackVerified:false};
}
/** The actual script. Off Linux, only its platform probe is substituted so the descriptor-relative removal still runs. */
function pythonRemover(source){
 return (directory,planSha256)=>{
  const code='import importlib.util,json,sys\nfrom unittest import mock\nspec=importlib.util.spec_from_file_location("sweep",sys.argv[1]);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)\n'
   +'with mock.patch.object(m.platform,"system",return_value="Linux"):print(json.dumps(m.sweep_install(sys.argv[2],sys.argv[3],sys.argv[4])))';
  const r=spawnSync('python3',['-c',code,SCRIPT,directory,source,planSha256],{encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
  if(r.status!==0)throw Error(r.stderr.trim().split('\n').at(-1));return JSON.parse(r.stdout);
 };
}
const keptReason=(plan,entry,child)=>plan.keep.find(k=>k.entry===entry&&k.child===child)?.reason??'';

test('plan selects only provably old owned builds and keeps the running, previous and every uncertain directory with a reason',t=>{
 const w=world(t),plan=w.plan();
 assert.deepEqual(plan.remove.map(i=>[i.installId,i.children.map(c=>c.name+':'+c.buildId+':'+c.state)]),[
  [w.old.installId,['next:B1:retained-after-activation','packet:B2:packet']],
  [w.previous.installId,['next:B2:retained-after-activation']],
  [w.partial.installId,['packet:B9:packet']],
  [w.noRecords.installId,['next:B7:staged-never-activated']],
 ]);
 assert.match(keptReason(plan,w.anchor.installId,undefined),/Anchor installation/);
 assert.match(keptReason(plan,w.previous.installId,'packet'),/running or immediately previous build B3/);
 assert.match(keptReason(plan,w.retried.installId,'next'),/running or immediately previous build B4/);
 assert.match(keptReason(plan,w.retried.installId,'packet'),/running or immediately previous build B4/);
 assert.match(keptReason(plan,w.partial.installId,'next'),/Unverified partial unpack/);
 assert.match(keptReason(plan,w.interrupted.installId,undefined),/Interrupted normal cleanup/);
 assert.match(keptReason(plan,w.noRecords.installId,'packet'),/Original audit record missing/);
 assert.match(keptReason(plan,'notes.txt',undefined),/Not an installation directory name/);
 assert.match(keptReason(plan,uuid(9),undefined),/Owned real directory required/);
 assert(!plan.keep.some(k=>k.entry===w.first.installId),'A finished normal cleanup has nothing left to report');
 assert.equal(sweepPlanSha256(w.plan()),sweepPlanSha256(plan),'Planning is read-only and deterministic');
});

test('plan refuses to protect nothing: anchor, running and previous identities are mandatory and distinct',t=>{
 const w=world(t);
 for(const bad of [{anchorInstallId:'x'},{running:{buildId:'B3',directory:w.running.directory}},{running:{buildId:'B4',directory:null}},{previous:{buildId:'',directory:null}}])
  assert.throws(()=>planOwnedSweep({parent:w.parent,anchorInstallId:w.anchor.installId,running:w.running,previous:w.previousBuild,...bad}),/Exact anchor, running and previous/);
 chmodSync(w.parent,0o755);assert.throws(()=>w.plan(),/Owned real directory required/);chmodSync(w.parent,0o700);
});

test('a replaced or relabelled old build is kept, never removed',t=>{
 const w=world(t);
 // Build the replacement first: Linux reuses a just-freed inode, which would make a delete-then-recreate look identical.
 mkdirSync(join(w.old.directory,'next.new'));writeFileSync(join(w.old.directory,'next.new/BUILD_ID'),'B1\n');rmSync(join(w.old.directory,'next'),{recursive:true});renameSync(join(w.old.directory,'next.new'),join(w.old.directory,'next'));
 writeFileSync(join(w.previous.directory,'next/BUILD_ID'),'B4\n');
 const plan=w.plan();
 assert.match(keptReason(plan,w.old.installId,'next'),/Directory identity differs/);
 assert.match(keptReason(plan,w.previous.installId,'next'),/BUILD_ID differs from its installer record/);
 assert.deepEqual(plan.remove.map(i=>i.installId+':'+i.children.map(c=>c.name).join(',')),[w.old.installId+':packet',w.partial.installId+':packet',w.noRecords.installId+':next']);
});

test('execute binds the observed plan, retains audit records, records intent and result, and leaves protected bytes alone',async t=>{
 const w=world(t),plan=w.plan(),anchorBefore=readdirSync(w.anchor.directory).sort();
 const result=await executeOwnedSweep({commit:commit(plan),plan:w.plan,source:w.source,removeInstallation:fakeRemover});
 assert.equal(result.planSha256,sweepPlanSha256(plan));assert.deepEqual(result.removed.map(r=>r.installId),plan.remove.map(i=>i.installId));
 assert(!existsSync(join(w.old.directory,'next'))&&!existsSync(join(w.old.directory,'packet'))&&!existsSync(join(w.previous.directory,'next'))&&!existsSync(join(w.partial.directory,'packet'))&&!existsSync(join(w.noRecords.directory,'next')));
 assert(existsSync(join(w.noRecords.directory,'packet'))&&!existsSync(join(w.noRecords.directory,'audit')),'A packet without retainable audit records stays');
 for(const i of [w.old,w.partial])for(const [name,key]of SWEEP_AUDIT_RECORDS)assert.equal(installHash(readFileSync(join(i.directory,'audit',name))),i.grant.build[key],name);
 for(const i of [w.old,w.previous,w.partial]){
  const intent=JSON.parse(readFileSync(join(i.directory,'owned-sweep-intent-'+result.planSha256+'.json')));
  assert.equal(intent.anchorInstallId,w.anchor.installId);assert.equal(intent.runningBuildId,'B4');assert.equal(intent.previousBuildId,'B3');assert(!existsSync(join(i.directory,'normal-cleanup.lock')));
 }
 assert(existsSync(join(w.previous.directory,'packet/bytes/build-bundle.tar.gz')),'Packet of the previous build stays');
 assert.equal(readFileSync(join(w.anchor.directory,'next/BUILD_ID'),'utf8'),'B3\n');assert.deepEqual(readdirSync(w.anchor.directory).sort(),anchorBefore);
 assert.equal(readFileSync(join(w.source,'.next/BUILD_ID'),'utf8'),'B4\n');assert(existsSync(join(w.retried.directory,'next'))&&existsSync(join(w.partial.directory,'next')));
 assert.equal(readFileSync(join(w.outside,'sentinel'),'utf8'),'preserve');
 const again=w.plan();assert.deepEqual(again.remove,[],'A finished sweep leaves nothing more to remove');
 assert(!again.keep.some(k=>/Interrupted owned sweep/.test(k.reason)));
});

test('execute refuses a drifted plan before any write',async t=>{
 const w=world(t),observed=w.plan();
 writeFileSync(join(w.parent,'late-arrival.txt'),'a new entry changes the plan');
 let calls=0;
 await assert.rejects(executeOwnedSweep({commit:commit(observed),plan:w.plan,source:w.source,removeInstallation:()=>{calls++;}}),/plan changed since the operator observed it/);
 assert.equal(calls,0);assert(existsSync(join(w.old.directory,'next'))&&existsSync(join(w.old.directory,'packet')));
 assert(!readdirSync(w.old.directory).some(name=>name.startsWith('owned-sweep-')||name==='audit'));
 await assert.rejects(executeOwnedSweep({commit:{...commit(observed),extra:true},plan:w.plan,source:w.source,removeInstallation:fakeRemover}),/Exact owned sweep commit/);
});

test('an uncertain removal stops the sweep and the next plan keeps that installation for explicit recovery',async t=>{
 const w=world(t),plan=w.plan();
 await assert.rejects(executeOwnedSweep({commit:commit(plan),plan:w.plan,source:w.source,removeInstallation:(d,s)=>({...fakeRemover(d,s),verifiedAbsent:['next']})}),/result differs from its intent/);
 assert(existsSync(join(w.previous.directory,'next')),'Later installations are untouched after a refusal');
 const v=world(t),observed=v.plan();
 await assert.rejects(executeOwnedSweep({commit:commit(observed),plan:v.plan,source:v.source,removeInstallation:directory=>{rmSync(join(directory,'next'),{recursive:true});throw Error('Transport lost');}}),/Transport lost/);
 w.old=v.old;w.plan=v.plan;w.previous=v.previous;
 assert(existsSync(join(w.previous.directory,'next')),'Later installations are untouched after a refusal');
 assert(!existsSync(join(w.old.directory,'normal-cleanup.lock')),'The lock is released even on refusal');
 assert.match(keptReason(w.plan(),w.old.installId,undefined),/Interrupted owned sweep requires explicit recovery/);
});

test('audit retention copies exact original records and refuses a differing existing copy',t=>{
 const w=world(t);retainSweepAudit(w.old.directory,w.old.grant);retainSweepAudit(w.old.directory,w.old.grant);
 writeFileSync(join(w.partial.directory,'audit'),'',{flag:'wx'});assert.throws(()=>retainSweepAudit(w.partial.directory,w.partial.grant));
 rmSync(join(w.partial.directory,'audit'));mkdirSync(join(w.partial.directory,'audit/bytes'),{recursive:true,mode:0o700});chmodSync(join(w.partial.directory,'audit'),0o700);
 writeFileSync(join(w.partial.directory,'audit/system-testing.json'),'forged',{mode:0o600});
 assert.throws(()=>retainSweepAudit(w.partial.directory,w.partial.grant),/Existing retained audit record differs/);
});

test('end to end with the actual sweep-install.py: removes the plan, keeps everything else, replays nothing',async t=>{
 const w=world(t),plan=w.plan();
 symlinkSync(w.outside,join(w.old.directory,'next/native-alias'));
 const result=await executeOwnedSweep({commit:commit(plan),plan:w.plan,source:w.source,removeInstallation:pythonRemover(w.source)});
 assert.deepEqual(result.removed.map(r=>r.result.verifiedAbsent),[['next','packet'],['next'],['packet'],['next']]);
 assert.equal(readFileSync(join(w.outside,'sentinel'),'utf8'),'preserve','Links inside a removed build are never followed');
 assert.equal(readFileSync(join(w.source,'.next/BUILD_ID'),'utf8'),'B4\n');assert.equal(readFileSync(join(w.anchor.directory,'next/BUILD_ID'),'utf8'),'B3\n');
 for(const r of result.removed)assert.deepEqual(JSON.parse(readFileSync(join(w.parent,r.installId,'owned-sweep-result-'+result.planSha256+'.json'))),r.result);
 assert.deepEqual(w.plan().remove,[]);
});

test('the actual script refuses when the previous retained build moved after planning',async t=>{
 const w=world(t),plan=w.plan();
 writeFileSync(join(w.anchor.directory,'next/BUILD_ID'),'B2\n');
 await assert.rejects(executeOwnedSweep({commit:commit(plan),plan:()=>plan,source:w.source,removeInstallation:pythonRemover(w.source)}),/immediately previous retained build changed/);
 assert(existsSync(join(w.old.directory,'next'))&&existsSync(join(w.old.directory,'packet')),'Nothing removed when the previous build is uncertain');
});
