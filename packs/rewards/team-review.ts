/** Reward Desk v42 stage 2 reads (boards 6cf6ad1c, efe64e48 and f156ce40; docs/adr/2026-11-30-reward-desk-team-review.md).
 *
 *  - rewardTeamPeople: the company form's People facts (job title, department, location, cost centre, two earlier years'
 *    ratings, the named successor) for every entry the viewer may see, in ONE statement (app.reward_team_people).
 *  - rewardSuccessorCandidates: the successor picker (name, title, grade, company; never pay), one bounded statement.
 *  - The v42 Approvals page is held back until the engine figures are read set-based (owner, 1 December 2026: "Until C").
 *    /rewards/approvals keeps the existing board (service.ts rewardApprovalsBoard).
 *  - rewardActivity: the Activity page (app.reward_activity_page), keyset paged, with capped counts per kind.
 * Every read holds only the shared Access lock (docs/SCALE-AND-RELEASE-RULES.md rule 1). */
import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {lockAccessConfigurationReadTx} from '../../core/access-configuration-lock';
import {LIST_COUNT_CAP,cappedTotal,type ListTotal} from '../../lib/pagination';
import {rewardHome} from './home';
import {REWARD_ACTIVITY_KINDS,type RewardActivityFilter,type RewardActivityKind,type RewardActivityRow} from './team-review-model';
export * from './team-review-model';

const uuid=z.uuid();

export type RewardTeamPerson={title:string|null;department:string|null;location:string|null;costCentre:string|null;
 ratings:{year:number;talent:string|null;performance:string|null}[];successor:string|null};
/** People facts for the form, keyed by entry id. Entries the viewer may not see are simply absent. */
export async function rewardTeamPeople(ctx:SessionContext,unitId:string):Promise<Record<string,RewardTeamPerson>>{
 uuid.parse(unitId);
 return withRewardsTenant(ctx,async tx=>{
  await lockAccessConfigurationReadTx(tx,ctx.tenantId);
  const rows=await tx.execute<{entryId:string;title:string|null;department:string|null;location:string|null;costCentre:string|null;ratings:RewardTeamPerson['ratings'];successor:string|null}>(sql`
   select entry_id as "entryId",title,department,location,cost_centre as "costCentre",ratings,successor from app.reward_team_people(${unitId}::uuid)`);
  return Object.fromEntries(rows.map(({entryId,...rest})=>[entryId,{...rest,successor:rest.successor||null}]));
 });
}

export type RewardSuccessorCandidate={employmentId:string;name:string;title:string|null;grade:string|null;company:string|null};
/** Active staff in the review's business unit at its snapshot date, other than the nominee. At most 20 per search. */
export async function rewardSuccessorCandidates(ctx:SessionContext,unitId:string,entryId:string,search:string,wanted?:string|null):Promise<RewardSuccessorCandidate[]>{
 uuid.parse(unitId);uuid.parse(entryId);const q=z.string().trim().max(80).parse(search);if(wanted)uuid.parse(wanted);
 return withRewardsTenant(ctx,async tx=>{
  await lockAccessConfigurationReadTx(tx,ctx.tenantId);
  return [...await tx.execute<RewardSuccessorCandidate>(sql`select employment_id as "employmentId",name,title,grade,company
   from app.reward_successor_candidates(${unitId}::uuid,${entryId}::uuid,${q||null},${wanted??null}::uuid,20)`)];
 });
}

export type RewardTeamTab={id:string;company:string;businessUnit:string;headcount:number|null;waiting:boolean};
/** Company tabs on the form: the viewer's year-end reviews in the same cycle year, from the Home read (two set-based
 *  statements, no per-company query). A whole-group viewer sees the tabs of the open review's business unit. Blocking
 *  flags are worked out at read time per review and are not stored, so tabs carry the headcount only; the open review
 *  shows its own blockers. */
export async function rewardTeamTabs(ctx:SessionContext,companyIds:readonly string[],current:{id:string;businessUnitId:string;year:number}):Promise<RewardTeamTab[]>{
 const home=await rewardHome(ctx,companyIds);
 if(!home.cycle||home.cycle.year!==current.year)return [];
 const rows=home.rows.filter(row=>row.stage!=='preparing'&&(!home.wholeGroup||row.businessUnitId===current.businessUnitId));
 return rows.map(row=>({id:row.id,company:row.company,businessUnit:row.businessUnit,headcount:row.headcount,waiting:row.waiting}));
}

/** Who may open Activity: a Group Rewards, CTRO, EC, PBP or Payroll seat on any review, a whole-group grant, or the
 *  Rewards change log's readers (configuration editors and library viewers). Company CEO and BU CEO seats alone do not. */
export {REWARD_ACTIVITY_ACCESS_SQL} from './activity-access';
import {REWARD_ACTIVITY_ACCESS_SQL} from './activity-access';

const filterSchema=z.object({
 kind:z.enum(REWARD_ACTIVITY_KINDS).optional(),companyId:z.uuid().optional(),businessUnitId:z.uuid().optional(),
 subject:z.string().trim().max(120).optional(),actor:z.string().trim().max(120).optional(),
 from:z.iso.date().optional(),to:z.iso.date().optional(),
 before:z.object({at:z.string().min(10).max(40),id:z.uuid()}).optional(),
}).strict();
export const REWARD_ACTIVITY_PAGE=50;
export type RewardActivity={allowed:boolean;rows:RewardActivityRow[];hasOlder:boolean;next:{at:string;id:string}|null;
 counts:Record<RewardActivityKind|'all',ListTotal>;companies:{id:string;name:string}[];businessUnits:{id:string;name:string}[]};
