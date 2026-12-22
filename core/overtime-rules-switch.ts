/** Board 94b2edd0 — a company moves its overtime rules from Schedule Groups to Overtime Patterns (ADR-0134, stage 2).
 *
 * The one owner of the switch-over: who may do it, what the company's settings are, the stored check, the differences HR
 * accepts and the switch itself. The check is worked out by core/overtime-rules-comparison-job.ts. Nothing here recalculates
 * attendance or pay: the switch writes one future-dated revision per Schedule Group and the company's switch row, and every
 * earlier date keeps the revision that applied to it. */
import {createHash,randomUUID} from 'node:crypto';
import {and,desc,eq,inArray,isNull,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../db/client';
import {attendanceGroupPolicyRevision,attendanceRule,company,overtimePatternVersion,overtimeRulesComparison,overtimeRulesComparisonAcceptance,overtimeRulesComparisonGroupAcceptance,overtimeRulesComparisonLine,overtimeRulesSwitch} from '../db/schema';
import {actorOf,appendEvents} from '../db/events';
import {attendanceGroupPolicyV2From,validateStoredAttendanceGroupPolicy,type StoredAttendanceGroupPolicy} from '../lib/attendance-group-policy';
import {todayInKualaLumpur} from '../lib/hr-date';
import {isCalendarDate} from '../lib/calendar-date';
import {currencyMinorScale} from '../lib/currencies';
import type {BulkJobState} from '../lib/bulk-job';
import {bulkJobActive} from '../lib/bulk-job';
import {OVERTIME_RULES_COMPARISON_JOB,overtimeRulesGroupReady,type OvertimeRulesComparedDay,type OvertimeRulesNotCompared,type OvertimeRulesPlan,type OvertimeRulesPlanGroup,type OvertimeRulesQuantity} from '../lib/overtime-rules-comparison';
import type {OvertimePatternCalculationRules} from '../lib/overtime-pattern-calculation-rules';
import {scheduleGroupAdministratorSql} from './attendance-overtime-setting';
import {withAttendanceTenant} from './module-gate';
import {lockLeaveDependencyConfigurationTx} from './leave-dependency-lock';
import {enqueueBulkJobTx,listBulkJobsTx} from './bulk-job';
import {scheduleGroupDisplayName} from './schedule-group-controls';

/** `changed`: a setting, a pattern or the closed payroll months are no longer the ones the check read. `patternsMissing`: an
 * automatic Schedule Group has no active pattern with Calculation Rules on the start date. `groupReason`: a group whose pattern
 * has other rules had no compared day, and nobody accepted that. `tooManyPatterns`: more assignments than one check reads. */
export type OvertimeRulesRefusal='outside'|'alreadySwitched'|'nothingToSwitch'|'futureDate'|'payroll'|'notFinished'|'changed'|'differences'|'laterSetting'|'reason'|'choice'
 |'patternsMissing'|'groupReason'|'groupChoice'|'tooManyPatterns';
export class OvertimeRulesSwitchRefused extends Error{
 constructor(readonly code:OvertimeRulesRefusal){super('Overtime rules switch-over refused: '+code);this.name='OvertimeRulesSwitchRefused';}
}
const refuse=(code:OvertimeRulesRefusal):never=>{throw new OvertimeRulesSwitchRefused(code);};
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_PATTERN_ROWS=2_000,SHOWN_EMPLOYEES=200;

/** THE permission of the switch-over: a Schedule Group administrator of that company (owner, 22 December 2026). The check, its
 * report, accepting a difference and the switch all come through here; the database asks the same rule again of every row written. */
export async function overtimeRulesAdministratorTx(tx:Tx,ctx:SessionContext,companyId:string):Promise<{id:string;name:string;currency:string}>{
 if(!ctx.userId||typeof companyId!=='string'||!UUID.test(companyId))return refuse('outside');
 const [row]=await tx.select({id:company.id,name:company.legalName,currency:company.currency}).from(company)
  .where(and(eq(company.id,companyId),eq(company.tenantId,ctx.tenantId),isNull(company.archivedAt),scheduleGroupAdministratorSql())).limit(1);
 return row??refuse('outside');
}

export type OvertimeRulesGroup={ruleId:string;name:string;revisionId:string;ordinal:number;effectiveFrom:string;policy:StoredAttendanceGroupPolicy};
export type OvertimeRulesSettings={groups:OvertimeRulesGroup[];
 /** Pay months ("YYYY-MM"), newest first: the last three whose regular run was made here and is closed. An advance, bonus or other
  * extra run is not a month's pay, and an imported run was not worked out from this attendance. */
 months:string[];
 /** The closed runs of those months. */
 runIds:string[];
 live:{versionId:string;patternId:string;name:string;rules:OvertimePatternCalculationRules|null}[];
 digest:string};
/** Everything that decides the company's overtime rules on `effectiveFrom`, with one digest over it: the latest revision of every
 * Schedule Group, every live Eligibility assignment and version of its Overtime Patterns, and the closed pay months (a month
 * reopened and closed again is not the one that was checked). The check stores the digest; the switch compares it again under
 * the overtime configuration lock. Three statements, however many groups. */
export async function overtimeRulesSettingsTx(tx:Tx,ctx:SessionContext,p:{companyId:string;effectiveFrom:string}):Promise<OvertimeRulesSettings>{
 const r=attendanceGroupPolicyRevision;
 const latest=await tx.selectDistinctOn([r.ruleId],{ruleId:r.ruleId,name:attendanceRule.name,label:attendanceRule.label,revisionId:r.id,ordinal:r.ordinal,
  effectiveFrom:r.effectiveFrom,policy:r.policy}).from(r).innerJoin(attendanceRule,and(eq(attendanceRule.id,r.ruleId),eq(attendanceRule.tenantId,ctx.tenantId)))
  .where(and(eq(r.tenantId,ctx.tenantId),eq(r.companyId,p.companyId))).orderBy(r.ruleId,desc(r.ordinal));
 const groups=latest.map(({label,...row}):OvertimeRulesGroup=>({...row,name:scheduleGroupDisplayName({name:row.name,label}),policy:validateStoredAttendanceGroupPolicy(row.policy,4320)})).sort((a,b)=>a.name.localeCompare(b.name)||a.ruleId.localeCompare(b.ruleId));
 const assignments=Array.from(await tx.execute<{id:string;version_id:string;pattern_id:string;name:string;stamp:string;live:boolean;rules:OvertimePatternCalculationRules|null}>(sql`
  select a.id,a.version_id,v.pattern_id,v.name,concat_ws(':',a.priority,a.valid_from,a.valid_to,md5(a.target::text),v.digest,pat.archived_at is not null,
    (select string_agg(st.id::text,',' order by st.sequence) from overtime_pattern_version_state st where st.version_id=v.id)) as stamp,
   (a.valid_from<=${p.effectiveFrom}::date and (a.valid_to is null or a.valid_to>${p.effectiveFrom}::date) and pat.archived_at is null
    and (select st.state from overtime_pattern_version_state st where st.version_id=v.id and st.effective_from<=${p.effectiveFrom}::date order by st.effective_from desc,st.sequence desc limit 1)='active') is true as live,
   v.definition->'calculationRules' as rules
  from overtime_pattern_assignment a join overtime_pattern_version v on v.id=a.version_id join overtime_pattern pat on pat.id=v.pattern_id
  where a.tenant_id=${ctx.tenantId}::uuid and a.superseded_at is null
   and exists(select 1 from overtime_pattern_version_company co where co.version_id=a.version_id and co.company_id=${p.companyId}::uuid)
  order by a.id limit ${MAX_PATTERN_ROWS+1}`));
 if(assignments.length>MAX_PATTERN_ROWS)refuse('tooManyPatterns');
 const closed=Array.from(await tx.execute<{period:string;stamp:string;ids:string[]}>(sql`select b.pay_period as period,array_agg(b.id::text order by b.id) as ids,md5(string_agg(concat_ws(':',b.id,extract(epoch from b.closed_at)),',' order by b.id)) as stamp from payroll_batch b
  where b.tenant_id=${ctx.tenantId}::uuid and b.company_id=${p.companyId}::uuid and b.status='closed' and b.run_type='regular' and b.history_import_attempt_id is null and b.pay_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
   and b.pay_period<=${todayInKualaLumpur().slice(0,7)} group by b.pay_period order by b.pay_period desc limit 3`)),months=closed.map(row=>row.period);
 const live=[...new Map(assignments.filter(row=>row.live).map(row=>[row.version_id,{versionId:row.version_id,patternId:row.pattern_id,name:row.name,rules:row.rules}])).values()];
 const digest=createHash('sha256').update(JSON.stringify([p.companyId.toLowerCase(),p.effectiveFrom,closed.map(row=>[row.period,row.stamp]),groups.map(row=>[row.ruleId,row.revisionId]).sort(),
  assignments.map(row=>[row.id,row.version_id,row.stamp])])).digest('hex');
 return {groups,months,runIds:closed.flatMap(row=>row.ids),live,digest};
}
/** The versions the groups' version-1 settings name, with the pattern each belongs to. */
export async function overtimeRulesNamedPatternsTx(tx:Tx,ctx:SessionContext,groups:readonly OvertimeRulesGroup[]){
 const ids=[...new Set(groups.flatMap(row=>row.policy.version===1?Object.values(row.policy.overtime.days).flatMap(day=>day.patternVersionId?[day.patternVersionId]:[]):[]))];
 return ids.length?tx.select({versionId:overtimePatternVersion.id,patternId:overtimePatternVersion.patternId,name:overtimePatternVersion.name}).from(overtimePatternVersion)
  .where(and(eq(overtimePatternVersion.tenantId,ctx.tenantId),inArray(overtimePatternVersion.id,ids))):[];
}
async function switchedOnTx(tx:Tx,ctx:SessionContext,companyId:string):Promise<string|null>{
 const [row]=await tx.select({effectiveFrom:overtimeRulesSwitch.effectiveFrom}).from(overtimeRulesSwitch)
  .where(and(eq(overtimeRulesSwitch.tenantId,ctx.tenantId),eq(overtimeRulesSwitch.companyId,companyId))).limit(1);
 return row?.effectiveFrom??null;
}
/** What a switch from `effectiveFrom` needs, whoever asks: not switched yet, a setting of today's form to move, and no setting
 * already scheduled on or after that date (it would be passed over). */
export function overtimeRulesSwitchable(groups:readonly OvertimeRulesGroup[],effectiveFrom:string):OvertimeRulesGroup[]{
 const own=groups.filter(row=>row.policy.version===1);
 if(!own.length)return refuse('nothingToSwitch');
 if(own.some(row=>row.effectiveFrom>=effectiveFrom))return refuse('laterSetting');
 return own;
}
const nextDay=(date:string)=>new Date(Date.parse(date+'T00:00:00Z')+86_400_000).toISOString().slice(0,10);
const futureDate=(value:unknown)=>typeof value==='string'&&isCalendarDate(value)&&value>todayInKualaLumpur()?value:refuse('futureDate');
/** Without the payroll administrator's reading of the company, its closed months and amounts would look empty, not equal. */
export async function assertOvertimeRulesPayrollTx(tx:Tx,companyId:string):Promise<void>{
 const [row]=await tx.execute<{allowed:boolean}>(sql`select ${companyId}::uuid = any((select app.payroll_admin_company_ids())::uuid[]) as allowed`);
 if(!row?.allowed)refuse('payroll');
}

/** Queues the read-only check. Its report is what a later switch from the same date rests on. */
export function startOvertimeRulesComparison(ctx:SessionContext,p:{companyId:string;effectiveFrom:string}):Promise<{jobId:string}>{
 return withAttendanceTenant(ctx,async tx=>{
  const entity=await overtimeRulesAdministratorTx(tx,ctx,p.companyId),effectiveFrom=futureDate(p.effectiveFrom);
  await assertOvertimeRulesPayrollTx(tx,entity.id);
  if(await switchedOnTx(tx,ctx,entity.id))refuse('alreadySwitched');
  const settings=await overtimeRulesSettingsTx(tx,ctx,{companyId:entity.id,effectiveFrom});
  overtimeRulesSwitchable(settings.groups,effectiveFrom);
  const {row}=await enqueueBulkJobTx(tx,ctx,{kind:OVERTIME_RULES_COMPARISON_JOB,companyIds:[entity.id],input:{companyId:entity.id,effectiveFrom,comparisonId:randomUUID()}});
  return {jobId:row.id};
 });
}

export type OvertimeRulesReportRow={employmentId:string;name:string|null;code:string|null;paidMinutes:number;proposedMinutes:number;differs:boolean;
 daysUnavailable:number;amount:'same'|'different'|'unavailable';paidMinorUnits:number|null;proposedMinorUnits:number|null;days:OvertimeRulesComparedDay[];accepted:string|null;
 daysCompared:number;/** The other days of the months, by reason. */notCompared:OvertimeRulesNotCompared;
 /** Overtime that Payroll prices from a quantity: shown as quantities, never as money. None when a month's proposed total is not
  * known; `paid` is null when a day's overtime was recorded without an amount. */
 quantities:{name:string|null;unit:OvertimeRulesQuantity['unit'];paid:number|null;proposed:number}[]};
/** A group of the check as it stands: `missing` blocks the switch until its patterns are ready; `unproved` waits for a reason, because
 * its pattern has other rules and no day of it was compared. */
export type OvertimeRulesReportGroup=OvertimeRulesPlanGroup&{state:'ready'|'missing'|'unproved';accepted:string|null};
export type OvertimeRulesSwitchView={company:{id:string;name:string;currency:string};/** Decimal places of the currency's minor unit. */minorScale:number;
 /** The earliest date a switch could start, and the one offered: the check's own while it still counts, else the next month's first day. */
 minimumDate:string;suggestedDate:string;switchedFrom:string|null;
 /** Schedule Groups whose setting still holds its own rules. None: nothing to check or switch. */
 groups:number;
 /** The person's own latest check of this company, while it runs or after it stopped without a report. */
 job:{id:string;state:BulkJobState;active:boolean;stepsDone:number;stepsTotal:number;error:string|null}|null;
 report:{id:string;effectiveFrom:string;months:string[];createdAt:string;
  /** False once a setting, pattern or closed month changed, or the start date passed: run the check again. */
  current:boolean;/** In the report, `rows` shows the first of them. */listed:number;/** With at least one compared day. */employees:number;differing:number;open:number;/** Compared. */days:number;
  notCompared:OvertimeRulesNotCompared;groups:OvertimeRulesReportGroup[];rows:OvertimeRulesReportRow[]}|null};
/** The latest finished check of a company, the differences still to accept first. */
export async function overtimeRulesReportTx(tx:Tx,ctx:SessionContext,companyId:string){
 const c=overtimeRulesComparison;
 const [report]=await tx.select({id:c.id,effectiveFrom:c.effectiveFrom,months:c.months,settingsDigest:c.settingsDigest,plan:c.plan,createdAt:c.createdAt}).from(c)
  .where(and(eq(c.tenantId,ctx.tenantId),eq(c.companyId,companyId),sql`${c.completedAt} is not null`)).orderBy(desc(c.createdAt)).limit(1);
 if(!report)return null;
 const rows=Array.from(await tx.execute<{employment_id:string|null;paid:number;proposed:number;differs:boolean;unavailable:number;amount:'same'|'different'|'unavailable';days:OvertimeRulesComparedDay[]|null;
  accepted:string|null;name:string|null;code:string|null;paid_minor:string|null;proposed_minor:string|null;not_compared:OvertimeRulesNotCompared|null;quantities:OvertimeRulesReportRow['quantities']|null;
  days_compared:number;listed:number;employees:number;differing:number;open:number;compared:number;left_out:OvertimeRulesNotCompared|null;unproved:{ruleId:string;reason:string|null}[]|null}>(sql`
  with line as (select l.employment_id,sum(l.paid_minutes)::int as paid,sum(l.proposed_minutes)::int as proposed,bool_or(l.differs) as differs,sum(l.days_unavailable)::int as unavailable,
    sum(l.days_compared)::int as compared,case when bool_or(l.amount_state='unavailable') then 'unavailable' when bool_or(l.amount_state='different') then 'different' else 'same' end as amount,count(*) as months
    from overtime_rules_comparison_line l where l.comparison_id=${report.id}::uuid group by l.employment_id),
  marked as (select line.*,a.reason as accepted from line left join overtime_rules_comparison_acceptance a on a.comparison_id=${report.id}::uuid and a.employment_id=line.employment_id),
  total as (select count(*)::int as listed,count(*) filter(where compared>0)::int as employees,count(*) filter(where differs)::int as differing,count(*) filter(where differs and accepted is null)::int as open,coalesce(sum(compared),0)::int as compared from marked),
  shown as (select * from marked order by (differs and accepted is null) desc,differs desc,employment_id limit ${SHOWN_EMPLOYEES})
  select s.employment_id,s.paid,s.proposed,s.compared as days_compared,s.differs,s.unavailable,s.amount,s.accepted,p.full_name as name,e.employee_code as code,m.paid_minor::text as paid_minor,m.proposed_minor::text as proposed_minor,
   (select jsonb_agg(d.value order by d.value->>'date') from overtime_rules_comparison_line l cross join lateral jsonb_array_elements(l.days) d where l.comparison_id=${report.id}::uuid and l.employment_id=s.employment_id) as days,
   (select jsonb_object_agg(c.key,c.n) from (select d.key,sum(d.value::int) as n from overtime_rules_comparison_line l cross join lateral jsonb_each_text(l.not_compared) d
     where l.comparison_id=${report.id}::uuid and l.employment_id=s.employment_id group by d.key) c) as not_compared,
   (select jsonb_agg(jsonb_build_object('name',i.name,'unit',c.unit,'paid',c.paid,'proposed',c.proposed) order by i.name,c.item,c.unit) from (select d.value->>'componentId' as item,d.value->>'unit' as unit,
      case when bool_and(d.value->>'paid' is not null) then sum((d.value->>'paid')::numeric) end as paid,sum((d.value->>'proposed')::numeric) as proposed from overtime_rules_comparison_line l cross join lateral jsonb_array_elements(l.quantities) d
      where l.comparison_id=${report.id}::uuid and l.employment_id=s.employment_id group by 1,2) c left join pay_component i on i.id=c.item::uuid
     where not exists(select 1 from overtime_rules_comparison_line u where u.comparison_id=${report.id}::uuid and u.employment_id=s.employment_id and u.amount_state='unavailable' and u.quantities='[]'::jsonb)) as quantities,
   t.listed,t.employees,t.differing,t.open,t.compared,
   (select jsonb_object_agg(c.key,c.n) from (select d.key,sum(d.value::int) as n from overtime_rules_comparison_line l cross join lateral jsonb_each_text(l.not_compared) d where l.comparison_id=${report.id}::uuid group by d.key) c) as left_out,
   (select jsonb_agg(jsonb_build_object('ruleId',u.rule_id,'reason',g.reason)) from app.overtime_rules_comparison_unproved_groups(${report.id}::uuid) u(rule_id)
     left join overtime_rules_comparison_group_acceptance g on g.comparison_id=${report.id}::uuid and g.rule_id=u.rule_id) as unproved
  from total t left join shown s on true left join employment e on e.id=s.employment_id left join person p on p.id=e.person_id
  left join lateral (select sum(q.paid_minor_units) as paid_minor,sum(q.proposed_minor_units) as proposed_minor from overtime_rules_comparison_amount q
   where q.comparison_id=${report.id}::uuid and q.employment_id=s.employment_id having count(*)=s.months) m on true
  order by (s.differs and s.accepted is null) desc,s.differs desc,e.employee_code,s.employment_id`));
 const total=rows[0],unproved=new Map((total?.unproved??[]).map(row=>[row.ruleId,row.reason]));
 return {...report,listed:total?.listed??0,employees:total?.employees??0,differing:total?.differing??0,open:total?.open??0,days:total?.compared??0,notCompared:total?.left_out??{},
  groups:report.plan.groups.map((group):OvertimeRulesReportGroup=>({...group,state:!overtimeRulesGroupReady(group)?'missing':unproved.has(group.ruleId)?'unproved':'ready',accepted:unproved.get(group.ruleId)??null})),
  rows:rows.filter(row=>row.employment_id!==null).map((row):OvertimeRulesReportRow=>({employmentId:row.employment_id!,name:row.name,code:row.code,paidMinutes:row.paid,proposedMinutes:row.proposed,
   differs:row.differs,daysUnavailable:row.unavailable,amount:row.amount,paidMinorUnits:row.paid_minor===null?null:Number(row.paid_minor),
   proposedMinorUnits:row.proposed_minor===null?null:Number(row.proposed_minor),days:row.days??[],accepted:row.accepted,daysCompared:row.days_compared,notCompared:row.not_compared??{},
   quantities:(row.quantities??[]).map(item=>({...item,paid:item.paid===null?null:Number(item.paid),proposed:Number(item.proposed)}))}))};
}
export function overtimeRulesSwitchView(ctx:SessionContext,companyId:string):Promise<OvertimeRulesSwitchView>{
 return withAttendanceTenant(ctx,async tx=>{
  const entity=await overtimeRulesAdministratorTx(tx,ctx,companyId),today=todayInKualaLumpur();
  const switchedFrom=await switchedOnTx(tx,ctx,entity.id),report=await overtimeRulesReportTx(tx,ctx,entity.id);
  const settings=await overtimeRulesSettingsTx(tx,ctx,{companyId:entity.id,effectiveFrom:report?.effectiveFrom??nextDay(today)}),own=settings.groups.filter(row=>row.policy.version===1);
  // After today and after every setting that is still to start: a switch never passes over one.
  const minimumDate=nextDay(own.reduce((date,row)=>row.effectiveFrom>date?row.effectiveFrom:date,today));
  const nextMonth=minimumDate.endsWith('-01')?minimumDate:new Date(Date.UTC(Number(minimumDate.slice(0,4)),Number(minimumDate.slice(5,7)),1)).toISOString().slice(0,10);
  const current=!!report&&!switchedFrom&&report.settingsDigest===settings.digest&&report.effectiveFrom>today;
  const last=(await listBulkJobsTx(tx,ctx,OVERTIME_RULES_COMPARISON_JOB,10)).find(row=>row.company_ids.includes(entity.id));
  const job=last&&(bulkJobActive(last.state)||last.state!=='completed'&&(!report||new Date(last.created_at)>report.createdAt))
   ?{id:last.id,state:last.state,active:bulkJobActive(last.state),stepsDone:last.steps_done,stepsTotal:last.steps_total,error:last.error}:null;
  return {company:entity,minorScale:currencyMinorScale(entity.currency),minimumDate,suggestedDate:current?report.effectiveFrom:nextMonth,switchedFrom,groups:own.length,job,
   report:report?{id:report.id,effectiveFrom:report.effectiveFrom,months:report.months.map(month=>month.slice(0,7)),createdAt:report.createdAt.toISOString(),
    current,listed:report.listed,employees:report.employees,differing:report.differing,open:report.open,days:report.days,notCompared:report.notCompared,groups:report.groups,rows:report.rows}:null};
 });
}

/** Accepts employees' differences with one reason. A person's decision: the database refuses an AI agent. */
export function acceptOvertimeRulesDifferences(ctx:SessionContext,p:{companyId:string;comparisonId:string;employmentIds:readonly string[];reason:string}):Promise<{accepted:number}>{
 const reason=typeof p.reason==='string'?p.reason.trim():'',ids=[...new Set(p.employmentIds.map(id=>String(id).toLowerCase()))];
 return withAttendanceTenant(ctx,async tx=>{
  const entity=await overtimeRulesAdministratorTx(tx,ctx,p.companyId);
  if(!reason||reason.length>500)refuse('reason');
  if(!ids.length||ids.length>SHOWN_EMPLOYEES||ids.some(id=>!UUID.test(id)))refuse('choice');
  const report=await finishedReportTx(tx,ctx,{companyId:entity.id,comparisonId:p.comparisonId});
  if(await switchedOnTx(tx,ctx,entity.id))refuse('alreadySwitched');
  const l=overtimeRulesComparisonLine,a=overtimeRulesComparisonAcceptance;
  const differing=await tx.selectDistinct({id:l.employmentId}).from(l).where(and(eq(l.comparisonId,report.id),eq(l.differs,true),inArray(l.employmentId,ids)));
  if(differing.length!==ids.length)refuse('choice');
  const saved=await tx.insert(a).values(differing.map(row=>({comparisonId:report.id,employmentId:row.id,tenantId:ctx.tenantId,companyId:entity.id,reason,acceptedByUserId:ctx.userId!})))
   .onConflictDoNothing().returning({id:a.employmentId});
  if(saved.length)await appendEvents(tx,[{tenantId:ctx.tenantId,aggregateType:'overtime-rules-comparison',aggregateId:report.id,eventType:'overtime-rules.differences-accepted',actor:actorOf(ctx),
   payload:{companyId:entity.id,employmentIds:saved.map(row=>row.id).sort(),reason}}]);
  return {accepted:saved.length};
 });
}
/** Accepts, with one reason, Schedule Groups whose pattern has other rules than their own and of which no day was compared. The record
 * keeps who, when and why. A person's decision: the database refuses an AI agent. */
export function acceptOvertimeRulesGroups(ctx:SessionContext,p:{companyId:string;comparisonId:string;ruleIds:readonly string[];reason:string}):Promise<{accepted:number}>{
 const reason=typeof p.reason==='string'?p.reason.trim():'',ids=[...new Set(p.ruleIds.map(id=>String(id).toLowerCase()))];
 return withAttendanceTenant(ctx,async tx=>{
  const entity=await overtimeRulesAdministratorTx(tx,ctx,p.companyId);
  if(!reason||reason.length>500)refuse('reason');
  if(!ids.length||ids.length>SHOWN_EMPLOYEES||ids.some(id=>!UUID.test(id)))refuse('groupChoice');
  const report=await finishedReportTx(tx,ctx,{companyId:entity.id,comparisonId:p.comparisonId});
  if(await switchedOnTx(tx,ctx,entity.id))refuse('alreadySwitched');
  const waiting=new Set(Array.from(await tx.execute<{id:string}>(sql`select u.rule_id::text as id from app.overtime_rules_comparison_unproved_groups(${report.id}::uuid) u(rule_id)`),row=>row.id));
  if(ids.some(id=>!waiting.has(id)))refuse('groupChoice');
  const a=overtimeRulesComparisonGroupAcceptance;
  const saved=await tx.insert(a).values(ids.map(ruleId=>({comparisonId:report.id,ruleId,tenantId:ctx.tenantId,companyId:entity.id,reason,acceptedByUserId:ctx.userId!})))
   .onConflictDoNothing().returning({id:a.ruleId});
  if(saved.length)await appendEvents(tx,[{tenantId:ctx.tenantId,aggregateType:'overtime-rules-comparison',aggregateId:report.id,eventType:'overtime-rules.groups-accepted',actor:actorOf(ctx),
   payload:{companyId:entity.id,groups:saved.map(row=>row.id).sort(),reason}}]);
  return {accepted:saved.length};
 });
}
async function finishedReportTx(tx:Tx,ctx:SessionContext,p:{companyId:string;comparisonId:string}){
 const c=overtimeRulesComparison;
 if(typeof p.comparisonId!=='string'||!UUID.test(p.comparisonId))return refuse('notFinished');
 const [report]=await tx.select({id:c.id,effectiveFrom:c.effectiveFrom,settingsDigest:c.settingsDigest,plan:c.plan,completedAt:c.completedAt}).from(c)
  .where(and(eq(c.id,p.comparisonId),eq(c.tenantId,ctx.tenantId),eq(c.companyId,p.companyId))).limit(1);
 return report?.completedAt?report:refuse('notFinished');
}

/** The switch. Refused unless a finished check of this company, for this future start date, still matches the company's settings,
 * every automatic Schedule Group has active patterns with Calculation Rules, and every difference, and every group the check could
 * not prove, is accepted. The database asks the last three again of the row itself (10440). It writes the switch row and one
 * version-2 revision per Schedule Group that still holds its own rules, all from the same date, in one transaction. */
export function switchOvertimeRules(ctx:SessionContext,p:{companyId:string;comparisonId:string}):Promise<{effectiveFrom:string;groups:number}>{
 return withAttendanceTenant(ctx,async tx=>{
  // The order of every overtime setting writer: the Access barrier, authority as it is after the wait, then the configuration locks.
  await tx.execute(sql`select app.access_profile_policy_write_lock()`);
  const entity=await overtimeRulesAdministratorTx(tx,ctx,p.companyId);
  await tx.execute(sql`select app.lock_overtime_configuration(${ctx.tenantId}::uuid)`);
  await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
  if(await switchedOnTx(tx,ctx,entity.id))refuse('alreadySwitched');
  const report=await finishedReportTx(tx,ctx,{companyId:entity.id,comparisonId:p.comparisonId}),effectiveFrom=futureDate(report.effectiveFrom);
  await assertOvertimeRulesPayrollTx(tx,entity.id);
  const settings=await overtimeRulesSettingsTx(tx,ctx,{companyId:entity.id,effectiveFrom});
  if(settings.digest!==report.settingsDigest)refuse('changed');
  const own=overtimeRulesSwitchable(settings.groups,effectiveFrom);
  const planned=new Map(report.plan.groups.map(group=>[group.revisionId,group]));
  if(own.some(row=>row.policy.version===1&&row.policy.overtime.enabled&&!(planned.has(row.revisionId)&&overtimeRulesGroupReady(planned.get(row.revisionId)!))))refuse('patternsMissing');
  const [open]=await tx.execute<{differences:boolean;groups:boolean}>(sql`select
   exists(select 1 from overtime_rules_comparison_line l where l.comparison_id=${report.id}::uuid and l.differs
    and not exists(select 1 from overtime_rules_comparison_acceptance a where a.comparison_id=l.comparison_id and a.employment_id=l.employment_id)) as differences,
   exists(select 1 from app.overtime_rules_comparison_unproved_groups(${report.id}::uuid) u(rule_id)
    where not exists(select 1 from overtime_rules_comparison_group_acceptance g where g.comparison_id=${report.id}::uuid and g.rule_id=u.rule_id)) as groups`);
  if(open.differences)refuse('differences');
  if(open.groups)refuse('groupReason');
  await tx.insert(overtimeRulesSwitch).values({tenantId:ctx.tenantId,companyId:entity.id,comparisonId:report.id,effectiveFrom,switchedByUserId:ctx.userId!});
  const rows=own.flatMap(row=>row.policy.version===1?[{tenantId:ctx.tenantId,companyId:entity.id,ruleId:row.ruleId,ordinal:row.ordinal+1,effectiveFrom,
   policy:attendanceGroupPolicyV2From(row.policy) as StoredAttendanceGroupPolicy,reason:'Overtime rules switched to Overtime Patterns',createdByUserId:ctx.userId!}]:[]);
  const saved=await tx.insert(attendanceGroupPolicyRevision).values(rows).returning({id:attendanceGroupPolicyRevision.id,ruleId:attendanceGroupPolicyRevision.ruleId,ordinal:attendanceGroupPolicyRevision.ordinal});
  if(saved.length!==rows.length)throw new Error('The switch was not saved for every Schedule Group.');
  const byRule=new Map(rows.map(row=>[row.ruleId,row]));
  await appendEvents(tx,[{tenantId:ctx.tenantId,aggregateType:'overtime-rules-comparison',aggregateId:report.id,eventType:'overtime-rules.switched',actor:actorOf(ctx),
    payload:{companyId:entity.id,effectiveFrom,groups:saved.map(row=>row.ruleId).sort()}},
   ...saved.map(row=>({tenantId:ctx.tenantId,aggregateType:'attendance-rule',aggregateId:row.ruleId,eventType:'attendance-rule.policy.scheduled',actor:actorOf(ctx),
    payload:{versionId:row.id,companyId:entity.id,previousOrdinal:row.ordinal-1,ordinal:row.ordinal,effectiveFrom,reason:byRule.get(row.ruleId)!.reason,policy:byRule.get(row.ruleId)!.policy,source:'overtimeRulesSwitch'}}))]);
  return {effectiveFrom,groups:saved.length};
 });
}
