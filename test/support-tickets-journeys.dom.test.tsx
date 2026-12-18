/**
 * Board 773bab8f — the Support Tickets screens, journey by journey (docs/adr/2026-12-17-support-tickets.md, Evidence).
 *
 * Every page here is the real server page, resolved and drawn with react-dom, and every form is the real
 * ActionNavigateForm, so what a person types and presses is exactly what the action receives. The reads and the nine
 * actions are a small in-memory desk (below) that moves a ticket only where the real state machine allows
 * (lib/support-tickets/model.ts canMoveSupportTicket) and fails the test on any other move. The database rules
 * themselves (tenant and company isolation, the writer's read without internal notes, append-only rows, race-free
 * Ticket IDs, drafts private to their writer) are proven against Postgres as the app role in
 * test/support-tickets-db.test.ts. This file proves the screens:
 *  - submit with an attachment: the picker stages the file, the form posts it, the ticket opens under its Ticket ID with
 *    the file as a download, and the desk's New counter counts it;
 *  - the reply loop: the desk asks for information, the writer is told and answers, the desk sees the answer;
 *  - an internal note and its file are drawn on the desk and never on the writer's page, even when the read hands the
 *    writer's page the desk's rows (the in-memory read below does so on purpose);
 *  - resolve → confirm: No reopens under the same Ticket ID, Yes closes, and the desk reopens a closed ticket under it;
 *  - a draft is the writer's own: no Ticket ID, listed as a Draft, opened back in the form, deletable;
 *  - with the module off nobody has the menu row and every page refuses before it reads anything.
 * Names, companies and text are fictional.
 */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import type {ReactNode} from 'react';
import {NextIntlClientProvider} from 'next-intl';
import {enWithAiCentre as messages} from './helpers/ai-centre-messages';
import {resolveServerTree} from './helpers/server-tree';
import {choiceValue,pickOption} from './helpers/choice-select';
import type {SupportTicketDetail} from '../packs/support-tickets/service';
import type {SupportTicketEventKind,SupportTicketMessageKind,SupportTicketStatus} from '../lib/support-tickets/model';

const router=vi.hoisted(()=>({push:vi.fn(),refresh:vi.fn(),replace:vi.fn(),prefetch:vi.fn()}));

