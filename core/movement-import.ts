import {isCalendarDate} from '../lib/calendar-date';
import {companyOnDate} from './employment-company';
import {blockingAssignmentSourceTx} from './assignment-record-source';
import { MOVEMENT_EMPLOYMENT_PERIOD_FIELDS, type MovementEmploymentPeriodField } from '../lib/movement-employment-periods';
import {organisationManagedTx,organisationBusinessUnit} from './organisation-write-policy';
import {deriveCompanyOrganisationTx} from './company-organisation';
import {organisationImportWarningsTx} from './derived-organisation-display';
import {lockAccessConfigurationReadTx,lockAccessConfigurationWriteTx} from './access-configuration-lock';
import {assertWorkforceCompanyTx,workforceEmploymentSetPredicate,WorkforceAccessError} from './workforce-access';
import {isAiPresentationPrincipalCurrentTx} from './ai-principal';
/** Bounded canonical Movement rehearsals and per-employee atomic application.
 * Preview intentionally writes only inside a transaction that ALWAYS rolls back. It never dispatches
 * notifications, opens a detached writer transaction, or holds a lock while the user reviews the result.
 */
import {createHash,randomUUID} from 'node:crypto';
import {appendEvent,actorOf} from '../db/events';
import {EMPLOYMENT_TEST_RECORD_EVENT,lockMovementImportReferenceAdmissionTx} from './movement-import-admission';
import {movementImportRulesTx,recheckMovementManagerEvidenceTx,type MovementManagerEvidence,type MovementRebuild} from './movement-import-rules';
import {and,asc,eq,getTableName,gt,inArray,isNotNull,isNull,lte,ne,or,sql} from 'drizzle-orm';
import {chooseEmployeeCodePeriod,EmployeeCodeIndex,employeeCodePeriodColumns,periodFactsOf} from './employee-code-subject';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {assignment,businessUnit,company,compensation,department,domainEvent,employment,jobGrade,location,person,position,profileOption,reportingLine,terminationReason} from '../db/schema';
import {isAdmin} from '../lib/authz-model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {movementRecordLimits} from '../lib/movement-type-csv';
import type {MovementWorkbookType} from '../lib/movement-workbook-layout';
import {MOVEMENT_FORM_IDS,movementFormFields,type MovementFormField} from '../lib/movement-form-contract';
import {personnelFormField,personnelFormChoices} from '../lib/personnel-form-contract';
import {personnelImportOptionLookup} from '../lib/personnel-import-lookup';
import {MOVEMENT_IMPORT_LIMITS,parseMovementImport,movementImportCellIssues,movementImportDate,type MovementImportAction,type MovementImportRecord,type MovementImportRow,type MovementImportEmployee,type MovementImportPreview,type MovementImportResult} from '../lib/movement-import-contract';
import {payslipPeriodsBetweenTx} from './comp';
import {ProfileChangeRefused} from '../packs/performance/onehr/profile-change-follow-service';
import {beginProfileFollowTx,profileFollowScope} from '../packs/performance/onehr/profile-change-store';
import {createMovementEventTx,movementPayrollEffectTx,MovementBeforeGroupJoinDateError,movementCurrentStateTx,applyDueMovementLegsTx,rehearseMovementSequenceTx,applyMovementSequenceTx,MovementSequenceDeferred,movementLedgerMarkerTx,movementRowsAfterSequenceTx,movementCorrectionBaseTx,editMovementEventTx,reverseMovementForImportTx,MovementClosedPayrollAcknowledgementError,MovementFieldRuleError,MovementNoChangeError,MovementNotCorrectableError,MovementReasonRequiredError,type MovementSequenceCreate,type CreateMovementInput} from './movement';
import {lockLeaveDependencyConfigurationTx} from './leave-dependency-lock';
import {allocationCompanyCode,matchAllocationCompany} from './cost-allocation-import';
import {recordImportItemTx} from './import-history';
import {isMovementHistoryDateField} from '../lib/movement-form-contract';
import {isMovementHistoryPayField, type HistoryPayFacts} from '../lib/movement-history-pay';
import {readMovementHistoryPayTx} from './movement-history-pay';
import type {HistoryDateFacts} from './movement-history';
import {editEntityHistoryMovementTx} from './movement-history-command';
import {isComparisonKind,movementNeedsEntitlementReprojection,recordOnlyMovementKind} from './movement-kinds';
import {resolveMovementEventTypeTx,activeMovementEventTypeChoicesTx,lockMovementTypeCatalogueTx} from './movement-type';
import {HISTORY_FIELDS,classifyHistoryRows,dayBefore,historyVersionsTx,recordHistoryMovementTx,MovementHistoryError,type HistoryField,type HistoryValues} from './movement-history';
import {lockEmploymentStatutoryOwnerTx,AssignmentBeforeCurrentStartError,ReportingLineAfterTerminationError,EmploymentAlreadyInCompanyError,CrossCompanyError,DestinationCompanyNotAdministered} from './org';
import {deriveEmploymentStatus} from './employment-status';
import {visibleLabelIdsCondition} from './system-labels';
import {anyUuid,uuidArrayParam} from '../db/sql-arrays';
import {reprojectEntitlementForEmployment} from '../packs/leave/service';
import {assertHireDetailsUsableTx,correctHireFromImportTx,movementReplaceBaselineTx,movementReplaceHireReason,MovementReplaceBlocked,movementCompanyPeriodsTx,recordMovementHistoryReplacedTx,releaseCostAllocationsTx,removeMovementHistoryTx,setReplacedConfirmationTx,settleReplacedHistoryTx,type MovementEmploymentNow,type MovementHistoryRemoval,type MovementReplaceBaseline} from './movement-import-replace';
import {previousCompanyIds,previousCompanyNamesTx,previousPayTx,previousRecordViews,type MovementPreviousHistory} from './movement-import-previous';
import {isMovementPayField} from '../lib/movement-pending-input';
import {serviceYearsAt} from '../lib/completed-years';
import {MOVEMENT_HIRED_FIELDS} from '../lib/movement-import-rows';
import type {CorrectHireDetailsInput} from './hire-correction';
import type {HireEmploymentInformation} from './hire-employment-information';
import type {MovementEmploymentToday,MovementReplaceDecision,MovementReplaceSummary} from '../lib/movement-import-contract';
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** One active type as the workbook and the import see it. 1d58019a Step 2 — with its controls (the reasons a
 * Termination type offers, a comparison type's Field Controls), which the catalogue fingerprint therefore binds. */
const importType=(type:Awaited<ReturnType<typeof activeMovementEventTypeChoicesTx>>[number])=>({code:type.code,label:type.label,behaviour:type.behaviourKind,...('reasons' in type&&type.reasons?{reasons:type.reasons}:{}),...('rules' in type&&type.rules?{rules:type.rules}:{})});
/**
 * 1d58019a Step 2 — a Field Controls refusal as a finite row code naming the field. The import cannot carry
 * files, so a row that changes a field whose document is Required becomes `movement_document_required` and the
 * message tells HR to record that movement on screen.
 */
function fieldRuleError(error:unknown):never{
 if(error instanceof MovementFieldRuleError)throw new Error('movement_'+error.code+':'+error.field);
 throw error;
}
/** The plain words of a Performance refusal, as the detail of one row code (a row's issues are joined by "; "). */
function profileRefusal(error:unknown):never{
 if(error instanceof ProfileChangeRefused)throw new Error('performance_change_refused:'+error.message.replaceAll('; ',', '));
 throw error;
}
export type MovementImportOption={value:string;label:string;codes?:string[];aliases?:string[];companyId?:string;isTestRecord?:boolean;eligible?:boolean};
export type MovementImportCatalog={types:MovementWorkbookType[];companies:MovementImportOption[];fields:Partial<Record<MovementFormField,MovementImportOption[]>>};
const fieldKinds={orgDivision:true,employmentCategory:true,orgRegion:true,orgBranch:true,orgTeam:true,orgSection:true,orgLine:true,orgBase:true} as const;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function assertAdmin(ctx:SessionContext){if(!isAdmin(ctx))throw new Error('Only an admin can import movements.');}
function budget(deadline:number){if(Date.now()>deadline)throw new Error('movement_import_timeout');}
async function limits(tx:Tx){await tx.execute(sql`select set_config('lock_timeout',${MOVEMENT_IMPORT_LIMITS.lockMs+'ms'},true),set_config('statement_timeout',${MOVEMENT_IMPORT_LIMITS.statementMs+'ms'},true)`);}
async function assertCompany(tx:Tx,ctx:SessionContext,id:string,reads?:MovementChunkReads){
 if(reads?.companies.has(id))return;
 if(!UUID.test(id))throw new Error('company_not_available');
 await assertWorkforceCompanyTx(tx,ctx,id,'view');
 await assertWorkforceCompanyTx(tx,ctx,id,'maintain');
 const [row]=await tx.select({id:company.id}).from(company).where(and(eq(company.tenantId,ctx.tenantId),eq(company.id,id),sql`app.is_admin_for(${company.id})`)).limit(1);
 if(!row)throw new Error('company_not_available');
 reads?.companies.add(id);
}
async function catalogTx(tx:Tx,ctx:SessionContext,companyId:string,reads?:MovementChunkReads):Promise<MovementImportCatalog>{
 await assertCompany(tx,ctx,companyId,reads);
 return catalogRowsTx(tx,ctx,companyId,reads);
}
/** The live employments of the manager list: every one the actor may view, authorized set-wise (5076, the same rows
 * as the per-row predicate). `only` narrows it to one employment with the very same columns and conditions.
 *
 * Board 0bf0b3f9 (batch26 gate): the names are read in ONE set-wise person read, never by a join the planner may turn
 * into a person scan repeated per employment. Since 10360 a company-scoped HR administrator's person_rls no longer
 * stops at its first arm, so each person row it filters costs the remaining arms; with stale statistics the former
 * employment/person join rescanned every person of the tenant once per employment (3,100 employments: 1,946 rescans,
 * 2.0 M filtered rows, 16 s against 0.65 s under the old rule text, EXPLAIN ANALYZE in CI). Here the employments are
 * materialized once, their persons are read once by primary key (person_rls applies to each exactly once), and the
 * names are looked up from that one row. Rows and order are unchanged: an employment whose person the reader cannot
 * read is still left out, as the inner join did. */
type ManagerRow={value:string;label:string|null;name:string;companyId:string;isTestRecord:boolean;hiredOn:string;terminatedOn:string|null;lastWorkingDate:string|null;resignationDate:string|null;blacklistedAt:string|null};
async function managerRowsTx(tx:Tx,ctx:SessionContext,only?:string):Promise<ManagerRow[]>{
 const where=and(eq(employment.tenantId,ctx.tenantId),only?eq(employment.id,only):undefined,isNull(employment.terminatedOn),workforceEmploymentSetPredicate({tenantId:sql`${employment.tenantId}`,companyId:sql`${employment.companyId}`,voidedAt:sql`${employment.voidedAt}`,importPendingAttemptId:sql`${employment.importPendingAttemptId}`},'view'))!;
 return [...await tx.execute<ManagerRow>(sql`with managers as materialized (
   select ${employment.id} as id,${employment.personId} as person_id,${employment.employeeCode} as employee_code,${employment.companyId} as company_id,${employment.isTestRecord} as is_test_record,
    ${employment.hiredOn}::text as hired_on,${employment.terminatedOn}::text as terminated_on,${employment.lastWorkingDate}::text as last_working_date,${employment.resignationDate}::text as resignation_date,${employment.blacklistedAt}::text as blacklisted_at
   from ${employment} where ${where}),
  names as materialized (
   select coalesce(jsonb_object_agg(p.id::text,p.full_name),'{}'::jsonb) as by_id from ${person} p
   where p.tenant_id=${ctx.tenantId}::uuid and p.id=any(array(select m.person_id from managers m)))
  select m.id as value,m.employee_code as label,n.by_id->>(m.person_id::text) as name,m.company_id as "companyId",m.is_test_record as "isTestRecord",
   m.hired_on as "hiredOn",m.terminated_on as "terminatedOn",m.last_working_date as "lastWorkingDate",m.resignation_date as "resignationDate",m.blacklisted_at as "blacklistedAt"
  from managers m cross join names n where n.by_id ? (m.person_id::text)
  order by m.employee_code asc,m.id asc limit ${MOVEMENT_IMPORT_LIMITS.referenceRows+1}`)];
}
/** Board 0eb763ed — the former employees (employment ended) a Direct Superior cell may name by Employee ID, with the
 * manager list's own option shape and access rule. Read only when the live list has no match; bounded. */
async function formerSuperiorOptionsTx(tx:Tx,ctx:SessionContext,raw:string,companies:readonly MovementImportOption[]):Promise<MovementImportOption[]>{
 const codes=[...new Set(raw.split('·').map(part=>part.trim().toLowerCase()).filter(Boolean))].slice(0,4);
 if(!codes.length)return [];
 const rows=await tx.select({value:employment.id,label:employment.employeeCode,name:person.fullName,companyId:employment.companyId,isTestRecord:employment.isTestRecord}).from(employment).innerJoin(person,and(eq(person.id,employment.personId),eq(person.tenantId,employment.tenantId)))
  .where(and(eq(employment.tenantId,ctx.tenantId),isNotNull(employment.terminatedOn),inArray(sql`lower(${employment.employeeCode})`,codes),workforceEmploymentSetPredicate({tenantId:sql`${employment.tenantId}`,companyId:sql`${employment.companyId}`,voidedAt:sql`${employment.voidedAt}`,importPendingAttemptId:sql`${employment.importPendingAttemptId}`},'view')))
  .orderBy(asc(employment.employeeCode),asc(employment.id)).limit(21);
 const companyLabel=new Map(companies.map(c=>[c.value,c.label]));
 return rows.map(row=>({value:row.value,label:(row.label??'')+' · '+row.name,codes:row.label?[row.label]:[],aliases:[row.name,...(companyLabel.has(row.companyId)?[companyLabel.get(row.companyId)+' · '+(row.label??'')+' · '+row.name]:[])].filter(Boolean),companyId:row.companyId,isTestRecord:row.isTestRecord,eligible:false}));
}
/** The company-independent part of a catalogue: types, companies, grades, the manager list and profile options.
 * Board 0fa3eb53 — the template passes `managers:false`: its Reference no longer lists superiors person by person,
 * so it does not read them (the check still reads and validates them exactly as before). */
async function sharedCatalogRowsTx(tx:Tx,ctx:SessionContext,p:{managers?:boolean}={}){
 const types=(await activeMovementEventTypeChoicesTx(tx,ctx.tenantId)).map(importType);
 // ac6645ec — the destination of an Entity Transfer may be named by the same Company ID as the row's company.
 const companies=(await tx.select({value:company.id,label:company.legalName,code:company.companyLabel,registration:company.registrationNo}).from(company).where(and(eq(company.tenantId,ctx.tenantId),isNull(company.archivedAt),sql`app.is_admin_for(${company.id}) and app.access_workforce_company(${company.id},'workforce.view') and app.access_workforce_company(${company.id},'workforce.maintain')`)).orderBy(asc(company.legalName),asc(company.id)).limit(MOVEMENT_IMPORT_LIMITS.referenceRows+1)).map(({code,registration,...row})=>({...row,codes:[code,registration].filter((v):v is string=>!!v?.trim())}));
 const grades=await tx.select({value:jobGrade.id,label:jobGrade.name,code:jobGrade.code}).from(jobGrade).where(and(eq(jobGrade.tenantId,ctx.tenantId),isNull(jobGrade.archivedAt))).orderBy(asc(jobGrade.code),asc(jobGrade.id)).limit(MOVEMENT_IMPORT_LIMITS.referenceRows+1);
 const managers:ManagerRow[]=p.managers===false?[]:await managerRowsTx(tx,ctx);
 const options=await tx.select({category:profileOption.category,value:profileOption.value,label:profileOption.label}).from(profileOption).where(and(eq(profileOption.tenantId,ctx.tenantId),eq(profileOption.isActive,true))).orderBy(asc(profileOption.category),asc(profileOption.sortOrder),asc(profileOption.id)).limit(MOVEMENT_IMPORT_LIMITS.referenceRows+1);
 return{types,companies,grades,managers,options};
}
type SharedCatalogRows=Awaited<ReturnType<typeof sharedCatalogRowsTx>>;
/** The lists a catalogue reads for one company: departments, positions, business units and locations. */
async function companyCatalogRowsTx(tx:Tx,ctx:SessionContext,companyId:string){
 const departments=await tx.select({value:department.id,label:department.label,code:department.name}).from(department).where(and(eq(department.tenantId,ctx.tenantId),isNull(department.archivedAt),visibleLabelIdsCondition(department,'department',[companyId]))).orderBy(asc(department.name),asc(department.id)).limit(MOVEMENT_IMPORT_LIMITS.referenceRows+1);
 const positions=await tx.select({value:position.id,label:position.label,code:position.title}).from(position).where(and(eq(position.tenantId,ctx.tenantId),isNull(position.archivedAt),visibleLabelIdsCondition(position,'position',[companyId]))).orderBy(asc(position.title),asc(position.id)).limit(MOVEMENT_IMPORT_LIMITS.referenceRows+1);
 const units=await tx.select({value:businessUnit.id,label:businessUnit.label,code:businessUnit.code,name:businessUnit.name}).from(businessUnit).where(and(eq(businessUnit.tenantId,ctx.tenantId),isNull(businessUnit.archivedAt),visibleLabelIdsCondition(businessUnit,'business_unit',[companyId]))).orderBy(asc(businessUnit.name),asc(businessUnit.id)).limit(MOVEMENT_IMPORT_LIMITS.referenceRows+1);
 const locations=await tx.select({value:location.id,label:location.name,code:location.code}).from(location).where(and(eq(location.tenantId,ctx.tenantId),eq(location.companyId,companyId),isNull(location.archivedAt))).orderBy(asc(location.name),asc(location.id)).limit(MOVEMENT_IMPORT_LIMITS.referenceRows+1);
 return{departments,positions,units,locations};
}
type CompanyCatalogRows=Awaited<ReturnType<typeof companyCatalogRowsTx>>;
/**
 * Board 0fa3eb53 — the template's lists for the companies HR picked, in four reads whatever the number of companies
 * (no per-company loop: SCALE rule 3). Each label row carries the picked companies it is assigned to, so every
 * company receives exactly the rows companyCatalogRowsTx reads for it alone (global, or assigned to it; locations of
 * that company), in the same order. A list longer than the bounded read is named in `tooMany` and left empty: the
 * Reference shows a note for it instead of refusing the download.
 */
async function templateCompanyRowsTx(tx:Tx,ctx:SessionContext,companyIds:string[]){
 const ids=uuidArrayParam(companyIds),limit=MOVEMENT_IMPORT_LIMITS.referenceRows;
 // Qualified by the table's own name: a single-table selection renders its columns unqualified, which inside this
 // sub-select would bind to label_company_assignment's own columns instead of the outer label row.
 const assigned=(table:typeof department|typeof position|typeof businessUnit,kind:'department'|'position'|'business_unit')=>{const outer=sql.identifier(getTableName(table));return sql<string[]>`array(select lca.company_id::text from label_company_assignment lca where lca.tenant_id=${outer}.tenant_id and lca.label_kind=${kind} and lca.label_id=${outer}.id and lca.company_id = any(${ids}) order by lca.company_id)`;};
 const departments=await tx.select({value:department.id,label:department.label,code:department.name,isGlobal:department.isGlobal,assigned:assigned(department,'department')}).from(department).where(and(eq(department.tenantId,ctx.tenantId),isNull(department.archivedAt),visibleLabelIdsCondition(department,'department',companyIds))).orderBy(asc(department.name),asc(department.id)).limit(limit+1);
 const positions=await tx.select({value:position.id,label:position.label,code:position.title,isGlobal:position.isGlobal,assigned:assigned(position,'position')}).from(position).where(and(eq(position.tenantId,ctx.tenantId),isNull(position.archivedAt),visibleLabelIdsCondition(position,'position',companyIds))).orderBy(asc(position.title),asc(position.id)).limit(limit+1);
 const units=await tx.select({value:businessUnit.id,label:businessUnit.label,code:businessUnit.code,name:businessUnit.name,isGlobal:businessUnit.isGlobal,assigned:assigned(businessUnit,'business_unit')}).from(businessUnit).where(and(eq(businessUnit.tenantId,ctx.tenantId),isNull(businessUnit.archivedAt),visibleLabelIdsCondition(businessUnit,'business_unit',companyIds))).orderBy(asc(businessUnit.name),asc(businessUnit.id)).limit(limit+1);
 const locations=await tx.select({value:location.id,label:location.name,code:location.code,companyId:location.companyId}).from(location).where(and(eq(location.tenantId,ctx.tenantId),anyUuid(location.companyId,companyIds),isNull(location.archivedAt))).orderBy(asc(location.name),asc(location.id)).limit(limit+1);
 const tooMany:MovementFormField[]=[];
 const bounded=<T,>(rows:T[],field:MovementFormField)=>{if(rows.length<=limit)return rows;tooMany.push(field);return [];};
 const d=bounded(departments,'departmentId'),ps=bounded(positions,'positionId'),u=bounded(units,'businessUnitId'),l=bounded(locations,'locationId');
 const forCompany=<T extends {isGlobal:boolean;assigned:string[]}>(rows:T[],id:string)=>rows.filter(row=>row.isGlobal||row.assigned.includes(id));
 const local=new Map<string,CompanyCatalogRows>(companyIds.map(id=>[id,{
  departments:forCompany(d,id).map(({value,label,code})=>({value,label,code})),
  positions:forCompany(ps,id).map(({value,label,code})=>({value,label,code})),
  units:forCompany(u,id).map(({value,label,code,name})=>({value,label,code,name})),
  locations:l.filter(row=>row.companyId===id).map(({value,label,code})=>({value,label,code})),
 }]));
 return{local,tooMany};
}
/** A catalogue from its rows, with the same limits and the same option shapes. `today` decides which managers are
 * eligible (hired, not resigned or blacklisted). `tooMany` (the template only) lists fields whose rows were too many
 * to read: they are left empty rather than refused. */
function assembleCatalog(shared:SharedCatalogRows,local:CompanyCatalogRows,today=todayInKualaLumpur(),tooMany?:MovementFormField[]):MovementImportCatalog{
 const {types,companies,grades,managers}=shared,{departments,positions,units,locations}=local;
 let {options}=shared;
 if(tooMany){
  // Board 0fa3eb53 — a reference list too long to read is a note on the template, never a refused download.
  const over=(rows:unknown[])=>rows.length>MOVEMENT_IMPORT_LIMITS.referenceRows;
  if(over(grades)&&!tooMany.includes('gradeId'))tooMany.push('gradeId');
  if(over(options)){for(const field of Object.keys(fieldKinds) as MovementFormField[])if(!tooMany.includes(field))tooMany.push(field);options=[];}
  if(over(companies))throw new Error('movement_reference_catalog_too_large');
  return assembleCatalog({...shared,grades:over(grades)?[]:grades,options},local,today);
 }
 if([companies,departments,positions,units,locations,grades,managers].some(rows=>rows.length>MOVEMENT_IMPORT_LIMITS.referenceRows))throw new Error('movement_reference_catalog_too_large');
 const managerLabels=new Map(companies.map(c=>[c.value,c.label]));
 const fields:MovementImportCatalog['fields']={companyId:companies,departmentId:departments.map(row=>({value:row.value,label:row.label?.trim()||row.code,codes:[row.code]})),positionId:positions.map(row=>({value:row.value,label:row.label?.trim()||row.code,codes:[row.code]})),businessUnitId:units.map(row=>({value:row.value,label:row.label?.trim()||row.code,codes:[row.code],aliases:[row.name]})),locationId:locations.map(row=>({value:row.value,label:row.label,codes:[row.code]})),gradeId:grades.map(row=>({value:row.value,label:row.code+' · '+row.label,codes:[row.code],aliases:[row.label]})),managerEmploymentId:managers.map(row=>({value:row.value,label:(row.label??'')+' · '+row.name,codes:row.label?[row.label]:[],aliases:[row.name,...(managerLabels.has(row.companyId)?[managerLabels.get(row.companyId)+' · '+(row.label??'')+' · '+row.name]:[])].filter(Boolean),companyId:row.companyId,isTestRecord:row.isTestRecord,eligible:row.hiredOn<=today&&!['resigned','blacklisted'].includes(deriveEmploymentStatus(row,today))}))};
 if(options.length>MOVEMENT_IMPORT_LIMITS.referenceRows)throw new Error('movement_reference_catalog_too_large');
 for(const field of Object.keys(fieldKinds) as (keyof typeof fieldKinds)[]){
  const category=personnelFormField(MOVEMENT_FORM_IDS[field]).allowedValuesOwner?.replace(/^profile_option:/,'');
  fields[field]=options.filter(row=>row.category===category).map(({value,label})=>({value,label}));
 }
 if(Object.values(fields).some(rows=>rows&&rows.length>MOVEMENT_IMPORT_LIMITS.referenceRows))throw new Error('movement_reference_catalog_too_large');
 return {types,companies,fields};
}
/** Shared facts only: callers first admit either the command barrier or the pure
 * presentation purpose. A template is reference data, never command authority. */
async function catalogRowsTx(tx:Tx,ctx:SessionContext,companyId:string,reads?:MovementChunkReads):Promise<MovementImportCatalog>{
 if(!reads)return assembleCatalog(await sharedCatalogRowsTx(tx,ctx),await companyCatalogRowsTx(tx,ctx,companyId));
 fresh(reads);
 const hit=reads.catalogs.get(companyId);if(hit)return hit;
 reads.shared??=await sharedCatalogRowsTx(tx,ctx);
 let local=reads.local.get(companyId);
 if(!local){local=await companyCatalogRowsTx(tx,ctx,companyId);reads.local.set(companyId,local);}
 const catalog=assembleCatalog(reads.shared,local,reads.today);reads.catalogs.set(companyId,catalog);
 return catalog;
}
/**
 * What the employees of one background chunk share (the lean commit and check, core/movement-import-worker.ts): the
 * company admission, the catalogue rows, organisation tags and type resolutions, read once and reused while nothing
 * can have changed them. Valid only inside the chunk transaction that built it, which holds for its whole length the
 * exclusive Access lock (every authority and login writer), the reference-admission lock (test-record marks) and the
 * shared type-catalogue lock (type settings), and only while it is still the same day. An employee's own writes
 * change only that employee's own employment among the rows read here, so after every write its manager-list entry is
 * read again with the same columns and conditions and patched in place (`refreshManagerEntryTx`); a change of its
 * position in the list falls back to a full read. Employees whose own movements could change the actor's authority
 * (the actor's own employment), and corrections or future-dated movements, run without it, exactly as before.
 */
export type MovementChunkReads={
 today:string;
 companies:Set<string>;
 shared:SharedCatalogRows|null;
 local:Map<string,CompanyCatalogRows>;
 catalogs:Map<string,MovementImportCatalog>;
 digests:Map<string,string>;
 organisation:Map<string,Awaited<ReturnType<typeof deriveCompanyOrganisationTx>>>;
 warnings:Map<string,Awaited<ReturnType<typeof organisationImportWarningsTx>>>;
 types:Map<string,Awaited<ReturnType<typeof resolveMovementEventTypeTx>>>;
 managed:boolean|null;
 actorPersonId:string|null|undefined;
 /** The subject's movement state as the last successful write of this employee left it (null: read it). */
 state:{employmentId:string;value:Record<string,string|null>}|null;
};
export function newMovementChunkReads():MovementChunkReads{
 return{today:todayInKualaLumpur(),companies:new Set(),shared:null,local:new Map(),catalogs:new Map(),digests:new Map(),organisation:new Map(),warnings:new Map(),types:new Map(),managed:null,actorPersonId:undefined,state:null};
}
/** A copy whose later changes stay its own: an employee (or one checked row) works on a fork, which replaces the
 * chunk's reads only when its own savepoint commits. */
function forkReads(r:MovementChunkReads):MovementChunkReads{
 return{...r,companies:new Set(r.companies),local:new Map(r.local),catalogs:new Map(r.catalogs),digests:new Map(r.digests),organisation:new Map(r.organisation),warnings:new Map(r.warnings),types:new Map(r.types)};
}
function adoptReads(target:MovementChunkReads,from:MovementChunkReads){Object.assign(target,from);}
/** A new day changes which managers are eligible and what a blacklist dates to: start again. */
function fresh(r:MovementChunkReads){
 const today=todayInKualaLumpur();
 if(today!==r.today)adoptReads(r,{...newMovementChunkReads(),today,actorPersonId:r.actorPersonId});
}
/** After a write of the employee's own employment: its manager-list entry, read with the list's own columns and
 * conditions. The same entry keeps the catalogues; a changed or vanished entry is patched where it stood (its order
 * key, the Employee ID, is unchanged); an entry that appears or moves drops the list so the next read is a full one. */
async function refreshManagerEntryTx(tx:Tx,ctx:SessionContext,reads:MovementChunkReads,employmentId:string){
 const shared=reads.shared;if(!shared)return;
 const [row]=await managerRowsTx(tx,ctx,employmentId);
 const index=shared.managers.findIndex(m=>m.value===employmentId);
 if(index<0&&!row)return;
 const old=index<0?undefined:shared.managers[index];
 if(old&&row&&digest(old)===digest(row))return;
 reads.catalogs.clear();reads.digests.clear();
 if(!old||(row&&row.label!==old.label)){reads.shared=null;return;}
 const managers:ManagerRow[]=[...shared.managers];
 if(row)managers[index]=row;else managers.splice(index,1);
 reads.shared={...shared,managers};
}
async function organisationTagsTx(tx:Tx,ctx:SessionContext,p:{companyId:string;asOf:string},reads?:MovementChunkReads){
 if(!reads)return deriveCompanyOrganisationTx(tx,ctx,p);
 const key=p.companyId+'|'+p.asOf;let tags=reads.organisation.get(key);
 if(!tags){tags=await deriveCompanyOrganisationTx(tx,ctx,p);reads.organisation.set(key,tags);}
 return tags;
}
async function organisationWarningsTx(tx:Tx,ctx:SessionContext,p:{companyId:string;asOf:string;businessUnit?:string;parentCompany?:string},reads?:MovementChunkReads){
 if(!reads)return organisationImportWarningsTx(tx,ctx,p);
 const key=JSON.stringify([p.companyId,p.asOf,p.businessUnit??null,p.parentCompany??null]);let found=reads.warnings.get(key);
 if(!found){found=await organisationImportWarningsTx(tx,ctx,p);reads.warnings.set(key,found);}
 return{...found,warnings:[...found.warnings]};
}
async function managedTx(tx:Tx,reads?:MovementChunkReads){
 if(!reads)return organisationManagedTx(tx);
 reads.managed??=await organisationManagedTx(tx);return reads.managed;
}
async function eventTypeTx(tx:Tx,ctx:SessionContext,code:string,reads?:MovementChunkReads){
 if(!reads)return resolveMovementEventTypeTx(tx,ctx.tenantId,code);
 if(!reads.types.has(code))reads.types.set(code,await resolveMovementEventTypeTx(tx,ctx.tenantId,code));
 return reads.types.get(code)!;
}
/** Whether the subject is the actor's own person: then its movements can change the actor's own authority. */
async function actorsOwnEmploymentTx(tx:Tx,ctx:SessionContext,reads:MovementChunkReads,personId:string){
 if(reads.actorPersonId===undefined){
  const [row]=ctx.userId?await tx.execute<{person_id:string|null}>(sql`select person_id from app_user where id=${ctx.userId}::uuid`):[];
  reads.actorPersonId=row?.person_id??null;
 }
 return personId===reads.actorPersonId||personId===ctx.personId;
}
/** The stable digest the fingerprint binds for a destination catalogue (no test-record classification). */
function catalogueDigest(catalogue:MovementImportCatalog){
 const stable={...catalogue,fields:{...catalogue.fields,managerEmploymentId:catalogue.fields.managerEmploymentId?.map(({isTestRecord:_classification,...facts})=>facts)}};
 return digest(stable);
}
/** Snapshot admission preserves both existing Workforce capabilities and the
 * native administrative company fence, without taking a command/write lock. */
async function assertPresentationCompany(tx:Tx,ctx:SessionContext,id:string){
 if(!UUID.test(id))throw new Error('company_not_available');
 const [permission]=await tx.execute<{allowed:boolean}>(sql`select app.access_workforce_company(${id}::uuid,'workforce.view')
  and app.access_workforce_company(${id}::uuid,'workforce.maintain') as allowed`);
 if(permission?.allowed!==true)throw new WorkforceAccessError();
 const [row]=await tx.select({id:company.id}).from(company).where(and(eq(company.tenantId,ctx.tenantId),eq(company.id,id),sql`app.is_admin_for(${company.id})`)).limit(1);
 if(!row)throw new Error('company_not_available');
}
function withMovementImportPresentation<T>(supplied:SessionContext,read:(tx:Tx,ctx:SessionContext)=>Promise<T>){
 const ctx={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
 assertAdmin(ctx);
 return withTenant(ctx,async tx=>{
  await limits(tx);
  if(!await isAiPresentationPrincipalCurrentTx(tx,ctx))throw new WorkforceAccessError();
  return read(tx,ctx);
 },{readOnlySnapshot:true});
}
export function movementImportCatalog(ctx:SessionContext,companyId:string){
 return withMovementImportPresentation(ctx,async(tx,captured)=>{
  await assertPresentationCompany(tx,captured,companyId);return catalogRowsTx(tx,captured,companyId);
 });
}
function lookup(raw:string,options:MovementImportOption[],field:string):string{
 const choices=personnelImportOptionLookup(options);
 if(choices.isAmbiguous(raw))throw new Error('ambiguous_reference:'+field);
 const value=choices.get(raw);
 if(value===undefined)throw new Error('unknown_reference:'+field);
 return value;
}
/** `known` is the subject's current movement state when the caller has just read it (lean path only). */
async function inputTx(tx:Tx,ctx:SessionContext,record:MovementImportRecord,employmentId:string,currentCompanyId:string,correctingExit=false,reads?:MovementChunkReads,known?:Record<string,string|null>,historyPlacement=false){
 const source=await catalogTx(tx,ctx,currentCompanyId,reads);
 const submitted=record.cells.kind??'';const code=lookup(submitted,source.types.map(type=>({value:type.code,label:type.label??type.code})),'event_type');
 const resolved=await eventTypeTx(tx,ctx,code,reads);
 if(!resolved?.active)throw new Error('unknown_or_inactive_event_type');
 // Board 3d0e6c77 — a version 6 row's cells that repeat the value in force are no change (not_applicable otherwise).
 if(record.wide&&!historyPlacement)record=await wideInForceTx(tx,ctx,record,employmentId,new Set(movementFormFields(resolved.behaviourKind,record.cells.terminationReasonCode)),resolved.behaviourKind,field=>'not_applicable:'+field);
 const managed=await managedTx(tx,reads);
 const checked=managed?{...record,cells:{...record.cells,businessUnitId:undefined}}:record;
 const issues=historyPlacement?[...record.errors]:movementImportCellIssues(checked,resolved.behaviourKind);if(!managed&&record.ignoredOrganisation?.businessUnit)issues.push('not_applicable:businessUnitId');if(issues.length)throw new Error(issues.join('; '));
 const effectiveDate=!historyPlacement&&record.importVersion===2&&resolved.behaviourKind==='blacklist'?todayInKualaLumpur():movementImportDate(record.cells.effectiveDate??'');
 if(!effectiveDate)throw new Error('invalid_effective_date');
 const [dates]=known?[{hiredOn:known.hiredOn!,terminatedOn:known.terminatedOn??null,lastWorkingDate:known.lastWorkingDate??null,resignationDate:known.resignationDate??null}]:await tx.select({hiredOn:employment.hiredOn,terminatedOn:employment.terminatedOn,lastWorkingDate:employment.lastWorkingDate,resignationDate:employment.resignationDate}).from(employment).where(eq(employment.id,employmentId)).limit(1);
 if(!dates)throw new Error('employee_not_available');
 if(!historyPlacement&&!['groupJoinDateCorrection','blacklist','historicalHire'].includes(resolved.behaviourKind)&&effectiveDate<dates.hiredOn)throw new Error('event_before_hire:'+dates.hiredOn);
 const exit=[dates.terminatedOn,dates.lastWorkingDate,dates.resignationDate].filter((date):date is string=>!!date).sort()[0];
 if(!historyPlacement&&!correctingExit&&exit&&effectiveDate>exit&&(isComparisonKind(resolved.behaviourKind)||['secondment','actingPosition'].includes(resolved.behaviourKind)))throw new Error('event_after_exit');
 if(!historyPlacement&&resolved.behaviourKind==='blacklist'&&effectiveDate!==todayInKualaLumpur())throw new Error('blacklist_date_must_be_today');
 const targetCompanyId=record.cells.companyId?lookup(record.cells.companyId,source.companies,'companyId'):currentCompanyId;
 const catalog=targetCompanyId===currentCompanyId?source:await catalogTx(tx,ctx,targetCompanyId,reads);
 const tags=await organisationTagsTx(tx,ctx,{companyId:historyPlacement||resolved.behaviourKind==='entityTransfer'?targetCompanyId:currentCompanyId,asOf:effectiveDate},reads);
 const input:CreateMovementInput={employmentId,kind:resolved.code,effectiveDate};
 for(const [key,raw] of Object.entries(record.cells)){
  const field=key as MovementFormField;if(field==='kind'||field==='effectiveDate'||raw==null)continue;
  if(field==='businessUnitId'&&(managed||tags.status!=='legacy'))continue;
  if(field==='companyId')input.companyId=targetCompanyId;
  else if(field==='departmentId'||field==='positionId'||field==='businessUnitId'||field==='locationId'||field==='gradeId'||field==='managerEmploymentId'){
   const options=(catalog.fields[field]??[]).map(option=>({...option,aliases:[...(option.aliases??[]),...(source.companies.find(c=>c.value===targetCompanyId)?[option.label,...option.codes??[],...option.aliases??[]].map(alias=>source.companies.find(c=>c.value===targetCompanyId)!.label+' · '+alias):[])]}));
   try{input[field]=lookup(raw,options,field);}
   catch(error){
    // Board 0eb763ed — a historical row may name the superior who applied then and has since left: look them up by
    // Employee ID among the former employees the importer may view (the rule then checks they were employed on the date).
    if(field!=='managerEmploymentId'||!(error instanceof Error)||error.message!=='unknown_reference:managerEmploymentId')throw error;
    input[field]=lookup(raw,await formerSuperiorOptionsTx(tx,ctx,raw,source.companies),field);
   }
  }
  else if(field==='endDate'||field==='resignationDate'||field==='tenderResignationDate'||field==='resignationEffectiveDate'||field==='contractEndDate'||field==='internshipEndDate'||field==='confirmationDate')input[field]=movementImportDate(raw)!;
  else if(field==='basicSalary'||field==='terminationNoticeDays'){
   if(!/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(raw)||!Number.isFinite(Number(raw)))throw new Error('invalid_number:'+field);
   input[field]=Number(raw);
  }else if(field==='rateAmount'){
   // Board 3d0e6c77 — the per-day / per-hour rate (RM, up to two decimals, greater than zero).
   const text=raw.replace(/,/g,'');
   if(!/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(text)||!(Number(text)>0))throw new Error('invalid_number:rateAmount');
   input.rateAmount=Number(text);
  }else if(field==='blacklisted'){
   if(!['true','false'].includes(raw.toLowerCase()))throw new Error('invalid_boolean:blacklisted');input.blacklisted=raw.toLowerCase()==='true';
  }else if(field==='employmentType'){
   const allowed=personnelFormChoices(MOVEMENT_FORM_IDS.employmentType).map(choice=>choice.value);
   if(!allowed.includes(raw))throw new Error('invalid_choice:employmentType');input.employmentType=raw as NonNullable<CreateMovementInput['employmentType']>;
  }else if(field in fieldKinds){
   const options=catalog.fields[field]??[];input[field as keyof typeof fieldKinds]=options.length?lookup(raw,options,field):raw;
  }else if((MOVEMENT_EMPLOYMENT_PERIOD_FIELDS as readonly string[]).includes(field))input[field as MovementEmploymentPeriodField]=raw;
  else if(field==='paymentMethod')input.paymentMethod=raw||null;
  else if(field==='remarks'||field==='currency'||field==='payMode'||field==='paymentTerm'||field==='terminationReasonCode')input[field]=raw;
 }
 if(managed||tags.status!=='legacy'){const state=known?{businessUnitId:known.businessUnitId??null}:await movementCurrentStateTx(tx,employmentId);input.businessUnitId=organisationBusinessUnit(tags,managed,input.businessUnitId,resolved.behaviourKind==='entityTransfer'&&targetCompanyId!==currentCompanyId?null:state.businessUnitId);}
 return {input,source,catalog,behaviour:resolved.behaviourKind};
}
/** a1412a3d: one Employee ID may name several periods of ONE person in a company (Rehired, Keep existing Employee
 * ID). The employee's rows belong to the period current on their effective dates (core/employee-code-subject.ts);
 * rows that land on different periods, or two people, are refused as not uniquely matched, never picked. */
async function subjectTx(tx:Tx,ctx:SessionContext,companyId:string,code:string,records:readonly MovementImportRecord[]=[]){
 const candidates=await tx.select({id:employment.id,name:person.fullName,personId:employment.personId,...employeeCodePeriodColumns()}).from(employment).innerJoin(person,and(eq(person.id,employment.personId),eq(person.tenantId,employment.tenantId))).where(and(eq(employment.tenantId,ctx.tenantId),eq(employment.companyId,companyId),eq(employment.employeeCode,code),sql`app.is_admin_for(${employment.companyId})`)).limit(50);
 const days=[...new Set(records.map(recordDay))],picks=new Set((days.length?days:[null]).map(asOf=>chooseEmployeeCodePeriod(candidates,asOf,periodFactsOf)));
 const pick=picks.size===1?[...picks][0]:undefined,rows=pick&&pick!=='ambiguous'?[pick]:[];
 if(rows.length!==1)throw new Error('employee_not_found_in_selected_company');
 await lockEmploymentStatutoryOwnerTx(tx,rows[0].id);
 const locked=await tx.select({id:employment.id}).from(employment).where(and(eq(employment.id,rows[0].id),eq(employment.companyId,companyId))).for('update');
 if(!locked.length)throw new Error('employee_changed');
 const openAssignments=await tx.select({id:assignment.id}).from(assignment).where(and(eq(assignment.employmentId,rows[0].id),isNull(assignment.validTo),isNull(assignment.supersededAt))).limit(2);
 const openComp=await tx.select({id:compensation.id}).from(compensation).where(and(eq(compensation.employmentId,rows[0].id),isNull(compensation.validTo),isNull(compensation.supersededAt))).limit(2);
 const openLines=await tx.select({id:reportingLine.id}).from(reportingLine).where(and(eq(reportingLine.subordinateEmploymentId,rows[0].id),eq(reportingLine.lineType,'administrative'),isNull(reportingLine.validTo),isNull(reportingLine.supersededAt))).limit(2);
 if([openAssignments,openComp,openLines].some(values=>values.length>1))throw new Error('ambiguous_current_records');
 return rows[0];
}
/** Fresh authoritative state, including historical/scheduled events and caller-visible current catalogs.
 * The digest is a stale-preview comparison, never an authorization credential. All writes revalidate. */
async function fingerprintTx(tx:Tx,ctx:SessionContext,id:string,companyId:string,inputHash:string,selection:number[],records:MovementImportRecord[],deadline:number,references:MovementManagerEvidence[]=[],reads?:MovementChunkReads){
 // Confirmation may exclude other complete employees from the original preview. Bind only this
 // employee's selection; inputHash still binds the entire file and the whole-sequence guard remains.
 const employeeSelection=records.filter(row=>selection.includes(row.row)).map(row=>row.row).sort((a,b)=>a-b);
 const employmentRows=await tx.select().from(employment).where(eq(employment.id,id));
 const emp=employmentRows.map(({isTestRecord:_classification,...facts})=>facts);
 const assignments=await tx.select().from(assignment).where(eq(assignment.employmentId,id)).orderBy(asc(assignment.id)).limit(MOVEMENT_IMPORT_LIMITS.historyRows+1);
 const salaries=await tx.select().from(compensation).where(eq(compensation.employmentId,id)).orderBy(asc(compensation.id)).limit(MOVEMENT_IMPORT_LIMITS.historyRows+1);
 const lines=await tx.select().from(reportingLine).where(or(eq(reportingLine.subordinateEmploymentId,id),eq(reportingLine.managerEmploymentId,id))).orderBy(asc(reportingLine.id)).limit(MOVEMENT_IMPORT_LIMITS.historyRows+1);
 const events=await tx.select({id:domainEvent.id,sequence:domainEvent.sequence,payload:domainEvent.payload}).from(domainEvent).where(and(eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.subjectEmploymentId,id),ne(domainEvent.eventType,EMPLOYMENT_TEST_RECORD_EVENT))).orderBy(asc(domainEvent.sequence),asc(domainEvent.id)).limit(MOVEMENT_IMPORT_LIMITS.historyRows+1);
 if([assignments,salaries,lines,events].some(rows=>rows.length>MOVEMENT_IMPORT_LIMITS.historyRows))throw new Error('movement_history_too_large');
 const source=await catalogTx(tx,ctx,companyId,reads);const destinations=new Set([companyId]);
 for(const record of records)if(record.cells.companyId){try{destinations.add(lookup(record.cells.companyId,source.companies,'companyId'));}catch{/* The row validator reports an invalid reference without discarding other rows. */}}
 const catalogs=[];for(const destination of [...destinations].sort()){
  budget(deadline);const catalogue=destination===companyId?source:await catalogTx(tx,ctx,destination,reads);
  let bound=reads?.digests.get(destination);if(!bound){bound=catalogueDigest(catalogue);if(reads&&reads.catalogs.get(destination)===catalogue)reads.digests.set(destination,bound);}
  catalogs.push([destination,bound]);
 }
 const organisation=[];for(const record of records){const asOf=recordDay(record);if(/^\d{4}-\d{2}-\d{2}$/.test(asOf))for(const destination of [...destinations].sort())organisation.push(await organisationTagsTx(tx,ctx,{companyId:destination,asOf},reads));}
 return digest({organisation:organisation.filter(tags=>tags.status!=='legacy'),tenant:ctx.tenantId,user:ctx.userId??null,inputHash,selection:employeeSelection,emp,assignments,salaries,lines,events,catalogs,references,blacklistDay:records.some(row=>row.importVersion===2&&source.types.find(t=>t.code===row.cells.kind)?.behaviour==='blacklist')?todayInKualaLumpur():null});
}
/** Writer refusals that reach an import row as English sentences, mapped to finite row codes so the row says
 * what is wrong and on which date (production 13 Nov 2026: these all showed the generic "could not be applied"). */
const CROSS_COMPANY_FIELD:Record<string,string>={department:'departmentId',position:'positionId','business-unit':'businessUnitId',location:'locationId'};
export function movementWriterRefusalCode(error:unknown):string|null{
 if(error instanceof MovementHistoryError)return error.message;
 if(error instanceof AssignmentBeforeCurrentStartError)return 'movement_before_current_record:'+error.currentStart;
 if(error instanceof EmploymentAlreadyInCompanyError)return 'movement_already_in_company';
 if(error instanceof CrossCompanyError)return CROSS_COMPANY_FIELD[error.entity]?'movement_label_other_company:'+CROSS_COMPANY_FIELD[error.entity]:'movement_label_other_company';
 if(error instanceof DestinationCompanyNotAdministered)return 'company_not_available';
 if(error instanceof MovementNoChangeError)return 'movement_has_no_changes';
 if(error instanceof MovementReasonRequiredError)return 'movement_backdated_reason_required';
 if(error instanceof MovementBeforeGroupJoinDateError)return 'movement_before_join_date:'+error.groupJoinDate;
 // Board 3d0e6c77 — the salary owner's rule (core/comp.ts assertRateForMode): daily or hourly pay needs a rate.
 if(error instanceof Error&&error.message==='A daily or hourly pay mode requires a rate greater than zero')return 'movement_rate_required';
 // Board 2f9404ea — a later reporting line blocks the termination: the earliest one's date (the screen names the record).
 if(error instanceof ReportingLineAfterTerminationError||(error as Error)?.name==='ReportingLineAfterTerminationError')return 'termination_before_reporting_line:'+(error as ReportingLineAfterTerminationError).lineStart;
 return null;
}
function message(error:unknown){
 // Drizzle wraps driver errors; its outer message contains SQL and bound values even when only
 // cause carries the PostgreSQL code. Never put that text in a preview or downloadable row report.
 if(error instanceof MovementReplaceBlocked)return error.message.slice(0,1000);
 const coded=movementWriterRefusalCode(error);if(coded)return coded;
 if(error instanceof Error&&error.message.startsWith('movement_sequence_'))return 'change_refused';
 if(!(error instanceof Error)||['code','query','params','cause'].some(key=>key in error)||error.name==='DrizzleQueryError')return 'change_refused';
 return error.message.slice(0,1000);
}
function rowView(record:MovementImportRecord):MovementImportRow{return {row:record.row,employeeCode:record.employeeCode,eventType:record.cells.kind??'',effectiveDate:movementImportDate(record.cells.effectiveDate??'')??record.cells.effectiveDate??'',status:'excluded',errors:[...record.errors],source:record.source,...(record.sourceRows?{sourceRows:record.sourceRows}:{}),...(record.companyCode!==undefined?{companyCode:record.companyCode}:{}),...(record.action?{action:record.action}:{}),...(record.movementId?{movementId:record.movementId}:{})};}
function selectionFor(records:MovementImportRecord[],selection?:number[]){
 if(selection===undefined)return records.map(row=>row.row);
 if(!Array.isArray(selection)||selection.length>MOVEMENT_IMPORT_LIMITS.rows||new Set(selection).size!==selection.length||selection.some(row=>!Number.isSafeInteger(row)||!records.some(record=>record.row===row)))throw new Error('invalid_selection');
 return [...selection].sort((a,b)=>a-b);
}
/** One group per employee OF ONE COMPANY. A legacy single-company record keeps the Employee ID as its key. */
export function movementRecordKey(record:Pick<MovementImportRecord,'employeeCode'|'companyCode'|'companyId'>){
 return record.companyCode===undefined?record.employeeCode:`${record.companyId??'?'+record.companyCode.trim().toUpperCase()}|${record.employeeCode}`;
}
function groupsFor(records:MovementImportRecord[]){const groups=new Map<string,MovementImportRecord[]>();for(const row of records){const key=movementRecordKey(row);groups.set(key,[...(groups.get(key)??[]),row]);}return groups;}
type ImportCompany={id:string;name:string;label:string|null;registration:string|null};
/** Companies the actor may import movements for: live, administered, Workforce view and maintain. */
export async function movementImportCompaniesTx(tx:Tx,ctx:SessionContext):Promise<ImportCompany[]>{
 return tx.select({id:company.id,name:company.legalName,label:company.companyLabel,registration:company.registrationNo}).from(company).where(and(eq(company.tenantId,ctx.tenantId),isNull(company.archivedAt),sql`app.is_admin_for(${company.id}) and app.access_workforce_company(${company.id},'workforce.view') and app.access_workforce_company(${company.id},'workforce.maintain')`)).orderBy(asc(company.legalName),asc(company.id)).limit(MOVEMENT_IMPORT_LIMITS.referenceRows+1);
}
/**
 * Every employment period of these Employee IDs in the companies given, as the shared Employee ID resolver's index: one
 * statement for the whole file (at most 50 codes, the file limit). A code is one person (9690) and a person has few
 * periods; the cap is subjectTx's 50 per code. Null when the read reaches it, so the caller refuses every code rather
 * than resolve among a truncated list.
 */
export async function employeeCodePeriodsTx(tx:Tx,ctx:SessionContext,codes:string[],companyIds:string[]){
 const cap=codes.length*50;
 const rows=companyIds.length?await tx.select({id:employment.id,personId:employment.personId,code:employment.employeeCode,companyId:employment.companyId,...employeeCodePeriodColumns()}).from(employment).where(and(eq(employment.tenantId,ctx.tenantId),inArray(employment.employeeCode,codes),anyUuid(employment.companyId,companyIds))).orderBy(asc(employment.id)).limit(cap+1):[];
 return rows.length>cap?null:new EmployeeCodeIndex(rows,row=>row.code,periodFactsOf);
}
/**
 * Board 0fa3eb53 — THE one place an Employee ID alone (a version 5 "New events" row) becomes an employment's company:
 * one bounded read of the employments with these codes in the companies the actor may import movements for
 * (`companyIds`, already narrowed to administered companies by movementImportCompaniesTx: no per-row access call),
 * resolved through the shared Employee ID resolver (board a1412a3d, core/employee-code-subject.ts). `days` holds each
 * code's effective dates in the file; each date names one period of the code (the rule subjectTx applies), and the
 * company is that period's company. So a returning employee who kept the Employee ID (migration 9690: Rehired, Keep
 * existing Employee ID) is found in the company of the period the rows fall in, even when the two periods are in
 * different companies. A code with no such employment is `employee_company_unknown`; a code whose dates name two
 * people, no single period, or periods in more than one company is `employee_company_ambiguous`, never guessed, and
 * the Correct existing events template, which names the Company ID, is the way through. This only answers "which
 * company": subjectTx then chooses the period in that company and refuses rows that span two periods.
 */
async function employeeCodeCompaniesTx(tx:Tx,ctx:SessionContext,days:ReadonlyMap<string,readonly string[]>,companyIds:string[]):Promise<Map<string,{companyId:string}|{error:'employee_company_unknown'|'employee_company_ambiguous'}>>{
 const result=new Map<string,{companyId:string}|{error:'employee_company_unknown'|'employee_company_ambiguous'}>();
 const codes=[...days.keys()];
 if(!codes.length)return result;
 const periods=await employeeCodePeriodsTx(tx,ctx,codes,companyIds);
 for(const code of codes){
  if(!periods){result.set(code,{error:'employee_company_ambiguous'});continue;}
  if(!periods.has(code)){result.set(code,{error:'employee_company_unknown'});continue;}
  const dates:readonly (string|null)[]=days.get(code)?.length?days.get(code)!:[null];
  const chosen=dates.map(asOf=>periods.resolve(code,asOf));
  const companies=new Set(chosen.map(pick=>pick&&pick!=='ambiguous'?pick.companyId:null));
  const [only]=companies;
  result.set(code,companies.size===1&&only?{companyId:only}:{error:'employee_company_ambiguous'});
 }
 return result;
}
/** ac6645ec — Company ID per record, with the cost-allocation matcher (Company Code, registration number or
 * legal name; unknown, ambiguous and not-permitted companies refused). Returns copies; inputs stay intact.
 * Board 0fa3eb53 — a version 5 record (companyFromEmployee) takes its company from its Employee ID instead. */
async function resolveRecordCompanies(ctx:SessionContext,records:MovementImportRecord[]){
 const names=new Map<string,string>();
 if(!records.some(r=>r.companyCode!==undefined))return{records,names};
 // Each New events employee's effective dates, so the resolver names the period, and so the company, the rows fall in.
 const derive=new Map<string,string[]>();
 for(const r of records)if(r.companyFromEmployee){const list=derive.get(r.employeeCode)??[];const asOf=recordDay(r);if(!list.includes(asOf))list.push(asOf);derive.set(r.employeeCode,list);}
 const {companies,byCode}=await withTenant(ctx,async tx=>{await limits(tx);const companies=await movementImportCompaniesTx(tx,ctx);return{companies,byCode:await employeeCodeCompaniesTx(tx,ctx,derive,companies.map(c=>c.id))};});
 for(const c of companies)names.set(c.id,`${allocationCompanyCode(c)} · ${c.name}`);
 return{names,records:records.map(record=>{
  if(record.companyCode===undefined)return record;
  if(record.companyFromEmployee){
   const found=byCode.get(record.employeeCode),company='companyId' in (found??{})?companies.find(c=>c.id===(found as {companyId:string}).companyId):undefined;
   if(!company)return{...record,companyId:undefined,errors:[...new Set([...record.errors,found&&'error' in found?found.error:'employee_company_unknown'])]};
   return{...record,companyId:company.id,companyCode:allocationCompanyCode(company)};
  }
  const matched=matchAllocationCompany(companies,record.companyCode);
  if('error' in matched)return{...record,companyId:undefined,errors:[...new Set([...record.errors,matched.error==='missing'?'company_required':matched.error==='ambiguous'?'company_ambiguous':'company_unknown'])]};
  return{...record,companyId:matched.company.id};
 })};
}
const pick=(values:Record<string,string|null>|undefined,keys:string[])=>Object.fromEntries(keys.map(key=>[key,values?.[key]??null]));
const CHECKED_REFERENCES=['companyId','departmentId','positionId','businessUnitId','locationId','gradeId','managerEmploymentId'];
const normal=(value:string|null|undefined)=>(value??'').trim().toLowerCase();
/** ac6645ec — Before is what the preparer saw. It must still be the as-of value immediately before this
 * movement (the current record, after any earlier movement of the same employee in the file). */
function checkBefore(record:MovementImportRecord,state:Record<string,string|null>,shown:Record<string,string|null>,catalog:MovementImportCatalog){
 for(const [field,expected]of Object.entries(record.before??{})){
  if(!(field in state)||!expected.trim())continue;
  if(!sameAsRecorded(field,expected,state[field],shown[field],catalog))throw new Error('before_mismatch:'+field);
 }
}
/** Whether a value as entered (a code, a shown name, a date in either accepted form, money to the cent) names the recorded
 * value `raw` (shown as `display`). One comparison for the Before check and the wide template's "repeats the value in force". */
function sameAsRecorded(field:string,expected:string,raw:string|null,display:string|null,catalog:MovementImportCatalog):boolean{
 if(raw==null)return ['-','—','none'].includes(normal(expected));
 if(CHECKED_REFERENCES.includes(field)){
  const options=field==='companyId'?catalog.companies:catalog.fields[field as MovementFormField]??[];
  let resolved:string|undefined;try{resolved=lookup(expected,options,field);}catch{resolved=undefined;}
  return resolved===raw||normal(expected)===normal(display)||(options.find(o=>o.value===raw)?.codes??[]).some(code=>normal(code)===normal(expected));
 }
 if(field==='basicSalary'||field==='rateAmount'){const n=Number(expected.replace(/,/g,''));return Number.isFinite(n)&&Math.round(n*100)===Math.round(Number(raw)*100);}
 if(/Date$|hiredOn/.test(field))return movementImportDate(expected)===raw;
 const options=catalog.fields[field as MovementFormField];const viaLabel=options?.find(o=>normal(o.label)===normal(expected))?.value;
 return normal(expected)===normal(raw)||normal(expected)===normal(display)||viaLabel===raw;
}
/** Board 3d0e6c77 — the recorded value a wide cell is compared with when its event type cannot change it. */
const IN_FORCE_KEY:Partial<Record<string,string>>={endDate:'lastWorkingDate',resignationEffectiveDate:'resignationDate'};
/**
 * Board 3d0e6c77 — the version 6 rule (lib/movement-import-wide.ts): a filled cell the row cannot change (`applicable`
 * names what it can) is no change when it repeats the value in force on the row's date, read inside this employee's
 * sequence (so earlier rows of the file count), and is dropped; a different value stays, for the caller to refuse by
 * column (`refuse` names the issue). On a row that is not Hired, Group Join Date and Join Date may only repeat the hire
 * dates (or a Group Join Date Correction's / Join Date Change's own date). Any other record is returned unchanged.
 */
async function wideInForceTx(tx:Tx,ctx:SessionContext,record:MovementImportRecord,employmentId:string,applicable:ReadonlySet<string>,behaviour:string,refuse:(field:string)=>string):Promise<MovementImportRecord>{
 if(!record.wide)return record;
 const day=movementImportDate(record.cells.effectiveDate??'');
 const pending=Object.entries(record.cells).filter(([field,raw])=>raw!=null&&!['kind','effectiveDate','remarks'].includes(field)&&!applicable.has(field)).map(([field])=>field as MovementFormField);
 const hireDates=!record.hired&&(record.hireGroupJoinDate!=null||record.hireJoinDate!=null);
 if(!pending.length&&!hireDates)return record;
 const state:Record<string,string|null>=await subjectStateTx(tx,employmentId,day&&isCalendarDate(day)?day:undefined);
 const catalog=await catalogTx(tx,ctx,state.companyId!),shown=readable(state,catalog);
 const cells={...record.cells},errors=[...record.errors];
 for(const field of pending){
  const key=IN_FORCE_KEY[field]??field;
  if(key in state&&sameAsRecorded(key,cells[field]!,state[key],shown[key],catalog))delete cells[field];
  else if(record.hired)errors.push(refuse(field));
 }
 let {hireGroupJoinDate,hireJoinDate}=record;
 if(!record.hired){
  if(hireGroupJoinDate!=null){const date=movementImportDate(hireGroupJoinDate);if(date&&(date===state.hiredOn||behaviour==='groupJoinDateCorrection'&&date===day))hireGroupJoinDate=undefined;else errors.push('not_applicable:hiredOn');}
  if(hireJoinDate!=null){const date=movementImportDate(hireJoinDate);if(date&&(date===state.joinDate||behaviour==='joinDateChange'&&date===day))hireJoinDate=undefined;else errors.push('not_applicable:joinDate');}
 }
 return{...record,cells,errors:[...new Set(errors)],hireGroupJoinDate,hireJoinDate};
}
function recordDay(row:MovementImportRecord){return !row.requestedHistory&&row.importVersion===2&&row.cells.kind==='blacklist'?todayInKualaLumpur():movementImportDate(row.cells.effectiveDate??'')??'9999';}
/** Board 154511c4 — history rows first, newest first (each one is judged against the record the newer ones
 * leave), then ordinary movements in effective-date order exactly as before (a Group Join Date Correction first). */
function sortSequence(rows:MovementImportRecord[]){
 const history=rows.filter(row=>row.history).sort((a,b)=>recordDay(b).localeCompare(recordDay(a))||b.row-a.row);
 // Board 4604dccc r2 — a Group Join Date Correction (the system type; custom types never map onto it) goes before the
 // employee's other new rows, so each of them is checked against the corrected Group Join Date, and a row before it
 // is refused naming that date rather than the old one.
 const startFirst=(row:MovementImportRecord)=>row.cells.kind==='groupJoinDateCorrection'?0:1;
 return [...history,...rows.filter(row=>!row.history).sort((a,b)=>startFirst(a)-startFirst(b)||recordDay(a).localeCompare(recordDay(b))||a.row-b.row)];
}
const HISTORY_SKIP=new Set(['kind','effectiveDate','remarks']);
const historyFieldsOf=(record:MovementImportRecord)=>Object.keys(record.cells).filter(key=>!HISTORY_SKIP.has(key)&&record.cells[key as MovementFormField]!=null);
/** A row that could be history: a new movement whose every field is a history field with a Before. */
function historyShaped(record:MovementImportRecord){
 if(isCorrection(record)||record.errors.length||!record.before)return false;
 const fields=historyFieldsOf(record);
 return fields.length>0&&fields.every(field=>(HISTORY_FIELDS as readonly string[]).includes(field)&&!!record.before?.[field]?.trim());
}
/** The After and Before ids of a history-shaped row, resolved by the same owner every import row uses. */
async function historyValuesTx(tx:Tx,ctx:SessionContext,record:MovementImportRecord,id:string,versions:Awaited<ReturnType<typeof historyVersionsTx>>,reads?:MovementChunkReads){
 const day=movementImportDate(record.cells.effectiveDate??'');if(!day)throw new Error('invalid_effective_date');
 const [emp]=await tx.select({companyId:employment.companyId}).from(employment).where(eq(employment.id,id)).limit(1);
 const at=(date:string)=>versions.find(v=>v.validFrom<=date&&(v.validTo===null||v.validTo>date))?.companyId??emp?.companyId??'';
 const submittedFields=historyFieldsOf(record);
 const dates:HistoryDateFacts={};
 for(const field of submittedFields){
  if(!record.requestedHistory||!isMovementHistoryDateField(field))continue;
  const before=movementImportDate(record.before?.[field]??'');
  const after=movementImportDate(record.cells[field]??'');
  if(!before||!after)throw new MovementHistoryError('movement_history_before_required');
  dates[field]={before,after};
 }
 const pay:HistoryPayFacts={};
 for(const field of submittedFields){
  if(!record.requestedHistory||!isMovementHistoryPayField(field))continue;
  const before=record.before?.[field];
  const after=record.cells[field];
  if(!before||!after)throw new MovementHistoryError('movement_history_before_required');
  pay[field]={before,after};
 }
 const fields=submittedFields.filter(field=>(HISTORY_FIELDS as readonly string[]).includes(field)) as HistoryField[];
 if(submittedFields.length!==fields.length+Object.keys(dates).length+Object.keys(pay).length)throw new MovementHistoryError('movement_history_fields');
 const after=await inputTx(tx,ctx,record,id,at(day),false,reads,undefined,record.requestedHistory);
 const beforeRecord:MovementImportRecord={...record,cells:{kind:record.cells.kind,effectiveDate:record.cells.effectiveDate,...Object.fromEntries(fields.map(field=>[field,record.before![field]]))}};
 const before=await inputTx(tx,ctx,beforeRecord,id,at(dayBefore(day)),false,reads,undefined,record.requestedHistory);
 const pickIds=(input:CreateMovementInput)=>Object.fromEntries(fields.map(field=>[field,(input[field as keyof CreateMovementInput] as string|null|undefined)??null])) as HistoryValues;
 return{effectiveDate:day,fields,dates,pay,after:pickIds(after.input),before:pickIds(before.input),behaviour:after.behaviour,typeCode:after.input.kind,catalog:after.catalog,source:after.source};
}
/** Marks this employee's history rows (newest first against the live versions); every other row is unchanged. */
async function classifyHistoryTx(tx:Tx,ctx:SessionContext,records:MovementImportRecord[],id:string):Promise<MovementImportRecord[]>{
 const shaped=records.filter(record=>!record.requestedHistory&&historyShaped(record));
 if(!shaped.length)return records.map(record=>({...record,history:record.requestedHistory||undefined}));
 const versions=await historyVersionsTx(tx,id);const candidates=[];
 for(const record of shaped){
  // Its own savepoint: a refused lookup must not abort the employee's transaction.
  try{const v=await tx.transaction(savepoint=>historyValuesTx(savepoint,ctx,record,id,versions));if(isComparisonKind(v.behaviour))candidates.push({key:record.row,effectiveDate:v.effectiveDate,after:v.after,before:v.before});}
  catch{/* Not resolvable as history: the row stays an ordinary movement and reports its own refusal. */}
 }
 const history=classifyHistoryRows(versions,candidates);
 return records.map(record=>({...record,history:record.requestedHistory||history.has(record.row)||undefined}));
}
/** 646355e5 slice C — an Update or Delete row names an existing movement. */
const isCorrection=(row:MovementImportRecord)=>row.action==='update'||row.action==='delete';
/** One employee's order, identical in preview, commit and history: corrections first in sheet order (they act
 * on movements already recorded), then the new movements in effective-date order. */
function employeeOrder(rows:MovementImportRecord[]){return [...rows.filter(isCorrection).sort((a,b)=>a.row-b.row),...sortSequence(rows.filter(row=>!isCorrection(row)))];}
async function lifecycleTx(tx:Tx,id:string){
 const [row]=await tx.select({hiredOn:employment.hiredOn,joinDate:employment.joinDate,confirmationDate:employment.confirmationDate,extendedConfirmationDate:employment.extendedConfirmationDate,resignationDate:employment.resignationDate,tenderResignationDate:employment.tenderResignationDate,lastWorkingDate:employment.lastWorkingDate,terminatedOn:employment.terminatedOn,blacklistedAt:employment.blacklistedAt}).from(employment).where(eq(employment.id,id)).limit(1);return row??{};
}
/** `organisationWarnings` are the record's own organisation warnings (part of view.warnings), kept apart so the lean
 * commit can record Import History items exactly as the rehearse-then-apply commit did. */
type RehearsedRow={view:MovementImportRow;input:CreateMovementInput;changedFields:string[];references:MovementManagerEvidence[];rawAfter:Record<string,string|null>;organisationWarnings?:string[]};
async function subjectStateTx(tx:Tx,id:string,asOf?:string){return{...await movementCurrentStateTx(tx,id,asOf),...await lifecycleTx(tx,id)};}
type SubjectState=Awaited<ReturnType<typeof subjectStateTx>>;
function readable(values:Record<string,string|null>,catalog:MovementImportCatalog):Record<string,string|null>{
 return Object.fromEntries(Object.entries(values).map(([key,value])=>{
  const options=key==='companyId'?catalog.companies:catalog.fields[key as MovementFormField];
  const found=options?.find(option=>option.value===value);
  // Equal configured labels must not hide a canonical reference change in Before/Proposed.
  const duplicateLabel=found&&options?.some(option=>option.value!==found.value&&option.label===found.label);
  const shown=found?(duplicateLabel?`${found.label} (${found.codes?.[0]??found.value})`:found.label):UUID.test(value??'')?null:value;
  return [key,shown];
 }));
}
function assertSequence(previous:RehearsedRow[],next:RehearsedRow){
 const sameDay=previous.filter(row=>row.input.effectiveDate===next.input.effectiveDate);
 if(sameDay.some(row=>digest(row.input)===digest(next.input)))throw new Error('duplicate_event_in_sequence');
 if(sameDay.some(row=>row.changedFields.some(field=>next.changedFields.includes(field))))throw new Error('same_date_conflicting_changes');
}
/** Board ba3d0460 — the Check file warning on a row that changes nothing and is saved as a record-only event. */
export const MOVEMENT_RECORD_ONLY_WARNING = 'movement_record_only';
/**
 * Board ba3d0460 — every import row of a behaviour that may be recorded only asks for it. The owner honours the flag
 * only when the row changes nothing (core/movement.ts recordOnlyRequested), so a row with a real change is unaffected;
 * a no-change row is saved as a record-only event instead of being refused, and is shown with the warning above so
 * HR can leave that employee out before committing.
 */
function recordOnlyImportInput(input:CreateMovementInput,behaviour:string|undefined):CreateMovementInput{
 return behaviour&&recordOnlyMovementKind(behaviour)?{...input,recordOnly:true}:input;
}
/** With `reads` (lean path, no `resolvedInput` or `policy`): the subject's state as this employee's previous write left
 * it, the chunk's catalogues and organisation reads, and the subject's manager entry and state refreshed after the
 * write. The caller discards `reads` when the row's savepoint rolls back. */
async function applyRowTx(tx:Tx,ctx:SessionContext,record:MovementImportRecord,id:string,rehearsal:boolean,resolvedInput?:CreateMovementInput,create?:MovementSequenceCreate,policy?:RehearsedRow,reads?:MovementChunkReads,rebuild?:MovementRebuild):Promise<RehearsedRow>{
 if(record.history)return applyHistoryRowTx(tx,ctx,record,id,reads);
 const cached=reads?.state?.employmentId===id?reads.state.value as SubjectState:null;
 const proposedDay=movementImportDate(record.cells.effectiveDate??'');
 const before:SubjectState=cached?{...cached}:await subjectStateTx(tx,id,rehearsal&&typeof proposedDay==='string'&&isCalendarDate(proposedDay)&&proposedDay>todayInKualaLumpur()?proposedDay:undefined);
 // Board 7117b03e — a row is checked against the company the employee is in on the row's date (an Entity Transfer row:
 // its destination, below), not today's: a row dated before a later Entity Transfer names that period's values.
 const rowCompany=typeof proposedDay==='string'&&isCalendarDate(proposedDay)?await companyOnDate(tx,id,proposedDay)??before.companyId:before.companyId;
 const prepared=resolvedInput?null:await inputTx(tx,ctx,record,id,rowCompany,false,reads,reads?before:undefined);
 const resolved=resolvedInput??prepared!.input;
 const behaviour=prepared?.behaviour??(await resolveMovementEventTypeTx(tx,ctx.tenantId,resolved.typeCode??resolved.kind))?.behaviourKind;
 const adapted=policy?{input:resolved,warnings:policy.view.warnings??[],references:policy.references,baselineDate:policy.view.baselineDate}:await movementImportRulesTx(tx,ctx,record,resolved,before,behaviour??'',false,rebuild);
 if(policy){await recheckMovementManagerEvidenceTx(tx,ctx,policy.references);if(behaviour==='blacklist'&&resolved.effectiveDate!==todayInKualaLumpur())throw new Error('preview_stale_revalidate');}
 let input=adapted.input;
 // Board 4604dccc r3 — a join-date movement across closed payroll: the row lists the months, and the confirmation
 // (the check assumes it, the commit uses the user's box) lets the writer proceed; closed payroll stays as paid.
 let closedPayrollPeriods:string[]=[];
 if(behaviour==='groupJoinDateCorrection'||behaviour==='joinDateChange'){
  const from=behaviour==='groupJoinDateCorrection'?before.hiredOn:(before.joinDate??before.hiredOn);
  if(from&&from!==input.effectiveDate)closedPayrollPeriods=await payslipPeriodsBetweenTx(tx,id,from,input.effectiveDate,'closed');
  if(record.acknowledgeClosedPayroll===true)input={...input,acknowledgeClosedPayroll:true};
 }
 const catalogBefore=prepared&&rowCompany===before.companyId?prepared.source:await catalogTx(tx,ctx,before.companyId,reads);
 if(record.before&&Object.keys(record.before).length)checkBefore(record,before,readable(before,catalogBefore),catalogBefore);
 const catalogAfter=prepared?.catalog??(input.companyId&&input.companyId!==before.companyId?await catalogTx(tx,ctx,input.companyId,reads):catalogBefore);
 // Board 7117b03e — the check shows the company on each row's date (the destination on an Entity Transfer row).
 const dateCompany=input.companyId??rowCompany;
 input=recordOnlyImportInput(input,behaviour);
 // Board 7117b03e (coordinator decision, option b) — a row that changes the company or position record on a date before
 // the employee's current record is refused at the check with the save's own reason, so the check and the save always
 // agree. Importing history before a later Entity Transfer through replay is a possible later item (ADR 2026-12-18).
 if(!record.hired&&!record.history&&!isCorrection(record))await refuseBeforeCurrentAssignmentTx(tx,ctx,id,input);
 // Board 0fa3eb53 — the check's Payroll effect, from the writer's own deltas against the state the movement meets on
 // its date, read just before it is written (inside this employee's savepoint, in a nested savepoint so a refused read
 // can never disturb the write: it shows no effect and the writer reports the row). The commit carries the checked view.
 const payrollEffect=rehearsal?await tx.transaction(effectTx=>movementPayrollEffectTx(effectTx,{...input,kind:behaviour??input.kind})).catch(()=>null):null;
 const result=await (create?create(input):createMovementEventTx(tx,ctx,input)).catch(fieldRuleError);
 if('changed' in result&&result.changed===false)throw new Error('movement_has_no_changes');
 const recordOnly='recordOnly' in result&&result.recordOnly===true;
 const scheduled='scheduled' in result&&result.scheduled===true;
 // Advance only the rollback-only rehearsal, through the very same owner the normal sweep uses.
 // The committed pass records the original future intent and never runs this branch.
 if(scheduled&&rehearsal)await applyDueMovementLegsTx(tx,ctx,id,input.effectiveDate);
 if(!recordOnly&&movementNeedsEntitlementReprojection(result.behaviourKind))await reprojectEntitlementForEmployment(ctx,{employmentId:id,trigger:scheduled&&rehearsal?'movement_applied':'movement_recorded',gradeBefore:{gradeId:before.gradeId},changeEffectiveOn:input.effectiveDate,...(scheduled&&rehearsal?{asOf:input.effectiveDate}:{})},tx);
 const after=await subjectStateTx(tx,id,scheduled&&rehearsal?input.effectiveDate:undefined);
 if(reads){await refreshManagerEntryTx(tx,ctx,reads,id);reads.state={employmentId:id,value:{...after}};}
 const afterValues:Record<string,string|null>=after;
 const changedFields=Object.entries(before).filter(([key,value])=>afterValues[key]!==value).map(([key])=>key);
 const extra=Object.fromEntries(Object.entries(input).filter(([key])=>!['employmentId','kind','effectiveDate','typeCode'].includes(key)&&!(key in after)).map(([key,value])=>[key,value==null?null:String(value)]));
 const organisation=await organisationWarningsTx(tx,ctx,{companyId:resolved.companyId||before.companyId,asOf:resolved.effectiveDate,businessUnit:record.cells.businessUnitId??record.ignoredOrganisation?.businessUnit,parentCompany:record.ignoredOrganisation?.parentCompany},reads);
 // Board 0eb763ed — the Direct Superior in force on the row's date once the row is applied: the file's value from this
 // row, or the superior kept with its own date (a blank cell, or a same-date Employment-tab change kept as its own record).
 const superior=!scheduled||rehearsal?await importSuperiorOnDateTx(tx,ctx,id,input.effectiveDate,changedFields.includes('managerEmploymentId')||(input.managerEmploymentId!==undefined&&behaviour==='reportingLineChange')):undefined;
 const companyLabel=catalogAfter.companies.find(option=>option.value===dateCompany)??catalogBefore.companies.find(option=>option.value===dateCompany);
 const view:MovementImportRow={...rowView(record),...(superior?{superior}:{}),...(companyLabel?{companyOnDate:companyLabel.label}:{}),...(closedPayrollPeriods.length?{closedPayrollPeriods}:{}),...(payrollEffect?{payrollEffect:recordOnly?{from:payrollEffect.from}:payrollEffect}:{}),...(record.sourceRows?{sourceRows:record.sourceRows}:{}),...(record.companyCode!==undefined?{companyCode:record.companyCode}:{}),eventType:input.kind,effectiveDate:input.effectiveDate,status:'valid',errors:[],warnings:[...(recordOnly?[MOVEMENT_RECORD_ONLY_WARNING]:[]),...adapted.warnings,...organisation.warnings],baselineDate:adapted.baselineDate,before:readable(before,catalogBefore),proposed:{...readable(after,catalogAfter),...extra},scheduled,payrollFlaggedPeriods:'payrollFlaggedPeriods' in result&&Array.isArray(result.payrollFlaggedPeriods)?result.payrollFlaggedPeriods:[]};
 if(rebuild&&behaviour==='confirmation')rebuild.confirmed=true;
 return {view,input,changedFields,references:adapted.references,rawAfter:afterValues,organisationWarnings:organisation.warnings};
}
const ASSIGNMENT_FIELDS=['companyId','departmentId','positionId','businessUnitId','costCenterId','locationId','employmentType'] as const;
/** Board 7117b03e — the assignment writers refuse a change dated before the current (open) assignment record
 * (AssignmentBeforeCurrentStartError, org.ts). Ask the same question before the write: a row whose company or position
 * values differ from the record in force on its date, dated in an earlier company period than the open record that a
 * later movement (or untagged change) started (history before a later Entity Transfer), gets that refusal. Every import row asks to be record-only when it changes nothing (ba3d0460), so
 * the flag is not a reason to skip: the comparison with the dated record is. Bounded reads only. */
async function refuseBeforeCurrentAssignmentTx(tx:Tx,ctx:SessionContext,employmentId:string,input:CreateMovementInput){
 const date=input.effectiveDate;if(String(input.kind)==='hired'||!isCalendarDate(date)||date>todayInKualaLumpur())return;
 const given=input as Partial<Record<(typeof ASSIGNMENT_FIELDS)[number],unknown>>;
 const fields=ASSIGNMENT_FIELDS.filter(field=>typeof given[field]==='string'&&given[field]!=='');
 if(!fields.length)return;
 const [open]=await tx.select({validFrom:assignment.validFrom,companyId:assignment.companyId}).from(assignment)
  .where(and(eq(assignment.employmentId,employmentId),isNull(assignment.validTo),isNull(assignment.supersededAt))).limit(1);
 if(!open||date>=open.validFrom)return;
 const [dated]=await tx.select({companyId:assignment.companyId,departmentId:assignment.departmentId,positionId:assignment.positionId,businessUnitId:assignment.businessUnitId,costCenterId:assignment.costCenterId,locationId:assignment.locationId,employmentType:assignment.employmentType}).from(assignment)
  .where(and(eq(assignment.employmentId,employmentId),isNull(assignment.supersededAt),lte(assignment.validFrom,date),or(isNull(assignment.validTo),gt(assignment.validTo,date)))).limit(1);
 // Only history before a later company change (an Entity Transfer) is refused: a back-dated insert before a later
 // movement in the same company keeps its own owner (inserted in date order, with Remarks).
 if(!dated||!dated.companyId||!open.companyId||dated.companyId===open.companyId)return;
 // A dimension the dated record leaves empty (older records carry no type or cost centre) is not counted as a change.
 if(fields.every(field=>{const value=(dated as Record<string,unknown>)[field];return value===given[field]||(value==null&&field!=='companyId'&&field!=='departmentId'&&field!=='positionId');}))return;
 // A later information correction or mapping is the writers' own case (they place the movement before it, or name
 // the correction): only a later movement or untagged change is refused here, as the save refuses it.
 const source=await blockingAssignmentSourceTx(tx,ctx.tenantId,employmentId,date);
 if(source&&(source.kind==='correction'||source.kind==='mapping'))return;
 throw new AssignmentBeforeCurrentStartError(open.validFrom,date,source);
}
/** Board 0eb763ed — the administrative line in force on `date` for the employee, with the superior's Employee ID and name
 * when the importer may view them (otherwise no name: nothing outside the importer's access is shown). One bounded read. */
async function importSuperiorOnDateTx(tx:Tx,ctx:SessionContext,employmentId:string,date:string,fromRow:boolean):Promise<NonNullable<MovementImportRow['superior']>>{
 const permitted=workforceEmploymentSetPredicate({tenantId:sql`m.tenant_id`,companyId:sql`m.company_id`,voidedAt:sql`m.voided_at`,importPendingAttemptId:sql`m.import_pending_attempt_id`},'view');
 const [line]=await tx.execute<{since:string;name:string|null}>(sql`
  select l.valid_from::text as since,
   case when ${permitted} then concat_ws(' · ',nullif(m.employee_code,''),p.full_name) end as name
  from reporting_line l join employment m on m.id=l.manager_employment_id and m.tenant_id=l.tenant_id join person p on p.id=m.person_id and p.tenant_id=m.tenant_id
  where l.tenant_id=${ctx.tenantId}::uuid and l.subordinate_employment_id=${employmentId}::uuid and l.line_type='administrative' and l.superseded_at is null
   and l.valid_from<=${date}::date and (l.valid_to is null or l.valid_to>${date}::date) and (l.valid_to is null or l.valid_to>l.valid_from)
  order by l.valid_from desc limit 1`);
 return line?{name:line.name,since:line.since,fromRow:fromRow&&line.since===date}:{name:null,since:null,fromRow:false};
}
/** Board 154511c4 — one history row: the Before values fill the period before its date (core/movement-history.ts). */
async function applyHistoryRowTx(tx:Tx,ctx:SessionContext,record:MovementImportRecord,id:string,reads?:MovementChunkReads):Promise<RehearsedRow>{
 const v=await historyValuesTx(tx,ctx,record,id,await historyVersionsTx(tx,id),reads);
 const result=await recordHistoryMovementTx(tx,ctx,{employmentId:id,kind:v.behaviour,typeCode:v.typeCode,effectiveDate:v.effectiveDate,after:v.after,before:v.before,dates:v.dates,pay:v.pay,remarks:record.cells.remarks??null});
 const labels={...v.source,companies:v.source.companies,fields:{...v.source.fields,...Object.fromEntries(Object.entries(v.catalog.fields).map(([key,options])=>[key,[...(v.source.fields[key as MovementFormField]??[]),...(options??[])]]))}} as MovementImportCatalog;
 const view:MovementImportRow={...rowView(record),eventType:v.typeCode,effectiveDate:v.effectiveDate,status:'valid',errors:[],payrollEffect:{historyOnly:true},
  warnings:result.closedPayrollPeriods.length&&!v.fields.includes('companyId')?['history_closed_payroll:'+result.closedPayrollPeriods.join(', ')]:[],
  before:{...readable(v.before as Record<string,string|null>,labels),...Object.fromEntries(Object.entries(v.dates).map(([key,fact])=>[key,fact.before]))},
  proposed:{...readable(v.after as Record<string,string|null>,labels),...Object.fromEntries(Object.entries(v.dates).map(([key,fact])=>[key,fact.after??null]))},history:{from:result.spanFrom,to:result.spanTo}};
 return{view,input:{employmentId:id,kind:v.typeCode,effectiveDate:v.effectiveDate},changedFields:result.fields.map(field=>'history:'+field),references:[],rawAfter:{}};
}
/** `replaced` (board af21d85f, an overwrite only): the employee's rebuilt history, settled once the rows that apply today
 * have been rehearsed and before any row dated later. */
async function rehearseSequenceTx(tx:Tx,ctx:SessionContext,records:MovementImportRecord[],id:string,deadline:number,replaced?:{rebuild:MovementRebuild;settle:(tx:Tx)=>Promise<void>}){
 return rehearseMovementSequenceTx(tx,ctx,async(rehearsalTx,create)=>{
  const rows:RehearsedRow[]=[];let settled=!replaced;const today=todayInKualaLumpur();
  const settle=async()=>{if(!settled){settled=true;await replaced!.settle(rehearsalTx);budget(deadline);}};
  for(const record of sortSequence(records)){budget(deadline);if(recordDay(record)>today)await settle();const next=await applyRowTx(rehearsalTx,ctx,record,id,true,undefined,create,undefined,undefined,replaced?.rebuild);assertSequence(rows,next);rows.push(next);budget(deadline);}
  await settle();
  return rows;
 });
}
/** 646355e5 slice C — one Update or Delete row as applied: the row view, plus what the attempt records for a
 * revert (the movement's recorded values before the correction, and the movement the Update left). */
type CorrectedRow={view:MovementImportRow;references:MovementManagerEvidence[];changedFields:string[];rawAfter:Record<string,string|null>;action:'update'|'delete';originalId:string;originalKind:string;originalDate:string;original:CreateMovementInput|null;replacementId:string|null;closedPayrollPeriods:string[]};
/** Correction refusals as finite row codes. The owner's own sentence travels as the detail. */
function correctionError(error:unknown):never{
 if(error instanceof MovementFieldRuleError)fieldRuleError(error);
 if(error instanceof MovementClosedPayrollAcknowledgementError)throw new Error('closed_payroll_acknowledgement_required:'+error.periods.join(', '));
 if(error instanceof MovementNoChangeError)throw new Error('movement_has_no_changes');
 if(error instanceof MovementNotCorrectableError||error instanceof MovementReasonRequiredError)throw new Error('movement_not_correctable:'+error.message);
 throw error;
}
/**
 * 646355e5 slice C — an Update or Delete row. The Movement Event ID resolves ONLY among this employee's own
 * movements (tenant, company and employee are already fixed by subjectTx); a movement is never matched by
 * employee plus date. Update overlays the filled cells on the movement's recorded values (a blank cell keeps
 * the value) and corrects it through editMovementEventTx, the manual Edit's own path. Delete is the import
 * rollback (reverseMovementForImportTx) with the row's reason. Closed payroll is entered only when the
 * import's confirmation box was ticked; preview passes true so the row can name the closed months.
 */
async function applyCorrectionTx(tx:Tx,ctx:SessionContext,record:MovementImportRecord,employmentId:string,companyId:string,acknowledgeClosedPayroll:boolean):Promise<CorrectedRow>{
 if(record.errors.length)throw new Error(record.errors.join('; '));
 const action=record.action as Exclude<MovementImportAction,'create'>,movementId=record.movementId??'',reason=record.reason?.trim()??'';
 if(!movementId)throw new Error('movement_id_required');if(!reason)throw new Error('reason_required');
 const base=await movementCorrectionBaseTx(tx,ctx,employmentId,movementId);
 if(!base){
  // Another employee's movement in the same company is named as such; anything else is simply unknown.
  const [other]=await tx.select({employmentId:domainEvent.subjectEmploymentId}).from(domainEvent).innerJoin(employment,and(eq(employment.id,domainEvent.subjectEmploymentId),eq(employment.tenantId,domainEvent.tenantId))).where(and(eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.id,movementId),ne(domainEvent.subjectEmploymentId,employmentId),eq(employment.companyId,companyId),sql`app.is_admin_for(${employment.companyId})`)).limit(1);
  throw new Error(other?.employmentId&&await movementCorrectionBaseTx(tx,ctx,other.employmentId,movementId)?'movement_id_other_employee':'movement_id_unknown');
 }
 if(base.kind==='hired')throw new Error('movement_hire_not_supported');
 // Board 8753bcbc — a historical record is deleted in Employment History or by reverting its import, never by a row.
 if('historicalImport'in base)throw new Error('movement_historical_not_supported');
 if(base.reversed)throw new Error('movement_already_rolled_back');
 if(base.status==='superseded')throw new Error('movement_superseded');
 const before={...await movementCurrentStateTx(tx,employmentId),...await lifecycleTx(tx,employmentId)};
 const catalog=await catalogTx(tx,ctx,before.companyId);
 const marker=await movementLedgerMarkerTx(tx,ctx,employmentId);
 let editedHistoryInPlace=false;
 let references:MovementManagerEvidence[]=[],kind=base.kind,effectiveDate=base.effectiveDate,behaviour=base.behaviour;
 try{
  if(action==='delete'){
   // Delete names the movement by id; a filled date or type is a check that it is the one HR meant.
   if(record.cells.effectiveDate&&movementImportDate(record.cells.effectiveDate)!==base.effectiveDate)throw new Error('event_mismatch:effectiveDate');
   if(record.cells.kind&&record.cells.kind!==base.kind&&record.cells.kind!==base.displayKind)throw new Error('event_mismatch:kind');
   await reverseMovementForImportTx(tx,ctx,employmentId,movementId,reason,{acknowledgeClosedPayroll});
  }else if(base.history){
   // Historical updates keep their recorded facts for every omitted workbook cell.
   const day=record.cells.effectiveDate?movementImportDate(record.cells.effectiveDate):base.effectiveDate;if(!day)throw new Error('invalid_effective_date');
   const submitted=historyFieldsOf(record);
   const fields=submitted.filter(field=>(HISTORY_FIELDS as readonly string[]).includes(field));
   const dates:HistoryDateFacts={...base.history.dates};
   for(const field of [...new Set([...submitted,...Object.keys(record.before??{})])]){
    if(!isMovementHistoryDateField(field))continue;
    const prior=record.before?.[field] || dates[field]?.before;
    const next=record.cells[field] || dates[field]?.after;
    const beforeDate=prior&&movementImportDate(prior);
    const afterDate=next&&movementImportDate(next);
    if(!beforeDate||next&&!afterDate)throw new MovementHistoryError('movement_history_fields');
    dates[field]={before:beforeDate,...(afterDate?{after:afterDate}:{})};
   }
   const storedPay=base.history.hasPayEvidence?await readMovementHistoryPayTx(tx,employmentId,base.history.revisionId):undefined;
   if(base.history.hasPayEvidence&&!storedPay)throw new MovementHistoryError('movement_history_pay_scope');
   const pay:HistoryPayFacts={...storedPay};
   for(const field of [...new Set([...submitted,...Object.keys(record.before??{})])]){
    if(!isMovementHistoryPayField(field))continue;
    const prior=record.before?.[field] || pay[field]?.before;
    const next=record.cells[field] || pay[field]?.after;
    if(!prior)throw new MovementHistoryError('movement_history_before_required');
    pay[field]={before:prior,...(next?{after:next}:{})};
   }
   if(submitted.some(field=>!fields.includes(field)&&!isMovementHistoryDateField(field)&&!isMovementHistoryPayField(field)))throw new MovementHistoryError('movement_history_fields');
   const code=record.cells.kind??base.kind;
   const resolve=async(cells:Record<string,string>,company:string)=>{if(!Object.keys(cells).length)return{};const prepared=await inputTx(tx,ctx,{...record,cells:{kind:code,effectiveDate:day,...cells}},employmentId,company,false,undefined,undefined,true);return Object.fromEntries(Object.keys(cells).map(field=>[field,(prepared.input[field as keyof CreateMovementInput] as string|null|undefined)??null]));};
   const afterCells=Object.fromEntries(fields.map(field=>[field,record.cells[field as MovementFormField]!]));
   const beforeCells=Object.fromEntries(Object.entries(record.before??{}).filter(([field,value])=>(HISTORY_FIELDS as readonly string[]).includes(field)&&value.trim()));
   const after={...base.history.after,...await resolve(afterCells,before.companyId)} as HistoryValues;
   const priorCompany=(beforeCells.companyId?undefined:base.history.before.companyId)??before.companyId;
   const was={...base.history.before,...await resolve(beforeCells,priorCompany)} as HistoryValues;
   if(base.behaviour==='entityTransfer'){
    if(code!==base.kind)throw new Error('event_mismatch:kind');
    await editEntityHistoryMovementTx(tx,ctx,{employmentId,movementId,revisionId:base.history.revisionId,
     effectiveDate:day,before:was,dates,pay,expectedAfter:after,remarks:base.recorded.remarks,reason});
    editedHistoryInPlace=true;
   }else{
    await reverseMovementForImportTx(tx,ctx,employmentId,movementId,reason,{acknowledgeClosedPayroll});
    await recordHistoryMovementTx(tx,ctx,{employmentId,kind:base.behaviour??'transfer',typeCode:code,effectiveDate:day,after,before:was,dates,pay,remarks:reason});
   }
   kind=code;effectiveDate=day;
  }else{
   if(!base.input)throw new Error('movement_update_not_supported');
   const prepared=await inputTx(tx,ctx,{...record,cells:{...record.cells,kind:record.cells.kind??base.kind,effectiveDate:record.cells.effectiveDate??base.effectiveDate}},employmentId,before.companyId,base.behaviour==='termination'||base.behaviour==='resignation');
   const provided=Object.fromEntries(Object.entries(prepared.input).filter(([,value])=>value!==undefined)) as Partial<CreateMovementInput>;
   // Before, when filled, is the value the movement recorded (what the Employment History download shows).
   if(record.before&&Object.keys(record.before).length){
    const recorded=Object.fromEntries(Object.entries(base.input).filter(([field])=>!['employmentId','kind','effectiveDate','typeCode'].includes(field)).map(([field,value])=>[field,value==null?null:String(value)]));
    checkBefore(record,recorded,readable(recorded,catalog),catalog);
   }
   // Only a superior HR typed is admitted again (test-record and eligibility rules); a kept one is not re-judged.
   references=(await movementImportRulesTx(tx,ctx,{...record,importVersion:undefined},{...provided,employmentId} as CreateMovementInput,before,prepared.behaviour)).references;
   const destinationFields = new Set<string>(movementFormFields(prepared.behaviour));
   const retained = base.behaviour === prepared.behaviour ? base.input : Object.fromEntries(Object.entries(base.input).filter(([key]) => destinationFields.has(key)));
   const merged={...retained,...provided,employmentId,kind:provided.kind??base.kind,effectiveDate:provided.effectiveDate??base.effectiveDate} as CreateMovementInput;
   kind=merged.kind;effectiveDate=merged.effectiveDate;behaviour=prepared.behaviour;
   await editMovementEventTx(tx,ctx,{...merged,movementId,reason,acknowledgeClosedPayroll});
  }
 }catch(error){correctionError(error);}
 if(!base.history&&behaviour&&(movementNeedsEntitlementReprojection(behaviour)||!!base.behaviour&&movementNeedsEntitlementReprojection(base.behaviour)))await reprojectEntitlementForEmployment(ctx,{employmentId,trigger:'movement_recorded',gradeBefore:{gradeId:before.gradeId},...(action==='update'?{changeEffectiveOn:effectiveDate}:{})},tx);
 // The closed months the owner recorded on the reversal(s) this correction appended (replays included).
 const reversals=await tx.select({payload:domainEvent.payload}).from(domainEvent).where(and(eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.subjectEmploymentId,employmentId),gt(domainEvent.sequence,marker),eq(domainEvent.eventType,'employment.movement.reversed')));
 const closedPayrollPeriods=[...new Set(reversals.flatMap(row=>{const periods=(row.payload as {closedPayrollPeriods?:unknown}|null)?.closedPayrollPeriods;return Array.isArray(periods)?periods.filter((period):period is string=>typeof period==='string'):[];}))].sort();
 let replacementId:string|null=editedHistoryInPlace?movementId:null;
 if(action==='update'&&!editedHistoryInPlace){
  // The corrected movement is the first one the correction recorded; replayed later movements follow it.
  const created=(await movementRowsAfterSequenceTx(tx,ctx,employmentId,marker)).map(row=>row.id);
  if(created.length){const [first]=await tx.select({id:domainEvent.id}).from(domainEvent).where(and(eq(domainEvent.tenantId,ctx.tenantId),inArray(domainEvent.id,created))).orderBy(asc(domainEvent.sequence)).limit(1);replacementId=first?.id??null;}
 }
 const after={...await movementCurrentStateTx(tx,employmentId),...await lifecycleTx(tx,employmentId)};
 const afterValues:Record<string,string|null>=after;
 const changedFields=Object.entries(before).filter(([field,value])=>afterValues[field]!==value).map(([field])=>field);
 const catalogAfter=after.companyId!==before.companyId?await catalogTx(tx,ctx,after.companyId):catalog;
 const organisation=await organisationImportWarningsTx(tx,ctx,{companyId:after.companyId,asOf:effectiveDate,businessUnit:record.cells.businessUnitId??record.ignoredOrganisation?.businessUnit,parentCompany:record.ignoredOrganisation?.parentCompany});
 const view:MovementImportRow={...rowView(record),eventType:kind,effectiveDate,status:'valid',errors:[],warnings:organisation.warnings,before:readable(before,catalog),proposed:readable(after,catalogAfter),...(closedPayrollPeriods.length?{closedPayrollPeriods}:{})};
 return {view,references,changedFields,rawAfter:afterValues,action,originalId:movementId,originalKind:base.kind,originalDate:base.effectiveDate,
  // A history movement's revert is not a forward re-record: no original, so a whole-import revert refuses it.
  original:base.history?null:base.input??base.recorded,replacementId,closedPayrollPeriods};
}
/** Board 0fa3eb53 step 1 — a Hired row as Correct hire details input: its Effective Date is the corrected hire date
 * (hireInformation.hiredOn), each System Field the hire fact of the same name, resolved against the hire company's
 * catalogue exactly as a movement row is (inputTx). A System Field the owner does not correct is refused by name. */
