import 'server-only';
import {createHash} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {parseCsvWithLineNumbers} from '../../lib/csv';
import {assertRewardWritableTx} from './access-policy';
import {bulkJobProgress,enqueueBulkJobTx,listBulkJobsTx} from '../../core/bulk-job';
import {REWARD_ER_CASE_UPLOAD_KIND,type RewardErCaseUploadInput} from './er-case-upload-job';
import {REWARD_ER_CASE_PAGE_SIZE,REWARD_ER_CASE_UPLOAD_MAX_BYTES,rewardErCaseCloseSchema,rewardErCaseSaveSchema,rewardErCaseUploadFromCells,
 type RewardErCaseList,type RewardErCaseUploadChecked,type RewardErCaseUploadReason,type RewardErCaseUploadRow} from './er-case-model';

/* Boards 5932fc04 + 8144aa3b — Data Centre › IR / ER cases (migration 8310).
 *
 * Who: whole-group Group Rewards, whole-group HR Admin and the Group ER contact (app.reward_er_case_allowed); everyone
 * else gets `allowed: false` from the read and 42501 from a command. Each read is one statement. Each command is one
 * transaction: the case, its change-log row (area er_case, visible only to the three roles), the projection onto the
 * open reviews of the year (reward_entry.case_effects, so Team Review figures and pools recalculate at read time) and,
 * for each affected review whose form has opened, the 'reward-unit.eligibility-changed' notice to its current approver
 * (count only: no case details). An upload (at most 2,000 rows) is checked in one statement in the request; Save admits
 * a background job on the bulk-job kernel (er-case-upload-job.ts) bound to the preview by a token, which applies the
 * accepted rows in short chunk transactions with their projection and notices. */
export class RewardErCaseError extends Error{constructor(public code:'forbidden'|'invalid'|'duplicate'|'stale'|'file'|'token',message:string){super(message);this.name='RewardErCaseError';}}

function refused(error:unknown):never{
 if(error instanceof RewardErCaseError)throw error;
 const code=(error as {code?:unknown})?.code??(error as {cause?:{code?:unknown}})?.cause?.code;
 if(code==='42501')throw new RewardErCaseError('forbidden','Only Group Rewards, HR Admin and the Group ER contact can change IR / ER cases.');
 if(code==='23505')throw new RewardErCaseError('duplicate','This employee already has a case with that reference for the year.');
 if(code==='40001')throw new RewardErCaseError('stale','This case changed. Reload before saving.');
 if(code==='22023')throw new RewardErCaseError('invalid','Complete the case: a current employee, a reference, a date recorded, at least one effect and a reason of 10 or more characters.');
 throw error;
}

const filterSchema=z.object({year:z.number().int().min(2000).max(2200).nullable().optional(),status:z.enum(['all','active','closed']).optional(),companyId:z.uuid().nullable().optional(),
 businessUnitId:z.uuid().nullable().optional(),query:z.string().trim().max(120).optional(),page:z.number().int().min(1).max(20000).optional()}).strict();
export type RewardErCaseFilters=z.infer<typeof filterSchema>;

/** The list, its summary and the filter choices for one reward year (the current year by default). */
export async function rewardErCases(ctx:SessionContext,raw:unknown):Promise<{allowed:boolean;value:RewardErCaseList|null}>{
 const f=filterSchema.safeParse(raw);const p=f.success?f.data:{};
 const page=p.page??1,today=todayInKualaLumpur();
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{value:Omit<RewardErCaseList,'page'|'pageSize'>|null}>(sql`select app.reward_er_case_list(${p.year??null}::integer,${p.status??'all'},
   ${p.companyId??null}::uuid,${p.businessUnitId??null}::uuid,${p.query??''},${(page-1)*REWARD_ER_CASE_PAGE_SIZE}::integer,${REWARD_ER_CASE_PAGE_SIZE}::integer,${today}::date) as value`);
  const value=row?.value??null;
  if(!value)return{allowed:false,value:null};
  // The viewer's own latest upload job, so the tab shows its progress or outcome (one read of the job store).
  const [job]=await listBulkJobsTx(tx,ctx,REWARD_ER_CASE_UPLOAD_KIND,1);
  return{allowed:true,value:{...value,page,pageSize:REWARD_ER_CASE_PAGE_SIZE,upload:job?bulkJobProgress(job):null}};
 });
}

