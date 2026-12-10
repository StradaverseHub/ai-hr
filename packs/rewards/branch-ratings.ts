/** Boards 36a2e10b (Branch performance rating table) and a40dcebd (YER Branch and bonus segment in Data Centre).
 *
 * The services of the two tables of migration 8290. The database definers own the facts, the authority and the
 * locks; this module parses input, classifies uploads (pure, packs/rewards/branch-ratings-model.ts), records each
 * change in Activity (areas branch_rating and yer_branch) and, when a change reaches a review already open to its
 * Company CEO, queues one reward_branch_recalc job (one review per step, short transactions) that marks each review
 * changed and tells its current approver. Maintainers: app.reward_merit_matrix_manage() (Group Rewards, CTRO, HR
 * Admin over the whole group). The rating table is also readable by the Matrices viewers and PBPs. */
import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {actorOf,appendEvents} from '../../db/events';
import {withRewardsTenant} from '../../core/module-gate';
import {lockAccessConfigurationReadTx} from '../../core/access-configuration-lock';
import {BULK_JOB_ALREADY_RUNNING,BULK_JOB_BEING_INSTALLED,BulkJobError,enqueueBulkJobTx} from '../../core/bulk-job';
import type {BulkJobHandler,BulkJobStepOutcome} from '../../core/bulk-job-worker';
import {isTransientBulkJobError} from '../../core/bulk-job-worker';
import {publicErrorMessage} from '../../lib/public-error';
import {parseCsvWithLineNumbers} from '../../lib/csv';
import {setupPersonTx,setupReadTenant,setupTenant} from './setup-data';
import {setupReason,setupYear} from './setup-model';
import {recordRewardConfigChangeTx} from './config-change';
import {REWARD_CONFIG_LINE_LIMIT,rewardConfigSummary,type RewardConfigAffected,type RewardConfigLine} from './config-change-model';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {BRANCH_RATING_UPLOAD_MAX_ROWS,YER_BRANCH_UPLOAD_MAX_ROWS,classifyBranchRatingUpload,classifyYerUpload,yerUploadCodes,
 type BranchRatingUploadPreview,type RewardBranchRating,type YerUploadFacts,type YerUploadPreview} from './branch-ratings-model';

export class RewardBranchError extends Error{
 constructor(public code:'forbidden'|'invalid'|'changed'|'duplicate'|'locked'|'reason'|'running'|'installing'|'file',message:string){super(message);this.name='RewardBranchError';}
}
const messages:Record<RewardBranchError['code'],string>={
 forbidden:'This Rewards configuration is not available to you.',
 invalid:'Check the values and try again: a code (up to 40 characters), a name, a company and a valid rating or segment are needed.',
 changed:'This table changed since you opened it. Open the page again and repeat your change.',
 duplicate:'Another live branch of this reward year already uses that code.',
 locked:'This change would move a review that is already approved or posted. Its figures are final.',
 reason:'Give a reason of at least 10 characters: this change reaches a review already open to its Company CEO.',
 running:'The previous change is still being applied to open reviews. Try again in a minute.',
 installing:'The background worker that recalculates open reviews is being updated. Nothing was saved; try again in a few minutes.',
 file:'Use the template: the file needs its header row and at most the allowed number of rows.',
};
const fail=(code:RewardBranchError['code'])=>new RewardBranchError(code,messages[code]);
function mapped(error:unknown):never{
 if(error instanceof BulkJobError&&error.message===BULK_JOB_ALREADY_RUNNING)throw fail('running');
 if(error instanceof BulkJobError&&error.message===BULK_JOB_BEING_INSTALLED)throw fail('installing');
 const text=`${String((error as Error)?.message??'')} ${String((error as {cause?:Error})?.cause?.message??'')}`;
 for(const [needle,code] of [['-forbidden','forbidden'],['-changed','changed'],['-duplicate','duplicate'],['-locked','locked'],['-reason','reason'],['-invalid','invalid']] as const)
  if(new RegExp(`reward-(branch|yer)${needle}`).test(text))throw fail(code);
 throw error;
}

