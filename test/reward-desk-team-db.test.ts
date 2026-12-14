/** Boards 6cf6ad1c, efe64e48, f156ce40 and 112d05a0 (Reward Desk v42 stage 2): the Team Review rules on the real owner and
 * database, on the fictional seven-user group of test/helpers/reward-desk-v42-fixture.ts.
 *  - promotion rules: the successor is required from JG 16 (PRO-04), optional below, picked only from active staff in the
 *    same business unit (name, title, grade and company; no pay); the business case (PRO-02) only outside talent calibration;
 *  - gating: Submit refused while a blocking flag is open; every Return needs 10 characters, enforced by the service;
 *  - Group Rewards returns to the BU CEO or to the Company CEO; the BU CEO cannot return past themselves;
 *  - CTRO overrides: a figure changed at the CTRO step needs a reason of 10 characters and is recorded as a reward_decision
 *    'override' with the field, before and after; the detail cannot be changed; no change after the EC's final approval;
 *  - leakage: the Company CEO never sees BU CEO direct reports or other companies; PIP / ER decisions are Group Rewards';
 *  - Activity: who sees which entries (whole group, PBP companies, Payroll approvals only, never one's own record).
 * All names are invented. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {and,asc,eq,sql} from 'drizzle-orm';
import * as schema from '../db/schema';
import {decideRewardUnit,getRewardUnit,saveRewardEntryCell} from '../packs/rewards/service';
import {rewardActivity,rewardApprovalsV42,rewardSuccessorCandidates,rewardTeamPeople,rewardTeamTabs} from '../packs/rewards/team-review';
import {deskRow} from '../app/rewards/[unitId]/desk/desk-model';
import {closeAll,migrateTestDb,owner} from './harness';
import {refreshRewardFixtureBudget} from './rewards-governance-fixture';
import {buildRewardDeskV42Fixture,type RewardDeskFixture,type RewardDeskKey} from './helpers/reward-desk-v42-fixture';

let f:RewardDeskFixture;
const reason='Fictional reason recorded for the Team Review check';
const revision=async(key:RewardDeskKey)=>(await getRewardUnit(f.admin,f.units[key].id)).unit.revision;
const entries=async(key:RewardDeskKey)=>owner.db.select().from(schema.rewardEntry).where(eq(schema.rewardEntry.unitId,f.units[key].id)).orderBy(asc(schema.rewardEntry.id));
/** Owner-only source edits for the fixture (grade, calibration), written with triggers off as the read-budget fixtures do. */
async function patchSource(entryId:string,patch:Record<string,unknown>){
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`update reward_entry set source=source||${JSON.stringify(patch)}::jsonb where id=${entryId}::uuid`);
 });
}

beforeAll(async()=>{
 await migrateTestDb();
 f=await buildRewardDeskV42Fixture();
 // Company A (returned to its Company CEO): one standard record at JG 16 and the PBP's own record at JG 15, with salary
 // ranges up to JG 18 so promotions have an allowed list.
 const rows=await entries('A');
 const standard=rows.find(r=>(r.facts as {confidentiality:string}).confidentiality==='standard'&&(r.source as {personId:string}).personId!==f.who.pbp.personId)!;
 const pbpOwn=rows.find(r=>(r.source as {personId:string}).personId===f.who.pbp.personId)!;
 // gradeId goes with the code: System Labels names a grade by its id first (045cfc16), and the fixture hired them at JG 12.
 await patchSource(standard.id,{grade:'16',gradeId:null});await patchSource(pbpOwn.id,{grade:'15',gradeId:null});
 // 045cfc16 rev 2: the New grade ladder is the ranked System Labels grades above the current one, so JG 15 to 18 are
 // active, ranked grades of the group (added, or ranked and kept active where the fixture already has them).
 for(const code of ['15','16','17','18']){
  const [ranked]=await owner.client<{id:string}[]>`update job_grade set rank=${Number(code)},scope_company_ids=default where tenant_id=${f.b.tenantId}::uuid and code=${code} and archived_at is null returning id`;
  if(!ranked)await owner.db.insert(schema.jobGrade).values({tenantId:f.b.tenantId,code,name:`Fictional ranked grade ${code}`,rank:Number(code)});
 }
 // The review's plan library is consumed (read-only), so the extra salary ranges are written as the owner with triggers off.
 const range=[300000,500000,700000];
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`update reward_unit set policy=jsonb_set(policy,'{ranges}',coalesce(policy->'ranges','{}'::jsonb)||${JSON.stringify({'15':range,'16':range,'17':range,'18':range})}::jsonb) where id=${f.units.A.id}::uuid`);
 });
 await refreshRewardFixtureBudget(f.admin,f.units.A.id);
},600_000);
afterAll(async()=>{await closeAll();});

