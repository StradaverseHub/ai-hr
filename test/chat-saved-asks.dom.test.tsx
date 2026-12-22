/** @vitest-environment jsdom */
/** AI-native rebuild P4-5 — saved asks for a team's people, in the floating chat (owner, 22 December 2026: group
 * administrators build saved asks; the team's people run them). The real floating chat, with its server actions replaced
 * (the read, row security and Run itself are test/saved-asks-members-db.test.ts). Fictional teams and asks only.
 *
 *  1. Nothing is read until the window opens; each opening reads once. The list is drawn only when there is one: none, a
 *     failed read or an unexpected answer draws nothing, and the chat works as before.
 *  2. The list: each team by name, each ask's instruction and its tools by their titles, and Run named after the ask.
 *  3. Run: the answer drawn below the ask as the chat draws a reply, or one plain line. It is not a turn of the chat: the
 *     transcript, the composer and the next question's continuation are as they were.
 *  4. Every locale renders the list with every message, says AI Centre and never Noveri. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {withAiCentre} from './helpers/ai-centre-messages';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import vi_ from '../messages/vi.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';

type Locale='en'|'ms'|'zh'|'vi'|'ta'|'th';
const LOCALES=['en','ms','zh','vi','ta','th'] as const;
const CATALOGUES:Record<Locale,unknown>={en,ms,zh,vi:vi_,ta,th};
const messagesFor=(locale:Locale)=>withAiCentre(locale,CATALOGUES[locale] as Record<string,unknown>) as Record<string,any>;
const state=vi.hoisted(()=>({ask:vi.fn(),list:vi.fn(),run:vi.fn()}));
vi.mock('next/navigation',()=>({usePathname:()=>'/leave'}));
vi.mock('next/link',()=>({default:({children,prefetch:_prefetch,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('../app/assistant/launcher-actions',()=>({askFromLauncherAction:state.ask,savedAsksForChatAction:state.list,runSavedAskFromChatAction:state.run}));
import {AssistantLauncher} from '../components/assistant/assistant-launcher';

const ALPHA='00000000-0000-4000-8000-0000000000f1',BRAVO='00000000-0000-4000-8000-0000000000f2';
const ASK='00000000-0000-4000-8000-0000000000e1',SECOND='00000000-0000-4000-8000-0000000000e2',THIRD='00000000-0000-4000-8000-0000000000e3';
const INSTRUCTION='Which leave requests wait for a decision this week?';
const TEAMS=[
 {teamId:ALPHA,teamName:'Fictional month-end crew',asks:[{id:ASK,instruction:INSTRUCTION,tools:['leave.requests_to_decide','leave.team_away']},
  {id:SECOND,instruction:'How much annual leave do I have left?',tools:['leave.balance']}]},
 {teamId:BRAVO,teamName:'Fictional joiners crew',asks:[{id:THIRD,instruction:'Which joiner cases are open?',tools:['lifecycle.open_cases']}]},
];

function show(locale:Locale='en'){
 return render(<NextIntlClientProvider locale={locale} messages={messagesFor(locale) as any} timeZone="Asia/Kuala_Lumpur">
  <AssistantLauncher position="bottom-right" hiddenAreas={[]}/></NextIntlClientProvider>);
}
const open=(locale:Locale='en')=>{
 const words=messagesFor(locale);
 fireEvent.click(screen.getByRole('button',{name:words.aiCentre.launcher.open.replace('{name}',words.aiCentre.genericName)}));
};
const list=()=>document.querySelector('[data-chat-saved-asks]') as HTMLDetailsElement|null;
const item=(id:string)=>document.querySelector(`[data-chat-saved-ask="${id}"]`) as HTMLElement;
beforeEach(()=>{state.list.mockResolvedValue(TEAMS);});
afterEach(()=>{cleanup();for(const fn of Object.values(state))fn.mockReset();});

describe('when the list is read',()=>{
 it('reads nothing until the window opens, then once each time it opens',async()=>{
  show();
  expect(state.list).not.toHaveBeenCalled();
  open();
  await waitFor(()=>expect(list()).not.toBeNull());
  expect(state.list).toHaveBeenCalledTimes(1);
  expect(state.list).toHaveBeenCalledWith();
  fireEvent.click(screen.getByRole('button',{name:'Close'}));
  expect(list()).toBeNull();
  open();
  await waitFor(()=>expect(state.list).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('Saved asks from your teams')).toBeInTheDocument();
 });
 const NOTHING:[string,()=>Promise<unknown>][]=[['none',async()=>[]],['a failed read',async()=>{throw new Error('network');}],['an unexpected answer',async()=>null]];
 it.each(NOTHING)('draws nothing for %s, and the chat works as before',async(_case,answer)=>{
  state.list.mockImplementation(answer);
  state.ask.mockResolvedValue({ok:true,exchangeId:'fictional-exchange',conversationToken:'fictional-token',answer:<p>You have 12 days of annual leave left.</p>});
  show();open();
  await waitFor(()=>expect(state.list).toHaveBeenCalledTimes(1));
  await Promise.resolve();
  expect(list()).toBeNull();
  expect(screen.queryByText('Saved asks from your teams')).toBeNull();
  fireEvent.change(screen.getByLabelText('Your question'),{target:{value:'How much leave do I have left?'}});
  fireEvent.click(screen.getByRole('button',{name:'Send'}));
  expect(await screen.findByText('You have 12 days of annual leave left.')).toBeInTheDocument();
 });
});

describe('the list',()=>{
 it('names each team, each ask\'s instruction and its tools by title, and Run after the ask, closed until opened',async()=>{
  show();open();
  await waitFor(()=>expect(list()).not.toBeNull());
  const details=list()!;
  expect(details.open).toBe(false);
  expect(within(details).getByText('Saved asks from your teams').tagName).toBe('SUMMARY');
  // The list sits in the chat's transcript, after the welcome, and is not a message of the chat.
  const log=screen.getByRole('log');
  expect(log.contains(details)).toBe(true);
  expect(details.closest('[data-message-role]')).toBeNull();
  expect(log.querySelectorAll('[data-message-role]')).toHaveLength(1);
  details.open=true;
  expect(within(details).getByText('AI Centre answers each one with only the tools you can already use.')).toBeInTheDocument();
  expect(within(details).getAllByRole('heading').map(heading=>heading.textContent)).toEqual(['Fictional month-end crew','Fictional joiners crew']);
  const alpha=within(details).getByRole('list',{name:'Saved asks of Fictional month-end crew'});
  expect(within(alpha).getAllByRole('listitem')).toHaveLength(2);
  expect(within(item(ASK)).getByText(INSTRUCTION)).toBeInTheDocument();
  expect(within(item(ASK)).getByText('Tools: Leave to approve, Who is away')).toBeInTheDocument();
  expect(within(item(ASK)).getAllByRole('button').map(button=>[button.textContent,button.getAttribute('aria-label')]))
   .toEqual([['Run',`Run saved ask: ${INSTRUCTION}`]]);
  expect(within(within(details).getByRole('list',{name:'Saved asks of Fictional joiners crew'})).getByText('Which joiner cases are open?')).toBeInTheDocument();
 });
});

describe('Run',()=>{
 it('draws the answer below the ask as the chat draws a reply, and leaves the chat as it was',async()=>{
  state.run.mockResolvedValue({kind:'answered',answer:<div data-reply="fictional"><p>Two requests wait. Open <a href="/approvals">Approvals</a>.</p></div>});
  state.ask.mockResolvedValue({ok:true,exchangeId:'fictional-exchange',conversationToken:'fictional-token',answer:<p>Annual leave: 12 days.</p>});
  show();open();
  await waitFor(()=>expect(list()).not.toBeNull());
  list()!.open=true;
  fireEvent.click(within(item(ASK)).getByRole('button',{name:`Run saved ask: ${INSTRUCTION}`}));
  expect(state.run).toHaveBeenCalledWith({teamId:ALPHA,askId:ASK});
  const answer=item(ASK).querySelector('[data-chat-saved-ask-answer]') as HTMLElement;
  expect(await within(answer).findByText(/Two requests wait/)).toBeInTheDocument();
  expect(within(answer).getByRole('link',{name:'Approvals'})).toHaveAttribute('href','/approvals');
  expect(within(answer).queryByRole('status')).toBeNull();
  // Not a turn of the chat: no message added, the composer open, and the next question starts no continuation from it.
  const log=screen.getByRole('log');
  expect(log.querySelectorAll('[data-message-role]')).toHaveLength(1);
  expect(screen.getByLabelText('Your question')).not.toHaveAttribute('readonly');
  fireEvent.change(screen.getByLabelText('Your question'),{target:{value:'And my annual leave?'}});
  fireEvent.click(screen.getByRole('button',{name:'Send'}));
  expect(await screen.findByText('Annual leave: 12 days.')).toBeInTheDocument();
  expect(state.ask).toHaveBeenCalledWith({question:'And my annual leave?',path:'/leave'});
  expect(state.ask).not.toHaveBeenCalledWith(expect.objectContaining({question:INSTRUCTION}));
 });
 it('says plainly when the ask is not open to the person, or Run failed, and never as an error',async()=>{
  state.run.mockResolvedValueOnce({kind:'refused',message:'This saved ask was removed, or you are not on its team.'})
   .mockResolvedValueOnce({kind:'refused',message:'None of this ask\'s tools are open to you.'}).mockRejectedValueOnce(new Error('network'));
  show();open();
  await waitFor(()=>expect(list()).not.toBeNull());
  list()!.open=true;
  const run=()=>fireEvent.click(within(item(THIRD)).getByRole('button',{name:'Run saved ask: Which joiner cases are open?'}));
  run();
  expect(await within(item(THIRD)).findByText('This saved ask was removed, or you are not on its team.')).toHaveAttribute('role','status');
  run();
  expect(await within(item(THIRD)).findByText('None of this ask\'s tools are open to you.')).toHaveAttribute('role','status');
  run();
  expect(await within(item(THIRD)).findByText('AI Centre could not answer. Try again.')).toHaveAttribute('role','status');
  expect(within(item(THIRD)).queryByRole('alert')).toBeNull();
  expect(state.run).toHaveBeenCalledTimes(3);
 });
 it('shows that AI Centre is answering, and takes no second press meanwhile',async()=>{
  let settle:(value:unknown)=>void=()=>undefined;
  state.run.mockImplementation(()=>new Promise(resolve=>{settle=resolve;}));
  show();open();
  await waitFor(()=>expect(list()).not.toBeNull());
  list()!.open=true;
  const button=within(item(SECOND)).getByRole('button',{name:'Run saved ask: How much annual leave do I have left?'});
  fireEvent.click(button);
  expect(await within(item(SECOND)).findByText('AI Centre is answering…')).toHaveAttribute('role','status');
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(state.run).toHaveBeenCalledTimes(1);
  settle({kind:'answered',answer:<p>You have 12 days left.</p>});
  expect(await within(item(SECOND)).findByText('You have 12 days left.')).toBeInTheDocument();
  expect(button).not.toBeDisabled();
 });
});

describe('every language',()=>{
 it.each(LOCALES)('renders the list in %s with every message, never naming Noveri',async locale=>{
  show(locale);open(locale);
  await waitFor(()=>expect(list()).not.toBeNull());
  list()!.open=true;
  const words=messagesFor(locale).aiCentre.teams.asks;
  expect(within(list()!).getByText(words.chat.title)).toBeInTheDocument();
  expect(within(list()!).getByText(words.chat.help)).toBeInTheDocument();
  expect(within(item(ASK)).getByRole('button',{name:words.runNamed.replace('{instruction}',INSTRUCTION)})).toHaveTextContent(words.run.label);
  expect(words.chat.help).toContain('AI Centre');
  // A missing message would show its key.
  expect(list()!.textContent).not.toMatch(/Noveri|aiCentre\.|teams\.asks/);
  for(const text of Object.values(words.chat) as string[])expect(text,locale).not.toMatch(/Noveri/);
 });
 it('has the list\'s words in every language',()=>{
  for(const locale of LOCALES)expect(Object.keys(messagesFor(locale).aiCentre.teams.asks.chat).sort(),locale).toEqual(['help','title']);
 });
});
