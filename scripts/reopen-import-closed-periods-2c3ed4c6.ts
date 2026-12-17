/**
 * 2c3ed4c6 — REOPEN THE PAYROLL MONTHS THAT ONLY AN IMPORT CLOSED.
 *
 * ⚠️ THIS IS NOT PART OF THE DEPLOY, AND IT IS NOT RUN BY THE BUILD. `deploy.sh` runs migrations, not scripts. It is a
 * one-off data step for the OWNER to run after this change is installed, under the shared staging/production lease and
 * with the owner's OK (docs/STAGING-RELEASE-QUEUE.md, docs/PRODUCTION-RELEASE-HANDOFF.md). Deployment does not imply it
 * ran: verify its output separately.
 *
 *   cd /opt/ai-hr && set -a && . ./.env.production && set +a \
 *     && node --import tsx scripts/reopen-import-closed-periods-2c3ed4c6.ts          # report only: counts and lists
 *   …same, with --apply, to write.
 *
 * WHY. Before 2c3ed4c6 a confirmed Payroll History import closed its whole company month (pay_period.status 'closed'),
 * so AIHR refused to start a payroll run for the employees the file did not contain ("This pay period is closed").
 * Imports now finalise their own employees only (docs/adr/2026-12-17-payroll-month-one-record.md): the import's run is closed, the month is
 * not, and an AIHR run of that month skips everyone an import already finalised. This step brings months closed before
 * the change into the same state as a new import leaves them.
 *
 * WHICH MONTHS. A pay_period that is closed, holds at least one Payroll History import run, and holds NO AIHR run
 * (every run of it has history_import_attempt_id set). A month with any AIHR run is left exactly as it is: it was closed
 * by Close of that run (closeBatch closes the month when every run of it is closed), and is reopened only by Unlock, as
 * today. The rule is one predicate used by the count, the listing and the update, so they cannot disagree.
 *
 * WHAT IT WRITES, per month, in one transaction per tenant: the transaction-local escape hatch the closed-month guard
 * honours (`set_config('app.unlock_pay_period', <id>, true)`, migration 0202, the same one Unlock uses), the month's
 * status back to 'open', and one `pay-period.reopened` domain event (actor system, the reason and this step's name), so
 * the audit trail says why the month is open. It never touches a payroll run, a payslip, an import or any amount: the
 * imported runs stay closed and their figures stay final. Idempotent: a second run finds nothing left and says so.
 *
 * Owner connection (MIGRATION_DATABASE_URL), like every data step: the closed-month guard is a trigger, not a grant,
 * and still refuses any other update.
 */
import {sql,type SQL} from 'drizzle-orm';
import {createDb} from '../db/client';
import {appendEvent} from '../db/events';

export const REOPEN_STEP='2c3ed4c6_import_close_step';
export const REOPEN_REASON='Closed only by a Payroll History import; imports no longer close the month (2c3ed4c6).';

export type ImportClosedPeriod={id:string;tenantId:string;companyId:string;companyName:string|null;period:string;importRuns:number};
export type ImportClosedPeriodReport={
 apply:boolean;
 /** The months that meet the rule. In report-only mode, what WOULD be reopened. */
 candidates:ImportClosedPeriod[];
 /** Months reopened (0 in report-only mode). */
 reopened:number;
 /** Months still meeting the rule after the write. Non-zero means read the output before believing the run. */
 remainingAfter:number;
 /** Closed months with an AIHR run, left as they are (reported so the split is visible). */
 nativeClosedLeft:number;
};

/** The rule, once: closed, at least one import run, no AIHR run. */
const ELIGIBLE:SQL=sql`pp.status='closed'
 and exists(select 1 from payroll_batch hb where hb.pay_period_id=pp.id and hb.history_import_attempt_id is not null)
 and not exists(select 1 from payroll_batch nb where nb.pay_period_id=pp.id and nb.history_import_attempt_id is null)`;

async function listEligible(db:ReturnType<typeof createDb>['db'],tenantIds?:readonly string[]):Promise<ImportClosedPeriod[]>{
 const tenants=tenantIds?.length?sql` and pp.tenant_id=any(ARRAY[${sql.join(tenantIds.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[])`:sql``;
 const rows=await db.execute<{id:string;tenant_id:string;company_id:string;company_name:string|null;period:string;import_runs:number}>(sql`
  select pp.id,pp.tenant_id,pp.company_id,c.legal_name as company_name,pp.period,
   (select count(*)::int from payroll_batch hb where hb.pay_period_id=pp.id and hb.history_import_attempt_id is not null) as import_runs
  from pay_period pp left join company c on c.id=pp.company_id
  where ${ELIGIBLE}${tenants}
  order by pp.tenant_id,pp.period,c.legal_name,pp.id`);
 return rows.map(r=>({id:r.id,tenantId:r.tenant_id,companyId:r.company_id,companyName:r.company_name,period:r.period,importRuns:Number(r.import_runs)}));
}

