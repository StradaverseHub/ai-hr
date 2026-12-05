/**
 * 02e2e6f6 part 2 — one "By Import" row per company, payroll period and pay cycle on Payroll Process (display only).
 * groupImportRows combines the listBatches rows the page already read: native runs pass through in place, imports of
 * the same company, period, cycle and imported cycle name become one row whose employees and net pay are added in whole
 * sen. listBatches counts an employee only in the run holding their effective result, so adding never double counts
 * (the DB test payroll-history-scoped-revert-02e2e6f6 proves that against real overlapping imports). Invented data.
 */
import {describe,expect,it} from 'vitest';
import {groupImportRows,importGroupKey} from '../app/payroll/dashboard-logic';

const C1='00000000-0000-4000-8000-000000000001',C2='00000000-0000-4000-8000-000000000002',CY='00000000-0000-4000-8000-0000000000c1';
type Row={id:string;companyId:string;payPeriod:string;payrollCycleId:string|null;historyImportAttemptId:string|null;historyImportCycleName:string|null;employeeCount:number|null;totals:unknown};
const run=(id:string,over:Partial<Row>={}):Row=>({id,companyId:C1,payPeriod:'2024-01',payrollCycleId:CY,historyImportAttemptId:'a-'+id,historyImportCycleName:'Monthly',employeeCount:1,totals:{net:100.1,gross:120},...over});

describe('02e2e6f6 — combined By Import rows',()=>{
 it('combines imports of one company, period and cycle into the first row, adding employees and net pay in sen',()=>{
  const rows=[run('n1',{historyImportAttemptId:null,historyImportCycleName:null,employeeCount:9,totals:{net:9}}),
   run('i1',{employeeCount:222,totals:{net:0.1}}),run('i2',{totals:{net:0.2}}),run('i3',{historyImportCycleName:' monthly '}),run('i4',{employeeCount:0,totals:{net:0}})];
  const out=groupImportRows(rows);
  expect(out.map(row=>row.id)).toEqual(['n1','i1']);
  expect(out[0]).toEqual(rows[0]);
  expect(out[1]).toMatchObject({importCount:4,importBatchIds:['i1','i2','i3','i4'],employeeCount:224});
  // 0.1 + 0.2 + 100.1 + 0 in sen: exactly 100.40, never 100.40000000000001.
  expect(out[1].totals).toEqual({net:100.4});
  // The input rows are not changed.
  expect(rows[1]).toMatchObject({employeeCount:222,totals:{net:0.1}});
 });
 it('keeps different companies, periods, cycles and imported cycle names apart, and a single import as it was',()=>{
  const rows=[run('a'),run('b',{companyId:C2}),run('c',{payPeriod:'2024-02'}),run('d',{payrollCycleId:null}),run('e',{historyImportCycleName:'Bonus'})];
  const out=groupImportRows(rows);
  expect(out.map(row=>row.id)).toEqual(['a','b','c','d','e']);
  expect(out.every(row=>row.importCount===1)).toBe(true);
  expect(out[0].totals).toEqual({net:100.1,gross:120});
  expect(new Set(rows.map(importGroupKey)).size).toBe(5);
 });
 it('prints no net pay for a combined row when no import carried one',()=>{
  const out=groupImportRows([run('x',{totals:null}),run('y',{totals:{}})]);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({importCount:2,employeeCount:2,totals:null});
 });
});
