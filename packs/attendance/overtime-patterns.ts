import {attendancePolicyLatenessAfterOffset,attendancePolicyMinuteDeduction} from './policy-duration';
import type {OvertimeDeductionFigures} from '../../lib/overtime-minute-deduction';
import { organisationChoiceLabels } from '../../lib/organisation-choice-label';
import {attendancePolicySourceReservationCoverage} from './policy-source-reservation-coverage';
import {isDeepStrictEqual} from 'node:util';
import {attendancePolicyFinancialContract,attendancePolicyFinancialDurationContract,recordedAttendancePolicyFinancialContractMatches,type PolicyFinancialContract,type PolicyFinancialDurationContract} from './policy-financial-contract';
import {attendancePolicyCapturedCoverageProposal} from './policy-captured-coverage';
import {attendancePolicyApprovedPlanQuantity} from './policy-approved-plan-quantity';
import {attendancePolicyCashReplay} from './policy-cash-replay';
import {attendancePolicyPricingProposal} from './policy-pricing-proposal';
import {attendancePolicyDurationReplay,attendancePolicyRecordedApprovalStatus,attendancePolicyIndependentSource} from './policy-duration-replay';
import {materializeAttendancePolicyProposalParts,recordedAttendancePolicyProposalPartsMatch} from './policy-proposal-parts';
import type {PolicyExecutionProposal} from './policy-execution-proposal';
import type {PolicyFormulaInput} from './policy-formula-input';
import type {PolicyApprovalInput} from './policy-approval-input';
import type {PolicyWorkInput} from './policy-work-input';
import type {PolicyClockMeasurements} from './policy-clock-measurements';
import { payComponentReferenceStamp } from '../../lib/pay-component-contract';
/** OT configuration/storage owner. No Attendance, Payroll or TOIL implementation import: parent
 * binds the canonical input reader once; the pure owner alone resolves/evaluates definitions. */
import {createHash,randomUUID} from 'node:crypto';
import {lockLeaveDependencyConfigurationTx,LeaveDependencyUnavailable} from '../../core/leave-dependency-lock';
import {and,asc,desc,eq,gt,gte,inArray,isNull,isNotNull,lt,lte,or,sql,type SQL} from 'drizzle-orm';
import {type SessionContext,type Tx} from '../../db/client';
import {actorOf,appendEvent,appendEvents} from '../../db/events';
import * as s from '../../db/schema';
import {assertModuleGate,withAttendanceTenant} from '../../core/module-gate';
import {provenCompanyDatesTx} from '../../core/employment-company';
import {hasRecordedAttendanceGroupPolicyTx,resolveRecordedAttendanceGroupPolicyFromDayTx} from './policy-selection';
import type {ResolvedAttendanceGroupPolicy} from '../../core/attendance-group-policy';
import type {AttendancePolicyExecutionContext} from '../../core/attendance';
import type {RecordedPolicyClockSource} from './policy-clock-input';
import type {PolicyRawClockReplay} from './policy-clock-replay';
import {validateEffectiveAttendanceGroupPolicy} from '../../lib/attendance-group-policy';
import {labelUsableByCompany,visibleLabelIdsCondition} from '../../core/system-labels';
import {parsePlannedEligibility,plannedEligibilityTargets,plannedEligibilityFromAssignments,selectionOnlyCriteria,OVERTIME_ELIGIBILITY_FIELDS,type OvertimePlannedEligibility,type OvertimeEligibilityCriteria,type OvertimeEligibilityField} from '../../lib/overtime-pattern-eligibility';
import {uuidArrayParam} from '../../db/sql-arrays';
import {overtimeStarter,overtimeStarterSeed,readOvertimeStarterSeed,type OvertimeStarterKey} from '../../lib/overtime-pattern-starters';
import {LIST_COUNT_CAP,cappedTotal,type ListTotal} from '../../lib/pagination';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {isCalendarDate} from '../../lib/calendar-date';
import {currencyMinorScale} from '../../lib/currencies';
import {PERSONNEL_EMPLOYMENT_TYPES} from '../../lib/personnel-choice-vocabulary';
import {validateOvertimePattern,validateOvertimePatternDraft,analyzeOvertimePattern,validateOvertimeAssignmentTarget} from '../../lib/overtime-pattern-schema';
import {resolveOvertimePattern,evaluateOvertimePattern,evaluateOvertimePatternDuration} from '../../lib/overtime-pattern-evaluate';
import {overtimeDayTypes,overtimeDayTypesOverlap} from '../../lib/overtime-pattern-guided';
import {overtimeDurationProofInput} from '../../lib/overtime-duration-input';
import {overtimeFormulaAvailableSql,overtimePayItemFits,overtimePayItemPricing,overtimePayItemQuantityUnit,type PayRule} from '../payroll/service';
import {OVERTIME_LIMITS,OvertimePatternError,overtimeQuantityPattern,type OvertimePattern,type OvertimeAssignmentTarget,type OvertimeCandidate,type OvertimeFacts,type OvertimeInput,type OvertimeEvaluation,type OvertimeDurationEvaluation,type OvertimeField,type OvertimeResolution,type OvertimeIssue,type OvertimeQuantity} from '../../lib/overtime-pattern-model';

/** companyIds may be empty for a draft (board 4197534a: Save Draft needs only the Code and Name); activation needs them. */
export type OvertimePatternDraft={code:string;creationCompanyId:string;name:string;description?:string;companyIds:string[];definition:OvertimePattern;plannedEligibility?:unknown};
export type OvertimePatternStatus='draft'|'active'|'inactive'|'archived';
export type OvertimePatternVersionView=typeof s.overtimePatternVersion.$inferSelect & {companyIds:string[];status:OvertimePatternStatus;effectiveFrom:string|null;states:(typeof s.overtimePatternVersionState.$inferSelect)[];plannedEligibility?:unknown};
/** One listing row, read in one set-based statement (board 4197534a). Status is the pattern's: its live (most recently
 * activated) version's state today, 'scheduled' when that activation starts later, otherwise 'draft'. */
export type OvertimePatternListStatus=OvertimePatternStatus|'scheduled';
export type OvertimePatternListItem={id:string;kind:'formula'|'legacy';code:string|null;legacyRuleId:string|null;revision:number;archived:boolean;name:string|null;
 latestVersionId:string|null;latestDraft:boolean;liveVersionId:string|null;liveFrom:string|null;status:OvertimePatternListStatus;pendingDraft:boolean;
 companyCount:number;companyIds:string[];companyNames:string[];writable:boolean};
export type OvertimePatternDetail={pattern:typeof s.overtimePattern.$inferSelect;versions:OvertimePatternVersionView[];assignments:(typeof s.overtimePatternAssignment.$inferSelect)[];writable:boolean};
export type OvertimeSetupOption={id:string;label:string};
/** Board 948d1662 (amended by b6acf424 and c6abbfa9): a payable earning Pay Item an Overtime Settings range may post to —
 * `pricedBy` is how Payroll prices its quantity (by hours, by days, 'formula': an Overtime-category Formula ID item with an
 * available saved formula, which receives the range's own unit; or null: no rate set, which activation refuses), with the
 * companies it applies to (null = every company). The screen offers the items whose Payroll Category is Overtime
 * (`overtimeCategory`); the others are returned only so a saved mapping keeps its name and is flagged. */
export type OvertimeSetupPayItem={id:string;label:string;pricedBy:'hours'|'days'|'formula'|null;overtimeCategory:boolean;appliedCompanyIds:string[]|null};
export type OvertimePatternSetup={companies:{id:string;name:string;currency:string;minorScale:number}[];employees:{id:string;companyId:string;employeeCode:string|null;name:string}[];employeeNextCursor:string|null;earningItems:OvertimeSetupOption[];payItems:OvertimeSetupPayItem[];choices:Partial<Record<OvertimeField,OvertimeSetupOption[]>>;readerLimitations:string[]};
type DistributiveInput<T>=T extends OvertimeInput?Omit<T,'mode'|'patternVersionId'|'assignmentId'>:never;
export type CanonicalOvertimeInput=DistributiveInput<OvertimeInput>;
export type CanonicalOvertimeSnapshot={input:CanonicalOvertimeInput;resolvedLegacyRuleId:string|null;referenceDigest:string;attendanceGroupPolicy?:ResolvedAttendanceGroupPolicy;policyExecutionContext?:AttendancePolicyExecutionContext;policyClockSource?:RecordedPolicyClockSource;policyClockMeasurements?:PolicyClockMeasurements;policyWorkInput?:PolicyWorkInput;policyApprovalInput?:PolicyApprovalInput;policyFormulaInput?:PolicyFormulaInput;policyPricingFacts?:Record<string,Pick<OvertimeFacts,'basicSalary'|'calculationBase'>>;policyMoneyScope?:'identicalDefinitions'|'datedRateExpressions'|'datedFormulaRules';policyPlanQuantityScope?:'approvedPlanWithIndependentWorkedDay';policyDurationFormulaInput?:import('./policy-formula-source').PolicyDurationFormulaInput;policyExecutionProposal?:PolicyExecutionProposal;policyClockReview?:PolicyRawClockReplay;policyRawEffectSource?:import('./policy-manual-duration').PolicyRawEffectSource};
export type CanonicalOvertimeReader=(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string})=>Promise<CanonicalOvertimeSnapshot>;
declare const preparedBrand:unique symbol;
export type PreparedOvertimeCalculation={readonly [preparedBrand]:true};
/** A plain, translatable explanation the screen can show (reason key + values), never raw database text. */
export type OvertimeRefusalDetail={reason:string;values?:Record<string,string|number>;issues?:OvertimeIssue[]};
export class OvertimeOwnerError extends Error{constructor(readonly code:'permission'|'stale'|'invalid'|'unavailable'|'conflict'|'closed'|'limit'|'busy',message:string,readonly detail?:OvertimeRefusalDetail){super(message);this.name='OvertimeOwnerError';}}
function fail(code:OvertimeOwnerError['code'],message:string,detail?:OvertimeRefusalDetail):never{throw new OvertimeOwnerError(code,message,detail);}
const json=(value:unknown)=>JSON.parse(JSON.stringify(value)) as Record<string,unknown>;
const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>[key,canonical(v)])):value;
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const uuid=(id:string)=>{if(typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))fail('invalid','Choose a valid record.');return id;};
const date=(value:string)=>{if(!isCalendarDate(value))fail('invalid','Choose a valid calendar date.');return value;};
const text=(value:string,max:number)=>{if(typeof value!=='string'||!value.trim()||value.trim().length>max)fail('invalid','Enter a value within the supported length.');return value.trim();};
const reason=(value:string)=>text(value,500);
const bounded=<T>(rows:T[],max:number)=>{if(rows.length>max)fail('limit','Narrow the selection; the supported result bound was exceeded.');return rows;};
const gate=(ctx:SessionContext)=>assertModuleGate(ctx,'attendance');
async function event(tx:Tx,ctx:SessionContext,id:string,name:string,payload:unknown,employmentId?:string){await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'overtime-pattern',aggregateId:id,eventType:'overtime.'+name,actor:actorOf(ctx),subjectEmploymentId:employmentId,payload});}
// Overtime definitions feed time-off-in-lieu credits, so configuration writers also join the leave-dependency
// configuration lock (owner decision, 28 Oct 2026). The waiting overtime lock comes first; the leave lock never
// waits, so a leave command holding it makes this save refuse as busy instead of deadlocking.
async function lockConfiguration(tx:Tx,ctx:SessionContext){gate(ctx);await tx.execute(sql`select app.lock_overtime_configuration(${ctx.tenantId}::uuid)`);
 try{await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);}catch(error){if(error instanceof LeaveDependencyUnavailable)fail('busy','Leave balances that depend on overtime are being updated. Try again shortly.');throw error;}}
async function administerCompanies(tx:Tx,ctx:SessionContext,ids:readonly string[]){
 const unique=[...new Set(ids.map(uuid))];if(!unique.length||unique.length>500)fail('invalid','Choose between one and 500 companies.');
 const rows=await tx.select({id:s.company.id,currency:s.company.currency,allowed:sql<boolean>`app.is_admin_for(${s.company.id})`}).from(s.company).where(and(eq(s.company.tenantId,ctx.tenantId),inArray(s.company.id,unique),isNull(s.company.archivedAt)));
 if(rows.length!==unique.length||rows.some(row=>!row.allowed))fail('permission','A company is inactive or outside your administrator scope.');return rows;
}
async function companiesForVersion(tx:Tx,versionId:string){return (await tx.select({id:s.overtimePatternVersionCompany.companyId}).from(s.overtimePatternVersionCompany).where(eq(s.overtimePatternVersionCompany.versionId,versionId)).orderBy(asc(s.overtimePatternVersionCompany.companyId))).map(row=>row.id);}
async function versionRow(tx:Tx,ctx:SessionContext,id:string,lock=false){
 const query=tx.select().from(s.overtimePatternVersion).where(and(eq(s.overtimePatternVersion.tenantId,ctx.tenantId),eq(s.overtimePatternVersion.id,uuid(id)))).limit(1);const [row]=await(lock?query.for('update'):query);if(!row)fail('unavailable','The overtime version is unavailable.');return row;
}
async function patternRow(tx:Tx,ctx:SessionContext,id:string,lock=false){const query=tx.select().from(s.overtimePattern).where(and(eq(s.overtimePattern.tenantId,ctx.tenantId),eq(s.overtimePattern.id,uuid(id)))).limit(1);const [row]=await(lock?query.for('update'):query);if(!row)fail('unavailable','The overtime pattern is unavailable.');return row;}
async function assertVersionAdmin(tx:Tx,ctx:SessionContext,row:typeof s.overtimePatternVersion.$inferSelect){const pattern=await patternRow(tx,ctx,row.patternId);if(pattern.kind!=='formula'||!pattern.creationCompanyId)fail('permission','Use the existing Schedule Group owner to maintain legacy overtime.');await administerCompanies(tx,ctx,[pattern.creationCompanyId,...await companiesForVersion(tx,row.id)]);return pattern;}
async function versionView(tx:Tx,row:typeof s.overtimePatternVersion.$inferSelect):Promise<OvertimePatternVersionView>{const states=await tx.select().from(s.overtimePatternVersionState).where(eq(s.overtimePatternVersionState.versionId,row.id)).orderBy(asc(s.overtimePatternVersionState.effectiveFrom),asc(s.overtimePatternVersionState.sequence));const state=states.filter(item=>item.effectiveFrom<=todayInKualaLumpur()).at(-1);return {...row,companyIds:await companiesForVersion(tx,row.id),revision:row.revision+states.length,status:!row.activatedAt?'draft':state?.state??'inactive',effectiveFrom:states.find(item=>item.state==='active')?.effectiveFrom??null,states};}

