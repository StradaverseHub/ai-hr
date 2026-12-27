/**
 * Board af21d85f — "Download previous records (Excel)": the one-row Movement template (version 6) filled with the records an
 * "Overwrite All Existing Movement Records" import replaced. Uploading it with that option ticked is the way back, through
 * the same check as any other file. Information Corrected records are not movements: they are listed on a second sheet, for
 * reference. No internal id is printed: a reference shows the code an upload accepts, or stays blank.
 */
import type {movementImportTemplateData} from '../core/movement-import';
import type {MovementPreviousDownload} from '../core/movement-import-previous';
import {buildMovementWorkbook} from './movement-workbook.server';
import {movementImportFieldLabel} from './movement-import-issues';
import {movementTemplateDate} from './movement-import-contract';
import {MOVEMENT_WIDE_CHOICE_COLUMNS,MOVEMENT_WIDE_DATE_COLUMNS,MOVEMENT_WIDE_KEYS,movementWideCaption,movementWideHiredLabel,type MovementWideColumn} from './movement-import-wide';
import {movementTypeDisplay} from './movement-import-rows';
import {movementWorkbookChoiceLabel,movementWorkbookScalarChoices} from './movement-workbook-layout';
import type {MovementFormField} from './movement-form-contract';
import type {PersonnelLabelResolver} from './personnel-import-contract';

const REFERENCE=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** The upload refuses a cell that starts like a formula; a remark that does keeps its text behind an apostrophe. */
const plain=(value:string)=>/^[=+@]/.test(value.trim())?"'"+value.trim():value;
/** On First Hired the template refuses these: they belong to the Payroll tab. */
const NOT_ON_HIRED:ReadonlySet<string>=new Set(['currency','payMode','paymentTerm','rateAmount']);

export function movementPreviousRows(source:MovementPreviousDownload,types:Awaited<ReturnType<typeof movementImportTemplateData>>['types'],resolve:PersonnelLabelResolver){
 const typeOf=(kind:string)=>types.find(type=>type.code===kind)??types.find(type=>type.behaviour===kind);
 const shown=(column:MovementWideColumn,value:string,kind:string)=>{
  if(REFERENCE.test(value))return source.names.get(value)??'';
  if(MOVEMENT_WIDE_DATE_COLUMNS.has(column))return movementTemplateDate(value);
  if((MOVEMENT_WIDE_CHOICE_COLUMNS as readonly string[]).includes(column)){const type=typeOf(kind),choice=movementWorkbookScalarChoices(column as MovementFormField,type?[type]:types).find(option=>option.value===value);return choice?movementWorkbookChoiceLabel(choice,resolve):value;}
  return plain(value);
 };
 const rows=source.employees.flatMap(employee=>employee.history.records.map(record=>{
  const type=typeOf(record.kind),cells={...record.cells,...employee.pay.get(record)};
  const row:Partial<Record<MovementWideColumn,string>>={employeeId:employee.employeeCode,employeeName:employee.name??'',effectiveDate:movementTemplateDate(record.effectiveDate),eventType:record.kind==='hired'?movementWideHiredLabel(resolve):type?movementTypeDisplay(types,type,resolve):record.kind};
  for(const column of MOVEMENT_WIDE_KEYS){const value=cells[column];if(value&&!row[column]&&!(record.kind==='hired'&&NOT_ON_HIRED.has(column)))row[column]=shown(column,value,record.kind);}
  return row;}));
 const value=(raw:string|null)=>raw===null?'':REFERENCE.test(raw)?source.names.get(raw)??'':movementTemplateDate(raw);
 const corrections=source.employees.flatMap(employee=>employee.history.corrections.flatMap(correction=>correction.fields.map(field=>[employee.employeeCode,employee.name??'',movementTemplateDate(correction.effectiveOn),movementImportFieldLabel(field.field,resolve),plain(value(field.before)),plain(value(field.after))])));
 return{rows,corrections};
}
export async function buildMovementPreviousWorkbook(p:{tenantId:string;source:MovementPreviousDownload;template:Awaited<ReturnType<typeof movementImportTemplateData>>;resolve:PersonnelLabelResolver}){
 const {rows,corrections}=movementPreviousRows(p.source,p.template.types,p.resolve),word=(key:string,fallback:string)=>p.resolve('people.import.movement.replace.'+key,fallback);
 const heads=[...(['employeeId','employeeName','effectiveDate'] as const).map(column=>movementWideCaption(column,p.resolve)),p.resolve('people.importHistory.log.field','Detail'),p.resolve('people.importHistory.log.before','Before'),p.resolve('people.importHistory.log.after','After')];
 return buildMovementWorkbook({tenantId:p.tenantId,types:p.template.types,companies:p.template.companies,allCompanies:p.template.allCompanies,tooMany:p.template.tooMany,resolve:p.resolve,version:6,
  filled:{rows,corrections:corrections.length?[heads,...corrections]:[],instructions:[
   word('previousGuide','This file holds the movement records that “Overwrite All Existing Movement Records” replaced. To go back to them, upload it on the Movement Import page with that option ticked, and check it before you confirm.'),
   word('previousGuideLimits','A file takes at most 200 rows and 50 employees. If this file has more, split it and keep all the rows of one employee together.'),
   ...(corrections.length?[word('previousGuideCorrections','The Information Corrected sheet lists the corrections that were withdrawn. It is for reference only and is not imported.')]:[]),
   ...(p.source.employees.some(employee=>employee.payHidden)?[word('previousGuidePay','The pay columns are blank for employees whose pay you may not see. Do not import those employees back without their pay.')]:[])]}});
}
