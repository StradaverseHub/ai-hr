/**
 * Board 3d0e6c77 — the Movement import template version 6, "Movement events (one row per event)".
 *
 * One header row in the order of the customer's sample (Employee ID … Rate), then Work Location, Termination Reason,
 * Contract End Date and Remarks, which some events cannot be saved without. ONE ROW IS ONE EVENT: the row's filled
 * cells become one MovementImportRecord whose cells are keyed by the New Event form field (lib/movement-form-contract.ts),
 * so the check, the commit and the Error Log handle it exactly as a record of the long layouts (ADR-0156). A blank cell
 * means "no change"; it is never read as a clear.
 *
 * Three columns depend on the event type: Resignation Date is a Resignation's resignation date and a Termination's
 * resignation date; Last Working Date is the end date of the event (the last working day of a Resignation or
 * Termination, and the end of a Probation Extension, Secondment or Acting Position). Group Join Date (First Hired) and
 * Join Date are hire facts: a Hired row corrects them; any other row may only repeat the values in force.
 *
 * Pure: no database and no server import, so the CSV reader, the signed workbook reader and the tests share it.
 */
import {normalizeEmployeeCode,isValidEmployeeCode} from './employee-code';
import {movementImportDate,MOVEMENT_IMPORT_LIMITS,type MovementImportRecord} from './movement-import-contract';
import {movementWorkbookScalarChoices,movementWorkbookChoiceLabel,type MovementWorkbookType} from './movement-workbook-layout';
import type {MovementFormField} from './movement-form-contract';
import {movementRecordLimits} from './movement-type-csv';
import {personnelImportOptionLookup} from './personnel-import-lookup';
import type {PersonnelLabelResolver} from './personnel-import-contract';
import {EARLIER_BUSINESS_GROUP_NAMES,ORGANISATION_NAME_DEFAULTS} from './organisation-names';
import {EARLIER_MOVEMENT_CAPTIONS} from './movement-earlier-captions';

export const MOVEMENT_WIDE_VERSION=6;
/** The columns in template order: [key, English caption]. The key is the New Event form field where there is one. */
export const MOVEMENT_WIDE_COLUMNS=[
 ['employeeId','Employee ID'],
 ['employeeName','Employee Name (Optional)'],
 ['effectiveDate','Effective Date'],
 ['eventType','Movement Type'],
 ['companyId','Company'],
 ['businessUnitId',ORGANISATION_NAME_DEFAULTS.en['businessGroup.one']],
 ['departmentId','Department'],
 ['positionId','Position'],
 ['gradeId','Job Grade'],
 ['employmentType','Employment Type'],
 ['orgDivision','Division'],
 ['orgBranch','Branch'],
 ['orgRegion','Region'],
 ['orgLine','Line'],
 ['orgSection','Section'],
 ['orgTeam','Team'],
 ['orgBase','Base'],
 ['employmentCategory','Category'],
 ['groupJoinDate','Group Join Date (First Hired)'],
 ['joinDate','Join Date'],
 // The sample's own captions: an em dash (U+2014) with a space on each side.
 ['probationValue','Probation Period — Value'],
 ['probationUnit','Probation Period — Unit'],
 ['extendedProbationValue','Extended Probation Period — Value'],
 ['extendedProbationUnit','Extended Probation Period — Unit'],
 ['confirmationDate','Confirmation Date'],
 ['noticeBeforeConfirmationValue','Notice Before Confirmation — Value'],
 ['noticeBeforeConfirmationUnit','Notice Before Confirmation — Unit'],
 ['noticeAfterConfirmationValue','Notice After Confirmation — Value'],
 ['noticeAfterConfirmationUnit','Notice After Confirmation — Unit'],
 ['tenderResignationDate','Tender Resignation Date'],
 ['resignationDate','Resignation Date'],
 ['lastWorkingDate','Last Working Date'],
 ['managerEmploymentId','Direct Superior'],
 ['basicSalary','Basic salary'],
 ['payMode','Pay Mode'],
 ['paymentMethod','Payment Method'],
 ['currency','Currency'],
 ['paymentTerm','Payment Term'],
 ['rateAmount','Rate (per day) / (per hours)'],
 // Added after the sample's columns: some events cannot be saved without them.
 ['locationId','Work Location'],
 ['terminationReasonCode','Termination Reason'],
 ['contractEndDate','Contract End Date'],
 ['remarks','Remarks'],
] as const;
export type MovementWideColumn=(typeof MOVEMENT_WIDE_COLUMNS)[number][0];
export const MOVEMENT_WIDE_KEYS:readonly MovementWideColumn[]=MOVEMENT_WIDE_COLUMNS.map(([key])=>key);
/** Other spellings accepted on upload, in addition to the caption in every shipped language. */
// Board 3c752416: Business Unit was the caption (in every language) before the level became the Business Group.
// Board 6d246b0b: Event Type was the caption (in every language) before it became Movement Type.
const ALIASES:Partial<Record<MovementWideColumn,string[]>>={employmentType:['Employement Type'],eventType:[...EARLIER_MOVEMENT_CAPTIONS.eventType],companyId:['Company'],businessUnitId:['Business Unit',...EARLIER_BUSINESS_GROUP_NAMES],employeeName:['Employee Name'],rateAmount:['Rate','Rate (per day)','Rate (per hours)','Rate (per hour)'],
 // Board 3d0e6c77 review — the captions printed before the sample's own were adopted, still accepted.
 basicSalary:['Basic Salary'],probationValue:['Probation Period'],probationUnit:['Probation Period Unit'],extendedProbationValue:['Extended Probation Period'],
 extendedProbationUnit:['Extended Probation Period Unit'],noticeBeforeConfirmationValue:['Notice Before Confirmation'],noticeBeforeConfirmationUnit:['Notice Before Confirmation Unit'],
 noticeAfterConfirmationValue:['Notice After Confirmation'],noticeAfterConfirmationUnit:['Notice After Confirmation Unit']};
