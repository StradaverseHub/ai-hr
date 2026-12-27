/**
 * Board af21d85f (amendment to ADR 2026-12-16 movement import replace) — the records an "Overwrite All Existing Movement
 * Records" import replaces, as they were before it: what the check lists, what Import History keeps beside the imported
 * records, and what "Download previous records (Excel)" fills the one-row template from.
 *
 * They are read ONCE per employee, before the removal, from the same projection the removal plan uses
 * (movementReplacementRecordsTx), and kept on the import's own item in the employee's transaction. Pay is never copied: a
 * record keeps only references to the rows that hold it (a salary record, an event, a payment-method revision, the
 * protected evidence of a historical row), all of them append-only, and `previousPayTx` reads the figures in one set for
 * the reader who may see that employee's pay. An import saved before this module existed keeps its counts and has no list.
 */
import {and,eq,inArray,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../db/client';
import {appUser,company,domainEvent,importAttempt,importAttemptItem,person} from '../db/schema';
import {anyUuid} from '../db/sql-arrays';
import {hireCorrectionViewTx} from './hire-correction';
import {type MovementReplacedRecord,type MovementReplacementPlan} from './movement';
import {MOVEMENT_WIDE_KEYS,movementWideField,type MovementWideColumn} from '../lib/movement-import-wide';
import {isMovementPayField} from '../lib/movement-pending-input';
import type {MovementPostingSource,MovementPreviousRecordView,MovementRecordedBy} from '../lib/movement-import-contract';

export type MovementPreviousCells=Partial<Record<MovementWideColumn,string>>;
/** Where a record's pay is kept: never the figures themselves. */
export type MovementPreviousPay={salaryId?:string;methodHistoryId?:string;inputEventId?:string;methodEventId?:string;evidenceEventId?:string};
/** One record as it was. `cells` are the one-row template's columns (raw values: an id where the field holds one). */
export type MovementPreviousRecord={movementId:string|null;kind:string;effectiveDate:string;pending?:true;recordedBy:MovementRecordedBy;cells:MovementPreviousCells;pay?:MovementPreviousPay};
/** An Information Corrected record: the details it changed. It is listed for reference and is not a template row. */
export type MovementPreviousCorrection={eventId:string;effectiveOn:string;recordedBy:MovementRecordedBy;fields:{field:string;before:string|null;after:string|null}[]};
export type MovementPreviousHistory={records:MovementPreviousRecord[];corrections:MovementPreviousCorrection[]};
export type MovementPosting={source:MovementPostingSource;eventType:string;status:string;movementId:string|null};

const PAY_COLUMNS=['basicSalary','payMode','paymentMethod','currency','paymentTerm','rateAmount'] as const satisfies readonly MovementWideColumn[];
export type MovementPreviousPayCells=Partial<Record<(typeof PAY_COLUMNS)[number],string>>;
const text=(value:unknown):string|null=>typeof value==='string'?value||null:typeof value==='number'&&Number.isFinite(value)?String(value):null;

/** The details an Information Corrected record changed, with the values before and after it. */
function correctedFields(payload:unknown):MovementPreviousCorrection['fields']{
 const p=(payload&&typeof payload==='object'&&!Array.isArray(payload)?payload:{}) as {fields?:unknown;before?:Record<string,unknown>|null;after?:Record<string,unknown>|null};
 return(Array.isArray(p.fields)?p.fields:[]).flatMap(field=>typeof field==='string'&&!isMovementPayField(field)?[{field,before:text(p.before?.[field]),after:text(p.after?.[field])}]:[]);
}
/** What Personnel Postings say about one employee (10770): waiting decisions, and the movements approved ones created. */
export async function movementPostingsTx(tx:Tx,employmentId:string):Promise<MovementPosting[]>{
 const rows=await tx.execute<{source:MovementPostingSource;event_type:string;status:string;movement_id:string|null}>(sql`select source,event_type,status,movement_id from app.movement_replace_postings(${employmentId}::uuid)`);
 return [...rows].map(row=>({source:row.source,eventType:row.event_type,status:row.status,movementId:row.movement_id}));
}

/** Who recorded each record: the module whose decision it was, else the import that made it, else the person. One read of
 * the import items of this employee and one of the actors' names. */
async function recordedByTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;postings:readonly MovementPosting[];actors:(string|null)[]}){
 const items=await tx.select({kind:importAttempt.kind,created:sql<boolean>`${importAttemptItem.before} is null`,movementId:sql<string|null>`${importAttemptItem.after}->>'movementId'`})
  .from(importAttemptItem).innerJoin(importAttempt,eq(importAttempt.id,importAttemptItem.attemptId))
  .where(and(eq(importAttemptItem.tenantId,ctx.tenantId),eq(importAttemptItem.employmentId,p.employmentId),eq(importAttemptItem.status,'applied'),inArray(importAttempt.kind,['employee_full','movement'])));
 const ids=[...new Set(p.actors.filter((id):id is string=>!!id))];
 const names=new Map(ids.length?(await tx.select({id:appUser.id,name:person.fullName}).from(appUser).innerJoin(person,eq(person.id,appUser.personId)).where(inArray(appUser.id,ids))).map(row=>[row.id,row.name] as const):[]);
 const posted=new Map(p.postings.flatMap(posting=>posting.movementId?[[posting.movementId,posting.source] as const]:[]));
 const imported=new Set(items.flatMap(item=>item.kind==='movement'&&item.movementId?[item.movementId]:[]));
 const hiredByImport=items.some(item=>item.kind==='employee_full'&&item.created);
 const byActor=(actorId:string|null):MovementRecordedBy=>actorId?{source:'person',name:names.get(actorId)??null}:{source:'system'};
 return{
  hired:(actorId:string|null):MovementRecordedBy=>hiredByImport?{source:'employeeImport'}:byActor(actorId),
  movement:(id:string,actorId:string|null):MovementRecordedBy=>{const source=posted.get(id);return source?{source}:imported.has(id)?{source:'movementImport'}:byActor(actorId);},
  person:byActor};
}