type RawRow={id:string;kind:RewardActivityKind;at:string;actorName:string|null;fromStage:string|null;toStage:string|null;action:string|null;
 unitId:string|null;company:string|null;businessUnit:string|null;subjectName:string|null;reason:string|null;detail:Record<string,unknown>|unknown[]|null};
const pageArgs=(f:z.output<typeof filterSchema>,before:{at:string;id:string}|null,limit:number)=>sql`
 ${f.kind??null}::text,${f.companyId??null}::uuid,${f.businessUnitId??null}::uuid,${f.subject??null}::text,${f.actor??null}::text,
 ${f.from??null}::date,${f.to??null}::date,${before?.at??null}::timestamptz,${before?.id??null}::uuid,${limit}::integer`;
/** One page of Activity, newest first, and the capped counts per kind for the same filters (without the cursor). */
export async function rewardActivity(ctx:SessionContext,raw:RewardActivityFilter):Promise<RewardActivity>{
 if(!ctx.userId)throw new Error('Sign in to continue.');
 const f=filterSchema.parse(raw);
 const empty=Object.fromEntries(['all',...REWARD_ACTIVITY_KINDS].map(k=>[k,{count:0,capped:false}])) as RewardActivity['counts'];
 return withRewardsTenant(ctx,async tx=>{
  await lockAccessConfigurationReadTx(tx,ctx.tenantId);
  const [access]=await tx.execute<{allowed:boolean}>(sql`select ${REWARD_ACTIVITY_ACCESS_SQL} as allowed`);
  if(!access?.allowed)return {allowed:false,rows:[],hasOlder:false,next:null,counts:empty,companies:[],businessUnits:[]};
  const rows=[...await tx.execute<RawRow>(sql`select id,kind,to_char(at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,actor_name as "actorName",from_stage as "fromStage",to_stage as "toStage",action,
   unit_id as "unitId",company,business_unit as "businessUnit",subject_name as "subjectName",reason,detail
   from app.reward_activity_page(${pageArgs(f,f.before??null,REWARD_ACTIVITY_PAGE+1)})`)];
  const [counted]=await tx.execute<{counts:Record<string,number>|null;total:number}>(sql`select jsonb_object_agg(kind,n) as counts,coalesce(sum(n),0)::int as total
   from (select kind,count(*)::int as n from app.reward_activity_page(${pageArgs({...f,kind:undefined},null,LIST_COUNT_CAP+1)}) group by kind) k`);
  const scope=[...await tx.execute<{companyId:string;company:string;businessUnitId:string;businessUnit:string}>(sql`
   select distinct c.id::text as "companyId",c.legal_name as company,b.id::text as "businessUnitId",coalesce(nullif(btrim(b.label),''),b.code) as "businessUnit"
   from reward_unit u join company c on c.id=u.company_id and c.tenant_id=u.tenant_id join business_unit b on b.id=u.business_unit_id and b.tenant_id=u.tenant_id
   where u.tenant_id=app.current_tenant_id() and u.deleted_at is null and array(select app.reward_roles(u.id))::text[]&&array['gr','ctro','ec','pbp','payroll']
   order by 2,1 limit 1000`)];
  const total=counted?.total??0,capped=total>LIST_COUNT_CAP;
  const counts=Object.fromEntries(['all',...REWARD_ACTIVITY_KINDS].map(kind=>{
   const n=kind==='all'?total:counted?.counts?.[kind]??0;
   return [kind,capped?{count:Math.min(n,LIST_COUNT_CAP),capped:true}:cappedTotal(n,LIST_COUNT_CAP)];
  })) as RewardActivity['counts'];
  const page=rows.slice(0,REWARD_ACTIVITY_PAGE),last=page.at(-1);
  return {allowed:true,rows:page.map(toRow),hasOlder:rows.length>REWARD_ACTIVITY_PAGE,next:rows.length>REWARD_ACTIVITY_PAGE&&last?{at:last.at,id:last.id}:null,counts,
   companies:[...new Map(scope.map(s=>[s.companyId,{id:s.companyId,name:s.company}])).values()],
   businessUnits:[...new Map(scope.map(s=>[s.businessUnitId,{id:s.businessUnitId,name:s.businessUnit}])).values()].sort((a,b)=>a.name.localeCompare(b.name))};
 });
}
function toRow(r:RawRow):RewardActivityRow{
 const detail=r.detail;
 const changes=Array.isArray(detail)?detail.flatMap(c=>c&&typeof c==='object'&&'field' in c?[{field:String((c as {field:unknown}).field),before:(c as {before?:unknown}).before??null,after:(c as {after?:unknown}).after??null}]:[]):[];
 const config=!Array.isArray(detail)&&detail&&typeof detail==='object'?detail as {area?:string;actorKind?:string;changed?:number;lines?:{key?:string;label?:string;before?:string|null;after?:string|null}[]|null}:null;
 return {id:r.id,kind:r.kind,at:r.at,actorName:r.actorName,fromStage:r.fromStage,toStage:r.toStage,action:r.action,unitId:r.unitId,company:r.company||null,
  businessUnit:r.businessUnit,subjectName:r.subjectName,reason:r.reason,changes,
  config:config?{area:config.area??'',system:config.actorKind==='system',changed:config.changed??0,
   lines:(config.lines??[]).slice(0,10).map(l=>({label:String(l.label??l.key??''),before:l.before??null,after:l.after??null}))}:null};
}