const HIRE_CHANGE_FIELDS=['departmentId','positionId','businessUnitId','locationId','managerEmploymentId'] as const;
/** Board 3d0e6c77 — the cells a Hired row may set (lib/movement-import-rows.ts MOVEMENT_HIRED_FIELDS). */
const MOVEMENT_HIRED_FIELD_SET:ReadonlySet<string>=new Set(MOVEMENT_HIRED_FIELDS);
async function hireCorrectionInputTx(tx:Tx,ctx:SessionContext,record:MovementImportRecord,employmentId:string,hireCompanyId:string,reason:string,current:{hiredOn?:string|null;joinDate?:string|null}={},overwrite=false):Promise<CorrectHireDetailsInput>{
 // Board 3d0e6c77 — a version 6 Hired row: a cell the hire correction cannot set is no change when it repeats the value
 // in force, and refused by name otherwise.
 if(record.wide)record=await wideInForceTx(tx,ctx,record,employmentId,MOVEMENT_HIRED_FIELD_SET,'hired',field=>'movement_hire_field_not_accepted:'+field);
 if(record.errors.length)throw new Error(record.errors.join('; '));
 const effective=movementImportDate(record.cells.effectiveDate??'');if(!effective)throw new Error('invalid_effective_date');
 let hiredOn=effective;
 if(record.wide){
  // Group Join Date (First Hired) is the corrected Group Join Date (blank keeps it). The Hired event is dated by the hire,
  // so the row's Effective Date must be the Join Date or the Group Join Date the correction leaves: never guessed.
  let group=record.hireGroupJoinDate!=null?movementImportDate(record.hireGroupJoinDate):current.hiredOn??null;
  if(!group)throw new Error('invalid_date:hiredOn');
  const join=record.hireJoinDate!=null?movementImportDate(record.hireJoinDate):current.joinDate??null;
  // Board af21d85f — an overwrite's First Hired row starts the whole record: without a Group Join Date its own date is it.
  if(overwrite&&record.hireGroupJoinDate==null&&!(effective===join&&group<=effective))group=effective;
  if(effective!==group&&effective!==join)throw new Error('movement_hire_date_mismatch');
  hiredOn=group;
 }
 const source=await catalogTx(tx,ctx,hireCompanyId);
 const targetCompanyId=record.cells.companyId?lookup(record.cells.companyId,source.companies,'companyId'):hireCompanyId;
 const catalog=targetCompanyId===hireCompanyId?source:await catalogTx(tx,ctx,targetCompanyId);
 const managed=await managedTx(tx),tags=await organisationTagsTx(tx,ctx,{companyId:targetCompanyId,asOf:hiredOn});
 const company=source.companies.find(c=>c.value===targetCompanyId);
 const reference=(field:MovementFormField,raw:string)=>lookup(raw,(catalog.fields[field]??[]).map(option=>({...option,aliases:[...(option.aliases??[]),...(company?[option.label,...option.codes??[],...option.aliases??[]].map(alias=>company.label+' · '+alias):[])]})),field);
 const date=(field:string,raw:string)=>{const value=movementImportDate(raw);if(!value)throw new Error('invalid_date:'+field);return value;};
 const changes:Record<string,string|null>={},information:HireEmploymentInformation={hiredOn},endDates:NonNullable<CorrectHireDetailsInput['endDates']>={};
 if(record.hireJoinDate!=null)information.joinDate=date('joinDate',record.hireJoinDate);
 let basicSalary:number|undefined,paymentMethod:string|null|undefined;
 for(const [key,raw] of Object.entries(record.cells)){
  const field=key as MovementFormField;if(field==='kind'||field==='effectiveDate'||field==='remarks'||raw==null)continue;
  if(field==='companyId')information.companyId=targetCompanyId;
  else if((HIRE_CHANGE_FIELDS as readonly string[]).includes(field)){if(field==='businessUnitId'&&(managed||tags.status!=='legacy'))continue;changes[field]=reference(field,raw);}
  else if(field==='gradeId')information.gradeId=reference(field,raw);
  else if(field==='employmentType'){if(!personnelFormChoices(MOVEMENT_FORM_IDS.employmentType).some(choice=>choice.value===raw))throw new Error('invalid_choice:employmentType');information.employmentType=raw;}
  else if(field==='contractEndDate'||field==='internshipEndDate')endDates[field]=date(field,raw);
  else if(field==='confirmationDate')information.confirmationDate=date(field,raw);
  else if(field in fieldKinds){const options=catalog.fields[field]??[];information[field as keyof typeof fieldKinds]=options.length?lookup(raw,options,field):raw;}
  else if((MOVEMENT_EMPLOYMENT_PERIOD_FIELDS as readonly string[]).includes(field))information[field as MovementEmploymentPeriodField]=raw;
  else if(field==='basicSalary'){if(!/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?$/.test(raw)||!Number.isFinite(Number(raw)))throw new Error('invalid_number:basicSalary');basicSalary=Number(raw);}
  else if(field==='paymentMethod')paymentMethod=raw||null;
  else throw new Error('movement_hire_field_not_accepted:'+field);
 }
 return{employmentId,changes,hireInformation:information,...(basicSalary!==undefined?{basicSalary}:{}),...(paymentMethod!==undefined?{paymentMethod:paymentMethod as CorrectHireDetailsInput['paymentMethod']}:{}),...(Object.keys(endDates).length?{endDates}:{}),...(overwrite?{organisationFollowsCompany:true}:{}),reason};
}
/** A refusal of the hire correction as the Hired row's issue: the owner's own sentence travels as the detail. */
function hireRefusal(error:unknown):Error{
 if(error instanceof MovementReplaceBlocked)return error;
 const text=message(error);
 return new Error(text==='change_refused'||/^[a-z_]+(?::|$)/.test(text)?text:'movement_hire_refused:'+text);
}
type ReplaceOutcome={summary:MovementReplaceSummary;hiredRow:MovementImportRow|null;removal:MovementHistoryRemoval;hireEventId:string|null;hiredOn:string|null;
 /** Board af21d85f — an overwrite only: the record before the removal, and what the rebuilt rows have said so far. */
 baseline?:MovementReplaceBaseline;rebuild?:MovementRebuild;catalog?:MovementImportCatalog;hiredCompanyId?:string;hiredSalaryId?:string};
