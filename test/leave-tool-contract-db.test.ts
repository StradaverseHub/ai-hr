/** AI-native rebuild, slice S1 — Leave reads through their tool contracts, as real fixture users, on fictional data.
 *
 * A contract adds no authority of its own. Each read below is made by a real login of the fixture tenant, and the
 * result is compared with what the owner (the Leave facade's own export) returns to that same login:
 *
 *  1. A line manager reads the team presence of a report's leave request: the owner's figures, with the personal ones
 *     held. An employee of another team, and an administrator of another tenant, ask for the same request and get the
 *     owner's refusal as a typed result, with no data in it.
 *  2. The company's "minimum people present" setting is listed for its administrator, without the record id, and is an
 *     empty list for a manager: this owner refuses by returning nothing, and the contract returns the same nothing.
 *  3. A person reads their own balance: the owner's rows, without record ids and with every figure held.
 *  4. A change contract is refused before anything runs: the request it names is untouched. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee,setReportingLine} from '../core/org';
import {leaveTeamPresence,listLeaveTeamMinimums,myCurrentLeaveCards,requestLeave} from '../packs/leave/service';
import {todayInKualaLumpur} from '../lib/hr-date';
import {HeldValue,ToolCheckpointRequiredError,invokeRead,revealInProduct,toolByName,type ToolContract} from '../core/tool-contract';
import '../packs/register-tools';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

type Login={employmentId:string;personId:string;ctx:SessionContext};
let b:Base,otherTenant:Base,hr:Login,boss:Login,applicant:Login,colleague:Login,outsider:Login,requestId:string,date:string;

async function login(name:string,role:'employee'|'manager'|'hr_admin'):Promise<Login>{
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId:hired.employmentId,leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:'10',effectiveOn:todayInKualaLumpur()});
 return {employmentId:hired.employmentId,personId:hired.personId,ctx:{...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext};
}
/** The next weekday strictly after `after`: date arithmetic on a given day, not a reading of the clock. */
function weekdayAfter(after:string):string{
 const day=new Date(after+'T00:00:00Z');
 do{day.setUTCDate(day.getUTCDate()+1);}while([0,6].includes(day.getUTCDay()));
 return day.toISOString().slice(0,10);
}
const tool=(name:string):ToolContract=>{const contract=toolByName(name);if(!contract)throw Error('no contract named '+name);return contract;};
const statusOf=async(id:string)=>(await owner.db.select({status:schema.leaveRequest.status}).from(schema.leaveRequest).where(eq(schema.leaveRequest.id,id)))[0]?.status;

