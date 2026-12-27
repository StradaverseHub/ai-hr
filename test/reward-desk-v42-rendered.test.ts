/** Boards f25224d0, 2a0572ae and 343ae9cf (Reward Desk v42 stage 1): the real routes rendered for each v42 user.
 *
 * A Linux loopback preview (test/helpers/owned-visual-preview.ts) serves the actual application on the fictional group of
 * test/helpers/reward-desk-v42-fixture.ts. Each persona signs in through the development identity cookie and the test
 * checks, in the browser, what that person sees: the Home (greeting, role line, companies table, waiting badge, Payroll's
 * approved-only list, the Cycle readiness card for Group Rewards only), the Reward Desk menu panel with v42's two groups and
 * lines in order, Quick actions offering Budget under APPS to the roles v42 offers it to, the bell's Reward Desk task in
 * v42 wording, and the Cycle readiness page for Group Rewards (refused to everyone else). Every screen is saved as a PNG in
 * the focused evidence directory (desktop width) for the pull request and staging comparison with the v42 captures. */
import {afterAll,expect,it} from 'vitest';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {chromium,type Browser,type Page} from 'playwright';
import {eq,inArray,sql} from 'drizzle-orm';
import {migrateTestDb,owner,closeAll,createAppUser} from './harness';
import * as s from '../db/schema';
import {LOCALE_COOKIE} from '../i18n/config';
import en from '../messages/en.json';
import {OwnedVisualPreview} from './helpers/owned-visual-preview';
import {buildRewardDeskV42Fixture,type RewardDeskPersona} from './helpers/reward-desk-v42-fixture';

let preview:OwnedVisualPreview|undefined,browser:Browser|undefined;
afterAll(async()=>{
 const results=await Promise.allSettled([browser?.close(),preview?.close()]);await closeAll();
 const failures=results.flatMap(result=>result.status==='rejected'?[result.reason]:[]);
 if(failures.length)throw new AggregateError(failures,'Reward Desk rendered cleanup failed');
},30000);

const nav=en.nav as Record<string,string>;
const MENU:Record<string,{managing:string[];configuration:string[];budget:boolean;readiness:boolean}>={
 ceoA:{managing:['Home','Off-Cycle','Analytics'],configuration:[],budget:false,readiness:false},
 buCeo:{managing:['Home','Off-Cycle','Analytics'],configuration:[],budget:false,readiness:false},
 gr:{managing:['Home','Approvals','Off-Cycle','Analytics','Activity'],configuration:['Cycle readiness','Organisation & route','Data Centre','Rules','Matrices','Budgets & limits','Eligibility & dates','Exemptions','Approval Matrix','Access'],budget:true,readiness:true},
 // CTRO edits salary structures, bonus matrices and PAT, so today's change log (Activity) opens for it, as v42 shows.
 // Boards 3d3b46d4 + 7662ab33 (PR 404): a CTRO with configuration authority (here, the CTRO seat on the reviews) opens the
 // companies it configures from Cycle readiness › Companies, so the menu shows Cycle readiness.
 ctro:{managing:['Home','Approvals','Off-Cycle','Analytics','Activity'],configuration:['Cycle readiness','Rules'],budget:true,readiness:false},
 ec:{managing:['Home','Approvals','Off-Cycle','Analytics','Activity'],configuration:['Rules'],budget:true,readiness:false},
 pbp:{managing:['Home','Approvals','Off-Cycle','Analytics','Activity'],configuration:['Rules'],budget:true,readiness:false},
 payroll:{managing:['Home','Approvals','Activity'],configuration:[],budget:false,readiness:false},
};

async function settle(page:Page){
 await page.waitForLoadState('load');
 await page.evaluate(async()=>{await document.fonts.ready;await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));});
}

