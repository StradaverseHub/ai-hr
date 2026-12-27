/** The AI menu after the owner's five-page decision (27 December 2026), opened in a real browser against the real pages.
 *
 * A Linux loopback preview serves the application on the fictional 71-company group. Every picture goes to the focused
 * evidence directory as ai-menu-<name>.png, with the size of each page in ai-menu-measures.json. Checked:
 *  · the AI Centre shows an administrator Ask, Operations, Insights and AI settings, and an employee Ask;
 *  · Record readiness opens from People in the sidebar, for an administrator only, and shows no AI tabs;
 *  · Policies opens from the Knowledge Base for everyone, the two tabs stay in the same place, and the title never covers them;
 *  · How it works opens from Ask and leads back to it;
 *  · an Exceptions page where no payroll was ever checked says so;
 *  · every address that left the menu still opens; six languages, with no missing words, and nothing scrolls sideways. */
import {afterAll,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {eq,inArray,sql} from 'drizzle-orm';
import {chromium,type Browser,type Page} from 'playwright';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule} from './harness';
import * as s from '../db/schema';
import {LOCALE_COOKIE,locales} from '../i18n/config';
import {grantAssistant} from '../core/assistant-grant';
import {createArticle} from '../core/knowledge-base';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';
import {OwnedVisualPreview} from './helpers/owned-visual-preview';

let preview:OwnedVisualPreview|undefined,browser:Browser|undefined;
afterAll(async()=>{
 const results=await Promise.allSettled([browser?.close(),preview?.close()]);await closeAll();
 const failures=results.flatMap(result=>result.status==='rejected'?[result.reason]:[]);
 if(failures.length)throw new AggregateError(failures,'AI menu rendered cleanup failed');
},30000);

const DESKTOP={width:1440,height:900},PHONE={width:390,height:844};
const TABS='nav[data-ai-centre-tabs]',SECTIONS='nav[data-ai-centre-sections]',KNOWLEDGE='nav[data-knowledge-tabs]';