export async function lockOvertimeSourceTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string}){
 gate(ctx);uuid(p.employmentId);date(p.date);
 // Exact existing Attendance owner key; never a competing day-only lock.
 await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.tenantId+':'+p.employmentId},0))`);
 const [attendance]=await tx.select().from(s.attendance).where(and(eq(s.attendance.tenantId,ctx.tenantId),eq(s.attendance.employmentId,p.employmentId),eq(s.attendance.attendanceDate,p.date))).limit(1).for('update');
 if(!attendance)fail('permission','Canonical attendance is unavailable for this subject and date.');
 const proof=(await provenCompanyDatesTx(tx,[{employmentId:p.employmentId,date:p.date}])).get(p.employmentId+'|'+p.date);
 if(!proof?.companyId)fail('unavailable','The recorded employing company is unknown or ambiguous.');
 await tx.insert(s.attendanceOvertimeSource).values({tenantId:ctx.tenantId,companyId:proof.companyId,employmentId:p.employmentId,attendanceId:attendance.id,attendanceDate:p.date}).onConflictDoNothing();
 const [source]=await tx.select().from(s.attendanceOvertimeSource).where(and(eq(s.attendanceOvertimeSource.tenantId,ctx.tenantId),eq(s.attendanceOvertimeSource.employmentId,p.employmentId),eq(s.attendanceOvertimeSource.attendanceDate,p.date))).limit(1).for('update');
 if(!source||source.companyId!==proof.companyId||source.attendanceId!==attendance.id)fail('stale','The recorded overtime source no longer matches canonical attendance.');return source;
}
const CONTEXT_FIELDS=['gradeId','orgDivision','orgBranch','orgRegion','orgLine','orgSection','orgTeam','orgBase','employmentCategory'] as const;
export type RecordedOvertimePersonnelContext={facts:OvertimeFacts;ownerReference:string;recordedAt:string};
export async function readOvertimePersonnelContextTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string}):Promise<RecordedOvertimePersonnelContext|null>{
 uuid(p.employmentId);date(p.date);const [row]=await tx.select({facts:s.attendanceOvertimePersonnelContext.facts,ownerReference:s.attendanceOvertimePersonnelContext.ownerReference,recordedAt:s.attendanceOvertimePersonnelContext.recordedAt}).from(s.attendanceOvertimePersonnelContext).innerJoin(s.attendanceOvertimeSource,eq(s.attendanceOvertimeSource.id,s.attendanceOvertimePersonnelContext.sourceId)).where(and(eq(s.attendanceOvertimeSource.tenantId,ctx.tenantId),eq(s.attendanceOvertimeSource.employmentId,p.employmentId),eq(s.attendanceOvertimeSource.attendanceDate,p.date))).limit(1);return row?{facts:row.facts as OvertimeFacts,ownerReference:row.ownerReference,recordedAt:row.recordedAt.toISOString()}:null;
}
/** Internal capture only, never a server action. Existing context wins before consulting current profile. */
export async function captureOvertimePersonnelContextTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string;facts:OvertimeFacts}):Promise<RecordedOvertimePersonnelContext>{
 const source=await lockOvertimeSourceTx(tx,ctx,p),existing=await readOvertimePersonnelContextTx(tx,ctx,p);if(existing)return existing;
 if(p.date!==todayInKualaLumpur())fail('invalid','Current Personnel facts cannot backfill historical attendance.');
 const [row]=await tx.select().from(s.employment).where(and(eq(s.employment.tenantId,ctx.tenantId),eq(s.employment.id,p.employmentId))).limit(1);
 if(!row)fail('permission','The Personnel capture owner is unavailable.');
 const facts:OvertimeFacts={};for(const field of CONTEXT_FIELDS){const fact=p.facts[field];if(!fact){facts[field]={state:'unknown',reason:'No Personnel context was recorded for this field.'};continue;}if(fact.state==='known'){if(fact.value!==row[field])fail('stale','Personnel changed before context capture.');facts[field]={state:'known',value:fact.value,provenance:{owner:'personnel',reference:'employment:'+row.id,asOf:p.date,basis:'recorded'}};}else facts[field]={state:'unknown',reason:text(fact.reason,500)};}
 const [saved]=await tx.insert(s.attendanceOvertimePersonnelContext).values({tenantId:ctx.tenantId,companyId:source.companyId,sourceId:source.id,facts:json(facts),ownerReference:'employment:'+row.id}).returning();
 await event(tx,ctx,source.id,'personnel-context.captured',{sourceId:source.id,ownerReference:saved.ownerReference,fields:CONTEXT_FIELDS},p.employmentId);
 return {facts,ownerReference:saved.ownerReference,recordedAt:saved.recordedAt.toISOString()};
}

async function configurationReader(tx:Tx){const rows=await tx.execute(sql`select app.is_admin() as allowed`) as unknown as {allowed:boolean}[];if(!rows[0]?.allowed)fail('permission','Only an authorized administrator may use the Overtime Pattern workspace.');}
function draftStructure(definition:unknown){return json(validateOvertimePatternDraft(definition));}
const UUID_FIELDS={companyId:s.company,employmentId:s.employment,departmentId:s.department,businessUnitId:s.businessUnit,positionId:s.position,gradeId:s.jobGrade,shiftId:s.shift,scheduleGroupId:s.attendanceRule} as const;
const PROFILE_FIELDS={orgDivision:'division',orgBranch:'branch',orgRegion:'region',orgLine:'line',orgSection:'section',orgTeam:'team',orgBase:'base',employmentCategory:'category'} as const;
async function validateReferencesTx(tx:Tx,ctx:SessionContext,definition:unknown,companyIds:readonly string[],actual=false){
 const stamps:unknown[]=[];const refs:{field:string;values:string[]}[]=[],mappings=new Set<string>();const walk=(value:unknown)=>{if(!value||typeof value!=='object')return;const node=value as Record<string,unknown>;if(node.type==='selection'&&typeof node.field==='string'&&Array.isArray(node.values))refs.push({field:node.field,values:node.values as string[]});if(typeof node.earningItemId==='string'&&node.earningItemId)mappings.add(node.earningItemId);if(typeof node.targetEarningItemId==='string'&&node.targetEarningItemId)mappings.add(node.targetEarningItemId);for(const child of Object.values(node))if(child&&typeof child==='object')Array.isArray(child)?child.forEach(walk):walk(child);};walk(definition);
 for(const id of mappings){uuid(id);const [component]=await tx.select().from(s.payComponent).where(and(eq(s.payComponent.tenantId,ctx.tenantId),eq(s.payComponent.id,id),isNull(s.payComponent.archivedAt),isNull(s.payComponent.pendingInputKind),eq(s.payComponent.isNonPayable,false),eq(s.payComponent.kind,'allowance'))).limit(1);if(!component)fail('unavailable','Choose an active payable earning item.');stamps.push(payComponentReferenceStamp(component));}
 if(actual)return digest(stamps);
 for(const ref of refs){bounded(ref.values,500);if(ref.field in UUID_FIELDS){const table=UUID_FIELDS[ref.field as keyof typeof UUID_FIELDS];for(const id of ref.values){if(!id)continue;uuid(id);const [row]=await tx.select().from(table).where(and(eq(table.tenantId,ctx.tenantId),eq(table.id,id))).limit(1);if(!row)fail('unavailable','A selected Personnel or Attendance reference is unavailable.');stamps.push(row);if(ref.field==='companyId'&&!companyIds.includes(id))fail('permission','Company conditions must stay within the pattern company scope.');if(ref.field==='employmentId'){const [emp]=await tx.select({companyId:s.employment.companyId,allowed:sql<boolean>`app.can_admin_employment(${s.employment.id})`}).from(s.employment).where(eq(s.employment.id,id)).limit(1);if(!emp?.allowed||!companyIds.includes(emp.companyId))fail('permission','An employee selection is outside the pattern scope.');}if(['departmentId','businessUnitId','positionId'].includes(ref.field)){const kind={departmentId:'department',businessUnitId:'business_unit',positionId:'position'}[ref.field] as 'department'|'business_unit'|'position';if(!(await Promise.all(companyIds.map(companyId=>labelUsableByCompany(tx,ctx.tenantId,kind,id,companyId)))).some(Boolean))fail('unavailable','A selected organization code is unavailable in the pattern companies.');}}}
  else if(ref.field in PROFILE_FIELDS){const category=PROFILE_FIELDS[ref.field as keyof typeof PROFILE_FIELDS];for(const value of ref.values){if(!value)continue;const [row]=await tx.select({id:s.profileOption.id}).from(s.profileOption).where(and(eq(s.profileOption.tenantId,ctx.tenantId),eq(s.profileOption.category,category),eq(s.profileOption.value,value),eq(s.profileOption.isActive,true))).limit(1);if(!row)fail('unavailable','A Personnel choice is inactive or unavailable.');stamps.push(row);}}
 }
 return digest(stamps);
}
/** Board 948d1662 (amended by b6acf424) — each Overtime Settings range must post to a Pay Item that prices a quantity
 * (by hours or by days) and applies to every company of the pattern. The range's unit need not match: Payroll converts
 * it with the pattern's minutes in one day, which is therefore required when a Minutes or Hours range posts to an item
 * priced by the day (a Days range already requires it). One set-based read for all ranges. */
/** c6abbfa9 — the screen's word for how a Pay Item prices posted overtime (overtimePayItemPricing, the one owner). */
const setupPricedBy=(item:Parameters<typeof overtimePayItemPricing>[0]):OvertimeSetupPayItem['pricedBy']=>{const pricing=overtimePayItemPricing(item);return pricing?.kind==='formula_builder'?'formula':pricing?.unit??null;};
async function quantityPayItemIssuesTx(tx:Tx,ctx:SessionContext,definition:OvertimePattern,companyIds:readonly string[]):Promise<OvertimeIssue[]>{
 if(!overtimeQuantityPattern(definition))return [];
 const tiers=definition.rates.flatMap((rate,i)=>rate.tiers.map((tier,j)=>({tier,path:`rates.${i}.tiers.${j}.mapping`})));
 const ids=[...new Set(tiers.map(row=>row.tier.mapping.earningItemId))];
 const rows=ids.length?await tx.select({id:s.payComponent.id,kind:s.payComponent.kind,isNonPayable:s.payComponent.isNonPayable,archivedAt:s.payComponent.archivedAt,pendingInputKind:s.payComponent.pendingInputKind,rule:s.payComponent.rule,appliedCompanyIds:s.payComponent.appliedCompanyIds,displayCategory:s.payComponent.displayCategory,formulaAvailable:overtimeFormulaAvailableSql(s.payComponent.rule)}).from(s.payComponent).where(and(eq(s.payComponent.tenantId,ctx.tenantId),inArray(s.payComponent.id,ids))):[];
 const byId=new Map(rows.map(row=>[row.id,{...row,rule:row.rule as PayRule|null}]));
 // One problem for the pattern (not one per range) when a Minutes or Hours range posts to a day-priced item without
 // the hours in one day.
 const needsDay=!definition.dayMinutes&&tiers.some(({tier})=>{const item=byId.get(tier.mapping.earningItemId);return tier.payment.method==='quantity'&&tier.payment.unit!=='days'&&!!item&&overtimePayItemQuantityUnit(item)==='days';});
 const dayIssue:OvertimeIssue[]=needsDay?[{code:'invalid',path:'dayMinutes',severity:'error',detail:'Enter the hours in one day: a range posts to a Pay Item priced by the day.'}]:[];
 return [...dayIssue,...tiers.flatMap(({tier,path}):OvertimeIssue[]=>{const item=byId.get(tier.mapping.earningItemId);
  if(tier.payment.method!=='quantity'||!item||!overtimePayItemFits(item,companyIds))return [{code:'invalid',path,severity:'error',detail:'Choose a Pay Item with an hourly or daily rate (per hour, per day, or a formula that reads hours or days), or an Overtime Pay Item with a Formula ID, that applies to every company of this pattern. A Pay Item with neither a rate nor a Formula ID that Payroll can use cannot price overtime: set its rate or Formula ID under Payroll > Pay Items, or choose another Pay Item.'}];
  return [];})];
}
async function patternWritable(tx:Tx,ctx:SessionContext,pattern:typeof s.overtimePattern.$inferSelect){if(pattern.kind!=='formula'||!pattern.creationCompanyId)return false;const ids=await tx.select({id:s.overtimePatternVersionCompany.companyId}).from(s.overtimePatternVersionCompany).innerJoin(s.overtimePatternVersion,eq(s.overtimePatternVersion.id,s.overtimePatternVersionCompany.versionId)).where(eq(s.overtimePatternVersion.patternId,pattern.id));try{await administerCompanies(tx,ctx,[pattern.creationCompanyId,...ids.map(row=>row.id)]);return true;}catch(error){if(error instanceof OvertimeOwnerError&&error.code==='permission')return false;throw error;}}
/** 2f803985 — the legacy compatibility pattern that carries a Schedule Group's overtime bands (one per group,
 * written by the 0551 snapshot trigger). A bounded single-row read under the shared configuration reader; it
 * takes no Access or overtime configuration lock. Null when the group has no snapshot or the caller is not an
 * administrator. */
export function legacyOvertimePatternIdForRule(ctx:SessionContext,ruleId:string):Promise<string|null>{return withAttendanceTenant(ctx,async tx=>{
 const allowed=await tx.execute(sql`select app.is_admin() as allowed`) as unknown as {allowed:boolean}[];if(!allowed[0]?.allowed)return null;
 const [row]=await tx.select({id:s.overtimePattern.id}).from(s.overtimePattern).where(and(eq(s.overtimePattern.tenantId,ctx.tenantId),eq(s.overtimePattern.kind,'legacy'),eq(s.overtimePattern.legacyRuleRef,uuid(ruleId)))).limit(1);
 return row?.id??null;
});}
export function getOvertimePattern(ctx:SessionContext,patternId:string):Promise<OvertimePatternDetail|null>{return withAttendanceTenant(ctx,async tx=>{await configurationReader(tx);const [pattern]=await tx.select().from(s.overtimePattern).where(and(eq(s.overtimePattern.tenantId,ctx.tenantId),eq(s.overtimePattern.id,uuid(patternId)),sql`(${s.overtimePattern.kind}='legacy' OR app.is_admin_for(${s.overtimePattern.creationCompanyId}) OR EXISTS(SELECT 1 FROM overtime_pattern_version v JOIN overtime_pattern_version_company co ON co.version_id=v.id WHERE v.pattern_id=${s.overtimePattern.id} AND app.is_admin_for(co.company_id)))`)).limit(1);if(!pattern)return null;const versions=bounded(await tx.select().from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.patternId,pattern.id)).orderBy(desc(s.overtimePatternVersion.ordinal)).limit(101),100);const ids=versions.map(v=>v.id),assignments=ids.length?bounded(await tx.select().from(s.overtimePatternAssignment).where(inArray(s.overtimePatternAssignment.versionId,ids)).orderBy(asc(s.overtimePatternAssignment.validFrom),asc(s.overtimePatternAssignment.id)).limit(501),500):[];const planned=await plannedEligibilityTx(tx,ids);return {pattern,versions:(await Promise.all(versions.map(v=>versionView(tx,v)))).map(view=>({...view,plannedEligibility:planned.get(view.id)??null})),assignments,writable:await patternWritable(tx,ctx,pattern)};});}
/** Board 4197534a — one set-based page statement: latest version, live version and status, company count and the first
 * 20 company names, and whether the reader may edit (administers the creation company and every company in any
 * version). No per-row read. Archived (deleted) patterns leave the default list; status 'archived' shows them. */
export function listOvertimePatterns(ctx:SessionContext,p:{companyIds?:string[];search?:string;status?:OvertimePatternListStatus;method?:'hourly'|'flat'|'formula';assignmentSearch?:string;cursor?:string;limit?:number}={}):Promise<{items:OvertimePatternListItem[];nextCursor:string|null}>{return withAttendanceTenant(ctx,async tx=>{
 await configurationReader(tx);if(p.limit!==undefined&&(!Number.isInteger(p.limit)||p.limit<1||p.limit>100))fail('invalid','Choose a whole-number page size from one to 100.');const limit=Math.max(1,Math.min(100,p.limit??25));if(p.companyIds)await administerCompanies(tx,ctx,p.companyIds);if(p.cursor)uuid(p.cursor);const search=(p.search??'').trim().slice(0,160),assignmentSearch=(p.assignmentSearch??'').trim().slice(0,160),today=todayInKualaLumpur();
 if(p.status&&!['draft','active','inactive','archived','scheduled'].includes(p.status))fail('invalid','Choose a supported pattern status.');
 const conditions:SQL[]=[sql`pat.tenant_id=${ctx.tenantId}::uuid`,sql`(pat.kind='legacy' and app.is_admin() or app.is_admin_for(pat.creation_company_id) or exists(select 1 from overtime_pattern_version v join overtime_pattern_version_company co on co.version_id=v.id where v.pattern_id=pat.id and app.is_admin_for(co.company_id)))`];
 if(p.companyIds)conditions.push(sql`(pat.kind='legacy' or exists(select 1 from overtime_pattern_version v join overtime_pattern_version_company co on co.version_id=v.id where v.pattern_id=pat.id and co.company_id=any(${uuidArrayParam([...new Set(p.companyIds)])})))`);
 if(search)conditions.push(sql`(pat.code ilike ${'%'+search+'%'} or exists(select 1 from overtime_pattern_version v where v.pattern_id=pat.id and v.name ilike ${'%'+search+'%'}))`);
 if(p.method){if(!['hourly','flat','formula'].includes(p.method))fail('invalid','Choose a supported payment method.');conditions.push(sql`exists(select 1 from overtime_pattern_version v where v.pattern_id=pat.id and v.definition @? ${'$.rates[*].tiers[*].payment ? (@.method == "'+p.method+'")'}::jsonpath)`);}
 if(assignmentSearch)conditions.push(sql`exists(select 1 from overtime_pattern_assignment a join overtime_pattern_version v on v.id=a.version_id where v.pattern_id=pat.id and a.superseded_at is null and a.target::text ilike ${'%'+assignmentSearch+'%'})`);
 conditions.push(p.status==='archived'?sql`pat.archived_at is not null`:sql`pat.archived_at is null`);
 const rows=await tx.execute(sql`select * from (select pat.id,pat.kind,pat.code,pat.legacy_rule_id,pat.revision,
   lv.id as latest_id,lv.name as latest_name,(lv.id is not null and lv.activated_at is null) as latest_draft,
   live.id as live_id,live.state as live_state,live.effective_from as live_from,
   case when pat.archived_at is not null then 'archived' when live.id is not null then live.state when lv.activated_at is not null then 'scheduled' else 'draft' end as status,
   (select count(*)::int from overtime_pattern_version_company co where co.version_id=lv.id) as company_count,
   coalesce((select array_agg(co.company_id::text order by co.company_id) from overtime_pattern_version_company co where co.version_id=lv.id),'{}'::text[]) as company_ids,
   coalesce((select array_agg(n.legal_name order by n.legal_name) from (select c.legal_name from overtime_pattern_version_company co join company c on c.id=co.company_id where co.version_id=lv.id order by c.legal_name limit 20) n),'{}'::text[]) as company_names,
   (pat.kind='formula' and coalesce(app.is_admin_for(pat.creation_company_id),false) and not exists(select 1 from overtime_pattern_version v2 join overtime_pattern_version_company co2 on co2.version_id=v2.id where v2.pattern_id=pat.id and not app.is_admin_for(co2.company_id))) as writable
  from overtime_pattern pat
  left join lateral (select v.id,v.name,v.activated_at from overtime_pattern_version v where v.pattern_id=pat.id order by v.ordinal desc limit 1) lv on true
  left join lateral (select v.id,st.state,(select to_char(min(s2.effective_from),'YYYY-MM-DD') from overtime_pattern_version_state s2 where s2.version_id=v.id and s2.state='active') as effective_from
    from overtime_pattern_version v cross join lateral (select st.state from overtime_pattern_version_state st where st.version_id=v.id and st.effective_from<=${today}::date order by st.effective_from desc,st.sequence desc limit 1) st
    where v.pattern_id=pat.id and v.activated_at is not null order by v.ordinal desc limit 1) live on true
  where ${and(...conditions)}) x
 where ${p.status&&p.status!=='archived'?sql`x.status=${p.status}`:sql`true`} ${p.cursor?sql`and x.id>${p.cursor}::uuid`:sql``}
 order by x.id limit ${limit+1}`) as unknown as {id:string;kind:'formula'|'legacy';code:string|null;legacy_rule_id:string|null;revision:number;latest_id:string|null;latest_name:string|null;latest_draft:boolean;live_id:string|null;live_state:'active'|'inactive'|null;live_from:string|null;status:OvertimePatternListStatus;company_count:number;company_ids:string[];company_names:string[];writable:boolean}[];
 const items:OvertimePatternListItem[]=rows.slice(0,limit).map(row=>({id:row.id,kind:row.kind,code:row.code,legacyRuleId:row.legacy_rule_id,revision:Number(row.revision),archived:row.status==='archived',name:row.latest_name,
  latestVersionId:row.latest_id,latestDraft:Boolean(row.latest_draft),liveVersionId:row.live_id,liveFrom:row.live_from,status:row.status,pendingDraft:Boolean(row.latest_draft&&row.live_id),
  companyCount:Number(row.company_count),companyIds:row.company_ids??[],companyNames:row.company_names??[],writable:Boolean(row.writable)}));
 return {items,nextCursor:rows.length>limit?items.at(-1)!.id:null};
 });}
/** Stable, company-bound identities of the retired per-company standard starting drafts (board 4197534a stopped
 * creating them). Kept so the operator consolidation script can recognise exactly those seeds. */
export function overtimeStarterIdentity(tenantId:string,companyId:string,key:string){
 const bytes=createHash('sha256').update(`aihr:overtime-standard-draft:v1:${tenantId}:${companyId}:${key}`).digest();
 bytes[6]=(bytes[6]&15)|128;bytes[8]=(bytes[8]&63)|128;
 const hex=bytes.subarray(0,16).toString('hex');
 return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
/** The one shared pattern the consolidation script creates per starter key (STD_OT15 etc.), stable per tenant. */
export function consolidatedOvertimeStarterIdentity(tenantId:string,key:string){
 const bytes=createHash('sha256').update(`aihr:overtime-standard-pattern:v1:${tenantId}:${key}`).digest();
 bytes[6]=(bytes[6]&15)|128;bytes[8]=(bytes[8]&63)|128;
 const hex=bytes.subarray(0,16).toString('hex');
 return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

/** overtime_pattern_version.planned_eligibility (migration 7620) is read and written here with plain SQL, outside the
 * shared Drizzle schema module, so the covered AI source closure (scripts/ai-provider-data-source-manifest.mjs) is
 * unchanged by this column. One statement each. */
async function plannedEligibilityTx(tx:Tx,versionIds:readonly string[]):Promise<Map<string,unknown>>{
 if(!versionIds.length)return new Map();
 const rows=await tx.execute(sql`select id,planned_eligibility from overtime_pattern_version where id=any(${uuidArrayParam(versionIds)})`) as unknown as {id:string;planned_eligibility:unknown}[];
 return new Map(rows.map(row=>[row.id,row.planned_eligibility??null]));
}
async function writePlannedEligibilityTx(tx:Tx,versionId:string,planned:OvertimePlannedEligibility|null){
 await tx.execute(sql`update overtime_pattern_version set planned_eligibility=${planned?JSON.stringify(planned):null}::jsonb where id=${versionId}::uuid`);
}
function parsedPlanned(raw:unknown):OvertimePlannedEligibility{try{return parsePlannedEligibility(raw);}catch(error){if(error instanceof OvertimePatternError)fail('invalid','Correct the Eligibility step.',{reason:'eligibilityInvalid',issues:[error.issue]});throw error;}}
/** Set-based reference checks for planned eligibility: one statement per kind of reference (at most seven), never one
 * per value. With companies chosen, organisation codes must be usable in at least one of them and named employees
 * must belong to them and be administrable. */
async function plannedReferencesTx(tx:Tx,ctx:SessionContext,planned:OvertimePlannedEligibility,companyIds:readonly string[]){
 const c=planned.criteria,ids=[...companyIds];
 const labelled=[['departmentId',s.department,'department'],['businessUnitId',s.businessUnit,'business_unit'],['positionId',s.position,'position']] as const;
 for(const [field,table,kind] of labelled){const values=c[field];if(!values?.length)continue;
  const rows=await tx.select({id:table.id}).from(table).where(and(eq(table.tenantId,ctx.tenantId),sql`${table.id}=any(${uuidArrayParam(values)})`,ids.length?visibleLabelIdsCondition(table,kind,ids):undefined));
  if(rows.length!==values.length)fail('unavailable','A selected organisation code is unavailable in the pattern companies.',{reason:'eligibilityReference'});}
 if(c.gradeId?.length){const rows=await tx.select({id:s.jobGrade.id}).from(s.jobGrade).where(and(eq(s.jobGrade.tenantId,ctx.tenantId),sql`${s.jobGrade.id}=any(${uuidArrayParam(c.gradeId)})`));if(rows.length!==c.gradeId.length)fail('unavailable','A selected job grade is unavailable.',{reason:'eligibilityReference'});}
 if(c.employmentType?.some(value=>!(PERSONNEL_EMPLOYMENT_TYPES as readonly string[]).includes(value)))fail('invalid','Choose a listed employment type.',{reason:'eligibilityReference'});
 const profile=(Object.entries(PROFILE_FIELDS) as [keyof typeof PROFILE_FIELDS,string][]).filter(([field])=>c[field]?.length);
 if(profile.length){const wanted=profile.flatMap(([field,category])=>c[field]!.map(value=>category+'\u0000'+value));
  const rows=await tx.select({category:s.profileOption.category,value:s.profileOption.value}).from(s.profileOption).where(and(eq(s.profileOption.tenantId,ctx.tenantId),eq(s.profileOption.isActive,true),sql`(${s.profileOption.category}||chr(0)||${s.profileOption.value})=any(array(select jsonb_array_elements_text(${JSON.stringify(wanted)}::jsonb)))`));
  if(new Set(rows.map(row=>row.category+'\u0000'+row.value)).size!==new Set(wanted).size)fail('unavailable','A Personnel choice is inactive or unavailable.',{reason:'eligibilityReference'});}
 if(planned.employmentIds.length&&ids.length){const rows=await tx.select({id:s.employment.id}).from(s.employment).where(and(eq(s.employment.tenantId,ctx.tenantId),sql`${s.employment.id}=any(${uuidArrayParam(planned.employmentIds)})`,sql`${s.employment.companyId}=any(${uuidArrayParam(ids)})`,sql`app.can_admin_employment(${s.employment.id})`));
  if(rows.length!==planned.employmentIds.length)fail('permission','A named employee is outside the pattern companies or your administrator scope.',{reason:'eligibilityEmployee'});}
}

export function saveOvertimePatternDraft(ctx:SessionContext,p:{patternId?:string;versionId?:string;expectedRevision?:number;draft:OvertimePatternDraft}){return withAttendanceTenant(ctx,async tx=>{
 await lockConfiguration(tx,ctx);const draft=p.draft,code=text(draft.code,64),name=text(draft.name,160),description=draft.description??'';if(description.length>2000)fail('invalid','Description exceeds 2,000 characters.');const definition=draftStructure(draft.definition);
 if(!Array.isArray(draft.companyIds))fail('invalid','Choose the companies for this pattern.');
 const companies=draft.companyIds.length?await administerCompanies(tx,ctx,bounded(draft.companyIds,500)):[],companyIds=companies.map(c=>c.id).sort();
 if(new Set(companies.map(c=>c.currency)).size>1)fail('invalid','Choose companies that pay in one currency.',{reason:'mixedCurrency'});
 await administerCompanies(tx,ctx,[draft.creationCompanyId]);await validateReferencesTx(tx,ctx,definition,companyIds);
 const planned=draft.plannedEligibility===undefined||draft.plannedEligibility===null?null:parsedPlanned(draft.plannedEligibility);
 if(planned)await plannedReferencesTx(tx,ctx,planned,companyIds);
 let pattern:typeof s.overtimePattern.$inferSelect;if(p.patternId){pattern=await patternRow(tx,ctx,p.patternId,true);if(pattern.kind!=='formula'||pattern.code!==code||pattern.creationCompanyId!==draft.creationCompanyId||pattern.archivedAt)fail('invalid','Keep the saved pattern identity and creation company.');if(!(await patternWritable(tx,ctx,pattern)))fail('permission','You cannot change every company affected by this pattern.');}
 else{
  // Explicit pre-check for a plain message; the unique index overtime_pattern_code_uq (tenant, lower(code)) where
  // formula and not archived stays the backstop. An archived (deleted) pattern's code is free again.
  const [taken]=await tx.select({id:s.overtimePattern.id}).from(s.overtimePattern).where(and(eq(s.overtimePattern.tenantId,ctx.tenantId),eq(s.overtimePattern.kind,'formula'),isNull(s.overtimePattern.archivedAt),sql`lower(${s.overtimePattern.code})=lower(${code})`)).limit(1);
  if(taken)fail('conflict',`Pattern Code ${code} already exists.`,{reason:'duplicateCode',values:{code}});
  [pattern]=await tx.insert(s.overtimePattern).values({tenantId:ctx.tenantId,kind:'formula',code,creationCompanyId:draft.creationCompanyId}).returning();}
 const versionDigest=digest({name,description,definition,companyIds});
 let version:typeof s.overtimePatternVersion.$inferSelect;
 if(p.versionId){version=await versionRow(tx,ctx,p.versionId,true);if(version.patternId!==pattern.id||version.activatedAt)fail('invalid','Fork an activated version before editing.');if(version.revision!==p.expectedRevision)fail('stale','The draft changed. Reload before saving.');await assertVersionAdmin(tx,ctx,version);[version]=await tx.update(s.overtimePatternVersion).set({name,description,definition,digest:versionDigest,revision:version.revision+1}).where(eq(s.overtimePatternVersion.id,version.id)).returning();await tx.delete(s.overtimePatternVersionCompany).where(eq(s.overtimePatternVersionCompany.versionId,version.id));}
 else{const [last]=await tx.select({ordinal:s.overtimePatternVersion.ordinal}).from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.patternId,pattern.id)).orderBy(desc(s.overtimePatternVersion.ordinal)).limit(1);[version]=await tx.insert(s.overtimePatternVersion).values({tenantId:ctx.tenantId,patternId:pattern.id,kind:'formula',creationCompanyId:pattern.creationCompanyId,ordinal:(last?.ordinal??0)+1,name,description,definition,digest:versionDigest}).returning();}
 await writePlannedEligibilityTx(tx,version.id,planned);
 if(companyIds.length)await tx.insert(s.overtimePatternVersionCompany).values(companyIds.map(companyId=>({tenantId:ctx.tenantId,versionId:version.id,companyId})));await tx.update(s.overtimePattern).set({revision:pattern.revision+1}).where(eq(s.overtimePattern.id,pattern.id));
 await event(tx,ctx,pattern.id,'draft.saved',{versionId:version.id,ordinal:version.ordinal,revision:version.revision,digest:version.digest,companyIds,
  eligibility:planned?{fields:Object.keys(planned.criteria),namedEmployees:planned.employmentIds.length,priority:planned.priority,from:planned.from}:null});
 return {patternId:pattern.id,versionId:version.id,revision:version.revision};
 });}
/** Edit of an activated version: a new draft carrying the same rules, companies and (when its live assignments are plain
 * criteria) the same Eligibility, with no start date chosen yet. The current rules keep applying until the new draft is
 * activated from its own date. An existing unactivated draft of the pattern is returned instead of a second one. */
export function forkOvertimePatternDraft(ctx:SessionContext,p:{versionId:string;expectedPatternRevision:number}){return withAttendanceTenant(ctx,async tx=>{await lockConfiguration(tx,ctx);const old=await versionRow(tx,ctx,p.versionId,true),pattern=await assertVersionAdmin(tx,ctx,old);if(pattern.revision!==p.expectedPatternRevision||pattern.archivedAt)fail('stale','The pattern changed. Reload before creating a draft.');
 const [pending]=await tx.select().from(s.overtimePatternVersion).where(and(eq(s.overtimePatternVersion.patternId,pattern.id),isNull(s.overtimePatternVersion.activatedAt))).orderBy(desc(s.overtimePatternVersion.ordinal)).limit(1);
 if(pending)return {patternId:pattern.id,versionId:pending.id,revision:pending.revision};
 const today=todayInKualaLumpur(),companyIds=await companiesForVersion(tx,old.id),[last]=await tx.select({ordinal:s.overtimePatternVersion.ordinal}).from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.patternId,pattern.id)).orderBy(desc(s.overtimePatternVersion.ordinal)).limit(1);
 const live=bounded(await tx.select({target:s.overtimePatternAssignment.target,priority:s.overtimePatternAssignment.priority,validFrom:s.overtimePatternAssignment.validFrom}).from(s.overtimePatternAssignment).where(and(eq(s.overtimePatternAssignment.versionId,old.id),isNull(s.overtimePatternAssignment.supersededAt),or(isNull(s.overtimePatternAssignment.validTo),gt(s.overtimePatternAssignment.validTo,today)))).orderBy(asc(s.overtimePatternAssignment.id)).limit(501),500);
 let planned:OvertimePlannedEligibility|null=live.length?plannedEligibilityFromAssignments(live.map(row=>({target:row.target as unknown as OvertimeAssignmentTarget,priority:row.priority,validFrom:row.validFrom}))):null;
 const oldPlanned=planned?null:(await plannedEligibilityTx(tx,[old.id])).get(old.id);
 if(!planned&&oldPlanned){try{planned={...parsePlannedEligibility(oldPlanned),from:null};}catch{planned=null;}}
 const [version]=await tx.insert(s.overtimePatternVersion).values({tenantId:ctx.tenantId,patternId:pattern.id,kind:'formula',creationCompanyId:pattern.creationCompanyId,ordinal:(last?.ordinal??0)+1,name:old.name,description:old.description,definition:old.definition,digest:old.digest}).returning();await writePlannedEligibilityTx(tx,version.id,planned);if(companyIds.length)await tx.insert(s.overtimePatternVersionCompany).values(companyIds.map(companyId=>({tenantId:ctx.tenantId,versionId:version.id,companyId})));await tx.update(s.overtimePattern).set({revision:pattern.revision+1}).where(eq(s.overtimePattern.id,pattern.id));await event(tx,ctx,pattern.id,'draft.forked',{fromVersionId:old.id,versionId:version.id,eligibilityCopied:Boolean(planned)});return {patternId:pattern.id,versionId:version.id,revision:version.revision};});}

/** Position catalogues can exceed the selection bound: page the choices, never reject the workspace. */
async function positionChoicesTx(tx:Tx,ctx:SessionContext,companyIds:string[],p:{search?:string;cursor?:string;selectedIds?:string[]}={}){
 if(p.cursor)uuid(p.cursor);if(p.selectedIds)bounded(p.selectedIds,500).forEach(uuid);
 const search=(p.search??'').trim().slice(0,160);
 const scope=and(eq(s.position.tenantId,ctx.tenantId),isNull(s.position.archivedAt),visibleLabelIdsCondition(s.position,'position',companyIds));
 const columns={id:s.position.id,label:s.position.label,code:s.position.title,description:s.position.description};
 const rows=await tx.select(columns).from(s.position).where(and(scope,p.cursor?gt(s.position.id,p.cursor):undefined,search?or(sql`${s.position.title} ilike ${'%'+search+'%'}`,sql`${s.position.label} ilike ${'%'+search+'%'}`,sql`${s.position.description} ilike ${'%'+search+'%'}`):undefined)).orderBy(asc(s.position.id)).limit(501);
 const page=rows.slice(0,500);
 const selected=p.selectedIds?.length?await tx.select(columns).from(s.position).where(and(scope,inArray(s.position.id,p.selectedIds))).orderBy(asc(s.position.id)).limit(500):[];
 const options=organisationChoiceLabels([...new Map([...page,...selected].map(row=>[row.id,row])).values()]).map(row=>({id:row.id,label:row.displayLabel}));
 return {items:options,nextCursor:rows.length>500?page.at(-1)!.id:null};
}
export function overtimePositionChoices(ctx:SessionContext,p:{companyIds:string[];search?:string;cursor?:string;selectedIds?:string[]}){
 return withAttendanceTenant(ctx,async tx=>{await configurationReader(tx);if(!p.companyIds.length)return {items:[],nextCursor:null};await administerCompanies(tx,ctx,p.companyIds);return positionChoicesTx(tx,ctx,p.companyIds,p);});
}

/** Configuration eligibility differs from the historical company switcher. Read it from
 * the current database, retaining strict validation on every writer and explicit-scope read. */
async function workspaceCompaniesTx(tx:Tx,ctx:SessionContext){return bounded(await tx.select({id:s.company.id,name:s.company.legalName,currency:s.company.currency}).from(s.company).where(and(eq(s.company.tenantId,ctx.tenantId),isNull(s.company.archivedAt),sql`app.is_admin_for(${s.company.id})`)).orderBy(asc(s.company.legalName),asc(s.company.id)).limit(501),500).map(company=>({...company,minorScale:currencyMinorScale(company.currency)}));}
export function overtimePatternWorkspaceCompanies(ctx:SessionContext){return withAttendanceTenant(ctx,async tx=>{await configurationReader(tx);return workspaceCompaniesTx(tx,ctx);});}

export function overtimePatternSetup(ctx:SessionContext,p:{companyIds?:string[];employeeSearch?:string;employeeIds?:string[];employeeCursor?:string;limit?:number}={}):Promise<OvertimePatternSetup>{return withAttendanceTenant(ctx,async tx=>{
 await configurationReader(tx);if(p.limit!==undefined&&(!Number.isInteger(p.limit)||p.limit<1||p.limit>100))fail('invalid','Choose a whole-number page size from one to 100.');const companies=await workspaceCompaniesTx(tx,ctx);
 const companyIds=p.companyIds??companies.map(c=>c.id);if(companyIds.length)await administerCompanies(tx,ctx,companyIds);if(p.employeeIds)bounded(p.employeeIds,500).forEach(uuid);if(p.employeeCursor)uuid(p.employeeCursor);const limit=Math.max(1,Math.min(100,p.limit??50)),search=(p.employeeSearch??'').trim().slice(0,160);
 const rows=await tx.select({id:s.employment.id,companyId:s.employment.companyId,employeeCode:s.employment.employeeCode,name:s.person.fullName}).from(s.employment).innerJoin(s.person,eq(s.person.id,s.employment.personId)).where(and(eq(s.employment.tenantId,ctx.tenantId),sql`app.can_admin_employment(${s.employment.id})`,companyIds.length?inArray(s.employment.companyId,companyIds):sql`false`,p.employeeIds?inArray(s.employment.id,p.employeeIds):undefined,p.employeeCursor?gt(s.employment.id,p.employeeCursor):undefined,search?or(sql`${s.person.fullName} ilike ${'%'+search+'%'}`,sql`${s.employment.employeeCode} ilike ${'%'+search+'%'}`):undefined,or(isNull(s.employment.terminatedOn),gte(s.employment.terminatedOn,todayInKualaLumpur())))).orderBy(asc(s.employment.id)).limit(p.employeeIds?501:limit+1);
 if(p.employeeIds&&rows.length!==new Set(p.employeeIds).size)fail('permission','A selected employee is unavailable in the selected company scope.');const employees=p.employeeIds?bounded(rows,500):rows.slice(0,limit);
 // One bounded statement: every payable earning item (labels for saved mappings) and, from the same rows, the Pay Items
 // a range may post to (b6acf424: offered by Payroll Category Overtime, whatever their unit, each with how Payroll
 // prices it; company applicability is checked again at activation).
 const items=bounded(await tx.select({id:s.payComponent.id,code:s.payComponent.code,label:s.payComponent.name,displayCategory:s.payComponent.displayCategory,kind:s.payComponent.kind,isNonPayable:s.payComponent.isNonPayable,archivedAt:s.payComponent.archivedAt,pendingInputKind:s.payComponent.pendingInputKind,rule:s.payComponent.rule,appliedCompanyIds:s.payComponent.appliedCompanyIds,formulaAvailable:overtimeFormulaAvailableSql(s.payComponent.rule)}).from(s.payComponent).where(and(eq(s.payComponent.tenantId,ctx.tenantId),isNull(s.payComponent.archivedAt),isNull(s.payComponent.pendingInputKind),eq(s.payComponent.kind,'allowance'),eq(s.payComponent.isNonPayable,false))).orderBy(asc(s.payComponent.code),asc(s.payComponent.id)).limit(501),500);
 const earningItems=items.map(item=>({id:item.id,label:item.label}));
 const payItems=items.flatMap(item=>item.appliedCompanyIds==null||companyIds.some(id=>item.appliedCompanyIds!.includes(id))?[{id:item.id,label:[item.code,item.label].filter(Boolean).join(' · '),pricedBy:setupPricedBy({...item,rule:item.rule as PayRule|null}),overtimeCategory:item.displayCategory==='overtime',appliedCompanyIds:item.appliedCompanyIds??null}]:[]);
 const choices:OvertimePatternSetup['choices']={companyId:companies.filter(c=>companyIds.includes(c.id)).map(c=>({id:c.id,label:c.name})),employmentId:employees.map(e=>({id:e.id,label:[e.employeeCode,e.name].filter(Boolean).join(' — ')})),employmentType:PERSONNEL_EMPLOYMENT_TYPES.map(id=>({id,label:id})),dayType:['workday','off_day','rest_day','holiday'].map(id=>({id,label:id})),attendanceStatus:s.attendanceStatusEnum.enumValues.map(id=>({id,label:id}))};
 choices.positionId=(await positionChoicesTx(tx,ctx,companyIds)).items;
 for(const field of ['departmentId','businessUnitId'] as const){const table=UUID_FIELDS[field],kind={departmentId:'department',businessUnitId:'business_unit',positionId:'position'}[field] as 'department'|'business_unit'|'position';const code=field==='departmentId'?s.department.name:s.businessUnit.code;const description=field==='departmentId'?s.department.description:s.businessUnit.name;const candidates=bounded(await tx.select({id:table.id,label:table.label,code,description}).from(table).where(and(eq(table.tenantId,ctx.tenantId),isNull(table.archivedAt),visibleLabelIdsCondition(table,kind,companyIds))).orderBy(asc(table.id)).limit(501),500);choices[field]=organisationChoiceLabels(candidates).map(row=>({id:row.id,label:row.displayLabel}));}
 choices.gradeId=bounded(await tx.select({id:s.jobGrade.id,label:s.jobGrade.name}).from(s.jobGrade).where(and(eq(s.jobGrade.tenantId,ctx.tenantId),isNull(s.jobGrade.archivedAt))).orderBy(asc(s.jobGrade.id)).limit(501),500);
 choices.shiftId=bounded(await tx.select({id:s.shift.id,label:s.shift.name}).from(s.shift).where(and(eq(s.shift.tenantId,ctx.tenantId),isNull(s.shift.archivedAt))).orderBy(asc(s.shift.id)).limit(501),500);
 choices.scheduleGroupId=bounded(await tx.select({id:s.attendanceRule.id,label:s.attendanceRule.name}).from(s.attendanceRule).where(and(eq(s.attendanceRule.tenantId,ctx.tenantId),eq(s.attendanceRule.status,'active'))).orderBy(asc(s.attendanceRule.id)).limit(501),500);
 const options=bounded(await tx.select().from(s.profileOption).where(and(eq(s.profileOption.tenantId,ctx.tenantId),eq(s.profileOption.isActive,true),inArray(s.profileOption.category,Object.values(PROFILE_FIELDS)))).orderBy(asc(s.profileOption.category),asc(s.profileOption.sortOrder),asc(s.profileOption.id)).limit(2001),2000);for(const [field,category]of Object.entries(PROFILE_FIELDS))choices[field as OvertimeField]=organisationChoiceLabels(options.filter(row=>row.category===category)).map(row=>({id:row.value,label:row.displayLabel}));
 return {companies,employees,employeeNextCursor:!p.employeeIds&&rows.length>limit?employees.at(-1)!.id:null,earningItems,payItems,choices,readerLimitations:['recordedPersonnelContext','financialScope']};
 });}
async function validateActivationTx(tx:Tx,ctx:SessionContext,p:{versionId:string;expectedRevision:number}){
 const row=await versionRow(tx,ctx,p.versionId),pattern=await assertVersionAdmin(tx,ctx,row);if(row.revision!==p.expectedRevision||row.activatedAt||pattern.archivedAt)fail('stale','The draft changed or is no longer editable.');const companyIds=await companiesForVersion(tx,row.id),companies=await administerCompanies(tx,ctx,companyIds);const issues:OvertimeIssue[]=[];let requiredFields:OvertimeField[]=[],referenceDigest:string|null=null;
 try{const definition=validateOvertimePattern(row.definition);requiredFields=analyzeOvertimePattern(definition).requiredFields;issues.push(...analyzeOvertimePattern(definition).issues);if(definition.currency.minorScale!==currencyMinorScale(definition.currency.code)||companies.some(company=>company.currency!==definition.currency.code))fail('invalid','The pattern currency and canonical precision must match every selected company.');referenceDigest=await validateReferencesTx(tx,ctx,definition,companyIds);issues.push(...await quantityPayItemIssuesTx(tx,ctx,definition,companyIds));}catch(error){const issue=(error as {issue?:OvertimeIssue}).issue;issues.push(issue??{code:'invalid',path:'definition',severity:'error',detail:error instanceof Error?error.message:'Correct the overtime configuration.'});}
 const validationDigest=issues.some(issue=>issue.severity==='error')?null:digest({versionId:row.id,revision:row.revision,digest:row.digest,companyIds,companies,referenceDigest,definition:row.definition});return {validationDigest,issues,requiredFields};
}
export function validateOvertimePatternActivation(ctx:SessionContext,p:{versionId:string;expectedRevision:number}){return withAttendanceTenant(ctx,tx=>validateActivationTx(tx,ctx,p));}
export function activateOvertimePattern(ctx:SessionContext,p:{versionId:string;expectedRevision:number;validationDigest:string;effectiveFrom:string}){return withAttendanceTenant(ctx,async tx=>{await lockConfiguration(tx,ctx);date(p.effectiveFrom);if(p.effectiveFrom<todayInKualaLumpur())fail('invalid','Activation cannot backdate a new policy into historical attendance.');const row=await versionRow(tx,ctx,p.versionId,true),check=await validateActivationTx(tx,ctx,p);if(!check.validationDigest||p.validationDigest!==check.validationDigest)fail('stale','Validation or references changed. Validate again before activation.');await tx.update(s.overtimePatternVersion).set({activatedAt:new Date(),activatedBy:ctx.userId??null}).where(eq(s.overtimePatternVersion.id,row.id));await tx.insert(s.overtimePatternVersionState).values({tenantId:ctx.tenantId,versionId:row.id,sequence:1,state:'active',effectiveFrom:p.effectiveFrom,reason:'Validated activation',createdBy:ctx.userId??null});await event(tx,ctx,row.patternId,'version.activated',{versionId:row.id,digest:row.digest,effectiveFrom:p.effectiveFrom,validationDigest:check.validationDigest});return {versionId:row.id};});}
export function stopOvertimePatternVersion(ctx:SessionContext,p:{versionId:string;expectedRevision:number;effectiveFrom:string;reason:string}){return withAttendanceTenant(ctx,async tx=>{await lockConfiguration(tx,ctx);date(p.effectiveFrom);reason(p.reason);const row=await versionRow(tx,ctx,p.versionId,true);await assertVersionAdmin(tx,ctx,row);const view=await versionView(tx,row);if(view.revision!==p.expectedRevision||!row.activatedAt)fail('stale','The activated version changed.');if(p.effectiveFrom<todayInKualaLumpur()||view.states.some(state=>state.effectiveFrom>p.effectiveFrom))fail('invalid','Stop overtime prospectively; retain recorded results.');await tx.insert(s.overtimePatternVersionState).values({tenantId:ctx.tenantId,versionId:row.id,sequence:view.states.length+1,state:'inactive',effectiveFrom:p.effectiveFrom,reason:p.reason,createdBy:ctx.userId??null});await event(tx,ctx,row.patternId,'version.stopped',{versionId:row.id,effectiveFrom:p.effectiveFrom,reason:p.reason});return {versionId:row.id};});}
// archiveOvertimePattern (delete as archive) is defined with the board 4197534a eligibility owners below.

/** Day Types Included of a stored definition; null when every day is included or they cannot be read. */
const storedDayTypes=(definition:unknown):string[]|null=>{const eligibility=(definition as {eligibility?:OvertimePattern['eligibility']}|null)?.eligibility;return eligibility?overtimeDayTypes(eligibility):null;};
async function activeVersionOn(tx:Tx,id:string,on:string){const [state]=await tx.select().from(s.overtimePatternVersionState).where(and(eq(s.overtimePatternVersionState.versionId,id),lte(s.overtimePatternVersionState.effectiveFrom,on))).orderBy(desc(s.overtimePatternVersionState.effectiveFrom),desc(s.overtimePatternVersionState.sequence)).limit(1);return state?.state==='active';}
export function saveOvertimePatternAssignment(ctx:SessionContext,p:{assignmentId?:string;expectedRevision?:number;versionId:string;target:OvertimeAssignmentTarget;priority:number;from:string;to:string|null;reason?:string}){return withAttendanceTenant(ctx,async tx=>{
 await lockConfiguration(tx,ctx);date(p.from);if(p.to)date(p.to);if(p.from<todayInKualaLumpur()||p.to&&p.to<=p.from||!Number.isInteger(p.priority)||p.priority<0||p.priority>9999)fail('invalid','Use prospective dates and an explicit whole-number priority.');const target=validateOvertimeAssignmentTarget(p.target),version=await versionRow(tx,ctx,p.versionId,true),pattern=await assertVersionAdmin(tx,ctx,version),companyIds=await companiesForVersion(tx,version.id);if(!version.activatedAt||pattern.archivedAt||!(await activeVersionOn(tx,version.id,p.from)))fail('unavailable','Choose an active version for the assignment start.');await validateReferencesTx(tx,ctx,target,companyIds);
 if(target.type==='individual'){bounded(target.employmentIds,500);for(const id of target.employmentIds){const [emp]=await tx.select({companyId:s.employment.companyId,allowed:sql<boolean>`app.can_admin_employment(${s.employment.id})`}).from(s.employment).where(and(eq(s.employment.id,uuid(id)),eq(s.employment.tenantId,ctx.tenantId))).limit(1);if(!emp?.allowed||!companyIds.includes(emp.companyId))fail('permission','A selected employee is outside the assignment company scope.');}}
 if(p.assignmentId){const [old]=await tx.select().from(s.overtimePatternAssignment).where(and(eq(s.overtimePatternAssignment.id,uuid(p.assignmentId)),eq(s.overtimePatternAssignment.tenantId,ctx.tenantId))).limit(1).for('update');if(!old||old.revision!==p.expectedRevision||old.supersededAt)fail('stale','The assignment changed.');await assertVersionAdmin(tx,ctx,await versionRow(tx,ctx,old.versionId));const why=reason(p.reason??'');await tx.update(s.overtimePatternAssignment).set(old.validFrom<p.from?{validTo:p.from,closeReason:why,revision:old.revision+1}:{supersededAt:new Date(),closeReason:why,revision:old.revision+1}).where(eq(s.overtimePatternAssignment.id,old.id));await event(tx,ctx,version.patternId,'assignment.replaced',{previousAssignmentId:old.id,effectiveFrom:p.from,reason:why});}
 const peers=bounded(await tx.select().from(s.overtimePatternAssignment).where(and(eq(s.overtimePatternAssignment.tenantId,ctx.tenantId),eq(s.overtimePatternAssignment.priority,p.priority),isNull(s.overtimePatternAssignment.supersededAt),p.to?lt(s.overtimePatternAssignment.validFrom,p.to):undefined,or(isNull(s.overtimePatternAssignment.validTo),gt(s.overtimePatternAssignment.validTo,p.from)))).orderBy(asc(s.overtimePatternAssignment.id)).limit(501),500);
 for(const peer of peers){const peerTarget=peer.target as unknown as OvertimeAssignmentTarget;if(peerTarget.type!==target.type)continue;const otherCompanies=await companiesForVersion(tx,peer.versionId);if(!otherCompanies.some(id=>companyIds.includes(id)))continue;const obvious=target.type==='individual'&&peerTarget.type==='individual'?target.employmentIds.some(id=>peerTarget.employmentIds.includes(id)):target.type==='group'&&peerTarget.type==='group'&&(digest(target.condition)===digest(peerTarget.condition)||target.condition.type==='constant'&&target.condition.value&&peerTarget.condition.type==='constant'&&peerTarget.condition.value);if(obvious&&overtimeDayTypesOverlap(storedDayTypes(version.definition),storedDayTypes((await versionRow(tx,ctx,peer.versionId)).definition)))fail('conflict','Equal-priority assignments have overlapping effective scope. Choose an explicit priority or disjoint scope.');}
 const [row]=await tx.insert(s.overtimePatternAssignment).values({tenantId:ctx.tenantId,versionId:version.id,target:json(target),priority:p.priority,validFrom:p.from,validTo:p.to,createdBy:ctx.userId??null}).returning();if(target.type==='individual')await tx.insert(s.overtimePatternAssignmentEmployment).values(target.employmentIds.map(employmentId=>({tenantId:ctx.tenantId,assignmentId:row.id,employmentId})));await event(tx,ctx,pattern.id,'assignment.saved',{assignmentId:row.id,versionId:version.id,target,priority:p.priority,from:p.from,to:p.to});return {assignmentId:row.id,revision:row.revision};
 });}
export function closeOvertimePatternAssignment(ctx:SessionContext,p:{assignmentId:string;expectedRevision:number;effectiveTo:string;reason:string}){return withAttendanceTenant(ctx,async tx=>{await lockConfiguration(tx,ctx);date(p.effectiveTo);reason(p.reason);const [row]=await tx.select().from(s.overtimePatternAssignment).where(and(eq(s.overtimePatternAssignment.tenantId,ctx.tenantId),eq(s.overtimePatternAssignment.id,uuid(p.assignmentId)))).limit(1).for('update');if(!row||row.revision!==p.expectedRevision||row.supersededAt)fail('stale','The assignment changed.');const version=await versionRow(tx,ctx,row.versionId);await assertVersionAdmin(tx,ctx,version);if(p.effectiveTo<todayInKualaLumpur()||p.effectiveTo<=row.validFrom||row.validTo&&p.effectiveTo>row.validTo)fail('invalid','Close the assignment prospectively within its saved interval.');await tx.update(s.overtimePatternAssignment).set({validTo:p.effectiveTo,closeReason:p.reason,revision:row.revision+1}).where(eq(s.overtimePatternAssignment.id,row.id));await event(tx,ctx,version.patternId,'assignment.closed',{assignmentId:row.id,effectiveTo:p.effectiveTo,reason:p.reason});return {assignmentId:row.id,revision:row.revision+1};});}
export type StoredOvertimeResolution=OvertimeResolution|{status:'policy';policyRevisionId:string;trace:unknown[]}|{status:'legacy';versionId:string|null;ruleId:string|null;reason:'recorded_legacy'|'compatibility_unavailable';trace:unknown[]};
/** 94b2edd0 — patterns whose Day Types Included never share a day may now sit at one priority (a Workday pattern beside a
 * Rest Day pattern; eligibilityConflictsTx). On any one day at most one of them applies, so an equal-priority refusal is
 * settled by the recorded day's type: tied patterns that leave the day out are set aside and the shared resolver decides
 * again. When none of the tied patterns includes the day, one stays and evaluates to no eligible overtime, as a single
 * pattern would. Nothing else is touched: any other refusal, an unknown day type or an unreadable eligibility still refuses. */
async function settleDayTypeTieTx(tx:Tx,candidates:OvertimeCandidate[],facts:OvertimeFacts,on:string,resolved:OvertimeResolution):Promise<OvertimeResolution>{
 const day=facts.dayType;if(resolved.status!=='refused'||resolved.issues[0]?.code!=='conflict'||day?.state!=='known'||typeof day.value!=='string')return resolved;
 const matched=resolved.trace.filter(row=>row.kind==='assignment'&&row.data.match==='true').map(row=>({id:row.id,rank:Number(row.data.rank),priority:Number(row.data.priority)}));
 const rank=Math.max(...matched.map(row=>row.rank)),priority=Math.max(...matched.filter(row=>row.rank===rank).map(row=>row.priority));
 const tied=new Set(matched.filter(row=>row.rank===rank&&row.priority===priority).map(row=>row.id));
 const versions=[...new Set(candidates.filter(row=>tied.has(row.assignmentId)).map(row=>row.patternVersionId))];
 const definitions=await tx.select({id:s.overtimePatternVersion.id,definition:s.overtimePatternVersion.definition}).from(s.overtimePatternVersion).where(inArray(s.overtimePatternVersion.id,versions)).limit(OVERTIME_LIMITS.candidates);
 const types=new Map(definitions.map(row=>[row.id,storedDayTypes(row.definition)]));
 const leavesDayOut=(row:OvertimeCandidate)=>{const included=types.get(row.patternVersionId);return tied.has(row.assignmentId)&&Array.isArray(included)&&!included.includes(day.value as string);};
 const out=candidates.filter(leavesDayOut);if(!out.length)return resolved;
 const kept=out.length===tied.size?out[0].assignmentId:null;
 return resolveOvertimePattern(candidates.filter(row=>!leavesDayOut(row)||row.assignmentId===kept),facts,on);
}
export async function resolveOvertimePatternTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string;recordedFacts:OvertimeFacts;resolvedLegacyRuleId:string|null}):Promise<StoredOvertimeResolution>{
 gate(ctx);uuid(p.employmentId);date(p.date);const [source]=await tx.select().from(s.attendanceOvertimeSource).where(and(eq(s.attendanceOvertimeSource.tenantId,ctx.tenantId),eq(s.attendanceOvertimeSource.employmentId,p.employmentId),eq(s.attendanceOvertimeSource.attendanceDate,p.date))).limit(1);
 if(source?.currentCalculationId){const [recorded]=await tx.select().from(s.attendanceOvertimeCalculation).where(eq(s.attendanceOvertimeCalculation.id,source.currentCalculationId)).limit(1);if(recorded?.versionId&&recorded.assignmentId)return {status:'selected',patternVersionId:recorded.versionId,assignmentId:recorded.assignmentId,trace:[{kind:'assignment',id:recorded.assignmentId,data:{source:'recordedCalculation',calculationId:recorded.id}}]};}
 const company=p.recordedFacts.companyId;if(company?.state!=='known'||!company.value)return {status:'refused',issues:[{code:'unknown',path:'companyId',severity:'error',detail:'The dated company is unavailable.'}],trace:[]};
 // Board 4197534a: one statement reads every candidate with its company set (assignment + version companies + the
 // version's latest state on the date + the archived filter), feeding the unchanged pure resolver. No per-candidate read.
 const rows=bounded(await tx.execute(sql`select a.id,a.version_id,a.priority,to_char(a.valid_from,'YYYY-MM-DD') as valid_from,to_char(a.valid_to,'YYYY-MM-DD') as valid_to,a.target,
   (select array_agg(co.company_id::text order by co.company_id) from overtime_pattern_version_company co where co.version_id=a.version_id) as companies
  from overtime_pattern_assignment a join overtime_pattern_version v on v.id=a.version_id join overtime_pattern pat on pat.id=v.pattern_id
  where a.tenant_id=${ctx.tenantId}::uuid and a.superseded_at is null and a.valid_from<=${p.date}::date and (a.valid_to is null or a.valid_to>${p.date}::date) and pat.archived_at is null
   and exists(select 1 from overtime_pattern_version_company co where co.version_id=a.version_id and co.company_id=${company.value}::uuid)
   and (select st.state from overtime_pattern_version_state st where st.version_id=v.id and st.effective_from<=${p.date}::date order by st.effective_from desc,st.sequence desc limit 1)='active'
  order by a.id limit ${OVERTIME_LIMITS.candidates+1}`) as unknown as {id:string;version_id:string;priority:number;valid_from:string;valid_to:string|null;target:OvertimeAssignmentTarget;companies:string[]}[],OVERTIME_LIMITS.candidates);
 const candidates:OvertimeCandidate[]=rows.map(row=>({assignmentId:row.id,patternVersionId:row.version_id,priority:Number(row.priority),from:row.valid_from,to:row.valid_to,companyIds:row.companies??[],target:row.target}));
 const resolved=await settleDayTypeTieTx(tx,candidates,p.recordedFacts,p.date,resolveOvertimePattern(candidates,p.recordedFacts,p.date));if(resolved.status!=='none')return resolved;
 if(!p.resolvedLegacyRuleId)return {status:'legacy',versionId:null,ruleId:null,reason:'compatibility_unavailable',trace:resolved.trace};
 const [binding]=await tx.select({versionId:s.overtimePatternLegacyBinding.versionId}).from(s.overtimePatternLegacyBinding).innerJoin(s.overtimePatternVersion,eq(s.overtimePatternVersion.id,s.overtimePatternLegacyBinding.versionId)).innerJoin(s.attendanceRule,eq(s.attendanceRule.id,s.overtimePatternLegacyBinding.ruleId)).where(and(eq(s.overtimePatternLegacyBinding.tenantId,ctx.tenantId),eq(s.overtimePatternLegacyBinding.ruleId,uuid(p.resolvedLegacyRuleId)),lte(s.overtimePatternLegacyBinding.effectiveFrom,p.date))).orderBy(desc(s.overtimePatternLegacyBinding.effectiveFrom),desc(s.overtimePatternVersion.ordinal)).limit(1);
 return {status:'legacy',versionId:binding?.versionId??null,ruleId:p.resolvedLegacyRuleId,reason:binding?'recorded_legacy':'compatibility_unavailable',trace:resolved.trace};
}

function validateSnapshot(snapshot:CanonicalOvertimeSnapshot,ctx:SessionContext,p:{employmentId:string;date:string},source?:typeof s.attendanceOvertimeSource.$inferSelect){
 const input=snapshot.input;if(!input||input.source.tenantId!==ctx.tenantId||input.source.employmentId!==p.employmentId||input.source.date!==p.date||source&&input.source.attendanceId!==source.attendanceId)fail('invalid','Canonical overtime input identity does not match Attendance.');
 for(const value of [input.source.inputDigest,input.source.approvalDigest,snapshot.referenceDigest])if(!/^[0-9a-f]{64}$/.test(value))fail('invalid','The canonical input reader must supply complete digests.');
 if(input.currency.minorScale!==currencyMinorScale(input.currency.code))fail('invalid','Use canonical currency precision.');
 if(snapshot.attendanceGroupPolicy){
  const policy=snapshot.attendanceGroupPolicy;uuid(policy.id);uuid(policy.companyId);uuid(policy.ruleId);date(policy.effectiveFrom);
  const company=input.facts.companyId,group=input.facts.scheduleGroupId;
  if(policy.effectiveFrom>p.date||!Number.isSafeInteger(policy.ordinal)||policy.ordinal<1
   ||company?.state!=='known'||company.value!==policy.companyId||group?.state!=='known'||group.value!==policy.ruleId
   ||snapshot.resolvedLegacyRuleId!==policy.ruleId)fail('unavailable','The dated policy does not bind the recorded employer and Schedule Group.');
  if(!policy.activation)fail('unavailable','The dated policy activation evidence is unavailable.');
  uuid(policy.activation.actorUserId);
  if(!Number.isSafeInteger(policy.activation.epoch)||policy.activation.epoch<0||!Number.isFinite(Date.parse(policy.activation.recordedAt))||typeof policy.activation.reason!=='string'||!policy.activation.reason.trim())
   fail('unavailable','The dated policy activation evidence is unavailable.');
  validateEffectiveAttendanceGroupPolicy(policy,4320);
 }
 if(source){const company=input.facts.companyId;if(company?.state!=='known'||company.value!==source.companyId)fail('unavailable','Canonical dated company does not match the recorded overtime source.');}
}
async function snapshotResolutionTx(tx:Tx,ctx:SessionContext,snapshot:CanonicalOvertimeSnapshot,p:{employmentId:string;date:string}):Promise<StoredOvertimeResolution>{
 if(snapshot.attendanceGroupPolicy)return {status:'policy',policyRevisionId:snapshot.attendanceGroupPolicy.id,
  trace:[{kind:'condition',id:'attendanceGroupPolicy',data:{policyRevisionId:snapshot.attendanceGroupPolicy.id,
   ordinal:snapshot.attendanceGroupPolicy.ordinal,authority:'canonicalPolicySelection'}}]};
 return resolveOvertimePatternTx(tx,ctx,{...p,recordedFacts:snapshot.input.facts,resolvedLegacyRuleId:snapshot.resolvedLegacyRuleId});
}
async function selectedInput(tx:Tx,ctx:SessionContext,snapshot:CanonicalOvertimeSnapshot,p:{employmentId:string;date:string},mode:'actual'|'preview'){
 const resolution=await snapshotResolutionTx(tx,ctx,snapshot,p);
 if(resolution.status!=='selected')return {resolution,input:null,version:null,evaluation:null,duration:null,durationInputDigest:null};
 const version=await versionRow(tx,ctx,resolution.patternVersionId),input={...snapshot.input,mode,patternVersionId:version.id,assignmentId:resolution.assignmentId} as OvertimeInput;let evaluation:OvertimeEvaluation,duration:OvertimeDurationEvaluation|null=null,durationInputDigest:string|null=null;
 try{const definition=validateOvertimePattern(version.definition);durationInputDigest=createHash('sha256').update(JSON.stringify(overtimeDurationProofInput(definition,input))).digest('hex');duration=evaluateOvertimePatternDuration(definition,input);await validateReferencesTx(tx,ctx,definition,await companiesForVersion(tx,version.id),true);evaluation=evaluateOvertimePattern(definition,input);}catch(error){
  // Only finite domain refusals become reviewable evidence. Database/system failures must reach the
  // action's private incident logger, never a saved issue exposing raw SQL or internal error text.
  if(!(error instanceof OvertimePatternError)&&!(error instanceof OvertimeOwnerError))throw error;
  const issue:OvertimeIssue=error instanceof OvertimePatternError?error.issue:{code:'invalid',path:'references',severity:'error',detail:error.code==='permission'?'A required overtime reference is outside the current authority.':'A required overtime reference is unavailable or changed.'};
  evaluation={status:'refused',source:input.source,patternVersionId:input.patternVersionId,assignmentId:input.assignmentId,transferable:false,issues:[issue],trace:resolution.trace};
 }
 return {resolution,input,version,evaluation,duration,durationInputDigest};
}
export type OvertimeRecordOutcome={status:'legacy';sourceId:string;revision:number;resolution:Extract<StoredOvertimeResolution,{status:'legacy'}>}|{status:'recorded';sourceId:string;calculationId:string;revision:number;policyRevisionId?:string;policyFinancialContract?:PolicyFinancialContract;policyFinancialDurationContract?:PolicyFinancialDurationContract;policyLatenessAfterOffset?:{lateMinutes:number;offsetMinutes:number;remainingMinutes:number}|null;policyMinuteDeduction?:OvertimeDeductionFigures|null;evaluation:OvertimeEvaluation|null;duration:OvertimeDurationEvaluation|null;resolution:Exclude<StoredOvertimeResolution,{status:'legacy'}>};
/** Bind ONCE in trusted server integration. No action accepts a reader, result, role flags or handle JSON. */
/** Board 948d1662 — a quantity line stores its exact converted quantity beside the (zero) amount; a money line stores none. */
const lineQuantity=(line:{quantity?:OvertimeQuantity})=>line.quantity?{quantityUnit:line.quantity.unit,quantityNumerator:line.quantity.numerator,quantityDenominator:line.quantity.denominator}:{};
export function createOvertimeCalculationOwner(readCanonicalInputsTx:CanonicalOvertimeReader){
 const handles=new WeakMap<object,{tx:Tx;principal:string;p:{employmentId:string;date:string};snapshotDigest:string;sourceId:string;resolutionDigest:string}>();const principal=(ctx:SessionContext)=>ctx.tenantId+':'+(ctx.userId??'');
 return {
  async prepareTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string}):Promise<PreparedOvertimeCalculation>{
   const source=await lockOvertimeSourceTx(tx,ctx,p);let snapshot=await readCanonicalInputsTx(tx,ctx,p);
   // Policy part guards validate live formula state. Hold a scoped read barrier on the configuration epoch through
   // commit, then re-read after any wait; a concurrent stop cannot turn raw clocking into a SQL fault.
   if(snapshot.attendanceGroupPolicy){
    // Attested work deliberately has an unknown raw trace. The raw subject/day barrier
    // protects the same configuration epoch without treating a fake schedule trace as proof.
    // The canonical re-read below still proves the immutable testimony and private final effect.
    if(snapshot.policyRawEffectSource?.attested)await tx.execute(sql`select app.lock_attendance_policy_raw_context(${p.employmentId}::uuid,${p.date}::date)`);
    else await tx.execute(sql`select app.lock_attendance_policy_execution_context(${p.employmentId}::uuid,${p.date}::date)`);
    snapshot=await readCanonicalInputsTx(tx,ctx,p);
   }
   validateSnapshot(snapshot,ctx,p,source);const resolution=await snapshotResolutionTx(tx,ctx,snapshot,p);const handle=Object.freeze({});handles.set(handle,{tx,principal:principal(ctx),p:{...p},snapshotDigest:digest(snapshot),sourceId:source.id,resolutionDigest:digest(resolution)});return handle as PreparedOvertimeCalculation;},
  async recordTx(tx:Tx,ctx:SessionContext,p:{prepared:PreparedOvertimeCalculation;expectedCurrentRevision:number;reason?:string}):Promise<OvertimeRecordOutcome>{
   gate(ctx);const handle=p.prepared as object,bound=handle&&handles.get(handle);if(!bound||bound.tx!==tx||bound.principal!==principal(ctx))fail('permission','Use a fresh canonical input handle from this transaction and principal.');handles.delete(handle);
   const source=await lockOvertimeSourceTx(tx,ctx,bound.p);if(source.id!==bound.sourceId||source.revision!==p.expectedCurrentRevision)fail('stale','The overtime source changed.');const snapshot=await readCanonicalInputsTx(tx,ctx,bound.p);validateSnapshot(snapshot,ctx,bound.p,source);if(digest(snapshot)!==bound.snapshotDigest)fail('stale','Attendance, approval, Personnel or pay inputs changed after preparation.');const selected=await selectedInput(tx,ctx,snapshot,bound.p,'actual');if(digest(selected.resolution)!==bound.resolutionDigest)fail('stale','The applicable overtime assignment changed.');
   if(selected.resolution.status==='legacy')return {status:'legacy',sourceId:source.id,revision:source.revision,resolution:selected.resolution};
   const active=await tx.select({id:s.overtimeSourceSettlement.id}).from(s.overtimeSourceSettlement).where(and(eq(s.overtimeSourceSettlement.sourceId,source.id),isNull(s.overtimeSourceSettlement.releasedAt))).limit(1);if(active.length)fail('conflict','The canonical Payroll or TOIL owner must release an unfinalized contribution before replacing this result.');
   const evaluation=selected.evaluation,why=reason(p.reason??'Canonical Attendance calculation'),calculationId=randomUUID(),ordinal=source.revision+1,input=selected.input??{...snapshot.input,mode:'actual',patternVersionId:null,assignmentId:null};
   const policyParts=materializeAttendancePolicyProposalParts({source:snapshot.input.source,policy:snapshot.attendanceGroupPolicy,
    context:snapshot.policyExecutionContext,work:snapshot.policyWorkInput,formulas:snapshot.policyFormulaInput,durationFormulas:snapshot.policyDurationFormulaInput,approvals:snapshot.policyApprovalInput,proposal:snapshot.policyExecutionProposal,rawEffect:snapshot.policyRawEffectSource,planQuantityScope:snapshot.policyPlanQuantityScope});
   if(policyParts===null)fail('unavailable','The complete policy proposal does not bind its canonical source.');
   const policyFinancial=snapshot.attendanceGroupPolicy?attendancePolicyFinancialContract({tenantId:ctx.tenantId,
    companyId:source.companyId,employmentId:source.employmentId,sourceId:source.id,calculationId,date:source.attendanceDate},snapshot):undefined;
   const independent=attendancePolicyIndependentSource(snapshot);
   const policyFinancialDuration=snapshot.attendanceGroupPolicy&&independent?attendancePolicyFinancialDurationContract({tenantId:ctx.tenantId,
    companyId:source.companyId,employmentId:source.employmentId,sourceId:source.id,calculationId,date:source.attendanceDate},independent):undefined;
   const preparedDuration=policyFinancialDuration?.state==='prepared'?policyFinancialDuration:null;
   const preparedPolicy=policyFinancial?.state==='prepared'?policyFinancial:null;
   const recordedOutcome=preparedPolicy?'ready' as const:evaluation?.status??'refused';
   const recordedDurationOutcome=preparedDuration?'ready' as const:selected.duration?.status??'refused';
   const recordedDurationDigest=preparedDuration?.durationDigest??selected.durationInputDigest;
   const recordedTransferable=preparedPolicy?true:evaluation?.transferable??false;
   const recordedNumerator=preparedDuration?String(preparedDuration.minutes):selected.duration&&selected.duration.status!=='refused'?selected.duration.payableMinutes.numerator:null;
   const recordedDenominator=preparedDuration?'1':selected.duration&&selected.duration.status!=='refused'?selected.duration.payableMinutes.denominator:null;

   const policyCoverage=snapshot.attendanceGroupPolicy&&snapshot.policyExecutionProposal?attendancePolicySourceReservationCoverage({tenantId:ctx.tenantId,companyId:source.companyId,employmentId:source.employmentId,sourceId:source.id,calculationId,date:source.attendanceDate},snapshot):undefined;
   const storedInputs=json(input),storedEvidence=json({evaluation:evaluation??null,duration:selected.duration,resolution:selected.resolution,...(snapshot.attendanceGroupPolicy?{policyFinancialContract:policyFinancial,policyFinancialDurationContract:policyFinancialDuration,attendanceGroupPolicy:snapshot.attendanceGroupPolicy,policyExecutionContext:snapshot.policyExecutionContext,policyClockSource:snapshot.policyClockSource,policyClockReview:snapshot.policyClockReview,policyRawEffectSource:snapshot.policyRawEffectSource,policyClockMeasurements:snapshot.policyClockMeasurements,policyWorkInput:snapshot.policyWorkInput,policyApprovalInput:snapshot.policyApprovalInput,policyFormulaInput:snapshot.policyFormulaInput,policyDurationFormulaInput:snapshot.policyDurationFormulaInput,policyPricingFacts:snapshot.policyPricingFacts,...(snapshot.policyMoneyScope?{policyMoneyScope:snapshot.policyMoneyScope}:{}),policyExecutionProposal:snapshot.policyExecutionProposal,...(snapshot.policyPlanQuantityScope?{policyPlanQuantityScope:snapshot.policyPlanQuantityScope}:{}),policyDurationReplay:attendancePolicyDurationReplay(snapshot),policyCashReplay:attendancePolicyCashReplay(snapshot),policyPricingProposal:attendancePolicyPricingProposal(snapshot),policyCoverage,policyApprovedPlanQuantity:attendancePolicyApprovedPlanQuantity(snapshot),policyCapturedCoverage:attendancePolicyCapturedCoverageProposal({tenantId:ctx.tenantId,companyId:source.companyId,employmentId:source.employmentId,sourceId:source.id,calculationId,date:source.attendanceDate},snapshot)}:{})});
   // Keep a complete witness or refuse OT before any header/line write. Expanded JSON is a
   // conservative storage budget: the DB's jsonb text adds spacing too. Never truncate proofs
   // or let duplicated parent/line evidence turn valid raw clocking into a SQL constraint fault.
   if(Buffer.byteLength(JSON.stringify(storedInputs,null,1),'utf8')>1048576
    ||Buffer.byteLength(JSON.stringify(storedEvidence,null,1),'utf8')>OVERTIME_LIMITS.evidenceBytes)
    fail('unavailable','Complete overtime evidence exceeds its storage budget. Review the source and formula complexity.');
   await tx.insert(s.attendanceOvertimeCalculation).values({id:calculationId,tenantId:ctx.tenantId,companyId:source.companyId,sourceId:source.id,...(snapshot.attendanceGroupPolicy?{bindingKind:'attendanceGroupPolicy' as const,policyRevisionId:snapshot.attendanceGroupPolicy.id,policyPartCount:policyParts.length}:{}),versionId:selected.version?.id??null,assignmentId:selected.resolution.status==='selected'?selected.resolution.assignmentId:null,ordinal,inputDigest:snapshot.input.source.inputDigest,approvalDigest:snapshot.input.source.approvalDigest,referenceDigest:snapshot.referenceDigest,outcome:recordedOutcome,durationOutcome:recordedDurationOutcome,durationInputDigest:recordedDurationDigest,currency:snapshot.input.currency.code,minorScale:snapshot.input.currency.minorScale,approvalStatus:snapshot.attendanceGroupPolicy?attendancePolicyRecordedApprovalStatus(snapshot):snapshot.input.approval.status,transferable:recordedTransferable,payableNumerator:recordedNumerator,payableDenominator:recordedDenominator,reason:why});
   await tx.insert(s.attendanceOvertimeCalculationEvidence).values({calculationId,tenantId:ctx.tenantId,companyId:source.companyId,inputs:storedInputs,evidence:storedEvidence});
   if(policyParts.length)await tx.insert(s.attendanceOvertimePolicyPart).values(policyParts.map(part=>({...part,
    calculationId,tenantId:ctx.tenantId,companyId:source.companyId,inputDigest:snapshot.input.source.inputDigest})));
   if(preparedPolicy)await tx.insert(s.attendanceOvertimeLine).values(preparedPolicy.lines.map(row=>({
    tenantId:ctx.tenantId,companyId:source.companyId,calculationId,lineKey:row.line.id,sequence:row.sequence,
    componentId:row.line.mapping.earningItemId,amountMinorUnits:row.line.amountMinorUnits,...lineQuantity(row.line),evidence:json(row)})));
   if(evaluation&&evaluation.status==='ready'&&evaluation.lines.length)await tx.insert(s.attendanceOvertimeLine).values(evaluation.lines.map((line,sequence)=>({tenantId:ctx.tenantId,companyId:source.companyId,calculationId,lineKey:line.id,sequence,componentId:line.mapping.earningItemId,amountMinorUnits:line.amountMinorUnits,...lineQuantity(line),evidence:json(line)})));
   await tx.update(s.attendanceOvertimeSource).set({currentCalculationId:calculationId,revision:ordinal}).where(and(eq(s.attendanceOvertimeSource.id,source.id),eq(s.attendanceOvertimeSource.revision,p.expectedCurrentRevision)));
   await event(tx,ctx,source.id,'calculation.recorded',{sourceId:source.id,calculationId,ordinal,previousCalculationId:source.currentCalculationId,inputDigest:snapshot.input.source.inputDigest,approvalDigest:snapshot.input.source.approvalDigest,referenceDigest:snapshot.referenceDigest,outcome:recordedOutcome,versionId:selected.version?.id??null,reason:why},source.employmentId);
   return {status:'recorded',sourceId:source.id,calculationId,revision:ordinal,...(snapshot.attendanceGroupPolicy?{policyRevisionId:snapshot.attendanceGroupPolicy.id,policyFinancialContract:policyFinancial,policyFinancialDurationContract:policyFinancialDuration,
    policyLatenessAfterOffset:snapshot.policyExecutionProposal?.state==='proposed'?attendancePolicyLatenessAfterOffset(snapshot.attendanceGroupPolicy.policy,snapshot.policyExecutionProposal.duration):null,
    policyMinuteDeduction:snapshot.policyExecutionProposal?.state==='proposed'?attendancePolicyMinuteDeduction(snapshot.policyExecutionProposal.duration):null}:{}),evaluation,duration:selected.duration,resolution:selected.resolution};
  },
  async preview(ctx:SessionContext,p:{patternId:string;versionId:string;employmentId:string;date:string}):Promise<OvertimeEvaluation>{return withAttendanceTenant(ctx,async tx=>{await configurationReader(tx);date(p.date);const version=await versionRow(tx,ctx,p.versionId);if(version.patternId!==p.patternId)fail('invalid','Choose a version belonging to this pattern.');const snapshot=await readCanonicalInputsTx(tx,ctx,p);validateSnapshot(snapshot,ctx,p);if(snapshot.attendanceGroupPolicy)fail('unavailable','Dated policy preview requires its complete execution evidence.');const co=snapshot.input.facts.companyId;if(co?.state!=='known'||!co.value)fail('unavailable','The dated company is unavailable.');await administerCompanies(tx,ctx,[co.value]);if(!(await companiesForVersion(tx,version.id)).includes(co.value))fail('permission','The selected employee is outside this pattern company scope.');const definition=validateOvertimePattern(version.definition);await validateReferencesTx(tx,ctx,definition,[co.value],true);return evaluateOvertimePattern(definition,{...snapshot.input,mode:'preview',patternVersionId:version.id,assignmentId:'00000000-0000-0000-0000-000000000000'} as OvertimeInput);});},
  async previewSample(ctx:SessionContext,p:{patternId:string;versionId:string;sample:OvertimeInput}):Promise<OvertimeEvaluation>{return withAttendanceTenant(ctx,async tx=>{await configurationReader(tx);const version=await versionRow(tx,ctx,p.versionId);if(version.patternId!==p.patternId)fail('invalid','Choose a version belonging to this pattern.');await assertVersionAdmin(tx,ctx,version);const definition=validateOvertimePattern(version.definition),sample=json(p.sample) as unknown as OvertimeInput;date(sample.source.date);const zero='00000000-0000-0000-0000-000000000000',provenance={owner:'sample',reference:'sample',asOf:sample.source.date,basis:'sample'};
   const force=(value:unknown):unknown=>Array.isArray(value)?value.map(force):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,v])=>[key,key==='provenance'?provenance:force(v)])):value;const input=force(sample) as OvertimeInput;input.mode='preview';input.source={tenantId:ctx.tenantId,employmentId:zero,attendanceId:zero,date:sample.source.date,inputDigest:digest(sample),approvalDigest:digest(['sample',sample.approval])};input.patternVersionId=version.id;input.assignmentId=zero;input.currency=definition.currency;await validateReferencesTx(tx,ctx,definition,await companiesForVersion(tx,version.id),true);return evaluateOvertimePattern(definition,input);});},
 };
}
export async function readOvertimeCalculationTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string;revisionId?:string}){uuid(p.employmentId);date(p.date);const [source]=await tx.select().from(s.attendanceOvertimeSource).where(and(eq(s.attendanceOvertimeSource.tenantId,ctx.tenantId),eq(s.attendanceOvertimeSource.employmentId,p.employmentId),eq(s.attendanceOvertimeSource.attendanceDate,p.date))).limit(1);if(!source)return null;const permission=await tx.execute(sql`select app.can_admin_payroll_for(${source.companyId}::uuid) as allowed`) as unknown as {allowed:boolean}[];if(!permission[0]?.allowed)fail('permission','Only an authorized company financial administrator may read calculation evidence.');const id=p.revisionId?uuid(p.revisionId):source.currentCalculationId;if(!id)return {source,calculation:null,evidence:null,lines:[]};const [calculation]=await tx.select().from(s.attendanceOvertimeCalculation).where(and(eq(s.attendanceOvertimeCalculation.id,id),eq(s.attendanceOvertimeCalculation.sourceId,source.id))).limit(1);if(!calculation)return null;const [evidence]=await tx.select().from(s.attendanceOvertimeCalculationEvidence).where(eq(s.attendanceOvertimeCalculationEvidence.calculationId,id)).limit(1);const lines=bounded(await tx.select().from(s.attendanceOvertimeLine).where(eq(s.attendanceOvertimeLine.calculationId,id)).orderBy(asc(s.attendanceOvertimeLine.sequence),asc(s.attendanceOvertimeLine.id)).limit(16385),16384);if(calculation.bindingKind==='attendanceGroupPolicy'){
 const policyParts=await tx.select().from(s.attendanceOvertimePolicyPart).where(eq(s.attendanceOvertimePolicyPart.calculationId,id))
  .orderBy(asc(s.attendanceOvertimePolicyPart.sequence)).limit(4);
 if(!recordedAttendancePolicyProposalPartsMatch(source,calculation,evidence,policyParts)
  ||!recordedAttendancePolicyFinancialContractMatches(source,calculation,evidence,lines))
  fail('unavailable','The complete recorded policy proposal does not bind its parent evidence.');
 return {source,calculation,evidence:evidence??null,lines,policyParts};
}return {source,calculation,evidence:evidence??null,lines};}
export function readOvertimeCalculation(ctx:SessionContext,p:{employmentId:string;date:string;revisionId?:string}){return withAttendanceTenant(ctx,tx=>readOvertimeCalculationTx(tx,ctx,p));}

/** Invariant reads survive module removal; RLS still scopes the recorded source and claim. */
export async function readOvertimeSettlementForDayTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string}){
 uuid(p.employmentId);date(p.date);const [source]=await tx.select().from(s.attendanceOvertimeSource).where(and(eq(s.attendanceOvertimeSource.tenantId,ctx.tenantId),eq(s.attendanceOvertimeSource.employmentId,p.employmentId),eq(s.attendanceOvertimeSource.attendanceDate,p.date))).limit(1);if(!source)return null;
 const [settlement]=await tx.select().from(s.overtimeSourceSettlement).where(and(eq(s.overtimeSourceSettlement.sourceId,source.id),isNull(s.overtimeSourceSettlement.releasedAt))).limit(1);return {source,settlement:settlement??null};
}
/** Dates protected by an already banked claim, even after its source was recalculated.
 * This is a conservative Payroll-period safeguard, not fresh work, pricing or bank authority.
 * Read the immutable calculation pinned by the reservation, never its source's new current head.
 * Include zero-count parts too: refusing a reversal is safer than dropping a retained dated scope. */
export async function readOvertimeToilSettlementDatesTx(tx:Tx,ctx:SessionContext,
 p:{employmentId:string;date:string;toilAccrualId:string}):Promise<string[]>{
 const retained=await readOvertimeSettlementForDayTx(tx,ctx,p);
 if(!retained?.settlement)return [p.date];
 const {source,settlement}=retained;
 if(settlement.mode!=='toil'||settlement.toilAccrualId!==p.toilAccrualId)
  fail('unavailable','The retained overtime reservation belongs to another election.');
 if(settlement.coverageKind!=='policyPhysical')return [p.date];
 if(!settlement.coverageCalculationId)fail('unavailable','The policy reservation has no retained calculation.');
 const [calculation]=await tx.select({partCount:s.attendanceOvertimeCalculation.policyPartCount})
  .from(s.attendanceOvertimeCalculation).where(and(eq(s.attendanceOvertimeCalculation.id,settlement.coverageCalculationId),
   eq(s.attendanceOvertimeCalculation.tenantId,ctx.tenantId),eq(s.attendanceOvertimeCalculation.sourceId,source.id),
   eq(s.attendanceOvertimeCalculation.bindingKind,'attendanceGroupPolicy'))).limit(1);
 const parts=await tx.select({date:s.attendanceOvertimePolicyPart.calendarDate,sequence:s.attendanceOvertimePolicyPart.sequence})
  .from(s.attendanceOvertimePolicyPart).where(and(eq(s.attendanceOvertimePolicyPart.tenantId,ctx.tenantId),
   eq(s.attendanceOvertimePolicyPart.calculationId,settlement.coverageCalculationId)))
  .orderBy(asc(s.attendanceOvertimePolicyPart.sequence)).limit(4);
 if(!calculation||calculation.partCount<1||calculation.partCount>3||parts.length!==calculation.partCount
  ||parts.some((part,index)=>part.sequence!==index))fail('unavailable','The retained policy reservation dated scope is incomplete.');
 return [...new Set([p.date,...parts.map(part=>part.date)])];
}
async function lockExistingOvertimeSourceTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string}){
 uuid(p.employmentId);date(p.date);await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.tenantId+':'+p.employmentId},0))`);
 const [source]=await tx.select().from(s.attendanceOvertimeSource).where(and(eq(s.attendanceOvertimeSource.tenantId,ctx.tenantId),eq(s.attendanceOvertimeSource.employmentId,p.employmentId),eq(s.attendanceOvertimeSource.attendanceDate,p.date))).limit(1).for('update');if(!source)fail('unavailable','No recorded overtime source exists for this day.');return source;
}
export async function assertOvertimeSettlementAvailableTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string;mode:'cash'|'toil'}){
 const source=await lockExistingOvertimeSourceTx(tx,ctx,p);
 // A policy source must pass its actual current consumer replay before either settlement mode.
 // Stored duration/approval scalars never substitute for complete fresh source evidence.
 if(source.currentCalculationId){
  const [calculation]=await tx.select({id:s.attendanceOvertimeCalculation.id,bindingKind:s.attendanceOvertimeCalculation.bindingKind})
   .from(s.attendanceOvertimeCalculation).where(and(eq(s.attendanceOvertimeCalculation.id,source.currentCalculationId),eq(s.attendanceOvertimeCalculation.sourceId,source.id))).limit(1);
  if(!calculation)fail('unavailable','The current overtime calculation is unavailable.');
  if(calculation.bindingKind==='attendanceGroupPolicy'){
   if(p.mode==='cash'){
    const recorded=await readOvertimeCalculationTx(tx,ctx,p);
    if(!recorded?.calculation||recorded.calculation.id!==calculation.id||recorded.calculation.outcome!=='ready'
     ||!recorded.calculation.transferable)fail('unavailable','Only a complete payable policy parent may settle in cash.');
    const {canonicalOvertimePayrollInputTx}=await import('./overtime-input');
    const fresh=await canonicalOvertimePayrollInputTx(tx,ctx,p);
    const expected=attendancePolicyFinancialContract({tenantId:ctx.tenantId,companyId:source.companyId,
     employmentId:source.employmentId,sourceId:source.id,calculationId:calculation.id,date:source.attendanceDate},fresh);
    if(expected.state!=='prepared'||!isDeepStrictEqual(expected,(recorded.evidence?.evidence as Record<string,unknown>)?.policyFinancialContract))
     fail('stale','Current policy source, approval, formula or financial references changed.');
   }else{
    const {resolveOvertimePolicyDatedToilQualificationTx}=await import('./overtime-toil');
    // The election owner already retains each dated class. Revalidate through that same
    // salary-free dated owner; the legacy single-kind DTO cannot represent a mixed parent.
    const current=await resolveOvertimePolicyDatedToilQualificationTx(tx,ctx,p);
    if(!current||current.calculationId!==calculation.id||current.sourceRevision!==source.revision
     ||current.minutes<=0)fail('unavailable','Only complete current policy duration may settle in TOIL.');
   }
  }
 }
 // Source ownership serializes competing claims. Do not lock the claim before the cash batch:
 // canonical draft teardown owns batch -> claim and must be able to release while we wait.
 const [existing]=await tx.select().from(s.overtimeSourceSettlement).where(and(eq(s.overtimeSourceSettlement.sourceId,source.id),isNull(s.overtimeSourceSettlement.releasedAt))).limit(1);if(existing&&existing.mode!==p.mode)fail('conflict','The same overtime source cannot be settled in both cash and TOIL.');if(p.mode==='cash'){const [toil]=await tx.select({id:s.toilAccrual.id}).from(s.toilAccrual).where(and(eq(s.toilAccrual.tenantId,ctx.tenantId),eq(s.toilAccrual.employmentId,p.employmentId),eq(s.toilAccrual.workedDate,p.date),sql`${s.toilAccrual.status}<>'reversed'`)).limit(1);if(toil)fail('conflict','The canonical TOIL owner already holds this overtime day.');}return {source,existing:existing??null};
}
export type OvertimeSettlementReservation={employmentId:string;date:string}&({mode:'cash';calculationId:string|null;payrollBatchId:string}|{mode:'toil';toilAccrualId:string});
export async function reserveOvertimeSettlementTx(tx:Tx,ctx:SessionContext,p:OvertimeSettlementReservation){
 const {source,existing}=await assertOvertimeSettlementAvailableTx(tx,ctx,p);
 if(p.mode==='cash'){assertModuleGate(ctx,'payroll');const [batch]=await tx.select({id:s.payrollBatch.id,companyId:s.payrollBatch.companyId,status:s.payrollBatch.status,allowed:sql<boolean>`app.can_admin_payroll_for(${s.payrollBatch.companyId})`}).from(s.payrollBatch).where(and(eq(s.payrollBatch.tenantId,ctx.tenantId),eq(s.payrollBatch.id,uuid(p.payrollBatchId)),eq(s.payrollBatch.companyId,source.companyId))).limit(1).for('update');if(!batch?.allowed||batch.status!=='draft')fail('closed','Use an authorized draft Payroll run for a new overtime settlement.');if(p.calculationId!==source.currentCalculationId)fail('stale','Use the exact current overtime revision.');if(p.calculationId){const [calculation]=await tx.select().from(s.attendanceOvertimeCalculation).where(and(eq(s.attendanceOvertimeCalculation.id,uuid(p.calculationId)),eq(s.attendanceOvertimeCalculation.sourceId,source.id))).limit(1);if(!calculation||calculation.outcome!=='ready'||!calculation.transferable||!['approved','notRequired'].includes(calculation.approvalStatus))fail('unavailable','Only canonical approved payable overtime may settle in Payroll.');}else{const [attendance]=await tx.select({minutes:s.attendance.otMinutes}).from(s.attendance).where(eq(s.attendance.id,source.attendanceId)).limit(1);if(!attendance?.minutes||attendance.minutes<=0)fail('unavailable','Legacy cash settlement requires canonical positive overtime.');}
  if(existing){if(existing.payrollBatchId!==p.payrollBatchId||existing.calculationId!==p.calculationId||existing.formulaBindingId!==null)fail('conflict','This source already belongs to a different Payroll contribution.');return existing;}
 }else{if(!existing)assertModuleGate(ctx,'toil');const [accrual]=await tx.select().from(s.toilAccrual).where(and(eq(s.toilAccrual.tenantId,ctx.tenantId),eq(s.toilAccrual.id,uuid(p.toilAccrualId)),eq(s.toilAccrual.employmentId,source.employmentId),eq(s.toilAccrual.workedDate,source.attendanceDate))).limit(1).for('update');if(!accrual||accrual.status==='reversed')fail('unavailable','Use the canonical active TOIL accrual for this exact employee/date.');if(existing){if(existing.toilAccrualId!==p.toilAccrualId)fail('conflict','A different TOIL accrual holds this overtime source.');return existing;}}
 const [settlement]=await tx.insert(s.overtimeSourceSettlement).values({tenantId:ctx.tenantId,companyId:source.companyId,sourceId:source.id,mode:p.mode,ownerReference:p.mode==='cash'?{type:'payroll_batch',id:p.payrollBatchId}:{type:'toil_accrual',id:p.toilAccrualId},calculationId:p.mode==='cash'?p.calculationId:null,payrollBatchId:p.mode==='cash'?p.payrollBatchId:null,toilAccrualId:p.mode==='toil'?p.toilAccrualId:null}).returning();await event(tx,ctx,source.id,'settlement.reserved',{settlementId:settlement.id,mode:settlement.mode,calculationId:settlement.calculationId,payrollBatchId:settlement.payrollBatchId,toilAccrualId:settlement.toilAccrualId},source.employmentId);return settlement;
}
export async function releaseOvertimeSettlementTx(tx:Tx,ctx:SessionContext,p:{settlementId:string;expectedRevision:number;reason:string}){
 reason(p.reason);const [initial]=await tx.select().from(s.overtimeSourceSettlement).where(and(eq(s.overtimeSourceSettlement.tenantId,ctx.tenantId),eq(s.overtimeSourceSettlement.id,uuid(p.settlementId)))).limit(1);if(!initial)fail('unavailable','The overtime settlement is unavailable.');const [subject]=await tx.select().from(s.attendanceOvertimeSource).where(eq(s.attendanceOvertimeSource.id,initial.sourceId)).limit(1);if(!subject)fail('unavailable','The overtime source is unavailable.');await lockExistingOvertimeSourceTx(tx,ctx,{employmentId:subject.employmentId,date:subject.attendanceDate});
 // Match canonical draft teardown's batch -> settlement ordering. The employee/source lock
 // remains first; no configuration wait is introduced by release.
 if(initial.mode==='cash'&&initial.payrollBatchId){assertModuleGate(ctx,'payroll');
  await tx.select({id:s.payrollBatch.id}).from(s.payrollBatch).where(eq(s.payrollBatch.id,initial.payrollBatchId)).limit(1).for('update');}
 const [settlement]=await tx.select().from(s.overtimeSourceSettlement).where(eq(s.overtimeSourceSettlement.id,initial.id)).limit(1).for('update');if(settlement.revision!==p.expectedRevision||settlement.releasedAt)fail('stale','The settlement changed.');if(settlement.mode==='cash'){assertModuleGate(ctx,'payroll');const [batch]=await tx.select().from(s.payrollBatch).where(eq(s.payrollBatch.id,settlement.payrollBatchId!)).limit(1).for('update');const proof=await tx.execute(sql`select app.can_admin_payroll_for(${settlement.companyId}::uuid) as allowed`) as unknown as {allowed:boolean}[];if(!proof[0]?.allowed||!batch||batch.status!=='draft'||(await tx.select({id:s.payslip.id}).from(s.payslip).where(eq(s.payslip.batchId,batch.id)).limit(1)).length)fail('closed','Reverse/reset the canonical unfinalized Payroll contribution before releasing it.');}else{const [accrual]=await tx.select().from(s.toilAccrual).where(eq(s.toilAccrual.id,settlement.toilAccrualId!)).limit(1);if(accrual?.status!=='reversed')fail('conflict','Reverse the canonical TOIL accrual before releasing its source.');}
 await tx.update(s.overtimeSourceSettlement).set({releasedAt:new Date(),releaseReason:p.reason,revision:settlement.revision+1}).where(eq(s.overtimeSourceSettlement.id,settlement.id));await event(tx,ctx,subject.id,'settlement.released',{settlementId:settlement.id,mode:settlement.mode,reason:p.reason},subject.employmentId);return {settlementId:settlement.id,revision:settlement.revision+1};
}
export type OvertimeCashSettlementRead={settlement:typeof s.overtimeSourceSettlement.$inferSelect;source:typeof s.attendanceOvertimeSource.$inferSelect;calculation:typeof s.attendanceOvertimeCalculation.$inferSelect|null;evidence:typeof s.attendanceOvertimeCalculationEvidence.$inferSelect|null;lines:(typeof s.attendanceOvertimeLine.$inferSelect)[]};
export async function readOvertimeCashSettlementsTx(tx:Tx,ctx:SessionContext,p:{batchId:string}):Promise<OvertimeCashSettlementRead[]>{
 assertModuleGate(ctx,'payroll');const [batch]=await tx.select({id:s.payrollBatch.id,companyId:s.payrollBatch.companyId,allowed:sql<boolean>`app.can_admin_payroll_for(${s.payrollBatch.companyId})`}).from(s.payrollBatch).where(and(eq(s.payrollBatch.tenantId,ctx.tenantId),eq(s.payrollBatch.id,uuid(p.batchId)))).limit(1);if(!batch?.allowed)fail('permission','The Payroll run is outside your financial authority.');
 const rows=bounded(await tx.select({settlement:s.overtimeSourceSettlement,source:s.attendanceOvertimeSource}).from(s.overtimeSourceSettlement).innerJoin(s.attendanceOvertimeSource,eq(s.attendanceOvertimeSource.id,s.overtimeSourceSettlement.sourceId)).where(and(eq(s.overtimeSourceSettlement.tenantId,ctx.tenantId),eq(s.overtimeSourceSettlement.payrollBatchId,batch.id),eq(s.overtimeSourceSettlement.companyId,batch.companyId),eq(s.overtimeSourceSettlement.mode,'cash'),isNull(s.overtimeSourceSettlement.releasedAt))).orderBy(asc(s.attendanceOvertimeSource.employmentId),asc(s.attendanceOvertimeSource.attendanceDate),asc(s.overtimeSourceSettlement.id)).limit(5001),5000);
 const result:OvertimeCashSettlementRead[]=[];let bytes=0;for(const row of rows){let calculation:OvertimeCashSettlementRead['calculation']=null,evidence:OvertimeCashSettlementRead['evidence']=null,lines:OvertimeCashSettlementRead['lines']=[];if(row.settlement.calculationId&&!row.settlement.formulaBindingId){[calculation]=await tx.select().from(s.attendanceOvertimeCalculation).where(and(eq(s.attendanceOvertimeCalculation.id,row.settlement.calculationId),eq(s.attendanceOvertimeCalculation.sourceId,row.source.id))).limit(1);[evidence]=await tx.select().from(s.attendanceOvertimeCalculationEvidence).where(eq(s.attendanceOvertimeCalculationEvidence.calculationId,row.settlement.calculationId)).limit(1);lines=bounded(await tx.select().from(s.attendanceOvertimeLine).where(eq(s.attendanceOvertimeLine.calculationId,row.settlement.calculationId)).orderBy(asc(s.attendanceOvertimeLine.sequence),asc(s.attendanceOvertimeLine.id)).limit(16385),16384);if(!calculation||!evidence||row.source.currentCalculationId!==calculation.id)fail('stale','A cash settlement no longer binds the current immutable calculation.');}const item={...row,calculation,evidence,lines};bytes+=Buffer.byteLength(JSON.stringify(item));if(bytes>20*1024*1024)fail('limit','Narrow the Payroll run: overtime evidence exceeds the bounded read size.');result.push(item);}return result;
}
export async function listCoveredOvertimeDaysTx(tx:Tx,ctx:SessionContext,p:{employmentIds:readonly string[];from:string;to:string}){
 bounded([...p.employmentIds],5000).forEach(uuid);date(p.from);date(p.to);if(p.to<p.from)fail('invalid','Choose an ordered overtime date interval.');if(!p.employmentIds.length)return [];
 const calculations=bounded(await tx.select({sourceId:s.attendanceOvertimeSource.id,employmentId:s.attendanceOvertimeSource.employmentId,date:s.attendanceOvertimeSource.attendanceDate,companyId:s.attendanceOvertimeSource.companyId,calculationId:s.attendanceOvertimeCalculation.id,versionId:s.attendanceOvertimeCalculation.versionId,outcome:s.attendanceOvertimeCalculation.outcome,inputDigest:s.attendanceOvertimeCalculation.inputDigest,approvalDigest:s.attendanceOvertimeCalculation.approvalDigest,referenceDigest:s.attendanceOvertimeCalculation.referenceDigest}).from(s.attendanceOvertimeSource).innerJoin(s.attendanceOvertimeCalculation,eq(s.attendanceOvertimeCalculation.id,s.attendanceOvertimeSource.currentCalculationId)).where(and(eq(s.attendanceOvertimeSource.tenantId,ctx.tenantId),inArray(s.attendanceOvertimeSource.employmentId,[...p.employmentIds]),gte(s.attendanceOvertimeSource.attendanceDate,p.from),lte(s.attendanceOvertimeSource.attendanceDate,p.to))).orderBy(asc(s.attendanceOvertimeSource.employmentId),asc(s.attendanceOvertimeSource.attendanceDate),asc(s.attendanceOvertimeSource.id)).limit(50001),50000).map(row=>({...row,coverage:'calculation' as const}));
 const unavailable=bounded(await tx.select({employmentId:s.attendance.employmentId,date:s.attendance.attendanceDate}).from(s.attendance).where(and(eq(s.attendance.tenantId,ctx.tenantId),inArray(s.attendance.employmentId,[...p.employmentIds]),gte(s.attendance.attendanceDate,p.from),lte(s.attendance.attendanceDate,p.to),sql`${s.attendance.calcTrace}->'overtimePattern'->>'status'='refused' and ${s.attendance.calcTrace}->'overtimePattern'->>'reason'='sourceUnavailable'`,sql`not exists(select 1 from attendance_overtime_source d where d.tenant_id=${s.attendance.tenantId} and d.employment_id=${s.attendance.employmentId} and d.attendance_date=${s.attendance.attendanceDate} and d.current_calculation_id is not null)`)).orderBy(asc(s.attendance.employmentId),asc(s.attendance.attendanceDate)).limit(50001),50000).map(row=>({...row,coverage:'sourceUnavailable' as const,sourceId:null,companyId:null,calculationId:null,versionId:null,outcome:'refused' as const,inputDigest:null,approvalDigest:null,referenceDigest:null}));
 const formulaClaims=bounded(await tx.select({sourceId:s.attendanceOvertimeSource.id,employmentId:s.attendanceOvertimeSource.employmentId,date:s.attendanceOvertimeSource.attendanceDate,companyId:s.attendanceOvertimeSource.companyId}).from(s.attendanceOvertimeSource).innerJoin(s.overtimeSourceSettlement,and(eq(s.overtimeSourceSettlement.sourceId,s.attendanceOvertimeSource.id),isNull(s.overtimeSourceSettlement.releasedAt),isNotNull(s.overtimeSourceSettlement.formulaBindingId))).where(and(inArray(s.attendanceOvertimeSource.employmentId,[...p.employmentIds]),gte(s.attendanceOvertimeSource.attendanceDate,p.from),lte(s.attendanceOvertimeSource.attendanceDate,p.to),isNull(s.attendanceOvertimeSource.currentCalculationId))).limit(50001),50000).map(row=>({...row,coverage:'formulaBinding' as const,calculationId:null,versionId:null,outcome:'ready' as const,inputDigest:null,approvalDigest:null,referenceDigest:null}));
 return bounded([...calculations,...unavailable,...formulaClaims],50000).sort((a,b)=>a.employmentId.localeCompare(b.employmentId)||a.date.localeCompare(b.date));
}