/** Every record the overwrite replaces, First Hired first, then the movements oldest first; and the Information Corrected
 * records it withdraws. Call before the removal. */
export async function capturePreviousHistoryTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;plan:MovementReplacementPlan;records:readonly MovementReplacedRecord[];postings:readonly MovementPosting[]}):Promise<MovementPreviousHistory>{
 const hire=await hireCorrectionViewTx(tx,ctx,p.employmentId);
 // The hire's own salary record and payment method, by reference: the latest corrected one, else the one in force at hire.
 const [origin]=await tx.execute<{actor:string|null;salary:string|null;method:string|null}>(sql`select
   (select e.actor_id::text from domain_event e where e.tenant_id=${ctx.tenantId}::uuid and e.subject_employment_id=${p.employmentId}::uuid and e.event_type='employment.hired' order by e.sequence limit 1) as actor,
   coalesce((select e.aggregate_id::text from domain_event e where e.tenant_id=${ctx.tenantId}::uuid and e.subject_employment_id=${p.employmentId}::uuid and e.event_type='compensation.hire-corrected' order by e.sequence desc limit 1),
    (select c.id::text from compensation c where c.tenant_id=${ctx.tenantId}::uuid and c.employment_id=${p.employmentId}::uuid and c.superseded_at is null and (c.valid_to is null or c.valid_to>c.valid_from) order by c.valid_from,c.id limit 1)) as salary,
   (select h.id::text from employment_payment_method_history h where h.tenant_id=${ctx.tenantId}::uuid and h.employment_id=${p.employmentId}::uuid and h.superseded_at is null and h.payment_method is not null order by h.effective_on,h.id limit 1) as method`);
 const correctionIds=p.plan.corrections.map(correction=>correction.id);
 const corrections=correctionIds.length?await tx.select({id:domainEvent.id,actorId:domainEvent.actorId,payload:domainEvent.payload}).from(domainEvent).where(and(eq(domainEvent.tenantId,ctx.tenantId),anyUuid(domainEvent.id,correctionIds))):[];
 const recorded=await recordedByTx(tx,ctx,{employmentId:p.employmentId,postings:p.postings,actors:[origin?.actor??null,...p.records.map(record=>record.actorId),...corrections.map(row=>row.actorId)]});
 const facts=hire.information,fields=new Map(hire.fields.map(field=>[field.field as string,field.currentId]));
 const hired:MovementPreviousCells={};
 for(const column of MOVEMENT_WIDE_KEYS){
  if(isMovementPayField(column)||column==='employeeId'||column==='employeeName'||column==='eventType'||column==='effectiveDate')continue;
  const fact=column==='groupJoinDate'?hire.groupJoinDate:column==='joinDate'?hire.joinDate:column==='companyId'?hire.companyId:column==='gradeId'?hire.gradeId??null:column==='employmentType'?hire.employmentType
   :column==='contractEndDate'?(hire.endDate?.field==='contractEndDate'?hire.endDate.value:null):fields.has(column)?fields.get(column)??null
   :facts&&column in facts&&!['tenderResignationDate','resignationDate','lastWorkingDate'].includes(column)?facts[column as keyof typeof facts].value:null;
  if(fact)hired[column]=fact;
 }
 const records:MovementPreviousRecord[]=[{movementId:null,kind:'hired',effectiveDate:hire.hiredOn,recordedBy:recorded.hired(origin?.actor??null),cells:hired,
  ...(origin?.salary||origin?.method?{pay:{...(origin.salary?{salaryId:origin.salary}:{}),...(origin.method?{methodHistoryId:origin.method}:{})}}:{})}];
 for(const record of p.records){
  const cells:MovementPreviousCells={};
  for(const {column,value} of record.given)if(!isMovementPayField(column)&&!['employeeId','employeeName','eventType','effectiveDate'].includes(column))cells[column]=value;
  if(!record.given.length)for(const column of MOVEMENT_WIDE_KEYS){
   const field=movementWideField(column,record.behaviour??undefined);if(!field||isMovementPayField(field))continue;
   const value=text(record.input[field]);if(value)cells[column]=value;
  }
  const pay:MovementPreviousPay={...(record.salaryId?{salaryId:record.salaryId}:{}),...(record.payInputEventId?{inputEventId:record.payInputEventId}:{}),...(record.paymentMethodEventId?{methodEventId:record.paymentMethodEventId}:{}),...(record.payEvidenceEventId?{evidenceEventId:record.payEvidenceEventId}:{})};
  records.push({movementId:record.id,kind:record.kind,effectiveDate:record.effectiveDate,...(record.pending?{pending:true as const}:{}),recordedBy:recorded.movement(record.id,record.actorId),cells,...(Object.keys(pay).length?{pay}:{})});
 }
 const saved=new Map(corrections.map(row=>[row.id,row]));
 return{records,corrections:[...p.plan.corrections].reverse().map(correction=>{
  const row=saved.get(correction.id);
  return{eventId:correction.id,effectiveOn:correction.effectiveOn,recordedBy:recorded.person(row?.actorId??null),fields:correctedFields(row?.payload)};})};
}

