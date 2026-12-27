/** @vitest-environment jsdom */
/** Payroll history learning (P2) — the evidence lines in a run's anomaly queue, what was learned this cycle, and the learning
 * switch, both on Payroll check settings (a group administrator switches it on, any payroll administrator off, classify never
 * here), rendered per role from fictional reads (the services are replaced by fixtures; their behaviour is
 * test/payroll-learning.test.ts). The same lines under a net pay change are test/exceptions-pay-changes.dom.test.tsx.
 *
 * The guard is the existing requireAdmin: an employee or a manager is sent away before any read, learning's included. A
 * payroll administrator sees "Usual for this person: within / above / below range from N runs" with the exact usual range
 * under a flagged person who has evidence, and nothing under one who has none; what was learned gives counts only, for the
 * companies whose learning is on (owner, 27 December 2026: only what differs is listed). Expected text is written out from the fixture through the real catalogues; every locale
 * renders with no missing message, says AI Centre (never Noveri), and the new lines carry no control. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render} from '@testing-library/react';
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
const LOCALES:readonly Locale[]=['en','ms','zh','vi','ta','th'];
const CATALOGUES=typedCatalogues({en,ms,zh,vi:vi_,ta,th});
const messagesFor=(locale:Locale)=>withAiCentre(locale,CATALOGUES[locale] as Record<string,unknown>) as Record<string,unknown>;
const state=vi.hoisted(()=>({locale:'en' as 'en'|'ms'|'zh'|'vi'|'ta'|'th',session:null as unknown,reads:[] as string[],learned:null as unknown,learningSettings:null as unknown}));
vi.mock('next/link',()=>({default:({children,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator:translator,createFormatter:formatter}=await import('next-intl');
 const {withAiCentre:merge}=await import('./helpers/ai-centre-messages');
 const all={en:(await import('../messages/en.json')).default,ms:(await import('../messages/ms.json')).default,zh:(await import('../messages/zh.json')).default,
  vi:(await import('../messages/vi.json')).default,ta:(await import('../messages/ta.json')).default,th:(await import('../messages/th.json')).default};
 return {getTranslations:async(namespace:any)=>translator({locale:state.locale,messages:merge(state.locale,all[state.locale] as any) as any,namespace,onError:error=>{throw error;}}),
  getFormatter:async()=>formatter({locale:state.locale,timeZone:'Asia/Kuala_Lumpur'}),getLocale:async()=>state.locale};
});
vi.mock('next/navigation',()=>({
 redirect:vi.fn((url:string)=>{throw Object.assign(Error('NEXT_REDIRECT'),{url});}),
 notFound:vi.fn(()=>{throw Object.assign(Error('NEXT_NOT_FOUND'),{notFound:true});}),
 usePathname:()=>'/control-tower/loops/payroll-cycle/settings',useSearchParams:()=>new URLSearchParams(),useRouter:()=>({refresh:vi.fn(),push:vi.fn()}),
}));
vi.mock('../lib/session',()=>({getSession:async()=>state.session}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:()=>true,isModuleEnabledOrFalse:()=>true}));
vi.mock('../app/control-tower/loops/payroll-cycle/actions',()=>({recordSwingDispositionAction:vi.fn(),setPayrollLoopSettingAction:vi.fn(),decideThresholdProposalAction:vi.fn(),
 disposeSwingGroupAction:vi.fn(),resolveAcknowledgedBlockAction:vi.fn(),acknowledgeCheckAction:vi.fn(),revokeAcknowledgementAction:vi.fn(),decideRuleProposalAction:vi.fn(),
 setPayrollLearningModeAction:vi.fn()}));
vi.mock('../app/payroll/actions',()=>({evaluateAnomaliesAction:vi.fn(),narrateAnomalyAction:vi.fn(),proposeHypothesesAction:vi.fn(),resolveAnomalyAction:vi.fn()}));
vi.mock('../core/loops/grouped-dispositions',async importOriginal=>({...(await importOriginal<typeof import('../core/loops/grouped-dispositions')>()),acknowledgedBlocks:async()=>[]}));
const fx=vi.hoisted(()=>{
 const A='00000000-0000-4000-8000-0000000000c1',B='00000000-0000-4000-8000-0000000000c2';
 const RAVI='00000000-0000-4000-8000-0000000000e1',MEI='00000000-0000-4000-8000-0000000000e2';
 const counts=(stable:number,provisional:number,none:number,rebasing:number,contradicted:number)=>({stable,provisional,none,rebasing,contradicted});
 const learned={period:'2026-11',companies:[{companyId:A,companyName:'Fictional A Sdn Bhd',mode:'evidence',learnedOn:'2026-11-13',people:counts(12,3,7,1,2)},
  {companyId:B,companyName:'Fictional B Sdn Bhd',mode:'off',learnedOn:null,people:counts(0,0,0,0,0)}]};
 const queueEvidence=new Map([[MEI,{basis:'regular',judgement:'below',runs:4,status:'provisional',low:250000,high:250000,value:240000}]]);
 const finding={id:'f-1',detectorId:'net-swing',severity:'review',facts:{netSwingPct:18},suggestedAction:'',narrative:null};
 const row=(verdictId:string,employmentId:string,employeeName:string)=>({verdictId,employmentId,employeeName,employeeCode:null,disposition:'review',computedAt:new Date('2026-11-01T00:00:00Z'),
  resolution:null,resolvedAt:null,detectorsRunCount:11,detectorsSkipped:[],findings:[finding]});
 const queue=[row('v-1',RAVI,'Ravi Fictional'),row('v-2',MEI,'Mei Ling Fictional')];
 class PayrollCycleRefused extends Error{constructor(readonly reason:string){super(reason);}}
 // The settings page: one company with default settings, and its learning mode and history.
 const settings={companies:[{companyId:A,companyName:'Fictional A Sdn Bhd',setting:{companyId:A,version:0,interval:'daily',thresholdBp:1500,exclusions:[],remindersEnabled:true,
  source:'default',changedByUserId:null,changedAt:null},proposals:[],history:[],decisions:[],acknowledgements:[],ruleProposals:[]}],patternNames:{}};
 const at=(iso:string)=>new Date(iso);
 const learningOff=new Map([[A,{companyId:A,mode:'off',version:0,history:[]}]]);
 const learningOn=new Map([[A,{companyId:A,mode:'evidence',version:3,history:[{version:3,mode:'evidence',source:'admin',by:'Aisyah Fictional',at:at('2026-11-03T15:04:00Z')},
  {version:2,mode:'off',source:'admin',by:'Daniel Fictional',at:at('2026-11-02T15:04:00Z')},{version:1,mode:'evidence',source:'admin',by:null,at:at('2026-11-01T15:04:00Z')}]}]]);
 return {A,B,RAVI,MEI,learned,queueEvidence,queue,PayrollCycleRefused,settings,learningOff,learningOn};
});
vi.mock('../core/loops/payroll-cycle-views',()=>({PayrollCycleRefused:fx.PayrollCycleRefused,
 payrollLoopSettingsPage:async()=>{state.reads.push('settings');return fx.settings;}}));
vi.mock('../core/payroll-learning/mode',async importOriginal=>({...(await importOriginal<typeof import('../core/payroll-learning/mode')>()),
 learningSettingsView:async()=>{state.reads.push('learningSettings');return state.learningSettings??fx.learningOff;}}));
vi.mock('../core/payroll-learning/evidence',()=>({
 runEvidence:async()=>{state.reads.push('runEvidence');return fx.queueEvidence;}}));
vi.mock('../core/payroll-learning/status',async importOriginal=>({...(await importOriginal<typeof import('../core/payroll-learning/status')>()),
 learnedThisCycle:async()=>{state.reads.push('learned');return state.learned;}}));
vi.mock('../db/client',async importOriginal=>({...(await importOriginal<typeof import('../db/client')>()),withTenant:async(_s:unknown,fn:(tx:unknown)=>unknown)=>fn({})}));
vi.mock('../core/payroll',async importOriginal=>({...(await importOriginal<typeof import('../core/payroll')>()),batchHeader:async()=>({id:'00000000-0000-4000-8000-0000000000b1'})}));
vi.mock('../core/payroll-anomaly',async importOriginal=>({...(await importOriginal<typeof import('../core/payroll-anomaly')>()),
 anomalyQueue:async()=>fx.queue,
 anomalyMetrics:async()=>({total:2,autoClearRate:0,coverage:1,flaggedPerThousand:1000,unresolvedFlagged:2,block:0,review:2}),
 evaluateCircuitBreaker:async()=>({tripped:false,skippedReason:null,movementPct:1,thresholdPct:30}),
 thresholdsInForce:async()=>({thresholds:[],anyUntuned:false})}));
import AnomaliesPage from '../app/payroll/[batchId]/anomalies/page';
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
/** An element's text with its child nodes (a line and its block span) joined by a space. */
const parts=(el:Element|null|undefined)=>el?[...el.childNodes].map(node=>text(node)).filter(Boolean).join(' '):'';
const anomalies=()=>AnomaliesPage({params:Promise.resolve({batchId:'00000000-0000-4000-8000-0000000000b1'}),searchParams:Promise.resolve({})});
const settingsPage=(query:Record<string,string>={})=>PayrollLoopSettingsPage({searchParams:Promise.resolve(query)});
afterEach(()=>{cleanup();state.locale='en';state.session=null;state.reads=[];state.learned=null;state.learningSettings=null;});

