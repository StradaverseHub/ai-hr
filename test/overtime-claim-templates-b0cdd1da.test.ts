/** Board b0cdd1da — the templates of OT Claimable Condition: who may read and change them, in the service AND for the application role in
 * raw SQL on a real database.
 *
 *  - only HR of every company a template has, and gets, may write it; All Companies belongs to group-wide HR;
 *  - a scoped administrator reads a template that names one of their companies, never its salary range unless they may write it;
 *  - a save adds a version, versions are never changed, an old screen is refused; the tick on the legal note is the person's own;
 *  - codes are unique, 100 templates can be on, the order has one place each; delete keeps the history;
 *  - the Audit Trail never holds a salary figure; the record and "Check matches" stay inside the administrator's companies. */
import { jsonWithoutIds } from './helpers/leaf-values';
import {randomUUID} from 'node:crypto';
import {and,asc,eq,sql,type SQL} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {requestAttendanceCorrection,checkOvertimeClaimMatches,deleteOvertimeClaimTemplate,listOvertimeClaimApplications,listOvertimeClaimTemplates,moveOvertimeClaimTemplate,overtimeClaimForm,saveOvertimeClaimTemplate,
 searchOvertimeClaimEmployees,setOvertimeClaimTemplateActive} from '../packs/attendance/service';
import {pgSqlState} from '../lib/db-error';
import type {OvertimeClaimTemplateInput} from '../lib/overtime-claim';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {actor,day,shifts,worker,type Actor} from './helpers/overtime-application-fixture';
import {claimInput,otherCompany,salary,scopedHr,template,templateRow} from './helpers/overtime-claim-fixture';

let b:Base,hr:SessionContext,kit:Awaited<ReturnType<typeof shifts>>,second:Awaited<ReturnType<typeof otherCompany>>;
/** HR of the first company, of both companies one by one, and an employee. */
let one:SessionContext,both:SessionContext,employee:Actor;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedAttendanceSubmissionBase();await setModule(b.tenantId,'attendance','active');hr=adminCtx(b);kit=await shifts(b);second=await otherCompany(b);
 one=await scopedHr(b,await actor(b,'Fictional HR of one company',{role:'hr_admin'}),[b.companyId]);
 both=await scopedHr(b,await actor(b,'Fictional HR of two companies',{role:'hr_admin'}),[b.companyId,second.companyId]);
 employee=await worker(b,'Fictional employee',kit.day.id);
});
const refusal=(work:Promise<unknown>)=>work.then(()=>'done',error=>(error as {code?:string}).code??String(error));
const sqlAs=(ctx:SessionContext,statement:SQL)=>withTenant(ctx,async tx=>Array.from(await tx.execute(statement)).length).catch(error=>pgSqlState(error)??String(error));
const save=(ctx:SessionContext,made:{id:string;versionId:string;input:OvertimeClaimTemplateInput},over:Partial<OvertimeClaimTemplateInput>,active=true)=>
 saveOvertimeClaimTemplate(ctx,{template:{id:made.id,versionId:made.versionId,active},input:{...made.input,...over}});
const versions=(templateId:string)=>owner.db.select().from(s.overtimeClaimTemplateVersion).where(eq(s.overtimeClaimTemplateVersion.templateId,templateId)).orderBy(asc(s.overtimeClaimTemplateVersion.number));
const mine=(...companyIds:string[])=>({allCompanies:false,companyIds});

