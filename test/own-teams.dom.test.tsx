/** @vitest-environment jsdom */
/** AI-native rebuild P4-3 — a customer's own teams on AI Centre › Operations › Teams, rendered from a fictional view (the
 * read is replaced by a fixture; the service and the table are test/own-teams-db.test.ts).
 *
 *  1. Off: no own team and no "New team" in the list, and an address that names one shows the first team.
 *  2. On: each own team is in the list and is drawn like our teams, with its job, autonomy choice, people and its loops'
 *     stages as descriptions. A group administrator gets Edit, Archive and New team; a one-company administrator gets none.
 *  3. The form lists our loops by their names under their team's name, checks what it can before posting, posts the team,
 *     and says inline why the service refused. Archive asks once more.
 *  4. Every locale renders the teams and the form with every message, says AI Centre and never Noveri. */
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
import {loopsFixture,payrollOverview} from './helpers/teams-page-fixture';

type Locale='en'|'ms'|'zh'|'vi'|'ta'|'th';
const LOCALES=['en','ms','zh','vi','ta','th'] as const;
const CATALOGUES:Record<Locale,unknown>={en,ms,zh,vi:vi_,ta,th};
const messagesFor=(locale:Locale)=>withAiCentre(locale,CATALOGUES[locale] as Record<string,unknown>) as Record<string,any>;
const WORKER='00000000-0000-4000-8000-0000000000a1',AISHA='00000000-0000-4000-8000-0000000000a2',TEAM='00000000-0000-4000-8000-0000000000f1';
const OWN={id:TEAM,name:'Month-end checks',job:'Catch missing claims before payroll closes',loops:['payroll.preSalary','joiners_leavers.onboarding'],dial:'suggest',
 members:[{appUserId:AISHA,duty:'approves',name:'Fictional Aisha',active:true},{appUserId:WORKER,duty:'exceptions',name:null,active:true}],asks:[]};