export const REWARD_BRANCH_RECALC_KIND='reward_branch_recalc';
export type RewardBranchReach={unitId:string;companyId:string;status:string;opened:boolean;label:string};
export type RewardBranchRatingRow={id:string;code:string;name:string;companyId:string;company:string;systemLabelId:string|null;systemLabel:string|null;
 rating:RewardBranchRating|null;suppliedByPersonId:string|null;suppliedByName:string|null;suppliedOn:string|null;note:string|null;archived:boolean;revision:number;headcount:number;
 /** 6035dd7a: headcount minus the people not bonus-eligible; null when the company has no branch-factor review this year. */
 bonusEligible?:number|null};
/** 6035dd7a: how the year's headcount was counted (as at refDate; Provisional before 31 December) and its reconciliation:
 *  tagged (every branch's headcount) + untagged = total, unless crossCompany people (a Data Centre value naming another
 *  company's branch) are counted on neither side. */
export type RewardBranchCount={refDate:string;finalOn:string;provisional:boolean;total:number;untagged:number;crossCompany:number;tagged:number;fromRecord:number;companies:number};
export type RewardBranchRatingsView={year:number;canManage:boolean;rows:RewardBranchRatingRow[];
 checks:{unrated:number;unratedWithStaff:number;missing:number;empty:number};count?:RewardBranchCount;labels:{id:string;value:string;label:string}[];
 companies:{id:string;name:string;branchFactor:boolean}[];pbps:{personId:string;name:string}[];previous:{year:number;branches:number;reviewBranches:number}};

const isoDay=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** The Matrices › Branch factors rating table of a reward year, or null without view rights. One statement. 6035dd7a:
 *  headcount is counted from employee records as at 31 December of the year, or today (the HR date owner) before then. */
export async function rewardBranchRatingsView(ctx:SessionContext,year:number,today:string=todayInKualaLumpur()):Promise<RewardBranchRatingsView|null>{
 const y=setupYear.parse(year),d=isoDay.parse(today);
 return setupReadTenant(ctx,async tx=>(await tx.execute<{v:RewardBranchRatingsView|null}>(sql`select app.reward_branch_ratings(${y},${d}::date) as v`))[0]?.v??null);
}

// ── The headcount side panel (6035dd7a) ───────────────────────────────────────────────────────────────────────
export type RewardBranchHeadcountKind='branch'|'untagged'|'cross';
export type RewardBranchIneligibleReason='not_in_review'|'left'|'notice'|'not_confirmed'|'senior'|'ec'|'er_case'|'no_review';
export type RewardBranchHeadcountPerson={employmentId:string;name:string;employeeCode:string;company:string|null;grade:string|null;segment:string|null;
 eligible:boolean|null;reason:RewardBranchIneligibleReason|null;source:'datacentre'|'employee_record'|null;branchCode:string|null;key:[string,string,string]};
export type RewardBranchHeadcountPage={year:number;kind:RewardBranchHeadcountKind;branchId:string|null;refDate:string;provisional:boolean;canManage:boolean;
 branch:{id:string;code:string;name:string;company:string|null}|null;total:number;more:boolean;rows:RewardBranchHeadcountPerson[]};
export const REWARD_BRANCH_HEADCOUNT_PAGE_SIZE=50;
const headcountQuery=z.object({year:setupYear,kind:z.enum(['branch','untagged','cross']),branchId:z.uuid().nullable().optional(),
 after:z.tuple([z.string().max(400),z.string().max(400),z.string().max(40)]).nullable().optional()}).strict()
 .refine(q=>(q.kind==='branch')===!!q.branchId,{message:'A branch is needed for its headcount, and only then.'});
/** One keyset page of the people a headcount counts, with names only for those who may see the Data Centre YER Branch
 *  list (maintainers: everyone; a PBP: their released reviews' people); null for everyone else. One statement. */
