/** AI Centre › AI settings, opened in a real browser against the real page (owner, 27 December 2026: "the AI pages have too
 * much words"; the AI menu goes from 23 pages to 5, and eight settings pages become one).
 *
 * A Linux loopback preview serves the application on the fictional 71-company group, with AI use this month and no AI
 * provider. Every picture goes to the focused evidence directory as ai-settings-<name>.png, with the size and word count of
 * each page in ai-settings-measures.json. Checked:
 *  · every part is one press away without scrolling, at desktop and at phone width, and one part shows at a time;
 *  · a part stays short whatever the number of companies and people, and nothing scrolls sideways;
 *  · giving access and switching a feature off work, say so, and leave the row pressed where it was;
 *  · a company administrator sees no Spending and no switch;
 *  · the old addresses open their new places; six languages, with no missing words. */
import {afterAll,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {inArray} from 'drizzle-orm';
import {chromium,type Browser,type Page} from 'playwright';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule} from './harness';
import * as s from '../db/schema';
import {LOCALE_COOKIE,locales} from '../i18n/config';
import {setAiAllowance,setGroupAllowance} from '../core/ai-management';
import {setAiSpendBudget} from '../core/ai-spend-management';
import {grantAssistant} from '../core/assistant-grant';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';
import {OwnedVisualPreview} from './helpers/owned-visual-preview';

let preview:OwnedVisualPreview|undefined,browser:Browser|undefined;
afterAll(async()=>{
 const results=await Promise.allSettled([browser?.close(),preview?.close()]);await closeAll();
 const failures=results.flatMap(result=>result.status==='rejected'?[result.reason]:[]);
 if(failures.length)throw new AggregateError(failures,'AI settings rendered cleanup failed');
},30000);

const DESKTOP={width:1440,height:900},PHONE={width:390,height:844};
/** The longest a part may be, in screens of its own width (production, 27 December 2026: Workers was 59.1). */
const MOST_SCREENS={desktop:3,phone:6};
/** The full technical list is for audit: long on purpose, and only History links to it. */
const MOST_SCREENS_LIST={desktop:40,phone:100};
const PARTS=['people','on','spending','history'] as const;

