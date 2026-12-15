/** Reward Desk v42 stage 2 reads (boards 6cf6ad1c, efe64e48 and f156ce40; docs/adr/2026-11-30-reward-desk-team-review.md).
 *
 *  - rewardTeamPeople: the company form's People facts (job title, department, location, cost centre, two earlier years'
 *    ratings, the named successor) for every entry the viewer may see, in ONE statement (app.reward_team_people).
 *  - rewardSuccessorCandidates: the successor picker (name, title, grade, company; never pay), one bounded statement.
 *  - rewardApprovalsV42: the v42 Approvals page. Stage, due dates, headcount and whose step it is come from the Home read
 *    (packs/rewards/home.ts: two set-based statements); the route's Done dates from one set-based decision read. The
 *    money columns (salary increase and bonus against the pools, exceptions, blocking flags) are the deterministic
 *    engine's figures for every listed review, read set-based by option C (service.ts reviewListSummariesTx: a fixed
 *    number of statements however many reviews; owner, 1 December 2026: "Until C"). The constant count is measured in
 *    test/reward-desk-team-read-budget.test.ts and recorded in the ADR.
 *  - rewardActivity: the Activity page (app.reward_activity_page), keyset paged, with capped counts per kind.
 * Every read holds only the shared Access lock (docs/SCALE-AND-RELEASE-RULES.md rule 1). */
import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {lockAccessConfigurationReadTx} from '../../core/access-configuration-lock';
import {LIST_COUNT_CAP,cappedTotal,type ListTotal} from '../../lib/pagination';
import {reviewListSummariesTx} from './service';
import {rewardHome} from './home';
import type {RewardHome,RewardHomeRow} from './home-model';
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

export type RewardApprovalsFigures={people:number;increaseCents:number;poolCents:number;poolShareBp:number|null;salaryOver:boolean;
 bonusCents:number;bonusBudgetCents:number;bonusShareBp:number|null;bonusOver:boolean;exceptions:number;blocking:number;firstBlock:string|null};
export type RewardApprovalsRow=Pick<RewardHomeRow,'id'|'companyId'|'company'|'businessUnitId'|'businessUnit'|'stage'|'due'|'payrollDue'|'headcount'|'waiting'|'roles'|'dataDate'|'dataUpdate'>&{
 /** When each step of the route was done (the latest submit/approve from that step), keyed by stage. */
 done:Partial<Record<'draft'|'bg'|'gr'|'ctro'|'ec',string>>;
 figures:RewardApprovalsFigures|null;
};
export type RewardApprovals={today:string;cycle:{year:number;names:string[]}|null;snapshot:string|null;roles:string[];rows:RewardApprovalsRow[];
 /** 182c7136: the reward year's data state (the Home read's), for the Reward year and Data as at columns. */
 yearData?:RewardHome['yearData'];
 /** Board ab2ec873: the Promotions view of Approvals is open to this viewer (rewardHome's promotions fact). */
 promotions:boolean};