const state=vi.hoisted(()=>({locale:'en' as 'en'|'ms'|'zh'|'vi'|'ta'|'th',session:null as unknown,own:{enabled:false} as unknown}));
vi.mock('next/link',()=>({default:({children,prefetch:_prefetch,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator,createFormatter}=await import('next-intl');
 return {getTranslations:async(namespace:any)=>createTranslator({locale:state.locale,messages:messagesFor(state.locale) as any,namespace,onError:error=>{throw error;}}),
  getFormatter:async()=>createFormatter({locale:state.locale,timeZone:'Asia/Kuala_Lumpur'})};
});
const router=vi.hoisted(()=>({refresh:vi.fn(),push:vi.fn(),prefetch:vi.fn(),replace:vi.fn()}));
vi.mock('next/navigation',()=>({
 redirect:vi.fn((url:string)=>{throw Object.assign(Error('NEXT_REDIRECT'),{url});}),
 usePathname:()=>'/control-tower/teams',useSearchParams:()=>new URLSearchParams(),useRouter:()=>router,
}));
vi.mock('../lib/session',()=>({getSession:async()=>state.session}));
vi.mock('../core/entitlements',()=>({isModuleEnabled:()=>true,isModuleEnabledOrFalse:()=>true}));
vi.mock('../core/loops/payroll-cycle-views',()=>({payrollCycleOverview:async()=>payrollOverview([])}));
vi.mock('../core/loops/views',()=>({loopsOverview:async()=>loopsFixture()}));
vi.mock('../app/control-tower/loops/actions',()=>({setLoopSwitchAction:vi.fn()}));
vi.mock('../core/teams/settings',()=>({readTeam:async()=>({dial:'ask_first',members:[]})}));
vi.mock('../core/teams/own-teams',()=>({readOwnTeams:async()=>state.own}));
vi.mock('../app/control-tower/teams/own-teams-scope',()=>({ownTeamsCompanyIds:async()=>['00000000-0000-4000-8000-0000000000c1'],savedAskRunCompany:async()=>null}));
const posts=vi.hoisted(()=>({search:vi.fn(),create:vi.fn(),edit:vi.fn(),archive:vi.fn()}));
vi.mock('../app/control-tower/teams/actions',()=>({prepareStartRunAction:vi.fn(),confirmStartRunAction:vi.fn(),discardStartRunAction:vi.fn(),
 setTeamDialAction:vi.fn(),addTeamMemberAction:vi.fn(),removeTeamMemberAction:vi.fn(),searchTeamLoginsAction:posts.search,
 createOwnTeamAction:posts.create,editOwnTeamAction:posts.edit,archiveOwnTeamAction:posts.archive,
 createSavedAskAction:vi.fn(),editSavedAskAction:vi.fn(),removeSavedAskAction:vi.fn(),runSavedAskAction:vi.fn()}));
import TeamsPage from '../app/control-tower/teams/page';

async function show(locale:Locale='en',companyId:string|null=null,team:string=TEAM){
 state.locale=locale;state.session={tenantId:'t',userId:'u',personId:'p',roles:['hr_admin'],grants:[{role:'hr_admin',companyId}]};
 const node=await TeamsPage({searchParams:Promise.resolve({period:'2026-11',team})}) as ReactNode;
 return render(<NextIntlClientProvider locale={locale} messages={messagesFor(locale) as any} timeZone="Asia/Kuala_Lumpur" onError={error=>{throw error;}}>{node}</NextIntlClientProvider>);
}
afterEach(()=>{cleanup();state.own={enabled:false};for(const post of [...Object.values(posts),...Object.values(router)])post.mockReset();});
const ownTeam=()=>document.querySelector(`[data-own-team="${TEAM}"]`) as HTMLElement;
const form=()=>document.querySelector('[data-own-team-form]') as HTMLElement;
const teamLinks=()=>[...document.querySelectorAll('[data-team-link]')].map(link=>link.getAttribute('data-team-link'));

describe('a customer\'s own teams on the Teams page',()=>{
 it('draws nothing while off: no own team and no New team, and their addresses show the first team',async()=>{
  for(const team of [TEAM,'new']){
   await show('en',null,team);
   expect(document.querySelectorAll('[data-own-team],[data-own-team-new]')).toHaveLength(0);
   expect(teamLinks()).toEqual(['payroll','employee-service','compliance','joiners-leavers']);
   expect(document.querySelector('[data-team="payroll"]')).not.toBeNull();
   cleanup();
  }
 });
 it('draws each own team like ours: its job, autonomy choice, people and its loops\' stages, with no state',async()=>{
  state.own={enabled:true,teams:[OWN]};await show();
  const team=within(ownTeam());
  expect(team.getByRole('heading',{name:'Month-end checks'})).toBeInTheDocument();
  expect(team.getByText('Catch missing claims before payroll closes')).toBeInTheDocument();
  expect(team.getByTestId('own-team-note')).toHaveTextContent('Built by your group. It does not run yet, and membership gives no extra access.');
  expect(team.getByText('Suggest')).toBeInTheDocument();
  expect(within(team.getByRole('list',{name:'Members of Month-end checks'})).getAllByRole('listitem').map(item=>item.textContent))
   .toEqual(['Fictional Aisha Approves','A person you do not have access to Handles exceptions']);
  const loops=[...ownTeam().querySelectorAll('[data-own-team-loop]')] as HTMLElement[];
  expect(loops.map(loop=>loop.getAttribute('data-own-team-loop'))).toEqual(['payroll.preSalary','joiners_leavers.onboarding']);
  expect(within(loops[0]).getByRole('heading',{name:'Pre-salary'})).toBeInTheDocument();
  expect(within(loops[0]).getByText('From the Payroll team')).toBeInTheDocument();
  expect(within(loops[1]).getByText('From the Joiners and leavers team')).toBeInTheDocument();
  expect(within(loops[0]).getAllByRole('listitem').map(item=>item.querySelector('p')?.textContent))
   .toEqual(['Collect inputs','Fix routine gaps','Chase what is missing','Check readiness','Hand over']);
  expect(within(loops[1]).getAllByRole('listitem').filter(item=>within(item).queryByText('A person')).map(item=>item.querySelector('p')?.textContent))
   .toEqual(['Do the tasks','Approve the case']);
  expect(ownTeam().querySelectorAll('[data-stage-state]')).toHaveLength(0);
  expect(team.getByRole('button',{name:'Edit Month-end checks'})).toBeInTheDocument();
  expect(team.getByRole('button',{name:'Archive Month-end checks'})).toBeInTheDocument();
  // The team is one of the list, after ours, and New team is the list's last entry.
  expect(teamLinks()).toEqual(['payroll','employee-service','compliance','joiners-leavers',TEAM,'new']);
  const mine=document.querySelector(`[data-team-link="${TEAM}"]`)!;
  expect(mine).toHaveAttribute('aria-current','page');expect(mine).toHaveTextContent('Your team');
  expect(screen.getByRole('link',{name:'New team'})).toHaveAttribute('href','/control-tower/teams?team=new&period=2026-11');
  expect(document.querySelectorAll('[data-team]')).toHaveLength(1);
 });
 it('gives a one-company administrator the teams they are on, with no Edit, Archive or New team',async()=>{
  state.own={enabled:true,teams:[OWN]};await show('en','00000000-0000-4000-8000-0000000000c1');
  expect(within(ownTeam()).getByRole('heading',{name:'Month-end checks'})).toBeInTheDocument();
  expect(within(ownTeam()).queryAllByRole('button')).toEqual([]);
  expect(teamLinks()).toEqual(['payroll','employee-service','compliance','joiners-leavers',TEAM]);
  // The form's address, and a team that is not theirs, are the first team for them.
  for(const team of ['new','00000000-0000-4000-8000-0000000000f9']){
   cleanup();await show('en','00000000-0000-4000-8000-0000000000c1',team);
   expect(document.querySelector('[data-own-team-new],[data-own-team]')).toBeNull();
   expect(document.querySelector('[data-team="payroll"]')).not.toBeNull();
  }
 });
});

describe('the New team form',()=>{
 it('lists our loops under their team, checks before posting, and posts the team',async()=>{
  state.own={enabled:true,teams:[]};await show('en',null,'new');
  posts.search.mockResolvedValue({kind:'found',logins:[{appUserId:WORKER,name:'Fictional Worker',employeeCode:'F001'}]});
  posts.create.mockResolvedValue({kind:'saved'});
  const f=within(form());
  expect(f.getByRole('heading',{name:'New team'})).toBeInTheDocument();
  const groups=[...form().querySelectorAll('[data-own-team-source]')] as HTMLElement[];
  expect(groups.map(group=>group.querySelector('legend')?.textContent)).toEqual(['Payroll team','Employee service team','Compliance team','Joiners and leavers team']);
  expect(groups.map(group=>within(group).getAllByRole('checkbox').map(box=>(box.closest('label') as HTMLElement).textContent)))
   .toEqual([['Pre-salary','Salary','Audit'],['Questions','Requests'],['Deadlines'],['Onboarding','Offboarding']]);
  expect(f.getAllByRole('radio').map(node=>node.textContent)).toEqual(['Off','Suggest','Ask first']);
  expect(f.getByRole('radio',{name:'Ask first'})).toBeChecked();
  // Nothing filled in: the form says why and posts nothing.
  fireEvent.click(f.getByRole('button',{name:'Save team'}));
  // Awaited: the shared Button (components/ui/action-button.tsx) refuses a second press in the same turn as the first.
  expect(await f.findByRole('alert')).toHaveTextContent('Give the team a name of up to 80 characters.');
  fireEvent.change(f.getByLabelText('Name'),{target:{value:'Month-end checks'}});
  fireEvent.change(f.getByLabelText('Job'),{target:{value:'Catch missing claims before payroll closes'}});
  // What was written after a refusal is kept and checked again on the next press.
  expect(f.getByLabelText('Name')).toHaveValue('Month-end checks');
  expect(f.getByLabelText('Job')).toHaveValue('Catch missing claims before payroll closes');
  fireEvent.click(f.getByRole('button',{name:'Save team'}));
  expect(await f.findByText('Choose at least one loop.')).toHaveAttribute('role','alert');
  expect(posts.create).not.toHaveBeenCalled();
  fireEvent.click(f.getByRole('checkbox',{name:'Offboarding'}));
  fireEvent.click(f.getByRole('checkbox',{name:'Pre-salary'}));
  fireEvent.change(f.getByRole('searchbox',{name:'Name or Employee ID'}),{target:{value:'worker'}});
  fireEvent.click(f.getByRole('button',{name:'Find'}));
  fireEvent.click(await f.findByRole('button',{name:'Add'}));
  expect(posts.search).toHaveBeenCalledWith({term:'worker'});
  expect(within(f.getByRole('list',{name:'Members'})).getByText('Fictional Worker')).toBeInTheDocument();
  fireEvent.click(f.getByRole('radio',{name:'Suggest'}));
  fireEvent.click(f.getByRole('button',{name:'Save team'}));
  expect(await screen.findByText('Team created.')).toBeInTheDocument();
  expect(posts.create).toHaveBeenCalledWith({name:'Month-end checks',job:'Catch missing claims before payroll closes',loops:['joiners_leavers.offboarding','payroll.preSalary'],
   dial:'suggest',members:[{appUserId:WORKER,duty:'approves'}]});
  expect(router.replace).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[data-own-team-form]')).toBeNull();
 });
 it('says inline why the service refused, and keeps what was written',async()=>{
  state.own={enabled:true,teams:[]};await show('en',null,'new');
  posts.create.mockResolvedValue({kind:'refused',reason:'duplicate'});
  const f=within(form());
  fireEvent.change(f.getByLabelText('Name'),{target:{value:'Month-end checks'}});
  fireEvent.change(f.getByLabelText('Job'),{target:{value:'Checks'}});
  fireEvent.click(f.getByRole('checkbox',{name:'Salary'}));
  fireEvent.click(f.getByRole('button',{name:'Save team'}));
  expect(await f.findByRole('alert')).toHaveTextContent('Another team already has this name.');
  expect(f.getByLabelText('Name')).toHaveValue('Month-end checks');
  posts.create.mockRejectedValue(new Error('network'));
  fireEvent.click(f.getByRole('button',{name:'Save team'}));
  expect(await f.findByText('This could not be saved. Try again.')).toBeInTheDocument();
  fireEvent.click(f.getByRole('button',{name:'Cancel'}));
  expect(document.querySelector('[data-own-team-form]')).toBeNull();
  expect(router.replace).not.toHaveBeenCalled();
 });
});

describe('editing and archiving an own team',()=>{
 it('edits the team from what it holds now',async()=>{
  state.own={enabled:true,teams:[OWN]};await show();
  posts.edit.mockResolvedValue({kind:'saved'});
  fireEvent.click(screen.getByRole('button',{name:'Edit Month-end checks'}));
  const f=within(form());
  expect(f.getByRole('heading',{name:'Edit Month-end checks'})).toBeInTheDocument();
  expect(f.getByLabelText('Name')).toHaveValue('Month-end checks');
  expect(f.getAllByRole('checkbox').filter(box=>(box as HTMLInputElement).checked).map(box=>(box as HTMLInputElement).value)).toEqual(['payroll.preSalary','joiners_leavers.onboarding']);
  expect(f.getByRole('radio',{name:'Suggest'})).toBeChecked();
  fireEvent.click(f.getByRole('button',{name:'Remove A person you do not have access to, Handles exceptions'}));
  fireEvent.change(f.getByLabelText('Name'),{target:{value:'Month-end and joiners'}});
  fireEvent.click(f.getByRole('button',{name:'Save team'}));
  expect(await screen.findByText('Saved.')).toBeInTheDocument();
  expect(posts.edit).toHaveBeenCalledWith({id:TEAM,name:'Month-end and joiners',job:OWN.job,loops:['payroll.preSalary','joiners_leavers.onboarding'],dial:'suggest',
   members:[{appUserId:AISHA,duty:'approves'}]});
 });
 it('archives only on the second press, and says so when the team was already changed',async()=>{
  state.own={enabled:true,teams:[OWN]};await show();
  posts.archive.mockResolvedValueOnce({kind:'refused',reason:'notFound'}).mockResolvedValueOnce({kind:'saved'});
  fireEvent.click(screen.getByRole('button',{name:'Archive Month-end checks'}));
  expect(within(ownTeam()).getByText('Archive Month-end checks? Its loops and records stay.')).toBeInTheDocument();
  expect(posts.archive).not.toHaveBeenCalled();
  fireEvent.click(within(ownTeam()).getByRole('button',{name:'Archive team'}));
  expect(await within(ownTeam()).findByRole('alert')).toHaveTextContent('This team was archived or changed. Reload the page.');
  fireEvent.click(within(ownTeam()).getByRole('button',{name:'Archive team'}));
  await vi.waitFor(()=>expect(router.replace).toHaveBeenCalledTimes(1));
  expect(posts.archive).toHaveBeenCalledWith({id:TEAM});
 });
});

describe('every language',()=>{
 it.each(LOCALES)('renders the teams and the form in %s with every message, never naming Noveri',async locale=>{
  state.own={enabled:true,teams:[OWN]};await show(locale);
  fireEvent.click(within(ownTeam()).getAllByRole('button')[1]);
  expect(ownTeam().querySelectorAll('[data-own-team-loop] [data-team-stage]')).toHaveLength(10);
  expect(document.body.textContent).not.toMatch(/Noveri|aiCentre\./);
  cleanup();await show(locale,null,'new');
  expect(form().querySelectorAll('input[type="checkbox"]')).toHaveLength(8);
  fireEvent.click(within(form()).getAllByRole('button').find(button=>button.getAttribute('type')==='submit')!);
  expect(within(form()).getByRole('alert').textContent).toBe(messagesFor(locale).aiCentre.teams.own.refused.name);
  expect(document.body.textContent).not.toMatch(/Noveri|aiCentre\./);
 });
 it('has words for every refusal in every language',()=>{
  const reasons=['access','off','full','duplicate','notFound','name','job','loops','members','dial','unavailable'];
  for(const locale of LOCALES)expect(Object.keys(messagesFor(locale).aiCentre.teams.own.refused).sort(),locale).toEqual([...reasons].sort());
 });
});
