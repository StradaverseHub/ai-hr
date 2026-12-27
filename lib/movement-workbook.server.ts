import 'server-only';
/**
 * ac6645ec (ADR-0156) — the Movement import template: Instructions, ONE Movements sheet with the eight
 * approved columns, a Reference sheet (event types × allowed System Fields, the exact Company ID for every
 * company the user may import for, and per-company allowed values) and hidden drop-down lists. The workbook
 * is signed to the tenant and the movement-type catalogue; it binds no company and carries no internal id.
 * The retired per-type workbooks (one sheet per type, bound to one company) are refused with a message to
 * download the new template.
 */
import {createHash} from 'node:crypto';
import {SaxesParser} from 'saxes';
import type {MovementImportCatalog,MovementImportOption} from '../core/movement-import';
import {readSpreadsheetArchive,decodeSpreadsheetXml,SpreadsheetArchiveError,type SpreadsheetArchive} from './spreadsheet-archive';
import {movementWorkbookScalarChoices,movementWorkbookChoiceLabel,type MovementWorkbookType} from './movement-workbook-layout';
import {signMovementTemplate,verifyMovementTemplate} from './movement-workbook-metadata.server';
import {MOVEMENT_IMPORT_LIMITS,type MovementImportRecord} from './movement-import-contract';
import {MOVEMENT_ACTIONS,MOVEMENT_HIRED_TYPE,MOVEMENT_SHEET,movementActionLabel,movementHiredListLabel,movementHiredSystemFields,movementCanonicalValues,movementColumnCaption,movementColumnCaptions,movementColumnsFor,movementHeaderIssue,movementHeaderVersion,movementRowsToRecords,movementHistorySystemFields,movementSystemFields,movementTypeDisplay,type MovementColumn,type MovementSheetRow,type MovementTemplateVersion} from './movement-import-rows';
import {MOVEMENT_FORM_IDS,type MovementFormField} from './movement-form-contract';
import {MOVEMENT_WIDE_CHOICE_COLUMNS,MOVEMENT_WIDE_DATE_COLUMNS,MOVEMENT_WIDE_KEYS,movementWideCaptions,movementWideField,movementWideFieldCaption,movementWideHeaderMatches,movementWideHeaderWidth,movementWideHiredLabel,movementWideRowsToRecords,type MovementWideColumn} from './movement-import-wide';
import {movementHistoricalRowsToRecords} from './movement-historical-rows';
import type {PersonnelLabelResolver} from './personnel-import-contract';
import {personnelImportLabelResolvers} from './personnel-import-labels.server';
import {parseCsv} from './csv';
export const MOVEMENT_WORKBOOK_LIMITS={maxBytes:5_000_000,maxExpandedBytes:64_000_000,maxEntries:6000,maxCells:650_000} as const;
/**
 * d9e33556 — ONE per-sheet-role contract shared by the generator, the bounded archive inspection and the
 * SheetJS read. Only the part the workbook binds to the sheet named exactly "Reference" may use the larger
 * row bound (the generated catalogue of allowed values); every other sheet, including an unknown one, keeps
 * the standard bound. Movements data limits are separate and unchanged: MOVEMENT_IMPORT_LIMITS (200 entered
 * rows, 50 employees) are reported by movementRowsToRecords, and a value beyond the eight columns is
 * workbook_columns_changed. The archive byte, expanded, entry and cell budgets apply to the whole file.
 */
export const MOVEMENT_WORKBOOK_STANDARD_SHEET_ROWS=10_005;
/** Board af21d85f — the second sheet of "Download previous records": the Information Corrected records, for reference. The
 * upload accepts the sheet, under the standard bound, and never reads it. The name is fixed, like the other sheet names. */
export const MOVEMENT_CORRECTIONS_SHEET='Information Corrected';
export const MOVEMENT_WORKBOOK_SHEET_ROWS={Instructions:MOVEMENT_WORKBOOK_STANDARD_SHEET_ROWS,[MOVEMENT_SHEET]:MOVEMENT_WORKBOOK_STANDARD_SHEET_ROWS,Reference:50_000,Lists:MOVEMENT_WORKBOOK_STANDARD_SHEET_ROWS,_meta:MOVEMENT_WORKBOOK_STANDARD_SHEET_ROWS} as const;
const sheetRowBound=(name:string)=>Object.hasOwn(MOVEMENT_WORKBOOK_SHEET_ROWS,name)?MOVEMENT_WORKBOOK_SHEET_ROWS[name as keyof typeof MOVEMENT_WORKBOOK_SHEET_ROWS]:MOVEMENT_WORKBOOK_STANDARD_SHEET_ROWS;
/** SheetJS must see every row the inspection admitted, so a formula below a truncation point cannot hide. */
const SHEETJS_ROWS=Math.max(...Object.values(MOVEMENT_WORKBOOK_SHEET_ROWS))+1;
const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const xml=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
function business(value:unknown){const s=value==null?'':String(value);if(s.length>32767||UUID.test(s))throw new Error('workbook_business_value_invalid');return s;}
/** Binds the tenant's active movement types (code, label, behaviour); a changed catalogue needs a new download.
 * 1d58019a Step 2 — each type also carries its controls (offered termination reasons with their names, and
 * Field Controls), so a changed reason catalogue or rule is a changed catalogue too. */
export function movementWorkbookCatalogue(catalog:Pick<MovementImportCatalog,'types'>){return createHash('sha256').update(JSON.stringify({version:2,types:catalog.types})).digest('hex');}
/** When each tenant termination reason row was created (ISO), keyed by code. Read with the types it describes. */
export type MovementReasonCreatedAt=Record<string,string>;
/**
 * Whether a workbook signed to `signed` at `downloadedAt` still describes the current catalogue. Exact match, or
 * the current catalogue with only tenant-created reasons added after the download removed hashes to the signed
 * value: that proves the only change since the download is new reasons (an old row cannot mean something else).
 * A renamed, removed, reordered, reactivated or re-scoped reason, an overridden built-in reason, a changed
 * type or a changed Field Control still differs and still needs a new download.
 */
