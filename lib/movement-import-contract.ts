/** Movement import transports New Event inputs; it never owns employment facts. */
import {parseCsv} from './csv';
import {isCalendarDate} from './calendar-date';
import {normalizeEmployeeCode,isValidEmployeeCode} from './employee-code';
import {MOVEMENT_FORM_IDS,movementFormFields,movementFormRequired,type MovementFormField} from './movement-form-contract';
import {personnelScalarIssue} from './personnel-import-contract';
import {personnelFormField} from './personnel-form-contract';
import type {HistoricalCells} from './movement-historical-record';
import type {MovementWideColumn} from './movement-import-wide';
export const MOVEMENT_IMPORT_LIMITS={bytes:900000,rows:200,perEmployee:20,employees:50,statementMs:5000,lockMs:1000,employeeMs:15000,requestMs:45000,historyRows:10000,referenceRows:10000} as const;
export const MOVEMENT_IMPORT_FIELDS=Object.keys(MOVEMENT_FORM_IDS).filter((key):key is MovementFormField=>key!=='reason');
export const MOVEMENT_IMPORT_COLUMNS=['employee_code',...MOVEMENT_IMPORT_FIELDS.map(field=>field==='kind'?'event_type':field.replace(/[A-Z]/g,c=>'_'+c.toLowerCase()))];
export const MOVEMENT_IMPORT_HEADERS=['Employee ID',...MOVEMENT_IMPORT_FIELDS.map(field=>field==='kind'?'EventType':field==='effectiveDate'?'EffectiveDate':field.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,c=>c.toUpperCase()))];
/** ac6645ec — `companyCode` (Company ID cell) is resolved per record by the server into `companyId`; `before`
 * holds the Before cells by System Field key; `sourceRows` lists every sheet row of one grouped movement. */
/** 646355e5 slice C — `action` (blank = create) and `movementId`/`reason` come from the version 4 columns; an
 * Update or Delete names ONE existing movement, resolved only within the row's tenant, company and employee. */
export type MovementImportAction='create'|'update'|'delete';
export type MovementImportRecord={row:number;employeeCode:string;
 /** Board 4604dccc r3 — set by the check (always) and the commit (the user's closed-payroll box), never by a file:
  *  a Group Join Date Correction / Join Date Change row may then move across closed payroll, which stays as paid. */
 acknowledgeClosedPayroll?:boolean;cells:Partial<Record<MovementFormField,string>>;ignoredOrganisation?:{parentCompany?:string;businessUnit?:string};errors:string[];incrementAmount?:string;importVersion?:2;source?:{sheet:string;row:number};companyCode?:string;companyId?:string;employeeName?:string;before?:Record<string,string>;sourceRows?:number[];action?:MovementImportAction;movementId?:string;reason?:string;
 /** Board 154511c4 — classified as history for this employee (see core/movement-history.ts classifyHistoryRows). */
 history?:boolean;requestedHistory?:boolean;
 /** Board 0fa3eb53 — a version 5 ("New events") row: the file has no Company ID; the server resolves the company
  *  from the Employee ID (core/movement-import.ts resolveRecordCompanies) and refuses an ambiguous or unknown one. */
 companyFromEmployee?:true;
 /** Board 0fa3eb53 step 1 — a Hired row (Event Type Hired). It is accepted only by a check that removes the
  *  employee's existing Movement events first (replaceHistory); its System Fields become a hire correction
  *  (core/movement-import-replace.ts) and its Effective Date the corrected hire date. */
 hired?:true;
 /** Board 0fa3eb53 step 1 — a Hired row's Join Date ([[legalEntity.one]] join date), as entered; checked by Correct hire details. */
 hireJoinDate?:string;
 /** Board 3d0e6c77 — a row of the version 6 "one row per event" template (lib/movement-import-wide.ts). Its cells are the
  *  columns HR filled; a filled cell the event type cannot change is dropped when it repeats the value in force on the row's
  *  date (core/movement-import.ts wideInForceTx) and refused (not_applicable) when it differs. */
 wide?:true;
 /** Board 3d0e6c77 — the Group Join Date (First Hired) column, as entered. On a Hired row it is the corrected Group Join
  *  Date; on any other row it must repeat the value in force. */
 hireGroupJoinDate?:string;
 /** Board 8753bcbc — a row read for "Historical records only" (lib/movement-historical-rows.ts): its other cells as
  *  written, by template column. Never set for an ordinary import, so its records (and their hash) are unchanged. */
 historical?:HistoricalCells};