/** True when the viewer may open the section (one call; used by the Data Centre page and the menu). */
export async function rewardErCaseAccess(ctx:SessionContext):Promise<boolean>{
 if(!ctx.userId)return false;
 return withRewardsTenant(ctx,async tx=>{const [row]=await tx.execute<{allowed:boolean}>(sql`select coalesce(app.reward_er_case_allowed(),false) as allowed`);return !!row?.allowed;});
}

/** The Add form's employee picker: current employees by name or ID (at most 20). */
export async function rewardErCaseEmployees(ctx:SessionContext,query:string):Promise<{employmentId:string;employeeCode:string;name:string;company:string}[]>{
 const q=z.string().trim().max(80).catch('').parse(query);
 return withRewardsTenant(ctx,async tx=>{const [row]=await tx.execute<{value:{employmentId:string;employeeCode:string;name:string;company:string}[]|null}>(
  sql`select app.reward_er_case_employees(${q},${todayInKualaLumpur()}::date) as value`);return row?.value??[];});
}

export type RewardErCaseWrite={id:string;revision:number;units:{unitId:string;people:number;opened:boolean}[]};
/** Add (id null) or edit one case. An edit needs a reason. */
export async function saveRewardErCase(ctx:SessionContext,raw:unknown):Promise<RewardErCaseWrite>{
 const p=rewardErCaseSaveSchema.safeParse(raw);
 if(!p.success)throw new RewardErCaseError('invalid','Complete the case: an employee, a reference, a date recorded, at least one effect, and a reason of 10 or more characters for a change.');
 const v=p.data,today=todayInKualaLumpur();
 if(v.recordedOn>today)throw new RewardErCaseError('invalid','The date recorded cannot be in the future.');
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);
  const [row]=await tx.execute<{value:RewardErCaseWrite}>(sql`select app.reward_er_case_save(${v.id}::uuid,${v.revision}::integer,${v.employmentId}::uuid,${v.rewardYear}::integer,
   ${v.caseRef},${v.recordedOn}::date,${v.promotion},${v.bonus},${v.increment},${v.note},${v.reason||null},${today}::date) as value`).catch(refused);
  if(!row?.value)throw new RewardErCaseError('invalid','The case was not saved.');
  return row.value;
 });
}

/** Close one case with a reason. Eligibility and the pool base return from that point; nothing approved reopens. */
export async function closeRewardErCase(ctx:SessionContext,raw:unknown):Promise<RewardErCaseWrite>{
 const p=rewardErCaseCloseSchema.safeParse(raw);
 if(!p.success)throw new RewardErCaseError('invalid','Give a reason of 10 to 2,000 characters to close the case.');
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);
  const [row]=await tx.execute<{value:RewardErCaseWrite}>(sql`select app.reward_er_case_close(${p.data.id}::uuid,${p.data.revision}::integer,${p.data.reason}) as value`).catch(refused);
  if(!row?.value)throw new RewardErCaseError('invalid','The case was not closed.');
  return row.value;
 });
}

/** The file's cells (CSV text; an Excel workbook is turned into CSV by the action with lib/spreadsheet). */
export function rewardErCaseFileCells(csv:string):{cells:string[][];lines:number[]}{
 if(Buffer.byteLength(csv,'utf8')>REWARD_ER_CASE_UPLOAD_MAX_BYTES)throw new RewardErCaseError('file','Use a file up to 2 MB.');
 const parsed=parseCsvWithLineNumbers(csv,true);
 return{cells:parsed.map(r=>r.cells),lines:parsed.map(r=>r.line)};
}