describe('who sees learning',()=>{
 it.each(['employee','manager'] as const)('%s is refused before any read, learning\'s included',async role=>{
  state.session=SESSIONS[role];
  await expect(anomalies()).rejects.toMatchObject({url:'/'});
  await expect(settingsPage()).rejects.toMatchObject({url:'/'});
  expect(state.reads).toEqual([]);
 });
});

describe('the evidence lines',()=>{
 it('are in a run\'s anomaly queue, per flagged person',async()=>{
  state.session=SESSIONS.groupAdmin;
  const view=wrap('en',await anomalies());
  expect(state.reads).toContain('runEvidence');
  const lines=[...view.container.querySelectorAll('[data-learning-evidence]')];
  expect(lines.map(el=>[el.getAttribute('data-learning-evidence'),parts(el)])).toEqual([['below','Usual for this person: below range from 4 runs Usual range 2,500.00 to 2,500.00']]);
  // Beside the facts, never in place of them: both flagged people keep their findings and their way to resolve them, which
  // since the AI Centre restructure (owner decision 28) is a link to Exceptions, the one place an exception is resolved.
  expect([...view.container.querySelectorAll('[data-resolve-on-exceptions]')].map(a=>[a.textContent,a.getAttribute('href')]))
   .toEqual([['Resolve on Exceptions','/control-tower/exceptions'],['Resolve on Exceptions','/control-tower/exceptions']]);
  expect(view.container.querySelectorAll('form button[name="resolution"]')).toHaveLength(0);
 });
 it.each(LOCALES)('renders in %s with no missing message, and never says Noveri',async locale=>{
  state.session=SESSIONS.groupAdmin;state.locale=locale;
  const queue=wrap(locale,await anomalies());
  const line=queue.container.querySelector('[data-learning-evidence]')!;
  expect(text(line)).toMatch(/4/);expect(text(line)).toMatch(/2[.,\s\u00a0\u202f]?500/);
  expect(queue.container.textContent).not.toMatch(/Noveri/);
 });
});