it('the AI menu is short, and the pages that left it open where people look for them, in a real browser',async({signal})=>{
 const database=new URL(process.env.TEST_DATABASE_URL!);
 expect(['127.0.0.1','localhost'].includes(database.hostname)).toBe(true);expect(database.pathname).toMatch(/test/);
 const evidence=resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR??'/tmp/aihr-ai-menu-evidence');mkdirSync(evidence,{recursive:true});
 await migrateTestDb();await resetDb();
 const b=await seedBase();await setModule(b.tenantId,'payroll','active');
 const f=await buildScaleFixture(b,{employments:300,events:50}),group=f.personas.group;
 // One employee with a login, who may use Ask.
 const [staff]=await owner.db.select({personId:s.employment.personId,companyId:s.employment.companyId}).from(s.employment).where(eq(s.employment.id,f.activeEmploymentIds[0]));
 const [login]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:'fictional-'+randomUUID(),personId:staff.personId}).returning({id:s.appUser.id});
 await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:login.id,role:'employee',companyId:staff.companyId});
 const users={group:group.userId!,single:f.personas.single.userId!,employee:login.id} as const;
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(inArray(s.appUser.id,Object.values(users)));
 for(const id of [users.group,users.employee])await grantAssistant(group,{appUserId:id});
 for(const title of ['Fictional travel guide','Fictional safety guide'])await createArticle(group,{title,body:'Fictional text.',category:'general',audience:'all'});

 const origin='http://127.0.0.1:3199';preview=new OwnedVisualPreview(origin,join(evidence,'ai-menu-preview.log'),signal,evidence);
 browser=await chromium.launch({channel:'chrome',headless:true});
 await preview.start();
 const measures:Record<string,{screens:number;sideways:number;path:string}>={},wrong:string[]=[];
 const arrived=async(page:Page,name:string)=>{
  await page.waitForLoadState('load');
  await expect.poll(()=>page.locator('div[hidden][id^="S:"]').count(),{timeout:30000,message:name+' has arrived'}).toBe(0);
  await page.locator('main h1').first().waitFor({state:'attached'});await page.evaluate(()=>document.fonts.ready);
 };
 const picture=(page:Page,name:string)=>page.screenshot({path:join(evidence,`ai-menu-${name}.png`)});
 const visit=async(name:string,path:string,opts:Readonly<{persona?:keyof typeof users;locale?:string;phone?:boolean;dark?:boolean}>={})=>{
  signal.throwIfAborted();
  const size=opts.phone?PHONE:DESKTOP;
  const context=await browser!.newContext({viewport:size,colorScheme:opts.dark?'dark':'light'});
  await context.addCookies([{name:'dev_user',value:users[opts.persona??'group'],url:origin},{name:LOCALE_COOKIE,value:opts.locale??'en',url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(60000);
  expect((await page.goto(origin+path,{waitUntil:'domcontentloaded',timeout:180000}))?.status(),name).toBe(200);
  await arrived(page,name);
  const text=await page.locator('body').innerText();
  if(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|aiCentre\.|knowledgeTabs\.|nav\.[a-z]/.test(text))wrong.push(name+': missing words');
  const box=await page.evaluate(()=>{const main=document.querySelector('main')!,root=document.documentElement;
   return {height:Math.max(main.scrollHeight,root.scrollHeight),sideways:Math.max(main.scrollWidth-main.clientWidth,root.scrollWidth-root.clientWidth)};});
  const at=new URL(page.url());
  measures[name]={screens:Math.round(box.height/size.height*10)/10,sideways:box.sideways,path:at.pathname+at.search};
  if(box.sideways>1)wrong.push(`${name}: ${box.sideways} px wider than the screen`);
  await picture(page,name);
  return {page,context,text};
 };
 const row=(page:Page,nav:string)=>page.locator(nav+' a').evaluateAll(links=>links.map(link=>[link.textContent!.trim(),link.getAttribute('href')]));
 const ADMIN=[['Ask','/assistant'],['Operations','/control-tower/teams'],['Insights','/assistant?view=insights'],['AI settings','/control-tower/agents']];
 try{
  // The AI menu: the same four for an administrator on every page of it, and Ask for an employee.
  for(const [name,path,second] of [['ask','/assistant',false],['teams','/control-tower/teams',true],['exceptions','/control-tower/exceptions',true],['insights','/assistant?view=insights',false],['settings','/control-tower/agents',false]] as const){
   const {page,context}=await visit(name,path);
   expect(await row(page,TABS),name).toEqual(ADMIN);
   expect(await row(page,SECTIONS),name).toEqual(second?[['Teams','/control-tower/teams'],['Exceptions','/control-tower/exceptions']]:[]);
   expect(await page.locator('main a[href*="/build-list"],main a[href*="/teams/efficiency"]').count(),name+': no link to a page that left the menu').toBe(0);
   await context.close();
  }
  const own=await visit('ask-employee','/assistant',{persona:'employee'});
  expect(await row(own.page,TABS)).toEqual([['Ask','/assistant']]);
  // How it works: from Ask, and back to it. This company has no AI provider, so Ask shows its "not enabled yet" page with the
  // link on it; the link under the list of chats is pinned in test/ai-centre-ask-everywhere.dom.test.tsx.
  await own.page.locator('main a[href="/assistant?view=how"]').click();
  await own.page.waitForURL('**/assistant?view=how');await arrived(own.page,'how');await picture(own.page,'how-from-ask');
  await own.page.locator('[data-page-header]').getByRole('link',{name:'Back to Ask'}).click();
  await own.page.waitForURL(url=>url.pathname==='/assistant'&&url.search==='');await own.context.close();

  // Record readiness, from People in the sidebar.
  const start=await visit('start','/knowledge-base');
  const readiness=start.page.locator('a[href="/control-tower/readiness"]').first();
  await expect.poll(async()=>{if(!await readiness.isVisible())await start.page.getByRole('button',{name:'People',exact:true}).first().click();return readiness.isVisible();},{timeout:30000,interval:1000,message:'People opens and holds Record readiness'}).toBe(true);
  await picture(start.page,'people-open');
  await readiness.click();await start.page.waitForURL('**/control-tower/readiness');await arrived(start.page,'readiness');await picture(start.page,'readiness-from-people');
  await expect.poll(()=>start.page.locator('main h1').first().innerText(),{timeout:30000}).toBe('Record readiness');
  expect(await start.page.locator(`${TABS},${SECTIONS}`).count()).toBe(0);
  expect(await start.page.locator('a[aria-current="page"][href="/assistant"]').count(),'the AI Centre row is not the current one').toBe(0);
  await start.context.close();
  const company=await visit('readiness-company-admin','/control-tower/readiness',{persona:'single'});expect(new URL(company.page.url()).pathname).toBe('/control-tower/readiness');await company.context.close();
  const refused=await visit('readiness-employee','/control-tower/readiness',{persona:'employee'});
  await expect.poll(()=>new URL(refused.page.url()).pathname,{timeout:30000,message:'an employee is sent away'}).not.toBe('/control-tower/readiness');
  expect(await refused.page.locator('a[href="/control-tower/readiness"]').count()).toBe(0);await refused.context.close();

  // Policies, from the Knowledge Base, for everyone. The two tabs hold still, and the title never covers them.
  for(const persona of ['group','employee'] as const)for(const phone of [false,true]){
   const at=`${persona}-${phone?'phone':'desktop'}`,{page,context}=await visit('knowledge-'+at,'/knowledge-base',{persona,phone});
   expect(await row(page,KNOWLEDGE),at).toEqual([['Documents','/knowledge-base'],['Policies','/policies']]);
   const tab=page.locator(KNOWLEDGE+' a[href="/policies"]'),before=(await tab.boundingBox())!;
   const covered=()=>page.evaluate(nav=>document.querySelector('main [data-page-header]')!.getBoundingClientRect().top<document.querySelector(nav)!.getBoundingClientRect().bottom-.5,KNOWLEDGE);
   expect(await covered(),at).toBe(false);
   await page.evaluate(()=>{document.querySelector('main')!.scrollTop=40;window.scrollTo(0,40);});expect(await covered(),at+' scrolled').toBe(false);
   await page.evaluate(()=>{document.querySelector('main')!.scrollTop=0;window.scrollTo(0,0);});
   await tab.click();await page.waitForURL('**/policies');await arrived(page,'policies');await page.mouse.move(0,0);await picture(page,'policies-'+at);
   await page.locator(KNOWLEDGE+' a[aria-current="page"][href="/policies"]').waitFor();
   const after=(await page.locator(KNOWLEDGE+' a[href="/policies"]').boundingBox())!;
   expect([Math.abs(after.x-before.x)<=1,Math.abs(after.y-before.y)<=1],`${at}: the tab holds still (${before.x},${before.y} to ${after.x},${after.y})`).toEqual([true,true]);
   expect(await page.locator(KNOWLEDGE+' a[aria-current="page"]').getAttribute('href'),at).toBe('/policies');
   expect(await covered(),at+' policies').toBe(false);expect(await page.locator(TABS).count(),at).toBe(0);
   await context.close();
  }

  // Every address that left the menu still opens.
  for(const [name,path] of [['how','/assistant?view=how'],['how-old','/control-tower/how-it-works'],['build-list','/control-tower/agents/build-list'],['efficiency','/control-tower/teams/efficiency'],['settings-list','/control-tower/agents?show=list']] as const){
   const kept=await visit('kept-'+name,path);if(name!=='settings-list')expect(await kept.page.locator('main h1').first().innerText(),name).not.toBe('');
   if(name==='settings-list')expect(await kept.page.locator('main a[href*="/build-list"]').count()).toBe(0);await kept.context.close();
  }

  // Exceptions before any payroll was checked.
  await owner.db.execute(sql`truncate public.payroll_anomaly_verdict cascade`);
  for(const phone of [false,true]){
   const none=await visit('exceptions-never-checked-'+(phone?'phone':'desktop'),'/control-tower/exceptions',{phone}),card=none.page.locator('[data-exceptions-empty]');
   expect(await card.getAttribute('data-exceptions-empty')).toBe('never-checked');
   expect(await card.innerText()).toContain('No payroll has been checked yet');
   expect(await card.getByRole('link').getAttribute('href')).toBe('/payroll');await none.context.close();
  }
  for(const [name,path] of [['readiness','/control-tower/readiness'],['policies','/policies'],['exceptions-never-checked','/control-tower/exceptions']] as const){const dark=await visit(name+'-dark',path,{dark:true});await dark.context.close();}

  // Six languages at phone width.
  for(const locale of locales.filter(locale=>locale!=='en'))for(const [name,path] of [['readiness','/control-tower/readiness'],['knowledge','/knowledge-base'],['policies','/policies'],['how','/assistant?view=how'],['exceptions-never-checked','/control-tower/exceptions']] as const){
   const seen=await visit(`${name}-${locale}-phone`,path,{locale,phone:true});await seen.context.close();}
 }finally{writeFileSync(join(evidence,'ai-menu-measures.json'),JSON.stringify({measures,wrong},null,1));}
 expect(wrong).toEqual([]);
},1_200_000);
