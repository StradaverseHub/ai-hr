/** AI Centre › Teams, Exceptions and Payroll check settings, opened in a real browser against the real pages (owner,
 * 27 December 2026: "Scrolling down to see other Teams are not user friendly, and the AI pages have too much words"; the AI
 * menu goes from 23 pages to 5, and Loops and Payroll cycle become part of Teams).
 *
 * A Linux loopback preview serves the application on the fictional 71-company group. Every picture goes to the focused
 * evidence directory as ai-teams-<name>.png, with the size and word count of each page in ai-teams-measures.json. Checked:
 *  · every team is one press away without scrolling, at desktop and at phone width, and one team shows at a time;
 *  · a page stays short whatever the number of companies, and nothing scrolls sideways;
 *  · the old Loops and Payroll cycle addresses open their new places;
 *  · six languages, with no missing words. */
import {afterAll,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {and,eq,inArray} from 'drizzle-orm';
import {chromium,type Browser} from 'playwright';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,setModule} from './harness';
import * as s from '../db/schema';
import {terasLoopCase,terasLoopRun} from '../db/teras-schema';
import {LOCALE_COOKIE,locales} from '../i18n/config';
import {PRE_SALARY_CHECKS,encodeCheck} from '../core/loops/pre-salary-checks';
import {runKey,swingKey} from '../core/loops/salary-payroll';
import {payrollKey} from '../core/loops/payroll-inputs';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';
import {OwnedVisualPreview} from './helpers/owned-visual-preview';

let preview:OwnedVisualPreview|undefined,browser:Browser|undefined;
const SETTING=process.env.AIHR_OWN_TEAMS_COMPANIES;
afterAll(async()=>{
 if(SETTING===undefined)delete process.env.AIHR_OWN_TEAMS_COMPANIES;else process.env.AIHR_OWN_TEAMS_COMPANIES=SETTING;
 const results=await Promise.allSettled([browser?.close(),preview?.close()]);await closeAll();
 const failures=results.flatMap(result=>result.status==='rejected'?[result.reason]:[]);
 if(failures.length)throw new AggregateError(failures,'AI Teams rendered cleanup failed');
},30000);

const DESKTOP={width:1440,height:900},PHONE={width:390,height:844};
/** The longest a page may be, in screens of its own width (production, 27 December 2026: the settings page was 59.1). */
const MOST_SCREENS={desktop:3,phone:6};
/** Exceptions is a queue: this fixture has 140 waiting, and its longest language takes more room on a phone. */
const MOST_SCREENS_QUEUE={desktop:3.5,phone:7.5};

