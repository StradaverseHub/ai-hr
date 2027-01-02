/**
 * Board 67038202 — OVERTIME MINUTE DEDUCTION RENDERED on the real pages (Turbopack preview, test database, fictional people) in a real
 * browser, 1280, 768 and 375 wide, in the light and the dark theme. Pictures and measurements go to AIHR_FOCUSED_EVIDENCE_DIR.
 *
 *  · Step 3 of an Overtime Pattern: the three cards that were there and the new one under them, in all six languages on a phone.
 *    Ticking and unticking the new box moves nothing above it, brings back what was typed, and leaves the page where it was.
 *  · What people read afterwards: the employee's Self Overtime and own day, HR's Attendance Breakdown, the approver's request for one
 *    date and for several, and the decided request.
 *  · The setting, the breakdown and one request before and after the manager approves it, also in the Monolith look and 390 wide.
 *  · Each of these pictures is taken where its words are, and nothing lies over them. In the Attendance Breakdown the ID, the name and the
 *    date stay fixed only where the table has room; on a phone, a tablet and 1024 beside the employee list they scroll with the table.
 *  · No page slides sideways, nothing that is drawn moves while it loads, and no text is missing. What moved only because the font of the
 *    Employee ID arrived late is written down under its own name.
 *  · The words of the deduction never make a table wider, so Status, Reason and Action stand where they stand without them. Beside the rule on
 *    a request for one date, Proposed and Reason are as wide as without it, and the row is as high. On the card of an
 *    application they fit in the box at 1280, and never stand one word a line.
 * Three tests on one preparation and one preview, so that one that stops does not hide the others.
 */
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {eq} from 'drizzle-orm';
import {chromium,type Browser,type Page} from 'playwright';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {requestAttendanceCorrection} from '../core/attendance';
import {setReportingLine} from '../core/org';
import * as s from '../db/schema';
import {LOCALE_COOKIE,locales} from '../i18n/config';
import {addCalendarDays} from '../lib/hr-date-calendar';
import {todayInKualaLumpur} from '../lib/hr-date';
import {UI_THEME_COOKIE,type UiTheme} from '../lib/ui-theme';
import en from '../messages/en.json';
import {saveOvertimePatternDraft,submitOvertimeApplication} from '../packs/attendance/service';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule} from './harness';
import {configureAttendanceSubmissionFixtures} from './helpers/attendance-submission-fixture';
import {employeeCtx,participantApprover} from './helpers/auto-preplanned-fixture';
import {approveBy} from './helpers/auto-preplanned-journey';
import {ticked} from './helpers/overtime-application-fixture';
import {OwnedVisualPreview} from './helpers/owned-visual-preview';
import {PLAIN_RULES,assignPattern,clock,hourlyEarning,insertRevision,rulesPattern,rulesWorker,scheduleGroup,versionTwo,type FixtureScope} from './helpers/overtime-rules-fixture';

let preview:OwnedVisualPreview|undefined,browser:Browser|undefined;
afterAll(async()=>{
 const results=await Promise.allSettled([browser?.close(),preview?.close()]);await closeAll();
 const failures=results.flatMap(r=>r.status==='rejected'?[r.reason]:[]);if(failures.length)throw new AggregateError(failures,'67038202 rendered cleanup failed');
},30_000);

const SIZES={wide:{width:1280,height:900},tablet:{width:768,height:1024},phone:{width:375,height:812},narrow:{width:390,height:844},laptop:{width:1024,height:768},large:{width:1680,height:1050}} as const;
type Size=keyof typeof SIZES;type Theme='light'|'dark';
const PATTERNS='/admin/attendance/settings/overtime-patterns',BOX='[data-ot-minute-deduction]';
const RULES={...PLAIN_RULES,minuteDeduction:{condition:'upTo' as const,minutes:30,upToMinutes:180,breakConfirmed:true as const}};
const words=en.overtimePatterns.calculationRules.deduction;

