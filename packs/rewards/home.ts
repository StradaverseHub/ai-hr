/** Reward Desk Home read (board 2a0572ae, v42 stage 1; docs/adr/2026-11-30-reward-desk-home.md).
 *
 * Two set-based statements in one transaction, whatever the number of companies (scale rule 2, ADR 0181):
 *  1. every visible annual review in scope: company, business unit, stage, due dates, exemption, visible headcount
 *     and the viewer's roles on it;
 *  2. the review notices still being prepared for the viewer, whether the viewer holds a whole-group grant, and the
 *     off-cycle requests waiting at the viewer's step.
 * Visibility is the review list's: a seat (app.reward_roles) plus app.reward_capability(unit,'review.view'). The
 * headcount repeats the review's own entry rule (model.ts visibleEntry) in SQL. No review projection or calculation
 * runs here, so the engine's blocking flags (computed at read time, never stored) are not counted on Home. */
import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {rewardStageDue} from './calendar';
import type {RewardRole} from './model';
import {compareRewardHomeRows,rewardHomeDataUpdate,rewardHomePayrollOnly,rewardHomeRoles,rewardHomeStage,rewardHomeStepSeat,rewardHomeYear,type RewardHome,type RewardHomeRow} from './home-model';
import {rewardYearState,type RewardYearStates} from './data-sync-model';
import {rewardTimelineRemindersFrom} from './timeline-model';

const uuid=z.uuid();
type UnitRow={id:string;companyId:string;company:string;businessUnitId:string;businessUnit:string;status:string;cycle:string;year:number;
 snapshot:string;roles:string[];returned:boolean;released:boolean;uploadPending:boolean;exempt:boolean;decide:boolean;people:number|null;sharesBudget:boolean;
 buDue:string|null;returnedDue:string|null;bgDue:string|null;grDue:string|null;ctroDue:string|null;ecDue:string|null;payrollDue:string|null};
type Notice={unitId:string;companyId:string;company:string;businessUnitId:string;unit:string;cycle:string;year:number;expectedRelease:string|null};
type Extra={reminders:unknown;notices:Notice[]|null;wholeGroup:boolean;offcycle:{id:string;companyId:string}[]|null;promotions:boolean;yearStates:RewardYearStates|null;
 dataUpdates:Record<string,{changed:number;pendingAccept:boolean;at:string;mode:string}>|null};