it('one team at a time, short pages and working old addresses, in a real browser',async({signal})=>{
 const database=new URL(process.env.TEST_DATABASE_URL!);
 expect(['127.0.0.1','localhost'].includes(database.hostname)).toBe(true);expect(database.pathname).toMatch(/test/);
 const evidence=resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR??'/tmp/aihr-ai-teams-evidence');mkdirSync(evidence,{recursive:true});
 await migrateTestDb();await resetDb();
 const b=await seedBase();await setModule(b.tenantId,'payroll','active');
 const f=await buildScaleFixture(b,{employments:600,events:200});
 const people=Object.values(f.personas).map(persona=>persona.userId!);
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(inArray(s.appUser.id,people));
 // This month's payroll in five companies: two waiting for details, one draft, one processed with changes, one closed.
 const now=new Date(),today=new Date(now.getTime()+8*3_600_000).toISOString().slice(0,10),period=today.slice(0,7);
 const companies=f.companyIds.slice(0,5),run=randomUUID();
 const staff=await owner.db.select({id:s.employment.id,companyId:s.employment.companyId}).from(s.employment).where(inArray(s.employment.id,[...f.activeEmploymentIds]));
 const cases:(typeof terasLoopCase.$inferInsert)[]=companies.map((companyId,i)=>{
  const waiting=i<2;
  return {tenantId:b.tenantId,workerId:'loop_payroll_inputs',companyId,subjectKey:payrollKey(companyId,period),recipient:'payroll',state:waiting?'open':'closed',
   ...(waiting?{}:{closeReason:'done' as const,resolution:'completed' as const,closedAt:now}),openedRunId:run,checkedRunId:run,
   facts:{payPeriod:period,cutOff:period+'-20',from:period+'-01',missing:[],blockers:waiting?2:0,warnings:1,blocking:waiting?[PRE_SALARY_CHECKS[0],PRE_SALARY_CHECKS[1]]:[],
    checks:PRE_SALARY_CHECKS.map((key,n)=>encodeCheck({key,status:waiting&&n<2?'open':'done',open:waiting&&n<2?3+n:0,waiting:0,warnings:0,info:0}))}};});
 for(const [i,companyId] of companies.slice(2).entries()){
  const status=(['draft','processed','closed'] as const)[i];
  const [known]=await owner.db.select({id:s.payPeriod.id}).from(s.payPeriod).where(and(eq(s.payPeriod.companyId,companyId),eq(s.payPeriod.period,period)));
  const pay=known??(await owner.db.insert(s.payPeriod).values({tenantId:b.tenantId,companyId,period,status:'open'} as never).returning({id:s.payPeriod.id}))[0];
  const [batch]=await owner.db.insert(s.payrollBatch).values({tenantId:b.tenantId,companyId,payPeriodId:pay.id,payPeriod:period,runSeq:known?2:1,batchDate:today,status,employeeCount:12} as never).returning({id:s.payrollBatch.id});
  const flagged=status==='processed'?9:0;
  cases.push({tenantId:b.tenantId,workerId:'loop_salary_payroll',companyId,subjectKey:runKey(batch.id),recipient:'payroll',state:status==='closed'?'closed':'open',
   ...(status==='closed'?{closeReason:'done' as const,resolution:'completed' as const,closedAt:now}:{}),openedRunId:run,checkedRunId:run,
   facts:{payPeriod:period,runType:'regular',runSeq:1,status,stale:false,employees:12,detectors:20,evaluated:status!=='draft',exceptions:status==='processed'?3:0,
    changed:flagged+4,flagged,thresholdBp:1500,causes:['salary_change:4','overtime_hours:5'],ruleVersion:'fictional-2026',rulesNewer:[],bank:status==='closed'?'match':'not_ready'}});
  for(const [n,person] of staff.filter(e=>e.companyId===companyId).slice(0,flagged).entries())
   cases.push({tenantId:b.tenantId,workerId:'loop_salary_payroll',companyId,employmentId:person.id,subjectKey:swingKey(person.id,period),recipient:'hr',state:'open',openedRunId:run,checkedRunId:run,
    facts:{payPeriod:period,swingBp:1800+n*250,direction:n%3?'up':'down',pattern:n<4?'cause:salary_change':'cause:overtime_hours',thresholdBp:1500,causes:[n<4?'salary_change':'overtime_hours']}});
 }
 await owner.db.insert(terasLoopCase).values(cases);
 await owner.db.insert(terasLoopRun).values((['loop_payroll_inputs','loop_salary_payroll','loop_document_expiry'] as const).flatMap((workerId,i)=>{
  const runId=i?randomUUID():run; // one run is one loop's, over its companies
  return companies.map(companyId=>({tenantId:b.tenantId,runId,workerId,companyId,status:'ran' as const,sponsorUserId:b.adminUserId,loopVersion:workerId+'@v1',
   startedAt:now,finishedAt:now,checks:[],reads:[]}));
 }));

 const origin='http://127.0.0.1:3199';preview=new OwnedVisualPreview(origin,join(evidence,'ai-teams-preview.log'),signal,evidence);
 browser=await chromium.launch({channel:'chrome',headless:true});
 await preview.start();
 const measures:Record<string,{screens:number;words:number;sideways:number;path:string}>={},wrong:string[]=[];
 const visit=async(name:string,path:string,opts:Readonly<{persona?:keyof typeof f.personas;locale?:string;phone?:boolean;dark?:boolean;lands?:string}>={})=>{
  signal.throwIfAborted();
  const size=opts.phone?PHONE:DESKTOP;
  const context=await browser!.newContext({viewport:size,colorScheme:opts.dark?'dark':'light'});
  await context.addCookies([{name:'dev_user',value:f.personas[opts.persona??'group'].userId!,url:origin},{name:LOCALE_COOKIE,value:opts.locale??'en',url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(60000);
  expect((await page.goto(origin+path,{waitUntil:'domcontentloaded',timeout:180000}))?.status(),name).toBe(200);
  await page.waitForLoadState('load');
  await expect.poll(()=>page.locator('div[hidden][id^="S:"]').count(),{timeout:30000,message:name+' has arrived'}).toBe(0);
  await page.locator('main h1').first().waitFor();await page.evaluate(()=>document.fonts.ready);
  const text=await page.locator('main').innerText();
  if(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|aiCentre\./.test(text))wrong.push(name+': missing words');
  const box=await page.evaluate(()=>{const main=document.querySelector('main')!,root=document.documentElement;
   return {height:Math.max(main.scrollHeight,root.scrollHeight),sideways:Math.max(main.scrollWidth-main.clientWidth,root.scrollWidth-root.clientWidth)};});
  const at=new URL(page.url());
  measures[name]={screens:Math.round(box.height/size.height*10)/10,words:text.split(/\s+/).filter(Boolean).length,sideways:box.sideways,path:at.pathname+at.search};
  if(opts.lands!==undefined&&at.pathname+at.search!==opts.lands)wrong.push(`${name}: opened ${at.pathname+at.search}`);
  if(box.sideways>1)wrong.push(`${name}: ${box.sideways} px wider than the screen`);
  if(measures[name].screens>(name.startsWith('exceptions-')?MOST_SCREENS_QUEUE:MOST_SCREENS)[opts.phone?'phone':'desktop'])wrong.push(`${name}: ${measures[name].screens} screens long`);
  await page.screenshot({path:join(evidence,`ai-teams-${name}.png`)});
  // The application scrolls inside its frame, so the whole page is pictured in a window tall enough to hold it.
  if(box.height>size.height){await page.setViewportSize({width:size.width,height:Math.min(box.height+80,6000)});await page.waitForTimeout(200);
   await page.screenshot({path:join(evidence,`ai-teams-${name}-whole.png`)});await page.setViewportSize(size);}
  return {page,context,text};
 };
 try{
  // Teams: every team is on the first screen, and one is open.
  for(const phone of [false,true])for(const team of ['payroll','employee-service','compliance','joiners-leavers']){
   const at=`${team}-${phone?'phone':'desktop'}`,{page,context}=await visit(at,team==='payroll'?'/control-tower/teams':`/control-tower/teams?team=${team}`,{phone});
   const links=await page.locator('[data-team-link]').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {bottom:r.bottom,shown:r.width>0&&r.height>0,current:node.getAttribute('aria-current')};}));
   expect(links.length,at).toBe(4);
   expect(links.filter(link=>!link.shown||link.bottom>(phone?PHONE:DESKTOP).height),at+': a team is below the first screen').toEqual([]);
   expect(links.filter(link=>link.current!==null).length,at+': one team is open').toBe(1);
   await context.close();
  }
  const month=await visit('payroll-past-month','/control-tower/teams?team=payroll&period=2026-10');await month.context.close();
  const one=await visit('payroll-one-company','/control-tower/teams',{persona:'single'});await one.context.close();
  const dark=await visit('payroll-dark','/control-tower/teams',{dark:true});await dark.context.close();
  // Exceptions and the settings.
  for(const phone of [false,true]){
   const size=phone?'phone':'desktop';
   const exceptions=await visit('exceptions-'+size,'/control-tower/exceptions',{phone});
   expect(await exceptions.page.locator('[data-swing-flag]').count(),size+': pay changes on Exceptions').toBeGreaterThan(0);await exceptions.context.close();
   const settings=await visit('settings-'+size,'/control-tower/loops/payroll-cycle/settings',{phone});
   expect(await settings.page.locator('[data-setting-form]').count(),size+': one form, not one per company').toBeLessThanOrEqual(2);await settings.context.close();
  }
  const chosen=await visit('settings-one-company','/control-tower/loops/payroll-cycle/settings?company='+companies[3]);await chosen.context.close();
  const loop=await visit('one-check','/control-tower/loops/loop_missing_employee_data');await loop.context.close();
  // The old addresses.
  for(const [name,from,lands] of [['old-home','/control-tower','/control-tower/teams'],['old-loops','/control-tower/loops','/control-tower/teams'],
   ['old-cycle','/control-tower/loops/payroll-cycle?period=2026-10','/control-tower/teams?team=payroll&period=2026-10']] as const){
   const old=await visit(name,from,{lands});await old.context.close();
  }
  // Six languages at phone width.
  for(const locale of locales.filter(locale=>locale!=='en'))for(const [name,path] of [['teams','/control-tower/teams'],['exceptions','/control-tower/exceptions'],['settings','/control-tower/loops/payroll-cycle/settings']] as const){
   const seen=await visit(`${name}-${locale}-phone`,path,{locale,phone:true});await seen.context.close();
  }
  // A customer's own teams switched on: the New team form is one press away too.
  await preview.stop();process.env.AIHR_OWN_TEAMS_COMPANIES=[...f.companyIds].join(',');await preview.start();
  for(const phone of [false,true]){const own=await visit('new-team-'+(phone?'phone':'desktop'),'/control-tower/teams?team=new',{phone});
   expect(await own.page.locator('[data-own-team-form]').count()).toBe(1);await own.context.close();}
 }finally{writeFileSync(join(evidence,'ai-teams-measures.json'),JSON.stringify({measures,wrong},null,1));}
 expect(wrong).toEqual([]);
},1_200_000);