/** Release cash after draft teardown or the scoped retirement correction. No employee/source lock. */
export async function releaseOvertimeSettlementsForDraftTeardownTx(tx:Tx,ctx:SessionContext,p:{batchId:string;reason:string;retiredFormulaOnly?:boolean}):Promise<{released:number}>{
 assertModuleGate(ctx,'payroll');reason(p.reason);const [batch]=await tx.select({id:s.payrollBatch.id,status:s.payrollBatch.status,allowed:sql<boolean>`app.can_admin_payroll_for(${s.payrollBatch.companyId})`}).from(s.payrollBatch).where(and(eq(s.payrollBatch.tenantId,ctx.tenantId),eq(s.payrollBatch.id,uuid(p.batchId)))).limit(1).for('update');if(!batch?.allowed||batch.status!=='draft'||(await tx.select({id:s.payslip.id}).from(s.payslip).where(eq(s.payslip.batchId,batch.id)).limit(1)).length)fail('closed','Complete the canonical draft teardown before releasing overtime sources.');
 const claims=bounded(await tx.select().from(s.overtimeSourceSettlement).where(and(eq(s.overtimeSourceSettlement.tenantId,ctx.tenantId),eq(s.overtimeSourceSettlement.payrollBatchId,batch.id),isNull(s.overtimeSourceSettlement.releasedAt),p.retiredFormulaOnly?isNotNull(s.overtimeSourceSettlement.formulaBindingId):undefined)).orderBy(asc(s.overtimeSourceSettlement.id)).limit(5001),5000);
 for(const claim of claims){await tx.update(s.overtimeSourceSettlement).set({releasedAt:new Date(),releaseReason:p.reason,revision:claim.revision+1}).where(and(eq(s.overtimeSourceSettlement.id,claim.id),isNull(s.overtimeSourceSettlement.releasedAt)));await event(tx,ctx,claim.sourceId,'settlement.released',{settlementId:claim.id,payrollBatchId:batch.id,reason:p.reason,operation:p.retiredFormulaOnly?'retiredFormulaCorrection':'draftTeardown'});}
 return {released:claims.length};
}
/** Legacy edit hook snapshots DB-owned OT configuration, never a supplied definition. */
export async function recordLegacyOvertimeCompatibilityTx(tx:Tx,ctx:SessionContext,ruleId:string){
 await lockConfiguration(tx,ctx);uuid(ruleId);const [rule]=await tx.select().from(s.attendanceRule).where(and(eq(s.attendanceRule.tenantId,ctx.tenantId),eq(s.attendanceRule.id,ruleId))).limit(1);if(!rule)fail('unavailable','The legacy Schedule Group is unavailable.');
 const definitions=await tx.execute(sql`select jsonb_build_object('kind','legacy','ruleId',r.id,'applyToEarlyOt',r.apply_to_early_ot,'rows',coalesce((select jsonb_agg(to_jsonb(b) order by b.from_minutes,b.id) from attendance_rule_ot_row b where b.rule_id=r.id and b.tenant_id=r.tenant_id),'[]'::jsonb)) as value from attendance_rule r where r.id=${ruleId}::uuid and r.tenant_id=${ctx.tenantId}::uuid`) as unknown as {value:Record<string,unknown>}[];const definition=definitions[0]?.value;if(!definition)fail('unavailable','The legacy OT configuration is unavailable.');
 let [pattern]=await tx.select().from(s.overtimePattern).where(and(eq(s.overtimePattern.tenantId,ctx.tenantId),eq(s.overtimePattern.legacyRuleRef,ruleId))).limit(1);if(!pattern)[pattern]=await tx.insert(s.overtimePattern).values({tenantId:ctx.tenantId,kind:'legacy',legacyRuleRef:ruleId,legacyRuleId:ruleId}).returning();
 const [last]=await tx.select().from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.patternId,pattern.id)).orderBy(desc(s.overtimePatternVersion.ordinal)).limit(1);if(last&&digest(last.definition)===digest(definition))return {versionId:last.id,created:false};
 const [version]=await tx.insert(s.overtimePatternVersion).values({tenantId:ctx.tenantId,patternId:pattern.id,kind:'legacy',creationCompanyId:null,ordinal:(last?.ordinal??0)+1,name:rule.name,description:rule.description??'',definition,digest:digest(definition),activatedAt:new Date(),activatedBy:ctx.userId??null}).returning();await tx.insert(s.overtimePatternVersionState).values({tenantId:ctx.tenantId,versionId:version.id,sequence:1,state:rule.status==='active'?'active':'inactive',effectiveFrom:todayInKualaLumpur(),reason:'Canonical legacy OT edit snapshot',createdBy:ctx.userId??null});await tx.insert(s.overtimePatternLegacyBinding).values({tenantId:ctx.tenantId,legacyRuleRef:ruleId,ruleId,versionId:version.id,effectiveFrom:todayInKualaLumpur()});await event(tx,ctx,pattern.id,'legacy.snapshot.recorded',{ruleId,versionId:version.id,ordinal:version.ordinal,digest:version.digest});return {versionId:version.id,created:true};
}

