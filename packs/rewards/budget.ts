/** Reward Desk v42 Budget read (board efe64e48, stage 4; docs/adr/2026-11-30-reward-desk-offcycle-analytics-budget.md).
 *
 * Replaces the interim reader (rewardDashboard), which projected every selected company's review with its own statements
 * (2,328 statements at 71 companies). Here a fixed number of bounded, set-based statements run in one transaction,
 * whatever the number of companies (scale rule 2, ADR 0181):
 *  1. whether the viewer holds a Budget seat (Group Rewards, CTRO, Executive Chairman or PBP team, as v42's Quick
 *     actions entry) and the reviews still being prepared for the viewer;
 *  2. the annual reviews in scope where the viewer holds one of those seats and review.view, with their release and
 *     upload state (cheap columns only);
 *  3. for the reviews of the current year only: governance state (Group Rewards' row security) and public snapshot,
 *     the confirmed Limit Controls version, the Group EC direct reports and the viewer's restricted / Senior levels;
 *  4. their entries; 5. their Senior plan awards.
 * The deterministic engine (calculateRewards) then runs in memory per review with exactly the inputs
 * annualRewardCalculationTx builds (annualRewardCalculationInputs, one owner), so the figures equal the review's own.
 * Visibility is the earlier Budget reader's: released reviews only; a review with an uploaded award file, or with a
 * record the viewer may not see (other than a BU CEO direct report counted in aggregate), is withheld whole. */
import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {SessionContext} from '../../db/client';
import {withRewardsTenant} from '../../core/module-gate';
import {rewardPageRowSql} from './page-rows';
import {calculateRewards} from './engine';
import {annualRewardCalculationInputs,rewardGradeCheck,rewardGradeLabelsSql} from './service';
import {baselineRewardLimits,limitNumber,versionRewardLimits} from './limit-controls-model';
import {rewardUnitTransfersFrom} from './budget-sharing-model';
import {maySeeSeniorAmounts,type RewardGovernance,type RewardPublicGovernance,type SeniorAward} from './governance-model';
import {isSeniorPlanMember,visibleEntry,type RewardEntry,type RewardPolicy,type RewardRole} from './model';
import {rewardBudgetPlan,type RewardBudget,type RewardBudgetRow} from './budget-model';

const uuid=z.uuid();
type Head={allowed:boolean;notices:{unitId:string;companyId:string;company:string;businessUnitId:string;year:number;expectedRelease:string|null}[]|null};
type UnitRow={id:string;companyId:string;company:string;businessUnitId:string;businessUnit:string;cycle:string;year:number;snapshot:string;
 roles:RewardRole[];released:boolean;uploaded:boolean};
type InputRow={id:string;policy:RewardPolicy;state:RewardGovernance|null;publicState:RewardPublicGovernance|null;
 limit:{version:{id:string;revision:number;year:number;values:unknown}|null}|null;merit:import('./merit-binding').RewardMeritFacts;
 /** 045cfc16: System Labels job grades (the review's grade check), the review's company and stage. */
 grades:import('./model').RewardGradeLabel[];companyId:string;status:string;ecReports:string[];restrictedRank:number;seniorRank:number;exempt:boolean;transfers:unknown};
type EntryRow=RewardEntry&{unitId:string;employmentId:string};

