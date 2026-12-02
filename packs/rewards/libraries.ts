import 'server-only';
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {setupPersonTx,configAuthority,configLibraryView,configPageAuthority,setupTenant,setupAuditedReadTenant,setupReadTenant,setupLock,setupEvent} from './setup-data';
import {validateRewardLibrary,gradeCodeForLibrary,setupUuid,setupYear,setupReason,RewardSetupError,type RewardLibrary,type LibraryCandidate} from './setup-model';
export type {RewardLibraryVersion} from './setup-query-owner';
import {libraryVersionQueryTx,rewardLibrariesQueryTx,rewardPlanLibraryChoicesQueryTx,type RewardLibraryVersion} from './setup-query-owner';
import {configRewardSetupQueryPort} from './setup-config-query-port';
import {legacyRewardSetupQueryPort} from './setup-legacy-query-port';
import {BRANCH_SEGMENTS,DEFAULT_BRANCH_FACTORS,DEFAULT_MERIT_MATRIX,MATRIX_GRADES,RewardMatrixError,bonusMonthsIssues,branchFactorIssues,defaultBonusMonths,
 validateMeritMatrix,meritMatrixDifferences,validateSalaryOverride,salaryStructureIssues,type MeritMatrix,type MonthsRow,type SalaryOverride,type SalaryRange} from './matrices-model';
import type {BonusLibrary,SalaryLibrary} from './setup-model';
import type {ArchitectureGrade} from '../job-architecture/model';
import {assertRewardConfigReviewed,recordRewardConfigChangeTx,rewardConfigLines,rewardConfigMoney,rewardConfigMonths,rewardConfigSummary,rewardConfigSummaryDigest} from './config-change';
/** Descriptive page access only: protected reads and every command re-admit authority.
 * The native manage predicate returns false for denial; database failures propagate
 * instead of continuing an aborted snapshot or masquerading as a permission answer. */
export function rewardLibraryPageAccess(ctx:SessionContext,kind?:'salary'|'bonus'){
 return setupReadTenant(ctx,async tx=>{
  await configLibraryView(tx);
  // Board db14e49c + 60f1fdcd: the configuration editor (Group Rewards, CTRO, group-wide HR Admin) and the Salary
  // Structures / Bonus Matrices row together (View only reads, Full also edits). app.reward_config_page_allowed (5600).
  const [row]=await tx.execute<{view:boolean;allowed:boolean}>(kind
   ?sql`select app.reward_config_page_allowed(null::uuid,${kind+'.view'},'library_view') as view,app.reward_config_page_allowed(null::uuid,${kind+'.view'},'manage') as allowed`
   :sql`select true as view,app.reward_config_editor(null::uuid) as allowed`);
  if(!row?.view)throw new RewardSetupError('forbidden','This Rewards configuration is not available to you.');
  return {canManage:row?.allowed===true};
 });
}
export async function libraryVersionTx(tx:Tx,ctx:SessionContext,id:string,requireConfirmed=false):Promise<RewardLibraryVersion>{return libraryVersionQueryTx(tx,ctx,id,requireConfirmed,configRewardSetupQueryPort);}
async function checkGradeIds(tx:Tx,_ctx:SessionContext,data:RewardLibrary){const grades=await tx.execute<{id:string;code:string}>(sql`select id,code from app.reward_config_grade_choices()`);for(const g of data.rows)if(!grades.some(row=>row.id===g.gradeId&&gradeCodeForLibrary(row.code)===g.grade))throw new RewardSetupError('invalid','A library grade must match the active Grade Ladder identity.');}
function auditedLibraryRead<T>(ctx:SessionContext,kind:'salary'|'bonus'|undefined,year:number|undefined,read:(tx:Tx)=>Promise<T>){
 if(year!==undefined)setupYear.parse(year);
 return setupAuditedReadTenant(ctx,async tx=>{
  const result=await read(tx);
  await setupEvent(tx,ctx,'libraries.viewed',null,{kind:kind??null,year:year??null});
  return result;
 });
}
export function rewardLibraries(ctx:SessionContext,kind?:'salary'|'bonus',year?:number){
 return auditedLibraryRead(ctx,kind,year,tx=>rewardLibrariesQueryTx(tx,ctx,kind,year,configRewardSetupQueryPort));
}
/** Plans keeps its existing committed view event for the narrower selector. */
export function rewardPlanLibraryChoices(ctx:SessionContext,year:number){
 return auditedLibraryRead(ctx,undefined,year,tx=>rewardPlanLibraryChoicesQueryTx(tx,ctx,year,legacyRewardSetupQueryPort));
}
const librarySaveSchema=z.object({libraryId:setupUuid.nullable(),versionId:setupUuid.nullable(),expectedLock:z.number().int().nonnegative(),name:z.string().trim().min(1).max(100),year:setupYear,tags:z.array(z.string().trim().min(1).max(80)).max(20),groupDefault:z.boolean(),previousLibraryId:setupUuid.nullable(),sourcePolicyVersionId:setupUuid.nullable().optional(),data:z.unknown(),reason:setupReason,
 /** Board 60f1fdcd: 'active' saves and makes the version active in one command; 'draft' (default) keeps work in progress. */
 mode:z.enum(['draft','active']).default('draft'),summaryDigest:z.string().nullable().optional(),restoredFrom:setupUuid.nullable().optional()}).strict();
