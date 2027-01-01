import {personnelBusinessCodeValueTx} from './pay-formula-business-codes';
import {personnelFormulaDependencyTx} from './pay-formula-personnel';
/** Authorized source adapter shared by simulation and the native payroll kernel. */
import {createHash} from 'node:crypto';
import {sql} from 'drizzle-orm';
import type {Tx,SessionContext} from '../db/client';
import {personnelFormulaAdapter,PAY_FORMULA_LEGACY_PERSONNEL_FIELDS,PAY_FORMULA_PERSONNEL_PROVIDER_VERSION,personnelFormulaProviderVersion,type PersonnelFormulaAdapter} from '../lib/pay-formula-personnel';
import {todayInKualaLumpur} from '../lib/hr-date';
import {PERSONNEL_FIELDS} from '../lib/personnel-field-registry';
import {isCalendarDate} from '../lib/calendar-date';
import {serviceYearsAt} from '../lib/completed-years';
import {PayFormulaError as FormulaLanguageError,evaluatePayFormula,analyzePayFormula,normalizeFormulaDecimal,addFormulaDecimal,divideFormulaDecimal,type FormulaRequest,type FormulaValue} from '../lib/pay-formula-language';
import {ORP_TOTAL_FUNCTIONS,PAY_FORMULA_PROVIDER_VERSION} from '../lib/pay-formula-registry';
import {payFormulaRowInputs} from '../lib/pay-formula-input';
import {PayFormulaError,PayFormulaAfterLeavingDateError,type ActiveFormula,type PayFormulaContext,type FormulaReadRequirements,type PayFormulaMissingItem} from '../lib/pay-formula-model';
import {resolvePayrollPermission,loadActiveFormulaProgramTx,loadFormulaAccumulationGroupsTx,recordFormulaEvaluationTx,resolvePayComponentSet,resolveAssignedPolicy,resolveProrationSettings,prorationDivisorDays,usesWorkingDayProration,workingDayRoster,cutOffWindowFor,type PayRuleScope,type PayRuleFormulaRuntime,type ResolvablePayComponent,readPayrollComponentInputsTx,readPayrollIndividualLedgerTx,readPayrollAttendanceHoursTx,payRuleDependencies,payRuleReadsFixedAllowanceTotal,payItemFeedsOvertimeOrp,countsTowardFixedAllowances,payRuleOrpTotals,planOrpTotals,sumOrpTotal,orpTotalClosure,payCatalogNodesTx,type OrpTotal,type OrpTotalRef,type PayRuleCatalogNode,type PayrollComponentInputRows,type PayrollIndividualLedgerRows} from '../packs/payroll/service';
import {assertWorkforceEmploymentSharedTx} from './workforce-access-shared';
import {companyOnDate,companySegmentsForPeriodBulk,segmentForCompany} from './employment-company';
import {payrollEmploymentEnd} from './payroll-employment-eligibility';
import {employmentInformationAt} from './information-correction-history';
import {employment,companyPayrollConfig} from '../db/schema';
import {eq} from 'drizzle-orm';
import {lockAccessConfigurationTx} from './access-configuration-lock';
import {holidayDatesFor} from './holidays';
import {eligibleWorkingDays,payrollBasicSplit,payrollRateBasic} from '../lib/payroll-basic';
import {payablePayItemAmount,payItemAmountForMinimum,roundPayItemAmount,UnknownRoundingMethodError,type PayItemProration} from '../lib/pay-item-rounding';
import {isModuleEnabled,settingEnabled} from './entitlements';
import {attendanceLineKind} from '../lib/attendance-deduction';
import {payrollProrationRatio,payrollRowProrationRatio} from '../lib/payroll-proration';

const uuid=/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const fingerprint=(v:unknown)=>createHash('sha256').update(JSON.stringify(v,(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))):value)).digest('hex');
const legacyDecimal=(v:number)=>{if(!Number.isFinite(v)||Math.abs(v)>1e8)throw unavailable('legacy source amount');const text=String(v);return normalizeFormulaDecimal(/^-?\d+(?:\.\d{1,12})?$/.test(text)?text:v.toFixed(12));};
const itemKey=(code:string)=>code.trim().toUpperCase();
const decimal=(v:string):FormulaValue=>({type:'decimal',value:normalizeFormulaDecimal(v)});
const unavailable=(name:string)=>new PayFormulaError('Formula source is unavailable or ambiguous: '+name,'FORMULA_SOURCE_UNAVAILABLE');
const category=(s:string):FormulaReadRequirements['categories'][number]=>s==='payroll'?'compensation':s==='restricted'||s==='documents'?'confidential_hr':s==='identity'||s==='bank'||s==='statutory'?s:'personnel';
const requirements=(fields:string[],workforce?:boolean):FormulaReadRequirements=>({fieldIds:[...new Set(fields)].sort(),categories:[...new Set(fields.map(id=>{const f=PERSONNEL_FIELDS.find(f=>f.id===id);if(!f)throw unavailable(id);return category(f.sensitivity);}))].sort(),...(workforce===undefined?{}:{workforce})});
/** Financial source authority remains the Native financial owner. Workforce-record purposes
 * are an additional requirement only when an expression actually reads that class of source.
 * A read of authority only: the shared Access lock keeps it stable, and a pay run (which holds the
 * shared lock) must not ask for the exclusive one here. */
async function financialSubjectTx(tx:Tx,ctx:SessionContext,companyId:string,employmentId:string){
 if(!uuid.test(companyId)||!uuid.test(employmentId)||!ctx.userId)throw new PayFormulaError('The payroll employee or permission is unavailable.','FORMULA_SOURCE_DENIED');
 await lockAccessConfigurationTx(tx,ctx.tenantId);
 const [row]=await financialSubjectsTx(tx,ctx,companyId,[employmentId]);
 if(!row?.allowed)throw new PayFormulaError('The payroll employee or permission is unavailable.','FORMULA_SOURCE_DENIED');return row;
}
/** db45b286 — the same question for many employees in one statement, with the last day payroll counts for each. The part about
 * the company is asked once, not for every employee. The caller has checked the ids and holds the shared Access lock. */
export async function financialSubjectsTx(tx:Tx,ctx:SessionContext,companyId:string,employmentIds:readonly string[]){
 return tx.execute<{id:string;companyId:string;leftOn:string|null;allowed:boolean}>(sql`select employment.id,employment.company_id as "companyId",${payrollEmploymentEnd}::text as "leftOn",app.principal_snapshot_current() and (select app.can_admin_payroll_for(${companyId}::uuid)) and app.can_admin_payroll_employment(employment.id) as allowed from public.employment join public.company paying on paying.id=${companyId}::uuid and paying.tenant_id=${ctx.tenantId}::uuid where employment.id=any(${`{${employmentIds.join(',')}}`}::uuid[]) and employment.tenant_id=${ctx.tenantId}::uuid`);
}
export async function formulaReadRequirementsAllowedTx(tx:Tx,ctx:SessionContext,companyId:string,employmentId:string,r:FormulaReadRequirements){
 let subject:{companyId:string};try{subject=await financialSubjectTx(tx,ctx,companyId,employmentId);}catch{return false;}
 const valid=['personnel','compensation','identity','bank','statutory','confidential_hr'];
 if(r.fieldIds.some(id=>!PERSONNEL_FIELDS.some(f=>f.id===id))||r.categories.some(c=>!valid.includes(c)))return false;
 const needed=new Set([...r.categories,...requirements(r.fieldIds).categories]),privateRecord=[...needed].some(c=>['identity','bank','statutory','confidential_hr'].includes(c));
 const workforce=privateRecord||(typeof r.workforce==='boolean'?r.workforce:[...needed].some(c=>c!=='compensation'));
 if(workforce){try{await assertWorkforceEmploymentSharedTx(tx,ctx,employmentId,'view');}catch{return false;}}
 for(const c of needed){if(!await resolvePayrollPermission(tx,ctx,`report.read.${c}`,companyId))return false;
  if(workforce&&c!=='compensation'&&subject.companyId!==companyId&&!await resolvePayrollPermission(tx,ctx,`report.read.${c}`,subject.companyId))return false;
 }return true;
}
const profileFields:Record<string,string>=PAY_FORMULA_LEGACY_PERSONNEL_FIELDS.profile,employeeFields:Record<string,string>=PAY_FORMULA_LEGACY_PERSONNEL_FIELDS.employee;
const basicField='payroll.basic_salary_and_salary_history.basicsalary',payModeField='payroll.basic_salary_and_salary_history.paymode';
/** db45b286 — the two ORP totals as Formula Builder variables, and the total each one reads (core/pay-rule.ts). */
const orpTotalOfFunction:Readonly<Record<string,OrpTotalRef|undefined>>=ORP_TOTAL_FUNCTIONS;
function sourceFields(request:FormulaRequest):string[]{
 const code=request.code,a=String(request.args[0]?.value??'');
 if(code==='Basic'||code==='Input'||code==='FixedAllowances'||orpTotalOfFunction[code])return [basicField];if(code==='Payrate')return [payModeField];
 if(code==='EmployeeProfile')return [personnelFormulaAdapter(code,a)?.fieldId??profileFields[a]];if(code==='EmployeeInformation')return [personnelFormulaAdapter(code,a)?.fieldId??employeeFields[a]];
 if(['JoinDate','JoinedThisMonth'].includes(code))return [profileFields.joinDate];
 if(['GroupJoinDate','GroupJoinedThisMonth'].includes(code))return [profileFields.groupJoinDate];
 if(['ResignationDate','ResignedThisMonth'].includes(code))return [profileFields.resignationDate];
 if(code==='ServiceLength')return [profileFields[String(request.args[1]?.value)==='joinDate'?'joinDate':'groupJoinDate']];
 if(['PayItem','PayItemNoProrate','PayItemInput','Accumulation','AnotherPayItems'].includes(code))return [basicField];return [];
}
type CatalogRow={id:string;code:string;kind:string;rule:ResolvablePayComponent['rule'];prorates:boolean;rounding:string;resolutionOrder:number;context:{ordinaryRate?:string;hoursPerDay?:string;rate?:string}|null;archived:boolean};
/** `factor` is the period factor as evidence shows it (12 decimals). `ratio` is the same factor as days over days, which is
 * what money is prorated by; absent, `factor` itself is used. */