export type OvertimeDurationRead={sourceId:string;employmentId:string;date:string;companyId:string;calculationId:string;status:'ready'|'ineligible'|'refused';durationStatus:'ready'|'ineligible'|'refused';durationInputDigest:string|null;versionId:string|null;payableExact:{unit:'minutes';numerator:string;denominator:string}|null};
export async function readOvertimeDurationsTx(tx:Tx,ctx:SessionContext,p:{entries:readonly {employmentId:string;date:string}[]}):Promise<OvertimeDurationRead[]>{
 bounded([...p.entries],5000).forEach(entry=>{uuid(entry.employmentId);date(entry.date);});if(!p.entries.length)return [];
 const rows=await tx.select({sourceId:s.attendanceOvertimeSource.id,employmentId:s.attendanceOvertimeSource.employmentId,date:s.attendanceOvertimeSource.attendanceDate,companyId:s.attendanceOvertimeSource.companyId,calculationId:s.attendanceOvertimeCalculation.id,status:s.attendanceOvertimeCalculation.outcome,durationStatus:s.attendanceOvertimeCalculation.durationOutcome,durationInputDigest:s.attendanceOvertimeCalculation.durationInputDigest,versionId:s.attendanceOvertimeCalculation.versionId,numerator:s.attendanceOvertimeCalculation.payableNumerator,denominator:s.attendanceOvertimeCalculation.payableDenominator}).from(s.attendanceOvertimeSource).innerJoin(s.attendanceOvertimeCalculation,eq(s.attendanceOvertimeCalculation.id,s.attendanceOvertimeSource.currentCalculationId)).where(and(eq(s.attendanceOvertimeSource.tenantId,ctx.tenantId),sql`exists(select 1 from jsonb_to_recordset(${JSON.stringify(p.entries)}::jsonb) as wanted("employmentId" uuid,date date) where wanted."employmentId"=${s.attendanceOvertimeSource.employmentId} and wanted.date=${s.attendanceOvertimeSource.attendanceDate})`)).orderBy(asc(s.attendanceOvertimeSource.employmentId),asc(s.attendanceOvertimeSource.attendanceDate));
 return rows.map(({numerator,denominator,...row})=>({...row,payableExact:numerator!==null&&denominator!==null?{unit:'minutes' as const,numerator,denominator}:null}));
}