const libraryCellLabel=(key:string)=>{const [grade,field]=key.split(':');return grade==='segment'?`Segment ${field}`:`JG ${grade} ${field}`;};
/** Display values for every library cell, so a summary can list what changed. */
function libraryCells(data:RewardLibrary|null):Record<string,string|null>|null{
 if(!data)return null;
 if(data.kind==='salary')return Object.fromEntries(data.rows.flatMap(r=>[[`${r.grade}:Minimum`,rewardConfigMoney(r.minimumCents)],[`${r.grade}:Midpoint`,rewardConfigMoney(r.midpointCents)],[`${r.grade}:Maximum`,rewardConfigMoney(r.maximumCents)]]));
 const columns=['UA','BE','ME','AE','OU'];
 return Object.fromEntries([['type:Type',data.type],...data.rows.flatMap(r=>r.months.map((m,i)=>[`${r.grade}:${columns[i]}`,rewardConfigMonths(m)])),...data.segments.flatMap(seg=>seg.factors.map((f,i)=>[`segment:${seg.name} ${columns[i]}`,rewardConfigMonths(f)]))]);
}
/** The change summary for saving `data` as the library's next active version: cells against the current active
 * version, and the reviews already released with an earlier version (they keep it). */
async function librarySummaryTx(tx:Tx,ctx:SessionContext,libraryId:string|null,label:string,data:RewardLibrary,mode:'draft'|'active'){
 const [active]=libraryId?await tx.execute<{data:RewardLibrary}>(sql`select data from reward_library_version where tenant_id=${ctx.tenantId}::uuid and library_id=${libraryId}::uuid and state='confirmed' order by revision desc limit 1`):[];
 const affected=libraryId&&mode==='active'?await tx.execute<{reviewId:string;label:string;stage:string}>(sql`select u.id as "reviewId",coalesce(c.legal_name,'Review')||' '||coalesce(u.policy->>'year','') as label,u.status as stage
  from reward_unit_setup s join reward_unit u on u.id=s.unit_id and u.tenant_id=s.tenant_id and u.deleted_at is null left join company c on c.id=u.company_id and c.tenant_id=u.tenant_id
  join reward_library_version v on v.tenant_id=s.tenant_id and (v.id=s.salary_version_id or v.id=s.bonus_version_id)
  where s.tenant_id=${ctx.tenantId}::uuid and v.library_id=${libraryId}::uuid and u.status<>'draft' order by 2,1 limit 201`):[];
 return rewardConfigSummary({area:data.kind,itemLabel:label,lines:rewardConfigLines(libraryCells(active?.data??null),libraryCells(data)!,libraryCellLabel),
  affected:affected.map(a=>({...a,consequence:'keeps-version' as const})),highImpact:affected.length?['released-library']:[]});
}
/** Read-only preview for "Review before saving": the same summary the save recomputes. */
export function previewRewardLibrarySave(ctx:SessionContext,raw:unknown){const p=librarySaveSchema.parse(raw);const data=validateRewardLibrary(p.data);return setupReadTenant(ctx,async tx=>{await configPageAuthority(tx,data.kind==='salary'?'salary.view':'bonus.view',null,'manage');const summary=await librarySummaryTx(tx,ctx,p.libraryId,`${p.name} ${p.year}`,data,p.mode);return{summary,digest:rewardConfigSummaryDigest(summary)};});}
export async function saveRewardLibrary(ctx:SessionContext,raw:unknown){const p=librarySaveSchema.parse(raw);const data=validateRewardLibrary(p.data);return setupTenant(ctx,async tx=>{await configPageAuthority(tx,data.kind==='salary'?'salary.view':'bonus.view',null,'manage');await setupPersonTx(tx);await setupLock(tx,ctx,'library');await checkGradeIds(tx,ctx,data);let libraryId=p.libraryId;
 const summary=await librarySummaryTx(tx,ctx,libraryId,`${p.name} ${p.year}`,data,p.mode);const reason=assertRewardConfigReviewed(summary,{reason:p.reason,digest:p.summaryDigest});
 if(!libraryId){if(p.sourcePolicyVersionId){if(p.previousLibraryId)throw new RewardSetupError('invalid','Choose one source for the new library.');const {setupPolicySourceTx}=await import('./plan-configuration'),source=await setupPolicySourceTx(tx,p.sourcePolicyVersionId);if(source.policy.year>p.year)throw new RewardSetupError('invalid','Choose a shared source from this year or an earlier year.');}if(p.previousLibraryId){const [prior]=await tx.execute<{kind:string;year:number}>(sql`select kind,year from reward_library where tenant_id=${ctx.tenantId}::uuid and id=${p.previousLibraryId}::uuid`);if(!prior||prior.kind!==data.kind||prior.year>p.year)throw new RewardSetupError('invalid','Choose a prior library of the same kind.');}libraryId=randomUUID();await tx.execute(sql`insert into reward_library(id,tenant_id,kind,name,year,tags,group_default,previous_library_id,source_policy_version_id,created_by) values(${libraryId}::uuid,${ctx.tenantId}::uuid,${data.kind},${p.name},${p.year},ARRAY[${sql.join(p.tags.map(tag=>sql`${tag}`),sql`, `)}]::text[],${p.groupDefault},${p.previousLibraryId}::uuid,${p.sourcePolicyVersionId??null}::uuid,${ctx.userId}::uuid)`);}
 else{const[r]=await tx.execute<{kind:string;name:string;year:number}>(sql`select kind,name,year from reward_library where id=${libraryId}::uuid and tenant_id=${ctx.tenantId}::uuid`);if(!r||r.kind!==data.kind||r.name!==p.name||r.year!==p.year)throw new RewardSetupError('invalid','Existing library identity is fixed; duplicate it to change its name or year.');}
 let id:string;
 // A legacy pending version is a draft now: anyone with the authority may continue it.
 if(p.versionId){const prior=await libraryVersionTx(tx,ctx,p.versionId);if(prior.libraryId!==libraryId||(prior.state!=='draft'&&prior.state!=='pending')||prior.lockVersion!==p.expectedLock)throw new RewardSetupError('changed','Reopen the current draft before saving.');await tx.execute(sql`update reward_library_version set data=${JSON.stringify(data)}::jsonb,reason=${reason},state='draft',lock_version=lock_version+1,updated_at=now() where id=${p.versionId}::uuid and tenant_id=${ctx.tenantId}::uuid`);await setupEvent(tx,ctx,'library.saved',p.versionId,{libraryId});id=p.versionId;}
 else{id=randomUUID();await tx.execute(sql`insert into reward_library_version(id,tenant_id,library_id,revision,data,state,created_by,contributor_ids,reason) select ${id}::uuid,${ctx.tenantId}::uuid,${libraryId}::uuid,coalesce(max(revision),0)+1,${JSON.stringify(data)}::jsonb,'draft',${ctx.userId}::uuid,array[${ctx.userId}::uuid],${reason} from reward_library_version where tenant_id=${ctx.tenantId}::uuid and library_id=${libraryId}::uuid`);await setupEvent(tx,ctx,'library.created',id,{libraryId,sourcePolicyVersionId:p.sourcePolicyVersionId??null});}
 if(p.mode==='active')await activateLibraryVersionTx(tx,ctx,id);
 const [version]=await tx.execute<{revision:number}>(sql`select revision from reward_library_version where id=${id}::uuid and tenant_id=${ctx.tenantId}::uuid`);
 await recordRewardConfigChangeTx(tx,ctx,{area:data.kind,action:p.restoredFrom?'restored':p.mode==='active'?'activated':'saved-draft',itemId:libraryId,itemLabel:`${p.name} ${p.year}`,companyIds:[],versionRef:String(version?.revision??''),reason,summary,restoredFrom:p.restoredFrom??null});
 return id;
 });}
