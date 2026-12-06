/** aihr-owned-build-sweep/v1 — server-side planning and orchestration of the owned old-build sweep.
 *
 * A release that finishes through aihr-resume-arrival/v1 cannot run the normal owned cleanup (its grant expired),
 * so its installation keeps the previous build and the CI packet under ~/.aihr-ci-builds/<installId>. This module
 * plans, for the ANCHOR installation (the one whose build is running, proven by the installer's read-only runtime
 * proof), which OTHER installations still hold owned `next`/`packet` directories that are provably neither the
 * running build nor the immediately previous retained build (the anchor's own `next`). Anything it cannot prove is
 * kept and reported with a reason; nothing in the anchor installation is ever selected.
 *
 * Execution binds the operator-observed plan digest, retains the original audit records, writes one immutable intent
 * per installation and hands the descriptor-relative removal to sweep-install.py. Ports keep fixtures pure. */
import assert from 'node:assert/strict';
import {lstatSync,readdirSync,readFileSync,existsSync,mkdirSync,openSync,writeFileSync,fsyncSync,closeSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {validateInstallGrant,installHash,installJson} from './ci-install-grant.mjs';
import {durableCleanupRecord,acquireNormalCleanupLock} from './normal-cleanup-io.mjs';

export const OWNED_SWEEP_POLICY='aihr-owned-build-sweep/v1';
export const SWEEP_PLAN_KIND='OWNED_BUILD_SWEEP_PLAN_NOT_RELEASE';
export const SWEEP_INTENT_KIND='OWNED_BUILD_SWEEP_INTENT';
export const SWEEP_COMMIT_KIND='OWNED_BUILD_SWEEP_COMMIT';
export const SWEEP_RESULT_KIND='OWNED_BUILD_SWEEP_BYTES_ABSENT_AUDIT_RETAINED';
export const SWEEP_RUN_KIND='OWNED_BUILD_SWEEP_AND_FINAL_RUNTIME_VERIFIED';
/** The original records the normal cleanup also retains, with the grant digest each one must match. */
export const SWEEP_AUDIT_RECORDS=[['system-testing.json','preparedSha256',80*1024],['successful-build.json','successfulObservationSha256',1024**2],['build-provenance.json','provenanceSha256',1024**2],['bytes/build-bundle-files.json','manifestSha256',16*1024**2]];
/** Any of these without a cleanup-result.json means a normal cleanup was interrupted: that needs explicit recovery. */
export const NORMAL_CLEANUP_MARKERS=['normal-cleanup.lock','normal-cleanup-ready.json','normal-cleanup-commit.json','normal-cleanup-consumed.json','cleanup-authorized.json','cleanup-intent.json'];
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,BUILD=/^[A-Za-z0-9_-]{1,512}$/,DIGEST=/^[a-f0-9]{64}$/;
const identity=st=>({device:st.dev,inode:st.ino});
const directoryIdentity=value=>value&&Object.keys(value).sort().join(',')==='device,inode'&&Number.isSafeInteger(value.device)&&Number.isSafeInteger(value.inode);
const reason=error=>String(error?.message??error).slice(0,500);

function ownedRecord(path,max,uid){
 const st=lstatSync(path);assert(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.uid===uid&&st.size>0&&st.size<=max,'Bounded owned installer record required: '+path.split('/').slice(-2).join('/'));
 return readFileSync(path);
}
function ownedDirectory(path,uid,{private:exact=false}={}){
 const st=lstatSync(path);assert(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===uid&&(!exact||(st.mode&0o777)===0o700),'Owned real directory required: '+path.split('/').slice(-2).join('/'));
 return st;
}
function buildIdOf(directory,uid){
 const value=ownedRecord(join(directory,'BUILD_ID'),513,uid).toString('utf8').trim();assert(BUILD.test(value),'Bounded Next build identity required');return value;
}
const absent=path=>{try{lstatSync(path);return false;}catch(error){if(error.code==='ENOENT')return true;throw error;}};

/** The retained audit digests for one installation: already under audit/, or still in the packet (copied at execution). */
function auditSources(directory,grant,uid){
 return SWEEP_AUDIT_RECORDS.map(([name,key,bound])=>{
  const retained=join(directory,'audit',name),original=join(directory,'packet',name);
  const path=absent(retained)?original:retained;
  assert(!absent(path),'Original audit record missing, packet cannot be removed: '+name);
  assert(installHash(ownedRecord(path,bound,uid))===grant.build[key],'Original audit record differs from the installation grant: '+name);
  return name;
 });
}

/** One sibling installation. Returns its removable children (possibly none) and every kept child with a reason.
 * Throws when the installation as a whole cannot be proven; the caller keeps it with that reason. */
export function classifyInstallation({parent,name,running,previous,uid=process.getuid()}){
 assert(UUID.test(name),'Not an installation directory name');
 const directory=join(parent,name),st=ownedDirectory(directory,uid,{private:true});
 assert(realpathSync(directory)===directory,'Canonical installation directory required');
 const authorization=ownedRecord(join(directory,'authorization.json'),32*1024,uid),grant=validateInstallGrant(JSON.parse(authorization),{allowExpired:true});
 assert(authorization.equals(Buffer.from(installJson(grant)+'\n'))&&grant.installId===name,'Immutable canonical installation grant differs');
 const authorizationSha256=installHash(authorization);
 const store=JSON.parse(ownedRecord(join(directory,'store.json'),4096,uid));
 assert(store.installId===name&&isDeepStrictEqual(store.directory,identity(st)),'Installation directory identity changed');
 const finished=existsSync(join(directory,'cleanup-result.json'));
 for(const marker of NORMAL_CLEANUP_MARKERS)assert(finished||absent(join(directory,marker)),'Interrupted normal cleanup requires explicit recovery ('+marker+')');
 for(const entry of readdirSync(directory)){const m=/^owned-sweep-intent-([a-f0-9]{64})\.json$/.exec(entry);assert(!m||existsSync(join(directory,'owned-sweep-result-'+m[1]+'.json')),'Interrupted owned sweep requires explicit recovery');}
 const protectedDirectories=[running.directory,previous.directory].filter(Boolean),protectedBuilds=[running.buildId,previous.buildId];
 const children=[],kept=[];
 const consider=(child,prove)=>{
  const path=join(directory,child);if(absent(path))return;
  try{
   const value=prove(path);
   assert(!protectedDirectories.some(d=>isDeepStrictEqual(d,value.directory)),'Child is the running or previous build directory');
   assert(!protectedBuilds.includes(value.buildId),'Child carries the running or immediately previous build '+value.buildId);
   children.push({name:child,...value});
  }catch(error){kept.push({entry:name,child,reason:reason(error)});}
 };
 consider('next',path=>{
  const child=ownedDirectory(path,uid);let expected,buildId,state;
  if(existsSync(join(directory,'activated.json'))){
   const a=JSON.parse(ownedRecord(join(directory,'activated.json'),1024**2,uid));
   assert(a.installId===name&&a.source===grant.source&&a.authorizationSha256===authorizationSha256&&a.activation?.activeBuildId===grant.build.nextBuildId&&a.activation.retainedBuildId===grant.baselineBuildId&&directoryIdentity(a.activation.retainedDirectory),'Activation record differs from the installation grant');
   expected=a.activation.retainedDirectory;buildId=grant.baselineBuildId;state='retained-after-activation';
  }else{
   assert(existsSync(join(directory,'verified.json')),'Unverified partial unpack: no installer record proves this directory');
   const v=JSON.parse(ownedRecord(join(directory,'verified.json'),1024**2,uid));
   assert(v.installId===name&&v.source===grant.source&&v.authorizationSha256===authorizationSha256&&v.nextBuildId===grant.build.nextBuildId&&directoryIdentity(v.stagedDirectory),'Staging record differs from the installation grant');
   expected=v.stagedDirectory;buildId=grant.build.nextBuildId;state='staged-never-activated';
  }
  assert(isDeepStrictEqual(identity(child),expected),'Directory identity differs from its installer record');
  assert(buildIdOf(path,uid)===buildId,'BUILD_ID differs from its installer record');
  return {directory:expected,buildId,state};
 });
 consider('packet',path=>{
  const child=ownedDirectory(path,uid,{private:true});
  assert(directoryIdentity(store.packetDirectory)&&isDeepStrictEqual(identity(child),store.packetDirectory),'Packet identity differs from its installer record');
  auditSources(directory,grant,uid);
  return {directory:store.packetDirectory,buildId:grant.build.nextBuildId,state:'packet'};
 });
 return {installation:{installId:name,directory:identity(st),authorizationSha256,children},kept};
}

/** Read-only. `anchor`, `running` and `previous` come from the installer's runtime proof, never from the request. */
export function planOwnedSweep({parent,anchorInstallId,running,previous,uid=process.getuid()}){
 assert(UUID.test(anchorInstallId??'')&&BUILD.test(running?.buildId??'')&&directoryIdentity(running.directory)&&BUILD.test(previous?.buildId??'')&&running.buildId!==previous.buildId
  &&(previous.directory===null||directoryIdentity(previous.directory)),'Exact anchor, running and previous build identities required');
 const st=ownedDirectory(parent,uid,{private:true});assert(realpathSync(parent)===parent&&parent.endsWith('/.aihr-ci-builds'),'Canonical private builds parent required');
 const remove=[],keep=[];
 for(const name of readdirSync(parent).sort()){
  if(name===anchorInstallId){keep.push({entry:name,reason:'Anchor installation of the running build; its previous build stays retained'});continue;}
  try{const {installation,kept}=classifyInstallation({parent,name,running,previous,uid});if(installation.children.length)remove.push(installation);keep.push(...kept);}
  catch(error){keep.push({entry:name,reason:reason(error)});}
 }
 return {format:1,kind:SWEEP_PLAN_KIND,policy:OWNED_SWEEP_POLICY,parent,parentDirectory:identity(st),anchorInstallId,running,previous,remove,keep,releaseAuthorized:false};
}
export const sweepPlanSha256=plan=>installHash(installJson(plan));
export function validateSweepCommit(value){
 assert(value&&Object.keys(value).sort().join(',')==='format,kind,planSha256'&&value.format===1&&value.kind===SWEEP_COMMIT_KIND&&DIGEST.test(value.planSha256),'Exact owned sweep commit required');
 return value;
}

function fsyncDirectory(path){const fd=openSync(path,'r');try{fsyncSync(fd);}finally{closeSync(fd);}}
/** Copy (never move) the original audit records out of the packet before it is removed. Existing copies must match. */
export function retainSweepAudit(directory,grant,uid=process.getuid()){
 for(const folder of [join(directory,'audit'),join(directory,'audit/bytes')]){if(absent(folder))mkdirSync(folder,{mode:0o700});ownedDirectory(folder,uid,{private:true});}
 for(const [name,key,bound]of SWEEP_AUDIT_RECORDS){
  const path=join(directory,'audit',name);
  if(!absent(path)){assert(installHash(ownedRecord(path,bound,uid))===grant.build[key],'Existing retained audit record differs: '+name);continue;}
  const bytes=ownedRecord(join(directory,'packet',name),bound,uid);assert(installHash(bytes)===grant.build[key],'Original audit record differs: '+name);
  const fd=openSync(path,'wx',0o600);try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}fsyncDirectory(join(path,'..'));
 }
 for(const folder of [join(directory,'audit/bytes'),join(directory,'audit'),directory])fsyncDirectory(folder);
}

