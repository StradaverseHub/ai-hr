/**
 * Board 0fa3eb53 step 2 — the "New events" Movement template (version 5): Employee ID, Employee Name, Effective Date,
 * Event Type, System Fields, New value and Reason. No Company ID (the server derives it from the Employee ID), Reason
 * is the movement's Remarks, Direct Superior is entered as the superior's Employee ID (one note, no per-person list)
 * and a Reference list too long to be useful is a note. Versions 3 and 4 stay readable; _meta stays signed and binds
 * the version. Synthetic fixtures only (fictional companies, codes and people).
 */
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import {buildMovementWorkbook,movementReferenceSheet,readMovementSource,MOVEMENT_REFERENCE_LIST_LIMIT} from '../lib/movement-workbook.server';
import {MOVEMENT_COLUMNS,movementCanonicalValues,movementColumnCaptions,movementHeaderIssue,movementHeaderVersion,movementRowsToRecords,movementSystemFields} from '../lib/movement-import-rows';
import {toCsv} from '../lib/csv';
import type {MovementImportCatalog,MovementImportOption} from '../core/movement-import';

const tenant='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',department='33333333-3333-4333-8333-333333333333';
const types=[{code:'transfer',label:'Transfer',behaviour:'transfer'},{code:'salaryadjustment',label:'Salary Adjustment',behaviour:'salaryAdjustment'},{code:'reportinglinechange',label:'Reporting Line Change',behaviour:'reportingLineChange'}];
const resolve=(_key:string,fallback:string)=>fallback;
const V5=['Employee ID','Employee Name','Effective Date','Event Type','System Fields','New value','Reason'];
const managers:MovementImportOption[]=[{value:'m1',codes:['MGR-1'],label:'MGR-1 · Fictional Superior',companyId:tenant,eligible:true,isTestRecord:false}];
const catalog:MovementImportCatalog={types,companies:[{value:tenant,label:'Fictional A'}],fields:{departmentId:[{value:department,codes:['FIN'],label:'Finance'}],managerEmploymentId:managers}};
const company={companyId:tenant,code:'FICA',name:'Fictional A',catalog};
const make=(version:4|5=5)=>buildMovementWorkbook({tenantId:tenant,types,companies:[company],resolve,version});
const label=(behaviour:string,key:string)=>movementSystemFields(types.find(t=>t.behaviour===behaviour)!,resolve).find(f=>f.key===key)!.label;
async function fill(bytes:Buffer,values:string[][]){const wb=XLSX.read(bytes,{type:'buffer',cellFormula:true});const sheet=wb.Sheets.Movements;values.forEach((row,r)=>row.forEach((v,c)=>{sheet[XLSX.utils.encode_cell({r:r+1,c})]={t:'s',v};}));return Buffer.from(XLSX.write(wb,{type:'buffer',bookType:'xlsx',compression:true}));}
const source=(name:string,bytes:Buffer)=>readMovementSource(name,bytes,{tenantId:tenant,types,resolve});
beforeEach(()=>{vi.stubEnv('MOVEMENT_IMPORT_WORKBOOK_KEY',Buffer.alloc(32,9).toString('base64url'));vi.stubEnv('MOVEMENT_IMPORT_WORKBOOK_KEY_ID','public-fixture-only');});
afterEach(()=>{vi.unstubAllEnvs();});