describe('who may write, in the service',()=>{
 it('HR of one company: their own only, never widened, never All Companies, never a template of a company beside theirs',async()=>{
  const own=await template(one,{...mine(b.companyId),active:false}),shared=await template(hr,{...mine(b.companyId,second.companyId)}),everybody=await template(hr);
  expect(await refusal(save(one,own,{name:'Fictional new name'},false))).toBe('done');
  own.versionId=(await templateRow(own.id)).currentVersionId;
  expect(await refusal(save(one,own,mine(b.companyId,second.companyId)))).toBe('permission');
  expect(await refusal(save(one,own,{allCompanies:true,companyIds:[]}))).toBe('permission');
  expect(await refusal(saveOvertimeClaimTemplate(one,{template:null,input:claimInput()}))).toBe('permission');
  expect(await refusal(saveOvertimeClaimTemplate(one,{template:null,input:claimInput(mine(second.companyId))}))).toBe('permission');
  for(const theirs of [shared,everybody]){
   // Narrowing it to their own company would take it away from the others.
   expect(await refusal(save(one,theirs,mine(b.companyId)))).toBe('permission');
   expect(await refusal(setOvertimeClaimTemplateActive(one,{...theirs,active:false}))).toBe('permission');
   expect(await refusal(deleteOvertimeClaimTemplate(one,theirs))).toBe('permission');
   expect(await refusal(moveOvertimeClaimTemplate(one,{id:theirs.id,neighbourId:own.id,up:true}))).toBe('permission');
  }
  expect(await refusal(save(both,shared,{name:'Fictional shared name'}))).toBe('done');
 },60_000);
 it('an employee and a manager reach nothing',async()=>{
  const made=await template(hr),manager=await actor(b,'Fictional manager',{role:'manager'});
  for(const {ctx} of [employee,manager])for(const attempt of [()=>listOvertimeClaimTemplates(ctx),()=>overtimeClaimForm(ctx,made.id),()=>save(ctx,made,{}),()=>checkOvertimeClaimMatches(ctx,claimInput()),
   ()=>searchOvertimeClaimEmployees(ctx,{allCompanies:true,companyIds:[],filter:{}}),()=>listOvertimeClaimApplications(ctx,{kind:'overtime',companyIds:[b.companyId],from:day(-10)})])
   expect(await refusal(Promise.resolve().then(attempt as ()=>Promise<unknown>))).toBe('permission');
 },60_000);
});

