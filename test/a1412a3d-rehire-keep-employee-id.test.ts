/**
 * Board a1412a3d — Rehired may keep the previous Employee ID (one PERSON per Employee ID, migration 9690).
 * Keep gives the new period the same ID and leaves the old period untouched; Use new is refused when empty, when the
 * ID is another person's, when a draft reserves it, and for the person's own previous ID (that is Keep); the database
 * refuses a different person with a kept ID (23P01); Roll Back releases only the new period's ID; and dated import
 * rows land on the period their date falls in. Fictional tenant, companies and people.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import * as XLSX from 'xlsx';
import {and,asc,eq,sql} from 'drizzle-orm';
import * as schema from '../db/schema';
import {withTenant} from '../db/client';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {hireEmployee} from '../core/org';
import {createMovementEvent} from '../core/movement';
import {employmentPeriods,rehireEmployment,rehireFormDefaults,rollBackRehire,RehireError,type RehireInput} from '../core/rehire';
import {resolveLeaveHistoryImportTx} from '../core/leave-history-import';
import {resolveLeaveBfImportTx} from '../core/leave-bf-import';
import {matchClockingLines,readClockingEmploymentsTx,type ClockingDecidedLine} from '../core/attendance-clocking-import';
import {previewMovementImport} from '../core/movement-import';
import {previewInformationUpload} from '../core/information-correction-import';
import {INFORMATION_HEADERS_V3} from '../lib/information-correction';
import {pgSqlState} from '../lib/db-error';
import {todayInKualaLumpur} from '../lib/hr-date';

let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();await owner.db.update(schema.company).set({companyLabel:'ACME',country:'MY'}).where(eq(schema.company.id,b.companyId));});

const day=(offset:number)=>new Date(Date.parse(todayInKualaLumpur()+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
const ctx=()=>adminCtx(b);
const LWD=day(-30);
async function hire(code:string,hiredOn=day(-400)){
 const e=await hireEmployee(ctx(),{person:{fullName:'Fictional '+code,primaryEmail:`${randomUUID().slice(0,8)}@fixture.test`},employeeCode:code,companyId:b.companyId,departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',hiredOn});
 return {employmentId:e.employmentId as string,personId:e.personId as string};
}
async function resign(employmentId:string,lastDay=LWD){
 await createMovementEvent(ctx(),{employmentId,kind:'termination',effectiveDate:lastDay,endDate:lastDay,terminationReasonCode:'resignation',resignationDate:lastDay});
}
const input=(fromEmploymentId:string,extra:Partial<RehireInput>={}):RehireInput=>({
 fromEmploymentId,effectiveDate:day(-5),employeeIdMode:'keep',employeeCode:null,companyId:b.companyId,
 departmentId:b.deptB,positionId:b.positionId,employmentType:'full_time',basicSalary:5200,currency:'MYR',remarks:'Fictional returning employee',...extra,
});
const refusal=async(p:Promise<unknown>)=>{try{await p;}catch(e){if(e instanceof RehireError)return e.code;throw e;}throw new Error('expected a refusal');};
const snapshot=async(id:string)=>({
 employment:await owner.db.select().from(schema.employment).where(eq(schema.employment.id,id)),
 assignments:await owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId,id)).orderBy(asc(schema.assignment.id)),
 compensation:await owner.db.select().from(schema.compensation).where(eq(schema.compensation.employmentId,id)).orderBy(asc(schema.compensation.id)),
 leave:await owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId,id)).orderBy(asc(schema.leaveLedger.id)),
 events:await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.subjectEmploymentId,id)).orderBy(asc(schema.domainEvent.sequence)),
});
const row=async(id:string)=>(await owner.db.select().from(schema.employment).where(eq(schema.employment.id,id)))[0];
const periodsOf=async(personId:string)=>(await owner.db.select({id:schema.employment.id}).from(schema.employment).where(eq(schema.employment.personId,personId))).length;
const reserve=(code:string)=>owner.db.insert(schema.employeeDraft).values({tenantId:b.tenantId,companyId:b.companyId,label:'Fictional draft',reservedEmployeeCode:code});
/** A returning employee who kept KEEP-0067: the old period ended on LWD, the new one started five days ago. */
async function kept(code='KEEP-0067'){
 const old=await hire(code);
 await resign(old.employmentId);
 const r=await rehireEmployment(ctx(),input(old.employmentId));
 return {old:old.employmentId,current:r.employmentId,personId:old.personId,code};
}

