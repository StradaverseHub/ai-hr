/** @vitest-environment jsdom */
/** Exceptions › Unusual changes in net pay (owner, 27 December 2026: the former Salary payroll page's one decision), drawn
 * from fictional reads by the section's own reader (app/control-tower/exceptions/pay-changes.tsx); the services are covered by
 * test/payroll-cycle-loops.test.ts and test/payroll-loops-hardening.test.ts, and its place on the page by
 * test/ai-centre-restructure.dom.test.tsx.
 *
 *  1. With no change to decide and no month asked for, only the months are read and the section is not there.
 *  2. The newest month with a change to decide, each group with the people in it, their usual range where there is one, and
 *     one press for the group or one per person. Every form carries the person's own decision and the month it returns to.
 *  3. Nothing here resolves an exception, starts, approves or closes payroll, or shows a pay amount but the usual range.
 *  4. Every locale renders with no missing message and never says Noveri; every control keeps a 44px target. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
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
const state=vi.hoisted(()=>({locale:'en' as 'en'|'ms'|'zh'|'vi'|'ta'|'th',reads:[] as string[],months:[] as {period:string;open:number}[],flags:[] as any[],evidence:'found' as 'found'|'none'|'fails'}));
vi.mock('next/link',()=>({default:({children,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('../app/control-tower/loops/payroll-cycle/actions',()=>({recordSwingDispositionAction:vi.fn(),disposeSwingGroupAction:vi.fn(),acknowledgeCheckAction:vi.fn()}));
const A='00000000-0000-4000-8000-0000000000c1',MEAL='item:0000aaaa-0000-4000-8000-00000000a040';
vi.mock('../core/loops/payroll-cycle-views',()=>({
 openPayChangeMonths:async()=>{state.reads.push('months');return state.months;},
 salaryLoopPage:async(_s:unknown,options:{period:string})=>{state.reads.push('page:'+options.period);return {period:options.period,flags:state.flags,patternNames:{[MEAL]:'Meal Allowance'}};}}));
vi.mock('../core/payroll-learning/evidence',()=>({swingFlagEvidence:async()=>{state.reads.push('evidence');if(state.evidence==='fails')throw Error('unavailable');
 return new Map(state.evidence==='found'?[['e-1',{basis:'month_total',judgement:'above',runs:7,status:'stable',low:400000,high:420000,value:450000}]]:[]);}}));
import {createFormatter,createTranslator} from 'next-intl';
import {PayChanges,readPayChanges,type PayChangesQuery} from '../app/control-tower/exceptions/pay-changes';
import {payChangesHref} from '../app/control-tower/exceptions/pay-changes-href';
import {typedCatalogues} from './helpers/message-catalogues';

const SESSION={tenantId:'t',userId:'u',roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]} as never;
const flag=(n:number,over:Record<string,unknown>={})=>({caseId:`00000000-0000-4000-8000-00000000f00${n}`,companyId:A,companyName:'Fictional A Sdn Bhd',employmentId:`e-${n}`,personName:`Fictional ${n}`,payPeriod:'2026-10',
 swingBp:3108-n,direction:'up',pattern:'cause:salary_change',thresholdBp:1500,causes:['salary_change'],state:'open',closeReason:null,disposition:null,...over});
const FLAGS=[flag(1),flag(2,{direction:'down',personName:null}),flag(3,{pattern:MEAL,causes:[]}),
 flag(4,{state:'closed',disposition:{value:'expected',by:'Siti Fictional',at:new Date('2026-11-02T01:00:00Z')}})];
async function show(query:PayChangesQuery={},locale:Locale='en'){
 const view=await readPayChanges(SESSION,query);
 if(!view)return null;
 const words=(namespace:string)=>createTranslator({locale,messages:messagesFor(locale) as any,namespace,onError:error=>{throw error;}}) as any;
 const node:ReactNode=<PayChanges view={view} query={query} t={words('aiCentre.exceptions.payChanges')} tc={words('aiCentre.payrollCycle')} tn={words('aiCentre.payrollLearning')}
  f={createFormatter({locale,timeZone:'Asia/Kuala_Lumpur'}) as any} locale={locale as any}/>;
 return render(<NextIntlClientProvider locale={locale} messages={messagesFor(locale) as never} onError={error=>{throw error;}} timeZone="Asia/Kuala_Lumpur">{node}</NextIntlClientProvider>);
}
const text=(el:Node|null|undefined)=>(el?.textContent??'').replace(/\s+/g,' ').trim();
const inputs=(form:Element)=>[...form.querySelectorAll('input[type="hidden"]')].map(input=>`${input.getAttribute('name')}=${input.getAttribute('value')}`);
const reset=()=>{state.reads=[];state.months=[{period:'2026-10',open:3},{period:'2026-09',open:1}];state.flags=FLAGS;state.evidence='found';};
afterEach(()=>{cleanup();reset();});
reset();

describe('unusual changes in net pay, on Exceptions',()=>{
 it('is not there, and reads no month, when nothing is left to decide',async()=>{
  state.months=[];
  expect(await show()).toBeNull();
  expect(await show({payMonth:'not-a-month'})).toBeNull();
  expect(state.reads).toEqual(['months','months']);
 });
 it('shows the newest month with a change to decide, and links the others with how many each holds',async()=>{
  const view=(await show())!;
  expect(state.reads).toEqual(['months','page:2026-10','evidence']);
  const section=view.container.querySelector('#pay-changes')!;
  expect(section.getAttribute('data-pay-month')).toBe('2026-10');
  expect(screen.getByRole('heading',{level:2}).textContent).toBe('Unusual changes in net pay · October 2026');
  expect(section).toHaveTextContent('Say whether each change was expected or is a real problem. This changes no pay.');
  const others=section.querySelector('[data-pay-other-months]')!;
  expect(text(others)).toBe('Also waiting: September 2026 (1)');
  expect(others.querySelector('a')).toHaveAttribute('href','/control-tower/exceptions?payMonth=2026-09#pay-changes');
 });
 it('groups the people one cause moved, with each one\'s change and usual range, and one press for the group or for one',async()=>{
  const view=(await show())!;
  const groups=[...view.container.querySelectorAll('[data-swing-group]')] as HTMLDetailsElement[];
  expect(groups.map(group=>[group.getAttribute('data-swing-group'),text(group.querySelector('summary')),group.open])).toEqual([
   ['cause:salary_change','Salary change: 2 people · Fictional A Sdn Bhd',true],[MEAL,'Pay item Meal Allowance: 1 person · Fictional A Sdn Bhd',true]]);
  const [first,second]=[...groups[0].querySelectorAll('[data-swing-flag]')];
  expect(text(first.querySelector('p'))).toBe('Fictional 1 · Up 31.1%');
  expect(text(second.querySelector('p'))).toBe('A person · Down 31.1%');
  expect(text(first.querySelector('[data-learning-evidence="above"]'))).toBe('Usual for this person: above range from 7 runs. Usual range 4,000.00 to 4,200.00');
  expect(second.querySelector('[data-learning-evidence]')).toBeNull();
  // One person of a group of two, then the whole group.
  const one=[...first.querySelectorAll('form')].filter(form=>!form.closest('[data-acknowledge-flag]'));
  expect(one.map(inputs)).toEqual([[`case=${FLAGS[0].caseId}`,'disposition=expected','period=2026-10'],[`case=${FLAGS[0].caseId}`,'disposition=problem','period=2026-10']]);
  expect(one.map(form=>form.querySelector('button')?.getAttribute('aria-label'))).toEqual(['Expected · Fictional 1','Real problem · Fictional 1']);
  const all=[...groups[0].querySelectorAll('form')].filter(form=>!form.closest('[data-swing-flag]'));
  expect(all.map(form=>text(form.querySelector('button')))).toEqual(['All 2 expected','All 2 are a real problem']);
  expect(all.map(inputs)).toEqual([['back=salary','period=2026-10',`target=${A}`,'pattern=cause:salary_change','disposition=expected'],['back=salary','period=2026-10',`target=${A}`,'pattern=cause:salary_change','disposition=problem']]);
  // A group of one asks once.
  expect([...groups[1].querySelectorAll('form')].filter(form=>!form.closest('[data-acknowledge-flag]')).map(form=>text(form.querySelector('button')))).toEqual(['Expected','Real problem']);
 });
 it('a person\'s change can be remembered as always expected, with a reason',async()=>{
  const view=(await show())!;
  const form=view.container.querySelector(`[data-swing-flag="${FLAGS[0].caseId}"] [data-acknowledge-flag] form`)!;
  expect(inputs(form)).toEqual(['back=salary','period=2026-10',`target=${A}`,'check=swing:net_swing','scope=person','employment=e-1']);
  expect(form.querySelector('input[name="reason"]')?.hasAttribute('required')).toBe(true);
  expect(form.querySelector('button')?.getAttribute('aria-label')).toBe('Remember this · Fictional 1');
 });
 it('keeps what was decided, with who decided it, folded away',async()=>{
  const view=(await show())!;
  const fold=view.container.querySelector('[data-pay-decided]') as HTMLDetailsElement;
  expect(fold.open).toBe(false);expect(text(fold.querySelector('summary'))).toBe('1 decided');
  expect([...fold.querySelectorAll('[data-disposition]')].map(row=>[row.getAttribute('data-disposition'),text(row)])).toEqual([['expected','Fictional 4 · Up 31%Fictional A Sdn BhdExpected · By Siti Fictional']]);
  expect(fold.querySelector('form')).toBeNull();
 });
 it('opens its groups by themselves only while there are few people to decide',async()=>{
  const groups=(view:{container:HTMLElement})=>([...view.container.querySelectorAll('[data-swing-group]')] as HTMLDetailsElement[]).map(group=>group.open);
  state.flags=[1,2,3,4,5].map(n=>flag(n));
  expect(groups((await show())!)).toEqual([true]);cleanup();
  state.flags=[1,2,3,4,5,6].map(n=>flag(n));
  const view=(await show())!;
  expect(groups(view)).toEqual([false]);
  expect(text(view.container.querySelector('[data-swing-group] summary'))).toBe('Salary change: 6 people · Fictional A Sdn Bhd');
 });
 it('a month asked for with nothing left says so, and where others wait',async()=>{
  state.flags=[FLAGS[3]];state.months=[{period:'2026-09',open:1}];
  const view=(await show({payMonth:'2026-10',paySaved:'grouped'}))!;
  expect(view.container).toHaveTextContent('Nothing left to decide for October 2026.');
  expect(screen.getByRole('status').textContent).toBe('Recorded for the whole group.');
  expect(view.container.querySelectorAll('[data-pay-other-months] a')).toHaveLength(1);
 });
 it('says why a decision was refused, from its closed codes only',async()=>{
  expect((await show({payError:'own'}))!.container).toHaveTextContent('You cannot record this about yourself.');cleanup();
  expect((await show({payError:'<script>'}))!.container.textContent).not.toContain('<script>');
 });
 it('a usual range that cannot be read leaves the changes without one',async()=>{
  state.evidence='fails';
  const view=(await show())!;
  expect(view.container.querySelectorAll('[data-swing-group]')).toHaveLength(2);
  expect(view.container.querySelector('[data-learning-evidence]')).toBeNull();
 });
 it('records decisions only: no exception is resolved here, and nothing starts, approves or closes payroll',async()=>{
  const view=(await show())!;
  expect(view.container.querySelectorAll('input[name="verdict"],input[name="verdictId"],input[name="resolution"],input[name="batchId"]')).toHaveLength(0);
  const posted=new Set([...view.container.querySelectorAll('form input')].map(input=>input.getAttribute('name')));
  expect([...posted].sort()).toEqual(['back','case','check','disposition','employment','pattern','period','reason','reviewOn','scope','target']);
  expect(text(view.container)).not.toMatch(/\b(Run payroll|Approve run|Close run)\b/);
  for(const el of view.container.querySelectorAll('button,summary,input:not([type=hidden])'))expect(el.className,el.outerHTML.slice(0,120)).toContain('pointer-coarse:min-h-11');
 });
 it.each(['en','ms','zh','vi','ta','th'] as const)('renders in %s with every message, never naming Noveri',async locale=>{
  const view=(await show({paySaved:'disposition',payError:'failed'},locale))!;
  expect(view.container.querySelectorAll('[data-swing-group]')).toHaveLength(2);
  expect(view.container.textContent).not.toMatch(/Noveri|aiCentre\./);
 });
});

describe('the section\'s address',()=>{
 it('names a month only when it is one, and carries a closed result',()=>{
  expect(payChangesHref()).toBe('/control-tower/exceptions#pay-changes');
  expect(payChangesHref('2026-10')).toBe('/control-tower/exceptions?payMonth=2026-10#pay-changes');
  expect(payChangesHref('2026-13',{payError:'changed'})).toBe('/control-tower/exceptions?payError=changed#pay-changes');
 });
});
