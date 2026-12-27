/** @vitest-environment jsdom */
/** The payroll checks' settings, opened from AI Centre › Operations › Teams › Payroll team, rendered per role from fictional
 * reads (the services are replaced; they are covered by test/payroll-cycle-loops.test.ts and test/payroll-loops-hardening.test.ts;
 * the learning switch has its own test, test/payroll-learning-pages.dom.test.tsx).
 *
 * Owner, 27 December 2026: a full form for each of 59 companies was 59 screens. One line now says what applies to every
 * company, only the companies that differ are listed, and one form with one Save opens for the company chosen, or for all.
 * The guard is the existing requireAdmin: an employee or a manager is sent away before any read. An administrator of one
 * company sees its form at once and nothing to choose; only a group administrator is offered Approve. Every locale renders
 * with no missing message, says AI Centre and never Noveri, and every control keeps a 44px target on a coarse pointer. */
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
const state=vi.hoisted(()=>({locale:'en' as 'en'|'ms'|'zh'|'vi'|'ta'|'th',session:null as unknown,reads:[] as string[],view:null as unknown}));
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
 usePathname:()=>'/control-tower/loops/payroll-cycle/settings',useSearchParams:()=>new URLSearchParams(),useRouter:()=>({refresh:vi.fn(),push:vi.fn()}),
}));
vi.mock('../lib/session',()=>({getSession:async()=>state.session}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:()=>true,isModuleEnabledOrFalse:()=>true}));
vi.mock('../app/control-tower/loops/payroll-cycle/actions',()=>({setPayrollLoopSettingAction:vi.fn(),decideThresholdProposalAction:vi.fn(),revokeAcknowledgementAction:vi.fn(),
 decideRuleProposalAction:vi.fn(),setPayrollLearningModeAction:vi.fn()}));
const fx=vi.hoisted(()=>{
 const A='00000000-0000-4000-8000-0000000000c1',B='00000000-0000-4000-8000-0000000000c2';
 const companyA={companyName:'Fictional A Sdn Bhd'};
 const settings={companies:[{companyId:A,companyName:companyA.companyName,
  setting:{companyId:A,version:2,interval:'hourly',thresholdBp:1500,exclusions:['item:0000aaaa-0000-4000-8000-00000000c044','item:0000aaaa-0000-4000-8000-0000000000ff'],remindersEnabled:true,source:'proposal',changedByUserId:'u-1',changedAt:new Date('2026-11-03T15:04:00Z')},
  proposals:[{key:'a'.repeat(64),kind:'threshold',fromThresholdBp:1500,toThresholdBp:2000,pattern:null,
   evidence:{windowDays:30,flags:6,expected:5,problems:1,expectedShareBp:8333,smallestProblemBp:2100}}],
  history:[{version:2,interval:'hourly',thresholdBp:1500,exclusions:['item:0000aaaa-0000-4000-8000-00000000c044'],source:'proposal',by:'Aisyah Fictional',at:new Date('2026-11-03T15:04:00Z')},
   {version:1,interval:'hourly',thresholdBp:1500,exclusions:[],source:'admin',by:'Aisyah Fictional',at:new Date('2026-11-02T15:04:00Z')}],
  decisions:[{id:'d-1',kind:'threshold',fromThresholdBp:1500,toThresholdBp:1800,pattern:null,decision:'rejected',by:'Daniel Fictional',at:new Date('2026-11-01T15:04:00Z')}],
  // Phase 2 hardening: a standing acknowledgement in force, and a standing rule the dispositions propose.
  acknowledgements:[{id:'k-1',companyId:A,checkId:'audit:pay_without_attendance',scope:'person',employmentId:'00000000-0000-4000-8000-0000000000e3',departmentId:null,
   reason:'Cash-paid driver, never clocks in',reviewOn:'2027-01-31',source:'person',createdByUserId:'u-1',createdAt:new Date('2026-11-02T02:00:00Z'),
   personName:'Ah Kow Fictional',departmentName:null,createdBy:'Aisyah Fictional',blocks:false}],
  ruleProposals:[{key:'b'.repeat(64),companyId:A,checkId:'swing:net_swing',employmentId:'00000000-0000-4000-8000-0000000000e4',
   evidence:{runs:6,expected:5,expectedShareBp:8333,lastDisposedAt:'2026-11-01T00:00:00.000Z'},disposers:['u-2'],personName:'Kumar Fictional'}]}],
  // A pattern whose component is no longer in the catalogue has no name.
  patternNames:{'item:0000aaaa-0000-4000-8000-00000000c044':'Sales Commission'}};
 const [companyWithHistory]=settings.companies;
 /** A second company on the standard settings, with nothing decided. */
 const plain={companyId:B,companyName:'Fictional B Sdn Bhd',setting:{companyId:B,version:0,interval:'daily',thresholdBp:1500,exclusions:[],remindersEnabled:true,source:'default',changedByUserId:null,changedAt:null},
  proposals:[],history:[],decisions:[],acknowledgements:[],ruleProposals:[]};
 return {A,B,one:settings,group:{...settings,companies:[companyWithHistory,plain]},standard:{companies:[plain,{...plain,companyId:A,companyName:'Fictional A Sdn Bhd'}],patternNames:{}},none:{companies:[],patternNames:{}}};
});
// Payroll history learning (P2) has its own DOM test; here it reads nothing.
vi.mock('../core/payroll-learning/status',async importOriginal=>({...(await importOriginal<typeof import('../core/payroll-learning/status')>()),learnedThisCycle:async()=>null}));
vi.mock('../core/payroll-learning/mode',async importOriginal=>({...(await importOriginal<typeof import('../core/payroll-learning/mode')>()),learningSettingsView:async()=>new Map()}));
vi.mock('../core/loops/payroll-cycle-views',()=>({payrollLoopSettingsPage:async()=>{state.reads.push('settings');return state.view;}}));
import PayrollLoopSettingsPage from '../app/control-tower/loops/payroll-cycle/settings/page';
import {typedCatalogues} from './helpers/message-catalogues';

