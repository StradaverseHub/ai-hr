/** Minute notification projection + conditional email delivery. Use flock in cron, not a web request. */
// Only node builtins are imported statically. The parent process exists to respawn under the server runtime,
// and static imports would make it load and transpile the whole HR graph each minute before the child loads it again.
import { spawn } from 'node:child_process';
import type { SessionContext, createDb } from '../db/client';
import type { StartedJobRun } from '../core/job-run';
type SweepOwner=ReturnType<typeof createDb>;
function loadModules(){
 return Promise.all([
  import('../core/sweep-scope'),import('../core/entitlements'),import('../packs/lifecycle/service'),import('../packs/probation/service'),
  import('../packs/contracts/service'),import('../packs/performance/service'),import('../core/notifications'),import('../core/notification-email-delivery'),
  import('../core/letter-email-delivery'),import('../core/letter-automation'),import('../core/letter-notifications'),import('../core/notice-projection'),import('./lib/notification-sweep-role'),
  import('../core/job-run'),import('../lib/notification-scheduling-evidence'),import('../core/orchestrator-harness'),import('./lib/notification-projection-backlog'),import('../core/automation-email-delivery'),
  import('../core/probation-automation'),import('../packs/recruitment/service')]);
}
let loaded:ReturnType<typeof loadModules>|undefined;
/** Every module a pass uses, loaded once. The resident process (scripts/scheduled-jobs.ts) loads it at start, so a later
 * pass never reads a half-copied release; this CLI loads it before validating its connection. */
export function loadNotificationSweepModules(){return loaded??=loadModules();}

/** One sweep pass on the given owner connection: 1 when anything failed, 0 otherwise. Shared by this CLI and the resident
 * process. It never exits or ends the pool, so the resident process keeps its connections warm between passes. */
