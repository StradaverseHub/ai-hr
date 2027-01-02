/** Board 274894d1, revision 2 — the reporter's two dates on the real pages (preview server, test database, fictional people) in a real
 * browser, in English and in Tamil, 1280, 768 and 375 wide: My Roster, My Attendance, HR's attendance day, the Attendance Breakdown, the
 * roster grid and the list. 08 Nov 2026 is a rest day and a public holiday; its replacement public holiday is 09 Nov 2026.
 *
 *  - Every page names the day type used first and the other one for reference, in the same words.
 *  - No page slides sideways; a wide table slides inside its own box.
 *  - Nothing moves from the first drawing on, and choosing a day on a phone moves no day of the calendar.
 *
 * The roster's confirmation, its save and the list's dialogs are in test/274894d1-replacement.browser.test.tsx. Tamil is judged where the
 * machine can draw it: select this file together with test/security-center-sidebar.dom.test.tsx, which brings the fonts. Pictures and
 * measurements go to AIHR_FOCUSED_EVIDENCE_DIR. */
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {eq,inArray} from 'drizzle-orm';
import {chromium,type Browser,type Page} from 'playwright';
import {afterAll,expect,it} from 'vitest';
import * as s from '../db/schema';
import {createShift} from '../core/roster';
import {LOCALE_COOKIE} from '../i18n/config';
import {formatDmy} from '../lib/date-display';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import {checkIn,checkOut} from '../packs/attendance/service';
import {sweepReplacementHolidayQueue} from '../scripts/replacement-holiday-sweep';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule} from './harness';
import {OwnedVisualPreview} from './helpers/owned-visual-preview';
import {on} from './helpers/replacement-holiday-dates';
import {alwaysOn,employeeSession,publicHoliday,replacementBase,rosteredEmployee,storedCases} from './helpers/replacement-holiday-fixture';
import {canDraw} from './helpers/script-fonts';

let preview:OwnedVisualPreview|undefined,browser:Browser|undefined;
afterAll(async()=>{
 const results=await Promise.allSettled([browser?.close(),preview?.close()]);await closeAll();
 const failures=results.flatMap(r=>r.status==='rejected'?[r.reason]:[]);if(failures.length)throw new AggregateError(failures,'274894d1 rendered cleanup failed');
},30_000);

const SUN=on('2026-11-08'),MON=on('2026-11-09'),MONTH=SUN.slice(0,7),CODE='FICTIONAL00012MY';
const WORDS={en,ta},SIZES={wide:{width:1280,height:800},tablet:{width:768,height:1024},phone:{width:375,height:812}} as const;
type Locale=keyof typeof WORDS;type Size=keyof typeof SIZES;
/** What the pages say, put together by hand from the texts. */
const says=(locale:Locale)=>{
 const t=WORDS[locale].dayType,b=WORDS[locale].attendance.breakdownReview,only=(text:string)=>t.reference.replace('{text}',text);
 const moved=t.movedTo.replace('{date}',formatDmy(MON)),day=t.withShift.replace('{day}',t.kinds.workday).replace('{shift}','DAY');
 return {t,rd:WORDS[locale].attendance.myRoster.restShort,sunday:{used:t.kinds.rest_day,also:only(moved)},monday:{used:t.kinds.replacement_holiday,also:only(day)},
  breakdown:{sunday:[b.dayType.rest,b.alsoMoved.replace('{date}',formatDmy(MON))],monday:[b.dayType.replacement,b.alsoShift.replace('{day}',b.dayType.normal).replace('{shift}','DAY')]}};
};

