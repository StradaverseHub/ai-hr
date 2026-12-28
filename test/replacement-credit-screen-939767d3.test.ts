/**
 * 939767d3 — HR > REPLACEMENT CREDIT AS THE SERVER ANSWERS IT, against a real database: the page itself, and the two read-only
 * actions the browser posts to it. The reads behind them have tests of their own (leave-credit-movements-939767d3,
 * replacement-credit-register-939767d3); here it is what a person is shown, and what somebody who posts by hand is not:
 *  · one company's administrator, a line manager and an employee, against another company's employee, name and movement;
 *  · Reverse is on the list and never in the history; after one, both show it;
 *  · with the module off, the list, the history and the expiry run stay for as long as credits are left, and Add does not;
 *  · an address from before still opens the same list.
 */
import {createElement,type ReactNode} from 'react';
import {renderToReadableStream} from 'react-dom/server';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const at=vi.hoisted(()=>({session:null as unknown,chosen:undefined as string|undefined}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 useRouter:()=>({push:vi.fn(),replace:vi.fn(),refresh:vi.fn(),back:vi.fn(),prefetch:vi.fn()}),usePathname:()=>'/admin/leave-config/leave-credit',useSearchParams:()=>new URLSearchParams()}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/headers',()=>({cookies:async()=>({get:(name:string)=>name==='company_scope'&&at.chosen?{value:at.chosen}:undefined,getAll:()=>[],has:()=>false}),headers:async()=>new Headers()}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),getSession:async()=>at.session,getBrowserCommandSession:async()=>at.session}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator}=await import('next-intl'),messages=(await import('../messages/en.json')).default;
 return {getLocale:async()=>'en',getTranslations:async(namespace:string)=>createTranslator({locale:'en',messages,namespace:namespace as never,onError:error=>{throw error;}})};
});

import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import LeaveCreditPage from '../app/admin/leave-config/leave-credit/page';
import {readReplacementCreditHistoryAction,reverseLeaveCreditAction,searchReplacementCreditEmployeesAction} from '../app/admin/leave-config/leave-credit/actions';
import {todayInKualaLumpur} from '../lib/hr-date';
import type {CreditHistoryQuestion,LeaveCreditHistoryLine} from '../lib/leave-credit-movements';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {companyAdmin,historyWriter,mixedHistory,type MixedHistory} from './helpers/replacement-credit-history-fixture';

let b:Base,h:MixedHistory,admin:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();await setModule(b.tenantId,'toil','active');h=await mixedHistory(b);admin=await entitledCtx(b);at.session=admin;at.chosen=undefined;});

/** The page as text a person reads, and as the browser gets it. */
async function page(params:Record<string,string>={}){
 const node=(await LeaveCreditPage({searchParams:Promise.resolve(params)})) as ReactNode;
 const stream=await renderToReadableStream(createElement(NextIntlClientProvider,{locale:'en',timeZone:'Asia/Kuala_Lumpur',messages:en as never,children:node}),{onError:error=>{throw error;}});
 await stream.allReady;
 const html=await new Response(stream).text();
 const list=html.match(/<table[^>]*data-testid="earned-leave-credits"[\s\S]*?<\/table>/)?.[0]??'';
 return {html,list,rows:(list.match(/<tr class="align-top"/g)??[]).length,has:(id:string)=>html.includes(`data-testid="${id}"`)};
}
const everything:CreditHistoryQuestion={employee:'',movement:'',from:'',to:'',page:1};
const history=(asked:Partial<CreditHistoryQuestion>={})=>readReplacementCreditHistoryAction({...everything,...asked});
async function lines(asked:Partial<CreditHistoryQuestion>={}):Promise<LeaveCreditHistoryLine[]>{
 const answer=await history(asked);
 if(!answer.ok)throw new Error(`expected lines, got: ${answer.error}`);
 return answer.value.rows;
}
const people=(rows:readonly LeaveCreditHistoryLine[])=>new Set(rows.map(row=>row.employeeName));

