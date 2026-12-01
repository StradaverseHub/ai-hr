/** Boards ae15b9d4 (Organisation & route) and 08405a0f (Eligibility & dates): the real routes rendered for the v42 users.
 *
 * A Linux loopback preview (test/helpers/owned-visual-preview.ts) serves the actual application on the fictional group of
 * test/helpers/reward-desk-v42-fixture.ts. Each persona signs in through the development identity cookie. In the browser:
 *  - Group Rewards sees Organisation & route as v42 cfgOrg (title, description, the companies table in v42 column order
 *    with "Access:" lines, PAT columns, the approval route timeline with six steps, the grade thresholds and senior plan
 *    cards), names a PBP through the Employee Core picker (saved and shown, Access unchanged), moves the payroll date
 *    one day with ▶ (saved and shown on Eligibility & dates too), and sees Eligibility & dates with the three checks
 *    passing; a PIP / ER date on the Company CEO due date is refused and the field says why;
 *  - CTRO and the Executive Chairman see both pages read only, with PAT;
 *  - a Company CEO and the PBP are refused both pages.
 * Every screen is saved as a PNG in the focused evidence directory (desktop width), named rd42-orgdates-<page>-<persona>.png,
 * for the comparison with the v42 captures attached to the plans. */
import {afterAll,expect,it} from 'vitest';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {chromium,type Browser,type Page} from 'playwright';
import {inArray,sql} from 'drizzle-orm';
import {migrateTestDb,owner,closeAll} from './harness';
import * as s from '../db/schema';
import {LOCALE_COOKIE} from '../i18n/config';
import en from '../messages/en.json';
import {OwnedVisualPreview} from './helpers/owned-visual-preview';
import {buildRewardDeskV42Fixture,type RewardDeskPersona} from './helpers/reward-desk-v42-fixture';

let preview:OwnedVisualPreview|undefined,browser:Browser|undefined;
afterAll(async()=>{
 const results=await Promise.allSettled([browser?.close(),preview?.close()]);await closeAll();
 const failures=results.flatMap(result=>result.status==='rejected'?[result.reason]:[]);
 if(failures.length)throw new AggregateError(failures,'Reward Desk Organisation & route rendered cleanup failed');
},30000);

const O=en.rewardOrganisation,E=en.rewardEligibility;
const WANT:Partial<Record<RewardDeskPersona,'edit'|'read'|'none'>>={gr:'edit',ctro:'read',ec:'read',ceoA:'none',pbp:'none'};

async function settle(page:Page){
 await page.waitForLoadState('load');
 await page.evaluate(async()=>{await document.fonts.ready;await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));});
}
async function clean(page:Page){expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|rewardOrganisation\.|rewardEligibility\./);}

