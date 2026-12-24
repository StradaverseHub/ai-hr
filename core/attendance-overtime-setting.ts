/** 2f803985 — Schedule Group › Overtime › Overtime Setting: the reader and the one writer.
 *
 * The setting is the dated group policy (core/attendance-group-policy.ts, ADR-0134). Saving appends ONE
 * revision per company that uses the group, starting tomorrow, in one transaction, with set-based statements
 * only, however many companies the administrator covers (70+ in a real group). Nothing earlier than the start
 * date is recalculated; no clocking, lateness or payroll record changes. Payroll receives the figures
 * through the existing policy execution and financial replay owners; no figure here is money.
 *
 * 94b2edd0 — it writes version 2 only: the calculation rules belong to each Overtime Pattern. A company that still holds its
 * own rules is shown as saved and is never written here; core/overtime-rules-switch.ts switches it over. A company whose
 * next change is already scheduled keeps it: a save neither replaces nor jumps past a later start.
 *
 * Auto is saved only where an Overtime Pattern can work the overtime out (one with Calculation Rules, active on the start
 * date): without one, every day of that company would be held. A company that uses the group and has none refuses the whole
 * save; a group nobody uses yet is prepared for the companies that have one, and the others are named.
 *
 * e51a0471 — Limitation of Overtime Work: the setting may hold a monthly maximum of working-day overtime and the Pay Item that
 * takes the hours above it. The item is checked here for every company the save writes, by the owner Payroll posts with
 * (packs/payroll/overtime-excess-pay-items.ts); the split itself is Payroll's (packs/payroll/overtime-limit.ts). */