type PayRow={salaries:{id:string;basicSalary:string|null;currency:string|null;payMode:string|null;paymentTerm:string|null;rateAmount:string|null}[]|null;methods:{id:string;method:string|null}[]|null;events:{id:string;type:string;payload:Record<string,unknown>|null}[]|null;evidence:{id:string;facts:Record<string,unknown>|null}[]|null};
/** The pay of these records for a reader who may see it (the caller settles that first), in ONE statement whatever the
 * number of employees. The result is keyed by the record itself. */
export async function previousPayTx(tx:Tx,ctx:SessionContext,records:readonly MovementPreviousRecord[]):Promise<Map<MovementPreviousRecord,MovementPreviousPayCells>>{
 const out=new Map<MovementPreviousRecord,MovementPreviousPayCells>(),kept=records.filter(record=>record.pay);
 if(!kept.length)return out;
 const ids=(pick:(pay:MovementPreviousPay)=>(string|undefined)[])=>[...new Set(kept.flatMap(record=>pick(record.pay!)).filter((id):id is string=>!!id))];
 const [row]=await tx.execute<PayRow>(sql`select
   (select jsonb_agg(jsonb_build_object('id',c.id,'basicSalary',c.basic_salary::text,'currency',c.currency,'payMode',c.pay_mode,'paymentTerm',c.payment_term,'rateAmount',c.rate_amount::text)) from compensation c where c.tenant_id=${ctx.tenantId}::uuid and ${anyUuid(sql`c.id`,ids(pay=>[pay.salaryId]))}) as salaries,
   (select jsonb_agg(jsonb_build_object('id',h.id,'method',h.payment_method)) from employment_payment_method_history h where h.tenant_id=${ctx.tenantId}::uuid and ${anyUuid(sql`h.id`,ids(pay=>[pay.methodHistoryId]))}) as methods,
   (select jsonb_agg(jsonb_build_object('id',e.id,'type',e.event_type,'payload',e.payload)) from domain_event e where e.tenant_id=${ctx.tenantId}::uuid and ${anyUuid(sql`e.id`,ids(pay=>[pay.inputEventId,pay.methodEventId]))}) as events,
   (select jsonb_agg(jsonb_build_object('id',v.event_id,'facts',v.facts)) from app.movement_history_pay_evidence v where ${anyUuid(sql`v.event_id`,ids(pay=>[pay.evidenceEventId]))}) as evidence`);
 const by=<T extends {id:string}>(rows:T[]|null|undefined)=>new Map((rows??[]).map(entry=>[entry.id,entry] as const));
 const salaries=by(row?.salaries),methods=by(row?.methods),events=by(row?.events),evidence=by(row?.evidence);
 for(const record of kept){
  const cells:MovementPreviousPayCells={},pay=record.pay!;
  const fill=(values:Record<string,unknown>|null|undefined)=>{for(const column of PAY_COLUMNS){const value=text(values?.[column]);if(value)cells[column]=value;}};
  const intent=pay.inputEventId?events.get(pay.inputEventId)?.payload:null;
  fill(intent&&typeof intent.input==='object'?intent.input as Record<string,unknown>:null);
  const salary=pay.salaryId?salaries.get(pay.salaryId):undefined;if(salary)fill({...salary});
  if(pay.methodHistoryId)fill({paymentMethod:methods.get(pay.methodHistoryId)?.method});
  if(pay.methodEventId)fill({paymentMethod:events.get(pay.methodEventId)?.payload?.after});
  const facts=pay.evidenceEventId?evidence.get(pay.evidenceEventId)?.facts:null;
  // A historical row's cells are text; a history row's facts hold before and after.
  if(facts)fill(Object.fromEntries(Object.entries(facts).map(([column,fact])=>[column,fact&&typeof fact==='object'?(fact as {after?:unknown}).after:fact])));
  if(Object.keys(cells).length)out.set(record,cells);
 }
 return out;
}
/** The names of these companies (only the ones the reader may read), in one read. */
export async function previousCompanyNamesTx(tx:Tx,ctx:SessionContext,ids:readonly string[]):Promise<Map<string,string>>{
 const wanted=[...new Set(ids.filter(id=>/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)))];
 return new Map(wanted.length?(await tx.select({id:company.id,name:company.legalName}).from(company).where(and(eq(company.tenantId,ctx.tenantId),anyUuid(company.id,wanted)))).map(row=>[row.id,row.name] as const):[]);
}
const LISTED_APART:ReadonlySet<string>=new Set(['companyId','groupJoinDate','joinDate','remarks']);
/** The records as a list shows them, oldest first (First Hired leads its own day). `pay`: empty when the reader may not see it. */
export function previousRecordViews(history:MovementPreviousHistory,companies:ReadonlyMap<string,string>,pay:ReadonlyMap<MovementPreviousRecord,MovementPreviousPayCells>):MovementPreviousRecordView[]{
 const views:MovementPreviousRecordView[]=[...history.records.map(record=>{
  const figures=pay.get(record),companyId=record.cells.companyId;
  return{kind:record.kind,effectiveDate:record.effectiveDate,...(record.pending?{pending:true as const}:{}),recordedBy:record.recordedBy,
   // First Hired is described by its company and salary; any other record by the details it set.
   fields:record.kind==='hired'?[]:MOVEMENT_WIDE_KEYS.filter(column=>!LISTED_APART.has(column)&&(record.cells[column]!==undefined||(column!=='basicSalary'&&column!=='currency'&&figures?.[column as keyof MovementPreviousPayCells]!==undefined))),
   ...(companyId?{company:companies.get(companyId)??null}:{}),...(figures?.basicSalary?{basicSalary:figures.basicSalary,currency:figures.currency??null}:{})};
 }),...history.corrections.map(correction=>({kind:'informationCorrected',effectiveDate:correction.effectiveOn,correction:true as const,recordedBy:correction.recordedBy,fields:correction.fields.map(({field})=>field)}))];
 return views.map((view,index)=>({view,index})).sort((a,b)=>a.view.effectiveDate.localeCompare(b.view.effectiveDate)||a.index-b.index).map(({view})=>view);
}
export const previousCompanyIds=(history:MovementPreviousHistory)=>history.records.flatMap(record=>record.cells.companyId?[record.cells.companyId]:[]);
