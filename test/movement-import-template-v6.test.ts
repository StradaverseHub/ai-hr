/**
 * Board 3d0e6c77 — the "Movement events (one row per event)" template (version 6): one header row in the order of the
 * customer's sample plus Work Location, Termination Reason, Contract End Date and Remarks; one row is one event; a blank
 * cell is no change; Hired, New Hired and First Hired name the first hire; the sample's spelling "Employement Type" is
 * accepted. _meta stays signed and binds the version. Synthetic fixtures only (fictional companies, codes and people).
 */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import {buildMovementWorkbook,readMovementSource} from '../lib/movement-workbook.server';
import {movementWideHeader,movementWideRowsToRecords} from '../lib/movement-import-wide';
import {toCsv} from '../lib/csv';
import type {MovementImportCatalog} from '../core/movement-import';

const tenant='11111111-1111-4111-8111-111111111111',department='33333333-3333-4333-8333-333333333333';
const types=[{code:'transfer',label:'Transfer',behaviour:'transfer'},{code:'salaryadjustment',label:'Salary Adjustment',behaviour:'salaryAdjustment'},{code:'resignation',label:'Resignation',behaviour:'resignation'},{code:'secondment',label:'Secondment',behaviour:'secondment'}];
const resolve=(_key:string,fallback:string)=>fallback;
/** The sample's column order, written out (not read from the module under test). */
const HEADER=['Employee ID','Employee Name (Optional)','Effective Date','Event Type','Company','Business Unit','Department','Position','Job Grade','Employment Type',
 'Division','Branch','Region','Line','Section','Team','Base','Category','Group Join Date (First Hired)','Join Date','Probation Period','Probation Period Unit',
 'Extended Probation Period','Extended Probation Period Unit','Notice Before Confirmation','Notice Before Confirmation Unit','Notice After Confirmation',
 'Notice After Confirmation Unit','Confirmation Date','Tender Resignation Date','Resignation Date','Last Working Date','Direct Superior','Basic Salary','Pay Mode',
 'Payment Method','Currency','Payment Term','Rate (per day) / (per hours)','Work Location','Termination Reason','Contract End Date','Remarks'];
/** A row with only the named columns filled (by caption), everything else blank. */
const row=(cells:Record<string,string>)=>HEADER.map(caption=>cells[caption]??'');
const catalog:MovementImportCatalog={types,companies:[{value:tenant,label:'Fictional A'}],fields:{departmentId:[{value:department,codes:['FIN'],label:'Finance'}]}};
const make=()=>buildMovementWorkbook({tenantId:tenant,types,companies:[{companyId:tenant,code:'FICA',name:'Fictional A',catalog}],resolve,version:6});
async function fill(bytes:Buffer,values:string[][]){const wb=XLSX.read(bytes,{type:'buffer',cellFormula:true});const sheet=wb.Sheets.Movements;values.forEach((r,ri)=>r.forEach((v,c)=>{if(v)sheet[XLSX.utils.encode_cell({r:ri+1,c})]={t:'s',v};}));return Buffer.from(XLSX.write(wb,{type:'buffer',bookType:'xlsx',compression:true}));}
const source=(name:string,bytes:Buffer)=>readMovementSource(name,bytes,{tenantId:tenant,types,resolve});
beforeEach(()=>{vi.stubEnv('MOVEMENT_IMPORT_WORKBOOK_KEY',Buffer.alloc(32,9).toString('base64url'));vi.stubEnv('MOVEMENT_IMPORT_WORKBOOK_KEY_ID','public-fixture-only');});
afterEach(()=>{vi.unstubAllEnvs();});