import {createHash} from 'node:crypto';
import {and,asc,desc,eq,inArray,isNull,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../db/client';
import {withAttendanceTenant} from './module-gate';
import {lockLeaveDependencyConfigurationTx} from './leave-dependency-lock';
import {attendanceGroupPolicyRevision,attendanceRule,company,overtimePatternVersion} from '../db/schema';
import {actorOf,appendEvents} from '../db/events';
import {todayInKualaLumpur} from '../lib/hr-date';
import {ATTENDANCE_POLICY_DAY_CLASSES,validateStoredAttendanceGroupPolicy,type AttendancePolicyDayClass,type StoredAttendanceGroupPolicy} from '../lib/attendance-group-policy';
import {scheduleOvertimeOwnRules,scheduleOvertimeSettingFromPolicy,scheduleOvertimeSettingPolicy,type ScheduleOvertimeSetting} from '../lib/schedule-overtime-setting';
import type {OvertimePatternCalculationRules} from '../lib/overtime-pattern-calculation-rules';
import {overtimeUuid} from '../lib/overtime-pattern-schema';
import {overtimeExcessPayItemsTx} from '../packs/payroll/service';

const MAX_COMPANIES=500;
export type ScheduleOvertimeCompany={id:string;name:string};
export type ScheduleOvertimeScheduled=ScheduleOvertimeCompany&{effectiveFrom:string};
/** A setting that still holds its own calculation rules, as saved, with the companies that share it. Read-only. */
export type ScheduleOvertimeOwnSetting={setting:ScheduleOvertimeSetting;rules:OvertimePatternCalculationRules;
 patternNames:Record<AttendancePolicyDayClass,string|null>;companies:ScheduleOvertimeScheduled[]};
export type ScheduleOvertimeExcessPayItem={id:string;code:string;name:string;fits:boolean};
export type ScheduleOvertimeSettingView={
 /** The administrator's companies that use the group and keep their setting in this form: switched over, or none saved yet. */
 companies:ScheduleOvertimeCompany[];
 /** The most recently saved revision among them, reopened exactly as saved. */
 saved:{setting:ScheduleOvertimeSetting;effectiveFrom:string;companyIds:string[];
  /** Companies whose latest saved setting differs from the one shown, or that have none. */
  differingCompanyIds:string[]}|null;
 /** The day a save starts: tomorrow. */
 startsOn:string;
 /** Companies whose next change already starts on or after that day. A save leaves them as they are. */
 scheduled:ScheduleOvertimeScheduled[];
 /** Of the companies a save would write, those with no active Overtime Pattern that carries Calculation Rules: Auto is refused
  * while one of them uses the group, and leaves them out while nobody does (`used`). */
 withoutPattern:ScheduleOvertimeCompany[];
 /** At least one of the administrator's companies uses the group. */
 used:boolean;
 /** Companies not switched over yet, one entry per distinct setting. */
 own:ScheduleOvertimeOwnSetting[];
 /** The Pay Items that may take the overtime above a monthly maximum, by code. `fits` is false for one that is not set up for
  * every company the save writes, and for the saved one when it stopped fitting: shown, never selectable. */
 excessPayItems:ScheduleOvertimeExcessPayItem[];
 /** Optimistic concurrency over the companies a save covers and every company's latest ordinal for this group. */
 token:string;
};
const nextDay=(date:string)=>new Date(Date.parse(date+'T00:00:00Z')+86_400_000).toISOString().slice(0,10);
type Latest={companyId:string;ordinal:number;effectiveFrom:string;policy:StoredAttendanceGroupPolicy;createdAt:Date};
function historyToken(rows:readonly Latest[],companyIds:readonly string[],covered:readonly string[]){
 const latest=new Map(rows.map(row=>[row.companyId,row.ordinal]));
 return createHash('sha256').update([...companyIds].sort().map(id=>`${id}:${latest.get(id)??0}`).join('|')+'#'+[...covered].sort().join('|')).digest('hex');
}
/** A Schedule Group administrator of the company in the row: who may set its overtime, and who may switch it over
 * (core/overtime-rules-switch.ts overtimeRulesAdministratorTx). */
export const scheduleGroupAdministratorSql=()=>sql<boolean>`(app.attendance_policy_principal_current() AND app.is_admin_for(${company.id}))`;
async function adminCompaniesTx(tx:Tx,ctx:SessionContext):Promise<ScheduleOvertimeCompany[]>{
 const rows=await tx.select({id:company.id,name:company.legalName}).from(company)
  .where(and(eq(company.tenantId,ctx.tenantId),isNull(company.archivedAt),scheduleGroupAdministratorSql()))
  .orderBy(asc(company.legalName),asc(company.id)).limit(MAX_COMPANIES+1);
 if(rows.length>MAX_COMPANIES)throw new Error('Your administrator scope exceeds the supported company count for one save.');
 return rows;
}
/** The latest revision of this group for each listed company, in ONE statement. */
async function latestRevisionsTx(tx:Tx,ctx:SessionContext,ruleId:string,companyIds:readonly string[]):Promise<Latest[]>{
 if(!companyIds.length)return [];
 const rows=await tx.selectDistinctOn([attendanceGroupPolicyRevision.companyId],{companyId:attendanceGroupPolicyRevision.companyId,
  ordinal:attendanceGroupPolicyRevision.ordinal,effectiveFrom:attendanceGroupPolicyRevision.effectiveFrom,
  policy:attendanceGroupPolicyRevision.policy,createdAt:attendanceGroupPolicyRevision.createdAt})
  .from(attendanceGroupPolicyRevision).where(and(eq(attendanceGroupPolicyRevision.tenantId,ctx.tenantId),
   eq(attendanceGroupPolicyRevision.ruleId,ruleId),inArray(attendanceGroupPolicyRevision.companyId,[...companyIds])))
  .orderBy(attendanceGroupPolicyRevision.companyId,desc(attendanceGroupPolicyRevision.ordinal));
 return rows.map(row=>({...row,policy:validateStoredAttendanceGroupPolicy(row.policy,4320)}));
}
/** Companies with a current employee in the group: their own Schedule Group, or none and a shift of this group, as their default,
 * their arrangement or on the roster from today (or, for the Standard group, no group at all). The day's group comes from the
 * rostered shift, so a company can use the group through the roster alone. One statement; the roster is read by employee and
 * date (roster_assignment_emp_date_uq). The companies are an array and not a join: as a join, the access rule of employment is
 * asked of every employee of the tenant before the company is looked at. */
async function employingCompaniesTx(tx:Tx,ctx:SessionContext,ruleId:string,companyIds:readonly string[]):Promise<Set<string>>{
 if(!companyIds.length)return new Set();
 const today=todayInKualaLumpur();
 const rows=await tx.execute<{id:string}>(sql`select distinct e.company_id::text as id from employment e
  where e.tenant_id=${ctx.tenantId}::uuid and e.company_id=any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(companyIds)}::jsonb)))
   and (e.terminated_on is null or e.terminated_on>=${today}::date)
   and (e.attendance_rule_id=${ruleId}::uuid or (e.attendance_rule_id is null and (
     exists(select 1 from attendance_rule d where d.id=${ruleId}::uuid and d.is_default)
     or exists(select 1 from shift s where s.id=e.default_shift_id and s.rule_id=${ruleId}::uuid)
     or exists(select 1 from employment_shift_arrangement a join shift s on s.id=a.shift_id where a.employment_id=e.id and a.superseded_at is null and s.rule_id=${ruleId}::uuid)
     or exists(select 1 from roster_assignment ra join shift s on s.id=ra.shift_id where ra.tenant_id=e.tenant_id and ra.employment_id=e.id and ra.shift_date>=${today}::date and s.rule_id=${ruleId}::uuid))))`);
 return new Set(Array.from(rows,row=>row.id));
}
/** Of the listed companies, those with a pattern that could work out overtime on the date: active, assigned and with its
 * Calculation Rules saved. Whether it reaches an employee is decided by its Eligibility on the day. One statement, in steps: the
 * access rules of these tables look through every company of a pattern, so each pattern is asked once and not once per company.
 * The value says whether each of those patterns also states the minutes of one day (e51a0471: an item priced by the day needs it). */
async function companiesWithRulesTx(tx:Tx,ctx:SessionContext,companyIds:readonly string[],date:string):Promise<Map<string,{dayLength:boolean}>>{
 if(!companyIds.length)return new Map();
 const rows=await tx.execute<{id:string;dayLength:boolean}>(sql`with co as materialized (select c.version_id,c.company_id from overtime_pattern_version_company c where c.tenant_id=${ctx.tenantId}::uuid
    and c.company_id=any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(companyIds)}::jsonb)))),
  named as materialized (select v.id,v.pattern_id,v.definition->>'dayMinutes' is not null as day_length from overtime_pattern_version v where v.tenant_id=${ctx.tenantId}::uuid and v.id=any(array(select distinct version_id from co))
    and v.kind='formula' and v.activated_at is not null and v.definition ? 'calculationRules'),
  live as materialized (select n.id,n.day_length from named n where exists(select 1 from overtime_pattern p where p.id=n.pattern_id and p.archived_at is null)
    and exists(select 1 from overtime_pattern_assignment a where a.version_id=n.id and a.superseded_at is null and a.valid_from<=${date}::date and (a.valid_to is null or a.valid_to>${date}::date))
    and (select st.state from overtime_pattern_version_state st where st.version_id=n.id and st.effective_from<=${date}::date order by st.effective_from desc,st.sequence desc limit 1)='active')
  select co.company_id::text as id,bool_and(live.day_length) as "dayLength" from co join live on live.id=co.version_id group by co.company_id`);
 return new Map(Array.from(rows,row=>[row.id,{dayLength:row.dayLength}]));
}
/** The companies a save covers, and what each of the others is waiting for. */
type Coverage={used:boolean;latest:Latest[];byCompany:Map<string,Latest>;own:Latest[];companies:ScheduleOvertimeCompany[];scheduled:ScheduleOvertimeScheduled[];token:string};
async function coverageTx(tx:Tx,ctx:SessionContext,ruleId:string|null,administered:readonly ScheduleOvertimeCompany[],startsOn:string):Promise<Coverage>{
 const ids=administered.map(row=>row.id);
 const latest=ruleId?await latestRevisionsTx(tx,ctx,ruleId,ids):[],byCompany=new Map(latest.map(row=>[row.companyId,row]));
 const employing=ruleId?await employingCompaniesTx(tx,ctx,ruleId,ids):new Set<string>();
 const used=administered.filter(row=>byCompany.has(row.id)||employing.has(row.id));
 // A group nobody uses yet is prepared for every company the person administers.
 const companies=(used.length?used:administered).filter(row=>byCompany.get(row.id)?.policy.version!==1);
 const scheduled=companies.flatMap(row=>{const from=byCompany.get(row.id)?.effectiveFrom;return from&&from>=startsOn?[{...row,effectiveFrom:from}]:[];});
 return {used:used.length>0,latest,byCompany,own:latest.filter(row=>row.policy.version===1),companies:[...companies],scheduled,token:historyToken(latest,ids,companies.map(row=>row.id))};
}

export async function scheduleGroupOvertimeSettingTx(tx:Tx,ctx:SessionContext,p:{ruleId:string|null}):Promise<ScheduleOvertimeSettingView>{
 const ruleId=p.ruleId===null?null:overtimeUuid(p.ruleId,'ruleId').toLowerCase(),startsOn=nextDay(todayInKualaLumpur());
 const administered=await adminCompaniesTx(tx,ctx),names=new Map(administered.map(row=>[row.id,row.name]));
 const coverage=await coverageTx(tx,ctx,ruleId,administered,startsOn),later=new Set(coverage.scheduled.map(row=>row.id)),covered=coverage.companies.map(row=>row.id);
 const ready=await companiesWithRulesTx(tx,ctx,covered,startsOn);
 const mine=coverage.latest.filter(row=>row.policy.version===2);
 const shown=mine.reduce<Latest|null>((a,b)=>!a||b.createdAt>a.createdAt?b:a,null);
 const same=(a:Latest,b:Latest)=>JSON.stringify(scheduleOvertimeSettingFromPolicy(a.policy))===JSON.stringify(scheduleOvertimeSettingFromPolicy(b.policy));
 const matching=shown?mine.filter(row=>same(row,shown)).map(row=>row.companyId):[];
 const savedItem=shown?.policy.overtime.monthlyLimit?.excessPayItemId,written=covered.filter(id=>!later.has(id)),asked=written.length?written:covered;
 const items=await overtimeExcessPayItemsTx(tx,ctx,{companyIds:asked,itemIds:savedItem?[savedItem]:[],offered:true});
 return {companies:coverage.companies,startsOn,scheduled:coverage.scheduled,used:coverage.used,withoutPattern:coverage.companies.filter(row=>!later.has(row.id)&&!ready.has(row.id)),token:coverage.token,
  // An item that prices no overtime anywhere is not a choice; one that fits only some of the companies is, for a reader who wonders where it is.
  excessPayItems:items.filter(item=>item.id===savedItem||item.unfitCompanyIds.length<asked.length).map(item=>({id:item.id,code:item.code,name:item.name,fits:item.unfitCompanyIds.length===0})),
  saved:shown?{setting:scheduleOvertimeSettingFromPolicy(shown.policy),effectiveFrom:shown.effectiveFrom,companyIds:matching,differingCompanyIds:covered.filter(id=>!matching.includes(id))}:null,
  own:await ownSettingsTx(tx,ctx,coverage.own,names)};
}
async function ownSettingsTx(tx:Tx,ctx:SessionContext,rows:readonly Latest[],names:ReadonlyMap<string,string>):Promise<ScheduleOvertimeOwnSetting[]>{
 const held=rows.flatMap(row=>row.policy.version===1?[{row,setting:scheduleOvertimeSettingFromPolicy(row.policy),...scheduleOvertimeOwnRules(row.policy)}]:[]);
 if(!held.length)return [];
 const ids=[...new Set(held.flatMap(item=>Object.values(item.patternVersionIds).filter((id):id is string=>!!id)))];
 const patterns=new Map((ids.length?await tx.select({id:overtimePatternVersion.id,name:overtimePatternVersion.name}).from(overtimePatternVersion)
  .where(and(eq(overtimePatternVersion.tenantId,ctx.tenantId),inArray(overtimePatternVersion.id,ids))):[]).map(row=>[row.id,row.name]));
 const groups=new Map<string,ScheduleOvertimeOwnSetting>();
 for(const {row,setting,rules,patternVersionIds} of held){
  const key=JSON.stringify([setting,rules,patternVersionIds]);
  const group=groups.get(key)??{setting,rules,companies:[],patternNames:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(day=>[day,patternVersionIds[day]?patterns.get(patternVersionIds[day]!)??null:null])) as ScheduleOvertimeOwnSetting['patternNames']};
  group.companies.push({id:row.companyId,name:names.get(row.companyId)??'',effectiveFrom:row.effectiveFrom});groups.set(key,group);
 }
 for(const group of groups.values())group.companies.sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
 return [...groups.values()].sort((a,b)=>b.companies.length-a.companies.length||a.companies[0].name.localeCompare(b.companies[0].name));
}
export function scheduleGroupOvertimeSetting(ctx:SessionContext,p:{ruleId:string|null}):Promise<ScheduleOvertimeSettingView>{
 return withAttendanceTenant(ctx,tx=>scheduleGroupOvertimeSettingTx(tx,ctx,p));
}

