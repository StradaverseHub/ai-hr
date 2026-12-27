/** @vitest-environment jsdom */
/** AI Centre › Operations › Teams, rendered from fictional reads (test/helpers/teams-page-fixture.ts; the stage states are
 * test/payroll-team.test.ts and the address is test/team-choice.test.ts). Since 27 December 2026 the page shows one team at
 * a time and holds what Loops and Payroll cycle showed.
 *
 *  1. An employee and a manager are sent away before any read.
 *  2. The teams are a list of links with what each one's loops are doing; only the chosen team is drawn, and the payroll
 *     month is read for the Payroll team alone. Without payroll there is no Payroll team.
 *  3. The Payroll team: its loops' steps with where the month is, each loop's switch, last run and own page, what is missing
 *     and where to fix it, each company's month, and the last three months.
 *  4. The other teams: the loops that run today with their switches, then the planned steps with no state.
 *  5. A loop that is on but never ran says so. Only a group administrator gets a switch.
 * Every locale renders with no missing message, says AI Centre and never Noveri. */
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
import {COMPANY_A,COMPANY_B,auditSummary,check,loopsFixture,payrollCompany,payrollOverview,salaryRun} from './helpers/teams-page-fixture';

type Locale='en'|'ms'|'zh'|'vi'|'ta'|'th';
const CATALOGUES:Record<Locale,unknown>={en,ms,zh,vi:vi_,ta,th};
const messagesFor=(locale:Locale)=>withAiCentre(locale,CATALOGUES[locale] as Record<string,unknown>) as Record<string,any>;
const state=vi.hoisted(()=>({locale:'en' as 'en'|'ms'|'zh'|'vi'|'ta'|'th',session:null as unknown,reads:[] as string[],companies:[] as any[],view:{} as Record<string,unknown>,loops:null as unknown,payroll:true,team:{dial:'ask_first',members:[]} as {dial:string;members:unknown[]}}));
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
vi.mock('../core/entitlements',()=>({isModuleEnabled:(_s:unknown,module:string)=>module!=='payroll'||state.payroll,isModuleEnabledOrFalse:()=>true}));
vi.mock('../core/loops/payroll-cycle-views',()=>({payrollCycleOverview:async(_ctx:unknown,options:{period?:string;companyId?:string})=>{
 state.reads.push(`payroll:${options.period??''}:${options.companyId??''}`);return payrollOverview(state.companies,state.view);}}));
vi.mock('../core/loops/views',()=>({loopsOverview:async()=>{state.reads.push('loops');return state.loops;}}));
vi.mock('../app/control-tower/loops/actions',()=>({setLoopSwitchAction:vi.fn()}));
vi.mock('../core/teams/settings',()=>({readTeam:async()=>{state.reads.push('team');return state.team;}}));
// A customer's own teams (P4-3) are off here; test/own-teams.dom.test.tsx draws them.
vi.mock('../core/teams/own-teams',()=>({readOwnTeams:async()=>({enabled:false})}));
vi.mock('../app/control-tower/teams/own-teams-scope',()=>({ownTeamsCompanyIds:async()=>[],savedAskRunCompany:async()=>null}));
const posts=vi.hoisted(()=>({prepare:vi.fn(),confirm:vi.fn(),discard:vi.fn(),dial:vi.fn(),add:vi.fn(),remove:vi.fn(),search:vi.fn(),create:vi.fn(),edit:vi.fn(),archive:vi.fn()}));
vi.mock('../app/control-tower/teams/actions',()=>({prepareStartRunAction:posts.prepare,confirmStartRunAction:posts.confirm,discardStartRunAction:posts.discard,
 setTeamDialAction:posts.dial,addTeamMemberAction:posts.add,removeTeamMemberAction:posts.remove,searchTeamLoginsAction:posts.search,
 createOwnTeamAction:posts.create,editOwnTeamAction:posts.edit,archiveOwnTeamAction:posts.archive,
 createSavedAskAction:vi.fn(),editSavedAskAction:vi.fn(),removeSavedAskAction:vi.fn(),runSavedAskAction:vi.fn()}));
import TeamsPage from '../app/control-tower/teams/page';

