/** Board 1d8bcf8e — Attendance > Approve On Behalf as the page runs it, on a real database and with real requests: what each
 *  address shows, and what a posted decision does, answers and may never do. Fictional people. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {eq} from 'drizzle-orm';

const state=vi.hoisted(()=>({session:null as unknown,revalidated:[] as string[]}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/attendance/on-behalf/approve'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('../lib/session',async original=>({...(await original<typeof import('../lib/session')>()),getSession:async()=>state.session}));
vi.mock('next/cache',async original=>({...(await original<typeof import('next/cache')>()),revalidatePath:vi.fn((path:string)=>{state.revalidated.push(path);})}));
vi.mock('next/navigation',async original=>({...(await original<typeof import('next/navigation')>()),redirect:(path:string):never=>{throw new Error(`NEXT_REDIRECT:${path}`);}}));
// The real English catalogue; onError throws, so a missing key or a broken placeholder fails instead of echoing a key.
vi.mock('next-intl/server',async()=>{
 const {createTranslator}=await import('next-intl'),{readFileSync}=await import('node:fs'),{fileURLToPath}=await import('node:url');
 const messages=JSON.parse(readFileSync(fileURLToPath(new URL('../messages/en.json',import.meta.url)),'utf8'));
 return{getLocale:async()=>'en',getTranslations:async(ns:string|{namespace?:string})=>createTranslator({locale:'en',messages,namespace:(typeof ns==='string'?ns:ns?.namespace) as never,onError:e=>{throw e;}})};
});
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import ApproveOnBehalfPage from '../app/attendance/on-behalf/approve/page';
import EarlierAddress from '../app/attendance/on-behalf/approve/[employmentId]/page';
import {decideCorrectionAction} from '../app/attendance/actions';
import {checkIn,checkOut,requestAttendanceCorrection} from '../core/attendance';
import {saveAttendanceWorkflow} from '../core/attendance-workflow';
import {addDaysIso} from '../core/leave-escalation';
import {hireEmployee} from '../core/org';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {ON_BEHALF_APPROVE_PATH as PATH} from '../lib/attendance-on-behalf-query';
import {formatDmy} from '../lib/date-display';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');state.revalidated=[];});

type Person=Awaited<ReturnType<typeof person>>;
async function person(name:string,role:'employee'|'hr_admin'='employee',roleCompany:string|null=null){
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:`${randomUUID()}@fixture.test`},companyId:b.companyId,departmentId:b.deptB,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 if(roleCompany)await owner.db.update(schema.roleAssignment).set({companyId:roleCompany}).where(eq(schema.roleAssignment.appUserId,userId));
 return{...hired,name,userId,ctx:{...adminCtx(b),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:roleCompany}]} as SessionContext};
}
const yesterday=addDaysIso(todayInKualaLumpur(),-1);
/** Two levels: Ana or Ben first, then Citra (HR, so that her approval can finish it). */
async function waiting(){
 const applicant=await person('Fictional Applicant Nur'),ana=await person('Fictional Ana Lim'),ben=await person('Fictional Ben Lee'),citra=await person('Fictional Citra Dewi','hr_admin'),hr=await person('Fictional Acting HR','hr_admin',b.companyId);
 const named=(...people:Person[])=>({kind:'specific_employee' as const,employmentIds:people.map(p=>p.employmentId)});
 await saveAttendanceWorkflow(adminCtx(b),{companyId:b.companyId,applicationType:'irregularity',routingVersion:4,code:'OB_PAGE',name:'Fictional two levels',priority:100,active:true,criteria:{employeeIds:[applicant.employmentId]},cc:[],
  stages:[{name:'Level 1',mode:'any_one',sources:[named(ana,ben)],hrAlternative:false},{name:'Level 2',mode:'any_one',sources:[named(citra)],hrAlternative:false}]});
 await checkIn(adminCtx(b),{employmentId:applicant.employmentId,date:yesterday,time:'08:00',manual:true});
 await checkOut(adminCtx(b),{employmentId:applicant.employmentId,date:yesterday,time:'17:00',manual:true});
 const {correctionId}=await requestAttendanceCorrection(applicant.ctx,{employmentId:applicant.employmentId,date:yesterday,checkIn:'09:00',checkOut:'18:00',reason:'Fictional forgotten card'});
 return{applicant,ana,ben,citra,hr,id:correctionId};
}
/** Every word a person would read, and every place a link or a form would go. */
async function open(who:Person,query:Record<string,string>={}){
 state.session=who.ctx;
 const tree=await serverTreeSnapshot(createElement(ApproveOnBehalfPage,{searchParams:Promise.resolve(query)}));
 const text:string[]=[],props:Record<string,unknown>[]=[];
 const walk=(node:unknown,key='')=>{
  if(typeof node==='string'){if(['children','rendered','label','aria-label'].includes(key))text.push(node);return;}
  if(Array.isArray(node)){node.forEach(child=>walk(child,key));return;}
  if(node&&typeof node==='object')for(const [name,value] of Object.entries(node)){if(name==='props')props.push(value as Record<string,unknown>);walk(value,name);}
 };
 walk(tree,'rendered');
 return{text:text.join(' ').replace(/\s+/g,' '),links:props.map(p=>p.href).filter((h):h is string=>typeof h==='string'),form:props.find(p=>p.fields)?.fields as Record<string,string>|undefined};
}
const post=(fields:Record<string,string>,client=true)=>{const data=new FormData();for(const [k,v] of Object.entries(fields))data.set(k,v);if(client)data.set(ACTION_NAVIGATION_FIELD,'client');return decideCorrectionAction(data);};
const redirectOf=async(work:()=>Promise<unknown>)=>{try{await work();}catch(error){const m=/^NEXT_REDIRECT:(.*)$/.exec((error as Error).message);if(m)return m[1];throw error;}throw new Error('No redirect');};
const statusOf=async(id:string)=>(await owner.db.select({status:schema.attendanceCorrection.status,reason:schema.attendanceCorrection.rejectReason}).from(schema.attendanceCorrection).where(eq(schema.attendanceCorrection.id,id)))[0];
const saidBy=async()=>owner.db.select({slot:schema.attendanceWorkflowParticipantDecision.participantSlot,decision:schema.attendanceWorkflowParticipantDecision.decision,how:schema.attendanceWorkflowParticipantDecision.actingMode,who:schema.attendanceWorkflowParticipantDecision.actualPersonId,remarks:schema.attendanceWorkflowParticipantDecision.remarks}).from(schema.attendanceWorkflowParticipantDecision);