/** The in-memory desk: one tenant, one company, one writer and one HR administrator. */
const fake=vi.hoisted(()=>{
 const COMPANY='00000000-0000-4000-8000-0000000000c1';
 const shared={tenantId:'00000000-0000-4000-8000-0000000000a1',grants:[] as string[],entitlements:{}};
 const WRITER={...shared,userId:'00000000-0000-4000-8000-0000000000b1',personId:'00000000-0000-4000-8000-0000000000d1',roles:['employee']};
 const DESK={...shared,userId:'00000000-0000-4000-8000-0000000000b2',personId:'00000000-0000-4000-8000-0000000000d2',roles:['hr_admin']};
 type Staged={id:string;fileName:string;contentType:string;sizeBytes:number};
 const state={
  moduleOn:true,session:WRITER,tickets:new Map<string,SupportTicketDetail>(),staged:new Map<string,Staged>(),
  serial:0,numbers:0,clock:0,reads:[] as string[],posts:[] as {action:string;data:FormData}[],lastRead:null as SupportTicketDetail|null,
  // Board 132ddc4b: the companies the desk login holds "Answer support tickets" for (app.support_desk_company_ids).
  deskCompanies:[] as string[],
 };
 const model=()=>import('../lib/support-tickets/model');
 const id=(tag:string)=>`00000000-0000-4000-${tag}-${String(++state.serial).padStart(12,'0')}`;
 const at=()=>new Date(Date.UTC(2026,11,17,1,0,state.clock++)).toISOString();
 const text=(data:FormData,key:string)=>{const value=data.get(key);return typeof value==='string'?value.trim():'';};
 const uploads=(data:FormData)=>data.getAll('uploadIds').filter((v):v is string=>typeof v==='string'&&v!=='');
 const copy=(t:SupportTicketDetail):SupportTicketDetail=>JSON.parse(JSON.stringify(t));
 const nameOf=(who:'writer'|'desk')=>who==='desk'?'Fictional Desk Admin':'Fictional Writer';
 const nextNumber=()=>`TKT-2026-${String(++state.numbers).padStart(6,'0')}`;

 function blank():SupportTicketDetail{
  const now=at();
  return {id:id('8000'),ticketNo:null,status:'draft',companyId:COMPANY,companyName:'Fictional Trading Sdn Bhd',category:'other',priority:'normal',
   moduleCode:'other',page:null,subject:'',description:'',reporterUserId:WRITER.userId,reporterName:nameOf('writer'),affectedEmployeeCode:null,
   affectedEmployeeName:null,assigneeUserId:null,assigneeName:null,assignedTeam:null,rootCause:null,correctiveAction:null,resolutionSummary:null,
   resolvedAt:null,closedAt:null,closeReason:null,reopenCount:0,feedbackRequestId:null,submittedAt:null,createdAt:now,updatedAt:now,
   messages:[],attachments:[],events:[],draftUploads:[]};
 }
 function event(t:SupportTicketDetail,kind:SupportTicketEventKind,who:'writer'|'desk',from:SupportTicketStatus|null=null,to:SupportTicketStatus|null=null,visibility:'all'|'desk'='all'){
  t.events.push({id:id('c000'),kind,visibility,actorName:nameOf(who),system:false,fromStatus:from,toStatus:to,detail:{},createdAt:at()});
  t.updatedAt=at();
 }
 async function move(t:SupportTicketDetail,who:'writer'|'desk',to:SupportTicketStatus,kind:SupportTicketEventKind='status_changed'){
  const {canMoveSupportTicket}=await model();
  if(!canMoveSupportTicket(who,t.status,to))throw new Error(`The screen offered a move the machine refuses: ${who} ${t.status} → ${to}`);
  event(t,kind,who,t.status,to);
  t.status=to;
 }
 function message(t:SupportTicketDetail,kind:SupportTicketMessageKind,who:'writer'|'desk',body:string){
  if(!body)throw new Error('A message needs a body');
  const messageId=id('b000');
  t.messages.push({id:messageId,kind,authorUserId:who==='desk'?DESK.userId:WRITER.userId,authorName:nameOf(who),body,createdAt:at()});
  return messageId;
 }
 function attach(t:SupportTicketDetail,ids:readonly string[],messageId:string|null,messageKind:'submission'|SupportTicketMessageKind){
  for(const staged of ids){
   const file=state.staged.get(staged);
   if(!file)throw new Error(`Unknown staged file ${staged}`);
   state.staged.delete(staged);
   t.attachments.push({id:id('a000'),messageId,messageKind,fileName:file.fileName,contentType:file.contentType,sizeBytes:file.sizeBytes,createdAt:at()});
  }
 }
 const own=(ticketId:string)=>{
  const t=state.tickets.get(ticketId);
  if(!t||t.reporterUserId!==WRITER.userId||t.status==='draft')throw new Error(`Not the writer's submitted ticket: ${ticketId}`);
  return t;
 };
 const onDesk=(ticketId:string)=>{
  const t=state.tickets.get(ticketId);
  if(!t||t.status==='draft'||t.companyId!==COMPANY)throw new Error(`Not on the desk: ${ticketId}`);
  return t;
 };
 const go=(path:string,toast:string)=>({navigate:`${path}${path.includes('?')?'&':'?'}toast=${encodeURIComponent(toast)}`});
 const posted=(action:string,run:(data:FormData)=>Promise<{navigate:string}>)=>vi.fn(async(data:FormData)=>{state.posts.push({action,data});return run(data);});

 /** A ticket the writer submitted: New, under the next Ticket ID. */
 function seed(subject='Fictional leave balance shows zero'):SupportTicketDetail{
  const t=blank();
  t.status='new';t.ticketNo=nextNumber();t.category='leave';t.moduleCode='leave';t.subject=subject;
  t.description='Fictional: my annual leave balance shows 0 days since Monday.';t.submittedAt=at();
  event(t,'submitted','writer','draft','new');
  state.tickets.set(t.id,t);
  return t;
 }
 function reset(){
  Object.assign(state,{moduleOn:true,session:WRITER,serial:0,numbers:0,clock:0,lastRead:null,deskCompanies:[COMPANY]});
  state.tickets.clear();state.staged.clear();state.reads.length=0;state.posts.length=0;
 }

 const listRow=(t:SupportTicketDetail)=>({id:t.id,ticketNo:t.ticketNo,subject:t.subject,companyId:t.companyId,companyName:t.companyName,
  category:t.category,moduleCode:t.moduleCode,priority:t.priority,status:t.status,assigneeName:t.assigneeName,submittedAt:t.submittedAt,
  updatedAt:t.updatedAt,createdAt:t.createdAt});
 const pageOf=<R,>(rows:R[])=>({rows,total:{count:rows.length,capped:false},hasPrev:false,hasNext:false,anchorFound:true,sort:'updated' as const});
 // The database's answer for the signed-in login: only the desk login holds the permission, for deskCompanies.
 const answers=(s:{userId:string})=>s.userId===DESK.userId?state.deskCompanies:[];
 const service={
  supportDeskCompanyIds:async(s:{userId:string})=>{state.reads.push('deskScope');return [...answers(s)];},
  supportTicketCompanyChoices:async()=>{state.reads.push('companies');return [{id:COMPANY,name:'Fictional Trading Sdn Bhd'}];},
  listMySupportTickets:async(s:{userId:string})=>{
   state.reads.push('mine');
   return pageOf([...state.tickets.values()].filter((t)=>t.reporterUserId===s.userId).map(listRow));
  },
  listDeskSupportTickets:async(_s:unknown,companies:readonly string[])=>{
   state.reads.push('desk');
   const rows=[...state.tickets.values()].filter((t)=>t.status!=='draft'&&companies.includes(t.companyId));
   const {WAITING_FOR_DESK_STATUSES}=await model();
   return {...pageOf(rows.map(listRow)),newCount:{count:rows.filter((t)=>t.status==='new').length,capped:false},
    waitingCount:{count:rows.filter((t)=>(WAITING_FOR_DESK_STATUSES as readonly string[]).includes(t.status)).length,capped:false}};
  },
  // On purpose the WHOLE record, internal notes and desk-only history included: the real writer read never carries
  // them (support-tickets-db.test.ts), and the writer's page must not draw them even if one ever did.
  readSupportTicket:async(s:{userId:string},ticketId:string)=>{
   state.reads.push('ticket');
   const t=state.tickets.get(ticketId);
   state.lastRead=t&&t.reporterUserId===s.userId?copy(t):null;
   return state.lastRead;
  },
  readSupportTicketForDesk:async(s:{userId:string},companies:readonly string[]|null,ticketId:string)=>{
   state.reads.push('deskTicket');
   const t=state.tickets.get(ticketId);
   return t&&t.status!=='draft'&&answers(s).includes(t.companyId)&&(companies===null||companies.includes(t.companyId))
    ?{ticket:copy(t),assignees:[{userId:DESK.userId,name:nameOf('desk')}],feedbackOpen:false}:null;
  },
 };

 const writerActions={
  saveSupportTicketAction:posted('saveSupportTicketAction',async(data)=>{
   const draftId=text(data,'draftId');
   const t=draftId?state.tickets.get(draftId):blank();
   if(!t||t.status!=='draft'||t.reporterUserId!==WRITER.userId)throw new Error('Not the writer\'s draft');
   Object.assign(t,{companyId:text(data,'companyId'),category:text(data,'category'),moduleCode:text(data,'moduleCode'),
    priority:text(data,'priority'),page:text(data,'page')||null,subject:text(data,'subject'),description:text(data,'description'),
    affectedEmployeeCode:text(data,'affectedEmployeeCode')||null});
   state.tickets.set(t.id,t);
   if(text(data,'intent')==='draft'){
    t.draftUploads=uploads(data).map((staged)=>{const file=state.staged.get(staged);if(!file)throw new Error('Unknown staged file');return file;});
    t.updatedAt=at();
    return go(`/support/tickets/new?draft=${t.id}`,'Draft saved.');
   }
   if(!t.subject||!t.description)throw new Error('Submit needs a subject and a description');
   await move(t,'writer','new','submitted');
   t.ticketNo=nextNumber();t.submittedAt=at();t.draftUploads=[];
   attach(t,uploads(data),null,'submission');
   return go(`/support/tickets/${t.id}`,`Ticket ${t.ticketNo} submitted.`);
  }),
  deleteSupportTicketDraftAction:posted('deleteSupportTicketDraftAction',async(data)=>{
   const t=state.tickets.get(text(data,'draftId'));
   if(!t||t.status!=='draft')throw new Error('Only a draft is deleted');
   state.tickets.delete(t.id);
   return go('/support/tickets','Draft deleted.');
  }),
  replySupportTicketAction:posted('replySupportTicketAction',async(data)=>{
   const t=own(text(data,'ticketId'));
   const {ACTIVE_STATUSES}=await model();
   if(!(ACTIVE_STATUSES as readonly string[]).includes(t.status))throw new Error(`No reply while ${t.status}`);
   attach(t,uploads(data),message(t,'reply','writer',text(data,'body')),'reply');
   event(t,'replied','writer');
   if(t.status==='pending_user')await move(t,'writer','open');
   return go(`/support/tickets/${t.id}`,'Reply sent.');
  }),
  confirmSupportTicketAction:posted('confirmSupportTicketAction',async(data)=>{
   const t=own(text(data,'ticketId'));
   if(text(data,'comment'))message(t,'reply','writer',text(data,'comment'));
   if(text(data,'answer')==='yes'){await move(t,'writer','closed','confirmed');t.closedAt=at();t.closeReason='confirmed';}
   else{await move(t,'writer','reopened','reopened');t.reopenCount+=1;}
   return go(`/support/tickets/${t.id}`,'Answer recorded.');
  }),
 };

 const deskActions={
  deskMessageSupportTicketAction:posted('deskMessageSupportTicketAction',async(data)=>{
   const t=onDesk(text(data,'ticketId'));
   const kind:SupportTicketMessageKind=text(data,'kind')==='internal_note'?'internal_note':'reply';
   attach(t,uploads(data),message(t,kind,'desk',text(data,'body')),kind);
   if(kind==='internal_note')event(t,'note_added','desk',null,null,'desk');
   else{
    event(t,'replied','desk');
    const {ACTIVE_STATUSES}=await model();
    if(text(data,'requestInfo')==='1'&&(ACTIVE_STATUSES as readonly string[]).includes(t.status)&&t.status!=='pending_user')await move(t,'desk','pending_user');
   }
   return go(`/support/desk/${t.id}`,kind==='internal_note'?'Internal note added.':'Reply sent.');
  }),
  deskResolveSupportTicketAction:posted('deskResolveSupportTicketAction',async(data)=>{
   const t=onDesk(text(data,'ticketId'));
   const summary=text(data,'resolutionSummary');
   if(!summary)throw new Error('Resolve needs a summary');
   await move(t,'desk','resolved','resolved');
   t.resolutionSummary=summary;t.rootCause=text(data,'rootCause')||null;t.correctiveAction=text(data,'correctiveAction')||null;t.resolvedAt=at();
   return go(`/support/desk/${t.id}`,'Ticket resolved.');
  }),
  deskCloseOrReopenSupportTicketAction:posted('deskCloseOrReopenSupportTicketAction',async(data)=>{
   const t=onDesk(text(data,'ticketId'));
   if(text(data,'to')==='reopened'){await move(t,'desk','reopened','reopened');t.reopenCount+=1;t.closedAt=null;t.closeReason=null;}
   else{await move(t,'desk','closed','closed');t.closedAt=at();t.closeReason='desk';}
   return go(`/support/desk/${t.id}`,'Ticket updated.');
  }),
  deskUpdateSupportTicketAction:vi.fn(),
  deskCopySupportTicketToFeedbackAction:vi.fn(),
 };
 return {COMPANY,WRITER,DESK,state,seed,reset,service,writerActions,deskActions};
});

