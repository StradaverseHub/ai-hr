/** @vitest-environment jsdom */
/** AI-native S5 (S5 design §4) — the two chat windows with streamed replies turned on (`streamReplies`, as app/layout.tsx
 * and Ask mount them):
 *  - Ask: the plain thinking line at once, then the latest step in the person's language, then the released words, then
 *    the rendered card in their place; the chat action is not called; the next turn sends the stream's continuation;
 *  - a withdrawal shows the "checking again" line, and an error ends the turn with its message;
 *  - a route that will not stream (the closed grammar answers 409): the chat action answers with exactly the arguments
 *    it had before S5, and this chat does not try the route again;
 *  - a file to import goes through the chat action and does not turn streaming off;
 *  - the floating window: the same, and a dropped stream keeps the continuation it held.
 * Without `streamReplies` both windows use the chat action exactly as before (their own tests). The route is a fake
 * fetch whose events the test sends one at a time; the actions are spies. Fictional values only; no database. */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import {withAiCentre} from './helpers/ai-centre-messages';

const actions=vi.hoisted(()=>({workspace:vi.fn(),launcher:vi.fn(),earlier:vi.fn(),render:vi.fn()}));
vi.mock('next/navigation',()=>({usePathname:()=>'/leave',useSearchParams:()=>new URLSearchParams(),useRouter:()=>({refresh:vi.fn(),push:vi.fn()})}));
vi.mock('next/link',()=>({default:({children,prefetch:_prefetch,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('../app/assistant/launcher-actions',()=>({askFromWorkspaceAction:actions.workspace,askFromLauncherAction:actions.launcher,
 loadEarlierChatAction:actions.earlier,renderStreamedTurnAction:actions.render}));
import {WorkspaceConversation} from '../components/assistant/workspace-conversation';
import {AssistantLauncher} from '../components/assistant/assistant-launcher';

const messages=withAiCentre('en',en as Record<string,unknown>) as typeof en&{aiCentre:any};
const streamCopy=messages.aiCentre.conversation.stream as {progress:Record<string,string>;retracted:string;interrupted:string};
const errors=messages.aiCentre.conversation.errors as Record<string,string>;
const copy=en.assistant,launcherCopy=en.assistant.launcher;
const opener=messages.aiCentre.launcher.open.replace('{name}',messages.aiCentre.genericName);

/** One streamed response whose events the test sends when it chooses. */
function openRoute(){
 let controller!:ReadableStreamDefaultController<Uint8Array>;
 const body=new ReadableStream<Uint8Array>({start(c){controller=c;}}),encoder=new TextEncoder();
 return {response:new Response(body,{status:200,headers:{'Content-Type':'text/event-stream; charset=utf-8'}}),
  send:(name:string,data:unknown)=>controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)),
  end:()=>controller.close()};
}
const bodyOf=(fetcher:ReturnType<typeof vi.fn>,call:number)=>JSON.parse(String((fetcher.mock.calls[call]![1] as RequestInit).body));

const ask=()=>render(<NextIntlClientProvider locale="en" messages={messages as never} timeZone="Asia/Kuala_Lumpur"><WorkspaceConversation tasks={[]} fileImport={false} fullHeight streamReplies/></NextIntlClientProvider>);
function sendOnAsk(question:string){fireEvent.change(screen.getByLabelText(copy.workspace.question),{target:{value:question}});fireEvent.click(screen.getByRole('button',{name:copy.ask}));}

beforeEach(()=>{for(const spy of Object.values(actions))spy.mockReset();});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

describe('Ask with streamed replies',()=>{
 it('shows the step, then the words, then the rendered card, and continues from the stream',async()=>{
  const first=openRoute(),second=openRoute(),fetcher=vi.fn().mockResolvedValueOnce(first.response).mockResolvedValueOnce(second.response);
  vi.stubGlobal('fetch',fetcher);
  actions.render.mockResolvedValueOnce({ok:true,exchangeId:'teras-a1',answer:<p>Rendered card one</p>});
  ask();sendOnAsk('Is Tan Mei Ling away this week?');
  const log=screen.getByRole('log');
  // At once, before any event: the plain thinking line.
  expect(within(log).getByRole('status')).toHaveTextContent(copy.workspace.chat.thinking);
  first.send('progress',{key:'looking_up'});
  await waitFor(()=>expect(within(log).getByRole('status')).toHaveTextContent(streamCopy.progress.looking_up));
  first.send('text',{text:'Tan Mei Ling is on Annual Leave this week.'});
  expect((await within(log).findByText(/Tan Mei Ling is on Annual Leave this week\./)).closest('[data-teras-provisional]')).not.toBeNull();
  first.send('done',{card:'tk2.fictional-one',continuation:'continuation-a1',exchangeId:'teras-a1'});
  await within(log).findByText('Rendered card one');
  expect(log.querySelector('[data-teras-provisional]')).toBeNull();
  expect(actions.render).toHaveBeenCalledWith({card:'tk2.fictional-one'});
  expect(actions.workspace).not.toHaveBeenCalled();
  expect(fetcher.mock.calls[0]![0]).toBe('/api/assistant/turn-stream');
  expect((fetcher.mock.calls[0]![1] as RequestInit).method).toBe('POST');
  expect(bodyOf(fetcher,0)).toEqual({question:'Is Tan Mei Ling away this week?'});
  // The next turn sends the continuation the stream returned. Its words are withdrawn, then the turn ends in an error.
  sendOnAsk('And next week?');
  await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(2));
  expect(bodyOf(fetcher,1)).toEqual({question:'And next week?',previousConversationToken:'continuation-a1'});
  second.send('text',{text:'Tan Mei Ling is away next week.'});
  await within(log).findByText(/Tan Mei Ling is away next week\./);
  second.send('retract',{attempt:0});
  await waitFor(()=>expect(within(log).getByRole('status')).toHaveTextContent(streamCopy.retracted));
  expect(within(log).queryByText(/Tan Mei Ling is away next week\./)).toBeNull();
  second.send('error',{code:'ai_control'});
  expect(await within(log).findByRole('alert')).toHaveTextContent(errors.ai_control!);
  expect(actions.workspace).not.toHaveBeenCalled();
 });

 it('asks through the chat action, as before, when the route will not stream, and does not try the route again',async()=>{
  const fetcher=vi.fn(async()=>new Response(null,{status:409}));vi.stubGlobal('fetch',fetcher);
  actions.workspace.mockResolvedValueOnce({ok:true,exchangeId:'closed-1',conversationToken:'closed-proof',answer:<p>Closed grammar answer</p>})
   .mockResolvedValueOnce({ok:true,exchangeId:'closed-2',conversationToken:'closed-proof-2',answer:<p>Second closed answer</p>});
  ask();sendOnAsk('My leave');
  await screen.findByText('Closed grammar answer');
  expect(actions.workspace).toHaveBeenCalledWith({question:'My leave'});
  sendOnAsk('And pending?');
  await screen.findByText('Second closed answer');
  expect(actions.workspace).toHaveBeenLastCalledWith({question:'And pending?',previousExchangeId:'closed-1',previousConversationToken:'closed-proof'});
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(actions.render).not.toHaveBeenCalled();
 });

 it('sends a file to import through the chat action and streams the turn after it',async()=>{
  const first=openRoute(),third=openRoute(),fetcher=vi.fn().mockResolvedValueOnce(first.response).mockResolvedValueOnce(third.response);
  vi.stubGlobal('fetch',fetcher);
  actions.render.mockResolvedValueOnce({ok:true,exchangeId:'teras-i1',answer:<p>Streamed answer one</p>});
  actions.workspace.mockResolvedValueOnce({ok:true,exchangeId:'teras-i2',conversationToken:'continuation-i2',answer:<p>Import prepared</p>});
  const file={name:'fictional-staff.csv',format:'csv',text:'Name\nFictional Person A\n'};
  // The composer as Ask's paperclip hands it over: the question, and the file to import in the same form.
  const form=(question:string,importFile?:unknown)=>{const data=new FormData();data.set('question',question);if(importFile)data.set('importFile',JSON.stringify(importFile));return data;};
  render(<NextIntlClientProvider locale="en" messages={messages as never} timeZone="Asia/Kuala_Lumpur"><WorkspaceConversation tasks={[]} fileImport={false} fullHeight streamReplies
   composer={({action})=><div><button type="button" onClick={()=>void action(form('Who joined this month?'))}>Ask plainly</button>
    <button type="button" onClick={()=>void action(form('Import these employees',file))}>Ask with the file</button>
    <button type="button" onClick={()=>void action(form('And who left?'))}>Ask again</button></div>}/></NextIntlClientProvider>);
  fireEvent.click(screen.getByRole('button',{name:'Ask plainly'}));
  first.send('done',{card:'tk2.fictional-i1',continuation:'continuation-i1',exchangeId:'teras-i1'});
  await screen.findByText('Streamed answer one');
  fireEvent.click(screen.getByRole('button',{name:'Ask with the file'}));
  await screen.findByText('Import prepared');
  // The file goes through the chat action, which alone prepares an import; the route was not asked.
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(actions.workspace).toHaveBeenCalledWith({question:'Import these employees',importFile:file,previousExchangeId:'teras-i1',previousConversationToken:'continuation-i1'});
  // And the next plain question streams again, from the continuation the import turn returned.
  fireEvent.click(screen.getByRole('button',{name:'Ask again'}));
  await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(2));
  expect(bodyOf(fetcher,1)).toEqual({question:'And who left?',previousConversationToken:'continuation-i2'});
  third.end();
  expect(await screen.findByRole('alert')).toHaveTextContent(streamCopy.interrupted);
 });
});

describe('the floating window with streamed replies',()=>{
 const show=()=>render(<NextIntlClientProvider locale="en" messages={messages as never} timeZone="Asia/Kuala_Lumpur"><AssistantLauncher position="bottom-right" hiddenAreas={[]} streamReplies/></NextIntlClientProvider>);
 function send(question:string){fireEvent.change(screen.getByLabelText(launcherCopy.question),{target:{value:question}});fireEvent.click(screen.getByRole('button',{name:launcherCopy.send}));}
 it('streams a turn, links the stored chat, and keeps the continuation it held when a stream drops',async()=>{
  const first=openRoute(),second=openRoute(),third=openRoute();
  const fetcher=vi.fn().mockResolvedValueOnce(first.response).mockResolvedValueOnce(second.response).mockResolvedValueOnce(third.response);
  vi.stubGlobal('fetch',fetcher);
  actions.render.mockResolvedValueOnce({ok:true,exchangeId:'teras-l1',answer:<p>Floating card one</p>});
  show();fireEvent.click(screen.getByRole('button',{name:opener}));
  send('How much annual leave do I have?');
  const log=screen.getByRole('log',{name:messages.aiCentre.genericName});
  expect(within(log).getByRole('status')).toHaveTextContent(launcherCopy.working);
  first.send('progress',{key:'reading'});
  await waitFor(()=>expect(within(log).getByRole('status')).toHaveTextContent(streamCopy.progress.reading));
  first.send('text',{text:'You have 12 days of Annual Leave left.'});
  await within(log).findByText(/You have 12 days of Annual Leave left\./);
  first.send('done',{card:'tk2.fictional-l1',continuation:'continuation-l1',exchangeId:'teras-l1',chatId:'0c4a7100-0000-4000-8000-000000000001'});
  await within(log).findByText('Floating card one');
  expect(screen.getByRole('link',{name:launcherCopy.openInAssistant})).toHaveAttribute('href','/assistant?chat=0c4a7100-0000-4000-8000-000000000001');
  // AI-native P2-7 (D4): the floating window also posts its page's menu area, a closed key (/leave is own_record), never the path.
  expect(bodyOf(fetcher,0)).toEqual({question:'How much annual leave do I have?',page:{area:'own_record'}});
  expect(actions.launcher).not.toHaveBeenCalled();
  // A stream that breaks before its end: the person is told, and the conversation goes on from what was held.
  send('And sick leave?');
  await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(2));
  expect(bodyOf(fetcher,1)).toEqual({question:'And sick leave?',previousConversationToken:'continuation-l1',page:{area:'own_record'}});
  second.send('text',{text:'You have 14 days of'});
  second.end();
  expect(await within(log).findByRole('alert')).toHaveTextContent(streamCopy.interrupted);
  send('And sick leave, please?');
  await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(3));
  expect(bodyOf(fetcher,2)).toEqual({question:'And sick leave, please?',previousConversationToken:'continuation-l1',page:{area:'own_record'}});
  third.end();
  await waitFor(()=>expect(within(log).getAllByRole('alert')).toHaveLength(2));
  expect(actions.launcher).not.toHaveBeenCalled();
 });
 it('asks through the chat action with the page, as before, when the route will not stream',async()=>{
  const fetcher=vi.fn(async()=>new Response(null,{status:409}));vi.stubGlobal('fetch',fetcher);
  actions.launcher.mockResolvedValueOnce({ok:true,exchangeId:'closed-l1',conversationToken:'closed-l-proof',answer:<p>Closed floating answer</p>})
   .mockResolvedValueOnce({ok:true,exchangeId:'closed-l2',conversationToken:'closed-l-proof-2',answer:<p>Second floating answer</p>});
  show();fireEvent.click(screen.getByRole('button',{name:opener}));
  send('How much leave is left?');
  await screen.findByText('Closed floating answer');
  expect(actions.launcher).toHaveBeenCalledWith({question:'How much leave is left?',path:'/leave'});
  send('And pending?');
  await screen.findByText('Second floating answer');
  expect(actions.launcher).toHaveBeenLastCalledWith({question:'And pending?',path:'/leave',previousExchangeId:'closed-l1',previousConversationToken:'closed-l-proof'});
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
});
