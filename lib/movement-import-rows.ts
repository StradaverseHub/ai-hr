/**
 * ac6645ec — the single Movements sheet (ADR-0156). One row per field change: rows with the same Company ID,
 * Employee ID, Effective Date and Event Type form ONE movement. System Fields map onto the existing
 * per-behaviour New Event inputs (the same layout the per-type workbook used), After is the value to record
 * and Before is the value the preparer saw, checked against the record at preview. Company ID is resolved
 * per row by the server; this module only groups and maps.
 */
import {normalizeEmployeeCode,isValidEmployeeCode} from './employee-code';
import {movementImportDate,MOVEMENT_IMPORT_LIMITS,type MovementImportRecord} from './movement-import-contract';
import {movementWorkbookLayout,movementWorkbookScalarChoices,movementWorkbookChoiceLabel,type MovementWorkbookType} from './movement-workbook-layout';
import { MOVEMENT_FORM_IDS, MOVEMENT_HISTORY_DATE_FIELDS, MOVEMENT_HISTORY_FIELDS, movementHistoryDateFields } from './movement-form-contract';
import { MOVEMENT_HISTORY_PAY_FIELDS } from './movement-history-pay';
import { personnelFormLabel } from './personnel-form-contract';
import { HIRE_INFORMATION_FORM_IDS } from './hire-information-form-contract';
import {movementRecordLimits} from './movement-type-csv';
import {personnelImportOptionLookup} from './personnel-import-lookup';
import type {PersonnelLabelResolver} from './personnel-import-contract';
import {EARLIER_BUSINESS_GROUP_NAMES,ORGANISATION_NAME_DEFAULTS} from './organisation-names';
import {EARLIER_MOVEMENT_CAPTIONS,EARLIER_MOVEMENT_HIRED_ENTRIES} from './movement-earlier-captions';
export const MOVEMENT_SHEET='Movements';
/** 646355e5 slice C — template version 4 appends Action, Movement Event ID and Reason to the eight version 3
 * columns. Appending keeps every version 3 column at its position; a version 3 file (or 8-column CSV) is read
 * with those three cells blank, which means Create, exactly as before. */
export const MOVEMENT_COLUMNS=['companyId','employeeId','employeeName','effectiveDate','eventType','systemField','before','after','action','movementId','reason'] as const;
export const MOVEMENT_COLUMNS_V3=MOVEMENT_COLUMNS.slice(0,8);
/** Board 0fa3eb53 — template version 5, "New events" (the default download): Employee ID, Employee Name, Effective
 * Date, Event Type, System Fields, New value and Reason. There is no Company ID (the server derives it from the
 * Employee ID), no Before, and no Action or Movement Event ID (corrections use the version 4 "Correct existing events"
 * template). A version 5 row is read into the version 4 positions (movementCanonicalValues), so one grouping and
 * mapping serves every version. */
export const MOVEMENT_COLUMNS_V5=['employeeId','employeeName','effectiveDate','eventType','systemField','after','reason'] as const;
export type MovementTemplateVersion=3|4|5;
export const movementColumnsFor=(version:MovementTemplateVersion):readonly MovementColumn[]=>version===3?MOVEMENT_COLUMNS_V3:version===5?MOVEMENT_COLUMNS_V5:MOVEMENT_COLUMNS;
export type MovementColumn=typeof MOVEMENT_COLUMNS[number];
const CAPTIONS:Record<MovementColumn,string>={companyId:'Company ID',employeeId:'Employee ID',employeeName:'Employee Name',effectiveDate:'Effective Date',eventType:'Movement Type',systemField:'System Fields',before:'Before',after:'After',action:'Action',movementId:'Movement ID',reason:'Reason'};
/** Version 5 captions After as "New value": there is no Before beside it. */
export const movementColumnCaption=(column:MovementColumn,resolve:PersonnelLabelResolver,version:MovementTemplateVersion=4)=>version===5&&column==='after'?resolve('people.import.movement.sheet.col.newValue','New value'):resolve('people.import.movement.sheet.col.'+column,CAPTIONS[column]);
export const movementColumnCaptions=(resolve:PersonnelLabelResolver,version:MovementTemplateVersion=4)=>movementColumnsFor(version).map(column=>movementColumnCaption(column,resolve,version));
/** A row of any version in the eleven version 4 positions (blank where the version has no column). */
export function movementCanonicalValues(version:MovementTemplateVersion,values:readonly string[]):string[]{
 const columns=movementColumnsFor(version);
 return MOVEMENT_COLUMNS.map(column=>{const at=columns.indexOf(column);return at<0?'':values[at]??'';});
}
export const MOVEMENT_ACTIONS=['create','update','delete','history'] as const;
const ACTION_CAPTIONS={create:'Create',update:'Update',delete:'Delete',history:'Record history'} as const;
/** The Action drop-down value: the translated word; the English word and the code are always accepted too. */
export const movementActionLabel=(action:typeof MOVEMENT_ACTIONS[number],resolve:PersonnelLabelResolver)=>resolve('people.import.movement.sheet.action.'+action,ACTION_CAPTIONS[action]);
/** One sheet row in the eleven version 4 positions; `row` is the spreadsheet row number shown to the user.
 * `template` 5 marks a row of the version 5 "New events" template (Company ID derived, Reason is the Remarks). */