async function activateLibraryVersionTx(tx:Tx,ctx:SessionContext,id:string){const v=await libraryVersionTx(tx,ctx,id);if(v.state==='confirmed')throw new RewardSetupError('changed','This version is already active.');validateRewardLibrary(v.data);await checkGradeIds(tx,ctx,v.data);await tx.execute(sql`update reward_library_version set state='confirmed',confirmed_by=${ctx.userId}::uuid,confirmed_at=now(),lock_version=lock_version+1,updated_at=now() where id=${id}::uuid and tenant_id=${ctx.tenantId}::uuid and state in('draft','pending')`);await setupEvent(tx,ctx,'library.confirmed',id,{libraryId:v.libraryId,version:v.version});return v;}
/** Legacy two-step commands kept for existing callers: submit leaves a draft for work in progress and confirm makes
 * it active. Neither requires a second person (board 60f1fdcd). */
export function submitRewardLibrary(ctx:SessionContext,id:string,expectedLock:number){setupUuid.parse(id);return setupTenant(ctx,async tx=>{await configAuthority(tx,null);await setupPersonTx(tx);await setupLock(tx,ctx,'library');const v=await libraryVersionTx(tx,ctx,id);if(v.state!=='draft'||v.lockVersion!==expectedLock)throw new RewardSetupError('changed','Reopen the current draft.');validateRewardLibrary(v.data);await checkGradeIds(tx,ctx,v.data);await tx.execute(sql`update reward_library_version set state='pending',lock_version=lock_version+1,updated_at=now() where id=${id}::uuid and tenant_id=${ctx.tenantId}::uuid`);await setupEvent(tx,ctx,'library.submitted',id,{libraryId:v.libraryId});});}
/** Make a saved draft (or legacy pending) version active in one step. */
export function activateRewardLibrary(ctx:SessionContext,id:string,expectedLock:number,reason?:string,summaryDigest?:string|null){setupUuid.parse(id);return setupTenant(ctx,async tx=>{await configAuthority(tx,null);await setupPersonTx(tx);await setupLock(tx,ctx,'library');const v=await libraryVersionTx(tx,ctx,id);if((v.state!=='pending'&&v.state!=='draft')||v.lockVersion!==expectedLock)throw new RewardSetupError('changed','Reopen the current draft.');
 const summary=await librarySummaryTx(tx,ctx,v.libraryId,`${v.name} ${v.year}`,v.data,'active');const why=assertRewardConfigReviewed(summary,{reason:reason??v.reason.slice(0,4000),digest:summaryDigest});
 await activateLibraryVersionTx(tx,ctx,id);
 await recordRewardConfigChangeTx(tx,ctx,{area:v.kind,action:'activated',itemId:v.libraryId,itemLabel:`${v.name} ${v.year}`,companyIds:[],versionRef:String(v.version),reason:why,summary});});}
export function confirmRewardLibrary(ctx:SessionContext,id:string,expectedLock:number){return activateRewardLibrary(ctx,id,expectedLock);}
/** Read-only preview for activating a saved version. */
export function previewRewardLibraryActivation(ctx:SessionContext,id:string){setupUuid.parse(id);return setupReadTenant(ctx,async tx=>{await configAuthority(tx,null);const v=await libraryVersionTx(tx,ctx,id);const summary=await librarySummaryTx(tx,ctx,v.libraryId,`${v.name} ${v.year}`,v.data,'active');return{summary,digest:rewardConfigSummaryDigest(summary)};});}
/** Restore: an earlier version's values become a new version (draft or active). The old version is never changed and
 * reviews that consumed it keep it (ADR-0137 lineage). */
export function restoreRewardLibraryVersion(ctx:SessionContext,raw:unknown){const p=z.object({versionId:setupUuid,mode:z.enum(['draft','active']),reason:setupReason,summaryDigest:z.string().nullable().optional()}).strict().parse(raw);
 return setupReadTenant(ctx,async tx=>{const old=await libraryVersionTx(tx,ctx,p.versionId);const [working]=await tx.execute<{id:string;lockVersion:number}>(sql`select id,lock_version as "lockVersion" from reward_library_version where tenant_id=${ctx.tenantId}::uuid and library_id=${old.libraryId}::uuid and state<>'confirmed' limit 1`);return{old,working:working??null};})
  .then(({old,working})=>saveRewardLibrary(ctx,{libraryId:old.libraryId,versionId:working?.id??null,expectedLock:working?.lockVersion??0,name:old.name,year:old.year,tags:old.tags,groupDefault:old.groupDefault,previousLibraryId:null,data:old.data,reason:p.reason,mode:p.mode,summaryDigest:p.summaryDigest??null,restoredFrom:old.id}));}