/** The columns whose cells are dates (Excel may store them as serial numbers). */
export const MOVEMENT_WIDE_DATE_COLUMNS:ReadonlySet<MovementWideColumn>=new Set(['effectiveDate','groupJoinDate','joinDate','confirmationDate','tenderResignationDate','resignationDate','lastWorkingDate','contractEndDate']);
/** The columns with a drop-down list of fixed choices (Event Type has its own list). */
export const MOVEMENT_WIDE_CHOICE_COLUMNS=['employmentType','probationUnit','extendedProbationUnit','noticeBeforeConfirmationUnit','noticeAfterConfirmationUnit','payMode','paymentMethod','paymentTerm','terminationReasonCode'] as const satisfies readonly MovementWideColumn[];

const ENGLISH=new Map<MovementWideColumn,string>(MOVEMENT_WIDE_COLUMNS);
export const movementWideCaption=(column:MovementWideColumn,resolve:PersonnelLabelResolver)=>resolve('people.import.movement.wide.col.'+column,ENGLISH.get(column)!);
export const movementWideCaptions=(resolve:PersonnelLabelResolver)=>MOVEMENT_WIDE_KEYS.map(column=>movementWideCaption(column,resolve));
/** As the version 3 to 5 header match does (lib/movement-import-rows.ts): case and surrounding spaces only. */
const key=(value:string)=>value.trim().toLowerCase();
/** Whether a header cell names this column: its caption in any shipped language, or an accepted alias. */
export function movementWideHeaderMatches(column:MovementWideColumn,cell:string,resolvers:readonly PersonnelLabelResolver[]){
 const value=key(cell);
 return resolvers.some(resolve=>key(movementWideCaption(column,resolve))===value)||(ALIASES[column]??[]).some(alias=>key(alias)===value);
}
/** The customer's sample ends at Rate (per day) / (per hours): its 39 columns are the shortest version 6 header. */
export const MOVEMENT_WIDE_SAMPLE_WIDTH=MOVEMENT_WIDE_KEYS.indexOf('rateAmount')+1;
/** The number of version 6 columns a header row names, in order (trailing blank cells ignored): every column, or the
 * sample's 39 and any of the four added after them; 0 when the row is not the version 6 layout. */
export function movementWideHeaderWidth(header:readonly string[],resolvers:readonly PersonnelLabelResolver[]){
 const cells=header.map(value=>value??'');while(cells.length&&!cells[cells.length-1].trim())cells.pop();
 if(cells.length<MOVEMENT_WIDE_SAMPLE_WIDTH||cells.length>MOVEMENT_WIDE_KEYS.length)return 0;
 return cells.every((cell,index)=>movementWideHeaderMatches(MOVEMENT_WIDE_KEYS[index],cell,resolvers))?cells.length:0;
}
/** True when a header row is the version 6 layout. */
export const movementWideHeader=(header:readonly string[],resolvers:readonly PersonnelLabelResolver[])=>movementWideHeaderWidth(header,resolvers)>0;
/** The caption of the column that fills a form field (the Error Log and the Reference sheet name the column HR sees). */
export function movementWideFieldCaption(field:string,resolve:PersonnelLabelResolver):string|null{
 const column=field==='hiredOn'?'groupJoinDate':field==='endDate'?'lastWorkingDate':field==='resignationEffectiveDate'?'resignationDate':field;
 return (MOVEMENT_WIDE_KEYS as readonly string[]).includes(column)?movementWideCaption(column as MovementWideColumn,resolve):null;
}
/**
 * The form field a column fills on a row of this behaviour. Resignation Date: a Resignation's resignation date
 * (resignationEffectiveDate), otherwise the resignation date (a Termination for resignation, or a value that must repeat
 * the one in force). Last Working Date: the event's end date.
 */