/** Report (default) or, with `apply`, reopen. `tenantIds` limits it to those tenants (the rehearsal test uses it). */
export async function runReopenImportClosedPeriods(url:string,opts:{apply:boolean;tenantIds?:readonly string[]}={apply:false}):Promise<ImportClosedPeriodReport>{
 const {db}=createDb(url);
 const candidates=await listEligible(db,opts.tenantIds);
 const tenants=opts.tenantIds?.length?sql` and pp.tenant_id=any(ARRAY[${sql.join(opts.tenantIds.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[])`:sql``;
 const [left]=await db.execute<{n:number}>(sql`select count(*)::int as n from pay_period pp where pp.status='closed'
  and exists(select 1 from payroll_batch nb where nb.pay_period_id=pp.id and nb.history_import_attempt_id is null)${tenants}`);
 let reopened=0;
 if(opts.apply&&candidates.length){
  const byTenant=new Map<string,ImportClosedPeriod[]>();
  for(const row of candidates)byTenant.set(row.tenantId,[...(byTenant.get(row.tenantId)??[]),row]);
  for(const [tenantId,rows] of byTenant){
   await db.transaction(async tx=>{
    for(const row of rows){
     // The same escape hatch Unlock uses (migration 0202): transaction-local, this month only, cleared at COMMIT.
     await tx.execute(sql`select set_config('app.unlock_pay_period',${row.id},true)`);
     // Re-checked in the write itself: a month an AIHR run joined, or that was reopened meanwhile, is left alone.
     const done=await tx.execute<{id:string}>(sql`update pay_period pp set status='open' where pp.id=${row.id}::uuid and ${ELIGIBLE} returning pp.id`);
     if(!done.length)continue;
     await appendEvent(tx,{tenantId,aggregateType:'pay-period',aggregateId:row.id,eventType:'pay-period.reopened',actor:{type:'system'},
      payload:{companyId:row.companyId,period:row.period,reason:REOPEN_REASON,source:REOPEN_STEP,importRuns:row.importRuns}});
     reopened+=1;
    }
   });
  }
 }
 const remainingAfter=opts.apply?(await listEligible(db,opts.tenantIds)).length:candidates.length;
 return{apply:opts.apply,candidates,reopened,remainingAfter,nativeClosedLeft:Number(left?.n??0)};
}

// ── CLI ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Guarded so the function stays importable by the rehearsal test without process.exit firing inside vitest.
if(process.argv[1]?.endsWith('reopen-import-closed-periods-2c3ed4c6.ts')){
 const url=process.env.MIGRATION_DATABASE_URL;
 if(!url){console.error('reopen-import-closed-periods-2c3ed4c6 requires MIGRATION_DATABASE_URL (owner role).');process.exit(1);}
 runReopenImportClosedPeriods(url,{apply:process.argv.includes('--apply')})
  .then(async report=>{await createDb(url).client.end();return report;})
  .then(report=>{
   console.log(`\n2c3ed4c6 reopen import-closed months — mode=${report.apply?'APPLY':'REPORT ONLY'}`);
   console.log(`Closed months with an AIHR run (left as they are): ${report.nativeClosedLeft}`);
   if(!report.candidates.length){console.log('\nNothing to do: no month is closed only by imports.');process.exit(0);}
   console.log(`\n${report.apply?'REOPENED':'WOULD REOPEN'} ${report.candidates.length} month(s):`);
   for(const row of report.candidates)console.log(`  tenant ${row.tenantId}  ${row.period}  ${row.companyName??row.companyId}  (${row.importRuns} import run(s))`);
   if(report.apply){
    console.log(`\nReopened ${report.reopened}. Still closed only by imports afterwards: ${report.remainingAfter}.`);
    if(report.remainingAfter!==0){console.error('✗ Some months still meet the rule after the write — read the list above.');process.exit(1);}
   }else console.log('\nNothing was written. Re-run with --apply to write.');
   process.exit(0);
  })
  .catch(error=>{console.error(error);process.exit(1);});
}
