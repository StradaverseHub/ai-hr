/** Boards ae15b9d4 (Organisation & route) and 08405a0f (Eligibility & dates): the real routes rendered for the v42 users.
 *
 * A Linux loopback preview (test/helpers/owned-visual-preview.ts) serves the actual application on the fictional group of
 * test/helpers/reward-desk-v42-fixture.ts. Each persona signs in through the development identity cookie. In the browser:
 *  - Group Rewards sees Organisation & route as v42 cfgOrg (title, description, the Companies grid in the column order
 *    of board 27025296 with no PBP column, PAT columns, the approval route timeline with six steps, the grade thresholds
 *    and senior plan cards); in the grid picks company A's Company CEO through the Employee Core picker and types PAT in
 *    ringgit and sen (the % shows 2 decimals at once, the cells stay highlighted), saves them together with
 *    "Save changes (3)" (stored and shown after the redraw); moves the Payroll step's end date one day on the cycle timeline (saved and shown on
 *    Eligibility & dates too), and sees Eligibility & dates with the three checks passing; a PIP / ER date on the
 *    Company CEO due date is refused and the field says why;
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
  const org=await preview.goto(page,'/admin/rewards/organisation',{waitUntil:'domcontentloaded',timeout:180000});
  expect(org?.status(),`${persona} organisation`).toBe(200);
  if(want==='none'){
   await page.getByText(O.noAccess,{exact:true}).first().waitFor();await settle(page);
   expect(await page.locator('main table').count(),`${persona} must not see the companies table`).toBe(0);
   expect(await page.locator('main').innerText()).not.toContain(f.units.B.company);
   await preview.goto(page,'/admin/rewards/eligibility',{waitUntil:'domcontentloaded',timeout:180000});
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
  // 27025296: the final column order, no PBP column.
  expect(headers).toEqual(['businessUnit','company','companyCeo','buCeo','patTarget','patAchieved','patPct','bonusStructure'].map(k=>(O.columns as Record<string,string>)[k].toLowerCase()));
  expect(main).toContain(O.grid.title);expect(main).toContain(O.grid.importExport);
  for(const k of ['bu','bg','gr','ctro','ec','payroll'] as const)expect(main).toContain(`${['bu','bg','gr','ctro','ec','payroll'].indexOf(k)+1}. ${O.route.steps[k].name}`);
  expect(main).toContain(O.grades.title.toUpperCase().slice(0,5));
  await page.screenshot({path:join(evidence,`rd42-orgdates-organisation-${persona}.png`),fullPage:true});
  if(want==='read'){
   expect(await page.locator('main input[type=date]').count(),`${persona} reads only`).toBe(0);
   expect(main).toContain(O.viewOnly);
  }else{
   // The fixture's calendars are out of order: Group Rewards first resets the cycle to v42's dates on Eligibility & dates.
   await preview.goto(page,'/admin/rewards/eligibility',{waitUntil:'domcontentloaded',timeout:180000});
   await page.getByRole('heading',{name:E.title}).first().waitFor();await settle(page);await clean(page);
   await page.screenshot({path:join(evidence,`rd42-orgdates-eligibility-before-${persona}.png`),fullPage:true});
   await page.getByRole('button',{name:E.reset}).click();
   await page.getByText(E.lastSaved.split('{')[0].trim()).first().waitFor();await settle(page);
   await preview.goto(page,'/admin/rewards/organisation',{waitUntil:'domcontentloaded',timeout:180000});
   await page.getByRole('heading',{name:O.title}).first().waitFor();await settle(page);
   // 27025296: pick company A's Company CEO and type its PAT in ringgit and sen; nothing is saved until Save changes.
   const A=f.units.A,ceoName='Fictional Home Employee B0';
   await page.getByRole('button',{name:`${O.columns.companyCeo} for ${A.company}`}).click();
   await page.getByLabel(O.grid.pickerSearch,{exact:true}).fill(ceoName);
   await page.getByRole('button',{name:new RegExp(ceoName)}).first().click();
   await page.getByLabel(`PAT target for ${A.company}`).fill('8,500,000.00');
   await page.getByLabel(`PAT achieved for ${A.company}`).fill('8106450');
   const row=page.locator(`#org-${A.companyId}`);
   expect(await row.getByTestId('org-pat-pct').innerText()).toBe('95.37%');
   const saveButton=page.getByRole('button',{name:'Save changes (3)'});
   await saveButton.waitFor();await settle(page);
   await page.screenshot({path:join(evidence,`rd42-orgdates-organisation-grid-edited-${persona}.png`),fullPage:true});
   expect(await owner.db.execute(sql`select 1 from reward_org_seat where seat='bu' and scope_id=${A.companyId}::uuid`)).toHaveLength(0);
   await saveButton.click();
   await page.getByRole('button',{name:'Save changes (0)'}).waitFor();await settle(page);
   const [seat]=await owner.db.execute<{name:string}>(sql`select p.full_name as name from reward_org_seat s join employment e on e.id=s.employment_id join person p on p.id=e.person_id
    where s.seat='bu' and s.scope_id=${A.companyId}::uuid`);
   expect(seat?.name).toBe(ceoName);
   expect(await row.getByRole('button',{name:`${O.columns.companyCeo} for ${A.company}`}).innerText()).toContain(ceoName);
   expect(await page.getByLabel(`PAT target for ${A.company}`).inputValue()).toBe('8,500,000.00');
   expect(await row.getByTestId('org-pat-pct').innerText()).toBe('95.37%');
   // 0015f666: move the Payroll step's end date one day later on the cycle timeline; Eligibility & dates shows the same date.
   const label=O.route.endFor.replace('{item}',O.route.steps.payroll.name);
   const payroll=page.getByLabel(label,{exact:true});
   const before=await payroll.inputValue();
   const after=new Date(Date.parse(`${before}T00:00:00Z`)+86_400_000).toISOString().slice(0,10);
   await payroll.fill(after);
   // Saved, or say why not: the alert, the address, the field and the stored cycle setting are recorded before asserting.
   let moved=false;
   for(let i=0;i<60&&!moved;i++){
    const [r]=await owner.db.execute<{payroll:string|null}>(sql`select settings->'due'->>'payroll' as payroll from reward_cycle_setting`);
    moved=r?.payroll===after;if(!moved)await new Promise(res=>setTimeout(res,500));
   }
   await settle(page);
   const stored=await owner.db.execute<{payroll:string|null;revision:number}>(sql`select settings->'due'->>'payroll' as payroll,revision from reward_cycle_setting`);
   await page.screenshot({path:join(evidence,`rd42-orgdates-organisation-after-${persona}.png`),fullPage:true});
   const diagnosis={moved,url:page.url(),alerts:await page.locator('[data-testid="org-timeline"] [role=alert]').allInnerTexts(),field:await page.getByLabel(label,{exact:true}).inputValue(),
    stored:stored.map(r=>r.payroll)};
   writeFileSync(join(evidence,'rd42-orgdates-route-move.json'),JSON.stringify(diagnosis,null,2));
   expect(diagnosis,'route move').toMatchObject({moved:true,alerts:[],field:after,stored:[after]});
   await preview.goto(page,'/admin/rewards/eligibility',{waitUntil:'domcontentloaded',timeout:180000});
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
   await preview.goto(page,'/admin/rewards/eligibility',{waitUntil:'domcontentloaded',timeout:180000});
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
