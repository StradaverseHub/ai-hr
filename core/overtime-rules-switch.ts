/** Board 94b2edd0 — a company moves its overtime rules from Schedule Groups to Overtime Patterns (ADR-0134, stage 2).
 *
 * The one owner of the switch-over: who may do it, what the company's settings are, the stored check, the differences HR
 * accepts and the switch itself. The check is worked out by core/overtime-rules-comparison-job.ts. Nothing here recalculates
 * attendance or pay: the switch writes one future-dated revision per Schedule Group and the company's switch row, and every
 * earlier date keeps the revision that applied to it. */
import {createHash,randomUUID} from 'node:crypto';
import {and,desc,eq,inArray,isNull,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../db/client';
import {attendanceGroupPolicyRevision,attendanceRule,company,overtimePatternVersion,overtimeRulesComparison,overtimeRulesComparisonAcceptance,overtimeRulesComparisonLine,overtimeRulesSwitch} from '../db/schema';
import {actorOf,appendEvents} from '../db/events';
import {attendanceGroupPolicyV2From,validateStoredAttendanceGroupPolicy,type StoredAttendanceGroupPolicy} from '../lib/attendance-group-policy';
import {todayInKualaLumpur} from '../lib/hr-date';
import {isCalendarDate} from '../lib/calendar-date';
import {currencyMinorScale} from '../lib/currencies';
import type {BulkJobState} from '../lib/bulk-job';
import {bulkJobActive} from '../lib/bulk-job';
import {OVERTIME_RULES_COMPARISON_JOB,type OvertimeRulesComparedDay,type OvertimeRulesPlan} from '../lib/overtime-rules-comparison';
import type {OvertimePatternCalculationRules} from '../lib/overtime-pattern-calculation-rules';
import {withAttendanceTenant} from './module-gate';
import {lockLeaveDependencyConfigurationTx} from './leave-dependency-lock';
import {enqueueBulkJobTx,listBulkJobsTx} from './bulk-job';
import {scheduleGroupDisplayName} from './schedule-group-controls';

/** `changed`: a setting, a pattern or the closed payroll months are no longer the ones the check read. */
export type OvertimeRulesRefusal='outside'|'alreadySwitched'|'nothingToSwitch'|'futureDate'|'payroll'|'notFinished'|'changed'|'differences'|'laterSetting'|'reason'|'choice';
export class OvertimeRulesSwitchRefused extends Error{
 constructor(readonly code:OvertimeRulesRefusal){super('Overtime rules switch-over refused: '+code);this.name='OvertimeRulesSwitchRefused';}
}
const refuse=(code:OvertimeRulesRefusal):never=>{throw new OvertimeRulesSwitchRefused(code);};
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_PATTERN_ROWS=2_000,SHOWN_EMPLOYEES=200;

/** A Schedule Group administrator of the company in the row: who may set its overtime (core/attendance-overtime-setting.ts).
 * The companies a person administers are read once per statement. */
export const scheduleGroupAdministratorSql=()=>sql<boolean>`((select app.attendance_policy_principal_current()) AND ${company.id} = any((select app.admin_company_ids())::uuid[]))`;
/** THE permission of the switch-over: a Schedule Group administrator of that company (owner, 22 December 2026). The check, its
 * report, accepting a difference and the switch all come through here; the database asks the same rule again on every row. */
export async function overtimeRulesAdministratorTx(tx:Tx,ctx:SessionContext,companyId:string):Promise<{id:string;name:string;currency:string}>{
 if(!ctx.userId||typeof companyId!=='string'||!UUID.test(companyId))return refuse('outside');
 const [row]=await tx.select({id:company.id,name:company.legalName,currency:company.currency}).from(company)
  .where(and(eq(company.id,companyId),eq(company.tenantId,ctx.tenantId),isNull(company.archivedAt),scheduleGroupAdministratorSql())).limit(1);
 return row??refuse('outside');
}

export type OvertimeRulesGroup={ruleId:string;name:string;revisionId:string;ordinal:number;effectiveFrom:string;policy:StoredAttendanceGroupPolicy};
export type OvertimeRulesSettings={groups:OvertimeRulesGroup[];
 /** Pay months ("YYYY-MM"), newest first: the last three with a closed run. */
 months:string[];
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
 if(assignments.length>MAX_PATTERN_ROWS)throw new Error('This company has more Overtime Pattern assignments than one check supports.');
 const closed=Array.from(await tx.execute<{period:string;stamp:string}>(sql`select b.pay_period as period,md5(string_agg(concat_ws(':',b.id,extract(epoch from b.closed_at)),',' order by b.id)) as stamp from payroll_batch b
  where b.tenant_id=${ctx.tenantId}::uuid and b.company_id=${p.companyId}::uuid and b.status='closed' and b.pay_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
   and b.pay_period<=${todayInKualaLumpur().slice(0,7)} group by b.pay_period order by b.pay_period desc limit 3`)),months=closed.map(row=>row.period);
 const live=[...new Map(assignments.filter(row=>row.live).map(row=>[row.version_id,{versionId:row.version_id,patternId:row.pattern_id,name:row.name,rules:row.rules}])).values()];
 const digest=createHash('sha256').update(JSON.stringify([p.companyId.toLowerCase(),p.effectiveFrom,closed.map(row=>[row.period,row.stamp]),groups.map(row=>[row.ruleId,row.revisionId]).sort(),
  assignments.map(row=>[row.id,row.version_id,row.stamp])])).digest('hex');
 return {groups,months,live,digest};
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
 daysUnavailable:number;amount:'same'|'different'|'unavailable';paidMinorUnits:number|null;proposedMinorUnits:number|null;days:OvertimeRulesComparedDay[];accepted:string|null};
export type OvertimeRulesSwitchView={company:{id:string;name:string;currency:string};/** Decimal places of the currency's minor unit. */minorScale:number;
 /** The earliest date a switch could start, and the one offered: the check's own while it still counts, else the next month's first day. */
 minimumDate:string;suggestedDate:string;switchedFrom:string|null;
 /** Schedule Groups whose setting still holds its own rules. None: nothing to check or switch. */
 groups:number;
 /** The person's own latest check of this company, while it runs or after it stopped without a report. */
 job:{id:string;state:BulkJobState;active:boolean;stepsDone:number;stepsTotal:number;error:string|null}|null;
 report:{id:string;effectiveFrom:string;months:string[];createdAt:string;plan:OvertimeRulesPlan;
  /** False once a setting, pattern or closed month changed, or the start date passed: run the check again. */
  current:boolean;employees:number;differing:number;open:number;days:number;rows:OvertimeRulesReportRow[]}|null};
/** The latest finished check of a company, the differences still to accept first. */
export async function overtimeRulesReportTx(tx:Tx,ctx:SessionContext,companyId:string){
 const c=overtimeRulesComparison;
 const [report]=await tx.select({id:c.id,effectiveFrom:c.effectiveFrom,months:c.months,settingsDigest:c.settingsDigest,plan:c.plan,createdAt:c.createdAt}).from(c)
  .where(and(eq(c.tenantId,ctx.tenantId),eq(c.companyId,companyId),sql`${c.completedAt} is not null`)).orderBy(desc(c.createdAt)).limit(1);
 if(!report)return null;
 const rows=Array.from(await tx.execute<{employment_id:string|null;paid:number;proposed:number;differs:boolean;unavailable:number;amount:'same'|'different'|'unavailable';days:OvertimeRulesComparedDay[]|null;
  accepted:string|null;name:string|null;code:string|null;paid_minor:string|null;proposed_minor:string|null;employees:number;differing:number;open:number;compared:number}>(sql`
  with line as (select l.employment_id,sum(l.paid_minutes)::int as paid,sum(l.proposed_minutes)::int as proposed,bool_or(l.differs) as differs,sum(l.days_unavailable)::int as unavailable,
    sum(l.days_compared)::int as compared,case when bool_or(l.amount_state='unavailable') then 'unavailable' when bool_or(l.amount_state='different') then 'different' else 'same' end as amount,count(*) as months
    from overtime_rules_comparison_line l where l.comparison_id=${report.id}::uuid group by l.employment_id),
  marked as (select line.*,a.reason as accepted from line left join overtime_rules_comparison_acceptance a on a.comparison_id=${report.id}::uuid and a.employment_id=line.employment_id),
  total as (select count(*)::int as employees,count(*) filter(where differs)::int as differing,count(*) filter(where differs and accepted is null)::int as open,coalesce(sum(compared),0)::int as compared from marked),
  shown as (select * from marked order by (differs and accepted is null) desc,differs desc,employment_id limit ${SHOWN_EMPLOYEES})
  select s.employment_id,s.paid,s.proposed,s.differs,s.unavailable,s.amount,s.accepted,p.full_name as name,e.employee_code as code,m.paid_minor::text as paid_minor,m.proposed_minor::text as proposed_minor,
   (select jsonb_agg(d.value order by d.value->>'date') from overtime_rules_comparison_line l cross join lateral jsonb_array_elements(l.days) d where l.comparison_id=${report.id}::uuid and l.employment_id=s.employment_id) as days,
   t.employees,t.differing,t.open,t.compared
  from total t left join shown s on true left join employment e on e.id=s.employment_id left join person p on p.id=e.person_id
  left join lateral (select sum(q.paid_minor_units) as paid_minor,sum(q.proposed_minor_units) as proposed_minor from overtime_rules_comparison_amount q
   where q.comparison_id=${report.id}::uuid and q.employment_id=s.employment_id having count(*)=s.months) m on true
  order by (s.differs and s.accepted is null) desc,s.differs desc,e.employee_code,s.employment_id`));
 const total=rows[0];
 return {...report,employees:total?.employees??0,differing:total?.differing??0,open:total?.open??0,days:total?.compared??0,
  rows:rows.filter(row=>row.employment_id!==null).map((row):OvertimeRulesReportRow=>({employmentId:row.employment_id!,name:row.name,code:row.code,paidMinutes:row.paid,proposedMinutes:row.proposed,
   differs:row.differs,daysUnavailable:row.unavailable,amount:row.amount,paidMinorUnits:row.paid_minor===null?null:Number(row.paid_minor),
   proposedMinorUnits:row.proposed_minor===null?null:Number(row.proposed_minor),days:row.days??[],accepted:row.accepted}))};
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
   report:report?{id:report.id,effectiveFrom:report.effectiveFrom,months:report.months.map(month=>month.slice(0,7)),createdAt:report.createdAt.toISOString(),plan:report.plan,
    current,employees:report.employees,differing:report.differing,open:report.open,days:report.days,rows:report.rows}:null};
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
async function finishedReportTx(tx:Tx,ctx:SessionContext,p:{companyId:string;comparisonId:string}){
 const c=overtimeRulesComparison;
 if(typeof p.comparisonId!=='string'||!UUID.test(p.comparisonId))return refuse('notFinished');
 const [report]=await tx.select({id:c.id,effectiveFrom:c.effectiveFrom,settingsDigest:c.settingsDigest,completedAt:c.completedAt}).from(c)
  .where(and(eq(c.id,p.comparisonId),eq(c.tenantId,ctx.tenantId),eq(c.companyId,p.companyId))).limit(1);
 return report?.completedAt?report:refuse('notFinished');
}

/** The switch. Refused unless a finished check of this company, for this future start date, still matches the company's settings
 * and every difference is zero or accepted. It writes the switch row and one version-2 revision per Schedule Group that
 * still holds its own rules, all from the same date, in one transaction. */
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
  const l=overtimeRulesComparisonLine,a=overtimeRulesComparisonAcceptance;
  const [open]=await tx.select({id:l.employmentId}).from(l).leftJoin(a,and(eq(a.comparisonId,l.comparisonId),eq(a.employmentId,l.employmentId)))
   .where(and(eq(l.comparisonId,report.id),eq(l.differs,true),isNull(a.employmentId))).limit(1);
  if(open)refuse('differences');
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
