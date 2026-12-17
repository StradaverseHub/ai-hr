/**
 * 2c3ed4c6 — one Payroll Process row per company, payroll month and payroll cycle, whatever the source (display only).
 * groupPayrollMonthRows combines the listBatches rows the page already read: an import joins the AIHR run that would
 * otherwise pay its employees (the month's regular run for a regular cycle, the run of the same cycle otherwise); imports
 * with no such run combine among themselves as before. listBatches counts an employee only in the run holding their
 * effective result, so adding never double counts (test/payroll-month-2c3ed4c6.test.ts proves that against real data).
 * Expected figures are worked out by hand from the invented inputs below.
 */
import {describe,expect,it} from 'vitest';
import {groupPayrollMonthRows,monthRowImportAnchor} from '../app/payroll/dashboard-logic';
import {payrollImportGroupKey,payrollMonthKey,PAYROLL_MONTH_STATUSES,PAYROLL_MONTH_SOURCES} from '../lib/payroll-month';

const C1='00000000-0000-4000-8000-000000000001',C2='00000000-0000-4000-8000-000000000002';
const MONTHLY='00000000-0000-4000-8000-0000000000c1',BONUS='00000000-0000-4000-8000-0000000000c2';
type Row={id:string;companyId:string;payPeriod:string;runType:string;filterRunType:string|null;payrollCycleId:string|null;
 historyImportAttemptId:string|null;historyImportCycleName:string|null;employeeCount:number|null;totals:unknown;status:string};
const native=(id:string,over:Partial<Row>={}):Row=>({id,companyId:C1,payPeriod:'2026-11',runType:'regular',filterRunType:'regular',payrollCycleId:null,
 historyImportAttemptId:null,historyImportCycleName:null,employeeCount:80,totals:{gross:1000,net:800.1},status:'processed',...over});
const imported=(id:string,over:Partial<Row>={}):Row=>({id,companyId:C1,payPeriod:'2026-11',runType:'adjustment',filterRunType:'regular',payrollCycleId:MONTHLY,
 historyImportAttemptId:'a-'+id,historyImportCycleName:'Monthly',employeeCount:20,totals:{net:200.2},status:'closed',...over});

describe('2c3ed4c6 — one row per company, month and cycle',()=>{
 it('puts the AIHR run and the imports of its month in one row, counting by source and adding net pay in sen',()=>{
  const rows=[native('n'),imported('i1'),imported('i2',{employeeCount:5,totals:{net:0.2}})];
  const out=groupPayrollMonthRows(rows);
  expect(out).toHaveLength(1);
  // 80 + 20 + 5 employees; 800.10 + 200.20 + 0.20 = 1000.50 exactly (never 1000.5000000000001).
  expect(out[0]).toMatchObject({id:'n',status:'processed',monthSource:'both',nativeEmployeeCount:80,importEmployeeCount:25,employeeCount:105,
   importCount:2,importBatchIds:['i1','i2']});
  expect(out[0].totals).toEqual({net:1000.5});
  expect(monthRowImportAnchor(out[0])).toBe('i1');
  // The input rows are not changed.
  expect(rows[0]).toMatchObject({employeeCount:80,totals:{gross:1000,net:800.1}});
 });

 it('keeps an AIHR-only and an import-only month as they were, marked by source',()=>{
  const out=groupPayrollMonthRows([native('n'),imported('i',{payPeriod:'2026-10'})]);
  expect(out.map(row=>[row.id,row.monthSource,row.nativeEmployeeCount,row.importEmployeeCount,row.employeeCount])).toEqual([['n','native',80,0,80],['i','import',0,20,20]]);
  expect(out[0].totals).toEqual({gross:1000,net:800.1});
  expect(monthRowImportAnchor(out[0])).toBeNull();
  expect(monthRowImportAnchor(out[1])).toBe('i');
 });

 it('keeps other companies, months and cycles apart; a cycle with its own run takes only its own imports',()=>{
  const rows=[native('n'),native('b',{runType:'bonus',filterRunType:'bonus',payrollCycleId:BONUS,employeeCount:3,totals:{net:30}}),
   imported('other-company',{companyId:C2}),imported('other-month',{payPeriod:'2026-12'}),
   imported('bonus-import',{filterRunType:'bonus',payrollCycleId:BONUS,historyImportCycleName:'Bonus',employeeCount:2,totals:{net:20}}),
   imported('mine')];
  const out=groupPayrollMonthRows(rows);
  expect(out.map(row=>row.id)).toEqual(['n','b','other-company','other-month']);
  expect(out.find(row=>row.id==='n')).toMatchObject({importBatchIds:['mine'],employeeCount:100,totals:{net:1000.3}});
  expect(out.find(row=>row.id==='b')).toMatchObject({monthSource:'both',importBatchIds:['bonus-import'],employeeCount:5,totals:{net:50}});
  expect(out.find(row=>row.id==='other-company')).toMatchObject({monthSource:'import',importCount:1});
 });

 it('combines imports with no AIHR run by company, month, cycle and imported cycle name (case and spacing ignored)',()=>{
  const out=groupPayrollMonthRows([imported('i1'),imported('i2',{historyImportCycleName:' MONTHLY '}),imported('i3',{historyImportCycleName:'Month end'})]);
  expect(out.map(row=>[row.id,row.importBatchIds,row.employeeCount])).toEqual([['i1',['i1','i2'],40],['i3',['i3'],20]]);
  expect(out[0].totals).toEqual({net:400.4});
 });

 it('joins an import to the first AIHR run of its key only, and never to an additional run with no cycle',()=>{
  const out=groupPayrollMonthRows([native('first'),native('off',{runType:'off_cycle',filterRunType:'off_cycle',payrollCycleId:null}),imported('i')]);
  expect(out.map(row=>[row.id,row.monthSource,row.importBatchIds])).toEqual([['first','both',['i']],['off','native',[]]]);
 });
});

describe('2c3ed4c6 — the month keys',()=>{
 it('keys a regular run by company and month, another run by its cycle, and a cycle-less additional run not at all',()=>{
  expect(payrollMonthKey({companyId:C1,payPeriod:'2026-11',runType:'regular',payrollCycleId:MONTHLY})).toBe(`${C1}|2026-11|regular`);
  expect(payrollMonthKey({companyId:C1,payPeriod:'2026-11',runType:'regular'})).toBe(`${C1}|2026-11|regular`);
  expect(payrollMonthKey({companyId:C1,payPeriod:'2026-11',runType:'bonus',payrollCycleId:BONUS})).toBe(`${C1}|2026-11|cycle:${BONUS}`);
  expect(payrollMonthKey({companyId:C1,payPeriod:'2026-11',runType:'off_cycle',payrollCycleId:null})).toBeNull();
  expect(payrollImportGroupKey({companyId:C1,payPeriod:'2026-11',payrollCycleId:MONTHLY,historyImportCycleName:'  Month End '}))
   .toBe(`${C1}|2026-11|${MONTHLY}|month end`);
  expect(payrollImportGroupKey({companyId:C1,payPeriod:'2026-11'})).toBe(`${C1}|2026-11||`);
 });
 it('names the month view statuses and sources the screen filters by',()=>{
  expect([...PAYROLL_MONTH_STATUSES]).toEqual(['processed','reprocess_required','closed','imported','not_processed']);
  expect([...PAYROLL_MONTH_SOURCES]).toEqual(['system','import']);
 });
});
