import { getSession } from '@/lib/session';
import { exportAssessmentFinalBands,calibrationReportOpen,reportRegistry } from '@/packs/performance/service';
export async function GET(_request:Request,{params}:{params:Promise<{sessionId:string}>}) {
 const s=await getSession(),{sessionId}=await params;
 if(!await calibrationReportOpen(s,'final-bands',sessionId))return new Response('Not found',{status:404});
 const file=await exportAssessmentFinalBands(s,sessionId);
 return new Response(new Uint8Array(file.bytes),{headers:{'Content-Type':file.contentType,'Content-Disposition':`attachment; filename="${reportRegistry['final-bands'].file}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