const standardEntry=async()=>(await entries('A')).find(r=>(r.source as {grade:string}).grade==='16')!;
const pbpEntry=async()=>(await entries('A')).find(r=>(r.source as {personId:string}).personId===f.who.pbp.personId)!;
const flagsFor=async(entryId:string)=>(await getRewardUnit(f.admin,f.units.A.id)).flags.filter(flag=>flag.entryId===entryId).map(flag=>flag.code);

describe('6cf6ad1c: promotion rules on the company form',()=>{
 it('requires a successor from JG 16, picked only from active staff in the same business unit, and refuses Submit while it is missing',async()=>{
  const nominee=await standardEntry();
  await saveRewardEntryCell(f.who.ceoA,f.units.A.id,await revision('A'),nominee.id,'promotionGrade','17');
  expect(await flagsFor(nominee.id)).toEqual(expect.arrayContaining(['PRO-04','PRO-02']));
  // 045cfc16 rev 2: Activity shows the person's current grade beside the nomination (a fact, no before value).
  const nomination=(await rewardActivity(f.who.gr,{kind:'figures'})).rows.find(row=>row.changes.some(c=>c.field==='promotionGrade'&&c.after==='17'));
  expect(nomination?.changes).toContainEqual({field:'currentGrade',before:null,after:'16'});
  await expect(decideRewardUnit(f.who.ceoA,f.units.A.id,await revision('A'),'submit',reason)).rejects.toThrow(/blocking checks/);
  const candidates=await rewardSuccessorCandidates(f.who.ceoA,f.units.A.id,nominee.id,'');
  const aStaff=(await entries('A')).map(r=>r.employmentId).filter(id=>id!==nominee.employmentId);
  const elsewhere=new Set([...(await entries('B')),...(await entries('C')),...(await entries('D'))].map(r=>r.employmentId));
  expect(candidates.map(c=>c.employmentId)).toEqual(expect.arrayContaining(aStaff));
  expect(candidates.some(c=>c.employmentId===nominee.employmentId||elsewhere.has(c.employmentId))).toBe(false);
  for(const candidate of candidates)expect(Object.keys(candidate).sort()).toEqual(['company','employmentId','grade','name','title']);
  const other=(await entries('B'))[0];
  await expect(saveRewardEntryCell(f.who.ceoA,f.units.A.id,await revision('A'),nominee.id,'successorEmploymentId',other.employmentId)).rejects.toThrow(/active staff in this business unit/);
  const successor=(await pbpEntry()).employmentId;
  await saveRewardEntryCell(f.who.ceoA,f.units.A.id,await revision('A'),nominee.id,'successorEmploymentId',successor);
  expect(await flagsFor(nominee.id)).not.toContain('PRO-04');
  const people=await rewardTeamPeople(f.who.ceoA,f.units.A.id);
  expect(people[nominee.id]?.successor).toContain('Fictional Home Employee A');
  await saveRewardEntryCell(f.who.ceoA,f.units.A.id,await revision('A'),nominee.id,'reason','Fictional business case: led two regional launches this year.');
  expect(await flagsFor(nominee.id)).not.toContain('PRO-02');
 },120_000);

 it('keeps the successor optional below JG 16 and asks no business case for a talent calibration nominee',async()=>{
  const own=await pbpEntry();
  await saveRewardEntryCell(f.who.ceoA,f.units.A.id,await revision('A'),own.id,'promotionGrade','16');
  const before=await flagsFor(own.id);
  expect(before).not.toContain('PRO-04');expect(before).toContain('PRO-02');
  await patchSource(own.id,{onehr:{promotion:true}});
  await refreshRewardFixtureBudget(f.admin,f.units.A.id);
  expect(await flagsFor(own.id)).not.toContain('PRO-02');
  const v=await getRewardUnit(f.who.ceoA,f.units.A.id);
  const row=v.rows.find(r=>r.id===own.id)!;
  expect(deskRow(v,row,v.flags)).toMatchObject({calibrated:true,successorRequired:false});
 },120_000);
});