/** Attendance Breakdown: the table of days. */
const DAYS='main table:has(details)';
const hideList=(page:Page)=>page.getByRole('button',{name:en.attendance.panel.hide}).click();
/** Scrolls the table sideways until Details begins where the fixed columns end, and opens it. At 1280 HR hides the employee list first. */
const opened=async(page:Page,size:Size)=>{
 if(size==='wide')await hideList(page);
 const details=page.locator(`${DAYS} details`).first();
 await details.evaluate(el=>{
  const cell=el.closest('td')!,box=cell.closest('table')!.parentElement!;
  const fixed=[...cell.parentElement!.children].filter(one=>getComputedStyle(one).position==='sticky').reduce((sum,one)=>sum+one.getBoundingClientRect().width,0);
  box.scrollLeft+=cell.getBoundingClientRect().left-box.getBoundingClientRect().left-box.clientLeft-fixed;
 });
 await details.locator('summary').click();
};
/** Where the ID, the name and the date stand in the table, and where once it is scrolled 200 sideways. */
const sideways=(page:Page)=>page.locator(DAYS).first().evaluate(table=>{
 const box=table.parentElement!,cells=[...table.querySelector('tbody > tr')!.children].slice(0,3),from=box.scrollLeft;
 const at=()=>cells.map(cell=>Math.round(cell.getBoundingClientRect().left-box.getBoundingClientRect().left-box.clientLeft));
 box.scrollLeft=0;const before=at();box.scrollLeft=200;const after=at(),scrolled=Math.round(box.scrollLeft);box.scrollLeft=from;
 return {before,scrolled,after};
});
const FIXED={before:[0,112,304],scrolled:200,after:[0,112,304]},SCROLLING={before:[0,112,304],scrolled:200,after:[-200,-88,104]};
/** What on the page would stand elsewhere without the fixed columns, and without a box that is asked for its width. */
const elsewhere=(page:Page)=>page.locator(DAYS).first().evaluate(table=>{
 const box=table.parentElement!,cells=[...table.querySelectorAll<HTMLElement>(':scope > * > tr > :nth-child(-n+3)')],all=[...document.querySelectorAll('main *')],from=box.scrollLeft;
 const places=()=>all.map(el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(Math.round).join(' ');});
 box.scrollLeft=0;const now=places();
 box.style.containerType='normal';for(const cell of cells)cell.style.position='static';const plain=places();
 box.style.containerType='';for(const cell of cells)cell.style.position='';box.scrollLeft=from;
 return now.flatMap((place,i)=>place===plain[i]?[]:[`${all[i].tagName} ${place}, otherwise ${plain[i]}`]);
});
/** How far below the top of the open row the ID, the name and the date begin. */
const fromTheTop=(page:Page)=>page.locator(DAYS).first().evaluate(table=>{
 const row=table.querySelector('tbody > tr:has(details[open])')!,top=row.getBoundingClientRect().top;
 return [...row.children].slice(0,3).map(cell=>{const words=document.createRange();words.selectNodeContents(cell);return Math.round(words.getBoundingClientRect().top-top);});
});
/** Scrolls to these words, in a table sideways too, and says what lies over the first or the last letter of a line: nothing. */
const over=(page:Page,words:string)=>page.evaluate(words=>{
 const has=(one:Element)=>one.textContent!.includes(words),el=[...document.querySelectorAll('main *')].find(one=>has(one)&&one.checkVisibility()&&![...one.children].some(has));
 if(!el)return ['not on the page'];
 const texts:Node[]=[],walk=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);while(walk.nextNode())texts.push(walk.currentNode);
 const lines=()=>texts.flatMap(text=>{const range=document.createRange();range.selectNodeContents(text);return [...range.getClientRects()].filter(line=>line.width>4);});
 const box=el.closest('table')?.parentElement,from=box?.scrollLeft??0;el.scrollIntoView({block:'center'});
 if(box){
  box.scrollLeft=from;
  const fixed=[...el.closest('tr')!.children].filter(one=>getComputedStyle(one).position==='sticky').reduce((sum,one)=>sum+one.getBoundingClientRect().width,0);
  const edge=box.getBoundingClientRect(),left=Math.min(...lines().map(line=>line.left)),right=Math.max(...lines().map(line=>line.right));
  // As little as shows the end of the line, and never so far that its beginning goes.
  box.scrollLeft+=Math.min(Math.max(0,right+8-edge.right),left-8-edge.left-fixed);
 }
 return lines().flatMap(line=>[line.left+2,line.right-2].flatMap(x=>{
  const top=document.elementFromPoint(x,line.top+line.height/2);
  return top&&el.contains(top)?[]:[top?`${top.tagName} ${(top.textContent??'').trim().slice(0,40)}`:'outside the screen'];
 }));
},words);

