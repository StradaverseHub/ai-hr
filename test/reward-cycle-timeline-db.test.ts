/** Board 0015f666 — the editable cycle timeline against the database (migration 8580, packs/rewards/timeline.ts and the
 * relaxed route owners in packs/rewards/organisation.ts), on the v42 fixture (test/helpers/reward-desk-v42-fixture.ts:
 * four companies A–D with reviews and Reward Desk seats). Fictional data only. It proves:
 *  - the new table is closed to the application role; viewers (CTRO, Executive Chairman) and anyone else cannot change
 *    the timeline, and someone without the page reads nothing;
 *  - Copy from last year copies last year's items and step dates one year on, and is refused with no previous year or
 *    when the cycle already has items;
 *  - adding, changing, marking done and deleting an item each write one preparation change-log row with the old and new
 *    dates; a stale revision is refused; an approval step can be renamed but never deleted; the steps keep their order;
 *  - the step-to-step order no longer blocks a cycle or a company save, a start after its end does, and the PIP / ER
 *    date before the Company CEO date is still enforced;
 *  - reminders reach the holders of the owner role (by seat and applies-to, or a whole-group role), from 7 days before
 *    the start until done, on Rewards Home too;
 *  - another tenant reaches none of it. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {todayInKualaLumpur} from '../lib/hr-date';
import {RewardOrgError,rewardCycleSettingsDefaults,rewardOrganisation,saveRewardCompanyRoute,saveRewardCycleSettings} from '../packs/rewards/organisation';
import {RewardTimelineError,copyRewardTimelineFromLastYear,deleteRewardTimelineItem,markRewardTimelineItemDone,reorderRewardTimeline,
 rewardTimelineShiftYear,saveRewardTimelineItem} from '../packs/rewards/timeline';
import {rewardHome} from '../packs/rewards/home';
import {closeAll,entitledCtx,migrateTestDb,owner,seedBase,setModule} from './harness';
import {buildRewardDeskV42Fixture,type RewardDeskFixture} from './helpers/reward-desk-v42-fixture';

let f:RewardDeskFixture,gr:SessionContext,cycleId:string,year:number,tenant:string;
const today=todayInKualaLumpur();
const addDays=(iso:string,days:number)=>new Date(Date.parse(`${iso}T00:00:00Z`)+days*86_400_000).toISOString().slice(0,10);
const timeline=async(ctx:SessionContext=gr)=>(await rewardOrganisation(ctx,cycleId)).value?.timeline??null;
const items=async()=>(await timeline())!.items.filter(i=>i.kind!=='step');
const prepRows=async()=>owner.db.execute<{action:string;summary:{lines:{key:string;label:string;before:string|null;after:string|null}[]}}>(
 sql`select action,summary from reward_config_change where tenant_id=${tenant}::uuid and area='preparation' and item_id=${cycleId}::uuid order by at,id`);
const reminders=async(ctx:SessionContext,on=today)=>(await withTenant(ctx,tx=>tx.execute<{r:{name:string}[]}>(sql`select app.reward_timeline_reminders(${on}::date) as r`)))[0].r.map(r=>r.name);
const activity=(name:string,extra:Record<string,unknown>={})=>({kind:'activity' as const,name,ownerRole:'gr' as const,start:addDays(today,1),end:addDays(today,5),applies:{all:true as const},note:null,...extra});
async function refused(work:Promise<unknown>,code:string,kind:typeof RewardTimelineError|typeof RewardOrgError=RewardTimelineError){
 const error=await work.then(()=>null,(e:unknown)=>e);
 expect(error,`expected ${code}`).toBeInstanceOf(kind);expect((error as {code:string}).code).toBe(code);
}

beforeAll(async()=>{
 await migrateTestDb();f=await buildRewardDeskV42Fixture();gr=f.admin;tenant=f.b.tenantId;
 const [unit]=await owner.db.select({cycleId:schema.rewardUnit.cycleId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,f.units.A.id));cycleId=unit.cycleId;
 const [cycle]=await owner.db.select({year:schema.rewardCycle.year}).from(schema.rewardCycle).where(eq(schema.rewardCycle.id,cycleId));year=cycle.year;
},300_000);
afterAll(async()=>{await closeAll();});

describe('0015f666 authority',()=>{
 it('keeps the table closed to the application role, the commands to Group Rewards and the read to the page\'s viewers',async()=>{
  const error=await withTenant(gr,tx=>tx.execute(sql`select 1 from public.reward_cycle_timeline_item limit 1`)).then(()=>null,(err:unknown)=>err);
  expect(String((error as {cause?:{code?:string}})?.cause?.code??(error as {code?:string})?.code)).toBe('42501');
  for(const p of ['ctro','ec','buCeo','ceoA'] as const)
   await refused(saveRewardTimelineItem(f.who[p],{cycleId,id:null,expectedRevision:0,item:activity('Fictional refused')}),'forbidden');
  // CTRO views Organisation & route, so reads the timeline; a Company CEO has no page and reads nothing.
  expect(await timeline(f.who.ctro)).toEqual({items:[],starts:{},previous:false});
  expect((await rewardOrganisation(f.who.ceoA,cycleId)).allowed).toBe(false);
  // A kind that is not an activity, milestone or step (the fixed snapshot is never stored) is refused.
  await refused(saveRewardTimelineItem(gr,{cycleId,id:null,expectedRevision:0,item:{...activity('Fictional snapshot'),kind:'snapshot'}}),'invalid');
  await refused(saveRewardTimelineItem(gr,{cycleId,id:null,expectedRevision:0,item:activity('Fictional backwards',{start:addDays(today,5),end:addDays(today,1)})}),'invalid');
 });
});

describe('0015f666 Copy from last year',()=>{
 it('is refused without a previous year, then copies last year\'s items and step dates one year on',async()=>{
  await refused(copyRewardTimelineFromLastYear(gr,{cycleId}),'noPrevious');
  // Last year: a cycle with its own settings and two items, one deleted.
  const [prev]=await owner.db.insert(schema.rewardCycle).values({tenantId:tenant,name:`Fictional ${year-1} year-end`,year:year-1,createdBy:gr.userId!}).returning();
  await owner.db.execute(sql`insert into reward_year_cycle(tenant_id,year,cycle_id) values(${tenant}::uuid,${year-1},${prev.id}::uuid)`);
  const last={...rewardCycleSettingsDefaults(year-1),due:{bu:`${year-1}-12-12`,returned:null,bg:`${year-1}-12-16`,gr:`${year-1}-12-18`,ctro:`${year}-01-06`,ec:`${year}-01-12`,payroll:`${year}-01-26`},start:{bg:`${year-1}-12-07`}};
  await owner.db.execute(sql`insert into reward_cycle_setting(tenant_id,cycle_id,settings,updated_by) values(${tenant}::uuid,${prev.id}::uuid,${JSON.stringify(last)}::jsonb,${gr.userId}::uuid)`);
  await owner.db.execute(sql`insert into reward_cycle_timeline_item(tenant_id,cycle_id,kind,name,owner_role,start_on,end_on,applies,position,created_by,updated_by,deleted_at) values
   (${tenant}::uuid,${prev.id}::uuid,'activity','Fictional calibration close','gr',${`${year-1}-12-01`}::date,${`${year-1}-12-09`}::date,'{"all":true}',6010,${gr.userId}::uuid,${gr.userId}::uuid,null),
   (${tenant}::uuid,${prev.id}::uuid,'milestone','Fictional deleted milestone',null,${`${year-1}-12-05`}::date,${`${year-1}-12-05`}::date,'{"all":true}',6020,${gr.userId}::uuid,${gr.userId}::uuid,now())`);
  await owner.db.execute(sql`insert into reward_cycle_timeline_item(tenant_id,cycle_id,kind,step_key,name,position,created_by,updated_by)
   values(${tenant}::uuid,${prev.id}::uuid,'step','bg','Fictional BU CEO sign-off',2000,${gr.userId}::uuid,${gr.userId}::uuid)`);
  // This year's settings exist (the copy moves its step dates through the settings owner).
  await saveRewardCycleSettings(gr,{cycleId,expectedRevision:(await rewardOrganisation(gr,cycleId)).value!.revision,settings:rewardCycleSettingsDefaults(year),source:'route'});
  expect((await timeline())!.previous).toBe(true);
  const before=(await prepRows()).length;
  const r=await copyRewardTimelineFromLastYear(gr,{cycleId});
  expect(r).toEqual({items:1,dates:true,year:year-1});
  const t=(await timeline())!;
  expect(t.items.filter(i=>i.kind!=='step').map(i=>[i.name,i.start,i.end])).toEqual([['Fictional calibration close',`${year}-12-01`,`${year}-12-09`]]);
  expect(t.items.find(i=>i.kind==='step')).toMatchObject({stepKey:'bg',name:'Fictional BU CEO sign-off',position:2000});
  const v=(await rewardOrganisation(gr,cycleId)).value!;
  expect(v.settings.due).toMatchObject({bu:`${year}-12-12`,bg:`${year}-12-16`,payroll:rewardTimelineShiftYear(`${year}-01-26`)});
  expect(v.settings.start).toEqual({bg:`${year}-12-07`});
  const rows=await prepRows();expect(rows.length).toBe(before+1);
  expect(rows.at(-1)!.action).toBe('timeline-copied');
  expect(rows.at(-1)!.summary.lines).toEqual(expect.arrayContaining([expect.objectContaining({key:'due.bu',before:`${year}-12-11`,after:`${year}-12-12`}),
   expect.objectContaining({key:'start.bg',before:null,after:`${year}-12-07`})]));
  // Now the cycle has its own items: a second copy is refused.
  await refused(copyRewardTimelineFromLastYear(gr,{cycleId}),'hasItems');
 },180_000);
});

describe('0015f666 items',()=>{
 it('adds, changes, marks done and deletes an item, each with one change-log row and the old and new dates; refuses a stale revision',async()=>{
  const before=(await prepRows()).length;
  await saveRewardTimelineItem(gr,{cycleId,id:null,expectedRevision:0,item:activity('Fictional pre-review',{ownerRole:'bg',applies:{units:[f.units.A.businessUnitId]},note:'Fictional note'})});
  const added=(await items()).find(i=>i.name==='Fictional pre-review')!;
  expect(added).toMatchObject({kind:'activity',ownerRole:'bg',start:addDays(today,1),end:addDays(today,5),applies:{units:[f.units.A.businessUnitId]},note:'Fictional note',revision:1});
  // A new item goes after everything else.
  expect(added.position).toBeGreaterThan(Math.max(...(await timeline())!.items.filter(i=>i.id!==added.id).map(i=>i.position)));
  await saveRewardTimelineItem(gr,{cycleId,id:added.id,expectedRevision:1,item:{...activity('Fictional pre-review'),ownerRole:'bg',start:addDays(today,2),end:addDays(today,8),applies:{units:[f.units.A.businessUnitId]},note:null}});
  await refused(saveRewardTimelineItem(gr,{cycleId,id:added.id,expectedRevision:1,item:activity('Fictional stale')}),'changed');
  await markRewardTimelineItemDone(gr,{cycleId,id:added.id,expectedRevision:2,done:true});
  expect((await items()).find(i=>i.id===added.id)!.doneAt).not.toBeNull();
  // Turned into a milestone: one day.
  await saveRewardTimelineItem(gr,{cycleId,id:added.id,expectedRevision:3,item:{...activity('Fictional pre-review'),kind:'milestone',start:addDays(today,4),end:null}});
  expect((await items()).find(i=>i.id===added.id)).toMatchObject({kind:'milestone',start:addDays(today,4),end:addDays(today,4)});
  await deleteRewardTimelineItem(gr,{cycleId,id:added.id,expectedRevision:4});
  expect((await items()).some(i=>i.id===added.id)).toBe(false);
  // The row is kept as history.
  expect((await owner.db.execute(sql`select 1 from reward_cycle_timeline_item where id=${added.id}::uuid and deleted_at is not null`)).length).toBe(1);
  const rows=(await prepRows()).slice(before);
  expect(rows.map(r=>r.action)).toEqual(['timeline-added','timeline-changed','timeline-done','timeline-changed','timeline-deleted']);
  expect(rows[0].summary.lines).toEqual(expect.arrayContaining([expect.objectContaining({key:'start',before:null,after:addDays(today,1)}),expect.objectContaining({key:'end',before:null,after:addDays(today,5)})]));
  expect(rows[1].summary.lines).toEqual(expect.arrayContaining([expect.objectContaining({key:'start',before:addDays(today,1),after:addDays(today,2)}),
   expect.objectContaining({key:'end',before:addDays(today,5),after:addDays(today,8)}),expect.objectContaining({key:'note',before:'Fictional note',after:null})]));
  expect(rows[2].summary.lines).toEqual([expect.objectContaining({key:'done',before:null,after:'Done'})]);
  expect(rows[4].summary.lines).toEqual(expect.arrayContaining([expect.objectContaining({key:'start',before:addDays(today,4),after:null})]));
 });

 it('renames an approval step but never deletes it, and keeps the steps in route order',async()=>{
  const bg=(await timeline())!.items.find(i=>i.kind==='step'&&i.stepKey==='bg')!;
  await saveRewardTimelineItem(gr,{cycleId,id:null,expectedRevision:bg.revision,item:{kind:'step',stepKey:'bg',name:'Fictional BU CEO review'}});
  const renamed=(await timeline())!.items.find(i=>i.kind==='step'&&i.stepKey==='bg')!;
  expect(renamed).toMatchObject({name:'Fictional BU CEO review',revision:bg.revision+1});
  await refused(deleteRewardTimelineItem(gr,{cycleId,id:renamed.id,expectedRevision:renamed.revision}),'stepFixed');
  const [calibration]=await items();
  const steps=['bu','bg','gr','ctro','ec','payroll'].map(k=>`step:${k}`);
  await refused(reorderRewardTimeline(gr,{cycleId,order:[steps[1],steps[0],...steps.slice(2),calibration.id]}),'stepOrder');
  await refused(reorderRewardTimeline(gr,{cycleId,order:steps}),'invalid');
  await refused(reorderRewardTimeline(gr,{cycleId,order:[...steps,calibration.id,randomUUID()]}),'invalid');
  expect(await reorderRewardTimeline(gr,{cycleId,order:[calibration.id,...steps]})).toEqual({moved:7});
  const t=(await timeline())!;
  expect(t.items.map(i=>i.kind==='step'?`step:${i.stepKey}`:i.id)).toEqual([calibration.id,...steps]);
  expect(await reorderRewardTimeline(gr,{cycleId,order:[calibration.id,...steps]})).toEqual({moved:0});
 });
});

describe('0015f666 the route order is a warning, not a block',()=>{
 it('saves overlapping and out-of-order cycle dates, refuses a start after its end and keeps the PIP / ER rule',async()=>{
  const v=(await rewardOrganisation(gr,cycleId)).value!;
  const overlapping={...v.settings,due:{...v.settings.due,gr:addDays(v.settings.due.bg,-1)},start:{...v.settings.start,bg:addDays(v.settings.due.bu,-3)}};
  const saved=await saveRewardCycleSettings(gr,{cycleId,expectedRevision:v.revision,settings:overlapping,source:'route'});
  expect(saved.revision).toBe(v.revision+1);
  const after=(await rewardOrganisation(gr,cycleId)).value!;
  expect(after.settings.due.gr<after.settings.due.bg).toBe(true);expect(after.issues).toEqual([]);
  await refused(saveRewardCycleSettings(gr,{cycleId,expectedRevision:after.revision,settings:{...after.settings,start:{ec:addDays(after.settings.due.ec,1)}},source:'route'}),'invalid',RewardOrgError);
  await refused(saveRewardCycleSettings(gr,{cycleId,expectedRevision:after.revision,settings:{...after.settings,caseDecisionBy:after.settings.due.bu},source:'route'}),'invalid',RewardOrgError);
  // The database check agrees: an out-of-order route passes, a start after its end does not.
  const valid=async(settings:unknown)=>(await owner.db.execute<{ok:boolean}>(sql`select app.reward_cycle_setting_valid(${JSON.stringify(settings)}::jsonb) as ok`))[0].ok;
  expect(await valid(after.settings)).toBe(true);
  expect(await valid({...after.settings,start:{gr:addDays(after.settings.due.gr,1)}})).toBe(false);
  expect(await valid({...after.settings,start:{nope:after.settings.due.gr}})).toBe(false);
 });
 it('saves one company\'s out-of-order dates and its own start, and refuses a start after its end',async()=>{
  const A=(await rewardOrganisation(gr,cycleId)).value!.companies.find(c=>c.companyId===f.units.A.companyId)!;
  const due={bu:`${year}-12-11`,bg:`${year}-12-09`,gr:`${year}-12-17`,ctro:`${year+1}-01-05`,ec:`${year+1}-01-11`,payroll:`${year+1}-01-25`};
  const r=await saveRewardCompanyRoute(gr,{cycleId,companyId:A.companyId,expectedRevision:A.calendar?.revision??0,due:{...due,start:{bg:`${year}-12-01`}}});
  const t=(await timeline())!;
  expect(t.starts[A.companyId]).toMatchObject({bg:`${year}-12-01`,bu:null});
  await refused(saveRewardCompanyRoute(gr,{cycleId,companyId:A.companyId,expectedRevision:r.revision,due:{...due,start:{gr:`${year}-12-18`}}}),'invalid',RewardOrgError);
  // A start not sent is kept; null puts it back to the cycle's.
  const kept=await saveRewardCompanyRoute(gr,{cycleId,companyId:A.companyId,expectedRevision:r.revision,due:{...due,payroll:`${year+1}-01-26`}});
  expect((await timeline())!.starts[A.companyId]).toMatchObject({bg:`${year}-12-01`});
  await saveRewardCompanyRoute(gr,{cycleId,companyId:A.companyId,expectedRevision:kept.revision,due:{...due,start:{bg:null}}});
  expect((await timeline())!.starts[A.companyId]).toBeUndefined();
 });
});

describe('0015f666 reminders',()=>{
 it('reaches the owner role\'s holders from 7 days before the start until done, on Rewards Home too',async()=>{
  const add=async(name:string,extra:Record<string,unknown>)=>{await saveRewardTimelineItem(gr,{cycleId,id:null,expectedRevision:0,item:activity(name,extra)});return (await items()).find(i=>i.name===name)!;};
  const forA=await add('Fictional CEO briefing for A',{kind:'milestone',ownerRole:'bu',start:addDays(today,6),end:null,applies:{companies:[f.units.A.companyId]}});
  await add('Fictional far CEO task',{ownerRole:'bu',start:addDays(today,10),end:addDays(today,12)});
  await add('Fictional overdue BU CEO task',{ownerRole:'bg',start:addDays(today,-9),end:addDays(today,-2),applies:{units:[f.units.A.businessUnitId]}});
  const grTask=await add('Fictional Group Rewards task',{ownerRole:'gr',start:addDays(today,-1),end:addDays(today,3)});
  await add('Fictional no-owner task',{ownerRole:null,start:today,end:today});
  expect(await reminders(f.who.ceoA)).toEqual(['Fictional CEO briefing for A']);
  expect(await reminders(f.who.ceoB)).toEqual([]);
  // The BU CEO of A's Business Unit sees the overdue item; the other BU CEO does not.
  expect(await reminders(f.who.buCeo)).toEqual(['Fictional overdue BU CEO task']);
  expect(await reminders(f.who.buCeo2)).toEqual([]);
  // Without a Group Rewards grant the HR Admin is not reminded; a whole-group Group Rewards set-up grant reaches them.
  expect(await reminders(gr)).not.toContain('Fictional Group Rewards task');
  await owner.db.execute(sql`insert into reward_setup_grant(tenant_id,user_id,company_id,role,valid_from,created_by,reason)
   values(${tenant}::uuid,${gr.userId}::uuid,null,'gr','2000-01-01',${gr.userId}::uuid,'Fictional whole-group Group Rewards authority')`);
  expect(await reminders(gr)).toContain('Fictional Group Rewards task');
  expect(await reminders(gr)).not.toContain('Fictional no-owner task');
  // From 7 days before: the far task shows three days later.
  expect(await reminders(f.who.ceoB,addDays(today,3))).toEqual(['Fictional far CEO task']);
  const home=await rewardHome(f.who.ceoA,[f.units.A.companyId]);
  expect(home.reminders?.map(r=>[r.name,r.kind,r.ownerRole,r.overdue])).toEqual([['Fictional CEO briefing for A','milestone','bu',false]]);
  // Done: no longer reminded.
  await markRewardTimelineItemDone(gr,{cycleId,id:forA.id,expectedRevision:forA.revision,done:true});
  await markRewardTimelineItemDone(gr,{cycleId,id:grTask.id,expectedRevision:grTask.revision,done:true});
  expect(await reminders(f.who.ceoA)).toEqual([]);expect(await reminders(gr)).not.toContain('Fictional Group Rewards task');
 });
});

describe('0015f666 tenant isolation',()=>{
 it('gives another tenant\'s Group Rewards nothing of this cycle',async()=>{
  const other=await seedBase();await setModule(other.tenantId,'rewards','active');
  const ctx=await entitledCtx(other);
  await refused(saveRewardTimelineItem(ctx,{cycleId,id:null,expectedRevision:0,item:activity('Fictional other tenant')}),'forbidden');
  await refused(copyRewardTimelineFromLastYear(ctx,{cycleId}),'forbidden');
  const [calibration]=await items();
  await refused(deleteRewardTimelineItem(ctx,{cycleId,id:calibration.id,expectedRevision:calibration.revision}),'forbidden');
  const read=await withTenant(ctx,tx=>tx.execute<{r:unknown}>(sql`select app.reward_timeline_items(${cycleId}::uuid) as r`));
  expect(read[0].r).toBeNull();
  expect(await reminders(ctx)).toEqual([]);
  expect((await items()).some(i=>i.name==='Fictional other tenant')).toBe(false);
 });
});
