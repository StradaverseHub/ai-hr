'use server';
// Read only: what the checked employees' new details would move in Performance. The service answers a Performance admin only.
import {z} from 'zod';
import {requireAdmin} from '@/lib/authz';
import {importMovesPreview,type PerformanceMovesView} from '@/packs/performance/onehr/profile-change-preview-service';

const label=z.string().max(500).nullable();
const input=z.array(z.object({employmentId:z.string().uuid(),company:label,department:label,position:label,grade:label})).max(2000);

export async function importPerformanceMovesAction(rows:unknown):Promise<PerformanceMovesView>{
 const session=await requireAdmin(),parsed=input.safeParse(rows);
 return parsed.success?importMovesPreview(session,parsed.data):{people:[],more:0,failed:true};
}