/** The part of an employee's details a save must reproduce: every present value, the status and the salary's first day. */
const employmentNowDigest=(now:MovementEmploymentNow)=>digest({state:now.state,status:now.status,salaryFrom:now.salaryFrom});
function employmentToday(now:MovementEmploymentNow,catalog:MovementImportCatalog,payVisible:boolean):MovementEmploymentToday{
 const shown=readable(now.state as unknown as Record<string,string|null>,catalog),day=now.record.terminatedOn??now.record.lastWorkingDate,today=todayInKualaLumpur();
 return{company:now.state.companyName,...(payVisible?{basicSalary:now.state.basicSalary??null,currency:now.state.currency??null,basicSalaryFrom:now.salaryFrom,payMode:now.state.payMode??null,rateAmount:now.state.rateAmount??null}:{}),
  status:now.status,department:shown.departmentId??null,position:shown.positionId??null,grade:shown.gradeId??null,superior:shown.managerEmploymentId??null,firstHired:now.hiredOn,confirmationDate:now.confirmationDate,years:serviceYearsAt(now.hiredOn,day&&day<today?day:today)};
}
/** What would change the employee's present pay or status: HR ticks such an employee, nobody else does. */
function replaceDecisions(before:MovementEmploymentNow,after:MovementEmploymentNow):MovementReplaceDecision[]{
 const amount=(now:MovementEmploymentNow)=>JSON.stringify([now.state.basicSalary??null,now.state.currency??null]);
 return[...(amount(before)!==amount(after)?['basicSalary' as const]:[]),...((before.state.payMode??null)!==(after.state.payMode??null)?['payMode' as const]:[]),...((before.state.rateAmount??null)!==(after.state.rateAmount??null)?['rateAmount' as const]:[]),...(before.status!==after.status?['status' as const]:[])];
}
/** The summary an overwrite shows once the rebuilt history is settled: the replaced records and today's details, with every
 * pay figure left out when the viewer may not see this employee's pay (compensation itself is readable by any HR admin). */