const COMPANY=payrollCompany();
const session=(role:'hr_admin'|'manager'|'employee')=>({tenantId:'t',userId:'u',personId:'p',roles:[role],grants:[{role,companyId:null}]});
type Shown=Readonly<{locale?:Locale;role?:'hr_admin'|'manager'|'employee';companyId?:string|null;query?:Record<string,string>}>;
async function show({locale='en',role='hr_admin',companyId=null,query={}}:Shown={}){
 state.locale=locale;state.session={...session(role),grants:[{role,companyId}]};
 const node=await TeamsPage({searchParams:Promise.resolve({period:'2026-11',...query})}) as ReactNode;
 return render(<NextIntlClientProvider locale={locale} messages={messagesFor(locale) as any} timeZone="Asia/Kuala_Lumpur" onError={error=>{throw error;}}>{node}</NextIntlClientProvider>);
}
const reset=()=>{state.reads=[];state.companies=[COMPANY];state.view={};state.loops=loopsFixture();state.payroll=true;state.team={dial:'ask_first',members:[]};};
afterEach(()=>{cleanup();reset();for(const post of Object.values(posts))post.mockReset();});
reset();
const TEAMS=['payroll','employee-service','compliance','joiners-leavers'] as const;
const text=(el:Element|null|undefined)=>(el?.textContent??'').replace(/\s+/g,' ').trim();
const loopOf=(key:string)=>document.querySelector(`[data-team-loop="${key}"]`) as HTMLElement;
const checkFor=(id:string)=>document.querySelector(`[data-loop-check="${id}"]`) as HTMLElement;
const steps=(key:string)=>within(loopOf(key)).getAllByRole('listitem').filter(item=>item.hasAttribute('data-team-stage'));
const names=(items:HTMLElement[])=>items.map(item=>item.querySelector('p')?.textContent);
const people=(items:HTMLElement[])=>names(items.filter(item=>within(item).queryByText('A person')));

describe('one team at a time',()=>{
 it.each(['employee','manager'] as const)('sends a %s away before any read',async role=>{
  await expect(show({role})).rejects.toThrow('NEXT_REDIRECT');
  expect(state.reads).toEqual([]);
 });
 it('lists every team with what its loops are doing, and draws the chosen one alone',async()=>{
  await show();
  const list=screen.getByRole('navigation',{name:'Choose a team'});
  expect(within(list).getAllByRole('link').map(link=>[link.querySelector('span span')?.textContent,text(link.querySelector('[data-team-status]')),link.getAttribute('href')])).toEqual([
   ['Payroll team','On','/control-tower/teams?team=payroll&period=2026-11'],['Employee service team','On','/control-tower/teams?team=employee-service&period=2026-11'],
   ['Compliance team','On','/control-tower/teams?team=compliance&period=2026-11'],['Joiners and leavers team','Not running yet','/control-tower/teams?team=joiners-leavers&period=2026-11']]);
  expect(within(list).getAllByRole('link',{current:'page'}).map(link=>link.getAttribute('data-team-link'))).toEqual(['payroll']);
  for(const link of within(list).getAllByRole('link'))expect(link.className).toContain('min-h-11');
  expect([...document.querySelectorAll('[data-team]')].map(node=>node.getAttribute('data-team'))).toEqual(['payroll']);
 });
 it('says off when every loop of a team is off, and stopped while all AI is stopped',async()=>{
  state.loops=loopsFixture(true,{loop_missing_employee_data:{on:false}});await show();
  expect(text(document.querySelector('[data-team-link="employee-service"] [data-team-status]'))).toBe('Off');
  cleanup();
  const stopped=loopsFixture();state.loops={...stopped,rows:stopped.rows.map(row=>({...row,stopped:true}))};await show();
  expect(['payroll','employee-service','compliance'].map(key=>text(document.querySelector(`[data-team-link="${key}"] [data-team-status]`)))).toEqual(['Stopped','Stopped','Stopped']);
  expect(checkFor('loop_salary_payroll')).toHaveTextContent('Stopped by the company stop switch');
 });
 it('reads the payroll month and the team\'s settings for the Payroll team alone',async()=>{
  await show({query:{team:'payroll',company:COMPANY_A}});
  expect([...state.reads].sort()).toEqual(['loops',`payroll:2026-11:${COMPANY_A}`,'team']);
  for(const team of ['employee-service','compliance','joiners-leavers']){
   cleanup();state.reads=[];await show({query:{team}});
   expect(state.reads,team).toEqual(['loops']);
   expect(document.querySelector('[data-team="payroll"]'),team).toBeNull();
  }
 });
 it('without payroll there is no Payroll team, and the first team is the next one',async()=>{
  state.payroll=false;await show({query:{team:'payroll'}});
  expect([...document.querySelectorAll('[data-team-link]')].map(link=>link.getAttribute('data-team-link'))).toEqual(['employee-service','compliance','joiners-leavers']);
  expect(document.querySelector('[data-team="employee_service"]')).not.toBeNull();
  expect(state.reads).toEqual(['loops']);
 });
 it('says what happened after a switch, and why it was refused',async()=>{
  await show({query:{saved:'switch'}});expect(screen.getByRole('status')).toHaveTextContent('Saved.');cleanup();
  await show({query:{error:'refused'}});expect(document.body).toHaveTextContent('You cannot make that change.');
 });
});