const ROUTE_STAGES=['draft','returned','bg','gr','ctro','ec','approved'] as const;
/** The v42 Approvals board for the companies in scope (current year-end cycle, every review on the route). */
export async function rewardApprovalsV42(ctx:SessionContext,companyIds:readonly string[],options:{businessUnit?:string|null}={}):Promise<RewardApprovals>{
 const home=await rewardHome(ctx,companyIds,options);
 const listed=home.rows.filter(row=>(ROUTE_STAGES as readonly string[]).includes(row.stage));
 if(!listed.length)return {today:home.today,cycle:home.cycle,snapshot:home.snapshot,roles:home.roles,rows:[],yearData:home.yearData,promotions:home.promotions};
 return withRewardsTenant(ctx,async tx=>{
  await lockAccessConfigurationReadTx(tx,ctx.tenantId);
  const ids=listed.map(row=>row.id);
  // One statement: the Approvals capability per review (the Role permissions grid, as the previous board) and the latest
  // forward decision from each stage (reward_decision row security applies).
  const [read]=await tx.execute<{allowed:string[]|null;decided:{unitId:string;stage:string;at:string}[]|null}>(sql`
   with wanted as (select unnest(string_to_array(${ids.join(',')},',')::uuid[]) as id)
   select (select array_agg(w.id::text) from wanted w where app.reward_capability(w.id,'approvals.view')) as allowed,
    (select jsonb_agg(jsonb_build_object('unitId',x.unit_id,'stage',x.from_stage,'at',x.at)) from (
     select d.unit_id,d.from_stage,max(d.created_at) as at from reward_decision d join wanted w on w.id=d.unit_id
     where d.tenant_id=app.current_tenant_id() and d.action in ('submit','approve') group by d.unit_id,d.from_stage) x) as decided`);
  const allowed=new Set(read?.allowed??[]),decided=read?.decided??[];
  const shown=listed.filter(item=>allowed.has(item.id));
  // Option C: the engine's figures for every shown review in a fixed number of statements (the review list's summary, set-based).
  // As the review list: no figures before release or on an upload still awaiting its check (no headcount there).
  const summaries=await reviewListSummariesTx(tx,ctx,shown.filter(row=>row.headcount!=null).map(row=>row.id));
  const rows:RewardApprovalsRow[]=shown.map(row=>{
   const done=Object.fromEntries(decided.filter(d=>d.unitId===row.id).map(d=>[d.stage,d.at])) as RewardApprovalsRow['done'];
   const summary=summaries.get(row.id);
   return {id:row.id,companyId:row.companyId,company:row.company,businessUnitId:row.businessUnitId,businessUnit:row.businessUnit,stage:row.stage,
    due:row.due,payrollDue:row.payrollDue,headcount:row.headcount,waiting:row.waiting,roles:row.roles,dataDate:row.dataDate??null,dataUpdate:row.dataUpdate??null,done,figures:summary?approvalsFigures(summary):null};
  });
  return {today:home.today,cycle:home.cycle,snapshot:home.snapshot,roles:home.roles,rows,yearData:home.yearData,promotions:home.promotions};
 });
}
/** Board ab2ec873: a review in Approvals › List that is not on the year-end route board (posted, rejected, cancelled, a draft
 *  not yet released, or any review of an earlier cycle), with the facts the Group Rewards row actions need. Stage and
 *  headcount only: no figures are computed for these rows. */
export type RewardApprovalsOtherRow={id:string;cycleId:string;cycle:string;year:number;companyId:string;company:string;businessUnitId:string;unit:string;
 status:string;returned:boolean;headcount:number|null;revision:number;canConfigure:boolean;deletionReason:string|null;canCancel:boolean;
 /** The company is one the viewer maintains (rewardSetupChoices' companies: company administrator, not archived). */
 maintain:boolean;cancellation:{on:string;reason:string;by:string|null}|null};
export type RewardApprovalsOther={cycles:{id:string;name:string;year:number}[];cycleId:string|null;
 /** False when an earlier cycle is shown (the route board then stays hidden). */
 current:boolean;rows:RewardApprovalsOtherRow[];next:string|null;
 /** The same facts for the route board's own rows in the viewer's maintained companies (row actions only). */
 actions:RewardApprovalsOtherRow[]};
export const REWARD_APPROVALS_OTHER_PAGE=50;
const otherSchema=z.object({cycleId:z.uuid().nullable(),others:z.boolean(),liveIds:z.array(z.uuid()).max(5000),plan:z.uuid().nullable(),
 stage:z.enum(['draft','returned','bg','gr','ctro','ec','approved','posted','rejected','withdrawn']).nullable(),
 businessUnit:z.uuid().nullable(),company:z.uuid().nullable(),after:z.uuid().nullable(),currentYear:z.number().int().nullable()}).strict();
/** Approvals › List beyond the route board (what All reviews used to list): the cycles in scope, one page of the reviews
 *  that are not on the board (keyset paging, 50 a page) and the row-action facts for the board's rows. One transaction,
 *  two statements whatever the number of companies: the visibility is All reviews' (review.view on a seated review, the
 *  company administrator for an unseated one), the row actions are gated as before by the maintained companies, and
 *  every action's service still decides. */
