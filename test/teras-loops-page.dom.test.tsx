/** @vitest-environment jsdom */
/** AI v2 W8 — one loop's page, opened from its team, rendered per role from a fictional read (core/loops/views.ts is
 * replaced by a fixture; the real services are covered by test/teras-loops.test.ts). The list of loops is part of Teams
 * (owner, 27 December 2026): test/payroll-team-page.dom.test.tsx.
 *
 * The guard is the existing requireAdmin: an employee or a manager is sent away before any read. An HR administrator
 * of one company sees the loop's state and figures but no switch; a group administrator also switches it.
 * Expected text is written out from the fixture through the real catalogues; every locale renders with no missing
 * message, says AI Centre and never Noveri, and every control keeps a 44px target on a coarse pointer. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen,within} from '@testing-library/react';
import type {ReactNode} from 'react';
import {NextIntlClientProvider} from 'next-intl';
import {withAiCentre} from './helpers/ai-centre-messages';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import vi_ from '../messages/vi.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';

type Locale='en'|'ms'|'zh'|'vi'|'ta'|'th';
const CATALOGUES=typedCatalogues({en,ms,zh,vi:vi_,ta,th});
const messagesFor=(locale:Locale)=>withAiCentre(locale,CATALOGUES[locale] as Record<string,unknown>) as typeof en & {aiCentre:Record<string,any>};
const state=vi.hoisted(()=>({locale:'en' as 'en'|'ms'|'zh'|'vi'|'ta'|'th',session:null as unknown,reads:[] as string[],canSwitch:false,row:{} as Record<string,unknown>}));
vi.mock('next/link',()=>({default:({children,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator:translator,createFormatter:formatter}=await import('next-intl');
 const {withAiCentre:merge}=await import('./helpers/ai-centre-messages');
 const all={en:(await import('../messages/en.json')).default,ms:(await import('../messages/ms.json')).default,zh:(await import('../messages/zh.json')).default,
  vi:(await import('../messages/vi.json')).default,ta:(await import('../messages/ta.json')).default,th:(await import('../messages/th.json')).default};
 return {getTranslations:async(namespace:any)=>translator({locale:state.locale,messages:merge(state.locale,all[state.locale] as any) as any,namespace,onError:error=>{throw error;}}),
  getFormatter:async()=>formatter({locale:state.locale,timeZone:'Asia/Kuala_Lumpur'})};
});
vi.mock('next/navigation',()=>({
 redirect:vi.fn((url:string)=>{throw Object.assign(Error('NEXT_REDIRECT'),{url});}),
 notFound:vi.fn(()=>{throw Object.assign(Error('NEXT_NOT_FOUND'),{notFound:true});}),
 usePathname:()=>'/control-tower/loops/loop_missed_clock_outs',useSearchParams:()=>new URLSearchParams(),useRouter:()=>({refresh:vi.fn(),push:vi.fn()}),
}));
vi.mock('../lib/session',()=>({getSession:async()=>state.session}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:()=>true,isModuleEnabledOrFalse:()=>true}));
vi.mock('../app/control-tower/loops/actions',()=>({setLoopSwitchAction:vi.fn(),setLoopPauseAction:vi.fn()}));
// AI v2 Phase 2 P2-1: the loop page also reads the levels and automatic actions (covered by test/teras-loop-autonomy-pages.dom.test.tsx);
// here every company stays at Prepare and the loop has acted on nothing.
vi.mock('../app/control-tower/loops/autonomy-actions',()=>({setLoopLevelAction:vi.fn(),undoLoopActionFromDetailAction:vi.fn(),changeLoopLimitsAction:vi.fn(),reviewLoopSampleAction:vi.fn()}));
vi.mock('../core/loops/autonomy-views',()=>({
 loopAutonomyDetail:async(_s:unknown,id:string)=>({workerId:id,maxLevel:3,promotableTo:3,capped:false,hasActor:true,canChange:state.canSwitch,usesCondition:true,siteExitRecorded:false,windowDays:30,
 companies:[{companyId:'00000000-0000-4000-8000-0000000000c1',companyName:'Fictional A Sdn Bhd',level:1,limits:null,changedAt:null,changedBy:null,changedByName:null,lastChange:null,conditionSetByName:null,conditionSetAt:null},
  {companyId:'00000000-0000-4000-8000-0000000000c2',companyName:'Fictional B Sdn Bhd',level:1,limits:null,changedAt:null,changedBy:null,changedByName:null,lastChange:null,conditionSetByName:null,conditionSetAt:null}],
 actions:[],samples:[],figures:{applied:0,corrected:0,undoneByEmployee:0,correctedShare:null}})}));
const fx=vi.hoisted(()=>{
 const row={id:'loop_missed_clock_outs',level:'prepare',on:true,stopped:false,running:true,sponsor:{userId:'u-2',name:'Daniel Fictional'},
  lastRun:{at:new Date('2026-11-03T15:05:00Z'),status:'ran',capped:false},prepared:4,confirmed:1,changed:1,correctionRate:0.5,proposesValue:true,openNow:2,waitingNow:1,pausedCompanies:0};
 class LoopViewRefused extends Error{constructor(readonly reason:string){super(reason);}}
 return {row,LoopViewRefused};
});
vi.mock('../core/loops/views',()=>({LoopViewRefused:fx.LoopViewRefused,
 loopDetail:async(_s:unknown,id:string)=>{state.reads.push('detail:'+id);if(id!=='loop_missed_clock_outs')throw new fx.LoopViewRefused('not_found');
  return {row:{...fx.row,...state.row},canSwitch:state.canSwitch,windowDays:30,
   companies:[{companyId:'00000000-0000-4000-8000-0000000000c1',companyName:'Fictional A Sdn Bhd',paused:false},{companyId:'00000000-0000-4000-8000-0000000000c2',companyName:'Fictional B Sdn Bhd',paused:true}],
   runs:[{at:new Date('2026-11-03T15:05:00Z'),companyName:'Fictional A Sdn Bhd',status:'ran',observed:3,opened:1,reopened:0,closed:2,openNow:2,waitingNow:1,capped:false}],
   cases:[
    {id:'k1',openedAt:new Date('2026-11-02T15:04:00Z'),closedAt:new Date('2026-11-03T15:05:00Z'),personName:'Siti Fictional',companyName:'Fictional A Sdn Bhd',state:'closed',closeReason:'done',resolution:'as_prepared',reopenCount:0,facts:{date:'2026-11-02',proposedCheckOut:'18:00'}},
    {id:'k2',openedAt:new Date('2026-11-03T15:05:00Z'),closedAt:null,personName:'Ravi Fictional',companyName:'Fictional A Sdn Bhd',state:'waiting',closeReason:null,resolution:null,reopenCount:1,facts:{date:'2026-11-03',proposedCheckOut:'17:30'}},
   ]};}}));
import LoopPage from '../app/control-tower/loops/[loop]/page';
import {typedCatalogues} from './helpers/message-catalogues';

const TENANT='00000000-0000-4000-8000-0000000000a1',COMPANY='00000000-0000-4000-8000-0000000000c1';
const SESSIONS={
 employee:{tenantId:TENANT,userId:'00000000-0000-4000-8000-000000000001',roles:['employee'],grants:[{role:'employee',companyId:COMPANY}]},
 manager:{tenantId:TENANT,userId:'00000000-0000-4000-8000-000000000002',roles:['employee','manager'],grants:[{role:'manager',companyId:COMPANY}]},
 hrAdmin:{tenantId:TENANT,userId:'00000000-0000-4000-8000-000000000003',roles:['hr_admin'],grants:[{role:'hr_admin',companyId:COMPANY}]},
 groupAdmin:{tenantId:TENANT,userId:'00000000-0000-4000-8000-000000000004',roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]},
} as const;
const wrap=(locale:Locale,node:ReactNode)=>render(<NextIntlClientProvider locale={locale} messages={messagesFor(locale) as never} onError={error=>{throw error;}} timeZone="Asia/Kuala_Lumpur">
 <main className="relative min-w-0"><div className="min-w-0">{node}</div></main></NextIntlClientProvider>);
const text=(el:Node|null|undefined)=>(el?.textContent??'').replace(/\s+/g,' ').trim();
/** A cell's or tile's text with its parts kept apart, as they read on screen. */
const parts=(el:Element)=>[...el.childNodes].map(node=>text(node)).filter(Boolean).join(' ');
const detail=async(loop:string,query:Record<string,string>={})=>LoopPage({params:Promise.resolve({loop}),searchParams:Promise.resolve(query)});
afterEach(()=>{cleanup();state.locale='en';state.session=null;state.reads=[];state.canSwitch=false;state.row={};});