export async function rewardBudget(ctx:SessionContext,companyIds:readonly string[],options:{businessUnit?:string|null;company?:string|null}={}):Promise<RewardBudget>{
 const ids=[...new Set(companyIds)].filter(id=>uuid.safeParse(id).success);
 const empty=(allowed:boolean):RewardBudget=>({allowed,year:null,cycle:null,snapshot:null,businessUnits:[],businessUnit:null,companies:[],company:null,rows:[],withheld:[],preparing:[]});
 const person=ctx.personId&&uuid.safeParse(ctx.personId).success?ctx.personId:null;
 return withRewardsTenant(ctx,async tx=>{
  const scope=sql`string_to_array(${ids.join(',')},',')::uuid[]`;
  const [head]=await tx.execute<Head>(sql`select
   -- Board ab2ec873: narrowed by the Budget row in Access (budget.view), as the Quick actions entry is.
   ((app.reward_actor_holds_role('gr') or app.reward_actor_holds_role('ctro') or app.reward_actor_holds_role('ec') or app.reward_actor_holds_role('pbp'))
    and ${rewardPageRowSql('budget.view')}) as allowed,
   (select jsonb_agg(jsonb_build_object('unitId',n."unitId",'companyId',n."companyId",'company',n.company,'businessUnitId',n."businessUnitId",'year',n.year,'expectedRelease',n."expectedRelease"))
     from app.reward_preparation_notices_v2() n where n."companyId"=any(${scope})) as notices`);
  if(!head?.allowed)return empty(false);
  if(!ids.length)return empty(true);
  const units=[...await tx.execute<UnitRow>(sql`
   select u.id::text as id,u.company_id::text as "companyId",c.legal_name as company,u.business_unit_id::text as "businessUnitId",
    b.code as "businessUnit",y.name as cycle,y.year,u.snapshot_date::text as snapshot,r.roles,
    -- Group Rewards, CTRO and EC hold their seats before release; every other seat exists only on a released review.
    case when u.preparation_required and r.roles&&array['gr','ctro','ec'] then coalesce((app.reward_preparation_view(u.id)->>'released')::boolean,false) else true end as released,
    exists(select 1 from reward_uploaded_review x where x.unit_id=u.id and x.tenant_id=u.tenant_id) as uploaded
   from reward_unit u
   join company c on c.id=u.company_id and c.tenant_id=u.tenant_id
   join business_unit b on b.id=u.business_unit_id and b.tenant_id=u.tenant_id
   join reward_cycle y on y.id=u.cycle_id and y.tenant_id=u.tenant_id
   cross join lateral (select array(select app.reward_roles(u.id))::text[] as roles) r
   where u.tenant_id=app.current_tenant_id() and u.deleted_at is null and u.kind='annual' and u.company_id=any(${scope})
    and u.status in ('draft','bg','gr','ctro','ec','approved','posted')
    and r.roles&&array['gr','ctro','ec','pbp'] and app.reward_capability(u.id,'review.view')
   order by y.year desc,c.legal_name,c.id,u.id`)];
  const noticeRows=head.notices??[];
  const year=Math.max(...units.map(u=>Number(u.year)),...noticeRows.map(n=>Number(n.year)),-Infinity);
  if(!Number.isFinite(year))return empty(true);
  const current=units.filter(u=>Number(u.year)===year);
  const businessUnits=[...new Map(current.map(u=>[u.businessUnitId,{id:u.businessUnitId,label:u.businessUnit,companies:new Set(current.filter(x=>x.businessUnitId===u.businessUnitId).map(x=>x.companyId)).size}])).values()]
   .sort((a,b)=>a.label.localeCompare(b.label)||a.id.localeCompare(b.id));
  const businessUnit=options.businessUnit&&businessUnits.some(b=>b.id===options.businessUnit)?options.businessUnit:null;
  const inUnit=current.filter(u=>!businessUnit||u.businessUnitId===businessUnit);
  const released=inUnit.filter(u=>u.released);
  const releasedIds=released.map(u=>u.id);
  // Calculation inputs, entries and Senior awards for the released reviews of the year in view (three statements).
  const unitArray=sql`string_to_array(${releasedIds.join(',')},',')::uuid[]`;
  const inputs=releasedIds.length?[...await tx.execute<InputRow>(sql`
   select u.id::text as id,u.policy,g.state,p.snapshot as "publicState",app.reward_unit_limit_version(u.id) as limit,app.reward_unit_merit(u.id) as merit,
    ${rewardGradeLabelsSql} as grades,u.company_id::text as "companyId",u.status,
    array(select app.reward_group_ec_direct_reports(u.id))::text[] as "ecReports",
    coalesce(app.reward_level_rank(app.reward_unit_level(u.id,'restricted.view')),0) as "restrictedRank",
    coalesce(app.reward_level_rank(app.reward_unit_level(u.id,'senior.manage')),0) as "seniorRank",
    (coalesce(g.state->'exemption'->>'confirmedBy','')<>'' or coalesce(u.policy->>'exemptReason','')<>'') as exempt,
    -- 189d139a: the review's budget-sharing transfers (null outside a Business Unit with a budget-sharing exemption).
    app.reward_unit_budget_transfers(u.id) as transfers
   from reward_unit u
   left join reward_governance g on g.unit_id=u.id and g.tenant_id=u.tenant_id
   left join reward_governance_public p on p.unit_id=u.id and p.tenant_id=u.tenant_id
   where u.tenant_id=app.current_tenant_id() and u.id=any(${unitArray})`)]:[];
  const entries=releasedIds.length?[...await tx.execute<EntryRow>(sql`
   select e.unit_id::text as "unitId",e.id::text as id,e.employment_id::text as "employmentId",e.source,e.facts,e.recommendation
   from reward_entry e where e.tenant_id=app.current_tenant_id() and e.unit_id=any(${unitArray}) order by e.unit_id,e.id`)]:[];
  const awards=releasedIds.length?[...await tx.execute<{unitId:string;entryId:string;award:SeniorAward}>(sql`
   select a.unit_id::text as "unitId",a.entry_id::text as "entryId",a.award from reward_senior_award a
   where a.tenant_id=app.current_tenant_id() and a.unit_id=any(${unitArray})`)]:[];
  const inputOf=new Map(inputs.map(i=>[i.id,i]));
  const entriesOf=new Map<string,EntryRow[]>();
  for(const e of entries){const list=entriesOf.get(e.unitId)??[];list.push(e);entriesOf.set(e.unitId,list);}
  const people=new Map<string,number>(),rows:RewardBudgetRow[]=[],withheld:RewardBudget['withheld']=[];
  for(const unit of released){
   const input=inputOf.get(unit.id);if(!input)continue;
   const reports=new Set(input.ecReports),roles=unit.roles;
   const restrictedHidden=Number(input.restrictedRank)<1,seniorAmounts=maySeeSeniorAmounts(roles)&&Number(input.seniorRank)>=1;
   const list=(entriesOf.get(unit.id)??[]).map(e=>({...e,groupEcDirectReport:reports.has(e.employmentId),restrictedHidden}));
   people.set(unit.companyId,(people.get(unit.companyId)??0)+list.filter(e=>visibleEntry(e,roles,person)).length);
   if(unit.uploaded){withheld.push({company:unit.company,reason:'uploaded'});continue;}
   // The earlier Budget reader's rule (rewardDashboard): BU CEO direct reports count in aggregate; own-person, EC,
   // Group EC direct report and concealed Senior records withhold the company's whole budget.
   const restricted=list.some(e=>{
    const seniorHidden=isSeniorPlanMember(input.policy,e.facts,e.source.grade)&&!seniorAmounts;
    const bgAggregate=e.facts.reviewed&&e.facts.confidentiality==='bg'&&!e.groupEcDirectReport&&e.source.personId!==person&&!seniorHidden;
    return seniorHidden||!visibleEntry(e,roles,person)&&!bgAggregate;
   });
   if(restricted){withheld.push({company:unit.company,reason:'restricted'});continue;}
   const unitAwards=Object.fromEntries(awards.filter(a=>a.unitId===unit.id).map(a=>[a.entryId,a.award]));
   const base=input.limit?.version?versionRewardLimits(input.limit.version):baselineRewardLimits(input.policy);
   // 189d139a: approved budget-sharing transfers adjust the pools, as in the review's own calculation.
   const sharing=rewardUnitTransfersFrom(input.transfers),limits=sharing?{...base,transfers:sharing}:base;
   const engineEntries:RewardEntry[]=list.map(e=>({id:e.id,source:e.source,facts:e.facts,recommendation:e.recommendation}));
   const {policy,controls,entries:priced}=annualRewardCalculationInputs({policy:input.policy},engineEntries,input.state,input.publicState,unitAwards,limits,input.merit??null,rewardGradeCheck(input,input.grades));
   const result=calculateRewards(priced,policy,controls);
   const count=(plan:'standard'|'h')=>result.rows.filter(r=>r.plan===plan).length;
   rows.push({unitId:unit.id,companyId:unit.companyId,company:unit.company,businessUnitId:unit.businessUnitId,businessUnit:unit.businessUnit,exempt:input.exempt,
    underUseBp:limitNumber(limits,'bonus.underUse'),poolCapBp:limitNumber(limits,'bonus.poolCap'),
    standard:rewardBudgetPlan(result.budgets.standard,count('standard')),h:count('h')?rewardBudgetPlan(result.budgets.h,count('h')):null,
    standardPoolBp:[...policy.standardPools] as [number,number,number],hPoolBp:[...policy.hPools] as [number,number,number]});
  }
  const companies=[...new Map(inUnit.map(u=>[u.companyId,{id:u.companyId,label:u.company,people:u.released?people.get(u.companyId)??0:null}])).values()]
   .sort((a,b)=>a.label.localeCompare(b.label)||a.id.localeCompare(b.id));
  const company=options.company&&companies.some(c=>c.id===options.company)?options.company:null;
  const preparing=[...inUnit.filter(u=>!u.released).map(u=>({unitId:u.id,companyId:u.companyId,company:u.company,expectedRelease:null as string|null})),
   ...noticeRows.filter(n=>Number(n.year)===year&&(!businessUnit||n.businessUnitId===businessUnit)&&!inUnit.some(u=>u.id===n.unitId))
    .map(n=>({unitId:n.unitId,companyId:n.companyId,company:n.company,expectedRelease:n.expectedRelease}))]
   .filter(p=>!company||p.companyId===company).sort((a,b)=>a.company.localeCompare(b.company)||a.unitId.localeCompare(b.unitId))
   .map(({companyId:_c,...p})=>p);
  const shown=rows.filter(r=>!company||r.companyId===company);
  const snapshots=[...new Set(released.filter(u=>shown.some(r=>r.unitId===u.id)).map(u=>u.snapshot))].sort();
  return {allowed:true,year,cycle:current[0]?.cycle??null,snapshot:snapshots[snapshots.length-1]??null,businessUnits,businessUnit,companies,company,
   rows:shown,withheld:withheld.filter(w=>!company||companies.find(c=>c.id===company)?.label===w.company).sort((a,b)=>a.company.localeCompare(b.company)),preparing};
 });
}