export function libraryCandidates(rows:readonly RewardLibraryVersion[]):LibraryCandidate[]{return rows.filter(r=>r.state==='confirmed').map(r=>({id:r.id,libraryId:r.libraryId,name:r.name,year:r.year,version:r.version,kind:r.kind,tags:r.tags,groupDefault:r.groupDefault,previousLibraryId:r.previousLibraryId,...(r.data.kind==='bonus'?{type:r.data.type}:{})}));}
export function rewardLibraryForExport(ctx:SessionContext,id:string){return setupAuditedReadTenant(ctx,async tx=>{const v=await libraryVersionTx(tx,ctx,id);await setupEvent(tx,ctx,'library.exported',id,{libraryId:v.libraryId,version:v.version});return v;});}
export function rewardLibraryGradeChoices(ctx:SessionContext){return setupReadTenant(ctx,async tx=>{await configLibraryView(tx);const rows=await tx.execute<{id:string;code:string;name:string}>(sql`select * from app.reward_config_grade_choices()`);return rows.map(r=>({gradeId:r.id,grade:gradeCodeForLibrary(r.code),name:r.name}));});}

export function rewardLibraryHistory(ctx:SessionContext,id:string){
 setupUuid.parse(id);
 return setupReadTenant(ctx,async tx=>{
  await configLibraryView(tx);
  return [...await tx.execute<{lockVersion:number;actorId:string;occurredAt:string;reason:string;beforeState:string|null;afterState:string;before:RewardLibrary|null;after:RewardLibrary}>(sql`select lock_version as "lockVersion",actor_id as "actorId",occurred_at::text as "occurredAt",reason,before_state as "beforeState",after_state as "afterState",before_values as "before",after_values as "after" from reward_library_revision_audit where version_id=${id}::uuid and tenant_id=${ctx.tenantId}::uuid order by lock_version desc`)];
 });
}

/* ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
 * Board 5cbc73b6 — Reward Desk › Configuration › Matrices and the Data Centre salary structure. The library service
 * owns the validation (packs/rewards/matrices-model.ts) and every save is logged in the configuration change log:
 *  - bonus months (grade × performance) and branch factors (segment × branch rating) stay library versions
 *    (reward_library_version, ADR 0137): a save makes a new active version, reviews released with an earlier version
 *    keep it, and a reset saves the shipped default as a new version;
 *  - the group merit matrix (talent × range position) and the company / business-unit salary-structure overrides are
 *    revisions of reward_matrix_version (migration 7970), through app.reward_matrix_save;
 *  - the group salary structure stays the year's group-default salary library.
 * The page read is one statement (rewardMatricesView).
 * ────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
export {RewardMatrixError} from './matrices-model';

type LibraryRow={libraryId:string;kind:'salary'|'bonus';name:string;groupDefault:boolean;tags:string[];versionId:string|null;revision:number|null;data:RewardLibrary|null;workingId:string|null;workingLock:number|null};
/** e87723c4 — one merit matrix version of a reward year (migration 8130): who saved it, and the reviews that use it
 *  (`released` of them are released, so the version is locked for them). */
export type RewardMeritVersion={id:string;revision:number;state:'draft'|'active'|'superseded';matrix:MeritMatrix;action:string;reason:string;lock:number;
 at:string;byName:string|null;savedAt:string;savedByName:string|null;reviews:number;released:number};
