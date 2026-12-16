/**
 * Board 0fa3eb53 step 1 — the file side of "Remove all existing Movement events before import", and the Employment
 * History fold. No database: the Hired row as the parser reads it (its System Fields are hire facts, one refused by
 * name, Join Date kept apart from the movement fields), the New events Reference and drop-down listing Hired with the
 * tick-box condition, and partitionMovementRows folding exactly one import's rolled-back rows into one line.
 * Synthetic fixtures only (fictional codes).
 */
import {describe,expect,it} from 'vitest';
import {MOVEMENT_HIRED_FIELDS,movementCanonicalValues,movementHiredListLabel,movementHiredSystemFields,movementRowsToRecords,movementSystemFields} from '../lib/movement-import-rows';
import {movementReferenceSheet} from '../lib/movement-workbook.server';
import {partitionMovementRows} from '../lib/movement-visibility';

const types=[{code:'transfer',label:'Transfer',behaviour:'transfer'},{code:'salaryadjustment',label:'Salary Adjustment',behaviour:'salaryAdjustment'},{code:'resignation',label:'Resignation',behaviour:'resignation'}];
const resolve=(_key:string,fallback:string)=>fallback;
const hiredLabel=(key:string)=>movementHiredSystemFields(resolve).find(f=>f.key===key)!.label;
const v5=(row:number,cells:string[])=>({row,values:movementCanonicalValues(5,cells),template:5 as const});

describe('Hired rows in the New events file',()=>{
 it('reads one Hired movement per employee and date, its System Fields as hire facts and Join Date apart',()=>{
  const {records,fileErrors}=movementRowsToRecords([
   v5(2,['E2001','','15-Feb-2024','Hired',hiredLabel('departmentId'),'FIN','Re-keyed hire']),
   v5(3,['E2001','','15-Feb-2024','Hired',hiredLabel('basicSalary'),'4200','']),
   v5(4,['E2001','','15-Feb-2024','Hired',hiredLabel('joinDate'),'16-Feb-2024','']),
   v5(5,['E2001','','01-Jan-2025','Transfer',movementSystemFields(types[0],resolve).find(f=>f.key==='departmentId')!.label,'OPS','']),
  ],types,[resolve]);
  expect(fileErrors).toEqual([]);
  expect(records).toHaveLength(2);
  const [hired,transfer]=records;
  expect(hired.hired).toBe(true);
  expect(hired.errors).toEqual([]);
  expect(hired.cells).toMatchObject({kind:'hired',effectiveDate:'15-Feb-2024',departmentId:'FIN',basicSalary:'4200',remarks:'Re-keyed hire'});
  expect(hired.hireJoinDate).toBe('16-Feb-2024');
  expect('joinDate' in hired.cells).toBe(false);
  expect(hired.sourceRows).toEqual([2,3,4]);
  expect(transfer.hired).toBeUndefined();
 });

 it('refuses by name a System Field Correct hire details does not correct, a repeated field and a Before value',()=>{
  const outside=types.flatMap(type=>movementSystemFields(type,resolve)).find(f=>!(MOVEMENT_HIRED_FIELDS as readonly string[]).includes(f.key));
  expect(outside,'a movement field the hire does not take').toBeDefined();
  const {records}=movementRowsToRecords([
   v5(2,['E2002','','15-Feb-2024','Hired',outside!.label,'X','']),
   v5(3,['E2002','','15-Feb-2024','Hired',hiredLabel('basicSalary'),'4200','']),
   v5(4,['E2002','','15-Feb-2024','Hired',hiredLabel('basicSalary'),'4300','']),
   v5(5,['E2002','','15-Feb-2024','Hired',hiredLabel('joinDate'),'','']),
  ],types,[resolve]);
  expect(records).toHaveLength(1);
  expect(records[0].errors).toEqual(['movement_hire_field_not_accepted:'+outside!.key,'duplicate_system_field:basicSalary','required:joinDate']);
 });

 it('accepts the drop-down label that names the tick-box condition',()=>{
  const {records}=movementRowsToRecords([v5(2,['E2003','','15-Feb-2024',movementHiredListLabel(resolve),'','',''])],types,[resolve]);
  expect(records.map(r=>({hired:r.hired,errors:r.errors}))).toEqual([{hired:true,errors:[]}]);
  expect(movementHiredListLabel(resolve)).toBe('Hired (only with Remove all existing Movement events)');
 });

 it('lists Hired first on the New events Reference, with the hire facts, and not on the Correct existing events one (Join Date without a value list)',()=>{
  const {reference:five,fieldLabels}=movementReferenceSheet({types,companies:[],resolve,version:5});
  expect(five[2]).toEqual([movementHiredListLabel(resolve),'hired',movementHiredSystemFields(resolve).map(f=>f.label).join(' · ')]);
  // Join Date is offered in the System Fields drop-down; as a date it has no value list on the Reference.
  expect(fieldLabels.get('joinDate')).toBe(hiredLabel('joinDate'));
  expect(five.filter(row=>row[1]===hiredLabel('joinDate'))).toEqual([]);
  const four=movementReferenceSheet({types,companies:[],resolve,version:4}).reference;
  expect(four.some(row=>row[1]==='hired')).toBe(false);
 });
});

describe('Employment History folds one replacing import into one line',()=>{
 const reversed={at:'2026-12-16T02:00:00.000Z'} as never;
 const row=(id:string,extra:object={})=>({id,status:'applied' as const,reversed:null,...extra});
 const rows=[
  row('hired'),
  row('a',{reversed,replacedBy:{attemptId:'att-1',at:'2026-12-16T02:00:00.000Z'}}),
  row('b',{reversed,replacedBy:{attemptId:'att-1',at:'2026-12-16T02:00:00.000Z'}}),
  row('c',{reversed}),
  row('d',{reversed,replacedBy:{attemptId:'att-0',at:'2026-12-01T02:00:00.000Z'}}),
  row('new'),
 ];
 it('folds only the rows each import names, newest import first; other rolled-back rows keep the generic count',()=>{
  const view=partitionMovementRows(rows,false);
  expect(view.visible.map(r=>r.id)).toEqual(['hired','new']);
  expect(view.replaced).toEqual([{attemptId:'att-1',at:'2026-12-16T02:00:00.000Z',count:2},{attemptId:'att-0',at:'2026-12-01T02:00:00.000Z',count:1}]);
  expect(view.hiddenCount).toBe(1);
 });
 it('Show draws every row again and folds nothing; a history without a replacing import partitions as before',()=>{
  const view=partitionMovementRows(rows,true);
  expect(view.visible.map(r=>r.id)).toEqual(rows.map(r=>r.id));
  expect(partitionMovementRows([row('only'),row('gone',{reversed})],false)).toEqual({visible:[row('only')],hiddenCount:1});
  expect(view.hiddenCount).toBe(0);
  expect(view).not.toHaveProperty('replaced');
 });
});