describe('6cf6ad1c / 112d05a0: what the Company CEO sees and may do',()=>{
 it('never lists BU CEO direct reports or other companies, says how many are hidden, and leaves PIP / ER outcomes to Group Rewards',async()=>{
  const v=await getRewardUnit(f.who.ceoA,f.units.A.id);
  expect(v.rows.some(r=>r.facts.confidentiality==='bg')).toBe(false);
  expect(v.bgHiddenCount).toBe(1);
  const people=await rewardTeamPeople(f.who.ceoA,f.units.A.id);
  const hidden=(await entries('A')).find(r=>(r.facts as {confidentiality:string}).confidentiality==='bg')!;
  expect(Object.keys(people)).not.toContain(hidden.id);
  expect(Object.keys(people).length).toBe(v.rows.length);
  await expect(getRewardUnit(f.who.ceoA,f.units.B.id)).rejects.toThrow();
  expect(await rewardTeamPeople(f.who.ceoA,f.units.B.id)).toEqual({});
  const tabs=await rewardTeamTabs(f.who.ceoA,Object.values(f.units).map(u=>u.companyId),{id:f.units.A.id,businessUnitId:f.units.A.businessUnitId,year:v.unit.policy.year});
  expect(tabs.map(t=>t.id)).toEqual([f.units.A.id]);
  const buTabs=await rewardTeamTabs(f.who.buCeo,Object.values(f.units).map(u=>u.companyId),{id:f.units.A.id,businessUnitId:f.units.A.businessUnitId,year:v.unit.policy.year});
  expect(buTabs.map(t=>t.id).sort()).toEqual([f.units.A.id,f.units.B.id].sort());
  // A PIP case on the Company CEO's form: the outcome is read-only and the reason is not shown.
  const nominee=await standardEntry();
  await owner.db.update(schema.rewardEntry).set({facts:sql`facts||'{"pipCase":true,"caseReason":"Fictional private case note"}'::jsonb`}).where(eq(schema.rewardEntry.id,nominee.id));
  await expect(saveRewardEntryCell(f.who.ceoA,f.units.A.id,await revision('A'),nominee.id,'pipDecision','lift')).rejects.toThrow(/cannot be changed here/);
  const after=await getRewardUnit(f.who.ceoA,f.units.A.id);
  const row=deskRow(after,after.rows.find(r=>r.id===nominee.id)!,after.flags);
  expect(row.casesEditable).toBe(false);expect(row.caseReason).toBe('');
  await saveRewardEntryCell(f.admin,f.units.A.id,await revision('A'),nominee.id,'pipDecision','lift');
  await owner.db.update(schema.rewardEntry).set({facts:sql`facts||'{"pipCase":false}'::jsonb`}).where(eq(schema.rewardEntry.id,nominee.id));
 },120_000);
});