async function describeReplacementTx(tx:Tx,ctx:SessionContext,outcome:ReplaceOutcome,now:MovementEmploymentNow):Promise<MovementReplaceSummary>{
 const {baseline,summary}=outcome;if(!baseline||!outcome.catalog)return summary;
 const payVisible=baseline.payVisible,names=await previousCompanyNamesTx(tx,ctx,previousCompanyIds(baseline.previous));
 const pay=payVisible?await previousPayTx(tx,ctx,baseline.previous.records):new Map(),decisions=replaceDecisions(baseline.now,now);
 return{...summary,...(payVisible||!summary.hire?{}:{hire:{...summary.hire,before:withoutPayValues(summary.hire.before),after:withoutPayValues(summary.hire.after),payrollEffect:undefined}}),
  previous:previousRecordViews(baseline.previous,names,pay,movementTypeNames(outcome.catalog)),today:{before:employmentToday(baseline.now,outcome.catalog,payVisible),after:employmentToday(now,outcome.catalog,payVisible)},
  ...(decisions.length?{needsDecision:decisions}:{}),...(payVisible?{}:{payHidden:true as const})};
}
/** The names an organisation gave its movement types; the shipped ones are translated on the page. */
const movementTypeNames=(catalog:MovementImportCatalog)=>new Map(catalog.types.flatMap(type=>type.label?[[type.code,type.label] as const]:[]));
const withoutPayValues=(values:Record<string,string|null>)=>Object.fromEntries(Object.entries(values).filter(([field])=>!isMovementPayField(field)));
/** An overwrite's row for a viewer who may not see this employee's pay: the date its pay applies from stays, no figure does. */
function rowWithoutPay(row:MovementImportRow):MovementImportRow{
 const effect=row.payrollEffect;
 return{...row,...(row.before?{before:withoutPayValues(row.before)}:{}),...(row.proposed?{proposed:withoutPayValues(row.proposed)}:{}),...(effect&&'from' in effect?{payrollEffect:{from:effect.from}}:{}),
  ...(row.warnings?{warnings:row.warnings.filter(warning=>warning!=='salary_rise_over_twenty_percent')}:{})};
}
/** The behaviours that state a confirmation of their own, so the date kept from the original employee import must go. */
const CONFIRMATION_ROWS:ReadonlySet<string>=new Set(['confirmation','probationExtension']);
/**
 * Board 0fa3eb53 step 1 — remove the employee's existing Movement events and correct the hire from the file's Hired row
 * (core/movement-import-replace.ts), in the employee's savepoint; the check and the commit run exactly this. The Hired
 * row's Before and After are the hire as the removal left it and as the correction made it (the same readable values a
 * movement row shows); `hiredOn` is set when the hire changed, for the leave recalculation.
 * Board 3d0e6c77 — `keep` corrects the hire WITHOUT removing anything: a Hired row of an ordinary import updates the
 * first Hired event (Correct hire details' own rule: later events keep what they set themselves; only values they carried
 * over from the hire follow the correction) and never adds a second one.
 *
 * Board af21d85f — an overwrite (`keep` absent) first settles the baseline (movementReplaceBaselineTx: the refusals that need
 * the record as it stands, the replaced records, today's details). When one of the chosen rows is
 * a Confirmation or Probation Extension, or First Hired gives the Confirmation Date, the date left from the original employee
 * import is cleared before the hire is corrected; otherwise it is kept and shown as kept.
 */
async function replaceEmployeeHistoryTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;records:MovementImportRecord[];selection:number[];attemptId:string|null;budget:()=>void;keep?:boolean}):Promise<ReplaceOutcome>{
 // An employee an overwrite can never replace says so first, whatever the file still lacks.
 const baseline=p.keep?undefined:await movementReplaceBaselineTx(tx,ctx,{employmentId:p.employmentId});
 const hiredRecord=replaceAdmission(p.records,p.selection,p.keep===true),chosen=p.records.filter(record=>p.selection.includes(record.row));
 const removal:MovementHistoryRemoval=baseline?await removeMovementHistoryTx(tx,ctx,{employmentId:p.employmentId,attemptId:p.attemptId,plan:baseline.plan,budget:p.budget}):{reversed:[],withdrawn:[],closedPayrollPeriods:[]};
 const summary:MovementReplaceSummary={removed:removal.reversed.length,withdrawn:removal.withdrawn.length,removedEvents:removal.reversed.map(({kind,effectiveDate})=>({kind,effectiveDate})),hire:null,closedPayrollPeriods:removal.closedPayrollPeriods};
 if(!hiredRecord)return{summary,hiredRow:null,removal,hireEventId:null,hiredOn:null};
 const hired=hiredRecord;p.budget();
 const before=await subjectStateTx(tx,p.employmentId),reason=movementReplaceHireReason(p.attemptId,hired.cells.remarks);
 const catalogBefore=await catalogTx(tx,ctx,before.companyId);
 let confirmation:{given:string|null}|null=null;
 if(baseline){
  // A split saved for a company would refuse the file's own Entity Transfer; settleReplacedHistoryTx puts it back.
  await releaseCostAllocationsTx(tx,ctx,p.employmentId,chosen.some(row=>!!row.cells.companyId));
  const behaviours=new Map(catalogBefore.types.map(type=>[type.code,type.behaviour])),given=hired.cells.confirmationDate?movementImportDate(hired.cells.confirmationDate):null;
  if(given||chosen.some(row=>!row.hired&&CONFIRMATION_ROWS.has(behaviours.get(row.cells.kind??'')??'')))confirmation={given};
  if(confirmation)await setReplacedConfirmationTx(tx,ctx,{employmentId:p.employmentId,confirmationDate:null,effectiveDate:baseline.previous.records[0].effectiveDate,reason});
 }
 let corrected:Awaited<ReturnType<typeof correctHireFromImportTx>>,input:CorrectHireDetailsInput;
 try{
  input=await hireCorrectionInputTx(tx,ctx,hired,p.employmentId,before.companyId,reason,before,!!baseline);
  if(confirmation)input={...input,hireInformation:{...input.hireInformation,confirmationDate:confirmation.given,extendedConfirmationDate:null}};
  corrected=await correctHireFromImportTx(tx,ctx,input);
  // What the file leaves blank on First Hired stays as recorded, and the corrected company may not be able to use it.
  if(baseline&&(input.hireInformation?.companyId??before.companyId)!==before.companyId)await assertHireDetailsUsableTx(tx,ctx,p.employmentId);
  if(confirmation)await setReplacedConfirmationTx(tx,ctx,{employmentId:p.employmentId,confirmationDate:confirmation.given,effectiveDate:corrected.hiredOn??before.hiredOn??baseline!.now.hiredOn,reason});
 }catch(error){throw hireRefusal(error);}
 const after=corrected.changed||confirmation?await subjectStateTx(tx,p.employmentId):before;
 const catalogAfter=after.companyId===before.companyId?catalogBefore:await catalogTx(tx,ctx,after.companyId);
 const beforeValues:Record<string,string|null>=before,afterValues:Record<string,string|null>=after;
 const keys=Object.keys(afterValues).filter(key=>key!=='companyName'&&(beforeValues[key]??null)!==(afterValues[key]??null));
 const hiredOn=after.hiredOn??movementImportDate(hired.cells.effectiveDate??'')??'';
 const payrollEffect:MovementImportRow['payrollEffect']|undefined=input.basicSalary!==undefined||input.paymentMethod!==undefined?{from:hiredOn,...(input.basicSalary!==undefined?{basicSalary:baseline?input.basicSalary.toFixed(2):after.basicSalary??input.basicSalary.toFixed(2)}:{}),...(input.paymentMethod!==undefined?{paymentMethod:input.paymentMethod}:{})}:undefined;
 summary.hire={changed:corrected.changed,before:readable(pick(beforeValues,keys),catalogBefore),after:readable(pick(afterValues,keys),catalogAfter),...(payrollEffect?{payrollEffect}:{})};
 summary.closedPayrollPeriods=[...new Set([...removal.closedPayrollPeriods,...corrected.closedPayrollPeriods])].sort();
 if(baseline&&!confirmation){const kept=(afterValues.extendedConfirmationDate??afterValues.confirmationDate)??null;if(kept)summary.confirmationKept=kept;}
 const hiredRow:MovementImportRow={...rowView(hired),...(baseline&&after.companyName?{companyOnDate:after.companyName}:{}),eventType:'hired',effectiveDate:hiredOn,status:'valid',errors:[],before:summary.hire.before,proposed:summary.hire.after,
  ...(payrollEffect?{payrollEffect}:{}),...(corrected.closedPayrollPeriods.length?{closedPayrollPeriods:corrected.closedPayrollPeriods}:{})};
 return{summary,hiredRow,removal,hireEventId:corrected.eventId,hiredOn:corrected.changed?corrected.hiredOn??hiredOn:null,
  // The company before and after an overwrite is the same (settleReplacedHistoryTx), so one catalogue names both sides.
  ...(baseline?{baseline,hiredCompanyId:after.companyId,...(corrected.salaryId?{hiredSalaryId:corrected.salaryId}:{}),rebuild:{confirmed:false,hireMoved:after.hiredOn!==baseline.now.hiredOn},catalog:baseline.now.record.companyId===before.companyId?catalogBefore:baseline.now.record.companyId===after.companyId?catalogAfter:await catalogTx(tx,ctx,baseline.now.record.companyId)}:{})};
}
/** Board 0fa3eb53 step 1 — the replace refusals that come before any removal: Update and Delete rows (the import is
 * about to roll every event back) and more than one Hired movement for one employee. */
