/** Reward Desk v42 Off-Cycle page read (board 606b13aa, stage 3 of umbrella efe64e48;
 * docs/adr/2026-11-30-reward-desk-offcycle-analytics-budget.md).
 *
 * Bounded, set-based statements per request whatever the number of companies (scale rule 2, ADR 0181):
 *  1. the open off-cycle year in scope, whether the viewer configures Off-Cycle, and the companies the viewer may raise for;
 *  2. each company's balance (app.reward_offcycle_balances: the database computes every balance);
 *  3. every off-cycle request of that year in scope that the viewer holds a seat on, with its entries, the viewer's roles
 *     and the visibility facts of model.ts visibleEntry, its latest decision and its company's off-cycle SLA days.
 * The request amounts come from the off-cycle engine (calculateOffcycle) in memory; no page computes money. A request
 * about the viewer is never read. Drafts are listed to the seat that prepares them (and Group Rewards and the creator). */
import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {addHrDays} from '../../lib/today/audience';
import {baselineRewardLimits} from './limit-controls-model';
import {rewardLimitsForYearTx} from './limit-controls';
import {calculateOffcycle,offcycleBudgetYear,offcycleCostRestOfYear,offcycleEntryEffectiveFrom,offcycleMidyearOpen,offcyclePayPosition,offcycleRoute,type OffcycleDetails,type OffcyclePosition} from './offcycle';
import {emptyRecommendation,factsSchema,recommendationSchema,visibleEntry,type RewardEntry,type RewardFacts,type RewardPolicy,type RewardRole,type RewardSource,type RewardRoleChange} from './model';
import {offcycleDeskStatus,offcycleDueDays,offcycleEffectiveMonths,offcycleHolds,offcycleSla,offcycleWaitsOn,type OffcycleDeskStatus} from './offcycle-desk-model';
import {offcycleRecommendation,offcycleRequestInputSchema,RewardError} from './service';
import {rewardOffcycleBlockedWindow,rewardOffcycleEcGrade,type RewardOffcycleRules} from './organisation-offcycle';
import {rewardPageRowSql} from './page-rows';

const uuid=z.uuid();
export type OffcycleDeskPerson={entryId:string;employmentId:string;name:string;employeeCode:string;grade:string;newGrade:string|null;
 type:'increment'|'promotion';reasonCategory:string|null;increaseBp:number;basicCents:number;newBasicCents:number;deltaCents:number;effectiveFrom:string};
export type OffcycleDeskRequest={id:string;kind:'adhoc'|'midyear';status:OffcycleDeskStatus;exception:boolean;bgOrigin:boolean;
 companyId:string;company:string;businessUnitId:string;businessUnit:string;revision:number;people:OffcycleDeskPerson[];amountCents:number;
 holdsCents:number|null;overCents:number|null;route:RewardRole[];due:string|null;waiting:boolean;returnReason:string|null;roles:RewardRole[];
 /** 182c7136: the date the request's employee data is as at (reward_unit.snapshot_date: the day it was raised). */
 dataDate:string|null};
export type OffcycleDeskBalance={companyId:string;company:string;frozenCents:number;heldCents:number;consumedCents:number;availableCents:number};
export type OffcycleDesk={/** Board ab2ec873: false when the offcycle.view row in Access closes the page for this viewer. */
 allowed:boolean;today:string;cycle:{id:string;name:string;year:number;budgetYear:number;effectiveMonths:string[]}|null;window:{from:string|null;to:string|null}|null;
 balances:OffcycleDeskBalance[];requests:OffcycleDeskRequest[];raiseCompanies:string[];ownCompanies:string[];raiseRoles:RewardRole[];canConfigure:boolean;
 /** Board c0085e6b: the off-cycle blocked window today falls in (Eligibility & dates, else 1 October - 31 January), or null. */
 blackout:{from:string;to:string}|null;midyearOpen:boolean;roles:RewardRole[]};

