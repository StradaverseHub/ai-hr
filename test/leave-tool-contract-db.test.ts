/** AI-native rebuild, slice S1 — reading through tool contracts as real fixture logins, on fictional data.
 *
 * A contract adds no authority of its own, and it never reads wider than the product does.
 *
 * THE KERNEL, with a stub owner behind a real login:
 *  1. invokeRead confirms the calling login before the owner (core/ai-principal.ts). A context the login does not back
 *     is refused and the owner is not called: a borrowed or stale `personId`, a role the login does not hold, another
 *     tenant, an archived login, no login at all.
 *  2. An owner's refusal comes back as its code. The owner's sentence, which can name a leave type and quote a
 *     balance, is sealed: it does not print or serialise, and only the product's reveal reads it.
 *  3. A database error is never passed on.
 *
 * THE LEAVE CONTRACTS, each compared with what the owner (the Leave facade's own export) returns:
 *  4. Team presence of a request, the company setting, a person's own balance and Leave Credit history: the owner's
 *     rows, without record ids and with the personal values held.
 *  5. WHOSE records. `leave.team_away`, `leave.requests_to_decide` and `leave.balance` answer only for the subjects My
 *     Team authorises (and, for the balance, the caller's own employment). The case that matters: someone who is
 *     another person's line manager on paper but holds no team role. Row security lets them read that person's leave,
 *     so the owner alone answers them; My Team refuses them, and so does the contract.
 *  6. A change contract is refused before anything runs: the request it names is untouched. */
import {randomUUID} from 'node:crypto';
import {inspect} from 'node:util';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {z} from 'zod';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee,setReportingLine} from '../core/org';
import type {SemanticField} from '../core/semantic-model/types';
import {NegativeLeaveBalanceLimitExceededError,actionableLeaveRequests,leaveTeamPresence,listLeaveTeamMinimums,listOwnLeaveCreditHistory,myCurrentLeaveCards,
 myTeamLeaveProjection,requestLeave} from '../packs/leave/service';
import {todayInKualaLumpur} from '../lib/hr-date';
import {bookableWeekdays} from './helpers/leave-year-days';
import {HeldValue,ToolCheckpointRequiredError,ToolFailedError,defineTool,invokeRead,revealHeld,revealInProduct,toolByName,type ToolContract,type ToolDefinition,
 type ToolOwner,type ToolReadResult} from '../core/tool-contract';
import '../packs/register-tools';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

type Login={employmentId:string;personId:string;userId:string;ctx:SessionContext};
let b:Base,otherTenant:Base,hr:Login,boss:Login,applicant:Login,colleague:Login,outsider:Login,deputy:Login,junior:Login;
let requestId:string,juniorRequestId:string,date:string,workedDate:string;

