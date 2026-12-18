/** aihr-announced-unlaunched-recovery/v1 — continue ONE normal CI-build deploy that announced and transferred
 * source but never launched deploy.sh.
 *
 * Admitted state, and nothing else: `deploy-state.sh pending <exact candidate>` was written, the candidate source
 * was rsynced, and the operator exited before the detached launch (18 Dec 2026: a transient GitHub rate limit in the
 * post-transfer revalidation). `status` then reports state=incomplete, ref=candidate, stale_build=1, while the last
 * clean deploy record (current result=ok, mirrored in last-ok) still names the untouched running build. The normal
 * `deploy` refuses that record (readyProductionBaseline), correctly. This route treats exactly that last ok record
 * as the baseline, re-proves the same gate evidence, lease, profile, environment and unmigrated ledger, re-runs the
 * idempotent canonical transfer and launches the same gate-verified CI build packet. It never writes deploy-state
 * records (the existing pending marker is only asserted), never builds on the host and never weakens a normal check.
 * Pure policy only; operator-release.mjs supplies the SSH/rsync/GitHub ports. */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {validateRecoveryControllerDiagnostic} from './focused-recovery-policy.mjs';
export const ANNOUNCED_RECOVERY_POLICY='aihr-announced-unlaunched-recovery/v1';
export const STATE_DIRECTORY='/var/tmp/aihr-deploy';
const sha=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
const buildId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,512}$/.test(value);
const quote=value=>"'"+value.replaceAll("'","'\"'\"'")+"'";
/** Read-only: the three deploy-state records' identity fields plus whether any deploy.sh process is alive.
 * `[d]eploy/deploy\.sh` cannot match this probe's own command line (guard wrapper included). */
export function announcedStateProbeCommand(stateDir=STATE_DIRECTORY){
 assert(stateDir===STATE_DIRECTORY,'Canonical staging deploy-state directory required');
 return [
  'set -eu',
  'S='+quote(stateDir),
  'test -d "$S"',
  'test ! -L "$S"',
  'for f in current last-ok pending; do test -f "$S/$f"; test ! -L "$S/$f"; sed -n "s/^\\(ref\\|result\\|build_id\\|exit_code\\)=/$f.\\1=/p" "$S/$f"; done',
  'command -v pgrep >/dev/null',
  "if pgrep -f '[d]eploy/deploy\\.sh' >/dev/null; then echo deploy_running=1; else echo deploy_running=0; fi",
 ].join('\n');
}
export function parseAnnouncedRecords(text){
 assert(typeof text==='string'&&Buffer.byteLength(text)<=16*1024,'Bounded deploy-state record probe required');
 const out={};
 for(const line of text.split('\n')){
  if(line==='')continue;
  const m=/^((?:current|last-ok|pending)\.(?:ref|result|build_id|exit_code)|deploy_running)=(.*)$/.exec(line);
  assert(m&&!(m[1] in out),'Unexpected or duplicated deploy-state record field');
  out[m[1]]=m[2];
 }
 assert(['0','1'].includes(out.deploy_running),'Deploy process observation missing');
 return out;
}
/** The whole admission rule. `status` is the parsed `deploy-state.sh status`; `records` the parsed probe. */
export function validateAnnouncedState(status,records,{candidate}){
 assert(sha(candidate),'Exact candidate SHA required');
 assert(records?.deploy_running==='0','A deploy.sh process is running; wait for it or use its own recovery route');
 assert(status?.state==='incomplete','Announced-unlaunched recovery requires deploy state incomplete; found '+status?.state);
 assert(status.phase!=='snapshot-changing','Deploy-state records kept changing; retry when quiet');
 assert(status.ref===candidate&&records['pending.ref']===candidate,'Pending source differs from the exact verified candidate');
 assert(status.stale_build==='1','Announced source must still differ from the running build');
 const baseline=status.built_ref,baselineBuildId=status.built_build_id;
 assert(sha(baseline)&&baseline!==candidate,'Last complete ok baseline commit required');
 assert(buildId(baselineBuildId)&&status.build_id===baselineBuildId,'Running build differs from the last complete ok build');
 assert(records['current.result']==='ok'&&records['current.exit_code']==='0','The deploy record before the announcement must be a complete ok deploy');
 assert(records['current.ref']===baseline&&records['current.build_id']===baselineBuildId,'Current ok record differs from the running baseline');
 assert(records['last-ok.ref']===baseline&&records['last-ok.build_id']===baselineBuildId,'Last ok record differs from the running baseline');
 return {policy:ANNOUNCED_RECOVERY_POLICY,candidate,baseline,baselineBuildId};
}
/** Replaces strictPendingCommand for this route only: asserts the EXISTING marker, never (re)writes it. */
export function announcedPendingCommand(ref,dir='/opt/ai-hr',stateDir=STATE_DIRECTORY){
 assert(sha(ref)&&dir==='/opt/ai-hr'&&stateDir===STATE_DIRECTORY,'Invalid announced pending identity');
 const pending=join(stateDir,'pending');
 return [
  'set -eu',
  'cd '+quote(dir),
  'test -x deploy/deploy-state.sh',
  'test -d '+quote(stateDir),
  'test ! -L '+quote(stateDir),
  'test -f '+quote(pending),
  'test ! -L '+quote(pending),
  'test "$(sed -n '+quote('s/^ref=//p')+' '+quote(pending)+')" = '+quote(ref),
 ].join('\n');
}
/** Exact reviewed operator controller; required for every installation by this route. */
export function requireReviewedAnnouncedController({execute,controller,reviewedController}){
 if(execute)assert(sha(controller)&&reviewedController===controller,'Announced recovery installation requires AIHR_ANNOUNCED_REVIEWED_CONTROLLER equal to the exact clean operator controller');
 else assert(reviewedController===undefined||reviewedController===null||reviewedController===controller,'Reviewed announced-recovery controller differs from the checkout');
}
/** Files a newer operator controller may change relative to the gate's controller. Application, plan, policy,
 * grant, installer and unit-runner code must be byte-identical to what the gate ran. */