/** Board 3d0e6c77 — `template` 6 marks a row of the one-row-per-event template, its values in that template's own order
 * (lib/movement-import-wide.ts movementWideRowsToRecords reads it). */
export type MovementSheetRow={row:number;values:string[];template?:5|6};
export type MovementSystemField={key:string;label:string};
/** The System Fields an event type may change: the per-behaviour inputs, except the row's own date. */
export function movementSystemFields(type:MovementWorkbookType,resolve:PersonnelLabelResolver):MovementSystemField[]{
 return movementWorkbookLayout(type,resolve).filter(column=>column.role==='input'&&column.key!=='effectiveDate').map(column=>({key:column.key,label:column.label}));
}
export function movementHistorySystemFields(resolve: PersonnelLabelResolver, behaviour?: string): MovementSystemField[] {
 return [...MOVEMENT_HISTORY_FIELDS, ...(behaviour ? movementHistoryDateFields(behaviour) : MOVEMENT_HISTORY_DATE_FIELDS), ...MOVEMENT_HISTORY_PAY_FIELDS, 'remarks' as const].map(key=>({key,label:personnelFormLabel(MOVEMENT_FORM_IDS[key],resolve)}));
}
/** Display value for an event type in the drop-down: its label, or its code where labels repeat. */
export function movementTypeDisplay(types:MovementWorkbookType[],type:MovementWorkbookType,resolve:PersonnelLabelResolver){
 const label=type.label??resolve('people.detail.movement.eventType.'+type.behaviour,type.code);
 return types.filter(other=>(other.label??resolve('people.detail.movement.eventType.'+other.behaviour,other.code)).trim().toLowerCase()===label.trim().toLowerCase()).length>1?type.code:label;
}
const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const key=(value:string)=>value.trim().toLowerCase();
/** Board 3c752416: the level's earlier names (any language) and its names now (any language), as header keys. */
const EARLIER_BUSINESS_GROUP_KEYS=new Set(EARLIER_BUSINESS_GROUP_NAMES.map(key));
const BUSINESS_GROUP_KEYS=new Set([...EARLIER_BUSINESS_GROUP_KEYS,...Object.values(ORGANISATION_NAME_DEFAULTS).flatMap(names=>[key(names['businessGroup.one']),key(names['businessGroup.other'])])]);
/** Board 6d246b0b: whether a header cell is a caption an earlier template printed for this column (any language). */
const isEarlierCaption=(column:MovementColumn,cell:string)=>(column==='eventType'||column==='movementId')&&EARLIER_MOVEMENT_CAPTIONS[column].some(caption=>key(caption)===cell);
const EARLIER_HIRED_KEYS:ReadonlySet<string>=new Set(EARLIER_MOVEMENT_HIRED_ENTRIES.map(key));
/** The header's template version: the eight version 3 captions, all eleven (version 4), or the seven version 5
 * captions; null otherwise. */
export function movementHeaderVersion(header:string[],resolvers:PersonnelLabelResolver[]):MovementTemplateVersion|null{
 const cells=header.map(value=>key(value??''));while(cells.length&&!cells[cells.length-1])cells.pop();
 for(const version of [4,3,5] as const){const columns=movementColumnsFor(version);if(cells.length===columns.length&&columns.every((column,index)=>resolvers.some(resolve=>key(movementColumnCaption(column,resolve,version))===cells[index])||isEarlierCaption(column,cells[index])))return version;}
 return null;
}
/** Header row check. Captions in any shipped language are accepted, and the captions printed before board 6d246b0b;
 * the per-type layouts are refused. */