export type MovementImportRow={row:number;employeeCode:string;eventType:string;effectiveDate:string;status:'valid'|'invalid'|'excluded'|'imported'|'failed';errors:string[];warnings?:string[];source?:{sheet:string;row:number};sourceRows?:number[];companyCode?:string;baselineDate?:string;before?:Record<string,string|null>;proposed?:Record<string,string|null>;scheduled?:boolean;payrollFlaggedPeriods?:string[];action?:MovementImportAction;movementId?:string;closedPayrollPeriods?:string[];
 /** Board 154511c4 — recorded as history: the period [from, to] is rewritten with the Before values. */
 history?:{from:string;to:string};
 /** Board 0fa3eb53 — the check's Payroll effect column (core/movement.ts movementPayrollEffect). */
 payrollEffect?:MovementImportPayrollEffect;
 /** Board 0eb763ed — the Direct Superior in force on the row's date once applied. `fromRow`: this row set it; otherwise
  *  it is kept with its own record since `since`. `name` is null when there is none or it is outside the importer's access
  *  (`since` null: no Direct Superior on that date). */
 superior?:{name:string|null;since:string|null;fromRow:boolean};
 /** Board 7117b03e — the company the employee is in on the row's date once applied (an Entity Transfer row: its
  *  destination), as the Company drop-down names it. */
 companyOnDate?:string;
 /** Board 8753bcbc — what a "Historical records only" check says about the row. Names columns only; never a pay value. */
 historical?:MovementHistoricalRowResult;
 /** Board af21d85f — an overwrite's check: the name the organisation gave this movement type, when it has its own. */
 typeLabel?:string};
/** Board 8753bcbc — one row of a "Historical records only" check. `skipped`: nothing to record (the hire, an event
 * already on record, or the same event earlier in the file). The rest is for a row that will be recorded: the details
 * kept as written, the pay columns kept in the protected pay store, the columns this type does not use, the expected
 * details that stay blank, the pay cells that are not a plain amount, whether pay was left out (no payroll access) and
 * the recorded exit date the row falls after. */
export type MovementHistoricalRowResult={skipped?:'hired'|'recorded'|'repeated';given?:{column:MovementWideColumn;value:string}[];payKept?:MovementWideColumn[];ignored?:MovementWideColumn[];
 blank?:MovementWideColumn[];payNotUsable?:MovementWideColumn[];payWithheld?:true;afterExit?:string;
 /** The type's behaviour and, when the user renamed it in Movement Settings, its own name. */
 behaviour?:string;typeLabel?:string};
/** Board 0fa3eb53 — what a checked movement hands to payroll. `historyOnly`: a Record history row, whose pay is kept as
 * evidence and never reaches live payroll. Otherwise the Basic Salary record and/or Payment Method that apply from
 * `from`; neither present means no payroll effect. */
export type MovementImportPayrollEffect={historyOnly:true}|{from:string;basicSalary?:string;currency?:string|null;payMode?:string|null;paymentTerm?:string|null;rateAmount?:string|null;paymentMethod?:string|null};
/** `key` identifies one employee of one company in a multi-company file (selection and fingerprints). */
export type MovementImportEmployee={employeeCode:string;employmentId:string|null;name:string|null;rows:MovementImportRow[];fingerprint:string|null;key?:string;companyId?:string|null;companyName?:string|null;
 /** Board 0fa3eb53 step 1 — what removing this employee's existing Movement events does (replace checks only). */
 replace?:MovementReplaceSummary};
/** Board 0fa3eb53 step 1 — one employee of a replace check: the live Movement events rolled back, the Information
 * Corrected records withdrawn, the Hired event before and after the file's Hired row, the closed payroll months the
 * removal or the hire correction reaches, and, when the employee cannot be replaced, why (`blocked`: the employee is
 * excluded and left unchanged). */