type CycleRow={id:string;name:string;year:number;midyearFrom:string|null;midyearTo:string|null;annualFrom:string|null};
type MetaRow={allowed:boolean;cycle:CycleRow|null;configure:boolean;raiseCompanies:string[];ownCompanies:string[];raiseRoles:RewardRole[];rules:RewardOffcycleRules|null};
type RequestRow={id:string;kind:'adhoc'|'midyear';status:string;companyId:string;company:string;businessUnitId:string;businessUnit:string;
 policy:RewardPolicy;offcycle:OffcycleDetails|null;reserved:{standard:number;h:number}|null;revision:number;dataDate:string|null;mine:boolean;roles:RewardRole[];
 ecReports:string[];restricted:boolean;decide:boolean;raise:boolean;lastAction:string|null;lastReason:string|null;lastOn:string|null;
 sla:{bg:number|null;gr:number|null;ctro:number|null;ec:number|null;returned:number|null}|null;
 entries:{id:string;employmentId:string;source:RewardSource;facts:RewardFacts;recommendation:unknown}[]|null};

const idList=(ids:readonly string[])=>sql`string_to_array(${ids.join(',')},',')::uuid[]`;
/** The budget year of an off-cycle year: the year its annual awards take effect (v42 "budget year 2027"). */
const budgetYear=(cycle:CycleRow)=>offcycleBudgetYear(Number(cycle.year),cycle.annualFrom);