function replaceAdmission(records:MovementImportRecord[],selection:number[],keep=false){
 const chosen=records.filter(record=>selection.includes(record.row));
 // Board 3d0e6c77 — a hire correction that removes nothing (`keep`) may sit beside Update and Delete rows.
 if(!keep&&chosen.some(isCorrection))throw new Error('movement_replace_no_corrections');
 const hired=chosen.filter(record=>record.hired);
 if(hired.length>1)throw new Error('movement_hire_duplicate');
 // Board af21d85f — an overwrite needs the complete history: exactly one First Hired row, and nothing dated before it.
 if(!keep){
  if(!hired.length)throw new Error('movement_replace_hire_required');
  const hireDay=recordDay(hired[0]);
  if(chosen.some(record=>!record.hired&&recordDay(record)<hireDay))throw new Error('movement_replace_before_hire:'+hireDay);
 }
 return hired[0]??null;
}
/** The refusals of an overwrite that say something about the whole file, so every row of the employee names them. */
const WHOLE_EMPLOYEE_ISSUES:ReadonlySet<string>=new Set(['movement_replace_no_corrections','movement_hire_duplicate','movement_replace_hire_required']);
/** A chosen employee of an overwrite (or a hire correction) that is left out whole: every chosen row refused, nothing kept. */
function refusedReplacement(error:unknown,employee:MovementImportEmployee,c:{records:MovementImportRecord[];selection:number[]},replace:boolean):MovementImportEmployee{
 const issue=message(error),blocked=error instanceof MovementReplaceBlocked?error.blocked:null,beforeHire=issue.startsWith('movement_replace_before_hire:')?issue.slice('movement_replace_before_hire:'.length):null;
 const named=(record:MovementImportRecord)=>!!blocked||WHOLE_EMPLOYEE_ISSUES.has(issue)||(beforeHire!==null?!record.hired&&recordDay(record)<beforeHire:record.hired===true);
 const rows=c.records.map(record=>!c.selection.includes(record.row)?rowView(record):{...rowView(record),status:'invalid' as const,errors:[...new Set([...record.errors,named(record)?issue:'employee_sequence_invalid'])]});
 return{...employee,fingerprint:null,rows,...(replace?{replace:{removed:0,withdrawn:0,hire:null,closedPayrollPeriods:[],blocked:blocked??{reason:'refused' as const,detail:issue}}}:{})};
}
class PreviewRollback extends Error{constructor(readonly employee:MovementImportEmployee){super('movement_preview_rollback');}}
/** The employee a group of records names: its company (per record, or the legacy single company) and code. */
function employeeFor(key:string,records:MovementImportRecord[],fallbackCompanyId:string|undefined,names:Map<string,string>){
 const first=records[0],perRow=first.companyCode!==undefined,companyId=perRow?first.companyId:fallbackCompanyId;
 const employee:MovementImportEmployee={employeeCode:first.employeeCode,employmentId:null,name:null,rows:employeeOrder(records).map(rowView),fingerprint:null,...(perRow?{key,companyId:companyId??null,companyName:companyId?names.get(companyId)??null:null}:{})};
 return{employee,companyId};
}
/** What a check settles before its first employee transaction: the file's inputs and the employees in file order with
 * their companies resolved. The background check (core/movement-import-check-worker.ts) starts from this. */
export async function planMovementCheck(ctx:SessionContext,p:{records:MovementImportRecord[];sourceHash:string;catalogueHash:string;replaceHistory?:boolean}){
 assertAdmin(ctx);const parsed={records:p.records,fileErrors:movementRecordLimits(p.records)};const selection=selectionFor(parsed.records,undefined);const inputHash=movementInputHash({csv:'',records:p.records,sourceHash:p.sourceHash,replaceHistory:p.replaceHistory});
 if(parsed.fileErrors.length)return{inputHash,selection,fileErrors:parsed.fileErrors,names:[] as [string,string][],groups:[] as {key:string;records:MovementImportRecord[]}[]};
 const {records:resolved,names}=await resolveRecordCompanies(ctx,parsed.records);
 return{inputHash,selection,fileErrors:parsed.fileErrors,names:[...names],groups:[...groupsFor(resolved)].map(([key,records])=>({key,records}))};
}
/** A check's employee whose company could not be resolved: its chosen rows refused, no transaction (null otherwise). */
export function movementUncheckedEmployee(c:{key:string;records:MovementImportRecord[];selection:number[];names:Map<string,string>}):MovementImportEmployee|null{
 const start=employeeFor(c.key,c.records,undefined,c.names);if(start.companyId)return null;
 return{...start.employee,rows:start.employee.rows.map(row=>c.selection.includes(row.row)?{...row,status:'invalid',errors:row.errors.length?row.errors:['company_not_available']}:row)};
}
/** A check's employee that kept meeting transient refusals: every chosen row refused as a refused database change. */
export function movementCheckRefusedEmployee(c:{key:string;records:MovementImportRecord[];selection:number[];names:Map<string,string>}):MovementImportEmployee{
 const start=employeeFor(c.key,c.records,undefined,c.names);
 return{...start.employee,fingerprint:null,rows:start.employee.rows.map(row=>c.selection.includes(row.row)?{...row,status:'invalid',errors:['change_refused']}:row)};
}
/** The check's totals, as previewMovementImport counts them. */
export function movementCheckCounts(preview:MovementImportPreview){
 let valid=0,excluded=0;for(const employee of preview.employees)for(const row of employee.rows){if(row.status==='valid')valid++;else excluded++;}
 return{...preview,valid,excluded};
}
export async function previewMovementImport(ctx:SessionContext,p:{companyId?:string;csv:string;selection?:number[];records?:MovementImportRecord[];sourceHash?:string;catalogueHash?:string;replaceHistory?:boolean}):Promise<MovementImportPreview>{
 assertAdmin(ctx);const parsed=p.records?{records:p.records,fileErrors:movementRecordLimits(p.records)}:parseMovementImport(p.csv);const selection=selectionFor(parsed.records,p.selection);const inputHash=movementInputHash(p);
 const replace=p.replaceHistory===true;
 const result:MovementImportPreview={inputHash,selection,fileErrors:parsed.fileErrors,employees:[],excluded:0,valid:0,...(replace?{replaceHistory:true as const}:{})};if(parsed.fileErrors.length)return result;
 const deadline=Date.now()+MOVEMENT_IMPORT_LIMITS.requestMs;
 const {records:resolved,names}=await resolveRecordCompanies(ctx,parsed.records);
 for(const [key,records] of groupsFor(resolved)){
  budget(deadline);const code=records[0].employeeCode,start=employeeFor(key,records,p.companyId,names),companyId=start.companyId;let employee=start.employee;
  if(!companyId){employee={...employee,rows:employee.rows.map(row=>selection.includes(row.row)?{...row,status:'invalid',errors:row.errors.length?row.errors:['company_not_available']}:row)};result.employees.push(employee);continue;}
  const held={employee};
  try{
   await withTenant(ctx,async tx=>{
    // Exclusive on purpose (reviewed 12 November 2026, SCALE rule 1): this check is not a read. It rehearses the real
    // movement writers in rolled-back savepoints, and rehearseMovementSequenceTx and the owners it composes take the
    // exclusive lock themselves; rehearsal and commit must hold the same mode (ADR 2026-11-10 movement import job).
    await limits(tx);await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
    // Throwing is mandatory even after successful rehearsal. withTenant never observes success.
    throw new PreviewRollback(await checkEmployeeTx(tx,ctx,{employee,companyId,code,records,selection,inputHash,catalogueHash:p.catalogueHash,deadline,replaceHistory:replace},held));
   });
  }catch(error){
   employee=checkedEmployee(error,held.employee,selection);
  }
  result.employees.push(employee);
 }
 for(const employee of result.employees)for(const row of employee.rows)row.status==='valid'?result.valid++:result.excluded++;
 return result;
}
/** One employee of a check as the check reports it: the rolled-back rehearsal's employee, or every chosen row refused
 * with the error's finite code. */
function checkedEmployee(error:unknown,employee:MovementImportEmployee,selection:number[]):MovementImportEmployee{
 if(error instanceof PreviewRollback)return error.employee;
 return{...employee,fingerprint:null,rows:employee.rows.map(row=>selection.includes(row.row)?{...row,status:'invalid',errors:[message(error)]}:row)};
}
type MovementCheckEmployee={employee:MovementImportEmployee;companyId:string;code:string;records:MovementImportRecord[];selection:number[];inputHash:string;catalogueHash?:string;deadline:number;replaceHistory?:boolean};
/**
 * One employee of a check, after the session limits and the Access lock: the subject, its fingerprint and every row
 * rehearsed in order, each in its own savepoint (a refused row leaves the others' effects in place, as before). The
 * caller rolls the whole transaction or savepoint back. `held.employee` names the employee once it is resolved.
 * `reads` (the background check) shares the chunk's reads; an employee with Update or Delete rows, or the actor's own
 * employment, is checked without them, exactly as the synchronous check reads.
 */
async function checkEmployeeTx(tx:Tx,ctx:SessionContext,c:MovementCheckEmployee,held:{employee:MovementImportEmployee},chunk?:MovementChunkReads):Promise<MovementImportEmployee>{
 const {companyId,code,selection,inputHash,deadline}=c;let employee=c.employee;held.employee=employee;
 // Board 0fa3eb53 step 1 — a replace check removes the employee's events first: it writes beyond what the chunk's
 // shared reads describe, so it reads for itself, as an employee with Update or Delete rows does.
 const replace=c.replaceHistory===true,records=c.records.filter(record=>!record.hired);
 // Board 3d0e6c77 — a chosen Hired row of an ordinary check corrects the hire first (nothing is removed).
 const correctHire=!replace&&c.records.some(record=>record.hired&&selection.includes(record.row));
 let reads=chunk&&!records.some(isCorrection)&&!replace&&!correctHire?forkReads(chunk):undefined;
 const employeeDeadline=Math.min(deadline,Date.now()+MOVEMENT_IMPORT_LIMITS.employeeMs);await lockMovementImportReferenceAdmissionTx(tx,ctx.tenantId);await lockMovementTypeCatalogueTx(tx,ctx.tenantId);await assertCompany(tx,ctx,companyId,reads);if(c.catalogueHash&&digest({version:2,types:(await catalogTx(tx,ctx,companyId,reads)).types})!==c.catalogueHash)throw new Error('workbook_catalogue_changed');
 const subject=await subjectTx(tx,ctx,companyId,code,records);
 if(reads&&await actorsOwnEmploymentTx(tx,ctx,reads,subject.personId))reads=undefined;
 employee={...employee,employmentId:subject.id,name:subject.name,fingerprint:await fingerprintTx(tx,ctx,subject.id,companyId,inputHash,selection,c.records,employeeDeadline,[],reads)};held.employee=employee;
 if(reads)reads.state=null;
 const baseFingerprint=employee.fingerprint;const rows:MovementImportRow[]=[];const previous:RehearsedRow[]=[];const corrected:CorrectedRow[]=[];
 // Board 0fa3eb53 step 1 — Hired rows. Without replaceHistory each is refused with the pointer to Correct hire details.
 // With it, the employee's events are removed and the hire corrected (replaceEmployeeHistoryTx) before any other row is
 // checked, so every row is checked against the state the import will meet; an employee that cannot be replaced is
 // refused whole, with the reason, and is not changed.
 // Board 3d0e6c77 — without replaceHistory a chosen Hired row now corrects the first hire WITHOUT removing anything
 // (replaceEmployeeHistoryTx with `keep`), before the employee's other rows, so they are checked against the corrected
 // hire; at most one Hired row per employee (movement_hire_duplicate).
 const hiredRows=c.records.filter(record=>record.hired);
 let replaced:ReplaceOutcome|null=null;
 if(!replace&&!correctHire)for(const record of hiredRows)rows.push(rowView(record));
 if(replace||correctHire){
  try{replaced=await tx.transaction(replaceTx=>replaceEmployeeHistoryTx(replaceTx,ctx,{employmentId:subject.id,records:c.records,selection,attemptId:null,budget:()=>budget(employeeDeadline),keep:!replace}));}
  catch(error){
   // A database refusal (a lock or serialization conflict among them) is the caller's to retry or report, as before.
   if(!(error instanceof Error)||['code','query','params','cause'].some(key=>key in error))throw error;
   return refusedReplacement(error,employee,c,replace);
  }
  if(replaced.hiredRow)rows.push(replaced.hiredRow);
  for(const record of hiredRows)if(!selection.includes(record.row))rows.push(rowView(record));
 }
 // Board 154511c4 — the new rows are classified once the corrections have acted (history newest first).
 let ordered=employeeOrder(records),classified=false;
 // Board af21d85f — an overwrite is settled once: after the last row that applies today, before any row dated later.
 const settled:{today:MovementEmploymentNow|null}={today:null};
 const settle=async(tx:Tx)=>{if(!replaced?.baseline||settled.today||rows.some(row=>row.status==='invalid'))return;settled.today=await settleReplacedHistoryTx(tx,ctx,{employmentId:subject.id,baseline:replaced.baseline});budget(employeeDeadline);};
 const checkRows=async(tx:Tx,create?:MovementSequenceCreate)=>{
 for(let index=0;index<ordered.length;index++){
  const record=ordered[index];
  budget(employeeDeadline);
  if(!classified&&!isCorrection(record)){
   classified=true;
   const fresh=await classifyHistoryTx(tx,ctx,ordered.slice(index).filter(row=>selection.includes(row.row)),subject.id);
   const flags=new Map(fresh.map(row=>[row.row,row.history===true]));
   ordered=[...ordered.slice(0,index),...sortSequence(ordered.slice(index).map(row=>flags.get(row.row)?{...row,history:true}:row))];
   index--;continue;
  }
  if(!selection.includes(record.row)){rows.push(rowView(record));continue;}
  if(replace&&recordDay(record)>todayInKualaLumpur())await settle(tx);
  if(isCorrection(record)){
   try{const next=await tx.transaction(rowTx=>applyCorrectionTx(rowTx,ctx,record,subject.id,companyId,true));corrected.push(next);rows.push(next.view);}
   catch(error){rows.push({...rowView(record),status:'invalid',errors:[message(error)]});}
   budget(employeeDeadline);continue;
  }
  // A row's reads change with its writes; they are kept only when its savepoint commits.
  const own=reads?forkReads(reads):undefined;
  try{const next=await tx.transaction(async rowTx=>{const value=await applyRowTx(rowTx,ctx,{...record,acknowledgeClosedPayroll:true},subject.id,true,undefined,create,undefined,own,replaced?.rebuild);assertSequence(previous,value);return value;});previous.push(next);rows.push(next.view);if(reads&&own)adoptReads(reads,own);}
  catch(error){rows.push({...rowView(record),status:'invalid',errors:[message(error)]});}
  budget(employeeDeadline);
 }
 await settle(tx);
 };
 const hasFuture=records.some(record=>selection.includes(record.row)&&!isCorrection(record)&&recordDay(record)>todayInKualaLumpur());
 if(hasFuture){
  try{await rehearseMovementSequenceTx(tx,ctx,(shadow,create)=>checkRows(shadow,create));}
  catch(error){if(error instanceof MovementReplaceBlocked)return refusedReplacement(error,employee,c,replace);if(!rows.some(row=>row.status==='invalid'))throw error;}
 }else{
  try{await checkRows(tx);}
  catch(error){if(error instanceof MovementReplaceBlocked)return refusedReplacement(error,employee,c,replace);throw error;}
 }
 const invalid=rows.some(row=>row.status==='invalid');
 if(invalid)for(const row of rows)if(row.status==='valid'){row.status='invalid';row.errors.push('employee_sequence_invalid');}
 const references=[...corrected.flatMap(row=>row.references),...previous.flatMap(row=>row.references)];
 const today=settled.today;
 // Board 0fa3eb53 step 1 — a replace check binds its mode into the employee's reviewed fingerprint: a commit that would
 // not replace (or would) can never match it.
 employee={...employee,fingerprint:invalid?null:digest({base:baseFingerprint,references,...(replace?{replace:true,...(today?{today:employmentNowDigest(today)}:{})}:{})}),...(replaced&&replace?{replace:!invalid&&today?await describeReplacementTx(tx,ctx,replaced,today):replaced.summary}:{})};
 if(!replaced?.baseline)return{...employee,rows};
 const names=movementTypeNames(replaced.catalog??await catalogTx(tx,ctx,companyId)),named=rows.map(row=>names.has(row.eventType)?{...row,typeLabel:names.get(row.eventType)!}:row);
 return{...employee,rows:replaced.baseline.payVisible?named:named.map(rowWithoutPay)};
}
/** The background check's employee (core/movement-import-check-worker.ts): one employee of `previewMovementImport`,
 * in a savepoint of the chunk that always rolls back, with the chunk's reads. A transient database refusal is thrown
 * for the kernel to retry; any other refusal is the employee's refused rows, as the synchronous check reports it. */