export function movementWorkbookCatalogueCurrent(signed:string,downloadedAt:string,types:MovementWorkbookType[],reasonCreatedAt?:MovementReasonCreatedAt){
 if(signed===movementWorkbookCatalogue({types}))return true;
 const since=Date.parse(downloadedAt);if(!reasonCreatedAt||!Number.isFinite(since))return false;
 const added=(code:string,builtIn:boolean)=>{if(builtIn)return false;const at=Date.parse(reasonCreatedAt[code]??'');return Number.isFinite(at)&&at>since;};
 let removed=false;
 const before=types.map(t=>{if(!t.reasons)return t;const kept=t.reasons.filter(r=>!added(r.code,r.builtIn));if(kept.length===t.reasons.length)return t;removed=true;return{...t,reasons:kept};});
 return removed&&signed===movementWorkbookCatalogue({types:before});
}
const col=(n:number)=>{let s='';for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};
const ALLOWED_SHEETS=[...Object.keys(MOVEMENT_WORKBOOK_SHEET_ROWS),MOVEMENT_CORRECTIONS_SHEET];
export type MovementTemplateCompany={code:string;name:string;catalog:MovementImportCatalog;companyId:string};
/** Board 0fa3eb53 — `version` 5 is the "New events" template (the screen's default), 4 "Correct existing events"
 * (today's layout). `companies` are the companies HR picked for the Reference sheet. `tooMany` names lists the
 * template could not read in full (more values than the bounded read): they are a note, never a refusal. */
/** Board 7117b03e — `allCompanies`: every company the actor may import for (the Company drop-down and the Company ID
 * table); `companies` are the ones whose detailed values the Reference lists. Absent: the same as `companies`. */
export type MovementTemplateCompanyCode={code:string;name:string};
export type MovementTemplateInput={tenantId:string;types:MovementWorkbookType[];companies:MovementTemplateCompany[];allCompanies?:MovementTemplateCompanyCode[];resolve:PersonnelLabelResolver;version?:4|5|6;tooMany?:MovementFormField[];
 /** Board af21d85f — "Download previous records": the version 6 template with these rows already entered (values as an
  * upload accepts them), a sheet listing the Information Corrected records, and instructions of its own. */
 filled?:{rows:readonly Partial<Record<MovementWideColumn,string>>[];corrections:readonly (readonly string[])[];instructions:readonly string[]}};
const optionCode=(option:MovementImportOption)=>option.codes?.[0]??(UUID.test(option.value)?'':option.value);
/** Board 0fa3eb53 — Direct Superior is no longer listed person by person (production had 3,498 entries): HR enters the
 * superior's Employee ID, which the check resolves and validates (core/movement-import.ts, movementImportRulesTx). */
const REFERENCE_FIELDS:MovementFormField[]=['businessUnitId','departmentId','positionId','gradeId','locationId','orgDivision','employmentCategory','orgRegion','orgBranch','orgTeam','orgSection','orgLine','orgBase'];
/** Board 0fa3eb53 — a list longer than this in one block (one company, or All companies) is a note, not a list: the
 * template stays readable and downloadable for any size of group. The check still accepts every allowed value. */
export const MOVEMENT_REFERENCE_LIST_LIMIT=2000;
/** One company's documented values for one field: [value to enter, meaning], in catalogue order. */
function companyReferenceValues(company:MovementTemplateCompany,field:MovementFormField):[string,string][]{
 const values:[string,string][]=[];
 for(const option of company.catalog.fields[field]??[]){const code=optionCode(option);if(code.trim())values.push([code,option.label||code]);}
 return values;
}
/**
 * The Reference sheet rows: event types × System Fields, Company IDs, then the allowed values. The sheet is
 * documentation only — the upload never reads it (each entered value is resolved against the company's catalogue
 * when the file is checked) and the signature binds the movement-type catalogue, not this layout.
 *
 * A value (the same code with the same meaning) that every company in the template offers for a field — a global
 * position, department or business unit, a tenant-wide grade or profile option — is listed ONCE under the
 * "All companies" company cell; only the values a company has and another lacks (company-scoped labels, a
 * company's locations) are listed under that company's Company ID. Shared is decided from the catalogue data per
 * value, so a tenant mixing global and company-scoped labels still lists each company's full allowed set: the shared
 * rows plus its own rows. With a single company nothing is regrouped.
 *
 * Board 0fa3eb53 — only the companies HR picked are listed; Direct Superior is one note (enter the superior's
 * Employee ID); a block of more than MOVEMENT_REFERENCE_LIST_LIMIT values, or a list the template could not read in
 * full (`tooMany`), is one note saying where the codes are maintained.
 */
