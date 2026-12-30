import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { exportAssessmentProgress,exportAssessmentAssessorProgress,progressReportKey,reportOpen,reportRegistry } from '@/packs/performance/service';
export async function GET(request:Request,{params}:{params:Promise<{cycleId:string}>}){
 const s=await getSession(),{cycleId}=await params,q=new URL(request.url).searchParams,assessors=q.get('kind')==='assessors';
 const raw=Object.fromEntries(['module','state','q','companyId','company','department','businessGroup'].flatMap(k=>q.has(k)?[[k,q.get(k)]]:[]));
 const key=assessors?'assessor-progress' as const:progressReportKey(q.get('module')??'pm');
 if(!key||!await reportOpen(s,key,cycleId))return new Response('Not found',{status:404});
 let file;
 if(assessors)file=await exportAssessmentAssessorProgress(s,cycleId,raw);
 else{const t=await getTranslations('onehr.progressAdmin');file=await exportAssessmentProgress(s,cycleId,raw,label=>t(`labels.${label}`));}
 return new Response(new Uint8Array(file.bytes),{headers:{'Content-Type':file.contentType,'Content-Disposition':`attachment; filename="${reportRegistry[key].file}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