describe('what was learned this cycle, on Payroll check settings',()=>{
 it('gives counts only, for the companies whose learning is on, folded away under how many are on',async()=>{
  state.session=SESSIONS.groupAdmin;state.learned=fx.learned;state.learningSettings=new Map([...fx.learningOn,[fx.B,{companyId:fx.B,mode:'off',version:0,history:[]}]]);
  const view=wrap('en',await settingsPage());
  expect([...state.reads].sort()).toEqual(['learned','learningSettings','settings']);
  const card=view.container.querySelector('[data-learned-cycle]') as HTMLDetailsElement;
  expect(card.open).toBe(false);
  expect(text(card.querySelector('summary'))).toBe('Learning from payroll history · on for 1 of 2');
  expect(text(card)).toContain('It never changes a figure, a check or a flag.');
  expect([...card.querySelectorAll('thead th')].map(text)).toEqual(['Company','Settled (6+ runs)','Provisional (3–5)','Not yet (under 3)','Relearning after a salary change','Pay has moved','Last learned']);
  expect([...card.querySelectorAll('tbody tr')].map(tr=>[...tr.querySelectorAll('th,td')].map(text))).toEqual([['Fictional A Sdn Bhd','12','3','7','1','2','Nov 13']]);
  // Counts only: no person, no amount, and no control.
  expect(text(card)).not.toMatch(/Ravi|Mei|RM|\d\.\d\d/);
  expect(card.querySelector('button,input,select,form')).toBeNull();
 });
 it('shows no table when it is off everywhere, and nothing at all when learning cannot be read',async()=>{
  state.session=SESSIONS.hrAdmin;
  const off=wrap('en',await settingsPage());
  expect(text(off.container.querySelector('[data-learned-cycle] summary'))).toBe('Learning from payroll history · on for 0 of 1');
  expect(off.container.querySelector('[data-learned-cycle] table')).toBeNull();
  cleanup();state.learningSettings=new Map();
  expect(wrap('en',await settingsPage()).container.querySelector('[data-learned-cycle],[data-learning-settings]')).toBeNull();
 });
 it.each(LOCALES)('renders in %s with no missing message, and never says Noveri',async locale=>{
  state.session=SESSIONS.groupAdmin;state.learned=fx.learned;state.learningSettings=fx.learningOn;state.locale=locale;
  const view=wrap(locale,await settingsPage());
  expect(view.container.querySelector('[data-learned-company] [data-learned-status="stable"]')?.textContent).toBe('12');
  expect(view.container.textContent).not.toMatch(/Noveri/);
 });
});