/** On how many lines the rule stands in the card of an application for several dates. */
const ruleLines=(page:Page)=>page.locator('[data-application-deduction]').evaluate(el=>{
 const walk=document.createTreeWalker(el,NodeFilter.SHOW_TEXT),tops=new Set<number>();
 while(walk.nextNode()){const range=document.createRange();range.selectNodeContents(walk.currentNode);for(const line of range.getClientRects())if(line.width>4)tops.add(Math.round(line.top));}
 return tops.size;
});
/** How many of these words of the deduction stand in a table, and which of them make it wider than it is without them. */
const wider=(page:Page,selector:string)=>page.evaluate(selector=>{
 const all=[...document.querySelectorAll<HTMLElement>(selector)],widths=()=>all.map(one=>one.closest('table')!.parentElement!.scrollWidth);
 const now=widths();for(const one of all)one.style.display='none';const plain=widths();for(const one of all)one.style.display='';
 return {found:all.length,wider:all.flatMap((one,i)=>now[i]===plain[i]?[]:[`${one.textContent} ${now[i]}, otherwise ${plain[i]}`])};
},selector);
/** Requests for one date: how wide Proposed and Reason are and how high the row is, as it stands and without the rule on any of them. */
const besideTheRule=(page:Page)=>page.evaluate(()=>{
 const rules=[...document.querySelectorAll<HTMLElement>('[data-overtime-deduction-rule]')];
 const sizes=()=>rules.map(rule=>{const cell=rule.closest('td')!,size=(el:Element)=>el.getBoundingClientRect();
  return {proposed:Math.round(size(cell).width),reason:Math.round(size(cell.nextElementSibling!).width),row:Math.round(size(cell.parentElement!).height)};});
 const now=sizes();for(const rule of rules)rule.style.display='none';const plain=sizes();for(const rule of rules)rule.style.display='';
 return {now,plain};
});

