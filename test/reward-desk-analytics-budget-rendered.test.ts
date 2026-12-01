/** Board efe64e48 (Reward Desk v42 stage 4): the Analytics and Budget pages rendered for each v42 user.
 *
 * A Linux loopback preview (test/helpers/owned-visual-preview.ts) serves the actual application on the fictional group of
 * test/helpers/reward-desk-v42-fixture.ts. Each persona signs in through the development identity cookie and the test
 * checks, in the browser, the v42 Analytics page (both tabs: title, tabs, frame head, KPI cards, charts, breakdown) and
 * the v42 Budget page (Group Rewards, CTRO, Executive Chairman and PBP team; refused to the others) with the companies
 * each may see. Every screen is saved as rd42-analytics-<tab>-<persona>.png / rd42-budget-<tab>-<persona>.png in the
 * focused evidence directory for comparison with the v42 captures. */
import {afterAll,expect,it} from 'vitest';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {chromium,type Browser,type Page} from 'playwright';
import {inArray} from 'drizzle-orm';
import {migrateTestDb,owner,closeAll} from './harness';
import * as s from '../db/schema';
import {LOCALE_COOKIE} from '../i18n/config';
import en from '../messages/en.json';
import {OwnedVisualPreview} from './helpers/owned-visual-preview';
import {buildRewardDeskV42Fixture,type RewardDeskKey,type RewardDeskPersona} from './helpers/reward-desk-v42-fixture';

let preview:OwnedVisualPreview|undefined,browser:Browser|undefined;
afterAll(async()=>{
 const results=await Promise.allSettled([browser?.close(),preview?.close()]);await closeAll();
 const failures=results.flatMap(result=>result.status==='rejected'?[result.reason]:[]);
 if(failures.length)throw new AggregateError(failures,'Reward Desk analytics and budget rendered cleanup failed');
},30000);

const an=en.rewardDeskAnalytics,bud=en.rewardDeskBudget,nav=en.nav as Record<string,string>;
/** Who opens each page and the companies they see on it (v42 seats; the PBP's own company is withheld from Budget). */
const WANT:Record<string,{analytics:RewardDeskKey[];budget:RewardDeskKey[]|null;withheld?:RewardDeskKey[]}>={
 ceoA:{analytics:['A'],budget:null},
 buCeo:{analytics:['A','B'],budget:null},
 gr:{analytics:['A','B','C','D'],budget:['A','B','C','D']},
 ctro:{analytics:['A','B','C','D'],budget:['A','B','C','D']},
 ec:{analytics:['A','B','C','D'],budget:['A','B','C','D']},
 pbp:{analytics:['A','B'],budget:['B'],withheld:['A']},
 // Payroll has no Analytics menu line (v42); the page keeps the analytics owner's own visibility (not asserted here).
 payroll:{analytics:[],budget:null},
};

async function settle(page:Page){
 await page.waitForLoadState('load');
 await page.evaluate(async()=>{await document.fonts.ready;await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));});
}