export async function rewardApprovalsOther(ctx:SessionContext,companyIds:readonly string[],raw:z.input<typeof otherSchema>):Promise<RewardApprovalsOther>{
 const p=otherSchema.parse(raw);
 const ids=[...new Set(companyIds)].filter(id=>z.uuid().safeParse(id).success);
 if(!ids.length)return {cycles:[],cycleId:null,current:true,rows:[],next:null,actions:[]};
 const scope=sql`string_to_array(${ids.join(',')},',')::uuid[]`;
 const visible=sql`u.tenant_id=app.current_tenant_id() and u.deleted_at is null and u.kind='annual' and u.company_id=any(${scope})
  and case when exists(select 1 from app.reward_roles(u.id)) then app.reward_capability(u.id,'review.view') else coalesce(app.reward_admin(u.company_id),false) end`;
 return withRewardsTenant(ctx,async tx=>{
  const cycles=(await tx.execute<{id:string;name:string;year:number}>(sql`select y.id::text as id,y.name,y.year from reward_cycle y
   where y.tenant_id=app.current_tenant_id() and exists(select 1 from reward_unit u where u.cycle_id=y.id and ${visible})
   order by y.year desc,y.name,y.id`)).map(c=>({...c,year:Number(c.year)}));
  const chosen=p.cycleId?cycles.find(c=>c.id===p.cycleId)??null:null;
  // The board's year, or (no review on the board, e.g. only unreleased drafts) the latest year with a review in scope.
  const currentYear=p.currentYear??cycles[0]?.year??null;
  const current=!chosen||chosen.year===currentYear;
  // Current year: the chosen cycle (or every cycle of the year) without the board's rows, only when asked for. Earlier
  // cycle: every review of it. A plan (Review Plans' "Open created reviews") lists every review that plan created.
  const listing=!current||p.others||!!p.plan;
  const cycleFilter=chosen?sql`u.cycle_id=${chosen.id}::uuid`:p.plan?sql`true`:currentYear!=null?sql`y.year=${currentYear}`:sql`false`;
  const live=sql`string_to_array(${p.liveIds.join(',')},',')::uuid[]`;
  const returned=sql`(u.status='draft' and coalesce((select d.action from reward_decision d where d.unit_id=u.id and d.tenant_id=u.tenant_id order by d.created_at desc,d.id desc limit 1)='return',false))`;
  // Board 5785648f: Business Units show by name, falling back to their code.
  const label=sql`coalesce(nullif(trim(b.name),''),b.code)`;
  const columns=sql`u.id::text as id,y.id::text as "cycleId",y.name as cycle,y.year,u.company_id::text as "companyId",c.legal_name as company,
   u.business_unit_id::text as "businessUnitId",${label} as unit,u.status,u.revision,${returned} as returned,
   -- As the review list: no headcount on a draft not yet released or, except for Group Rewards, on an upload awaiting its check.
   case when cardinality(r.roles)>0 and u.status<>'draft' and not (coalesce(x.pending,false) and not 'gr'=any(r.roles))
    then (select count(*)::int from reward_entry e where e.unit_id=u.id and e.tenant_id=u.tenant_id) end as headcount,
   (u.status='draft' and 'gr'=any(r.roles)) as "canConfigure",
   case when app.reward_admin(u.company_id) or coalesce(app.reward_full_config_admin(),false) then app.reward_deletion_reason(u.id) else 'locked' end as "deletionReason",
   -- 6ea6a6fc: cancelRewardReview's one decider (Group Rewards, CTRO, HR Admin), before Approved.
   (u.status not in ('approved','posted','withdrawn','rejected') and app.reward_review_cancel_allowed(u.id)) as "canCancel",
   (coalesce(app.reward_admin(u.company_id),false) and c.archived_at is null) as maintain,
   case when u.status='withdrawn' then (select jsonb_build_object('on',to_char(ev.occurred_at at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD'),
     'reason',coalesce(ev.payload->>'reason',''),'by',(select pr.full_name from app_user au join person pr on pr.id=au.person_id and pr.tenant_id=au.tenant_id
      where au.id=ev.actor_id and app.access_workforce_person(pr.id,'workforce.view')))
    from domain_event ev where ev.tenant_id=u.tenant_id and ev.aggregate_type='reward-unit' and ev.event_type='reward-unit.cancelled' and ev.aggregate_id=u.id
    order by ev.occurred_at desc limit 1) end as cancellation`;
  const from=sql`from reward_unit u join reward_cycle y on y.id=u.cycle_id and y.tenant_id=u.tenant_id
   join company c on c.id=u.company_id and c.tenant_id=u.tenant_id join business_unit b on b.id=u.business_unit_id and b.tenant_id=u.tenant_id
   cross join lateral (select array(select app.reward_roles(u.id))::text[] as roles) r
   left join lateral (select (z.current_version=0 or z.checked_version is distinct from z.current_version) as pending from reward_uploaded_review z
    where z.unit_id=u.id and z.tenant_id=u.tenant_id) x on true`;
  // 6ea6a6fc: a cancelled review leaves Approvals; it is listed in Approvals › Archived reviews (rewardReviewArchive).
  const filters=sql`${cycleFilter} and u.status<>'withdrawn'
   ${current?sql`and not (u.id=any(${live}))`:sql``}
   ${p.company?sql`and u.company_id=${p.company}::uuid`:sql``}
   ${p.businessUnit?sql`and u.business_unit_id=${p.businessUnit}::uuid`:sql``}
   ${p.plan?sql`and exists(select 1 from reward_unit_setup s where s.tenant_id=u.tenant_id and s.unit_id=u.id and s.plan_version_id=${p.plan}::uuid)`:sql``}
   ${p.stage==='returned'?sql`and ${returned}`:p.stage==='draft'?sql`and u.status='draft' and not ${returned}`:p.stage?sql`and u.status=${p.stage}`:sql``}
   ${p.after?sql`and (c.legal_name,${label},u.id)>(select c2.legal_name,coalesce(nullif(trim(b2.label),''),b2.code),u2.id from reward_unit u2
    join company c2 on c2.id=u2.company_id and c2.tenant_id=u2.tenant_id join business_unit b2 on b2.id=u2.business_unit_id and b2.tenant_id=u2.tenant_id
    where u2.id=${p.after}::uuid and u2.tenant_id=app.current_tenant_id())`:sql``}`;
  const wantActions=current&&p.liveIds.length>0;
  if(!listing&&!wantActions)return {cycles,cycleId:chosen?.id??null,current,rows:[],next:null,actions:[]};
  const read=await tx.execute<RewardApprovalsOtherRow&{part:'list'|'action'}>(sql`
   ${listing?sql`(select 'list' as part,${columns} ${from} where ${visible} and ${filters} order by c.legal_name,${label},u.id limit ${REWARD_APPROVALS_OTHER_PAGE+1})`:sql``}
   ${listing&&wantActions?sql`union all`:sql``}
   ${wantActions?sql`(select 'action' as part,${columns} ${from} where ${visible} and u.id=any(${live}) and (coalesce(app.reward_admin(u.company_id),false)
    or u.status not in ('approved','posted','withdrawn','rejected') and app.reward_review_cancel_allowed(u.id)))`:sql``}`);
  const rows=read.filter(r=>r.part==='list').map(({part:_part,...r})=>({...r,year:Number(r.year)}));
  const page=rows.slice(0,REWARD_APPROVALS_OTHER_PAGE);
  return {cycles,cycleId:chosen?.id??null,current,rows:page,next:rows.length>REWARD_APPROVALS_OTHER_PAGE?page.at(-1)!.id:null,
   actions:read.filter(r=>r.part==='action').map(({part:_part,...r})=>({...r,year:Number(r.year)}))};
 });
}