describe('whose credits, asked by hand',()=>{
 it('one company’s administrator: the page, the search and the history hold nothing of another company',async()=>{
  at.session={...await companyAdmin(b,h.other),entitlements:admin.entitlements};
  const whole=await page();
  expect(whole.list).toContain('Nur Ainaa');expect(whole.html).not.toMatch(/Aina Rahman|Daniel Wong|RC-0067/);
  // Naming her in the address is no filter: the same list, and not a word about her.
  const named=await page({employee:h.aina.employmentId});
  expect(named.rows).toBe(whole.rows);expect(named.html).not.toContain('Aina Rahman');expect(named.html).toContain('All employees you look after.');
  expect(await searchReplacementCreditEmployeesAction('ain')).toEqual({ok:true,value:{rows:[{id:h.nur.employmentId,name:'Nur Ainaa',employeeCode:'RC-0080'}],more:false}});
  expect(await searchReplacementCreditEmployeesAction('RC-0067')).toEqual({ok:true,value:{rows:[],more:false}});
  expect(people(await lines())).toEqual(new Set(['Nur Ainaa']));
  for(const asked of [{employee:h.aina.employmentId},{employee:h.aina.employmentId,movement:'used' as const},{employee:h.daniel.employmentId,from:'2026-12-01',to:'2026-12-31'}])
   expect(await history(asked),'an employee of another company is answered as one who does not exist').toEqual({ok:true,value:{rows:[],matched:0,page:1}});
  // Nor by choosing the other company in the header's cookie.
  at.chosen=b.companyId;
  expect(people(await lines())).not.toContain('Aina Rahman');expect((await page()).html).not.toContain('Aina Rahman');
 });
 it('the companies chosen in the header narrow all of it',async()=>{
  expect(people(await lines())).toEqual(new Set(['Aina Rahman','Daniel Wong','Nur Ainaa']));
  at.chosen=h.other;
  expect(people(await lines())).toEqual(new Set(['Nur Ainaa']));
  expect((await page()).list).not.toContain('Aina Rahman');
  expect(await searchReplacementCreditEmployeesAction('Daniel')).toEqual({ok:true,value:{rows:[],more:false}});
 });
 it('a line manager and an employee are sent away by the page and by both actions, for their own credits too',async()=>{
  const manager:SessionContext={...admin,userId:await createAppUser(b.tenantId,h.daniel.personId,'manager'),personId:h.daniel.personId,roles:['manager'],grants:[{role:'manager',companyId:b.companyId}]};
  const employee:SessionContext={...admin,userId:h.ainaUser,personId:h.aina.personId,roles:['employee'],grants:[{role:'employee',companyId:b.companyId}]};
  for(const session of [manager,employee]){
   at.session=session;
   await expect(page()).rejects.toThrow(/NEXT_REDIRECT/);
   await expect(history({employee:h.aina.employmentId})).rejects.toThrow(/NEXT_REDIRECT/);
   await expect(searchReplacementCreditEmployeesAction('Aina')).rejects.toThrow(/NEXT_REDIRECT/);
  }
 });
 it('a filter that is none is refused, never taken for "everything"',async()=>{
  const wrong=[{employee:'Aina'},{employee:null},{movement:'earned'},{movement:['used']},{from:'2026-02-30'},{to:'yesterday'},{to:undefined},{page:0},{page:1.5},{page:'2'},{page:Number.NaN}];
  for(const part of wrong)expect(await history(part as never),JSON.stringify(part)).toEqual({ok:false,error:''});
  expect(await readReplacementCreditHistoryAction(undefined as never)).toEqual({ok:false,error:''});
  expect(await history({from:'2026-05-01',to:'2026-04-30'})).toEqual({ok:false,error:'To must be on or after From.'});
  for(const text of ['','   ',undefined,{},['Aina']])expect(await searchReplacementCreditEmployeesAction(text as never)).toEqual({ok:true,value:{rows:[],more:false}});
 });
 it('a line carries what is read in the panel and no id of the employee, the credit or the leave type',async()=>{
  const [line]=await lines({movement:'reversed'});
  expect(Object.keys(line).sort()).toEqual(['actorIsSystem','actorName','balanceAfter','balanceBefore','days','effectiveOn','employeeCode','employeeName','expiresOn','ledgerEntryId','movement','reason','recordedAt','status','workedDate','workedDayKind']);
 });
});

