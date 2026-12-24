/**
 * Board 8753bcbc — HISTORICAL RECORDS ONLY: a Movement import that keeps old events from another system as a record.
 *
 * A historical record is one `employment.movement.recorded` event with `recordOnly: true` and `historicalImport`
 * ({attemptId, row}). It changed nothing: no assignment, pay, reporting line, date, leave, payroll or letter. The other
 * filled cells of its row are kept in `given`, as written, for the View page only; pay cells go to the protected pay
 * store (core/movement-history-pay.ts) and never into the event.
 *
 * Every reader of Employment History rows either shows such a row with its label or leaves it out: it is never evidence
 * of the employee's details (docs/adr/2026-12-24-movement-historical-records.md lists them).
 *
 * Pure: the browser, the workbook reader, the import owner and the projection share it.
 */
import {MOVEMENT_WIDE_DATE_COLUMNS,MOVEMENT_WIDE_KEYS,movementWideField,type MovementWideColumn} from './movement-import-wide';
import {movementFormFields} from './movement-form-contract';
import {movementImportDate} from './movement-import-contract';

export type HistoricalImportMark={attemptId:string;row:number};
/** The mark of a historical record on an event payload, or null (every other recorded movement). */
export function historicalImportOf(payload:unknown):HistoricalImportMark|null{
 if(!payload||typeof payload!=='object'||Array.isArray(payload))return null;
 const {historicalImport:mark,recordOnly}=payload as {historicalImport?:unknown;recordOnly?:unknown};
 if(recordOnly!==true||!mark||typeof mark!=='object'||Array.isArray(mark))return null;
 const {attemptId,row}=mark as {attemptId?:unknown;row?:unknown};
 return typeof attemptId==='string'&&typeof row==='number'?{attemptId,row}:null;
}

/** The pay columns: their cells are kept in the protected pay store only. */
export const HISTORICAL_PAY_COLUMNS=['basicSalary','payMode','paymentMethod','currency','paymentTerm','rateAmount'] as const satisfies readonly MovementWideColumn[];
export type HistoricalPayColumn=(typeof HISTORICAL_PAY_COLUMNS)[number];
export const isHistoricalPayColumn=(column:string):column is HistoricalPayColumn=>(HISTORICAL_PAY_COLUMNS as readonly string[]).includes(column);
/** The longest detail one cell may hold (Remarks longer). A longer one leaves the row out; it is never cut. */
export const HISTORICAL_TEXT_LIMIT=200;
export const HISTORICAL_REMARKS_LIMIT=2000;
/** The cells of one row as written, by template column (Employee ID, Effective Date and the type are the row itself). */
export type HistoricalCells=Partial<Record<MovementWideColumn,string>>;
/** The details kept on the event, in template order. */
export type HistoricalGiven=Partial<Record<Exclude<MovementWideColumn,HistoricalPayColumn>,string>>;
export type HistoricalPay=Partial<Record<HistoricalPayColumn,string>>;

const IDENTITY:ReadonlySet<MovementWideColumn>=new Set(['employeeId','employeeName','effectiveDate','eventType']);
/** A pay cell as it is kept: a plain amount (a thousands comma is dropped), or a short word (Monthly, MYR, Bank transfer).
 * Null: not usable, ignored. */
export function historicalPayValue(column:HistoricalPayColumn,raw:string):string|null{
 if(column==='basicSalary'||column==='rateAmount'){
  const amount=/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(raw)?raw.replace(/,/g,''):raw;
  return /^\d{1,10}(?:\.\d{1,2})?$/.test(amount)?amount:null;
 }
 return raw.length<=HISTORICAL_TEXT_LIMIT?raw:null;
}
/** Whether an event of this behaviour uses a template column at all (New Event would show the field). Group Join Date
 * and Join Date belong to the events that are about them. */