type StoredMeritVersion=Omit<RewardMeritVersion,'matrix'>&{data:MeritMatrix};
const meritVersion=(v:StoredMeritVersion|null|undefined):RewardMeritVersion|null=>{if(!v)return null;const {data,...rest}=v;return{...rest,matrix:data};};
export type RewardMatricesView={
 year:number;canView:{merit:boolean;salary:boolean};canManage:{merit:boolean;bonus:boolean;salary:boolean};
 /** The year's ACTIVE merit version (DEFAULT_MERIT_MATRIX, isDefault, while the year has none). */
 merit:{matrix:MeritMatrix;revision:number|null;action:string|null;at:string|null;byName:string|null;isDefault:boolean;version:RewardMeritVersion|null};
 meritDraft:RewardMeritVersion|null;meritVersions:RewardMeritVersion[];meritPrevious:{year:number;revision:number;matrix:MeritMatrix}|null;
 /** The year's branch-factor reviews (each has its own branch rating table). */
 branchReviews:{unitId:string;company:string}[];
 bonus:{library:LibraryRow|null;rows:Record<string,MonthsRow>;isDefault:boolean};
 branch:{library:LibraryRow|null;factors:Record<string,MonthsRow>;isDefault:boolean};
 salary:{library:LibraryRow|null;rows:Record<string,SalaryRange>};
 overrides:{scopeKind:'company'|'business_unit';scopeId:string;label:string|null;revision:number;data:SalaryOverride;at:string;byName:string|null}[];
 grades:{gradeId:string;grade:ArchitectureGrade;name:string}[];
 scopes:{companies:{id:string;name:string}[];businessUnits:{id:string;name:string;company:string}[]};
};
const pickLibrary=(rows:LibraryRow[],kind:'salary'|'bonus',type?:'standard'|'branch')=>{
 const fit=rows.filter(r=>r.kind===kind&&r.data&&(!type||r.data.kind==='bonus'&&r.data.type===type));
 return fit.find(r=>r.groupDefault)??fit[0]??null;
};
/** The Matrices page and the Data Centre salary structure card: one statement for the year. Null without any view right. */
export function rewardMatricesView(ctx:SessionContext,year:number):Promise<RewardMatricesView|null>{
 setupYear.parse(year);
 return setupReadTenant(ctx,async tx=>{
  const [row]=await tx.execute<{m:{meritView:boolean;salaryView:boolean;meritManage?:boolean;merit:StoredMeritVersion|null;meritDraft?:StoredMeritVersion|null;meritVersions?:StoredMeritVersion[];
   meritPrevious?:{year:number;revision:number;data:MeritMatrix}|null;branchReviews?:{unitId:string;company:string}[];overrides:RewardMatricesView['overrides']}|null;
   bonusManage:boolean;salaryManage:boolean;libs:LibraryRow[]|null;grades:{gradeId:string;code:string;name:string}[]|null;companies:{id:string;name:string}[]|null;units:{id:string;name:string;company:string}[]|null}>(sql`select
   app.reward_matrices(${year}) as m,
   coalesce(app.reward_config_page_allowed(null::uuid,'bonus.view','manage'),false) as "bonusManage",
   coalesce(app.reward_config_page_allowed(null::uuid,'salary.view','manage'),false) as "salaryManage",
   (select jsonb_agg(x order by x."groupDefault" desc,x.name,x."libraryId") from (select l.id as "libraryId",l.kind,l.name,l.group_default as "groupDefault",l.tags,
     c.id as "versionId",c.revision,c.data,w.id as "workingId",w.lock_version as "workingLock"
    from reward_library l
    left join lateral (select v.id,v.revision,v.data from reward_library_version v where v.library_id=l.id and v.tenant_id=l.tenant_id and v.state='confirmed' order by v.revision desc limit 1) c on true
    left join lateral (select v.id,v.lock_version from reward_library_version v where v.library_id=l.id and v.tenant_id=l.tenant_id and v.state<>'confirmed' limit 1) w on true
    where l.tenant_id=app.current_tenant_id() and l.year=${year} and l.kind in ('salary','bonus') limit 100) x) as libs,
   (select jsonb_agg(jsonb_build_object('gradeId',g.id,'code',g.code,'name',g.name)) from app.reward_config_grade_choices() g) as grades,
   (select jsonb_agg(jsonb_build_object('id',c.id,'name',c.legal_name) order by c.legal_name,c.id) from company c where c.tenant_id=app.current_tenant_id() and c.archived_at is null) as companies,
   (select jsonb_agg(jsonb_build_object('id',b.id,'name',coalesce(nullif(btrim(b.label),''),b.name,b.code),'company',c.legal_name) order by c.legal_name,b.code,b.id)
     from business_unit b join company c on c.id=b.company_id and c.tenant_id=b.tenant_id where b.tenant_id=app.current_tenant_id() and c.archived_at is null) as units`);
  if(!row?.m)return null;
  const libs=row.libs??[],bonusLib=pickLibrary(libs,'bonus','standard'),branchLib=pickLibrary(libs,'bonus','branch'),salaryLib=pickLibrary(libs,'salary');
  const grades=(row.grades??[]).flatMap(g=>{try{return[{gradeId:g.gradeId,grade:gradeCodeForLibrary(g.code),name:g.name}];}catch{return[];}});
  const bonusData=bonusLib?.data as BonusLibrary|undefined,branchData=branchLib?.data as BonusLibrary|undefined,salaryData=salaryLib?.data as SalaryLibrary|undefined;
  const months=Object.fromEntries(MATRIX_GRADES.map(g=>[g,(bonusData?.rows.find(r=>r.grade===g)?.months as MonthsRow|undefined)??defaultBonusMonths(g)]));
  const factors=Object.fromEntries(BRANCH_SEGMENTS.map(s=>[s,(branchData?.segments.find(x=>x.name===s)?.factors as MonthsRow|undefined)??DEFAULT_BRANCH_FACTORS[s]]));
  const ranges=Object.fromEntries((salaryData?.rows??[]).flatMap(r=>r.minimumCents&&r.midpointCents&&r.maximumCents?[[r.grade,{minimumCents:r.minimumCents,midpointCents:r.midpointCents,maximumCents:r.maximumCents}]]:[]));
  const merit=row.m.merit,previous=row.m.meritPrevious;
  return{year,canView:{merit:row.m.meritView,salary:row.m.salaryView},canManage:{merit:!!row.m.meritManage,bonus:row.bonusManage,salary:row.salaryManage},
   merit:{matrix:merit?.data??DEFAULT_MERIT_MATRIX,revision:merit?.revision??null,action:merit?.action??null,at:merit?.at??null,byName:merit?.byName??null,isDefault:!merit,version:meritVersion(merit)},
   meritDraft:meritVersion(row.m.meritDraft),meritVersions:(row.m.meritVersions??[]).map(v=>meritVersion(v)!),meritPrevious:previous?{year:previous.year,revision:previous.revision,matrix:previous.data}:null,branchReviews:row.m.branchReviews??[],
   bonus:{library:bonusLib,rows:months,isDefault:!bonusLib},branch:{library:branchLib,factors,isDefault:!branchLib},salary:{library:salaryLib,rows:ranges},
   overrides:row.m.overrides??[],grades,scopes:{companies:row.companies??[],businessUnits:row.units??[]}};
 });
}
const matrixSaveSchema=z.object({year:setupYear,reason:setupReason,reset:z.boolean().default(false)}).strict();
/** e87723c4 — the group merit matrix of a reward year (migration 8130, app.reward_merit_matrix_save):
 *  - mode 'draft': Save as draft (the year's one working copy; nothing uses it until it is made active);
 *  - mode 'active': Save and make active. The previous active version is superseded; draft reviews not yet released
 *    move to the new version and every released review keeps the version it has (locked);
 *  - mode 'discard': delete the draft.
 *  `draftId` / `lock` name the draft the page showed (none: null), so a draft changed meanwhile refuses. Values are
 *  validated here (0 or more, up to 100 %, one decimal place); a row out of order is only a warning. `source` says how
 *  the values were filled in (typed, copied from the previous year, imported from Excel, the shipped default) for the
 *  Activity row. Every save writes one reward_config_change row with the cells before and after. */