export type ScheduleOvertimeSettingSaveResult={effectiveFrom:string;revisions:{companyId:string;id:string;ordinal:number}[];
 /** Companies left as they are, because a change of theirs is already scheduled. */
 scheduled:ScheduleOvertimeScheduled[];
 /** Auto on a group nobody uses yet: the companies left out, because no active pattern of theirs has Calculation Rules. */
 notCovered:ScheduleOvertimeCompany[]};
/** Auto refused: these companies have no active Overtime Pattern with Calculation Rules on the start date. */
export class ScheduleOvertimePatternMissing extends Error{
 constructor(readonly companies:ScheduleOvertimeCompany[]){
  super('Auto needs an active Overtime Pattern with Calculation Rules. Missing for: '+companies.map(row=>row.name).join(', '));this.name='ScheduleOvertimePatternMissing';}
}
/** The Pay Item chosen for the overtime above the monthly maximum cannot take it for these companies. `dayLength`: it is priced
 * by the day, and an Overtime Pattern of theirs does not say how many minutes one day has. */
export class ScheduleOvertimeExcessItemUnfit extends Error{
 constructor(readonly item:{code:string;name:string}|null,readonly companies:ScheduleOvertimeCompany[],readonly dayLength=false){
  super(`The pay item for overtime above the monthly maximum${item?` (${item.code} ${item.name})`:''} cannot be used${companies.length?' for: '+companies.map(row=>row.name).join(', '):''}.`);this.name='ScheduleOvertimeExcessItemUnfit';}
}
/** Writes the Overtime Setting of one Schedule Group for every company of the administrator that uses it, from tomorrow.
 * A caller-owned transaction (Add Schedule Group) composes this after creating the group. */
