/**
 * Board bdaae643 — CLOSE THE REMOVED "GROUP STRUCTURE" PAGE'S OPEN PROPOSALS.
 *
 * ⚠️ NOT PART OF THE DEPLOY. deploy.sh runs migrations, not scripts. Migration 8230 removes the page and its writers;
 * proposals it left prepared / approved / staging / stale stay in company_organisation_run until this is run and its
 * counts are read. They are invisible (nothing reaches an employee from an unpublished run), so the release does not
 * depend on it; it tidies the record and gives each one an `organisation-tag-run.closed` event (system actor, reason
 * 'page-removed').
 *
 * REPORT-ONLY BY DEFAULT. Without --apply it prints, per tenant, how many open proposals there are in each state and
 * writes nothing. With --apply it closes them in one transaction per tenant (app.company_organisation_close_open_runs,
 * owner only). Published runs (the history) and Organization page Business Unit changes are never touched. Idempotent:
 * a second --apply closes 0.
 *
 * Owner connection (MIGRATION_DATABASE_URL), as every data step. On the server, source the environment rather than
 * using node --env-file (node 18 there):
 *
 *   cd /opt/ai-hr && set -a && . ./.env.production && set +a \
 *     && node --import tsx scripts/company-organisation-close-open-runs.ts [--tenant <uuid>] [--apply]
 *
 * Tenant ids and counts only are printed; no names or personal data.
 */
import {sql} from 'drizzle-orm';
import {createDb} from '../db/client';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type CloseOpenRunsResult={tenantId:string;apply:boolean;open:Record<string,number>;closed:number};

/** Dry run (apply=false) or close, for one tenant or every tenant that has an open proposal of the removed page. */
export async function closeOpenOrganisationRuns(url:string,options:{apply:boolean;tenantId?:string}):Promise<CloseOpenRunsResult[]>{
 const {db}=createDb(url,{max:1});
 if(options.tenantId!==undefined&&!UUID.test(options.tenantId))throw new Error('--tenant must be a tenant id.');
 const tenants=options.tenantId?[options.tenantId]:[...await db.execute<{tenant_id:string}>(sql`select distinct tenant_id from company_organisation_run
  where kind<>'business_unit' and state in ('prepared','approved','staging','stale') order by tenant_id`)].map(row=>row.tenant_id);
 const results:CloseOpenRunsResult[]=[];
 for(const tenantId of tenants){
  // One short transaction per tenant: the function takes that tenant's organisation lock only.
  const [row]=await db.transaction(tx=>tx.execute<{result:CloseOpenRunsResult}>(sql`select app.company_organisation_close_open_runs(${tenantId}::uuid,${options.apply}) as result`));
  results.push(row.result);
 }
 return results;
}

if(process.argv[1]?.endsWith('company-organisation-close-open-runs.ts')){
 const url=process.env.MIGRATION_DATABASE_URL;
 if(!url){console.error('company-organisation-close-open-runs requires MIGRATION_DATABASE_URL (owner role).');process.exit(1);}
 const at=process.argv.indexOf('--tenant'),tenantId=at>0?process.argv[at+1]:undefined,apply=process.argv.includes('--apply');
 closeOpenOrganisationRuns(url,{apply,tenantId})
  .then(async results=>{
   await createDb(url,{max:1}).client.end();
   console.log(`bdaae643 close open Group structure proposals — mode=${apply?'APPLY':'REPORT ONLY'}`);
   if(!results.length)console.log('No tenant has an open proposal of the removed page.');
   for(const r of results)console.log(`  tenant ${r.tenantId}: open ${JSON.stringify(r.open)} closed ${r.closed}`);
  })
  .catch(error=>{console.error(error instanceof Error?error.message:error);process.exit(1);});
}
