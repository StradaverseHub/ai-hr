/** Board 606b13aa (Reward Desk v42 Off-Cycle, stage 3 of efe64e48): the Off-Cycle page and its sheets rendered for each
 * v42 user.
 *
 * A Linux loopback preview (test/helpers/owned-visual-preview.ts) serves the actual application on the fictional group of
 * test/helpers/reward-desk-v42-fixture.ts, with the year-end cycle closed for the four companies (posted as the owner,
 * a frozen remainder each), the off-cycle year open, and three requests raised through the service: an ad hoc increment
 * for company A waiting on the BU CEO, company A's mid-year set being prepared, and a promotion draft for company B.
 * Each persona signs in through the development identity cookie; the test checks in the browser what each one lists
 * (the subject never sees their own request; drafts only to the preparing seat and Group Rewards; Payroll none), the
 * actions on the sheets, and saves every screen as rd42-offcycle-<screen>-<persona>.png in the focused evidence directory
 * for comparison with the v42 captures. All names are invented. */
import {afterAll,expect,it} from 'vitest';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {chromium,type Browser,type Page} from 'playwright';
import {and,eq,inArray,sql} from 'drizzle-orm';
import {migrateTestDb,owner,closeAll} from './harness';
import * as s from '../db/schema';
import {LOCALE_COOKIE} from '../i18n/config';
import en from '../messages/en.json';
import {OwnedVisualPreview} from './helpers/owned-visual-preview';
import {openRewardOffcycleYearFixture} from './helpers/rewards-offcycle-fixture';
import {buildRewardDeskV42Fixture,type RewardDeskPersona} from './helpers/reward-desk-v42-fixture';
import {createOffcycleRequest} from '../packs/rewards/service';
import {todayInKualaLumpur} from '../lib/hr-date';

let preview:OwnedVisualPreview|undefined,browser:Browser|undefined;
afterAll(async()=>{
 const results=await Promise.allSettled([browser?.close(),preview?.close()]);await closeAll();
 const failures=results.flatMap(result=>result.status==='rejected'?[result.reason]:[]);
 if(failures.length)throw new AggregateError(failures,'Reward Desk off-cycle rendered cleanup failed');
},30000);

const t=en.rewardDeskOffcycle;
type Item='adhocA'|'setA'|'promoB';
/** What each user lists (v42 Company CEO 10-14, BU CEO 07-09, Group Rewards 20-21, CTRO 06, EC 05, PBP 04). */
const WANT:Record<string,{lists:Item[];waiting:Item[];raise:boolean}>={
 ceoA:{lists:['adhocA','setA'],waiting:[],raise:true},
 ceoB:{lists:['promoB'],waiting:[],raise:true},
 buCeo:{lists:['adhocA'],waiting:['adhocA'],raise:true},
 gr:{lists:['adhocA','setA','promoB'],waiting:[],raise:false},
 ctro:{lists:['adhocA'],waiting:[],raise:false},
 ec:{lists:['adhocA'],waiting:[],raise:false},
 // The PBP is the subject of company A's mid-year recommendation and sees only requests past draft.
 pbp:{lists:['adhocA'],waiting:[],raise:false},
 payroll:{lists:[],waiting:[],raise:false},
};

async function settle(page:Page){
 await page.waitForLoadState('load');
 await page.evaluate(async()=>{await document.fonts.ready;await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));});
}