/** Retained immutable definition for an existing cash obligation; never today's assignment selector. */
export async function readOvertimeCashDefinitionTx(tx:Tx,ctx:SessionContext,p:{versionId:string;assignmentId:string;companyId:string;employmentId:string;date:string;facts:OvertimeFacts}):Promise<{definition:OvertimePattern;versionId:string;assignmentId:string;companyIds:string[]}>{
 assertModuleGate(ctx,'payroll');uuid(p.versionId);uuid(p.assignmentId);uuid(p.companyId);uuid(p.employmentId);date(p.date);
 const proof=await tx.execute(sql`select app.can_admin_payroll_for(${p.companyId}::uuid) as allowed`) as unknown as {allowed:boolean}[];if(!proof[0]?.allowed)fail('permission','The recorded company is outside your financial authority.');
 const version=await versionRow(tx,ctx,p.versionId),companyIds=await companiesForVersion(tx,version.id);const [assignment]=await tx.select().from(s.overtimePatternAssignment).where(and(eq(s.overtimePatternAssignment.tenantId,ctx.tenantId),eq(s.overtimePatternAssignment.id,p.assignmentId),eq(s.overtimePatternAssignment.versionId,p.versionId),lte(s.overtimePatternAssignment.validFrom,p.date),or(isNull(s.overtimePatternAssignment.validTo),gt(s.overtimePatternAssignment.validTo,p.date)))).limit(1);
 if(version.kind!=='formula'||!version.activatedAt||!assignment||!companyIds.includes(p.companyId))fail('unavailable','The immutable cash definition does not match the recorded assignment/date/company.');
 const company=p.facts.companyId,employee=p.facts.employmentId;if(company?.state!=='known'||company.value!==p.companyId||employee?.state!=='known'||employee.value!==p.employmentId)fail('unavailable','Canonical assignment subject facts are unavailable.');
 // Check only this retained assignment's membership. Do not reselect today's winning policy.
 const membership=resolveOvertimePattern([{assignmentId:assignment.id,patternVersionId:version.id,priority:assignment.priority,from:assignment.validFrom,to:assignment.validTo,companyIds,target:validateOvertimeAssignmentTarget(assignment.target)}],p.facts,p.date);
 if(membership.status!=='selected'||membership.assignmentId!==assignment.id||membership.patternVersionId!==version.id)fail('unavailable','The recorded overtime assignment does not match this employee.');
 return {definition:validateOvertimePattern(version.definition),versionId:version.id,assignmentId:assignment.id,companyIds};
}