describe('Keep existing Employee ID',()=>{
 it('gives the new period the same Employee ID and leaves the previous period untouched',async()=>{
  const old=await hire('KEEP-0067');
  await resign(old.employmentId);
  const before=await snapshot(old.employmentId);
  expect((await rehireFormDefaults(ctx(),old.employmentId))?.previousEmployeeCode).toBe('KEEP-0067');
  // A typed value is ignored under Keep: the ID is the previous period's, never the form's.
  const result=await rehireEmployment(ctx(),input(old.employmentId,{employeeCode:'TYPED-IGNORED'}));
  expect(result.employeeCode).toBe('KEEP-0067');
  expect(await row(result.employmentId)).toMatchObject({personId:old.personId,employeeCode:'KEEP-0067',rehiredFromEmploymentId:old.employmentId,terminatedOn:null});
  expect(await snapshot(old.employmentId)).toEqual(before);
  const [event]=await owner.db.select({payload:schema.domainEvent.payload}).from(schema.domainEvent)
   .where(and(eq(schema.domainEvent.subjectEmploymentId,result.employmentId),eq(schema.domainEvent.eventType,'employment.movement.recorded')));
  expect(event.payload).toMatchObject({type:'rehire',employeeIdChoice:'keep',employeeCode:'KEEP-0067',previousEmployeeCode:'KEEP-0067'});
  const periods=await employmentPeriods(ctx(),old.employmentId);
  expect(periods.map(p=>[p.employeeCode,p.current])).toEqual([['KEEP-0067',true],['KEEP-0067',false]]);
 });

 it('is refused when the previous period has no Employee ID, and while a draft reserves the ID',async()=>{
  const blank=await hire('KEEP-BLANK');
  await resign(blank.employmentId);
  await owner.db.update(schema.employment).set({employeeCode:null}).where(eq(schema.employment.id,blank.employmentId));
  expect((await rehireFormDefaults(ctx(),blank.employmentId))?.previousEmployeeCode).toBeNull();
  expect(await refusal(rehireEmployment(ctx(),input(blank.employmentId)))).toBe('employee_code_missing_on_previous');
  const held=await hire('KEEP-HELD');
  await resign(held.employmentId);
  await reserve('KEEP-HELD');
  expect(await refusal(rehireEmployment(ctx(),input(held.employmentId)))).toBe('employee_code_taken');
  expect(await periodsOf(blank.personId)).toBe(1);
  expect(await periodsOf(held.personId)).toBe(1);
 });
});

describe('Use new Employee ID',()=>{
 it('is refused when empty, when another person holds it, when a draft reserves it, and for the previous ID',async()=>{
  await hire('NEW-OTHER');
  const old=await hire('NEW-OLD');
  await resign(old.employmentId);
  await reserve('NEW-HELD');
  const useNew=(employeeCode:string|null)=>rehireEmployment(ctx(),input(old.employmentId,{employeeIdMode:'manual',employeeCode}));
  expect(await refusal(useNew(null))).toBe('employee_code_required');
  expect(await refusal(useNew('   '))).toBe('employee_code_required');
  expect(await refusal(useNew('NEW-OTHER'))).toBe('employee_code_taken');
  expect(await refusal(useNew('NEW-HELD'))).toBe('employee_code_taken');
  // "Use new" means a new ID: the person's own previous ID is Keep's, so it is refused here.
  expect(await refusal(useNew('NEW-OLD'))).toBe('employee_code_taken');
  expect(await periodsOf(old.personId)).toBe(1);
  const ok=await useNew('NEW-0418');
  expect((await row(ok.employmentId)).employeeCode).toBe('NEW-0418');
  expect((await row(old.employmentId)).employeeCode).toBe('NEW-OLD');
 });
});