describe('what an address shows',()=>{
 it('opens with everyone who has requests waiting; an approver opens to them, a request to its details',async()=>{
  const f=await waiting(),first=await open(f.hr);
  expect(first.text).toContain('1 request is waiting, with 2 approvers');
  expect(first.text).toContain('1 request waits for two approvers and is listed under both');
  for(const words of [f.ana.name,f.ben.name,'Longest waiting: since today','1 request'])expect(first.text).toContain(words);
  expect(first.text,'nobody is asked for at the second level yet').not.toContain(f.citra.name);
  expect(first.text,'closed until it is opened').not.toContain(f.applicant.name);
  expect(first.links).toContain(`${PATH}?open=${f.ana.employmentId}`);

  const opened=await open(f.hr,{open:f.ana.employmentId});
  for(const words of [f.applicant.name,formatDmy(yesterday),`Also waiting for ${f.ben.name}`,'1 of 2','Pending'])expect(opened.text).toContain(words);
  expect(opened.form).toBeUndefined();
  expect(opened.links).toContain(`${PATH}?open=${f.ana.employmentId}&review=${f.id}`);

  const review=await open(f.hr,{open:f.ana.employmentId,review:f.id});
  for(const words of ['09:00 to 18:00','Fictional forgotten card',`Assigned approver: ${f.ana.name}.`,`Next: ${f.citra.name}.`])expect(review.text).toContain(words);
  expect(review.form).toEqual({correctionId:f.id,workflowStage:'0',workflowParticipant:'0:0',onBehalfOf:f.ana.employmentId,returnTo:`${PATH}?open=${f.ana.employmentId}`});
 },60_000);
 it('says so when nothing is waiting, nothing matches, or the request has been decided meanwhile',async()=>{
  expect((await open(await person('Fictional First HR','hr_admin'))).text).toContain('No attendance request is waiting for another approver.');
  const f=await waiting();
  expect((await open(f.hr,{employee:'nobody here'})).text).toContain('No waiting request matches these filters.');
  expect((await open(f.hr,{open:f.citra.employmentId})).text).toContain('Nothing is waiting for this approver that you may decide.');
  const gone=await open(f.hr,{open:f.ana.employmentId,review:randomUUID()});
  expect(gone.text).toContain('This request is no longer waiting for this approver.');expect(gone.form).toBeUndefined();
 },60_000);
 it('refuses an address it cannot read, with a way back, and shows no list',async()=>{
  const f=await waiting(),bad=await open(f.hr,{waiting:'5'});
  expect(bad.text).toContain('This address has a filter the page cannot read.');
  expect(bad.text).not.toContain(f.ana.name);expect(bad.links).toEqual([PATH]);
 },60_000);
 it('a person without the permission sees no name, whatever the address says',async()=>{
  const f=await waiting(),seen=await open(f.ben,{open:f.ana.employmentId,review:f.id});
  expect(seen.text).toContain('Your role does not have this permission.');
  for(const name of [f.ana.name,f.applicant.name])expect(seen.text).not.toContain(name);
  expect(seen.form).toBeUndefined();
 },60_000);
 it('the earlier address opens the approver on this page',async()=>{
  const f=await waiting();state.session=f.hr.ctx;
  expect(await redirectOf(()=>EarlierAddress({params:Promise.resolve({employmentId:f.ana.employmentId})}))).toBe(`${PATH}?open=${f.ana.employmentId}`);
 },60_000);
});