beforeAll(async()=>{
 await migrateTestDb();
 await resetDb();
 b=await seedBase();
 hr=await login('Fictional Contract Administrator','hr_admin');
 boss=await login('Fictional Contract Team Lead','manager');
 applicant=await login('Fictional Contract Applicant','employee');
 colleague=await login('Fictional Contract Colleague','employee');
 // Someone with another manager: outside the applicant's team, and not able to see the applicant's leave.
 const otherBoss=await login('Fictional Contract Other Lead','manager');
 outsider=await login('Fictional Contract Other Team Member','employee');
 for(const report of [applicant.employmentId,colleague.employmentId])
  await setReportingLine(adminCtx(b),{subordinateEmploymentId:report,managerEmploymentId:boss.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
 await setReportingLine(adminCtx(b),{subordinateEmploymentId:outsider.employmentId,managerEmploymentId:otherBoss.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
 date=weekdayAfter(todayInKualaLumpur());
 requestId=(await requestLeave(applicant.ctx,{employmentId:applicant.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:date,endDate:date,durationType:'full_day',reason:'Fictional contract reason'})).leaveRequestId;
 await owner.db.update(schema.company).set({leaveTeamMinimumPresent:2}).where(eq(schema.company.id,b.companyId));
 otherTenant=await seedBase();
},120_000);
afterAll(closeAll);

describe('Leave reads through their contracts',()=>{
 it('a line manager reads the team presence of a report\'s request: the owner\'s figures, the personal ones held',async()=>{
  const result=await invokeRead(tool('leave.team_presence_for_request'),boss.ctx,{leaveRequestId:requestId});
  if(!result.ok)throw Error('expected a result, got '+JSON.stringify(result.refusal));
  // The team is the lead, the applicant and the colleague. Approving leaves the lead and the colleague present.
  expect(revealInProduct(result.output.value)).toEqual({kind:'presence',minimum:2,teamSize:3,days:[{date,present:2}]});
  // Exactly what the owner returns to this caller: the contract neither adds to it nor reads on anyone else's behalf.
  expect(revealInProduct(result.output.value)).toEqual(await leaveTeamPresence(boss.ctx,{leaveRequestId:requestId,today:todayInKualaLumpur()}));
  expect(result.output.removed).toEqual([]);
  expect(result.output.held).toEqual(['days.date','days.present','teamSize']);
  // What could travel further: the open fields, and markers where the day and the head counts are.
  expect(JSON.parse(JSON.stringify(result.output.value))).toEqual({kind:'presence',minimum:2,teamSize:{held:'bands'},days:[{date:{held:'minimum'},present:{held:'bands'}}]});
  expect(JSON.stringify(result)).not.toContain(date);
 });

 it('someone who cannot see the request gets the owner\'s refusal, not data',async()=>{
  const refused={ok:false,tool:'leave.team_presence_for_request',refusal:{kind:'owner_refused',code:'request_not_readable',message:'The leave request could not be read.'}};
  const callers:[string,SessionContext][]=[['an employee of another team',outsider.ctx],['an administrator of another tenant',adminCtx(otherTenant)]];
  for(const [who,ctx] of callers){
   const result=await invokeRead(tool('leave.team_presence_for_request'),ctx,{leaveRequestId:requestId});
   expect(result,who).toEqual(refused);
   expect('output' in result,who).toBe(false);
   expect(JSON.stringify(result),who).not.toContain(date);
   // The owner says the same to that caller directly: the refusal is the owner's, not a rule of the contract.
   await expect(leaveTeamPresence(ctx,{leaveRequestId:requestId,today:todayInKualaLumpur()}),who).rejects.toThrow('The leave request could not be read.');
  }
  // A request that does not exist reads the same as one the caller may not see.
  expect(await invokeRead(tool('leave.team_presence_for_request'),boss.ctx,{leaveRequestId:randomUUID()})).toEqual(refused);
  // And a malformed id never reaches the owner.
  expect(await invokeRead(tool('leave.team_presence_for_request'),boss.ctx,{leaveRequestId:'not-a-request'})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
 });

 it('lists the company setting for its administrator without the record id, and nothing for anyone else',async()=>{
  const direct=await listLeaveTeamMinimums(hr.ctx);
  expect(direct).toEqual([{companyId:b.companyId,name:expect.any(String),minimum:2}]);
  const forAdmin=await invokeRead(tool('leave.team_minimums'),hr.ctx,{});
  if(!forAdmin.ok)throw Error('expected a result, got '+JSON.stringify(forAdmin.refusal));
  expect(revealInProduct(forAdmin.output.value)).toEqual([{name:direct[0].name,minimum:2}]);
  expect(forAdmin.output.removed).toEqual([{path:'companyId',reason:'never'}]);
  expect(forAdmin.output.held).toEqual(['name']);
  for(const leak of [b.companyId,direct[0].name])expect(JSON.stringify(forAdmin)).not.toContain(leak);
  // This owner refuses by returning nothing, and the contract returns the same nothing.
  expect(await listLeaveTeamMinimums(boss.ctx)).toEqual([]);
  for(const caller of [boss,applicant])
   expect(await invokeRead(tool('leave.team_minimums'),caller.ctx,{})).toEqual({ok:true,tool:'leave.team_minimums',output:{value:[],removed:[],held:[]}});
 });

 it('a person reads their own balance: the owner\'s rows, without record ids and with every figure held',async()=>{
  const direct=await myCurrentLeaveCards(applicant.ctx,applicant.employmentId,{today:todayInKualaLumpur()});
  expect(direct.length).toBeGreaterThan(0);
  const result=await invokeRead(tool('leave.balance'),applicant.ctx,{employmentId:applicant.employmentId});
  if(!result.ok)throw Error('expected a result, got '+JSON.stringify(result.refusal));
  expect(revealInProduct(result.output.value)).toEqual(direct.map(({leaveType,annualLeave,canApplyFor,pending})=>({leaveType,annualLeave,canApplyFor,pending})));
  expect(result.output.removed).toEqual([{path:'leaveTypeId',reason:'never'}]);
  const rows=result.output.value as readonly Record<string,unknown>[];
  expect(rows).toHaveLength(direct.length);
  for(const row of rows){
   expect(Object.keys(row).sort()).toEqual(['annualLeave','canApplyFor','leaveType','pending']);
   expect(typeof row.annualLeave).toBe('boolean');
   // A leave type's name is screened and every figure is a range to anyone but the person: all held here.
   expect(row.leaveType).toBeInstanceOf(HeldValue);
   for(const key of ['canApplyFor','pending'])expect(row[key]===null||row[key] instanceof HeldValue,key).toBe(true);
  }
  for(const card of direct)for(const leak of [card.leaveTypeId,card.leaveType])expect(JSON.stringify(result)).not.toContain(leak);
 });
});

describe('a Leave change through its contract',()=>{
 it('is refused before anything runs: the request it names is untouched',async()=>{
  expect(await statusOf(requestId)).toBe('pending');
  for(const [name,ctx,input] of [['leave.cancel_own_request',applicant.ctx,{leaveRequestId:requestId}],
   ['leave.decide_request',boss.ctx,{leaveRequestId:requestId,decision:'approved'}]] as const){
   const error=await invokeRead(tool(name),ctx,input).then(()=>null,(thrown:unknown)=>thrown);
   expect(error,name).toBeInstanceOf(ToolCheckpointRequiredError);
   expect(error,name).toMatchObject({tool:name,kind:'checkpoint_required'});
  }
  expect(await statusOf(requestId)).toBe('pending');
 });
});