export async function runNotificationSweepPass(owner:SweepOwner):Promise<number>{
 const [{loadSweepScope,describeSkips},{resolveEntitlementsTx,isModuleEnabled},{sweepOnboarding,refreshOnboardingPersonnel,v9Sweep,v9DeliverEmails,sweepResignationJourneys},{sweepProbation},{sweepContractManagement},{sweepAssessmentReminders},{dispatchNotificationsFromSweep},{deliverNotificationEmails,deliverAttendanceCcEmails,deliverLeaveCcEmails},{deliverLetterEmailsFromSweep},{sweepLetterAutomationFromSweep},{projectLetterNotificationsFromSweep},{createNoticeSweepAccess},{NOTIFICATION_ROLE_MISSING,notificationDowngradeReady},{startJobRun,completeJobRun,jobOutcome},{notificationProjectionCounters,recordCommittedProjectionBatch,NOTIFICATION_PROJECTION_JOB_KEY},{drainNotificationProjection},{readNotificationProjectionBacklog},{deliverAutomationEmails},{sweepProbationEmailHolds},{deliverCandidateEmails}]=await loadNotificationSweepModules();
 let failed=0,tenantsProcessed=0,tenantsFailed=0,tenantsSkipped=0,fatal=false;
 const counters=notificationProjectionCounters();let run:StartedJobRun|undefined;
 // The old accepted-artifact interface does not cover this worker. Do not infer identity from cwd,
 // environment SHA strings, a configured timer, or a successful process exit.
 async function observeBacklog(ctx:SessionContext){
  const backlog=await readNotificationProjectionBacklog(ctx,owner);
  counters.backlogObservedTenants++;counters.pendingEvents+=backlog.pending;counters.oldestPendingSeconds=Math.max(counters.oldestPendingSeconds,backlog.oldest);
 }
 try{
  run=await startJobRun(owner.db,NOTIFICATION_PROJECTION_JOB_KEY,counters);
  // Probed once: without the downgrade edge projection fails at SET ROLE for every tenant with pending events.
  const downgradeReady=await notificationDowngradeReady(owner.db);if(!downgradeReady)console.error(NOTIFICATION_ROLE_MISSING);
  const scope=await loadSweepScope(owner.db);counters.scopeLoaded=1;tenantsSkipped=scope.skipped.length;for(const line of describeSkips(scope))console.log(line);
  for(const tenant of scope.run){
   const startedAt=Date.now(),failuresBefore=failed;let projectionSettled=false;tenantsProcessed++;
   try{
    const entitlements=await owner.db.transaction(tx=>resolveEntitlementsTx(tx,tenant.id));
    const ctx:SessionContext={tenantId:tenant.id,roles:['hr_admin'],entitlements};
    const notificationsEnabled=isModuleEnabled(ctx,'notifications')||(entitlements.scopedModules.notifications??[]).some(companyId=>isModuleEnabled(ctx,'notifications',companyId));
    if(notificationsEnabled)counters.projectionTenants++;else projectionSettled=true;
    if(isModuleEnabled(ctx,'lifecycle')){await refreshOnboardingPersonnel(ctx,owner.withTenant);await sweepOnboarding(ctx);const v9=await v9Sweep(ctx,owner);if(v9.failed>0)failed++;const mail=await v9DeliverEmails(ctx,owner);if(mail.failed>0)failed++;console.log(JSON.stringify({tenantId:tenant.id,lifecycleV9:v9,lifecycleV9Mail:mail}));}
    // Each new module checks its own activation and exact company purchase on the real owner connection.
    // Publishing definitions does not activate either module or replay past reminder occurrences.
    if(isModuleEnabled(ctx,'lifecycle')||(entitlements.scopedModules.lifecycle??[]).some(companyId=>isModuleEnabled(ctx,'lifecycle',companyId))){
     try{const resignations=await sweepResignationJourneys(ctx,owner);if(resignations.failed>0)failed++;console.log(JSON.stringify({tenantId:tenant.id,resignations}));}catch{failed++;console.error('Resignation maintenance failed for tenant '+tenant.id);}
     try{const probation=await sweepProbation(ctx,owner);if(probation.failed>0)failed++;console.log(JSON.stringify({tenantId:tenant.id,probation}));}catch{failed++;console.error('Probation maintenance failed for tenant '+tenant.id);}
     try{const held=await sweepProbationEmailHolds(ctx,owner);if(held.failed>0)failed++;console.log(JSON.stringify({tenantId:tenant.id,probationEmailHolds:held}));}catch{failed++;console.error('Probation email hold checks failed for tenant '+tenant.id);}
     // Shared workflow email (5754): intents the sweep and today's commands queued, sent outside every transaction.
     try{const automationMail=await deliverAutomationEmails(ctx,owner);if(automationMail.failed>0)failed++;console.log(JSON.stringify({tenantId:tenant.id,automationMail}));}catch{failed++;console.error('Workflow email delivery failed for tenant '+tenant.id);}
     try{const contracts=await sweepContractManagement(ctx,owner);if(contracts.failed>0)failed++;console.log(JSON.stringify({tenantId:tenant.id,contracts}));}catch{failed++;console.error('Contract maintenance failed for tenant '+tenant.id);}
    }
    const letterAutomation=await sweepLetterAutomationFromSweep(ctx,owner);if(letterAutomation.failed>0)failed++;console.log(JSON.stringify({tenantId:tenant.id,letterAutomation}));
    // Recruitment candidate e-mail (slice 19): its own frozen delivery rows, independent of workflow notifications. Counts only in the log.
    // Per-message outcomes (a bad address, a rejected recipient, an uncertain send) never fail the run; an exception or an operational
    // failure of the relay (authentication, TLS, preparation) does, as for letter mail.
    if(isModuleEnabled(ctx,'recruitment')){try{const candidateMail=await deliverCandidateEmails(ctx,owner);if(candidateMail.operational>0)failed++;console.log(JSON.stringify({tenantId:tenant.id,candidateMail}));}catch{failed++;console.error('Candidate e-mail delivery failed for tenant '+tenant.id);}}
    if(!notificationsEnabled)continue;
    await sweepAssessmentReminders(ctx);
    const noticeSweep=await createNoticeSweepAccess(ctx,owner);
    const letters=await projectLetterNotificationsFromSweep(ctx,owner),letterMail=await deliverLetterEmailsFromSweep(ctx,owner);
    let projected:Awaited<ReturnType<typeof drainNotificationProjection>>|null=null;
    try{
     if(!downgradeReady){counters.projectionBlockedTenants++;projectionSettled=true;failed++;}
     else{
      projected=await drainNotificationProjection(async limit=>{
       const batch=await dispatchNotificationsFromSweep(ctx,owner,{limit});
       recordCommittedProjectionBatch(counters,batch);return batch;
      });
      counters.projectionCompletedTenants++;projectionSettled=true;
      if(projected.cappedOut){counters.cappedTenants++;failed++;}
     }
    }catch{throw new Error('Notification projection failed.');}
    finally{await observeBacklog(ctx);}
    const delivered=await deliverNotificationEmails(ctx,undefined,{noticeSweep}),attendanceCc=await deliverAttendanceCcEmails(ctx),leaveCc=await deliverLeaveCcEmails(ctx);
    counters.emailAttempted+=delivered.attempted;counters.emailSkipped+=delivered.skipped;
    if(delivered.unavailable||attendanceCc.unavailable)counters.emailUnavailableTenants++;
    if(delivered.cappedOut||attendanceCc.cappedOut||leaveCc.cappedOut)counters.emailCappedTenants++;
    if(letters.failed>0||letterMail.failed>0)failed++;
    // Outcome details live in the delivery log. No addresses, frozen HR text, credentials or raw SMTP errors.
    console.log(JSON.stringify({tenantId:tenant.id,projected:projected?.created??'blocked',letters,letterMail,...delivered,attendanceCc,leaveCc,ms:Date.now()-startedAt}));
   }catch{if(!projectionSettled)counters.projectionFailedTenants++;failed++;console.error('Workflow email sweep failed for tenant '+tenant.id+' after '+(Date.now()-startedAt)+'ms');}
   finally{if(failed>failuresBefore)tenantsFailed++;}
  }
  counters.scopeCompleted=1;
 }catch{fatal=true;failed++;console.error('Workflow sweep could not complete its scheduled run.');}
 finally{
  if(run){try{await completeJobRun(owner.db,run,{
   outcome:fatal?'failed':jobOutcome(tenantsProcessed,tenantsFailed),tenantsProcessed,tenantsFailed,
   result:{...counters,skipped:tenantsSkipped},error:fatal?'Scheduled sweep interrupted before completion.':failed?'Scheduled sweep has incomplete work; inspect protected logs.':null,
  });}catch{failed++;console.error('Workflow sweep completion evidence unavailable.');}}
 }
 return failed?1:0;
}