it('renders the Reward Desk v42 Analytics and Budget pages for each user',async({signal})=>{
 const database=new URL(process.env.TEST_DATABASE_URL!);
 expect(['127.0.0.1','localhost'].includes(database.hostname)).toBe(true);expect(database.pathname).toMatch(/test/);
 const evidence=resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR??'/tmp/aihr-reward-desk-analytics-budget-evidence');
 mkdirSync(evidence,{recursive:true});
 await migrateTestDb();
 const f=await buildRewardDeskV42Fixture();
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(inArray(s.appUser.id,Object.values(f.who).map(ctx=>ctx.userId!)));
 const origin='http://127.0.0.1:3164';preview=new OwnedVisualPreview(origin,join(evidence,'reward-desk-analytics-budget-preview.log'),signal,evidence);
 browser=await chromium.launch({channel:'chrome',headless:true});
 await preview.start();
 const all:RewardDeskKey[]=['A','B','C','D'];
 const results:unknown[]=[];
 for(const persona of Object.keys(WANT) as RewardDeskPersona[]){
  signal.throwIfAborted();
  const want=WANT[persona],ctx=f.who[persona];
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  await context.addCookies([{name:'dev_user',value:ctx.userId!,url:origin},{name:LOCALE_COOKIE,value:'en',url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(90000);
  // Analytics, both tabs.
  for(const view of ['salary','bonus'] as const){
   const response=await page.goto(`${origin}/rewards/analytics?view=${view}`,{waitUntil:'domcontentloaded',timeout:180000});
   expect(response?.status(),`${persona} analytics ${view}`).toBe(200);
   await page.getByRole('heading',{name:nav.rewardDeskAnalytics,exact:true}).first().waitFor();await settle(page);
   const main=await page.locator('main').innerText();
   expect(main).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
   expect(main).toContain(an.subtitle);
   expect(await page.getByRole('tab',{name:view==='salary'?an.salary:an.bonus,selected:true}).count()).toBe(1);
   if(persona==='payroll'){await page.screenshot({path:join(evidence,`rd42-analytics-${view}-${persona}.png`),fullPage:true});continue;}
   for(const key of all)expect(main.includes(f.units[key].company),`${persona} analytics ${key}`).toBe(want.analytics.includes(key));
   if(view==='salary')for(const text of [an.monthlyBefore,an.rangeOverview,an.positionByGrade,an.positionByTalent,an.breakdown])expect(main,`${persona} ${text}`).toContain(text);
   else for(const text of [an.bonusPayout,an.bonusGradeHeat,an.bonusByPerformance,an.bonusSpread,an.poolByUnit,an.bonusByGradeBand])expect(main,`${persona} ${text}`).toContain(text);
   await page.screenshot({path:join(evidence,`rd42-analytics-${view}-${persona}.png`),fullPage:true});
  }
  // Budget, both tabs.
  for(const tab of ['salary','bonus'] as const){
   const response=await page.goto(`${origin}/rewards/budget${tab==='bonus'?'?tab=bonus':''}`,{waitUntil:'domcontentloaded',timeout:180000});
   if(!want.budget){
    // Not found (the development server streams the not-found page with status 200 once rendering started).
    expect(response?.status(),`${persona} budget refused`).not.toBe(500);
    await settle(page);
    expect(await page.getByTestId('budget-salary-table').count(),`${persona} must not see Budget`).toBe(0);
    expect(await page.getByTestId('budget-kpi-salary').count(),`${persona} must not see Budget`).toBe(0);
    expect(await page.locator('body').innerText()).not.toContain(bud.kpiBonus);
    if(tab==='salary')await page.screenshot({path:join(evidence,`rd42-budget-refused-${persona}.png`)});
    continue;
   }
   expect(response?.status(),`${persona} budget ${tab}`).toBe(200);
   // The router keeps the previous tab's page hidden in the DOM; wait for the visible table.
   await page.getByTestId(tab==='salary'?'budget-salary-table':'budget-bonus-table').filter({visible:true}).first().waitFor();await settle(page);
   const main=await page.locator('main').innerText();
   expect(main).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
   const table=await page.getByTestId(tab==='salary'?'budget-salary-table':'budget-bonus-table').filter({visible:true}).first().innerText();
   for(const key of all)expect(table.includes(f.units[key].company),`${persona} budget ${key}`).toBe(want.budget.includes(key));
   for(const key of want.withheld??[])expect(main).toContain(bud.withheldRestricted.replace('{company}',f.units[key].company));
   expect(main).toContain(bud.kpiSalary);expect(main).toContain(bud.kpiBonus);
   // The confirmed exemption is Group Rewards' to see (reward_governance).
   if(persona==='gr')expect(table).toContain(bud.exempt);
   await page.screenshot({path:join(evidence,`rd42-budget-${tab}-${persona}.png`),fullPage:true});
  }
  results.push({persona,analytics:want.analytics,budget:want.budget});
  await context.close();
 }
 writeFileSync(join(evidence,'rd42-analytics-budget-rendered-results.json'),JSON.stringify({source:process.env.AIHR_CI_HEAD,results},null,2));
 expect(results).toHaveLength(Object.keys(WANT).length);
},900_000);