export async function rewardBranchHeadcountPeople(ctx:SessionContext,raw:unknown,today:string=todayInKualaLumpur()):Promise<RewardBranchHeadcountPage|null>{
 const q=headcountQuery.parse(raw),d=isoDay.parse(today);
 const after=q.after?sql`ARRAY[${q.after[0]},${q.after[1]},${q.after[2]}]::text[]`:sql`NULL::text[]`;
 return setupReadTenant(ctx,async tx=>{
  try{return(await tx.execute<{v:RewardBranchHeadcountPage|null}>(sql`select app.reward_branch_headcount_people(${q.year},${d}::date,${q.kind},${q.branchId??null}::uuid,${after},${REWARD_BRANCH_HEADCOUNT_PAGE_SIZE}) as v`))[0]?.v??null;}
  catch(error){mapped(error);}
 });
}
type HeadcountMove={branchId:string;code:string;name:string;before:number;after:number};
/** Activity lines for the branches whose headcount a YER Branch change moved; the people lines fill the rest of the
 *  summary's line limit, so the headcount lines are never cut off. */
function withHeadcountLines(people:RewardConfigLine[],moves:readonly HeadcountMove[]|undefined):RewardConfigLine[]{
 const head=(moves??[]).slice(0,REWARD_CONFIG_LINE_LIMIT).map(m=>({key:`headcount:${m.branchId}`,label:`Headcount · ${m.code} · ${m.name}`,before:String(m.before),after:String(m.after)}));
 return[...head,...people.slice(0,Math.max(0,REWARD_CONFIG_LINE_LIMIT-head.length))];
}

/** After a change: one recalculation job for the reached reviews already open to their Company CEO (none for drafts). */
async function queueRecalcTx(tx:Tx,ctx:SessionContext,year:number,area:'branch_rating'|'yer_branch',reach:readonly RewardBranchReach[],changeId:string){
 const unitIds=[...new Set(reach.filter(r=>r.opened).map(r=>r.unitId))].sort();
 if(!unitIds.length)return null;
 const {row}=await enqueueBulkJobTx(tx,ctx,{kind:REWARD_BRANCH_RECALC_KIND,input:{year,area,unitIds,changeId}});
 return row.id;
}
const affectedOf=(reach:readonly RewardBranchReach[]):RewardConfigAffected[]=>reach.map(r=>({reviewId:r.unitId,label:r.label,stage:r.status,consequence:r.opened?'recalculation-required':'repriced'}));

// ── Branch performance rating table (36a2e10b) ────────────────────────────────────────────────────────────────
const ratingRow=z.object({id:z.uuid().nullable().optional(),revision:z.number().int().min(1).nullable().optional(),code:z.string().trim().min(1).max(40),name:z.string().trim().min(1).max(100),
 companyId:z.uuid(),systemLabelId:z.uuid().nullable().optional(),rating:z.enum(['OU','AE','ME','BE','UA']).nullable().optional(),suppliedByPersonId:z.uuid().nullable().optional(),
 note:z.string().trim().max(500).nullable().optional(),archive:z.boolean().optional()}).strict();
const ratingSave=z.object({year:setupYear,rows:z.array(ratingRow).min(1).max(BRANCH_RATING_UPLOAD_MAX_ROWS),source:z.enum(['edited','upload','copied']),reason:setupReason}).strict();
export type RewardBranchRatingInput=z.infer<typeof ratingRow>;
type RatingChange={id:string;code:string;name:string;rating:string|null;archived:boolean;companyId:string;beforeCode:string|null;beforeName:string|null;beforeRating:string|null;beforeArchived:boolean|null};
const ratingText=(rating:string|null,archived:boolean|null)=>archived?'Archived':rating??'Not rated';