describe('the list and the history after a reversal',()=>{
 it('Reverse is offered for the credit; afterwards the list says Reversed and the history has both lines',async()=>{
  // From before a credit named its reasons: added for Daniel today, unused.
  const today=todayInKualaLumpur(),expires=`${Number(today.slice(0,4))+1}-12-31`,worked='2026-11-07';
  const accrualId=await historyWriter(b,h.types.replacement).lot(h.daniel,{worked,expires,source:'hr_manual_grant',kind:'rest_day',note:'Entered for the wrong day',credit:{on:worked,days:1,actor:h.hrUser}});
  // His other credit has been used in part, so it has no Reverse.
  const before=await page({employee:h.daniel.employmentId}),offered=(html:string)=>html.match(/data-testid="leave-credit-reverse"/g)?.length??0;
  expect([before.rows,offered(before.list)]).toEqual([2,1]);
  const form=new FormData();form.set('accrualId',accrualId);form.set('reason','Entered twice');
  await expect(reverseLeaveCreditAction(form)).rejects.toThrow(/NEXT_REDIRECT .*reversed=1/);
  const after=await page({employee:h.daniel.employmentId,status:'reversed'});
  expect(after.rows).toBe(1);expect(after.list).toContain('Entered twice');expect(offered(after.list)).toBe(0);
  const both=(await lines({employee:h.daniel.employmentId})).filter(line=>line.workedDate===worked);
  expect(both.map(line=>[line.movement,line.days,line.status]).sort()).toEqual([['added_hr',1,'reversed'],['reversed',-1,'reversed']]);
  expect(both.find(line=>line.movement==='reversed')!.reason).toBe('Entered twice');
 });
});

describe('what the page holds',()=>{
 it('the figures first, then the filters, the list and the expiry run; Audit History beside Add; no ledger under the list',async()=>{
  const {html,has}=await page(),place=(what:string)=>{const i=html.indexOf(what);expect(i,what).toBeGreaterThan(-1);return i;};
  const order=['data-testid="replacement-credit-audit-history"','data-testid="leave-credit-add"','data-testid="earned-credit-summary"','data-testid="credit-list-filter"','data-testid="earned-leave-credits"','data-testid="numbered-pager"',en.admin.toilPolicy.processButton];
  expect(order.map(place)).toEqual(order.map(place).sort((x,y)=>x-y));
  expect(has('leave-credit-movements')).toBe(false);
  // One note each: Before and After in the panel, reversing under the list.
  expect(html).not.toContain('running Replacement Leave balance');
  expect(html.match(/Reversing never deletes a line/g)).toHaveLength(1);
 });
 it('an address from before opens the same list, whatever movement it names; a wrong value is no filter',async()=>{
  const all=await page(),aina=await page({employee:h.aina.employmentId});
  expect(all.rows).toBeGreaterThan(aina.rows);
  expect(aina.html).toContain('RC-0067 · Aina Rahman');expect(aina.list).not.toContain('Daniel Wong');
  const old={employee:h.aina.employmentId,status:'expired',from:'2026-01-01',to:'2026-03-04'};
  const filtered=await page(old);
  expect(filtered.rows).toBeGreaterThan(0);expect(filtered.rows).toBeLessThan(aina.rows);
  expect((await page({...old,movement:'used'})).list).toBe(filtered.list);
  expect((await page({employee:'nobody',status:'gone',from:'2026-02-31',page:'-3'})).rows).toBe(all.rows);
 });
 it('module off: with credits left everything stays but Add; with none left, only the notice',async()=>{
  await setModule(b.tenantId,'toil',null);
  at.session=await entitledCtx(b);
  const left=await page();
  for(const id of ['leave-credit-wind-down','replacement-credit-audit-history','earned-credit-summary','earned-leave-credits'])expect(left.has(id),id).toBe(true);
  expect(left.has('leave-credit-add')).toBe(false);expect(left.html).toContain(en.admin.toilPolicy.processButton);
  expect((await lines()).length).toBeGreaterThan(5);
  await owner.db.update(schema.toilAccrual).set({status:'lapsed'});
  const none=await page();
  expect(none.has('leave-credit-module-off')).toBe(true);
  for(const id of ['replacement-credit-audit-history','leave-credit-add','earned-credit-summary','earned-leave-credits'])expect(none.has(id),id).toBe(false);
  expect(none.html).not.toContain(en.admin.toilPolicy.processButton);
 });
});