export function movementReferenceSheet(p:{types:MovementWorkbookType[];companies:MovementTemplateCompany[];allCompanies?:MovementTemplateCompanyCode[];resolve:PersonnelLabelResolver;captions?:string[];version?:4|5|6;tooMany?:MovementFormField[]}){
 const everyCompany:MovementTemplateCompanyCode[]=p.allCompanies??p.companies;
 const words=(key:string,fallback:string)=>p.resolve('people.import.movement.sheet.'+key,fallback);
 // Board 3d0e6c77 — the version 6 Reference names the template's own columns, not System Fields.
 const wide=p.version===6,wideWords=(key:string,fallback:string)=>p.resolve('people.import.movement.wide.'+key,fallback);
 const companyCaption=movementColumnCaption('companyId',p.resolve),fieldCaption=wide?wideWords('colColumn','Column'):movementColumnCaption('systemField',p.resolve);
 const reference:string[][]=wide?[[wideWords('referenceTypes','Movement types and the columns each may change')],[words('colEventType','Movement Type'),words('colCode','Code'),wideWords('colColumns','Columns')]]:[[words('referenceTypes','Movement types and the System Fields each may change')],[words('colEventType','Movement Type'),words('colCode','Code'),words('colFields','System Fields')]];
 const fieldLabels=new Map<string,string>();
 if(wide){
  // Every column that fills a field, under its template caption; a type lists the columns it may change.
  for(const column of MOVEMENT_WIDE_KEYS){const field=movementWideField(column,undefined);if(field&&field!=='remarks')fieldLabels.set(field==='hiredOn'||field==='joinDate'?column:field,movementWideFieldCaption(field,p.resolve)??column);}
  fieldLabels.set('resignationEffectiveDate',movementWideFieldCaption('resignationEffectiveDate',p.resolve)!);
  const captionOf=(field:string)=>movementWideFieldCaption(field,p.resolve);
  const hired=movementHiredSystemFields(p.resolve).map(f=>captionOf(f.key)).filter((c):c is string=>!!c&&c!==captionOf('remarks'));
  reference.push([movementWideHiredLabel(p.resolve),MOVEMENT_HIRED_TYPE,[captionOf('hiredOn')!,...hired].join(' · ')].map(business));
  for(const type of p.types){const columns=[...new Set(movementSystemFields(type,p.resolve).map(f=>f.key==='remarks'?null:captionOf(f.key)).filter((c):c is string=>!!c))];reference.push([movementTypeDisplay(p.types,type,p.resolve),type.code,columns.join(' · ')||wideWords('noColumns','No column change (fill only Employee ID, Effective Date, Movement Type and Remarks)')].map(business));}
 }else for(const field of movementHistorySystemFields(p.resolve))fieldLabels.set(field.key,field.label);
 // Board 0fa3eb53 step 1 — the "New events" template lists Hired first: its System Fields are the hire facts, and the
 // row is accepted only when "Overwrite All Existing Movement Records" is ticked on the import page.
 if(p.version===5&&!wide){const fields=movementHiredSystemFields(p.resolve);for(const f of fields)if(!fieldLabels.has(f.key))fieldLabels.set(f.key,f.label);reference.push([movementHiredListLabel(p.resolve),MOVEMENT_HIRED_TYPE,fields.map(f=>f.label).join(' · ')].map(business));}
 if(!wide)for(const type of p.types){const fields=movementSystemFields(type,p.resolve);for(const f of fields)if(!fieldLabels.has(f.key))fieldLabels.set(f.key,f.label);reference.push([movementTypeDisplay(p.types,type,p.resolve),type.code,fields.map(f=>f.label).join(' · ')||words('noFields','No field change (leave System Fields blank)')].map(business));}
 reference.push([],[words('referenceCompanies','Company ID to enter for each company')],[companyCaption,words('colCompany','Company')]);
 for(const company of everyCompany)reference.push([company.code,company.name].map(business));
 if(everyCompany.length>p.companies.length)reference.push([words('referenceDetailNote','Detailed values are listed for %count% of %total% companies. Rows for any company in the table above are accepted.').split('%count%').join(String(p.companies.length)).split('%total%').join(String(everyCompany.length))].map(business));
 reference.push([],[words('referenceValues','Allowed values for each company')],[companyCaption,fieldCaption,wide?wideWords('colValue','Value to enter'):p.version===5?words('colNewValue','Value to enter in New value'):words('colValue','Value to enter in After'),words('colLabel','Meaning')]);
 const fields=REFERENCE_FIELDS.filter(field=>fieldLabels.has(field));
 const tooMany=new Set(p.tooMany??[]);
 const where=(field:MovementFormField)=>field==='locationId'?words('whereLocations','the company’s Locations'):words('whereLabels','System Labels');
 const note=(field:MovementFormField,count:number|null)=>business((count===null?words('tooManyUnread','Too many values to list here.'):words('tooManyValues','%count% values: too many to list here.').split('%count%').join(String(count)))+' '+words('tooManyWhere','Enter the code shown in %where%. Check file confirms it is allowed.').split('%where%').join(where(field)));
 const pairKey=([code,label]:[string,string])=>JSON.stringify([code,label]);
 // Intersect company by company (at most two key sets held at once), then list from the first company's order.
 const shared=new Map<MovementFormField,Set<string>>();
 if(p.companies.length>1)for(const field of fields){
  if(tooMany.has(field))continue;
  let common:Set<string>|undefined;
  for(const company of p.companies){
   const keys=new Set(companyReferenceValues(company,field).map(pairKey));
   common=common?new Set([...common].filter(key=>keys.has(key))):keys;
   if(!common.size)break;
  }
  shared.set(field,common!);
 }
 const allCompanies=business(words('allCompanies','All companies'));
 for(const field of fields){
  if(tooMany.has(field)){reference.push(['',fieldLabels.get(field)!,'',note(field,null)].map(business));continue;}
  const keys=shared.get(field);if(!keys?.size)continue;
  if(keys.size>MOVEMENT_REFERENCE_LIST_LIMIT){reference.push([allCompanies,fieldLabels.get(field)!,'',note(field,keys.size)].map(business));continue;}
  const listed=new Set<string>();
  for(const pair of companyReferenceValues(p.companies[0],field)){const key=pairKey(pair);if(keys.has(key)&&!listed.has(key)){listed.add(key);reference.push([allCompanies,fieldLabels.get(field)!,...pair].map(business));}}
 }
 for(const company of p.companies)for(const field of fields){
  if(tooMany.has(field))continue;
  const keys=shared.get(field),own=companyReferenceValues(company,field).filter(pair=>!keys?.has(pairKey(pair)));
  if(own.length>MOVEMENT_REFERENCE_LIST_LIMIT){reference.push([company.code,fieldLabels.get(field)!,'',note(field,own.length)].map(business));continue;}
  for(const pair of own)reference.push([company.code,fieldLabels.get(field)!,...pair].map(business));
 }
 if(fieldLabels.has('managerEmploymentId'))reference.push(['',fieldLabels.get('managerEmploymentId')!,'',words('superiorNote','Enter the superior’s Employee ID, as shown in People Management. Check file confirms the superior exists and may be chosen.')].map(business));
 if(fieldLabels.has('companyId'))for(const company of everyCompany)reference.push(['',fieldLabels.get('companyId')!,company.code,company.name].map(business));
 for(const [field,label]of fieldLabels){
  if(REFERENCE_FIELDS.includes(field as MovementFormField)||field==='companyId'||field==='managerEmploymentId'||field==='incrementAmount')continue;
  // Board 0fa3eb53 step 1 — Join Date is a hire fact (a date), not a movement field: it is in the drop-down, with no value list.
  if(!(field in MOVEMENT_FORM_IDS))continue;
  // 1d58019a Step 2 — termination reasons are the tenant's catalogue (the reasons its Termination types offer).
  for(const choice of movementWorkbookScalarChoices(field as MovementFormField,p.types))reference.push(['',label,choice.value,movementWorkbookChoiceLabel(choice,p.resolve)].map(business));
 }
 return {reference,fieldLabels};
}
/** Builds the single-sheet template. Every cell is business text; no internal id leaves the server.
 * Board 0fa3eb53 — `version` 5 builds the "New events" layout; 4 (the default here) "Correct existing events". */