export type FormulaRuntimeSnapshot={components:readonly ResolvablePayComponent[];scope:PayRuleScope;basic:string;proratedBasic:string;factor:string;ratio?:PayItemProration;inputComponents?:readonly ResolvablePayComponent[];sourceEvidence?:unknown;batchId?:string};
/** `amount` is what the Pay Item pays. `nearestCent` is the same calculation to the nearest sen, whatever the item's Rounding:
 * the figure payroll started from before 80728604. `amountForMinimum` is the one a legal minimum is compared with. */
type Evaluation={formula:ActiveFormula;componentCode:string;amount:string;nearestCent:string;amountForMinimum:string;explanations:string[];reads:unknown;sources:unknown;readRequirements:FormulaReadRequirements;missingItems?:PayFormulaMissingItem[]};

/** Scope is checked before every source read. Denied or absent branch sources remain errors,
 * not zeros; evaluating a branch that never reads that source remains possible. The one exception is the
 * owner's rule of 13 Nov 2026 for current-run Pay Items (see fromMap): a configured Pay Item the employee has
 * no row of in this run counts as 0, and the evaluation records that it did. */
export async function preparePayFormulaRuntimeTx(tx:Tx,ctx:SessionContext,context:PayFormulaContext,snapshot:FormulaRuntimeSnapshot,override?:ActiveFormula){
 if(!uuid.test(context.companyId)||!uuid.test(context.employmentId)||(!uuid.test(context.cycleId)&&!(snapshot.batchId&&context.cycleId===''))||!/^\d{4}-\d{2}$/.test(context.period)||!isCalendarDate(context.asOf))throw unavailable('test context');
 await financialSubjectTx(tx,ctx,context.companyId,context.employmentId);
 if(await companyOnDate(tx,context.employmentId,context.asOf)!==context.companyId)throw unavailable('employee company at selected date');
 const cycles=context.cycleId?await tx.execute<{id:string}>(sql`select id from payroll_cycle where id=${context.cycleId}::uuid and company_id=${context.companyId}::uuid and tenant_id=${ctx.tenantId}::uuid`):[];if(context.cycleId&&cycles.length!==1)throw unavailable('payroll cycle');
 const catalog=await tx.execute<CatalogRow>(sql`select id,code,kind,rule,prorates,rounding_method as rounding,resolution_order as "resolutionOrder",formula_context as context,archived_at is not null as archived from pay_component where tenant_id=${ctx.tenantId}::uuid order by code`);
 const catalogItem=(name:string)=>{const matches=catalog.filter(c=>itemKey(c.code)===itemKey(name));if(matches.length!==1||matches[0].archived)throw unavailable(name);return matches[0];};
 const active=new Map<string,ActiveFormula>();if(override)active.set(override.formulaId,override);
 for(const c of snapshot.components)if(c.rule?.kind==='formula_builder'&&!active.has(c.rule.formulaId))active.set(c.rule.formulaId,await loadActiveFormulaProgramTx(tx,ctx,c.rule.formulaId,context.companyId));
 for(const c of snapshot.components)if(c.rule?.kind==='formula_builder'&&!(override&&itemKey(c.code)===itemKey(context.currentCode))&&JSON.stringify([...c.rule.dependencies].sort())!==JSON.stringify([...(active.get(c.rule.formulaId)?.dependencies??[])].sort()))throw unavailable('Pay Item dependency plan');
 const calls=[...active.values()].flatMap(f=>analyzePayFormula(f.program).calls);
 const allowed=new Map<string,boolean>(),values=new Map<string,unknown>(),sources:unknown[]=[];
 const requestedFields=new Set(calls.flatMap(sourceFields));requestedFields.add(basicField);
 for(const id of requestedFields)allowed.set(id,await formulaReadRequirementsAllowedTx(tx,ctx,context.companyId,context.employmentId,requirements([id])));
 const financialAllowed=new Map<string,boolean>();for(const id of [basicField,profileFields.groupJoinDate])financialAllowed.set(id,await formulaReadRequirementsAllowedTx(tx,ctx,context.companyId,context.employmentId,requirements([id],false)));
 const hiredOn=employmentInformationAt('hiredOn',sql`${context.asOf}::date`,sql`${employment.hiredOn}`),joinDate=employmentInformationAt('joinDate',sql`${context.asOf}::date`,sql`${employment.joinDate}`);
 // Only fetch source categories the actor can read. Exact named columns avoid accidental widening.
 const employmentNeeded=[...requestedFields].some(id=>allowed.get(id)&&Object.values(profileFields).includes(id));
 if(employmentNeeded){const rows=await tx.execute<Record<string,unknown>>(sql`select ${hiredOn}::text as "groupJoinDate",${joinDate}::text as "joinDate",resignation_date::text as "resignationDate",confirmation_date::text as "confirmationDate",last_working_date::text as "lastWorkingDate",employee_code as "employeeNo" from employment where id=${context.employmentId}::uuid`);for(const [k,v]of Object.entries(rows[0]??{}))if(allowed.get(profileFields[k]))values.set(profileFields[k],v);sources.push({owner:'employment-information',asOf:context.asOf,values:[...values]});
 const assignments=await tx.execute<Record<string,unknown>>(sql`select a.id,a.employment_type as "employmentType",d.name as "departmentCode",p.title as "positionCode" from assignment a join employment on employment.id=a.employment_id left join department d on d.id=a.department_id left join position p on p.id=a.position_id where a.employment_id=${context.employmentId}::uuid and coalesce(a.company_id,${employmentInformationAt('companyId',sql`${context.asOf}::date`,sql`${employment.companyId}`)}::uuid)=${context.companyId}::uuid and a.valid_from<=${context.asOf}::date and (a.valid_to is null or a.valid_to>${context.asOf}::date) and a.superseded_at is null`);if(assignments.length===1)for(const [k,v]of Object.entries(assignments[0]))if(allowed.get(profileFields[k]))values.set(profileFields[k],v);
 if(allowed.get(profileFields.gradeCode)){const rows=await tx.execute<{value:string}>(sql`select g.code as value from employment e join job_grade g on g.id=e.grade_id where e.id=${context.employmentId}::uuid`);values.set(profileFields.gradeCode,rows[0]?.value);}
 }
 for(const [key,id]of Object.entries(employeeFields))if(allowed.get(id)){
 const column={dateOfBirth:'date_of_birth',gender:'gender',nationality:'nationality',maritalStatus:'marital_status'}[key]!;
 const rows=await tx.execute<{value:unknown}>(sql`select ${sql.identifier(column)}::text as value from person where id=(select person_id from employment where id=${context.employmentId}::uuid)`);values.set(id,rows[0]?.value);sources.push({owner:'person-current',field:id,value:rows[0]?.value});
 }
 const personnelValues=new Map<string,unknown>();
 for(const formula of active.values()){const contract=await personnelFormulaDependencyTx(tx,formula.program);if(contract)sources.push({owner:'personnel-registry',contract});}
 const adapters=[...new Map(calls.flatMap(call=>{const adapter=personnelFormulaAdapter(call.code,String(call.args[0]?.value??''));return adapter?[[adapter.key,adapter] as const]:[];})).values()];
 for(const adapter of adapters){
  const personnelProvider=personnelFormulaProviderVersion(adapter);
  if(!allowed.get(adapter.fieldId))continue;
  if(adapter.dateBasis==='current-only'&&context.asOf!==todayInKualaLumpur()){
   // Reuse only a source read referenced by this exact run's current native payslip, never a
   // convenient current master or an arbitrary earlier evaluation. Missing/ambiguous evidence fails closed.
   if(snapshot.batchId){
    const rows=await tx.execute<{id:string;value:FormulaValue}>(sql`select distinct e.id,r.value->'value' as value from pay_formula_evaluation e join payslip p on p.batch_id=e.batch_id and p.employment_id=e.employment_id and p.tenant_id=e.tenant_id and coalesce(p.statutory->'formulaEvaluations','[]'::jsonb) @> jsonb_build_array(jsonb_build_object('evaluationId',e.id::text)) cross join lateral jsonb_array_elements(coalesce(e.payload->'reads','[]'::jsonb)) r(value) where e.tenant_id=${ctx.tenantId}::uuid and e.company_id=${context.companyId}::uuid and e.employment_id=${context.employmentId}::uuid and e.batch_id=${snapshot.batchId}::uuid and e.period=${context.period} and e.payload->'sources'->'context'->>'asOf'=${context.asOf} and exists(select 1 from jsonb_array_elements(coalesce(e.payload->'sources'->'sourceEvidence','[]'::jsonb)) evidence(value) where evidence.value->>'provider'=${PAY_FORMULA_PERSONNEL_PROVIDER_VERSION} and evidence.value->>'key'=${adapter.key} and evidence.value->>'owner' in ('typed-personnel','typed-personnel-frozen')) and r.value->>'code'=${adapter.group==='profile'?'EmployeeProfile':'EmployeeInformation'} and r.value->'args'->0->>'value'=${adapter.key} order by e.id`);
    const distinct=new Set(rows.map(row=>JSON.stringify(row.value)));if(distinct.size===1&&rows[0]?.value?.type===adapter.type){personnelValues.set(adapter.key,rows[0].value.value);sources.push({owner:'typed-personnel-frozen',provider:PAY_FORMULA_PERSONNEL_PROVIDER_VERSION,key:adapter.key,asOf:context.asOf,evaluationId:rows[0].id,value:rows[0].value});}
   }
   continue;
  }
  let value:unknown,sourceId:string|undefined;
  if(adapter.adapter==='business-code'){
   const row=await personnelBusinessCodeValueTx(tx,ctx,{employmentId:context.employmentId,companyId:context.companyId,asOf:context.asOf,key:adapter.key});value=row?.value;sourceId=row?.id;
  }else if(adapter.adapter==='company'){
   if(adapter.column==='id')value=context.companyId;
   // companyId is the validated effective company for context.asOf; its code and name are read from that
   // same row. The column is closed adapter metadata (company_label or legal_name), never input.
   else {const column=adapter.column==='company_label'?sql`company_label`:sql`legal_name`;const [row]=await tx.execute<{value:unknown}>(sql`select ${column} as value from company where id=${context.companyId}::uuid and tenant_id=${ctx.tenantId}::uuid`);value=row?.value;}
  }else if(adapter.adapter==='assignment'){
   const rows=await tx.execute<{id:string;value:unknown}>(sql`select a.id,${sql.identifier('a')}.${sql.identifier(adapter.column)}::text as value from assignment a join employment on employment.id=a.employment_id where a.employment_id=${context.employmentId}::uuid and a.tenant_id=${ctx.tenantId}::uuid and coalesce(a.company_id,${employmentInformationAt('companyId',sql`${context.asOf}::date`,sql`${employment.companyId}`)}::uuid)=${context.companyId}::uuid and a.valid_from<=${context.asOf}::date and (a.valid_to is null or a.valid_to>${context.asOf}::date) and a.superseded_at is null`);if(rows.length===1){value=rows[0].value;sourceId=rows[0].id;}
  }else if(adapter.adapter==='derived'){
   const personAge=adapter.column==='age';
   const [row]=personAge?await tx.execute<{value:string|null}>(sql`select date_of_birth::text as value from person where id=(select person_id from employment where id=${context.employmentId}::uuid) and tenant_id=${ctx.tenantId}::uuid`):await tx.execute<{value:string|null}>(sql`select ${adapter.column==='companyService'?joinDate:hiredOn}::text as value from employment where id=${context.employmentId}::uuid and tenant_id=${ctx.tenantId}::uuid`);
   if(row?.value&&isCalendarDate(row.value)&&row.value<=context.asOf)value=String(serviceYearsAt(row.value,context.asOf));
  }else{
   // The table and column are closed software-owned adapter metadata, never registration input.
   const table=adapter.adapter==='statutory'?'employee_statutory_my':adapter.adapter;
   const subject=adapter.adapter==='employment'?sql`id=${context.employmentId}::uuid`:adapter.adapter==='person'?sql`id=(select person_id from employment where id=${context.employmentId}::uuid)`:sql`person_id=(select person_id from employment where id=${context.employmentId}::uuid)`;
   const [row]=await tx.execute<{value:unknown}>(sql`select ${sql.identifier(adapter.column)}::text as value from ${sql.identifier(table)} where ${subject} and tenant_id=${ctx.tenantId}::uuid`);value=row?.value;
  }
  if(value!==null&&value!==undefined&&value!=='')personnelValues.set(adapter.key,value);
  sources.push({owner:'typed-personnel',provider:personnelProvider,key:adapter.key,dateBasis:adapter.dateBasis,asOf:context.asOf,sourceId,value});
 }
 if(allowed.get(payModeField)){const rows=await tx.execute<{id:string;value:string}>(sql`select id,pay_mode as value from compensation where employment_id=${context.employmentId}::uuid and valid_from<=${context.asOf}::date and (valid_to is null or valid_to>${context.asOf}::date) and superseded_at is null`);if(rows.length===1){values.set(payModeField,rows[0].value);sources.push({owner:'compensation',...rows[0]});}}
 const groups=await loadFormulaAccumulationGroupsTx(tx,ctx),history=new Map<string,FormulaValue|Error>();
 // {#AnotherPayItems} stays fail-closed when the saved result has no line for the code. The 13 Nov 2026 zero rule
 // is about THIS run, whose rows are the complete current set; a saved earlier result may be an imported payslip
 // whose lines were never a complete Pay Item set, so a missing line there is not evidence of 0.
 for(const call of calls.filter(c=>c.code==='AnotherPayItems')){
 const args=call.args.map(a=>String(a.value)),key=JSON.stringify(args);if(history.has(key))continue;
 if(!allowed.get(basicField)){history.set(key,new PayFormulaError('Formula source permission is unavailable.','FORMULA_SOURCE_DENIED'));continue;}
 const [code,period,cycle,result]=args;if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)||period>context.period||!result||(!uuid.test(result)&&!/^\d+$/.test(result))){history.set(key,unavailable('historical result'));continue;}
 const rows=await tx.execute<{id:string;version:number;statutory:Record<string,unknown>;basic:string;batchId:string}>(sql`select s.id,s.version,s.statutory,s.basic_salary as basic,b.id as "batchId" from payslip s join payroll_history_effective_batch b on b.id=s.batch_id join payroll_cycle c on c.id=b.payroll_cycle_id where s.employment_id=${context.employmentId}::uuid and b.company_id=${context.companyId}::uuid and b.pay_period=${period} and (c.id::text=${cycle} or c.code=${cycle}) and (${uuid.test(result)?sql`s.id=${result}::uuid`:sql`b.run_seq=${Number(result)}`}) and ${snapshot.batchId?sql`b.id<>${snapshot.batchId}::uuid`:sql`true`}`);
 if(rows.length!==1){history.set(key,unavailable('historical result'));continue;}const row=rows[0],nativeLines=Array.isArray(row.statutory.componentLines)?row.statutory.componentLines:[],importedLines=Array.isArray(row.statutory.importedLines)?row.statutory.importedLines:[],lines=(nativeLines.some(l=>l&&typeof l==='object'&&'code'in l&&String(l.code).toUpperCase()===code.toUpperCase())?nativeLines:importedLines).filter((l):l is {code:string;amount:string|number}=>!!l&&typeof l==='object'&&'code'in l&&String(l.code).toUpperCase()===code.toUpperCase()&&'amount'in l);
 try{const value=code.toUpperCase()==='BASIC'?normalizeFormulaDecimal(row.basic):lines.length?lines.reduce((sum,l)=>addFormulaDecimal(sum,String(l.amount)),'0'):(()=>{throw unavailable(code);})();history.set(key,decimal(value));sources.push({owner:'payroll-history',payslipId:row.id,version:row.version,batchId:row.batchId,code,value});}catch{history.set(key,unavailable(code));}
 }
 // Every source is read by now. What follows is worked out from them for one Basic Salary, so Back Pay can ask for the same
 // employee and month at a second salary (`atBasic` below) without reading, or trusting, anything twice.
 const sourceValues=values,calculation=(snapshot:FormulaRuntimeSnapshot)=>{
 const values=new Map(sourceValues);if(allowed.get(basicField))values.set(basicField,snapshot.basic);
 const raw=new Map<string,string>(),unprorated=new Map<string,string>([['BASIC',snapshot.basic]]),prorated=new Map<string,string>([['BASIC',snapshot.proratedBasic]]),applied=new Map<ResolvablePayComponent,string>(),nearestCent=new Map<ResolvablePayComponent,string>(),exact=new Map<ResolvablePayComponent,string>(),evaluations:Evaluation[]=[];
 const unknownInputs=new Set<string>();for(const c of snapshot.inputComponents??snapshot.components){if(c.formulaInput===undefined)unknownInputs.add(itemKey(c.code));else raw.set(itemKey(c.code),addFormulaDecimal(raw.get(itemKey(c.code))??'0',c.formulaInput));}for(const code of unknownInputs)raw.delete(code);raw.set('BASIC',snapshot.basic);
 let usedWorkforce=false;const usedFields=new Set<string>(),read=(id:string)=>{if(!allowed.get(id))throw new PayFormulaError('Formula source permission is unavailable.','FORMULA_SOURCE_DENIED');usedFields.add(id);const v=values.get(id);if(v===null||v===undefined||v==='')throw unavailable(id);return String(v);};
 const personnelFieldValue=(adapter:PersonnelFormulaAdapter,loc:FormulaRequest['loc']):FormulaValue=>{
  if(!allowed.get(adapter.fieldId))throw new PayFormulaError('Formula source permission is unavailable.','FORMULA_SOURCE_DENIED');
  usedFields.add(adapter.fieldId);const value=personnelValues.get(adapter.key);if(value===null||value===undefined||value==='')throw new FormulaLanguageError('source',`Personnel field ${adapter.key} is unavailable for ${context.asOf} (${adapter.dateBasis}); no recorded source is available.`,loc);
  if(adapter.type==='decimal')return decimal(String(value));if(adapter.type==='boolean')return {type:'boolean',value:value===true||value==='true'};
  return {type:adapter.type,value:String(value)};
 };
 const fieldValue=(id:string,type:'date'|'string'):FormulaValue=>({type,value:read(id)});
 // 02472802 — {#FixedAllowances} is the legacy `fixed_allowances` aggregate: the same row test
 // (countsTowardFixedAllowances → payItemFeedsOvertimeOrp), the same group rule (a code counts only when
 // every row counts) and the same stored amounts. Members are rule-free or fixed by construction, so their
 // values never depend on resolution order and the reader cannot be part of a cycle.
 let fixedTotal:string|undefined;
 const fixedAllowanceTotal=()=>{
  if(fixedTotal!==undefined)return fixedTotal;
  const pinned=new Set(Object.keys(snapshot.scope.components??{}).map(itemKey)),groups=new Map<string,{counts:boolean;rows:ResolvablePayComponent[]}>();
  for(const c of snapshot.components){const key=itemKey(c.code),group=groups.get(key)??{counts:true,rows:[]};group.counts=group.counts&&countsTowardFixedAllowances(c,pinned);group.rows.push(c);groups.set(key,group);}
  let total='0';
  for(const group of groups.values()){if(!group.counts)continue;for(const c of group.rows){if(c.rule&&c.rule.kind!=='fixed')throw unavailable('fixed allowance member');total=addFormulaDecimal(total,c.formulaInput!==undefined?normalizeFormulaDecimal(c.formulaInput):legacyDecimal(c.amount));}}
  return fixedTotal=total;
 };
 const legacyPersonnel=(code:string,proratedValue:boolean,seen=new Set<string>()):boolean=>{
  if(code==='BASIC')return proratedValue;if(seen.has(code))return false;seen.add(code);
  for(const c of snapshot.components.filter(c=>itemKey(c.code)===itemKey(code))){
   if(proratedValue&&(c.prorateOverride??c.prorates))return true;
   const rule=c.rule;if(rule?.kind==='per_day'||rule?.kind==='per_hour')return true;
   if(rule?.kind==='formula'&&[rule.start,...rule.terms.map(t=>t.operand)].some(o=>['prorated_basic','days','hours'].includes(o.ref)))return true;
   if(rule?.kind!=='formula_builder'){
    if(payRuleDependencies(rule).some(dep=>legacyPersonnel(dep,false,new Set(seen))))return true;
    if(payRuleOrpTotals(rule).some(ref=>orpTotalPersonnel(ref,seen)))return true;
    if(payRuleReadsFixedAllowanceTotal(rule)&&snapshot.components.some(item=>itemKey(item.code)!==itemKey(code)&&!item.nonPayable&&!item.oneOff&&payItemFeedsOvertimeOrp(item.code,item.kind,item.rule,item.orpOvertime)&&legacyPersonnel(item.code,false,new Set(seen))))return true;
   }
  }return false;
 };
 // db45b286 — does an ORP total carry a figure worked out from the employee's days or dates? Its items count at their full
 // amount, so only an item whose own rule reads days does; and Basic Salary only when the employee is paid by the day or
 // the hour, or had two rates in the month. Such a total needs the same permission a prorated Pay Item does.
 const orpTotalPersonnel=(ref:OrpTotalRef,seen=new Set<string>()):boolean=>{const from=snapshot.scope.orpTotals;if(!from)return false;
  return from.basic!==Number(snapshot.basic)||[...from.members[ref]].some(code=>legacyPersonnel(code,false,new Set(seen)));};
 // Owner decision 13 Nov 2026 (production NORMAL_OT / ONOR): "A Pay Item the employee simply doesn't have in this run
 // counts as 0." It applies to {#PayItemInput}, {#PayItem}, {#PayItemNoProrate} and Accumulation members, in every
 // caller (entry pricing, payroll processing, reprice/reprocess, the formula tester), because they all read here.
 // Order of checks, each fail-closed before any 0:
 //  1. catalogItem: an unknown, ambiguous or archived Pay Item code is still unavailable;
 //  2. permission: a denied source is still FORMULA_SOURCE_DENIED (the resolver checked its fields first as well);
 //  3. a value in the run's map is used as before;
 //  4. a code the employee HAS in this run (any row in the component or input set) but with no value here is still
 //     unavailable: an input that cannot be determined (unknownInputs) or a calculated value not yet resolved;
 //  5. only a code with no row at all in this run counts as 0, and is recorded for the explanation and evidence.
 // {#AnotherPayItems} (a saved earlier result) is deliberately NOT covered: see its history adapter above.
 const presentInRun=new Set([...snapshot.components,...(snapshot.inputComponents??[])].map(c=>itemKey(c.code)));
 const missingItems:PayFormulaMissingItem[]=[];let noteMissing:((item:PayFormulaMissingItem)=>void)|undefined;
 const fromMap=(m:Map<string,string>,name:string,source:PayFormulaMissingItem['source'],group?:string)=>{if(itemKey(name)!=='BASIC')catalogItem(name);if(!allowed.get(basicField))throw new PayFormulaError('Formula source permission is unavailable.','FORMULA_SOURCE_DENIED');usedFields.add(basicField);if(m!==raw&&legacyPersonnel(itemKey(name),m===prorated)){if(!financialAllowed.get(profileFields.groupJoinDate))throw new FormulaLanguageError('source_denied','Formula source permission is unavailable.');usedFields.add(profileFields.groupJoinDate);}const v=m.get(itemKey(name));if(v!==undefined)return decimal(v);
  if(itemKey(name)==='BASIC'||presentInRun.has(itemKey(name))||unknownInputs.has(itemKey(name))||!noteMissing)throw unavailable(name);
  noteMissing({source,code:itemKey(name),...(group===undefined?{}:{group})});return decimal('0');};
 const sameMissing=(a:PayFormulaMissingItem,b:PayFormulaMissingItem)=>a.source===b.source&&a.code===b.code&&a.group===b.group;
 // 5bca6164 — a prorating row whose own Start Date or End Date cuts into the paid days is prorated by its own ratio
 // (payrollRowProrationRatio); every other prorating row by the period factor, exactly as before.
 const exactRowFactor=(component:ResolvablePayComponent)=>component.prorationRatio?divideFormulaDecimal(String(component.prorationRatio.numerator),String(component.prorationRatio.denominator)):snapshot.factor;
 // 80728604 — money is prorated by the days themselves and rounded once; the 12-decimal factor above is evidence only.
 const prorationOf=(component:ResolvablePayComponent):PayItemProration|null=>(component.prorateOverride??component.prorates)?component.prorationRatio??snapshot.ratio??{numerator:snapshot.factor,denominator:1}:null;
 const orpTotalsRead:Partial<Record<OrpTotalRef,OrpTotal>>={};
 const runtime:PayRuleFormulaRuntime={
 resolve(rule,component,orpTotal){const readHere:Partial<Record<OrpTotalRef,OrpTotal>>={};const formula=active.get(rule.formulaId);if(!formula)throw unavailable(rule.formulaId);const config=catalogItem(component.code);
 const implicitFields=[basicField,...((component.prorateOverride??component.prorates)?[profileFields.groupJoinDate]:[])];for(const id of implicitFields){if(!financialAllowed.get(id))throw new PayFormulaError('Formula source permission is unavailable.','FORMULA_SOURCE_DENIED');usedFields.add(id);}
 const missing:PayFormulaMissingItem[]=[];noteMissing=item=>{if(!missing.some(m=>sameMissing(m,item)))missing.push(item);if(!missingItems.some(m=>sameMissing(m,item)))missingItems.push(item);};
 let result:ReturnType<typeof evaluatePayFormula>;try{result=evaluatePayFormula(formula.program,{resolve(request){const args=request.args.map(a=>String(a.value)),code=request.code;const fields=sourceFields(request);for(const id of fields){if(!allowed.get(id))throw new FormulaLanguageError('source_denied','Formula source permission is unavailable.',request.loc);usedFields.add(id);}if(requirements(fields).categories.some(c=>c!=='compensation'))usedWorkforce=true;
 switch(code){
 case 'Basic':return decimal(read(basicField));
 case 'Payrate':{const value=({monthly:'Monthly',daily:'Daily',hourly:'Hourly',custom_period:'Custom Period'} as Record<string,string>)[read(payModeField)];if(!value)throw unavailable('pay mode');return {type:'string',value};}
 case 'Input':{const input=component.currentInput!==undefined?component.currentInput:component.formulaInput;if(input==null)throw unavailable('current input');return decimal(input);}
 case 'InputType':return {type:'string',value:rule.kind};
 case 'CalendarDays':{const days=snapshot.scope.calendarDays;if(days===undefined||!Number.isInteger(days)||days<28||days>31)throw unavailable('calendar days');return decimal(String(days));}
 case 'FixedAllowances':return decimal(fixedAllowanceTotal());
 // db45b286 — worked out by the resolver from the rows it has already resolved (sumOrpTotal); never summed here.
 case 'UnpaidLeaveORP':case 'OvertimeORP':{const ref=orpTotalOfFunction[code]!;if(orpTotalPersonnel(ref)){if(!financialAllowed.get(profileFields.groupJoinDate))throw new FormulaLanguageError('source_denied','Formula source permission is unavailable.');usedFields.add(profileFields.groupJoinDate);}
  const total=orpTotal(ref);readHere[ref]=total;orpTotalsRead[ref]=total;return decimal(legacyDecimal(total.total));}
 case 'OrdinaryRate':case 'HoursPerDay':case 'Rate':{const key=code==='OrdinaryRate'?'ordinaryRate':code==='HoursPerDay'?'hoursPerDay':'rate',value=config.context?.[key];if(value===undefined)throw unavailable(code);return decimal(value);}
 case 'PayItem':return fromMap(prorated,args[0],'PayItem');case 'PayItemNoProrate':return fromMap(unprorated,args[0],'PayItemNoProrate');case 'PayItemInput':return fromMap(raw,args[0],'PayItemInput');
 case 'Accumulation':{const group=groups.find(g=>g.code===args[0].toUpperCase());if(!group)throw unavailable(args[0]);return decimal(group.members.reduce((sum,c)=>addFormulaDecimal(sum,String(fromMap(prorated,c,'Accumulation',group.code).value)),'0'));}
 case 'AnotherPayItems':{usedFields.add(basicField);const result=history.get(JSON.stringify(args));if(result instanceof Error)throw result;if(!result)throw unavailable('historical result');return result;}
 case 'EmployeeProfile':{const adapter=personnelFormulaAdapter(code,args[0]);return adapter?personnelFieldValue(adapter,request.loc):fieldValue(profileFields[args[0]],/Date$/.test(args[0])?'date':'string');}
 case 'EmployeeInformation':{const adapter=personnelFormulaAdapter(code,args[0]);return adapter?personnelFieldValue(adapter,request.loc):fieldValue(employeeFields[args[0]],args[0]==='dateOfBirth'?'date':'string');}
 case 'JoinDate':case 'GroupJoinDate':case 'ResignationDate':return fieldValue(profileFields[code[0].toLowerCase()+code.slice(1)],'date');
 case 'JoinedThisMonth':case 'GroupJoinedThisMonth':case 'ResignedThisMonth':{const id=profileFields[code==='JoinedThisMonth'?'joinDate':code==='GroupJoinedThisMonth'?'groupJoinDate':'resignationDate'];usedFields.add(id);const value=values.get(id);return {type:'boolean',value:typeof value==='string'&&value.slice(0,7)===context.period};}
 case 'ServiceLength':{const basis=args[1]==='joinDate'?'joinDate':'groupJoinDate',date=read(profileFields[basis]);if(date>context.asOf)throw unavailable('service start');const start=new Date(date+'T00:00:00Z'),end=new Date(context.asOf+'T00:00:00Z');const n=args[0]==='years'?serviceYearsAt(date,context.asOf):args[0]==='months'?(end.getUTCFullYear()-start.getUTCFullYear())*12+end.getUTCMonth()-start.getUTCMonth()-(end.getUTCDate()<start.getUTCDate()?1:0):Math.floor((end.getTime()-start.getTime())/86400000);return decimal(String(n));}
 default:throw unavailable(code);
 }
 }});}catch(error){if(error instanceof FormulaLanguageError&&error.code==='source_denied')throw new PayFormulaError('Formula source permission is unavailable.','FORMULA_SOURCE_DENIED');throw error;}finally{noteMissing=undefined;}const amount=result.amount;exact.set(component,amount);if(Number(amount)<0||Number(amount)>1e8)throw unavailable('result outside Pay Item amount limits');const rowFactor=(component.prorateOverride??component.prorates)?exactRowFactor(component):undefined;const proration=prorationOf(component),paid=roundPayItemAmount(result.amount,component.rounding,proration),toCent=roundPayItemAmount(result.amount,'nearest_cent',proration);applied.set(component,paid);nearestCent.set(component,toCent);
 evaluations.push({formula,componentCode:component.code,amount:paid,nearestCent:toCent,amountForMinimum:payItemAmountForMinimum(result.amount,component.rounding,proration),explanations:result.explanations,reads:result.reads,sources:{providerVersion:PAY_FORMULA_PROVIDER_VERSION,context:{...context,currentCode:component.code,input:(component.currentInput!==undefined?component.currentInput:component.formulaInput)??context.input},catalog:config,sourceEvidence:sources.map(source=>Object.fromEntries(Object.entries(source as Record<string,unknown>).filter(([key])=>!['value','values'].includes(key)))),factor:rowFactor,...(component.prorationRatio&&rowFactor!==undefined?{rowProration:component.prorationRatio}:{}),...(Object.keys(readHere).length?{orpTotals:readHere}:{}),sourceFingerprint:fingerprint({providerVersion:PAY_FORMULA_PROVIDER_VERSION,sources,fields:[...values].sort(([a],[b])=>a.localeCompare(b)),raw:[...raw],basic:snapshot.basic,proratedBasic:snapshot.proratedBasic,...(component.prorationRatio&&rowFactor!==undefined?{rowProration:component.prorationRatio}:{}),...(Object.keys(readHere).length?{orpTotals:readHere}:{})})},readRequirements:requirements([...usedFields],usedWorkforce),...(missing.length?{missingItems:missing}:{})});return amount;
 },
 publish(code,components){if(code==='BASIC')return;let before='0',after='0';for(const row of components){const value=applied.get(row.component);before=addFormulaDecimal(before,exact.get(row.component)??((!row.component.rule||row.component.rule.kind==='fixed')&&row.component.formulaInput!==undefined?normalizeFormulaDecimal(row.component.formulaInput):legacyDecimal(row.amount)));after=addFormulaDecimal(after,value??payablePayItemAmount({amount:row.amount,rounding:row.component.rounding,settled:row.component.settled},prorationOf(row.component)));}unprorated.set(code,before);prorated.set(code,after);}
 };
 return {runtime,applied,nearestCent,evaluations,orpTotalsRead,// A run with no zero-counted Pay Item keeps exactly its previous fingerprint, so existing receipts stay valid.
 sourceFingerprint:()=>fingerprint({providerVersion:PAY_FORMULA_PROVIDER_VERSION,context,catalog,groups,sources,raw:[...raw],basic:snapshot.basic,proratedBasic:snapshot.proratedBasic,factor:snapshot.factor,fields:[...values].sort(([a],[b])=>a.localeCompare(b)),sourceEvidence:snapshot.sourceEvidence,...(missingItems.length?{missingItems}:{}),...(Object.keys(orpTotalsRead).length?{orpTotals:orpTotalsRead}:{})}),readRequirements:()=>requirements([...usedFields],usedWorkforce),async record(){const refs=[];for(const e of evaluations){if(!snapshot.batchId)throw unavailable('payroll batch');const evaluationId=await recordFormulaEvaluationTx(tx,ctx,{...e,companyId:context.companyId,employmentId:context.employmentId,batchId:snapshot.batchId,period:context.period});refs.push({formulaId:e.formula.formulaId,revisionId:e.formula.revisionId,contentHash:e.formula.contentHash,evaluationId,componentCode:e.componentCode,amount:e.amount});}return refs;}};
 };
 return {...calculation(snapshot),atBasic:(at:{basic:number;proratedBasic:number;scope:PayRuleScope})=>calculation({...snapshot,basic:legacyDecimal(at.basic),proratedBasic:legacyDecimal(at.proratedBasic),scope:at.scope})};
}