it('one settings page: one part at a time, short, working and in six languages, in a real browser',async({signal})=>{
 const database=new URL(process.env.TEST_DATABASE_URL!);
 expect(['127.0.0.1','localhost'].includes(database.hostname)).toBe(true);expect(database.pathname).toMatch(/test/);
 const evidence=resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR??'/tmp/aihr-ai-settings-evidence');mkdirSync(evidence,{recursive:true});
 await migrateTestDb();await resetDb();
 const b=await seedBase();await setModule(b.tenantId,'payroll','active');
 const f=await buildScaleFixture(b,{employments:600,events:200}),group=f.personas.group;
 const people=Object.values(f.personas).map(persona=>persona.userId!);
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(inArray(s.appUser.id,people));
 // Forty people with a login; twelve of them may use Ask, and one of the others is found by a search.
 const staff=await owner.db.select({personId:s.employment.personId,companyId:s.employment.companyId}).from(s.employment).where(inArray(s.employment.id,f.activeEmploymentIds.slice(0,40)));
 const logins=await owner.db.insert(s.appUser).values(staff.map(e=>({tenantId:b.tenantId,workosUserId:'fictional-'+randomUUID(),personId:e.personId}))).returning({id:s.appUser.id,personId:s.appUser.personId});
 await owner.db.insert(s.roleAssignment).values(logins.map((login,i)=>({tenantId:b.tenantId,appUserId:login.id,role:'employee' as const,companyId:staff[i].companyId})));
 for(const id of [group.userId!,...logins.slice(0,11).map(login=>login.id)])await grantAssistant(group,{appUserId:id});
 const [asked]=await owner.db.select({name:s.person.fullName}).from(s.person).where(inArray(s.person.id,[logins[30].personId!]));
 // Use this month, limits, and a spending limit.
 const now=Date.now(),features=['hr_assistant','pay_rule_draft','report_insight'] as const,states=['completed','completed','completed','failed','blocked'] as const;
 await owner.db.insert(s.aiModelRun).values(Array.from({length:60},(_,i)=>{const state=states[i%5];return {tenantId:b.tenantId,userId:logins[i%11].id,companyIds:[staff[i%11].companyId],
  featureId:features[i%3],operation:'draft',provider:'openai',model:'fictional-model',state,reservedTokens:4000,actualTokens:state==='completed'?1200+i*40:null,...(state==='blocked'?{reason:'daily_limit' as const}:{}),
  startedAt:new Date(now-i*1_800_000)};}) as (typeof s.aiModelRun.$inferInsert)[]);
 await setAiAllowance(group,{kind:'user_default',dailyRequests:20,monthlyTokens:200000,enabled:true});
 await setGroupAllowance(group,{kind:'group_role',subject:'hr_admin',dailyRequests:50,monthlyTokens:1000000,enabled:true});
 for(const [i,companyId] of f.companyIds.slice(0,3).entries())await setAiAllowance(group,{kind:'company',subjectId:companyId,dailyRequests:i===1?1:200,monthlyTokens:5000000,enabled:true});
 await setAiSpendBudget(group,{kind:'tenant',monthlyUsd:'25',rootUsd:'0.5'});

 const origin='http://127.0.0.1:3199';preview=new OwnedVisualPreview(origin,join(evidence,'ai-settings-preview.log'),signal,evidence);
 browser=await chromium.launch({channel:'chrome',headless:true});
 await preview.start();
 const measures:Record<string,{screens:number;words:number;sideways:number;path:string}>={},wrong:string[]=[];
 const arrived=async(page:Page,name:string)=>{
  await page.waitForLoadState('load');
  await expect.poll(()=>page.locator('div[hidden][id^="S:"]').count(),{timeout:30000,message:name+' has arrived'}).toBe(0);
  await page.locator('main h1').first().waitFor();await page.evaluate(()=>document.fonts.ready);
 };
 const visit=async(name:string,path:string,opts:Readonly<{persona?:keyof typeof f.personas;locale?:string;phone?:boolean;dark?:boolean;lands?:string}>={})=>{
  signal.throwIfAborted();
  const size=opts.phone?PHONE:DESKTOP;
  const context=await browser!.newContext({viewport:size,colorScheme:opts.dark?'dark':'light'});
  await context.addCookies([{name:'dev_user',value:f.personas[opts.persona??'group'].userId!,url:origin},{name:LOCALE_COOKIE,value:opts.locale??'en',url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(60000);
  expect((await page.goto(origin+path,{waitUntil:'domcontentloaded',timeout:180000}))?.status(),name).toBe(200);
  await arrived(page,name);
  const text=await page.locator('main').innerText();
  if(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|aiCentre\.|aiManagement\./.test(text))wrong.push(name+': missing words');
  const box=await page.evaluate(()=>{const main=document.querySelector('main')!,root=document.documentElement;
   return {height:Math.max(main.scrollHeight,root.scrollHeight),sideways:Math.max(main.scrollWidth-main.clientWidth,root.scrollWidth-root.clientWidth)};});
  const at=new URL(page.url()),landed=at.pathname+at.search+at.hash;
  measures[name]={screens:Math.round(box.height/size.height*10)/10,words:text.split(/\s+/).filter(Boolean).length,sideways:box.sideways,path:landed};
  if(opts.lands!==undefined&&landed!==opts.lands)wrong.push(`${name}: opened ${landed}`);
  if(box.sideways>1)wrong.push(`${name}: ${box.sideways} px wider than the screen`);
  if(measures[name].screens>(name.startsWith('list-')?MOST_SCREENS_LIST:MOST_SCREENS)[opts.phone?'phone':'desktop'])wrong.push(`${name}: ${measures[name].screens} screens long`);
  await page.screenshot({path:join(evidence,`ai-settings-${name}.png`)});
  // The application scrolls inside its frame, so the whole page is pictured in a window tall enough to hold it.
  if(box.height>size.height){await page.setViewportSize({width:size.width,height:Math.min(box.height+80,6000)});await page.waitForTimeout(200);
   await page.screenshot({path:join(evidence,`ai-settings-${name}-whole.png`)});await page.setViewportSize(size);}
  return {page,context,text};
 };
 const PAGE='/control-tower/agents',partHref=(part:string)=>part==='people'?PAGE:`${PAGE}?show=${part}`;
 try{
  // Every part is offered on the first screen, and one is open.
  for(const phone of [false,true])for(const part of PARTS){
   const at=`${part}-${phone?'phone':'desktop'}`,{page,context}=await visit(at,partHref(part),{phone});
   const links=await page.locator('[data-settings-link]').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {bottom:r.bottom,shown:r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth,current:node.getAttribute('aria-current'),part:node.getAttribute('data-settings-link')};}));
   expect(links.map(link=>link.part),at).toEqual([...PARTS]);
   expect(links.filter(link=>!link.shown||link.bottom>(phone?PHONE:DESKTOP).height),at+': a part is below the first screen').toEqual([]);
   expect(links.filter(link=>link.current!==null).map(link=>link.part),at+': one part is open').toEqual([part]);
   expect(await page.locator('[data-settings-part]').count(),at).toBe(1);
   await context.close();
  }
  for(const [name,path] of [['limits-company',`${PAGE}?show=people&open=company-limits`],['limits-person',`${PAGE}?show=people&open=person-limits`],['limits-feature',`${PAGE}?show=people&open=feature-limits`],
   ['ask-button',`${PAGE}?show=on&open=ai-launcher`],['private-details',`${PAGE}?show=on&open=ai-strict-disclosure`],['recurring',`${PAGE}?show=on&open=ai-centre-jobs`]] as const)
   for(const phone of [false,true]){const open=await visit(`${name}-${phone?'phone':'desktop'}`,path,{phone});await open.context.close();}
  const list=await visit('list-desktop',PAGE+'?show=list');await list.context.close();
  for(const part of ['people','on'] as const){const dark=await visit(part+'-dark',partHref(part),{dark:true});await dark.context.close();}
  // A company administrator: the same page without Spending, and nothing to switch.
  for(const part of ['people','on','history'] as const){
   const own=await visit('company-admin-'+part,partHref(part),{persona:'single'});
   expect(await own.page.locator('[data-settings-link]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-settings-link')))).toEqual(['people','on','history']);
   expect(await own.page.locator('[data-feature-state] form').count()).toBe(0);await own.context.close();
  }
  // Give access: the search finds the person, the press says it worked, and the person is on the list afterwards.
  const search=await visit('search',`${PAGE}?show=people&q=${encodeURIComponent(asked.name)}`),row=search.page.locator('li[id^="ai-user-"]',{hasText:asked.name});
  expect(await row.count()).toBe(1);const before=(await row.boundingBox())!;
  await row.getByRole('button',{name:/Give access/}).click();
  await search.page.getByRole('status').filter({hasText:/saved/i}).first().waitFor();await arrived(search.page,'access given');
  await row.getByRole('button',{name:/Remove/}).waitFor();
  expect(Math.abs((await row.boundingBox())!.width-before.width),'the row keeps its width').toBeLessThanOrEqual(1);
  await search.page.screenshot({path:join(evidence,'ai-settings-access-given.png')});await search.context.close();
  const listed=await visit('people-after',PAGE);expect(listed.text).toContain(asked.name);await listed.context.close();
  // Switch a feature off: the page comes back to the same row, in view, with the outcome beside it.
  const on=await visit('switch-before',PAGE+'?show=on'),target=on.page.locator('[data-feature-state]',{has:on.page.locator('form')}).first(),id=(await target.getAttribute('id'))!,was=await target.locator('input[name="enabled"]').getAttribute('value');
  await target.getByRole('button').click();
  await on.page.getByRole('status').filter({hasText:/saved/i}).first().waitFor();await arrived(on.page,'switched');
  const after=on.page.locator('#'+id);await expect.poll(()=>after.locator('input[name="enabled"]').getAttribute('value')).not.toBe(was);
  expect(new URL(on.page.url()).hash).toBe('#'+id);
  const place=(await after.boundingBox())!;expect(place.y>=0&&place.y+place.height<=DESKTOP.height,'the switched row is in view').toBe(true);
  const bar=(await on.page.getByRole('status').filter({hasText:/saved/i}).first().boundingBox())!;
  expect(place.y,'the message does not cover the row it is about').toBeGreaterThanOrEqual(bar.y+bar.height);
  await on.page.screenshot({path:join(evidence,'ai-settings-switched.png')});await on.context.close();
  // The old addresses.
  for(const [name,from,lands] of [['old-workers',PAGE+'/features',PAGE+'?show=on'],['old-assistant',PAGE+'/assistant',PAGE+'?show=on'],['old-allowances',PAGE+'/allowances',PAGE+'?show=people'],
   ['old-spending',PAGE+'/spending',PAGE+'?show=spending'],['old-provider',PAGE+'/provider',PAGE],['old-runs',PAGE+'/runs',PAGE+'?show=history'],['list-old-inventory',PAGE+'/inventory',PAGE+'?show=list#ai-inventory']] as const){
   const old=await visit(name,from,{lands});await old.context.close();
  }
  // Six languages at phone width.
  for(const locale of locales.filter(locale=>locale!=='en'))for(const part of PARTS){const seen=await visit(`${part}-${locale}-phone`,partHref(part),{locale,phone:true});await seen.context.close();}
 }finally{writeFileSync(join(evidence,'ai-settings-measures.json'),JSON.stringify({measures,wrong},null,1));}
 expect(wrong).toEqual([]);
},1_200_000);