export type RewardErCaseUploadPreview={token:string;problem:RewardErCaseUploadReason|null;rows:RewardErCaseUploadChecked[];counts:{add:number;update:number;unchanged:number;rejected:number}};
const tokenOf=(ctx:SessionContext,rows:readonly RewardErCaseUploadRow[])=>createHash('sha256').update(JSON.stringify({tenantId:ctx.tenantId,userId:ctx.userId,rows})).digest('hex');
const rowsJson=(rows:readonly RewardErCaseUploadRow[])=>JSON.stringify(rows);

/** Preview: rows to add, rows to update, unchanged rows and rejected rows with their reason. Nothing is written. */
export async function previewRewardErCaseUpload(ctx:SessionContext,csv:string):Promise<RewardErCaseUploadPreview>{
 const {cells,lines}=rewardErCaseFileCells(csv),parsed=rewardErCaseUploadFromCells(cells,lines);
 if(parsed.problem)return{token:'',problem:parsed.problem,rows:[],counts:{add:0,update:0,unchanged:0,rejected:0}};
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{value:{rows:(RewardErCaseUploadRow&{name:string|null;outcome:RewardErCaseUploadChecked['outcome'];reason:RewardErCaseUploadReason|null})[]}|null}>(
   sql`select app.reward_er_case_upload_check(${rowsJson(parsed.rows)}::jsonb,${todayInKualaLumpur()}::date) as value`).catch(refused);
  if(!row?.value)throw new RewardErCaseError('forbidden','Only Group Rewards, HR Admin and the Group ER contact can upload IR / ER cases.');
  const byLine=new Map(row.value.rows.map(r=>[r.line,r]));
  const rows=parsed.rows.map(r=>{const c=byLine.get(r.line);return{...r,name:c?.name??null,outcome:c?.outcome??'rejected',reason:c?.reason??(c?null:'employee')} as RewardErCaseUploadChecked;});
  const counts={add:0,update:0,unchanged:0,rejected:0};for(const r of rows)counts[r.outcome]++;
  return{token:tokenOf(ctx,parsed.rows),problem:null,rows,counts};
 });
}

const applySchema=z.object({token:z.string().regex(/^[0-9a-f]{64}$/),reason:z.string().trim().min(10).max(2000),fileName:z.string().trim().max(200)}).strict();
/** Save: the same file, bound to its preview token, admitted as a background job (one per tenant at a time). The job
 *  applies only the accepted rows, in chunks; the page shows its progress and the bell says when it has finished. */
export async function applyRewardErCaseUpload(ctx:SessionContext,raw:unknown,csv:string):Promise<{jobId:string;existing:boolean}>{
 const p=applySchema.safeParse(raw);if(!p.success)throw new RewardErCaseError('invalid','Give a reason of 10 to 2,000 characters for the upload.');
 const {cells,lines}=rewardErCaseFileCells(csv),parsed=rewardErCaseUploadFromCells(cells,lines);
 if(parsed.problem||tokenOf(ctx,parsed.rows)!==p.data.token)throw new RewardErCaseError('token','The file changed after the preview. Preview it again.');
 return withRewardsTenant(ctx,async tx=>{
  await assertRewardWritableTx(tx);
  const [allowed]=await tx.execute<{allowed:boolean}>(sql`select coalesce(app.reward_er_case_allowed(),false) as allowed`);
  if(!allowed?.allowed)throw new RewardErCaseError('forbidden','Only Group Rewards, HR Admin and the Group ER contact can upload IR / ER cases.');
  const input:RewardErCaseUploadInput={token:p.data.token,reason:p.data.reason,fileName:(p.data.fileName||'file').slice(0,200)};
  const admitted=await enqueueBulkJobTx(tx,ctx,{kind:REWARD_ER_CASE_UPLOAD_KIND,source:{name:input.fileName,content:Buffer.from(csv)},input});
  return{jobId:admitted.row.id,existing:admitted.existing};
 });
}