const TENANT='00000000-0000-4000-8000-0000000000a1';
const SESSIONS={
 employee:{tenantId:TENANT,userId:'00000000-0000-4000-8000-000000000001',roles:['employee'],grants:[{role:'employee',companyId:fx.A}]},
 manager:{tenantId:TENANT,userId:'00000000-0000-4000-8000-000000000002',roles:['employee','manager'],grants:[{role:'manager',companyId:fx.A}]},
 hrAdmin:{tenantId:TENANT,userId:'00000000-0000-4000-8000-000000000003',roles:['hr_admin'],grants:[{role:'hr_admin',companyId:fx.A}]},
 groupAdmin:{tenantId:TENANT,userId:'00000000-0000-4000-8000-000000000004',roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]},
} as const;
const wrap=(locale:Locale,node:ReactNode)=>render(<NextIntlClientProvider locale={locale} messages={messagesFor(locale) as never} onError={error=>{throw error;}} timeZone="Asia/Kuala_Lumpur">
 <main className="relative min-w-0"><div className="min-w-0">{node}</div></main></NextIntlClientProvider>);
const text=(el:Node|null|undefined)=>(el?.textContent??'').replace(/\s+/g,' ').trim();
const parts=(el:Element)=>[...el.childNodes].map(node=>text(node)).filter(Boolean).join(' ');
const settings=async(query:Record<string,string>={})=>PayrollLoopSettingsPage({searchParams:Promise.resolve(query)});
const inputs=(form:Element)=>[...form.querySelectorAll('input[type="hidden"]')].map(input=>`${input.getAttribute('name')}=${input.getAttribute('value')}`);
const form=(container:Element)=>container.querySelector('[data-setting-form]') as HTMLFormElement|null;
const values=(el:HTMLFormElement)=>[(el.querySelector('select[name="interval"]') as HTMLSelectElement).value,(el.querySelector('input[name="threshold"]') as HTMLInputElement).value,(el.querySelector('select[name="reminders"]') as HTMLSelectElement).value];
const reset=()=>{state.locale='en';state.session=SESSIONS.groupAdmin;state.reads=[];state.view=fx.group;};
afterEach(()=>{cleanup();reset();});
reset();

