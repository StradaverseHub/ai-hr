import {getSession} from '@/lib/session';
import {exportAssessmentAdminReport,buildAssessmentAdminWorkbook,reportOpen,reportRegistry} from '@/packs/performance/service';
export async function GET(request:Request,{params}:{params:Promise<{cycleId:string}>}){
 const s=await getSession(),{cycleId}=await params,q=new URL(request.url).searchParams,format=q.get('format')??'xlsx';
 if(format!=='xlsx')return new Response('Choose Excel.',{status:400});q.delete('format');
 if(!await reportOpen(s,'built-by-agent',cycleId))return new Response('Not found',{status:404});
 const report=await exportAssessmentAdminReport(s,cycleId,Object.fromEntries(q));
 return new Response(new Uint8Array(buildAssessmentAdminWorkbook(report)),{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename="${reportRegistry['built-by-agent'].file}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