export async function rewardOffcycleDesk(ctx:SessionContext,companyIds:readonly string[]):Promise<OffcycleDesk>{
 const today=todayInKualaLumpur();
 const ids=[...new Set(companyIds)].filter(id=>uuid.safeParse(id).success);
 const person=ctx.personId&&uuid.safeParse(ctx.personId).success?ctx.personId:null;
 const empty:OffcycleDesk={allowed:true,today,cycle:null,window:null,balances:[],requests:[],raiseCompanies:[],ownCompanies:[],raiseRoles:[],canConfigure:false,blackout:rewardOffcycleBlockedWindow(null,today),midyearOpen:false,roles:[]};
 return withRewardsTenant(ctx,async tx=>{
  const scope=ids.length?idList(ids):sql`array[]::uuid[]`;
  const [meta]=await tx.execute<MetaRow>(sql`
   with cyc as (select c.id::text as id,c.name,c.year,y.midyear_from::text as "midyearFrom",y.midyear_to::text as "midyearTo",
     (select min(a.policy->>'effectiveFrom') from reward_unit a where a.cycle_id=c.id and a.tenant_id=c.tenant_id and a.kind='annual' and a.status='posted' and a.deleted_at is null) as "annualFrom"
    from reward_offcycle_year y join reward_cycle c on c.id=y.cycle_id and c.tenant_id=y.tenant_id
    where y.tenant_id=app.current_tenant_id() and exists(select 1 from reward_unit u where u.cycle_id=c.id and u.tenant_id=c.tenant_id
     and u.kind='annual' and u.status='posted' and u.deleted_at is null and u.company_id=any(${scope}))
    order by c.year desc,y.opened_at desc,c.id limit 1),
   raise as (select u.company_id,array(select app.reward_roles(u.id))::text[] as roles from reward_unit u join cyc on u.cycle_id=cyc.id::uuid
    where u.tenant_id=app.current_tenant_id() and u.kind='annual' and u.status='posted' and u.deleted_at is null and u.company_id=any(${scope})
     and app.reward_capability(u.id,'offcycle.raise'))
   select ${rewardPageRowSql('offcycle.view')} as allowed,(select to_jsonb(cyc) from cyc) as cycle,
    coalesce(app.reward_offcycle_config_allowed(),false) as configure,
    app.reward_offcycle_rules((select id::uuid from cyc),${today}::date) as rules,
    coalesce((select jsonb_agg(distinct company_id::text) from raise where roles&&array['bu','bg','gr']),'[]'::jsonb) as "raiseCompanies",
    coalesce((select jsonb_agg(distinct company_id::text) from raise where 'bu'=any(roles)),'[]'::jsonb) as "ownCompanies",
    coalesce((select jsonb_agg(distinct role) from raise cross join unnest(raise.roles) as role),'[]'::jsonb) as "raiseRoles"`);
  // Board ab2ec873: the Off-Cycle row in Access closes the whole page (nothing else is read).
  if(meta&&meta.allowed===false)return{...empty,allowed:false};
  const cycle=meta?.cycle??null,blackout=rewardOffcycleBlockedWindow(meta?.rules,today);
  if(!cycle||!ids.length)return{...empty,canConfigure:!!meta?.configure,blackout};
  const balances=(await tx.execute<OffcycleDeskBalance>(sql`select b.company_id::text as "companyId",c.legal_name as company,b.frozen_cents::float8 as "frozenCents",
    b.held_cents::float8 as "heldCents",b.consumed_cents::float8 as "consumedCents",b.available_cents::float8 as "availableCents"
   from app.reward_offcycle_balances(${cycle.id}::uuid) b join company c on c.id=b.company_id and c.tenant_id=app.current_tenant_id()
   where b.company_id=any(${scope}) order by c.legal_name,b.company_id`)).map(b=>({...b,frozenCents:Number(b.frozenCents),heldCents:Number(b.heldCents),consumedCents:Number(b.consumedCents),availableCents:Number(b.availableCents)}));
  const rows=await tx.execute<RequestRow>(sql`
   select u.id::text as id,u.kind,u.status,u.company_id::text as "companyId",c.legal_name as company,u.business_unit_id::text as "businessUnitId",
    b.code as "businessUnit",u.policy,u.offcycle,u.reserved_cents as reserved,u.revision,u.snapshot_date::text as "dataDate",
    u.created_by=app.current_user_id() as mine,r.roles,v.ec_reports as "ecReports",v.restricted,
    app.reward_capability(u.id,'offcycle.decide') as decide,app.reward_capability(u.id,'offcycle.raise') as raise,
    d.action as "lastAction",d.reason as "lastReason",(d.created_at at time zone 'Asia/Kuala_Lumpur')::date::text as "lastOn",
    (select jsonb_build_object('bg',k.offcycle_bg_days,'gr',k.offcycle_gr_days,'ctro',k.offcycle_ctro_days,'ec',k.offcycle_ec_days,'returned',k.offcycle_returned_days)
      from reward_calendar k where k.cycle_id=u.cycle_id and k.company_id=u.company_id and k.tenant_id=u.tenant_id) as sla,
    (select jsonb_agg(jsonb_build_object('id',e.id,'employmentId',e.employment_id,'source',e.source,'facts',e.facts,'recommendation',e.recommendation) order by e.source->>'name',e.id)
      from reward_entry e where e.unit_id=u.id and e.tenant_id=u.tenant_id) as entries
   from reward_unit u
   join company c on c.id=u.company_id and c.tenant_id=u.tenant_id
   join business_unit b on b.id=u.business_unit_id and b.tenant_id=u.tenant_id
   cross join lateral (select array(select app.reward_roles(u.id))::text[] as roles) r
   cross join lateral (select array(select app.reward_group_ec_direct_reports(u.id)::text) as ec_reports,
    app.reward_level_rank(app.reward_unit_level(u.id,'restricted.view'))>=1 as restricted) v
   left join lateral (select x.action,x.reason,x.created_at from reward_decision x where x.unit_id=u.id and x.tenant_id=u.tenant_id order by x.created_at desc,x.id desc limit 1) d on true
   where u.tenant_id=app.current_tenant_id() and u.deleted_at is null and u.kind<>'annual' and u.cycle_id=${cycle.id}::uuid and u.company_id=any(${scope})
    and u.status in ('draft','bg','gr','ctro','ec','approved','posted','rejected')
    and cardinality(r.roles)>0 and app.reward_capability(u.id,'review.view')
    -- The subject of a request never sees it.
    and not exists(select 1 from reward_entry e join employment m on m.id=e.employment_id and m.tenant_id=e.tenant_id
     where e.unit_id=u.id and e.tenant_id=u.tenant_id and m.person_id=${person}::uuid)
   order by c.legal_name,u.created_at,u.id`);
  const available=new Map(balances.map(b=>[b.companyId,b]));
  const viewerRoles=new Set<RewardRole>();
  const requests:OffcycleDeskRequest[]=[];
  for(const row of rows){
   const roles=row.roles as RewardRole[];
   // v42: Payroll has no Off-Cycle page; a viewer who is only Payroll on a request does not list it.
   if(roles.every(role=>role==='payroll'))continue;
   const returned=row.status==='draft'&&row.lastAction==='return';
   const status=offcycleDeskStatus(row.status,returned);if(!status)continue;
   // c0085e6b: a request not yet sent shows the route of its cycle's saved Executive Chairman threshold (pinned on submission).
   const stored:OffcycleDetails=row.offcycle??{exceptionReason:'',bgOrigin:false};
   const details:OffcycleDetails=row.status==='draft'&&stored.ecFromGrade===undefined?{...stored,ecFromGrade:rewardOffcycleEcGrade(meta?.rules)}:stored;
   const preparer:RewardRole=details.bgOrigin||details.exceptionReason?'bg':'bu';
   if((status==='draft'||status==='returned')&&!row.mine&&!roles.includes('gr')&&!roles.includes(preparer))continue;
   const ec=new Set(row.ecReports);
   const entries=(row.entries??[]).map(e=>({id:e.id,source:e.source,facts:factsSchema.parse(e.facts),recommendation:recommendationSchema.parse(e.recommendation),
    groupEcDirectReport:ec.has(e.employmentId),restrictedHidden:!row.restricted}));
   const visible=entries.filter(e=>visibleEntry(e,roles,person));
   if(!visible.length&&entries.length)continue;
   for(const role of roles)viewerRoles.add(role);
   const balance=available.get(row.companyId);
   const calc=calculateOffcycle(visible,row.policy,row.kind,details,{frozenCents:balance?.frozenCents??0,committedCents:(balance?.heldCents??0)+(balance?.consumedCents??0),availableCents:balance?.availableCents??0},baselineRewardLimits(row.policy));
   const people:OffcycleDeskPerson[]=calc.rows.map(r=>({entryId:r.id,employmentId:r.source.employmentId,name:r.source.name,employeeCode:r.source.employeeCode,grade:r.source.grade,
    newGrade:r.recommendation.promotionGrade,type:r.recommendation.promotionGrade?'promotion':'increment',reasonCategory:r.recommendation.reasonCategory??null,
    increaseBp:r.meritBp+r.promotionBp+r.specialBp,basicCents:r.source.basicCents,newBasicCents:r.newBasicCents,deltaCents:r.newBasicCents-r.source.basicCents,
    effectiveFrom:offcycleEntryEffectiveFrom(row.policy,r.recommendation)}));
   const amountCents=calc.offcycleBalance.requestCents;
   const days=offcycleDueDays(status,offcycleSla(row.sla));
   requests.push({id:row.id,kind:row.kind,status,exception:!!details.exceptionReason,bgOrigin:!!details.bgOrigin,companyId:row.companyId,company:row.company,
    businessUnitId:row.businessUnitId,businessUnit:row.businessUnit,revision:row.revision,dataDate:row.dataDate,people,amountCents,
    holdsCents:offcycleHolds(status)&&row.reserved?Number(row.reserved.standard)+Number(row.reserved.h):null,
    // Drafts hold nothing, so the company's available balance is all a draft could use (the engine's remainingCents).
    overCents:(status==='draft'||status==='returned')&&calc.offcycleBalance.remainingCents<0?-calc.offcycleBalance.remainingCents:null,
    route:offcycleRoute(row.kind,details,visible),due:days!==null&&row.lastOn?addHrDays(row.lastOn,days):null,
    waiting:offcycleWaitsOn({status,roles,decide:row.decide,raise:row.raise,details}),returnReason:returned?row.lastReason:null,roles});
  }
  const window={from:cycle.midyearFrom,to:cycle.midyearTo};
  return{allowed:true,today,cycle:{id:cycle.id,name:cycle.name,year:Number(cycle.year),budgetYear:budgetYear(cycle),effectiveMonths:offcycleEffectiveMonths(budgetYear(cycle),cycle.annualFrom??`${budgetYear(cycle)}-01-01`)},window,balances,requests,
   raiseCompanies:meta.raiseCompanies,ownCompanies:meta.ownCompanies,raiseRoles:meta.raiseRoles,canConfigure:meta.configure,blackout,
   midyearOpen:offcycleMidyearOpen(window,today),roles:[...viewerRoles]};
 });
}