describe('6cf6ad1c: returns',()=>{
 it('needs a 10-character reason and lets only Group Rewards, CTRO or EC return to the BU CEO',async()=>{
  await expect(decideRewardUnit(f.who.buCeo,f.units.B.id,await revision('B'),'return','too short')).rejects.toThrow(/at least 10 characters/);
  await expect(decideRewardUnit(f.who.buCeo,f.units.B.id,await revision('B'),'return',reason,false,'bg')).rejects.toThrow(/BU CEO/);
  expect(await decideRewardUnit(f.who.buCeo,f.units.B.id,await revision('B'),'return',reason)).toBe('draft');
 },60_000);

 it('lets Group Rewards return to the BU CEO, who can approve again, and to the Company CEO',async()=>{
  expect(await decideRewardUnit(f.who.gr,f.units.D.id,await revision('D'),'return',reason,false,'bg')).toBe('bg');
  const [latest]=await owner.db.select().from(schema.rewardDecision).where(eq(schema.rewardDecision.unitId,f.units.D.id)).orderBy(sql`created_at desc, id desc`).limit(1);
  expect(latest).toMatchObject({action:'return',fromStage:'gr',toStage:'bg'});
  expect(await decideRewardUnit(f.who.buCeo2,f.units.D.id,await revision('D'),'approve',reason)).toBe('gr');
  expect(await decideRewardUnit(f.who.gr,f.units.D.id,await revision('D'),'return',reason)).toBe('draft');
  expect(await decideRewardUnit(f.who.ceoD,f.units.D.id,await revision('D'),'submit',reason)).toBe('bg');
  expect(await decideRewardUnit(f.who.buCeo2,f.units.D.id,await revision('D'),'approve',reason)).toBe('gr');
  expect(await decideRewardUnit(f.who.gr,f.units.D.id,await revision('D'),'approve',reason)).toBe('ctro');
 },120_000);
});

describe('6cf6ad1c: CTRO overrides',()=>{
 it('records each CTRO figure change as an override with its reason and before / after, and refuses changes after the EC approves',async()=>{
  const [entry]=await entries('D');
  await expect(saveRewardEntryCell(f.who.ctro,f.units.D.id,await revision('D'),entry.id,'meritBp','4')).rejects.toThrow(/reason of at least 10 characters/);
  await expect(saveRewardEntryCell(f.who.ctro,f.units.D.id,await revision('D'),entry.id,'meritBp','4','short')).rejects.toThrow(/reason of at least 10 characters/);
  await saveRewardEntryCell(f.who.ctro,f.units.D.id,await revision('D'),entry.id,'meritBp','4','Align with the peer group in this business unit');
  const overrides=await owner.db.select().from(schema.rewardDecision).where(and(eq(schema.rewardDecision.unitId,f.units.D.id),eq(schema.rewardDecision.action,'override')));
  expect(overrides).toHaveLength(1);
  expect(overrides[0]).toMatchObject({fromStage:'ctro',toStage:'ctro',actorId:f.who.ctro.userId,reason:'Align with the peer group in this business unit'});
  const [detail]=await owner.db.execute<{changes:unknown;entryId:string}>(sql`select changes,entry_id as "entryId" from reward_decision_override where decision_id=${overrides[0].id}::uuid`);
  expect(detail.entryId).toBe(entry.id);
  expect(detail.changes).toEqual([{field:'meritBp',before:null,after:400}]);
  // The database refuses the change itself (drizzle wraps the server error as the cause).
  const refused=(error:unknown)=>/cannot be changed or deleted/.test(String((error as {cause?:{message?:string}})?.cause?.message??(error as Error)?.message));
  await expect(owner.db.execute(sql`update reward_decision_override set changes='[{"field":"meritBp"}]'::jsonb where decision_id=${overrides[0].id}::uuid`)).rejects.toSatisfy(refused);
  await expect(owner.db.execute(sql`delete from reward_decision_override where decision_id=${overrides[0].id}::uuid`)).rejects.toSatisfy(refused);
  // Group Rewards, CTRO and EC see the override in Activity with the figure before and after.
  for(const viewer of [f.who.gr,f.who.ctro,f.who.ec]){
   const activity=await rewardActivity(viewer,{kind:'override'});
   expect(activity.allowed).toBe(true);
   expect(activity.rows).toHaveLength(1);
   expect(activity.rows[0]).toMatchObject({kind:'override',reason:'Align with the peer group in this business unit',changes:[{field:'meritBp',before:null,after:400}]});
  }
  // The override does not count as the CTRO's earlier signature: the CTRO can still send it on.
  expect(await decideRewardUnit(f.who.ctro,f.units.D.id,await revision('D'),'approve',reason)).toBe('ec');
  expect(await decideRewardUnit(f.who.ec,f.units.D.id,await revision('D'),'approve',reason)).toBe('approved');
  await expect(saveRewardEntryCell(f.who.ctro,f.units.D.id,await revision('D'),entry.id,'meritBp','3','Too late for the payroll run now')).rejects.toThrow();
 },180_000);
});

