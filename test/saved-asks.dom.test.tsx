/** @vitest-environment jsdom */
/** AI-native rebuild P4-4 — saved asks on an own team's card, AI Centre › Operations › Teams, rendered from a fictional view
 * (the read and the actions are replaced; the service, the table and Run itself are test/saved-asks-db.test.ts).
 *
 *  1. The list: each ask's instruction and its tools by their titles. A group administrator gets Add, Edit and Remove; Run is
 *     there for anyone the team is shown to while Run is offered, and not otherwise.
 *  2. The form: the read tools under their pack's name, checked before posting, posted in the list's order; the service's
 *     refusal said inline. Remove asks once more.
 *  3. Run: the answer drawn below the ask as the chat draws a reply (the action's rendered reply, links kept), or one plain
 *     line ("None of this ask's tools are open to you.").
 *  4. Every locale renders the list and the form with every message, says AI Centre and never Noveri. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import type {ReactNode} from 'react';
import {NextIntlClientProvider} from 'next-intl';
import {withAiCentre} from './helpers/ai-centre-messages';
import {SAVED_ASK_TOOLS} from '../core/teams/saved-ask-rules';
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
const TEAM='00000000-0000-4000-8000-0000000000f1',ASK='00000000-0000-4000-8000-0000000000e1',COMPANY='00000000-0000-4000-8000-0000000000c1';
const INSTRUCTION='Which leave requests wait for a decision this week?';
const OWN={id:TEAM,name:'Month-end checks',job:'Catch missing claims before payroll closes',loops:['payroll.preSalary'],dial:'suggest',members:[],
 asks:[{id:ASK,instruction:INSTRUCTION,tools:['leave.requests_to_decide','leave.team_away']}]};
const state=vi.hoisted(()=>({locale:'en' as 'en'|'ms'|'zh'|'vi'|'ta'|'th',session:null as unknown,own:{enabled:false} as unknown,runCompany:null as string|null}));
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
vi.mock('../app/control-tower/teams/own-teams-scope',()=>({ownTeamsCompanyIds:async()=>['00000000-0000-4000-8000-0000000000c1'],savedAskRunCompany:async()=>state.runCompany}));
const posts=vi.hoisted(()=>({create:vi.fn(),edit:vi.fn(),remove:vi.fn(),run:vi.fn()}));
vi.mock('../app/control-tower/teams/actions',()=>({prepareStartRunAction:vi.fn(),confirmStartRunAction:vi.fn(),discardStartRunAction:vi.fn(),
 setTeamDialAction:vi.fn(),addTeamMemberAction:vi.fn(),removeTeamMemberAction:vi.fn(),searchTeamLoginsAction:vi.fn(),
 createOwnTeamAction:vi.fn(),editOwnTeamAction:vi.fn(),archiveOwnTeamAction:vi.fn(),
 createSavedAskAction:posts.create,editSavedAskAction:posts.edit,removeSavedAskAction:posts.remove,runSavedAskAction:posts.run}));
import TeamsPage from '../app/control-tower/teams/page';

async function show(locale:Locale='en',companyId:string|null=null){
 state.locale=locale;state.session={tenantId:'t',userId:'u',personId:'p',roles:['hr_admin'],grants:[{role:'hr_admin',companyId}]};
 const node=await TeamsPage({searchParams:Promise.resolve({period:'2026-11',team:TEAM})}) as ReactNode;
 return render(<NextIntlClientProvider locale={locale} messages={messagesFor(locale) as any} timeZone="Asia/Kuala_Lumpur" onError={error=>{throw error;}}>{node}</NextIntlClientProvider>);
}
afterEach(()=>{cleanup();state.own={enabled:false};state.runCompany=null;for(const post of [...Object.values(posts),...Object.values(router)])post.mockReset();});
const asks=()=>document.querySelector(`[data-saved-asks="${TEAM}"]`) as HTMLElement;
const item=()=>document.querySelector(`[data-saved-ask="${ASK}"]`) as HTMLElement;
const form=()=>document.querySelector('[data-saved-ask-form]') as HTMLElement;

describe('the list',()=>{
 it('shows each ask\'s instruction and its tools by title; a group administrator gets Run, Edit, Remove and Add',async()=>{
  state.own={enabled:true,teams:[OWN]};state.runCompany=COMPANY;await show();
  const list=within(asks());
  expect(list.getByRole('heading',{name:'Saved asks'})).toBeInTheDocument();
  expect(within(list.getByRole('list',{name:'Saved asks of Month-end checks'})).getAllByRole('listitem')).toHaveLength(1);
  expect(within(item()).getByText(INSTRUCTION)).toBeInTheDocument();
  expect(within(item()).getByText('Tools: Leave to approve, Who is away')).toBeInTheDocument();
  expect(within(item()).getAllByRole('button').map(button=>button.getAttribute('aria-label')))
   .toEqual([`Run saved ask: ${INSTRUCTION}`,`Edit saved ask: ${INSTRUCTION}`,`Remove saved ask: ${INSTRUCTION}`]);
  expect(list.getByRole('button',{name:'Add saved ask'})).toBeInTheDocument();
 });
 it('gives an administrator who is only on the team Run alone, and nobody Run while it is not offered',async()=>{
  state.own={enabled:true,teams:[OWN]};state.runCompany=COMPANY;await show('en',COMPANY);
  expect(within(asks()).getAllByRole('button').map(button=>button.textContent)).toEqual(['Run']);
  cleanup();state.runCompany=null;await show();
  expect(within(item()).queryByRole('button',{name:/^Run/})).toBeNull();
  expect(within(item()).getAllByRole('button').map(button=>button.textContent)).toEqual(['Edit','Remove']);
  cleanup();await show('en',COMPANY);
  expect(within(asks()).queryAllByRole('button')).toEqual([]);
 });
 it('says when there are none, and offers no Add once a team has ten',async()=>{
  state.own={enabled:true,teams:[{...OWN,asks:[]}]};await show();
  expect(within(asks()).getByText('No saved asks yet.')).toBeInTheDocument();
  cleanup();
  const ten=Array.from({length:10},(_,n)=>({id:`00000000-0000-4000-8000-0000000001${String(n).padStart(2,'0')}`,instruction:`Fictional ask ${n}`,tools:['leave.balance']}));
  state.own={enabled:true,teams:[{...OWN,asks:ten}]};await show();
  expect(within(asks()).queryByRole('button',{name:'Add saved ask'})).toBeNull();
  expect(within(asks()).getByText('This team has 10 saved asks, the most it can keep.')).toBeInTheDocument();
 });
});

describe('the form',()=>{
 it('lists the read tools under their pack, checks before posting, and posts the ask',async()=>{
  state.own={enabled:true,teams:[{...OWN,asks:[]}]};await show();
  posts.create.mockResolvedValue({kind:'saved'});
  fireEvent.click(screen.getByRole('button',{name:'Add saved ask'}));
  const f=within(form());
  expect(f.getByRole('heading',{name:'New saved ask'})).toBeInTheDocument();
  const packs=[...form().querySelectorAll('[data-saved-ask-pack]')] as HTMLElement[];
  expect(packs.map(pack=>pack.querySelector('legend')?.textContent)).toEqual(['Attendance','Claims','Employees','Leave','Joiners and leavers','Payroll','Performance','Recruitment','Rewards']);
  expect(f.getAllByRole('checkbox').map(box=>(box as HTMLInputElement).value)).toEqual([...SAVED_ASK_TOOLS]);
  expect(within(packs[3]).getAllByRole('checkbox').map(box=>(box.closest('label') as HTMLElement).textContent))
   .toEqual(['Leave balance','My Replacement Credit requests','Leave to approve','Who is away','Minimum people present','Team presence for a leave request']);
  fireEvent.click(f.getByRole('button',{name:'Save ask'}));
  expect(await f.findByRole('alert')).toHaveTextContent('Write an instruction of up to 500 characters.');
  fireEvent.change(f.getByLabelText('Instruction'),{target:{value:INSTRUCTION}});
  fireEvent.click(f.getByRole('button',{name:'Save ask'}));
  expect(await f.findByText('Choose from 1 to 10 tools.')).toHaveAttribute('role','alert');
  expect(posts.create).not.toHaveBeenCalled();
  fireEvent.click(f.getByRole('checkbox',{name:'Who is away'}));
  fireEvent.click(f.getByRole('checkbox',{name:'Leave to approve'}));
  fireEvent.click(f.getByRole('button',{name:'Save ask'}));
  expect(await screen.findByText('Saved ask added.')).toBeInTheDocument();
  expect(posts.create).toHaveBeenCalledWith({teamId:TEAM,instruction:INSTRUCTION,tools:['leave.team_away','leave.requests_to_decide']});
  expect(router.replace).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[data-saved-ask-form]')).toBeNull();
 });
 it('edits an ask from what it holds, and says inline why the service refused',async()=>{
  state.own={enabled:true,teams:[OWN]};await show();
  posts.edit.mockResolvedValueOnce({kind:'refused',reason:'notFound'}).mockResolvedValueOnce({kind:'saved'});
  fireEvent.click(screen.getByRole('button',{name:`Edit saved ask: ${INSTRUCTION}`}));
  const f=within(form());
  expect(f.getByRole('heading',{name:'Edit saved ask'})).toBeInTheDocument();
  expect(f.getByLabelText('Instruction')).toHaveValue(INSTRUCTION);
  expect(f.getAllByRole('checkbox').filter(box=>(box as HTMLInputElement).checked).map(box=>(box as HTMLInputElement).value)).toEqual(['leave.requests_to_decide','leave.team_away']);
  fireEvent.click(f.getByRole('checkbox',{name:'Who is away'}));
  fireEvent.click(f.getByRole('button',{name:'Save ask'}));
  expect(await f.findByRole('alert')).toHaveTextContent('This saved ask or its team was removed or changed. Reload the page.');
  fireEvent.click(f.getByRole('button',{name:'Save ask'}));
  await vi.waitFor(()=>expect(router.replace).toHaveBeenCalledTimes(1));
  expect(posts.edit).toHaveBeenLastCalledWith({teamId:TEAM,askId:ASK,instruction:INSTRUCTION,tools:['leave.requests_to_decide']});
 });
 it('removes an ask only on the second press',async()=>{
  state.own={enabled:true,teams:[OWN]};await show();
  posts.remove.mockResolvedValue({kind:'saved'});
  fireEvent.click(screen.getByRole('button',{name:`Remove saved ask: ${INSTRUCTION}`}));
  expect(within(item()).getByText('Remove this saved ask from Month-end checks?')).toBeInTheDocument();
  expect(posts.remove).not.toHaveBeenCalled();
  fireEvent.click(within(item()).getByRole('button',{name:'Remove saved ask'}));
  await vi.waitFor(()=>expect(router.replace).toHaveBeenCalledTimes(1));
  expect(posts.remove).toHaveBeenCalledWith({teamId:TEAM,askId:ASK});
 });
});

describe('Run',()=>{
 it('draws the answer below the ask as the chat draws a reply, links kept',async()=>{
  state.own={enabled:true,teams:[OWN]};state.runCompany=COMPANY;await show();
  posts.run.mockResolvedValue({kind:'answered',answer:<div data-reply="fictional"><p>Two requests wait. Open <a href="/approvals">Approvals</a>.</p></div>});
  fireEvent.click(within(item()).getByRole('button',{name:`Run saved ask: ${INSTRUCTION}`}));
  const answer=item().querySelector('[data-saved-ask-answer]') as HTMLElement;
  expect(await within(answer).findByText(/Two requests wait/)).toBeInTheDocument();
  expect(within(answer).getByRole('link',{name:'Approvals'})).toHaveAttribute('href','/approvals');
  expect(posts.run).toHaveBeenCalledWith({teamId:TEAM,askId:ASK});
  expect(within(answer).queryByRole('status')).toBeNull();
 });
 it('says plainly when none of the ask\'s tools are open, or Run failed',async()=>{
  state.own={enabled:true,teams:[OWN]};state.runCompany=COMPANY;await show();
  posts.run.mockResolvedValueOnce({kind:'refused',message:'None of this ask\'s tools are open to you.'}).mockRejectedValueOnce(new Error('network'));
  const run=()=>fireEvent.click(within(item()).getByRole('button',{name:`Run saved ask: ${INSTRUCTION}`}));
  run();
  expect(await within(item()).findByText('None of this ask\'s tools are open to you.')).toHaveAttribute('role','status');
  run();
  expect(await within(item()).findByText('AI Centre could not answer. Try again.')).toHaveAttribute('role','status');
  expect(within(item()).queryByRole('alert')).toBeNull();
 });
});

describe('every language',()=>{
 it.each(LOCALES)('renders the list and the form in %s with every message, never naming Noveri',async locale=>{
  state.own={enabled:true,teams:[OWN]};state.runCompany=COMPANY;await show(locale);
  const words=messagesFor(locale).aiCentre.teams.asks;
  expect(within(asks()).getByRole('heading',{name:words.title})).toBeInTheDocument();
  fireEvent.click(within(asks()).getAllByRole('button').at(-1)!);
  expect(form().querySelectorAll('input[type="checkbox"]')).toHaveLength(SAVED_ASK_TOOLS.length);
  fireEvent.click(within(form()).getAllByRole('button').find(button=>button.getAttribute('type')==='submit')!);
  expect(within(form()).getByRole('alert').textContent).toBe(words.refused.instruction);
  expect(document.body.textContent).not.toMatch(/Noveri|aiCentre\./);
 });
 it('has words for every refusal and every Run outcome in every language',()=>{
  for(const locale of LOCALES){
   const words=messagesFor(locale).aiCentre.teams.asks;
   expect(Object.keys(words.refused).sort(),locale).toEqual(['access','full','instruction','notFound','off','tools','unavailable']);
   expect(Object.keys(words.run).sort(),locale).toEqual(['access','failed','label','noTools','notAvailable','notFound','running']);
  }
 });
});