describe('the Payroll team',()=>{
 it('shows its agents and each loop\'s steps in order, with where the month is',async()=>{
  await show();
  expect(screen.getByRole('heading',{name:'Payroll team'})).toBeInTheDocument();
  expect(screen.getByText('Prepares November 2026 payroll. The payroll engine calculates, and a person approves.')).toBeInTheDocument();
  expect(within(screen.getByRole('list',{name:'Agents'})).getAllByRole('heading').map(node=>node.textContent)).toEqual(['Preparer','Auditor']);
  const pre=steps('preSalary');
  expect(names(pre)).toEqual(['Collect inputs','Fix routine gaps','Chase what is missing','Check readiness','Hand over']);
  expect(pre.map(item=>item.getAttribute('data-stage-state'))).toEqual(['done','done','working','needs_person','not_yet']);
  expect(pre[2]).toHaveAttribute('aria-current','step');
  expect(within(pre[2]).getByText('In progress · 9')).toBeInTheDocument();
  expect(pre.filter(item=>item.hasAttribute('aria-current'))).toHaveLength(1);
  // A tick or an empty ring already says these two: their words are for a screen reader.
  expect(within(pre[0]).getByText('Done').className).toBe('sr-only');
  expect(within(pre[4]).getByText('Not started').className).toBe('sr-only');
  // Only a step an agent does not do says who does it.
  expect(people(steps('salary'))).toEqual(['Approve','Prepare files','Close']);
  expect(document.body).not.toHaveTextContent('AI agent');
  expect(within(loopOf('audit')).getByText('Run by Auditor')).toBeInTheDocument();
 });
 it('a step that waits for a person links to the page where they do it',async()=>{
  state.companies=[payrollCompany({salary:{state:'attention',runs:[salaryRun({flagged:2,exceptions:3})]}})];await show();
  const links=steps('salary').flatMap(item=>[...item.querySelectorAll('a')].map(link=>[link.getAttribute('aria-label'),link.getAttribute('href')]));
  expect(links).toEqual([['Explain changes · Needs a person · 2','/control-tower/exceptions#pay-changes'],['Hold the unexplained · Needs a person · 3','/control-tower/exceptions'],
   ['Approve · Needs a person · 1','/payroll'],['Close · Needs a person · 1','/payroll']]);
 });
 it('says what is missing before the cut-off, each with the page where it is fixed, and nothing when all is in',async()=>{
  await show();
  const missing=[...loopOf('preSalary').querySelectorAll('[data-missing]')];
  expect(missing.map(item=>[text(item.querySelector('a')),item.querySelector('a')?.getAttribute('href'),text(item.querySelector('a + span'))])).toEqual([
   ['Claims decided','/approvals?category=claim','9 waiting'],['Allowance and pay changes approved','/performance','1 to review'],['Payroll set-up ready','/payroll/setup?readiness=full','2 open']]);
  cleanup();state.companies=[payrollCompany({preSalary:{state:'done',checks:[check('timesheets','done')]}})];await show();
  expect(loopOf('preSalary').querySelector('[data-loop-missing]')).toBeNull();
 });
 it('each loop shows its switch, its last run and its own page; one that is on and never ran says so',async()=>{
  state.view={audit:auditSummary([{companyId:COMPANY_A}])};await show();
  const line=(id:string)=>text(checkFor(id).querySelector('p'));
  expect(line('loop_payroll_inputs')).toBe('On, but it has not run yet');
  expect(checkFor('loop_payroll_inputs').querySelector('[data-loop-never-ran]')).not.toBeNull();
  expect(line('loop_salary_payroll')).toBe('On. Last ran Nov 3, 2026, 11:04 PM2 open · 1 waiting');
  expect(line('loop_payroll_audit')).toBe('On. Nothing recorded for this month yet');
  expect(line('loop_missed_clock_outs')).toBe('Off');
  expect(['Pre-salary','Salary','Audit','Missed clock-outs'].map(name=>screen.getByRole('link',{name:'Open details: '+name}).getAttribute('href'))).toEqual([
   '/control-tower/loops/loop_payroll_inputs','/control-tower/loops/loop_salary_payroll','/control-tower/loops/loop_payroll_audit?period=2026-11','/control-tower/loops/loop_missed_clock_outs']);
  for(const name of ['Pre-salary','Salary','Audit'])expect(screen.getByRole('link',{name:'Open details: '+name}).className).toContain('pointer-coarse:min-h-11');
  const forms=['loop_payroll_inputs','loop_salary_payroll','loop_payroll_audit','loop_missed_clock_outs'].map(id=>checkFor(id).querySelector('form')!);
  expect(forms.map(form=>[...form.querySelectorAll('input')].map(input=>`${input.getAttribute('name')}=${input.getAttribute('value')}`))).toEqual([
   ['loop=loop_payroll_inputs','enabled=false'],['loop=loop_salary_payroll','enabled=false'],['loop=loop_payroll_audit','enabled=false'],['loop=loop_missed_clock_outs','enabled=true']]);
  expect(forms.map(form=>form.querySelector('button')?.getAttribute('aria-label'))).toEqual(['Turn off · Pre-salary','Turn off · Salary','Turn off · Audit','Turn on · Missed clock-outs']);
  for(const form of forms)expect(form.querySelector('button')!.className).toContain('pointer-coarse:min-h-11');
 });
 it('an administrator of one company sees the same state with no switch, and the Audit loop\'s page where its record is not theirs',async()=>{
  state.loops=loopsFixture(false);await show({companyId:COMPANY_A});
  expect(document.querySelectorAll('[data-loop-check] form')).toHaveLength(0);
  expect(checkFor('loop_salary_payroll')).not.toBeNull();
  expect(checkFor('loop_payroll_audit')).toBeNull();
  expect(within(loopOf('audit')).getByRole('link',{name:'Open details: Audit'})).toHaveAttribute('href','/control-tower/loops/loop_payroll_audit?period=2026-11');
 });
 it('says so when the person administers no company, and draws no step',async()=>{
  state.companies=[];await show();
  expect(screen.getByText(/No company to show/)).toBeInTheDocument();
  expect(document.querySelectorAll('[data-team="payroll"] [data-team-stage]')).toHaveLength(0);
 });
 it('chooses the month and the company in one form that keeps the team',async()=>{
  state.companies=[COMPANY,payrollCompany({companyId:COMPANY_B,companyName:'Fictional B Sdn Bhd'})];await show();
  const filter=document.querySelector('[data-payroll-filter]') as HTMLFormElement;
  expect(filter.getAttribute('action')).toBe('/control-tower/teams');expect(filter.getAttribute('method')).toBe('get');
  expect((filter.querySelector('input[name="team"]') as HTMLInputElement).value).toBe('payroll');
  expect(within(filter).getByLabelText('Pay month')).toHaveValue('2026-11');
  expect([...filter.querySelectorAll('option')].map(text)).toEqual(['All 2 companies','Fictional A Sdn Bhd','Fictional B Sdn Bhd']);
  expect(filter).toHaveTextContent('EPF, SOCSO, EIS and PCB due Dec 15. Each company keeps its own cut-off and pay day.');
  cleanup();state.companies=[COMPANY];await show();
  expect(document.querySelector('[data-payroll-filter] select')).toBeNull();
  expect(document.querySelector('[data-payroll-filter]')).toHaveTextContent('Cut-off Nov 20 · pay day Nov 28 · EPF, SOCSO, EIS and PCB due Dec 15.');
 });
 it('each company\'s month: the ones to look at first, what is missing, its runs and what they still need',async()=>{
  const done=payrollCompany({companyId:COMPANY_B,companyName:'Fictional B Sdn Bhd',preSalary:{state:'done',checks:[]},salary:{state:'done',runs:[salaryRun({batchId:'b-9',status:'closed',done:true,closedBy:'Aisyah Fictional'})]}});
  const attention=payrollCompany({salary:{state:'attention',runs:[salaryRun({flagged:2,exceptions:1,rulesNewer:['pcb'],bank:'total_mismatch'}),salaryRun({batchId:'b-2',runType:'bonus',status:'draft',flagged:4})]}});
  state.companies=[done,attention];
  state.view={audit:auditSummary([{companyId:COMPANY_B,done:true},{companyId:COMPANY_A,findings:{open:2,disposed:0}}])};await show();
  const fold=document.querySelector('[data-payroll-companies-list]') as HTMLDetailsElement;
  expect(fold.open).toBe(true);
  expect(text(fold.querySelector('summary'))).toBe('Each company · 1 of 2 need a look');
  const rows=[...fold.querySelectorAll('tbody tr')];
  expect(rows.map(row=>text(row.querySelector('th')))).toEqual(['Fictional A Sdn Bhd','Fictional B Sdn Bhd']);
  expect([...rows[0].querySelectorAll('td')].map(cell=>[...cell.children].map(text))).toEqual([
   ['Running · 6 days to cut-off','Claims decided, Payroll set-up ready'],
   ['Needs attention','Salary: Processed2 people over the threshold · 1 exception open · Newer rule: PCB · Total does not match net pay','Bonus: Draft'],['In progress','2 open findings']]);
  expect([...rows[1].querySelectorAll('td')].map(cell=>[...cell.children].map(text))).toEqual([['Done'],['Done','Salary: Closed · Closed by Aisyah Fictional'],['Done']]);
  expect([...rows[0].querySelectorAll('a')].map(link=>link.getAttribute('href'))).toEqual(['/payroll/b-1','/payroll/b-2']);
 });
 it('folds a long list of companies away, and says how many need a look',async()=>{
  state.companies=Array.from({length:6},(_,n)=>payrollCompany({companyId:`00000000-0000-4000-8000-0000000001${String(n).padStart(2,'0')}`,companyName:`Fictional ${n} Sdn Bhd`,...(n?{preSalary:{state:'done',checks:[]}}:{})}));
  await show();
  const fold=document.querySelector('[data-payroll-companies-list]') as HTMLDetailsElement;
  expect(fold.open).toBe(false);expect(text(fold.querySelector('summary'))).toBe('Each company · 1 of 6 need a look');
 });
 it('keeps the last three months folded away',async()=>{
  await show();
  const fold=document.querySelector('[data-payroll-history-list]') as HTMLDetailsElement;
  expect(fold.open).toBe(false);expect(text(fold.querySelector('summary'))).toBe('Last three months');
  expect([...fold.querySelectorAll('tbody tr')].map(row=>[...row.querySelectorAll('th,td')].map(text))).toEqual([
   ['October 2026','1 day before cut-off','9','Oct 26','0'],['September 2026','On cut-off day','6','Not closed','1'],['August 2026','Not measured','Not measured','No run','0']]);
 });
 it('links the payroll check settings, and not Team efficiency, which is hidden for now',async()=>{
  await show();
  expect(document.querySelector('a[href^="/control-tower/teams/efficiency"]')).toBeNull();
  expect(screen.getByRole('link',{name:'Payroll check settings'})).toHaveAttribute('href','/control-tower/loops/payroll-cycle/settings');
 });
});