function overtimeRefreshDayWhere(ctx:SessionContext,p:{employmentId:string;date:string}){
 const day=s.attendance;
 return and(eq(day.tenantId,ctx.tenantId),eq(day.employmentId,p.employmentId),eq(day.attendanceDate,p.date));
}

function retainedOvertimeCalculation(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string}){
 const source=s.attendanceOvertimeSource;
 return tx.select({id:source.id}).from(source).where(and(
  eq(source.tenantId,ctx.tenantId),eq(source.employmentId,p.employmentId),
  eq(source.attendanceDate,p.date),sql`${source.currentCalculationId} is not null`,
 ));
}

const refusedOvertimeMarker=sql`${s.attendance.calcTrace}->'overtimePattern'->>'status'='refused' and ${s.attendance.calcTrace}->'overtimePattern'->>'reason'='sourceUnavailable'`;

/** Cheap canonical OT-stage detection. No salary/currency reader and no source creation.
 * Unknown dated company is not proof of absence when visible formula candidates exist. */
export async function hasOvertimePatternForDayTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string}):Promise<boolean>{
 uuid(p.employmentId);date(p.date);
 const recorded=retainedOvertimeCalculation(tx,ctx,p);
 const refused=tx.select({id:s.attendance.id}).from(s.attendance).where(and(overtimeRefreshDayWhere(ctx,p),refusedOvertimeMarker));
 const [retained]=await tx.execute<{present:boolean}>(sql`
  select case when exists (${recorded}) then true else exists (${refused}) end as present
 `);
 return retained?.present===true || await hasDatedOvertimePatternForDayTx(tx,ctx,p);
}

/** Refresh requires a visible day. Read its identity and retained coverage together
 * under the current transaction authority, including after approval status changes. */
export async function readOvertimeRefreshDayTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string}){
 const recorded=retainedOvertimeCalculation(tx,ctx,p);
 // Materialize the scoped day once so the retained path does not run a principal check.
 const [day]=await tx.execute<{id:string;retained:boolean;allowed:boolean;trace:unknown;attestedWorkCorrectionId:string|null}>(sql`
  with day as materialized (
   select ${s.attendance.id} as id, ${s.attendance.calcTrace} as trace,
    ${s.attendance.attestedWorkCorrectionId} as "attestedWorkCorrectionId",
    case when exists (${recorded}) then true else coalesce(${refusedOvertimeMarker},false) end as retained
   from ${s.attendance}
   where ${overtimeRefreshDayWhere(ctx,p)}
   limit 1
  )
  select day.*, case when retained then false else app.attendance_policy_principal_current() end as allowed
  from day
 `);
 if(!day)return null;
 uuid(p.employmentId);date(p.date);
 if(day.retained)return {id:day.id,hasPattern:true};
 const policy=await resolveRecordedAttendanceGroupPolicyFromDayTx(tx,ctx,p,day);
 return {id:day.id,hasPattern:policy.state==='policy'||policy.state==='unavailable'
  ||await hasDatedOvertimeFormulaForDayTx(tx,ctx,p)};
}

async function hasDatedOvertimePatternForDayTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string}):Promise<boolean>{
 return await hasRecordedAttendanceGroupPolicyTx(tx,ctx,p)||await hasDatedOvertimeFormulaForDayTx(tx,ctx,p);
}

async function hasDatedOvertimeFormulaForDayTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string}):Promise<boolean>{
 // Company proof can only narrow the formula candidates. A canonical input with
 // no possible candidate needs no dated assignment read. The invoker proof still
 // decides every remaining case, including unknown companies and noncanonical IDs.
 const assignment=s.overtimePatternAssignment,version=s.overtimePatternVersion,pattern=s.overtimePattern;
 const candidate=tx.selectDistinct({versionId:sql`${version.id}`.as('version_id')}).from(assignment)
  .innerJoin(version,eq(version.id,assignment.versionId)).innerJoin(pattern,eq(pattern.id,version.patternId))
  .where(and(eq(assignment.tenantId,ctx.tenantId),eq(version.kind,'formula'),isNull(pattern.archivedAt),
   isNull(assignment.supersededAt),lte(assignment.validFrom,p.date),
   or(isNull(assignment.validTo),gt(assignment.validTo,p.date)),
   sql`(${assignment.target}->>'type'='group' or ${assignment.target}->'employmentIds' ? ${p.employmentId})`,
   sql`(select state from overtime_pattern_version_state st where st.version_id=${version.id} and st.effective_from<=${p.date}::date order by effective_from desc,sequence desc limit 1)='active'`));
 const [result]=await tx.execute<{present:boolean|null}>(sql`
  with candidates as materialized (${candidate})
  select case when ${p.employmentId===p.employmentId.toLowerCase()} and not exists(select 1 from candidates) then false
   else (
    select exists(
     select 1 from candidates c
     where proof.company_id is null or exists(
      select 1 from overtime_pattern_version_company co
      where co.version_id=c.version_id and co.company_id=proof.company_id)
    )
    from app.proven_company_date_points(${JSON.stringify([{employmentId:p.employmentId,date:p.date}])}::jsonb) proof
    where proof.employment_id::text collate "C"=${p.employmentId}::text
      and proof.on_date::text collate "C"=${p.date}::text
   ) end as present`);
 if(result?.present==null)throw Error('Dated company proof is incomplete.');
 return result.present;
}

/** Canonical pre-batch order: existing Attendance day -> existing OT source -> caller's batch.
 * Same order as raw row-trigger and factory. No advisory, creation or Attendance entitlement check. */
export async function lockOvertimeDayForAttendanceWriteTx(tx:Tx,p:{employmentId:string;date:string}):Promise<{sourceId:string|null}>{
 uuid(p.employmentId);date(p.date);await tx.execute(sql`select id from attendance where tenant_id=app.current_tenant_id() and employment_id=${p.employmentId}::uuid and attendance_date=${p.date}::date order by id for update`);const rows=await tx.execute(sql`select id from attendance_overtime_source where tenant_id=app.current_tenant_id() and employment_id=${p.employmentId}::uuid and attendance_date=${p.date}::date order by id for update`) as unknown as {id:string}[];return {sourceId:rows[0]?.id??null};
}

/** Range writers take the existing Attendance -> OT-source row order once for this subject. */
export async function lockOvertimeSubjectForAttendanceWriteTx(tx:Tx,employmentId:string){
 uuid(employmentId);
 await tx.execute(sql`select id from attendance where tenant_id=app.current_tenant_id() and employment_id=${employmentId}::uuid order by attendance_date,id for update`);
 await tx.execute(sql`select id from attendance_overtime_source where tenant_id=app.current_tenant_id() and employment_id=${employmentId}::uuid order by attendance_date,id for update`);
}

/** Salary-free immutable duration owner read. Actual TOIL owner still decides credit/reversal. */
export async function readOvertimeDurationDefinitionTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string}){
 assertModuleGate(ctx,'toil');uuid(p.employmentId);date(p.date);const [source]=await tx.select().from(s.attendanceOvertimeSource).where(and(eq(s.attendanceOvertimeSource.tenantId,ctx.tenantId),eq(s.attendanceOvertimeSource.employmentId,p.employmentId),eq(s.attendanceOvertimeSource.attendanceDate,p.date))).limit(1);if(!source?.currentCalculationId)return null;
 const [calculation]=await tx.select().from(s.attendanceOvertimeCalculation).where(and(eq(s.attendanceOvertimeCalculation.id,source.currentCalculationId),eq(s.attendanceOvertimeCalculation.sourceId,source.id))).limit(1);if(!calculation?.versionId||!calculation.assignmentId)fail('unavailable','The recorded formula duration has no proven selected definition.');const version=await versionRow(tx,ctx,calculation.versionId),companyIds=await companiesForVersion(tx,version.id);const [assignment]=await tx.select().from(s.overtimePatternAssignment).where(and(eq(s.overtimePatternAssignment.id,calculation.assignmentId),eq(s.overtimePatternAssignment.tenantId,ctx.tenantId),eq(s.overtimePatternAssignment.versionId,version.id),lte(s.overtimePatternAssignment.validFrom,p.date),or(isNull(s.overtimePatternAssignment.validTo),gt(s.overtimePatternAssignment.validTo,p.date)))).limit(1);
 if(version.kind!=='formula'||!version.activatedAt||!assignment||!companyIds.includes(source.companyId))fail('unavailable','The recorded duration definition does not match the source company/date/assignment.');return {source,calculation,definition:validateOvertimePattern(version.definition),companyIds};
}

/** Independent historical TOIL read. Select only duration/clock/approval evidence in SQL;
 * retained cash inputs, salary facts, monetary definitions and earning references never leave DB. */
export async function readOvertimePolicyDurationTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string}){
 assertModuleGate(ctx,'toil');uuid(p.employmentId);date(p.date);
 const [source]=await tx.select().from(s.attendanceOvertimeSource).where(and(eq(s.attendanceOvertimeSource.tenantId,ctx.tenantId),
  eq(s.attendanceOvertimeSource.employmentId,p.employmentId),eq(s.attendanceOvertimeSource.attendanceDate,p.date))).limit(1);
 if(!source?.currentCalculationId)return null;
 const [calculation]=await tx.select().from(s.attendanceOvertimeCalculation).where(and(eq(s.attendanceOvertimeCalculation.id,source.currentCalculationId),
  eq(s.attendanceOvertimeCalculation.sourceId,source.id))).limit(1);
 if(!calculation)fail('unavailable','The current duration calculation is unavailable.');
 if(calculation.bindingKind!=='attendanceGroupPolicy')return null;
 if(calculation.versionId!==null||calculation.assignmentId!==null||calculation.durationOutcome!=='ready'
  ||calculation.ordinal!==source.revision)fail('unavailable','The policy duration is not ready.');
 const rows=await tx.execute(sql`select jsonb_build_object(
  'source',jsonb_build_object('tenantId',inputs#>>'{source,tenantId}','employmentId',inputs#>>'{source,employmentId}',
   'attendanceId',inputs#>>'{source,attendanceId}','date',inputs#>>'{source,date}'),
  'attendanceGroupPolicy',evidence->'attendanceGroupPolicy','policyExecutionContext',evidence->'policyExecutionContext',
  'policyClockSource',evidence->'policyClockSource','policyClockReview',evidence->'policyClockReview',
  'policyClockMeasurements',evidence->'policyClockMeasurements','policyWorkInput',evidence->'policyWorkInput',
  'policyApprovalInput',evidence->'policyApprovalInput','policyRawEffectSource',evidence->'policyRawEffectSource',
  'policyPlanQuantityScope',evidence->'policyPlanQuantityScope','policyExecutionProposal',evidence->'policyExecutionProposal','policyDurationFormulaInput',evidence->'policyDurationFormulaInput'
 ) as independent,evidence->'policyFinancialDurationContract' as recorded
 from attendance_overtime_calculation_evidence where tenant_id=${ctx.tenantId}::uuid
  and company_id=${source.companyId}::uuid and calculation_id=${calculation.id}::uuid
  and inputs->>'mode'='actual' and inputs->>'layer'='raw'
  and inputs->'patternVersionId'='null'::jsonb and inputs->'assignmentId'='null'::jsonb`) as unknown as {
   independent:import('./policy-duration-replay').IndependentPolicyDurationSource;recorded:unknown}[];
 const row=rows[0],input=row?.independent;
 // jsonb_build_object emits SQL NULL for absent optional top-level fields. Normalize only
 // those optional fields; nested nulls (approval/effect facts) keep their original meaning.
 if(input)for(const key of ['policyClockSource','policyClockReview','policyClockMeasurements','policyWorkInput',
  'policyApprovalInput','policyRawEffectSource','policyExecutionProposal','policyExecutionContext','attendanceGroupPolicy','policyPlanQuantityScope'] as const)
  if(input[key]===null)delete input[key];
 if(rows.length!==1||!input||input.source.tenantId!==source.tenantId||input.source.employmentId!==source.employmentId
  ||input.source.attendanceId!==source.attendanceId||input.source.date!==source.attendanceDate)
  fail('unavailable','The recorded policy duration source is incomplete.');
 const contract=attendancePolicyFinancialDurationContract({tenantId:source.tenantId,companyId:source.companyId,
  employmentId:source.employmentId,sourceId:source.id,calculationId:calculation.id,date:source.attendanceDate},input);
 if(contract.state!=='prepared'||!isDeepStrictEqual(contract,row.recorded))fail('unavailable','The recorded policy duration does not replay.');
 if(contract.state!=='prepared'||contract.policyRevisionId!==calculation.policyRevisionId
  ||contract.durationDigest!==calculation.durationInputDigest||contract.approvalStatus!==calculation.approvalStatus
  ||String(contract.minutes)!==calculation.payableNumerator||calculation.payableDenominator!=='1'
  ||contract.parts.length!==calculation.policyPartCount)fail('unavailable','The policy duration header does not match its evidence.');
 const parts=await tx.select().from(s.attendanceOvertimePolicyPart).where(eq(s.attendanceOvertimePolicyPart.calculationId,calculation.id))
  .orderBy(asc(s.attendanceOvertimePolicyPart.sequence)).limit(4);
 const fields=['sequence','calendarDate','dayClass','moneyDay','versionId','rawMinutes','allocatedPayableMinutes','sourceIntervals','calendarReferences','durationEvidence'] as const;
 if(parts.length!==contract.parts.length||parts.some((part,index)=>part.tenantId!==source.tenantId
  ||part.companyId!==source.companyId||part.inputDigest!==calculation.inputDigest
  ||!isDeepStrictEqual(Object.fromEntries(fields.map(key=>[key,part[key]])),contract.parts[index])))
  fail('unavailable','The policy duration requires its exact complete dated parts.');
 return {source,calculation,contract,independent:input};
}

/** Acquire before the Payroll batch row. The database checks only already-retained policy
 * obligations and repeats financial scope after waiting; no source row is locked here. */
export async function lockOvertimePayrollBatchContextTx(tx:Tx,ctx:SessionContext,batchId:string){
 uuid(batchId);
 await tx.execute(sql`select app.lock_overtime_payroll_batch_context(${batchId}::uuid)`);
}

// ---------------------------------------------------------------------------------------------------------------
// Board 4197534a — Eligibility preview, activation with eligibility, delete-as-archive and assignment cancel.
// Matching is compiled once to SQL over the same sources the canonical overtime reader uses (the dated assignment row
// for company, department, business unit, position and employment type; the employment record, as captured on the
// day, for grade, organisation axes and employment category), and every returned page row is re-checked with the
// pure resolveOvertimePattern used by the real calculation. One statement per concern; never one per employee.

/** Columns of the population row (overtimePopulationSql) each criterion reads. */
const POPULATION_COLUMN:Record<OvertimeEligibilityField,string>={businessUnitId:'business_unit_id',departmentId:'department_id',positionId:'position_id',employmentType:'employment_type',
 gradeId:'grade_id',orgDivision:'org_division',orgBranch:'org_branch',orgRegion:'org_region',orgLine:'org_line',orgSection:'org_section',orgTeam:'org_team',orgBase:'org_base',employmentCategory:'employment_category'};
export type OvertimePopulationRow={employment_id:string;employee_code:string|null;full_name:string;company_id:string;department_id:string|null;business_unit_id:string|null;position_id:string|null;employment_type:string|null;
 grade_id:string|null;org_division:string|null;org_branch:string|null;org_region:string|null;org_line:string|null;org_section:string|null;org_team:string|null;org_base:string|null;employment_category:string|null;attendance_rule_id:string|null};
/** Employees of the companies on `on`, with their dated assignment row. A NULL assignment company falls back to the
 * employment's company exactly as core/employment-company.ts does. */
