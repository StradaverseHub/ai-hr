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
const state=vi.hoisted(()=>({locale:'en' as 'en'|'ms'|'zh'|'vi'|'ta'|'th',session:null as unknown,reads:[] as (string|undefined)[],companies:[] as unknown[],team:{dial:'ask_first',members:[]} as {dial:string;members:unknown[]}}));
vi.mock('next/link',()=>({default:({children,prefetch:_prefetch,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator,createFormatter}=await import('next-intl');
 return {getTranslations:async(namespace:any)=>createTranslator({locale:state.locale,messages:messagesFor(state.locale) as any,namespace,onError:error=>{throw error;}}),
  getFormatter:async()=>createFormatter({locale:state.locale,timeZone:'Asia/Kuala_Lumpur'})};
});
vi.mock('next/navigation',()=>({
 redirect:vi.fn((url:string)=>{throw Object.assign(Error('NEXT_REDIRECT'),{url});}),
 usePathname:()=>'/control-tower/teams',useSearchParams:()=>new URLSearchParams(),useRouter:()=>({refresh:vi.fn(),push:vi.fn(),prefetch:vi.fn(),replace:vi.fn()}),
}));
vi.mock('../lib/session',()=>({getSession:async()=>state.session}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:()=>true,isModuleEnabledOrFalse:()=>true}));
vi.mock('../core/loops/payroll-cycle-views',()=>({payrollCycleOverview:async(_ctx:unknown,options:{period?:string})=>{
 state.reads.push(options.period);return {period:'2026-11',companies:state.companies,audit:null};}}));
vi.mock('../core/teams/settings',()=>({readTeam:async()=>state.team}));
// A customer's own teams (P4-3) are off here; test/own-teams.dom.test.tsx draws them.
vi.mock('../core/teams/own-teams',()=>({readOwnTeams:async()=>({enabled:false})}));
vi.mock('../app/control-tower/teams/own-teams-scope',()=>({ownTeamsCompanyIds:async()=>[],savedAskRunCompany:async()=>null}));
const posts=vi.hoisted(()=>({prepare:vi.fn(),confirm:vi.fn(),discard:vi.fn(),dial:vi.fn(),add:vi.fn(),remove:vi.fn(),search:vi.fn(),create:vi.fn(),edit:vi.fn(),archive:vi.fn()}));
vi.mock('../app/control-tower/teams/actions',()=>({prepareStartRunAction:posts.prepare,confirmStartRunAction:posts.confirm,discardStartRunAction:posts.discard,
 setTeamDialAction:posts.dial,addTeamMemberAction:posts.add,removeTeamMemberAction:posts.remove,searchTeamLoginsAction:posts.search,
 createOwnTeamAction:posts.create,editOwnTeamAction:posts.edit,archiveOwnTeamAction:posts.archive,
 createSavedAskAction:vi.fn(),editSavedAskAction:vi.fn(),removeSavedAskAction:vi.fn(),runSavedAskAction:vi.fn()}));
import TeamsPage from '../app/control-tower/teams/page';

const check=(key:string,open=0,waiting=0)=>({key,status:'open',open,waiting,warnings:0,info:0});
const COMPANY={companyId:'00000000-0000-4000-8000-0000000000c1',companyName:'Fictional A Sdn Bhd',preSalary:{state:'open',checks:[check('timesheets'),check('claims',0,9),check('setup',2)]},
 salary:{state:'before_cut_off',runs:[]}};
const session=(role:'hr_admin'|'manager'|'employee')=>({tenantId:'t',userId:'u',personId:'p',roles:[role],grants:[{role,companyId:null}]});
async function show(locale:Locale='en',role:'hr_admin'|'manager'|'employee'='hr_admin',companyId:string|null=null){
 state.locale=locale;state.session={...session(role),grants:[{role,companyId}]};
 const node=await TeamsPage({searchParams:Promise.resolve({period:'2026-11'})}) as ReactNode;
 return render(<NextIntlClientProvider locale={locale} messages={messagesFor(locale) as any} timeZone="Asia/Kuala_Lumpur" onError={error=>{throw error;}}>{node}</NextIntlClientProvider>);
}
afterEach(()=>{cleanup();state.reads=[];state.companies=[COMPANY];state.team={dial:'ask_first',members:[]};for(const post of Object.values(posts))post.mockReset();});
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
  expect(document.querySelectorAll('[data-team="payroll"] [data-team-stage]')).toHaveLength(0);
 });
 it('shows the Employee service team\'s agents and stages with no state, because its loops do not run yet',async()=>{
  await show();
  const team=within(document.querySelector('[data-team="employee_service"]') as HTMLElement);
  expect(team.getByRole('heading',{name:'Employee service team'})).toBeInTheDocument();
  expect(team.getAllByRole('list',{name:'Agents of the Employee service team'})).toHaveLength(1);
  expect(within(team.getByRole('list',{name:'Agents of the Employee service team'})).getAllByRole('heading').map(node=>node.textContent)).toEqual(['Helpdesk','Clerk']);
  expect(team.getByTestId('employee-service-not-running')).toHaveTextContent(/not running yet/);
  const requests=within(loopOf('requests')).getAllByRole('listitem');
  expect(requests.map(item=>item.querySelector('p')?.textContent)).toEqual(['Gather requests','Check the records','Decide','Record details']);
  expect(requests.filter(item=>within(item).queryByText('A person')).map(item=>item.querySelector('p')?.textContent)).toEqual(['Decide']);
  expect(document.querySelectorAll('[data-team="employee_service"] [data-stage-state]')).toHaveLength(0);
  // No settings for it yet: only the Payroll team's panel is drawn.
  expect(document.querySelectorAll('[data-team-settings]')).toHaveLength(1);
 });
 it('shows the Compliance team\'s one reading agent and its deadline stages with no state (P2-4)',async()=>{
  await show();
  const section=document.querySelector('[data-team="compliance"]') as HTMLElement,team=within(section);
  expect(team.getByRole('heading',{name:'Compliance team'})).toBeInTheDocument();
  expect(within(team.getByRole('list',{name:'Agents of the Compliance team'})).getAllByRole('heading').map(node=>node.textContent)).toEqual(['Watcher']);
  expect(team.getByTestId('compliance-not-running')).toHaveTextContent(/only reads/);
  const stages=within(section.querySelector('[data-team-loop="deadlines"]') as HTMLElement).getAllByRole('listitem');
  expect(stages.map(item=>item.querySelector('p')?.textContent)).toEqual(['Find the deadlines','Check the documents','Follow up','Record the outcome']);
  expect(stages.filter(item=>within(item).queryByText('A person')).map(item=>item.querySelector('p')?.textContent)).toEqual(['Follow up','Record the outcome']);
  expect(section.querySelectorAll('[data-stage-state]')).toHaveLength(0);
  expect(document.querySelectorAll('[data-team-settings]')).toHaveLength(1);
 });
 it('shows the Joiners and leavers team\'s one reading agent and its two loops with no state (P3-3)',async()=>{
  await show();
  const section=document.querySelector('[data-team="joiners_leavers"]') as HTMLElement,team=within(section);
  expect(team.getByRole('heading',{name:'Joiners and leavers team'})).toBeInTheDocument();
  expect(within(team.getByRole('list',{name:'Agents of the Joiners and leavers team'})).getAllByRole('heading').map(node=>node.textContent)).toEqual(['Coordinator']);
  expect(team.getByTestId('joiners-leavers-not-running')).toHaveTextContent(/only reads/);
  const loop=(key:string)=>within(section.querySelector(`[data-team-loop="${key}"]`) as HTMLElement).getAllByRole('listitem');
  const names=(items:HTMLElement[])=>items.map(item=>item.querySelector('p')?.textContent);
  const people=(items:HTMLElement[])=>names(items.filter(item=>within(item).queryByText('A person')));
  expect(names(loop('onboarding'))).toEqual(['Review the open joiners','Gather the joiners\' work','Check the joiner\'s documents','Do the tasks','Approve the case']);
  expect(people(loop('onboarding'))).toEqual(['Do the tasks','Approve the case']);
  expect(names(loop('offboarding'))).toEqual(['Review the open leavers','Gather the leavers\' work','Confirm the last day','Track item returns','Remove access','Settle final pay','Approve the case']);
  expect(people(loop('offboarding'))).toEqual(['Confirm the last day','Remove access','Settle final pay','Approve the case']);
  expect(within(section.querySelector('[data-team-loop="offboarding"]') as HTMLElement).getByText('Run by Coordinator')).toBeInTheDocument();
  expect(section.querySelectorAll('[data-stage-state]')).toHaveLength(0);
  expect(document.querySelectorAll('[data-team-settings]')).toHaveLength(1);
 });
 it('starts each Joiners and leavers loop with HR\'s open cases, shown as a description to an administrator who is not On/Off Boarding staff, with no extra read (P3-6)',async()=>{
  await show();
  const section=document.querySelector('[data-team="joiners_leavers"]') as HTMLElement;
  const first=(key:string)=>section.querySelector(`[data-team-loop="${key}"] [data-team-stage]`) as HTMLElement;
  expect(first('onboarding').getAttribute('data-team-stage')).toBe('reviewOpenJoiners');
  expect(first('onboarding').textContent).toBe('Review the open joinersAI agent');
  expect(first('offboarding').getAttribute('data-team-stage')).toBe('reviewOpenLeavers');
  expect(first('offboarding').textContent).toBe('Review the open leaversAI agent');
  expect(within(section).getByText(/^For On\/Off Boarding staff, lists the open joiners and leavers on HR's registers\./)).toBeInTheDocument();
  expect(section.querySelectorAll('[data-stage-state]')).toHaveLength(0);
  expect(state.reads).toEqual(['2026-11']);
 });
 it.each(['en','ms','zh','vi','ta','th'] as const)('renders in %s with every message, never naming Noveri',async locale=>{
  await show(locale);
  expect(document.querySelectorAll('[data-team="payroll"] [data-team-stage]')).toHaveLength(14);
  expect(document.querySelectorAll('[data-team="employee_service"] [data-team-stage]')).toHaveLength(6);
  expect(document.querySelectorAll('[data-team="compliance"] [data-team-stage]')).toHaveLength(4);
  expect(document.querySelectorAll('[data-team="joiners_leavers"] [data-team-stage]')).toHaveLength(12);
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
  const reasons=['access','monthClosed','alreadyHasRun','noCycle','usePayrollProcess','changed','expired','aiStopped','busy','unavailable','teamOff','suggestOnly'];
  for(const locale of ['en','ms','zh','vi','ta','th'] as const)expect(Object.keys(messagesFor(locale).aiCentre.teams.startRun.refused).sort(),locale).toEqual([...reasons].sort());
 });
});