export type RewardMeritSaveMode='draft'|'active'|'discard';
export async function saveRewardMeritMatrix(ctx:SessionContext,raw:{year:number;matrix:unknown;reason:string;reset?:boolean;mode?:RewardMeritSaveMode;draftId?:string|null;lock?:number|null;
 source?:'entered'|'copied'|'imported'|'default'}){
 const p=matrixSaveSchema.parse({year:raw.year,reason:raw.reason,reset:raw.reset??false});
 const mode=z.enum(['draft','active','discard']).parse(raw.mode??'active'),draftId=raw.draftId?setupUuid.parse(raw.draftId):null,lock=draftId?z.number().int().min(0).parse(raw.lock):null;
 const matrix=mode==='discard'?null:p.reset?DEFAULT_MERIT_MATRIX:validateMeritMatrix(raw.matrix);
 const source=p.reset?'default':raw.source??'entered';
 return setupTenant(ctx,async tx=>{
  await setupPersonTx(tx);await setupLock(tx,ctx,'library');
  let saved:{versionId:string;revision:number;state:string;previous:{id:string;revision:number;data:MeritMatrix}|null;draftBefore:MeritMatrix|null;moved:number;kept:number};
  try{const [r]=await tx.execute<{v:typeof saved}>(sql`select app.reward_merit_matrix_save(${p.year},${matrix?JSON.stringify(matrix):null}::jsonb,${mode},${draftId}::uuid,${lock}::integer,${p.reset?'reset':'saved'},${p.reason}) as v`);saved=r.v;}
  catch(error){
   const text=`${String((error as Error)?.message??'')} ${String((error as {cause?:Error})?.cause?.message??'')}`;
   if(text.includes('reward-matrix-forbidden'))throw new RewardMatrixError('forbidden','This Rewards configuration is not available to you.');
   if(text.includes('reward-matrix-changed'))throw new RewardMatrixError('changed','The merit matrix draft changed since you opened it. Open the page again and repeat your change.');
   if(text.includes('reward-matrix-invalid'))throw new RewardMatrixError('invalid','Enter a percentage of 0 or more (up to 100) with no more than one decimal place in every cell.');
   throw error;
  }
  // Before: for an activation, the version reviews used until now; for a draft, the draft it edits (else the active
  // version); the shipped default when the year had neither.
  const before=mode==='active'?saved.previous?.data??DEFAULT_MERIT_MATRIX:saved.draftBefore??saved.previous?.data??DEFAULT_MERIT_MATRIX;
  const label=`Merit matrix ${p.year} · version ${saved.revision}`;
  const lines:{key:string;label:string;before:string|null;after:string|null}[]=mode==='discard'?[{key:'discarded',label:'Draft',before:'Saved',after:'Discarded'}]
   :meritMatrixDifferences(before,matrix!).map(d=>({key:`${d.talent}:${d.position}`,label:`${d.talent} ${({below:'Below Min',in:'In Range',above:'Above Max'} as const)[d.position]}`,before:`${(d.before/100).toFixed(1)}%`,after:`${(d.after/100).toFixed(1)}%`}));
  if(mode==='active'&&saved.previous)lines.push({key:'superseded',label:`Version ${saved.previous.revision}`,before:'Active',after:'Superseded'});
  if(mode==='active'&&saved.moved)lines.push({key:'moved',label:'Draft reviews not yet released',before:null,after:`${saved.moved} now use version ${saved.revision}`});
  const action=mode==='discard'?'draft-discarded':mode==='draft'?(source==='entered'?'drafted':`drafted-${source}`):(source==='entered'?'activated':`activated-${source}`);
  await recordRewardConfigChangeTx(tx,ctx,{area:'bonus',action,itemId:saved.versionId,itemLabel:label,companyIds:[],versionRef:String(saved.revision),reason:p.reason,
   summary:rewardConfigSummary({area:'bonus',itemLabel:label,lines,affected:[],highImpact:saved.kept?['released-library']:[]}),restoredFrom:p.reset?'default':null});
  return{revision:saved.revision,versionId:saved.versionId,state:saved.state as 'draft'|'active'|'discarded',moved:saved.moved,kept:saved.kept};
 });
}
/** A company or business-unit salary structure (only the grades it sets), or its removal (data null). */
export async function saveRewardSalaryOverride(ctx:SessionContext,raw:{year:number;scopeKind:'company'|'business_unit';scopeId:string;data:unknown|null;reason:string}){
 const p=matrixSaveSchema.parse({year:raw.year,reason:raw.reason});
 const scopeKind=z.enum(['company','business_unit']).parse(raw.scopeKind),scopeId=setupUuid.parse(raw.scopeId);
 const data=raw.data===null?null:validateSalaryOverride(raw.data);
 return setupTenant(ctx,async tx=>{
  await configPageAuthority(tx,'salary.view',null,'manage');await setupPersonTx(tx);await setupLock(tx,ctx,'library');
  const [saved]=await tx.execute<{revision:number}>(sql`select app.reward_matrix_save(${p.year},'salary_override',${scopeKind},${scopeId}::uuid,${data?JSON.stringify(data):null}::jsonb,${data?'saved':'removed'},${p.reason}) as revision`);
  const label=`Salary structure ${p.year} · ${scopeKind==='company'?'company':'business unit'} override`;
  const lines=data?Object.entries(data.rows).map(([g,r])=>({key:g,label:`JG ${g}`,before:null,after:`${rewardConfigMoney(r.minimumCents)} / ${rewardConfigMoney(r.midpointCents)} / ${rewardConfigMoney(r.maximumCents)}`})):[{key:'removed',label:'Override',before:'Set',after:'Removed'}];
  await recordRewardConfigChangeTx(tx,ctx,{area:'salary',action:data?'saved':'removed',itemId:scopeId,itemLabel:label,companyIds:[],versionRef:String(saved.revision),reason:p.reason,
   summary:rewardConfigSummary({area:'salary',itemLabel:label,lines,affected:[],highImpact:[]})});
  return{revision:saved.revision};
 });
}
type LibraryTarget={library:LibraryRow|null;name:string;groupDefault:boolean};
async function saveLibraryValues(ctx:SessionContext,target:LibraryTarget,year:number,data:RewardLibrary,reason:string,summaryDigest:string|null){
 const input={libraryId:target.library?.libraryId??null,versionId:target.library?.workingId??null,expectedLock:target.library?.workingLock??0,name:target.library?.name??target.name,year,
  tags:target.library?.tags??[],groupDefault:target.library?.groupDefault??target.groupDefault,previousLibraryId:null,data,reason,mode:'active' as const,summaryDigest};
 const preview=await previewRewardLibrarySave(ctx,input);
 // A version already used by a released review is high impact: the editor confirms the summary on the page first.
 if(preview.summary.highImpact.length&&summaryDigest!==preview.digest)return{saved:false as const,confirm:preview};
 const id=await saveRewardLibrary(ctx,{...input,summaryDigest:preview.digest});
 return{saved:true as const,versionId:id};
}
const libraryRowsFor=(grades:RewardMatricesView['grades'],months:(grade:string)=>MonthsRow)=>{
 if(grades.length!==13)throw new RewardMatrixError('invalid','The Grade Ladder must have JG H to JG 23 before the bonus matrix can be saved.');
 return grades.map(g=>({gradeId:g.gradeId,grade:g.grade,months:months(g.grade)}));
};
/** Bonus months matrix (grade × performance): UA is 0, months rise UA to OU, two decimals; JG 23 keeps its row. */
export async function saveRewardBonusMonths(ctx:SessionContext,raw:{year:number;rows:Record<string,MonthsRow>|null;reason:string;reset?:boolean;summaryDigest?:string|null}){
 const p=matrixSaveSchema.parse({year:raw.year,reason:raw.reason,reset:raw.reset??false});
 const rows=p.reset?Object.fromEntries(MATRIX_GRADES.map(g=>[g,defaultBonusMonths(g)])):raw.rows??{};
 const issues=bonusMonthsIssues(rows);if(issues.length)throw new RewardMatrixError('invalid',`Check JG ${issues[0].split(':')[0]}: UA must be 0 and months must rise from UA to OU, with no more than two decimal places.`);
 const view=await rewardMatricesView(ctx,p.year);if(!view)throw new RewardMatrixError('forbidden','This Rewards configuration is not available to you.');
 const current=view.bonus.library?.data as BonusLibrary|undefined;
 const data:BonusLibrary={kind:'bonus',type:'standard',segments:[],rows:libraryRowsFor(view.grades,g=>g==='23'?(current?.rows.find(r=>r.grade==='23')?.months as MonthsRow|undefined)??defaultBonusMonths('22'):rows[g] as MonthsRow)};
 return saveLibraryValues(ctx,{library:view.bonus.library,name:`Bonus months ${p.year}`,groupDefault:true},p.year,data,p.reason,raw.summaryDigest??null);
}
/** Branch factors (segment × branch rating) of the year's branch-factor bonus library; its months rows stay. */
export async function saveRewardBranchFactors(ctx:SessionContext,raw:{year:number;factors:Record<string,MonthsRow>|null;reason:string;reset?:boolean;summaryDigest?:string|null}){
 const p=matrixSaveSchema.parse({year:raw.year,reason:raw.reason,reset:raw.reset??false});
 const factors=p.reset?DEFAULT_BRANCH_FACTORS:raw.factors??{};
 const issues=branchFactorIssues(factors);if(issues.length)throw new RewardMatrixError('invalid','Enter a factor from 0 to 10 with no more than two decimal places for every segment and branch rating.');
 const view=await rewardMatricesView(ctx,p.year);if(!view)throw new RewardMatrixError('forbidden','This Rewards configuration is not available to you.');
 const current=(view.branch.library?.data??view.bonus.library?.data) as BonusLibrary|undefined;
 const data:BonusLibrary={kind:'bonus',type:'branch',segments:BRANCH_SEGMENTS.map(name=>({name,factors:factors[name] as MonthsRow})),
  rows:libraryRowsFor(view.grades,g=>(current?.rows.find(r=>r.grade===g)?.months as MonthsRow|undefined)??view.bonus.rows[g]??defaultBonusMonths(g==='23'?'22':g))};
 return saveLibraryValues(ctx,{library:view.branch.library,name:`Branch-factor bonus ${p.year}`,groupDefault:false},p.year,data,p.reason,raw.summaryDigest??null);
}
/** The group salary structure (JG H to JG 22, every grade required): a new active version of the year's group-default
 *  salary library, or a new group-default library when the year has none. */
