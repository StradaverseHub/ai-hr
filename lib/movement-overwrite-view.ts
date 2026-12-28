/**
 * Board af21d85f — what the check, the confirmation and Import History say about an "Overwrite All Existing Movement
 * Records" import. Pure and shared by the client screen and the server page, so both describe a record the same way.
 */
import {formatMoney} from './money';
import {movementImportFieldLabel,movementImportIsDetail,movementIssueDate,movementRecordOnlyLabel} from './movement-import-issues';
import type {MovementEmploymentToday,MovementImportEmployee,MovementImportRow} from './movement-import-contract';
import type {PersonnelLabelResolver} from './personnel-import-contract';

/** `ready`: replaced unless HR unticks it. `decide`: the present pay or status would change, so HR must tick it. `left`:
 * it cannot be replaced, or was not chosen. `replaced` and `failed`: what the save did. */
export type MovementOverwriteState='ready'|'decide'|'left'|'replaced'|'failed';
export function movementOverwriteState(employee:Pick<MovementImportEmployee,'fingerprint'|'rows'|'replace'>,saved=false):MovementOverwriteState{
 if(saved)return employee.rows.some(row=>row.status==='imported')?'replaced':employee.rows.some(row=>row.status==='failed')?'failed':'left';
 if(!employee.fingerprint||employee.replace?.blocked||employee.rows.some(row=>row.status!=='valid'))return'left';
 return employee.replace?.needsDecision?.length?'decide':'ready';
}
/** Months in order as unbroken ranges: January to November, not eleven names. */
export function movementMonthRanges(periods:readonly string[]):{from:string;to:string}[]{
 const next=(period:string)=>{const year=Number(period.slice(0,4)),month=Number(period.slice(5,7));return month===12?`${year+1}-01`:`${year}-${String(month+1).padStart(2,'0')}`;};
 const ranges:{from:string;to:string}[]=[];
 for(const period of [...new Set(periods)].filter(value=>/^\d{4}-(?:0[1-9]|1[0-2])$/.test(value)).sort()){const last=ranges.at(-1);if(last&&next(last.to)===period)last.to=period;else ranges.push({from:period,to:period});}
 return ranges;
}
export const movementOverwriteMoney=(amount:string,currency:string|null|undefined)=>formatMoney(amount,currency==='MYR'?'RM':currency);
export type MovementRecordDetail={kind:string;fields:readonly string[];company?:string|null;basicSalary?:string|null;currency?:string|null};
/** One record in a few words: where the employee is and what they are paid, then the other details it set. */
export function movementRecordDetail(record:MovementRecordDetail,resolve:PersonnelLabelResolver,toCompany:(company:string)=>string):string{
 const company=record.company?record.kind==='hired'?record.company:toCompany(record.company):'',salary=record.basicSalary?movementOverwriteMoney(record.basicSalary,record.currency):'';
 const fields=record.fields.filter(field=>movementImportIsDetail(field)&&!(field==='basicSalary'&&salary)).map(field=>movementImportFieldLabel(field,resolve));
 return[company,salary,...new Set(fields),record.fields.includes('recordOnly')?movementRecordOnlyLabel(resolve):''].filter(Boolean).join(', ');
}
/** The same words for a row of the file, from what the check says it does. */
export function movementRowDetail(row:MovementImportRow,resolve:PersonnelLabelResolver,toCompany:(company:string)=>string):string{
 const effect=row.payrollEffect&&'from' in row.payrollEffect?row.payrollEffect:null,placed=row.eventType==='hired'||(row.before?.companyId??null)!==(row.proposed?.companyId??null);
 const changed=[...new Set([...Object.keys(row.before??{}),...Object.keys(row.proposed??{})])].filter(field=>!['companyName','companyId','currency'].includes(field)&&row.before?.[field]!==row.proposed?.[field]);
 // First Hired is described by its company and salary, as in the records it replaces.
 return movementRecordDetail({kind:row.eventType,fields:row.eventType==='hired'?[]:changed,...(placed&&row.companyOnDate?{company:row.companyOnDate}:{}),...(effect?.basicSalary?{basicSalary:effect.basicSalary,currency:effect.currency}:{})},resolve,toCompany);
}
/** The lines of "Employment details today": always the first group, and any other detail only when it changes. */
const ALWAYS=['company','basicSalary','status','firstHired','confirmationDate','years'] as const;
const WHEN_CHANGED=['payMode','rateAmount','department','position','grade','superior'] as const;
const ORDER=['company','basicSalary','payMode','rateAmount','status','department','position','grade','superior','firstHired','confirmationDate','years'] as const;
export type MovementTodayLine=(typeof ORDER)[number];
export function movementTodayLines(today:{before:MovementEmploymentToday;after:MovementEmploymentToday},payHidden:boolean):{field:MovementTodayLine;changes:boolean}[]{
 const value=(side:MovementEmploymentToday,field:MovementTodayLine)=>field==='basicSalary'?JSON.stringify([side.basicSalary??null,side.currency??null]):String(side[field]??'');
 return ORDER.map(field=>({field,changes:value(today.before,field)!==value(today.after,field)}))
  .filter(line=>!(payHidden&&['basicSalary','payMode','rateAmount'].includes(line.field))&&((ALWAYS as readonly string[]).includes(line.field)||((WHEN_CHANGED as readonly string[]).includes(line.field)&&line.changes)));
}
/** The probation end a confirmation comes before, when the check warned about it (`movement_confirmation_early:<date>`). */
export function movementEarlyConfirmation(row:Pick<MovementImportRow,'warnings'>):string|null{
 const warning=row.warnings?.find(value=>value.startsWith('movement_confirmation_early:'));
 return warning?movementIssueDate(warning.slice('movement_confirmation_early:'.length)):null;
}