/** Recompute the plan, require the operator-observed digest, then remove one installation at a time under its
 * normal-cleanup lock. A crash leaves the lock and intent in place, so the next plan keeps that installation for
 * explicit recovery instead of guessing. `removeInstallation` is sweep-install.py on staging. */
export async function executeOwnedSweep({commit,plan:makePlan,source,removeInstallation,uid=process.getuid(),now=()=>new Date()}){
 validateSweepCommit(commit);
 const plan=makePlan(),planSha256=sweepPlanSha256(plan);
 assert(planSha256===commit.planSha256,'Owned sweep plan changed since the operator observed it; nothing removed');
 const removed=[];
 for(const installation of plan.remove){
  const directory=join(plan.parent,installation.installId);
  const release=acquireNormalCleanupLock(join(directory,'normal-cleanup.lock'),{policy:OWNED_SWEEP_POLICY,installId:installation.installId,planSha256,pid:process.pid});
  try{
   const grant=validateInstallGrant(JSON.parse(ownedRecord(join(directory,'authorization.json'),32*1024,uid)),{allowExpired:true});
   if(installation.children.some(child=>child.name==='packet'))retainSweepAudit(directory,grant,uid);
   const intent={format:1,kind:SWEEP_INTENT_KIND,policy:OWNED_SWEEP_POLICY,planSha256,installId:installation.installId,directory:installation.directory,
    authorizationSha256:installation.authorizationSha256,sourceDirectory:source,anchorInstallId:plan.anchorInstallId,activeDirectory:plan.running.directory,
    runningBuildId:plan.running.buildId,previousDirectory:plan.previous.directory,previousBuildId:plan.previous.buildId,children:installation.children};
   durableCleanupRecord(join(directory,'owned-sweep-intent-'+planSha256+'.json'),intent);
   const result=await removeInstallation(directory,planSha256);
   assert(result?.kind===SWEEP_RESULT_KIND&&result.policy===OWNED_SWEEP_POLICY&&result.installId===installation.installId&&result.planSha256===planSha256
    &&result.intentSha256===installHash(installJson(intent)+'\n')&&result.authorizationSha256===installation.authorizationSha256&&result.runningBuildId===plan.running.buildId
    &&result.auditEvidenceRetained===true&&isDeepStrictEqual(result.verifiedAbsent,installation.children.map(child=>child.name)),'Owned sweep result differs from its intent');
   for(const child of installation.children)assert(absent(join(directory,child.name)),'Planned child remains after the sweep');
   removed.push({installId:installation.installId,children:installation.children,result});
  }finally{release();}
 }
 return {format:1,kind:'OWNED_BUILD_SWEEP_EXECUTED',policy:OWNED_SWEEP_POLICY,planSha256,removed,kept:plan.keep,finishedAt:now().toISOString(),releaseAuthorized:false};
}