describe('one loop\'s page, per role',()=>{
 it.each(['employee','manager'] as const)('%s is refused before any read',async role=>{
  state.session=SESSIONS[role];
  await expect(detail('loop_missed_clock_outs')).rejects.toMatchObject({url:'/'});
  expect(state.reads).toEqual([]);
 });

 it('says what is on and what it did first; each company, the runs and how it works are folded away under their own line',async()=>{
  state.session=SESSIONS.hrAdmin;
  const view=wrap('en',await detail('loop_missed_clock_outs'));
  expect(screen.getByRole('heading',{level:1,name:'Missed clock-outs'})).toBeTruthy();
  const header=view.container.querySelector('[data-page-header]')!;
  expect(text(header)).toContain('Done means: Every clock-out is on record.');
  expect(within(screen.getByRole('navigation',{name:'Operations sections'})).getByRole('link',{current:'page'})).toHaveAttribute('href','/control-tower/teams');
  expect(header.querySelector('a[href="/control-tower/teams?team=payroll"]')?.textContent).toContain('Payroll team');
  expect(text(header.querySelector('[data-loop-switch="on"]'))).toBe('On');
  const folds=['[data-loop-company-settings]','[data-loop-runs]','[data-loop-how]'].map(name=>view.container.querySelector(name) as HTMLDetailsElement);
  expect(folds.map(fold=>[fold.open,text(fold.querySelector('summary'))])).toEqual([[false,'Company settings · Paused in 1 company'],
   [false,'Recent runs · Nov 3, 2026, 11:05 PM'],[false,'How it works and its limits']]);
  expect(text(folds[1])).toContain('1 prepared, 2 closed, 2 open, 1 waiting');
  expect([...folds[2].querySelectorAll('[data-loop-steps] li')].map(parts)).toEqual([
   '1 · Detect A day in the last 7 days with a clock-in and no clock-out.',
   '2 · Diagnose The roster end time for that day, which the card proposes.',
   '3 · Prepare A correction card for the employee, who confirms the time or changes it. Their approver decides as usual.',
   '4 · Verify Closed when a clock-out is on record. A rejected correction reopens it.']);
  expect([...view.container.querySelectorAll('[data-loop-figures] > div')].map(parts)).toEqual(['4 Cards prepared in 30 days','1 Completed as prepared','50% Changed by people','2 open · 1 waiting Open now']);
  expect([...view.container.querySelectorAll('[data-loop-company]')].map(item=>[text(item.querySelector('span')),item.querySelector('button')?.getAttribute('aria-label')])).toEqual([
   ['Fictional A Sdn Bhd','Pause · Fictional A Sdn Bhd'],['Fictional B Sdn Bhd','Resume · Fictional B Sdn Bhd']]);
  expect([...view.container.querySelectorAll('[data-loop-cases] tbody tr')].map(row=>[...row.querySelectorAll('td')].slice(1).map(parts))).toEqual([
   ['Siti Fictional Fictional A Sdn Bhd','Clock-out at 18:00 proposed for Nov 2, 2026','Confirmed as prepared'],
   ['Ravi Fictional Fictional A Sdn Bhd','Clock-out at 17:30 proposed for Nov 3, 2026 Reopened once','Sent: waiting for the usual approval']]);
  expect(text(view.container)).toContain('Sponsor: Daniel Fictional');
  expect(text(view.container)).toContain('It calls no AI model.');
  // No loop switch for a company administrator; the pause buttons keep 44px targets.
  expect(header.querySelector('form')).toBeNull();
  for(const button of view.container.querySelectorAll('button'))expect(button.className).toContain('pointer-coarse:min-h-11');
 });

 it('a group administrator also switches it, with a 44px target on a coarse pointer',async()=>{
  state.session=SESSIONS.groupAdmin;state.canSwitch=true;
  const header=wrap('en',await detail('loop_missed_clock_outs')).container.querySelector('[data-page-header]')!;
  const form=header.querySelector('form')!,button=form.querySelector('button')!;
  expect([...form.querySelectorAll('input')].map(input=>`${input.getAttribute('name')}=${input.getAttribute('value')}`)).toEqual(['loop=loop_missed_clock_outs','from=detail','enabled=false']);
  expect(button.getAttribute('aria-label')).toBe('Turn off · Missed clock-outs');
  expect(button.className).toContain('pointer-coarse:min-h-11');
 });

 it('says when it is on and has never run, and when it is stopped for the group',async()=>{
  state.session=SESSIONS.hrAdmin;state.row={lastRun:null};
  const never=wrap('en',await detail('loop_missed_clock_outs')).container.querySelector('[data-loop-never-ran]')!;
  expect(text(never)).toBe(messagesFor('en').aiCentre.teams.check.never);
  cleanup();state.row={lastRun:null,stopped:true};
  const view=wrap('en',await detail('loop_missed_clock_outs'));
  expect(view.container.querySelector('[data-loop-never-ran]')).toBeNull();
  expect(text(view.container.querySelector('[data-loop-switch]'))).toBe('Stopped by the company stop switch');
 });

 it('an unknown loop is not found',async()=>{
  state.session=SESSIONS.groupAdmin;
  await expect(detail('loop_invented')).rejects.toMatchObject({notFound:true});
 });

 it.each(['ms','zh','vi','ta','th'] as const)('%s: renders translated, with no missing message, saying AI Centre and never Noveri',async locale=>{
  state.locale=locale;state.session=SESSIONS.groupAdmin;state.canSwitch=true;
  const copy=messagesFor(locale);
  const view=wrap(locale,await detail('loop_missed_clock_outs',{saved:'pause'}));
  expect(screen.getByRole('heading',{level:1,name:copy.aiCentre.loops.names.loop_missed_clock_outs})).toBeTruthy();
  expect(text(view.container)).not.toMatch(/noveri/i);
 });
});
