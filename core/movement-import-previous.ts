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
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {appUser,company,domainEvent,employment,importAttempt,importAttemptItem,movementEventType,person} from '../db/schema';
import {anyUuid,uuidArrayParam} from '../db/sql-arrays';
import {getImportAttempt} from './import-history';
import {movementHistoryPayEmploymentsTx} from './movement-history-pay';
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
 // `groupJoinDate` is the date after every Group Join Date Correction, and a correction moves a Join Date that equals it. First
 // Hired gives the Join Date they moved it to: with the older one, importing the file back would leave the two dates apart.
 let joinDate=hire.joinDate;
 const moves=joinDate===hire.groupJoinDate?[]:p.records.filter(record=>record.behaviour==='groupJoinDateCorrection').map(record=>record.id);
 if(moves.length)for(const {payload} of await tx.select({payload:domainEvent.payload}).from(domainEvent).where(and(eq(domainEvent.tenantId,ctx.tenantId),anyUuid(domainEvent.id,moves))).orderBy(domainEvent.sequence)){
  const {before,after}=(payload??{}) as {before?:Record<string,unknown>|null;after?:Record<string,unknown>|null};
  if(joinDate&&before?.joinDate===joinDate&&before.hiredOn===joinDate)joinDate=text(after?.joinDate)??joinDate;
 }
 const facts=hire.information,fields=new Map(hire.fields.map(field=>[field.field as string,field.currentId]));
 const hired:MovementPreviousCells={};
 for(const column of MOVEMENT_WIDE_KEYS){
  if(isMovementPayField(column)||column==='employeeId'||column==='employeeName'||column==='eventType'||column==='effectiveDate')continue;
  const fact=column==='groupJoinDate'?hire.groupJoinDate:column==='joinDate'?joinDate:column==='companyId'?hire.companyId:column==='gradeId'?hire.gradeId??null:column==='employmentType'?hire.employmentType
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
/** The names an organisation gave its movement types; a type without one shows the shipped translation. */
async function movementTypeLabelsTx(tx:Tx,ctx:SessionContext):Promise<Map<string,string>>{
 return new Map((await tx.select({code:movementEventType.code,label:movementEventType.label}).from(movementEventType).where(eq(movementEventType.tenantId,ctx.tenantId))).flatMap(row=>row.label?[[row.code,row.label] as const]:[]));
}
/** The records as a list shows them, oldest first (First Hired leads its own day). `pay`: empty when the reader may not see it. */
export function previousRecordViews(history:MovementPreviousHistory,companies:ReadonlyMap<string,string>,pay:ReadonlyMap<MovementPreviousRecord,MovementPreviousPayCells>,labels:ReadonlyMap<string,string>):MovementPreviousRecordView[]{
 const views:MovementPreviousRecordView[]=[...history.records.map(record=>{
  const figures=pay.get(record),companyId=record.cells.companyId;
  return{kind:record.kind,...(labels.has(record.kind)?{label:labels.get(record.kind)!}:{}),effectiveDate:record.effectiveDate,...(record.pending?{pending:true as const}:{}),recordedBy:record.recordedBy,
   // First Hired is described by its company and salary; any other record by the details it set.
   fields:record.kind==='hired'?[]:MOVEMENT_WIDE_KEYS.filter(column=>!LISTED_APART.has(column)&&(record.cells[column]!==undefined||(column!=='basicSalary'&&column!=='currency'&&figures?.[column as keyof MovementPreviousPayCells]!==undefined))),
   ...(companyId?{company:companies.get(companyId)??null}:{}),...(figures?.basicSalary?{basicSalary:figures.basicSalary,currency:figures.currency??null}:{})};
 }),...history.corrections.map(correction=>({kind:'informationCorrected',effectiveDate:correction.effectiveOn,correction:true as const,recordedBy:correction.recordedBy,fields:correction.fields.map(({field})=>field)}))];
 return views.map((view,index)=>({view,index})).sort((a,b)=>a.view.effectiveDate.localeCompare(b.view.effectiveDate)||a.index-b.index).map(({view})=>view);
}
export const previousCompanyIds=(history:MovementPreviousHistory)=>history.records.flatMap(record=>record.cells.companyId?[record.cells.companyId]:[]);

/** One line of Import History's Imported records column: what the import recorded for an employee it overwrote. */
export type MovementImportedRecordView={label:string|null;kind:string;effectiveDate:string;fields:string[];company?:string|null;basicSalary?:string;currency?:string|null};
/** One employee of an overwrite, as Import History shows it. `previous` null: the import was saved before the records were
 * kept. `payHidden`: the reader may not see this employee's pay, so no figure is in any part of it. */
export type MovementOverwrittenEmployee={employmentId:string;employeeCode:string;name:string|null;previous:MovementPreviousRecordView[]|null;imported:MovementImportedRecordView[];payHidden:boolean;closedPayrollPeriods:string[]};
type OverwriteItem={employmentId:string|null;companyId:string;status:string;before:unknown;after:unknown};
type OverwriteState={employeeCode?:string;eventType?:string;eventLabel?:string;effectiveDate?:string;sequence?:number;values?:Record<string,string|null>;
 replaced?:{previous?:MovementPreviousHistory;companies?:string[];hired?:{companyId:string;salaryId?:string};closedPayrollPeriods?:string[]}};
const stateOf=(value:unknown)=>(value&&typeof value==='object'?value:{}) as OverwriteState;
/** The items an overwrite recorded for one employee it replaced (the item that holds `replaced`), by employment. */
const replacedItems=<T extends OverwriteItem>(items:readonly T[])=>new Map(items.flatMap(item=>item.employmentId&&item.status==='applied'&&stateOf(item.after).replaced?[[item.employmentId,item] as const]:[]));
const withoutPay=(value:unknown)=>{
 if(!value||typeof value!=='object')return value;
 const state=value as {values?:Record<string,unknown>;raw?:Record<string,unknown>},kept=(fields:Record<string,unknown>)=>Object.fromEntries(Object.entries(fields).filter(([field])=>!isMovementPayField(field)));
 return{...state,...(state.values?{values:kept(state.values)}:{}),...(state.raw?{raw:kept(state.raw)}:{})};
};
/**
 * Import History of an overwrite: the replaced and the imported records of each employee, side by side. The items are the
 * ones row security already let this reader see. Pay is read by reference and shown only under the reader's OWN pay
 * permission for every company of that employee's history (compensation itself is readable by any HR admin); without it the
 * recorded values of every item of the employee lose their pay fields too. Five reads whatever the number of employees:
 * the pay permissions, the names, the companies, the movement types' names, the pay. `items` is returned as the page may show it.
 */
export async function movementOverwriteRecords<T extends OverwriteItem>(ctx:SessionContext,items:readonly T[]):Promise<{employees:MovementOverwrittenEmployee[];items:T[]}>{
 const replaced=replacedItems(items);if(!replaced.size)return{employees:[],items:[...items]};
 return withTenant(ctx,async tx=>{
  const facts=[...replaced].map(([employmentId,item])=>({employmentId,item,state:stateOf(item.after)}));
  const companiesOf=(entry:(typeof facts)[number])=>[...new Set([entry.item.companyId,...entry.state.replaced!.companies??[]])];
  const allowed=await movementHistoryPayEmploymentsTx(tx,facts.map(entry=>({employmentId:entry.employmentId,companyIds:companiesOf(entry)})));
  const people=new Map((await tx.select({id:employment.id,name:person.fullName}).from(employment).innerJoin(person,eq(person.id,employment.personId)).where(and(eq(employment.tenantId,ctx.tenantId),anyUuid(employment.id,facts.map(entry=>entry.employmentId))))).map(row=>[row.id,row.name] as const));
  const names=await previousCompanyNamesTx(tx,ctx,facts.flatMap(entry=>[...entry.state.replaced!.hired?[entry.state.replaced!.hired.companyId]:[],...entry.state.replaced!.previous?previousCompanyIds(entry.state.replaced!.previous):[]]));
  const labels=await movementTypeLabelsTx(tx,ctx);
  // The file's First Hired salary is read the way a replaced record's is: from the salary record it names.
  const hires=new Map(facts.map(entry=>[entry.employmentId,{movementId:null,kind:'hired',effectiveDate:entry.state.effectiveDate??'',recordedBy:{source:'movementImport' as const},cells:{},...(entry.state.replaced!.hired?.salaryId?{pay:{salaryId:entry.state.replaced!.hired.salaryId}}:{})} satisfies MovementPreviousRecord] as const));
  const pay=await previousPayTx(tx,ctx,facts.filter(entry=>allowed.has(entry.employmentId)).flatMap(entry=>[hires.get(entry.employmentId)!,...entry.state.replaced!.previous?.records??[]]));
  const imported=(employmentId:string,payHidden:boolean)=>items.filter(item=>item.employmentId===employmentId&&item.status==='applied'&&!stateOf(item.after).replaced).map(item=>stateOf(item.after))
   .sort((a,b)=>(a.effectiveDate??'').localeCompare(b.effectiveDate??'')||(a.sequence??0)-(b.sequence??0)).map((state):MovementImportedRecordView=>{
    const values=state.values??{},fields=Object.keys(values).filter(field=>field!=='companyId'&&field!=='currency'&&!(payHidden&&isMovementPayField(field)));
    return{label:labels.get(state.eventType??'')??null,kind:state.eventType??'',effectiveDate:state.effectiveDate??'',fields,...(values.companyId?{company:values.companyId}:{}),...(!payHidden&&values.basicSalary?{basicSalary:values.basicSalary,currency:values.currency??null}:{})};
   });
  return{employees:facts.map(({employmentId,state})=>{
    const hire=hires.get(employmentId)!,figures=pay.get(hire),payHidden=!allowed.has(employmentId),record=state.replaced!;
    return{employmentId,employeeCode:state.employeeCode??'',name:people.get(employmentId)??null,payHidden,closedPayrollPeriods:record.closedPayrollPeriods??[],
     previous:record.previous?previousRecordViews(record.previous,names,pay,labels):null,
     imported:[...(record.hired?[{label:null,kind:'hired',effectiveDate:hire.effectiveDate,fields:[],company:names.get(record.hired.companyId)??null,...(figures?.basicSalary?{basicSalary:figures.basicSalary,currency:figures.currency??null}:{})}]:[]),...imported(employmentId,payHidden)]};}),
   items:items.map(item=>item.employmentId&&replaced.has(item.employmentId)&&!allowed.has(item.employmentId)?{...item,before:withoutPay(item.before),after:withoutPay(item.after)}:item)};
 });
}
/** What "Download previous records (Excel)" is filled from: raw values, for the caller to name in the reader's language. */
export type MovementPreviousDownload={employees:{employmentId:string;employeeCode:string;name:string|null;history:MovementPreviousHistory;pay:Map<MovementPreviousRecord,MovementPreviousPayCells>;payHidden:boolean}[];
 /** The companies the kept employees are or were in, for the template's lists. */
 companyIds:string[];names:Map<string,string>};
/**
 * The replaced records of one attempt, for the way back through the same import. Released like the original file (the reader
 * covers every company of the attempt) and only for employees the reader may maintain; null otherwise, and for an attempt
 * that replaced nothing or was saved before the records were kept. Pay is filled in only under the reader's own permission.
 */
export async function movementPreviousDownload(ctx:SessionContext,attemptId:string):Promise<MovementPreviousDownload|null>{
 const attempt=await getImportAttempt(ctx,attemptId);
 if(!attempt||attempt.kind!=='movement'||!attempt.canDownloadSource)return null;
 const replaced=[...replacedItems(attempt.items)].flatMap(([employmentId,item])=>{const state=stateOf(item.after);return state.replaced?.previous?[{employmentId,item,state,history:state.replaced.previous}]:[];});
 if(!replaced.length)return null;
 return withTenant(ctx,async tx=>{
  const people=new Map((await tx.select({id:employment.id,name:person.fullName}).from(employment).innerJoin(person,eq(person.id,employment.personId))
   .where(and(eq(employment.tenantId,ctx.tenantId),anyUuid(employment.id,replaced.map(entry=>entry.employmentId)),sql`app.access_workforce_employment(${employment.id},'workforce.maintain')`))).map(row=>[row.id,row.name] as const));
  const kept=replaced.filter(entry=>people.has(entry.employmentId));if(!kept.length)return null;
  const allowed=await movementHistoryPayEmploymentsTx(tx,kept.map(entry=>({employmentId:entry.employmentId,companyIds:[...new Set([entry.item.companyId,...entry.state.replaced!.companies??[]])]})));
  const pay=await previousPayTx(tx,ctx,kept.filter(entry=>allowed.has(entry.employmentId)).flatMap(entry=>entry.history.records));
  return{companyIds:[...new Set(kept.flatMap(entry=>[entry.item.companyId,...entry.state.replaced!.companies??[]]))],names:await referenceNamesTx(tx,ctx,kept.flatMap(entry=>[...entry.history.records.flatMap(record=>Object.values(record.cells)),...entry.history.corrections.flatMap(correction=>correction.fields.flatMap(field=>[field.before,field.after]))])),
   employees:kept.map(entry=>({employmentId:entry.employmentId,employeeCode:entry.state.employeeCode??'',name:people.get(entry.employmentId)??null,history:entry.history,pay,payHidden:!allowed.has(entry.employmentId)}))};
 });
}
const REFERENCE=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** What to print for every reference a kept record holds: the code an upload accepts (the first code of the catalogue in
 * core/movement-import.ts). One statement; a reference the reader may not read is left blank. */
async function referenceNamesTx(tx:Tx,ctx:SessionContext,values:readonly (string|null|undefined)[]):Promise<Map<string,string>>{
 const ids=[...new Set(values.filter((value):value is string=>!!value&&REFERENCE.test(value)))];if(!ids.length)return new Map();
 const list=uuidArrayParam(ids);
 const rows=await tx.execute<{id:string;name:string|null}>(sql`
  select d.id::text as id,d.name as name from department d where d.tenant_id=${ctx.tenantId}::uuid and d.id=any(${list})
  union all select p.id::text,p.title from position p where p.tenant_id=${ctx.tenantId}::uuid and p.id=any(${list})
  union all select u.id::text,u.code from business_unit u where u.tenant_id=${ctx.tenantId}::uuid and u.id=any(${list})
  union all select g.id::text,g.code from job_grade g where g.tenant_id=${ctx.tenantId}::uuid and g.id=any(${list})
  union all select l.id::text,l.code from location l where l.tenant_id=${ctx.tenantId}::uuid and l.id=any(${list})
  union all select c.id::text,coalesce(nullif(c.company_label,''),nullif(c.registration_no,''),c.legal_name) from company c where c.tenant_id=${ctx.tenantId}::uuid and c.id=any(${list})
  union all select e.id::text,e.employee_code from employment e where e.tenant_id=${ctx.tenantId}::uuid and e.id=any(${list})`);
 return new Map([...rows].flatMap(row=>row.name?[[row.id,row.name] as const]:[]));
}