export function movementHeaderIssue(header:string[],resolvers:PersonnelLabelResolver[]):string|null{
 const cells=header.map(value=>key(value??''));while(cells.length&&!cells[cells.length-1])cells.pop();
 if(movementHeaderVersion(header,resolvers))return null;
 // A changed version 5 header (it starts with Employee ID too) is a changed layout, not a retired one.
 if(cells.some(cell=>resolvers.some(resolve=>key(movementColumnCaption('after',resolve,5))===cell)))return 'workbook_columns_changed';
 // The retired per-type layouts started with Employee ID and had no Company ID / System Fields columns.
 if(['employee id','employee_code','employeecode'].includes(cells[0]??'')||!cells.some(cell=>resolvers.some(resolve=>key(movementColumnCaption('systemField',resolve))===cell)))return 'workbook_old_layout';
 return 'workbook_columns_changed';
}
const UUID_EXACT=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Board 0fa3eb53 — the Hired event as an Event Type: its code, the English word, the event's display name or the
 * template's drop-down entry, in any shipped language. The hire itself is changed only through Correct hire details
 * (core/hire-correction.ts). Step 1 — a Hired row is read as a hire correction (`hired` on the record), and the check
 * accepts it only when the import first removes the employee's existing Movement events (replaceHistory); otherwise
 * it is refused with a pointer to Correct hire details (movement_hire_not_supported). */
export const MOVEMENT_HIRED_TYPE='hired';
export const movementHiredTypeLabel=(resolve:PersonnelLabelResolver)=>resolve('people.detail.movement.eventType.hired','Hired');
/** The version 5 drop-down entry for Hired: it says the row needs the "Overwrite All Existing Movement Records" tick box. */
export const movementHiredListLabel=(resolve:PersonnelLabelResolver)=>resolve('people.import.movement.sheet.hiredListLabel','Hired (only with Overwrite All Existing Movement Records)');
function isHiredType(raw:string,resolvers:PersonnelLabelResolver[]){const value=key(raw);return ['hired','hire','new hired','first hired'].includes(value)||EARLIER_HIRED_KEYS.has(value)||resolvers.some(resolve=>key(movementHiredTypeLabel(resolve))===value||key(movementHiredListLabel(resolve))===value);}
/** Board 0fa3eb53 step 1 — the System Fields a Hired row may name: the hire facts Correct hire details corrects
 * (organisation fields, the hire information, Basic Salary, Payment Method and the type's end date), under the captions
 * the Movement template already uses. Any other System Field on a Hired row is refused by name
 * (movement_hire_field_not_accepted). Remarks is the row's Reason. */
export const MOVEMENT_HIRED_FIELDS=['companyId','joinDate','departmentId','positionId','businessUnitId','locationId','managerEmploymentId','gradeId','employmentType','basicSalary','paymentMethod','contractEndDate','internshipEndDate','confirmationDate','probationValue','probationUnit','extendedProbationValue','extendedProbationUnit','noticeBeforeConfirmationValue','noticeBeforeConfirmationUnit','noticeAfterConfirmationValue','noticeAfterConfirmationUnit','orgDivision','employmentCategory','orgRegion','orgBranch','orgTeam','orgSection','orgLine','orgBase','remarks'] as const;
export type MovementHiredField=(typeof MOVEMENT_HIRED_FIELDS)[number];
export function movementHiredSystemFields(resolve:PersonnelLabelResolver):MovementSystemField[]{return MOVEMENT_HIRED_FIELDS.map(key=>({key,label:personnelFormLabel(key==='joinDate'?HIRE_INFORMATION_FORM_IDS.joinDate:MOVEMENT_FORM_IDS[key],resolve)}));}
function actionOf(raw:string,resolvers:PersonnelLabelResolver[]):typeof MOVEMENT_ACTIONS[number]|null{
 if(!raw)return 'create';
 return MOVEMENT_ACTIONS.find(action=>key(raw)===action||resolvers.some(resolve=>key(movementActionLabel(action,resolve))===key(raw)))??null;
}
/** Group sheet rows into one record per movement. File-level limits use the existing record bounds.
 * Create rows group by company, employee, date and event type. 646355e5 slice C — Update and Delete rows group
 * by company, employee, action and Movement Event ID; their blank Effective Date and Event Type mean "keep". */
