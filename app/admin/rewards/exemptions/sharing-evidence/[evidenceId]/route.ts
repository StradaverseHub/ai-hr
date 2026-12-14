import {getSession} from '@/lib/session';
import {readRewardBudgetSharingEvidence} from '@/packs/rewards/budget-sharing';
/** Board 189d139a — a budget-sharing exemption's approval attachment, for Limit Controls readers (the definer checks).
 *  Always a download: never rendered inline. */
export async function GET(_request:Request,{params}:{params:Promise<{evidenceId:string}>}){
 const {evidenceId}=await params;
 try{const file=await readRewardBudgetSharingEvidence(await getSession(),evidenceId);return new Response(Buffer.from(file.content,'base64'),{headers:{'Content-Type':file.mime,'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}
 catch{return new Response('Attachment unavailable.',{status:404});}
}
