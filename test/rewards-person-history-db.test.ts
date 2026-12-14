import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {defaultPolicy,emptyFacts,emptyRecommendation,type RewardRole} from '../packs/rewards/model';
import {calculateRewards} from '../packs/rewards/engine';
import {getRewardUnit,withRewardHistoryBackfill,saveRewardEntry} from '../packs/rewards/service';
import {backfillRewardPersonHistory} from '../packs/rewards/person-history-backfill';
import {rewardPersonHistory,recordRewardPersonHistoryTx} from '../packs/rewards/person-history';
import {previewRewardPersonHistoryImport,importRewardPersonHistory,applyRewardPersonHistoryImportRowTx} from '../packs/rewards/person-history-upload';
import {rewardHistoryValues,rewardHistoryUploadHeaders} from '../packs/rewards/person-history-model';
import {createApprovedRewardUnit} from './rewards-setup-fixture';
import {setRewardMember} from './rewards-access-fixture';
import {initializeRewardGovernanceFixture} from './rewards-governance-fixture';
import {closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,migrateTestDb,type Base} from './harness';
import {todayInKualaLumpur} from '../lib/hr-date';
import {toCsv} from '../lib/csv';
import {pgErrorChain,pgSqlState} from '../lib/db-error';

const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
describe('Person reward history custody and upload',()=>{
 let b:Base,admin:SessionContext,unitId:string,entryId:string,employmentId:string,personId:string,pastUnitId:string,pastEntryId:string;
 let source:Awaited<ReturnType<typeof getRewardUnit>>['rows'][number]['source'];
 const actors:Partial<Record<RewardRole,SessionContext>>={};
 beforeAll(migrateTestDb);afterAll(closeAll);
 beforeEach(async()=>{
  await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');admin=await entitledCtx(b);
  const [adminPerson]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional history operator',primaryEmail:`operator-${b.tenantId}@history.test`}).returning();
  await owner.db.update(schema.appUser).set({personId:adminPerson.id}).where(eq(schema.appUser.id,admin.userId!));admin={...admin,personId:adminPerson.id};
  const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'HISTORY',name:'Fictional history unit'}).returning();
  const hired=await hireEmployee(admin,{person:{fullName:'Fictional history subject',primaryEmail:`subject-${b.tenantId}@history.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:'HIST-100',hiredOn:`${year-3}-01-01`});
  employmentId=hired.employmentId;personId=hired.personId;
  const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Fictional history grade'}).returning();
  await owner.db.update(schema.employment).set({gradeId:grade.id,confirmationDate:`${year-3}-04-01`}).where(eq(schema.employment.id,employmentId));
  await owner.db.update(schema.assignment).set({businessUnitId:bu.id}).where(eq(schema.assignment.employmentId,employmentId));
  await setCompensation(admin,{employmentId,basicSalary:5000,effectiveFrom:`${year-3}-01-01`});
  unitId=await createApprovedRewardUnit(admin,{name:'Fictional current history review',year,companyId:b.companyId,businessUnitId:bu.id,snapshotDate:today});
  const current=await getRewardUnit(admin,unitId),entry=current.rows.find(row=>row.source.employmentId===employmentId)!;entryId=entry.id;source=entry.source;
  await owner.db.update(schema.rewardEntry).set({facts:{...emptyFacts(),reviewed:true,talent:'STAR',performance:'OU'}}).where(eq(schema.rewardEntry.id,entryId));
  for(const role of ['bu','bg','pbp','ctro','ec'] as const){
   const [person]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:`Fictional history ${role}`,primaryEmail:`${role}-${b.tenantId}@history.test`}).returning();
   const userId=await createAppUser(b.tenantId,person.id,'employee');actors[role]={...admin,userId,personId:person.id,roles:['employee'],grants:undefined};
   await setRewardMember(admin,unitId,(await getRewardUnit(admin,unitId)).unit.revision,userId,role);
  }
  pastUnitId=await createApprovedRewardUnit(admin,{name:'Fictional earlier reward history',year:year-1,companyId:b.companyId,businessUnitId:bu.id,snapshotDate:`${year-1}-12-31`});
  const past=await getRewardUnit(admin,pastUnitId),pastEntry=past.rows.find(row=>row.source.employmentId===employmentId);
  expect(pastEntry).toBeDefined();pastEntryId=pastEntry!.id;
  await owner.db.update(schema.rewardEntry).set({facts:{...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME'}}).where(eq(schema.rewardEntry.id,pastEntryId));
  await owner.db.execute(sql`insert into reward_person_history(tenant_id,company_id,employment_id,year,kind,source,unit_id,entry_id,talent,performance,merit_bp,promotion_bp,special_bp,increment_cents,total_increase_bp,promoted,bonus_cents,bonus_months_bp,lump_cents,created_by)
   values(${b.tenantId}::uuid,${b.companyId}::uuid,${employmentId}::uuid,${year-1},'annual','review',${pastUnitId}::uuid,${pastEntryId}::uuid,'SCORE','ME',450,0,0,22500,450,false,750000,15000,0,${admin.userId}::uuid)`);
 },120000); // Approved setup fixtures use independently checked libraries and organization evidence.

 it('reports retained company usage only to the canonical administrator without exposing history rows',async()=>{
  const retained=(ctx:SessionContext,companyId:string)=>withTenant(ctx,tx=>tx.execute<{used:boolean}>(sql`select app.reward_history_company_in_use(${companyId}::uuid) as used`));
  expect(await retained(admin,b.companyId)).toEqual([{used:true}]);
  expect(await retained(actors.bg!,b.companyId)).toEqual([{used:false}]);
  expect(await retained(admin,personId)).toEqual([{used:false}]); // Existing UUID, but not an administered company.
  // The boolean never turns into direct access to the prior review's monetary rows.
  await expect(withTenant(admin,tx=>tx.execute(sql`select bonus_cents from reward_person_history`))).rejects.toThrow();
 });
 it('returns independently expected prior awards under the current review and denies direct table reads to reviewers',async()=>{
  // Native BU access requires an active Senior selection, including this intentionally empty roster.
  await initializeRewardGovernanceFixture(admin,unitId);
  for(const role of ['bu','bg','pbp','ctro','ec'] as const){
   const native=await getRewardUnit(actors[role]!,unitId);
   expect(native.roles,`${role} must hold the native review role`).toContain(role);
   expect(native.rows.some(row=>row.id===entryId),`${role} must see the subject in the native review`).toBe(true);
   const rows=await rewardPersonHistory(actors[role]!,unitId,entryId);
   expect(rows,`History must match the native ${role} review authority`).toHaveLength(1);expect(rows[0]).toMatchObject({year:year-1,talent:'SCORE',performance:'ME',incrementCents:22500,totalIncreaseBp:450,bonusCents:750000,bonusMonthsBp:15000});
  }
  const direct=await withTenant(actors.bu!,tx=>tx.execute(sql`select id from reward_person_history`));expect(direct).toHaveLength(0);
 });
 it('enforces BG and EC confidentiality and masks Senior amounts while retaining ratings',async()=>{
  await owner.db.execute(sql`update reward_entry set facts=jsonb_set(facts,'{confidentiality}','"bg"') where id=${entryId}::uuid`);
  expect(await rewardPersonHistory(actors.bu!,unitId,entryId)).toEqual([]);expect(await rewardPersonHistory(actors.pbp!,unitId,entryId)).toEqual([]);
  expect(await rewardPersonHistory(actors.bg!,unitId,entryId)).toHaveLength(1);
  await owner.db.execute(sql`update reward_entry set facts=jsonb_set(facts,'{confidentiality}','"ec"') where id=${entryId}::uuid`);
  expect(await rewardPersonHistory(actors.bg!,unitId,entryId)).toEqual([]);expect(await rewardPersonHistory(actors.ctro!,unitId,entryId)).toHaveLength(1);
  await owner.db.execute(sql`update reward_entry set facts=jsonb_set(jsonb_set(facts,'{confidentiality}','"standard"'),'{seniorPlan}','true') where id=${entryId}::uuid`);
  const [masked]=await rewardPersonHistory(actors.bu!,unitId,entryId);
  expect(masked).toMatchObject({talent:'SCORE',performance:'ME',incrementCents:null,totalIncreaseBp:null,meritBp:null,bonusCents:null,bonusMonthsBp:null,lumpCents:null,withheld:null});
  expect((await rewardPersonHistory(admin,unitId,entryId))[0].bonusCents).toBe(750000);
 });
 it('denies own history through the function and direct SELECT even with Group Rewards setup authority',async()=>{
  const userId=await createAppUser(b.tenantId,personId,'employee'),own={...admin,userId,personId,roles:['employee'],grants:undefined};
  await owner.db.insert(schema.rewardMember).values({tenantId:b.tenantId,unitId,userId,role:'gr'});
  await owner.db.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${userId}::uuid,'gr','2000-01-01',${admin.userId}::uuid,'Fictional own-history adversarial grant')`);
  expect(await rewardPersonHistory(own,unitId,entryId)).toEqual([]);
  expect(await withTenant(own,tx=>tx.execute(sql`select id from reward_person_history where employment_id=${employmentId}::uuid`))).toHaveLength(0);
  await expect(withTenant(admin,tx=>tx.execute(sql`select bonus_cents from reward_person_history`))).rejects.toThrow();
  expect(await withTenant(admin,tx=>tx.execute(sql`select id from reward_person_history where source='review'`))).toHaveLength(0);
 });
 it('rechecks role revocation and tenant binding on every read and refuses any alteration of a posted-source history row',async()=>{
  expect(await rewardPersonHistory(actors.bg!,unitId,entryId)).toHaveLength(1);
  await owner.db.execute(sql`delete from reward_member where unit_id=${unitId}::uuid and user_id=${actors.bg!.userId}::uuid`);
  expect(await rewardPersonHistory(actors.bg!,unitId,entryId)).toEqual([]);
  const other=await seedBase();await setModule(other.tenantId,'rewards','active');expect(await rewardPersonHistory(await entitledCtx(other),unitId,entryId)).toEqual([]);
  const refused=await owner.db.execute(sql`update reward_person_history set bonus_cents=1 where entry_id=${pastEntryId}::uuid`).then(()=>null,error=>error);
  expect(pgSqlState(refused)).toBe('42501');
  expect(pgErrorChain(refused).some(cause=>cause.code==='42501'&&/append only/.test(cause.message??''))).toBe(true);
  expect((await rewardPersonHistory(admin,unitId,entryId))[0].bonusCents).toBe(750000);
 });
 it('binds upload preview to company identities, reports all invalid rows, and supersedes through the bulk job identity',async()=>{
  const raw={companyId:b.companyId,name:'fictional-history.csv',csv:toCsv([rewardHistoryUploadHeaders,['HIST-100',String(year-2),'STAR','AE','5','250','5000','1','Annual'],['missing',String(year-2),'STAR','AE','5','250','5000','1','Annual']])};
  const invalid=await previewRewardPersonHistoryImport(admin,raw);expect(invalid.rows).toHaveLength(1);expect(invalid.problems).toEqual([{line:3,reason:'Employee ID is unavailable or ambiguous in this company.',code:'employee'}]);
  await expect(importRewardPersonHistory(admin,raw,invalid.token)).rejects.toThrow(/valid, current/);
  const good={...raw,csv:toCsv([rewardHistoryUploadHeaders,['HIST-100',String(year-2),'STAR','AE','5','250','5000','1','Annual']])};
  const preview=await previewRewardPersonHistoryImport(admin,good),request=await importRewardPersonHistory(admin,good,preview.token);
  expect(request.jobId).toMatch(/^[a-f0-9-]{36}$/);
  await withTenant(admin,tx=>applyRewardPersonHistoryImportRowTx(tx,admin,b.companyId,request.jobId,preview.rows[0]));
  const replacement={...preview.rows[0],value:{...preview.rows[0].value,bonusCents:600000}};
  await withTenant(admin,tx=>applyRewardPersonHistoryImportRowTx(tx,admin,b.companyId,request.jobId,replacement));
  const stored=await owner.db.execute<{bonus_cents:string;superseded_at:Date|null}>(sql`select bonus_cents,superseded_at from reward_person_history where source='upload' and employment_id=${employmentId}::uuid order by created_at,id`);
  expect(stored).toHaveLength(2);expect(stored.filter(row=>row.superseded_at===null)).toHaveLength(1);expect(stored.filter(row=>row.superseded_at===null)[0].bonus_cents).toBe('600000');
  expect((await rewardPersonHistory(admin,unitId,entryId)).map(row=>row.year)).toEqual([year-1,year-2]);
 });
 it('records a whole review slice once and rolls back conflicting attempts instead of adopting different history',async()=>{
  await setRewardMember(admin,unitId,(await getRewardUnit(admin,unitId)).unit.revision,admin.userId!,'payroll');
  await owner.db.execute(sql`update reward_unit set status='approved' where id=${unitId}::uuid`);
  const view=await getRewardUnit(admin,unitId),row=view.rows.find(item=>item.id===entryId)!;
  const calculated=calculateRewards([row],{...defaultPolicy(year),ranges:{[row.source.grade]:[300000,500000,700000] as [number,number,number]}}).rows;
  await withTenant(admin,tx=>recordRewardPersonHistoryTx(tx,admin,view.unit,calculated));
  await expect(withTenant(admin,tx=>recordRewardPersonHistoryTx(tx,admin,view.unit,calculated.map(item=>({...item,bonusCents:1}))))).rejects.toThrow();
  const stored=await owner.db.execute<{bonus_cents:string}>(sql`select bonus_cents from reward_person_history where entry_id=${entryId}::uuid`);
  expect(stored).toHaveLength(1);expect(Number(stored[0].bonus_cents)).toBe(calculated[0].bonusCents);
 });
 it('refuses missing, duplicate, foreign and malformed native writer sets without inserting partial history',async()=>{
  await setRewardMember(admin,unitId,(await getRewardUnit(admin,unitId)).unit.revision,admin.userId!,'payroll');
  await owner.db.execute(sql`update reward_unit set status='approved' where id=${unitId}::uuid`);
  const valid={entryId,employmentId,talent:'STAR',performance:'OU',meritBp:0,promotionBp:0,specialBp:0,incrementCents:0,totalIncreaseBp:0,promoted:false,promotionGrade:null,bonusCents:0,bonusMonthsBp:0,lumpCents:0,withheld:{}};
  const write=(rows:unknown)=>withTenant(admin,tx=>tx.execute(sql`select app.reward_record_person_history(${unitId}::uuid,${JSON.stringify(rows)}::jsonb)`));
  const refused=[[],[null],[{entryId,employmentId}],[valid,valid],[{...valid,entryId:pastEntryId}],[{...valid,employmentId:personId}],
   [{...valid,employmentId:'not-a-uuid'}],[{...valid,entryId:null}],[{...valid,meritBp:'not-a-number'}],[{...valid,totalIncreaseBp:9007199254740992}],
   [valid,{...valid,entryId:pastEntryId}]];
  for(const rows of refused){
   await expect(write(rows)).rejects.toThrow();
   expect(await owner.db.execute(sql`select id from reward_person_history where unit_id=${unitId}::uuid`)).toHaveLength(0);
  }
  await write([valid]);
  expect(await owner.db.execute(sql`select id from reward_person_history where unit_id=${unitId}::uuid`)).toHaveLength(1);
 });
 it('retains existing valid Senior engine ratios above int32 without changing award amounts',async()=>{
  const current=await getRewardUnit(admin,unitId),entry=current.rows.find(item=>item.id===entryId)!;
  await setRewardMember(admin,unitId,current.unit.revision,admin.userId!,'payroll');
  const input={...entry,source:{...entry.source,basicCents:10000},facts:{...entry.facts,seniorPlan:true}};
  // These awards remain inside the existing centsSchema cap. The engine alone computes the ratios.
  const calculated=calculateRewards([input],defaultPolicy(year),{seniorAwards:{[entryId]:{newBasicCents:100_000_000_000,bonusCents:100_000_000_000}}}).rows[0];
  const values=rewardHistoryValues(calculated);
  expect(calculated.newBasicCents).toBe(100_000_000_000);expect(calculated.bonusCents).toBe(100_000_000_000);
  expect(values.totalIncreaseBp).toBe(99_999_990_000);expect(values.bonusMonthsBp).toBe(100_000_000_000);
  expect(values.totalIncreaseBp).toBeGreaterThan(2_147_483_647);expect(values.bonusMonthsBp).toBeGreaterThan(2_147_483_647);
  expect(Number.isSafeInteger(values.totalIncreaseBp)&&Number.isSafeInteger(values.bonusMonthsBp)).toBe(true);
  await owner.db.update(schema.rewardEntry).set({source:input.source,facts:input.facts}).where(eq(schema.rewardEntry.id,entryId));
  await owner.db.execute(sql`update reward_unit set status='approved' where id=${unitId}::uuid`);
  expect(await withTenant(admin,tx=>recordRewardPersonHistoryTx(tx,admin,current.unit,[calculated]))).toBe(1);
  const [stored]=await owner.db.execute<{value:{totalIncreaseBp:number;bonusMonthsBp:number;incrementCents:number;bonusCents:number}}>(sql`select jsonb_build_object('totalIncreaseBp',total_increase_bp,'bonusMonthsBp',bonus_months_bp,'incrementCents',increment_cents,'bonusCents',bonus_cents) as value from reward_person_history where entry_id=${entryId}::uuid`);
  expect(stored.value).toEqual({totalIncreaseBp:99_999_990_000,bonusMonthsBp:100_000_000_000,incrementCents:99_999_990_000,bonusCents:100_000_000_000});
 });
 it('records a complete native review above 10,000 selected entries and 16 MB as one set insert',async()=>{
  await setRewardMember(admin,unitId,(await getRewardUnit(admin,unitId)).unit.revision,admin.userId!,'payroll');
  const reason='Fictional complete-review capacity evidence. '.repeat(23).slice(0,1000);
  const withheld={increase:reason,bonus:reason,lump:reason};
  const facts={...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME'},recommendation={...emptyRecommendation(),withhold:withheld};
  // All three populations are created in set statements before approval. These are real selected
  // unit entries, not repeated fabricated IDs; no fixture query or service call runs per person.
  const [added]=await owner.db.execute<{count:number}>(sql`with people as (
   insert into person(tenant_id,full_name,primary_email) select ${b.tenantId}::uuid,'Fictional native history capacity person '||n,'capacity-'||n::text||'-'||${b.tenantId}||'@history.test' from generate_series(1,10000) n returning id
  ), employments as (
   insert into employment(tenant_id,person_id,company_id,employee_code,hired_on)
   select ${b.tenantId}::uuid,p.id,${b.companyId}::uuid,'NHC-'||p.id::text,${`${year-3}-01-01`}::date from people p returning id,person_id,employee_code
  ), entries as (
   insert into reward_entry(tenant_id,unit_id,employment_id,source,facts,recommendation)
   select ${b.tenantId}::uuid,${unitId}::uuid,e.id,${JSON.stringify(source)}::jsonb||jsonb_build_object('employmentId',e.id,'personId',e.person_id,'compensationId',null,'employeeCode',e.employee_code,'name','Fictional capacity subject'),
    ${JSON.stringify(facts)}::jsonb,${JSON.stringify(recommendation)}::jsonb from employments e returning id
  ) select count(*)::integer as count from entries`);
  expect(added.count).toBe(10000);
  await owner.db.execute(sql`update reward_entry set recommendation=${JSON.stringify(recommendation)}::jsonb,facts=${JSON.stringify(facts)}::jsonb where unit_id=${unitId}::uuid`);
  const selected=await owner.db.execute<{entryId:string;employmentId:string}>(sql`select id as "entryId",employment_id as "employmentId" from reward_entry where tenant_id=${b.tenantId}::uuid and unit_id=${unitId}::uuid order by id`);
  expect(selected.length).toBeGreaterThan(10000);expect(new Set(selected.map(row=>row.entryId)).size).toBe(selected.length);
  const rows=selected.map(row=>({...row,talent:'SCORE',performance:'ME',meritBp:0,promotionBp:0,specialBp:0,incrementCents:0,totalIncreaseBp:0,promoted:false,promotionGrade:null,bonusCents:0,bonusMonthsBp:0,lumpCents:0,withheld}));
  const payload=JSON.stringify(rows);expect(Buffer.byteLength(payload,'utf8')).toBeGreaterThan(16_000_000);
  await owner.db.execute(sql`update reward_unit set status='approved' where id=${unitId}::uuid`);
  const [written]=await withTenant(admin,tx=>tx.execute<{count:number}>(sql`select app.reward_record_person_history(${unitId}::uuid,${payload}::jsonb) as count`));
  expect(written.count).toBe(selected.length);
  const [proof]=await owner.db.execute<{count:number;distinctEntries:number;increment:string;bonus:string}>(sql`select count(*)::integer as count,count(distinct entry_id)::integer as "distinctEntries",sum(increment_cents)::text as increment,sum(bonus_cents)::text as bonus
   from reward_person_history where tenant_id=${b.tenantId}::uuid and unit_id=${unitId}::uuid`);
  expect(proof).toEqual({count:selected.length,distinctEntries:selected.length,increment:'0',bonus:'0'});
  expect(await owner.db.execute(sql`select e.id from reward_entry e left join reward_person_history h on h.entry_id=e.id and h.tenant_id=e.tenant_id and h.unit_id=e.unit_id
   where e.unit_id=${unitId}::uuid and e.tenant_id=${b.tenantId}::uuid and h.id is null`)).toEqual([]);
 },240000); // A real 10,001-entry writer proof includes all owner fixture and immutable-row trigger work.
 it('keeps the same indexed person projection with 70 companies and 1,000 unrelated employments',async()=>{
  const before=await rewardPersonHistory(actors.bu!,unitId,entryId);
  const companies=await owner.db.insert(schema.company).values(Array.from({length:70},(_,i)=>({tenantId:b.tenantId,legalName:`Fictional history scale company ${i}`}))).returning({id:schema.company.id});
  const people=await owner.db.insert(schema.person).values(Array.from({length:1000},(_,i)=>({tenantId:b.tenantId,fullName:`Fictional history scale person ${i}`,primaryEmail:`scale-${i}-${b.tenantId}@history.test`}))).returning({id:schema.person.id});
  await owner.db.insert(schema.employment).values(people.map((person,i)=>({tenantId:b.tenantId,companyId:companies[i%70].id,personId:person.id,employeeCode:`HS-${i}`,hiredOn:`${year-3}-01-01`})));
  expect(await rewardPersonHistory(actors.bu!,unitId,entryId)).toEqual(before);
  expect(await rewardPersonHistory(admin,unitId,entryId)).toEqual(before);
  const [index]=await owner.db.execute<{exists:boolean}>(sql`select exists(select 1 from pg_indexes where tablename='reward_person_history' and indexname='reward_person_history_person_year') as exists`);expect(index.exists).toBe(true);
 },180000); // 70-company / 1,000-person owner fixture measures the mandated group read shape.
 it('holds Access shared for both backfill modes and refuses unproved historical compensation',async()=>{
  for(const apply of [false,true]){
   const held=await withRewardHistoryBackfill(admin,unitId,apply,async tx=>(await tx.execute<{mode:string}>(sql`select app.access_lock_mode_held(${b.tenantId}::uuid) as mode`))[0].mode);
   expect(held).toBe('S');
  }
  await owner.db.insert(schema.rewardMember).values({tenantId:b.tenantId,unitId:pastUnitId,userId:admin.userId!,role:'payroll'});
  await owner.db.execute(sql`delete from reward_person_history where entry_id=${pastEntryId}::uuid`);
  await owner.db.execute(sql`update reward_unit set status='posted' where id=${pastUnitId}::uuid`);
  const report=await backfillRewardPersonHistory(admin,pastUnitId,false);
  expect(report.inserted).toBe(0);expect(report.accepted).toEqual([]);expect(report.refused.map(row=>row.entryId)).toEqual([pastEntryId]);
  expect(await owner.db.execute(sql`select id from reward_person_history where entry_id=${pastEntryId}::uuid`)).toHaveLength(0);
 });
 it('exposes allowlisted before/after edit values to Group Rewards and hides Senior details when that field is unavailable',async()=>{
  const view=await getRewardUnit(admin,unitId),row=view.rows.find(item=>item.id===entryId)!;
  await saveRewardEntry(admin,unitId,view.unit.revision,entryId,{...row.recommendation,meritBp:500,note:'Fictional next-approver note'});
  const read=()=>withTenant(admin,tx=>tx.execute<{changes:{field:string;before:unknown;after:unknown}[]}>(sql`select changes from app.reward_review_activity_changes(ARRAY[${unitId}::uuid],null,null)`));
  const changes=(await read()).flatMap(event=>event.changes);
  expect(changes).toContainEqual({field:'meritBp',before:null,after:500});expect(changes).toContainEqual({field:'note',before:null,after:'Fictional next-approver note'});
  await owner.db.execute(sql`update reward_entry set facts=jsonb_set(facts,'{seniorPlan}','true') where id=${entryId}::uuid`);
  // Board 44c00a5d (8070) locks Group Rewards' Senior row at Full, so the unavailable field is a saved cell written as
  // the owner with triggers off (a fixture): the review's own field level still reads it.
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`insert into reward_role_permission(tenant_id,role,capability,allowed,level,changed_by,reason) values(${b.tenantId}::uuid,'gr','senior.manage',false,'none',${admin.userId}::uuid,'Fictional restricted field visibility test')`);});
  // Board 6b85f06a (9010): the fixture also keeps the administrator as HR Admin (Rewards), whose Senior row is locked at
  // Full (44c00a5d). End that grant so the reader holds Group Rewards only, the role whose field level is now none. It is
  // the tenant's last HR Admin (Rewards), which the 8070 guard keeps, so the ended state is written with triggers off too.
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`update reward_group_role_grant set active=false where tenant_id=${b.tenantId}::uuid and user_id=${admin.userId}::uuid and role='hr_admin'`);});
  expect(await read()).toEqual([]);
 });
});
