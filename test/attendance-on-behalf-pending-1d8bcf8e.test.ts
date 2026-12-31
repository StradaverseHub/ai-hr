// Board 1d8bcf8e — Attendance > Approve On Behalf lists every approver with requests waiting. The set-based reader
// (core/attendance-on-behalf-pending.ts) states once what app.attendance_workflow_on_behalf_slot (5142, 0592, 10340) decides
// request by request; the first describe compares the two over a mixed set for every kind of caller. All people, companies and
// dates are fictional.
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import * as schema from '../db/schema';
import {withTenant,type SessionContext} from '../db/client';
import {attendanceOnBehalfPending,type OnBehalfApprover,type OnBehalfRequest} from '../core/attendance-on-behalf-pending';
import {ON_BEHALF_APPROVERS_PER_PAGE,ON_BEHALF_REQUESTS_PER_PAGE,type OnBehalfFilters,type OnBehalfPosition} from '../lib/attendance-on-behalf-query';
import {addDaysIso} from '../core/leave-escalation';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

type Person={id:string;personId:string;companyId:string;code:string;name:string;userId:string|null;ctx:SessionContext};
type Role='employee'|'manager'|'hr_admin';
type Decision={slot:string;decision:'approved'|'rejected';by:Person;stage?:number};
type Stage={mode?:string;sequentialSources?:boolean;approvers:Record<string,unknown>[]};
type Spec={label:string;subject:Person;routing:3|4;stages:Stage[];stage?:number;company?:string;status?:'pending'|'approved'|'cancelled';decisions?:Decision[];completed?:{stage:number;by:Person};
 handed?:{slot:string;to:Record<string,unknown>}[];filedBy?:Person;type?:'irregularity'|'self_overtime';reachedDaysAgo?:number|null;filedDaysAgo?:number;application?:string;date?:string};

let b:Base,otherCompany:string;
let hrBase:Person,hrGroup:Person,hrOther:Person,manager:Person,top:Person,plain:Person;
let ana:Person,ben:Person,cho:Person,dev:Person,eve:Person,leaver:Person,starter:Person;
let report1:Person,report2:Person,outsider:Person,elsewhere:Person;
const ids=new Map<string,string>();
const today=todayInKualaLumpur();
/** Noon in Malaysia, that many days ago: never near a change of date. */
const noon=(daysAgo:number)=>new Date(`${addDaysIso(today,-daysAgo)}T12:00:00+08:00`);

let made=0;
async function person(name:string,options:{role?:Role;roleCompany?:string|null;company?:string;login?:boolean;hiredOn?:string;terminatedOn?:string}={}):Promise<Person>{
 const companyId=options.company??b.companyId,code=`OBP-${String(++made).padStart(3,'0')}`,role=options.role??'employee';
 const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:name,primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 const [e]=await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:p.id,companyId,employeeCode:code,hiredOn:options.hiredOn??'2020-01-01',terminatedOn:options.terminatedOn??null}).returning({id:schema.employment.id});
 const userId=options.login===false?null:await createAppUser(b.tenantId,p.id,role);
 if(userId&&options.roleCompany)await owner.db.update(schema.roleAssignment).set({companyId:options.roleCompany}).where(eq(schema.roleAssignment.appUserId,userId));
 return{id:e.id,personId:p.id,companyId,code,name,userId,ctx:{...adminCtx(b),userId:userId??undefined,personId:p.id,roles:[role],grants:[{role,companyId:options.roleCompany??null}]} as SessionContext};
}
const asked=(who:Person,slot:string,source=0,kind='specific_employee')=>({kind,slot,sourceIndex:source,employmentId:who.id,personId:who.personId,userId:who.userId,name:who.name});
const hrSlot=(slot:string,source=0)=>({kind:'hr_admin',slot,sourceIndex:source,employmentId:null,name:'HR administrators'});

