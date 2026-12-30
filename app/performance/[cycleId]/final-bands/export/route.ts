import { getSession } from '@/lib/session';
import { exportCycleFinalBands,reportOpen,reportRegistry } from '@/packs/performance/service';
export async function GET(_request:Request,{params}:{params:Promise<{cycleId:string}>}) {
 const s=await getSession(),{cycleId}=await params;
 if(!await reportOpen(s,'final-bands',cycleId))return new Response('Not found',{status:404});
 const file=await exportCycleFinalBands(s,cycleId);
 return new Response(new Uint8Array(file.bytes),{headers:{'Content-Type':file.contentType,'Content-Disposition':`attachment; filename="${reportRegistry['final-bands'].file}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