describe('the learning switch on Payroll check settings',()=>{
 const section=(container:Element)=>container.querySelector('[data-learning-settings]')!;
 const buttons=(el:Element)=>[...el.querySelectorAll('button')].map(text);
 const hidden=(el:Element)=>[...el.querySelectorAll('input[type="hidden"]')].map(input=>[input.getAttribute('name'),input.getAttribute('value')]);
 it('a group administrator sees the mode and switches evidence lines on; classify is never offered',async()=>{
  state.session=SESSIONS.groupAdmin;
  const view=wrap('en',await settingsPage());
  const el=section(view.container);
  expect(el.getAttribute('data-learning-settings')).toBe('off');
  expect(text(el.querySelector('[data-learning-current]'))).toBe('Learning from payroll history · Off');
  expect(buttons(el)).toEqual(['Switch on evidence lines']);
  expect(hidden(el)).toEqual([['company',fx.A],['mode','evidence']]);
  expect(el.querySelector('[data-learning-group-only]')).toBeNull();
  expect(text(el)).not.toContain('Classify');
  expect(el.querySelector('[data-learning-history]')).toBeNull();
  for(const button of el.querySelectorAll('button'))expect(button.className).toContain('pointer-coarse:min-h-11');
 });
 it('an HR administrator of one company cannot switch it on, but switches it off and sees who changed it last',async()=>{
  state.session=SESSIONS.hrAdmin;
  const off=wrap('en',await settingsPage());
  expect(buttons(section(off.container))).toEqual([]);
  expect(text(section(off.container).querySelector('[data-learning-group-only]'))).toBe('A group administrator switches learning on. You can switch it off.');
  cleanup();state.learningSettings=fx.learningOn;
  const on=wrap('en',await settingsPage());
  const el=section(on.container);
  expect(el.getAttribute('data-learning-settings')).toBe('evidence');
  expect(text(el.querySelector('[data-learning-current]'))).toBe('Learning from payroll history · Evidence lines');
  expect(buttons(el)).toEqual(['Switch off']);
  expect(hidden(el)).toEqual([['company',fx.A],['mode','off']]);
  // The last change, with who made it where the viewer may read their name; a person otherwise.
  expect(text(el.querySelector('[data-learning-history]'))).toMatch(/^Version 3: Evidence lines, by Aisyah Fictional, Nov 3, 2026/);
  cleanup();state.learningSettings=new Map([[fx.A,{companyId:fx.A,mode:'evidence',version:1,history:[{version:1,mode:'evidence',source:'admin',by:null,at:new Date('2026-11-01T15:04:00Z')}]}]]);
  expect(text(section(wrap('en',await settingsPage()).container).querySelector('[data-learning-history]'))).toMatch(/^Version 1: Evidence lines, by A person, Nov 1, 2026/);
 });
 it('says what happened after a change and why a switch was refused',async()=>{
  state.session=SESSIONS.groupAdmin;
  const saved=wrap('en',await settingsPage({saved:'learning'}));
  expect(text(saved.container.querySelector('[role="status"]'))).toBe('Saved. Learning follows it from its next run.');
  cleanup();
  const refused=wrap('en',await settingsPage({error:'learningGroup'}));
  expect(refused.container.textContent).toContain('Only a group administrator can switch learning on.');
 });
 it.each(LOCALES)('renders in %s with no missing message, and never says Noveri',async locale=>{
  state.session=SESSIONS.groupAdmin;state.locale=locale;state.learningSettings=fx.learningOn;
  const view=wrap(locale,await settingsPage({saved:'learning'}));
  expect(section(view.container).querySelectorAll('[data-learning-history]')).toHaveLength(1);
  expect(view.container.textContent).not.toMatch(/Noveri/);
 });
});
