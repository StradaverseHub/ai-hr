/** Boards e19d105a (Data Centre), 112d05a0 (PIP and ER decided before release) and 5cbc73b6 (Matrices): behaviour on
 *  real database fixtures (migration 7970). Fictional people only.
 *  - the cycle Data check selects no pay value; each blocker type is found from its own independent gap (probation not
 *    flagged; a duplicate is listed, never merged);
 *  - the eligibility tags mirror the engine's increment and bonus reasons one to one;
 *  - a PBP sees only released companies they hold the seat for, without confidential, unvalidated or own records;
 *  - Certify is refused with blockers, succeeds without, ticks readiness D07 and is cleared by a data change or refresh;
 *  - the release gate counts a review's blockers; Group Rewards records PIP / ER decisions (Company CEO refused, reason
 *    and PBP required, released review refused) with an audit event that carries no reason text;
 *  - the merit matrix and salary overrides save, validate and log. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {calculateRewards} from '../packs/rewards/engine';
import {defaultPolicy,emptyFacts,emptyRecommendation,factsSchema,type RewardEntry} from '../packs/rewards/model';
import {REWARD_BONUS_REASON_TEXT,REWARD_INCREMENT_REASON_TEXT,RewardDataCheckError,certifyRewardDataCheck,rewardCycleDataCheck} from '../packs/rewards/data-check';
import {recordRewardCaseDecision,saveRewardEntry,getRewardUnit} from '../packs/rewards/service';
import {rewardCycleReadiness} from '../packs/rewards/readiness';
import {rewardMatricesView,saveRewardMeritMatrix,saveRewardSalaryOverride} from '../packs/rewards/libraries';
import {DEFAULT_MERIT_MATRIX} from '../packs/rewards/matrices-model';

type Actor={userId:string;personId:string;employmentId:string;ctx:SessionContext};
let b:Base,gr:Actor,pbp:Actor,ceo:Actor,cycleId:string,unitA:string,unitB:string,companyB:string;
const staff:Actor[]=[];
const year=2026,snapshot='2026-10-31';
const raw=<T,>(fn:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<T>)=>owner.db.transaction(async tx=>{
 await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true)`);return fn(tx);});
async function actor(name:string,dob:string|null=null):Promise<Actor>{
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:randomUUID()+'@data-centre.test'},companyId:b.companyId,departmentId:b.deptA,costCenterId:b.costCenterId,
  employmentType:'full_time',employeeCode:'DC-'+randomUUID().slice(0,8),hiredOn:'2024-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 await owner.db.execute(sql`update employment set org_branch='Fictional Kuala Lumpur',confirmation_date='2024-04-01' where id=${hired.employmentId}::uuid`);
 if(dob)await owner.db.execute(sql`update person set date_of_birth=${dob}::date where id=${hired.personId}::uuid`);
 return{userId,personId:hired.personId,employmentId:hired.employmentId,ctx:{...adminCtx(b),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]}};
}
const source=(a:Actor,name:string,gradeId:string)=>({employmentId:a.employmentId,personId:a.personId,compensationId:randomUUID(),employeeCode:'DC',name,grade:'12',gradeId,
 basicCents:450000,currency:'MYR',payMode:'monthly',hiredOn:'2024-01-01',confirmedOn:'2024-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null});
const entrySet=(i:number,path:string,value:unknown)=>raw(tx=>tx.execute(sql`update reward_entry set ${sql.raw(path.split('.')[0])}=jsonb_set(${sql.raw(path.split('.')[0])},${`{${path.split('.')[1]}}`}::text[],${JSON.stringify(value)}::jsonb)
 where employment_id=${staff[i].employmentId}::uuid`));
const read=async(ctx:SessionContext=gr.ctx,p:Parameters<typeof rewardCycleDataCheck>[1]={})=>(await rewardCycleDataCheck(ctx,{cycleId,...p}))!;
const blockers=async()=>(await read()).blockers.map(x=>[x.name,x.code]).sort();
let gradeId:string;

beforeAll(migrateTestDb);afterAll(closeAll);
beforeAll(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 gr=await actor('Fictional Group Rewards lead');pbp=await actor('Fictional PBP');ceo=await actor('Fictional Company CEO');
 staff.push(await actor('Fictional Aisyah One','1990-01-01'),await actor('Fictional Ravi Two','1991-02-02'),await actor('Fictional Mei Three','1992-03-03'),await actor('Fictional Tan Four','1993-04-04'));
 await raw(async tx=>{
  const [grade]=await tx.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Fictional grade 12'}).returning();gradeId=grade.id;
  await tx.insert(schema.profileOption).values({tenantId:b.tenantId,category:'branch',value:'Fictional Kuala Lumpur',label:'Fictional Kuala Lumpur'});
  await tx.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${gr.userId}::uuid,'gr','2000-01-01',${b.adminUserId}::uuid,'Fictional whole-group Group Rewards editor')`);
  const [company]=await tx.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Data Second Sdn Bhd'}).returning();companyB=company.id;
  const [buA]=await tx.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'DC-A',name:'Fictional unit A'}).returning();
  const [buB]=await tx.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:companyB,code:'DC-B',name:'Fictional unit B'}).returning();
  const [cycle]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2026 data check',year,createdBy:gr.userId}).returning();cycleId=cycle.id;
  const policy={...defaultPolicy(year),ranges:{'12':[300000,400000,500000] as [number,number,number]}};
  const units=await tx.insert(schema.rewardUnit).values([{tenantId:b.tenantId,cycleId,companyId:b.companyId,businessUnitId:buA.id,policy,snapshotDate:snapshot,createdBy:gr.userId},
   {tenantId:b.tenantId,cycleId,companyId:companyB,businessUnitId:buB.id,policy,snapshotDate:snapshot,createdBy:gr.userId}]).returning({id:schema.rewardUnit.id});
  unitA=units[0].id;unitB=units[1].id;
  // Unit B is a review already open to its Company CEO (a legacy release), so its PBP seat is in the audience.
  await tx.execute(sql`update reward_unit set preparation_required=false where id=${unitB}::uuid`);
  await tx.insert(schema.rewardMember).values([{unitId:unitA,userId:gr.userId,role:'gr' as const},{unitId:unitB,userId:gr.userId,role:'gr' as const},
   {unitId:unitA,userId:pbp.userId,role:'pbp' as const},{unitId:unitB,userId:pbp.userId,role:'pbp' as const},{unitId:unitA,userId:ceo.userId,role:'bu' as const}].map(m=>({tenantId:b.tenantId,...m})));
  await tx.insert(schema.rewardEntry).values(staff.map((s,i)=>({tenantId:b.tenantId,unitId:i<2?unitA:unitB,employmentId:s.employmentId,source:source(s,`Fictional person ${i}`,gradeId) as never,
   facts:{...emptyFacts(),talent:'STAR' as const,performance:'ME' as const,reviewed:true},recommendation:emptyRecommendation()})));
  await tx.insert(schema.rewardGovernance).values([unitA,unitB].map(unitId=>({tenantId:b.tenantId,unitId,state:{version:1,inputs:null,selection:null,exemption:null,awards:{},previousPools:null,
   preparation:{version:1,state:'preparing',expectedRelease:null,steps:{}}} as never})));
 });
},240_000);

describe('e19d105a cycle Data check',()=>{
 it('reads the cycle in one projection with no pay value and no blockers on clean data',async()=>{
  const data=await read();
  expect(data.canAct).toBe(true);expect(data.cycleId).toBe(cycleId);
  expect(data.companies.map(c=>[c.businessUnit,c.headcount,c.blockers,c.opened])).toEqual([['Fictional unit A',2,0,false],['Fictional unit B',2,0,true]]);
  expect(data.tiles).toMatchObject({people:4,incrementEligible:4,bonusEligible:4,blockers:0,flagged:0});
  expect(data.blockers).toEqual([]);
  const text=JSON.stringify(data);
  for(const forbidden of ['basicCents','450000','compensationId','recommendation','bonusCents','meritBp','"currency"'])expect(text,forbidden).not.toContain(forbidden);
  expect(data.certification).toMatchObject({blockers:0,certified:false});
 });
 it('finds each blocker type from its own gap, never flags probation and never merges a duplicate',async()=>{
  const gap=async(expected:[string,string][],apply:()=>Promise<unknown>,undo:()=>Promise<unknown>)=>{await apply();expect(await blockers()).toEqual(expected.sort());await undo();expect(await blockers()).toEqual([]);};
  const p0='Fictional person 0';
  await gap([[p0,'grade']],()=>entrySet(0,'source.grade',''),()=>entrySet(0,'source.grade','12'));
  await gap([[p0,'basic']],()=>entrySet(0,'source.basicCents',0),()=>entrySet(0,'source.basicCents',450000));
  await gap([[p0,'hire']],()=>entrySet(0,'source.hiredOn',''),()=>entrySet(0,'source.hiredOn','2024-01-01'));
  await gap([[p0,'confirmation']],()=>entrySet(0,'source.confirmedOn',null),()=>entrySet(0,'source.confirmedOn','2024-04-01'));
  // Still within probation on the snapshot date: no confirmation date is expected yet.
  await raw(tx=>tx.execute(sql`update employment set probation_end_date='2026-12-31' where id=${staff[0].employmentId}::uuid`));
  await entrySet(0,'source.confirmedOn',null);expect(await blockers()).toEqual([]);await entrySet(0,'source.confirmedOn','2024-04-01');
  await gap([[p0,'costCentre']],()=>raw(tx=>tx.execute(sql`update assignment set cost_center_id=null where employment_id=${staff[0].employmentId}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update assignment set cost_center_id=${b.costCenterId}::uuid where employment_id=${staff[0].employmentId}::uuid`)));
  // assignment.department_id is NOT NULL in Employee Core, so a missing department cannot be produced; the check stays as a guard.
  await gap([[p0,'branch']],()=>raw(tx=>tx.execute(sql`update employment set org_branch=null where id=${staff[0].employmentId}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update employment set org_branch='Fictional Kuala Lumpur' where id=${staff[0].employmentId}::uuid`)));
  await gap([[p0,'branchCode']],()=>raw(tx=>tx.execute(sql`update employment set org_branch='Fictional KL9' where id=${staff[0].employmentId}::uuid`)),
   ()=>raw(tx=>tx.execute(sql`update employment set org_branch='Fictional Kuala Lumpur' where id=${staff[0].employmentId}::uuid`)));
  await gap([['Fictional person 0','departmentCode'],['Fictional person 1','departmentCode'],['Fictional person 2','departmentCode'],['Fictional person 3','departmentCode']],
   ()=>raw(tx=>tx.execute(sql`update department set archived_at=now() where id=${b.deptA}::uuid`)),()=>raw(tx=>tx.execute(sql`update department set archived_at=null where id=${b.deptA}::uuid`)));
  await gap([['Fictional person 0','gradeCode'],['Fictional person 1','gradeCode'],['Fictional person 2','gradeCode'],['Fictional person 3','gradeCode']],
   ()=>raw(tx=>tx.execute(sql`update job_grade set archived_at=now() where id=${gradeId}::uuid`)),()=>raw(tx=>tx.execute(sql`update job_grade set archived_at=null where id=${gradeId}::uuid`)));
  // Two people with the same name and date of birth, in different companies: both listed, neither merged.
  const before=(await owner.db.execute(sql`select count(*)::int as n from reward_entry where unit_id in (${unitA}::uuid,${unitB}::uuid)`))[0].n;
  await gap([['Fictional person 0','duplicate'],['Fictional person 3','duplicate']],
   ()=>raw(tx=>tx.execute(sql`update person set full_name='Fictional Lim Wei Jie',date_of_birth='1990-01-01' where id in (${staff[0].personId}::uuid,${staff[3].personId}::uuid)`)),
   ()=>raw(tx=>tx.execute(sql`update person set full_name=case when id=${staff[0].personId}::uuid then 'Fictional Aisyah One' else 'Fictional Tan Four' end,date_of_birth=case when id=${staff[0].personId}::uuid then '1990-01-01'::date else '1993-04-04'::date end where id in (${staff[0].personId}::uuid,${staff[3].personId}::uuid)`)));
  expect((await owner.db.execute(sql`select count(*)::int as n from reward_entry where unit_id in (${unitA}::uuid,${unitB}::uuid)`))[0].n).toBe(before);
  await gap([[p0,'case']],()=>entrySet(0,'facts.pipCase',true),()=>entrySet(0,'facts.pipCase',false));
 },120_000);
 it('tags eligibility with exactly the engine reasons',async()=>{
  const variants:[number,string,unknown][]=[[0,'source.notice',true],[1,'facts.talent','IMPRO'],[2,'source.hiredOn','2026-11-01'],[3,'facts.performance',null]];
  for(const [i,path,value] of variants)await entrySet(i,path,value);
  await entrySet(0,'facts.erCase',true);
  const data=await read();
  const rows=await owner.db.execute<{id:string;source:RewardEntry['source'];facts:RewardEntry['facts'];recommendation:RewardEntry['recommendation'];unit_id:string}>(sql`select id,source,facts,recommendation,unit_id from reward_entry where unit_id in (${unitA}::uuid,${unitB}::uuid)`);
  const policy={...defaultPolicy(year),ranges:{'12':[300000,400000,500000] as [number,number,number]}};
  const engine=calculateRewards(rows.map(r=>({id:r.id,source:r.source,facts:r.facts,recommendation:r.recommendation})),policy);
  for(const e of engine.rows){
   const row=data.rows.find(r=>r.entryId===e.id)!;
   expect(row.incrementReason?REWARD_INCREMENT_REASON_TEXT[row.incrementReason]:'',e.source.name).toBe(e.incrementReason);
   expect(row.bonusReason?REWARD_BONUS_REASON_TEXT[row.bonusReason]:'',e.source.name).toBe(e.bonusReason);
  }
  expect(data.rows.map(r=>r.incrementReason).sort()).toEqual(['joined','nil','notice',null].sort());
  for(const [i,path] of variants.map(v=>[v[0],v[1]] as const))await entrySet(i,path,path==='source.notice'?false:path==='facts.talent'?'STAR':path==='source.hiredOn'?'2024-01-01':'ME');
  await entrySet(0,'facts.erCase',false);
 });
 it('shows a PBP only released companies they hold, without confidential, unvalidated or own records, and no certification',async()=>{
  await entrySet(3,'facts.confidentiality','bg');
  const view=await read(pbp.ctx);
  expect(view.canAct).toBe(false);expect(view.digest).toBeNull();expect(view.certification).toBeNull();
  expect(view.companies.map(c=>c.company)).toEqual(['Fictional Data Second Sdn Bhd']);
  expect(view.rows.map(r=>r.name)).toEqual(['Fictional person 2']);
  await entrySet(3,'facts.confidentiality','standard');await entrySet(2,'facts.reviewed',false);
  expect((await read(pbp.ctx)).rows.map(r=>r.name)).toEqual(['Fictional person 3']);
  await entrySet(2,'facts.reviewed',true);
  // The Company CEO and anyone without a PBP or Group Rewards seat get nothing.
  expect(await rewardCycleDataCheck(ceo.ctx,{cycleId})).toBeNull();
 });
});

describe('e19d105a certification, readiness D07 and the release gate',()=>{
 it('refuses Certify with blockers, certifies without, ticks D07 and clears on a data change',async()=>{
  const d07=async()=>(await rewardCycleReadiness(gr.ctx,cycleId)).value!.checks.D07;
  await entrySet(1,'facts.pipCase',true);
  let data=await read();expect(data.certification!.blockers).toBe(1);
  await expect(certifyRewardDataCheck(gr.ctx,{cycleId,digest:data.digest!})).rejects.toMatchObject({code:'blockers'});
  expect(await d07()).toMatchObject({status:'issue',messages:[{key:'D07.blockers',values:{count:1}}]});
  const blocked=await withTenant(gr.ctx,tx=>tx.execute<{n:number|null}>(sql`select app.reward_unit_data_blockers(${unitA}::uuid) as n`));expect(blocked[0].n).toBe(1);
  expect((await withTenant(pbp.ctx,tx=>tx.execute<{n:number|null}>(sql`select app.reward_unit_data_blockers(${unitB}::uuid) as n`)))[0].n).toBeNull();
  await entrySet(1,'facts.pipCase',false);
  data=await read();
  await expect(certifyRewardDataCheck(gr.ctx,{cycleId,digest:'0'.repeat(32)})).rejects.toBeInstanceOf(RewardDataCheckError);
  expect(await d07()).toMatchObject({status:'issue',messages:[{key:'D07.uncertified'}]});
  expect(await certifyRewardDataCheck(gr.ctx,{cycleId,digest:data.digest!})).toEqual({certified:true});
  expect(await certifyRewardDataCheck(gr.ctx,{cycleId,digest:data.digest!})).toEqual({certified:false});
  expect(await d07()).toEqual({status:'ok',count:0,messages:[{key:'D07.certified'}]});
  expect((await read()).certification).toMatchObject({certified:true,certifiedByName:'Fictional Group Rewards lead'});
  await expect(certifyRewardDataCheck(pbp.ctx,{cycleId,digest:data.digest!})).rejects.toMatchObject({code:'forbidden'});
  // A data change after certifying clears it; an applied refresh clears it too.
  await entrySet(1,'facts.segment','Sales');
  expect((await read()).certification).toMatchObject({certified:false,cleared:'data-changed'});
  await entrySet(1,'facts.segment','');
  expect((await read()).certification!.certified).toBe(true);
  await withTenant(gr.ctx,tx=>tx.execute(sql`select app.reward_data_certification_clear(${cycleId}::uuid)`));
  expect((await read()).certification).toMatchObject({certified:false,cleared:'refresh'});
  const log=await owner.db.execute<{area:string;item_label:string}>(sql`select area,item_label from reward_config_change where tenant_id=${b.tenantId}::uuid and item_id=${cycleId}::uuid`);
  expect(log.map(r=>r.item_label)).toEqual(['Data check certified · Fictional 2026 data check']);
 });
});

describe('112d05a0 PIP and ER decided by Group Rewards before release',()=>{
 it('records the decision with the PBP, refuses the Company CEO, short reasons, a missing PBP and a released review',async()=>{
  await entrySet(0,'facts.pipCase',true);await entrySet(0,'facts.erCase',true);
  const [entry]=await owner.db.execute<{id:string}>(sql`select id from reward_entry where employment_id=${staff[0].employmentId}::uuid`);
  const revision=async(unit=unitA)=>(await owner.db.execute<{revision:number}>(sql`select revision from reward_unit where id=${unit}::uuid`))[0].revision;
  const base={unitId:unitA,entryId:entry.id,reason:'Agreed with the PBP after the calibration review'};
  await expect(recordRewardCaseDecision(ceo.ctx,{...base,revision:await revision(),decision:{field:'pip',outcome:'lift'},agreedWithUserId:pbp.userId})).rejects.toThrow();
  await expect(recordRewardCaseDecision(gr.ctx,{...base,reason:'too short',revision:await revision(),decision:{field:'pip',outcome:'lift'},agreedWithUserId:pbp.userId})).rejects.toThrow();
  await expect(recordRewardCaseDecision(gr.ctx,{...base,revision:await revision(),decision:{field:'pip',outcome:'lift'}})).rejects.toThrow(/PBP/);
  await expect(recordRewardCaseDecision(gr.ctx,{...base,revision:await revision(),decision:{field:'pip',outcome:'lift'},agreedWithUserId:ceo.userId})).rejects.toThrow(/PBP of this company/);
  await recordRewardCaseDecision(gr.ctx,{...base,revision:await revision(),decision:{field:'pip',outcome:'confirm'},agreedWithUserId:pbp.userId});
  expect((await blockers())).toEqual([['Fictional person 0','case']]);
  await recordRewardCaseDecision(gr.ctx,{...base,revision:await revision(),decision:{field:'er',outcome:'out'},agreedWithName:'Fictional typed PBP'});
  expect(await blockers()).toEqual([]);
  const [stored]=await owner.db.execute<{facts:unknown}>(sql`select facts from reward_entry where id=${entry.id}::uuid`);
  const facts=factsSchema.parse(stored.facts);
  expect(facts).toMatchObject({pipDecision:'confirm',erDecision:'out',caseDecidedBy:gr.userId,caseAgreedWithName:'Fictional typed PBP',caseReason:base.reason});
  const row=(await read()).rows.find(r=>r.entryId===entry.id)!;
  expect(row.case).toMatchObject({pipDecision:'confirm',erDecision:'out',decidedByName:'Fictional Group Rewards lead',agreedWith:'Fictional typed PBP'});
  expect([row.incrementReason,row.bonusReason]).toEqual(['erCase','erCase']);
  const events=await owner.db.execute<{payload:Record<string,unknown>}>(sql`select payload from domain_event where tenant_id=${b.tenantId}::uuid and event_type like '%case-decided' order by occurred_at`);
  expect(events.map(e=>[e.payload.field,e.payload.after])).toEqual([['pip','confirm'],['er','out']]);
  expect(JSON.stringify(events.map(e=>e.payload))).not.toContain('calibration review');
  // The Company CEO path through the review form is closed too.
  const view=await getRewardUnit(gr.ctx,unitA),own=view.rows.find(r=>r.id===entry.id)!;
  await raw(tx=>tx.execute(sql`update reward_unit set preparation_required=false where id=${unitA}::uuid`));
  await expect(saveRewardEntry(ceo.ctx,unitA,await revision(),entry.id,own.recommendation,{...own.facts,pipDecision:'lift'})).rejects.toThrow();
  // A review already open to its Company CEO: reopen it to change a decision.
  await expect(recordRewardCaseDecision(gr.ctx,{...base,revision:await revision(),decision:{field:'pip',outcome:'lift'},agreedWithUserId:pbp.userId})).rejects.toThrow(/Reopen the company/);
  await raw(tx=>tx.execute(sql`update reward_unit set preparation_required=true where id=${unitA}::uuid`));
  await entrySet(0,'facts.pipCase',false);await entrySet(0,'facts.erCase',false);
 });
});

describe('5cbc73b6 Matrices: merit matrix and salary overrides',()=>{
 it('saves, validates, resets and logs the group merit matrix and a company override',async()=>{
  const before=await rewardMatricesView(gr.ctx,year);
  expect(before?.merit).toMatchObject({matrix:DEFAULT_MERIT_MATRIX,isDefault:true});
  const changed={...DEFAULT_MERIT_MATRIX,SCORE:[650,450,300] as [number,number,number]};
  await expect(saveRewardMeritMatrix(gr.ctx,{year,matrix:{...changed,PIP:undefined},reason:'Fictional matrix agreed with the CTRO'})).rejects.toThrow();
  // e87723c4: a save without a mode is "Save and make active" (8130); the version is the year's active one.
  expect(await saveRewardMeritMatrix(gr.ctx,{year,matrix:changed,reason:'Fictional matrix agreed with the CTRO'})).toMatchObject({revision:1,state:'active'});
  expect((await rewardMatricesView(gr.ctx,year))!.merit).toMatchObject({matrix:changed,revision:1,isDefault:false});
  expect(await saveRewardMeritMatrix(gr.ctx,{year,matrix:null,reset:true,reason:'Fictional reset to the shipped default'})).toMatchObject({revision:2,state:'active'});
  expect((await rewardMatricesView(gr.ctx,year))!.merit).toMatchObject({matrix:DEFAULT_MERIT_MATRIX,action:'reset'});
  await saveRewardSalaryOverride(gr.ctx,{year,scopeKind:'company',scopeId:companyB,data:{rows:{'12':{minimumCents:310000,midpointCents:410000,maximumCents:520000}}},reason:'Fictional agreed company range'});
  await expect(saveRewardSalaryOverride(gr.ctx,{year,scopeKind:'company',scopeId:companyB,data:{rows:{'12':{minimumCents:410000,midpointCents:410000,maximumCents:520000}}},reason:'Fictional agreed company range'})).rejects.toThrow();
  expect((await rewardMatricesView(gr.ctx,year))!.overrides.map(o=>[o.scopeKind,o.label,o.data.rows['12']?.midpointCents])).toEqual([['company','Fictional Data Second Sdn Bhd',410000]]);
  const log=await owner.db.execute<{area:string;action:string;item_label:string}>(sql`select area,action,item_label from reward_config_change where tenant_id=${b.tenantId}::uuid and area in ('bonus','salary') order by at,id`);
  expect(log.map(r=>[r.area,r.action])).toEqual([['bonus','activated'],['bonus','activated-default'],['salary','saved']]);
  await expect(saveRewardMeritMatrix(pbp.ctx,{year,matrix:changed,reason:'Fictional matrix by a PBP'})).rejects.toThrow();
 });
});