/** The rows of one employee as a payroll run holds them: recurring lines, lines entered on the run, and one-off
 * transactions, each with the inputs and the rounding payroll uses. One mapping for the formula test, entry pricing and
 * the ORP totals. A one-off row pays its stored amount (`settled`: it was rounded when it was priced, or a person typed
 * it), except a Formula Builder row that has no input method yet. */
export function payrollComponentRows(p:{recurring:PayrollComponentInputRows['recurring'];batch:Omit<PayrollComponentInputRows['batch'][number],'catalogRule'>[];ledger:Omit<PayrollIndividualLedgerRows[number],'compOrpOvertime'|'compOrpUnpaidLeave'>[];withoutAttendanceLines?:boolean;
 rowRatio?:(row:PayrollComponentInputRows['recurring'][number])=>{numerator:number;denominator:number}|null}):ResolvablePayComponent[]{
 const components:ResolvablePayComponent[]=[...p.recurring.map(r=>{const prorationRatio=p.rowRatio?.(r);return {...r,...payFormulaRowInputs({amount:r.amount}),amount:Number(r.amount),...(prorationRatio?{prorationRatio}:{})};}),...p.batch.map(r=>({...r,...payFormulaRowInputs({amount:r.amount}),amount:Number(r.amount)}))];
 for(const row of p.ledger)if(['earning','deduction'].includes(row.kind)&&row.compCode&&!(p.withoutAttendanceLines&&attendanceLineKind(row)!==null)){const builder=row.compRule?.kind==='formula_builder'&&(row.calculationMethod==null);components.push({code:row.compCode,kind:row.compKind,amount:Number(row.amount),...payFormulaRowInputs(row),rule:builder?row.compRule:null,settled:!builder,prorates:row.calculationMethod!=null?false:row.compProrates??false,prorateOverride:null,rounding:row.calculationMethod!=null?'none':row.compRounding,oneOff:true,orpOvertime:false,orpUnpaidLeave:false,nonPayable:row.compNonPayable??false,resolutionOrder:builder?row.compResolutionOrder:0});}
 return components;
}
/** The payroll run whose rows count: the run itself, or the run a period-keyed row would join. */
export type PayrollRowsRun={batchId?:string;payrollCycleId:string|null;runType:string};
const monthOf=(period:string)=>{const dim=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5)),0)).getUTCDate();return {start:period+'-01',end:period+'-'+String(dim).padStart(2,'0'),dim};};
/**
 * db45b286 — everything payroll reads about ONE employee for a month outside a run: pay record, employer segment, policy,
 * proration, attendance hours, rows and Basic Salary. Moved here unchanged from simulatePayFormulaTx so that the ORP totals
 * read the same figures the formula test does. `payPeriod` is the run's month; `pricingPeriod` differs from it only for a
 * former employee's late claim. The caller has checked the payroll subject.
 */