export async function buildMovementWorkbook(p:MovementTemplateInput){
 const XLSX=await import('xlsx'),{default:JSZip}=await import('jszip');
 const words=(key:string,fallback:string)=>p.resolve('people.import.movement.sheet.'+key,fallback);
 if(!p.types.length)throw new Error('unknown_or_inactive_event_type');
 const version=p.version??4,wide=version===6,columnsOf:readonly MovementColumn[]=version===6?[]:movementColumnsFor(version);
 const captions=(version===6?movementWideCaptions(p.resolve):movementColumnCaptions(p.resolve,version)).map(business),now=new Date();
 const meta=signMovementTemplate({tenantId:p.tenantId,downloadedAt:now.toISOString(),catalogue:movementWorkbookCatalogue({types:p.types}),captions,version});
 const wb=XLSX.utils.book_new();
 if(p.filled&&!wide)throw new Error('workbook_layout_invalid');
 const superior=[words('guideSuperior','Direct Superior: enter the superior’s Employee ID, as shown in People Management. Check file confirms the superior exists and may be chosen.')];
 const wideWords=(key:string,fallback:string)=>p.resolve('people.import.movement.wide.'+key,fallback);
 // Board 3d0e6c77 — version 6, one row per event.
 const instructions=wide?[
  [p.resolve('people.import.movement.title','Movement Import')],
  [wideWords('guideRows','Use the Movements sheet. Enter one row for each movement: Employee ID, Effective Date and Movement Type, then only the columns the movement changes. Rows may be in any order: each employee’s movements are put in Effective Date order when the file is checked.')],
  [wideWords('guideBlank','A blank cell means no change: the value in force stays. A cell that repeats the value already in force on that date is also no change, so you can paste a full row. A different value in a column the movement type cannot change is refused, naming the row and the column.')],
  [wideWords('guideCompany','The company is taken from the Employee ID. Fill Company only on an Entity Transfer, with the Company ID of the company the employee moves to (see the Reference sheet).')],
  [wideWords('guideColumns','Movement Type and the list columns have drop-down lists. The Reference sheet shows which columns each movement type may change and the allowed values for each company. Use the code from the Reference sheet for grades, departments, positions, locations and other lists.')],
  superior,
  [wideWords('guideEndDates','Resignation Date and Last Working Date: on a Resignation, the resignation date and the last working day; on a Termination, the resignation date (when the reason is resignation) and the last working day. Last Working Date is also the end date of a Probation Extension, Secondment or Acting Position.')],
  [words('guideDates','Dates: DD-MMM-YYYY (for example 01-Jan-2027) or YYYY-MM-DD. Blacklist uses the current Kuala Lumpur day.')],
  [wideWords('guideRate','Rate (per day) / (per hours): the daily or hourly rate that applies from the Effective Date. An employee paid daily or hourly needs a rate greater than zero.')],
  [wideWords('guideHired','Hired (also New Hired or First Hired) updates the employee’s first Hired movement; it never adds a second one. Group Join Date (First Hired) and Join Date correct the hire dates, and the Effective Date must be the resulting Join Date or Group Join Date. Later movements keep the values they set themselves. Currency, Pay Mode, Payment Term and Rate cannot be changed on a Hired row: change them on the Payroll tab. One Hired row per employee.')],
  // Board af21d85f — what a complete history needs, and where First Hired's own company goes.
  [wideWords('guideOverwrite','To replace an employee’s complete history, tick “Overwrite All Existing Movement Records” on the import page. Enter every record of the employee, starting with one First Hired row. Fill Company on that row when the employee joined in a different company from the one they are in now, and enter each Entity Transfer after it.')],
  [wideWords('guideRemarks','Remarks: why the movement happened. It is required on a row dated before the employee’s later movements.')],
  [words('guideLimits','At most 200 rows and 50 employees per file, and 20 movements per employee. Each employee’s movements are saved together or not at all; other employees still go through.')],
  [words('guideCorrectTemplate','To correct or roll back a movement that is already recorded, download the Correct existing movements template.')],
 ]:version===5?[
  [p.resolve('people.import.movement.title','Movement Import')],
  [words('guideRowsNew','Use the Movements sheet. Enter one row for each field that changes. Rows with the same Employee ID, Effective Date and Movement Type are imported together as one movement.')],
  [words('guideCompanyNew','There is no Company ID column: the company is taken from the Employee ID. An Employee ID that matches no employee, or more than one, in the companies you may import for is refused when the file is checked.')],
  [words('guideFields','Movement Type and System Fields have drop-down lists. The Reference sheet shows which System Fields each movement type may change and the allowed values for each company.')],
  [words('guideNewValue','New value is the value that applies from the Effective Date. Use the code from the Reference sheet for grades, departments, positions, locations and other lists.')],
  superior,
  [words('guideDates','Dates: DD-MMM-YYYY (for example 01-Jan-2027) or YYYY-MM-DD. Blacklist uses the current Kuala Lumpur day.')],
  [words('guideLimits','At most 200 rows and 50 employees per file, and 20 movements per employee. Each employee’s movements are saved together or not at all; other employees still go through.')],
  [words('guideNoRowNew','A movement with no field change (for example a Confirmation with no salary change) is one row with System Fields and New value left blank.')],
  [words('guideHired','Hired: to set an employee’s hire again, enter Hired rows (one Effective Date per employee). The Effective Date is the hire date and each System Field is a hire detail. Hired rows are accepted only when you tick “Overwrite All Existing Movement Records” on the import page.')],  [words('guideReasonNew','Reason: why the movement happened. It is saved as the movement’s Remarks. Use the same Reason on every row of one movement, or fill it on one row only.')],
  [words('guideCorrectTemplate','To correct or roll back a movement that is already recorded, download the Correct existing movements template.')],
 ]:[
  [p.resolve('people.import.movement.title','Movement Import')],
  [words('guideRows','Use the Movements sheet. Enter one row for each field that changes. Rows with the same Company ID, Employee ID, Effective Date and Movement Type are imported together as one movement.')],
  [words('guideCompany','Company ID is the Company Code shown in People Management, or the registration number where a company has no code. The Reference sheet lists the exact value for every company you may import for.')],
  [words('guideFields','Movement Type and System Fields have drop-down lists. The Reference sheet shows which System Fields each movement type may change and the allowed values for each company.')],
  [words('guideBefore','Before is the value you expect the employee to have now. It is checked before anything is saved: if the record has changed since you prepared the file, that employee is stopped with a message and nothing is overwritten. Leave Before blank to skip the check.')],
  [words('guideAfter','After is the new value. Use the code from the Reference sheet for grades, departments, positions, locations and other lists.')],
  superior,
  [words('guideDates','Dates: DD-MMM-YYYY (for example 01-Jan-2027) or YYYY-MM-DD. Blacklist uses the current Kuala Lumpur day.')],
  [words('guideLimits','At most 200 rows and 50 employees per file, and 20 movements per employee. Each employee’s movements are saved together or not at all; other employees still go through.')],
  [words('guideNoRow','A movement with no field change (for example a Confirmation with no salary change) is one row with System Fields, Before and After left blank.')],
  [words('guideAction','Action: leave it blank or choose Create to record a new movement. Choose Update to correct an existing movement or Delete to roll it back. Update and Delete need the Movement ID and a Reason.')],
  [words('guideHistory','Use Record history to enter historical placement, employment dates or authorised payroll evidence for any movement type. Enter the earlier value in Before and the value that applies on the effective date in After. This action records only the period before that date.')],
  [words('guideMovementId','Movement ID: copy it from the Movement ID column of the employee’s Employment History download (Download Excel on the Movement tab). It must belong to the employee in that row.')],
  [words('guideUpdate','Update: enter one row for each field to correct, with the new value in After. Blank cells keep the recorded value, including a blank Effective Date or Movement Type; nothing is cleared. Delete: one row with System Fields, Before and After left blank.')],
  [words('guideReason','Reason: why the movement is being corrected or rolled back. It is required for Update and Delete and is kept in the audit history. Where payroll for the period is already closed, you confirm that on screen before saving.')],
 ];
 if(p.filled)instructions.splice(1,0,...p.filled.instructions.map(text=>[text]));
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(instructions.map(row=>row.map(business))),'Instructions');
 const filled=(p.filled?.rows??[]).map(row=>MOVEMENT_WIDE_KEYS.map(column=>business(row[column]??'')));
 const rows=Math.max(MOVEMENT_IMPORT_LIMITS.rows,filled.length);
 const data:string[][]=[captions,...filled,...Array.from({length:rows-filled.length},()=>captions.map(()=>''))];
 const sheet=XLSX.utils.aoa_to_sheet(data);
 for(let r=1;r<=rows;r++)for(let c=0;c<captions.length;c++){const address=col(c)+(r+1),cell=sheet[address]??={t:'s',v:''};cell.z='@';}
 sheet['!cols']=wide?MOVEMENT_WIDE_KEYS.map(column=>({wch:column==='employeeName'||column==='remarks'?30:column==='rateAmount'||column==='groupJoinDate'?26:18})):columnsOf.map(column=>({wch:column==='employeeName'||column==='systemField'?26:column==='before'||column==='after'||column==='reason'?30:column==='movementId'?38:18}));
 XLSX.utils.book_append_sheet(wb,sheet,MOVEMENT_SHEET);
 const {reference,fieldLabels}=movementReferenceSheet({types:p.types,companies:p.companies,allCompanies:p.allCompanies,resolve:p.resolve,version,tooMany:p.tooMany});
 const companyCodes=(p.allCompanies??p.companies).map(c=>c.code);
 if(reference.length>MOVEMENT_WORKBOOK_SHEET_ROWS.Reference)throw new Error('movement_template_too_large');
 const referenceSheet=XLSX.utils.aoa_to_sheet(reference);referenceSheet['!cols']=[{wch:24},{wch:28},{wch:28},{wch:40}];
 for(const [address,cell]of Object.entries(referenceSheet))if(!address.startsWith('!'))(cell as import('xlsx').CellObject).z='@';
 XLSX.utils.book_append_sheet(wb,referenceSheet,'Reference');
 // The hidden Lists keep one column per drop-down (Company ID, Event Type, System Fields, Action) in every version;
 // a version without the column simply has no validation pointing at it.
 const listed:MovementColumn[]=['companyId','eventType','systemField','action'];
 // Board 3d0e6c77 — version 6 lists Company, Event Type and each fixed-choice column (in the shown names the upload reads).
 const wideListed:MovementWideColumn[]=['companyId','eventType',...MOVEMENT_WIDE_CHOICE_COLUMNS];
 const typeValues=[...(wide?[movementWideHiredLabel(p.resolve)]:version===5?[movementHiredListLabel(p.resolve)]:[]),...p.types.map(type=>movementTypeDisplay(p.types,type,p.resolve))];
 const lists:string[][]=[wide?wideListed.map(column=>business(captions[MOVEMENT_WIDE_KEYS.indexOf(column)])):listed.map(column=>business(movementColumnCaption(column,p.resolve)))];
 const columns=(wide?[companyCodes,typeValues,...MOVEMENT_WIDE_CHOICE_COLUMNS.map(column=>movementWorkbookScalarChoices(movementWideField(column,undefined) as MovementFormField,p.types).map(choice=>movementWorkbookChoiceLabel(choice,p.resolve)))]:
  [companyCodes,typeValues,[...fieldLabels.values()],MOVEMENT_ACTIONS.map(action=>movementActionLabel(action,p.resolve))]).map(values=>[...new Set(values.filter(v=>v.trim()))]);
 if(Math.max(...columns.map(values=>values.length))+1>MOVEMENT_WORKBOOK_SHEET_ROWS.Lists)throw new Error('movement_template_too_large');
 columns.forEach((values,c)=>values.forEach((value,r)=>{lists[r+1]??=[];lists[r+1][c]=business(value);}));
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(lists),'Lists');
 wb.Workbook??={};wb.Workbook.Names=columns.map((values,c)=>({Name:'AIHR_Movement_List_'+c,Ref:`'Lists'!$${col(c)}$2:$${col(c)}$${Math.max(2,values.length+1)}`}));
 if(p.filled?.corrections.length){const corrections=XLSX.utils.aoa_to_sheet(p.filled.corrections.map(row=>row.map(business)));corrections['!cols']=[{wch:18},{wch:30},{wch:18},{wch:28},{wch:28},{wch:28}];XLSX.utils.book_append_sheet(wb,corrections,MOVEMENT_CORRECTIONS_SHEET);}
 const json=JSON.stringify(meta);XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(Array.from({length:Math.ceil(json.length/16000)},(_,i)=>[json.slice(i*16000,(i+1)*16000)])),'_meta');
 wb.Workbook.Sheets=wb.SheetNames.map(name=>({name,Hidden:name==='Lists'||name==='_meta'?1:0}));
 const zip=await JSZip.loadAsync(XLSX.write(wb,{type:'buffer',bookType:'xlsx',compression:true}));
 const path='xl/worksheets/sheet2.xml',entry=zip.file(path);if(!entry)throw new Error('workbook_layout_invalid');let text=await entry.async('string');
 text=text.replace(/<sheetViews>[\s\S]*?<\/sheetViews>/,'<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>');
 if(!text.includes('<sheetViews>'))text=text.replace(/<sheetFormatPr\b|<cols>|<sheetData/,match=>'<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'+match);
 const validated=(wide?wideListed.map((column,list)=>[MOVEMENT_WIDE_KEYS.indexOf(column),list]):listed.map((column,list)=>[columnsOf.indexOf(column),list])).filter(([c,list])=>c>=0&&columns[list].length);
 const validation=`<dataValidations count="${validated.length}">${validated.map(([c,list])=>`<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="${col(c)}2:${col(c)}${rows+1}"><formula1>${xml('AIHR_Movement_List_'+list)}</formula1></dataValidation>`).join('')}</dataValidations>`;
 const at=text.search(/<(?:hyperlinks|printOptions|pageMargins|pageSetup|headerFooter|rowBreaks|colBreaks|customProperties|cellWatches|ignoredErrors|smartTags|drawing|legacyDrawing|picture|oleObjects|controls|webPublishItems|tableParts|extLst)\b|<\/worksheet>/);if(at<0)throw new Error('workbook_layout_invalid');
 if(validated.length)text=text.slice(0,at)+validation+text.slice(at);
 zip.file(path,text);
 const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
 // The download must pass its own upload check unchanged: a blank template reads as zero entered rows, a filled one as its own.
 // A catalogue beyond the shared bounds fails here explicitly rather than producing a refused file.
 try{if((await readMovementWorkbookRows(bytes,{tenantId:p.tenantId,types:p.types})).length!==filled.length)throw new Error('workbook_layout_invalid');}
 catch(error){const code=error instanceof Error?error.message:'';if(code==='workbook_too_large'||code==='file_too_large')throw new Error('movement_template_too_large');throw error;}
 return bytes;
}