describe('efe64e48 / f156ce40: Activity and Approvals visibility',()=>{
 it('shows Activity to Group Rewards, CTRO, EC, PBP and Payroll only, within their authority',async()=>{
  for(const viewer of [f.who.ceoA,f.who.buCeo])expect((await rewardActivity(viewer,{})).allowed).toBe(false);
  const all=await rewardActivity(f.who.gr,{});
  expect(all.rows.length).toBeGreaterThan(5);
  const order=all.rows.map(r=>`${r.at}|${r.id}`);expect(order).toEqual([...order].sort().reverse());
  expect(all.rows.some(r=>r.kind==='submission')).toBe(true);expect(all.rows.some(r=>r.kind==='return')).toBe(true);
  expect(all.rows.some(r=>r.kind==='figures'&&r.subjectName)).toBe(true);
  expect(all.counts.all.count).toBeGreaterThanOrEqual(all.rows.length);
  // PBP: only the reviews of their companies (A and B), and never an entry about their own record.
  const pbp=await rewardActivity(f.who.pbp,{});
  const own=(await pbpEntry()).source as {name:string};
  expect(pbp.rows.length).toBeGreaterThan(0);
  expect(pbp.rows.every(r=>r.company===f.units.A.company||r.company===f.units.B.company)).toBe(true);
  expect(pbp.rows.some(r=>r.subjectName===own.name)).toBe(false);
  expect(all.rows.some(r=>r.subjectName===own.name)).toBe(true);
  // Payroll: approvals only, on packs approved for payroll (C and D).
  const payroll=await rewardActivity(f.who.payroll,{});
  expect(payroll.rows.length).toBeGreaterThan(0);
  expect(payroll.rows.every(r=>r.kind==='approval'&&(r.company===f.units.C.company||r.company===f.units.D.company))).toBe(true);
  // Keyset paging stays ordered and bounded.
  const first=await rewardActivity(f.who.gr,{});
  if(first.next){const older=await rewardActivity(f.who.gr,{before:first.next});expect(older.rows[0].at<=first.rows.at(-1)!.at).toBe(true);}
 },120_000);

 it('lists the Approvals board from set-based reads with the engine figures per review',async()=>{
  const companies=Object.values(f.units).map(u=>u.companyId);
  const gr=await rewardApprovalsV42(f.who.gr,companies);
  expect(gr.rows.map(r=>r.id).sort()).toEqual(Object.values(f.units).map(u=>u.id).sort());
  const c=gr.rows.find(r=>r.id===f.units.C.id)!;
  expect(c.stage).toBe('approved');expect(c.done).toHaveProperty('ec');expect(c.figures?.people).toBeGreaterThan(0);
  const payroll=await rewardApprovalsV42(f.who.payroll,companies);
  expect(payroll.rows.every(r=>r.stage==='approved')).toBe(true);
  const ceo=await rewardApprovalsV42(f.who.ceoA,companies);
  expect(ceo.rows.every(r=>r.companyId===f.units.A.companyId)).toBe(true);
 },120_000);
});