async function employeePayrollSourcesTx(tx:Tx,ctx:SessionContext,p:{companyId:string;employmentId:string;payPeriod:string;pricingPeriod:string;asOf:string;salaryDate:string;run:PayrollRowsRun;attachedOnly?:boolean;withoutAttendanceLines?:boolean;exceptTxnIds?:readonly string[]}){
 const {companyId,employmentId,pricingPeriod,asOf,salaryDate,run}=p,{start,end,dim}=monthOf(pricingPeriod);
 const salaryRows=await tx.execute<{id:string;basic:string;payMode:string;rateAmount:string|null;validFrom:string;validTo:string|null}>(sql`select id,basic_salary as basic,pay_mode as "payMode",rate_amount as "rateAmount",valid_from::text as "validFrom",valid_to::text as "validTo" from compensation where employment_id=${employmentId}::uuid and valid_from<=${salaryDate}::date and (valid_to is null or valid_to>${salaryDate}::date) and superseded_at is null`);if(salaryRows.length!==1)throw unavailable('effective compensation');const salary=salaryRows[0];
 const [dates]=await tx.execute<{companyId:string;hiredOn:string;terminatedOn:string|null}>(sql`select company_id as "companyId",${employmentInformationAt('hiredOn',sql`${asOf}::date`,sql`${employment.hiredOn}`)}::text as "hiredOn",${payrollEmploymentEnd}::text as "terminatedOn" from employment where id=${employmentId}::uuid`);if(!dates)throw unavailable('employment dates');
 const segments=await companySegmentsForPeriodBulk(tx,[employmentId],start,end,new Map([[employmentId,dates.companyId]])),mine=segmentForCompany(segments.get(employmentId)??[],companyId);if(!mine||mine.split||asOf<mine.from||asOf>mine.to)throw unavailable('employer segment for the selected payroll month');
 const hired=mine&&mine.from>dates.hiredOn?mine.from:dates.hiredOn,terminated=mine&&mine.to<end?dates.terminatedOn&&dates.terminatedOn<mine.to?dates.terminatedOn:mine.to:dates.terminatedOn;
 const policy=await resolveAssignedPolicy(tx,employmentId),cfg=policy?.config??null,[companyCfg]=await tx.select().from(companyPayrollConfig).where(eq(companyPayrollConfig.companyId,companyId));
 const settings=resolveProrationSettings(cfg,{isHire:dates.hiredOn>start,isResign:!!dates.terminatedOn&&dates.terminatedOn<end}),divisorDays=prorationDivisorDays(settings,dim),window=cutOffWindowFor('salary',cfg,companyCfg??null,pricingPeriod),workingDayBasis=usesWorkingDayProration(settings)?{roster:workingDayRoster(settings),holidays:settings?.includeHoliday?new Set<string>():await holidayDatesFor(tx,{employmentId:employmentId,startDate:start,endDate:end})}:undefined;
 const ratio=payrollProrationRatio(pricingPeriod,hired,terminated,{divisorDays:divisorDays===dim?undefined:divisorDays,workingDayBasis,window}),factor=divideFormulaDecimal(String(ratio.numerator),String(ratio.denominator)),legacyFactor=ratio.numerator/ratio.denominator;
 const hours=(await readPayrollAttendanceHoursTx(tx,{employmentIds:[employmentId],periodStart:start,periodEnd:end})).get(employmentId)??0;
 const {recurring,batch:batchRead}=await readPayrollComponentInputsTx(tx,{employmentIds:[employmentId],periodStart:start,periodEnd:end,batchId:run.batchId});
 // db45b286 — what a run reads for the ORP totals is not part of the test's source evidence, so its shape and fingerprint stay.
 const batchRows=batchRead.map(({catalogRule:_rule,...r})=>r);
 // 5bca6164 — the payroll run's own per-row ratio: a prorating row whose Start Date or End Date cuts into the paid days.
 const rowRatio=(r:(typeof recurring)[number])=>(r.prorateOverride??r.prorates)?payrollRowProrationRatio(pricingPeriod,hired,terminated,{validFrom:r.validFrom,validTo:r.validTo},{divisorDays:divisorDays===dim?undefined:divisorDays,workingDayBasis,window}):null;
 const except=new Set(p.exceptTxnIds??[]),ledger=(settingEnabled(ctx,'payroll.individual_txn_pay_enabled')?await readPayrollIndividualLedgerTx(tx,{employmentIds:[employmentId],batchId:run.batchId,...(p.attachedOnly?{}:{unattached:{companyId,payPeriod:p.payPeriod,payrollCycleId:run.payrollCycleId,runType:run.runType}})}):[]).filter(row=>!except.has(row.id)).map(({compOrpOvertime:_overtime,compOrpUnpaidLeave:_unpaid,...row})=>row);
 const components=payrollComponentRows({recurring,batch:batchRows,ledger,rowRatio,withoutAttendanceLines:p.withoutAttendanceLines});
 // The test's source evidence keeps its previous shape (and fingerprint) unless a row's own window prorates it.
 const recurringEvidence=recurring.map(({validFrom:_from,validTo:_to,beforeMonth:_before,...r})=>r),rowProration=components.flatMap(c=>c.prorationRatio&&'sourceId' in c?[{sourceId:(c as {sourceId:string}).sourceId,...c.prorationRatio}]:[]);
 let paidBasic=payrollRateBasic(Number(salary.basic),legacyFactor),basicEvidence:unknown={salary,salaryDate},split:ReturnType<typeof payrollBasicSplit>;
 if(salary.payMode==='daily'){if(salary.rateAmount===null)throw unavailable('daily rate');const holidays=await holidayDatesFor(tx,{employmentId:employmentId,startDate:start,endDate:end}),days=eligibleWorkingDays(pricingPeriod,hired,terminated,holidays);paidBasic=payrollRateBasic(Number(salary.rateAmount),days);basicEvidence={salary,salaryDate,days,holidays:[...holidays].sort()};}
 else if(salary.payMode==='hourly'){if(salary.rateAmount===null)throw unavailable('hourly rate');paidBasic=payrollRateBasic(Number(salary.rateAmount),hours);basicEvidence={salary,salaryDate,hours};}
 else if(salary.payMode!=='custom_period'){const rows=await tx.execute<{id:string;basic:string;payMode:string;validFrom:string;validTo:string|null}>(sql`select id,basic_salary as basic,pay_mode as "payMode",valid_from::text as "validFrom",valid_to::text as "validTo" from compensation where employment_id=${employmentId}::uuid and valid_from<=${window.end}::date and (valid_to is null or valid_to>${window.start}::date) and superseded_at is null order by valid_from,id`);
  // d8da094f — the payroll run's own split for a month with more than one Basic Salary rate.
  split=rows.length>1&&rows.every(r=>r.payMode==='monthly')?payrollBasicSplit(rows.map(r=>({basic:Number(r.basic),validFrom:r.validFrom,validTo:r.validTo})),pricingPeriod,hired,terminated,{divisorDays:divisorDays===dim?undefined:divisorDays,workingDayBasis,window}):undefined;if(split){paidBasic=split.amount;basicEvidence={rows,salaryDate,segments:split.segments};}}
 // db45b286 — the Basic Salary the unpaid leave rate is struck from (core/payroll.ts basicRaw): the amount paid for the
 // days or hours of a daily- or hourly-paid employee, the weighted rate of a month with two rates, else the full monthly
 // Basic Salary, never shortened for a joiner or leaver.
 const rateBasic=salary.payMode==='daily'||salary.payMode==='hourly'?paidBasic:split?split.rate:Number(salary.basic);
 return {dim,salary,window,ratio,factor,legacyFactor,hours,cfg,companyCfg,recurringEvidence,rowProration,batchRows,ledger,components,paidBasic,basicEvidence,split,rateBasic};
}