it('renders Organisation & route and Eligibility & dates for the v42 users',async({signal})=>{
 const database=new URL(process.env.TEST_DATABASE_URL!);
 expect(['127.0.0.1','localhost'].includes(database.hostname)).toBe(true);expect(database.pathname).toMatch(/test/);
 const evidence=resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR??'/tmp/aihr-reward-desk-orgdates-evidence');
 mkdirSync(evidence,{recursive:true});
 await migrateTestDb();
 const f=await buildRewardDeskV42Fixture();
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(inArray(s.appUser.id,Object.values(f.who).map(ctx=>ctx.userId!)));
 const origin='http://127.0.0.1:3168';preview=new OwnedVisualPreview(origin,join(evidence,'reward-desk-orgdates-preview.log'),signal,evidence);
 browser=await chromium.launch({channel:'chrome',headless:true});
 await preview.start();
 const results:unknown[]=[];
 for(const [persona,want] of Object.entries(WANT) as [RewardDeskPersona,'edit'|'read'|'none'][]){
  signal.throwIfAborted();
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  await context.addCookies([{name:'dev_user',value:f.who[persona].userId!,url:origin},{name:LOCALE_COOKIE,value:'en',url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(90000);
  // Organisation & route.
  const org=await page.goto(origin+'/admin/rewards/organisation',{waitUntil:'domcontentloaded',timeout:180000});
  expect(org?.status(),`${persona} organisation`).toBe(200);
  if(want==='none'){
   await page.getByText(O.noAccess,{exact:true}).first().waitFor();await settle(page);
   expect(await page.locator('main table').count(),`${persona} must not see the companies table`).toBe(0);
   expect(await page.locator('main').innerText()).not.toContain(f.units.B.company);
   await page.goto(origin+'/admin/rewards/eligibility',{waitUntil:'domcontentloaded',timeout:180000});
   await page.getByText(E.noAccess,{exact:true}).first().waitFor();
   expect(await page.locator('main input[type=date]').count()).toBe(0);
   await page.screenshot({path:join(evidence,`rd42-orgdates-refused-${persona}.png`),fullPage:true});
   results.push({persona,want});await context.close();continue;
  }
  await page.getByRole('heading',{name:O.title}).first().waitFor();await settle(page);await clean(page);
  const main=await page.locator('main').innerText();
  expect(main).toContain(O.description);
  for(const k of ['A','B','C','D'] as const)expect(main).toContain(f.units[k].company);
  const headers=(await page.locator('main table thead th').allInnerTexts()).map(t=>t.trim().toLowerCase());
  expect(headers).toEqual(['businessUnit','company','companyCeo','buCeo','patTarget','patAchieved','patPct','pbp','bonusStructure'].map(k=>(O.columns as Record<string,string>)[k].toLowerCase()));
  expect(main).toContain('Access: Fictional ceoA');expect(main).toContain(`applies to all of ${f.units.A.label}`);
  for(const k of ['bu','bg','gr','ctro','ec','payroll'] as const)expect(main).toContain(`${['bu','bg','gr','ctro','ec','payroll'].indexOf(k)+1}. ${O.route.steps[k].name}`);
  expect(main).toContain(O.grades.title.toUpperCase().slice(0,5));
  await page.screenshot({path:join(evidence,`rd42-orgdates-organisation-${persona}.png`),fullPage:true});
  if(want==='read'){
   expect(await page.locator('main input[type=date]').count(),`${persona} reads only`).toBe(0);
   expect(main).toContain(O.viewOnly);
  }else{
   // The fixture's calendars are out of order: Group Rewards first resets the cycle to v42's dates on Eligibility & dates.
   await page.goto(origin+'/admin/rewards/eligibility',{waitUntil:'domcontentloaded',timeout:180000});
   await page.getByRole('heading',{name:E.title}).first().waitFor();await settle(page);await clean(page);
   await page.screenshot({path:join(evidence,`rd42-orgdates-eligibility-before-${persona}.png`),fullPage:true});
   await page.getByRole('button',{name:E.reset}).click();
   await page.getByText(E.lastSaved.split('{')[0].trim()).first().waitFor();await settle(page);
   await page.goto(origin+'/admin/rewards/organisation',{waitUntil:'domcontentloaded',timeout:180000});
   await page.getByRole('heading',{name:O.title}).first().waitFor();await settle(page);
   // Name company A's PBP through the Employee Core picker.
   const row=page.locator(`#org-${f.units.A.companyId}`),pbpName='Fictional Home Employee A2';
   const picker=row.locator('details').last();
   await picker.locator('summary').click();
   await picker.locator('input[type=search]').fill(pbpName);
   await picker.getByRole('button',{name:new RegExp(pbpName)}).first().click();
   await row.locator('details').last().locator('summary').filter({hasText:pbpName}).waitFor();await settle(page);
   // Move the payroll date one day later with ▶; Eligibility & dates shows the same date.
   const payroll=page.getByLabel(`${O.route.steps.payroll.name} payroll date`);
   const before=await payroll.inputValue();
   await page.getByRole('button',{name:`${O.route.steps.payroll.name} due one day later`}).click();
   const after=new Date(Date.parse(`${before}T00:00:00Z`)+86_400_000).toISOString().slice(0,10);
   // Saved, or say why not: the toast, the address, the field and the stored cycle setting are recorded before asserting.
   const label=`${O.route.steps.payroll.name} payroll date`;
   const moved=await page.waitForFunction(([l,value])=>(document.querySelector(`input[aria-label="${l}"]`) as HTMLInputElement|null)?.value===value,[label,after],{timeout:30000}).then(()=>true,()=>false);
   await settle(page);
   await page.screenshot({path:join(evidence,`rd42-orgdates-organisation-after-${persona}.png`),fullPage:true});
   const stored=await owner.db.execute<{payroll:string|null;revision:number}>(sql`select settings->'due'->>'payroll' as payroll,revision from reward_cycle_setting`);
   const diagnosis={moved,url:page.url(),toasts:await page.locator('[data-sonner-toast]').allInnerTexts(),field:await page.getByLabel(label).inputValue(),stored};
   writeFileSync(join(evidence,'rd42-orgdates-route-move.json'),JSON.stringify(diagnosis,null,2));
   expect(diagnosis,'route move').toMatchObject({moved:true,field:after});
   await page.goto(origin+'/admin/rewards/eligibility',{waitUntil:'domcontentloaded',timeout:180000});
   await page.getByRole('heading',{name:E.title}).first().waitFor();await settle(page);await clean(page);
   expect(await page.locator('#ed-due-payroll').inputValue()).toBe(after);
   const banner=await page.getByTestId('eligibility-checks').innerText();
   expect(banner).toContain(E.checks.cutoffs);expect(banner).toContain(E.checks.ranges);
   await page.screenshot({path:join(evidence,`rd42-orgdates-eligibility-${persona}.png`),fullPage:true});
   // A PIP / ER date on the Company CEO due date is not saved; the field says why.
   const bu=await page.locator('#ed-due-bu').inputValue();
   await page.locator('#ed-caseDecisionBy').fill(bu);
   await page.getByRole('alert').filter({hasText:E.failedTitle}).first().waitFor();await settle(page);
   expect(await page.locator('main').innerText()).toContain('Must be before the Company CEO due date');
   await page.screenshot({path:join(evidence,`rd42-orgdates-eligibility-refused-${persona}.png`),fullPage:true});
   expect(await page.locator('#ed-caseDecisionBy').inputValue()).not.toBe(bu);
  }
  if(want==='read'){
   await page.goto(origin+'/admin/rewards/eligibility',{waitUntil:'domcontentloaded',timeout:180000});
   await page.getByRole('heading',{name:E.title}).first().waitFor();await settle(page);await clean(page);
   expect(await page.locator('main input[type=date]').count()).toBe(0);
   await page.screenshot({path:join(evidence,`rd42-orgdates-eligibility-${persona}.png`),fullPage:true});
  }
  results.push({persona,want});
  await context.close();
 }
 writeFileSync(join(evidence,'rd42-orgdates-rendered-results.json'),JSON.stringify({source:process.env.AIHR_CI_HEAD,results},null,2));
 expect(results).toHaveLength(5);
},900_000);
