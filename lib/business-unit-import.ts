/**
 * Board bdaae643 — Organization › Import from Excel: the Business Unit workbook's columns and the pure row reader.
 *
 * The template (app/admin/organization/business-unit-template/route.ts) lists the companies this administrator can
 * manage with their current Business Unit code. The person fills in a Business Unit code and an effective date for
 * each company that moves. A row with no Business Unit code is left alone (no change requested). Codes and dates are
 * NOT resolved here: the preview (app.company_business_unit_preview, one set-based statement) resolves the company
 * code, the Business Unit code, the date and whether the unit is available to the company, and returns one status per
 * row. Company and bounded (at most 500 rows), so it runs in the request.
 */
import {parseCsvWithLineNumbers} from './csv';

export const BUSINESS_UNIT_IMPORT_SHEET='Business Units';
export const BUSINESS_UNIT_IMPORT_HEADERS=['Company code','Company name','Business Unit code','Effective date'] as const;
export const BUSINESS_UNIT_IMPORT_MAX_ROWS=500;
export const BUSINESS_UNIT_IMPORT_FILENAME='business-unit-import-template.xlsx';

/** One row sent to the preview: codes as typed (trimmed), the spreadsheet row number for the result table. */
export type BusinessUnitImportRow={row:number;companyCode:string;businessUnitCode:string;effectiveOn:string};
export type BusinessUnitImportRead={ok:true;rows:BusinessUnitImportRow[]}|{ok:false;error:'headers'|'empty'|'tooMany'};

const norm=(value:string)=>value.trim().toLowerCase().replace(/\s+/g,' ');

/** Read the decoded sheet (CSV text from lib/spreadsheet.ts). Header names are matched case- and space-insensitively,
 *  in any order; Company name is information only and may be absent. */
export function readBusinessUnitImport(csv:string):BusinessUnitImportRead{
 const table=parseCsvWithLineNumbers(csv).filter(({cells})=>cells.some(cell=>cell.trim()!==''));
 if(!table.length)return {ok:false,error:'empty'};
 const header=table[0].cells.map(norm),at=(name:string)=>header.indexOf(norm(name));
 const company=at('Company code'),unit=at('Business Unit code'),date=at('Effective date');
 if(company<0||unit<0||date<0)return {ok:false,error:'headers'};
 const rows:BusinessUnitImportRow[]=[];
 for(const {cells,line} of table.slice(1)){
  const cell=(i:number)=>(cells[i]??'').trim();
  if(!cell(unit))continue;
  rows.push({row:line,companyCode:cell(company),businessUnitCode:cell(unit),effectiveOn:cell(date)});
 }
 if(!rows.length)return {ok:false,error:'empty'};
 if(rows.length>BUSINESS_UNIT_IMPORT_MAX_ROWS)return {ok:false,error:'tooMany'};
 return {ok:true,rows};
}
