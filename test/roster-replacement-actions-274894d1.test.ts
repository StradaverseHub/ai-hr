/** Board 274894d1 — what the roster's server actions answer to a post, whoever sends it and whatever it carries. An action is a public
 * address: the question and its digest are shown to one HR administrator, and posting them back gives nobody else anything.
 *  - the first post of a change that moves a public holiday saves nothing and returns the question;
 *  - a supervisor, an employee and an administrator of another company are refused with a digest that is right;
 *  - a brush over several employees asks once and is saved by the background job; without a public holiday it is saved as before;
 *  - the form of the Edit screen without scripts saves nothing it could not ask about.
 * Dates: 08 Nov 2027 is a Monday. */
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {runBulkJobTick,type BulkJobHandler} from '../core/bulk-job-worker';
import {rosterBulkJobHandler} from '../core/roster-bulk-worker';
import {readRosterBulkJob} from '../core/roster-bulk-job';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {companyAdmin,employeeSession,publicHoliday,replacementBase,rosteredEmployee,saveRule,secondCompany,storedCases,weekShift} from './helpers/replacement-holiday-fixture';
import {on} from './helpers/replacement-holiday-dates';

let session:SessionContext;
vi.mock('@/lib/session',()=>({getSession:async()=>session}));
vi.mock('next/headers',()=>({cookies:async()=>({get:()=>undefined})}));
vi.mock('next/cache',()=>({revalidatePath:()=>{},revalidateTag:()=>{}}));
vi.mock('next-intl/server',()=>({getTranslations:async()=>(key:string)=>key,getLocale:async()=>'en'}));
vi.mock('next/navigation',()=>({redirect:(url:string)=>{throw new Error('REDIRECT '+url);}}));
import {assignCellAction,bulkAssignAction,rowAssignAction,saveRosterRowAction} from '../app/roster/actions';

const HOLIDAY=on('2027-11-08'),NEXT=on('2027-11-09');
let b:Base,admin:SessionContext,people:string[],hired:{personId:string},shiftId:string;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();session=admin={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};await replacementBase(b);
 shiftId=await weekShift(b,[1,2,3,4,5,6,7]);const first=await rosteredEmployee(b,{shiftId,name:'Fictional Aina',code:'FX-1'}),second=await rosteredEmployee(b,{shiftId,name:'Fictional Badrul',code:'FX-2'});
 hired=first;people=[first.employmentId,second.employmentId];await publicHoliday(b,HOLIDAY,'Deepavali');await saveRule(b);
});
const cells=async()=>(await owner.db.select().from(schema.rosterAssignment).where(eq(schema.rosterAssignment.tenantId,b.tenantId))).map(row=>[row.employmentId,row.shiftDate]).sort();
const digestOf=(reply:object)=>{expect(reply).toMatchObject({ok:false,question:{rows:[{holidayDate:HOLIDAY}]}});return (reply as {question:{digest:string}}).question.digest;};

it('one cell and the Edit screen: asked first, saved with the answer, refused for everybody else',async()=>{
 const post=(confirmed?:string)=>assignCellAction({employmentId:people[0],shiftDate:HOLIDAY,brush:'rest',confirmed}),row=(confirmed?:string)=>rowAssignAction({employmentId:people[1],shiftDates:[HOLIDAY,on('2027-11-15')],brush:'rest',confirmed});
 const cell=digestOf(await post()),edit=digestOf(await row());expect(await cells()).toEqual([]);
 const other=await secondCompany(b);
 for(const who of [await companyAdmin(b,other.companyId),await employeeSession(b,hired),{...admin,roles:['manager'],grants:[{role:'manager',companyId:null}]} as SessionContext]){
  session=who;for(const reply of [await post(cell),await row(edit)]){expect(reply).toEqual({ok:false,error:expect.any(String)});expect(JSON.stringify(reply)).not.toMatch(/Deepavali|failed query|[0-9a-f]{8}-/i);}
 }
 expect(await cells()).toEqual([]);expect(await storedCases(people[0])).toEqual([]);
 session=admin;
 expect(await post(cell)).toMatchObject({ok:true,rows:[{kind:'assign',holidayDate:HOLIDAY,to:NEXT}]});
 // The same post once more has nothing left to say.
 expect(await post(cell)).toEqual({ok:true});
 expect(await row(edit)).toMatchObject({ok:true,rows:[{to:NEXT}]});expect(await cells()).toHaveLength(3);
 expect((await storedCases(people[1])).map(one=>[one.sourceDate,one.replacementDate])).toEqual([[HOLIDAY,NEXT]]);
});
it('a brush over several employees asks once, then the job saves the days and the replacement public holidays',async()=>{
 const post=(over:object={})=>bulkAssignAction({employmentIds:people,shiftDates:[HOLIDAY],brush:'rest',...over});
 const reply=await post(),digest=digestOf({...reply,question:{...(reply as {question:{rows:object[]}}).question,rows:(reply as {question:{rows:object[]}}).question.rows.slice(0,1)}});
 expect(reply).toMatchObject({question:{employees:2,rows:[{code:'FX-1'},{code:'FX-2'}]}});expect(await cells()).toEqual([]);
 const other=await secondCompany(b);session=await companyAdmin(b,other.companyId);expect(await post({confirmed:digest})).toEqual({ok:false,error:expect.any(String)});session=admin;
 const queued=await post({confirmed:digest});expect(queued).toEqual({ok:true,jobId:expect.any(String)});
 const {jobId}=queued as {jobId:string};let job=await readRosterBulkJob(admin,jobId);
 for(let i=0;i<500&&job!.state!=='completed'&&job!.state!=='failed';i++){await runBulkJobTick(owner.client,{handlers:[rosterBulkJobHandler] as BulkJobHandler[]});job=await readRosterBulkJob(admin,jobId);}
 expect(job).toMatchObject({state:'completed',replacements:{saved:2,review:0,differingTotal:0}});
 for(const id of people)expect((await storedCases(id)).map(one=>one.replacementDate)).toEqual([NEXT]);
 // Away from every public holiday a small brush is saved in the request, as before, and answers as before.
 expect(await post({shiftDates:[on('2027-11-24')]})).toEqual({ok:true});expect(await cells()).toHaveLength(4);
});
it('the Edit form without scripts saves nothing it could not ask about, and keeps what was ticked',async()=>{
 const data=new FormData();for(const [key,value] of [['employmentId',people[0]],['brush','rest'],['shiftDates',HOLIDAY],['shiftDates',on('2027-11-15')],['listQuery',`view=month&month=${HOLIDAY.slice(0,7)}`]])data.append(key,value);
 await expect(saveRosterRowAction(data)).rejects.toThrow(new RegExp(`REDIRECT /roster/edit/.*error=again.*picked=${HOLIDAY}&picked=${on('2027-11-15')}`));expect(await cells()).toEqual([]);
 data.delete('shiftDates');data.append('shiftDates',on('2027-11-24'));await expect(saveRosterRowAction(data)).rejects.toThrow(`REDIRECT /roster?view=month&month=${HOLIDAY.slice(0,7)}&rowSaved=1`);expect(await cells()).toHaveLength(1);
});