/**
 * ad6ed930 — `options.workDate` is a one-off transaction's own Effective Date, when the caller prices one.
 *
 * THE LAST DAY BOUNDS EVERY PRICE. The employee's last day is payrollEmploymentEnd (the earlier of terminated_on
 * and resignation_date, else last_working_date — 7da649d3). A work date — or, without one, the evaluation date — after it is refused
 * with the named PayFormulaAfterLeavingDateError, never priced and never reported as a Pay Item set-up fault.
 *
 * A FORMER EMPLOYEE'S LATE CLAIM. When the employment ended before the selected payroll month starts and the work date
 * is on or before the last day, outstandingPaymentPredicate already admits the row into that later regular run. It is
 * priced against the month the work was done in (employer segment, proration, attendance and recurring inputs of that
 * month, evaluated on the work date) and against the compensation at departure, the same record
 * payrollCompensationEffectiveOn gives the run. The run, cycle and ledger are still the selected month's. An active
 * employee (no last day, or a last day on or after the evaluation date) takes none of these branches.
 *
 * 9f9e4adb — `options.withoutAttendanceLines`: payroll prices a line it writes from attendance. The ledger may hold such lines
 * from an earlier processing and none the first time, so the formula reads none: the same price however often it is asked.
 */
export async function simulatePayFormulaTx(tx:Tx,ctx:SessionContext,formula:ActiveFormula,context:PayFormulaContext,options?:{workDate?:string|null;withoutAttendanceLines?:boolean;
 /** db45b286 — rows the same entry, import or submission has just written, or the row being edited: not counted when the
  * formula reads an ORP total, so its rows are all priced at one moment. Any other formula reads what it read before. */
 exceptTxnIds?:readonly string[]}){
 await financialSubjectTx(tx,ctx,context.companyId,context.employmentId);
 if(!isCalendarDate(context.asOf)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(context.period)||!uuid.test(context.cycleId))throw unavailable('test context');
 if(!isModuleEnabled(ctx,'typed_pay_components'))throw unavailable('Typed Pay Items module');
 const workDate=options?.workDate&&isCalendarDate(options.workDate)?options.workDate:null;
 const [left]=await tx.execute<{leftOn:string|null}>(sql`select ${payrollEmploymentEnd}::text as "leftOn" from employment where id=${context.employmentId}::uuid`);
 const leftOn=left?.leftOn??null;
 const departed=!!leftOn&&!!workDate&&leftOn<context.period+'-01'&&workDate<=leftOn;
 // A work date on or before the last day, in an earlier month of a run that covers the last day, is evaluated on the
 // last day rather than on a month end the employee never reached.
 const asOf=departed?workDate!:leftOn&&workDate&&workDate<=leftOn&&context.asOf>leftOn?leftOn:context.asOf;
 if(leftOn&&((workDate!==null&&workDate>leftOn)||asOf>leftOn))throw new PayFormulaAfterLeavingDateError(leftOn);
 const pricingPeriod=departed?workDate!.slice(0,7):context.period;
 const {start,end}=monthOf(pricingPeriod);
 if(asOf<start||asOf>end)throw new PayFormulaError('Choose an effective date within the selected payroll month.');
 const [cycle]=await tx.execute<{id:string;runType:string}>(sql`select id,run_type as "runType" from payroll_cycle where id=${context.cycleId}::uuid and company_id=${context.companyId}::uuid`);if(!cycle)throw unavailable('payroll cycle');
 const requestedBatchId=(context as PayFormulaContext&{batchId?:string}).batchId;if(requestedBatchId&&!uuid.test(requestedBatchId))throw unavailable('payroll run');
 const batches=await tx.execute<{id:string;runType:string;payrollCycleId:string|null;runSeq:number}>(sql`select id,run_type as "runType",payroll_cycle_id as "payrollCycleId",run_seq as "runSeq" from payroll_batch where company_id=${context.companyId}::uuid and pay_period=${context.period} and ${requestedBatchId?sql`id=${requestedBatchId}::uuid and (payroll_cycle_id=${context.cycleId}::uuid or (payroll_cycle_id is null and run_type=${cycle.runType}))`:sql`payroll_cycle_id=${context.cycleId}::uuid`} order by id`);
 if(batches.length>1)throw new PayFormulaError('Choose the exact payroll run before testing this formula.');if(requestedBatchId&&batches.length!==1)throw unavailable('selected payroll run');const batch=batches[0];
 // A selected Native run owns its compensation at period end; standalone previews use the chosen record date.
 const salaryDate=departed?leftOn!:batch?end:asOf;
 const {dim,salary,window,ratio,factor,legacyFactor,hours,cfg,companyCfg,recurringEvidence,rowProration,batchRows,ledger,components,paidBasic,basicEvidence,split,rateBasic}=await employeePayrollSourcesTx(tx,ctx,{companyId:context.companyId,employmentId:context.employmentId,payPeriod:context.period,pricingPeriod,asOf,salaryDate,
  run:{batchId:batch?.id,payrollCycleId:batch?batch.payrollCycleId:context.cycleId,runType:batch?.runType??cycle.runType},withoutAttendanceLines:options?.withoutAttendanceLines,
  exceptTxnIds:payRuleOrpTotals({kind:'formula_builder',formulaId:formula.formulaId,dependencies:formula.dependencies}).length?options?.exceptTxnIds:undefined});
 if(salary.payMode==='custom_period')throw unavailable('custom period pay');const splitBasic=split?.amount;
 const selectedCatalog=await tx.execute<ResolvablePayComponent>(sql`select code,kind,rule,prorates,rounding_method as rounding,resolution_order as "resolutionOrder" from pay_component where upper(trim(code))=${itemKey(context.currentCode)} and tenant_id=${ctx.tenantId}::uuid and archived_at is null`);if(selectedCatalog.length!==1||itemKey(selectedCatalog[0].code)==='BASIC')throw unavailable('selected Pay Item');const catalog=selectedCatalog[0];
 if(Number(context.input)<0||Number(context.input)>1e8)throw unavailable('current input amount');
 const selected={...catalog,amount:Number(context.input),formulaInput:normalizeFormulaDecimal(context.input),currentInput:normalizeFormulaDecimal(context.input),rule:{kind:'formula_builder' as const,formulaId:formula.formulaId,dependencies:formula.dependencies},resolutionOrder:100000};
 // Resolve only the selected output closure; unrelated inactive formulas cannot poison a test.
 const candidates=[...components.filter(c=>itemKey(c.code)!==itemKey(context.currentCode)),selected],needed=new Set(formula.dependencies),queue=[...needed];
 // db45b286 — a formula that reads an ORP total also needs every row in it. The ticks are read only for such a formula.
 const readsOrpTotal=candidates.some(c=>payRuleOrpTotals(c.rule).length>0),orpMembers=readsOrpTotal?planOrpTotals(await payCatalogNodesTx(tx,ctx.tenantId)).members:undefined;
 if(orpMembers)for(const ref of payRuleOrpTotals(selected.rule))for(const code of orpMembers[ref])if(!needed.has(code)){needed.add(code);queue.push(code);}
 for(let i=0;i<queue.length;i++){if(i>1000)throw unavailable('dependency size');for(const component of candidates.filter(c=>itemKey(c.code)===itemKey(queue[i]))){const dependencies=payRuleDependencies(component.rule);if(payRuleReadsFixedAllowanceTotal(component.rule))for(const c of candidates)if(itemKey(c.code)!==itemKey(component.code)&&payItemFeedsOvertimeOrp(c.code,c.kind,c.rule,c.orpOvertime)&&!c.nonPayable&&!c.oneOff)dependencies.push(c.code);if(orpMembers)for(const ref of payRuleOrpTotals(component.rule))dependencies.push(...orpMembers[ref]);for(const code of dependencies)if(!needed.has(code)){needed.add(code);queue.push(code);}}}
 // {#FixedAllowances} reads every member row, so the test snapshot must contain them (rule-free, so no further closure).
 if(analyzePayFormula(formula.program).functions.includes('FixedAllowances')){const pinned=new Set(['BASIC']);for(const c of candidates)if(c!==selected&&countsTowardFixedAllowances(c,pinned))needed.add(itemKey(c.code));}
 const all=candidates.filter(c=>c===selected||needed.has(itemKey(c.code))),scope:PayRuleScope={basic:Number(salary.basic),proratedBasic:splitBasic??payrollRateBasic(Number(salary.basic),legacyFactor),calendarDays:dim,daysWorked:legacyFactor*dim,hours,components:{BASIC:Number(salary.basic)},...(orpMembers?{orpTotals:{basic:rateBasic,members:orpMembers}}:{})};
 const prepared=await preparePayFormulaRuntimeTx(tx,ctx,asOf===context.asOf?context:{...context,asOf},{components:all,inputComponents:components,scope,basic:salary.basic,proratedBasic:String(paidBasic),factor,ratio,batchId:batch?.id,sourceEvidence:{basic:basicEvidence,policy:cfg,companyCfg,window,ratio,hours,recurring:recurringEvidence,...(rowProration.length?{rowProration}:{}),batch:batchRows,ledger,run:batch??{payrollCycleId:context.cycleId,runType:cycle.runType}}},formula);scope.formulaBuilder=prepared.runtime;
 try{resolvePayComponentSet(all,scope);const result=prepared.evaluations.find(e=>itemKey(e.componentCode)===itemKey(context.currentCode));if(!result)throw unavailable('result');return {passed:true,amount:result.amount,amountForMinimum:result.amountForMinimum,error:null,explanations:result.explanations,missingItems:result.missingItems??[],orpTotals:prepared.orpTotalsRead,sourceFingerprint:prepared.sourceFingerprint(),readRequirements:prepared.readRequirements()};}
 catch(e){if(e instanceof FormulaLanguageError&&e.code==='source_denied')throw new PayFormulaError('Formula source permission is unavailable.','FORMULA_SOURCE_DENIED');if(e instanceof PayFormulaError&&e.code==='FORMULA_SOURCE_DENIED')throw e;return {passed:false,amount:null,amountForMinimum:null,error:e instanceof PayFormulaError||e instanceof FormulaLanguageError||e instanceof UnknownRoundingMethodError?e.message:'The formula could not calculate from the selected inputs.',explanations:[],missingItems:[] as PayFormulaMissingItem[],orpTotals:prepared.orpTotalsRead,sourceFingerprint:prepared.sourceFingerprint(),readRequirements:prepared.readRequirements()};}
}