/** Add, edit or archive rows of the year's table (the page's form, an upload or a copy), with a reason. */
export async function saveRewardBranchRatings(ctx:SessionContext,raw:unknown){
 const p=ratingSave.parse(raw);
 return setupTenant(ctx,async tx=>{
  await setupPersonTx(tx);
  let saved:{changed:RatingChange[];reach:RewardBranchReach[]};
  try{const [r]=await tx.execute<{v:typeof saved}>(sql`select app.reward_branch_rating_save(${p.year},${JSON.stringify(p.rows)}::jsonb,${p.source},${p.reason}) as v`);saved=r.v;}catch(error){mapped(error);}
  if(!saved.changed.length)return{changed:0,reach:saved.reach,jobId:null};
  const lines:RewardConfigLine[]=saved.changed.map(c=>({key:c.id,label:`${c.code} · ${c.name}`,before:c.beforeCode===null?null:ratingText(c.beforeRating,c.beforeArchived),after:ratingText(c.rating,c.archived)}));
  const label=`Branch performance rating ${p.year}`;
  const changeId=await recordRewardConfigChangeTx(tx,ctx,{area:'branch_rating',action:p.source==='edited'?'saved':p.source==='upload'?'uploaded':'copied',itemId:null,itemLabel:label,companyIds:[],
   versionRef:String(p.year),reason:p.reason,summary:rewardConfigSummary({area:'branch_rating',itemLabel:label,lines,affected:affectedOf(saved.reach),highImpact:[]})});
  try{return{changed:saved.changed.length,reach:saved.reach,jobId:await queueRecalcTx(tx,ctx,p.year,'branch_rating',saved.reach,changeId)};}catch(error){mapped(error);}
 });
}
/** "Copy branches from the previous year": the list only (code, name, company, System Labels link), never a rating. */
export async function copyRewardBranchRatings(ctx:SessionContext,raw:{year:number;reason:string}){
 const year=setupYear.parse(raw.year),reason=setupReason.parse(raw.reason);
 return setupTenant(ctx,async tx=>{
  await setupPersonTx(tx);
  let added:{id:string;code:string;name:string}[];
  try{const [r]=await tx.execute<{v:{added:typeof added}}>(sql`select app.reward_branch_rating_copy(${year}) as v`);added=r.v.added;}catch(error){mapped(error);}
  if(added.length){
   const label=`Branch performance rating ${year}`;
   await recordRewardConfigChangeTx(tx,ctx,{area:'branch_rating',action:'copied',itemId:null,itemLabel:label,companyIds:[],versionRef:String(year),reason,
    summary:rewardConfigSummary({area:'branch_rating',itemLabel:label,lines:added.map(a=>({key:a.id,label:`${a.code} · ${a.name}`,before:null,after:`Copied from ${year-1}`}))})});
  }
  return{added:added.length};
 });
}
/** The upload preview: nothing is saved; the page shows rows to add, to update and rejected rows. */
export async function previewRewardBranchRatingUpload(ctx:SessionContext,raw:{year:number;csv:string}):Promise<BranchRatingUploadPreview>{
 const year=setupYear.parse(raw.year),csv=z.string().min(1).max(2_000_000).parse(raw.csv);
 let parsed:{cells:string[];line:number}[];try{parsed=parseCsvWithLineNumbers(csv,true);}catch{throw fail('file');}
 if(parsed.length>BRANCH_RATING_UPLOAD_MAX_ROWS+1)throw fail('file');
 const view=await rewardBranchRatingsView(ctx,year);
 if(!view?.canManage)throw fail('forbidden');
 const preview=classifyBranchRatingUpload(parsed.map(r=>r.cells),parsed.map(r=>r.line),view.rows,view.companies);
 if(!preview.headers)throw fail('file');
 return preview;
}