describe('Payroll check settings',()=>{
 it.each(['employee','manager'] as const)('%s is refused before any read',async role=>{
  state.session=SESSIONS[role];
  await expect(settings()).rejects.toMatchObject({url:'/'});
  expect(state.reads).toEqual([]);
 });

 it('says what applies to every company in one line, and lists only the companies that differ from it',async()=>{
  const view=wrap('en',await settings());
  expect(state.reads).toEqual(['settings']);
  expect(screen.getByRole('heading',{level:1,name:'Payroll check settings'})).toBeTruthy();
  expect(within(screen.getByRole('navigation',{name:'Operations sections'})).getByRole('link',{current:'page'})).toHaveAttribute('href','/control-tower/teams');
  expect(view.container.querySelector('[data-page-header] a[href="/control-tower/teams?team=payroll"]')?.textContent).toContain('Payroll team');
  expect(text(view.container.querySelector('[data-settings-standard]'))).toBe('Standard settingsChecked daily · flags net pay changes over ±15% · reminders on');
  expect([...view.container.querySelectorAll('[data-settings-company]')].map(row=>[row.getAttribute('data-settings-company'),text(row.querySelector('span')),row.querySelector('a')?.getAttribute('href')])).toEqual([
   [fx.A,'Fictional A Sdn BhdChecked hourly · flags net pay changes over ±15% · reminders on',`/control-tower/loops/payroll-cycle/settings?company=${fx.A}#change`]]);
  // No form until a company, or all of them, is chosen.
  expect(form(view.container)).toBeNull();
  const picker=view.container.querySelector('[data-settings-picker]') as HTMLFormElement;
  expect([picker.getAttribute('method'),picker.getAttribute('action')]).toEqual(['get','/control-tower/loops/payroll-cycle/settings#change']);
  expect([...picker.querySelectorAll('option')].map(option=>[option.getAttribute('value'),text(option)])).toEqual([['all','All 2 companies'],[fx.A,'Fictional A Sdn Bhd'],[fx.B,'Fictional B Sdn Bhd']]);
  cleanup();state.view=fx.standard;
  expect(text(wrap('en',await settings()).container.querySelector('[data-settings-own]'))).toBe('Every company uses them.');
 });

 it('one company: one form with one Save, filled with what applies there now',async()=>{
  const view=wrap('en',await settings({company:fx.A,saved:'setting'}));
  expect(screen.getByRole('status').textContent).toBe('Saved. It applies from the next run.');
  const el=form(view.container)!;
  expect(view.container.querySelectorAll('[data-setting-form]')).toHaveLength(1);
  expect(inputs(el)).toEqual([`company=${fx.A}`]);
  expect(values(el)).toEqual(['hourly','15','on']);
  expect([...el.querySelectorAll('select[name="interval"] option')].map(text)).toEqual(['Checked hourly','Checked twice a day','Checked daily']);
  // Phase 2 hardening: the net-pay limit is capped at 50%.
  expect(el.querySelector('input[name="threshold"]')?.getAttribute('max')).toBe('50');
  expect([...el.querySelectorAll('button')].map(button=>[text(button),button.getAttribute('aria-label')])).toEqual([['Save','Save · Fictional A Sdn Bhd']]);
  expect(el.querySelector('[data-settings-every-note]')).toBeNull();
  expect((view.container.querySelector('#settings-company') as HTMLSelectElement).value).toBe(fx.A);
 });

 it('every company at once: the same form from the standard settings, saying what it replaces',async()=>{
  const el=form(wrap('en',await settings({company:'all'})).container)!;
  expect(inputs(el)).toEqual(['company=all']);
  expect(values(el)).toEqual(['daily','15','on']);
  expect(text(el.querySelector('[data-settings-every-note]'))).toBe('This replaces all three settings in every company.');
  expect(el.querySelector('button')?.getAttribute('aria-label')).toBe('Save · All 2 companies');
  // A company that is not theirs opens no form.
  cleanup();
  expect(form(wrap('en',await settings({company:'00000000-0000-4000-8000-0000000000ff'})).container)).toBeNull();
 });

 it('an administrator of one company sees its form at once, with nothing to choose',async()=>{
  state.session=SESSIONS.hrAdmin;state.view=fx.one;
  const view=wrap('en',await settings({company:'all'}));
  expect(view.container.querySelector('[data-settings-picker],[data-settings-own]')).toBeNull();
  expect(inputs(form(view.container)!)).toEqual([`company=${fx.A}`]);
  cleanup();state.view=fx.none;
  expect(wrap('en',await settings()).container).toHaveTextContent('You administer no company here.');
 });

 it('what waits for a decision, with its evidence; a group administrator approves or rejects',async()=>{
  const view=wrap('en',await settings({saved:'approved'}));
  expect(screen.getByRole('status').textContent).toBe('Proposal approved. It applies from the next run.');
  const proposal=view.container.querySelector('[data-proposal="threshold"]')!;
  expect(text(proposal.querySelector('span'))).toBe('Raise the threshold from ±15% to ±20% · Fictional A Sdn Bhd5 of 6 flags cleared as expected (83.33%), real problems: 1, last 30 days');
  expect([...proposal.querySelectorAll('button')].map(button=>[text(button),button.getAttribute('aria-label')])).toEqual([
   ['Approve','Approve · Raise the threshold from ±15% to ±20% · Fictional A Sdn Bhd'],['Reject','Reject · Raise the threshold from ±15% to ±20% · Fictional A Sdn Bhd']]);
  expect([...proposal.querySelectorAll('form')].map(inputs)).toEqual([[`company=${fx.A}`,`proposal=${'a'.repeat(64)}`,'decision=approved'],[`company=${fx.A}`,`proposal=${'a'.repeat(64)}`,'decision=rejected']]);
  const rule=view.container.querySelector('[data-rule-proposal="swing:net_swing"]')!;
  expect(text(rule.querySelector('span'))).toBe('Always expect Net pay change against last month for Kumar Fictional · Fictional A Sdn Bhd5 of the last 6 decided as expected (83.33%)');
  expect([...rule.querySelectorAll('button')].map(text)).toEqual(['Approve','Reject']);
  expect([...rule.querySelectorAll('form')].map(inputs)[0]).toEqual([`target=${fx.A}`,`proposal=${'b'.repeat(64)}`,'decision=approved']);
 });

 it('an administrator of one company may reject a proposal but is not offered Approve',async()=>{
  state.session=SESSIONS.hrAdmin;state.view=fx.one;
  const view=wrap('en',await settings());
  expect([...view.container.querySelectorAll('[data-proposal] button,[data-rule-proposal] button')].map(text)).toEqual(['Reject','Reject']);
  expect(text(view.container.querySelector('[data-proposals]'))).toContain('A group administrator approves this; you can reject it.');
 });

 it('shows no decision list when nothing waits',async()=>{
  state.view=fx.standard;
  expect(wrap('en',await settings()).container.querySelector('[data-proposals]')).toBeNull();
 });

 it('folded away: what is not flagged any more, each removable, and every change',async()=>{
  const view=wrap('en',await settings());
  const fold=view.container.querySelector('[data-not-flagged]') as HTMLDetailsElement;
  expect(fold.open).toBe(false);expect(text(fold.querySelector('summary'))).toBe('Not flagged any more · 3');
  expect([...fold.querySelectorAll('[data-exclusion]')].map(row=>[text(row.querySelector('span')),row.querySelector('button')?.getAttribute('aria-label')])).toEqual([
   ['Pay item Sales Commission · Fictional A Sdn Bhd','Remove · Pay item Sales Commission · Fictional A Sdn Bhd'],
   ['A pay item no longer in the catalogue · Fictional A Sdn Bhd','Remove · A pay item no longer in the catalogue · Fictional A Sdn Bhd']]);
  expect(inputs(fold.querySelector('[data-exclusion] form')!)).toEqual([`company=${fx.A}`,'removeExclusion=item:0000aaaa-0000-4000-8000-00000000c044']);
  expect(text(fold.querySelector('[data-acknowledgement] span'))).toBe('Pay without attendance · Ah Kow Fictional · Fictional A Sdn BhdWarning, hidden from to-do: Cash-paid driver, never clocks in. Aisyah Fictional, Nov 2, 2026, 10:00 AM · review on 2027-01-31');
  expect(inputs(fold.querySelector('[data-acknowledgement] form')!)).toEqual(['acknowledgement=k-1']);
  const history=view.container.querySelector('[data-setting-history]') as HTMLDetailsElement;
  expect(history.open).toBe(false);
  expect([...history.querySelectorAll('li')].map(text)).toEqual([
   'Fictional A Sdn Bhd · Version 2: Checked hourly, threshold ±15%, 1 exclusion (an approved proposal) by Aisyah Fictional, Nov 3, 2026, 11:04 PM',
   'Fictional A Sdn Bhd · Version 1: Checked hourly, threshold ±15%, no exclusion (set by an administrator) by Aisyah Fictional, Nov 2, 2026, 11:04 PM',
   'Fictional A Sdn Bhd · A proposal rejected by Daniel Fictional, Nov 1, 2026, 11:04 PM']);
 });

 it('keeps a 44px target on every control for a coarse pointer',async()=>{
  const view=wrap('en',await settings({company:fx.A}));
  for(const el of view.container.querySelectorAll('main button, main select, main input:not([type=hidden]), main summary'))expect(el.className,el.outerHTML.slice(0,120)).toContain('pointer-coarse:min-h-11');
 });

 it.each(['en','ms','zh','vi','ta','th'] as const)('%s: renders translated, with no missing message, never saying Noveri',async locale=>{
  state.locale=locale;
  for(const company of [fx.A,'all']){
   const view=wrap(locale,await settings({company,saved:'setting',error:'changed'}));
   expect(screen.getByRole('heading',{level:1}).textContent).toBe(messagesFor(locale).aiCentre.payrollCycle.settings.title);
   expect(text(view.container)).not.toMatch(/noveri|aiCentre\./i);
   cleanup();
  }
 });
});