describe('the team\'s settings (P1-6)',()=>{
 const READY={...COMPANY,salary:{state:'ready_to_start',runs:[]}};
 const AISHA={appUserId:'00000000-0000-4000-8000-0000000000a1',duty:'approves',name:'Fictional Aisha',active:true};
 const panel=()=>within(document.querySelector('[data-team-settings="payroll"]') as HTMLElement);
 it('lets a group administrator choose Off, Suggest or Ask first, and offers no "Do and tell me"',async()=>{
  posts.dial.mockResolvedValue({kind:'saved'});await show();
  expect(panel().getAllByRole('radio').map(node=>node.textContent)).toEqual(['Off','Suggest','Ask first']);
  expect(panel().getByRole('radio',{name:'Ask first'})).toBeChecked();
  fireEvent.click(panel().getByRole('radio',{name:'Suggest'}));
  expect(await screen.findByText('Saved.')).toBeInTheDocument();
  expect(posts.dial).toHaveBeenCalledWith({team:'payroll',dial:'suggest'});
 });
 it('shows a one-company administrator the settings with no control',async()=>{
  state.team={dial:'suggest',members:[AISHA]};await show('en','hr_admin',COMPANY.companyId);
  expect(panel().getByText('Fictional Aisha')).toBeInTheDocument();
  expect(panel().getByText('Suggest')).toBeInTheDocument();
  expect(panel().queryAllByRole('radio')).toEqual([]);expect(panel().queryAllByRole('button')).toEqual([]);
 });
 it('says who a member is, without a name the viewer may not read, and when a login is off',async()=>{
  state.team={dial:'ask_first',members:[{...AISHA,active:false},{...AISHA,appUserId:'00000000-0000-4000-8000-0000000000a2',name:null}]};await show();
  expect(panel().getByText('Login turned off')).toBeInTheDocument();
  expect(panel().getByText('A person you do not have access to')).toBeInTheDocument();
 });
 it('finds a person with a login and adds them with a duty, and removes one',async()=>{
  state.team={dial:'ask_first',members:[AISHA]};
  posts.search.mockResolvedValue({kind:'found',logins:[{appUserId:'b1',name:'Fictional Bala',employeeCode:'FX-2'}]});posts.add.mockResolvedValue({kind:'saved'});posts.remove.mockResolvedValue({kind:'refused',reason:'access'});
  await show();
  fireEvent.change(panel().getByRole('searchbox'),{target:{value:'Bala'}});
  fireEvent.click(panel().getByRole('button',{name:'Find'}));
  fireEvent.click(await panel().findByRole('button',{name:'Add'}));
  expect(await panel().findByText('Saved.')).toBeInTheDocument();
  expect(posts.add).toHaveBeenCalledWith({team:'payroll',appUserId:'b1',duty:'approves'});
  fireEvent.click(panel().getByRole('button',{name:'Remove Fictional Aisha, Approves'}));
  expect(await panel().findByRole('alert')).toHaveTextContent('Only a group administrator can change this.');
 });
 it('on Suggest names the ready companies with no button to open; on Off says nothing of them',async()=>{
  state.companies=[READY];state.team={dial:'suggest',members:[]};await show();
  expect(screen.queryByTestId('start-run')).toBeNull();
  expect(screen.getByTestId('start-run-suggested')).toHaveTextContent('1 company is ready for a draft run: Fictional A Sdn Bhd.');
  cleanup();state.team={dial:'off',members:[]};await show();
  expect(screen.queryByTestId('start-run')).toBeNull();expect(screen.queryByTestId('start-run-suggested')).toBeNull();
 });
});