/* ---------------------------------------------------------------------------------------------------------------------
 * The raise sheet: the people the viewer may raise for in one company, and the live figures of a request being prepared.
 * ------------------------------------------------------------------------------------------------------------------- */
export type OffcycleCandidate={employmentId:string;name:string;employeeCode:string;grade:string};
/** People in the company's closed year-end review the viewer may raise for: visible to the viewer (visibleEntry in SQL),
 * still employed and not serving notice. A viewer who is only BU CEO raises ad hoc requests for direct reports only. */
export async function rewardOffcycleCandidates(ctx:SessionContext,companyId:string,kind:'adhoc'|'midyear'):Promise<OffcycleCandidate[]>{
 if(!uuid.safeParse(companyId).success)return[];
 const person=ctx.personId&&uuid.safeParse(ctx.personId).success?ctx.personId:null;
 type Candidate={employmentId:string;source:Pick<RewardSource,'personId'|'name'|'employeeCode'|'grade'|'leftOn'|'notice'>;facts:RewardFacts};
 // One statement: the company's posted annual reviews of open off-cycle years, newest first, with the viewer's roles, the
 // raise capability, the visibility facts and their entries. The entry rule is model.ts visibleEntry, applied below.
 const rows=await withRewardsTenant(ctx,tx=>tx.execute<{cycleId:string;roles:RewardRole[];raise:boolean;ecReports:string[];restricted:boolean;entries:Candidate[]}>(sql`
  select u.cycle_id::text as "cycleId",r.roles,app.reward_capability(u.id,'offcycle.raise') as raise,
   array(select app.reward_group_ec_direct_reports(u.id)::text) as "ecReports",
   app.reward_level_rank(app.reward_unit_level(u.id,'restricted.view'))>=1 as restricted,
   coalesce((select jsonb_agg(jsonb_build_object('employmentId',e.employment_id,'facts',e.facts,'source',jsonb_build_object('personId',e.source->'personId','name',e.source->'name',
     'employeeCode',e.source->'employeeCode','grade',e.source->'grade','leftOn',e.source->'leftOn','notice',e.source->'notice')))
    from reward_entry e where e.unit_id=u.id and e.tenant_id=u.tenant_id),'[]'::jsonb) as entries
  from reward_unit u join reward_offcycle_year o on o.cycle_id=u.cycle_id and o.tenant_id=u.tenant_id
  join reward_cycle y on y.id=u.cycle_id and y.tenant_id=u.tenant_id
  cross join lateral (select array(select app.reward_roles(u.id))::text[] as roles) r
  where u.tenant_id=app.current_tenant_id() and u.company_id=${companyId}::uuid and u.kind='annual' and u.status='posted' and u.deleted_at is null
  order by y.year desc,o.opened_at desc,u.id`));
 const cycle=rows[0]?.cycleId;
 const seen=new Map<string,OffcycleCandidate>();
 for(const row of rows){
  if(row.cycleId!==cycle||!row.raise||!row.roles.some(r=>r==='bu'||r==='bg'||r==='gr'))continue;
  // A viewer who is only BU CEO raises ad hoc requests for direct reports only (createOffcycleReview's rule).
  const bgOnly=!row.roles.includes('bu')&&!row.roles.includes('gr');
  if(bgOnly&&kind!=='adhoc')continue;
  const ec=new Set(row.ecReports);
  for(const e of row.entries){
   const facts=factsSchema.parse(e.facts);
   const entry={id:e.employmentId,source:e.source,facts,recommendation:emptyRecommendation(),groupEcDirectReport:ec.has(e.employmentId),restrictedHidden:!row.restricted} as unknown as Parameters<typeof visibleEntry>[0];
   if(e.source.leftOn||e.source.notice||!visibleEntry(entry,row.roles,person)||bgOnly&&facts.confidentiality!=='bg')continue;
   if(!seen.has(e.employmentId))seen.set(e.employmentId,{employmentId:e.employmentId,name:e.source.name,employeeCode:e.source.employeeCode,grade:e.source.grade});
  }
 }
 return [...seen.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.employmentId.localeCompare(b.employmentId)).slice(0,2000);
}