const ArchivedReview=z.object({id:z.uuid(),revision:z.number().int(),kind:z.string(),companyId:z.uuid(),company:z.string(),businessUnit:z.string(),cycle:z.string(),year:z.number().int(),
 cancelledAt:z.string().nullable(),cancelledBy:z.string().nullable(),reason:z.string().nullable(),fromStage:z.string().nullable(),canRestore:z.boolean()});
const OrphanReview=z.object({id:z.uuid(),revision:z.number().int(),companyId:z.uuid(),company:z.string(),businessUnit:z.string(),cycle:z.string(),year:z.number().int(),
 status:z.enum(['draft','bg','gr','ctro','ec']),canCancel:z.boolean()});
const ReviewArchive=z.object({allowed:z.boolean(),archived:z.array(ArchivedReview).max(200),orphans:z.array(OrphanReview).max(200)});
export type RewardReviewArchive=z.infer<typeof ReviewArchive>;
/** Board 6ea6a6fc: Approvals › Archived reviews. The cancelled reviews in the companies in scope, read-only, for Group
 *  Rewards, CTRO and the Executive Chairman (a whole-group grant or that seat on the review), with who cancelled, when, why
 *  and the step it was at; and the data check of live reviews whose review plan was removed. One statement
 *  (app.reward_review_archive: at most 200 of each, newest cancellation first); Restore and Cancel are offered where
 *  cancelRewardReview's decider holds, and their services still decide. */