describe('Movement events template (version 6, one row per event)',()=>{
 it('has the 43 columns in the sample order, a signed version 6 _meta and drop-downs on the list columns',async()=>{
  const bytes=await make(),wb=XLSX.read(bytes,{type:'buffer'}),zip=await JSZip.loadAsync(bytes);
  expect(wb.SheetNames).toEqual(['Instructions','Movements','Reference','Lists','_meta']);
  expect(HEADER).toHaveLength(43);
  expect(HEADER.map((_,c)=>wb.Sheets.Movements[XLSX.utils.encode_cell({r:0,c})]?.v)).toEqual(HEADER);
  expect(wb.Sheets.Movements[XLSX.utils.encode_cell({r:0,c:43})]).toBeUndefined();
  const meta=JSON.parse(String(wb.Sheets._meta.A1.v));expect(meta.version).toBe(6);expect(meta.captions).toEqual(HEADER);
  const sheet=await zip.file('xl/worksheets/sheet2.xml')!.async('string');
  const validated=[...sheet.matchAll(/<dataValidation\b[^>]*sqref="([A-Z]+)2:/g)].map(m=>m[1]);
  // Event Type (D), Company (E), Employment Type (J), Pay Mode (AI); free-text columns such as Department (G) have none.
  expect(validated).toEqual(expect.arrayContaining(['D','E','J','AI']));
  expect(validated).not.toContain('G');expect(validated).not.toContain('AQ');
  // Hired is the first Event Type choice, under the template's own name.
  expect(wb.Sheets.Lists.B2?.v).toBe('Hired (first hire)');
  const instructions=XLSX.utils.sheet_to_json<string[]>(wb.Sheets.Instructions,{header:1}).map(r=>r[0]);
  expect(instructions.some(line=>line.startsWith('A blank cell means no change'))).toBe(true);
  expect(instructions.some(line=>line.startsWith('Hired (also New Hired or First Hired) updates the employee’s first Hired event'))).toBe(true);
  expect(instructions.some(line=>line.startsWith('Rate (per day) / (per hours):'))).toBe(true);
  // The Reference names the template's columns: a Secondment may change Last Working Date (its end date).
  const reference=XLSX.utils.sheet_to_json<string[]>(wb.Sheets.Reference,{header:1,defval:''});
  expect(reference.find(r=>r[1]==='secondment')?.[2]).toContain('Last Working Date');
  expect(reference.find(r=>r[1]==='hired')?.[2]).toContain('Group Join Date (First Hired)');
  // A blank download uploads back unchanged.
  expect(await source('m.xlsx',bytes)).toEqual({records:[],fileErrors:['no_movement_entries']});
 });

 it('reads one record per row, in any order, keyed by the form field; a blank cell is absent and Remarks is the remarks',async()=>{
  const bytes=await fill(await make(),[
   row({'Employee ID':'E1001','Effective Date':'01-Dec-2026','Event Type':'Transfer','Department':'FIN','Remarks':'Moved to Finance'}),
   row({'Employee ID':'E1002','Effective Date':'2026-11-01','Event Type':'Salary Adjustment','Basic Salary':'3,200','Pay Mode':'Daily','Rate (per day) / (per hours)':'120.50'}),
   row({'Employee ID':'E1001','Effective Date':'01-Jan-2026','Event Type':'Resignation','Tender Resignation Date':'01-Jan-2026','Resignation Date':'02-Jan-2026','Last Working Date':'31-Jan-2026','Remarks':'Back-dated'}),
  ]);
  const read=await source('m.xlsx',bytes);
  expect(read.fileErrors).toEqual([]);
  expect(read.records.map(r=>r.row)).toEqual([2,3,4]);
  expect(read.records[0]).toEqual({row:2,employeeCode:'E1001',companyCode:'',cells:{kind:'transfer',effectiveDate:'01-Dec-2026',departmentId:'FIN',remarks:'Moved to Finance'},errors:[],importVersion:2,
   source:{sheet:'Movements',row:2},sourceRows:[2],companyFromEmployee:true,wide:true});
  expect(read.records[1].cells).toEqual({kind:'salaryadjustment',effectiveDate:'2026-11-01',basicSalary:'3,200',payMode:'daily',rateAmount:'120.50'});
  // On a Resignation, Resignation Date is its resignation date and Last Working Date its last working day.
  expect(read.records[2].cells).toEqual({kind:'resignation',effectiveDate:'01-Jan-2026',tenderResignationDate:'01-Jan-2026',resignationEffectiveDate:'02-Jan-2026',endDate:'31-Jan-2026',remarks:'Back-dated'});
  expect(read.records.every(r=>r.errors.length===0&&r.hired===undefined)).toBe(true);
 });

 it('reads Hired, New Hired and First Hired as the hire, with its Group Join Date and Join Date beside the cells',()=>{
  const rows=['Hired','New Hired','first hired','Hired (first hire)'].map((type,i)=>({row:i+2,values:row({'Employee ID':`E100${i}`,'Effective Date':'01-Feb-2024','Event Type':type,'Group Join Date (First Hired)':'01-Jan-2024','Join Date':'01-Feb-2024','Department':'FIN'})}));
  const {records,fileErrors}=movementWideRowsToRecords(rows,types,[resolve]);
  expect(fileErrors).toEqual([]);
  expect(records.map(r=>({hired:r.hired,kind:r.cells.kind,group:r.hireGroupJoinDate,join:r.hireJoinDate,dept:r.cells.departmentId,errors:r.errors}))).toEqual(
   Array.from({length:4},()=>({hired:true,kind:'hired',group:'01-Jan-2024',join:'01-Feb-2024',dept:'FIN',errors:[]})));
  // A date that is not a date is refused by column; an unknown type is refused, never read as a hire.
  const bad=movementWideRowsToRecords([{row:2,values:row({'Employee ID':'E1009','Effective Date':'01-Feb-2024','Event Type':'Hired','Group Join Date (First Hired)':'soon'})},
   {row:3,values:row({'Employee ID':'E1009','Effective Date':'01-Feb-2024','Event Type':'Rehire'})}],types,[resolve]).records;
  expect(bad[0].errors).toEqual(['invalid_date:hiredOn']);
  expect(bad[1].errors).toEqual(['unknown_or_inactive_event_type']);expect(bad[1].hired).toBeUndefined();
 });

 it('accepts the sample spelling "Employement Type" from CSV, and refuses a value beyond the last column',async()=>{
  const sample=HEADER.map(caption=>caption==='Employment Type'?'Employement Type':caption);
  expect(movementWideHeader(sample,[resolve])).toBe(true);
  expect(movementWideHeader(HEADER.slice(0,42),[resolve])).toBe(false);
  const csv=await source('m.csv',Buffer.from(toCsv([sample,row({'Employee ID':'E1001','Effective Date':'2026-12-01','Event Type':'Transfer','Employment Type':'contract','Contract End Date':'2027-11-30'})])));
  expect(csv.fileErrors).toEqual([]);
  expect(csv.records[0]).toMatchObject({employeeCode:'E1001',wide:true,companyFromEmployee:true,errors:[],cells:{kind:'transfer',effectiveDate:'2026-12-01',employmentType:'contract',contractEndDate:'2027-11-30'}});
  const wider=await source('m.csv',Buffer.from(toCsv([sample,[...row({'Employee ID':'E1001','Effective Date':'2026-12-01','Event Type':'Transfer'}),'extra']])));
  expect(wider.fileErrors).toEqual(['workbook_columns_changed']);
 });

 it('refuses a changed header in the signed workbook, a formula and an internal reference',async()=>{
  const bytes=await make(),wb=XLSX.read(bytes,{type:'buffer',cellFormula:true});
  wb.Sheets.Movements.G1={t:'s',v:'Dept'};
  const changed=await source('m.xlsx',Buffer.from(XLSX.write(wb,{type:'buffer',bookType:'xlsx',compression:true})));
  expect(changed.fileErrors).toEqual(['workbook_columns_changed']);
  const {records}=movementWideRowsToRecords([{row:2,values:row({'Employee ID':'E1001','Effective Date':'2026-12-01','Event Type':'Transfer','Remarks':'=1+1'})},
   {row:3,values:row({'Employee ID':'E1002','Effective Date':'2026-12-01','Event Type':'Transfer','Department':department})}],types,[resolve]);
  expect(records[0].errors).toContain('formula_input');
  expect(records[1].errors).toContain('internal_reference_not_allowed');
 });
});