vi.mock('next/navigation',()=>({
 usePathname:()=>'/',useSearchParams:()=>new URLSearchParams(),useRouter:()=>router,
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error('NEXT_REDIRECT'),{url});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{notFound:true});}),
}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator}=await import('next-intl');
 const {enWithAiCentre}=await import('./helpers/ai-centre-messages');
 return {getTranslations:async(namespace?:string)=>createTranslator({locale:'en',messages:enWithAiCentre as never,namespace:namespace as never,
  onError:(error:unknown)=>{throw error;}})};
});
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn(),message:vi.fn(),info:vi.fn()}}));
vi.mock('../lib/session',()=>({getSession:async()=>fake.state.session,getBrowserCommandSession:async()=>fake.state.session}));
vi.mock('../core/entitlements',()=>({
 isModuleEnabled:(_ctx:unknown,code:string)=>code!=='support_tickets'||fake.state.moduleOn,
 isModuleEnabledOrFalse:(_ctx:unknown,code:string)=>code!=='support_tickets'||fake.state.moduleOn,
}));
vi.mock('../lib/scope',()=>({
 scopedSession:async()=>({s:fake.state.session,scopeIds:[fake.COMPANY],allowedCompanyIds:[fake.COMPANY]}),
 scopedAdmin:async()=>({s:fake.state.session,scopeIds:[fake.COMPANY],allowedCompanyIds:[fake.COMPANY]}),
 getScopeIds:async(allowed:string[])=>allowed,
}));
vi.mock('../components/pager',()=>({Pager:()=>null}));
vi.mock('../packs/support-tickets/service',()=>fake.service);
vi.mock('../app/support/tickets/actions',()=>fake.writerActions);
vi.mock('../app/support/desk/actions',()=>fake.deskActions);
vi.mock('../components/user-menu',()=>({UserMenu:()=>null}));
vi.mock('../app/delegations/actions',()=>({loadDelegationContextAction:vi.fn()}));
vi.mock('../components/delegation-manager',()=>({DelegationManager:()=>null}));