export type MovementReplaceSummary={removed:number;withdrawn:number;
 removedEvents?:{kind:string;effectiveDate:string}[];
 hire:{changed:boolean;before:Record<string,string|null>;after:Record<string,string|null>;payrollEffect?:MovementImportPayrollEffect}|null;
 closedPayrollPeriods:string[];
 blocked?:MovementReplaceBlock;
 /** Board af21d85f — the records the file replaces, First Hired and Information Corrected included, oldest first. */
 previous?:MovementPreviousRecordView[];
 /** Board af21d85f — the employee's details today, before the removal and after the file's last row that applies today.
  *  The save refuses as stale when its own result differs from `after`. */
 today?:{before:MovementEmploymentToday;after:MovementEmploymentToday};
 /** Board af21d85f — the present pay or status would change: valid, but never selected until HR ticks the employee. */
 needsDecision?:MovementReplaceDecision[];
 /** Board af21d85f — the viewer may not see this employee's pay: every pay figure was left out by the server. */
 payHidden?:true;
 /** Board af21d85f — the file has no Confirmation or Probation Extension row: today's date is kept. */
 confirmationKept?:string};
/** `finalCompany`: the file ends in `company`, but the employee is in `currentCompany` now. `waitingDecision`: a decision
 * of `source` (`kind`: its event type) waits for approval, or is approved for `effectiveDate` and not in effect yet.
 * `companies`: HR may not maintain every company involved. `settings`: the payroll policy or cost sharing of the same
 * company could not be put back. */
export type MovementReplaceBlock={reason:'rehired'|'contractPosting'|'notReversible'|'protected'|'refused'|'finalCompany'|'waitingDecision'|'companies'|'settings';kind?:string;effectiveDate?:string;detail?:string;source?:MovementPostingSource;company?:string|null;currentCompany?:string|null};
export type MovementPostingSource='probation'|'offboarding'|'contract_staff';
/** What makes a replaced employee wait for HR's own tick (board af21d85f). */
export const MOVEMENT_REPLACE_DECISIONS=['basicSalary','payMode','rateAmount','status'] as const;
export type MovementReplaceDecision=(typeof MOVEMENT_REPLACE_DECISIONS)[number];
/** An employee's details on the day of the check, as readable values. `basicSalaryFrom`: the first day of the salary record
 * in force. Pay fields are absent (not null) when the viewer may not see pay. */
export type MovementEmploymentToday={company:string|null;basicSalary?:string|null;currency?:string|null;basicSalaryFrom?:string|null;payMode?:string|null;rateAmount?:string|null;
 status:string;department:string|null;position:string|null;grade:string|null;superior:string|null;firstHired:string|null;confirmationDate:string|null;years:number|null};
/** Who recorded a previous record: the module whose decision it was, an import, or the person. */
export type MovementRecordedBy={source:MovementPostingSource|'employeeImport'|'movementImport'|'person'|'system';name?:string|null};
/** One previous record as a list shows it: `fields` are the details it set (their keys), `company` and the salary are the two
 * whose value is shown. `correction`: an Information Corrected record. */
export type MovementPreviousRecordView={kind:string;label?:string;effectiveDate:string;correction?:true;pending?:true;recordedBy:MovementRecordedBy;fields:string[];company?:string|null;basicSalary?:string|null;currency?:string|null};
export type MovementImportPreview={inputHash:string;selection:number[];fileErrors:string[];employees:MovementImportEmployee[];excluded:number;valid:number;
 /** Board 0fa3eb53 step 1 — present only when the check itself removed each employee's existing events first. A check
  *  that did not (for example one read by a worker without this option) never claims it, and never leads to a replace. */
 replaceHistory?:true;
 /** Board 8753bcbc — present only when the check itself read the file as historical records. A check that did not (for
  *  example one read by a worker without this option) never claims it, and such an attempt cannot be saved. */
 historicalRecords?:true};
export type MovementImportResult={employees:MovementImportEmployee[];imported:number;failed:number;excluded:number;byEventType:{eventType:string;imported:number;failed:number;excluded:number}[];batchId?:string;attemptId?:string;
 /** Board 8753bcbc — the finished import saved historical records only: counts are rows, and each row stands alone. */
 historicalRecords?:true};