const MAIN_NS=new Set(['http://schemas.openxmlformats.org/spreadsheetml/2006/main','http://purl.oclc.org/ooxml/spreadsheetml/main']);
const OFFICE_DOCUMENT=/\/officeDocument$/;
/** Archive refusals as finite upload codes: oversized, damaged or unsafe are distinct for the user. */
function admitArchive(bytes:Buffer):SpreadsheetArchive{
 try{return readSpreadsheetArchive(bytes,MOVEMENT_WORKBOOK_LIMITS);}
 catch(error){
  if(!(error instanceof SpreadsheetArchiveError))throw error;
  throw new Error(error.code==='tooLarge'?'file_too_large':error.code==='expandedLimit'?'workbook_too_large':error.code==='invalidArchive'?'workbook_damaged':'workbook_structure_invalid');
 }
}
/**
 * Sheet roles from the workbook part and its own relationships, before any role-specific bound is used.
 * Returns worksheet part -> row bound. Aliased, duplicate or unresolved sheets are refused.
 */
function sheetRoles(archive:SpreadsheetArchive):Map<string,number>{
 const office=(archive.relationships.get('')??[]).filter(r=>OFFICE_DOCUMENT.test(r.type));
 if(office.length!==1||office[0].part!=='xl/workbook.xml')throw new Error('workbook_structure_invalid');
 const rels=new Map((archive.relationships.get('xl/workbook.xml')??[]).map(r=>[r.id,r.part]));
 const roles=new Map<string,number>(),names=new Set<string>();
 const parser=new SaxesParser({xmlns:true});parser.on('doctype',()=>{throw new Error('workbook_structure_invalid');});
 parser.on('opentag',tag=>{
  if(tag.local!=='sheet'||!MAIN_NS.has(tag.uri))return;
  const name=Object.values(tag.attributes).find(a=>a.local==='name'&&!a.uri)?.value??'',id=Object.values(tag.attributes).find(a=>a.local==='id'&&/relationships$/.test(a.uri))?.value??'';
  const part=rels.get(id);
  if(!name||names.has(name.toLowerCase())||!part||roles.has(part))throw new Error('workbook_structure_invalid');
  names.add(name.toLowerCase());roles.set(part,sheetRowBound(name));
 });
 parser.write(decodeSpreadsheetXml(archive.parts.get('xl/workbook.xml')!)).close();
 return roles;
}
/** Strict bounded workbook structure BEFORE SheetJS parses user bytes. */
function inspect(bytes:Buffer){
 const archive=admitArchive(bytes),roles=sheetRoles(archive);let totalCells=0;
 for(const [name,data]of archive.parts){
  if(!name.endsWith('.xml'))continue;const text=decodeSpreadsheetXml(data);
  // A worksheet part that no sheet names gets the standard bound, never the Reference one.
  const maxRows=roles.get(name)??MOVEMENT_WORKBOOK_STANDARD_SHEET_ROWS;
  const parser=new SaxesParser({xmlns:true});let validationFormula=false,validationText='',inCell=false;const cellAddresses=new Set<string>();parser.on('doctype',()=>{throw new Error('workbook_structure_invalid');});
  parser.on('opentag',tag=>{
   const attrs=Object.fromEntries(Object.values(tag.attributes).map(a=>[a.local,a.value]));
   if(tag.local==='formula1'){validationFormula=true;validationText='';}
   if((tag.local==='sheetProtection'||tag.local==='workbookProtection')&&Object.keys(attrs).some(k=>/password|hashValue|algorithmName|saltValue/i.test(k)))throw new Error('workbook_password_not_supported');
   if(tag.local==='formula'||tag.local==='formula2'||['oleObject','externalReference','externalReferences'].includes(tag.local))throw new Error('workbook_structure_invalid');
   // A cell formula is refused on every sheet here, independent of how many rows SheetJS later reads.
   if(inCell&&tag.local==='f'&&MAIN_NS.has(tag.uri))throw new Error('formula_input');
   if(tag.local==='dimension'&&attrs.ref){const match=/^(?:[A-Z]+\d+:)?([A-Z]+)(\d+)$/.exec(attrs.ref);if(!match||match[1].length>3)throw new Error('workbook_structure_invalid');if(Number(match[2])>maxRows)throw new Error('workbook_too_large');}
   if(tag.local==='c'){
    const address=/^([A-Z]{1,3})([1-9]\d{0,5})$/.exec(attrs.r??'');if(!address||cellAddresses.has(attrs.r))throw new Error('workbook_structure_invalid');
    if(++totalCells>MOVEMENT_WORKBOOK_LIMITS.maxCells||Number(address[2])>maxRows)throw new Error('workbook_too_large');
    cellAddresses.add(attrs.r);inCell=true;
   }
  });
  parser.on('text',value=>{if(validationFormula){validationText+=value;if(validationText.length>100)throw new Error('workbook_structure_invalid');}});
  parser.on('closetag',tag=>{if(tag.local==='c')inCell=false;if(tag.local==='formula1'){if(!/^AIHR_Movement_List_\d+$/.test(validationText))throw new Error('workbook_structure_invalid');validationFormula=false;}});
  parser.write(text).close();
 }
 return archive;
}
const DATE_COLUMNS=new Set<MovementColumn>(['effectiveDate','before','after']);
/** Reads the Movements sheet rows of a signed template. Throws a finite workbook_* code on refusal. */
export async function readMovementWorkbookRows(bytes:Buffer,p:{tenantId:string;types:MovementWorkbookType[];reasonCreatedAt?:MovementReasonCreatedAt}):Promise<MovementSheetRow[]>{
 if(!bytes.length)throw new Error('empty_file');
 inspect(bytes);const XLSX=await import('xlsx');let wb:import('xlsx').WorkBook;
 try{wb=XLSX.read(bytes,{type:'buffer',cellFormula:true,cellDates:false,cellNF:true,sheetRows:SHEETJS_ROWS});}catch{throw new Error('workbook_damaged');}
 if(new Set(wb.SheetNames.map(n=>n.toLowerCase())).size!==wb.SheetNames.length)throw new Error('workbook_structure_invalid');
 const metaSheet=wb.Sheets._meta;
 if(!metaSheet||!wb.Sheets[MOVEMENT_SHEET]){
  // The retired per-type workbook has a signed _meta of version 2 and one sheet per movement type.
  if(metaSheet){const raw=XLSX.utils.sheet_to_json<unknown[]>(metaSheet,{header:1,raw:true,blankrows:false});try{const parsed=JSON.parse(raw.map(r=>String(r[0]??'')).join(''));if(parsed?.version===2)throw new Error('workbook_old_layout');}catch(error){if(error instanceof Error&&error.message==='workbook_old_layout')throw error;}}
  throw new Error(metaSheet?'workbook_metadata_invalid':'workbook_old_layout');
 }
 for(const name of wb.Workbook?.Names??[]){if(!/^AIHR_Movement_List_\d+$/.test(name.Name)||!/^(?:'Lists'|Lists)!\$[A-Z]{1,3}\$2:\$[A-Z]{1,3}\$[1-9]\d{0,4}$/.test(name.Ref))throw new Error('workbook_structure_invalid');}
 const raw=XLSX.utils.sheet_to_json<unknown[]>(metaSheet,{header:1,raw:true,blankrows:false});if(raw.length>100||raw.some(r=>r.length!==1||typeof r[0]!=='string'))throw new Error('workbook_metadata_invalid');
 let parsed:unknown;try{parsed=JSON.parse(raw.map(r=>r[0]).join(''));}catch{throw new Error('workbook_metadata_invalid');}
 const metadata=verifyMovementTemplate(parsed,p.tenantId);
 if(!movementWorkbookCatalogueCurrent(metadata.catalogue,metadata.downloadedAt,p.types,p.reasonCreatedAt))throw new Error('workbook_catalogue_changed');
 for(const name of wb.SheetNames){const sheet=wb.Sheets[name];if(Object.values(sheet).some(c=>c&&typeof c==='object'&&'f'in c&&c.f))throw new Error('formula_input');if(!ALLOWED_SHEETS.includes(name)&&Object.values(sheet).some(c=>c&&typeof c==='object'&&'v'in c&&String(c.v??'').trim()))throw new Error('workbook_unexpected_sheet');}
 const sheet=wb.Sheets[MOVEMENT_SHEET],range=XLSX.utils.decode_range(sheet['!ref']??'A1');
 // 646355e5 slice C — a version 3 template has the first eight columns; its rows read as Create.
 // Board 0fa3eb53 — a version 5 template has its own seven; every version is read into the version 4 positions.
 // Board 3d0e6c77 — version 6 is read in its own column order (lib/movement-import-wide.ts); its header may also use an
 // accepted spelling of a caption (the customer's sample spells "Employement Type").
 const version=metadata.version,wide=version===6,columnsOf:readonly MovementColumn[]=version===6?[]:movementColumnsFor(version),width=wide?MOVEMENT_WIDE_KEYS.length:columnsOf.length;
 const resolvers=personnelImportLabelResolvers;
 for(let c=0;c<width;c++){const header=String(sheet[XLSX.utils.encode_cell({r:0,c})]?.v??'');if(header!==metadata.captions[c]&&!(wide&&movementWideHeaderMatches(MOVEMENT_WIDE_KEYS[c],header,resolvers)))throw new Error('workbook_columns_changed');}
 const isDate=(c:number)=>wide?MOVEMENT_WIDE_DATE_COLUMNS.has(MOVEMENT_WIDE_KEYS[c]):DATE_COLUMNS.has(columnsOf[c]);
 const read=(r:number,c:number)=>{const cell=sheet[XLSX.utils.encode_cell({r,c})];if(!cell||cell.v==null)return '';
  const always=wide?MOVEMENT_WIDE_DATE_COLUMNS.has(MOVEMENT_WIDE_KEYS[c]):columnsOf[c]==='effectiveDate';
  if(cell.t==='n'&&isDate(c)&&(always||/[dy]/i.test(String(cell.z??''))&&!/^General$/i.test(String(cell.z??'')))){const d=XLSX.SSF.parse_date_code(Number(cell.v));if(d)return `${d.y}-${String(d.m).padStart(2,'0')}-${String(d.d).padStart(2,'0')}`;}
  return String(cell.v);};
 const rows:MovementSheetRow[]=[];
 for(let r=1;r<=range.e.r;r++){
  for(let c=width;c<=range.e.c;c++)if(String(sheet[XLSX.utils.encode_cell({r,c})]?.v??'').trim())throw new Error('workbook_columns_changed');
  const entered=Array.from({length:width},(_,c)=>read(r,c));if(entered.some(v=>v.length>32767))throw new Error('workbook_structure_invalid');
  if(entered.some(v=>v.trim()))rows.push(version===6?{row:r+1,values:entered,template:6 as const}:{row:r+1,values:movementCanonicalValues(version,entered),...(version===5?{template:5 as const}:{})});
 }
 return rows;
}
/** The same columns as CSV (no signature: the CSV is a transport only, and every row is re-checked). The eight
 * version 3 captions read as Create only; the eleven version 4 captions add Action, Movement Event ID and Reason;
 * the seven version 5 captions are the "New events" layout (Company ID from the Employee ID). */