export const ANNOUNCED_CONTROLLER_DELTA=Object.freeze([
 '.github/ci/announced-recovery.mjs','.github/ci/announced-recovery.test.mjs',
 '.github/ci/gh-api-retry.mjs','.github/ci/gh-api-retry.test.mjs',
 '.github/ci/release-ci.mjs','.github/ci/operator-release.mjs','.github/ci/staging-ci-promotion.mjs','.github/ci/staging-ci-promotion.test.mjs',
 '.github/workflows/alpha-staging.yml','deploy/DEPLOY.md','test/release-announced-recovery.test.ts']);
export const ANNOUNCED_HOSTED_TESTS=Object.freeze(['.github/ci/announced-recovery.test.mjs','.github/ci/gh-api-retry.test.mjs']);
/** `git diff --name-status --no-renames` (as repair-recovery.mjs): a rename/copy shows its source path, which must
 * itself be allowlisted; deletions refuse. Only added or modified allowlisted files may differ. */
export function parseNameStatus(text){
 const lines=String(text).split('\n').filter(Boolean);
 assert(lines.length>0&&lines.length<=64,'Bounded nonempty controller delta required');
 return lines.map(line=>{const [status,path,...extra]=line.split('\t');assert(['A','M'].includes(status)&&typeof path==='string'&&path.length>0&&extra.length===0,'Only added or modified controller files allowed: '+line);return path;});
}
export function validateAnnouncedControllerDelta(files){
 assert(Array.isArray(files)&&files.length>0&&files.every(f=>ANNOUNCED_CONTROLLER_DELTA.includes(f)),'Operator controller changed files outside the announced-recovery delta');
 for(const f of ['.github/ci/announced-recovery.mjs','.github/ci/announced-recovery.test.mjs','.github/ci/operator-release.mjs'])assert(files.includes(f),'Incomplete announced-recovery controller');
 return files.slice().sort();
}
/** The workflow may only gain the route's hosted tests in the existing integrity step. */
export function validateAnnouncedWorkflowDelta(before,after){
 const step='node --experimental-strip-types --test ';
 const lines=b=>b.split('\n');
 const a=lines(before),z=lines(after);
 assert(a.length===z.length,'Workflow line structure changed');
 let changed=0;
 for(let i=0;i<a.length;i++){
  if(a[i]===z[i])continue;changed++;
  assert(a[i].includes(step)&&z[i]===a[i]+' '+ANNOUNCED_HOSTED_TESTS.join(' '),'Workflow change is not exactly the announced-recovery hosted tests');
 }
 assert(changed===1,'Workflow must add the hosted tests to exactly one integrity step');
 return true;
}
/** Bind the clean operator controller to the gate run's own controller. Equal controllers need no binding. */
export function bindAnnouncedController({run,runId,verificationController,controllerRoot,diagnostic,git=(...args)=>execFileSync('git',args,{cwd:controllerRoot,encoding:'utf8',maxBuffer:16*1024**2,timeout:60000}).trim()}){
 runId=Number(runId);
 assert(Number.isSafeInteger(runId)&&runId>0&&run?.id===runId&&sha(run.head_sha)&&sha(verificationController),'Exact gate run and operator controller required');
 const controller=run.head_sha;
 const base={kind:'REVIEWED_ANNOUNCED_RECOVERY_CONTROLLER',policy:ANNOUNCED_RECOVERY_POLICY,runId,controller,verificationController};
 if(controller===verificationController)return {...base,delta:[],verificationDiagnostic:null};
 try{git('merge-base','--is-ancestor',controller,verificationController);}catch{throw Error('Operator controller must descend from the gate controller');}
 const delta=validateAnnouncedControllerDelta(parseNameStatus(git('diff','--name-status','--no-renames',controller,verificationController,'--')));
 const workflow='.github/workflows/alpha-staging.yml';
 if(delta.includes(workflow))validateAnnouncedWorkflowDelta(git('show',controller+':'+workflow),git('show',verificationController+':'+workflow));
 const hosted=git('show',verificationController+':'+workflow);
 for(const t of ANNOUNCED_HOSTED_TESTS)assert(hosted.includes(' '+t),'Hosted integrity must include '+t);
 assert(diagnostic&&diagnostic.run&&Array.isArray(diagnostic.jobs),'Hosted controller-only diagnostic of the operator controller required (AIHR_RECOVERY_CONTROLLER_RUN_ID)');
 const verificationDiagnostic=validateRecoveryControllerDiagnostic({run:diagnostic.run,jobs:diagnostic.jobs,controller:verificationController});
 return {...base,delta,verificationDiagnostic};
}
export function sameBinding(a,b){assert(isDeepStrictEqual(a,b),'Announced-recovery controller binding changed');return true;}