export const movementEmployeeKey=(employee:Pick<MovementImportEmployee,'employeeCode'|'key'>)=>employee.key??employee.employeeCode;
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export function movementImportDate(raw:string):string|null{
 if(isCalendarDate(raw))return raw;
 const match=/^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(raw);if(!match)return null;
 const month=MONTHS.findIndex(value=>value.toLowerCase()===match[2].toLowerCase());
 const iso=`${match[3]}-${String(month+1).padStart(2,'0')}-${match[1]}`;
 return month>=0&&isCalendarDate(iso)?iso:null;
}
export function movementTemplateDate(iso:string):string{return isCalendarDate(iso)?`${iso.slice(8)}-${MONTHS[Number(iso.slice(5,7))-1]}-${iso.slice(0,4)}`:iso;}
/** Closed headers refuse unknown/retired fields rather than silently dropping an intended update. */
export function parseMovementImport(text:string):{records:MovementImportRecord[];fileErrors:string[]}{
 if(new TextEncoder().encode(text).length>MOVEMENT_IMPORT_LIMITS.bytes)return {records:[],fileErrors:['file_too_large']};
 const source=text.replace(/^\uFEFF/,'');
 let quoted=false,closed=false,fieldStart=true;
 for(let index=0;index<source.length;index++){const char=source[index];
  if(quoted){if(char==='\"'){if(source[index+1]==='\"')index++;else {quoted=false;closed=true;}}continue;}
  if(char===','||char==='\r'||char==='\n'){closed=false;fieldStart=true;continue;}
  if(char==='\"'){if(!fieldStart)return {records:[],fileErrors:['malformed_csv']};quoted=true;fieldStart=false;continue;}
  if(closed)return {records:[],fileErrors:['malformed_csv']};fieldStart=false;
 }
 if(quoted)return {records:[],fileErrors:['malformed_csv']};
 const grid=parseCsv(source);if(!grid.length)return {records:[],fileErrors:['empty_file']};
 const normalize=(value:string)=>value.trim().toLowerCase().replace(/[\s_]+/g,'');
 const aliases=new Map<string,string>();MOVEMENT_IMPORT_COLUMNS.forEach((column,index)=>{aliases.set(normalize(column),column);aliases.set(normalize(MOVEMENT_IMPORT_HEADERS[index]),column);});
 aliases.set(normalize('Parent company'),'parent_company');aliases.set(normalize('parent_company'),'parent_company');
 const headers=grid[0].map(value=>aliases.get(normalize(value))??value.trim());const errors:string[]=[];
 if(new Set(headers).size!==headers.length)errors.push('duplicate_headers');
 for(const header of headers)if(header!=='parent_company'&&!MOVEMENT_IMPORT_COLUMNS.includes(header))errors.push(`unknown_column:${header}`);
 for(const header of ['employee_code','event_type','effective_date'])if(!headers.includes(header))errors.push(`missing_column:${header}`);
 if(grid.length-1>MOVEMENT_IMPORT_LIMITS.rows)errors.push('too_many_rows');
 if(grid.length===1)errors.push('no_data_rows');
 if(errors.length)return {records:[],fileErrors:errors};
 const records=grid.slice(1).map((values,index)=>{
  const raw=Object.fromEntries(headers.map((header,column)=>[header,(values[column]??'').trim()]));const cells:MovementImportRecord['cells']={};
  MOVEMENT_IMPORT_FIELDS.forEach((field,column)=>{const value=raw[MOVEMENT_IMPORT_COLUMNS[column+1]];if(value)cells[field]=value;});
  const employeeCode=normalizeEmployeeCode(raw.employee_code);const rowErrors:string[]=[];
  if(values.length>headers.length)rowErrors.push('extra_cells');
  if(!isValidEmployeeCode(employeeCode))rowErrors.push('invalid_employee_code');
  if(!cells.kind)rowErrors.push('event_type_required');
  if(!cells.effectiveDate||!movementImportDate(cells.effectiveDate))rowErrors.push('invalid_effective_date');
  return {row:index+2,employeeCode,cells,errors:rowErrors,...(raw.parent_company?{ignoredOrganisation:{parentCompany:raw.parent_company}}:{})};
 });
 const counts=new Map<string,number>();for(const row of records)counts.set(row.employeeCode,(counts.get(row.employeeCode)??0)+1);
 if(counts.size>MOVEMENT_IMPORT_LIMITS.employees)errors.push('too_many_employees');
 for(const record of records)if(counts.get(record.employeeCode)!>MOVEMENT_IMPORT_LIMITS.perEmployee)record.errors.push('too_many_employee_rows');
 return {records,fileErrors:errors};
}
/** A partial import omits retained facts, unlike the manual form's full right column.
 * Department must remain valid in the canonical writer, but a blank transport cell never clears it.
 * Entity Transfer still needs an explicit destination; lifecycle requirements keep their form owner.
 */