export function readMovementCsvRows(text:string,resolvers:PersonnelLabelResolver[]):MovementSheetRow[]{
 const grid=parseCsv(text.replace(/^﻿/,''));if(!grid.length)throw new Error('empty_file');
 // Board 3d0e6c77 — the version 6 captions (any shipped language, or an accepted spelling) read in that layout.
 // The sample's own 39 columns (without the four added after them) read the same way, the missing columns blank.
 const wideWidth=movementWideHeaderWidth(grid[0],resolvers);
 if(wideWidth){return grid.slice(1).map((values,index)=>{if(values.slice(wideWidth).some(v=>v.trim()))throw new Error('workbook_columns_changed');return{row:index+2,values:Array.from({length:MOVEMENT_WIDE_KEYS.length},(_,c)=>c<wideWidth?values[c]??'':''),template:6 as const};}).filter(row=>row.values.some(v=>v.trim()));}
 const issue=movementHeaderIssue(grid[0],resolvers);if(issue)throw new Error(issue);
 const version:MovementTemplateVersion=movementHeaderVersion(grid[0],resolvers)??4,width=movementColumnsFor(version).length;
 return grid.slice(1).map((values,index)=>{if(values.slice(width).some(v=>v.trim()))throw new Error('workbook_columns_changed');return{row:index+2,values:movementCanonicalValues(version,values.slice(0,width)),...(version===5?{template:5 as const}:{})};}).filter(row=>row.values.some(v=>v.trim()));
}
export const MOVEMENT_FILE_CODES=['file_too_large','empty_file','invalid_file','workbook_damaged','workbook_too_large','workbook_old_layout','workbook_columns_changed','workbook_metadata_invalid','workbook_catalogue_changed','workbook_structure_invalid','workbook_password_not_supported','workbook_unexpected_sheet','workbook_key_unavailable','formula_input','malformed_csv'] as const;
/** Reads an uploaded file (signed .xlsx template or the same columns as UTF-8 .csv) into movement records. `historical`
 * (board 8753bcbc) reads the same template for "Historical records only" (lib/movement-historical-rows.ts). */