it('renders the Reward Desk v42 stage 1 screens for each of the seven users',async({signal})=>{
 const database=new URL(process.env.TEST_DATABASE_URL!);
 expect(['127.0.0.1','localhost'].includes(database.hostname)).toBe(true);expect(database.pathname).toMatch(/test/);
 const evidence=resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR??'/tmp/aihr-reward-desk-v42-evidence');
 mkdirSync(evidence,{recursive:true});
 await migrateTestDb();
 const f=await buildRewardDeskV42Fixture();
 const userIds=Object.values(f.who).map(ctx=>ctx.userId!);
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(inArray(s.appUser.id,userIds));
 const origin='http://127.0.0.1:3163';preview=new OwnedVisualPreview(origin,join(evidence,'reward-desk-preview.log'),signal,evidence);
 browser=await chromium.launch({channel:'chrome',headless:true});
 await preview.start();
 const results:unknown[]=[];
 for(const persona of Object.keys(MENU) as RewardDeskPersona[]){
  signal.throwIfAborted();
  const want=MENU[persona],ctx=f.who[persona];
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'dev_user',value:ctx.userId!,url:origin},{name:LOCALE_COOKIE,value:'en',url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(90000);
  // Home.
  const response=await preview.goto(page,'/rewards',{waitUntil:'domcontentloaded',timeout:180000});
  expect(response?.status(),`${persona} /rewards`).toBe(200);
  await page.getByTestId('reward-home-eyebrow').waitFor();await settle(page);
  const main=await page.locator('main').innerText();
  expect(main).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  const readinessCard=await page.getByText(en.rewardHome.readiness.title,{exact:true}).count();
  expect(readinessCard>0,`${persona} readiness card`).toBe(want.readiness);
  if(persona==='payroll'){expect(main).toContain(f.units.C.company);for(const k of ['A','B','D'] as const)expect(main).not.toContain(f.units[k].company);}
  if(persona==='ceoA'){for(const k of ['B','C','D'] as const)expect(main).not.toContain(f.units[k].company);}
  await page.screenshot({path:join(evidence,`rd42-home-${persona}.png`),fullPage:true});
  // Reward Desk menu panel.
  await page.getByRole('button',{name:nav.rewards,exact:true}).first().click();
  const panel=page.locator('[id^="nav-flyout-"],[id^="atelier-flyout-"]').filter({visible:true}).first();
  await panel.waitFor();await settle(page);
  const panelText=await panel.innerText();
  const all=[...want.managing,...want.configuration];
  let last=-1;for(const line of all){const at=panelText.indexOf(line,last+1);expect(at,`${persona} menu line ${line}`).toBeGreaterThan(last);last=at;}
  for(const line of ['Approvals','Activity','Cycle readiness','Data Centre','Access'].filter(l=>!all.includes(l)))expect(panelText.split('\n').map(t=>t.trim())).not.toContain(line);
  await page.screenshot({path:join(evidence,`rd42-menu-${persona}.png`)});
  await page.keyboard.press('Escape');
  // Quick actions: Budget under APPS.
  await page.keyboard.press('Control+k');
  const dialog=page.getByRole('dialog').filter({visible:true}).first();await dialog.waitFor();
  await dialog.locator('input').first().fill('Budget');await settle(page);
  // The palette filters on input; wait for the rail's published entries (or the Go to list) before judging.
  const budgetLink=dialog.getByRole('link',{name:new RegExp(`^${nav.rewardDeskBudget}`)}).first();
  if(want.budget)await budgetLink.waitFor({timeout:20000}).catch(()=>undefined);
  else await dialog.getByText(nav.rewardDeskBudgetsLimits).or(dialog.getByText(en.commandBar.noResults)).first().waitFor({timeout:20000}).catch(()=>undefined);
  await page.screenshot({path:join(evidence,`rd42-quick-actions-${persona}.png`)});
  const budget=await dialog.getByRole('link',{name:new RegExp(`^${nav.rewardDeskBudget}`)}).count();
  expect(budget>0,`${persona} Budget in Quick actions`).toBe(want.budget);
  // Board ab2ec873: the removed pages are no longer offered.
  for(const removed of [nav.rewardDeskAllReviews,nav.rewardDeskPromotions,nav.rewardDeskPatInputs,nav.rewardDeskReviewSetup]){
   await dialog.locator('input').first().fill(removed);await settle(page);
   expect(await dialog.getByRole('link',{name:new RegExp(`^${removed}`)}).count(),`${persona} Quick actions ${removed}`).toBe(0);
  }
  await page.keyboard.press('Escape');
  // Bell: Reward Desk work waiting on this person, in v42 wording.
  await page.getByRole('button',{name:/^Notifications,/}).first().click();await settle(page);
  await page.getByRole('button',{name:new RegExp(`^${en.notifications.tabTasks}`)}).first().click();await settle(page);
  if(persona==='gr')await page.getByText(`${f.units.D.company} is waiting on you`).first().waitFor();
  if(persona==='ceoA')await page.getByText(`${f.units.A.company} was returned to you`).first().waitFor();
  await page.screenshot({path:join(evidence,`rd42-bell-${persona}.png`)});
  await page.keyboard.press('Escape');
  // Cycle readiness: Group Rewards sees the checklist; a CTRO with configuration authority sees the Companies tab only.
  const readiness=await preview.goto(page,'/admin/rewards/cycle-readiness',{waitUntil:'domcontentloaded',timeout:180000});
  if(want.readiness){
   expect(readiness?.status()).toBe(200);
   await page.getByRole('heading',{name:en.nav.rewardDeskCycleReadiness}).first().waitFor();await settle(page);
   expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
   await page.screenshot({path:join(evidence,`rd42-cycle-readiness-${persona}.png`),fullPage:true});
   // A tick saves and the page shows it signed off (the save's address changes, so the page is fetched again).
   // The box is controlled by the saved state: clicking submits, and it shows ticked once the page comes back.
   await page.locator('#rd-C03').click();
   await page.getByText(/^Signed off by /).first().waitFor({timeout:30000});
   expect(await page.locator('#rd-C03').isChecked()).toBe(true);
   await page.screenshot({path:join(evidence,`rd42-cycle-readiness-ticked-${persona}.png`)});
  }else if(persona==='ctro'){
   // Boards 3d3b46d4 + 7662ab33 (PR 404): a CTRO with configuration authority reaches the Companies tab only, never the
   // Group Rewards checklist.
   expect(readiness?.status()).toBe(200);
   await page.getByRole('tab',{name:new RegExp(`^${en.rewardReadiness.tabs.companiesPlain}`)}).first().waitFor();await settle(page);
   expect(await page.getByRole('tab',{name:en.rewardReadiness.tabs.checklist,exact:true}).count(),'ctro must not see the Checklist tab').toBe(0);
   expect(await page.locator('#rd-C03').count(),'ctro must not see the readiness checklist').toBe(0);
   expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
   await page.screenshot({path:join(evidence,`rd42-cycle-readiness-companies-${persona}.png`),fullPage:true});
  }else{
   await page.getByText(en.rewardReadiness.noAccess,{exact:true}).first().waitFor();await settle(page);
   expect(await page.locator('main table').count(),`${persona} must not see the readiness checklist`).toBe(0);
  }
  results.push({persona,menu:all,budget:want.budget,readiness:want.readiness});
  await context.close();
 }
 // Board ab2ec873: every old address opens its new page with its filters; a viewer without access to the new page is
 // refused there, so nothing leaks through the old address. Group Rewards opens each; the Company CEO of A is refused.
 const A=f.units.A.companyId,year=new Date().getUTCFullYear();
 const OLD:{from:string;path:string;search?:RegExp;refused:string|null;testid?:{allowed:string;refused:string}}[]=[
  {from:`/rewards/reviews?company=${A}&stage=draft`,path:'/rewards/approvals',search:new RegExp(`view=list.*co=${A}.*stage=draft`),refused:null},
  {from:`/rewards/promotions?company=${A}&year=${year}`,path:'/rewards/approvals',search:new RegExp(`view=promotions.*company=${A}.*year=${year}`),refused:null,
   testid:{allowed:'approvals-promotions',refused:'approvals-promotions-refused'}},
  {from:'/admin/rewards/review-setup',path:'/admin/rewards/cycle-readiness',refused:en.rewardReadiness.noAccess},
  {from:'/rewards/history-upload',path:'/admin/rewards/data-centre',search:/panel=history/,refused:en.rewardDataCentre.noAccess},
  {from:'/admin/rewards/salary-structures',path:'/admin/rewards/data-centre',search:/panel=structure/,refused:en.rewardDataCentre.noAccess},
  {from:`/admin/rewards/bonus-matrices?year=${year}`,path:'/admin/rewards/matrices',search:new RegExp(`year=${year}`),refused:en.rewardMatrices.noAccess},
  {from:`/admin/rewards/limit-controls?year=${year}`,path:'/admin/rewards/budgets-limits',search:new RegExp(`year=${year}`),refused:en.rewardDeskBudgets.noAccess},
  {from:'/admin/rewards/change-log',path:'/rewards/activity',refused:en.rewardActivity.noAccess},
  // PAT Inputs stays a subpage of Organisation & route (no redirect): it opens with a link back.
  {from:'/admin/rewards/pat-inputs',path:'/admin/rewards/pat-inputs',refused:en.rewardSetup.noAccess},
 ];
 const oldLinks:unknown[]=[];
 for(const persona of ['gr','ceoA'] as const){
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'dev_user',value:f.who[persona].userId!,url:origin},{name:LOCALE_COOKIE,value:'en',url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(90000);
  for(const link of OLD){
   signal.throwIfAborted();
   await preview.goto(page,link.from,{waitUntil:'domcontentloaded',timeout:180000});
   // Some old pages keep a loading boundary, so their redirect completes in the browser after the first response.
   await page.waitForURL(url=>url.pathname===link.path,{timeout:60000}).catch(()=>undefined);await settle(page);
   const at=new URL(page.url());
   expect(at.pathname,`${persona} ${link.from}`).toBe(link.path);
   if(link.search)expect(decodeURIComponent(at.search),`${persona} ${link.from} filters`).toMatch(link.search);
   // A refused page can still be behind its loading boundary after the redirect settles: wait for the refusal itself
   // before reading the text (gates 47086295965 and 47093555027 read it early, on a different page each time).
   if(link.refused&&persona!=='gr')await page.locator('main').getByText(link.refused).first().waitFor({timeout:60000}).catch(()=>undefined);
   const main=await page.locator('main').innerText();
   expect(main).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
   if(link.testid)await page.getByTestId(persona==='gr'?link.testid.allowed:link.testid.refused).first().waitFor();
   if(link.refused)expect(main.includes(link.refused),`${persona} ${link.from} refused`).toBe(persona!=='gr');
   if(link.path==='/rewards/approvals'&&persona==='ceoA')for(const k of ['B','C','D'] as const)expect(main).not.toContain(f.units[k].company);
   if(link.from==='/admin/rewards/pat-inputs'&&persona==='gr')await page.locator('main a[href="/admin/rewards/organisation"]').first().waitFor();
   await page.screenshot({path:join(evidence,`rd42-old-link-${persona}-${link.from.split('?')[0].replaceAll('/','_')}.png`)});
   oldLinks.push({persona,from:link.from,to:at.pathname+at.search});
  }
  await context.close();
 }
 // Board ab2ec873: Off-Cycle, Activity, Data Centre, Eligibility & dates and Budget follow their own Access rows. A Group
 // Rewards login with those five rows set to "—" sees none of those lines, and each typed address is refused.
 const [narrowedPerson]=await owner.db.insert(s.person).values({tenantId:f.b.tenantId,fullName:'Fictional narrowed Group Rewards',primaryEmail:`${randomUUID()}@reward-desk-v42.test`}).returning();
 const narrowed=await createAppUser(f.b.tenantId,narrowedPerson.id,'employee');
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(eq(s.appUser.id,narrowed));
 await owner.db.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${f.b.tenantId}::uuid,${narrowed}::uuid,'gr','2000-01-01',${f.admin.userId!}::uuid,'Fictional group setup authority for the Access rows check')`);
 for(const k of ['A','B','C','D'] as const)await owner.db.insert(s.rewardMember).values({tenantId:f.b.tenantId,unitId:f.units[k].id,userId:narrowed,role:'gr'});
 // Board 44c00a5d (8070): Data Centre and Eligibility & dates are always Full for Group Rewards (locked), so only the
 // three managing rows are narrowed here.
 for(const capability of ['offcycle.view','activity.view','budget.view'])
  await owner.db.execute(sql`insert into reward_role_permission(tenant_id,role,capability,level,allowed,changed_by,reason) values(${f.b.tenantId}::uuid,'gr',${capability},'none',false,${f.admin.userId!}::uuid,'Fictional narrowing for the Reward Desk menu check')`);
 {
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'dev_user',value:narrowed,url:origin},{name:LOCALE_COOKIE,value:'en',url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(90000);
  await preview.goto(page,'/rewards',{waitUntil:'domcontentloaded',timeout:180000});await page.getByTestId('reward-home-eyebrow').waitFor();await settle(page);
  await page.getByRole('button',{name:nav.rewards,exact:true}).first().click();
  const panel=page.locator('[id^="nav-flyout-"],[id^="atelier-flyout-"]').filter({visible:true}).first();
  await panel.waitFor();await settle(page);
  const lines=(await panel.innerText()).split('\n').map(t=>t.trim());
  for(const line of ['Home','Approvals','Analytics','Cycle readiness','Organisation & route','Rules','Data Centre','Eligibility & dates'])expect(lines,`narrowed menu keeps ${line}`).toContain(line);
  for(const line of ['Off-Cycle','Activity'])expect(lines,`narrowed menu drops ${line}`).not.toContain(line);
  await page.screenshot({path:join(evidence,'rd42-menu-gr-narrowed.png')});
  await page.keyboard.press('Escape');
  const refusedAt:[string,string|null][]=[['/rewards/offcycle',en.rewardDeskOffcycle.noAccess],['/rewards/activity',en.rewardActivity.noAccess],
   ['/admin/rewards/change-log',en.rewardActivity.noAccess],['/rewards/budget',null]];
  for(const [address,text] of refusedAt){
   const response=await preview.goto(page,address,{waitUntil:'domcontentloaded',timeout:180000});
   // The old change-log and history-upload addresses redirect in the browser (they keep a loading boundary).
   const lands=address==='/admin/rewards/change-log'?'/rewards/activity':address==='/rewards/history-upload'?'/admin/rewards/data-centre':address;
   await page.waitForURL(url=>url.pathname===lands,{timeout:60000}).catch(()=>undefined);
   if(text)await page.locator('main').getByText(text).first().waitFor({timeout:60000}).catch(()=>undefined);
   await settle(page);
   if(text)expect(await page.locator('main').innerText(),`narrowed ${address}`).toContain(text);
   // notFound() inside the streamed page answers with the not-found screen (the status can stay 200 once streaming started).
   else{await page.getByRole('heading',{name:'404',exact:true}).first().waitFor({timeout:60000});
    expect([200,404],`narrowed ${address}`).toContain(response?.status());
    expect(await page.getByRole('heading',{name:nav.rewardDeskBudget,exact:true}).count(),`narrowed ${address}`).toBe(0);}
   await page.screenshot({path:join(evidence,`rd42-narrowed-${address.replaceAll('/','_')}.png`)});
  }
  await context.close();
 }
 writeFileSync(join(evidence,'rd42-rendered-results.json'),JSON.stringify({source:process.env.AIHR_CI_HEAD,results,oldLinks},null,2));
 expect(results).toHaveLength(7);
},1_500_000);