describe('a posted decision',()=>{
 it('is recorded for the assigned approver, returns to the same view, and the numbers follow',async()=>{
  const f=await waiting(),view={approver:'Fictional',open:f.ana.employmentId,review:f.id},fields=(await open(f.hr,view)).form!;
  const answer=await post({...fields,decision:'approved',remarks:'Seen the gate log'});
  if(!answer||!('navigate' in answer))throw new Error('Expected a navigation');
  const to=new URL(answer.navigate,'https://example.invalid');
  expect(to.pathname).toBe(PATH);expect(to.searchParams.get('toast')).toBeTruthy();
  expect([to.searchParams.get('approver'),to.searchParams.get('open'),to.searchParams.get('review')]).toEqual(['Fictional',f.ana.employmentId,null]);
  expect(answer.refreshShellApprovals).toBe(true);
  expect(state.revalidated,'the app frame is not drawn again').toEqual([]);
  expect(await saidBy()).toEqual([{slot:'0:0',decision:'approved',how:'on_behalf',who:f.hr.personId,remarks:'Seen the gate log'}]);
  // Who has decided one level decides no other: it has left their page, and waits for Citra on another administrator's.
  expect((await open(f.hr)).text).not.toContain(f.citra.name);
  const next=await person('Fictional Second HR','hr_admin',b.companyId),after=await open(next,{approver:'Fictional',open:f.ana.employmentId});
  expect(after.text).toContain('1 request is waiting, with 1 approver');
  expect(after.text).toContain(f.citra.name);
  for(const name of [f.ana.name,f.ben.name])expect(after.text).not.toContain(name);
  // The last level: the page says that nobody comes after, and the approval finishes the request.
  const last=await open(next,{open:f.citra.employmentId,review:f.id});
  expect(last.text).toContain('This is the last step.');
 },60_000);
 it('a rejection needs the remark, which is kept as the reason; a refusal changes nothing',async()=>{
  const f=await waiting(),fields=(await open(f.hr,{open:f.ben.employmentId,review:f.id})).form!;
  const refused=await post({...fields,decision:'rejected',remarks:'  '});
  expect(refused).toEqual({error:expect.stringMatching(/explanation/i)});
  expect(await statusOf(f.id)).toEqual({status:'pending',reason:null});
  await post({...fields,decision:'rejected',remarks:'Wrong day'});
  expect(await statusOf(f.id)).toEqual({status:'rejected',reason:'Wrong day'});
 },60_000);
 it('proves the permission, the approver and the step again, whatever is posted',async()=>{
  const f=await waiting(),fields=(await open(f.hr,{open:f.ana.employmentId,review:f.id})).form!,approve={...fields,decision:'approved',remarks:''};
  const refused=async(who:Person,posted:Record<string,string>)=>{state.session=who.ctx;const answer=await post(posted);expect(answer).toEqual({error:expect.any(String)});expect(JSON.stringify(answer)).not.toMatch(/select |attendance_workflow|42501/);};
  await refused(f.ben,approve);
  await refused(f.applicant,approve);
  await refused(f.hr,{...approve,onBehalfOf:f.citra.employmentId});
  await refused(f.hr,{...approve,onBehalfOf:f.hr.employmentId});
  await refused(f.hr,{...approve,workflowStage:'1'});
  await refused(f.hr,{...approve,workflowParticipant:'0:1'});
  await refused(f.hr,{...approve,correctionId:randomUUID()});
  await refused(f.hr,{...approve,decision:'maybe'});
  expect(await saidBy()).toEqual([]);expect(await statusOf(f.id)).toEqual({status:'pending',reason:null});
 },60_000);
 it('of two people who decide at once, one is told',async()=>{
  const f=await waiting(),fields=(await open(f.hr,{open:f.ana.employmentId,review:f.id})).form!;
  const answers=await Promise.all([post({...fields,decision:'approved',remarks:''}),post({...fields,decision:'approved',remarks:''})]);
  expect(answers.map(a=>a&&'navigate' in a?'recorded':'refused').sort()).toEqual(['recorded','refused']);
  expect(await saidBy()).toHaveLength(1);
 },60_000);
 it('without a script it redirects, and only ever to this page',async()=>{
  const f=await waiting(),fields=(await open(f.hr,{open:f.ana.employmentId,review:f.id})).form!;
  const bad=await redirectOf(()=>post({...fields,returnTo:'https://example.invalid/',decision:'rejected',remarks:''},false));
  expect(bad).toMatch(new RegExp(`^${PATH}\\?open=${f.ana.employmentId}&error=`));
  const done=await redirectOf(()=>post({...fields,returnTo:'//example.invalid/x',decision:'approved',remarks:''},false));
  expect(done).toMatch(new RegExp(`^${PATH}\\?open=${f.ana.employmentId}&toast=`));
  expect(state.revalidated).toContain(PATH);
 },60_000);
});
