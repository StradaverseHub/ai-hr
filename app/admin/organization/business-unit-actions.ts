'use server';
/**
 * Board bdaae643 — Organization page: the Business Unit change commands. Every one is a thin call into the owner,
 * core/company-business-unit.ts, whose SECURITY DEFINER commands (migration 8230) admit the doer (HR administration
 * of every company in the change), the independent checker (a different person: an HR Admin of the companies, or a
 * whole-group Group Rewards user) and the withdrawing doer in SQL. Nothing here decides who may act.
 *
 * Errors come back as stable codes (admin.organization.businessUnit.errors.*): the dialog shows the translated text,
 * and the check page reads `?error=<code>` from a closed list, never free text from the address.
 * One i18n namespace (`admin.organization`) for test/i18n-coverage.test.ts check C.
 */
import {redirect} from 'next/navigation';
import {getBrowserCommandSession} from '@/lib/session';
import {workbookToCsvTexts} from '@/lib/spreadsheet';
import {BUSINESS_UNIT_IMPORT_MAX_ROWS,BUSINESS_UNIT_IMPORT_SHEET,readBusinessUnitImport} from '@/lib/business-unit-import';
import {BusinessUnitChangeError,decideBusinessUnitChange,previewBusinessUnitLines,requestBusinessUnitChange,startBusinessUnitRetag,withdrawBusinessUnitChange,
 type BusinessUnitErrorCode,type BusinessUnitPreviewLine} from '@/core/company-business-unit';

export type BusinessUnitPreviewResult={ok:true;lines:(BusinessUnitPreviewLine&{row:number})[]}|{ok:false;error:BusinessUnitErrorCode|'importHeaders'|'importEmpty'|'importTooMany'|'importFile'};
export type BusinessUnitRequestResult={ok:true;batchId:string}|{ok:false;error:BusinessUnitErrorCode;lines?:BusinessUnitPreviewLine[]};
type ChangeLine={companyId:string;businessUnitId:string;effectiveOn:string};

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FILE_BYTES=2*1024*1024;
const SOURCES=new Set(['single','bulk','import']);

function code(error:unknown):BusinessUnitErrorCode{
 if(error instanceof BusinessUnitChangeError)return error.code;
 console.error('Business Unit change failed',error);
 return 'unavailable';
}
function lines(value:unknown):ChangeLine[]|null{
 if(!Array.isArray(value)||!value.length||value.length>BUSINESS_UNIT_IMPORT_MAX_ROWS)return null;
 const out:ChangeLine[]=[];
 for(const line of value){
  const {companyId,businessUnitId,effectiveOn}=(line??{}) as Record<string,unknown>;
  if(typeof companyId!=='string'||!UUID.test(companyId)||typeof businessUnitId!=='string'||!UUID.test(businessUnitId)||typeof effectiveOn!=='string')return null;
  out.push({companyId,businessUnitId,effectiveOn:effectiveOn.slice(0,10)});
 }
 return out;
}

/** The change dialog's preview: one statement for the chosen companies (employees re-tagged, current unit, status). */
export async function previewBusinessUnitChangeAction(input:{lines:ChangeLine[]}):Promise<BusinessUnitPreviewResult>{
 const checked=lines(input?.lines);
 if(!checked)return {ok:false,error:'lines'};
 try{
  const preview=await previewBusinessUnitLines(await getBrowserCommandSession(),checked);
  return {ok:true,lines:preview.map(line=>({...line,row:line.line}))};
 }catch(error){return {ok:false,error:code(error)};}
}