export function movementWideField(column:MovementWideColumn,behaviour:string|undefined):MovementFormField|'hiredOn'|'joinDate'|null{
 if(column==='employeeId'||column==='employeeName'||column==='effectiveDate'||column==='eventType')return null;
 if(column==='groupJoinDate')return 'hiredOn';
 if(column==='joinDate')return 'joinDate';
 if(column==='resignationDate')return behaviour==='resignation'?'resignationEffectiveDate':'resignationDate';
 if(column==='lastWorkingDate')return 'endDate';
 return column;
}
const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** The Hired event as an Event Type on this template: Hired, New Hired or First Hired, or the translated name. */
export function isHired(raw:string,resolvers:readonly PersonnelLabelResolver[]){
 const value=key(raw);
 return ['hired','hire','new hired','new hire','first hired','first hire'].includes(value)||resolvers.some(resolve=>key(resolve('people.detail.movement.eventType.hired','Hired'))===value||key(resolve('people.import.movement.wide.hiredLabel','Hired (first hire)'))===value);
}
/** The Event Type drop-down entry for Hired on this template. */
export const movementWideHiredLabel=(resolve:PersonnelLabelResolver)=>resolve('people.import.movement.wide.hiredLabel','Hired (first hire)');
/** One sheet row in the version 6 column order; `row` is the spreadsheet row number shown to the user. */
export type MovementWideSheetRow={row:number;values:string[]};
/**
 * Version 6 rows into records: one record per row (no grouping), the company from the Employee ID. Each filled cell
 * becomes the record's cell for the field it fills; a choice cell may hold the code or its shown name.
 */
export function movementWideRowsToRecords(rows:readonly MovementWideSheetRow[],types:readonly MovementWorkbookType[],resolvers:readonly PersonnelLabelResolver[]):{records:MovementImportRecord[];fileErrors:string[]}{
 const entered=rows.filter(row=>row.values.some(value=>(value??'').trim()));
 if(!entered.length)return{records:[],fileErrors:['no_movement_entries']};
 if(entered.length>MOVEMENT_IMPORT_LIMITS.rows)return{records:[],fileErrors:['too_many_rows']};
 const typeLookup=personnelImportOptionLookup(types.map(type=>({value:type.code,label:type.label??type.code,aliases:resolvers.map(resolve=>resolve('people.detail.movement.eventType.'+type.behaviour,type.code))})));
 const records:MovementImportRecord[]=[];
 for(const sheetRow of entered){
  const cell=(column:MovementWideColumn)=>(sheetRow.values[MOVEMENT_WIDE_KEYS.indexOf(column)]??'').trim();
  const employeeCode=normalizeEmployeeCode(cell('employeeId')),typeRaw=cell('eventType'),dateRaw=cell('effectiveDate');
  const typeCode=typeRaw&&!typeLookup.isAmbiguous(typeRaw)?typeLookup.get(typeRaw):undefined,type=types.find(t=>t.code===typeCode);
  const hired=!type&&!!typeRaw&&isHired(typeRaw,resolvers);
  // companyCode '' marks a per-row company that the check derives from the Employee ID (as version 5 does).
  const record:MovementImportRecord={row:sheetRow.row,employeeCode,companyCode:'',employeeName:cell('employeeName')||undefined,cells:{kind:typeCode??(hired?'hired':typeRaw),...(dateRaw?{effectiveDate:dateRaw}:{})},errors:[],importVersion:2,
   source:{sheet:'Movements',row:sheetRow.row},sourceRows:[sheetRow.row],companyFromEmployee:true,wide:true,...(hired?{hired:true as const}:{})};
  if(!isValidEmployeeCode(employeeCode))record.errors.push('invalid_employee_code');
  if(!typeRaw)record.errors.push('event_type_required');
  else if(!type&&!hired)record.errors.push(typeLookup.isAmbiguous(typeRaw)?'ambiguous_reference:event_type':'unknown_or_inactive_event_type');
  if(type?.behaviour!=='blacklist'&&!movementImportDate(dateRaw))record.errors.push('invalid_effective_date');
  const values=sheetRow.values.map(value=>(value??'').trim());
  if(values.some(value=>/^[=+@]/.test(value)))record.errors.push('formula_input');
  if(values.some(value=>UUID.test(value)))record.errors.push('internal_reference_not_allowed');
  for(const column of MOVEMENT_WIDE_KEYS){
   const raw=cell(column);if(!raw)continue;
   const field=movementWideField(column,type?.behaviour);if(!field)continue;
   if(field==='hiredOn'){record.hireGroupJoinDate=raw;continue;}
   if(field==='joinDate'){record.hireJoinDate=raw;continue;}
   if(field==='remarks'){record.cells.remarks=raw;continue;}
   const choices=(MOVEMENT_WIDE_CHOICE_COLUMNS as readonly string[]).includes(column)?movementWorkbookScalarChoices(field,type?[type]:types):[];
   const matched=choices.filter(choice=>key(raw)===key(choice.value)||resolvers.some(resolve=>{const label=movementWorkbookChoiceLabel(choice,resolve);return key(raw)===key(label)||key(raw)===key(choice.value+' · '+label);}));
   record.cells[field]=matched.length===1?matched[0].value:raw;
  }
  for(const [field,raw]of [['hiredOn',record.hireGroupJoinDate],['joinDate',record.hireJoinDate]] as const)if(raw&&!movementImportDate(raw))record.errors.push('invalid_date:'+field);
  record.errors=[...new Set(record.errors)];
  records.push(record);
 }
 return{records,fileErrors:movementRecordLimits(records)};
}
