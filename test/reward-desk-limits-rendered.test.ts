/** Boards ce856fee, efe64e48 and f156ce40 (Reward Desk v42 stage 2): Budgets & limits, Exemptions, Rules, Approval Matrix
 * and Access rendered by the real application for each v42 user.
 *
 * A Linux loopback preview (test/helpers/owned-visual-preview.ts) serves the application on the fictional group of
 * test/helpers/reward-desk-v42-fixture.ts. Each persona signs in through the development identity cookie and the test
 * checks what that person sees: Group Rewards edits Budgets & limits (v42's four cards and the reset) and Exemptions
 * (the note, the table with its add button); CTRO and the Executive Chairman see both read-only; the Rules page shows
 * v42's categories to Group Rewards, CTRO, EC and the PBP team only; the Approval Matrix shows the derived cells to Group
 * Rewards; Access shows v42's grouped Role permissions and the Users tab with its coverage banner. Everyone else gets
 * "You don't have access". Every screen is saved as rd42-limits-<page>-<persona>.png in the focused evidence directory. */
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
import {buildRewardDeskV42Fixture,type RewardDeskPersona} from './helpers/reward-desk-v42-fixture';

let preview:OwnedVisualPreview|undefined,browser:Browser|undefined;
afterAll(async()=>{
 const results=await Promise.allSettled([browser?.close(),preview?.close()]);await closeAll();
 const failures=results.flatMap(result=>result.status==='rejected'?[result.reason]:[]);
 if(failures.length)throw new AggregateError(failures,'Reward Desk limits rendered cleanup failed');
},30000);

type Want='edit'|'view'|'none';
const PAGES:{key:string;path:string;title:string;noAccess:string;marker:string}[]=[
 {key:'budgets-limits',path:'/admin/rewards/budgets-limits',title:en.rewardDeskBudgets.title,noAccess:en.rewardDeskBudgets.noAccess,marker:en.rewardDeskBudgets.standard.eyebrow},
 {key:'exemptions',path:'/admin/rewards/exemptions',title:en.rewardDeskExemptions.title,noAccess:en.rewardDeskExemptions.noAccess,marker:en.rewardDeskExemptions.notes.standard},
 {key:'rules',path:'/rewards/rules',title:en.rewardDeskRules.title,noAccess:en.rewardDeskRules.noAccess,marker:en.rewardDeskRules.heading},
 {key:'approval-matrix',path:'/admin/rewards/approval-matrix',title:en.rewardDeskApprovalMatrix.title,noAccess:en.rewardDeskApprovalMatrix.noAccess,marker:en.rewardDeskApprovalMatrix.governance.title},
];
const WANT:Partial<Record<RewardDeskPersona,Record<string,Want>>>={
 gr:{'budgets-limits':'edit',exemptions:'edit',rules:'view','approval-matrix':'view'},
 ctro:{'budgets-limits':'view',exemptions:'view',rules:'view'},
 ec:{'budgets-limits':'view',exemptions:'view',rules:'view'},
 pbp:{'budgets-limits':'none',exemptions:'none',rules:'view','approval-matrix':'none'},
 ceoA:{'budgets-limits':'none',exemptions:'none',rules:'none','approval-matrix':'none'},
 buCeo:{'budgets-limits':'none',exemptions:'none',rules:'none','approval-matrix':'none'},
 payroll:{'budgets-limits':'none',exemptions:'none',rules:'none','approval-matrix':'none'},
};

async function settle(page:Page){
 await page.waitForLoadState('load');
 await page.evaluate(async()=>{await document.fonts.ready;await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));});
}

