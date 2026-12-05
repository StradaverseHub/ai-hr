/** Board bdaae643 — Organization › Import from Excel: the pure row reader (lib/business-unit-import.ts). Codes, dates
 * and availability are resolved by the set-based preview in SQL (test/company-business-unit-db.test.ts); this file pins
 * what is read from the decoded sheet. Fictional data only. */
import {describe,expect,it} from 'vitest';
import {BUSINESS_UNIT_IMPORT_HEADERS,BUSINESS_UNIT_IMPORT_MAX_ROWS,readBusinessUnitImport} from '../lib/business-unit-import';

const csv=(rows:string[][])=>rows.map(row=>row.join(',')).join('\n')+'\n';

describe('readBusinessUnitImport',()=>{
 it('reads the template columns and keeps the spreadsheet row numbers',()=>{
  const read=readBusinessUnitImport(csv([[...BUSINESS_UNIT_IMPORT_HEADERS],['FIC1','Fictional One Sdn Bhd','MFG','2027-01-01'],['FIC2','Fictional Two Sdn Bhd','BLD','2027-01-01']]));
  expect(read).toEqual({ok:true,rows:[
   {row:2,companyCode:'FIC1',businessUnitCode:'MFG',effectiveOn:'2027-01-01'},
   {row:3,companyCode:'FIC2',businessUnitCode:'BLD',effectiveOn:'2027-01-01'},
  ]});
 });

 it('matches headers in any order and case, with extra spaces; Company name is optional',()=>{
  const read=readBusinessUnitImport(csv([['effective  DATE',' business unit code ','COMPANY CODE'],['2027-02-01','MFG','FIC1']]));
  expect(read).toEqual({ok:true,rows:[{row:2,companyCode:'FIC1',businessUnitCode:'MFG',effectiveOn:'2027-02-01'}]});
 });

 it('leaves a row with no Business Unit code alone, and trims values',()=>{
  const read=readBusinessUnitImport(csv([[...BUSINESS_UNIT_IMPORT_HEADERS],['FIC1','Fictional One','',''],['FIC2','Fictional Two','  BLD ',' 2027-03-01 '],['FIC3','Fictional Three','   ','2027-03-01']]));
  expect(read).toEqual({ok:true,rows:[{row:3,companyCode:'FIC2',businessUnitCode:'BLD',effectiveOn:'2027-03-01'}]});
 });

 it('passes a bad date or an unknown code through for the preview to report',()=>{
  const read=readBusinessUnitImport(csv([[...BUSINESS_UNIT_IMPORT_HEADERS],['NOPE','','MFG','2027-02-30']]));
  expect(read).toEqual({ok:true,rows:[{row:2,companyCode:'NOPE',businessUnitCode:'MFG',effectiveOn:'2027-02-30'}]});
 });

 it('refuses a file without the template columns',()=>{
  expect(readBusinessUnitImport(csv([['Company code','Company name','Effective date'],['FIC1','x','2027-01-01']]))).toEqual({ok:false,error:'headers'});
  expect(readBusinessUnitImport(csv([['Code','Unit','Date'],['FIC1','MFG','2027-01-01']]))).toEqual({ok:false,error:'headers'});
 });

 it('says empty for no rows, a header only, or only rows without a Business Unit code',()=>{
  expect(readBusinessUnitImport('')).toEqual({ok:false,error:'empty'});
  expect(readBusinessUnitImport(csv([[...BUSINESS_UNIT_IMPORT_HEADERS]]))).toEqual({ok:false,error:'empty'});
  expect(readBusinessUnitImport(csv([[...BUSINESS_UNIT_IMPORT_HEADERS],['FIC1','x','','']]))).toEqual({ok:false,error:'empty'});
 });

 it('refuses more than 500 rows that change a Business Unit, and accepts exactly 500',()=>{
  const rows=(n:number)=>Array.from({length:n},(_,i)=>[`FIC${i}`,'',`BU${i}`,'2027-01-01']);
  const max=readBusinessUnitImport(csv([[...BUSINESS_UNIT_IMPORT_HEADERS],...rows(BUSINESS_UNIT_IMPORT_MAX_ROWS)]));
  expect(max.ok&&max.rows.length).toBe(500);
  expect(readBusinessUnitImport(csv([[...BUSINESS_UNIT_IMPORT_HEADERS],...rows(BUSINESS_UNIT_IMPORT_MAX_ROWS+1)]))).toEqual({ok:false,error:'tooMany'});
 });
});