/** Written as the owner with triggers off, as the scale fixtures are: only readers run over these rows. */
async function insert(specs:Spec[]){
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role = replica`);
  const [template]=await tx.insert(schema.attendanceWorkflowTemplate).values({tenantId:b.tenantId,companyId:b.companyId,code:`OBP-${randomUUID().slice(0,8)}`,name:'Fictional on-behalf workflow',
   applicationType:'irregularity',priority:1,criteria:{} as never,stages:[{name:'Level 1',approvers:[]}] as never,version:1,lineageId:randomUUID()}).returning({id:schema.attendanceWorkflowTemplate.id});
  for(const spec of specs){
   const id=randomUUID();ids.set(spec.label,id);
   const type=spec.type??'irregularity',stage=spec.stage??0;
   await tx.insert(schema.attendanceCorrection).values({id,tenantId:b.tenantId,employmentId:spec.subject.id,attendanceDate:spec.date??addDaysIso('2026-01-01',ids.size),status:spec.status??'pending',
    ...(type==='irregularity'?{proposedCheckIn:'09:00:00',requestKind:'incomplete_entry' as const}:{requestedOtMinutes:150,requestKind:'self_overtime' as const}),
    ...(spec.filedBy?{submittedByUserId:spec.filedBy.userId,submittedByPersonId:spec.filedBy.personId,submittedByName:spec.filedBy.name}:{}),overtimeApplicationId:spec.application??null,createdAt:noon(spec.filedDaysAgo??1)});
   await tx.insert(schema.attendanceWorkflowRequest).values({id,tenantId:b.tenantId,correctionId:id,employmentId:spec.subject.id,companyId:spec.company??spec.subject.companyId,templateId:template.id,templateCode:'OBP',
    templateName:'Fictional on-behalf workflow',templateVersion:1,applicationType:type,routingVersion:spec.routing,stages:spec.stages.map((s,i)=>({name:`Level ${i+1}`,...s})) as never,currentStage:stage,
    stageReachedAt:spec.reachedDaysAgo===null?null:noon(spec.reachedDaysAgo??spec.filedDaysAgo??1)});
   for(const said of spec.decisions??[])await tx.insert(schema.attendanceWorkflowParticipantDecision).values({tenantId:b.tenantId,requestId:id,employmentId:spec.subject.id,stageIndex:said.stage??stage,participantSlot:said.slot,
    decision:said.decision,assigned:asked(said.by,said.slot) as never,actualUserId:said.by.userId!,actualPersonId:said.by.personId,actualActorName:said.by.name,actingMode:'assigned'});
   if(spec.completed)await tx.insert(schema.attendanceWorkflowDecision).values({tenantId:b.tenantId,requestId:id,employmentId:spec.subject.id,stageIndex:spec.completed.stage,decision:'approved',assignedKind:'specific_employee',
    actualUserId:spec.completed.by.userId!,actualActorName:spec.completed.by.name,actualPersonId:spec.completed.by.personId,actingMode:'assigned',previousStatus:'pending',resultingStatus:'pending'});
   for(const [order,change] of (spec.handed??[]).entries())await tx.insert(schema.attendanceWorkflowParticipantReassignment).values({tenantId:b.tenantId,requestId:id,stageIndex:stage,participantSlot:change.slot,
    previousAssigned:{} as never,assigned:change.to as never,reason:'Fictional change of approver',actualUserId:hrGroup.userId!,actualPersonId:hrGroup.personId,actualActorName:hrGroup.name,occurredAt:new Date(noon(0).getTime()+order*1000)});
  }
 });
}

/** Everything the page can show this caller: every page of approvers, each opened and paged through. */
async function everything(who:SessionContext,filters:OnBehalfFilters={}){
 const listed:{approver:OnBehalfApprover;rows:OnBehalfRequest[]}[]=[];
 let at:OnBehalfPosition={},totals:{approvers:number;requests:number;shared:{requests:number;most:number}}|null=null;
 for(;;){
  const read=await attendanceOnBehalfPending(who,{filters,approvers:at});
  if(!read)return null;
  totals??={approvers:read.approvers,requests:read.requests,shared:read.shared};
  expect(read.page.rows.length).toBeLessThanOrEqual(ON_BEHALF_APPROVERS_PER_PAGE);
  for(const approver of read.page.rows){
   const rows:OnBehalfRequest[]=[];let from:OnBehalfPosition={};
   for(;;){
    const opened=(await attendanceOnBehalfPending(who,{filters,approvers:at,open:approver.employmentId,requests:from}))!.opened!;
    expect(opened.approver).toEqual(approver);
    expect(opened.rows.length).toBeLessThanOrEqual(ON_BEHALF_REQUESTS_PER_PAGE);
    rows.push(...opened.rows);
    if(!opened.hasNext)break;
    from={after:opened.rows.at(-1)!.correctionId};
   }
   // The number on the approver is the number of requests behind it.
   expect(rows,approver.name).toHaveLength(approver.requests);
   listed.push({approver,rows});
  }
  if(!read.page.hasNext)break;
  at={after:read.page.rows.at(-1)!.employmentId};
 }
 expect(listed).toHaveLength(totals!.approvers);
 expect(new Set(listed.flatMap(g=>g.rows.map(r=>r.correctionId))).size).toBe(totals!.requests);
 return{...totals!,listed};
}
const pairs=(listed:{approver:OnBehalfApprover;rows:OnBehalfRequest[]}[])=>listed.flatMap(g=>g.rows.map(r=>`${r.correctionId} ${g.approver.employmentId} ${r.stageIndex} ${r.slot}`)).sort();
/** The database's own answer, one request and one employee at a time, over the requests this caller may read. */
async function authority(who:SessionContext,companies?:string[]){
 const rows=await withTenant(who,tx=>tx.execute<{line:string}>(sql`select concat_ws(' ',x.correction_id,x.approver,x.current_stage,x.slot) as line from (
   select w.correction_id,w.current_stage,w.company_id,a.id as approver,app.attendance_workflow_on_behalf_slot(w.correction_id,a.id::uuid)->>'slot' as slot
   from attendance_workflow_request w join attendance_correction c on c.id=w.correction_id cross join unnest(string_to_array(${[...everyone()].join(',')},',')) a(id)) x where x.slot is not null
    and (${companies===undefined} or x.company_id::text=any(string_to_array(${(companies??[]).join(',')},',')))`));
 return rows.map(r=>r.line).sort();
}
const everyone=()=>[hrBase,hrGroup,hrOther,manager,top,plain,ana,ben,cho,dev,eve,leaver,starter,report1,report2,outsider,elsewhere].map(p=>p.id);
const labelsFor=(listed:{approver:OnBehalfApprover;rows:OnBehalfRequest[]}[],who:Person)=>{
 const names=new Map([...ids].map(([label,id])=>[id,label]));
 return (listed.find(g=>g.approver.employmentId===who.id)?.rows??[]).map(r=>names.get(r.correctionId)!).sort();
};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Other Company Sdn Bhd'}).returning({id:schema.company.id});otherCompany=other.id;
 hrBase=await person('Fictional Company HR',{role:'hr_admin',roleCompany:b.companyId});hrGroup=await person('Fictional Group HR',{role:'hr_admin'});
 hrOther=await person('Fictional Other HR',{role:'hr_admin',roleCompany:otherCompany,company:otherCompany});
 manager=await person('Fictional Manager Mona',{role:'manager'});top=await person('Fictional Head Tara',{role:'manager'});plain=await person('Fictional Employee Paul');
 ana=await person('Fictional Ana Lim');ben=await person('Fictional Ben Lee');cho=await person('Fictional Cho Wong');dev=await person('Fictional Dev Raj');
 eve=await person('Fictional Eve Other',{company:otherCompany});
 leaver=await person('Fictional Leaver',{terminatedOn:addDaysIso(today,-10)});starter=await person('Fictional Later Starter',{hiredOn:addDaysIso(today,40)});
 report1=await person('Fictional Report One');report2=await person('Fictional Report Two');outsider=await person('Fictional Outside Applicant');elsewhere=await person('Fictional Applicant Elsewhere',{company:otherCompany});
 // Tara > Mona > Ana, Ben, Report One, Report Two. Cho and Dev stand outside both lines.
 await owner.db.insert(schema.reportingLine).values([[manager,top],[ana,manager],[ben,manager],[report1,manager],[report2,manager]].map(([below,above])=>({tenantId:b.tenantId,subordinateEmploymentId:below.id,
  managerEmploymentId:above.id,lineType:'administrative' as const,validFrom:'2020-01-01'})));
 const specs:Spec[]=[];
 const three=(source:boolean)=>[asked(ana,'0:0',0),asked(cho,'0:1',source?0:0),asked(ben,'0:2',source?1:0),asked(dev,'0:3',source?2:0)];
 // Every mode of both routing versions, undecided and part-decided, for an applicant in Mona's line and one outside it.
 for(const subject of [report1,outsider])for(const [routing,mode,source] of [[3,'sequential',false],[3,'any_one',false],[3,'all_required',false],[4,'sequential',false],[4,'any_one',false],[4,'all_required',false],[4,'any_one',true],[4,'all_required',true]] as const){
  const stages:Stage[]=[{mode,...(source?{sequentialSources:true}:{}),approvers:three(source)},{mode:'any_one',approvers:[asked(ben,'1:0'),hrSlot('1:1')]}];
  const name=`${subject===report1?'in line':'outside'} v${routing} ${mode}${source?' by source':''}`;
  specs.push({label:`${name}: undecided`,subject,routing,stages},
   {label:`${name}: Ana approved`,subject,routing,stages,decisions:[{slot:'0:0',decision:'approved',by:ana}]},
   {label:`${name}: Ana and Cho approved`,subject,routing,stages,decisions:[{slot:'0:0',decision:'approved',by:ana},{slot:'0:1',decision:'approved',by:cho}]},
   {label:`${name}: Ana, Cho and Ben approved`,subject,routing,stages,decisions:[{slot:'0:0',decision:'approved',by:ana},{slot:'0:1',decision:'approved',by:cho},{slot:'0:2',decision:'approved',by:ben}]},
   {label:`${name}: Cho rejected`,subject,routing,stages,decisions:[{slot:'0:1',decision:'rejected',by:cho}]},
   {label:`${name}: HR approved instead`,subject,routing,stages,decisions:[{slot:'0:hr',decision:'approved',by:hrOther}]},
   {label:`${name}: at the second level`,subject,routing,stages,stage:1,decisions:[{slot:'0:0',decision:'approved',by:ana,stage:0}],completed:{stage:0,by:ana}});
 }
 const one=(...approvers:Record<string,unknown>[]):Stage[]=>[{mode:'any_one',approvers}];
 specs.push(
  {label:'handed to Dev',subject:report1,routing:4,stages:one(asked(ana,'0:0')),handed:[{slot:'0:0',to:asked(dev,'0:0')}]},
  {label:'handed twice, last to Ben',subject:report1,routing:4,stages:one(asked(ana,'0:0')),handed:[{slot:'0:0',to:asked(dev,'0:0')},{slot:'0:0',to:asked(ben,'0:0')}]},
  {label:'handed to HR administrators',subject:report1,routing:3,stages:one(asked(ana,'0:0')),handed:[{slot:'0:0',to:hrSlot('0:0')}]},
  {label:'one of two handed to HR administrators',subject:report1,routing:4,stages:one(asked(ana,'0:0'),asked(ben,'0:1')),handed:[{slot:'0:0',to:hrSlot('0:0')}]},
  {label:'only HR administrators asked',subject:report1,routing:4,stages:one(hrSlot('0:0'))},
  {label:'already approved',subject:report1,routing:4,stages:one(asked(ana,'0:0')),status:'approved'},
  {label:'cancelled',subject:report1,routing:4,stages:one(asked(ana,'0:0')),status:'cancelled'},
  {label:'every level passed',subject:report1,routing:4,stages:one(asked(ana,'0:0')),stage:1},
  {label:'the level is already complete',subject:report1,routing:4,stages:one(asked(ana,'0:0')),completed:{stage:0,by:ben}},
  {label:'the approver has left',subject:report1,routing:4,stages:one(asked(leaver,'0:0'),asked(ana,'0:1'))},
  {label:'the approver has not started',subject:report1,routing:4,stages:one(asked(starter,'0:0'))},
  {label:'the approver works in another company',subject:report1,routing:4,stages:one(asked(eve,'0:0'))},
  {label:'the approver is the company HR',subject:report1,routing:4,stages:one(asked(hrBase,'0:0'),asked(ana,'0:1'))},
  {label:'the approver is Mona herself',subject:report1,routing:4,stages:one(asked(manager,'0:0'))},
  {label:'the approver is the applicant',subject:ana,routing:4,stages:one(asked(ana,'0:0'),asked(ben,'0:1'))},
  {label:'about Mona',subject:manager,routing:4,stages:one(asked(ana,'0:0'),asked(top,'0:1'))},
  {label:'about the company HR',subject:hrBase,routing:4,stages:one(asked(ana,'0:0'))},
  {label:'filed by Mona',subject:report1,routing:4,stages:one(asked(ana,'0:0')),filedBy:manager},
  {label:'filed by the company HR',subject:report2,routing:4,stages:one(asked(ana,'0:0')),filedBy:hrBase},
  {label:'the company HR decided the first level',subject:report1,routing:4,stages:[...one(asked(ben,'0:0')),{mode:'any_one',approvers:[asked(ana,'1:0')]}],stage:1,decisions:[{slot:'0:0',decision:'approved',by:hrBase,stage:0}],completed:{stage:0,by:hrBase}},
  {label:'the same person asked twice',subject:report1,routing:4,stages:[{mode:'all_required',approvers:[asked(ana,'0:0'),asked(ana,'0:1')]}]},
  {label:'an applicant of the other company',subject:elsewhere,routing:4,stages:one(asked(eve,'0:0'),asked(ana,'0:1'))},
  // Routed in the first company for someone employed by the other one (5140), with and without HR as an alternative.
  {label:'routed here for the other company, HR may decide',subject:elsewhere,company:b.companyId,routing:4,stages:[{mode:'any_one',approvers:[asked(ana,'0:0'),hrSlot('0:1')]}]},
  {label:'routed here for the other company',subject:elsewhere,company:b.companyId,routing:4,stages:one(asked(ana,'0:0'))},
 );
 await insert(specs);
},300_000);
afterAll(closeAll);

describe('the list is the database\'s own answer, request by request',()=>{
 it.each([['HR of one company',()=>hrBase],['HR of the group',()=>hrGroup],['HR of the other company',()=>hrOther],['a manager',()=>manager],['a manager\'s manager',()=>top]] as const)('%s',async(_label,who)=>{
  const read=await everything(who().ctx),expected=await authority(who().ctx);
  expect(expected.length).toBeGreaterThan(0);
  expect(pairs(read!.listed)).toEqual(expected);
  // Never yourself, as approver or as applicant.
  expect(read!.listed.some(g=>g.approver.employmentId===who().id)).toBe(false);
 });
 it('a request handed to another person appears under that person, and one handed to HR administrators under nobody',async()=>{
  const {listed}=(await everything(hrBase.ctx))!;
  expect(labelsFor(listed,dev)).toContain('handed to Dev');
  expect(labelsFor(listed,ben)).toContain('handed twice, last to Ben');
  expect(labelsFor(listed,dev)).not.toContain('handed twice, last to Ben');
  for(const label of ['handed to Dev','handed twice, last to Ben','handed to HR administrators','one of two handed to HR administrators'])expect(labelsFor(listed,ana)).not.toContain(label);
  expect(labelsFor(listed,ben)).toContain('one of two handed to HR administrators');
  const id=ids.get('one of two handed to HR administrators');
  expect(listed.flatMap(g=>g.rows).find(r=>r.correctionId===id)!.alsoWaitingFor).toEqual([]);
 });
 it('a level in order lists only whose turn it is; everyone at once lists all; by source lists the source asked now',async()=>{
  const {listed}=(await everything(hrBase.ctx))!;
  const under=(label:string)=>[ana,cho,ben,dev].filter(p=>labelsFor(listed,p).includes(label)).map(p=>p.name.split(' ')[1]);
  expect(under('in line v4 sequential: undecided')).toEqual(['Ana']);
  expect(under('in line v4 sequential: Ana approved')).toEqual(['Cho']);
  expect(under('in line v4 all_required: undecided')).toEqual(['Ana','Cho','Ben','Dev']);
  expect(under('in line v4 all_required: Ana approved')).toEqual(['Cho','Ben','Dev']);
  expect(under('in line v4 any_one: Ana approved')).toEqual([]);
  expect(under('in line v4 any_one by source: undecided')).toEqual(['Ana','Cho']);
  expect(under('in line v4 any_one by source: Ana approved')).toEqual(['Ben']);
  expect(under('in line v4 all_required by source: Ana approved')).toEqual(['Cho']);
  expect(under('in line v4 all_required by source: Ana, Cho and Ben approved')).toEqual(['Dev']);
  expect(under('in line v4 all_required: Cho rejected')).toEqual([]);
 });
 it('names an approver and an applicant this caller cannot otherwise read, without the approver\'s Employee ID',async()=>{
  const {listed}=(await everything(hrBase.ctx))!;
  expect(listed.find(g=>g.approver.employmentId===eve.id)!.approver).toMatchObject({name:'Fictional Eve Other',employeeCode:null});
  const cross=listed.flatMap(g=>g.rows).find(r=>r.correctionId===ids.get('routed here for the other company, HR may decide'));
  expect(cross).toMatchObject({employee:'Fictional Applicant Elsewhere',employeeCode:elsewhere.code});
 });
 it('gives nothing to someone without the permission, and nothing once it is taken away',async()=>{
  expect(await attendanceOnBehalfPending(plain.ctx,{filters:{}})).toBeNull();
  const [off]=await owner.db.insert(schema.payrollPermissionGrant).values({tenantId:b.tenantId,permissionKey:'attendance.approve_on_behalf',role:'manager',allowed:false,companyId:null}).returning({id:schema.payrollPermissionGrant.id});
  try{expect(await attendanceOnBehalfPending(manager.ctx,{filters:{}})).toBeNull();}
  finally{await owner.db.delete(schema.payrollPermissionGrant).where(eq(schema.payrollPermissionGrant.id,off.id));}
  // Taken away for one company: that company's requests go, the other company's stay.
  const [one]=await owner.db.insert(schema.payrollPermissionGrant).values({tenantId:b.tenantId,permissionKey:'attendance.approve_on_behalf',role:'hr_admin',allowed:false,companyId:b.companyId}).returning({id:schema.payrollPermissionGrant.id});
  try{
   const read=await everything(hrGroup.ctx);
   expect(pairs(read!.listed)).toEqual(await authority(hrGroup.ctx,[otherCompany]));
   expect(read!.requests).toBe(1);
  }finally{await owner.db.delete(schema.payrollPermissionGrant).where(eq(schema.payrollPermissionGrant.id,one.id));}
 });
});

describe('what a row says',()=>{
 let extra:Person,also:Person,application:string;
 beforeAll(async()=>{
  extra=await person('Fictional Zaid Rows');also=await person('Fictional Yana Rows');
  const [filed]=await owner.db.insert(schema.overtimeApplication).values({tenantId:b.tenantId,employmentId:report2.id,fromDate:'2026-10-01',toDate:'2026-10-02',reason:'Fictional overtime for two dates',submittedByUserId:report2.userId!}).returning({id:schema.overtimeApplication.id});
  application=filed.id;
  const stages:Stage[]=[{mode:'any_one',approvers:[asked(extra,'0:0'),asked(also,'0:1')]},{mode:'any_one',approvers:[hrSlot('1:0')]}];
  await insert([
   {label:'row: long wait, both asked',subject:report2,routing:4,stages,filedDaysAgo:12,reachedDaysAgo:8,filedBy:dev},
   {label:'row: overtime for two dates, first',subject:report2,routing:4,stages:[{mode:'any_one',approvers:[asked(extra,'0:0')]}],type:'self_overtime',filedDaysAgo:5,application},
   {label:'row: overtime for two dates, second',subject:report2,routing:4,stages:[{mode:'any_one',approvers:[asked(extra,'0:0')]}],type:'self_overtime',filedDaysAgo:5,reachedDaysAgo:3,application},
   {label:'row: before the clock was recorded',subject:report1,routing:3,stages:[{mode:'sequential',approvers:[asked(extra,'0:0')]}],filedDaysAgo:20,reachedDaysAgo:null},
  ]);
 },60_000);
 const open=async(filters:OnBehalfFilters={})=>(await attendanceOnBehalfPending(hrBase.ctx,{filters,open:extra.id}))!;
 const labels=async(filters:OnBehalfFilters)=>{const names=new Map([...ids].map(([label,id])=>[id,label]));return((await open(filters)).opened?.rows??[]).map(r=>names.get(r.correctionId)!.replace('row: ',''));};

 it('longest waiting first, by the day the current level was reached',async()=>{
  const {opened}=await open();
  expect(opened!.approver).toMatchObject({employmentId:extra.id,name:'Fictional Zaid Rows',employeeCode:extra.code,requests:4,waitedDays:20});
  expect(await labels({})).toEqual(['before the clock was recorded','long wait, both asked','overtime for two dates, first','overtime for two dates, second']);
  expect(opened!.rows[0]).toMatchObject({pendingSince:null,submittedAt:noon(20),steps:1,submittedByName:null,alsoWaitingFor:[],applicationDates:null});
  expect(opened!.rows[1]).toMatchObject({employee:'Fictional Report Two',employeeCode:report2.code,applicationType:'irregularity',requestKind:'incomplete_entry',requestedOtMinutes:null,stageIndex:0,slot:'0:0',steps:2,
   submittedByName:'Fictional Dev Raj',submittedAt:noon(12),pendingSince:noon(8),alsoWaitingFor:['Fictional Yana Rows']});
  expect(opened!.rows[2]).toMatchObject({applicationType:'self_overtime',requestKind:'self_overtime',requestedOtMinutes:150,applicationDates:2});
 });
 it('counts a request asked of two approvers once, and says so',async()=>{
  const read=(await attendanceOnBehalfPending(hrBase.ctx,{filters:{employee:report2.code,waiting:7}}))!;
  expect(read.page.rows.map(r=>[r.name,r.requests,r.waitedDays])).toEqual([['Fictional Yana Rows',1,8],['Fictional Zaid Rows',1,8]]);
  expect(read).toMatchObject({approvers:2,requests:1,shared:{requests:1,most:2}});
 });
 it('narrows by request type, submission date, waiting time, employee and approver',async()=>{
  expect(await labels({type:'self_overtime'})).toEqual(['overtime for two dates, first','overtime for two dates, second']);
  expect(await labels({from:addDaysIso(today,-12),to:addDaysIso(today,-5)})).toEqual(['long wait, both asked','overtime for two dates, first','overtime for two dates, second']);
  expect(await labels({to:addDaysIso(today,-13)})).toEqual(['before the clock was recorded']);
  expect(await labels({waiting:3})).toHaveLength(4);
  expect(await labels({waiting:7})).toEqual(['before the clock was recorded','long wait, both asked']);
  expect(await labels({waiting:14})).toEqual(['before the clock was recorded']);
  expect(await labels({waiting:30})).toEqual([]);
  expect((await open({waiting:30})).opened).toBeNull();
  expect(await labels({employee:'report one'})).toEqual(['before the clock was recorded']);
  expect(await labels({employee:report2.code.replace('-','')})).toHaveLength(3);
  expect((await attendanceOnBehalfPending(hrBase.ctx,{filters:{approver:'zaid'}}))!.page.rows.map(r=>r.employmentId)).toEqual([extra.id]);
  expect((await attendanceOnBehalfPending(hrBase.ctx,{filters:{approver:also.code}}))!.page.rows.map(r=>r.employmentId)).toEqual([also.id]);
  expect(await attendanceOnBehalfPending(hrBase.ctx,{filters:{approver:'100%'}})).toMatchObject({approvers:0,requests:0,shared:{requests:0,most:0},page:{rows:[],hasPrev:false,hasNext:false},opened:null});
 });
 it('an approver of another company is found by the name shown',async()=>{
  expect((await attendanceOnBehalfPending(hrBase.ctx,{filters:{approver:'eve other'}}))!.page.rows.map(r=>r.employmentId)).toEqual([eve.id]);
 });
});

describe('paging',()=>{
 const many:Person[]=[];
 beforeAll(async()=>{
  for(let i=0;i<ON_BEHALF_APPROVERS_PER_PAGE+3;i++)many.push(await person(`Fictional Paged ${String(i).padStart(2,'0')}`,{login:false}));
  await insert([
   ...many.map((approver,i):Spec=>({label:`paged ${i}`,subject:outsider,routing:4,stages:[{mode:'any_one',approvers:[asked(approver,'0:0')]}],filedDaysAgo:300-i,date:addDaysIso('2024-01-01',i)})),
   ...Array.from({length:ON_BEHALF_REQUESTS_PER_PAGE+2},(_,i):Spec=>({label:`long list ${i}`,subject:outsider,routing:4,stages:[{mode:'any_one',approvers:[asked(many[0],'0:0')]}],filedDaysAgo:290-i,date:addDaysIso('2024-06-01',i)})),
  ]);
 },120_000);
 const filters:OnBehalfFilters={approver:'fictional paged'};
 it('approvers: forward, back, and the opened one is there on every page',async()=>{
  const first=(await attendanceOnBehalfPending(hrBase.ctx,{filters}))!;
  expect(first.approvers).toBe(ON_BEHALF_APPROVERS_PER_PAGE+3);
  expect(first.page.rows.map(r=>r.employmentId)).toEqual(many.slice(0,ON_BEHALF_APPROVERS_PER_PAGE).map(p=>p.id));
  expect(first.page).toMatchObject({hasPrev:false,hasNext:true});
  const second=(await attendanceOnBehalfPending(hrBase.ctx,{filters,approvers:{after:first.page.rows.at(-1)!.employmentId},open:many[0].id}))!;
  expect(second.page.rows.map(r=>r.employmentId)).toEqual(many.slice(ON_BEHALF_APPROVERS_PER_PAGE).map(p=>p.id));
  expect(second.page).toMatchObject({hasPrev:true,hasNext:false});
  expect(second.opened!.approver.employmentId).toBe(many[0].id);
  const back=(await attendanceOnBehalfPending(hrBase.ctx,{filters,approvers:{before:second.page.rows[0].employmentId}}))!;
  expect(back.page.rows).toEqual(first.page.rows);
  expect(back.page).toMatchObject({hasPrev:false,hasNext:true});
 });
 it('an anchor that has left the list, or stands at its end, opens the first page and never an empty one',async()=>{
  const first=(await attendanceOnBehalfPending(hrBase.ctx,{filters}))!.page;
  for(const approvers of [{after:randomUUID()},{before:randomUUID()},{after:many.at(-1)!.id},{before:many[0].id}])
   expect((await attendanceOnBehalfPending(hrBase.ctx,{filters,approvers}))!.page).toEqual(first);
 });
 it('an approver\'s own list pages by itself',async()=>{
  const first=(await attendanceOnBehalfPending(hrBase.ctx,{filters,open:many[0].id}))!.opened!;
  expect(first.approver.requests).toBe(ON_BEHALF_REQUESTS_PER_PAGE+3);
  expect(first.rows).toHaveLength(ON_BEHALF_REQUESTS_PER_PAGE);expect(first).toMatchObject({hasPrev:false,hasNext:true});
  const second=(await attendanceOnBehalfPending(hrBase.ctx,{filters,open:many[0].id,requests:{after:first.rows.at(-1)!.correctionId}}))!.opened!;
  expect(second.rows).toHaveLength(3);expect(second).toMatchObject({hasPrev:true,hasNext:false});
  const back=(await attendanceOnBehalfPending(hrBase.ctx,{filters,open:many[0].id,requests:{before:second.rows[0].correctionId}}))!.opened!;
  expect(back.rows).toEqual(first.rows);
 });
});