export function historicalColumnApplies(column:MovementWideColumn,behaviour:string):boolean{
 if(IDENTITY.has(column))return true;
 if(column==='groupJoinDate')return behaviour==='historicalHire'||behaviour==='groupJoinDateCorrection';
 if(column==='joinDate')return behaviour==='historicalHire'||behaviour==='joinDateChange';
 const field=movementWideField(column,behaviour);
 // A Termination takes a Resignation Date when it was for resignation: the record keeps whichever date was written.
 return !!field&&(movementFormFields(behaviour,'resignation') as string[]).includes(field);
}
/** The columns whose absence the check mentions ("It stays blank"): the details an event of this kind is about. */
export function historicalExpectedColumns(behaviour:string):MovementWideColumn[]{
 switch(behaviour){
  case 'secondment':case 'actingPosition':case 'probationExtension':case 'termination':return['lastWorkingDate'];
  case 'resignation':return['resignationDate','lastWorkingDate'];
  case 'increment':case 'salaryAdjustment':return['basicSalary'];
  case 'entityTransfer':return['companyId'];
  default:return[];
 }
}
/** One row's cells, sorted into what is kept, what is not used by this event type and what cannot be kept. */
export function sortHistoricalCells(cells:HistoricalCells,behaviour:string,payAccess:boolean){
 const given:HistoricalGiven={},pay:HistoricalPay={},ignored:MovementWideColumn[]=[],payNotUsable:HistoricalPayColumn[]=[],tooLong:MovementWideColumn[]=[];let payWithheld=false;
 for(const column of MOVEMENT_WIDE_KEYS){
  const raw=cells[column]?.trim();if(!raw||IDENTITY.has(column))continue;
  if(!historicalColumnApplies(column,behaviour)){ignored.push(column);continue;}
  if(isHistoricalPayColumn(column)){
   if(!payAccess){payWithheld=true;continue;}
   const value=historicalPayValue(column,raw);if(value===null)payNotUsable.push(column);else pay[column]=value;
   continue;
  }
  if(raw.length>(column==='remarks'?HISTORICAL_REMARKS_LIMIT:HISTORICAL_TEXT_LIMIT)){tooLong.push(column);continue;}
  given[column as keyof HistoricalGiven]=raw;
 }
 const blank=historicalExpectedColumns(behaviour).filter(column=>!cells[column]?.trim());
 return{given,pay,ignored,payNotUsable,payWithheld,tooLong,blank};
}
/** The details kept on an event, read back in template order; anything that is not text under a template column is dropped. */
export function historicalGivenOf(payload:unknown):{column:MovementWideColumn;value:string}[]{
 const given=payload&&typeof payload==='object'&&!Array.isArray(payload)?(payload as {given?:unknown}).given:null;
 if(!given||typeof given!=='object'||Array.isArray(given))return[];
 return MOVEMENT_WIDE_KEYS.flatMap(column=>{const value=(given as Record<string,unknown>)[column];return !isHistoricalPayColumn(column)&&typeof value==='string'&&value?[{column,value}]:[];});
}
/** One kept detail as the View page shows it: a real date in the screens' own format, an amount with its thousands
 * grouped, and anything else exactly as written. */
export function historicalValueText(column:MovementWideColumn,value:string,formatDate:(iso:string)=>string):string{
 if(MOVEMENT_WIDE_DATE_COLUMNS.has(column)){const iso=movementImportDate(value);return iso?formatDate(iso):value;}
 const amount=column==='basicSalary'||column==='rateAmount'?/^(\d+)(?:\.(\d{1,2}))?$/.exec(value):null;
 return amount?`${amount[1].replace(/\B(?=(?:\d{3})+$)/g,',')}.${(amount[2]??'').padEnd(2,'0')}`:value;
}
/** The End date the list shows: the row's Last Working Date when it is a real date. Display only. */
export function historicalEndDate(payload:unknown):string|null{
 const raw=historicalGivenOf(payload).find(item=>item.column==='lastWorkingDate')?.value;
 return raw?movementImportDate(raw):null;
}