describe('New events template (version 5)',()=>{
 it('has the seven columns, a signed version 5 _meta and drop-downs on Event Type and System Fields only',async()=>{
  const bytes=await make(),wb=XLSX.read(bytes,{type:'buffer'}),zip=await JSZip.loadAsync(bytes);
  expect(wb.SheetNames).toEqual(['Instructions','Movements','Reference','Lists','_meta']);
  expect(V5.map((_,c)=>wb.Sheets.Movements[XLSX.utils.encode_cell({r:0,c})]?.v)).toEqual(V5);
  expect(wb.Sheets.Movements[XLSX.utils.encode_cell({r:0,c:7})]).toBeUndefined();
  const meta=JSON.parse(String(wb.Sheets._meta.A1.v));expect(meta.version).toBe(5);expect(meta.captions).toEqual(V5);
  const sheet=await zip.file('xl/worksheets/sheet2.xml')!.async('string');
  expect([...sheet.matchAll(/<dataValidation\b[^>]*sqref="([A-Z]+)2:/g)].map(m=>m[1])).toEqual(['D','E']);
  const instructions=XLSX.utils.sheet_to_json<string[]>(wb.Sheets.Instructions,{header:1}).map(r=>r[0]);
  expect(instructions.some(line=>line.startsWith('There is no Company ID column'))).toBe(true);
  expect(instructions.some(line=>line.startsWith('Direct Superior: enter the superior’s Employee ID'))).toBe(true);
  expect(instructions.some(line=>line.startsWith('Action:'))).toBe(false);
  // No superior is listed person by person; one note asks for the Employee ID.
  const reference=XLSX.utils.sheet_to_json<string[]>(wb.Sheets.Reference,{header:1,defval:''});
  expect(reference.flat().map(String).some(v=>v.includes('MGR-1')||v.includes('Fictional Superior'))).toBe(false);
  expect(reference.filter(r=>r[1]===label('reportingLineChange','managerEmploymentId'))).toEqual([['',label('reportingLineChange','managerEmploymentId'),'','Enter the superior’s Employee ID, as shown in People Management. Check file confirms the superior exists and may be chosen.']]);
  expect(reference.some(r=>r[2]==='Value to enter in New value')).toBe(true);
  // A blank download uploads back unchanged.
  expect(await source('m.xlsx',bytes)).toEqual({records:[],fileErrors:['no_movement_entries']});
 });

 it('reads a row with no Company ID: the company comes from the Employee ID and Reason is the movement Remarks',async()=>{
  const dept=label('transfer','departmentId'),manager=label('transfer','managerEmploymentId');
  const bytes=await fill(await make(),[
   ['E1001','Alex Example','01-Dec-2026','Transfer',dept,'FIN','Moved to Finance'],
   ['E1001','Alex Example','01-Dec-2026','Transfer',manager,'MGR-1','Moved to Finance'],
   ['E1002','','01-Dec-2026','Transfer',dept,'FIN','One reason'],
   ['E1002','','01-Dec-2026','Transfer',manager,'MGR-1','Another reason'],
  ]);
  const read=await source('m.xlsx',bytes);expect(read.fileErrors).toEqual([]);expect(read.records).toHaveLength(2);
  expect(read.records[0]).toMatchObject({row:2,employeeCode:'E1001',companyCode:'',companyFromEmployee:true,errors:[],sourceRows:[2,3],
   cells:{kind:'transfer',effectiveDate:'01-Dec-2026',departmentId:'FIN',managerEmploymentId:'MGR-1',remarks:'Moved to Finance'}});
  expect(read.records[0].errors).not.toContain('company_required');expect(read.records[0].before).toEqual({});
  // One movement carries one Reason.
  expect(read.records[1].errors).toEqual(['conflicting_values:remarks']);
 });

 it('reads a Hired row as the hire, never as an unknown event type (Check file refuses it unless the removal is ticked)',()=>{
  const rows=[{row:2,values:movementCanonicalValues(5,['E1001','','01-Jan-2024','Hired','','','Hire re-keyed']),template:5 as const},{row:3,values:movementCanonicalValues(5,['E1002','','01-Jan-2024','First Hired','','','']),template:5 as const}];
  // The event's display name in a shipped language ("First Hired" in English) is accepted like the code.
  const shipped=(key:string,fallback:string)=>key==='people.detail.movement.eventType.hired'?'First Hired':fallback;
  const {records}=movementRowsToRecords(rows,types,[resolve,shipped]);
  // Board 0fa3eb53 step 1 — the parser no longer refuses it: whether a Hired row is accepted depends on the check's
  // "Remove all existing Movement events before import" option (core/movement-import.ts: movement_hire_not_supported
  // without it), which the parser does not know.
  expect(records.map(r=>({errors:r.errors,hired:r.hired,kind:r.cells.kind}))).toEqual([{errors:[],hired:true,kind:'hired'},{errors:[],hired:true,kind:'hired'}]);
 });

 it('reads the same seven columns from CSV, and still reads version 4 and version 3 CSV',async()=>{
  const dept=label('transfer','departmentId');
  const v5=await source('m.csv',Buffer.from(toCsv([V5,['E1001','','2026-12-01','Transfer',dept,'FIN','Reorganisation']])));
  expect(v5.fileErrors).toEqual([]);expect(v5.records[0]).toMatchObject({companyCode:'',companyFromEmployee:true,cells:{kind:'transfer',departmentId:'FIN',remarks:'Reorganisation'},errors:[]});
  const v4=await source('m.csv',Buffer.from(toCsv([movementColumnCaptions(resolve,4),['FICA','E1001','','2026-12-01','Transfer',dept,'','FIN','','','']])));
  expect(v4.fileErrors).toEqual([]);expect(v4.records[0]).toMatchObject({companyCode:'FICA',cells:{kind:'transfer',departmentId:'FIN'},errors:[]});expect(v4.records[0].companyFromEmployee).toBeUndefined();
  const v3=await source('m.csv',Buffer.from(toCsv([movementColumnCaptions(resolve,3),['FICA','E1001','','2026-12-01','Transfer',dept,'','FIN']])));
  expect(v3.fileErrors).toEqual([]);expect(v3.records[0]).toMatchObject({companyCode:'FICA',errors:[]});
  // A value beyond the seventh column, or a changed version 5 header, is a changed layout.
  const wider=await source('m.csv',Buffer.from(toCsv([V5,['E1001','','2026-12-01','Transfer',dept,'FIN','','extra']])));expect(wider.fileErrors).toEqual(['workbook_columns_changed']);
  expect(movementHeaderIssue(['Employee ID','Effective Date','Event Type','System Fields','New value'],[resolve])).toBe('workbook_columns_changed');
  expect(movementHeaderVersion(V5,[resolve])).toBe(5);
 });

 it('keeps the signature bound to the layout: relabelling a version 5 file as version 4 is refused',async()=>{
  const bytes=await make();
  const tampered=await (async()=>{const wb=XLSX.read(bytes,{type:'buffer'});const meta=JSON.parse(String(wb.Sheets._meta.A1.v));wb.Sheets._meta=XLSX.utils.aoa_to_sheet([[JSON.stringify({...meta,version:4})]]);return Buffer.from(XLSX.write(wb,{type:'buffer',bookType:'xlsx',compression:true}));})();
  expect((await source('m.xlsx',tampered)).fileErrors).toEqual(['workbook_metadata_invalid']);
  // Another tenant's key reference does not verify either.
  expect((await readMovementSource('m.xlsx',bytes,{tenantId:other,types,resolve})).fileErrors).toEqual(['workbook_metadata_invalid']);
 });

 it('maps every version into the version 4 positions',()=>{
  expect(movementCanonicalValues(5,['E1','Alex','2026-12-01','Transfer','Department','FIN','Why'])).toEqual(['','E1','Alex','2026-12-01','Transfer','Department','','FIN','','','Why']);
  expect(movementCanonicalValues(3,['FICA','E1','','2026-12-01','Transfer','Department','','FIN'])).toEqual(['FICA','E1','','2026-12-01','Transfer','Department','','FIN','','','']);
  expect(movementCanonicalValues(4,[...MOVEMENT_COLUMNS])).toEqual([...MOVEMENT_COLUMNS]);
 });

 it('writes a list the template could not read in full, or one longer than the limit, as a note in place of values',()=>{
  const many:MovementImportOption[]=Array.from({length:MOVEMENT_REFERENCE_LIST_LIMIT+1},(_,i)=>({value:'p'+i,codes:['P'+i],label:'Fictional position '+i}));
  const big={...company,catalog:{...catalog,fields:{...catalog.fields,positionId:many}}};
  const position=label('transfer','positionId'),dept=label('transfer','departmentId');
  const listed=movementReferenceSheet({types,companies:[big],resolve,version:5}).reference;
  expect(listed.filter(r=>r[1]===position)).toEqual([['FICA',position,'',`${MOVEMENT_REFERENCE_LIST_LIMIT+1} values: too many to list here. Enter the code shown in System Labels. Check file confirms it is allowed.`]]);
  const unread=movementReferenceSheet({types,companies:[company],resolve,version:5,tooMany:['departmentId']}).reference;
  expect(unread.filter(r=>r[1]===dept)).toEqual([['',dept,'','Too many values to list here. Enter the code shown in System Labels. Check file confirms it is allowed.']]);
  expect(unread.flat()).not.toContain('FIN');
 });

 it('downloads the Correct existing events template as today’s version 4 layout',async()=>{
  const wb=XLSX.read(await make(4),{type:'buffer'});
  expect(JSON.parse(String(wb.Sheets._meta.A1.v)).version).toBe(4);
  expect(movementColumnCaptions(resolve,4).map((_,c)=>wb.Sheets.Movements[XLSX.utils.encode_cell({r:0,c})]?.v)).toEqual(movementColumnCaptions(resolve,4));
 });
});