import MyTicketsPage from '../app/support/tickets/page';
import SubmitTicketPage from '../app/support/tickets/new/page';
import MyTicketPage from '../app/support/tickets/[id]/page';
import SupportDeskPage from '../app/support/desk/page';
import SupportDeskTicketPage from '../app/support/desk/[id]/page';
import {Sidebar} from '../components/sidebar';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';

const S=messages.supportTickets;
const uploadsRoute=vi.fn(async(_url:string,init?:RequestInit)=>{
 if(init?.method!=='POST')return {ok:true,status:204,json:async()=>({})};
 const file=(init.body as FormData).get('file') as File;
 const staged={id:`00000000-0000-4000-9000-${String(++fake.state.serial).padStart(12,'0')}`,fileName:file.name,contentType:file.type,sizeBytes:file.size};
 fake.state.staged.set(staged.id,staged);
 return {ok:true,status:201,json:async()=>staged};
});
beforeEach(()=>{fake.reset();router.push.mockReset();uploadsRoute.mockClear();vi.stubGlobal('fetch',uploadsRoute);});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

function el<E extends Element=HTMLElement>(selector:string,scope:ParentNode=document):E{
 const found=scope.querySelector<E>(selector);
 if(!found)throw new Error(`Nothing on the screen matches ${selector}`);
 return found;
}
const type=(scope:ParentNode,selector:string,value:string)=>{fireEvent.change(el(selector,scope),{target:{value}});};
const statusShown=()=>el('[data-ticket-no]').nextElementSibling?.textContent;
const sent=()=>{const last=fake.state.posts.at(-1);if(!last)throw new Error('Nothing was posted');return last;};

