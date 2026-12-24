/**
 * Board 8753bcbc — the Movement template read for "Historical records only": one row is one event, exactly as version 6
 * (lib/movement-import-wide.ts) reads it for a normal import, but only Employee ID, Effective Date and the type matter.
 * Every other cell is kept as written, by column, and judged by nothing here: not looked up, not defaulted, not required.
 *
 * What a row can be refused for here depends on the file and the active types alone, never on the day or the employee, so
 * reading the same file again gives the same records (the reviewed input's hash binds them). The employee, the date limits
 * and "already on record" are decided by core/movement-import-historical.ts.
 *
 * Pure: no database and no server import.
 */
import {isValidEmployeeCode,normalizeEmployeeCode} from './employee-code';
import {MOVEMENT_IMPORT_LIMITS,movementImportDate,type MovementImportRecord} from './movement-import-contract';
import {sortHistoricalCells,type HistoricalCells} from './movement-historical-record';
import {isHired,movementWideField,MOVEMENT_WIDE_KEYS,type MovementWideColumn} from './movement-import-wide';
import {movementRecordLimits} from './movement-type-csv';
import type {MovementWorkbookType} from './movement-workbook-layout';
import {personnelImportOptionLookup} from './personnel-import-lookup';
import type {PersonnelLabelResolver} from './personnel-import-contract';

const key=(value:string)=>value.trim().toLowerCase();
/** The types with their own process, which creates more than a history line (decision D8). The import never offers
 * Rehired, so its name is recognised here only to say why. */
const OWN_PROCESS=new Set(['rehire','contractRenewal']);
const isRehired=(raw:string,resolvers:readonly PersonnelLabelResolver[])=>['rehired','rehire','re-hired','re-hire'].includes(key(raw))||resolvers.some(resolve=>key(resolve('people.detail.movement.eventType.rehire','Rehired'))===key(raw));

export function movementHistoricalRowsToRecords(rows:readonly {row:number;values:string[];template?:number}[],types:readonly MovementWorkbookType[],resolvers:readonly PersonnelLabelResolver[]):{records:MovementImportRecord[];fileErrors:string[]}{
 // Only the one-row-per-event layout: the others describe changes (System Field, Before, Update and Delete).
 if(rows.some(row=>row.template!==6))return{records:[],fileErrors:['historical_template_required']};
 const entered=rows.filter(row=>row.values.some(value=>(value??'').trim()));
 if(!entered.length)return{records:[],fileErrors:['no_movement_entries']};
 if(entered.length>MOVEMENT_IMPORT_LIMITS.rows)return{records:[],fileErrors:['too_many_rows']};
 const typeLookup=personnelImportOptionLookup(types.map(type=>({value:type.code,label:type.label??type.code,aliases:resolvers.map(resolve=>resolve('people.detail.movement.eventType.'+type.behaviour,type.code))})));
 const records=entered.map((sheetRow):MovementImportRecord=>{
  const cell=(column:MovementWideColumn)=>(sheetRow.values[MOVEMENT_WIDE_KEYS.indexOf(column)]??'').trim();
  const employeeCode=normalizeEmployeeCode(cell('employeeId')),typeRaw=cell('eventType'),dateRaw=cell('effectiveDate');
  const typeCode=typeRaw&&!typeLookup.isAmbiguous(typeRaw)?typeLookup.get(typeRaw):undefined,type=types.find(t=>t.code===typeCode);
  const hired=!type&&!!typeRaw&&isHired(typeRaw,resolvers),errors:string[]=[];
  const cells:HistoricalCells={};
  for(const column of MOVEMENT_WIDE_KEYS){if(column==='employeeId'||column==='employeeName'||column==='effectiveDate'||column==='eventType')continue;const raw=cell(column);if(raw)cells[column]=raw;}
  if(!isValidEmployeeCode(employeeCode))errors.push('invalid_employee_code');
  // A First Hired row is skipped whatever else it says: the hire is already on record.
  if(!hired){
   if(type&&OWN_PROCESS.has(type.behaviour)||!type&&isRehired(typeRaw,resolvers))errors.push('historical_type_not_supported');
   else if(!type)errors.push('historical_type_unknown');
   if(!movementImportDate(dateRaw))errors.push('historical_date_invalid');
   if(sheetRow.values.some(value=>/^\s*[=+@]/.test(value??'')))errors.push('historical_formula');
   if(type)for(const column of sortHistoricalCells(cells,type.behaviour,true).tooLong)errors.push('historical_text_too_long:'+(movementWideField(column,type.behaviour)??column));
  }
  return{row:sheetRow.row,employeeCode,companyCode:'',employeeName:cell('employeeName')||undefined,cells:{kind:typeCode??(hired?'hired':typeRaw),...(dateRaw?{effectiveDate:dateRaw}:{})},errors,importVersion:2,
   source:{sheet:'Movements',row:sheetRow.row},sourceRows:[sheetRow.row],companyFromEmployee:true,wide:true,...(hired?{hired:true as const}:{}),historical:cells};
 });
 return{records,fileErrors:movementRecordLimits(records)};
}