describe('the teams whose own steps do not run yet',()=>{
 it('Employee service: the loop that runs today, then its agents and planned steps with no state',async()=>{
  await show({query:{team:'employee-service'}});
  const section=document.querySelector('[data-team="employee_service"]') as HTMLElement,team=within(section);
  expect(team.getByRole('heading',{name:'Employee service team'})).toBeInTheDocument();
  expect(within(team.getByRole('list',{name:'Agents of the Employee service team'})).getAllByRole('heading').map(node=>node.textContent)).toEqual(['Helpdesk','Clerk']);
  const today=section.querySelector('[data-team-checks]') as HTMLElement;
  expect(within(today).getByRole('heading',{name:'Missing employee data'})).toBeInTheDocument();
  expect(today).toHaveTextContent('Every detail the employee can fill in is filled in and approved');
  expect(text(checkFor('loop_missing_employee_data').querySelector('p'))).toBe('Stopped: its sponsor no longer has administrator accessPaused in 1 company');
  expect(team.getByTestId('employee-service-not-running')).toHaveTextContent('Planned steps. They do not run yet.');
  expect(names(steps('requests'))).toEqual(['Gather requests','Check the records','Decide','Record details']);
  expect(people(steps('requests'))).toEqual(['Decide']);
  expect(section.querySelectorAll('[data-stage-state]')).toHaveLength(0);
  // No settings for it yet: only the Payroll team has them.
  expect(document.querySelectorAll('[data-team-settings]')).toHaveLength(0);
 });
 it('Compliance: its two loops that run today, its one reading agent and its planned steps (P2-4)',async()=>{
  await show({query:{team:'compliance'}});
  const section=document.querySelector('[data-team="compliance"]') as HTMLElement,team=within(section);
  expect(within(team.getByRole('list',{name:'Agents of the Compliance team'})).getAllByRole('heading').map(node=>node.textContent)).toEqual(['Watcher']);
  expect(team.getByText('Finds deadlines and checks the records. Read-only.')).toBeInTheDocument();
  expect([...section.querySelectorAll('[data-loop-check]')].map(node=>[node.getAttribute('data-loop-check'),node.querySelector('[data-loop-switch]')?.getAttribute('data-loop-switch')])).toEqual([
   ['loop_probation_ending','on'],['loop_document_expiry','off']]);
  expect(names(steps('deadlines'))).toEqual(['Find the deadlines','Check the documents','Follow up','Record the outcome']);
  expect(people(steps('deadlines'))).toEqual(['Follow up','Record the outcome']);
  expect(section.querySelectorAll('[data-stage-state]')).toHaveLength(0);
 });
 it('Joiners and leavers: no loop runs today, one reading agent and two loops that start with HR\'s open cases (P3-3, P3-6)',async()=>{
  await show({query:{team:'joiners-leavers'}});
  const section=document.querySelector('[data-team="joiners_leavers"]') as HTMLElement,team=within(section);
  expect(section.querySelector('[data-team-checks]')).toBeNull();
  expect(within(team.getByRole('list',{name:'Agents of the Joiners and leavers team'})).getAllByRole('heading').map(node=>node.textContent)).toEqual(['Coordinator']);
  expect(team.getByText('For On/Off Boarding staff: lists open joiners and leavers, and gathers their work. Read-only.')).toBeInTheDocument();
  expect(names(steps('onboarding'))).toEqual(['Review the open joiners','Gather the joiners\' work','Check the joiner\'s documents','Do the tasks','Approve the case']);
  expect(people(steps('onboarding'))).toEqual(['Do the tasks','Approve the case']);
  expect(names(steps('offboarding'))).toEqual(['Review the open leavers','Gather the leavers\' work','Confirm the last day','Track item returns','Remove access','Settle final pay','Approve the case']);
  expect(people(steps('offboarding'))).toEqual(['Confirm the last day','Remove access','Settle final pay','Approve the case']);
  expect(within(loopOf('offboarding')).getByText('Run by Coordinator')).toBeInTheDocument();
  expect(section.querySelectorAll('[data-stage-state]')).toHaveLength(0);
 });
 it.each(['en','ms','zh','vi','ta','th'] as const)('every team renders in %s with every message, never naming Noveri',async locale=>{
  state.companies=[payrollCompany({salary:{state:'attention',runs:[salaryRun({flagged:2,exceptions:1,rulesNewer:['epf'],bank:'blocked',stale:true})]}})];
  state.view={audit:auditSummary([{companyId:COMPANY_A,findings:{open:1,disposed:0}}])};
  const steps={payroll:14,'employee-service':6,compliance:4,'joiners-leavers':12};
  for(const team of TEAMS){
   await show({locale,query:{team}});
   expect(document.querySelectorAll('[data-team] [data-team-stage]'),team).toHaveLength(steps[team]);
   expect(document.body.textContent,team).not.toMatch(/Noveri|aiCentre\.|payrollAudit\./);
   cleanup();
  }
 });
});

describe('opening the month\'s draft run (P1-5)',()=>{
 const READY=payrollCompany({salary:{state:'ready_to_start'}});
 const CARD={kind:'card',token:'sealed',view:{company:'Fictional A Sdn Bhd',payPeriod:'2026-11',cycle:'Fictional monthly',paymentDate:'2026-11-28'}};
 it('is offered only while a company is ready to start',async()=>{
  await show();expect(screen.queryByTestId('start-run')).toBeNull();cleanup();
  state.companies=[READY];await show();expect(within(document.querySelector('[data-team="payroll"]') as HTMLElement).getByTestId('start-run')).toBeInTheDocument();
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
 const READY=payrollCompany({salary:{state:'ready_to_start'}});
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
  state.team={dial:'suggest',members:[AISHA]};await show({companyId:COMPANY.companyId});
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