function serverPage(path:string):Promise<ReactNode>{
 const url=new URL(path,'http://desk.test');
 const searchParams=Promise.resolve(Object.fromEntries(url.searchParams) as Record<string,string>);
 if(url.pathname==='/support/tickets')return MyTicketsPage({searchParams});
 if(url.pathname==='/support/tickets/new')return SubmitTicketPage({searchParams});
 if(url.pathname==='/support/desk')return SupportDeskPage({searchParams});
 const mine=/^\/support\/tickets\/([^/]+)$/.exec(url.pathname);
 if(mine)return MyTicketPage({params:Promise.resolve({id:mine[1]})});
 const desk=/^\/support\/desk\/([^/]+)$/.exec(url.pathname);
 if(desk)return SupportDeskTicketPage({params:Promise.resolve({id:desk[1]})});
 throw new Error(`No page for ${path}`);
}
/** Open a page as the writer or the HR administrator, as the browser would after a navigation. */
async function open(path:string,who:'writer'|'desk'){
 cleanup();
 fake.state.session=who==='writer'?fake.WRITER:fake.DESK;
 const tree=await resolveServerTree(await serverPage(path));
 return render(<NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">{tree}</NextIntlClientProvider>);
}
/** What a page refused with (a redirect address), or the test fails. */
async function refused(path:string,who:'writer'|'desk'){
 const error=await open(path,who).then(()=>null,(caught:unknown)=>caught);
 if(!error)throw new Error(`${path} rendered instead of refusing`);
 return error as {url?:string;notFound?:boolean};
}
/** Press a form's button; returns where the form then navigated. */
async function press(button:Element){
 router.push.mockClear();
 await act(async()=>{fireEvent.click(button);});
 await waitFor(()=>expect(router.push).toHaveBeenCalledTimes(1));
 return String(router.push.mock.calls[0][0]);
}
/** Choose a file in the form's picker; returns the staged id the form will post. */
async function attachFile(form:ParentNode,fileName:string){
 const input=el<HTMLInputElement>('[data-support-ticket-file-input]',form);
 const file=new File([`%PDF-1.7 ${fileName}`],fileName,{type:'application/pdf'});
 await act(async()=>{fireEvent.change(input,{target:{files:[file]}});});
 await waitFor(()=>expect(el('[data-support-ticket-files]',form)).toHaveTextContent(fileName));
 const staged=[...form.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="uploadIds"]')].map((input)=>input.value);
 expect(staged).toHaveLength(1);
 return staged[0];
}

describe('Support Tickets journeys (773bab8f)',()=>{
 it('submits a ticket with a file: it opens under its Ticket ID with the file as a download, and the desk counts it as New',async()=>{
  await open('/support/tickets/new','writer');
  const form=el('[data-support-ticket-form]');
  expect(choiceValue('companyId',form)).toBe(fake.COMPANY);
  pickOption('category',S.category.payroll,form);
  pickOption('moduleCode',S.module.payroll,form);
  type(form,'input[name="subject"]','Fictional payslip shows the wrong month');
  type(form,'textarea[name="description"]','Fictional: the November payslip for FX-001 shows October.');
  const staged=await attachFile(form,'fictional-payslip.pdf');
  expect(uploadsRoute).toHaveBeenCalledWith('/support/uploads',expect.objectContaining({method:'POST'}));

  const went=await press(el('[data-ticket-submit]',form));
  const post=sent();
  expect(post.action).toBe('saveSupportTicketAction');
  expect(post.data.get(ACTION_NAVIGATION_FIELD)).toBe('client');
  expect(post.data.get('intent')).toBe('submit');
  expect(post.data.getAll('uploadIds')).toEqual([staged]);
  expect(['companyId','category','moduleCode','priority'].map((key)=>post.data.get(key))).toEqual([fake.COMPANY,'payroll','payroll','normal']);
  const [ticket]=[...fake.state.tickets.values()];
  expect(went).toBe(`/support/tickets/${ticket.id}`);

  await open(went,'writer');
  expect(el('[data-ticket-no]')).toHaveTextContent('TKT-2026-000001');
  expect(statusShown()).toBe(S.status.new);
  expect(el('[data-ticket-subject]')).toHaveTextContent('Fictional payslip shows the wrong month');
  const file=el('[data-ticket-file="fictional-payslip.pdf"]');
  expect(file).toHaveAttribute('href',`/support/attachments/${ticket.attachments[0].id}`);
  expect(file).toHaveAttribute('download');

  await open('/support/tickets','writer');
  expect(el('[data-ticket-row="TKT-2026-000001"]')).toHaveTextContent('Fictional payslip shows the wrong month');
  await open('/support/desk','desk');
  expect(el('[data-desk-counter="new"] .text-2xl')).toHaveTextContent(/^1$/);
  expect(el(`[data-support-ticket-table="desk"] a[href="/support/desk/${ticket.id}"]`)).toHaveTextContent('TKT-2026-000001');
 });

 it('runs the reply loop: the desk asks for information, the writer is told and answers, and the desk sees the answer',async()=>{
  const ticket=fake.seed();
  await open(`/support/desk/${ticket.id}`,'desk');
  let form=el('[data-desk-message-form]');
  type(form,'textarea[name="body"]','Fictional question: since which date does the balance show zero?');
  fireEvent.click(el('input[name="requestInfo"]',form));
  expect(await press(el('[data-desk-send]',form))).toBe(`/support/desk/${ticket.id}`);
  expect([sent().data.get('kind'),sent().data.get('requestInfo')]).toEqual(['reply','1']);

  await open(`/support/tickets/${ticket.id}`,'writer');
  expect(statusShown()).toBe(S.status.pending_user);
  expect(el('[data-ticket-message="reply"]')).toHaveTextContent('Fictional question: since which date does the balance show zero?');
  form=el('[data-ticket-reply-form]');
  expect(form).toHaveTextContent(S.reply.answerRequest);
  type(form,'textarea[name="body"]','Fictional answer: since Monday 14 December.');
  expect(await press(el('[data-ticket-reply]',form))).toBe(`/support/tickets/${ticket.id}`);

  await open(`/support/desk/${ticket.id}`,'desk');
  expect(statusShown()).toBe(S.status.open);
  expect([...document.querySelectorAll('[data-ticket-message="reply"] p')].map((p)=>p.textContent))
   .toEqual(['Fictional question: since which date does the balance show zero?','Fictional answer: since Monday 14 December.']);
 });

 it('draws an internal note and its file on the desk only: the writer\'s page drops them even when its read carries them',async()=>{
  const ticket=fake.seed();
  const note='Fictional desk-only note: the leave entitlement job failed for this company.';
  await open(`/support/desk/${ticket.id}`,'desk');
  let form=el('[data-desk-message-form]');
  fireEvent.click(el('[data-desk-note-kind]',form));
  type(form,'textarea[name="body"]',note);
  const staged=await attachFile(form,'fictional-job-log.pdf');
  await press(el('[data-desk-send]',form));
  expect(sent().data.get('kind')).toBe('internal_note');
  expect(sent().data.getAll('uploadIds')).toEqual([staged]);
  await open(`/support/desk/${ticket.id}`,'desk');
  form=el('[data-desk-message-form]');
  type(form,'textarea[name="body"]','Fictional reply: we are re-running the leave entitlement.');
  await press(el('[data-desk-send]',form));

  await open(`/support/desk/${ticket.id}`,'desk');
  const shownNote=el('[data-ticket-message="internal_note"]');
  expect(shownNote).toHaveTextContent(S.detail.internalNote);
  expect(shownNote).toHaveTextContent(note);
  const noteFile=el<HTMLAnchorElement>('[data-ticket-file="fictional-job-log.pdf"]',shownNote);
  expect(el('[data-ticket-event="note_added"]')).toHaveTextContent(S.detail.deskOnly);

  await open(`/support/tickets/${ticket.id}`,'writer');
  expect(fake.state.lastRead?.messages.map((m)=>m.kind)).toEqual(['internal_note','reply']);
  expect(document.querySelector('[data-ticket-message="internal_note"]')).toBeNull();
  expect(document.querySelector(`a[href="${noteFile.getAttribute('href')}"]`)).toBeNull();
  expect(document.querySelector('[data-ticket-event="note_added"]')).toBeNull();
  for(const hidden of [note,'fictional-job-log.pdf',S.detail.internalNote,S.event.note_added,S.detail.deskOnly])expect(document.body).not.toHaveTextContent(hidden);
  // Not a blank page: what the writer may see is there.
  expect(el('[data-ticket-message="reply"]')).toHaveTextContent('Fictional reply: we are re-running the leave entitlement.');
  expect(el('[data-ticket-event="replied"]')).toHaveTextContent(S.event.replied);
 });

 it('resolve → confirm: No reopens under the same Ticket ID, Yes closes, and the desk reopens a closed ticket under it too',async()=>{
  const ticket=fake.seed();
  const resolve=async(summary:string)=>{
   await open(`/support/desk/${ticket.id}`,'desk');
   const form=el('[data-desk-resolve-form]');
   type(form,'textarea[name="resolutionSummary"]',summary);
   expect(await press(el('[data-desk-resolve]',form))).toBe(`/support/desk/${ticket.id}`);
  };
  await resolve('Fictional fix: the leave entitlement job was re-run.');
  await open(`/support/tickets/${ticket.id}`,'writer');
  expect(statusShown()).toBe(S.status.resolved);
  expect(el('[data-ticket-resolution]')).toHaveTextContent('Fictional fix: the leave entitlement job was re-run.');
  expect(document.querySelector('[data-ticket-reply-form]')).toBeNull();
  let confirm=el('[data-ticket-confirm]');
  expect(confirm).toHaveTextContent(S.confirm.title);
  type(confirm,'textarea[name="comment"]','Fictional: the balance still shows zero.');
  expect(await press(el('[data-ticket-confirm-no]',confirm))).toBe(`/support/tickets/${ticket.id}`);
  expect([sent().data.get('answer'),sent().data.get('comment')]).toEqual(['no','Fictional: the balance still shows zero.']);

  await open(`/support/tickets/${ticket.id}`,'writer');
  expect(el('[data-ticket-no]')).toHaveTextContent('TKT-2026-000001');
  expect(statusShown()).toBe(S.status.reopened);
  expect(el('[data-support-ticket-details]')).toHaveTextContent('Reopened 1 time');
  expect(document.querySelector('[data-ticket-confirm]')).toBeNull();
  expect(document.querySelector('[data-ticket-reply-form]')).not.toBeNull();

  await resolve('Fictional fix: the balance was recalculated.');
  await open(`/support/tickets/${ticket.id}`,'writer');
  confirm=el('[data-ticket-confirm]');
  expect(await press(el('[data-ticket-confirm-yes]',confirm))).toBe(`/support/tickets/${ticket.id}`);
  expect(sent().data.get('answer')).toBe('yes');
  await open(`/support/tickets/${ticket.id}`,'writer');
  expect(statusShown()).toBe(S.status.closed);
  expect(el('[data-support-ticket-details]')).toHaveTextContent(S.closeReason.confirmed);
  expect(document.body).toHaveTextContent(S.detail.closedNote);
  expect(document.querySelector('[data-ticket-confirm]')).toBeNull();
  expect(document.querySelector('[data-ticket-reply-form]')).toBeNull();

  await open(`/support/desk/${ticket.id}`,'desk');
  expect(document.querySelector('[data-desk-message-form]')).toBeNull();
  expect(document.querySelector('[data-desk-resolve-form]')).toBeNull();
  expect(document.querySelector('[data-desk-close]')).toBeNull();
  expect(await press(el('[data-desk-reopen]'))).toBe(`/support/desk/${ticket.id}`);
  await open(`/support/tickets/${ticket.id}`,'writer');
  expect(el('[data-ticket-no]')).toHaveTextContent('TKT-2026-000001');
  expect(statusShown()).toBe(S.status.reopened);
  expect(el('[data-support-ticket-details]')).toHaveTextContent('Reopened 2 times');
  expect([fake.state.tickets.size,fake.state.numbers]).toEqual([1,1]);
 });

 it('keeps a draft the writer\'s own: no Ticket ID, listed as a Draft, opened back in the form and deletable',async()=>{
  await open('/support/tickets/new','writer');
  const form=el('[data-support-ticket-form]');
  pickOption('category',S.category.how_to,form);
  pickOption('moduleCode',S.module.leave,form);
  type(form,'input[name="subject"]','Fictional draft: how do I apply for half-day leave?');
  type(form,'textarea[name="description"]','Fictional: I cannot find the half-day option.');
  const save=el('[data-ticket-save-draft]',form);
  expect(save).toHaveAttribute('formnovalidate');
  const went=await press(save);
  expect(sent().data.get('intent')).toBe('draft');
  const [draft]=[...fake.state.tickets.values()];
  expect(went).toBe(`/support/tickets/new?draft=${draft.id}`);
  expect([draft.status,draft.ticketNo,fake.state.numbers]).toEqual(['draft',null,0]);

  await open('/support/tickets','writer');
  const row=el('[data-ticket-row="draft"]');
  expect(row).toHaveTextContent(S.status.draft);
  expect(row).not.toHaveTextContent('TKT-');
  expect(el('a',row)).toHaveAttribute('href',`/support/tickets/new?draft=${draft.id}`);
  expect((await refused(`/support/tickets/${draft.id}`,'writer')).url).toBe(`/support/tickets/new?draft=${draft.id}`);

  await open(went,'writer');
  expect(el('[data-support-ticket-form] input[name="subject"]')).toHaveValue('Fictional draft: how do I apply for half-day leave?');
  expect(el('input[type="hidden"][name="draftId"]')).toHaveValue(draft.id);
  expect(await press(el('[data-ticket-delete-draft]'))).toBe('/support/tickets');
  expect(sent().data.get('draftId')).toBe(draft.id);
  expect(fake.state.tickets.size).toBe(0);
  await open('/support/tickets','writer');
  expect(document.body).toHaveTextContent(S.list.empty);
 });

 // Board 132ddc4b — the desk follows "Answer support tickets", not the role name: taken away, the HR administrator is sent
 // home from the queue and finds no ticket; the menu row follows the shell's supportDeskAccess fact.
 it('the Support Desk follows the answer permission: revoked, the queue sends home and the ticket is not found',async()=>{
  const ticket=fake.seed();
  await open('/support/desk','desk');
  expect(el(`[data-support-ticket-table="desk"] a[href="/support/desk/${ticket.id}"]`)).toHaveTextContent('TKT-2026-000001');
  fake.state.deskCompanies=[];fake.state.reads.length=0;
  expect((await refused('/support/desk','desk')).url).toBe('/');
  expect(fake.state.reads).toEqual(['deskScope']);
  expect((await refused(`/support/desk/${ticket.id}`,'desk')).notFound).toBe(true);
  // The writer never answers, even when the database would list a company for someone else.
  fake.state.deskCompanies=[fake.COMPANY];
  expect((await refused(`/support/desk/${ticket.id}`,'writer')).notFound).toBe(true);
  const menu=(facts:{isAdmin:boolean;supportDeskAccess?:boolean})=>{
   cleanup();
   render(<NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur"><Sidebar {...facts} enabledModules={['employees','support_tickets']} defaultCollapsed={false}/></NextIntlClientProvider>);
   fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-controls="nav-flyout-supportTickets"]')!);
   return [...screen.getByRole('navigation',{name:messages.nav.supportTickets}).querySelectorAll('a[href]')].map((a)=>a.getAttribute('href'));
  };
  expect(menu({isAdmin:true,supportDeskAccess:false})).toEqual(['/support/tickets','/support/tickets/new']);
  expect(menu({isAdmin:false,supportDeskAccess:true})).toEqual(['/support/tickets','/support/tickets/new','/support/desk']);
 });

 it('module off: nobody has the Support Tickets menu, and every page refuses before it reads anything',async()=>{
  const ON=['employees','leave','support_tickets'],OFF=['employees','leave'];
  const menu=(isAdmin:boolean,enabledModules:string[])=>{
   cleanup();
   render(<NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur"><Sidebar isAdmin={isAdmin} enabledModules={enabledModules} defaultCollapsed={false}/></NextIntlClientProvider>);
   const trigger=document.querySelector<HTMLButtonElement>('button[aria-controls="nav-flyout-supportTickets"]');
   if(!trigger)return null;
   fireEvent.click(trigger);
   return [...screen.getByRole('navigation',{name:messages.nav.supportTickets}).querySelectorAll('a[href]')].map((a)=>a.getAttribute('href'));
  };
  expect(menu(false,ON)).toEqual(['/support/tickets','/support/tickets/new']);
  expect(menu(true,ON)).toEqual(['/support/tickets','/support/tickets/new','/support/desk']);
  for(const isAdmin of [false,true]){
   expect(menu(isAdmin,OFF)).toBeNull();
   expect(document.querySelector('a[href^="/support/"]')).toBeNull();
   // Discriminating, not a blank rail: the Home rows beside it still render.
   expect(document.querySelector('a[href="/feedback"]')).not.toBeNull();
  }

  const ticket=fake.seed();
  fake.state.moduleOn=false;
  for(const [path,who] of [['/support/tickets','writer'],['/support/tickets/new','writer'],[`/support/tickets/${ticket.id}`,'writer'],
   ['/support/desk','desk'],[`/support/desk/${ticket.id}`,'desk']] as const){
   expect((await refused(path,who)).url,path).toBe('/?moduleUnavailable=support_tickets');
  }
  expect(fake.state.reads).toEqual([]);
 });
});