export async function checkMovementEmployeeTx(tx:Tx,ctx:SessionContext,c:{key:string;records:MovementImportRecord[];selection:number[];inputHash:string;catalogueHash?:string;names:Map<string,string>;replaceHistory?:boolean},reads:MovementChunkReads,isTransient:(error:unknown)=>boolean):Promise<MovementImportEmployee>{
 const start=employeeFor(c.key,c.records,undefined,c.names),companyId=start.companyId;const held={employee:start.employee};
 if(!companyId)return movementUncheckedEmployee(c)!;
 try{
  await tx.transaction(async check=>{throw new PreviewRollback(await checkEmployeeTx(check,ctx,{employee:start.employee,companyId,code:c.records[0].employeeCode,records:c.records,selection:c.selection,inputHash:c.inputHash,catalogueHash:c.catalogueHash,deadline:Number.POSITIVE_INFINITY,replaceHistory:c.replaceHistory===true},held,reads));});
  throw new Error('movement_check_did_not_rollback');
 }catch(error){
  if(!(error instanceof PreviewRollback)&&isTransient(error))throw error;
  return checkedEmployee(error,held.employee,c.selection);
 }
}
/** ac6645ec — with `attemptId`, every movement an employee's transaction creates is recorded as an import
 * history item (its movement id, the values before and after) in that SAME transaction. */
export type MovementCommitHistory={attemptId:string};
export type MovementCommitInput={companyId?:string;csv:string;selection:number[];inputHash:string;fingerprints:Record<string,string>;acknowledgeExcluded:boolean;records?:MovementImportRecord[];sourceHash?:string;catalogueHash?:string;history?:MovementCommitHistory;acknowledgeClosedPayroll?:boolean;
 /** Board 0fa3eb53 step 1 — remove each employee's existing Movement events first. Only ever taken from the attempt's
  *  sealed plan (core/movement-import-history.ts movementConfirmCommitInput), never from the browser at apply time;
  *  it is part of the input hash and of every employee's reviewed fingerprint. */
 replaceHistory?:boolean};
/** The reviewed input's hash. `replaceHistory` and `historicalRecords` are bound only when set, so every other check's
 * hash is unchanged. An ordinary commit (planMovementCommit) has no historicalRecords, so the hash of an attempt checked
 * as historical records never matches one: it is refused as changed, never saved as an ordinary import. */
export function movementInputHash(p:{companyId?:string;csv:string;records?:MovementImportRecord[];sourceHash?:string;replaceHistory?:boolean;historicalRecords?:boolean}){
 return digest({companyId:p.companyId,csv:p.csv,records:p.records,sourceHash:p.sourceHash,...(p.replaceHistory===true?{replaceHistory:true}:{}),...(p.historicalRecords===true?{historicalRecords:true}:{})});
}
/** Everything a commit settles before its first employee transaction: the checked selection and the employees in
 * file order, each with every record of that employee (companies already resolved). The synchronous commit and
 * the background job (core/movement-import-worker.ts) start from this, so both refuse the same inputs. */
export type MovementCommitPlan={total:number;selection:number[];names:[string,string][];groups:{key:string;records:MovementImportRecord[]}[]};
export async function planMovementCommit(ctx:SessionContext,p:MovementCommitInput):Promise<MovementCommitPlan>{
 assertAdmin(ctx);const parsed=p.records?{records:p.records,fileErrors:movementRecordLimits(p.records)}:parseMovementImport(p.csv);if(parsed.fileErrors.length)throw new Error(parsed.fileErrors.join('; '));const selection=selectionFor(parsed.records,p.selection);
 if(!selection.length)throw new Error('select_valid_rows');const inputHash=movementInputHash(p);if(inputHash!==p.inputHash)throw new Error('preview_changed');
 if(selection.length!==parsed.records.length&&p.acknowledgeExcluded!==true)throw new Error('confirm_excluded_rows');
 const {records:resolved,names}=await resolveRecordCompanies(ctx,parsed.records);
 for(const records of groupsFor(resolved).values()){const picked=records.filter(r=>selection.includes(r.row)).length;if(picked&&picked!==records.length)throw new Error('whole_employee_selection_required');}
 return{total:parsed.records.length,selection,names:[...names],groups:[...groupsFor(resolved)].map(([key,records])=>({key,records}))};
}
/** One employee of a commit plan, as the commit loop handles it. */
export type MovementCommitEmployee={key:string;records:MovementImportRecord[];companyId?:string;names:Map<string,string>;selection:number[];inputHash:string;fingerprints:Record<string,string>;catalogueHash?:string;history?:MovementCommitHistory;acknowledgeClosedPayroll?:boolean;batchId:string;replaceHistory?:boolean};
/** `path` (background job only): whether the lean single pass or the reference body decided the employee. */
export type MovementEmployeeOutcome={employee:MovementImportEmployee;status:'excluded'|'imported'|'failed';count:number;path?:'lean'|'reference'};
/** An employee whose file rows were all left out: its rows as read, nothing written. Null when rows were chosen. */
export function movementExcludedEmployee(c:Pick<MovementCommitEmployee,'key'|'records'|'companyId'|'names'|'selection'>):MovementImportEmployee|null{
 const start=employeeFor(c.key,c.records,c.companyId,c.names);
 return c.records.some(row=>c.selection.includes(row.row))?null:{...start.employee,rows:c.records.map(rowView)};
}
/** The session limits and the Access lock every employee transaction of a commit starts with (the background job
 * takes them once per chunk transaction, before its employees). */
export async function beginMovementCommitTx(tx:Tx,ctx:SessionContext){await limits(tx);await lockAccessConfigurationWriteTx(tx,ctx.tenantId);}
/**
 * A background chunk's start for the lean commit and check: the same session limits and locks each employee
 * transaction takes, in the same order (Access, reference admission, the shared type catalogue, the workforce writer
 * lock, leave-dependency configuration), all in the chunk's own transaction so that an employee's savepoint rolling
 * back never releases them, and the reads its employees share while they are held.
 */
export async function beginMovementChunkTx(tx:Tx,ctx:SessionContext):Promise<MovementChunkReads>{
 await beginMovementCommitTx(tx,ctx);
 await lockMovementImportReferenceAdmissionTx(tx,ctx.tenantId);await lockMovementTypeCatalogueTx(tx,ctx.tenantId);
 await tx.execute(sql`select app.access_configuration_write_lock()`);await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
 return newMovementChunkReads();
}
/**
 * One employee's movements, all or nothing, as the synchronous commit applies them. `run` opens the employee's
 * own atomic unit (its transaction, or a savepoint inside a background chunk that already holds the session limits
 * and the Access lock) and passes the body to it. A refusal becomes the employee's failed rows; `rethrow` lets the
 * caller keep a transient database refusal for a retry instead.
 */
export async function commitMovementEmployee(ctx:SessionContext,c:MovementCommitEmployee,deadline:number,run:(body:(tx:Tx)=>Promise<MovementImportEmployee>)=>Promise<MovementImportEmployee>,rethrow?:(error:unknown)=>boolean,reads?:MovementChunkReads):Promise<MovementEmployeeOutcome>{
 const code=c.records[0].employeeCode,start=employeeFor(c.key,c.records,c.companyId,c.names),companyId=start.companyId,selection=c.selection;
 const chosen=sortSequence(c.records.filter(row=>selection.includes(row.row)));if(!chosen.length)return{employee:{...start.employee,rows:c.records.map(rowView)},status:'excluded',count:0};
 const held:{employee:MovementImportEmployee;path?:'lean'|'reference'}={employee:start.employee};
 try{
  budget(deadline);if(!companyId)throw new Error('company_not_available');
  const e={code,companyId,chosen,deadline,held};
  const employee=await run(tx=>reads?commitEmployeeLeanOrReferenceTx(tx,ctx,c,e,reads):commitEmployeeTx(tx,ctx,c,e));
  return{employee,status:'imported',count:chosen.length,...(held.path?{path:held.path}:{})};
 }catch(error){
  if(rethrow?.(error))throw error;
  const employee=held.employee;
  return{employee:{...employee,rows:employee.rows.map(row=>selection.includes(row.row)?{...row,status:'failed',errors:[message(error)]}:row)},status:'failed',count:chosen.length,...(held.path?{path:held.path}:{})};
 }
}
/** An employee whose commit never ran to an outcome (a background step that kept meeting transient refusals):
 * reported exactly as a refused database change of that employee's transaction. */
export function movementRefusedEmployee(c:Pick<MovementCommitEmployee,'key'|'records'|'companyId'|'names'|'selection'>):MovementEmployeeOutcome{
 const start=employeeFor(c.key,c.records,c.companyId,c.names),count=c.records.filter(row=>c.selection.includes(row.row)).length;
 return{employee:{...start.employee,rows:start.employee.rows.map(row=>c.selection.includes(row.row)?{...row,status:'failed',errors:['change_refused']}:row)},status:'failed',count};
}
/** By-event-type counts of a finished commit, in event type order. */
export function movementCommitCounts(employees:MovementImportEmployee[]):MovementImportResult['byEventType']{
 const counts=new Map<string,{eventType:string;imported:number;failed:number;excluded:number}>();
 for(const employee of employees)for(const row of employee.rows){const count=counts.get(row.eventType)??{eventType:row.eventType,imported:0,failed:0,excluded:0};row.status==='imported'?count.imported++:row.status==='failed'?count.failed++:count.excluded++;counts.set(row.eventType,count);}
 return [...counts.values()].sort((a,b)=>a.eventType.localeCompare(b.eventType));
}
/** 646355e5 slice C — `acknowledgeClosedPayroll` is the import's confirmation box. Without it, an Update or
 * Delete row behind closed payroll fails its employee with the closed-payroll message. */
export async function commitMovementImport(ctx:SessionContext,p:MovementCommitInput):Promise<MovementImportResult>{
 const plan=await planMovementCommit(ctx,p),selection=plan.selection,names=new Map(plan.names);
 const result:MovementImportResult={employees:[],imported:0,failed:0,excluded:plan.total-selection.length,byEventType:[],batchId:p.history?.attemptId??randomUUID(),...(p.history?{attemptId:p.history.attemptId}:{})};const deadline=Date.now()+MOVEMENT_IMPORT_LIMITS.requestMs;
 for(const {key,records} of plan.groups){
  const outcome=await commitMovementEmployee(ctx,{key,records,companyId:p.companyId,names,selection,inputHash:p.inputHash,fingerprints:p.fingerprints,catalogueHash:p.catalogueHash,history:p.history,acknowledgeClosedPayroll:p.acknowledgeClosedPayroll,batchId:result.batchId!,replaceHistory:p.replaceHistory===true},deadline,
   body=>withTenant(ctx,async tx=>{await beginMovementCommitTx(tx,ctx);return body(tx);}));
  if(outcome.status==='imported')result.imported+=outcome.count;else if(outcome.status==='failed')result.failed+=outcome.count;
  result.employees.push(outcome.employee);
 }
 result.byEventType=movementCommitCounts(result.employees);return result;
}
/** The body of one employee's commit transaction (after the session limits and the Access lock). `held.employee`
 * names the employee as soon as it is resolved, so a later refusal still reports who it was. */
async function commitEmployeeTx(tx:Tx,ctx:SessionContext,p:MovementCommitEmployee,e:{code:string;companyId:string;chosen:MovementImportRecord[];deadline:number;held:{employee:MovementImportEmployee}}):Promise<MovementImportEmployee>{return profileFollowScope(()=>commitEmployeeRowsTx(tx,ctx,p,e));}
async function commitEmployeeRowsTx(tx:Tx,ctx:SessionContext,p:MovementCommitEmployee,e:{code:string;companyId:string;chosen:MovementImportRecord[];deadline:number;held:{employee:MovementImportEmployee}}):Promise<MovementImportEmployee>{
 const {key,records,selection,inputHash}=p,{code,companyId,chosen,deadline}=e;const result={batchId:p.batchId};
 let employee=e.held.employee;
    const employeeDeadline=Math.min(deadline,Date.now()+MOVEMENT_IMPORT_LIMITS.employeeMs);await lockMovementImportReferenceAdmissionTx(tx,ctx.tenantId);await lockMovementTypeCatalogueTx(tx,ctx.tenantId);await assertCompany(tx,ctx,companyId);const catalog=await catalogTx(tx,ctx,companyId);if(p.catalogueHash&&digest({version:2,types:catalog.types})!==p.catalogueHash)throw new Error('workbook_catalogue_changed');const subject=await subjectTx(tx,ctx,companyId,code,records);
    employee={...employee,employmentId:subject.id,name:subject.name};e.held.employee=employee;
    const followProfile=await beginProfileFollowTx(tx,ctx,subject.id);
    const fingerprint=await fingerprintTx(tx,ctx,subject.id,companyId,inputHash,selection,records,employeeDeadline);
    // Board 0fa3eb53 step 1 — remove the employee's existing Movement events and correct the hire first, in this
    // employee's savepoint, exactly as the check did; a refusal fails this employee only and leaves it unchanged.
    const replace=p.replaceHistory===true,attemptId=p.history?.attemptId??p.batchId;
    let replaced:ReplaceOutcome|null=null;
    // Board 3d0e6c77 — a chosen Hired row of an ordinary import corrects the first hire here too, removing nothing.
    const correctHire=!replace&&records.some(row=>row.hired&&selection.includes(row.row));
    if(replace||correctHire){
     await tx.execute(sql`select app.access_configuration_write_lock()`);await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
     replaced=await tx.transaction(replaceTx=>replaceEmployeeHistoryTx(replaceTx,ctx,{employmentId:subject.id,records,selection,attemptId,budget:()=>budget(employeeDeadline),keep:!replace}));
     // Closed payroll the removal or the hire correction reaches is confirmed at save as at the check: a month that
     // closed after the check fails this employee (its removal and hire correction roll back) until it is confirmed.
     if(replaced.summary.closedPayrollPeriods.length&&p.acknowledgeClosedPayroll!==true)throw new Error('closed_payroll_acknowledgement_required:'+replaced.summary.closedPayrollPeriods.join(', '));
    }
    // Corrections act on recorded movements first, under the same lock order the create rehearsal takes.
    const corrections=employeeOrder(records).filter(isCorrection),corrected:CorrectedRow[]=[];
    if(corrections.length){
     await tx.execute(sql`select app.access_configuration_write_lock()`);await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
     for(const record of corrections){budget(employeeDeadline);corrected.push(await applyCorrectionTx(tx,ctx,record,subject.id,companyId,p.acknowledgeClosedPayroll===true));}
    }
    const settled=corrected.length||replaced?await fingerprintTx(tx,ctx,subject.id,companyId,inputHash,selection,records,employeeDeadline):fingerprint;
    const flags=new Map((await classifyHistoryTx(tx,ctx,records.filter(row=>!isCorrection(row)&&!row.hired&&selection.includes(row.row)),subject.id)).map(row=>[row.row,row.history===true]));
    const creates=records.filter(row=>!isCorrection(row)&&!row.hired).map(row=>({...(flags.get(row.row)?{...row,history:true}:row),acknowledgeClosedPayroll:p.acknowledgeClosedPayroll===true}));
    // Board af21d85f — the details today after the rebuilt history are part of what was checked: the rehearsal's must equal
    // the check's (the reviewed fingerprint), and the saved ones must equal the rehearsal's.
    const baseline=replaced?.baseline,rebuild=replaced?.rebuild,settleToday=(settleTx:Tx)=>settleReplacedHistoryTx(settleTx,ctx,{employmentId:subject.id,baseline:baseline!});
    const rehearsedToday:{now:MovementEmploymentNow|null}={now:null};let saved:MovementEmploymentNow|null=null;
    const rehearsed=await rehearseSequenceTx(tx,ctx,creates,subject.id,employeeDeadline,baseline&&rebuild?{rebuild,settle:async shadow=>{rehearsedToday.now=await settleToday(shadow);}}:undefined);
    const expected=rehearsedToday.now,nowDigest=(now:MovementEmploymentNow|null)=>now?employmentNowDigest(now):null;
    const combined=digest({base:fingerprint,references:[...corrected.flatMap(row=>row.references),...rehearsed.value.flatMap(row=>row.references)],...(replace?{replace:true,...(expected?{today:nowDigest(expected)}:{})}:{})});
    if(!p.fingerprints||p.fingerprints[key]!==combined)throw new Error('preview_stale_revalidate');
    if(await fingerprintTx(tx,ctx,subject.id,companyId,inputHash,selection,records,employeeDeadline)!==settled)throw new Error('preview_stale_revalidate');
    const rows:MovementImportRow[]=[...(replaced?.hiredRow?[{...replaced.hiredRow,status:'imported' as const}]:[]),...corrected.map(row=>({...row.view,status:'imported' as const}))],applied:{record:MovementImportRecord;plan:RehearsedRow;row:RehearsedRow;movementIds:string[]}[]=[];
    for(const record of sortSequence(creates)){
     if(!selection.includes(record.row)){rows.push(rowView(record));continue;}
     budget(employeeDeadline);const plan=rehearsed.value.find(row=>row.view.row===record.row);if(!plan)throw new Error('movement_sequence_changed');
     if(baseline&&!saved&&recordDay(record)>todayInKualaLumpur())saved=await settleToday(tx);
     const marker=p.history?await movementLedgerMarkerTx(tx,ctx,subject.id):0;
     const row=await applyRowTx(tx,ctx,record,subject.id,false,plan.input,rehearsed.replay,plan);rows.push({...plan.view,status:'imported',scheduled:row.view.scheduled,payrollFlaggedPeriods:row.view.payrollFlaggedPeriods});budget(employeeDeadline);
     if(p.history)applied.push({record,plan,row,movementIds:(await movementRowsAfterSequenceTx(tx,ctx,subject.id,marker)).map(created=>created.id)});
    }
    if(baseline){saved??=await settleToday(tx);if(nowDigest(saved)!==nowDigest(expected))throw new Error('preview_stale_revalidate');}
    if(replaced){
     // The leave entitlement follows the corrected hire, as Correct hire details' own action recalculates it.
     if(replaced.hiredOn)await reprojectEntitlementForEmployment(ctx,{employmentId:subject.id,trigger:'hire_corrected',changeEffectiveOn:replaced.hiredOn},tx);
     if(replace)await recordMovementHistoryReplacedTx(tx,ctx,{employmentId:subject.id,attemptId,removal:replaced.removal,hireCorrectionEventId:replaced.hireEventId,created:creates.filter(row=>selection.includes(row.row)).length});
    }
    if(p.history){
     const labels=new Map(catalog.types.map(type=>[type.code,type.label??type.code])),label=(code:string)=>labels.get(code)??code;
     // Board 0fa3eb53 step 1 — one item records the removal and the hire correction. A revert keeps both (it rolls
     // back only the movements the import created; core/movement-import-history.ts skips this item).
     if(replaced){const summary=replaced.summary,companies=baseline?[...new Set([...baseline.companies.keys(),...(await movementCompanyPeriodsTx(tx,ctx,subject.id)).map(period=>period.companyId)])]:[],state={employeeCode:code,eventType:'hired',eventLabel:'Hired',effectiveDate:replaced.hiredRow?.effectiveDate??'',sourceRows:records.filter(row=>row.hired).flatMap(row=>row.sourceRows??[row.row]),movementId:null,values:{}};
      await recordImportItemTx(tx,ctx,{attemptId:p.history.attemptId,companyId,employmentId:subject.id,itemKey:`replace|${subject.id}`,label:replace?`${code} · ${subject.name} · ${summary.removed} removed · ${summary.withdrawn} withdrawn${summary.hire?.changed?' · hire corrected':''}`:`${code} · ${subject.name} · ${summary.hire?.changed?'hire corrected':'hire unchanged'}`,ordinal:Math.min(...records.map(row=>row.row)),status:'applied',
       before:{...state,values:baseline?withoutPayValues(summary.hire?.before??{}):summary.hire?.before??{}} satisfies MovementImportItemState,
       after:{...state,values:baseline?withoutPayValues(summary.hire?.after??{}):summary.hire?.after??{},replaced:{...(baseline?{previous:baseline.previous,companies,hired:{companyId:replaced.hiredCompanyId??companyId,...(replaced.hiredSalaryId?{salaryId:replaced.hiredSalaryId}:{})}}:{}),removed:summary.removed,withdrawn:summary.withdrawn,reversedMovementIds:replaced.removal.reversed.map(row=>row.id),withdrawnCorrectionIds:replaced.removal.withdrawn,hireCorrectionEventId:replaced.hireEventId,closedPayrollPeriods:summary.closedPayrollPeriods}} satisfies MovementImportItemState});}
     // 646355e5 slice C — each Update or Delete is one item: the movement's values before and after, the
     // recorded input a revert re-applies (Update) or re-records (Delete), and the movement the Update left.
     for(const [sequence,row]of corrected.entries()){
      const record=corrections[sequence];
      const shown=[...new Set([...Object.keys(row.view.before??{}),...Object.keys(row.view.proposed??{})])].filter(field=>field!=='companyName'&&row.view.before?.[field]!==row.view.proposed?.[field]);
      const common={employeeCode:code,sourceRows:record.sourceRows??[record.source?.row??record.row],action:row.action,reason:record.reason?.trim()??'',originalMovementId:row.originalId};
      await recordImportItemTx(tx,ctx,{attemptId:p.history.attemptId,companyId,employmentId:subject.id,itemKey:`${record.row}|${row.action}|${row.originalId}`,label:`${code} · ${subject.name} · ${label(row.originalKind)} · ${row.originalDate}`,ordinal:record.row,status:'applied',
       before:{...common,eventType:row.originalKind,eventLabel:label(row.originalKind),effectiveDate:row.originalDate,movementId:row.originalId,values:pick(row.view.before,shown),original:row.original?{...row.original}:undefined} satisfies MovementImportItemState,
       after:{...common,organisationWarnings:row.view.warnings??[],eventType:row.view.eventType,eventLabel:label(row.view.eventType),effectiveDate:row.view.effectiveDate,movementId:row.action==='update'?row.replacementId:null,sequence,values:pick(row.view.proposed,shown),raw:pick(row.rawAfter,row.changedFields),...(row.closedPayrollPeriods.length?{closedPayrollPeriods:row.closedPayrollPeriods}:{})} satisfies MovementImportItemState});
     }
     for(const [index,{record,plan,row,movementIds}]of applied.entries()){const sequence=corrected.length+index;
      const shown=[...new Set([...Object.keys(plan.view.before??{}),...Object.keys(plan.view.proposed??{})])].filter(field=>field!=='companyName'&&plan.view.before?.[field]!==plan.view.proposed?.[field]);
      const base={employeeCode:code,eventType:plan.input.kind,eventLabel:labels.get(plan.input.kind)??plan.input.kind,effectiveDate:plan.input.effectiveDate,sourceRows:record.sourceRows??[record.source?.row??record.row]};
      for(const movementId of movementIds.length?movementIds:[null])await recordImportItemTx(tx,ctx,{attemptId:p.history.attemptId,companyId,employmentId:subject.id,itemKey:`${record.row}|${movementId??'none'}`,label:`${code} · ${subject.name} · ${base.eventLabel} · ${base.effectiveDate}`,ordinal:record.row,status:'applied',
       before:{...base,movementId,values:pick(plan.view.before,shown)} satisfies MovementImportItemState,
       after:{...base,organisationWarnings:row.view.warnings??[],movementId,sequence,scheduled:row.view.scheduled===true,values:pick(plan.view.proposed,shown),raw:pick(row.rawAfter,row.changedFields)} satisfies MovementImportItemState});
     }
    }
    // Performance follows the employee's facts once, after every row: a refusal fails this employee only.
    await followProfile().catch(profileRefusal);
    await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'movement-import',aggregateId:result.batchId!,eventType:'movement-import.employee.applied',actor:actorOf(ctx),subjectEmploymentId:subject.id,payload:{companyId,eventCount:chosen.length,sourceRows:chosen.map(row=>({key:row.row,sheet:row.source?.sheet??'CSV',row:row.source?.row??row.row})),eventTypes:[...new Set(chosen.map(row=>row.cells.kind).filter(Boolean))],
     ...(corrected.length?{corrections:corrected.map(row=>({action:row.action,movementId:row.originalId,closedPayrollPeriods:row.closedPayrollPeriods})),closedPayrollProtected:true}:{}),
     ...(replaced?{replaced:{removed:replaced.summary.removed,withdrawn:replaced.summary.withdrawn,hireCorrectionEventId:replaced.hireEventId,closedPayrollPeriods:replaced.summary.closedPayrollPeriods},closedPayrollProtected:true}:{})}});
    return {...employee,employmentId:subject.id,name:subject.name,rows:baseline&&!baseline.payVisible?rows.map(rowWithoutPay):rows,fingerprint:combined,...(replaced?{replace:saved?await describeReplacementTx(tx,ctx,replaced,saved):replaced.summary}:{})};
}
/** An employee the lean path does not cover, raised before it wrote anything or inside its own savepoint. */
class MovementLeanUnavailable extends Error{constructor(readonly reason:string){super('movement_lean_unavailable');}}
/** The lean commit when it covers the employee, else the reference body (commitEmployeeTx) in the same employee
 * savepoint. Either way the employee's outcome is the reference commit's. */