async function login(name:string,role:'employee'|'manager'|'hr_admin'):Promise<Login>{
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId:hired.employmentId,leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:'10',effectiveOn:todayInKualaLumpur()});
 return {employmentId:hired.employmentId,personId:hired.personId,userId,ctx:{...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext};
}
/** A day `days` after (or before) `from`: date arithmetic on a given day, not a reading of the clock. */
function dayFrom(from:string,days:number):string{
 const day=new Date(from+'T00:00:00Z');
 day.setUTCDate(day.getUTCDate()+days);
 return day.toISOString().slice(0,10);
}
const tool=(name:string):ToolContract=>{const contract=toolByName(name);if(!contract)throw Error('no contract named '+name);return contract;};
const statusOf=async(id:string)=>(await owner.db.select({status:schema.leaveRequest.status}).from(schema.leaveRequest).where(eq(schema.leaveRequest.id,id)))[0]?.status;
const rejection=(promise:Promise<unknown>)=>promise.then(()=>{throw Error('expected a rejection');},(error:unknown)=>error);
/** The result's output, or a failure that says what the refusal was. */
function outputOf(result:ToolReadResult){if(!result.ok)throw Error('expected a result, got '+JSON.stringify(result.refusal));return result.output;}
/** What could travel further: the result as it serialises. */
const travels=(value:unknown):unknown=>JSON.parse(JSON.stringify(value));
const removedOf=(result:ToolReadResult)=>outputOf(result).removed.map(removal=>removal.reason+':'+removal.path).sort();
const refusedAs=(contract:string,code:string)=>({ok:false,tool:contract,refusal:{kind:'owner_refused',code,message:{held:'owner_sentence'}}});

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
 // A line manager on paper only: the junior reports to the deputy, and the deputy's login holds the employee role.
 deputy=await login('Fictional Contract Deputy','employee');
 junior=await login('Fictional Contract Junior','employee');
 for(const report of [applicant.employmentId,colleague.employmentId])
  await setReportingLine(adminCtx(b),{subordinateEmploymentId:report,managerEmploymentId:boss.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
 await setReportingLine(adminCtx(b),{subordinateEmploymentId:outsider.employmentId,managerEmploymentId:otherBoss.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
 await setReportingLine(adminCtx(b),{subordinateEmploymentId:junior.employmentId,managerEmploymentId:deputy.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
 const today=todayInKualaLumpur();
 // The applicant's and the junior's own applications: the next weekday, or today on the leave year's last weekday,
 // when the next is next year's and an ordinary employee may not apply for it (core/leave.ts LeaveYearNotOpenError).
 [date]=bookableWeekdays(1,{today});
 requestId=(await requestLeave(applicant.ctx,{employmentId:applicant.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:date,endDate:date,durationType:'full_day',reason:'Fictional contract reason'})).leaveRequestId;
 juniorRequestId=(await requestLeave(junior.ctx,{employmentId:junior.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:date,endDate:date,durationType:'full_day',reason:'Fictional junior reason'})).leaveRequestId;
 await owner.db.update(schema.company).set({leaveTeamMinimumPresent:2}).where(eq(schema.company.id,b.companyId));
 // One Leave Credit request of the applicant's, still waiting for a decision.
 workedDate=dayFrom(today,-7);
 const [credit]=await owner.db.insert(schema.replacementLeaveRequest).values({tenantId:b.tenantId,employmentId:applicant.employmentId,unit:'day',totalDays:'1',totalHours:'8',
  submittedOn:today,reason:'Fictional credit reason'}).returning({id:schema.replacementLeaveRequest.id});
 await owner.db.insert(schema.replacementLeaveRequestDate).values({tenantId:b.tenantId,requestId:credit.id,subjectEmploymentId:applicant.employmentId,workedDate,days:'1',sourceType:'non_working_day'});
 otherTenant=await seedBase();
},120_000);
afterAll(closeAll);

describe('reading through a contract, behind a real login',()=>{
 const THING={id:'11111111-1111-4111-8111-111111111111',label:'Fictional label',figure:73125.55,note:'Fictional typed note',extra:'Fictional undeclared value'};
 const calls:{ctx:SessionContext;input:unknown}[]=[];
 async function readThing(caller:SessionContext,input:{id:string}){calls.push({ctx:caller,input});return {...THING,id:input.id};}
 const field=(name:string,type:SemanticField['type'],disclosure:SemanticField['disclosure']):SemanticField=>({name,type,disclosure,meaning:'A fictional field.'});
 /** A contract of a pack that does not exist, around a local function: the kernel's own behaviour. Never registered.
  * Cast on purpose, as in test/tool-contract.test.ts: some parts below are replaced by ones the types do not expect. */
 const stub=(over:Record<string,unknown>={}):ToolContract=>defineTool({name:'fixture.read_thing',pack:'fixture',effect:'read',purpose:'Reads one fictional thing.',
  owner:'packs/fixture/service.ts#readThing',ownerFunction:readThing,input:z.strictObject({id:z.guid()}),
  call:(ownerFunction:typeof readThing,caller:SessionContext,input:{id:string})=>ownerFunction(caller,input),
  output:{shape:'object',audience:'self',fields:[field('id','id','never'),field('label','label','full'),field('figure','number','bands'),field('note','text','never')]},
  ...over} as unknown as ToolDefinition<z.ZodType,ToolOwner>);
 class FictionalRefusal extends Error{constructor(){super('You cannot read that fictional thing.');this.name='FictionalRefusal';}}
 const databaseError=(sqlState?:string)=>Object.assign(new Error('Failed query: select fictional_secret_sql params: fictional-bound-value-9931'),
  {cause:Object.assign(new Error('fictional driver message 5512'),sqlState?{code:sqlState}:{})});
 const throwing=(error:unknown,refusals:unknown=[{code:'not_yours',when:(thrown:unknown)=>thrown instanceof FictionalRefusal}])=>
  stub({ownerFunction:async()=>{throw error;},call:(ownerFunction:()=>Promise<never>)=>ownerFunction(),refusals});

 it('confirms the login, then calls the owner with the caller\'s own context and applies the output classes',async()=>{
  const before=calls.length;
  for(const caller of [hr,applicant,boss]){
   const at=calls.length,result=await invokeRead(stub(),caller.ctx,{id:THING.id});
   expect(calls.slice(at)).toEqual([{ctx:caller.ctx,input:{id:THING.id}}]);
   // The very context object the caller came with: nothing is added to it and nothing stands in for it.
   expect(calls[at].ctx).toBe(caller.ctx);
   expect(result.tool).toBe('fixture.read_thing');
   expect(revealInProduct(outputOf(result).value)).toEqual({label:'Fictional label',figure:73125.55});
   expect(removedOf(result)).toEqual(['never:id','never:note','undeclared:extra']);
   expect(outputOf(result).held).toEqual(['figure']);
   expect(JSON.stringify(result)).not.toContain('73125');
   expect(Object.isFrozen(result)).toBe(true);
  }
  expect(calls.length).toBe(before+3);
  // An administrator who is not tied to a person is a confirmed login too.
  expect((await invokeRead(stub(),adminCtx(b),{id:THING.id})).ok).toBe(true);
 });

 it('refuses a context its login does not back, and the owner is not called',async()=>{
  const leaver=await login('Fictional Contract Leaver','employee');
  expect((await invokeRead(stub(),leaver.ctx,{id:THING.id})).ok).toBe(true);
  await owner.db.update(schema.appUser).set({archivedAt:new Date()}).where(eq(schema.appUser.id,leaver.userId));
  const unbacked:[string,SessionContext][]=[
   // The case the review found: an administrator's context that names someone else as its person.
   ['a person the login is not linked to',{...hr.ctx,personId:applicant.personId}],
   ['a person, on a login linked to none',{...adminCtx(b),personId:applicant.personId}],
   ['no person, on a login linked to one',{...applicant.ctx,personId:null}],
   ['a role the login does not hold',{...applicant.ctx,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]} as SessionContext],
   ['a login of another tenant',{...hr.ctx,tenantId:otherTenant.tenantId}],
   ['another tenant\'s login in this tenant',{...hr.ctx,userId:otherTenant.adminUserId}],
   ['an archived login',leaver.ctx],
   ['no login',{...hr.ctx,userId:undefined}]];
  const before=calls.length;
  for(const [who,ctx] of unbacked){
   const result=await invokeRead(stub(),ctx,{id:THING.id});
   expect(result,who).toEqual({ok:false,tool:'fixture.read_thing',refusal:{kind:'caller_not_confirmed'}});
   expect(Object.isFrozen(result),who).toBe(true);
  }
  expect(calls.length).toBe(before);
  // Bad input is still answered first, to anyone: it says nothing about any record.
  expect(await invokeRead(stub(),leaver.ctx,{id:'not-an-id'})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
  // When the check cannot be run at all, that is a failure, not a refusal, and the owner is still not called.
  const failed=await rejection(invokeRead(stub(),{...hr.ctx,tenantId:'not-a-tenant-0456'},{id:THING.id}));
  expect(failed).toBeInstanceOf(ToolFailedError);
  expect(failed).toMatchObject({tool:'fixture.read_thing',category:'caller_check',message:'Tool fixture.read_thing failed (caller_check).'});
  expect(calls.length).toBe(before);
 });

 it('returns an owner\'s refusal as its code, with the owner\'s sentence sealed',async()=>{
  // The owner's real error, with fictional values: its sentence names the leave type and quotes three figures.
  const thrown=new NegativeLeaveBalanceLimitExceededError({leaveTypeName:'Fictional Hospitalisation Leave',maxNegativeBalance:2.25,availableDays:0.5,requestedDays:6.25});
  const quoted=['Fictional Hospitalisation Leave',String(thrown.maxNegativeBalance),String(thrown.resultingBalance),String(thrown.overshootDays)];
  expect(quoted).toEqual(['Fictional Hospitalisation Leave','2.25','-5.75','3.5']);
  for(const part of quoted)expect(thrown.message,part).toContain(part);
  const refusing=throwing(thrown,[{code:'negative_balance_limit',when:(error:unknown)=>error instanceof NegativeLeaveBalanceLimitExceededError}]);
  const result=await invokeRead(refusing,hr.ctx,{id:THING.id});
  if(result.ok||result.refusal.kind!=='owner_refused')throw Error('expected the owner\'s refusal, got '+JSON.stringify(result));
  expect(result.refusal.code).toBe('negative_balance_limit');
  expect(result.refusal.message).toBeInstanceOf(HeldValue);
  expect(result.refusal.message.reason).toBe('owner_sentence');
  // What can travel: the code and a marker. Not the leave type, not a figure, not a word of the sentence.
  expect(travels(result)).toEqual(refusedAs('fixture.read_thing','negative_balance_limit'));
  const printed=[JSON.stringify(result),JSON.stringify(result.refusal,null,1),inspect(result,{depth:null,showHidden:true,getters:true}),String(result.refusal.message),
   `${result.refusal.message}`,Object.values(result.refusal).join(' ')];
  for(const text of printed)for(const leak of [...quoted,'Hospitalisation','5.75','go further','past the limit'])expect(text,leak+' in '+text).not.toContain(leak);
  expect(Object.keys(result.refusal).sort()).toEqual(['code','kind','message']);
  // The product still shows the person the owner's own sentence.
  expect(revealHeld(result.refusal.message)).toBe(thrown.message);
  expect(revealInProduct(result)).toEqual({ok:false,tool:'fixture.read_thing',refusal:{kind:'owner_refused',code:'negative_balance_limit',message:thrown.message}});
  // Any declared refusal is the same shape.
  const plainRefusal=await invokeRead(throwing(new FictionalRefusal()),applicant.ctx,{id:THING.id});
  expect(travels(plainRefusal)).toEqual(refusedAs('fixture.read_thing','not_yours'));
  expect(revealInProduct(plainRefusal)).toMatchObject({refusal:{message:'You cannot read that fictional thing.'}});
 });

 it('never passes a database error on: a permission refusal is typed, anything else is a safe failure',async()=>{
  const denied=await invokeRead(throwing(databaseError('42501')),hr.ctx,{id:THING.id});
  expect(denied).toEqual({ok:false,tool:'fixture.read_thing',refusal:{kind:'access_denied'}});
  const cases:[unknown,string][]=[[databaseError('23505'),'duplicate'],[databaseError('P0001'),'rule'],[databaseError(),'system'],[new Error('Fictional internal detail 4471'),'owner'],
   ['a thrown string 4471','owner']];
  for(const [thrown,category] of cases){
   const error=await rejection(invokeRead(throwing(thrown),hr.ctx,{id:THING.id}));
   expect(error).toBeInstanceOf(ToolFailedError);
   expect(error).toMatchObject({tool:'fixture.read_thing',category,message:'Tool fixture.read_thing failed ('+category+').'});
   // The original stays on the server side of the error, for the log.
   expect((error as Error).cause).toBe(thrown);
  }
  // A contract may name a database refusal as one of its own; the sentence is still never the database's.
  const original=databaseError('P0001');
  const named=await invokeRead(throwing(original,[{code:'rule_refused',when:(thrown:unknown)=>thrown===original}]),hr.ctx,{id:THING.id});
  expect(travels(named)).toEqual(refusedAs('fixture.read_thing','rule_refused'));
  expect(revealInProduct(named)).toMatchObject({refusal:{message:''}});
  for(const result of [denied,named])for(const leak of ['Failed query','fictional-bound-value','fictional driver message'])
   expect(JSON.stringify(result)+inspect(result,{depth:null,showHidden:true})).not.toContain(leak);
  // A rule that itself fails recognises nothing.
  const broken=await rejection(invokeRead(throwing(new FictionalRefusal(),[{code:'broken_rule',when:()=>{throw Error('the rule failed');}}]),hr.ctx,{id:THING.id}));
  expect(broken).toMatchObject({name:'ToolFailedError',category:'owner'});
 });
});

describe('Leave reads through their contracts',()=>{
 it('a line manager reads the team presence of a report\'s request: the owner\'s figures, the personal ones held',async()=>{
  const result=await invokeRead(tool('leave.team_presence_for_request'),boss.ctx,{leaveRequestId:requestId});
  // The team is the lead, the applicant and the colleague. Approving leaves the lead and the colleague present.
  expect(revealInProduct(outputOf(result).value)).toEqual({kind:'presence',minimum:2,teamSize:3,days:[{date,present:2}]});
  // Exactly what the owner returns to this caller: the contract neither adds to it nor reads on anyone else's behalf.
  expect(revealInProduct(outputOf(result).value)).toEqual(await leaveTeamPresence(boss.ctx,{leaveRequestId:requestId,today:todayInKualaLumpur()}));
  expect(outputOf(result).removed).toEqual([]);
  expect(outputOf(result).held).toEqual(['days.date','days.present','teamSize']);
  // What could travel further: the open fields, and markers where the day and the head counts are.
  expect(travels(outputOf(result).value)).toEqual({kind:'presence',minimum:2,teamSize:{held:'bands'},days:[{date:{held:'minimum'},present:{held:'bands'}}]});
  expect(JSON.stringify(result)).not.toContain(date);
 });

 it('someone who cannot see the request gets the owner\'s refusal as a code, not data',async()=>{
  const refused=refusedAs('leave.team_presence_for_request','request_not_readable');
  const callers:[string,SessionContext][]=[['an employee of another team',outsider.ctx],['an administrator of another tenant',adminCtx(otherTenant)]];
  for(const [who,ctx] of callers){
   const result=await invokeRead(tool('leave.team_presence_for_request'),ctx,{leaveRequestId:requestId});
   expect(travels(result),who).toEqual(refused);
   expect('output' in result,who).toBe(false);
   expect(JSON.stringify(result),who).not.toContain(date);
   // The owner says the same to that caller directly: the refusal is the owner's, not a rule of the contract. Its
   // sentence is kept for the person and travels no further.
   await expect(leaveTeamPresence(ctx,{leaveRequestId:requestId,today:todayInKualaLumpur()}),who).rejects.toThrow('The leave request could not be read.');
   expect(revealInProduct(result),who).toMatchObject({refusal:{code:'request_not_readable',message:'The leave request could not be read.'}});
   expect(JSON.stringify(result),who).not.toContain('could not be read');
  }
  // A request that does not exist reads the same as one the caller may not see.
  expect(travels(await invokeRead(tool('leave.team_presence_for_request'),boss.ctx,{leaveRequestId:randomUUID()}))).toEqual(refused);
  // And a malformed id never reaches the owner.
  expect(await invokeRead(tool('leave.team_presence_for_request'),boss.ctx,{leaveRequestId:'not-a-request'})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
 });

 it('lists the company setting for its administrator without the record id, and nothing for anyone else',async()=>{
  const direct=await listLeaveTeamMinimums(hr.ctx);
  expect(direct).toEqual([{companyId:b.companyId,name:expect.any(String),minimum:2}]);
  const forAdmin=await invokeRead(tool('leave.team_minimums'),hr.ctx,{});
  expect(revealInProduct(outputOf(forAdmin).value)).toEqual([{name:direct[0].name,minimum:2}]);
  expect(outputOf(forAdmin).removed).toEqual([{path:'companyId',reason:'never'}]);
  expect(outputOf(forAdmin).held).toEqual(['name']);
  for(const leak of [b.companyId,direct[0].name])expect(JSON.stringify(forAdmin)).not.toContain(leak);
  // This owner refuses by returning nothing, and the contract returns the same nothing.
  expect(await listLeaveTeamMinimums(boss.ctx)).toEqual([]);
  for(const caller of [boss,applicant])
   expect(await invokeRead(tool('leave.team_minimums'),caller.ctx,{})).toEqual({ok:true,tool:'leave.team_minimums',output:{value:[],removed:[],held:[]}});
 });

 it('a person reads their own Leave Credit history: the owner\'s lines, without record ids or typed text',async()=>{
  const direct=await listOwnLeaveCreditHistory(applicant.ctx);
  expect(direct).toHaveLength(1);
  expect(direct[0]).toMatchObject({workedDate,days:1,approvalStatus:'pending',reason:'Fictional credit reason',credit:null});
  const result=await invokeRead(tool('leave.own_credit_history'),applicant.ctx,{});
  const [line,...rest]=outputOf(result).value as readonly Record<string,unknown>[];
  expect(rest).toEqual([]);
  // The owner's line, less the record ids and the free text.
  const {lineId,requestId:creditRequestId,requestRef,reason,decisionNote,...kept}=direct[0];
  expect(decisionNote).toBeNull();
  expect(revealInProduct(line)).toEqual(kept);
  expect(removedOf(result)).toEqual(['never:decisionNote','never:lineId','never:reason','never:requestId','never:requestRef']);
  // Where the request stands is open; when and how much are the person's own facts and are held, wherever the owner
  // returned one.
  expect(line.approvalStatus).toBe('pending');
  for(const key of ['workedDate','days','submittedOn'])expect(line[key],key).toBeInstanceOf(HeldValue);
  const open=['approvalStatus','dayType','credit'];
  expect(outputOf(result).held).toEqual(Object.entries(kept).filter(([key,value])=>value!==null&&!open.includes(key)).map(([key])=>key).sort());
  for(const leak of [lineId,creditRequestId,requestRef,String(reason),'Fictional credit',workedDate])expect(JSON.stringify(result),leak).not.toContain(leak);
  // Nobody else has lines of their own.
  for(const caller of [hr,boss,colleague])
   expect(await invokeRead(tool('leave.own_credit_history'),caller.ctx,{}),caller.personId).toEqual({ok:true,tool:'leave.own_credit_history',output:{value:[],removed:[],held:[]}});
 });

 it('an administrator\'s context that names another person does not read that person\'s Leave Credit history as its own',async()=>{
  // The context is the administrator's login with the applicant put in as its person.
  const borrowed:SessionContext={...hr.ctx,personId:applicant.personId};
  // The owner alone answers it: an administrator may see every row, and the owner finds "own" by the person named.
  expect((await listOwnLeaveCreditHistory(borrowed)).map(line=>line.workedDate)).toEqual([workedDate]);
  // Through the contract the login is confirmed first: it is not linked to that person, so the owner is not reached.
  const result=await invokeRead(tool('leave.own_credit_history'),borrowed,{});
  expect(result).toEqual({ok:false,tool:'leave.own_credit_history',refusal:{kind:'caller_not_confirmed'}});
  expect(JSON.stringify(result)).not.toContain(workedDate);
  // The same for every read of the pack, whatever it would have returned.
  for(const [name,input] of [['leave.balance',{employmentId:applicant.employmentId}],['leave.team_minimums',{}],
   ['leave.team_presence_for_request',{leaveRequestId:requestId}],['leave.team_away',{employmentIds:[applicant.employmentId],from:date,to:date}],
   ['leave.requests_to_decide',{employmentIds:[applicant.employmentId]}]] as const)
   expect(await invokeRead(tool(name),borrowed,input),name).toEqual({ok:false,tool:name,refusal:{kind:'caller_not_confirmed'}});
 });
});

describe('whose balance a contract reads',()=>{
 // Slice S7: the type's record id is held as `record_id` (its field carries a handle marker), so the product's reveal
 // shows it; it never travels.
 const cardsOf=(cards:Awaited<ReturnType<typeof myCurrentLeaveCards>>)=>cards.map(({leaveTypeId,leaveType,annualLeave,canApplyFor,pending})=>
  ({leaveTypeId,leaveType,annualLeave,canApplyFor,pending}));

 it('a person reads their own balance: the owner\'s rows, without record ids and with every figure held',async()=>{
  const direct=await myCurrentLeaveCards(applicant.ctx,applicant.employmentId,{today:todayInKualaLumpur()});
  expect(direct.length).toBeGreaterThan(0);
  // The fixture gives the applicant ten days of annual leave and one day waiting for approval: real figures to hold.
  const annualCard=direct.find(card=>card.leaveTypeId===b.annualLeaveTypeId);
  expect(annualCard).toMatchObject({canApplyFor:expect.any(Number),pending:expect.any(Number)});
  const result=await invokeRead(tool('leave.balance'),applicant.ctx,{employmentId:applicant.employmentId});
  expect(revealInProduct(outputOf(result).value)).toEqual(cardsOf(direct));
  expect(outputOf(result).removed).toEqual([]);
  const rows=outputOf(result).value as readonly Record<string,unknown>[];
  expect(rows).toHaveLength(direct.length);
  for(const [index,row] of rows.entries()){
   expect(Object.keys(row).sort()).toEqual(['annualLeave','canApplyFor','leaveType','leaveTypeId','pending']);
   expect(typeof row.annualLeave).toBe('boolean');
   expect(row.leaveTypeId).toBeInstanceOf(HeldValue);
   expect((row.leaveTypeId as HeldValue).reason).toBe('record_id');
   expect(revealHeld(row.leaveTypeId as HeldValue)).toBe(direct[index].leaveTypeId);
   // A leave type's name is screened, and a figure the owner returned is held: never a plain number.
   expect(row.leaveType).toBeInstanceOf(HeldValue);
   for(const key of ['canApplyFor','pending'] as const){
    if(direct[index][key]===null)expect(row[key],key).toBeNull();
    else{expect(row[key],key).toBeInstanceOf(HeldValue);expect((row[key] as HeldValue).reason,key).toBe('bands');}
   }
  }
  // At least these two are figures, and they are held.
  const annual=rows[direct.findIndex(card=>card.leaveTypeId===b.annualLeaveTypeId)];
  expect(annual.canApplyFor).toBeInstanceOf(HeldValue);
  expect(annual.pending).toBeInstanceOf(HeldValue);
  expect(revealHeld(annual.canApplyFor as HeldValue)).toBe(annualCard?.canApplyFor);
  expect(revealHeld(annual.pending as HeldValue)).toBe(annualCard?.pending);
  expect(outputOf(result).held).toEqual(['canApplyFor','leaveType','leaveTypeId','pending']);
  expect(travels(annual)).toEqual({leaveTypeId:{held:'record_id'},leaveType:{held:'sensitive_label'},annualLeave:expect.any(Boolean),canApplyFor:{held:'bands'},
   pending:{held:'bands'}});
  for(const card of direct)for(const leak of [card.leaveTypeId,card.leaveType])expect(JSON.stringify(result)).not.toContain(leak);
  // The id is read as the database writes it, however the caller typed it.
  expect(revealInProduct(outputOf(await invokeRead(tool('leave.balance'),applicant.ctx,{employmentId:applicant.employmentId.toUpperCase()})).value)).toEqual(cardsOf(direct));
 });

 it('a team lead reads the balance of someone in their team, as the owner returns it to them',async()=>{
  const direct=await myCurrentLeaveCards(boss.ctx,applicant.employmentId,{today:todayInKualaLumpur()});
  expect(direct.length).toBeGreaterThan(0);
  const result=await invokeRead(tool('leave.balance'),boss.ctx,{employmentId:applicant.employmentId});
  expect(revealInProduct(outputOf(result).value)).toEqual(cardsOf(direct));
  expect(outputOf(result).removed).toEqual([]);
  for(const card of direct)for(const leak of [card.leaveTypeId,card.leaveType])expect(JSON.stringify(result)).not.toContain(leak);
 });

 it('refuses an employment that is neither the caller\'s own nor in the caller\'s team',async()=>{
  const refused=refusedAs('leave.balance','subject_not_authorised');
  const asked:[string,Login,string][]=[
   ['a colleague, of a teammate',colleague,applicant.employmentId],
   ['an employee, of their own manager',applicant,boss.employmentId],
   ['a team lead, of another team\'s member',boss,outsider.employmentId],
   ['a team lead, of someone under a manager on paper',boss,junior.employmentId],
   // The line manager on paper: the junior reports to the deputy, whose login holds no team role.
   ['a manager on paper, of their report',deputy,junior.employmentId],
   // An administrator's team is their own reporting tree here, and this administrator has no reports.
   ['an administrator, of someone who does not report to them',hr,applicant.employmentId],
   ['a team lead, of an employment that does not exist',boss,randomUUID()]];
  for(const [who,caller,employmentId] of asked){
   const result=await invokeRead(tool('leave.balance'),caller.ctx,{employmentId});
   expect(travels(result),who).toEqual(refused);
   expect('output' in result,who).toBe(false);
  }
  // An administrator of another tenant is refused the same way: nothing says the employment exists.
  expect(travels(await invokeRead(tool('leave.balance'),adminCtx(otherTenant),{employmentId:applicant.employmentId}))).toEqual(refused);
  expect(await invokeRead(tool('leave.balance'),boss.ctx,{employmentId:'someone'})).toMatchObject({ok:false,refusal:{kind:'invalid_input'}});
 });
});

describe('whose leave the team reads answer for',()=>{
 type Away=Awaited<ReturnType<typeof myTeamLeaveProjection>>;
 type ToDecide=Awaited<ReturnType<typeof actionableLeaveRequests>>;
 /** What the contract keeps of the owner's rows: no record ids, no leave type code or colour. */
 const awayRows=(rows:Away)=>rows.map(({name,session,fromTime,toTime,dates})=>({name,session,fromTime,toTime,dates}));
 const toDecideRows=(rows:ToDecide)=>rows.map(({leaveType,startDate,endDate,days,appliedAt,dateDecisionRequired,dates})=>
  ({leaveType,startDate,endDate,days,appliedAt:appliedAt.toISOString(),dateDecisionRequired,dates:dates.map(({date:day,days:quantity,status})=>({date:day,days:quantity,status}))}));
 const away=(employmentIds:readonly string[])=>({employmentIds,from:date,to:date});
 const window=()=>({from:date,to:date,today:todayInKualaLumpur()});

 it('a team lead reads who is away in their team: the owner\'s rows for the team, and nobody outside it',async()=>{
  const direct=await myTeamLeaveProjection(boss.ctx,{employmentIds:[applicant.employmentId,colleague.employmentId],...window()});
  // The applicant's one day, still pending. The colleague has no leave.
  expect(direct).toMatchObject([{requestId,employmentId:applicant.employmentId,name:'Annual Leave',session:'full_day',dates:[{date,days:1,status:'pending'}]}]);
  // Asked about the whole company by id, in any spelling: the answer is the team's.
  const everyone=[outsider.employmentId,applicant.employmentId.toUpperCase(),junior.employmentId,colleague.employmentId,boss.employmentId,applicant.employmentId,randomUUID()];
  const result=await invokeRead(tool('leave.team_away'),boss.ctx,away(everyone));
  expect(revealInProduct(outputOf(result).value)).toEqual(awayRows(direct));
  expect(removedOf(result)).toEqual(['never:code','never:color','never:employmentId','never:leaveTypeId','never:requestId']);
  expect(outputOf(result).held).toEqual(['dates.date','dates.days','name']);
  expect(travels(outputOf(result).value)).toEqual([{name:{held:'sensitive_label'},session:'full_day',fromTime:null,toTime:null,dates:[{date:{held:'minimum'},days:{held:'minimum'},status:'pending'}]}]);
  for(const leak of [date,requestId,applicant.employmentId,'Annual'])expect(JSON.stringify(result),leak).not.toContain(leak);
  // Nobody in the list is in the team: an empty answer, which does not say whether any of them exists.
  expect(await invokeRead(tool('leave.team_away'),boss.ctx,away([outsider.employmentId,junior.employmentId,randomUUID()])))
   .toEqual({ok:true,tool:'leave.team_away',output:{value:[],removed:[],held:[]}});
 });

 it('a line manager on paper, whose login holds no team role, is refused although row security would answer',async()=>{
  // The junior reports to the deputy. Row security therefore lets the deputy read the junior's leave: the owner,
  // called directly, returns it.
  const alone=await myTeamLeaveProjection(deputy.ctx,{employmentIds:[junior.employmentId],...window()});
  expect(alone).toMatchObject([{requestId:juniorRequestId,employmentId:junior.employmentId,dates:[{date,status:'pending'}]}]);
  // My Team does not authorise the deputy for anyone, and no product screen asks the owner on the deputy's behalf.
  // The contract refuses the same way, for the leave and for the balance.
  const refused=refusedAs('leave.team_away','team_not_authorised');
  const result=await invokeRead(tool('leave.team_away'),deputy.ctx,away([junior.employmentId]));
  expect(travels(result)).toEqual(refused);
  expect('output' in result).toBe(false);
  for(const leak of [date,juniorRequestId,junior.employmentId])expect(JSON.stringify(result),leak).not.toContain(leak);
  expect(travels(await invokeRead(tool('leave.requests_to_decide'),deputy.ctx,{employmentIds:[junior.employmentId]}))).toEqual(refusedAs('leave.requests_to_decide','team_not_authorised'));
  expect(travels(await invokeRead(tool('leave.balance'),deputy.ctx,{employmentId:junior.employmentId}))).toEqual(refusedAs('leave.balance','subject_not_authorised'));
  // The deputy's own records are still theirs to read.
  expect((await invokeRead(tool('leave.balance'),deputy.ctx,{employmentId:deputy.employmentId})).ok).toBe(true);
  // An ordinary employee has no team either.
  expect(travels(await invokeRead(tool('leave.team_away'),applicant.ctx,away([applicant.employmentId,colleague.employmentId])))).toEqual(refused);
  expect(travels(await invokeRead(tool('leave.team_away'),adminCtx(otherTenant),away([applicant.employmentId])))).toEqual({ok:true,tool:'leave.team_away',output:{value:[],removed:[],held:[]}});
 });

 it('an administrator reads their own reporting tree here, not everyone row security would let them see',async()=>{
  // An administrator may see every row, so the owner alone returns the applicant's leave to them.
  expect(await myTeamLeaveProjection(hr.ctx,{employmentIds:[applicant.employmentId],...window()})).toMatchObject([{requestId}]);
  // Nobody reports to this administrator, so their team is empty and the answer is empty. The company-wide view is
  // My Team's "department" scope, which these contracts do not offer yet.
  expect(await invokeRead(tool('leave.team_away'),hr.ctx,away([applicant.employmentId,colleague.employmentId,junior.employmentId])))
   .toEqual({ok:true,tool:'leave.team_away',output:{value:[],removed:[],held:[]}});
  expect(await invokeRead(tool('leave.requests_to_decide'),hr.ctx,{employmentIds:[applicant.employmentId,junior.employmentId]}))
   .toEqual({ok:true,tool:'leave.requests_to_decide',output:{value:[],removed:[],held:[]}});
 });

 it('a team lead reads the requests that wait for their decision, in their team only',async()=>{
  const direct=await actionableLeaveRequests(boss.ctx,{employmentIds:[applicant.employmentId,colleague.employmentId]});
  expect(direct.map(row=>row.requestId)).toEqual([requestId]);
  expect(direct[0]).toMatchObject({employmentId:applicant.employmentId,leaveType:'Annual Leave',startDate:date,endDate:date,days:1});
  const result=await invokeRead(tool('leave.requests_to_decide'),boss.ctx,{employmentIds:[junior.employmentId,applicant.employmentId,outsider.employmentId,colleague.employmentId]});
  expect(revealInProduct(outputOf(result).value)).toEqual(toDecideRows(direct));
  const [row,...rest]=outputOf(result).value as readonly Record<string,unknown>[];
  expect(rest).toEqual([]);
  expect(typeof row.dateDecisionRequired).toBe('boolean');
  for(const key of ['leaveType','startDate','endDate','days','appliedAt'])expect(row[key],key).toBeInstanceOf(HeldValue);
  expect(outputOf(result).held).toEqual(expect.arrayContaining(['appliedAt','days','endDate','leaveType','startDate']));
  expect(removedOf(result)).toEqual(expect.arrayContaining(['never:employmentId','never:leaveTypeId','never:requestId']));
  for(const leak of [date,requestId,applicant.employmentId,'Annual'])expect(JSON.stringify(result),leak).not.toContain(leak);
  // Someone with nothing to decide gets nothing; someone with no team is refused.
  expect(await invokeRead(tool('leave.requests_to_decide'),boss.ctx,{employmentIds:[colleague.employmentId,outsider.employmentId]}))
   .toEqual({ok:true,tool:'leave.requests_to_decide',output:{value:[],removed:[],held:[]}});
  expect(travels(await invokeRead(tool('leave.requests_to_decide'),colleague.ctx,{employmentIds:[applicant.employmentId]}))).toEqual(refusedAs('leave.requests_to_decide','team_not_authorised'));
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