export async function rewardHome(ctx:SessionContext,companyIds:readonly string[],options:{businessUnit?:string|null;year?:number|null}={}):Promise<RewardHome>{
 const today=todayInKualaLumpur();
 const ids=[...new Set(companyIds)].filter(id=>uuid.safeParse(id).success);
 const empty:RewardHome={today,cycle:null,snapshot:null,roles:[],wholeGroup:false,businessUnits:[],businessUnit:null,rows:[],scope:[],waiting:0,approved:0,offcycleWaiting:[],promotions:false};
 if(!ids.length)return empty;
 const scope=sql`string_to_array(${ids.join(',')},',')::uuid[]`;
 const person=ctx.personId&&uuid.safeParse(ctx.personId).success?ctx.personId:null;
 return withRewardsTenant(ctx,async tx=>{
  const units=await tx.execute<UnitRow>(sql`
   select u.id::text as id,u.company_id::text as "companyId",c.legal_name as company,u.business_unit_id::text as "businessUnitId",
    b.code as "businessUnit",u.status,y.name as cycle,y.year,u.snapshot_date::text as snapshot,r.roles,
    (u.status='draft' and (select d.action from reward_decision d where d.unit_id=u.id and d.tenant_id=u.tenant_id order by d.created_at desc,d.id desc limit 1)='return') as returned,
    -- Group Rewards, CTRO and EC hold their seats before release; every other seat exists only on a released review.
    case when u.preparation_required and r.roles&&array['gr','ctro','ec'] then coalesce((app.reward_preparation_view(u.id)->>'released')::boolean,false) else true end as released,
    coalesce((select x.current_version=0 or x.checked_version is distinct from x.current_version from reward_uploaded_review x where x.unit_id=u.id and x.tenant_id=u.tenant_id),false) as "uploadPending",
    -- The confirmed budget-cap exemption (reward_governance is readable by Group Rewards only) or a legacy unit exemption.
    (coalesce(g.state->'exemption'->>'confirmedBy','')<>'' or coalesce(u.policy->>'exemptReason','')<>'') as exempt,
    app.reward_capability(u.id,'review.decide') as decide,
    -- 189d139a: whether the BU CEO's review is included in an active budget-sharing exemption (Home's Business Unit line
    -- is read only then, so a BU CEO without one costs no extra transaction).
    ('bg'=any(r.roles) and app.reward_unit_shares_budget(u.id)) as "sharesBudget",
    -- model.ts visibleEntry: never the viewer's own record; unreviewed rows for Group Rewards only; restricted (EC)
    -- records and Group EC direct reports for Group Rewards, CTRO and EC with the restricted row; BG-confidential
    -- records not for a viewer who is only Company CEO or PBP.
    (select count(*)::int from reward_entry e where e.unit_id=u.id and e.tenant_id=u.tenant_id
      and (e.source->>'personId') is distinct from ${person}::text
      and (e.facts->>'reviewed'='true' or 'gr'=any(r.roles))
      and case when e.facts->>'confidentiality'='ec' or e.employment_id=any(v.ec_reports) then v.restricted and r.roles&&array['gr','ctro','ec']
       when e.facts->>'confidentiality'='bg' then not (r.roles<@array['bu','pbp'])
       else true end) as people,
    k.bu_due::text as "buDue",k.returned_due::text as "returnedDue",k.bg_due::text as "bgDue",k.gr_due::text as "grDue",
    k.ctro_due::text as "ctroDue",k.ec_due::text as "ecDue",k.payroll_due::text as "payrollDue"
   from reward_unit u
   join company c on c.id=u.company_id and c.tenant_id=u.tenant_id
   join business_unit b on b.id=u.business_unit_id and b.tenant_id=u.tenant_id
   join reward_cycle y on y.id=u.cycle_id and y.tenant_id=u.tenant_id
   cross join lateral (select array(select app.reward_roles(u.id))::text[] as roles) r
   cross join lateral (select array(select app.reward_group_ec_direct_reports(u.id)) as ec_reports,
    app.reward_level_rank(app.reward_unit_level(u.id,'restricted.view'))>=1 as restricted) v
   left join reward_calendar k on k.cycle_id=u.cycle_id and k.company_id=u.company_id and k.tenant_id=u.tenant_id
   left join reward_governance g on g.unit_id=u.id and g.tenant_id=u.tenant_id
   where u.tenant_id=app.current_tenant_id() and u.deleted_at is null and u.kind='annual' and u.company_id=any(${scope})
    and u.status in ('draft','bg','gr','ctro','ec','approved','posted')
    and cardinality(r.roles)>0 and app.reward_capability(u.id,'review.view')`);
  const unitIds=units.map(u=>u.id).filter(id=>uuid.safeParse(id).success);
  const [extra]=await tx.execute<Extra>(sql`select
   -- 0015f666: the viewer's cycle timeline reminders (one set-based read joined to the viewer's reward roles).
   app.reward_timeline_reminders(${today}::date) as reminders,
   -- 182c7136: each reward year's data state (provisional / final / legacy), and the "Updated to 31 Dec data" flag of
   -- the reviews read above (app.reward_data_update_flags), in this same statement.
   app.reward_year_data_states() as "yearStates",
   app.reward_data_update_flags(string_to_array(${unitIds.join(',')},',')::uuid[]) as "dataUpdates",
   (select jsonb_agg(to_jsonb(n)) from app.reward_preparation_notices_v2() n where n."companyId"=any(${scope})) as notices,
   exists(select 1 from app.reward_current_group_roles()) as "wholeGroup",
   -- Board ab2ec873: Approvals › Promotions (rewardPromotionNominations' company predicate); one call for anyone else.
   (app.reward_actor_holds_role('gr') and exists(select 1 from reward_unit u where u.tenant_id=app.current_tenant_id() and u.deleted_at is null
    and u.kind='annual' and u.company_id=any(${scope}) and app.reward_capability(u.id,'review.view') and 'gr' in (select app.reward_roles(u.id))
    and app.reward_level_rank(app.reward_unit_level(u.id,'promotions.view'))>=1)) as promotions,
   (select jsonb_agg(jsonb_build_object('id',u.id,'companyId',u.company_id) order by u.id) from reward_unit u
    where u.tenant_id=app.current_tenant_id() and u.deleted_at is null and u.kind<>'annual' and u.company_id=any(${scope})
     and (u.status in ('bg','gr','ctro','ec') and u.status in (select app.reward_roles(u.id))
      or u.status='draft' and (select d.action from reward_decision d where d.unit_id=u.id and d.tenant_id=u.tenant_id order by d.created_at desc,d.id desc limit 1)='return'
       and (case when u.offcycle->>'bgOrigin'='true' or coalesce(u.offcycle->>'exceptionReason','')<>'' then 'bg' else 'bu' end) in (select app.reward_roles(u.id)))
     and app.reward_capability(u.id,'review.decide')
     -- The subject of a request never sees it.
     and not exists(select 1 from reward_entry e join employment m on m.id=e.employment_id and m.tenant_id=e.tenant_id
      where e.unit_id=u.id and e.tenant_id=u.tenant_id and m.person_id=${person}::uuid)) as offcycle`);
  const rows:(RewardHomeRow&{year:number;cycle:string;snapshot:string|null;dataDate:string|null})[]=[];
  for(const u of units){
   const stage=rewardHomeStage(u.status,u.returned,u.released);if(!stage)continue;
   const roles=rewardHomeRoles(u.roles);
   // Agreed exception to v42: a viewer who is only Payroll on a review sees it once it is approved for payroll.
   if(rewardHomePayrollOnly(roles)&&stage!=='approved'&&stage!=='posted')continue;
   const calendar={due:{bu:u.buDue,returned:u.returnedDue,bg:u.bgDue,gr:u.grDue,ctro:u.ctroDue,ec:u.ecDue,payroll:u.payrollDue},caseDue:null,
    offcycleDays:{bg:null,gr:null,ctro:null,ec:null,returned:null}};
   const due=stage==='preparing'||stage==='posted'?null:rewardStageDue(calendar,{kind:'annual',status:u.status as 'draft',returned:u.returned,enteredOn:null});
   const seat=rewardHomeStepSeat(stage);
   // As the review list: no headcount before release, or on an uploaded review still awaiting its check (except Group Rewards).
   const headcount=stage==='preparing'||u.uploadPending&&!roles.includes('gr')?null:u.people;
   rows.push({id:u.id,companyId:u.companyId,company:u.company,businessUnitId:u.businessUnitId,businessUnit:u.businessUnit,stage,exempt:u.exempt,
    due,payrollDue:u.payrollDue,expectedRelease:null,headcount,waiting:!!seat&&roles.includes(seat)&&u.decide,roles,
    year:Number(u.year),cycle:u.cycle,snapshot:stage==='preparing'?null:u.snapshot,dataDate:u.snapshot,
    dataUpdate:stage==='preparing'?null:rewardHomeDataUpdate(extra?.dataUpdates?.[u.id]),sharesBudget:!!u.sharesBudget});
  }
  const seen=new Set(rows.map(row=>row.id));
  for(const n of extra?.notices??[]){
   if(seen.has(n.unitId))continue;
   rows.push({id:n.unitId,companyId:n.companyId,company:n.company,businessUnitId:n.businessUnitId,businessUnit:n.unit,stage:'preparing',exempt:false,
    due:null,payrollDue:null,expectedRelease:n.expectedRelease,headcount:null,waiting:false,roles:[],year:Number(n.year),cycle:n.cycle,snapshot:null,dataDate:null});
  }
  const offcycleWaiting=(extra?.offcycle??[]).map(o=>({id:String(o.id),companyId:String(o.companyId)}));
  const promotions=!!extra?.promotions,reminders=rewardTimelineRemindersFrom(extra?.reminders);
  if(!rows.length)return {...empty,wholeGroup:!!extra?.wholeGroup,offcycleWaiting,promotions,reminders};
  // 182c7136: the reward year in view — the one picked (URL), else the current year, else the latest; the others are
  // offered in the Reward year filter.
  const years=[...new Set(rows.map(row=>row.year))].sort((a,b)=>b-a);
  const year=rewardHomeYear(years,today,options.year),current=rows.filter(row=>row.year===year);
  const yearData={state:rewardYearState(extra?.yearStates,year),finalAt:extra?.yearStates?.[String(year)]?.finalAt??null};
  const businessUnits=[...current.reduce((map,row)=>{const bu=map.get(row.businessUnitId)??{id:row.businessUnitId,label:row.businessUnit,companies:new Set<string>()};
   bu.companies.add(row.companyId);return map.set(row.businessUnitId,bu);},new Map<string,{id:string;label:string;companies:Set<string>}>()).values()]
   .map(bu=>({id:bu.id,label:bu.label,companies:bu.companies.size})).sort((a,b)=>a.label.localeCompare(b.label)||a.id.localeCompare(b.id));
  const businessUnit=options.businessUnit&&businessUnits.some(bu=>bu.id===options.businessUnit)?options.businessUnit:null;
  const shown=current.filter(row=>!businessUnit||row.businessUnitId===businessUnit).sort(compareRewardHomeRows);
  const snapshots=current.map(row=>row.snapshot).filter((s):s is string=>!!s).sort();
  const roles=rewardHomeRoles(new Set(current.flatMap(row=>row.roles))) as RewardRole[];
  return {today,cycle:{year,names:[...new Set(current.map(row=>row.cycle))].sort()},snapshot:snapshots.at(-1)??null,years,yearData,roles,wholeGroup:!!extra?.wholeGroup,
   businessUnits,businessUnit,rows:shown.map(row=>({id:row.id,companyId:row.companyId,company:row.company,businessUnitId:row.businessUnitId,businessUnit:row.businessUnit,stage:row.stage,exempt:row.exempt,
    due:row.due,payrollDue:row.payrollDue,expectedRelease:row.expectedRelease,headcount:row.headcount,waiting:row.waiting,roles:row.roles,dataDate:row.dataDate,dataUpdate:row.dataUpdate??null,sharesBudget:!!row.sharesBudget})),
   // Ordered as the table (business unit, then company), never in the database's row order.
   scope:[...current].sort(compareRewardHomeRows).map(row=>({company:row.company,businessUnit:row.businessUnit,roles:row.roles})),
   waiting:shown.filter(row=>row.waiting).length,approved:shown.filter(row=>row.stage==='approved'||row.stage==='posted').length,offcycleWaiting,promotions,reminders};
 });
}