/**
 * db45b286 — the ORP totals of ONE employee whose rows need more than the pay items themselves: paid by the day or the
 * hour, two Basic Salary rates in the month, an item that reads days or hours or a saved formula, or a former employee's
 * late claim. Everyone else is worked out many at a time (core/payroll-orp-totals.ts, the only caller). A former employee
 * is read in the month the work was done and at the pay record of their last day, as the formula test does.
 */
export async function employeeOrpTotalsTx(tx:Tx,ctx:SessionContext,p:{companyId:string;employmentId:string;payPeriod:string;workDate:string|null;run:PayrollRowsRun;attachedOnly?:boolean;withoutAttendanceLines?:boolean;exceptTxnIds?:readonly string[];refs:readonly OrpTotalRef[];nodes:readonly PayRuleCatalogNode[]}):Promise<Partial<Record<OrpTotalRef,OrpTotal>>>{
 await financialSubjectTx(tx,ctx,p.companyId,p.employmentId);
 const [left]=await tx.execute<{leftOn:string|null}>(sql`select ${payrollEmploymentEnd}::text as "leftOn" from employment where id=${p.employmentId}::uuid`);
 const leftOn=left?.leftOn??null,month=monthOf(p.payPeriod),departed=!!leftOn&&leftOn<month.start;
 const inMonth=p.workDate&&p.workDate>=month.start&&p.workDate<=month.end?p.workDate:month.end,day=departed?p.workDate??leftOn!:inMonth,asOf=leftOn&&day>leftOn?leftOn:day;
 const pricingPeriod=asOf.slice(0,7),sources=await employeePayrollSourcesTx(tx,ctx,{companyId:p.companyId,employmentId:p.employmentId,payPeriod:p.payPeriod,pricingPeriod,asOf,salaryDate:departed?leftOn!:month.end,run:p.run,attachedOnly:p.attachedOnly,withoutAttendanceLines:p.withoutAttendanceLines,exceptTxnIds:p.exceptTxnIds});
 const {members}=planOrpTotals(p.nodes),needed=orpTotalClosure(p.nodes,{totals:p.refs}).codes,rows=sources.components.filter(c=>needed.has(itemKey(c.code)));
 const {salary,dim,ratio,legacyFactor,hours,factor,paidBasic,split,rateBasic}=sources;
 const scope:PayRuleScope={basic:Number(salary.basic),proratedBasic:split?.amount??payrollRateBasic(Number(salary.basic),legacyFactor),calendarDays:dim,daysWorked:legacyFactor*dim,hours,components:{BASIC:Number(salary.basic)},orpTotals:{basic:rateBasic,members}};
 if(rows.some(c=>c.rule?.kind==='formula_builder')){
  let cycleId=p.run.payrollCycleId??'';
  if(!cycleId&&!p.run.batchId){const cycles=await tx.execute<{id:string}>(sql`select id from payroll_cycle where company_id=${p.companyId}::uuid and tenant_id=${ctx.tenantId}::uuid and archived_at is null and run_type=${p.run.runType}`);if(cycles.length!==1)throw new PayFormulaError('Choose the configured payroll cycle before calculating.');cycleId=cycles[0].id;}
  scope.formulaBuilder=(await preparePayFormulaRuntimeTx(tx,ctx,{companyId:p.companyId,employmentId:p.employmentId,period:p.payPeriod,cycleId,asOf,currentCode:'',input:'0'},{components:rows,inputComponents:sources.components,scope,basic:salary.basic,proratedBasic:String(paidBasic),factor,ratio,batchId:p.run.batchId})).runtime;
 }
 const amounts=resolvePayComponentSet(rows,scope);
 return Object.fromEntries(p.refs.map(ref=>[ref,sumOrpTotal(rateBasic,rows.map((c,i)=>({code:c.code,amount:amounts[i],rounding:c.rounding,settled:c.settled})),members[ref])]));
}