export async function saveRewardGroupSalaryStructure(ctx:SessionContext,raw:{year:number;rows:Record<string,SalaryRange>;reason:string;summaryDigest?:string|null}){
 const p=matrixSaveSchema.parse({year:raw.year,reason:raw.reason});
 const missing=MATRIX_GRADES.filter(g=>!raw.rows[g]);
 if(missing.length)throw new RewardMatrixError('invalid',`Enter minimum, midpoint and maximum for every grade from JG H to JG 22 (JG ${missing[0]} is missing).`);
 const issues=salaryStructureIssues(raw.rows);
 if(issues.length)throw new RewardMatrixError('invalid',`Check JG ${issues[0].split(':')[0]}: minimum must be below midpoint and midpoint below maximum, with midpoints rising by grade.`);
 const view=await rewardMatricesView(ctx,p.year);if(!view)throw new RewardMatrixError('forbidden','This Rewards configuration is not available to you.');
 if(view.grades.length!==13)throw new RewardMatrixError('invalid','The Grade Ladder must have JG H to JG 23 before the salary structure can be saved.');
 const data:SalaryLibrary={kind:'salary',rows:view.grades.map(g=>{const r=g.grade==='23'?null:raw.rows[g.grade];return{gradeId:g.gradeId,grade:g.grade,minimumCents:r?.minimumCents??null,midpointCents:r?.midpointCents??null,maximumCents:r?.maximumCents??null};})};
 return saveLibraryValues(ctx,{library:view.salary.library,name:`Group salary structure ${p.year}`,groupDefault:true},p.year,data,p.reason,raw.summaryDigest??null);
}
/** Salary structure upload (CSV): "BU or company (blank = group), Job Grade, Range Minimum (RM), Range Midpoint (RM),
 *  Range Maximum (RM)" as the v42 template. Rows are matched to a company by its legal name or to a business unit by
 *  its name; nothing is saved while any row is rejected. Returns the rejected rows (line and reason). */