async function commitEmployeeLeanOrReferenceTx(tx:Tx,ctx:SessionContext,p:MovementCommitEmployee,e:{code:string;companyId:string;chosen:MovementImportRecord[];deadline:number;held:{employee:MovementImportEmployee;path?:'lean'|'reference'}},reads:MovementChunkReads):Promise<MovementImportEmployee>{
 const own=forkReads(reads);e.held.path='lean';
 try{
  const employee=await tx.transaction(lean=>commitEmployeeLeanTx(lean,ctx,p,e,own));
  adoptReads(reads,{...own,state:null});
  return employee;
 }catch(error){if(!(error instanceof MovementLeanUnavailable||error instanceof MovementSequenceDeferred))throw error;}
 e.held.path='reference';
 const employee=await commitEmployeeTx(tx,ctx,p,e);
 // Its writes may reach anything the chunk read (corrections, the actor's own employment): read again.
 adoptReads(reads,{...newMovementChunkReads(),actorPersonId:reads.actorPersonId});
 return employee;
}
/**
 * One employee's commit in a single pass, for an employee whose movements all apply on save (no Update or Delete row,
 * nothing dated after today, not the actor's own employment): the same admission, subject locks and reviewed
 * fingerprint as commitEmployeeTx, then each movement through applyMovementSequenceTx (the rehearsal's own ordered
 * create, applied for real) instead of a rolled-back rehearsal followed by its replay. For such movements the replay
 * writes exactly what the rehearsal wrote, so the rows, their values, their order and the Import History items equal
 * the reference commit's: each item's `organisationWarnings` repeats the movement's organisation warnings once more,
 * as the replayed row reported them. The reviewed fingerprint is compared after the writes, inside this savepoint;
 * a stale employee rolls back with the same `preview_stale_revalidate` and leaves nothing behind.
 */
async function commitEmployeeLeanTx(tx:Tx,ctx:SessionContext,p:MovementCommitEmployee,e:{code:string;companyId:string;chosen:MovementImportRecord[];deadline:number;held:{employee:MovementImportEmployee}},reads:MovementChunkReads):Promise<MovementImportEmployee>{return profileFollowScope(()=>commitEmployeeLeanRowsTx(tx,ctx,p,e,reads));}
async function commitEmployeeLeanRowsTx(tx:Tx,ctx:SessionContext,p:MovementCommitEmployee,e:{code:string;companyId:string;chosen:MovementImportRecord[];deadline:number;held:{employee:MovementImportEmployee}},reads:MovementChunkReads):Promise<MovementImportEmployee>{
 const {key,records,selection,inputHash}=p,{code,companyId,chosen,deadline}=e;const result={batchId:p.batchId};
 let employee=e.held.employee;
 const employeeDeadline=Math.min(deadline,Date.now()+MOVEMENT_IMPORT_LIMITS.employeeMs);
 // Board 0fa3eb53 step 1 — a replace (or any Hired row) is decided by the reference body, never the lean pass.
 if(p.replaceHistory===true||records.some(row=>row.hired))throw new MovementLeanUnavailable('replace');
 if(records.some(isCorrection)||records.some(row=>!selection.includes(row.row))||records.some(row=>recordDay(row)>reads.today))throw new MovementLeanUnavailable('shape');
 // Board 154511c4 — a possible history row takes the reference path, which classifies before it orders.
 if(records.some(record=>record.requestedHistory||historyShaped(record)))throw new MovementLeanUnavailable('shape');
 await assertCompany(tx,ctx,companyId,reads);const catalog=await catalogTx(tx,ctx,companyId,reads);if(p.catalogueHash&&digest({version:2,types:catalog.types})!==p.catalogueHash)throw new Error('workbook_catalogue_changed');const subject=await subjectTx(tx,ctx,companyId,code,records);
 employee={...employee,employmentId:subject.id,name:subject.name};e.held.employee=employee;
 const followProfile=await beginProfileFollowTx(tx,ctx,subject.id);
 if(await actorsOwnEmploymentTx(tx,ctx,reads,subject.personId))throw new MovementLeanUnavailable('actor');
 const fingerprint=await fingerprintTx(tx,ctx,subject.id,companyId,inputHash,selection,records,employeeDeadline,[],reads);
 reads.state=null;
 const creates=records.map(row=>({...row,acknowledgeClosedPayroll:p.acknowledgeClosedPayroll===true})),rows:MovementImportRow[]=[],passed:RehearsedRow[]=[],applied:{record:MovementImportRecord;plan:RehearsedRow;row:RehearsedRow;movementIds:string[]}[]=[];
 await applyMovementSequenceTx(tx,ctx,async create=>{
  for(const record of sortSequence(creates)){
   budget(employeeDeadline);
   const marker=p.history?await movementLedgerMarkerTx(tx,ctx,subject.id):0;
   const row=await applyRowTx(tx,ctx,record,subject.id,true,undefined,create,undefined,reads);assertSequence(passed,row);passed.push(row);budget(employeeDeadline);
   rows.push({...row.view,status:'imported',scheduled:row.view.scheduled,payrollFlaggedPeriods:row.view.payrollFlaggedPeriods});
   // The replayed row's warnings were the rehearsal's (its organisation warnings included) plus its own organisation warnings.
   if(p.history)applied.push({record,plan:row,row:{...row,view:{...row.view,warnings:[...row.view.warnings??[],...row.organisationWarnings??[]]}},movementIds:(await movementRowsAfterSequenceTx(tx,ctx,subject.id,marker)).map(created=>created.id)});
  }
 });
 const combined=digest({base:fingerprint,references:passed.flatMap(row=>row.references)});
 if(!p.fingerprints||p.fingerprints[key]!==combined)throw new Error('preview_stale_revalidate');
 if(p.history){
  const labels=new Map(catalog.types.map(type=>[type.code,type.label??type.code]));
  for(const [index,{record,plan,row,movementIds}]of applied.entries()){const sequence=index;
   const shown=[...new Set([...Object.keys(plan.view.before??{}),...Object.keys(plan.view.proposed??{})])].filter(field=>field!=='companyName'&&plan.view.before?.[field]!==plan.view.proposed?.[field]);
   const base={employeeCode:code,eventType:plan.input.kind,eventLabel:labels.get(plan.input.kind)??plan.input.kind,effectiveDate:plan.input.effectiveDate,sourceRows:record.sourceRows??[record.source?.row??record.row]};
   for(const movementId of movementIds.length?movementIds:[null])await recordImportItemTx(tx,ctx,{attemptId:p.history.attemptId,companyId,employmentId:subject.id,itemKey:`${record.row}|${movementId??'none'}`,label:`${code} · ${subject.name} · ${base.eventLabel} · ${base.effectiveDate}`,ordinal:record.row,status:'applied',
    before:{...base,movementId,values:pick(plan.view.before,shown)} satisfies MovementImportItemState,
    after:{...base,organisationWarnings:row.view.warnings??[],movementId,sequence,scheduled:row.view.scheduled===true,values:pick(plan.view.proposed,shown),raw:pick(row.rawAfter,row.changedFields)} satisfies MovementImportItemState});
  }
 }
 await followProfile().catch(profileRefusal);
 await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'movement-import',aggregateId:result.batchId!,eventType:'movement-import.employee.applied',actor:actorOf(ctx),subjectEmploymentId:subject.id,payload:{companyId,eventCount:chosen.length,sourceRows:chosen.map(row=>({key:row.row,sheet:row.source?.sheet??'CSV',row:row.source?.row??row.row})),eventTypes:[...new Set(chosen.map(row=>row.cells.kind).filter(Boolean))]}});
 return {...employee,employmentId:subject.id,name:subject.name,rows,fingerprint:combined};
}
/** What an applied movement item stores (before/after). `raw` holds the state values the movement left for
 * the fields it changed; a revert is blocked while any of them has since been changed again. */
export type MovementImportItemState={employeeCode:string;eventType:string;eventLabel:string;effectiveDate:string;sourceRows:number[];movementId:string|null;values:Record<string,string|null>;organisationWarnings?:string[];sequence?:number;scheduled?:boolean;raw?:Record<string,string|null>;
 /** Board 8753bcbc — a historical record: it changed nothing, so it has no values and names no detail. */
 historical?:true;
 /** 646355e5 slice C — present on Update and Delete items only. `movementId` is then the original movement
  * (before) and the movement the Update left (after; null for a Delete). `original` is the recorded input. */
 action?:'update'|'delete';reason?:string;originalMovementId?:string;original?:Record<string,unknown>;closedPayrollPeriods?:string[];
 /** Board 0fa3eb53 step 1 — present on the one item of an employee whose existing events the import removed: what it
  *  rolled back and withdrew, and the hire correction it made. A revert keeps all of it (ADR 2026-12-16). */
 replaced?:{
  /** Board af21d85f — the records an overwrite replaced (core/movement-import-previous.ts), pay by reference only. */
  previous?:MovementPreviousHistory;
  /** Every company of the history before and after, whose pay permission a reader needs to see a figure; and where the
   *  file's First Hired is and which record holds its salary. */
  companies?:string[];hired?:{companyId:string;salaryId?:string};removed:number;withdrawn:number;reversedMovementIds:string[];withdrawnCorrectionIds:string[];hireCorrectionEventId:string|null;closedPayrollPeriods:string[]}};
/** Raw current state for the revert check (the same projection the import compares and writes through). */
export async function movementImportStateTx(tx:Tx,employmentId:string):Promise<Record<string,string|null>>{return{...await movementCurrentStateTx(tx,employmentId),...await lifecycleTx(tx,employmentId)};}

/** ac6645ec — one template for every company the actor may import movements for: the tenant's active types,
 * each company's Company ID (Company Code, else registration number) and its allowed values.
 * Board 0fa3eb53 — `companyIds` narrows the Reference to the companies HR picked (each must be one the actor may
 * import for, else company_not_available); none picked means every permitted company. The shared rows are read once
 * and the company lists set-wise (templateCompanyRowsTx), so the download costs the same few statements for one
 * company or forty-two; the superior list is not read (the template asks for the superior's Employee ID). The company
 * list itself is the permission read: movementImportCompaniesTx applies the same administrator and Workforce
 * view/maintain predicates assertPresentationCompany checks one company at a time. */
export async function movementImportTemplateData(ctx:SessionContext,p:{companyIds?:readonly string[];skipUnavailable?:boolean}={}){
 const wanted=p.companyIds?.length?[...new Set(p.companyIds)]:null;
 if(wanted&&(wanted.length>MOVEMENT_IMPORT_LIMITS.referenceRows||wanted.some(id=>!UUID.test(id))))throw new Error('company_not_available');
 return withMovementImportPresentation(ctx,async(tx,captured)=>{
  const permitted=await movementImportCompaniesTx(tx,captured);
  // `skipUnavailable` (board af21d85f, the previous-records file): a company the reader may not import for has no list.
  if(!p.skipUnavailable&&wanted&&wanted.some(id=>!permitted.some(c=>c.id===id)))throw new Error('company_not_available');
  const chosen=wanted?permitted.filter(c=>wanted.includes(c.id)):permitted;
  const shared=await sharedCatalogRowsTx(tx,captured,{managers:false});
  // Board 7117b03e — the Company drop-down and the "Company ID to enter" table always list every company the actor may
  // import for (already read above, one statement); the pick only narrows the per-company detailed values.
  const allCompanies=permitted.map(c=>({code:allocationCompanyCode(c),name:c.name}));
  if(!chosen.length)return{types:shared.types,companies:[],allCompanies,tooMany:[] as MovementFormField[]};
  const {local,tooMany}=await templateCompanyRowsTx(tx,captured,chosen.map(c=>c.id));
  const today=todayInKualaLumpur();
  const companies=chosen.map(c=>({companyId:c.id,code:allocationCompanyCode(c),name:c.name,catalog:assembleCatalog(shared,local.get(c.id)!,today,tooMany)}));
  return{types:shared.types,companies,allCompanies,tooMany:[...new Set(tooMany)]};
 });
}
/** The tenant's active movement types (the catalogue a template is signed to). */
export async function movementImportTypes(ctx:SessionContext){
 return withMovementImportPresentation(ctx,async(tx,captured)=>(await activeMovementEventTypeChoicesTx(tx,captured.tenantId)).map(importType));
}
/** The types an uploaded workbook is checked against, with when each tenant termination reason row was created
 * (one bounded read in the same snapshot), so a workbook downloaded before a reason was ADDED stays usable. */
export async function movementImportTypesForCheck(ctx:SessionContext){
 return withMovementImportPresentation(ctx,async(tx,captured)=>{
  const types=(await activeMovementEventTypeChoicesTx(tx,captured.tenantId)).map(importType);
  const rows=await tx.select({code:terminationReason.code,createdAt:terminationReason.createdAt}).from(terminationReason).where(eq(terminationReason.tenantId,captured.tenantId));
  return{types,reasonCreatedAt:Object.fromEntries(rows.map(r=>[r.code,new Date(r.createdAt).toISOString()]))};
 });
}
export type MovementImportFilters={departmentIds?:string[];businessUnitIds?:string[];gradeIds?:string[];locationIds?:string[];probationOnly?:boolean};
/** Server-only download projection. Internal identities never leave this owner in workbook metadata. */
export async function movementImportDownloadData(ctx:SessionContext,p:{companyId:string;typeCode?:string;filters?:MovementImportFilters}){
 assertAdmin(ctx);return withTenant(ctx,async tx=>{
  // A read-only workbook projection: shared Access; the Workforce company check joins it.
  await limits(tx);await lockAccessConfigurationReadTx(tx,ctx.tenantId);
  const catalog=await catalogTx(tx,ctx,p.companyId);
  const [selectedCompany]=await tx.select({name:company.legalName}).from(company).where(and(eq(company.id,p.companyId),isNull(company.archivedAt))).limit(1);
  if(!selectedCompany)throw new Error('company_not_available');
  const type=p.typeCode?catalog.types.find(t=>t.code===p.typeCode):undefined;
  if(p.typeCode&&!type)throw new Error('unknown_or_inactive_event_type');
  const destinationCatalogs:Record<string,MovementImportCatalog>={};
  if((type?[type]:catalog.types).some(t=>t.behaviour==='entityTransfer'))for(const destination of catalog.companies)destinationCatalogs[destination.value]=destination.value===p.companyId?catalog:await catalogTx(tx,ctx,destination.value);
  if(!type)return {catalog,companyName:selectedCompany.name,subjects:[],destinationCatalogs};
  const filters=p.filters??{};
  const rules=[['departmentIds','departmentId'],['businessUnitIds','businessUnitId'],['gradeIds','gradeId'],['locationIds','locationId']] as const;
  for(const [key,field]of rules){const values=filters[key];if(values&&(!Array.isArray(values)||values.length>100||values.some(v=>typeof v!=='string'||!catalog.fields[field]?.some(o=>o.value===v))))throw new Error('invalid_filter');}
  if(filters.probationOnly&&!['confirmation','probationExtension'].includes(type.behaviour))throw new Error('invalid_filter');
  const today=todayInKualaLumpur();
  const candidates=await tx.select({emp:employment,name:person.fullName}).from(employment).innerJoin(person,eq(person.id,employment.personId)).leftJoin(assignment,and(eq(assignment.employmentId,employment.id),isNull(assignment.validTo),isNull(assignment.supersededAt))).where(and(eq(employment.tenantId,ctx.tenantId),eq(employment.companyId,p.companyId),lte(employment.hiredOn,today),isNull(employment.blacklistedAt),sql`app.is_admin_for(${employment.companyId})`,filters.departmentIds?.length?inArray(assignment.departmentId,filters.departmentIds):undefined,filters.businessUnitIds?.length?inArray(assignment.businessUnitId,filters.businessUnitIds):undefined,filters.gradeIds?.length?inArray(employment.gradeId,filters.gradeIds):undefined,filters.locationIds?.length?inArray(assignment.locationId,filters.locationIds):undefined)).orderBy(asc(employment.employeeCode),asc(employment.id)).limit(MOVEMENT_IMPORT_LIMITS.referenceRows+1);
  if(candidates.length>MOVEMENT_IMPORT_LIMITS.referenceRows)throw new Error('movement_reference_catalog_too_large');
  const employed=candidates.filter(({emp})=>{const status=deriveEmploymentStatus({...emp,finalConfirmationDate:emp.extendedConfirmationDate??emp.confirmationDate},today);return !['resigned','blacklisted'].includes(status)&&(!filters.probationOnly||status==='probation');});
  if(employed.length>MOVEMENT_IMPORT_LIMITS.employees)throw new Error('too_many_employees');
  const subjects=[];for(const {emp,name}of employed){const current=await movementCurrentStateTx(tx,emp.id);const values={...current,joinDate:emp.joinDate,hiredOn:emp.hiredOn,probationEndDate:emp.extendedConfirmationDate??emp.confirmationDate??emp.probationEndDate??emp.provisionalEndOn,blacklistedAt:emp.blacklistedAt};const descendants=await tx.execute<{id:string}>(sql`with recursive downline(id) as (select subordinate_employment_id from reporting_line where tenant_id=${ctx.tenantId} and manager_employment_id=${emp.id} and line_type='administrative' and superseded_at is null and valid_from<=${today} and (valid_to is null or valid_to>${today}) union select l.subordinate_employment_id from reporting_line l join downline d on l.manager_employment_id=d.id where l.tenant_id=${ctx.tenantId} and l.line_type='administrative' and l.superseded_at is null and l.valid_from<=${today} and (l.valid_to is null or l.valid_to>${today})) select id from downline limit ${MOVEMENT_IMPORT_LIMITS.referenceRows+1}`);
   if(descendants.length>MOVEMENT_IMPORT_LIMITS.referenceRows)throw new Error('movement_reference_catalog_too_large');
   subjects.push({employeeCode:emp.employeeCode??'',name,current:readable(values,catalog),managerExclusions:[emp.id,...descendants.map(row=>row.id)]});}
  return {catalog,companyName:selectedCompany.name,subjects,destinationCatalogs};
 });
}
/** Board 8753bcbc — the same session limits, refusal text and digest for the "Historical records only" path
 * (core/movement-import-historical.ts), which shares nothing else with the rehearsal above. */
export {limits as movementImportLimitsTx,message as movementImportRefusal,digest as movementImportDigest};