// ── YER Branch in Data Centre (a40dcebd) ──────────────────────────────────────────────────────────────────────
export type RewardYerRow={employmentId:string;employeeCode:string|null;name:string|null;companyId:string;company:string;hrBranch:string|null;branchId:string|null;branchCode:string|null;
 branchName:string|null;branchArchived:boolean|null;
 /** 6035dd7a: the live branch of the person's company named by the Branch on their employee record (used when Data Centre has none). */
 defaultBranchId?:string|null;defaultBranchCode?:string|null;defaultBranchName?:string|null;segment:string|null;source:'upload'|'edited'|'copied'|'backfill'|null;revision:number|null;updatedAt:string|null;updatedByName:string|null;unitId:string|null;
 key:[string,string,string,string]};
export type RewardYerView={year:number;canManage:boolean;total:number;missing:number;more:boolean;rows:RewardYerRow[];branches:{id:string;code:string;name:string;companyId:string;rating:string|null}[];
 companies:{id:string;name:string}[];previous:{year:number;values:number}};
export const REWARD_YER_PAGE_SIZE=50;
const yerFilter=z.object({company:z.uuid().nullable().optional(),branch:z.uuid().nullable().optional(),segment:z.enum(['Sales','Non-sales','Non-exec']).nullable().optional(),
 missing:z.boolean().optional(),q:z.string().trim().max(100).optional(),after:z.tuple([z.string().max(400),z.string().max(400),z.string().max(400),z.string().max(40)]).nullable().optional()}).strict();
export type RewardYerFilter=z.infer<typeof yerFilter>;
async function yerViewTx(tx:Tx,year:number,f:RewardYerFilter,limit:number){
 const after=f.after?sql`ARRAY[${f.after[0]},${f.after[1]},${f.after[2]},${f.after[3]}]::text[]`:sql`NULL::text[]`;
 return(await tx.execute<{v:RewardYerView|null}>(sql`select app.reward_yer_branches(${year},${f.company??null}::uuid,${f.branch??null}::uuid,${f.segment??null},${f.missing??false},${f.q??null},${after},${limit}) as v`))[0]?.v??null;
}
/** The Data Centre YER Branch section: one keyset page, one statement. Maintainers see everyone; a PBP reads the
 *  people of their own seated reviews' companies only (canManage false); null otherwise. */
export async function rewardYerBranchView(ctx:SessionContext,year:number,raw:RewardYerFilter={}):Promise<RewardYerView|null>{
 const y=setupYear.parse(year),f=yerFilter.parse(raw);
 return setupReadTenant(ctx,tx=>yerViewTx(tx,y,f,REWARD_YER_PAGE_SIZE));
}
/** The template: every person of the year's population with their current values (one statement). */
export async function rewardYerTemplate(ctx:SessionContext,year:number){
 const y=setupYear.parse(year);
 const view=await setupReadTenant(ctx,tx=>yerViewTx(tx,y,{},YER_BRANCH_UPLOAD_MAX_ROWS));
 // The template is the upload's starting point: maintainers only (a PBP's read-only view is not an export).
 if(!view?.canManage)throw fail('forbidden');
 return view;
}
/** The upload preview: one facts read for the file's employee IDs; nothing is saved. */
export async function previewRewardYerUpload(ctx:SessionContext,raw:{year:number;csv:string}):Promise<YerUploadPreview>{
 const year=setupYear.parse(raw.year),csv=z.string().min(1).max(5_000_000).parse(raw.csv);
 let parsed:{cells:string[];line:number}[];try{parsed=parseCsvWithLineNumbers(csv,true);}catch{throw fail('file');}
 if(parsed.length>YER_BRANCH_UPLOAD_MAX_ROWS+1)throw fail('file');
 const rows=parsed.map(r=>r.cells),codes=yerUploadCodes(rows);
 const facts=await setupReadTenant(ctx,async tx=>(await tx.execute<{v:YerUploadFacts|null}>(sql`select app.reward_yer_upload_facts(${year},array(select jsonb_array_elements_text(${JSON.stringify(codes)}::jsonb))) as v`))[0]?.v??null);
 if(!facts)throw fail('forbidden');
 const preview=classifyYerUpload(rows,parsed.map(r=>r.line),facts);
 if(!preview.headers)throw fail('file');
 return preview;
}
const yerSave=z.object({year:setupYear,source:z.enum(['edited','upload']),reason:z.string().trim().max(4000).optional(),
 rows:z.array(z.object({employmentId:z.uuid(),branchId:z.uuid().nullable(),segment:z.enum(['Sales','Non-sales','Non-exec']).nullable(),revision:z.number().int().min(1).nullable().optional()}).strict()).min(1).max(YER_BRANCH_UPLOAD_MAX_ROWS)}).strict();