describe('one person per Employee ID in the database',()=>{
 it('refuses a different person with a kept Employee ID (23P01) and admits the same person',async()=>{
  const a=await hire('DB-0001'),c=await hire('DB-0002');
  let error:unknown=null;
  try{await withTenant(ctx(),tx=>tx.insert(schema.employment).values({tenantId:b.tenantId,personId:c.personId,companyId:b.companyId,employeeCode:'DB-0001',hiredOn:day(-1)}));}
  catch(e){error=e;}
  expect(pgSqlState(error)).toBe('23P01');
  // postgres.js names it constraint_name, node-postgres constraint; the driver error may be nested under cause.
  const named:string[]=[];
  for(let cur=error as {constraint_name?:string;constraint?:string;cause?:unknown}|undefined,i=0;cur&&i<4;i++,cur=cur.cause as typeof cur){const name=cur.constraint_name??cur.constraint;if(name)named.push(name);}
  expect(named).toContain('employment_employee_code_person_ex');
  await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:a.personId,companyId:b.companyId,employeeCode:'DB-0001',hiredOn:day(-1)});
  expect(await owner.db.select({id:schema.employment.id}).from(schema.employment).where(eq(schema.employment.employeeCode,'DB-0001'))).toHaveLength(2);
  // NULL codes never conflict.
  await owner.db.insert(schema.employment).values([{tenantId:b.tenantId,personId:a.personId,companyId:b.companyId,employeeCode:null,hiredOn:day(-1)},{tenantId:b.tenantId,personId:c.personId,companyId:b.companyId,employeeCode:null,hiredOn:day(-1)}]);
 });

 it('the claim with a person frees only that person\'s ENDED periods; open periods, other people and drafts still claim',async()=>{
  const old=await hire('CLAIM-1');
  const claim=(code:string,person:string|null)=>withTenant(ctx(),async tx=>(await tx.execute<{claim:string|null}>(sql`select app.employee_code_claim(${b.tenantId}::uuid,${code},null::uuid,null::uuid,${person}::uuid) as claim`))[0].claim);
  expect(await claim('CLAIM-1',old.personId)).toBe('employment'); // still open
  await resign(old.employmentId);
  expect(await claim('CLAIM-1',old.personId)).toBeNull();
  expect(await claim('CLAIM-1',null)).toBe('employment');
  const other=await hire('CLAIM-2');
  expect(await claim('CLAIM-1',other.personId)).toBe('employment');
  await reserve('CLAIM-3');
  expect(await claim('CLAIM-3',old.personId)).toBe('draft');
  // The four-argument form every existing caller uses resolves to the defaulted parameter: today's answer.
  const four=await withTenant(ctx(),async tx=>(await tx.execute<{claim:string|null}>(sql`select app.employee_code_claim(${b.tenantId}::uuid,${'CLAIM-1'},null::uuid,null::uuid) as claim`))[0].claim);
  expect(four).toBe('employment');
 });
});

describe('Roll Back after Keep',()=>{
 it('releases only the new period\'s Employee ID; the previous period keeps it and Keep works again',async()=>{
  const old=await hire('RB-KEEP');
  await resign(old.employmentId);
  const before=await snapshot(old.employmentId);
  const result=await rehireEmployment(ctx(),input(old.employmentId));
  await rollBackRehire(ctx(),{employmentId:result.employmentId,reason:'Fictional mistake'});
  expect(await row(result.employmentId)).toMatchObject({employeeCode:null,voidedEmployeeCode:'RB-KEEP'});
  expect((await row(old.employmentId)).employeeCode).toBe('RB-KEEP');
  expect(await snapshot(old.employmentId)).toEqual(before);
  const again=await rehireEmployment(ctx(),input(old.employmentId));
  expect((await row(again.employmentId)).employeeCode).toBe('RB-KEEP');
 });
});

