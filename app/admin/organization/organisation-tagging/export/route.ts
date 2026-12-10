import {getSession} from '@/lib/session';
import {companyOrganisationRunExport} from '@/core/company-organisation';
import {toCsv} from '@/lib/csv';
export async function GET(request:Request){
 const s=await getSession(),id=new URL(request.url).searchParams.get('runId');if(!id||!/^[0-9a-f-]{36}$/i.test(id))return new Response('Unavailable',{status:404});
 // Board 87757bca: admitted once and read in one statement (frozen rows never change after publication); the same
 // columns, rows and order as the paged report. No wide employee export owner is used.
 const {run,rows}=await companyOrganisationRunExport(s,id),encoder=new TextEncoder();
 const stream=new ReadableStream({start(controller){try{
 controller.enqueue(encoder.encode('\uFEFF'+toCsv([['Record type','Run','Fingerprint','Effective date','State','Employment ID','Employee','Employee code','Company ID','Company','Employment status','Before tags','After tags','Before labels','After labels','Outcome','Exception']])));
 controller.enqueue(encoder.encode(toCsv((run.structure??[]).map(row=>['company',id,run.digest,run.effectiveOn,run.state,'','','',row.companyId,row.company,'',JSON.stringify(row.before),JSON.stringify(row.after),JSON.stringify(row.beforeDisplay),JSON.stringify(row.afterDisplay),'','']))));
 // An empty run still writes its (empty) employee block, as the paged export did.
 for(let at=0;at===0||at<rows.length;at+=500)controller.enqueue(encoder.encode(toCsv(rows.slice(at,at+500).map(row=>['employment',id,run.digest,run.effectiveOn,run.state,row.employment_id,row.employee,row.employee_code,row.company_id,row.company,row.status,JSON.stringify(row.before_tags),JSON.stringify(row.after_tags),JSON.stringify(row.before_labels),JSON.stringify(row.after_labels),row.outcome,row.reason]))));
 controller.close();}catch(error){controller.error(error);}}});
 return new Response(stream,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="organisation-run-${id}.csv"`,'Cache-Control':'private, no-store'}});
}