it('renders the Reward Desk v42 Off-Cycle page and sheets for each user',async({signal})=>{
 const database=new URL(process.env.TEST_DATABASE_URL!);
 expect(['127.0.0.1','localhost'].includes(database.hostname)).toBe(true);expect(database.pathname).toMatch(/test/);
 const evidence=resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR??'/tmp/aihr-reward-desk-offcycle-evidence');
 mkdirSync(evidence,{recursive:true});
 await migrateTestDb();
 const f=await buildRewardDeskV42Fixture();
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(inArray(s.appUser.id,Object.values(f.who).map(ctx=>ctx.userId!)));
 const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
 // Close the year-end cycle for the fixture: every annual review handed to payroll with a frozen remainder, effective
 // 1 January of the budget year, then Group Rewards opens Off-Cycle with a June mid-year window.
 const ids=Object.values(f.units).map(u=>u.id);
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`update reward_unit set status='posted',posted_at=now(),funding_cents='{"standard":400000,"h":0}'::jsonb,policy=jsonb_set(policy,'{effectiveFrom}',to_jsonb(${`${year}-01-01`}::text))
   where id in (${sql.join(ids.map(id=>sql`${id}::uuid`),sql`, `)})`);
 });
 const [annual]=await owner.db.select({cycleId:s.rewardUnit.cycleId}).from(s.rewardUnit).where(eq(s.rewardUnit.id,f.units.A.id));
 await openRewardOffcycleYearFixture(f.b.tenantId,annual.cycleId,f.admin.userId!,{from:`${year+1}-06-01`,to:`${year+1}-06-30`});
 const employee=async(unitId:string,index:number)=>(await owner.db.select({employmentId:s.rewardEntry.employmentId,name:sql<string>`${s.rewardEntry.source}->>'name'`}).from(s.rewardEntry)
  .where(eq(s.rewardEntry.unitId,unitId)).orderBy(sql`${s.rewardEntry.source}->>'name'`))[index];
 const a0=await employee(f.units.A.id,0),a2=await employee(f.units.A.id,2),b0=await employee(f.units.B.id,0);
 const base={type:'increment',reasonCategory:'retention',increaseBp:400,promotionGrade:null,effectiveFrom:`${year}-04-01`,
  justification:'Fictional competing offer for a payroll lead with no ready replacement',roleChange:null,exceptionReason:''};
 const adhocA=await createOffcycleRequest(f.who.ceoA,{...base,companyId:f.units.A.companyId,kind:'adhoc',employmentId:a0.employmentId});
 const setA=await createOffcycleRequest(f.who.ceoA,{...base,companyId:f.units.A.companyId,kind:'midyear',employmentId:a2.employmentId,reasonCategory:'market',increaseBp:300,effectiveFrom:`${year}-03-01`});
 const promoB=await createOffcycleRequest(f.who.ceoB,{...base,companyId:f.units.B.companyId,kind:'adhoc',employmentId:b0.employmentId,type:'promotion',promotionGrade:'13',increaseBp:1000,
  roleChange:{fromTitle:'Fictional logistics executive',toTitle:'Fictional outbound logistics supervisor',whatChanges:'Supervises the outbound team instead of working as one of its executives.',newInRole:'Owns the transport contract with the hauliers.'}});
 // Today falls in the 1 October - 31 January freeze in which nothing is submitted, so the ad hoc request is moved to the
 // BU CEO step as the owner, with its submission decision and its reservation, as the route would leave it.
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);
  await tx.update(s.rewardUnit).set({status:'bg',reservedCents:{standard:20000,h:0}}).where(eq(s.rewardUnit.id,adhocA.unitId));
  await tx.insert(s.rewardDecision).values({tenantId:f.b.tenantId,unitId:adhocA.unitId,actorId:f.who.ceoA.userId!,revision:2,action:'submit',fromStage:'draft',toStage:'bg',reason:base.justification,digest:'fixture'});
 });
 const items:Record<Item,{id:string;name:string;company:string}>={adhocA:{id:adhocA.unitId,name:a0.name,company:f.units.A.company},
  setA:{id:setA.unitId,name:t.setTitle.replace('{company}',f.units.A.company),company:f.units.A.company},promoB:{id:promoB.unitId,name:b0.name,company:f.units.B.company}};
 const origin='http://127.0.0.1:3169';preview=new OwnedVisualPreview(origin,join(evidence,'reward-desk-offcycle-preview.log'),signal,evidence);
 browser=await chromium.launch({channel:'chrome',headless:true});
 await preview.start();
 const results:unknown[]=[];
 const open=async(page:Page,path:string,label:string)=>{const response=await page.goto(`${origin}${path}`,{waitUntil:'domcontentloaded',timeout:180000});
  expect(response?.status(),label).toBe(200);await page.getByRole('heading',{name:t.title,exact:true}).first().waitFor();await settle(page);};
 for(const persona of Object.keys(WANT) as RewardDeskPersona[]){
  signal.throwIfAborted();
  const want=WANT[persona],ctx=f.who[persona];
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  await context.addCookies([{name:'dev_user',value:ctx.userId!,url:origin},{name:LOCALE_COOKIE,value:'en',url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(90000);
  await open(page,'/rewards/offcycle',`${persona} list`);
  const main=(await page.locator('main').innerText()).toLowerCase();
  expect(main).not.toMatch(/missing_message|invalid_message|application error/);
  if(persona!=='payroll'){
   for(const text of [t.title,t.sets,t.balanceHelp])expect(main,`${persona} ${text}`).toContain(text.toLowerCase());
   const rows=await page.getByTestId('offcycle-row').allInnerTexts();
   for(const key of Object.keys(items) as Item[])expect(rows.some(r=>r.includes(items[key].name)),`${persona} lists ${key}`).toBe(want.lists.includes(key));
   expect(main).toContain(t.waiting.replace('{count}',String(want.waiting.length)).toLowerCase());
   expect(await page.getByRole('link',{name:t.newAdhoc,exact:true}).count(),`${persona} raise`).toBe(want.raise?1:0);
  }else expect(await page.getByTestId('offcycle-row').count(),'Payroll lists no off-cycle request').toBe(0);
  await page.screenshot({path:join(evidence,`rd42-offcycle-list-${persona}.png`),fullPage:true});
  // Sheets: the request each user acts on or reads.
  if(persona==='buCeo'||persona==='ctro'){
   await open(page,`/rewards/offcycle?request=${items.adhocA.id}`,`${persona} request sheet`);
   const sheet=page.getByTestId('offcycle-sheet');await sheet.waitFor();
   const text=(await sheet.innerText()).toLowerCase();
   for(const label of [t.sheet.request,t.sheet.checks,t.sheet.leftAfterYe,t.sheet.availableAfter,t.justification])expect(text,`${persona} ${label}`).toContain(label.toLowerCase());
   expect(await sheet.getByRole('button',{name:t.actions.approveSend.replace('{seat}',t.seats.gr)}).count()).toBe(persona==='buCeo'?1:0);
   expect(await sheet.getByRole('button',{name:t.actions.returnTo.replace('{seat}',t.seats.bu)}).count()).toBe(persona==='buCeo'?1:0);
   await page.screenshot({path:join(evidence,`rd42-offcycle-request-${persona}.png`)});
  }
  if(persona==='ceoA'){
   await open(page,`/rewards/offcycle?set=${items.setA.id}`,'ceoA set sheet');
   const sheet=page.getByTestId('offcycle-sheet');await sheet.waitFor();
   const text=(await sheet.innerText()).toLowerCase();
   for(const label of [t.setCount,t.setTotal,t.setAfter,t.setHelp])expect(text).toContain(label.toLowerCase());
   expect(text).toContain(a2.name.toLowerCase());
   expect(await sheet.getByRole('button',{name:t.actions.submitSet.replace('{count}','1')}).count()).toBe(1);
   await page.screenshot({path:join(evidence,`rd42-offcycle-set-${persona}.png`)});
   await open(page,'/rewards/offcycle?new=adhoc','ceoA raise sheet');
   const raise=page.getByTestId('offcycle-sheet');await raise.waitFor();
   await raise.getByLabel(t.form.employee).selectOption({index:1});
   await raise.getByText(t.sheet.leftAfterYe).waitFor();
   const raised=(await raise.innerText()).toLowerCase();
   for(const label of [t.sheet.basicBefore,t.sheet.availableBefore,t.sheet.availableAfter])expect(raised).toContain(label.toLowerCase());
   await page.screenshot({path:join(evidence,`rd42-offcycle-new-${persona}.png`)});
  }
  if(persona==='ceoB'){
   await open(page,`/rewards/offcycle?request=${items.promoB.id}`,'ceoB promotion draft');
   const sheet=page.getByTestId('offcycle-sheet');await sheet.waitFor();
   const text=(await sheet.innerText()).toLowerCase();
   expect(text).toContain(t.roleChange.title.toLowerCase());expect(text).toContain('fictional outbound logistics supervisor');
   expect(await sheet.getByRole('button',{name:t.actions.withdraw}).count()).toBe(1);
   await page.screenshot({path:join(evidence,`rd42-offcycle-promotion-${persona}.png`)});
  }
  results.push({persona,...want});
  await context.close();
 }
 // The earlier routes: settings open Configuration › Eligibility & dates (c0085e6b); a new request opens Off-Cycle.
 const context=await browser.newContext();await context.addCookies([{name:'dev_user',value:f.who.gr.userId!,url:origin}]);
 const page=await context.newPage();
 await page.goto(`${origin}/rewards/offcycle/settings`,{waitUntil:'domcontentloaded',timeout:180000});await page.waitForURL(/\/admin\/rewards\/eligibility(#offcycle)?$/);
 await page.goto(`${origin}/rewards/offcycle/new?kind=midyear`,{waitUntil:'domcontentloaded',timeout:180000});await page.waitForURL(/\/rewards\/offcycle\?new=midyear$/);
 await context.close();
 const [decision]=await owner.db.select({n:sql<number>`count(*)::int`}).from(s.rewardDecision).where(and(eq(s.rewardDecision.unitId,adhocA.unitId)));
 expect(decision.n).toBe(1);
 writeFileSync(join(evidence,'rd42-offcycle-rendered-results.json'),JSON.stringify({source:process.env.AIHR_CI_HEAD,results},null,2));
 expect(results).toHaveLength(Object.keys(WANT).length);
},900_000);
