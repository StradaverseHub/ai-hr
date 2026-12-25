import {getLocale,getTranslations} from 'next-intl/server';
import {revalidatePath} from 'next/cache';
import {requireAdmin} from '@/lib/authz';
import {isSameOriginBrowserRequest} from '@/lib/request-origin';
import {movementImportTemplateData} from '@/core/movement-import';
import {startMovementCheckJob,startMovementImportJob,MovementImportJobError} from '@/core/movement-import-job';
import {MOVEMENT_CHECK_ALREADY_RUNNING,MOVEMENT_IMPORT_ALREADY_RUNNING} from '@/lib/movement-import-job';
import {ImportHistoryError} from '@/core/import-history';
import {buildMovementWorkbook,MOVEMENT_WORKBOOK_LIMITS} from '@/lib/movement-workbook.server';
export const runtime='nodejs';
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});
async function form(request:Request){
 const type=request.headers.get('content-type');if(!type?.startsWith('multipart/form-data')||!request.body)throw new Error('invalid_file');
 const reader=request.body.getReader(),chunks:Uint8Array[]=[];let total=0;
 for(;;){const chunk=await reader.read();if(chunk.done)break;total+=chunk.value.byteLength;if(total>MOVEMENT_WORKBOOK_LIMITS.maxBytes+1_600_000){await reader.cancel();throw new Error('file_too_large');}chunks.push(chunk.value);}
 return new Response(Buffer.concat(chunks),{headers:{'Content-Type':type}}).formData();
}
const download=(bytes:Buffer,name:string)=>new Response(new Uint8Array(bytes),{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename="${name}"`,'Cache-Control':'private, no-store'}});
/**
 * ac6645ec — one template, no movement-type selection (board 0fa3eb53: two layouts, and the companies its Reference
 * lists). `preview` stores the upload on a background check
 * (core/movement-import-check-worker.ts), which records it (original bytes) as an import attempt; the screen follows
 * it at movement/checks. `apply` names only that attempt, its reviewed preview hash and the chosen employees: the
 * server re-reads the stored file, so neither rows nor fingerprints come from the browser. `apply` checks the attempt
 * and enqueues a background job (core/movement-import-job.ts); the protected import worker saves the employees and
 * the screen follows the job at movement/jobs.
 */
export async function POST(request:Request){
 if(!isSameOriginBrowserRequest(request))return reply({ok:false,error:'origin'},403);
 const ctx=await requireAdmin(),t=await getTranslations(),resolve=(key:string,fallback:string)=>t.has(key)?t(key):fallback;
 try{
  const data=await form(request),operation=String(data.get('operation')??'');
  if(operation==='download'){
   // Board 0fa3eb53 — `template` is "new" or "correct" (version 4, Correct existing events); `companyIds` are the
   // companies HR picked for the Reference sheet (none: every permitted one). Board 3d0e6c77 — "new" is now version 6,
   // "Movement events (one row per event)"; the version 5 layout is no longer offered but its files are still read.
   // The server decides which of them the actor may import for; an unknown or refused one is company_not_available.
   const choice=String(data.get('template')??'new');if(choice!=='new'&&choice!=='correct')throw new Error('invalid_selection');
   const companyIds=data.getAll('companyIds').map(String).filter(Boolean);if(companyIds.length>1000)throw new Error('invalid_selection');
   // A list too large to read for the template is a template that cannot be built: one plain refusal, not "use Personnel".
   try{
    const template=await movementImportTemplateData(ctx,{companyIds});
    return download(await buildMovementWorkbook({tenantId:ctx.tenantId,types:template.types,companies:template.companies,allCompanies:template.allCompanies,resolve,version:choice==='new'?6:4,tooMany:template.tooMany}),choice==='new'?'movement-import-new-events.xlsx':'movement-import-correct-events.xlsx');
   }catch(error){if(error instanceof Error&&error.message==='movement_reference_catalog_too_large')throw new Error('movement_template_too_large');throw error;}
  }
  if(operation==='preview'){
   const file=data.get('file');if(!(file instanceof File))throw new Error('invalid_file');
   if(file.size>MOVEMENT_WORKBOOK_LIMITS.maxBytes)throw new Error('file_too_large');
   const operationKey=String(data.get('operationKey')??'')||undefined;
   // Board 0fa3eb53 step 1 — "Remove all existing Movement events before import": exactly "true" or "false", or absent.
   // The check records it on the attempt; the save takes it from there, never from a later request.
   const replaceRaw=data.get('replaceHistory');if(replaceRaw!==null&&replaceRaw!=='true'&&replaceRaw!=='false')throw new Error('invalid_selection');
   // Board 8753bcbc — "Historical records only", read the same way. The two together are refused: a historical import
   // never removes an event.
   const historicalRaw=data.get('historicalRecords');if(historicalRaw!==null&&historicalRaw!=='true'&&historicalRaw!=='false'||historicalRaw==='true'&&replaceRaw==='true')throw new Error('invalid_selection');
   const started=await startMovementCheckJob(ctx,{name:file.name,content:Buffer.from(await file.arrayBuffer()),operationKey,locale:await getLocale(),...(replaceRaw==='true'?{replaceHistory:true}:{}),...(historicalRaw==='true'?{historicalRecords:true}:{})});
   return reply({ok:true,...started},202);
  }
  if(operation==='apply'){
   const raw=String(data.get('employees')??'');if(raw.length>20000)throw new Error('invalid_selection');
   let employees:unknown;try{employees=JSON.parse(raw);}catch{throw new Error('invalid_selection');}
   if(!Array.isArray(employees)||employees.length>200||employees.some(key=>typeof key!=='string'||key.length>300))throw new Error('invalid_selection');
   const started=await startMovementImportJob(ctx,{attemptId:String(data.get('attemptId')??''),previewHash:String(data.get('previewHash')??''),employees:employees as string[],acknowledgeExcluded:data.get('acknowledgeExcluded')==='true',
    // 646355e5 slice C — the closed-payroll confirmation box; the server decides where it is needed.
    acknowledgeClosedPayroll:data.get('acknowledgeClosedPayroll')==='true',locale:await getLocale(),operationKey:String(data.get('operationKey')??'')||undefined,
    // Board 0fa3eb53 step 1 — the typed confirmation of a replace attempt (the option itself is the attempt's own).
    confirmReplace:String(data.get('confirmReplace')??'').slice(0,20)});
   revalidatePath('/admin/personnel/import/history');
   if('already' in started)return reply({ok:true,result:started.already});
   return reply({ok:true,...started},202);
  }
  throw new Error('invalid_file');
 }catch(error){
  if(error instanceof ImportHistoryError)return reply({ok:false,message:error.message},400);
  // The one stable code the screen translates; the other job refusals are sentences.
  if(error instanceof MovementImportJobError)return reply(error.message===MOVEMENT_IMPORT_ALREADY_RUNNING||error.message===MOVEMENT_CHECK_ALREADY_RUNNING?{ok:false,error:error.message}:{ok:false,message:error.message},error.status);
  // Database wrappers contain SQL/bound values. Only finite application codes are presentation data.
  const raw=error instanceof Error&&!('query'in error)&&!('cause'in error)?error.message:'';
  const code=/^(?:workbook_[a-z_]+|file_too_large|invalid_file|unknown_or_inactive_event_type|too_many_employees|movement_reference_catalog_too_large|movement_template_too_large|company_not_available|whole_employee_selection_required|invalid_selection|preview_changed|confirm_excluded_rows|select_valid_rows)$/.test(raw)?raw:'change_refused';
  if(code==='change_refused')console.error('[movement import]',error);
  return reply({ok:false,error:code},400);
 }
}