it('names the same day type on every page, and nothing moves',async({signal})=>{
 const database=new URL(process.env.TEST_DATABASE_URL!);expect(['127.0.0.1','localhost'].includes(database.hostname)).toBe(true);expect(database.pathname).toMatch(/test/);
 const evidence=resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR??'/tmp/aihr-274894d1-evidence');mkdirSync(evidence,{recursive:true});
 await migrateTestDb();await resetDb();
 const b=await seedBase(),ctx=adminCtx(b);await replacementBase(b);await alwaysOn(b.tenantId);await setModule(b.tenantId,'attendance','active');
 const shift=await createShift(ctx,{name:'Fictional day',code:'DAY',startTime:'09:00',endTime:'18:00',breakMinutes:60,weeklyPattern:[1,2,3,4,5,6]});
 const person=await rosteredEmployee(b,{shiftId:shift.id,name:'Muhammad Hafizuddin Kamaruddin bin Abdul Rahman',code:CODE}),hana=await rosteredEmployee(b,{shiftId:shift.id,name:'Hana Personnel',code:'RH-0002'});
 const own=await employeeSession(b,person);
 await owner.db.update(s.appUser).set({personId:hana.personId}).where(eq(s.appUser.id,b.adminUserId));
 await owner.db.update(s.appUser).set({onboardedAt:new Date()}).where(inArray(s.appUser.id,[b.adminUserId,own.userId!]));
 await publicHoliday(b,SUN,'Fictional Deepavali');await sweepReplacementHolidayQueue(owner);
 expect((await storedCases(person.employmentId)).map(row=>[row.sourceDate,row.status,row.replacementDate])).toEqual([[SUN,'allocated',MON]]);
 for(const date of [SUN,MON]){await checkIn(ctx,{employmentId:person.employmentId,date,time:'09:00'});await checkOut(ctx,{employmentId:person.employmentId,date,time:'13:00'});}

 const origin='http://127.0.0.1:3207';
 preview=new OwnedVisualPreview(origin,join(evidence,'274894d1-preview.log'),signal,evidence);
 browser=await chromium.launch({channel:'chrome',headless:true});await preview.start();
 const checks:Record<string,unknown>={},errors:string[]=[];
 const save=()=>writeFileSync(join(evidence,'274894d1-checks.json'),JSON.stringify(checks,null,1));
 const settled=async(page:Page)=>{await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));await page.waitForFunction(()=>document.getAnimations().every(a=>a.playState!=='running'));};
 /** Notes on every frame, from now on, where each of these parts stands on the page, wherever it is scrolled to. */
 const watch=(page:Page,parts:string)=>page.evaluate(selector=>{
  const seen={places:{} as Record<string,string[]>,stop:false},names=new Map<Element,string>();(window as unknown as {seen:typeof seen}).seen=seen;
  const tick=()=>{
   if(seen.stop)return;
   for(const el of document.querySelectorAll<HTMLElement>(selector)){
    const r=el.getBoundingClientRect();if(!r.width&&!r.height)continue;
    let name=names.get(el);if(!name)names.set(el,name=`${el.tagName.toLowerCase()} ${el.textContent!.trim().slice(0,24)} #${names.size+1}`);
    let down=0,across=0;for(let up=el.parentElement;up;up=up.parentElement){down+=up.scrollTop;across+=up.scrollLeft;}
    const now=[r.x+across,r.y+down,r.width,r.height].map(Math.round).join(' '),lines=seen.places[name]??=[];if(lines.at(-1)!==now)lines.push(now);
   }
   requestAnimationFrame(tick);
  };tick();
 },parts);
 const still=async(page:Page,locale:Locale,name:string,atLeast:number)=>{
  await settled(page);await page.waitForTimeout(150);
  const places=await page.evaluate(()=>{const w=(window as unknown as {seen:{places:Record<string,string[]>;stop:boolean}}).seen;w.stop=true;return w.places;});
  const moved=Object.entries(places).filter(([,lines])=>lines.length!==1);checks[`${name}: moved`]={of:Object.keys(places).length,moved};save();
  expect.soft(Object.keys(places).length,`${name}: watched`).toBeGreaterThanOrEqual(atLeast);if(canDraw(locale))expect.soft(moved,`${name}: nothing moves`).toEqual([]);
 };
 /** One page, drawn, with what it says, that it fits the screen and that nothing moved since its first drawing. */
 const open=async(locale:Locale,size:Size,who:string,label:string,address:string,ready:string,parts:string)=>{
  const name=`${locale}-${size}-${label}`,context=await browser!.newContext({viewport:SIZES[size]});
  await context.addCookies([{name:'dev_user',value:who,url:origin},{name:LOCALE_COOKIE,value:locale,url:origin}]);
  const page=await context.newPage();page.setDefaultTimeout(60_000);page.on('pageerror',error=>errors.push(`${name}: ${error.message}`));
  expect((await preview!.goto(page,address,{waitUntil:'domcontentloaded',timeout:180_000}))?.status(),name).toBe(200);
  await page.locator(ready).filter({visible:true}).first().waitFor();await page.evaluate(()=>document.fonts.ready);
  await watch(page,parts);await page.waitForLoadState('networkidle');await still(page,locale,`${name} loading`,1);
  const wide=await page.evaluate(()=>{const main=document.querySelector('main')!;return {page:Math.max(0,document.documentElement.scrollWidth-innerWidth),main:Math.max(0,main.scrollWidth-main.clientWidth)};});
  checks[`${name}: too wide`]=wide;save();if(canDraw(locale))expect.soft(wide,`${name}: no sideways scroll`).toEqual({page:0,main:0});
  expect.soft(await page.locator('main').innerText(),name).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|dayType\.|replacementHoliday\.|breakdownReview\./);
  await page.screenshot({path:join(evidence,`274894d1-${name}.png`)});
  return {page,name};
 };
 const day=(date:string)=>`main a[aria-label^="${date}"]`;

 for(const locale of ['en','ta'] as const){
  const {t,rd,sunday,monday,breakdown}=says(locale);
  for(const size of Object.keys(SIZES) as Size[]){
   // My Roster, by month. Below 1024 the calendar has the dates only and the chosen day stands under it.
   {const {page,name}=await open(locale,size,own.userId!,'my-roster',`/attendance/my-roster?view=month&month=${MONTH}&date=${SUN}&selected=${SUN}`,day(SUN),'main h1, main a[aria-label]');
    const label=(words:{used:string;also:string})=>page.locator(`main [title="${words.used}. ${words.also}"]`).filter({visible:true});
    const shown=async(words:{used:string;also:string},texts:string[])=>{expect.soft(await label(words).count(),`${name}: ${words.used}`).toBe(1);for(const text of texts)expect.soft(await label(words).first().textContent(),name).toContain(text);};
    await shown(sunday,[rd,t.kinds.public_holiday]);
    if(size!=='wide'){
     await watch(page,'main a[aria-label]');await page.locator(day(MON)).first().click();await page.waitForURL(url=>url.searchParams.get('selected')===MON);await label(monday).first().waitFor();await still(page,locale,`${name} another day`,28);
     await page.screenshot({path:join(evidence,`274894d1-${name}-replacement.png`)});
    }
    await shown(monday,[t.codes.replacement_holiday,'DAY']);await page.context().close();}
   // One date: the employee's own page, and HR's.
   for(const [label,who,address] of [['my-day',own.userId!,(date:string)=>`/attendance/my-records/${date}`],['hr-day',b.adminUserId,(date:string)=>`/attendance/individual/${date}?emp=${person.employmentId}`]] as const)
    for(const [date,words] of [[SUN,sunday],[MON,monday]] as const){
     if(size==='tablet'&&date===MON)continue;
     const {page,name}=await open(locale,size,who,`${label}-${date}`,address(date),`main div:text-is("${t.used}")`,'main h1, main h2');
     const text=(await page.locator('main').textContent())!;
     expect.soft(text,name).toContain(`${t.used}${words.used}`);expect.soft(text,name).toContain(`${t.also}${words.also}`);await page.context().close();
    }
   // The breakdown: its two columns.
   {const {page,name}=await open(locale,size,b.adminUserId,'breakdown',`/attendance/breakdown?emp=${person.employmentId}&from=${SUN}&to=${MON}`,`main thead th:text-is("${t.used}")`,'main h1, main thead th');
    const table=page.locator('main table').filter({has:page.locator(`thead th:text-is("${t.used}")`)}),heads=await table.locator('thead th').allTextContents(),at=[t.used,t.also].map(head=>heads.indexOf(head));expect.soft(at,name).not.toContain(-1);
    // The dates only: an opened date holds a table of its own (77cc26d7: what the day gives to Payroll).
    const rows=await table.locator('xpath=./tbody/tr').evaluateAll((all,columns)=>all.map(row=>columns.map(column=>row.children[column]?.textContent)),at);
    expect.soft([...rows].sort((a,c)=>a.join()<c.join()?-1:1),name).toEqual([breakdown.sunday,breakdown.monday].sort((a,c)=>a.join()<c.join()?-1:1));await page.context().close();}
  }
  // The roster grid and the list, on a laptop and a phone.
  for(const size of ['wide','phone'] as const){
   {const {page,name}=await open(locale,size,b.adminUserId,'roster',`/roster?companyId=${b.companyId}&month=${MONTH}`,'main [data-day-also]','main h1, main thead th');
    for(const words of [sunday,monday])expect.soft(await page.getByRole('button',{name:`${words.used}. ${words.also}`}).count(),`${name}: ${words.used}, for both employees`).toBe(2);
    if(locale==='en')expect.soft(await page.locator('[data-day-also]').evaluateAll(all=>all.filter(el=>el.scrollWidth>el.clientWidth).map(el=>el.textContent)),`${name}: every small label is whole`).toEqual([]);
    await page.context().close();}
   {const {page,name}=await open(locale,size,b.adminUserId,'list',`/admin/holidays/replacements?year=${SUN.slice(0,4)}`,`main :text("${CODE}")`,'main h1, main h2, main label, main thead th');
    const text=(await page.locator('main').textContent())!;for(const words of [t.kinds.rest_day,t.kinds.replacement_holiday,formatDmy(SUN),formatDmy(MON)])expect.soft(text,name).toContain(words);
    const order=await page.locator('main [data-replacement-cases]').evaluate(card=>['[data-replacement-statement]','form[role="search"]','table'].map(part=>card.querySelector(part)!.getBoundingClientRect()).map(r=>[r.top,r.bottom]));
    expect.soft(order[0][1],`${name}: the sentence is above the filters`).toBeLessThanOrEqual(order[1][0]);expect.soft(order[1][1],`${name}: the filters are above the list`).toBeLessThanOrEqual(order[2][0]);
    if(canDraw(locale))expect.soft(await page.locator('main [data-replacement-cases] table').evaluate(table=>table.parentElement!.scrollWidth-table.parentElement!.clientWidth),`${name}: Adjust and History are on the screen`).toBeLessThanOrEqual(0);
    await page.context().close();}
  }
 }
 checks['languages with a font here']=['en','ta'].filter(canDraw);save();
 expect(errors).toEqual([]);
},900_000);