export const offcyclePreviewSchema=z.object({companyId:z.uuid(),employmentId:z.uuid(),kind:z.enum(['adhoc','midyear']),exceptionReason:z.string().trim().max(4000),
 unitId:z.uuid().nullable(),request:offcycleRequestInputSchema}).strict();
export type OffcyclePreview={name:string;employeeCode:string;company:string;grade:string;newGrade:string;basicCents:number;newBasicCents:number;deltaCents:number;
 increaseBp:number;crBeforeBp:number|null;crAfterBp:number|null;positionBefore:OffcyclePosition;positionAfter:OffcyclePosition;
 cost:{months:number;cents:number};balance:{frozenCents:number;committedCents:number;availableCents:number;afterCents:number};
 flags:{severity:string;code:string;message:string}[];route:RewardRole[];allowedGrades:string[];effectiveMonths:string[];limitsChecked:boolean};
/** Live figures of a request being prepared, computed by the off-cycle engine against the company's database balance.
 * Read-only: nothing is saved. The saved request is checked again in full when it is submitted. */
export async function previewOffcycleRequest(ctx:SessionContext,raw:unknown):Promise<OffcyclePreview>{
 const p=offcyclePreviewSchema.parse(raw);
 const person=ctx.personId&&uuid.safeParse(ctx.personId).success?ctx.personId:null;
 return withRewardsTenant(ctx,async tx=>{
  const [row]=await tx.execute<{unitId:string;policy:RewardPolicy;year:number;company:string;source:RewardSource;facts:RewardFacts;roles:RewardRole[];raise:boolean;
   ecReport:boolean;restricted:boolean;current:Partial<RewardSource>|null;balance:{frozen:number;committed:number;available:number}|null;duplicate:boolean;rules:RewardOffcycleRules|null}>(sql`
   select u.id::text as "unitId",u.policy,(u.policy->>'year')::int as year,c.legal_name as company,e.source,e.facts,r.roles,app.reward_capability(u.id,'offcycle.raise') as raise,
    e.employment_id=any(array(select app.reward_group_ec_direct_reports(u.id))) as "ecReport",
    app.reward_level_rank(app.reward_unit_level(u.id,'restricted.view'))>=1 as restricted,
    app.reward_current_source(u.id,e.employment_id) as current,
    (select jsonb_build_object('frozen',b.frozen_cents,'committed',b.held_cents+b.consumed_cents,'available',b.available_cents)
      from app.reward_offcycle_balances(u.cycle_id) b where b.company_id=u.company_id) as balance,
    exists(select 1 from reward_entry oe join reward_unit ou on ou.id=oe.unit_id and ou.tenant_id=oe.tenant_id
      join reward_unit op on op.id=ou.parent_unit_id and op.tenant_id=ou.tenant_id
     where oe.employment_id=e.employment_id and oe.tenant_id=e.tenant_id and ou.deleted_at is null and ou.kind<>'annual'
      and ou.status in ('bg','gr','ctro','ec','approved') and op.cycle_id=u.cycle_id and op.company_id=u.company_id
      and ou.id is distinct from ${p.unitId}::uuid) as duplicate,
    app.reward_offcycle_rules(u.cycle_id,${todayInKualaLumpur()}::date) as rules
   from reward_unit u join reward_offcycle_year o on o.cycle_id=u.cycle_id and o.tenant_id=u.tenant_id
   join reward_cycle y on y.id=u.cycle_id and y.tenant_id=u.tenant_id
   join company c on c.id=u.company_id and c.tenant_id=u.tenant_id
   join reward_entry e on e.unit_id=u.id and e.tenant_id=u.tenant_id and e.employment_id=${p.employmentId}::uuid
   cross join lateral (select array(select app.reward_roles(u.id))::text[] as roles) r
   where u.tenant_id=app.current_tenant_id() and u.company_id=${p.companyId}::uuid and u.kind='annual' and u.status='posted' and u.deleted_at is null
   order by y.year desc,o.opened_at desc,u.id limit 1`);
  if(!row||!row.raise||!row.roles.some(r=>r==='bu'||r==='bg'||r==='gr'))throw new RewardError('Choose a person from the company’s closed year-end review.');
  const facts=factsSchema.parse(row.facts);
  const entry:RewardEntry&{groupEcDirectReport:boolean;restrictedHidden:boolean}={id:'preview',source:{...row.source,...(row.current??{})},facts,
   recommendation:recommendationSchema.parse({...emptyRecommendation(),...offcycleRecommendation(p.request)}),groupEcDirectReport:row.ecReport,restrictedHidden:!row.restricted};
  if(row.source.personId===person||!visibleEntry(entry,row.roles,person))throw new RewardError('The request contains an unavailable employee.');
  // createOffcycleReview's rule: a viewer who is only BU CEO raises ad hoc requests for direct reports only.
  if(!row.roles.includes('bu')&&!row.roles.includes('gr')&&(p.kind!=='adhoc'||facts.confidentiality!=='bg'))throw new RewardError('BG may originate an ad-hoc request for a BG direct report.');
  // Group Rewards reads the year's Limit Controls; other seats see the baseline here, and the saved request is checked
  // against the year's version (app.reward_offcycle_limit_version) on its own sheet and at submission.
  const yearLimits=await rewardLimitsForYearTx(tx,Number(row.year));
  const balance={frozenCents:Number(row.balance?.frozen??0),committedCents:Number(row.balance?.committed??0),availableCents:Number(row.balance?.available??0)};
  const details:OffcycleDetails={exceptionReason:p.kind==='adhoc'?p.exceptionReason:'',bgOrigin:!row.roles.includes('bu')&&!row.roles.includes('gr')&&row.roles.includes('bg'),ecFromGrade:rewardOffcycleEcGrade(row.rules)};
  const calc=calculateOffcycle([entry],row.policy,p.kind,details,balance,yearLimits??baselineRewardLimits(row.policy));
  if(row.duplicate)calc.flags.push({severity:'block',code:'OC-12',message:'An employee already has an open off-cycle request against this annual review.'});
  const r=calc.rows[0],position=offcyclePayPosition(row.policy,r),delta=r.newBasicCents-r.source.basicCents;
  return{name:r.source.name,employeeCode:r.source.employeeCode,company:row.company,grade:r.source.grade,newGrade:r.recommendation.promotionGrade||r.source.grade,
   basicCents:r.source.basicCents,newBasicCents:r.newBasicCents,deltaCents:delta,increaseBp:r.meritBp+r.promotionBp+r.specialBp,
   crBeforeBp:position.before.crBp,crAfterBp:position.after.crBp,positionBefore:position.before.position,positionAfter:position.after.position,
   cost:offcycleCostRestOfYear(delta,p.request.effectiveFrom),
   balance:{...balance,afterCents:calc.offcycleBalance.remainingCents},
   flags:calc.flags.map(f=>({severity:f.severity,code:f.code,message:f.message})),route:offcycleRoute(p.kind,details,[entry]),
   allowedGrades:r.allowedPromotionGrades,effectiveMonths:offcycleEffectiveMonths(Number(row.policy.effectiveFrom.slice(0,4)),row.policy.effectiveFrom),limitsChecked:!!yearLimits};
 });
}
export type {RewardRoleChange};