async function main(){
 await loadNotificationSweepModules();
 const [{createDb},{openScheduledJobLocks}]=await Promise.all([import('../db/client'),import('./lib/scheduled-job-lock')]);
 const url=process.env.MIGRATION_DATABASE_URL;if(!url)throw new Error('Migration database required');
 // The same once-only lock as the resident process: while an installation still has this timer or crontab line,
 // whichever starts second skips, as `flock -n -E 0` did on one host.
 const locks=openScheduledJobLocks(url);const owner=createDb(url);let status=0;
 try{
  const held=await locks.tryLock('notification-email');
  if(!held)console.log('Workflow sweep skipped: another run holds the notification sweep lock.');
  else try{status=await runNotificationSweepPass(owner);}
  finally{if(!await held.release()){status=1;console.error('Workflow sweep lock connection was lost during the run.');}}
 }finally{await locks.end().catch(()=>undefined);await owner.client.end();}
 process.exit(status);
}
// Only as a command: the resident process (scripts/scheduled-jobs.ts) imports runNotificationSweepPass and runs nothing here.
const invokedDirectly=process.argv[1]?.endsWith('notification-email-sweep.ts')===true;
// Honor the installed marker package's official server export in this standalone worker.
// Other lifecycle scripts keep their ordinary Node runtime through the lazy facade.
if (!invokedDirectly) {
 // Imported as a module.
} else if (!process.execArgv.includes('--conditions=react-server')) {
 const worker=spawn(process.execPath,['--conditions=react-server',...process.execArgv,...process.argv.slice(1)],{stdio:'inherit',env:process.env});
 worker.once('error',()=>{console.error('Workflow email server runtime unavailable.');process.exitCode=1;});
 worker.once('exit',(code,signal)=>{process.exitCode=code??(signal?1:0);});
 for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>worker.kill(signal));
} else main().catch(()=>{console.error('Workflow email sweep failed.');process.exit(1);});