type YerChange={employmentId:string;beforeBranch:string|null;beforeSegment:string|null;afterBranch:string|null;afterSegment:string|null};
const yerText=(branch:string|null,segment:string|null)=>`${branch??'Missing'} · ${segment??'Missing'}`;

/** Save one person's row (edited) or an upload's accepted rows. A reason is needed once a reached review is open. */
export async function saveRewardYerBranches(ctx:SessionContext,raw:unknown){
 const p=yerSave.parse(raw),reason=p.reason?.trim()||null;
 if(reason&&reason.length<10)throw fail('reason');
 return setupTenant(ctx,async tx=>{
  await setupPersonTx(tx);
  let saved:{added:number;updated:number;changed:YerChange[];reach:RewardBranchReach[];headcount?:HeadcountMove[]};
  try{const [r]=await tx.execute<{v:typeof saved}>(sql`select app.reward_yer_branch_save(${p.year},${JSON.stringify(p.rows)}::jsonb,${p.source},${reason}) as v`);saved=r.v;}catch(error){mapped(error);}
  const count=saved.added+saved.updated;
  if(!count)return{added:0,updated:0,jobId:null};
  const label=`YER Branch ${p.year}`;
  const lines:RewardConfigLine[]=saved.changed.map(c=>({key:c.employmentId,label:'Employee',before:c.beforeBranch===null&&c.beforeSegment===null?null:yerText(c.beforeBranch,c.beforeSegment),after:yerText(c.afterBranch,c.afterSegment)}));
  const summary={...rewardConfigSummary({area:'yer_branch',itemLabel:label,lines:withHeadcountLines(lines,saved.headcount),affected:affectedOf(saved.reach)}),changedCount:count};
  const changeId=await recordRewardConfigChangeTx(tx,ctx,{area:'yer_branch',action:p.source==='upload'?'uploaded':'edited',itemId:null,itemLabel:label,companyIds:[],versionRef:String(p.year),
   reason:reason??(p.source==='upload'?`Uploaded ${count} YER Branch values`:'Edited a YER Branch value'),summary});
  try{return{added:saved.added,updated:saved.updated,jobId:await queueRecalcTx(tx,ctx,p.year,'yer_branch',saved.reach,changeId)};}catch(error){mapped(error);}
 });
}
/** "Copy from the previous year": fills only people without a value; never overwrites. */
export async function copyRewardYerBranches(ctx:SessionContext,raw:{year:number;reason?:string}){
 const year=setupYear.parse(raw.year),reason=raw.reason?.trim()||null;
 if(reason&&(reason.length<10||reason.length>4000))throw fail('reason');
 return setupTenant(ctx,async tx=>{
  await setupPersonTx(tx);
  let copied:{copied:number;reach:RewardBranchReach[];headcount?:HeadcountMove[]};
  try{const [r]=await tx.execute<{v:typeof copied}>(sql`select app.reward_yer_copy(${year},${reason}) as v`);copied=r.v;}catch(error){mapped(error);}
  if(!copied.copied)return{copied:0,jobId:null};
  const label=`YER Branch ${year}`;
  const changeId=await recordRewardConfigChangeTx(tx,ctx,{area:'yer_branch',action:'copied',itemId:null,itemLabel:label,companyIds:[],versionRef:String(year),
   reason:reason??`Copied ${copied.copied} values from ${year-1}`,summary:{...rewardConfigSummary({area:'yer_branch',itemLabel:label,lines:withHeadcountLines([{key:'copied',label:`Copied from ${year-1}`,before:null,after:String(copied.copied)}],copied.headcount),affected:affectedOf(copied.reach)}),changedCount:copied.copied}});
  try{return{copied:copied.copied,jobId:await queueRecalcTx(tx,ctx,year,'yer_branch',copied.reach,changeId)};}catch(error){mapped(error);}
 });
}