export async function readMovementSource(name:string,content:Buffer,p:{tenantId:string;types:MovementWorkbookType[];reasonCreatedAt?:MovementReasonCreatedAt;resolve:PersonnelLabelResolver;historical?:boolean}):Promise<{records:MovementImportRecord[];fileErrors:string[]}>{
 const resolvers=[p.resolve,...personnelImportLabelResolvers];
 const lower=name.toLowerCase();let rows:MovementSheetRow[];
 try{
  if(lower.endsWith('.xlsx')){if(content.length>MOVEMENT_WORKBOOK_LIMITS.maxBytes)throw new Error('file_too_large');rows=await readMovementWorkbookRows(content,p);}
  else if(lower.endsWith('.csv')){if(content.length>MOVEMENT_IMPORT_LIMITS.bytes)throw new Error('file_too_large');let text:string;try{text=new TextDecoder('utf-8',{fatal:true}).decode(content);}catch{throw new Error('invalid_file');}rows=readMovementCsvRows(text,resolvers);}
  else throw new Error('invalid_file');
 }catch(error){
  const code=error instanceof Error?error.message:'';
  return{records:[],fileErrors:[(MOVEMENT_FILE_CODES as readonly string[]).includes(code)?code:'workbook_structure_invalid']};
 }
 if(p.historical===true)return movementHistoricalRowsToRecords(rows,p.types,resolvers);
 // Board 3d0e6c77 — a version 6 file is one record per row; every other version groups field rows into movements.
 if(rows.some(row=>row.template===6))return movementWideRowsToRecords(rows,p.types,resolvers);
 return movementRowsToRecords(rows,p.types,resolvers);
}
