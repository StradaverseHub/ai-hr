/** Boards e19d105a, 112d05a0 and 5cbc73b6 (Reward Desk v42 stage 2): Data Centre and Matrices rendered for the v42 users.
 *
 * A Linux loopback preview (test/helpers/owned-visual-preview.ts) serves the actual application on the fictional group of
 * test/helpers/reward-desk-v42-fixture.ts. Each persona signs in through the development identity cookie and the test
 * checks in the browser: Group Rewards sees Data sets (Ratings and reward history and Salary structure, with the sync
 * status line; 88e26a6f removed the Employee data and Company data boxes) and the Data check (tiles, filters, people, Certify) with no pay figure, and Matrices (merit, bonus months,
 * branch factors); the PBP sees only the Data check of their own companies and, on Matrices, the year's Branch performance
 * rating table read only (36a2e10b); a Company CEO is refused both. Every screen is
 * saved as rd42-datacentre-<page>-<persona>.png in the focused evidence directory for comparison with the v42 captures. */
import {afterAll,expect,it} from 'vitest';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {chromium,type Browser,type Page} from 'playwright';
import {inArray} from 'drizzle-orm';
import {migrateTestDb,owner,closeAll} from './harness';
import * as s from '../db/schema';
import {LOCALE_COOKIE} from '../i18n/config';
import en from '../messages/en.json';
import {todayInKualaLumpur} from '../lib/hr-date';
import {OwnedVisualPreview} from './helpers/owned-visual-preview';
import {buildRewardDeskV42Fixture,type RewardDeskPersona} from './helpers/reward-desk-v42-fixture';

let preview:OwnedVisualPreview|undefined,browser:Browser|undefined;
afterAll(async()=>{
 const results=await Promise.allSettled([browser?.close(),preview?.close()]);await closeAll();
 const failures=results.flatMap(result=>result.status==='rejected'?[result.reason]:[]);
 if(failures.length)throw new AggregateError(failures,'Data Centre rendered cleanup failed');
},30000);

const dc=en.rewardDataCentre,mx=en.rewardMatrices;
// 36a2e10b (approved plan and mockup, 4 December 2026): the Branch factors tab carries the year's Branch performance rating
// table below the factors, in place of the old list of per-review rating tables; a PBP sees that table alone, read only.
const ratingTitle=en.rewardBranchRatings.title.replace('{year}',todayInKualaLumpur().slice(0,4));
async function settle(page:Page){
 await page.waitForLoadState('load');
 await page.evaluate(async()=>{await document.fonts.ready;await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));});
}
const clean=async(page:Page)=>{const text=await page.locator('main').innerText();expect(text).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);return text;};

