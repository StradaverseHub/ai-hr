/** Board cd72cebb, Stage 1 (owner decision D1 of 22 December 2026) — the shift premium keeps its own section and its own save,
 * and payroll's Shift differential stays what it was. The premium is saved through the section's action, two rostered shifts are
 * worked each month, and SHIFT_DIFFERENTIAL is prefilled by its unchanged owner (core/payroll.ts
 * prefillShiftDifferentialFromRoster): once while the shift's overtime windows apply, once in a month after they ended. The
 * amounts are worked out by hand: RM 2,600 is RM 12.50 an hour, and 08:00 to 17:00 with an hour's break is 8 hours. All names
 * are invented. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
class Redirected extends Error{constructor(public path:string){super(`NEXT_REDIRECT:${path}`);}}
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),getSession:async()=>state.session}));
vi.mock('next/navigation',()=>({redirect:(path:string)=>{throw new Redirected(path);},notFound:()=>{throw new Error('NEXT_NOT_FOUND');}}));
vi.mock('next/cache',()=>({revalidatePath:()=>{},revalidateTag:()=>{}}));

import * as schema from '../db/schema';
import {saveShiftPayAction} from '../app/admin/attendance/shift-actions';
import {checkIn,checkOut} from '../core/attendance';
import {setCompensation} from '../core/comp';
import {hireEmployee} from '../core/org';
import {seedPayComponentCatalog} from '../core/pay-components';
import {createBatch,prefillShiftDifferentialFromRoster} from '../core/payroll';
import {assignShift,createShift} from '../core/roster';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {seedShiftOtWindows,shiftOtWindowRows} from './helpers/shift-ot-windows';

let b:Base;
beforeAll(migrateTestDb);
beforeEach(async()=>{await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components','active');});
afterAll(closeAll);

/** Posts the section's form and returns where it goes. */
async function save(fields:Record<string,string>){
 const form=new FormData();for(const [key,value] of Object.entries(fields))form.set(key,value);
 try{await saveShiftPayAction(form);}catch(error){if(error instanceof Redirected)return error.path;throw error;}
 throw new Error('the action did not redirect');
}

it.each([
 ['a fixed amount a shift','flat_per_shift','15',30],
 ['a fixed amount an hour','flat_hourly','2.5',40],
 ['a percentage of the hourly rate','percent','10',20],
] as const)('%s fills the same Shift differential with overtime windows and after they ended',async(_,kind,value,amount)=>{
 const ctx=await entitledCtx(b);state.session=ctx;
 const e=await hireEmployee(ctx,{person:{fullName:'Fictional Evening Worker',primaryEmail:`${randomUUID()}@cd72cebb.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
 await setCompensation(ctx,{employmentId:e.employmentId,basicSalary:2600,monthlyAllowance:0,effectiveFrom:'2024-01-01'});
 await seedPayComponentCatalog(ctx);
 const {id:shiftId}=await createShift(ctx,{companyId:b.companyId,name:'Fictional Day',code:'PREMIUM',startTime:'08:00:00',endTime:'17:00:00',breakMinutes:60,weeklyPattern:[1,2,3,4,5]});
 await seedShiftOtWindows(b.tenantId,shiftId,[{label:'Evening',startTime:'17:00',endTime:'23:59',retiredFrom:'2026-08-01'}]);
 const windows=await shiftOtWindowRows(shiftId),premium=async()=>(await owner.db.select({value:schema.shift.differential}).from(schema.shift).where(eq(schema.shift.id,shiftId)))[0].value;

 expect(await save({shiftId,differentialKind:kind,differentialValue:value})).toBe(`/admin/attendance/${shiftId}#shift-pay`);
 expect(await premium()).toEqual({kind,value:Number(value)});
 expect(await shiftOtWindowRows(shiftId),'the save touches the premium only').toEqual(windows);
 // Emptying it still needs the tick, as before.
 expect(await save({shiftId,differentialKind:'',differentialValue:''})).toContain('?error=');
 expect(await premium()).toEqual({kind,value:Number(value)});

 for(const month of ['2026-07','2026-08']){
  for(const day of ['06','07']){
   const date=`${month}-${day}`;
   await assignShift(ctx,{employmentId:e.employmentId,shiftDate:date,shiftId});
   await checkIn(ctx,{employmentId:e.employmentId,date,time:'08:00:00'});
   expect((await checkOut(ctx,{employmentId:e.employmentId,date,time:'17:00:00'})).workedMinutes).toBe(480);
  }
  const {batchId}=await createBatch(ctx,{companyId:b.companyId,payPeriod:month});
  await prefillShiftDifferentialFromRoster(ctx,{batchId});
  const rows=await owner.db.select({amount:schema.payrollBatchComponent.amount}).from(schema.payrollBatchComponent)
   .innerJoin(schema.payComponent,eq(schema.payComponent.id,schema.payrollBatchComponent.componentId))
   .where(and(eq(schema.payrollBatchComponent.batchId,batchId),eq(schema.payComponent.code,'SHIFT_DIFFERENTIAL')));
  expect(rows.map(row=>Number(row.amount)),month).toEqual([amount]);
 }
 expect(await save({shiftId,differentialKind:'',differentialValue:'',confirmClear:'1'})).toBe(`/admin/attendance/${shiftId}#shift-pay`);
 expect(await premium()).toBeNull();
 expect(await shiftOtWindowRows(shiftId)).toEqual(windows);
},180_000);
