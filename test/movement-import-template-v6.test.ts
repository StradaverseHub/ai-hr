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
/** Board 3c752416: the business_unit level is captioned Business Group; Business Unit (the sample's caption) still reads. */
const HEADER=['Employee ID','Employee Name (Optional)','Effective Date','Movement Type','Company','Business Group','Department','Position','Job Grade','Employment Type',
 'Division','Branch','Region','Line','Section','Team','Base','Category','Group Join Date (First Hired)','Join Date','Probation Period — Value','Probation Period — Unit',
 'Extended Probation Period — Value','Extended Probation Period — Unit','Confirmation Date','Notice Before Confirmation — Value','Notice Before Confirmation — Unit',
 'Notice After Confirmation — Value','Notice After Confirmation — Unit','Tender Resignation Date','Resignation Date','Last Working Date','Direct Superior','Basic salary','Pay Mode',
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
  expect(instructions.some(line=>line.startsWith('Hired (also New Hired or First Hired) updates the employee’s first Hired movement'))).toBe(true);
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
   row({'Employee ID':'E1001','Effective Date':'01-Dec-2026','Movement Type':'Transfer','Department':'FIN','Remarks':'Moved to Finance'}),
   row({'Employee ID':'E1002','Effective Date':'2026-11-01','Movement Type':'Salary Adjustment','Basic salary':'3,200','Pay Mode':'Daily','Rate (per day) / (per hours)':'120.50'}),
   row({'Employee ID':'E1001','Effective Date':'01-Jan-2026','Movement Type':'Resignation','Tender Resignation Date':'01-Jan-2026','Resignation Date':'02-Jan-2026','Last Working Date':'31-Jan-2026','Remarks':'Back-dated'}),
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
  const rows=['Hired','New Hired','first hired','Hired (first hire)'].map((type,i)=>({row:i+2,values:row({'Employee ID':`E100${i}`,'Effective Date':'01-Feb-2024','Movement Type':type,'Group Join Date (First Hired)':'01-Jan-2024','Join Date':'01-Feb-2024','Department':'FIN'})}));
  const {records,fileErrors}=movementWideRowsToRecords(rows,types,[resolve]);
  expect(fileErrors).toEqual([]);
  expect(records.map(r=>({hired:r.hired,kind:r.cells.kind,group:r.hireGroupJoinDate,join:r.hireJoinDate,dept:r.cells.departmentId,errors:r.errors}))).toEqual(
   Array.from({length:4},()=>({hired:true,kind:'hired',group:'01-Jan-2024',join:'01-Feb-2024',dept:'FIN',errors:[]})));
  // A date that is not a date is refused by column; an unknown type is refused, never read as a hire.
  const bad=movementWideRowsToRecords([{row:2,values:row({'Employee ID':'E1009','Effective Date':'01-Feb-2024','Movement Type':'Hired','Group Join Date (First Hired)':'soon'})},
   {row:3,values:row({'Employee ID':'E1009','Effective Date':'01-Feb-2024','Movement Type':'Rehire'})}],types,[resolve]).records;
  expect(bad[0].errors).toEqual(['invalid_date:hiredOn']);
  expect(bad[1].errors).toEqual(['unknown_or_inactive_event_type']);expect(bad[1].hired).toBeUndefined();
 });

 it('accepts the sample spelling "Employement Type" from CSV, and refuses a value beyond the last column',async()=>{
  const sample=HEADER.map(caption=>caption==='Employment Type'?'Employement Type':caption);
  expect(movementWideHeader(sample,[resolve])).toBe(true);
  // Fewer than the sample's 39 columns is not this layout; the sample's 39 plus some of the four added ones is.
  expect(movementWideHeader(HEADER.slice(0,38),[resolve])).toBe(false);
  expect(movementWideHeader(HEADER.slice(0,42),[resolve])).toBe(true);
  // 3c752416: the level's earlier caption, in English or another shipped language, still names the column.
  for(const earlier of ['Business Unit','Unit Perniagaan'])expect(movementWideHeader(HEADER.map(caption=>caption==='Business Group'?earlier:caption),[resolve]),earlier).toBe(true);
  const csv=await source('m.csv',Buffer.from(toCsv([sample,row({'Employee ID':'E1001','Effective Date':'2026-12-01','Movement Type':'Transfer','Employment Type':'contract','Contract End Date':'2027-11-30'})])));
  expect(csv.fileErrors).toEqual([]);
  expect(csv.records[0]).toMatchObject({employeeCode:'E1001',wide:true,companyFromEmployee:true,errors:[],cells:{kind:'transfer',effectiveDate:'2026-12-01',employmentType:'contract',contractEndDate:'2027-11-30'}});
  const wider=await source('m.csv',Buffer.from(toCsv([sample,[...row({'Employee ID':'E1001','Effective Date':'2026-12-01','Movement Type':'Transfer'}),'extra']])));
  expect(wider.fileErrors).toEqual(['workbook_columns_changed']);
 });

 it('prints the customer sample header exactly (columns A to AM), and reads the sample header row on upload',async()=>{
  // The header row of the customer's sample file (board attachment ee370ed0), cell for cell: "Employement Type" as the
  // sample spells it, an em dash in the period captions and "Basic salary" in lower case.
  const SAMPLE=['Employee ID','Employee Name (Optional)','Effective Date','Event Type','Company','Business Unit','Department','Position','Job Grade','Employement Type',
   'Division','Branch','Region','Line','Section','Team','Base','Category','Group Join Date (First Hired)','Join Date','Probation Period \u2014 Value','Probation Period \u2014 Unit',
   'Extended Probation Period \u2014 Value','Extended Probation Period \u2014 Unit','Confirmation Date','Notice Before Confirmation \u2014 Value','Notice Before Confirmation \u2014 Unit',
   'Notice After Confirmation \u2014 Value','Notice After Confirmation \u2014 Unit','Tender Resignation Date','Resignation Date','Last Working Date','Direct Superior','Basic salary',
   'Pay Mode','Payment Method','Currency','Payment Term','Rate (per day) / (per hours)'];
  expect(SAMPLE).toHaveLength(39);
  const wb=XLSX.read(await make(),{type:'buffer'});
  const printed=Array.from({length:39},(_,c)=>String(wb.Sheets.Movements[XLSX.utils.encode_cell({r:0,c})]?.v));
  // Every printed caption is the sample's, in its order, except the spelling the plan settled on, (board 3c752416)
  // the business_unit level, now the Business Group, and (board 6d246b0b) Event Type, now Movement Type; the sample's
  // "Business Unit" and "Event Type" are still read below.
  expect(printed).toEqual(SAMPLE.map(caption=>caption==='Employement Type'?'Employment Type':caption==='Business Unit'?'Business Group':caption==='Event Type'?'Movement Type':caption));
  expect(printed.filter((caption,c)=>caption!==SAMPLE[c])).toEqual(['Movement Type','Business Group','Employment Type']);
  // The four added columns follow the sample's.
  expect(Array.from({length:4},(_,c)=>wb.Sheets.Movements[XLSX.utils.encode_cell({r:0,c:39+c})]?.v)).toEqual(['Work Location','Termination Reason','Contract End Date','Remarks']);
  // The sample's own header row (39 columns) is read on upload; the missing added columns are blank.
  const cells:Record<string,string>={'Employee ID':'E1001','Effective Date':'2026-12-01','Event Type':'Salary Adjustment','Basic salary':'3300','Probation Period \u2014 Value':'3','Probation Period \u2014 Unit':'months','Confirmation Date':'2027-03-01'};
  const sampleRow=SAMPLE.map(caption=>cells[caption]??'');
  expect(movementWideHeader(SAMPLE,[resolve])).toBe(true);
  const read=await source('sample.csv',Buffer.from(toCsv([SAMPLE,sampleRow])));
  expect(read.fileErrors).toEqual([]);
  expect(read.records[0]).toMatchObject({employeeCode:'E1001',wide:true,errors:[],cells:{kind:'salaryadjustment',effectiveDate:'2026-12-01',basicSalary:'3300',probationValue:'3',probationUnit:'months',confirmationDate:'2027-03-01'}});
  // A value beyond the sample's last column, under no header, is a changed layout.
  const beyond=await source('sample.csv',Buffer.from(toCsv([SAMPLE,[...sampleRow,'extra']])));
  expect(beyond.fileErrors).toEqual(['workbook_columns_changed']);
  // The captions printed before (no em dash, "Basic Salary"), and any case or surrounding spaces, are still accepted.
  const earlier=SAMPLE.map(caption=>caption.replace(/ \u2014 Value$/,'').replace(/ \u2014 Unit$/,' Unit').replace('Basic salary','Basic Salary'));
  expect(earlier[20]).toBe('Probation Period');expect(earlier[21]).toBe('Probation Period Unit');
  expect(movementWideHeader(earlier,[resolve])).toBe(true);
  expect(movementWideHeader(SAMPLE.map(caption=>'  '+caption.toUpperCase()+' '),[resolve])).toBe(true);
  // The old order (Confirmation Date after the notice pairs) is not this layout.
  const reordered=[...SAMPLE.slice(0,24),...SAMPLE.slice(25,29),SAMPLE[24],...SAMPLE.slice(29)];
  expect(movementWideHeader(reordered,[resolve])).toBe(false);
 });

 it('refuses a changed header in the signed workbook, a formula and an internal reference',async()=>{
  const bytes=await make(),wb=XLSX.read(bytes,{type:'buffer',cellFormula:true});
  wb.Sheets.Movements.G1={t:'s',v:'Dept'};
  const changed=await source('m.xlsx',Buffer.from(XLSX.write(wb,{type:'buffer',bookType:'xlsx',compression:true})));
  expect(changed.fileErrors).toEqual(['workbook_columns_changed']);
  const {records}=movementWideRowsToRecords([{row:2,values:row({'Employee ID':'E1001','Effective Date':'2026-12-01','Movement Type':'Transfer','Remarks':'=1+1'})},
   {row:3,values:row({'Employee ID':'E1002','Effective Date':'2026-12-01','Movement Type':'Transfer','Department':department})}],types,[resolve]);
  expect(records[0].errors).toContain('formula_input');
  expect(records[1].errors).toContain('internal_reference_not_allowed');
 });
});