describe('who may write, for the application role in raw SQL',()=>{
 it('row security refuses to widen, to narrow, to add a version, to add a range and to move the order',async()=>{
  const shared=await template(hr,mine(b.companyId,second.companyId)),own=await template(one,mine(b.companyId));
  const t=b.tenantId,own1=sql`array[${b.companyId}]::uuid[]`,own2=sql`array[${b.companyId},${second.companyId}]::uuid[]`,u=one.userId;
  // A row the USING rule hides is not updated at all; a row it shows may not become somebody else's.
  expect(await sqlAs(one,sql`update overtime_claim_template set active=false,updated_by=${u}::uuid where id=${shared.id}::uuid returning id`)).toBe(0);
  expect(await sqlAs(one,sql`update overtime_claim_template set company_ids=${own2},updated_by=${u}::uuid where id=${own.id}::uuid returning id`)).toBe('42501');
  expect(await sqlAs(one,sql`update overtime_claim_template set all_companies=true,company_ids='{}',updated_by=${u}::uuid where id=${own.id}::uuid returning id`)).toBe('42501');
  expect(await sqlAs(one,sql`update overtime_claim_template set position=0 where id=${own.id}::uuid returning id`)).toBe('42501');
  const version=(templateId:string,companies:SQL,more:SQL=sql``)=>sql`insert into overtime_claim_template_version(tenant_id,template_id,number,name,entitlement,all_companies,company_ids,created_by${more})
   values(${t}::uuid,${templateId}::uuid,9,'Fictional','both',false,${companies},${u}::uuid)`;
  expect(await sqlAs(one,version(shared.id,own1)),'a version of a template that is not theirs').toBe('42501');
  expect(await sqlAs(one,version(own.id,own2)),'a version for a company that is not theirs').toBe('42501');
  expect(await sqlAs(one,sql`insert into overtime_claim_version_salary(version_id,tenant_id,min_amount,currency) values(${shared.versionId}::uuid,${t}::uuid,1,'MYR')`)).toBe('42501');
  expect(await sqlAs(hr,sql`insert into overtime_claim_version_salary(version_id,tenant_id,min_amount,currency) values(${shared.versionId}::uuid,${t}::uuid,1,'MYR')`),'a range is never added later').toBe('42501');
  for(const table of ['overtime_claim_template_version','overtime_claim_version_salary','overtime_claim_decision'])for(const verb of [sql`update ${sql.raw(table)} set tenant_id=tenant_id`,sql`delete from ${sql.raw(table)}`])
   expect(await sqlAs(hr,verb),table).toBe('42501');
  expect(await sqlAs(hr,sql`delete from overtime_claim_template`)).toBe('42501');
 },60_000);
 it('a template cannot name another company than its version, start switched on, or carry somebody else\'s tick',async()=>{
  const t=b.tenantId,insert=(active:boolean,companies:string,tickedBy:string|null)=>withTenant(both,async tx=>{
   const id=randomUUID(),version=randomUUID();
   await tx.execute(sql`insert into overtime_claim_template(id,tenant_id,code,active,current_version_id,all_companies,company_ids,created_by,updated_by)
    values(${id}::uuid,${t}::uuid,${id.slice(0,8)},${active},${version}::uuid,false,array[${b.companyId}]::uuid[],${both.userId}::uuid,${both.userId}::uuid)`);
   await tx.execute(sql`insert into overtime_claim_template_version(id,tenant_id,template_id,number,name,entitlement,all_companies,company_ids,created_by,legal_note_confirmed_by,legal_note_confirmed_at)
    values(${version}::uuid,${t}::uuid,${id}::uuid,1,'Fictional','none',false,array[${companies}]::uuid[],${both.userId}::uuid,${tickedBy}::uuid,${tickedBy===null?null:'2026-01-01'}::timestamptz)`);
  }).then(()=>'written',error=>pgSqlState(error));
  expect(await insert(false,b.companyId,both.userId!)).toBe('written');
  expect(await insert(true,b.companyId,null)).toBe('23514');
  expect(await insert(false,second.companyId,null)).toBe('23514');
  expect(await insert(false,b.companyId,one.userId!)).toBe('23514');
 },60_000);
 it('a removed role ends the right to change a template at once, also inside a session that still names the role',async()=>{
  const own=await template(one,mine(b.companyId));
  await owner.db.delete(s.roleAssignment).where(eq(s.roleAssignment.appUserId,one.userId!));
  expect(await sqlAs(one,sql`update overtime_claim_template set active=false where id=${own.id}::uuid returning id`)).toBe(0);
 },60_000);
});

describe('an AI agent\'s step',()=>{
 it('writes no template, ticks no legal note, switches nothing on and records no decision',async()=>{
  const made=await template(hr,{active:false});
  await requestAttendanceCorrection(employee.ctx,{employmentId:employee.employmentId,date:day(5),plannedStartTime:'18:00',plannedEndTime:'19:00',requestedOtMinutes:60,reason:'Fictional stock count',requestKind:'self_overtime'});
  // Even the owner of the tables is refused while a transaction acts for an agent: the guard comes before every right.
  const acting=(statement:SQL)=>owner.db.transaction(async tx=>{
   await tx.execute(sql`select set_config('app.ai_agent_acting','{"v":1}',true)`);await tx.execute(statement);
  }).then(()=>'written',error=>pgSqlState(error));
  const t=b.tenantId;
  for(const [name,statement] of [
   ['switch on',sql`update overtime_claim_template set active=true where id=${made.id}::uuid`],
   ['legal note',sql`update overtime_claim_template_version set legal_note_confirmed_by=created_by,legal_note_confirmed_at=now() where id=${made.versionId}::uuid`],
   ['a version with the note ticked',sql`insert into overtime_claim_template_version(tenant_id,template_id,number,name,entitlement,all_companies,created_by,legal_note_confirmed_by,legal_note_confirmed_at)
     values(${t}::uuid,${made.id}::uuid,2,'Fictional','none',true,${hr.userId}::uuid,${hr.userId}::uuid,now())`],
   ['a range',sql`insert into overtime_claim_version_salary(version_id,tenant_id,min_amount,currency) values(${made.versionId}::uuid,${t}::uuid,1,'MYR')`],
   ['a decision',sql`update overtime_claim_decision set entitlement='both'`],
  ] as const)expect(await acting(statement),name).toBe('42501');
  expect(await templateRow(made.id)).toMatchObject({active:false,currentVersionId:made.versionId});expect(await versions(made.id)).toHaveLength(1);
 },60_000);
});