export function movementImportRequired(field:MovementFormField,behaviour:string):boolean{
 if(field==='departmentId')return false;
 if(field==='kind')return true;
 if(field==='companyId'&&behaviour==='entityTransfer')return true;
 return movementFormRequired(field,behaviour);
}
/** Import scaffolding is not an instruction to accept the manual blacklist default.
 * An explicit status (including false), or remarks with the canonical default, records intent.
 * Kind, generated date and grey snapshots alone never supply that intent. */
export function movementImportHasBlacklistInput(cells:MovementImportRecord['cells']):boolean{
 return !!(cells.blacklisted?.trim()||cells.remarks?.trim());
}
export function movementImportCellIssues(record:MovementImportRecord,behaviour:string):string[]{
 const issues=[...record.errors];const visible=new Set(movementFormFields(behaviour,record.cells.terminationReasonCode));
 if(behaviour==='blacklist'&&record.action!=='update'&&!movementImportHasBlacklistInput(record.cells)&&!issues.includes('blacklist_input_required'))issues.push('blacklist_input_required');
 for(const field of MOVEMENT_IMPORT_FIELDS){
  const value=record.cells[field];
  // Every row carries a date. Blacklist is a current-day flag; the server verifies its date explicitly.
  if(field==='effectiveDate'&&behaviour==='blacklist')continue;
  if(value&&!visible.has(field)){issues.push(`not_applicable:${field}`);continue;}
  if(!visible.has(field))continue;
  // An Update keeps every value it leaves blank (646355e5 slice C), so nothing is required of it here.
  if(!value&&record.action!=='update'&&movementImportRequired(field,behaviour))issues.push(`required:${field}`);
  if(!value)continue;
  const descriptor=personnelFormField(MOVEMENT_FORM_IDS[field]);
  if(descriptor.type==='date'){if(!movementImportDate(value))issues.push(`invalid_date:${field}`);}
  else if(!['kind','companyId','businessUnitId','departmentId','positionId','gradeId','locationId','managerEmploymentId'].includes(field)){
   const issue=personnelScalarIssue(descriptor,value);if(issue)issues.push(`invalid_${issue}:${field}`);
  }
 }
 return issues;
}
/** Preserve server-observed rejection explanations while rechecking a narrower selected sequence.
 * Display-only: neither this history nor these error strings are accepted by the write owner. */
export function retainMovementExclusionReasons(employees:MovementImportEmployee[],previous:MovementImportEmployee[]):MovementImportEmployee[]{
 const prior=new Map(previous.flatMap(employee=>employee.rows.map(row=>[row.row,row] as const)));
 return employees.map(employee=>{
  // The write owner intentionally does not resolve an entirely unselected employee again.
  // Retain only its already-visible preview name, never its employment ID or fingerprint.
  // A fresh server refusal, changed sequence or unresolved preview must not revive identity.
  const candidates=previous.filter(old=>old.employeeCode===employee.employeeCode);
  const oldEmployee=candidates.length===1?candidates[0]:undefined;
  const sameRow=(row:MovementImportRow,old:MovementImportRow)=>row.row===old.row&&row.employeeCode===employee.employeeCode&&row.employeeCode===old.employeeCode&&row.eventType===old.eventType&&row.effectiveDate===old.effectiveDate&&row.source?.sheet===old.source?.sheet&&row.source?.row===old.source?.row;
  const retainName=employee.name===null&&employee.employmentId===null&&employee.fingerprint===null&&employee.rows.length>0&&
   employee.rows.every(row=>row.status==='excluded'&&row.errors.length===0)&&oldEmployee?.employmentId&&oldEmployee.name&&
   oldEmployee.rows.length===employee.rows.length&&employee.rows.every(row=>oldEmployee.rows.filter(old=>sameRow(row,old)).length===1);
  return {...employee,name:retainName?oldEmployee?.name??employee.name:employee.name,rows:employee.rows.map(row=>{
   const old=prior.get(row.row);
   return row.status==='excluded'&&!row.errors.length&&old?.employeeCode===row.employeeCode&&old.eventType===row.eventType&&old.errors.length?{...row,errors:[...old.errors]}:row;
  })};
 });
}