it('renders the Data Centre and Matrices for Group Rewards, the PBP and a Company CEO',async({signal})=>{
 const database=new URL(process.env.TEST_DATABASE_URL!);
 expect(['127.0.0.1','localhost'].includes(database.hostname)).toBe(true);expect(database.pathname).toMatch(/test/);
 const evidence=resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR??'/tmp/aihr-reward-desk-datacentre-evidence');
 mkdirSync(evidence,{recursive:true});
 await migrateTestDb();
 const f=await buildRewardDeskV42Fixture();
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(inArray(s.appUser.id,Object.values(f.who).map(ctx=>ctx.userId!)));
 const origin='http://127.0.0.1:3165';preview=new OwnedVisualPreview(origin,join(evidence,'reward-desk-datacentre-preview.log'),signal,evidence);
 browser=await chromium.launch({channel:'chrome',headless:true});
 await preview.start();
 const results:unknown[]=[];
 for(const persona of ['gr','pbp','ceoA'] as RewardDeskPersona[]){
  signal.throwIfAborted();
  const ctx=f.who[persona];
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'dev_user',value:ctx.userId!,url:origin},{name:LOCALE_COOKIE,value:'en',url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(90000);
  // Data check.
  const check=await page.goto(origin+'/admin/rewards/data-centre?tab=check',{waitUntil:'domcontentloaded',timeout:180000});
  expect(check?.status(),`${persona} data check`).toBe(200);
  if(persona==='ceoA'){
   await page.getByText(dc.noAccess,{exact:true}).first().waitFor();await settle(page);
   expect(await page.locator('main table').count()).toBe(0);
  }else{
   await page.getByText(dc.tiles.increment,{exact:true}).first().waitFor();await settle(page);
   const text=await clean(page);
   for(const label of [dc.tiles.notIncrement,dc.tiles.bonus,dc.tiles.flagged,dc.tiles.blockers,dc.filters.all,dc.columns.decision])expect(text,`${persona} ${label}`).toContain(label);
   // No pay figure: the fixture's basic salary (RM 5,000) never appears.
   expect(text).not.toMatch(/5,000|5000\.00|RM\s?5/);
   // 88e26a6f: Group Rewards and the PBP both see the one read-only sync status line (no refresh link before the final data).
   expect(await page.locator('main [role="status"][data-sync-state]').count(),`${persona} status line`).toBe(1);
   if(persona==='pbp'){for(const k of ['C','D'] as const)expect(text).not.toContain(f.units[k].company);expect(text).not.toContain(dc.certify.title);}
   else expect(text).toContain(dc.certify.title);
  }
  await page.screenshot({path:join(evidence,`rd42-datacentre-check-${persona}.png`),fullPage:true});
  // Data sets: Group Rewards only (others see the Data check).
  if(persona==='gr'){
   await page.goto(origin+'/admin/rewards/data-centre?tab=up',{waitUntil:'domcontentloaded',timeout:180000});
   await page.getByRole('heading',{name:dc.sets.ratings.title}).first().waitFor();await settle(page);
   const text=await clean(page);
   for(const label of [dc.sets.ratings.title,dc.structure.title,dc.sets.note])expect(text).toContain(label);
   // 88e26a6f: no Employee data or Company data box and no manual refresh; one status line under the title.
   for(const name of ['Employee data','Company data'])expect(await page.getByRole('heading',{name,exact:true}).count()).toBe(0);
   for(const label of ['Fields received','Fields used',dc.refresh.button])expect(text).not.toContain(label);
   const line=page.locator('main [role="status"][data-sync-state]');expect(await line.count()).toBe(1);
   expect(await line.innerText()).toContain(dc.sync.asAt.replace('{year}',''));
   await page.screenshot({path:join(evidence,`rd42-datacentre-sets-${persona}.png`),fullPage:true});
  }
  // Matrices.
  const matrices=await page.goto(origin+'/admin/rewards/matrices',{waitUntil:'domcontentloaded',timeout:180000});
  expect(matrices?.status()).toBe(200);
  if(persona==='gr'){
   await page.getByRole('heading',{name:mx.title}).first().waitFor();await settle(page);
   const text=await clean(page);
   // e87723c4: three tabs; the merit matrix tab opens first with its version actions and the 2026 defaults.
   for(const label of ['SSTAR',mx.tabs.merit,mx.tabs.bonus,mx.tabs.branch,mx.merit.saveDraft,mx.merit.saveActive,mx.merit.history,mx.merit.checkTitle])expect(text).toContain(label);
   expect(await page.getByRole('textbox',{name:'SCORE In Range'}).inputValue()).toBe('4.5');
   for(const [tab,labels] of [['bonus',['JG 22',mx.bonus.reset]],['branch',['Non-exec',mx.branch.reset,ratingTitle]]] as const){
    await page.goto(origin+'/admin/rewards/matrices?tab='+tab,{waitUntil:'domcontentloaded',timeout:180000});
    await page.getByRole('heading',{name:mx.title}).first().waitFor();await settle(page);
    // Section headings render in capitals (text-transform), so compare case-insensitively.
    const tabText=(await clean(page)).toLowerCase();for(const label of labels)expect(tabText).toContain(label.toLowerCase());
    await page.screenshot({path:join(evidence,`rd42-datacentre-matrices-${tab}-${persona}.png`),fullPage:true});
   }
   await page.goto(origin+'/admin/rewards/matrices',{waitUntil:'domcontentloaded',timeout:180000});await settle(page);
  }else if(persona==='pbp'){
   // 36a2e10b (approved plan, 4 December 2026: "PBPs can view"): a PBP without Matrices rights sees the year's Branch
   // performance rating table alone, read only, and none of the matrices.
   await page.getByText(mx.ratingsOnly,{exact:true}).first().waitFor();await settle(page);
   const text=await clean(page);
   expect(text.toLowerCase()).toContain(ratingTitle.toLowerCase());
   for(const label of [mx.noAccess,mx.tabs.merit,mx.merit.saveActive,en.rewardBranchRatings.add])expect(text).not.toContain(label);
  }else{
   await page.getByText(mx.noAccess,{exact:true}).first().waitFor();await settle(page);
  }
  await page.screenshot({path:join(evidence,`rd42-datacentre-matrices-${persona}.png`),fullPage:true});
  results.push({persona});
  await context.close();
 }
 writeFileSync(join(evidence,'rd42-datacentre-rendered-results.json'),JSON.stringify({source:process.env.AIHR_CI_HEAD,results},null,2));
 expect(results).toHaveLength(3);
},900_000);