describe('who may read',()=>{
 it('a scoped administrator sees that a range is set, not what it is, and only templates of their companies',async()=>{
  const shared=await template(hr,{...mine(b.companyId,second.companyId),code:'SHARED',salaryFrom:'5000'}),own=await template(one,{...mine(b.companyId),code:'OWN',salaryTo:'4000'});
  await template(hr,{...mine(second.companyId),code:'ELSEWHERE'});
  const {rows}=await listOvertimeClaimTemplates(one);
  expect(rows.map(row=>[row.code,row.place,row.writable,row.salary])).toEqual([['SHARED',1,false,'hidden'],['OWN',2,true,{from:null,to:'4000.00',currency:'MYR'}]]);
  expect((await overtimeClaimForm(one,shared.id))!.template).toMatchObject({writable:false,salary:'hidden'});
  expect((await overtimeClaimForm(one,own.id))!.template).toMatchObject({writable:true,salary:{to:'4000.00'}});
  expect(await sqlAs(one,sql`select 1 from overtime_claim_version_salary`)).toBe(1);
  expect((await listOvertimeClaimTemplates(hr)).rows.map(row=>row.code)).toEqual(['SHARED','OWN','ELSEWHERE']);
  expect((await listOvertimeClaimTemplates(hr,{companyId:second.companyId})).rows.map(row=>row.code)).toEqual(['SHARED','ELSEWHERE']);
  expect((await listOvertimeClaimTemplates(hr,{search:'elsew'})).rows.map(row=>row.code)).toEqual(['ELSEWHERE']);
 },60_000);
});

