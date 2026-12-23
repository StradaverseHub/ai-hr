/** Board a7d320fa: the statutory overtime rates and each shift's overtime windows and premium changed screens, not
 * meaning. The figures are worked out by hand, never read back from the product. Since cd72cebb only windows a shift already has
 * are edited, so the first ones are put in the table directly.
 *  - what a save stores: the 'ot' override row and the shift's premium;
 *  - what they pay: overtime minutes from the windows, the overtime amount and the SHIFT_DIFFERENTIAL amount;
 *  - a later save of either setting rewrites no attendance, payroll input, pay item or payslip already stored.
 * All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,asc,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
class Redirected extends Error{constructor(public path:string){super(`NEXT_REDIRECT:${path}`);}}
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),getSession:async()=>state.session}));
vi.mock('next/navigation',()=>({redirect:(path:string)=>{throw new Redirected(path);},notFound:()=>{throw new Error('NEXT_NOT_FOUND');}}));
vi.mock('next-intl/server',()=>({getLocale:async()=>'en',getTranslations:async()=>Object.assign((key:string)=>key,{rich:(key:string)=>key,markup:(key:string)=>key,raw:(key:string)=>key,has:()=>true})}));
vi.mock('next/cache',()=>({revalidatePath:()=>{},revalidateTag:()=>{}}));

import * as schema from '../db/schema';
import {saveShiftWindowsAction} from '../app/admin/attendance/[shiftId]/overtime-windows/actions';
import {saveShiftPayAction} from '../app/admin/attendance/shift-actions';
import {setStatutoryComponentAction} from '../app/payroll/configuration/actions';
import {checkIn,checkOut} from '../core/attendance';
import {setCompensation} from '../core/comp';
import {hireEmployee} from '../core/org';
import {seedPayComponentCatalog} from '../core/pay-components';
import {createBatch,generatePayslips,prefillOvertimeFromAttendance,prefillShiftDifferentialFromRoster} from '../core/payroll';
import {assignShift,createShift} from '../core/roster';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {seedShiftOtWindows} from './helpers/shift-ot-windows';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

let b:Base;
beforeAll(migrateTestDb);
beforeEach(async()=>{await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components','active');});
afterAll(closeAll);

const form=(values:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries(values))f.set(k,v);return f;};
async function saved(run:()=>Promise<unknown>){
 try{await run();}catch(error){if(error instanceof Redirected){expect(error.path).not.toContain('error=');return;}throw error;}
 throw new Error('the action did not redirect');
}

it('stores the same rows, pays the same amounts, and leaves every stored result alone',async()=>{
 const ctx=await entitledCtx(b);state.session=ctx;
 const e=await hireEmployee(ctx,{person:{fullName:'Fictional Evening Worker',primaryEmail:`${randomUUID()}@a7d320fa.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
 await setStatutoryProfileMY(ctx,{personId:e.personId,icNumber:'900101730001'});
 await setCompensation(ctx,{employmentId:e.employmentId,basicSalary:2600,monthlyAllowance:0,effectiveFrom:'2024-01-01'});
 await seedPayComponentCatalog(ctx);
 const shift=await createShift(ctx,{companyId:b.companyId,name:'Fictional Day',code:'A7D-DAY',startTime:'08:00:00',endTime:'17:00:00',breakMinutes:60,weeklyPattern:[1,2,3,4,5]});

 await seedShiftOtWindows(b.tenantId,shift.id,[{label:'Evening',startTime:'17:00',endTime:'23:59',minMinutes:27,adjustAfterMinutes:90,adjustDeltaMinutes:-30}]);
 await saved(()=>saveShiftPayAction(form({shiftId:shift.id,differentialKind:'flat_per_shift',differentialValue:'15'})));
 await saved(()=>setStatutoryComponentAction(form({body:'ot',version:'a7d-1',effectiveFrom:'2026-07-01',wageCeiling:'4500',restDayExcessMultiplier:'2.5',holidayExcessMultiplier:'3.5'})));

 const windows=await owner.db.select().from(schema.shiftOtWindow).where(eq(schema.shiftOtWindow.shiftId,shift.id)).orderBy(asc(schema.shiftOtWindow.sortOrder));
 expect(windows).toHaveLength(1);
 expect(windows[0]).toMatchObject({label:'Evening',startTime:'17:00:00',endTime:'23:59:00',endNextDay:false,minMinutes:27,maxMinutes:null,adjustAfterMinutes:90,adjustDeltaMinutes:-30});
 const [storedShift]=await owner.db.select().from(schema.shift).where(eq(schema.shift.id,shift.id));
 expect(storedShift.differential).toEqual({kind:'flat_per_shift',value:15});
 const overrides=await owner.db.select().from(schema.statutoryComponentOverride).where(and(eq(schema.statutoryComponentOverride.tenantId,b.tenantId),eq(schema.statutoryComponentOverride.body,'ot')));
 expect(overrides).toHaveLength(1);
 expect(overrides[0]).toMatchObject({country:'MY',version:'a7d-1',effectiveFrom:'2026-07-01',archivedAt:null,data:{wageCeiling:4500,restDayExcessMultiplier:2.5,holidayExcessMultiplier:3.5}});

 // Two workdays 08:00-19:00: 120 minutes inside the window, less 30 once 90 is reached = 90 each.
 for(const date of ['2026-07-01','2026-07-02']){
  await assignShift(ctx,{employmentId:e.employmentId,shiftDate:date,shiftId:shift.id});
  await checkIn(ctx,{employmentId:e.employmentId,date,time:'08:00:00'});
  expect((await checkOut(ctx,{employmentId:e.employmentId,date,time:'19:00:00'})).otMinutes).toBe(90);
 }
 // One rest day: a full day and two hours over.
 await owner.db.insert(schema.attendance).values({tenantId:b.tenantId,employmentId:e.employmentId,attendanceDate:'2026-07-05',status:'present',dayType:'rest_day',workedMinutes:600,otMinutes:600});

 const {batchId}=await createBatch(ctx,{companyId:b.companyId,payPeriod:'2026-07'});
 await prefillOvertimeFromAttendance(ctx,{batchId});
 await prefillShiftDifferentialFromRoster(ctx,{batchId});
 // With typed pay items on, a payslip's overtime is read from pay items; off, from the overtime input filled above.
 await setModule(b.tenantId,'typed_pay_components',null);
 await generatePayslips(await entitledCtx(b),{batchId});
 const stored=async()=>({
  attendance:await owner.db.select().from(schema.attendance).where(eq(schema.attendance.employmentId,e.employmentId)).orderBy(asc(schema.attendance.attendanceDate)),
  input:await owner.db.select().from(schema.payrollInput).where(eq(schema.payrollInput.batchId,batchId)),
  items:await owner.db.select({code:schema.payComponent.code,row:schema.payrollBatchComponent}).from(schema.payrollBatchComponent)
   .innerJoin(schema.payComponent,eq(schema.payComponent.id,schema.payrollBatchComponent.componentId)).where(eq(schema.payrollBatchComponent.batchId,batchId)).orderBy(asc(schema.payComponent.code)),
  payslips:await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId,batchId)),
 });
 const before=await stored();
 // RM 2,600: 100 a day, 12.50 an hour. Workdays 3 h x 1.5 x 12.50 = 56.25. Rest day 100 + 2 h x 2.5 x 12.50 = 162.50.
 expect(before.input.map(row=>Number(row.overtimeAmount))).toEqual([218.75]);
 expect(before.payslips.map(row=>Number(row.overtimePay))).toEqual([218.75]);
 // RM 15 for each of the two rostered shifts.
 expect(before.items.filter(i=>i.code==='SHIFT_DIFFERENTIAL').map(i=>Number(i.row.amount))).toEqual([30]);
 expect(before.attendance).toHaveLength(3);

 // The settings change later: nothing already stored moves.
 expect((await saveShiftWindowsAction(form({shiftId:shift.id,otWindows:JSON.stringify([{id:windows[0].id,label:'Evening',startTime:'17:00',endTime:'23:59',endNextDay:false}])}))).navigate).toContain('?toast=windowsSaved');
 expect((await owner.db.select().from(schema.shiftOtWindow).where(eq(schema.shiftOtWindow.shiftId,shift.id)))[0]).toMatchObject({id:windows[0].id,minMinutes:null,adjustAfterMinutes:null});
 await saved(()=>saveShiftPayAction(form({shiftId:shift.id,differentialKind:'flat_per_shift',differentialValue:'50'})));
 await saved(()=>setStatutoryComponentAction(form({body:'ot',version:'a7d-2',effectiveFrom:'2026-08-01',wageCeiling:'4000',restDayExcessMultiplier:'3',holidayExcessMultiplier:'4'})));
 expect(await stored()).toEqual(before);
},180_000);