async function prepare(){
 const database=new URL(process.env.TEST_DATABASE_URL!);expect(['127.0.0.1','localhost'].includes(database.hostname)).toBe(true);expect(database.pathname).toMatch(/test/);
 const evidence=resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR??'/tmp/aihr-67038202-evidence');mkdirSync(evidence,{recursive:true});
 await migrateTestDb();await resetDb();
 const b=await seedBase(),today=todayInKualaLumpur(),day=(offset:number)=>addCalendarDays(today,offset),f:FixtureScope={b,ctx:adminCtx(b),day};
 await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');
 const earningId=await hourlyEarning(f,'Fictional overtime by the hour'),ruleId=await scheduleGroup(f,'Fictional store group');
 const versionId=await rulesPattern(f,{earningId,name:'Fictional store overtime',rules:RULES,hours:true});
 await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionTwo()});
 const employmentId=await rulesWorker(f,ruleId,'Nurul Aina binti Contoh');await assignPattern(f,versionId,[employmentId]);
 // A setting starts tomorrow at the earliest, so the days are tomorrow and those after it: 180 minutes, 181 that stay whole, 120 nobody
 // applied for, and 120 in an application whose next date is not worked yet.
 const first=day(1),second=day(2),third=day(3),fourth=day(4),fifth=day(5);
 for(const [date,until] of [[first,'21:00:00'],[second,'21:01:00'],[third,'20:00:00'],[fourth,'20:00:00']] as const){await clock(f,employmentId,date,'in','09:00:00');await clock(f,employmentId,date,'out',until);}
 const [version]=await owner.db.select().from(s.overtimePatternVersion).where(eq(s.overtimePatternVersion.id,versionId));
 const draft=await saveOvertimePatternDraft(f.ctx,{draft:{code:'OT_BREAK',name:'Fictional overtime with a break',creationCompanyId:b.companyId,companyIds:[b.companyId],definition:version.definition as never}});
 const [person]=await owner.db.select({id:s.employment.personId}).from(s.employment).where(eq(s.employment.id,employmentId));
 const hr=await createAppUser(b.tenantId,null,'hr_admin'),own=await createAppUser(b.tenantId,person.id,'employee');
 // The requests are the employee's own, and wait for the manager, who has no HR role. The manager approves the first one further down.
 const self=await employeeCtx(b,person.id),reason='Fictional month end stock count';
 const request=async(date:string)=>(await requestAttendanceCorrection(self,{employmentId,date,requestedOtMinutes:180,plannedStartTime:'18:00',plannedEndTime:'21:00',reason,requestKind:'self_overtime'})).correctionId;
 await configureAttendanceSubmissionFixtures(b);
 const manager=await participantApprover(b,{code:'STORE',departmentId:b.deptA}),boss=manager.ctx.userId!;
 const [superior]=await owner.db.select({id:s.employment.id}).from(s.employment).where(eq(s.employment.personId,manager.ctx.personId!));
 await setReportingLine(f.ctx,{subordinateEmploymentId:employmentId,managerEmploymentId:superior.id,lineType:'administrative',validFrom:day(-100)});
 const decided=await request(first);await request(second);
 const several=await submitOvertimeApplication(self,{employmentId,onBehalf:false,from:fourth,to:fifth,dates:await ticked(self,employmentId,fourth,fifth,[fourth,fifth],{start:'18:00',end:'20:00'}),reason});
 expect(several.state).toBe('submitted');
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(eq(s.appUser.tenantId,b.tenantId));

 const origin='http://127.0.0.1:3208';
 preview=new OwnedVisualPreview(origin,join(evidence,'67038202-preview.log'),new AbortController().signal,evidence);
 browser=await chromium.launch({channel:'chrome',headless:true});await preview.start();
 const checks:Record<string,unknown>={},errors:string[]=[];
 const check=(name:string,value:unknown,expected:unknown)=>{checks[name]=value;writeFileSync(join(evidence,'67038202-checks.json'),JSON.stringify({checks,errors},null,1));expect.soft(value,name).toEqual(expected);};
 /** Nothing that ends by itself is still running. Monolith has a mark that never stops beating, and a page heading that follows the scrolling. */
 const settled=async(page:Page)=>{await page.evaluate(()=>new Promise(done=>{
   // The sign of the development server lies over the lower left corner.
   for(const sign of document.querySelectorAll<HTMLElement>('nextjs-portal'))sign.style.display='none';
   requestAnimationFrame(()=>requestAnimationFrame(done));
  }));
  await page.waitForFunction(()=>document.getAnimations().every(a=>a.playState!=='running'||!(a.timeline instanceof DocumentTimeline)||a.effect?.getComputedTiming().iterations===Infinity));};
 const moved=(page:Page)=>page.evaluate(()=>(window as unknown as {__moved:string[]}).__moved);
 const open=async(name:string,who:string,address:string,ready:string,size:Size,theme:Theme='light',locale='en',look:UiTheme='atelier')=>{
  const context=await browser!.newContext({viewport:SIZES[size],colorScheme:theme,timezoneId:'Asia/Kuala_Lumpur'});
  await context.addCookies([{name:'dev_user',value:who,url:origin},{name:LOCALE_COOKIE,value:locale,url:origin},{name:UI_THEME_COOKIE,value:look,url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(60_000);page.on('pageerror',error=>errors.push(`${name}: ${error.message}`.slice(0,400)));
  await page.addInitScript(chosen=>{
   try{localStorage.setItem('theme',chosen);}catch{/* blank page */}
   const list:string[]=((window as unknown as {__moved:string[]}).__moved=[]);
   new PerformanceObserver(entries=>{for(const entry of entries.getEntries() as unknown as {sources:{node:Node|null;previousRect:DOMRect;currentRect:DOMRect}[]}[])for(const one of entry.sources){
    const el=one.node instanceof Element?one.node:one.node?.parentElement;
    // The employee list beside a page is not of this item; what moves in it is written down under its own name.
    const beside=el&&[...document.querySelectorAll('main button[aria-expanded][aria-controls]')].some(button=>document.getElementById(button.getAttribute('aria-controls')!)?.contains(el));
    // The Employee ID has a font of its own, on every page, and it arrives last: what stands to the right of an ID then moves a few pixels
    // sideways. That is not of this item either, unless what moves is its own words.
    const x=one.currentRect.x-one.previousRect.x,late=!beside&&one.currentRect.y===one.previousRect.y&&x!==0&&Math.abs(x)<=6&&!el?.closest('[data-overtime-deduction-rule], [data-application-deduction]')
     &&[...document.querySelectorAll('main .font-mono')].some(id=>id.getBoundingClientRect().right<=one.currentRect.x);
    if(el?.closest('main')&&one.previousRect.width>0&&one.currentRect.width>0)list.push(`${beside?'beside: ':late?'font: ':''}${el.tagName} ${(el.textContent??'').trim().slice(0,40)} from ${Math.round(one.previousRect.x)},${Math.round(one.previousRect.y)} to ${Math.round(one.currentRect.x)},${Math.round(one.currentRect.y)}`);
   }}).observe({type:'layout-shift',buffered:true});
  },theme);
  expect((await preview!.goto(page,address,{waitUntil:'domcontentloaded',timeout:180_000}))?.status(),name).toBe(200);
  await page.locator(ready).first().waitFor({state:'attached'});await page.waitForLoadState('networkidle');await page.evaluate(()=>document.fonts.ready);await settled(page);
  return page;
 };
 /** Nothing slides sideways; when something does, the elements that reach past the edge are named. */
 const fits=async(page:Page,name:string)=>{
  const slides=await page.evaluate(()=>{
   const main=document.querySelector('main')!,doc=document.documentElement,by=Math.max(0,main.scrollWidth-main.clientWidth);main.scrollLeft=0;
   const edge=main.getBoundingClientRect().left+main.clientLeft+main.clientWidth;
   const held=(el:Element)=>{for(let up=el.parentElement;up&&up!==main;up=up.parentElement)if(getComputedStyle(up).overflowX!=='visible')return true;return false;};
   const past=by?[...main.querySelectorAll('*')].filter(el=>el.getBoundingClientRect().right>edge+1&&!held(el)):[];
   const out=past.filter(el=>![...el.children].some(one=>past.includes(one))).map(el=>el.closest('button, a')??el);
   return {page:Math.max(0,doc.scrollWidth-doc.clientWidth),main:by,out:[...new Set(out)].map(el=>`${el.tagName} ${(el.textContent??'').trim().slice(0,40)}`)};
  });
  check(`${name}: slides sideways`,slides,{page:0,main:0,out:[]});
  expect.soft(await page.locator('main').innerText(),name).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|calculationRules\.|minuteDeduction\./);
 };
 /** From the top of the page, wherever it is scrolled to: every heading, field and text of Step 3 above the new card, and its own heading and tick box. */
 const above=(page:Page)=>page.evaluate(box=>{
  const card=document.querySelector(box)!,panel=card.parentElement!,parts=[...panel.children].filter(el=>el!==card).flatMap(el=>[el,...el.querySelectorAll('h4, label, select, input')]);
  const at=(el:Element)=>{let down=0;for(let up=el.parentElement;up;up=up.parentElement)down+=up.scrollTop;const r=el.getBoundingClientRect();return [r.x,r.y+down+scrollY,r.width,r.height].map(Math.round).join(' ');};
  return [...parts,card.querySelector('h4')!,card.querySelector('input[type=checkbox]')!].map(at);
 },BOX);
 const scrolled=(page:Page)=>page.evaluate(()=>{const main=document.querySelector('main')!;return [Math.round(main.scrollTop),Math.round(scrollY)];});

 // The first visit compiles each page, so nothing is measured on it.
 const editor=`${PATTERNS}?pattern=${draft.patternId}&version=${draft.versionId}`,records=`/attendance/plan-ot?preset=custom&from=${first}&to=${third}`;
 const breakdown=`/attendance/breakdown?emp=${employmentId}&from=${first}&to=${first}`,approvals='/approvals?category=overtime',teamDay=`/attendance/individual/${first}?emp=${employmentId}`,detail=`/attendance/application-history/${decided}`;
 for(const [who,address,ready] of [[hr,editor,BOX],[own,`/attendance/my-records/${first}`,'main h1'],[own,records,'main h1'],[hr,breakdown,'main table'],[boss,approvals,'main h1'],
  [boss,teamDay,'main h1'],[hr,detail,'main h1']] as const)await (await open('first visit',who,address,ready,'wide')).context().close();

 // The manager's decision on the request of the first date; the test that needs it first takes it.
 let taken=false;
 const approve=async()=>{if(taken)return;expect((await approveBy(manager,decided)).status).toBe('approved');taken=true;};
 const noErrors=(during:string)=>check(`page errors: ${during}`,errors.splice(0),[]);
 return {hr,own,boss,evidence,checks,check,noErrors,settled,moved,open,fits,above,scrolled,approve,addresses:{editor,records,breakdown,approvals,teamDay,detail,myDay:`/attendance/my-records/${first}`,myDayAbove:`/attendance/my-records/${second}`}};
}
let stage:Awaited<ReturnType<typeof prepare>>;
beforeAll(async()=>{stage=await prepare();},600_000);

it('shows the setting at three widths, in both themes and six languages, and moves nothing',async()=>{
 const {hr,evidence,checks,check,noErrors,settled,moved,open,fits,above,scrolled,addresses:{editor}}=stage;
 for(const [size,theme] of [['wide','light'],['wide','dark'],['tablet','light'],['phone','light'],['phone','dark']] as const){
  const name=`editor-${size}-${theme}`,page=await open(name,hr,editor,BOX,size,theme);
  check(`${name}: moved while loading`,await moved(page),[]);
  await page.locator('#ot-tab-calculation').click();
  const card=page.locator(BOX),enable=card.getByRole('checkbox',{name:words.enable});
  await card.waitFor();await settled(page);await fits(page,name);
  await page.screenshot({path:join(evidence,`67038202-${name}-1-step.png`),fullPage:true});
  await card.scrollIntoViewIfNeeded();await page.screenshot({path:join(evidence,`67038202-${name}-2-card.png`)});
  expect.soft(await card.getByLabel(words.minutes).inputValue()).toBe('30');expect.soft(await card.getByLabel(words.upToMinutes).inputValue()).toBe('180');
  expect.soft(await card.getByRole('checkbox',{name:words.confirm}).isChecked()).toBe(true);
  // Off and on again, by keyboard.
  await enable.focus();const before=await above(page),where=await scrolled(page);
  await page.keyboard.press('Space');await expect.poll(()=>card.getAttribute('data-ot-minute-deduction')).toBe('off');await settled(page);
  check(`${name}: unticking moved`,await above(page),before);
  await page.screenshot({path:join(evidence,`67038202-${name}-3-off.png`)});
  await page.keyboard.press('Space');await expect.poll(()=>card.getAttribute('data-ot-minute-deduction')).toBe('on');await settled(page);
  check(`${name}: ticking moved`,await above(page),before);
  // On a page that became shorter the browser may have to scroll up; where there was room, it stays.
  checks[`${name}: scrolled from and to`]=[where,await scrolled(page)];
  expect.soft(await card.getByLabel(words.minutes).inputValue()).toBe('30');
  // The second condition takes the limit's field away and leaves the deduction minutes in their place.
  const field=()=>card.getByLabel(words.minutes).evaluate(el=>{const r=el.getBoundingClientRect(),c=el.closest('section')!.getBoundingClientRect();return [r.x,r.y-c.y,r.width].map(Math.round);});
  // What stands below: where the confirmation is, and how high the card is. On a phone the limit's field stood between them and the minutes, so there they move up.
  const below=()=>card.getByRole('checkbox',{name:words.confirm}).evaluate(el=>{const c=el.closest('section')!.getBoundingClientRect();return [el.getBoundingClientRect().y-c.y,c.height].map(Math.round);});
  const place=await field(),under=await below();await card.getByRole('radio',{name:words.always}).click();await settled(page);
  check(`${name}: the other condition moved the minutes`,await field(),place);
  if(size==='phone')checks[`${name}: the other condition moved what is below from and to`]=[under,await below()];else check(`${name}: the other condition moved what is below`,await below(),under);
  expect.soft(await card.getByLabel(words.upToMinutes).count()).toBe(0);
  await card.scrollIntoViewIfNeeded();await page.screenshot({path:join(evidence,`67038202-${name}-4-always.png`)});
  await page.context().close();
 }
 for(const locale of locales){
  const name=`editor-phone-${locale}`,page=await open(name,hr,editor,BOX,'phone','light',locale);
  await page.locator('#ot-tab-calculation').click();await page.locator(BOX).waitFor();await settled(page);await fits(page,name);
  await page.locator(BOX).scrollIntoViewIfNeeded();await page.screenshot({path:join(evidence,`67038202-${name}.png`),fullPage:true});
  await page.context().close();
 }
 // A new pattern: the rules are there with their starting values, nothing has to be added first, and the deduction is off.
 for(const size of ['wide','phone'] as const){
  const name=`editor-new-${size}`,page=await open(name,hr,`${PATTERNS}?new=1`,BOX,size);
  check(`${name}: moved while loading`,await moved(page),[]);
  await page.locator('#ot-tab-calculation').click();await settled(page);await fits(page,name);
  const panel=page.locator('#ot-panel-calculation'),said=(await panel.innerText()).replace(/\s+/g,' ');
  expect.soft(said,name).toContain('These are the starting values. They are saved with Save draft.');expect.soft(said,name).not.toMatch(/Add Calculation Rules|Remove Calculation Rules|No Calculation Rules/);
  check(`${name}: buttons in the step`,await panel.getByRole('button').count(),0);
  check(`${name}: starting values`,{ticked:await panel.locator('input[type=checkbox]:checked').evaluateAll(all=>all.map(el=>(el.closest('label')??el.parentElement)!.textContent!.trim().slice(0,20))),chosen:await panel.locator('select').evaluateAll(all=>all.map(el=>(el as HTMLSelectElement).selectedOptions[0].text))},{ticked:['After Shift Overtime'],chosen:['Round Down','15 Minutes']});
  // High enough to hold the whole step in one picture.
  await page.setViewportSize({width:SIZES[size].width,height:size==='wide'?1500:2400});await settled(page);await page.screenshot({path:join(evidence,`67038202-${name}.png`)});
  await page.context().close();
 }
 // The Preview step: 180 minutes, and the minutes after the deduction.
 {const page=await open('editor-preview',hr,editor,BOX,'wide');await page.locator('#ot-tab-preview').click();await settled(page);await fits(page,'editor-preview');
  await page.screenshot({path:join(evidence,'67038202-editor-preview.png'),fullPage:true});await page.context().close();}
 noErrors('the setting');
},900_000);

it('shows the setting, the breakdown and a request before and after the decision in Monolith and 390 wide too',async()=>{
 const {hr,boss,evidence,checks,check,noErrors,settled,moved,open,fits,approve,addresses:{editor,breakdown,approvals,teamDay,detail}}=stage;
 /** One page in the normal look and in Monolith, 1280 and 390 wide; `drawn`: the normal look at 1280 is among the pictures above or below. */
 const looks=async(at:{name:string;who:string;address:string;ready:string;says:string[];see?:string;drawn?:boolean;act?:(page:Page,size:Size,name:string)=>Promise<void>})=>{
  for(const [look,size] of [['atelier','wide'],['atelier','narrow'],['monolith','wide'],['monolith','narrow']] as const){
   if(at.drawn&&look==='atelier'&&size==='wide')continue;
   const name=`look-${at.name}-${look}-${size}`,page=await open(name,at.who,at.address,at.ready,size,'light','en',look);
   expect.soft(await page.evaluate(()=>document.documentElement.getAttribute('data-ui-theme')),name).toBe(look);
   checks[`${name}: moved while loading`]=await moved(page);
   checks[`${name}: still running at rest`]=await page.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').map(a=>`${(a as CSSAnimation).animationName} ${a.timeline?.constructor.name} ${a.effect?.getComputedTiming().iterations}`));
   await at.act?.(page,size,name);await settled(page);await fits(page,name);
   // Monolith writes labels in capitals.
   const said=(await page.locator('main').innerText()).replace(/\s+/g,' ').toLowerCase();for(const text of at.says)expect.soft(said,name).toContain(text.toLowerCase());
   if(at.see)check(`${name}: what lies over the words`,await over(page,at.see),[]);
   await page.screenshot({path:join(evidence,`67038202-${name}.png`),fullPage:true});
   await page.context().close();
  }
 };
 const RULE='30 minutes, up to 180 minutes a day',TAKEN='3h 00m less 30 minutes for a break';
 await looks({name:'setting',who:hr,address:editor,ready:BOX,says:[words.enable],drawn:true,act:async page=>{await page.locator('#ot-tab-calculation').click();await page.locator(BOX).scrollIntoViewIfNeeded();}});
 await looks({name:'breakdown',who:hr,address:breakdown,ready:'main table',says:[TAKEN],see:TAKEN,drawn:true,act:opened});
 // Before the decision the manager reads the minutes worked and the rule; afterwards the result, on the employee's day. HR reads it on the request too.
 await looks({name:'request-before',who:boss,address:approvals,ready:'[data-overtime-deduction-rule]',says:['Actual overtime: 3h Overtime',`Overtime Minute Deduction: ${RULE}`,'The result is worked out after approval.'],see:RULE,
  act:async(page,size,name)=>{
   const lines=await ruleLines(page);checks[`${name}: lines of the rule on the card`]=lines;expect.soft(lines,`${name}: lines of the rule on the card`).toBeLessThanOrEqual(size==='narrow'?4:5);
   const {now,plain}=await besideTheRule(page);expect.soft(now.length,name).toBe(2);check(`${name}: Proposed, Reason and the row beside the rule`,now,plain);
  }});
 await approve();
 await looks({name:'request-after-manager',who:boss,address:teamDay,ready:'[data-day-section="overtime"]',says:['2h 30m',TAKEN],see:TAKEN});
 // HR's two buttons under Actions are wider in Monolith: at 390 the second one stands under the first, where it once reached past the page.
 await looks({name:'request-after-hr',who:hr,address:detail,ready:'[data-overtime-deduction-result]',says:['Payable overtime','2h 30m',TAKEN],see:TAKEN,drawn:true});
 noErrors('the looks');
},900_000);

it('shows the employee, HR and the approver the minutes and the reason, at three widths and in both themes',async()=>{
 const {hr,own,boss,evidence,checks,check,noErrors,settled,moved,open,fits,scrolled,approve,addresses:{records,breakdown,approvals,detail,myDay,myDayAbove}}=stage;
 await approve();
 const reads:readonly {name:string;who:string;address:string;ready:string;says:string[];see:string;details?:boolean;words?:{in:string;found:number}}[]=[
  {name:'self-overtime',who:own,address:records,ready:'[data-record-date]',says:['1h 30m','2h 00m less 30 minutes for a break','Counted automatically','2h 30m','3h 00m less 30 minutes for a break'],see:'2h 00m less 30 minutes for a break',words:{in:'[data-record-date] td:nth-child(7) span.text-xs',found:2}},
  {name:'my-day',who:own,address:myDay,ready:'main h1',says:['2h 30m'],see:'3h 00m less 30 minutes for a break'},
  {name:'my-day-above',who:own,address:myDayAbove,ready:'main h1',says:['3h 01m'],see:'No break deducted: more than 180 minutes'},
  {name:'breakdown',who:hr,address:breakdown,ready:'main table',says:[],see:'3h 00m less 30 minutes for a break',details:true},
  {name:'approval',who:boss,address:approvals,ready:'[data-overtime-deduction-rule]',says:['Actual overtime: 3h1m','Overtime Minute Deduction: 30 minutes, up to 180 minutes a day','The result is worked out after approval.'],see:'30 minutes, up to 180 minutes a day',words:{in:'[data-overtime-deduction-rule]',found:1}},
  {name:'request',who:hr,address:detail,ready:'[data-overtime-deduction-result]',says:['Actual overtime','3h 00m','Overtime Minute Deduction','30 minutes','Payable overtime','2h 30m'],see:'3h 00m less 30 minutes for a break'},
 ];
 for(const at of reads)for(const [size,theme] of [['wide','light'],['tablet','light'],['phone','dark']] as const){
  const name=`${at.name}-${size}-${theme}`,page=await open(name,at.who,at.address,at.ready,size,theme);
  const all=await moved(page),elsewhereMoved=(one:string)=>/^(beside|font): /.test(one);
  check(`${name}: moved while loading`,all.filter(one=>!elsewhereMoved(one)),[]);checks[`${name}: moved and not of this item`]=all.filter(elsewhereMoved);
  if(at.words)check(`${name}: words that make the table wider`,await wider(page,at.words.in),{found:at.words.found,wider:[]});
  // The card of an application: the whole table stands in its box at 1280, the new column too.
  if(at.name==='approval'){
   const room=await page.locator('[data-overtime-application] table').evaluate(table=>{const box=table.parentElement!;return [box.scrollWidth,box.clientWidth];});
   const lines=await ruleLines(page);checks[`${name}: lines of the rule on the card`]=lines;expect.soft(lines,`${name}: lines of the rule on the card`).toBeLessThanOrEqual(4);
   const {now,plain}=await besideTheRule(page);check(`${name}: Proposed, Reason and the row beside the rule`,now,plain);
   checks[`${name}: the table and its box`]=room;if(size==='wide')check(`${name}: the table is wider than its box by`,room[0]-room[1],0);
  }
  if(at.details){
   check(`${name}: the ID, the name and the date`,await sideways(page),size==='wide'?FIXED:SCROLLING);
   check(`${name}: would stand elsewhere without them`,await elsewhere(page),[]);
   await opened(page,size);await settled(page);
   if(size==='wide')check(`${name}: the ID, the name and the date without the employee list`,await sideways(page),FIXED);
   check(`${name}: the ID, the name and the date are at the top of the open row`,(await fromTheTop(page)).map(down=>down<=24),[true,true,true]);
  }
  await fits(page,name);
  const said=(await page.locator('main').innerText()).replace(/\s+/g,' ');
  for(const text of at.says)expect.soft(said,name).toContain(text);
  // Newest first: 120 nobody applied for, 181, 180. The application's dates: 120 worked with the rule, and one not worked yet.
  if(at.name==='self-overtime')check(`${name}: the minutes worked`,await page.locator('[data-record-date] td:nth-child(6)').allInnerTexts(),['2h','3h1m','3h']);
  if(at.name==='approval')check(`${name}: the application for two dates`,await page.locator('[data-application-date] td:last-child').allInnerTexts(),['30 minutes, up to 180 minutes a day\nThe result is worked out after approval.','—']);
  check(`${name}: what lies over the words`,await over(page,at.see),[]);
  await page.screenshot({path:join(evidence,`67038202-${name}.png`),fullPage:true});
  await page.context().close();
 }
 // A large window, where the browser shares out the room that is left: the rule takes none of it from Reason.
 {const name='approval-large-light',page=await open(name,boss,approvals,'[data-overtime-deduction-rule]','large'),{now,plain}=await besideTheRule(page);
  check(`${name}: Proposed, Reason and the row beside the rule`,now,plain);await fits(page,name);check(`${name}: what lies over the words`,await over(page,'30 minutes, up to 180 minutes a day'),[]);
  await page.screenshot({path:join(evidence,`67038202-${name}.png`),fullPage:true});await page.context().close();}
 // 1024 wide, beside the employee list: the columns scroll. Without the list the table has room, and they are fixed while Details is open.
 {const name='breakdown-laptop-light',see='3h 00m less 30 minutes for a break',page=await open(name,hr,breakdown,'main table','laptop');
  check(`${name}: the ID, the name and the date`,await sideways(page),SCROLLING);
  await opened(page,'laptop');await settled(page);await fits(page,name);
  check(`${name}: what lies over the words`,await over(page,see),[]);
  await page.screenshot({path:join(evidence,`67038202-${name}-1-list.png`),fullPage:true});
  // What is in the table stays: how far it is scrolled, how high it is, and where Details begins. The lines above it break anew in the wider place, as
  // before, so where the page is scrolled to is only written down.
  const stands=()=>page.locator(DAYS).first().evaluate(table=>{const box=table.parentElement!,cell=table.querySelector('details[open]')!.closest('td')!;
   return [box.scrollLeft,table.getBoundingClientRect().height,cell.getBoundingClientRect().left-box.getBoundingClientRect().left].map(Math.round);});
  const stood=await stands(),place=await scrolled(page);await hideList(page);await settled(page);
  check(`${name}: hiding the list moved in the table`,await stands(),stood);checks[`${name}: hiding the list scrolled the page from and to`]=[place,await scrolled(page)];
  check(`${name}: the ID, the name and the date without the employee list`,await sideways(page),FIXED);
  check(`${name}: would stand elsewhere without them`,await elsewhere(page),[]);await fits(page,name);
  check(`${name}: what lies over the words without the employee list`,await over(page,see),[]);
  await page.screenshot({path:join(evidence,`67038202-${name}-2-hidden.png`),fullPage:true});await page.context().close();}
 noErrors('what people read');
},900_000);