// ── The recalculation job ─────────────────────────────────────────────────────────────────────────────────────
type RecalcStep={unitId:string};
const recalcInput=z.object({year:setupYear,area:z.enum(['branch_rating','yer_branch']),unitIds:z.array(z.uuid()).min(1).max(5000),changeId:z.uuid().optional()}).strict();
async function recalcAuthorityTx(tx:Tx){
 const [row]=await tx.execute<{allowed:boolean}>(sql`select app.principal_snapshot_current() and app.reward_not_viewing_as() and coalesce(app.reward_merit_matrix_manage(),false) as allowed`);
 if(!row?.allowed)throw Error('Group Rewards, HR Admin or the CTRO over the whole group is required to apply branch changes.');
}
/** One review per step: the review is marked changed (its revision moves on) and its current approver is told; its
 *  figures come from the tables on every read. A review approved, posted, withdrawn or rejected since is skipped. */
export const rewardBranchRecalcJobHandler:BulkJobHandler<RecalcStep>={
 kind:REWARD_BRANCH_RECALC_KIND,mode:'per-step',chunkBudgetMs:200,maxStepsPerChunk:1,
 isTransient:isTransientBulkJobError,phaseOf:()=>'reviews',stepRef:step=>step.payload.unitId,
 async prepare(ctx,job){
  const parsed=recalcInput.safeParse(job.input);if(!parsed.success)return{refused:'The recalculation request is not valid.'};
  try{
   return await withRewardsTenant(ctx,async tx=>{
    await recalcAuthorityTx(tx);
    const ids=[...new Set(parsed.data.unitIds)].sort();
    return{steps:ids.map((unitId,i)=>({kind:'recalc',rowNum:i+1,payload:{unitId}})),counters:{total:ids.length},plan:{year:parsed.data.year,area:parsed.data.area}};
   });
  }catch(error){if(isTransientBulkJobError(error))throw error;return{refused:publicErrorMessage(error)};}
 },
 async beginChunkTx(tx,ctx){await lockAccessConfigurationReadTx(tx,ctx.tenantId);await recalcAuthorityTx(tx);},
 async applyStepTx(tx,ctx,job,step):Promise<BulkJobStepOutcome>{
  const plan=job.plan as {year:number;area:'branch_rating'|'yer_branch'};
  const [row]=await tx.execute<{v:{unitId:string;status:string;revision:number}|null}>(sql`select app.reward_branch_recalc_mark(${step.payload.unitId}::uuid,${plan.year}) as v`);
  if(!row?.v)return{result:{unitId:step.payload.unitId,marked:false},counters:{skipped:1}};
  // One history line and one notice to the review's current approver; no rating, branch or amount in the payload.
  await appendEvents(tx,[{tenantId:ctx.tenantId,aggregateType:'reward-unit',aggregateId:row.v.unitId,eventType:'reward-unit.branch-inputs-changed',actor:actorOf(ctx),
   payload:{year:plan.year,area:plan.area,revision:row.v.revision,privateHistory:true}}]);
  return{result:{unitId:row.v.unitId,marked:true},counters:{marked:1}};
 },
 async finalize(_ctx,job){
  const plan=job.plan as {year:number;area:string};
  return{result:{year:plan.year,area:plan.area,reviews:job.steps_total,marked:job.counters.marked??0,skipped:job.counters.skipped??0,failed:job.errors.length}};
 },
 // The approvers are told per review; the editor sees the outcome on the page.
 quietNotice:()=>true,
};