describe('versions, codes, order and deletion',()=>{
 it('a save that changes something adds a version, and an older screen is refused',async()=>{
  const made=await template(hr,{salaryFrom:'3500',salaryTo:'5000'});
  expect(await save(hr,made,{})).toMatchObject({version:1,newVersion:false});
  expect(await save(hr,made,{salaryTo:'5,000.00'}),'the same amount typed another way').toMatchObject({newVersion:false});
  expect(await save(hr,made,{salaryTo:'5000.01'})).toMatchObject({version:2,newVersion:true});
  for(const late of [()=>save(hr,made,{name:'Fictional late save'}),()=>setOvertimeClaimTemplateActive(hr,{...made,active:false}),()=>deleteOvertimeClaimTemplate(hr,made)])expect(await refusal(late())).toBe('stale');
  expect((await versions(made.id)).map(row=>row.number)).toEqual([1,2]);
  expect(await owner.db.select().from(s.overtimeClaimVersionSalary).where(eq(s.overtimeClaimVersionSalary.versionId,made.versionId))).toMatchObject([{maxAmount:'5000.00'}]);
 },60_000);
 it('two saves of one screen at the same time: one is kept, the other is told',async()=>{
  const made=await template(hr);
  const results=await Promise.all(['Fictional first','Fictional second'].map(name=>refusal(save(hr,made,{name}))));
  expect(results.sort()).toEqual(['done','stale']);expect(await versions(made.id)).toHaveLength(2);
 },60_000);
 it('the legal note is ticked for one version: the name and the time are kept, a changed version asks again, a pay template never asks',async()=>{
  const made=await template(hr,{entitlement:'none',legalNoteChecked:true});
  expect((await versions(made.id))[0]).toMatchObject({legalNoteConfirmedBy:hr.userId});
  expect((await listOvertimeClaimTemplates(hr)).rows[0].legalNoteOpen).toBe(false);
  await save(hr,made,{name:'Fictional changed name',legalNoteChecked:false});
  const [row]=(await listOvertimeClaimTemplates(hr)).rows;
  expect(row).toMatchObject({version:2,active:true,legalNoteOpen:true});
  // Ticking alone is a new version: the person and the time belong to what they looked at.
  expect(await save(hr,{...made,versionId:row.versionId},{name:'Fictional changed name',legalNoteChecked:true})).toMatchObject({version:3});
  const pay=await template(hr,{entitlement:'pay',legalNoteChecked:true});
  expect((await versions(pay.id))[0]).toMatchObject({legalNoteConfirmedBy:null,legalNoteConfirmedAt:null});
 },60_000);
 it('a code is used once, whatever its case, and is free again after a deletion; the deleted template keeps its versions',async()=>{
  const made=await template(hr,{code:'Senior'});
  expect(await refusal(saveOvertimeClaimTemplate(hr,{template:null,input:claimInput({code:'SENIOR'})}))).toBe('codeTaken');
  await deleteOvertimeClaimTemplate(hr,made);
  expect(await templateRow(made.id)).toMatchObject({active:false,position:null,deletedBy:hr.userId});
  expect(await versions(made.id)).toHaveLength(1);
  expect((await listOvertimeClaimTemplates(hr)).rows).toEqual([]);expect(await overtimeClaimForm(hr,made.id)).toBeNull();
  expect(await refusal(saveOvertimeClaimTemplate(hr,{template:null,input:claimInput({code:'SENIOR'})}))).toBe('done');
 },60_000);
 it('a move goes past the template the administrator saw, steps over what they cannot see, and refuses an old screen',async()=>{
  const first=await template(one,{...mine(b.companyId),code:'FIRST'}),hidden=await template(hr,{...mine(second.companyId),code:'HIDDEN'}),last=await template(one,{...mine(b.companyId),code:'LAST'});
  await moveOvertimeClaimTemplate(one,{id:last.id,neighbourId:first.id,up:true});
  expect((await listOvertimeClaimTemplates(hr)).rows.map(row=>row.code)).toEqual(['LAST','FIRST','HIDDEN']);
  expect(await refusal(moveOvertimeClaimTemplate(one,{id:last.id,neighbourId:first.id,up:true}))).toBe('stale');
  expect(await refusal(moveOvertimeClaimTemplate(one,{id:hidden.id,neighbourId:first.id,up:true}))).toBe('permission');
  const places=await owner.db.select({position:s.overtimeClaimTemplate.position}).from(s.overtimeClaimTemplate).orderBy(asc(s.overtimeClaimTemplate.position));
  expect(places.map(row=>row.position)).toEqual([1,2,3]);
 },60_000);
 it('at most 100 are switched on; the next one can be saved and not switched on',async()=>{
  for(let i=0;i<100;i++)await template(hr,{code:`T${i}`});
  const extra=await template(hr,{code:'EXTRA',active:false});
  expect(await refusal(setOvertimeClaimTemplateActive(hr,{...extra,active:true}))).toBe('limit');
  expect(await templateRow(extra.id)).toMatchObject({active:false});
 },180_000);
 it('refuses what is not on the form, instead of dropping it',async()=>{
  const bad=(over:Record<string,unknown>)=>refusal(Promise.resolve().then(()=>saveOvertimeClaimTemplate(hr,{template:null,input:{...claimInput(),...over} as OvertimeClaimTemplateInput})));
  for(const over of [{code:' '},{name:''},{allCompanies:false,companyIds:[]},{criteria:{nationalities:['MY']}},{criteria:{departmentIds:['x']}},{criteria:{employmentTypes:['nobody']}},{salaryFrom:'-1'},{salaryFrom:'5000',salaryTo:'4999.99'},
   {salaryFrom:'1',salaryCurrency:'myr'},{entitlement:'pay_and_more'},{shiftIds:['x']}])expect(await bad(over),JSON.stringify(over)).toBe('invalid');
  expect(await owner.db.select().from(s.overtimeClaimTemplate)).toEqual([]);
 },60_000);
 it('a company is kept while a template names it',async()=>{
  const made=await template(hr,mine(b.companyId,second.companyId));
  const remove=()=>owner.db.delete(s.company).where(eq(s.company.id,second.companyId)).then(()=>'gone',error=>pgSqlState(error));
  await owner.db.delete(s.roleAssignment).where(eq(s.roleAssignment.companyId,second.companyId));await owner.db.delete(s.department).where(eq(s.department.companyId,second.companyId));
  expect(await remove()).toBe('23503');
  await deleteOvertimeClaimTemplate(hr,made);
  expect(await remove()).toBe('gone');
 },60_000);
});