export function movementRowsToRecords(rows:MovementSheetRow[],types:MovementWorkbookType[],resolvers:PersonnelLabelResolver[]):{records:MovementImportRecord[];fileErrors:string[]}{
 const entered=rows.filter(row=>row.values.some(value=>(value??'').trim()));
 // d9e33556 — an unchanged download is readable but has nothing to check: say so, not a structure error.
 if(!entered.length)return{records:[],fileErrors:['no_movement_entries']};
 if(entered.length>MOVEMENT_IMPORT_LIMITS.rows)return{records:[],fileErrors:['too_many_rows']};
 const typeLookup=personnelImportOptionLookup(types.map(type=>({value:type.code,label:type.label??type.code,aliases:resolvers.map(resolve=>resolve('people.detail.movement.eventType.'+type.behaviour,type.code))})));
 const records=new Map<string,MovementImportRecord>();
 for(const sheetRow of entered){
  const [companyCode,employeeRaw,employeeName,dateRaw,typeRaw,fieldRaw,beforeRaw,afterRaw,actionRaw,idRaw,reasonRaw]=MOVEMENT_COLUMNS.map((_,index)=>(sheetRow.values[index]??'').trim());
  const employeeCode=normalizeEmployeeCode(employeeRaw),date=movementImportDate(dateRaw)??dateRaw;
  const typeCode=typeRaw&&!typeLookup.isAmbiguous(typeRaw)?typeLookup.get(typeRaw):undefined,type=types.find(t=>t.code===typeCode);
  const action=actionOf(actionRaw,resolvers),correction=action==='update'||action==='delete';
  // Board 0fa3eb53 — a version 5 ("New events") row: no Company ID cell (the server derives it from the Employee ID).
  const v5=sheetRow.template===5,hired=!type&&!!typeRaw&&isHiredType(typeRaw,resolvers);
  const groupKey=action===null?'?action|'+sheetRow.row:correction?[companyCode.toUpperCase(),employeeCode,action,idRaw.toLowerCase()||'?id|'+sheetRow.row].join('|'):[companyCode.toUpperCase(),employeeCode,date,typeCode??(hired?MOVEMENT_HIRED_TYPE:key(typeRaw)),action==='history'?'history':'create'].join('|');
  const typeError=typeLookup.isAmbiguous(typeRaw)?'ambiguous_reference:event_type':'unknown_or_inactive_event_type';
  let record=records.get(groupKey);
  if(!record){
   const hiredCreate=hired&&action==='create';
   record={row:sheetRow.row,employeeCode,companyCode,employeeName:employeeName||undefined,cells:{...(typeRaw||!correction?{kind:typeCode??(hiredCreate?MOVEMENT_HIRED_TYPE:typeRaw)}:{}),...(dateRaw?{effectiveDate:dateRaw}:{})},errors:[],importVersion:2,source:{sheet:MOVEMENT_SHEET,row:sheetRow.row},sourceRows:[],before:{},...(action==='history'?{requestedHistory:true}:{}),
    ...(correction?{action,...(idRaw?{movementId:idRaw.toLowerCase()}:{})}:{}),...(v5?{companyFromEmployee:true as const}:{}),...(hiredCreate?{hired:true as const}:{})};
   if(!companyCode&&!v5)record.errors.push('company_required');
   if(!isValidEmployeeCode(employeeCode))record.errors.push('invalid_employee_code');
   // An unknown Action says nothing about which other rules apply; that one error is the row's message.
   if(action===null)record.errors.push('unknown_action');
   else if(correction){
    if(!idRaw)record.errors.push('movement_id_required');else if(!UUID_EXACT.test(idRaw))record.errors.push('movement_id_unknown');
    if(typeRaw&&!type)record.errors.push(typeError);
    if(dateRaw&&!movementImportDate(dateRaw))record.errors.push('invalid_effective_date');
   }else{
    // Step 1 — a Hired Create row is a hire correction the check accepts only with replaceHistory; Record history
    // cannot carry one.
    if(!typeRaw)record.errors.push('event_type_required');else if(hired&&action==='history')record.errors.push('movement_hire_not_supported');else if(!type&&!hired)record.errors.push(typeError);
    if((action==='history'||type?.behaviour!=='blacklist')&&!movementImportDate(dateRaw))record.errors.push('invalid_effective_date');
   }
   records.set(groupKey,record);
  }else if(correction){
   // One Update or Delete may span several rows; a filled Effective Date or Event Type must agree across them.
   if(dateRaw){if(record.cells.effectiveDate===undefined){record.cells.effectiveDate=dateRaw;if(!movementImportDate(dateRaw))record.errors.push('invalid_effective_date');}else if((movementImportDate(record.cells.effectiveDate)??record.cells.effectiveDate)!==date)record.errors.push('conflicting_values:effectiveDate');}
   if(typeRaw){if(record.cells.kind===undefined){record.cells.kind=typeCode??typeRaw;if(!type)record.errors.push(typeError);}else if(record.cells.kind!==(typeCode??typeRaw))record.errors.push('conflicting_values:kind');}
  }
  record.sourceRows!.push(sheetRow.row);
  const values=[companyCode,employeeRaw,employeeName,dateRaw,typeRaw,fieldRaw,beforeRaw,afterRaw,actionRaw,reasonRaw];
  if(values.some(value=>/^[=+@]/.test(value))||/^[=+@]/.test(idRaw))record.errors.push('formula_input');
  // The Movement Event ID is the one internal reference a row may carry; the server resolves it only within
  // the row's own tenant, company and employee. Every other cell still refuses an internal id.
  if(values.some(value=>UUID.test(value)))record.errors.push('internal_reference_not_allowed');
  if(correction){
   if(reasonRaw){if(record.reason===undefined)record.reason=reasonRaw;else if(record.reason!==reasonRaw)record.errors.push('conflicting_values:reason');}
  }else{
   if(idRaw)record.errors.push('movement_id_not_for_create');
   // Board 0fa3eb53 — on the version 5 template Reason says why the event happened: it is the movement's Remarks
   // (one value per movement). The version 3/4 templates keep Reason for Update and Delete only.
   if(reasonRaw&&v5){if(record.cells.remarks===undefined)record.cells.remarks=reasonRaw;else if(record.cells.remarks!==reasonRaw)record.errors.push('conflicting_values:remarks');}
   else if(reasonRaw)record.errors.push('reason_not_for_create');
  }
  if(action==='delete'){if(fieldRaw||beforeRaw||afterRaw)record.errors.push('not_applicable_on_delete');continue;}
  if(!fieldRaw){if(beforeRaw||afterRaw)record.errors.push('system_field_required');continue;}
  if(['parent company','parentcompany','parent_company','parentcompanyid'].includes(key(fieldRaw))){if(record.ignoredOrganisation?.parentCompany!==undefined)record.errors.push('duplicate_system_field:parentCompany');else record.ignoredOrganisation={...record.ignoredOrganisation,parentCompany:afterRaw};continue;}
  if(record.hired){
   // Board 0fa3eb53 step 1 — a Hired row names hire facts only: a System Field of any event type that Correct hire
   // details does not correct is refused by name; Before is not used (the row replaces the hire, it does not compare).
   const fields=resolvers.flatMap(resolve=>[...movementHiredSystemFields(resolve),...types.flatMap(t=>movementSystemFields(t,resolve))]);
   const field=fields.find(f=>key(f.key)===key(fieldRaw)||key(f.label)===key(fieldRaw));
   if(!field){record.errors.push('unknown_system_field:'+fieldRaw.slice(0,100));continue;}
   if(!(MOVEMENT_HIRED_FIELDS as readonly string[]).includes(field.key)){record.errors.push('movement_hire_field_not_accepted:'+field.key);continue;}
   const hiredField=field.key as MovementHiredField;
   if(beforeRaw)record.errors.push('movement_hire_before_not_used');
   // The company Join Date is a hire fact with no movement field of its own (the Effective Date is the Group Join Date).
   if(hiredField==='joinDate'){
    if(record.hireJoinDate!==undefined){record.errors.push('duplicate_system_field:joinDate');continue;}
    if(!afterRaw){record.errors.push('required:joinDate');continue;}
    record.hireJoinDate=afterRaw;continue;
   }
   if(record.cells[hiredField]!==undefined){record.errors.push('duplicate_system_field:'+field.key);continue;}
   if(!afterRaw){record.errors.push('required:'+field.key);continue;}
   const choices=movementWorkbookScalarChoices(hiredField,types);
   const matched=choices.filter(choice=>key(afterRaw)===key(choice.value)||resolvers.some(resolve=>{const label=movementWorkbookChoiceLabel(choice,resolve);return key(afterRaw)===key(label)||key(afterRaw)===key(choice.value+' · '+label);}));
   record.cells[hiredField]=matched.length===1?matched[0].value:afterRaw;
   continue;
  }
  const fieldType=type??(action==='update'&&!typeRaw?undefined:null);
  if(fieldType===null)continue;
  // An Update that keeps its event type names any System Field of any type; the server then refuses one the
  // movement's own type cannot change (not_applicable), exactly as it does for a Create.
  const fields=resolvers.flatMap(resolve=>action==='history'?movementHistorySystemFields(resolve,type?.behaviour):
   fieldType?movementSystemFields(fieldType,resolve):types.flatMap(t=>movementSystemFields(t,resolve)));
  // Board 3c752416: a System Field named as an earlier template named the level (Business Unit, in any language) is
  // still the Business Group field.
  const field=fields.find(f=>key(f.key)===key(fieldRaw)||key(f.label)===key(fieldRaw)||f.key==='businessUnitId'&&EARLIER_BUSINESS_GROUP_KEYS.has(key(fieldRaw)));
  if(!field&&(['business unit','businessunitid','business_unit'].includes(key(fieldRaw))||BUSINESS_GROUP_KEYS.has(key(fieldRaw)))){if(record.ignoredOrganisation?.businessUnit!==undefined)record.errors.push('duplicate_system_field:businessUnitId');else record.ignoredOrganisation={...record.ignoredOrganisation,businessUnit:afterRaw};continue;}
  if(!field){record.errors.push('unknown_system_field:'+fieldRaw.slice(0,100));continue;}
  if(record.before![field.key]!==undefined||field.key==='incrementAmount'&&record.incrementAmount!==undefined||field.key!=='incrementAmount'&&record.cells[field.key as keyof MovementImportRecord['cells']]!==undefined){record.errors.push('duplicate_system_field:'+field.key);continue;}
  if(action==='update'&&field.key==='incrementAmount'){record.errors.push('increment_amount_not_for_update');continue;}
  // Update: a blank After keeps the recorded value (Before, when filled, is still checked).
  if(!afterRaw&&action!=='update')record.errors.push('required:'+field.key);
  if(action==='history'&&field.key!=='remarks'&&!beforeRaw)record.errors.push('movement_history_before_required');
  if(beforeRaw)record.before![field.key]=beforeRaw;
  if(!afterRaw)continue;
  if(field.key==='incrementAmount'){record.incrementAmount=afterRaw;continue;}
  const formField=field.key as keyof MovementImportRecord['cells'];
  // 1d58019a Step 2 — a termination reason may be one of the organisation's own, under its own name.
  const choices=movementWorkbookScalarChoices(formField,fieldType?[fieldType]:types);
  const matched=choices.filter(choice=>key(afterRaw)===key(choice.value)||resolvers.some(resolve=>{const label=movementWorkbookChoiceLabel(choice,resolve);return key(afterRaw)===key(label)||key(afterRaw)===key(choice.value+' · '+label);}));
  record.cells[formField]=matched.length===1?matched[0].value:afterRaw;
 }
 const list=[...records.values()];
 for(const record of list){if((record.action==='update'||record.action==='delete')&&!record.reason?.trim())record.errors.push('reason_required');record.errors=[...new Set(record.errors)];}
 // The same movement may be named by only one Update or Delete in a file.
 const named=new Map<string,number>();for(const record of list)if(record.movementId)named.set(record.movementId,(named.get(record.movementId)??0)+1);
 for(const record of list)if(record.movementId&&named.get(record.movementId)!>1&&!record.errors.includes('duplicate_movement_id'))record.errors.push('duplicate_movement_id');
 return{records:list,fileErrors:movementRecordLimits(list)};
}
