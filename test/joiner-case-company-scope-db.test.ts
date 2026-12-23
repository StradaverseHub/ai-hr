/** Joiner cases follow each person's companies behind the page too (owner, 23 December 2026: "Close both gaps"; migration
 * 10520; docs/adr/2026-12-23-joiner-case-company-scope.md). On real cases of two companies, as real fixture logins:
 *
 *  1. An HR administrator of company B who only works at (or also manages in) company A opens no case of A by its link, reads
 *     none of its rows, history, notes, notices or facts, and changes nothing on it, in the service or in SQL. Company B's
 *     cases stay fully theirs. A joiner viewing group member and an On/Off Boarding member with no HR role keep the companies
 *     they work at. A group administrator keeps every company.
 *  2. /lifecycle/onboarding, its list, its menu count and its set-up counts hold the same companies and no others.
 *  3. Work is kept: a person with a task on company A's case, or mentioned in its notes, still opens and finishes that work,
 *     as that work only: not the case page, not the list.
 *  4. A shared setting that open work of another company still uses is not changed from under it.
 * Fictional data only. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {saveEmployeeDraft} from '../core/employee-draft';
import {todayInKualaLumpur} from '../lib/hr-date';
import {dayDate,type Case,type Task} from '../lib/onboarding-model';
import {onboardingAssignedTaskMetadata,onboardingCommand,onboardingContext,onboardingDetail,onboardingList,onboardingMarkSeen,onboardingNavigation,onboardingNote,
 onboardingNotices,onboardingRegisterRows,onboardingRequisitions,onboardingSaveConfig,onboardingTasks,sweepOnboarding,v9Setup} from '../packs/lifecycle/service';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

const A='Fictional Scope Joiner A',A_SUBMITTED='Fictional Scope Joiner A Submitted',B='Fictional Scope Joiner B';
let b:Base,admin:SessionContext,companyA:string,companyB:string,today:string;
let elsewhere:SessionContext,managerToo:SessionContext,viewer:SessionContext,member:SessionContext;
let caseA:string,submittedA:string,caseB:string;

async function login(name:string,companyId:string,departmentId:string):Promise<SessionContext>{
 const hired=await hireEmployee(admin,{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId,departmentId,employmentType:'full_time',hiredOn:'2020-01-01'});
 return {...await entitledCtx(b,['employee']),userId:await createAppUser(b.tenantId,hired.personId,'employee'),personId:hired.personId,
  roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
}
const count=async(ctx:SessionContext,query:ReturnType<typeof sql>)=>Number((await withTenant(ctx,tx=>tx.execute<{n:number}>(query)))[0].n);
const names=(rows:readonly {case:Case}[])=>rows.map(row=>row.case.source.fullName).sort();
const register=(ctx:SessionContext)=>onboardingRegisterRows(ctx,{today,recentActiveDays:14});
async function assign(id:string,userId:string){
 const [row]=await owner.client`select data from lc_onboarding_case where id=${id}::uuid`;
 const data=structuredClone(row.data) as Case;data.tasks[0]!.assignee=userId;
 await owner.client`update lc_onboarding_case set data=${JSON.stringify(data)}::text::jsonb where id=${id}::uuid`;
}

beforeAll(migrateTestDb,120_000);
afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'lifecycle','active');
 today=todayInKualaLumpur();companyA=b.companyId;
 admin={...await entitledCtx(b),grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
 const [second]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Scope Second Company'}).returning({id:schema.company.id});
 companyB=second.id;
 const [department]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:companyB,name:'Fictional Scope Department'}).returning({id:schema.department.id});
 const [title]=await owner.db.insert(schema.position).values({tenantId:b.tenantId,companyId:companyB,title:'Fictional Scope Analyst'}).returning({id:schema.position.id});
 await v9Setup(admin);
 const works=await login('Fictional Scope Administrator Elsewhere',companyA,b.deptA);
 await owner.client`insert into role_assignment(tenant_id,app_user_id,role,company_id)
  values(${b.tenantId}::uuid,${works.userId!}::uuid,'hr_admin',${companyB}::uuid),(${b.tenantId}::uuid,${works.userId!}::uuid,'manager',null)`;
 elsewhere={...works,roles:['employee','hr_admin'],grants:[{role:'employee',companyId:null},{role:'hr_admin',companyId:companyB}]} as SessionContext;
 managerToo={...elsewhere,roles:['employee','manager','hr_admin'],grants:[...elsewhere.grants!,{role:'manager',companyId:null}]} as SessionContext;
 viewer=await login('Fictional Scope Viewer',companyA,b.deptA);
 member=await login('Fictional Scope Member',companyB,department.id);
 const context=await onboardingContext(admin);
 context.config.access.onboarding=[...context.config.access.onboarding,elsewhere.userId!,member.userId!];
 context.config.groups.push({id:'scope-viewers',name:'Fictional scope viewers',members:[viewer.userId!],limit:0},{id:'scope-crew',name:'Fictional scope crew',members:[],limit:0},
  {id:'scope-spare',name:'Fictional unused crew',members:[],limit:0});
 context.config.access.joinerViewGroups=['scope-viewers'];
 context.config.access.joinerSections={'scope-viewers':{preset:'full'}};
 await onboardingSaveConfig(admin,context.revision,context.config);
 const draft=async(fullName:string,companyId:string,departmentId:string,positionId:string)=>{
  const saved=await saveEmployeeDraft(admin,{currentStep:1,data:{profile:{fullName,primaryEmail:randomUUID()+'@fixture.test'},
   employment:{companyId,departmentId,positionId,hiredOn:dayDate(today,8)}}});
  const [row]=await owner.client`select id from lc_onboarding_case where tenant_id=${b.tenantId}::uuid and source_draft_id=${saved.id}::uuid`;
  return row.id as string;
 };
 caseA=await draft(A,companyA,b.deptA,b.positionId);caseB=await draft(B,companyB,department.id,title.id);
 // A submitted case of company A with one open task of the crew, shaped as the onboarding owner stores it.
 const [made]=await owner.client`select data from lc_onboarding_case where id=${caseA}::uuid`;
 const task:Task={id:'desk',name:'Fictional desk set-up',by:'group',group:'scope-crew',method:'manual',opens:null,due:0,gate:false,checklistId:'fixture',checklistName:'Fictional checklist',
  status:'todo',assignee:null,failure:null,assignedAt:null,opensOn:null,dueOn:today,completedAt:null,completedBy:null};
 submittedA=randomUUID();
 const stored:Case={...structuredClone(made.data as Case),id:submittedA,number:'OB-SCOPE-1',sourceDraftId:null,state:'submitted',submittedAt:'2026-01-01T00:00:00.000Z',
  source:{...(made.data as Case).source,fullName:A_SUBMITTED,joinDate:today},tasks:[task],requisitions:[]};
 await owner.client`insert into lc_onboarding_case(id,tenant_id,company_id,data) values(${submittedA}::uuid,${b.tenantId}::uuid,${companyA}::uuid,${JSON.stringify(stored)}::text::jsonb)`;
},180_000);

describe('a joiner case by its link',()=>{
 it('is not opened, read or changed by an HR administrator who only works at, or manages in, its company',async()=>{
  await onboardingNote(admin,submittedA,{context:'case',body:'Fictional note on company A',mentions:[]});
  await onboardingNote(admin,caseB,{context:'case',body:'Fictional note on company B',mentions:[]});
  await sweepOnboarding(admin);
  for(const ctx of [elsewhere,managerToo]){
   for(const id of [caseA,submittedA]){
    for(const mode of ['case','task','requisition'] as const)await expect(onboardingDetail(ctx,id,mode),mode).rejects.toMatchObject({code:'not_found'});
    await expect(onboardingCommand(ctx,id,1,{type:'save',patch:{floor:'Denied'}})).rejects.toMatchObject({code:'not_found'});
    await expect(onboardingNote(ctx,id,{context:'case',body:'Denied note',mentions:[]})).rejects.toMatchObject({code:'not_found'});
    await expect(onboardingMarkSeen(ctx,id)).rejects.toMatchObject({code:'not_found'});
    // Past the service, as the login in SQL.
    expect(await count(ctx,sql`select count(*)::int as n from lc_onboarding_case where id=${id}::uuid`)).toBe(0);
    expect(await count(ctx,sql`select count(*)::int as n from lc_onboarding_case_revision where case_id=${id}::uuid`)).toBe(0);
    expect(await count(ctx,sql`select count(*)::int as n from lc_onboarding_note where case_id=${id}::uuid`)).toBe(0);
    expect(await count(ctx,sql`select count(*)::int as n from lc_onboarding_notice where case_id=${id}::uuid`)).toBe(0);
    const [facts]=await withTenant(ctx,tx=>tx.execute<{labels:unknown;values:unknown;personnel:unknown}>(sql`select app.onboarding_case_labels(${id}::uuid) as labels,
     app.onboarding_v9_case_values(${id}::uuid) as values,app.onboarding_current_personnel(${id}::uuid,${today}::date) as personnel`));
    expect(facts).toEqual({labels:null,values:null,personnel:null});
    expect(await withTenant(ctx,tx=>tx.execute(sql`update lc_onboarding_case set data=jsonb_set(data,'{floor}','"Denied SQL"') where id=${id}::uuid returning id`))).toHaveLength(0);
    await expect(withTenant(ctx,tx=>tx.execute(sql`insert into lc_onboarding_note(tenant_id,case_id,data) values(${b.tenantId}::uuid,${id}::uuid,${JSON.stringify({by:ctx.userId,mentions:[]})}::text::jsonb)`))).rejects.toThrow();
    await expect(withTenant(ctx,tx=>tx.execute(sql`insert into lc_onboarding_seen(tenant_id,user_id,case_id) values(${b.tenantId}::uuid,${ctx.userId!}::uuid,${id}::uuid)`))).rejects.toThrow();
   }
   // Not vacuous: company B's case, its note and its notice are theirs, with HR's rights.
   const own=await onboardingDetail(ctx,caseB);
   expect(own.actor).toMatchObject({module:true,page:true,caseActions:true,hr:true});
   expect(own.notes.map(note=>note.body)).toEqual(['Fictional note on company B']);
   expect(await count(ctx,sql`select count(*)::int as n from lc_onboarding_notice where case_id=${caseB}::uuid`)).toBeGreaterThan(0);
  }
  await onboardingCommand(elsewhere,caseB,(await onboardingDetail(elsewhere,caseB)).revision,{type:'save',patch:{floor:'Fictional floor'}});
  await onboardingNote(elsewhere,caseB,{context:'case',body:'Fictional answer',mentions:[]});
  await onboardingMarkSeen(elsewhere,caseB);
  expect((await onboardingDetail(elsewhere,caseB)).case.floor).toBe('Fictional floor');
  expect(await onboardingNotices(elsewhere)).not.toHaveLength(0);
 });

 it('stays open to a viewing group member and an On/Off Boarding member at the companies they work at, and at no other',async()=>{
  expect((await onboardingDetail(viewer,caseA)).actor).toMatchObject({module:false,page:true,caseActions:true,hr:false});
  await expect(onboardingDetail(viewer,caseB)).rejects.toMatchObject({code:'not_found'});
  expect((await onboardingDetail(member,caseB)).actor).toMatchObject({module:true,page:true,hr:false});
  await expect(onboardingDetail(member,caseA)).rejects.toMatchObject({code:'not_found'});
  // The case actions of a viewing group still work where it applies.
  await onboardingCommand(viewer,caseA,(await onboardingDetail(viewer,caseA)).revision,{type:'save',patch:{hiring:'new_hire',floor:'Fictional viewer floor'}});
  expect((await onboardingDetail(admin,caseA)).case.floor).toBe('Fictional viewer floor');
 });

 it('stays open to a group administrator in every company, and the company set is the administrator rule itself',async()=>{
  for(const id of [caseA,submittedA,caseB])expect((await onboardingDetail(admin,id)).actor).toMatchObject({module:true,page:true,hr:true});
  const child=(await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Scope Child Company',parentCompanyId:companyB}).returning({id:schema.company.id}))[0].id;
  for(const ctx of [admin,elsewhere,managerToo]){
   const [row]=await withTenant(ctx,tx=>tx.execute<{scope:string[];administered:string[]}>(sql`select app.onboarding_company_ids() as scope,app.admin_company_ids() as administered`));
   expect(row.scope).toEqual(row.administered);
   expect(row.scope.includes(companyA)).toBe(ctx===admin);expect(row.scope).toEqual(expect.arrayContaining([companyB,child]));
  }
  for(const [ctx,company] of [[viewer,companyA],[member,companyB]] as const)
   expect((await withTenant(ctx,tx=>tx.execute<{scope:string[]}>(sql`select app.onboarding_company_ids() as scope`)))[0].scope).toEqual([company]);
 });
});

describe('the older onboarding list',()=>{
 it('holds only the companies of the person who opens it, with its counts',async()=>{
  for(const ctx of [elsewhere,managerToo,member]){
   expect(names((await register(ctx)).rows)).toEqual([B]);
   expect(names(await onboardingList(ctx))).toEqual([B]);
   expect((await onboardingNavigation(ctx)).joiners).toBe(1);
   expect((await onboardingContext(ctx)).totalJoiners).toBe(1);
  }
  expect(names((await register(viewer)).rows)).toEqual([A,A_SUBMITTED]);
  expect(names((await register(admin)).rows)).toEqual([A,A_SUBMITTED,B]);
  expect((await onboardingNavigation(admin)).joiners).toBe(3);
 });
});

describe('work on another company\'s joiner',()=>{
 it('is kept by the person it is assigned to, as that work only, and can be finished',async()=>{
  await assign(submittedA,elsewhere.userId!);
  const work=await onboardingDetail(elsewhere,submittedA,'task');
  expect(work.case.tasks.map(task=>task.id)).toEqual(['desk']);
  expect(work.actor).toMatchObject({module:false,caseActions:false,records:false,hr:false});
  expect(work.case.history).toEqual([]);expect(work.case.local).toEqual({});
  // The whole case is not theirs because of one task, and neither the list nor the counts take it in.
  await expect(onboardingDetail(elsewhere,submittedA)).rejects.toMatchObject({code:'forbidden'});
  expect(names((await register(elsewhere)).rows)).toEqual([B]);
  expect(names(await onboardingList(elsewhere))).toEqual([B]);
  expect((await onboardingNavigation(elsewhere)).joiners).toBe(1);
  expect(await onboardingRequisitions(elsewhere)).toEqual([]);
  const tasks=await onboardingTasks(elsewhere);
  expect(tasks.filter(task=>task.caseId===submittedA).map(task=>[task.kind,task.taskId])).toEqual([['checklist','desk']]);
  expect(tasks.filter(task=>task.caseId===caseA)).toEqual([]);
  // Home's one-statement read agrees with the owner.
  const {readAccountTaskBundle}=await import('../core/account-task-bundle');
  const bundle=await readAccountTaskBundle(elsewhere,{attendance:false,claims:false,performance:false,rewards:false,lifecycle:true});
  expect(bundle!.onboarding).toEqual(await onboardingAssignedTaskMetadata(elsewhere));
  expect(bundle!.onboarding).toHaveLength(1);
  await onboardingCommand(elsewhere,submittedA,work.revision,{type:'task',taskId:'desk',status:'done'});
  expect((await onboardingDetail(admin,submittedA)).case.tasks[0]).toMatchObject({status:'done',completedBy:elsewhere.userId});
 });

 it('is kept by a person mentioned in its notes, who can answer',async()=>{
  await onboardingNote(admin,submittedA,{context:'case',body:'Fictional question',mentions:[elsewhere.userId!]});
  expect((await onboardingTasks(elsewhere)).some(task=>task.kind==='mention'&&task.caseId===submittedA)).toBe(true);
  expect((await onboardingDetail(elsewhere,submittedA,'task')).notes.map(note=>note.body)).toEqual(['Fictional question']);
  await onboardingNote(elsewhere,submittedA,{context:'case',body:'Fictional answer',mentions:[]});
  expect((await onboardingDetail(admin,submittedA)).notes.map(note=>note.body)).toEqual(['Fictional question','Fictional answer']);
 });
});

describe('shared set-up',()=>{
 it('refuses to delete a group that another company\'s open joiner work still uses, and changes nothing',async()=>{
  const context=await onboardingContext(elsewhere),without=(id:string)=>({...structuredClone(context.config),groups:context.config.groups.filter(group=>group.id!==id)});
  await expect(onboardingSaveConfig(elsewhere,context.revision,without('scope-crew'))).rejects.toMatchObject({code:'forbidden',message:expect.stringContaining('companies your role does not cover')});
  expect((await onboardingContext(admin)).revision).toBe(context.revision);
  // A group nobody's open work uses is still theirs to delete.
  await onboardingSaveConfig(elsewhere,context.revision,without('scope-spare'));
  // The group administrator reaches every case, so the open task moves with the change as before.
  const fresh=await onboardingContext(admin);
  await onboardingSaveConfig(admin,fresh.revision,{...structuredClone(fresh.config),groups:fresh.config.groups.filter(group=>group.id!=='scope-crew')});
  expect((await onboardingDetail(admin,submittedA)).case.tasks[0]).toMatchObject({group:'',failure:'Choose an assignment group and owner.'});
 });

 /** Viewing groups with sections, stored: PostgreSQL returns their keys in its own order, not the order of the settings schema. */
 async function storeCustomSections(){
  const context=await onboardingContext(admin);
  context.config.access.joinerSections={'scope-viewers':{preset:'custom',s:{case:'view',hr:'hidden',notes:'view',checklist:'team',equip:'view',history:'equip',actions:'none'}}};
  await onboardingSaveConfig(admin,context.revision,context.config);
 }

 it('saves another setting for a member who is not a group administrator while a joiner viewing group is stored',async()=>{
  await storeCustomSections();
  const before=(await onboardingContext(admin)).config.access;
  expect(before.joinerViewGroups).toEqual(['scope-viewers']);
  for(const [ctx,name] of [[elsewhere,'Fictional crew renamed by an administrator elsewhere'],[member,'Fictional crew renamed by a member']] as const){
   const context=await onboardingContext(ctx),next=structuredClone(context.config);
   next.groups.find(group=>group.id==='scope-spare')!.name=name;
   await onboardingSaveConfig(ctx,context.revision,next);
   const after=await onboardingContext(admin);
   expect(after.revision).toBe(context.revision+1);
   expect(after.config.groups.find(group=>group.id==='scope-spare')!.name).toBe(name);
   expect(after.config.access).toEqual(before);
  }
 });

 it('refuses a real change of module access by a member who is not a group administrator, and changes nothing',async()=>{
  await storeCustomSections();
  const stored=await onboardingContext(admin);
  type Access=typeof stored.config.access;
  const changes:Record<string,(access:Access)=>void>={
   'an added member':access=>{access.onboarding.push(viewer.userId!);},
   'an added viewing group':access=>{access.joinerViewGroups!.push('scope-spare');},
   'no viewing groups':access=>{delete access.joinerViewGroups;delete access.joinerSections;},
   'record access':access=>{access.recordHR=false;},
   'another preset':access=>{access.joinerSections!['scope-viewers']!.preset='full';},
   'one section inside joinerSections':access=>{access.joinerSections!['scope-viewers']!.s!.hr='view';},
  };
  for(const ctx of [elsewhere,member])for(const [label,change] of Object.entries(changes)){
   const next=structuredClone((await onboardingContext(ctx)).config);change(next.access);
   await expect(onboardingSaveConfig(ctx,stored.revision,next),label).rejects.toMatchObject({code:'forbidden',message:'Only the Master Admin changes module access.'});
  }
  const after=await onboardingContext(admin);
  expect(after.revision).toBe(stored.revision);expect(after.config).toEqual(stored.config);
  // The same section change is a group administrator's to make.
  const next=structuredClone(after.config);changes['one section inside joinerSections']!(next.access);
  await onboardingSaveConfig(admin,after.revision,next);
  expect((await onboardingContext(admin)).config.access.joinerSections!['scope-viewers']!.s!.hr).toBe('view');
 });
});
