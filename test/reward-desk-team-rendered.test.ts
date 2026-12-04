/** Boards 6cf6ad1c, efe64e48 and f156ce40 (Reward Desk v42 stage 2): the real routes rendered for each v42 user.
 *
 * A Linux loopback preview (test/helpers/owned-visual-preview.ts) serves the actual application on the fictional group of
 * test/helpers/reward-desk-v42-fixture.ts. Each persona signs in through the development identity cookie and the test checks,
 * in the browser, what that person sees on the Team Review company form (title, stage, company tabs, Sections 1–3, the Flags
 * panel and the role's own actions), the person card, the Approvals page and Activity. The route moves forward through the
 * real owner between personas (Group Rewards sends to the CTRO, the CTRO to the Executive Chairman), so each user meets the
 * form at their own step. Every screen is saved as a PNG in the focused evidence directory (desktop width) named
 * rd42-team-<page>-<persona>.png for the staging comparison with the v42 captures. */
import {afterAll,expect,it} from 'vitest';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {chromium,type Browser,type Page} from 'playwright';
import {inArray} from 'drizzle-orm';
import {migrateTestDb,owner,closeAll} from './harness';
import * as s from '../db/schema';
import {LOCALE_COOKIE} from '../i18n/config';
import en from '../messages/en.json';
import {decideRewardUnit,getRewardUnit} from '../packs/rewards/service';
import {OwnedVisualPreview} from './helpers/owned-visual-preview';
import {buildRewardDeskV42Fixture,type RewardDeskFixture,type RewardDeskKey,type RewardDeskPersona} from './helpers/reward-desk-v42-fixture';

let preview:OwnedVisualPreview|undefined,browser:Browser|undefined;
afterAll(async()=>{
 const results=await Promise.allSettled([browser?.close(),preview?.close()]);await closeAll();
 const failures=results.flatMap(result=>result.status==='rejected'?[result.reason]:[]);
 if(failures.length)throw new AggregateError(failures,'Reward Desk Team Review rendered cleanup failed');
},30000);

const t=en.rewardTeamReview;
type Step={persona:RewardDeskPersona;unit:RewardDeskKey;buttons:string[];absent:string[];approvals:boolean;activity:boolean;card?:boolean};
const STEPS:Step[]=[
 {persona:'ceoA',unit:'A',buttons:[t.actions.submitToBu],absent:[t.actions.approve,t.actions.return],approvals:false,activity:false,card:true},
 {persona:'buCeo',unit:'B',buttons:[t.actions.approve,t.actions.returnTo.bu],absent:[t.actions.submitToBu],approvals:false,activity:false},
 {persona:'gr',unit:'D',buttons:[t.actions.sendToCtro,t.actions.return],absent:[t.actions.submitToBu],approvals:true,activity:true},
 {persona:'ctro',unit:'D',buttons:[t.actions.sendToEc,t.actions.return],absent:[t.actions.submitToBu],approvals:true,activity:true},
 {persona:'ec',unit:'D',buttons:[t.actions.finalApprove,t.actions.return],absent:[t.actions.submitToBu],approvals:true,activity:true},
 {persona:'pbp',unit:'A',buttons:[],absent:[t.actions.submitToBu,t.actions.approve,t.actions.return],approvals:true,activity:true},
 {persona:'payroll',unit:'C',buttons:[],absent:[t.actions.submitToBu,t.actions.approve,t.actions.return],approvals:true,activity:true},
];
const reason='Fictional reason recorded for the rendered Team Review check';

async function settle(page:Page){
 await page.waitForLoadState('load');
 await page.evaluate(async()=>{await document.fonts.ready;await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));});
}
async function advance(f:RewardDeskFixture,persona:RewardDeskPersona){
 // Move company D to the next persona's step through the real route owner.
 if(persona==='ctro')expect(await decideRewardUnit(f.who.gr,f.units.D.id,(await getRewardUnit(f.admin,f.units.D.id)).unit.revision,'approve',reason)).toBe('ctro');
 if(persona==='ec')expect(await decideRewardUnit(f.who.ctro,f.units.D.id,(await getRewardUnit(f.admin,f.units.D.id)).unit.revision,'approve',reason)).toBe('ec');
}