describe('the Audit Trail',()=>{
 it('names what changed and never holds a salary figure',async()=>{
  const made=await template(hr,{code:'AUDITED',salaryFrom:'4321',salaryTo:'8765'});
  await save(hr,made,{salaryTo:'8766'});await setOvertimeClaimTemplateActive(hr,{id:made.id,versionId:(await templateRow(made.id)).currentVersionId,active:false});
  await deleteOvertimeClaimTemplate(hr,{id:made.id,versionId:(await templateRow(made.id)).currentVersionId});
  const events=await owner.db.select().from(s.domainEvent).where(and(eq(s.domainEvent.aggregateType,'overtime-claim-template'),eq(s.domainEvent.aggregateId,made.id)));
  expect(events.map(event=>event.eventType.split('.')[1]).sort()).toEqual(['created','deleted','disabled','enabled','updated']);
  expect(events.every(event=>event.actorId===hr.userId)).toBe(true);
  expect(jsonWithoutIds(events.map(event=>event.payload))).not.toMatch(/4321|876[56]/);
  expect(events.find(event=>event.eventType.endsWith('updated'))!.payload).toMatchObject({salaryRangeChanged:true});
 },60_000);
});

describe('Check matches and the record',()=>{
 it('counts who matches, who has no salary, and who may have a right to overtime pay; companies outside the administrator\'s are refused',async()=>{
  for(const amount of [3000,4000,4500,9000])await salary(b,await worker(b,`Fictional paid ${amount}`,kit.day.id,{departmentId:b.deptB}),amount);
  await worker(b,'Fictional unpaid',kit.day.id,{departmentId:b.deptB});
  const inB={criteria:{departmentIds:[b.deptB]},...mine(b.companyId)};
  expect(await checkOvertimeClaimMatches(one,claimInput(inB))).toMatchObject({matched:{count:5,capped:false},mayBeProtected:{count:2},noSalary:{count:1},ceilings:[{amount:'4000.00',currency:'MYR'}],withoutCredit:{count:1}});
  expect(await checkOvertimeClaimMatches(one,claimInput({...inB,salaryFrom:'4000',salaryTo:'4500'}))).toMatchObject({matched:{count:2},mayBeProtected:{count:1},noSalary:{count:1}});
  expect(await checkOvertimeClaimMatches(one,claimInput({...inB,shiftIds:[kit.day.id]}))).toMatchObject({matched:{count:5}});
  for(const scope of [{allCompanies:true,companyIds:[]},mine(second.companyId),mine(b.companyId,second.companyId)]){
   expect(await refusal(checkOvertimeClaimMatches(one,claimInput(scope)))).toBe('permission');
   expect(await refusal(searchOvertimeClaimEmployees(one,{...scope,filter:{}}))).toBe('permission');
  }
  expect(await sqlAs(one,sql`select * from app.overtime_claim_check_wages(array[${second.companyId}]::uuid[],array[4000]::numeric[],null,null,null,current_date)`)).toBe('42501');
 },120_000);
 it('counts wages in another currency as well, as the rule keeps their pay, and names the limit in the currency of the law',async()=>{
  const paid=async(name:string,...rows:[number,string,string][])=>{const who=await worker(b,`Fictional ${name}`,kit.day.id,{departmentId:b.deptB});for(const [amount,from,currency] of rows)await salary(b,who,amount,from,{currency});};
  const start='2020-01-01',counted=()=>checkOvertimeClaimMatches(one,claimInput({criteria:{departmentIds:[b.deptB]},...mine(b.companyId)}));
  await paid('ringgit above the limit',[9000,start,'MYR']);
  expect(await counted()).toMatchObject({matched:{count:1},mayBeProtected:{count:0},noSalary:{count:0}});
  await paid('foreign below',[3000,start,'THB']);await paid('foreign above',[20_000,start,'THB']);await paid('ringgit at the limit',[4000,start,'MYR']);
  await paid('foreign later',[9000,start,'MYR'],[20_000,day(20),'THB']);await paid('ringgit later',[20_000,start,'THB'],[9000,day(20),'MYR']);
  await owner.db.update(s.company).set({currency:'THB'}).where(eq(s.company.id,b.companyId));
  expect(await counted()).toMatchObject({matched:{count:6},mayBeProtected:{count:5},noSalary:{count:0},ceilings:[{amount:'4000.00',currency:'MYR'}]});
 },120_000);
 it('lists each request with what decided it, older ones as not recorded, and only the administrator\'s companies',async()=>{
  const request=(who:Actor,date:string)=>requestAttendanceCorrection(who.ctx,{employmentId:who.employmentId,date,plannedStartTime:'18:00',plannedEndTime:'19:00',requestedOtMinutes:60,reason:'Fictional stock count',requestKind:'self_overtime'});
  await request(employee,day(5));
  await owner.db.delete(s.overtimeClaimDecision);
  const made=await template(hr,{code:'ALL_PAY',name:'Fictional pay for all',entitlement:'pay'});
  await request(employee,day(6));
  await save(hr,made,{name:'Fictional later name',entitlement:'both'});
  const page=(ctx:SessionContext,companyIds:string[],more={})=>listOvertimeClaimApplications(ctx,{kind:'overtime',companyIds,from:day(-1),...more});
  const {rows}=await page(one,[b.companyId,second.companyId]);
  expect(rows.map(row=>[row.workedDate,row.employee,row.decision?.template??null,row.decision?.entitlement??null])).toEqual([
   [day(6),'Fictional employee',{code:'ALL_PAY',name:'Fictional pay for all',version:1},'pay'],[day(5),'Fictional employee',null,null]]);
  expect((await page(one,[second.companyId])).rows).toEqual([]);
  // The reader of the next requests, asked directly: nothing outside the companies the caller administers, and nothing for an employee.
  const keys=(ctx:SessionContext,of:string)=>withTenant(ctx,async tx=>Array.from(await tx.execute<{worked:string}>(sql`select k.worked::text as worked from app.overtime_claim_application_keys(array[${of}]::uuid[],${day(-1)}::date,null,null,null,50) k`)).map(row=>row.worked));
  expect(await keys(one,employee.employmentId)).toEqual([day(6),day(5)]);
  const elsewhere=await scopedHr(b,await actor(b,'Fictional HR of the other company',{role:'hr_admin'}),[second.companyId]);
  expect(await keys(elsewhere,employee.employmentId)).toEqual([]);expect(await keys(employee.ctx,employee.employmentId)).toEqual([]);
  expect((await page(hr,[b.companyId],{search:'nobody'})).rows).toEqual([]);
  expect((await page(hr,[b.companyId],{after:{date:rows[0].workedDate,id:rows[0].id}})).rows.map(row=>row.workedDate)).toEqual([day(5)]);
 },60_000);
});