export type SalaryStructureUploadProblem={line:number;reason:'columns'|'scope'|'grade'|'amount'|'duplicate'|'order'|'group'};
export function parseSalaryStructureCsv(rows:readonly {line:number;cells:readonly string[]}[],scopes:RewardMatricesView['scopes']){
 const norm=(v:string)=>v.trim().toLowerCase().replace(/\s+/g,' ');
 const problems:SalaryStructureUploadProblem[]=[];
 const head=rows[0]?.cells.map(norm)??[];
 const col=(names:string[])=>head.findIndex(h=>names.includes(h));
 const c={scope:col(['bu or company (blank = group)','company (blank = group)','bu or company','company','bu','business unit','scope']),grade:col(['job grade','grade','jg']),
  min:col(['range minimum (rm)','range minimum','minimum','min']),mid:col(['range midpoint (rm)','range midpoint','midpoint','mid']),max:col(['range maximum (rm)','range maximum','maximum','max'])};
 if(c.grade<0||c.min<0||c.mid<0||c.max<0)return{problems:[{line:rows[0]?.line??1,reason:'columns' as const}],group:{} as Record<string,SalaryRange>,overrides:[] as {scopeKind:'company'|'business_unit';scopeId:string;rows:Record<string,SalaryRange>}[]};
 const group:Record<string,SalaryRange>={},over=new Map<string,{scopeKind:'company'|'business_unit';scopeId:string;rows:Record<string,SalaryRange>}>();
 const money=(v:string)=>{const s=v.replace(/rm|,|\s/gi,'');if(!/^\d{1,10}(\.\d{1,2})?$/.test(s))return null;const [w,f='']=s.split('.');return Number(w)*100+Number(f.padEnd(2,'0'));};
 for(const row of rows.slice(1)){
  if(row.cells.every(v=>!v.trim()))continue;
  const scope=c.scope>=0?(row.cells[c.scope]??'').trim():'',grade=(row.cells[c.grade]??'').trim().toUpperCase().replace(/^JG\s*/,'');
  if(!(MATRIX_GRADES as readonly string[]).includes(grade)){problems.push({line:row.line,reason:'grade'});continue;}
  const r={minimumCents:money(row.cells[c.min]??''),midpointCents:money(row.cells[c.mid]??''),maximumCents:money(row.cells[c.max]??'')};
  if(!r.minimumCents||!r.midpointCents||!r.maximumCents){problems.push({line:row.line,reason:'amount'});continue;}
  if(!(r.minimumCents<r.midpointCents&&r.midpointCents<r.maximumCents)){problems.push({line:row.line,reason:'order'});continue;}
  const range=r as SalaryRange;
  if(!scope){if(group[grade]){problems.push({line:row.line,reason:'duplicate'});continue;}group[grade]=range;continue;}
  const company=scopes.companies.filter(x=>norm(x.name)===norm(scope)),unit=scopes.businessUnits.filter(x=>norm(x.name)===norm(scope));
  const target=company.length===1&&!unit.length?{scopeKind:'company' as const,scopeId:company[0].id}:unit.length===1&&!company.length?{scopeKind:'business_unit' as const,scopeId:unit[0].id}:null;
  if(!target){problems.push({line:row.line,reason:'scope'});continue;}
  const key=`${target.scopeKind}:${target.scopeId}`,entry=over.get(key)??{...target,rows:{}};
  if(entry.rows[grade]){problems.push({line:row.line,reason:'duplicate'});continue;}
  entry.rows[grade]=range;over.set(key,entry);
 }
 if(Object.keys(group).length&&MATRIX_GRADES.some(g=>!group[g]))problems.push({line:rows[0]?.line??1,reason:'group'});
 return{problems,group,overrides:[...over.values()]};
}
/** Upload the salary structure file: nothing is saved while a row is rejected; otherwise the group structure (when the
 *  file has group rows) and each company or business-unit structure are saved, each logged. */
export async function uploadRewardSalaryStructure(ctx:SessionContext,raw:{year:number;csv:string;reason:string;summaryDigest?:string|null}){
 const p=matrixSaveSchema.parse({year:raw.year,reason:raw.reason});
 if(Buffer.byteLength(raw.csv,'utf8')>1_000_000)throw new RewardMatrixError('invalid','Use a salary structure file up to 1 MB.');
 const view=await rewardMatricesView(ctx,p.year);if(!view)throw new RewardMatrixError('forbidden','This Rewards configuration is not available to you.');
 const {parseCsvWithLineNumbers}=await import('../../lib/csv');
 const parsed=parseSalaryStructureCsv(parseCsvWithLineNumbers(raw.csv,true),view.scopes);
 if(parsed.problems.length)return{saved:false as const,problems:parsed.problems};
 if(!Object.keys(parsed.group).length&&!parsed.overrides.length)return{saved:false as const,problems:[{line:1,reason:'columns' as const}]};
 if(Object.keys(parsed.group).length){const g=await saveRewardGroupSalaryStructure(ctx,{year:p.year,rows:parsed.group,reason:p.reason,summaryDigest:raw.summaryDigest??null});if(!g.saved)return{saved:false as const,confirm:g.confirm,problems:[]};}
 for(const o of parsed.overrides)await saveRewardSalaryOverride(ctx,{year:p.year,scopeKind:o.scopeKind,scopeId:o.scopeId,data:{rows:o.rows},reason:p.reason});
 return{saved:true as const,problems:[],groups:Object.keys(parsed.group).length?1:0,overrides:parsed.overrides.length};
}