export async function saveScheduleGroupOvertimeSetting(ctx:SessionContext,p:{ruleId:string;setting:ScheduleOvertimeSetting;expectedToken:string;reason:string},existingTx?:Tx):Promise<ScheduleOvertimeSettingSaveResult>{
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
 if(!ctx.userId)throw new Error('Sign in again before saving the Overtime Setting.');
 const ruleId=overtimeUuid(p.ruleId,'ruleId').toLowerCase();
 const reason=typeof p.reason==='string'?p.reason.trim():'';
 if(!reason||reason.length>500)throw new Error('Provide a reason for the Overtime Setting change.');
 const effectiveFrom=nextDay(todayInKualaLumpur());
 const write=async(tx:Tx):Promise<ScheduleOvertimeSettingSaveResult>=>{
  // Same ordering as the single-company policy writer: Access/profile barrier, scope recheck after
  // waiting, then the central overtime configuration and leave-dependency locks.
  await tx.execute(sql`select app.access_profile_policy_write_lock()`);
  const administered=await adminCompaniesTx(tx,ctx);
  if(!administered.length)throw new Error('No company is in your administrator scope.');
  await tx.execute(sql`select app.lock_overtime_configuration(${ctx.tenantId}::uuid)`);
  await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
  const [rule]=await tx.select({id:attendanceRule.id,late:attendanceRule.lateGracePeriodMinutes,early:attendanceRule.earlyGracePeriodMinutes})
   .from(attendanceRule).where(and(eq(attendanceRule.id,ruleId),eq(attendanceRule.tenantId,ctx.tenantId))).limit(1);
  if(!rule)throw new Error('This Schedule Group is unavailable.');
  const {token,used,byCompany,companies,scheduled}=await coverageTx(tx,ctx,ruleId,administered,effectiveFrom);
  if(token!==p.expectedToken)throw new Error('The Overtime Setting changed since this page opened. Reload the Schedule Group and save again.');
  if(!companies.length)throw new Error('Switch a company over before changing its Overtime Setting. Its saved setting still holds its own calculation rules.');
  const later=new Set(scheduled.map(row=>row.id)),open=companies.filter(row=>!later.has(row.id));
  if(!open.length)throw new Error('A change of the Overtime Setting is already scheduled. Save the next change once it has started.');
  const limit=p.setting.monthlyLimit,[excess]=limit?await overtimeExcessPayItemsTx(tx,ctx,{companyIds:open.map(row=>row.id),itemIds:[limit.excessPayItemId]}):[];
  const byDay=excess?.pricing?.kind==='rate'&&excess.pricing.unit==='days';
  const withRules=p.setting.approval==='auto'||byDay?await companiesWithRulesTx(tx,ctx,open.map(row=>row.id),effectiveFrom):null,ready=p.setting.approval==='auto'?withRules:null;
  const notCovered=ready?open.filter(row=>!ready.has(row.id)):[],targets=open.filter(row=>!notCovered.includes(row));
  if(notCovered.length&&(used||!targets.length))throw new ScheduleOvertimePatternMissing(notCovered);
  if(limit){
   const unfit=targets.filter(row=>!excess||excess.unfitCompanyIds.includes(row.id));
   if(unfit.length)throw new ScheduleOvertimeExcessItemUnfit(excess??null,unfit);
   const noLength=byDay?targets.filter(row=>withRules!.get(row.id)?.dayLength===false):[];
   if(noLength.length)throw new ScheduleOvertimeExcessItemUnfit(excess,noLength,true);
  }
  const rows=targets.map(({id:companyId})=>{const previous=byCompany.get(companyId)??null;
   return {tenantId:ctx.tenantId,companyId,ruleId,ordinal:(previous?.ordinal??0)+1,effectiveFrom,reason,createdByUserId:ctx.userId!,
    policy:scheduleOvertimeSettingPolicy(p.setting,{previous:previous?.policy??null,lateGraceMinutes:rule.late,earlyGraceMinutes:rule.early}) as StoredAttendanceGroupPolicy};});
  // One statement for every company. The activation-epoch trigger stamps each row in the same insert.
  const saved=await tx.insert(attendanceGroupPolicyRevision).values(rows).returning({id:attendanceGroupPolicyRevision.id,
   companyId:attendanceGroupPolicyRevision.companyId,ordinal:attendanceGroupPolicyRevision.ordinal});
  if(saved.length!==rows.length)throw new Error('The Overtime Setting was not saved for every company.');
  const byId=new Map(rows.map(row=>[row.companyId,row]));
  await appendEvents(tx,saved.map(row=>({tenantId:ctx.tenantId,aggregateType:'attendance-rule',aggregateId:ruleId,
   eventType:'attendance-rule.policy.scheduled',actor:actorOf(ctx),payload:{versionId:row.id,companyId:row.companyId,
    previousOrdinal:row.ordinal-1,ordinal:row.ordinal,effectiveFrom,reason,policy:byId.get(row.companyId)!.policy,source:'scheduleGroupOvertimeSetting'}})));
  return {effectiveFrom,revisions:saved.map(row=>({...row})).sort((a,b)=>a.companyId.localeCompare(b.companyId)),scheduled,notCovered};
 };
 return existingTx?write(existingTx):withAttendanceTenant(ctx,write);
}
