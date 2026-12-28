import {getTranslations} from 'next-intl/server';
import {requireAdmin} from '@/lib/authz';
import {movementImportTemplateData} from '@/core/movement-import';
import {movementPreviousDownload} from '@/core/movement-import-previous';
import {buildMovementPreviousWorkbook} from '@/lib/movement-previous-workbook.server';
export const runtime='nodejs';
/**
 * Board af21d85f — the records an "Overwrite All Existing Movement Records" import replaced, as a filled one-row template.
 * Released to an actor who can view every company named in the file and maintain the employee; pay only under the actor's
 * own pay permission (core/movement-import-previous.ts). Anything else is a 404, as on the source download.
 */
export async function GET(_request:Request,{params}:{params:Promise<{attemptId:string}>}){
 const ctx=await requireAdmin(),{attemptId}=await params,source=await movementPreviousDownload(ctx,attemptId);
 if(!source)return new Response(null,{status:404});
 const t=await getTranslations(),template=await movementImportTemplateData(ctx,{companyIds:source.companyIds,skipUnavailable:true});
 const bytes=await buildMovementPreviousWorkbook({tenantId:ctx.tenantId,source,template,resolve:(key,fallback)=>t.has(key)?t(key):fallback});
 return new Response(new Uint8Array(bytes),{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'Content-Disposition':`attachment; filename="movement-previous-records-${attemptId.slice(0,8)}.xlsx"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