it('renders the Reward Desk v42 limits, Rules, Approval Matrix and Access screens for each user',async({signal})=>{
 const database=new URL(process.env.TEST_DATABASE_URL!);
 expect(['127.0.0.1','localhost'].includes(database.hostname)).toBe(true);expect(database.pathname).toMatch(/test/);
 const evidence=resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR??'/tmp/aihr-reward-desk-limits-evidence');
 mkdirSync(evidence,{recursive:true});
 await migrateTestDb();
 const f=await buildRewardDeskV42Fixture();
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(inArray(s.appUser.id,Object.values(f.who).map(ctx=>ctx.userId!)));
 const origin='http://127.0.0.1:3164';preview=new OwnedVisualPreview(origin,join(evidence,'reward-desk-limits-preview.log'),signal,evidence);
 browser=await chromium.launch({channel:'chrome',headless:true});
 await preview.start();
 const results:unknown[]=[];
 for(const persona of Object.keys(WANT) as RewardDeskPersona[]){
  signal.throwIfAborted();
  const want=WANT[persona]!,ctx=f.who[persona];
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  await context.addCookies([{name:'dev_user',value:ctx.userId!,url:origin},{name:LOCALE_COOKIE,value:'en',url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(90000);
  for(const target of PAGES){
   const expected=want[target.key];if(!expected)continue;
   const response=await page.goto(origin+target.path,{waitUntil:'domcontentloaded',timeout:180000});
   expect(response?.status(),`${persona} ${target.path}`).toBe(200);
   await page.getByRole('heading',{name:target.title,exact:true}).first().waitFor();await settle(page);
   const main=await page.locator('main').innerText(),upper=main.toUpperCase();
   expect(main).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
   // Eyebrows and section headings are upper-cased by CSS, so innerText is compared case-insensitively.
   if(expected==='none'){expect(main,`${persona} ${target.key} refused`).toContain(target.noAccess);expect(upper).not.toContain(target.marker.toUpperCase());}
   else expect(upper,`${persona} ${target.key}`).toContain(target.marker.toUpperCase());
   if(target.key==='budgets-limits'&&expected!=='none'){
    expect(await page.getByRole('region').count()).toBeGreaterThanOrEqual(4);
    expect(await page.getByRole('button',{name:en.rewardDeskBudgets.reset}).count()).toBe(expected==='edit'?1:0);
    expect(await page.locator('main input[inputmode="decimal"]').count()>0).toBe(expected==='edit');
   }
   if(target.key==='exemptions'&&expected!=='none')expect(await page.getByRole('button',{name:en.rewardDeskExemptions.table.addLabel}).count()).toBe(expected==='edit'?1:0);
   if(target.key==='approval-matrix'&&expected!=='none')for(const code of ['R','S','F','X','T','U','E'] as const)expect(main).toContain(en.rewardDeskApprovalMatrix.codes[code]);
   await page.screenshot({path:join(evidence,`rd42-limits-${target.key}-${persona}.png`),fullPage:true});
  }
  if(persona==='gr'){
   const roles=await page.goto(origin+'/admin/rewards/access?tab=roles',{waitUntil:'domcontentloaded',timeout:180000});
   expect(roles?.status()).toBe(200);
   await page.getByRole('heading',{name:en.rewardDeskAccess.title,exact:true}).first().waitFor();await settle(page);
   const main=await page.locator('main').innerText();
   for(const group of ['scopeRoute','apps','yearEnd','offcycle','configuration','governance'] as const)expect(main.toUpperCase()).toContain(en.rewardDeskAccess.groups[group].title.toUpperCase());
   await page.screenshot({path:join(evidence,'rd42-limits-access-roles-gr.png'),fullPage:true});
   await page.goto(origin+'/admin/rewards/access?tab=users',{waitUntil:'domcontentloaded',timeout:180000});
   await page.getByRole('columnheader',{name:en.rewardDeskAccess.users.columns.extra}).first().waitFor();await settle(page);
   expect(await page.getByRole('status').filter({hasText:/Company CEO|BU CEO/}).count()).toBeGreaterThan(0);
   await page.screenshot({path:join(evidence,'rd42-limits-access-users-gr.png'),fullPage:true});
  }
  results.push({persona,want});
  await context.close();
 }
 writeFileSync(join(evidence,'rd42-limits-rendered-results.json'),JSON.stringify({source:process.env.AIHR_CI_HEAD,results},null,2));
 expect(results).toHaveLength(Object.keys(WANT).length);
},900_000);