/** Import from Excel, step 1: read the uploaded template (at most 500 rows) and preview every row in one statement. */
export async function previewBusinessUnitImportAction(data:FormData):Promise<BusinessUnitPreviewResult>{
 const file=data.get('file');
 if(!(file instanceof File)||!file.size||file.size>MAX_FILE_BYTES)return {ok:false,error:'importFile'};
 let csv:string;
 try{
  csv=(await workbookToCsvTexts(await file.arrayBuffer(),[],false,undefined,false,false,{maxRows:BUSINESS_UNIT_IMPORT_MAX_ROWS+1,maxCells:(BUSINESS_UNIT_IMPORT_MAX_ROWS+1)*16,literalCells:true,sheet:BUSINESS_UNIT_IMPORT_SHEET})).first;
 }catch(error){
  return {ok:false,error:error instanceof Error&&error.message==='TOO_MANY_ROWS'?'importTooMany':'importFile'};
 }
 const read=readBusinessUnitImport(csv);
 if(!read.ok)return {ok:false,error:read.error==='headers'?'importHeaders':read.error==='tooMany'?'importTooMany':'importEmpty'};
 try{
  const preview=await previewBusinessUnitLines(await getBrowserCommandSession(),read.rows.map(row=>({companyCode:row.companyCode,businessUnitCode:row.businessUnitCode,effectiveOn:row.effectiveOn})));
  return {ok:true,lines:preview.map(line=>({...line,row:read.rows[line.line-1]?.row??line.line}))};
 }catch(error){return {ok:false,error:code(error)};}
}

/** Send a change for check (single company, Bulk assign, or the 'change' rows of an import). */
export async function requestBusinessUnitChangeAction(input:{lines:ChangeLine[];reason:string;source:'single'|'bulk'|'import'}):Promise<BusinessUnitRequestResult>{
 const checked=lines(input?.lines);
 if(!checked)return {ok:false,error:'lines'};
 const reason=typeof input.reason==='string'?input.reason.trim():'';
 if(reason.length<5)return {ok:false,error:'reason'};
 const source=SOURCES.has(input.source)?input.source:'single';
 const s=await getBrowserCommandSession();
 try{
  return {ok:true,batchId:await requestBusinessUnitChange(s,{lines:checked,reason,source})};
 }catch(error){
  const failure=code(error);
  if(failure!=='lineProblems')return {ok:false,error:failure};
  // Say which companies cannot be sent: the same preview the dialog showed, read again now.
  const preview=await previewBusinessUnitLines(s,checked).catch(()=>[]);
  return {ok:false,error:failure,lines:preview.filter(line=>line.status!=='change')};
 }
}

function batchPage(batchId:string,query:Record<string,string>){
 return `/admin/organization/business-unit-changes/${batchId}?${new URLSearchParams({...query,v:Date.now().toString(36)}).toString()}`;
}

/** The checker's Confirm change / Send back (check page form). */
export async function decideBusinessUnitChangeAction(data:FormData){
 const batchId=String(data.get('batchId')??''),approve=data.get('decision')==='confirm',reason=String(data.get('note')??'').trim();
 if(!UUID.test(batchId))redirect('/admin/organization');
 let done:string;
 try{
  const decision=await decideBusinessUnitChange(await getBrowserCommandSession(),{batchId,approve,reason});
  done=!approve?'sentBack':decision.published.length?(decision.retag==='owed'?'owed':'confirmed'):'stale';
 }catch(error){redirect(batchPage(batchId,{error:code(error)}));}
 redirect(batchPage(batchId,{done}));
}

/** The doer withdraws a waiting change (the whole batch, or one company of it). */
export async function withdrawBusinessUnitChangeAction(data:FormData){
 const batchId=String(data.get('batchId')??''),companyId=String(data.get('companyId')??'');
 if(!UUID.test(batchId))redirect('/admin/organization');
 try{
  await withdrawBusinessUnitChange(await getBrowserCommandSession(),{batchId,companyId:UUID.test(companyId)?companyId:undefined});
 }catch(error){redirect(batchPage(batchId,{error:code(error)}));}
 redirect(batchPage(batchId,{done:'withdrawn'}));
}

/** An HR Admin starts employee tagging left owed (the doer lost HR authority after a Group Rewards confirmation) or
 * restarts a stopped one. Refused while a job of the batch is queued or running. */
export async function startBusinessUnitRetagAction(data:FormData){
 const batchId=String(data.get('batchId')??'');
 const back=data.get('returnTo')==='batch'&&UUID.test(batchId)?(query:Record<string,string>)=>batchPage(batchId,query)
  :(query:Record<string,string>)=>`/admin/organization?${new URLSearchParams({...query,v:Date.now().toString(36)}).toString()}`;
 if(!UUID.test(batchId))redirect('/admin/organization');
 try{await startBusinessUnitRetag(await getBrowserCommandSession(),batchId);}
 catch(error){redirect(back({buError:code(error)}));}
 redirect(back({done:'started'}));
}
