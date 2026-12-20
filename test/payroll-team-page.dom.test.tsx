/** @vitest-environment jsdom */
/** AI-native rebuild P1-4 — AI Centre › Operations › Teams, rendered from a fictional overview (the read is replaced by a
 * fixture; the stage states are test/payroll-team.test.ts). An employee and a manager are sent away before any read. The page
 * shows both agents, the three loops with their stages in order, marks the stage each loop is at and the stages a person
 * does, and links each loop's own page for the month. Every locale renders with no missing message, says AI Centre and
 * never Noveri. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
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
const CATALOGUES:Record<Locale,unknown>={en,ms,zh,vi:vi_,ta,th};
const messagesFor=(locale:Locale)=>withAiCentre(locale,CATALOGUES[locale] as Record<string,unknown>) as Record<string,any>;
const state=vi.hoisted(()=>({locale:'en' as 'en'|'ms'|'zh'|'vi'|'ta'|'th',session:null as unknown,reads:[] as (string|undefined)[],companies:[] as unknown[]}));
vi.mock('next/link',()=>({default:({children,prefetch:_prefetch,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator,createFormatter}=await import('next-intl');
 return {getTranslations:async(namespace:any)=>createTranslator({locale:state.locale,messages:messagesFor(state.locale) as any,namespace,onError:error=>{throw error;}}),
  getFormatter:async()=>createFormatter({locale:state.locale,timeZone:'Asia/Kuala_Lumpur'})};
});
vi.mock('next/navigation',()=>({
 redirect:vi.fn((url:string)=>{throw Object.assign(Error('NEXT_REDIRECT'),{url});}),
 usePathname:()=>'/control-tower/teams',useSearchParams:()=>new URLSearchParams(),useRouter:()=>({refresh:vi.fn(),push:vi.fn(),prefetch:vi.fn()}),
}));
vi.mock('../lib/session',()=>({getSession:async()=>state.session}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:()=>true,isModuleEnabledOrFalse:()=>true}));
vi.mock('../core/loops/payroll-cycle-views',()=>({payrollCycleOverview:async(_ctx:unknown,options:{period?:string})=>{
 state.reads.push(options.period);return {period:'2026-11',companies:state.companies,audit:null};}}));
const posts=vi.hoisted(()=>({prepare:vi.fn(),confirm:vi.fn(),discard:vi.fn()}));
vi.mock('../app/control-tower/teams/actions',()=>({prepareStartRunAction:posts.prepare,confirmStartRunAction:posts.confirm,discardStartRunAction:posts.discard}));
import TeamsPage from '../app/control-tower/teams/page';

const check=(key:string,open=0,waiting=0)=>({key,status:'open',open,waiting,warnings:0,info:0});
const COMPANY={companyId:'00000000-0000-4000-8000-0000000000c1',companyName:'Fictional A Sdn Bhd',preSalary:{state:'open',checks:[check('timesheets'),check('claims',0,9),check('setup',2)]},
 salary:{state:'before_cut_off',runs:[]}};
const session=(role:'hr_admin'|'manager'|'employee')=>({tenantId:'t',userId:'u',personId:'p',roles:[role],grants:[{role,companyId:null}]});
async function show(locale:Locale='en',role:'hr_admin'|'manager'|'employee'='hr_admin'){
 state.locale=locale;state.session=session(role);
 const node=await TeamsPage({searchParams:Promise.resolve({period:'2026-11'})}) as ReactNode;
 return render(<NextIntlClientProvider locale={locale} messages={messagesFor(locale) as any} timeZone="Asia/Kuala_Lumpur" onError={error=>{throw error;}}>{node}</NextIntlClientProvider>);
}
afterEach(()=>{cleanup();state.reads=[];state.companies=[COMPANY];for(const post of Object.values(posts))post.mockReset();});
state.companies=[COMPANY];
const loopOf=(key:string)=>document.querySelector(`[data-team-loop="${key}"]`) as HTMLElement;

describe('the Teams page',()=>{
 it.each(['employee','manager'] as const)('sends a %s away before any read',async role=>{
  await expect(show('en',role)).rejects.toThrow('NEXT_REDIRECT');
  expect(state.reads).toEqual([]);
 });
 it('shows the team, its agents and each loop\'s stages in order, with where the month is',async()=>{
  await show();
  expect(state.reads).toEqual(['2026-11']);
  expect(screen.getByRole('heading',{name:'Payroll team'})).toBeInTheDocument();
  expect(screen.getByText(/Prepares the payroll for November 2026/)).toBeInTheDocument();
  expect(within(screen.getByRole('list',{name:'Agents'})).getAllByRole('heading').map(node=>node.textContent)).toEqual(['Preparer','Auditor']);
  const pre=within(loopOf('preSalary')).getAllByRole('listitem');
  expect(pre.map(item=>item.querySelector('p')?.textContent)).toEqual(['Collect inputs','Fix routine gaps','Chase what is missing','Check readiness','Hand over']);
  expect(pre.map(item=>item.getAttribute('data-stage-state'))).toEqual(['done','done','working','needs_person','not_yet']);
  expect(pre[2]).toHaveAttribute('aria-current','step');
  expect(within(pre[2]).getByText('In progress · 9')).toBeInTheDocument();
  expect(pre.filter(item=>item.hasAttribute('aria-current'))).toHaveLength(1);
  const salary=within(loopOf('salary')).getAllByRole('listitem');
  expect(salary.filter(item=>within(item).queryByText('A person')).map(item=>item.querySelector('p')?.textContent)).toEqual(['Approve','Prepare files','Close']);
  expect(within(loopOf('audit')).getByText('Run by Auditor')).toBeInTheDocument();
 });
 it('links each loop to its own page for the same month, on a 44px coarse target',async()=>{
  await show();
  const links=['Pre-salary','Salary','Audit'].map(name=>screen.getByRole('link',{name:'Open details: '+name}));
  expect(links.map(link=>link.getAttribute('href'))).toEqual(['/control-tower/loops/payroll-cycle?period=2026-11','/control-tower/loops/payroll-cycle/salary?period=2026-11','/control-tower/loops/loop_payroll_audit?period=2026-11']);
  for(const link of links)expect(link.className).toContain('pointer-coarse:min-h-11');
 });
 it('says so when the person administers no company, and draws no stage',async()=>{
  state.companies=[];await show();
  expect(screen.getByText(/No company to show/)).toBeInTheDocument();
  expect(document.querySelectorAll('[data-team-stage]')).toHaveLength(0);
 });
 it.each(['en','ms','zh','vi','ta','th'] as const)('renders in %s with every message, never naming Noveri',async locale=>{
  await show(locale);
  expect(document.querySelectorAll('[data-team-stage]')).toHaveLength(14);
  expect(document.body.textContent).not.toMatch(/Noveri|aiCentre\./);
 });
});

describe('opening the month\'s draft run (P1-5)',()=>{
 const READY={...COMPANY,salary:{state:'ready_to_start',runs:[]}};
 const CARD={kind:'card',token:'sealed',view:{company:'Fictional A Sdn Bhd',payPeriod:'2026-11',cycle:'Fictional monthly',paymentDate:'2026-11-28'}};
 it('is offered only while a company is ready to start',async()=>{
  await show();expect(screen.queryByTestId('start-run')).toBeNull();cleanup();
  state.companies=[READY];await show();expect(within(loopOf('preSalary')).getByTestId('start-run')).toBeInTheDocument();
 });
 it('checks first, shows what would open, and opens it only on the second press',async()=>{
  state.companies=[READY];posts.prepare.mockResolvedValue(CARD);posts.confirm.mockResolvedValue({kind:'done'});await show();
  fireEvent.click(screen.getByRole('button',{name:'Check'}));
  expect(await screen.findByText('Open a draft run for Fictional A Sdn Bhd?')).toBeInTheDocument();
  expect(posts.prepare).toHaveBeenCalledWith({companyId:COMPANY.companyId,payPeriod:'2026-11'});
  expect(posts.confirm).not.toHaveBeenCalled();
  expect(screen.getByText('Nov 28, 2026')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Open the draft run'}));
  expect(await screen.findByRole('status')).toHaveTextContent('The draft run for Fictional A Sdn Bhd is open.');
  expect(posts.confirm).toHaveBeenCalledWith({token:'sealed'});
 });
 it('says why it was refused, and a card that changed must be checked again',async()=>{
  state.companies=[READY];posts.prepare.mockResolvedValue(CARD);posts.confirm.mockResolvedValue({kind:'refused',reason:'changed'});await show();
  fireEvent.click(screen.getByRole('button',{name:'Check'}));
  fireEvent.click(await screen.findByRole('button',{name:'Open the draft run'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Something changed since this was checked.');
  expect(screen.getByRole('button',{name:'Check'})).toBeInTheDocument();
 });
 it('has words for every refusal in every language',()=>{
  const reasons=['access','monthClosed','alreadyHasRun','noCycle','usePayrollProcess','changed','expired','aiStopped','busy','unavailable'];
  for(const locale of ['en','ms','zh','vi','ta','th'] as const)expect(Object.keys(messagesFor(locale).aiCentre.teams.startRun.refused).sort(),locale).toEqual([...reasons].sort());
 });
});