it('renders the Reward Desk v42 Team Review, Approvals and Activity for each of the seven users',async({signal})=>{
 const database=new URL(process.env.TEST_DATABASE_URL!);
 expect(['127.0.0.1','localhost'].includes(database.hostname)).toBe(true);expect(database.pathname).toMatch(/test/);
 const evidence=resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR??'/tmp/aihr-reward-desk-team-evidence');
 mkdirSync(evidence,{recursive:true});
 await migrateTestDb();
 const f=await buildRewardDeskV42Fixture();
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(inArray(s.appUser.id,Object.values(f.who).map(ctx=>ctx.userId!)));
 const origin='http://127.0.0.1:3166';preview=new OwnedVisualPreview(origin,join(evidence,'reward-desk-team-preview.log'),signal,evidence);
 browser=await chromium.launch({channel:'chrome',headless:true});
 await preview.start();
 const results:unknown[]=[];
 for(const step of STEPS){
  signal.throwIfAborted();
  await advance(f,step.persona);
  const ctx=f.who[step.persona],unit=f.units[step.unit];
  const context=await browser.newContext({viewport:{width:1440,height:960}});
  await context.addCookies([{name:'dev_user',value:ctx.userId!,url:origin},{name:LOCALE_COOKIE,value:'en',url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(90000);
  // Team Review company form.
  const response=await page.goto(`${origin}/rewards/${unit.id}`,{waitUntil:'domcontentloaded',timeout:180000});
  expect(response?.status(),`${step.persona} form`).toBe(200);
  await page.getByRole('heading',{level:1,name:t.title}).waitFor();await settle(page);
  const main=await page.locator('main').innerText();
  expect(main).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  expect(main).toContain(unit.company);
  for(const name of [t.salary.title,t.bonus.title,t.people.title])expect(await page.getByRole('heading',{name,exact:true}).count(),`${step.persona} ${name}`).toBeGreaterThan(0);
  // 251eb59b: no Flags column; the header's Flags (n) button opens the Flags drawer.
  expect(await page.locator('[data-team-review] aside').count(),`${step.persona} no Flags column`).toBe(0);
  const flagsButton=page.locator('[data-team-flags-button]');
  expect(await flagsButton.count(),`${step.persona} Flags button`).toBe(1);
  await flagsButton.click();await page.locator('[data-team-flags]').waitFor();
  expect(await page.getByRole('dialog').getByRole('heading',{name:/^Flags · \d+$/}).count(),`${step.persona} Flags drawer`).toBe(1);
  await page.keyboard.press('Escape');await page.locator('[data-team-flags]').waitFor({state:'detached'});
  // 251eb59b: the People table fits a 1366 px laptop screen beside the side menu without scrolling sideways.
  if(step.persona==='ceoA'){
   await page.setViewportSize({width:1366,height:900});await settle(page);
   const fit=await page.locator('[data-team-people]').evaluate(node=>({scroll:node.scrollWidth,client:node.clientWidth,table:(node.querySelector('table') as HTMLElement|null)?.offsetWidth??0,columns:[...node.querySelectorAll('thead th')].map(th=>Math.round((th as HTMLElement).getBoundingClientRect().width))}));
   writeFileSync(join(evidence,'rd42-team-people-fit-1366.json'),JSON.stringify(fit));
   await page.screenshot({path:join(evidence,'rd42-team-form-ceoA-1366.png'),fullPage:true});
   expect(fit.scroll,`People table width at 1366 px ${JSON.stringify(fit)}`).toBeLessThanOrEqual(fit.client+1);
   await page.setViewportSize({width:1440,height:960});
  }
  for(const name of step.buttons)expect(await page.getByRole('button',{name,exact:true}).count(),`${step.persona} ${name}`).toBeGreaterThan(0);
  for(const name of step.absent)expect(await page.getByRole('button',{name,exact:true}).count(),`${step.persona} no ${name}`).toBe(0);
  // Leakage: the Company CEO never sees another company's name on the form.
  if(step.persona==='ceoA')for(const k of ['B','C','D'] as const)expect(main).not.toContain(f.units[k].company);
  if(step.persona==='ceoA')expect(main).toContain('BU CEO direct report is not listed here');
  if(step.persona==='ctro')expect(main).toContain(t.override.note);
  await page.screenshot({path:join(evidence,`rd42-team-form-${step.persona}.png`),fullPage:true});
  if(step.card){
   await page.locator('[data-team-people] tbody tr th a').first().click();
   await page.getByRole('dialog').waitFor();await settle(page);
   await page.screenshot({path:join(evidence,`rd42-team-person-card-${step.persona}.png`)});
   await page.keyboard.press('Escape');
  }
  // Approvals.
  if(step.approvals){
   const approvals=await page.goto(`${origin}/rewards/approvals`,{waitUntil:'domcontentloaded',timeout:180000});
   expect(approvals?.status()).toBe(200);
   await page.getByRole('heading',{level:1,name:en.rewardApprovals.title}).waitFor();await settle(page);
   const text=await page.locator('main').innerText();
   expect(text).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
   // The v42 Approvals page is held back (owner, 1 December 2026: "Until C"); /rewards/approvals is the existing board,
   // whose listing rule is unchanged, so this file only checks that it renders for each persona.
   await page.screenshot({path:join(evidence,`rd42-team-approvals-${step.persona}.png`),fullPage:true});
  }
  // Activity.
  const activity=await page.goto(`${origin}/rewards/activity`,{waitUntil:'domcontentloaded',timeout:180000});
  expect(activity?.status()).toBe(200);
  await page.getByRole('heading',{level:1,name:en.rewardActivity.title}).waitFor();await settle(page);
  const log=await page.locator('main').innerText();
  expect(log).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  if(step.activity){expect(log).toContain(en.rewardActivity.readOnly);await page.screenshot({path:join(evidence,`rd42-team-activity-${step.persona}.png`),fullPage:true});}
  else expect(log).toContain(en.rewardActivity.noAccess);
  results.push({persona:step.persona,unit:step.unit,buttons:step.buttons,approvals:step.approvals,activity:step.activity});
  await context.close();
 }
 writeFileSync(join(evidence,'rd42-team-rendered-results.json'),JSON.stringify({source:process.env.AIHR_CI_HEAD,results},null,2));
 expect(results).toHaveLength(7);
},1_200_000);