export async function rewardReviewArchive(ctx:SessionContext,companyIds:readonly string[]):Promise<RewardReviewArchive>{
 const ids=[...new Set(companyIds)].filter(id=>z.uuid().safeParse(id).success);
 if(!ids.length)return {allowed:false,archived:[],orphans:[]};
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{archive:unknown}>(sql`select app.reward_review_archive(string_to_array(${ids.join(',')},',')::uuid[]) as archive`);
  return ReviewArchive.parse(row?.archive??{allowed:false,archived:[],orphans:[]});
 });
}

/** The engine's figures for one review, from the review list's summary (same visibility, flags and pools). */
function approvalsFigures({summary,flags}:{summary:{people:number;salary:{increaseCents:number;poolCents:number;poolShareBp:number|null;overLimit:boolean}|null;
 bonus:{totalCents:number;budgetCents:number;budgetShareBp:number|null;overLimit:boolean}|null;exceptions:number;blocking:number};flags:readonly {severity:string;code:string}[]}):RewardApprovalsFigures{
 const block=flags.find(flag=>flag.severity==='block');
 return {people:summary.people,increaseCents:summary.salary?.increaseCents??0,poolCents:summary.salary?.poolCents??0,poolShareBp:summary.salary?.poolShareBp??null,
  salaryOver:!!summary.salary?.overLimit,bonusCents:summary.bonus?.totalCents??0,bonusBudgetCents:summary.bonus?.budgetCents??0,bonusShareBp:summary.bonus?.budgetShareBp??null,
  bonusOver:!!summary.bonus?.overLimit,exceptions:summary.exceptions,blocking:summary.blocking,firstBlock:block?.code??null};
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
   select distinct c.id::text as "companyId",c.legal_name as company,b.id::text as "businessUnitId",b.code as "businessUnit"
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
 if(r.kind==='transfer'){const x=(detail&&!Array.isArray(detail)?detail:{}) as Record<string,unknown>;
  return {id:r.id,kind:r.kind,at:r.at,actorName:r.actorName,fromStage:null,toStage:null,action:r.action,unitId:r.unitId,company:r.company||null,businessUnit:r.businessUnit,
   subjectName:r.subjectName,reason:r.reason,changes:[],config:null,
   transfer:{budget:x.budget==='bonus'?'bonus':'salary',plan:x.plan==='h'?'h':'standard',pool:x.pool==='merit'||x.pool==='promotion'||x.pool==='special'?x.pool:null,
    amountCents:Number(x.amountCents)||0,fromCompany:typeof x.fromCompany==='string'?x.fromCompany:null,toCompany:typeof x.toCompany==='string'?x.toCompany:null,
    balances:x.balances&&typeof x.balances==='object'?x.balances as NonNullable<RewardActivityRow['transfer']>['balances']:null}};}
 return {id:r.id,kind:r.kind,at:r.at,actorName:r.actorName,fromStage:r.fromStage,toStage:r.toStage,action:r.action,unitId:r.unitId,company:r.company||null,
  businessUnit:r.businessUnit,subjectName:r.subjectName,reason:r.reason,changes,
  config:config?{area:config.area??'',system:config.actorKind==='system',changed:config.changed??0,
   lines:(config.lines??[]).slice(0,10).map(l=>({label:String(l.label??l.key??''),before:l.before??null,after:l.after??null}))}:null};
}