describe('dated import rows land on the period their date falls in',()=>{
 it('leave history: a leave in the old period goes to the old period, a recent one to the new period',async()=>{
  const k=await kept();
  const rec=(start:string)=>({employee_no:k.code.toLowerCase(),leave_reference:`LV/${randomUUID().slice(0,8)}`,leave_code:'AL',entitlement_year:'',leave_start_date:start,leave_end_date:start,number_of_day:'1',session:'',entry_date:'',submit_date:'',approved_date:'',remark:''});
  const {resolved}=await withTenant(ctx(),tx=>resolveLeaveHistoryImportTx(tx,ctx(),[rec(day(-100)),rec(day(-2)),rec(LWD)]));
  expect(resolved.map(r=>r.employmentId)).toEqual([k.old,k.current,k.old]);
  expect(resolved.flatMap(r=>r.result.errors??[]).filter(e=>/Employee No\./.test(e))).toEqual([]);
 });

 it('leave B/F: a year opened in the old period goes to the old period, the next year to the new one',async()=>{
  const k=await kept();
  const oldYear=day(-400).slice(0,4),newYear=String(Number(LWD.slice(0,4))+1);
  const rec=(year:string)=>({employee_id:k.code,leave_code:'AL',entitlement_year:year,bf_days:'2',remark:''});
  const {resolved}=await withTenant(ctx(),tx=>resolveLeaveBfImportTx(tx,ctx(),[rec(oldYear),rec(newYear)]));
  expect(resolved.map(r=>r.employmentId)).toEqual([k.old,k.current]);
 });

 it('clocking: a clocking by Employee ID goes to the period employed on its day',async()=>{
  const k=await kept();
  const emps=await withTenant(ctx(),tx=>readClockingEmploymentsTx(tx,[k.old,k.current]));
  const line=(date:string,n:number)=>({read:{lineNo:n,raw:'',cardRef:k.code,deviceRef:null,date,dateText:date,time:'08:00:00',timeText:'08:00',direction:'in',code:null,error:null,errorField:null},result:'imported',emp:null,day:null,direction:null,detail:''}) as unknown as ClockingDecidedLine;
  const matched=matchClockingLines([line(day(-100),1),line(day(-2),2)],emps,b.companyId);
  expect(matched.map(d=>d.emp?.id)).toEqual([k.old,k.current]);
 });

 it('movement: rows of one period resolve to it; rows spanning both periods are refused, never picked',async()=>{
  const k=await kept();
  const csv=(...days:string[])=>`employee_code,event_type,effective_date,probation_value,probation_unit\n${days.map(d=>`${k.code},promotion,${d},6,week`).join('\n')}\n`;
  const recent=await previewMovementImport(ctx(),{companyId:b.companyId,csv:csv(day(-2))});
  expect(recent.employees.map(e=>e.employmentId)).toEqual([k.current]);
  const earlier=await previewMovementImport(ctx(),{companyId:b.companyId,csv:csv(day(-100))});
  expect(earlier.employees.map(e=>e.employmentId)).toEqual([k.old]);
  const both=await previewMovementImport(ctx(),{companyId:b.companyId,csv:csv(day(-100),day(-2))});
  expect(both.employees.map(e=>e.employmentId)).toEqual([null]);
  expect(both.employees[0].rows.every(r=>r.status==='invalid')).toBe(true);
 });

 it('information correction: the Effective Date picks the period',async()=>{
  const k=await kept();
  // One row per file: the workbook refuses an Employee ID twice in one file before any period is chosen.
  const upload=async(effective:string)=>{
   const book=XLSX.utils.book_new();
   const values:Record<string,string>={'Company Code':'ACME','Employee ID':k.code,'Employment Type':'part_time','Correction Reason':'Fictional correction','Effective Date':effective};
   XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([[...INFORMATION_HEADERS_V3],INFORMATION_HEADERS_V3.map(h=>values[h]??'')]),'Corrections');
   return (await previewInformationUpload(ctx(),{name:'periods.xlsx',content:XLSX.write(book,{type:'buffer',bookType:'xlsx'}) as Buffer,operationKey:randomUUID()})).plan.rows[0];
  };
  const recent=await upload(day(-2));
  expect(recent.errors).toEqual([]);
  expect(recent.preview?.employmentId).toBe(k.current);
  const earlier=await upload(day(-100));
  expect(earlier.errors.filter(e=>/unknown or ambiguous/.test(e))).toEqual([]);
  if(earlier.preview)expect(earlier.preview.employmentId).toBe(k.old);
 });
});
