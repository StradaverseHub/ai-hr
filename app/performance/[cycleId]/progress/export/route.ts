import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { exportAssessmentProgress,exportAssessmentAssessorProgress } from '@/packs/performance/service';
export async function GET(request:Request,{params}:{params:Promise<{cycleId:string}>}){
 const s=await getSession(),{cycleId}=await params,q=new URL(request.url).searchParams,assessors=q.get('kind')==='assessors';
 const raw=Object.fromEntries(['module','state','q','companyId','company','department','businessGroup'].flatMap(k=>q.has(k)?[[k,q.get(k)]]:[]));
 const headers=(type:string,name:string)=>({'Content-Type':type,'Content-Disposition':`attachment; filename="${name}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
 if(assessors)return new Response('\uFEFF'+await exportAssessmentAssessorProgress(s,cycleId,raw),{headers:headers('text/csv; charset=utf-8','assessor-progress.csv')});
 const t=await getTranslations('onehr.progressAdmin');
 const file=await exportAssessmentProgress(s,cycleId,raw,label=>t(`labels.${label}`));
 return new Response(new Uint8Array(file.bytes),{headers:headers(file.contentType,`assessment-progress.${file.ext}`)});
}