function overtimePopulationSql(ctx:SessionContext,companyIds:readonly string[],on:string):SQL{
 const companies=uuidArrayParam(companyIds);
 return sql`select e.id as employment_id,e.employee_code,pe.full_name,coalesce(a.company_id,e.company_id) as company_id,a.department_id,a.business_unit_id,a.position_id,a.employment_type::text as employment_type,
  e.grade_id,e.org_division,e.org_branch,e.org_region,e.org_line,e.org_section,e.org_team,e.org_base,e.employment_category,e.attendance_rule_id
 from employment e join person pe on pe.id=e.person_id
 join lateral (select a.company_id,a.department_id,a.business_unit_id,a.position_id,a.employment_type from assignment a where a.tenant_id=e.tenant_id and a.employment_id=e.id and a.superseded_at is null and a.valid_from<=${on}::date and (a.valid_to is null or a.valid_to>${on}::date) order by a.valid_from desc,a.id desc limit 1) a on true
 where e.tenant_id=${ctx.tenantId}::uuid and e.company_id=any(${companies}) and coalesce(a.company_id,e.company_id)=any(${companies}) and (e.terminated_on is null or e.terminated_on>=${on}::date) and (e.hired_on is null or e.hired_on<=${on}::date)`;
}
const textList=(values:readonly string[])=>sql`array(select jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;
function criteriaSql(criteria:OvertimeEligibilityCriteria):SQL{
 const parts=OVERTIME_ELIGIBILITY_FIELDS.filter(field=>criteria[field]?.length).map(field=>sql`coalesce(${sql.raw('pop.'+POPULATION_COLUMN[field])}::text=any(${textList(criteria[field]!)}),false)`);
 return parts.length?sql`(${sql.join(parts,sql` and `)})`:sql`true`;
}
const inCompanies=(companyIds:readonly string[])=>sql`pop.company_id=any(${uuidArrayParam(companyIds)})`;
/** What one assignment target matches, as SQL over the population (advanced targets: null, decided on the day). */
function targetSql(target:OvertimeAssignmentTarget,companyIds:readonly string[]):SQL|null{
 if(target.type==='individual')return sql`(${inCompanies(companyIds)} and pop.employment_id=any(${uuidArrayParam(target.employmentIds)}))`;
 const criteria=selectionOnlyCriteria(target.condition);
 return criteria?sql`(${inCompanies(companyIds)} and ${criteriaSql(criteria)})`:null;
}
/** Facts for the pure resolver from one population row: the same fields the canonical reader supplies. */
export function overtimePreviewFacts(row:OvertimePopulationRow,on:string):OvertimeFacts{
 const provenance={owner:'personnel' as const,reference:'employment:'+row.employment_id,asOf:on,basis:'recorded' as const};
 const known=(value:string|null)=>({state:'known' as const,value,provenance});
 return {companyId:known(row.company_id),employmentId:known(row.employment_id),departmentId:known(row.department_id),businessUnitId:known(row.business_unit_id),positionId:known(row.position_id),employmentType:known(row.employment_type),
  gradeId:known(row.grade_id),orgDivision:known(row.org_division),orgBranch:known(row.org_branch),orgRegion:known(row.org_region),orgLine:known(row.org_line),orgSection:known(row.org_section),orgTeam:known(row.org_team),orgBase:known(row.org_base),employmentCategory:known(row.employment_category)};
}
/** The resolver candidates a planned eligibility becomes on activation (synthetic ids; preview only). */
export function overtimePlannedCandidates(planned:OvertimePlannedEligibility,companyIds:readonly string[],on:string):OvertimeCandidate[]{
 const targets=plannedEligibilityTargets(planned),version='00000000-0000-4000-8000-000000000001';
 return [{assignmentId:'00000000-0000-4000-8000-000000000002',patternVersionId:version,priority:planned.priority,from:on,to:null,companyIds:[...companyIds],target:targets.group},
  ...(targets.individual?[{assignmentId:'00000000-0000-4000-8000-000000000003',patternVersionId:version,priority:planned.priority,from:on,to:null,companyIds:[...companyIds],target:targets.individual}]:[])];
}
function plannedMatchSql(planned:OvertimePlannedEligibility,companyIds:readonly string[]):{group:SQL;all:SQL}{
 const group=sql`(${inCompanies(companyIds)} and ${criteriaSql(planned.criteria)})`;
 return {group,all:planned.employmentIds.length?sql`(${group} or (${inCompanies(companyIds)} and pop.employment_id=any(${uuidArrayParam(planned.employmentIds)})))`:group};
}
type ConflictCandidate={id:string;eligibility:OvertimePattern['eligibility']|null;target:OvertimeAssignmentTarget;code:string|null;name:string;companies:string[]};
export type OvertimeEligibilityConflict={code:string|null;name:string;employees:number};
/** Other patterns' live or future assignments at the same priority and rank whose companies overlap: one candidate
 * read, then one counting statement (plain criteria compiled; advanced targets reported as "may overlap").
 * 94b2edd0: patterns that never include the same day type cannot both apply on a day, so they do not conflict
 * (`dayTypes`: this pattern's; null means every day or unreadable, which overlaps with everything). */
async function eligibilityConflictsTx(tx:Tx,ctx:SessionContext,p:{patternId:string|null;companyIds:readonly string[];planned:OvertimePlannedEligibility;dayTypes:readonly string[]|null;from:string;on:string}):Promise<{conflicts:OvertimeEligibilityConflict[];mayOverlap:{code:string|null;name:string}[]}>{
 if(!p.companyIds.length)return {conflicts:[],mayOverlap:[]};
 const candidates=bounded(await tx.execute(sql`select a.id,a.target,pat.code,v.name,v.definition->'eligibility' as eligibility,array_agg(co.company_id::text order by co.company_id) as companies
  from overtime_pattern_assignment a join overtime_pattern_version v on v.id=a.version_id join overtime_pattern pat on pat.id=v.pattern_id join overtime_pattern_version_company co on co.version_id=v.id
  where a.tenant_id=${ctx.tenantId}::uuid and a.superseded_at is null and (a.valid_to is null or a.valid_to>${p.from}::date) and a.priority=${p.planned.priority} and pat.archived_at is null and v.activated_at is not null
   ${p.patternId?sql`and pat.id<>${p.patternId}::uuid`:sql``}
   and exists(select 1 from overtime_pattern_version_company c2 where c2.version_id=v.id and c2.company_id=any(${uuidArrayParam(p.companyIds)}))
  group by a.id,a.target,pat.code,v.name,v.definition->'eligibility' order by a.id limit 501`) as unknown as ConflictCandidate[],500);
 const rows=candidates.filter(row=>overtimeDayTypesOverlap(p.dayTypes,storedDayTypes(row)));
 const mine=plannedMatchSql(p.planned,p.companyIds),mayOverlap:{code:string|null;name:string}[]=[],compiled:{row:ConflictCandidate;where:SQL}[]=[];
 for(const row of rows){const target=row.target;
  if(target.type==='individual'){if(p.planned.employmentIds.length)compiled.push({row,where:sql`(${inCompanies(p.companyIds)} and pop.employment_id=any(${uuidArrayParam(p.planned.employmentIds)}) and ${targetSql(target,row.companies)!})`});continue;}
  const theirs=targetSql(target,row.companies);if(!theirs){mayOverlap.push({code:row.code,name:row.name});continue;}
  compiled.push({row,where:sql`(${mine.group} and ${theirs})`});}
 if(!compiled.length)return {conflicts:[],mayOverlap};
 const counted=await tx.execute(sql`with pop as materialized (${overtimePopulationSql(ctx,p.companyIds,p.on)}) select ${sql.join(compiled.map((item,i)=>sql`count(*) filter (where ${item.where})::int as ${sql.raw('c'+i)}`),sql`,`)} from pop`) as unknown as Record<string,number>[];
 const conflicts=compiled.map((item,i)=>({code:item.row.code,name:item.row.name,employees:Number(counted[0]?.['c'+i]??0)})).filter(item=>item.employees>0);
 return {conflicts,mayOverlap};
}
export type OvertimeEligibilityPreviewRow={employmentId:string;employeeCode:string|null;name:string;companyId:string;companyName:string;gradeName:string|null;employmentType:string|null};
export type OvertimeEligibilityPreview={asOf:string;matched:ListTotal;unmatched:ListTotal;scheduleGroup:{employees:ListTotal;groups:string[]};
 conflicts:OvertimeEligibilityConflict[];mayOverlap:{code:string|null;name:string}[];rows:OvertimeEligibilityPreviewRow[];nextCursor:string|null;
 issues:OvertimeIssue[]|null;ready:boolean};
/** Preview of who a pattern's Eligibility covers today, its conflicts and Schedule Group overrides, and (for a saved
 * draft) the activation checks. The draft's companies and criteria are posted as typed, so Preview works before a
 * save; every company must be administered by the reader. Read-only: no lock, no write. */
export function previewOvertimePatternEligibility(ctx:SessionContext,p:{patternId?:string;versionId?:string;expectedRevision?:number;companyIds:string[];plannedEligibility:unknown;dayTypes?:string[]|null;search?:string;cursor?:string}):Promise<OvertimeEligibilityPreview>{return withAttendanceTenant(ctx,async tx=>{
 await configurationReader(tx);const on=todayInKualaLumpur(),planned=parsedPlanned(p.plannedEligibility);
 if(!Array.isArray(p.companyIds))fail('invalid','Choose the companies for this pattern.');
 const companies=p.companyIds.length?await administerCompanies(tx,ctx,bounded(p.companyIds,500)):[],companyIds=companies.map(c=>c.id).sort();
 if(new Set(companies.map(c=>c.currency)).size>1)fail('invalid','Choose companies that pay in one currency.',{reason:'mixedCurrency'});
 if(p.cursor)uuid(p.cursor);const search=(p.search??'').trim().slice(0,160),patternId=p.patternId?uuid(p.patternId):null;
 let issues:OvertimeIssue[]|null=null;
 // Day Types Included as typed (Preview works before a save), else the saved draft's; neither known: every day.
 if(p.dayTypes!==undefined&&p.dayTypes!==null&&(!Array.isArray(p.dayTypes)||p.dayTypes.length>20||p.dayTypes.some(value=>typeof value!=='string'||value.length>40)))fail('invalid','Choose supported day types.');
 let dayTypes:string[]|null=p.dayTypes??null;
 if(p.versionId&&p.expectedRevision!==undefined){const version=await versionRow(tx,ctx,p.versionId);if(p.dayTypes===undefined)dayTypes=storedDayTypes(version.definition);if(version.activatedAt)issues=null;else{const check=await validateActivationTx(tx,ctx,{versionId:version.id,expectedRevision:p.expectedRevision});issues=check.issues.filter(issue=>issue.severity==='error');}}
 const empty:ListTotal={count:0,capped:false};
 if(!companyIds.length)return {asOf:on,matched:empty,unmatched:empty,scheduleGroup:{employees:empty,groups:[]},conflicts:[],mayOverlap:[],rows:[],nextCursor:null,issues,ready:false};
 const match=plannedMatchSql(planned,companyIds).all,cap=LIST_COUNT_CAP;
 // Only a version-1 setting in force overrides Eligibility; a version-2 one takes its rules from these patterns.
 const scheduled=sql`(select r.policy->>'version' from attendance_group_policy_revision r where r.tenant_id=${ctx.tenantId}::uuid and r.company_id=pop.company_id and r.rule_id=pop.attendance_rule_id and r.effective_from<=${on}::date order by r.effective_from desc,r.ordinal desc limit 1)='1'`;
 const [counts]=await tx.execute(sql`with pop as materialized (${overtimePopulationSql(ctx,companyIds,on)})
  select (select count(*)::int from (select 1 from pop where ${match} limit ${cap+1}) x) as matched,
   (select count(*)::int from (select 1 from pop where not ${match} limit ${cap+1}) x) as unmatched,
   (select count(*)::int from (select 1 from pop where ${match} and ${scheduled} limit ${cap+1}) x) as scheduled,
   coalesce((select array_agg(g.name order by g.name) from (select distinct ar.name from pop join attendance_rule ar on ar.id=pop.attendance_rule_id where ${match} and ${scheduled} order by ar.name limit 5) g),'{}'::text[]) as groups`) as unknown as {matched:number;unmatched:number;scheduled:number;groups:string[]}[];
 const page=await tx.execute(sql`with pop as (${overtimePopulationSql(ctx,companyIds,on)})
  select pop.*,c.legal_name as company_name,g.name as grade_name from pop join company c on c.id=pop.company_id left join job_grade g on g.id=pop.grade_id
  where ${match} ${search?sql`and (pop.full_name ilike ${'%'+search+'%'} or pop.employee_code ilike ${'%'+search+'%'})`:sql``} ${p.cursor?sql`and pop.employment_id>${p.cursor}::uuid`:sql``}
  order by pop.employment_id limit 51`) as unknown as (OvertimePopulationRow&{company_name:string;grade_name:string|null})[];
 // One logic: each listed employee must be selected by the same pure resolver the overtime calculation runs.
 const candidates=overtimePlannedCandidates(planned,companyIds,on);
 for(const row of page.slice(0,50)){const resolved=resolveOvertimePattern(candidates,overtimePreviewFacts(row,on),on);
  if(resolved.status!=='selected'){const reference=`OT-${randomUUID().slice(0,8).toUpperCase()}`;console.error('[overtime eligibility preview mismatch]',reference,{employmentId:row.employment_id,status:resolved.status});fail('unavailable','Preview matching disagreed with the overtime calculation.',{reason:'previewMismatch',values:{reference}});}}
 const conflicts=await eligibilityConflictsTx(tx,ctx,{patternId,companyIds,planned,dayTypes,from:planned.from??on,on});
 const total=(n:number)=>cappedTotal(Number(n),cap);
 const ready=Boolean(issues&&!issues.length&&planned.from&&planned.from>=on&&!conflicts.conflicts.length);
 return {asOf:on,matched:total(counts.matched),unmatched:total(counts.unmatched),scheduleGroup:{employees:total(counts.scheduled),groups:counts.groups??[]},...conflicts,
  rows:page.slice(0,50).map(row=>({employmentId:row.employment_id,employeeCode:row.employee_code,name:row.full_name,companyId:row.company_id,companyName:row.company_name,gradeName:row.grade_name,employmentType:row.employment_type})),
  nextCursor:page.length>50?page[49].employment_id:null,issues,ready};
});}

/** Current or future Schedule Group Overtime Settings that name any of these versions (one statement). */
async function groupPolicyReferencesTx(tx:Tx,ctx:SessionContext,versionIds:readonly string[]):Promise<string[]>{
 if(!versionIds.length)return [];const today=todayInKualaLumpur();
 const rows=await tx.execute(sql`select distinct ar.name from attendance_group_policy_revision r join attendance_rule ar on ar.id=r.rule_id
  where r.tenant_id=${ctx.tenantId}::uuid and exists(select 1 from jsonb_each(coalesce(r.policy->'overtime'->'days','{}'::jsonb)) d where d.value->>'patternVersionId'=any(${textList(versionIds)}))
   and (r.effective_from>${today}::date or r.effective_from=(select max(r2.effective_from) from attendance_group_policy_revision r2 where r2.tenant_id=r.tenant_id and r2.company_id=r.company_id and r2.rule_id=r.rule_id and r2.effective_from<=${today}::date))
  order by ar.name limit 20`) as unknown as {name:string}[];
 return rows.map(row=>row.name);
}

/** Activate a draft with its planned Eligibility from the planned Applies-from date, in one transaction: the activation
 * checks, a refusal for any same-priority conflict, the version and its 'active' state, and the assignment rows. A
 * previously active version of the same pattern stops from that date (its live assignments end there; ones not yet
 * started are cancelled), refused while a Schedule Group still names it. Every step is a domain event. */
export function activateOvertimePatternWithEligibility(ctx:SessionContext,p:{versionId:string;expectedRevision:number}){return withAttendanceTenant(ctx,async tx=>{
 await lockConfiguration(tx,ctx);const today=todayInKualaLumpur(),row=await versionRow(tx,ctx,p.versionId,true);
 const check=await validateActivationTx(tx,ctx,p);if(!check.validationDigest)fail('invalid','Complete every activation check first.',{reason:'activationChecks',issues:check.issues.filter(issue=>issue.severity==='error')});
 const storedPlanned=(await plannedEligibilityTx(tx,[row.id])).get(row.id);
 if(!storedPlanned)fail('invalid','Choose who this pattern applies to.',{reason:'eligibilityMissing'});
 const planned=parsedPlanned(storedPlanned),from=planned.from;
 if(!from)fail('invalid','Choose the Applies from date.',{reason:'eligibilityFromMissing'});
 if(from<today)fail('invalid','Activation cannot backdate overtime into recorded attendance.',{reason:'eligibilityFromPast'});
 const companyIds=await companiesForVersion(tx,row.id);await plannedReferencesTx(tx,ctx,planned,companyIds);
 const {conflicts}=await eligibilityConflictsTx(tx,ctx,{patternId:row.patternId,companyIds,planned,dayTypes:storedDayTypes(row.definition),from,on:today});
 if(conflicts.length)fail('conflict','Another pattern covers the same employees at the same priority.',{reason:'eligibilityConflict',values:{patterns:conflicts.map(item=>item.code??item.name).join(', '),employees:conflicts.reduce((sum,item)=>sum+item.employees,0)}});
 // The previously live version(s) of this pattern: latest state 'active' (bounded; normally one).
 const previous=await tx.execute(sql`select v.id,(select max(st.effective_from)::text from overtime_pattern_version_state st where st.version_id=v.id) as last_from,(select count(*)::int from overtime_pattern_version_state st where st.version_id=v.id) as states
  from overtime_pattern_version v where v.pattern_id=${row.patternId}::uuid and v.id<>${row.id}::uuid and v.activated_at is not null
   and (select st.state from overtime_pattern_version_state st where st.version_id=v.id order by st.effective_from desc,st.sequence desc limit 1)='active' order by v.ordinal limit 11`) as unknown as {id:string;last_from:string;states:number}[];
 bounded(previous,10);
 if(previous.some(item=>item.last_from>from))fail('invalid','The current version starts after this date.',{reason:'eligibilityFromBeforeCurrent'});
 const groups=await groupPolicyReferencesTx(tx,ctx,previous.map(item=>item.id));
 if(groups.length)fail('conflict','A Schedule Group Overtime Setting still uses the current version.',{reason:'replaceScheduleGroup',values:{groups:groups.join(', ')}});
 const why=`Replaced by version ${row.ordinal} from ${from}`;
 for(const item of previous){
  await tx.insert(s.overtimePatternVersionState).values({tenantId:ctx.tenantId,versionId:item.id,sequence:Number(item.states)+1,state:'inactive',effectiveFrom:from,reason:why,createdBy:ctx.userId??null});
  const ended=await tx.update(s.overtimePatternAssignment).set({validTo:from,closeReason:why,revision:sql`${s.overtimePatternAssignment.revision}+1`}).where(and(eq(s.overtimePatternAssignment.versionId,item.id),isNull(s.overtimePatternAssignment.supersededAt),lt(s.overtimePatternAssignment.validFrom,from),or(isNull(s.overtimePatternAssignment.validTo),gt(s.overtimePatternAssignment.validTo,from)))).returning({id:s.overtimePatternAssignment.id});
  const cancelled=await tx.update(s.overtimePatternAssignment).set({supersededAt:new Date(),closeReason:why,revision:sql`${s.overtimePatternAssignment.revision}+1`}).where(and(eq(s.overtimePatternAssignment.versionId,item.id),isNull(s.overtimePatternAssignment.supersededAt),gte(s.overtimePatternAssignment.validFrom,from))).returning({id:s.overtimePatternAssignment.id});
  await event(tx,ctx,row.patternId,'version.stopped',{versionId:item.id,effectiveFrom:from,reason:why,endedAssignmentIds:ended.map(a=>a.id),cancelledAssignmentIds:cancelled.map(a=>a.id)});
 }
 await tx.update(s.overtimePatternVersion).set({activatedAt:new Date(),activatedBy:ctx.userId??null}).where(eq(s.overtimePatternVersion.id,row.id));
 await tx.insert(s.overtimePatternVersionState).values({tenantId:ctx.tenantId,versionId:row.id,sequence:1,state:'active',effectiveFrom:from,reason:'Activated from Overtime Patterns',createdBy:ctx.userId??null});
 const targets=plannedEligibilityTargets(planned),assignmentIds:string[]=[];
 for(const target of [targets.group,targets.individual].filter((item):item is OvertimeAssignmentTarget=>item!==null)){
  const [assigned]=await tx.insert(s.overtimePatternAssignment).values({tenantId:ctx.tenantId,versionId:row.id,target:json(validateOvertimeAssignmentTarget(target)),priority:planned.priority,validFrom:from,validTo:null,createdBy:ctx.userId??null}).returning();
  if(target.type==='individual')await tx.insert(s.overtimePatternAssignmentEmployment).values(target.employmentIds.map(employmentId=>({tenantId:ctx.tenantId,assignmentId:assigned.id,employmentId})));
  assignmentIds.push(assigned.id);
 }
 await event(tx,ctx,row.patternId,'version.activated',{versionId:row.id,digest:row.digest,effectiveFrom:from,validationDigest:check.validationDigest,assignmentIds,priority:planned.priority,replacedVersionIds:previous.map(item=>item.id)});
 return {versionId:row.id,effectiveFrom:from,assignmentIds};
});}

/** Cancel an Eligibility assignment that has not started yet (superseded, audited). One that has started is ended
 * from a date with closeOvertimePatternAssignment instead. */
export function cancelOvertimePatternAssignment(ctx:SessionContext,p:{assignmentId:string;expectedRevision:number;reason:string}){return withAttendanceTenant(ctx,async tx=>{await lockConfiguration(tx,ctx);reason(p.reason);const [row]=await tx.select().from(s.overtimePatternAssignment).where(and(eq(s.overtimePatternAssignment.tenantId,ctx.tenantId),eq(s.overtimePatternAssignment.id,uuid(p.assignmentId)))).limit(1).for('update');if(!row||row.revision!==p.expectedRevision||row.supersededAt)fail('stale','The assignment changed.');const version=await versionRow(tx,ctx,row.versionId);await assertVersionAdmin(tx,ctx,version);if(row.validFrom<=todayInKualaLumpur())fail('invalid','This Eligibility has started; end it from a date instead.',{reason:'cancelStarted'});await tx.update(s.overtimePatternAssignment).set({supersededAt:new Date(),closeReason:p.reason.trim(),revision:row.revision+1}).where(eq(s.overtimePatternAssignment.id,row.id));await event(tx,ctx,version.patternId,'assignment.cancelled',{assignmentId:row.id,reason:p.reason.trim()});return {assignmentId:row.id,revision:row.revision+1};});}

/** What blocks deleting a pattern: live or future assignments (with the number of employees they cover today) and
 * current or future Schedule Group Overtime Settings that name any of its versions. Three statements. */
async function patternDeleteBlockersTx(tx:Tx,ctx:SessionContext,patternId:string){
 const today=todayInKualaLumpur();
 const live=bounded(await tx.execute(sql`select a.id,a.target,to_char(a.valid_from,'YYYY-MM-DD') as valid_from,array_agg(co.company_id::text order by co.company_id) as companies
  from overtime_pattern_assignment a join overtime_pattern_version v on v.id=a.version_id join overtime_pattern_version_company co on co.version_id=v.id
  where v.pattern_id=${patternId}::uuid and a.superseded_at is null and (a.valid_to is null or a.valid_to>${today}::date) group by a.id order by a.valid_from,a.id limit 501`) as unknown as {id:string;target:OvertimeAssignmentTarget;valid_from:string;companies:string[]}[],500);
 const versions=(await tx.select({id:s.overtimePatternVersion.id}).from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.patternId,patternId)).limit(101)).map(row=>row.id);
 const groups=await groupPolicyReferencesTx(tx,ctx,versions);
 let employees:ListTotal={count:0,capped:false};
 if(live.length){const companyIds=[...new Set(live.flatMap(row=>row.companies))];
  const parts=live.map(row=>targetSql(row.target,row.companies)??inCompanies(row.companies));
  const [counted]=await tx.execute(sql`with pop as (${overtimePopulationSql(ctx,companyIds,today)}) select count(*)::int as n from (select 1 from pop where ${sql.join(parts,sql` or `)} limit ${LIST_COUNT_CAP+1}) x`) as unknown as {n:number}[];
  employees=cappedTotal(Number(counted?.n??0),LIST_COUNT_CAP);}
 return {assignments:live.length,from:live[0]?.valid_from??null,companies:new Set(live.flatMap(row=>row.companies)).size,employees,groups};
}
/** Delete = archive (board 4197534a). Refused for Schedule Group (legacy) patterns, while employees still follow the
 * pattern through live or future Eligibility, or while a Schedule Group Overtime Setting uses it. The pattern leaves
 * the list and its code is free again (the code index excludes archived rows); every version, assignment and past
 * result stays, so recorded attendance and payroll still show it. Audited with its code and name. */
export function archiveOvertimePattern(ctx:SessionContext,p:{patternId:string;expectedRevision:number;reason?:string;note?:string}){return withAttendanceTenant(ctx,async tx=>{
 await lockConfiguration(tx,ctx);const row=await patternRow(tx,ctx,p.patternId,true);
 if(row.kind!=='formula')fail('permission','A Schedule Group overtime table is kept with its Schedule Group.',{reason:'deleteLegacy'});
 if(row.revision!==p.expectedRevision||row.archivedAt)fail('stale','The pattern changed.');
 if(!(await patternWritable(tx,ctx,row)))fail('permission','You cannot delete a pattern affecting other companies.',{reason:'deleteNotWritable'});
 const note=(p.note??'').trim().slice(0,400),why=p.reason!==undefined?reason(p.reason):note?`Deleted from Overtime Patterns: ${note}`:'Deleted from Overtime Patterns';
 const blockers=await patternDeleteBlockersTx(tx,ctx,row.id);
 if(blockers.assignments||blockers.groups.length)fail('conflict','The pattern is still in use.',{reason:'deleteBlocked',values:{assignments:blockers.assignments,employees:blockers.employees.count,employeesCapped:blockers.employees.capped?1:0,companies:blockers.companies,from:blockers.from??'',groups:blockers.groups.join(', '),groupCount:blockers.groups.length}});
 const [latest]=await tx.select({name:s.overtimePatternVersion.name}).from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.patternId,row.id)).orderBy(desc(s.overtimePatternVersion.ordinal)).limit(1);
 await tx.update(s.overtimePattern).set({archivedAt:new Date(),revision:row.revision+1}).where(eq(s.overtimePattern.id,row.id));
 await event(tx,ctx,row.id,'pattern.archived',{reason:why,code:row.code,name:latest?.name??null});
 return {patternId:row.id};
});}

// ---------------------------------------------------------------------------------------------------------------
// Board 4197534a — one-time consolidation of duplicate, never-used drafts (operator data step; deployment does not
// imply it ran). Run by scripts/data/overtime-pattern-consolidate.ts under an authorized tenant administrator.
//
// Candidates: non-archived formula patterns with exactly one version, never activated, with no assignment, no
// calculation, no policy part and no Schedule Group Overtime Setting naming it. The retired per-company starting
// drafts (identified by their deterministic identity, code and seed definition) group by starter key into one
// STD_<KEY> pattern whose draft covers every member's company; other candidates group by currency, name, description,
// definition and planned Eligibility, the earliest created one keeping its code and taking the union of companies.
// Members are archived ("Merged into <code>"): nothing is deleted and nothing used is ever written. A pattern that
// was activated, used, different, out of the operator's scope or mixes currencies is left exactly as it is. Each group
// is one short transaction that re-reads its members under the configuration lock. A second run finds no group of
// two or more and no remaining starting draft, so it writes nothing.
export type OvertimeConsolidationReport={tenantId:string;apply:boolean;formulaPatterns:number;candidates:number;groups:number;starterGroups:number;
 toArchive:number;archived:number;survivorsCreated:number;survivorsUpdated:number;keptDifferent:number;keptInUse:number;skipped:{group:string;reason:'codeTaken'|'mixedCurrency'|'outOfScope'|'changed'}[]};
type ConsolidationCandidate={id:string;code:string;created_at:string;creation_company_id:string;version_id:string;name:string;description:string;definition:Record<string,unknown>;planned:unknown;companies:string[];currencies:string[];out_of_scope:boolean};
async function consolidationCandidatesTx(tx:Tx,ctx:SessionContext,ids?:readonly string[]):Promise<ConsolidationCandidate[]>{
 return bounded(await tx.execute(sql`select pat.id,pat.code,to_char(pat.created_at,'YYYY-MM-DD"T"HH24:MI:SS.US') as created_at,pat.creation_company_id,v.id as version_id,v.name,v.description,v.definition,v.planned_eligibility as planned,
   coalesce((select array_agg(co.company_id::text order by co.company_id) from overtime_pattern_version_company co where co.version_id=v.id),'{}'::text[]) as companies,
   coalesce((select array_agg(distinct c.currency order by c.currency) from overtime_pattern_version_company co join company c on c.id=co.company_id where co.version_id=v.id),'{}'::text[]) as currencies,
   (not coalesce(app.is_admin_for(pat.creation_company_id),false) or exists(select 1 from overtime_pattern_version_company co where co.version_id=v.id and not app.is_admin_for(co.company_id))) as out_of_scope
  from overtime_pattern pat join overtime_pattern_version v on v.pattern_id=pat.id
  where pat.tenant_id=${ctx.tenantId}::uuid and pat.kind='formula' and pat.archived_at is null and v.activated_at is null ${ids?sql`and pat.id=any(${uuidArrayParam(ids)})`:sql``}
   and (select count(*) from overtime_pattern_version v2 where v2.pattern_id=pat.id)=1
   and not exists(select 1 from overtime_pattern_assignment a where a.version_id=v.id)
   and not exists(select 1 from attendance_overtime_calculation oc where oc.version_id=v.id)
   and not exists(select 1 from attendance_overtime_policy_part pp where pp.version_id=v.id)
   and not exists(select 1 from attendance_group_policy_revision r where r.tenant_id=pat.tenant_id and exists(select 1 from jsonb_each(coalesce(r.policy->'overtime'->'days','{}'::jsonb)) d where d.value->>'patternVersionId'=v.id::text))
  order by pat.created_at,pat.id limit 20001`) as unknown as ConsolidationCandidate[],20000);
}
function starterMember(ctx:SessionContext,row:ConsolidationCandidate):OvertimeStarterKey|null{
 const key=readOvertimeStarterSeed(row.definition);
 return key&&row.id===overtimeStarterIdentity(ctx.tenantId,row.creation_company_id,key)&&row.code===`STD_${key.toUpperCase()}_${row.creation_company_id}`?key:null;
}
/** The consolidation identity compares what a definition does, not how its nodes are labelled. Node ids (conditions,
 * expressions, rates, tiers, definitions) are labels only - the editor's Day types control mints them with
 * crypto.randomUUID, so two drafts set up identically never share them - and are renamed here by position in the
 * key-sorted tree; a definition reference (definitionId) follows the same renaming. Every other value, the structure
 * and the order of arrays still count, so any real difference keeps patterns apart. Only the grouping key is
 * normalised: stored definitions are never rewritten, and the survivor keeps its own. */
function consolidationDefinitionKey(definition:unknown):unknown{
 const tree=canonical(definition),names=new Map<string,string>();
 const collect=(value:unknown):void=>{if(Array.isArray(value)){value.forEach(collect);return;}if(!value||typeof value!=='object')return;
  for(const [key,item] of Object.entries(value)){if(key==='id'&&typeof item==='string'){if(!names.has(item))names.set(item,'#'+names.size);}else collect(item);}};
 const rename=(value:unknown):unknown=>Array.isArray(value)?value.map(rename):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,(key==='id'||key==='definitionId')&&typeof item==='string'?names.get(item)??'unresolved:'+item:rename(item)])):value;
 collect(tree);return rename(tree);
}
type ConsolidationGroup={key:string;starter:OvertimeStarterKey|null;members:ConsolidationCandidate[]};
function consolidationGroups(ctx:SessionContext,rows:ConsolidationCandidate[]):ConsolidationGroup[]{
 const groups=new Map<string,ConsolidationGroup>();
 for(const row of rows){const starter=starterMember(ctx,row);
  const key=starter?'starter:'+starter:'same:'+digest({currencies:row.currencies,name:row.name,description:row.description,definition:consolidationDefinitionKey(row.definition),planned:row.planned??null});
  const group=groups.get(key)??{key,starter,members:[]};group.members.push(row);groups.set(key,group);}
 return [...groups.values()].filter(group=>group.starter||group.members.length>1);
}
export async function consolidateOvertimePatterns(ctx:SessionContext,p:{apply:boolean}):Promise<OvertimeConsolidationReport>{
 const plan=await withAttendanceTenant(ctx,async tx=>{await configurationReader(tx);
  const [{n:formula}]=await tx.execute(sql`select count(*)::int as n from overtime_pattern where tenant_id=${ctx.tenantId}::uuid and kind='formula' and archived_at is null`) as unknown as {n:number}[];
  const candidates=await consolidationCandidatesTx(tx,ctx);return {formula:Number(formula),candidates,groups:consolidationGroups(ctx,candidates)};});
 const report:OvertimeConsolidationReport={tenantId:ctx.tenantId,apply:p.apply,formulaPatterns:plan.formula,candidates:plan.candidates.length,groups:plan.groups.length,starterGroups:plan.groups.filter(group=>group.starter).length,
  toArchive:0,archived:0,survivorsCreated:0,survivorsUpdated:0,keptDifferent:0,keptInUse:plan.formula-plan.candidates.length,skipped:[]};
 const grouped=new Set(plan.groups.flatMap(group=>group.members.map(member=>member.id)));report.keptDifferent=plan.candidates.filter(row=>!grouped.has(row.id)).length;
 for(const group of plan.groups){
  const label=group.starter?`STD_${group.starter.toUpperCase()}`:group.members[0].code;
  if(group.members.some(member=>member.out_of_scope)){report.skipped.push({group:label,reason:'outOfScope'});continue;}
  if(new Set(group.members.flatMap(member=>member.currencies)).size>1){report.skipped.push({group:label,reason:'mixedCurrency'});continue;}
  report.toArchive+=group.starter?group.members.length:group.members.length-1;
  if(!p.apply)continue;
  const outcome=await withAttendanceTenant(ctx,tx=>consolidateGroupTx(tx,ctx,group));
  if(outcome.skipped){report.skipped.push({group:label,reason:outcome.skipped});continue;}
  report.archived+=outcome.archived;if(outcome.created)report.survivorsCreated++;else report.survivorsUpdated++;
 }
 return report;
}
async function consolidateGroupTx(tx:Tx,ctx:SessionContext,group:ConsolidationGroup):Promise<{archived:number;created:boolean;skipped?:'codeTaken'|'changed'}>{
 await lockConfiguration(tx,ctx);
 const fresh=await consolidationCandidatesTx(tx,ctx,group.members.map(member=>member.id));
 const same=consolidationGroups(ctx,fresh).find(item=>item.key===group.key);
 if(!same||same.members.length!==group.members.length||same.members.some(member=>member.out_of_scope))return {archived:0,created:false,skipped:'changed'};
 const companies=[...new Set(same.members.flatMap(member=>member.companies))].sort();
 let survivorPattern:string,survivorVersion:string,survivorCode:string,created=false,members=same.members;
 if(same.starter){
  const id=consolidatedOvertimeStarterIdentity(ctx.tenantId,same.starter),code=`STD_${same.starter.toUpperCase()}`;
  const [existing]=await tx.select().from(s.overtimePattern).where(and(eq(s.overtimePattern.tenantId,ctx.tenantId),eq(s.overtimePattern.id,id))).limit(1);
  const [taken]=await tx.select({id:s.overtimePattern.id}).from(s.overtimePattern).where(and(eq(s.overtimePattern.tenantId,ctx.tenantId),eq(s.overtimePattern.kind,'formula'),isNull(s.overtimePattern.archivedAt),sql`lower(${s.overtimePattern.code})=lower(${code})`,sql`${s.overtimePattern.id}<>${id}::uuid`)).limit(1);
  if(taken||existing&&(existing.archivedAt||existing.code!==code))return {archived:0,created:false,skipped:'codeTaken'};
  if(existing){
   const [version]=await tx.select().from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.patternId,id)).orderBy(desc(s.overtimePatternVersion.ordinal)).limit(1);
   if(!version||version.activatedAt)return {archived:0,created:false,skipped:'codeTaken'};
   survivorPattern=id;survivorVersion=version.id;survivorCode=code;
   const union=[...new Set([...await companiesForVersion(tx,version.id),...companies])].sort();
   await tx.delete(s.overtimePatternVersionCompany).where(eq(s.overtimePatternVersionCompany.versionId,version.id));
   await tx.insert(s.overtimePatternVersionCompany).values(union.map(companyId=>({tenantId:ctx.tenantId,versionId:version.id,companyId})));
   await tx.update(s.overtimePatternVersion).set({digest:digest({name:version.name,description:version.description,definition:version.definition,companyIds:union}),revision:version.revision+1}).where(eq(s.overtimePatternVersion.id,version.id));
   await tx.update(s.overtimePattern).set({revision:existing.revision+1}).where(eq(s.overtimePattern.id,id));
  }else{
   const creation=same.members[0].creation_company_id,name=overtimeStarter(same.starter)!.name,definition=json(overtimeStarterSeed(same.starter));
   await tx.insert(s.overtimePattern).values({id,tenantId:ctx.tenantId,kind:'formula',code,creationCompanyId:creation,revision:2});
   const [version]=await tx.insert(s.overtimePatternVersion).values({tenantId:ctx.tenantId,patternId:id,kind:'formula',creationCompanyId:creation,ordinal:1,name,description:'',definition,digest:digest({name,description:'',definition,companyIds:companies})}).returning();
   await tx.insert(s.overtimePatternVersionCompany).values(companies.map(companyId=>({tenantId:ctx.tenantId,versionId:version.id,companyId})));
   survivorPattern=id;survivorVersion=version.id;survivorCode=code;created=true;
  }
 }else{
  const [first,...rest]=same.members;survivorPattern=first.id;survivorVersion=first.version_id;survivorCode=first.code;members=rest;
  const [version]=await tx.select().from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.id,first.version_id)).limit(1).for('update');
  await tx.delete(s.overtimePatternVersionCompany).where(eq(s.overtimePatternVersionCompany.versionId,version.id));
  await tx.insert(s.overtimePatternVersionCompany).values(companies.map(companyId=>({tenantId:ctx.tenantId,versionId:version.id,companyId})));
  await tx.update(s.overtimePatternVersion).set({digest:digest({name:version.name,description:version.description,definition:version.definition,companyIds:companies}),revision:version.revision+1}).where(eq(s.overtimePatternVersion.id,version.id));
  const [pattern]=await tx.select({revision:s.overtimePattern.revision}).from(s.overtimePattern).where(eq(s.overtimePattern.id,first.id)).limit(1);
  await tx.update(s.overtimePattern).set({revision:pattern.revision+1}).where(eq(s.overtimePattern.id,first.id));
 }
 const reasonText=`Merged into ${survivorCode}`;
 if(members.length)await tx.update(s.overtimePattern).set({archivedAt:new Date(),revision:sql`${s.overtimePattern.revision}+1`}).where(and(eq(s.overtimePattern.tenantId,ctx.tenantId),sql`${s.overtimePattern.id}=any(${uuidArrayParam(members.map(member=>member.id))})`));
 await appendEvents(tx,[
  {tenantId:ctx.tenantId,aggregateType:'overtime-pattern',aggregateId:survivorPattern,eventType:created?'overtime.draft.saved':'overtime.draft.consolidated',actor:actorOf(ctx),payload:{versionId:survivorVersion,companyIds:companies,mergedPatternIds:members.map(member=>member.id),reason:'Consolidated identical unused drafts (board 4197534a)'}},
  ...members.map(member=>({tenantId:ctx.tenantId,aggregateType:'overtime-pattern',aggregateId:member.id,eventType:'overtime.pattern.archived',actor:actorOf(ctx),payload:{reason:reasonText,code:member.code,name:member.name,mergedInto:survivorPattern}})),
 ]);
 return {archived:members.length,created};
}
