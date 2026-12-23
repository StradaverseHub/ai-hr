/** AI-native S5 (S5 design §4) — one Noveri conversation turn as a stream, served by
 * app/api/assistant/turn-stream/route.ts, and the turn records the chat command and the stream share.
 *
 * A POST Route Handler, not a server action: Next runs server actions one at a time per client, so a long turn would
 * hold Confirm and every other action on the page. The browser reads the response with fetch and a stream reader.
 *
 * Before anything streams: the same origin, a bounded JSON body, the signed-in session (lib/session.ts), the
 * conversation scope and the tenant's conversation route. Any refusal here answers with a status and no body, and the
 * browser asks again through the old action (app/assistant/launcher-actions.ts askFromLauncherAction), which is
 * unchanged: a closed route (409) is the closed grammar, as before. Once the stream starts it carries, as Server-Sent
 * Events: a 1 KB comment first (Safari holds the first 1,024 bytes), `progress` (a spec key, never text), `text`
 * (released reply text, grouped about every 50 ms), `retract`, `error` (a closed code), `done` (the sealed card, the
 * continuation, the display id and the stored chat id) and a comment every 10 s to keep proxies from closing it.
 * More than 64 KB waiting for a slow reader, an aborted request or a cancelled stream counts as the person gone: the
 * call in flight still finishes, nothing further runs, and the turn is not stored in the chat. The request's own abort
 * signal is read wherever that is decided, so a person who left during the checks above (the browser has already
 * fallen back to the chat action) starts no turn at all. A reply that did not stream as it is (a fixed or fallback
 * reply, a routed turn's contact route, the crisis safe message) is sent whole as text before the card, so the person
 * has it even when the card cannot be rendered. The chat is stored after the last word is sent and before `done`; a
 * gap is learned from after it.
 *
 * AI-native P2-8: the app's Ask screen runs the same turn here (askFromMobile, below), answered as one JSON body by its
 * mobile route (app/api/mobile/v2/ask), so the wiring keeps its importers (test/teras-wiring-boundary.test.ts).
 *
 * AI-native P4-4: Run on a saved ask of an own team (app/control-tower/teams/actions.ts) runs the same turn here too
 * (askFromSavedAsk, below), for the same reason. */
import {randomUUID} from 'node:crypto';
import {getLocale} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {isSameOriginBrowserRequest} from '@/lib/request-origin';
import type {SessionContext} from '@/db/client';
import type {ConversationRoute} from '@/core/teras-wiring/switch';
import type {ConversationErrorCode,ConversationStream,ConversationTurn} from '@/core/teras-wiring/turn';
import {allowedCompanies} from '@/core/read';
import {assistantBrowserConversationScope} from './conversation-scope';

const MAX_BODY_BYTES=256*1024,MAX_QUESTION_CHARS=2000,GROUP_MS=50,KEEP_ALIVE_MS=10_000,MAX_QUEUED_BYTES=64*1024;
const PAD=': '+' '.repeat(1024)+'\n\n';
const HEADERS={'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'};

/** A failure the turn did not classify, logged by kind only: never the question, the reply or provider text. */
export const unclassifiedFailure=(error:unknown)=>{const code=(error as {code?:unknown}|null)?.code;
 return {name:error instanceof Error?error.name:typeof error,code:typeof code==='string'&&/^[A-Z0-9_]{1,40}$/.test(code)?code:null,supportId:randomUUID()};};

/** A continuation of a stored chat its owner has deleted (a stale client, such as the side panel, still holding it) is
 * dropped, so the turn starts a new conversation and so a new chat id; the deleted chat's words are not sent on. The
 * store refuses the deleted id in any case (core/teras-chats.ts tombstones). Anything the check cannot read is left to
 * the turn's own verification, which refuses a bad continuation. */
export async function withoutDeletedChat(session:SessionContext,continuation:unknown):Promise<unknown>{
 if(continuation===undefined)return undefined;
 try{
  const [{verifyConversationContinuation},{isDeletedOwnChat}]=await Promise.all([import('@/core/teras-wiring/history'),import('@/core/teras-chats')]);
  const {conversationId}=verifyConversationContinuation(session,continuation);
  return await isDeletedOwnChat(session,conversationId)?undefined:continuation;
 }catch{return continuation;}
}

/** AI Centre issue 8: the answered turn joins the caller's stored chat, keyed by the conversation it ran under, so the
 * panel and Ask continue one chat. A routed or refused turn (a sensitive topic, a crisis, a workplace-harms request)
 * stores no words, only that it happened. Storage never changes the reply: when it is unavailable the person still
 * gets the answer, without a chat to reopen, and the failure is logged by kind only. */
export async function storeTurn(session:SessionContext,input:{question:string;conversationScope:string;companyId:string;turn:ConversationTurn}):Promise<string|null>{
 const turn=input.turn;
 try{
  const {recordChatTurn}=await import('@/core/teras-chats');
  return await recordChatTurn(session,{conversationId:turn.trace.conversationId,conversationScope:input.conversationScope,companyId:input.companyId,
   question:input.question,reply:turn.reply,modelRows:turn.modelTurn.map(row=>({role:row.role,content:row.content})),withheld:turn.sensitive||turn.refused});
 }catch(error){console.error('[noveri conversation turn] chat not stored',unclassifiedFailure(error));return null;}
}

/** AI v2 Phase 2 P2-6: a turn AI Centre could not answer or do joins the company's gap backlog under its intent
 * (core/learning/signals.ts recordGapFromTurn). Its words are never stored, and nothing an administrator reads links the gap
 * to the person who asked (AI v2 Phase 2 hardening). A routed or refused turn is never a gap and stores nothing; neither does
 * a turn that answered. Learning never changes the reply: a failure is logged by kind only. */
export async function learnFromTurn(session:SessionContext,input:{question:string;companyId:string;turn:ConversationTurn;
 /** AI-native P2-8: the app's language, for a turn asked from the phone; the web's turns use the request's own. */
 locale?:string}):Promise<void>{
 try{
  // Classified first, with no database and no model: only a gap goes further.
  const {gapKindOf,gapTurnOf}=await import('@/core/learning/gaps');
  const turn=gapTurnOf(input.turn);
  if(!gapKindOf(turn))return;
  const [{recordGapFromTurn},locale]=await Promise.all([import('@/core/learning/signals'),input.locale??getLocale()]);
  await recordGapFromTurn(session,{turnId:input.turn.turnId,turn,question:input.question,companyId:input.companyId,locale});
 }catch(error){console.error('[noveri conversation turn] gap not recorded',unclassifiedFailure(error));}
}

/** AI-native P2-8, Ask on mobile (owner D5, 22 December 2026: "web first, then the mobile Ask screen in the next slice,
 * using the same server turn"). The app's Ask screen (app/api/mobile/v2/ask, through lib/mobile-api/ask-routes.ts) runs
 * this turn: the same conversation switch and permit, the same Ask path (`page` posted with no menu area: the phone has
 * no menu, so find ranks with none), the same contract, disclosure, card rule and error codes. It differs from the
 * streamed turn only where the phone does:
 *  - no old path: a company the setting does not list, an unapproved contract or a closed switch answers `not_available`
 *    before any model call (askPageRoute decides it from the server setting and the review record, as the turn does);
 *  - one answer, not a stream: the turn runs streamed as the web's (the same surface, so the same stop re-check), to a
 *    writer that sends nothing; the phone reads the whole answer as plain JSON;
 *  - a deadline (`deadlineAt`, lib/mobile-api/v2/ask.ts ASK_DEADLINE_MS): the writer counts as gone once it passes or
 *    the app lets go of the request, so the turn stops as the web's stops for a person who left (no further model call
 *    or tool, no chat, no gap; its trace and spend so far are kept), and the phone is answered `took_too_long` at the
 *    deadline without waiting for the model call in flight;
 *  - the chat's company is the web's when no company is picked (assistantBrowserConversationScope without the
 *    company_scope cookie): the first of the caller's companies by id. The phone has no company picker;
 *  - nothing is stored as a chat: the phone keeps the conversation in memory, with its signed continuation only, so no
 *    stored chat can have been deleted under it. A gap is learned from as on the web, in the phone's language. */
export type MobileAskTurn=Readonly<{outcome:'answered';reply:string;changes:ConversationTurn['changes'];privacyNotice:ConversationTurn['privacyNotice'];continuation:string}>
 |Readonly<{outcome:'refused';code:'not_available'|'took_too_long'|ConversationErrorCode}>;
const NOT_AVAILABLE:MobileAskTurn=Object.freeze({outcome:'refused',code:'not_available'});
const TOOK_TOO_LONG:MobileAskTurn=Object.freeze({outcome:'refused',code:'took_too_long'});

/** The chat's company when the Ask path covers it, else null: the server setting, one read of the caller's companies and
 * the review record. No read at all while the setting lists no company. */
async function mobileAskCompany(session:SessionContext):Promise<string|null>{
 const {askPageCompanies,askPageRoute}=await import('@/core/teras-wiring/ask-page');
 if(askPageCompanies().size===0)return null;
 const companyId=(await allowedCompanies(session)).map(company=>company.id).sort()[0];
 return companyId!==undefined&&askPageRoute(companyId,true)==='fixed'?companyId:null;
}

/** Whether Today offers Ask: the Ask path covers the chat's company and the presentation snapshot shows the conversation
 * open to this person (as the paperclip's offer, launcher-actions.ts chatImportOfferedAction). A question still takes
 * its own route, under current authority. */
export async function mobileAskOffered(session:SessionContext):Promise<boolean>{
 if(!(await mobileAskCompany(session)))return false;
 const {conversationHarnessAvailableForPresentation}=await import('@/core/teras-wiring/switch');
 return conversationHarnessAvailableForPresentation(session);
}

/** One question from the app's Ask screen, already trimmed and bounded by the route's contract (the turn checks again).
 * `origin` is when the route started, `deadlineAt` when the answer must be on its way, `signal` the app's request. */
export async function askFromMobile(session:SessionContext,input:Readonly<{question:string;continuation?:string;locale:string;
 origin:number;deadlineAt:number;signal?:AbortSignal}>):Promise<MobileAskTurn>{
 const companyId=await mobileAskCompany(session);
 if(!companyId)return NOT_AVAILABLE;
 const route=await import('@/core/teras-wiring/switch').then(owner=>owner.conversationRoute(session)).catch(():ConversationRoute=>({route:'closed'}));
 if(route.route!=='harness')return NOT_AVAILABLE;
 const {ConversationTurnError,runConversationTurn}=await import('@/core/teras-wiring/turn');
 // The web's writer for a person who left: nothing is sent, and the turn ends after the call in flight.
 const gone=()=>Date.now()>=input.deadlineAt||input.signal?.aborted===true;
 const writer:ConversationStream={origin:input.origin,gone,emit:()=>undefined};
 const settled=runConversationTurn(session,route,{question:input.question,companyId,locale:input.locale,
  ...(input.continuation===undefined?{}:{continuation:input.continuation}),page:{area:null}},writer)
  .then(turn=>({turn}),(error:unknown)=>({error}));
 let timer:ReturnType<typeof setTimeout>|undefined;
 const deadline=new Promise<null>(done=>{timer=setTimeout(()=>done(null),Math.max(0,input.deadlineAt-Date.now()));});
 // Past the deadline the phone is answered at once; the turn finishes its call in flight on its own, and nothing it
 // gives afterwards is shown, stored or learned from.
 const first=await Promise.race([settled,deadline]).finally(()=>clearTimeout(timer));
 if(first===null||gone())return TOOK_TOO_LONG;
 if('error' in first){
  const error=first.error;
  const {AiAllowanceError}=await import('@/lib/ai/types');
  const code=error instanceof ConversationTurnError?error.code:error instanceof AiAllowanceError?'ai_control':'provider_error';
  if(code==='provider_error'&&!(error instanceof ConversationTurnError))console.error('[noveri conversation turn] unclassified failure',unclassifiedFailure(error));
  return Object.freeze({outcome:'refused',code});
 }
 const turn=first.turn;
 // A turn the writer ended (the deadline, or the app let go) is never shown, even when it came back in time.
 if(turn.trace.budgets.timing.disconnected)return TOOK_TOO_LONG;
 // Decided above from the same setting and record: a turn that did not take the fixed tools is never shown on the phone.
 if(turn.askPage!==null)return NOT_AVAILABLE;
 await learnFromTurn(session,{question:input.question,companyId,turn,locale:input.locale});
 return Object.freeze({outcome:'answered',reply:turn.reply,changes:turn.changes,privacyNotice:turn.privacyNotice,continuation:turn.continuation});
}

/** AI-native P4-4, saved asks (owner D2, 22 December 2026: "Build as recommended"). Run on a saved ask of an own team is
 * exactly one Ask turn, as the person who pressed it: the same conversation switch and permit, the same Ask path (`page`
 * with no menu area), the same contract (ask_page_turn_v1), instructions, disclosure, trace, accounting and error codes.
 * The ask's instruction is the question, sent as a typed question is (screened the same way); its chosen tools are never
 * sent as such: they only narrow the turn's tool session to those the person's own catalogue also offers
 * (core/teras-wiring/turn.ts). It differs from the floating chat's turn only where Run does:
 *  - no old path: as on the phone, a company the setting does not list, an unapproved contract or a closed switch answers
 *    `not_available` before any model call (the Teams action has already refused a chat company AIHR_OWN_TEAMS_COMPANIES
 *    does not list);
 *  - none of the ask's tools open to this person answers `no_tools`, with no allowance used and no model call;
 *  - one answer, not a stream, and no continuation: a Run is not a chat, so nothing is stored as a chat and no gap is
 *    learned (the words are the administrator's instruction, not this person's question).
 * `companyId` is the floating chat's company (savedAskChatCompany in app/control-tower/teams/own-teams-scope.ts). */
export type SavedAskTurn=Readonly<{outcome:'answered';turn:ConversationTurn}>
 |Readonly<{outcome:'refused';code:'not_available'|'no_tools'|ConversationErrorCode}>;
const NOT_AVAILABLE_ASK:SavedAskTurn=Object.freeze({outcome:'refused',code:'not_available'});

/** The company Run asks in, or null: the chat's company `chatCompany` gives, when the Ask path covers it (its setting lists
 * it and ask_page_turn_v1 is approved). `chatCompany` is asked only while that setting lists some company, so a page with
 * the Ask path off reads nothing for it. The own-teams setting is the caller's to check. */
export async function savedAskCompany(chatCompany:()=>Promise<string|null>):Promise<string|null>{
 const {askPageCompanies,askPageRoute}=await import('@/core/teras-wiring/ask-page');
 if(askPageCompanies().size===0)return null;
 const companyId=await chatCompany();
 return companyId&&askPageRoute(companyId,true)==='fixed'?companyId:null;
}

export async function askFromSavedAsk(session:SessionContext,input:Readonly<{instruction:string;tools:readonly string[];companyId:string;locale:string}>):Promise<SavedAskTurn>{
 if(!(await savedAskCompany(async()=>input.companyId)))return NOT_AVAILABLE_ASK;
 const route=await import('@/core/teras-wiring/switch').then(owner=>owner.conversationRoute(session)).catch(():ConversationRoute=>({route:'closed'}));
 if(route.route!=='harness')return NOT_AVAILABLE_ASK;
 const {ConversationTurnError,SavedAskRefused,runConversationTurn}=await import('@/core/teras-wiring/turn');
 try{
  const turn=await runConversationTurn(session,route,{question:input.instruction,companyId:input.companyId,locale:input.locale,page:{area:null},tools:[...input.tools]});
  // Decided above from the same setting and record: a turn that did not take the fixed tools is never shown.
  if(turn.askPage!==null)return NOT_AVAILABLE_ASK;
  return Object.freeze({outcome:'answered',turn});
 }catch(error){
  if(error instanceof SavedAskRefused)return Object.freeze({outcome:'refused',code:error.code});
  const {AiAllowanceError}=await import('@/lib/ai/types');
  const code=error instanceof ConversationTurnError?error.code:error instanceof AiAllowanceError?'ai_control':'provider_error';
  if(code==='provider_error'&&!(error instanceof ConversationTurnError))console.error('[noveri conversation turn] unclassified failure',unclassifiedFailure(error));
  return Object.freeze({outcome:'refused',code});
 }
}

/** The posted body, read up to MAX_BODY_BYTES and no further. */
async function boundedJson(request:Request):Promise<unknown>{
 const declared=Number(request.headers.get('content-length')??'0');
 if(!/^application\/json\b/i.test(request.headers.get('content-type')??'')||declared>MAX_BODY_BYTES||!request.body)return null;
 const reader=request.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
  if(size>MAX_BODY_BYTES){await reader.cancel().catch(()=>undefined);return null;}chunks.push(value);}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;}catch{return null;}
}

/** The POST handler. A refusal before the stream answers with a status alone; the browser then uses the old action. */
export async function handleTurnStream(request:Request):Promise<Response>{
 const origin=Date.now();
 if(!isSameOriginBrowserRequest(request))return new Response(null,{status:403});
 const body=await boundedJson(request) as {question?:unknown;previousConversationToken?:unknown;page?:unknown}|null;
 const question=typeof body?.question==='string'?body.question.trim():'';
 const token=body?.previousConversationToken;
 // AI-native P2-7 (D4): the floating chat posts its page's menu area; only a closed key is kept (core/teras-wiring/turn.ts).
 const page=body&&typeof body==='object'&&body.page&&typeof body.page==='object'&&!Array.isArray(body.page)?{area:(body.page as {area?:unknown}).area??null}:undefined;
 if(!body||typeof body!=='object'||!question||question.length>MAX_QUESTION_CHARS||token!==undefined&&typeof token!=='string')return new Response(null,{status:400});
 let session:SessionContext,conversationScope:string,route:ConversationRoute;
 try{
  session=await getBrowserCommandSession();
  conversationScope=await assistantBrowserConversationScope(session);
  route=await import('@/core/teras-wiring/switch').then(owner=>owner.conversationRoute(session)).catch(():ConversationRoute=>({route:'closed'}));
 }catch{return new Response(null,{status:401});}
 if(route.route!=='harness')return new Response(null,{status:409});
 // S5 review: the person left during the checks above. Next does not cancel a stream whose response is already gone, so
 // nothing may start: the browser has fallen back to the chat action, and a turn here would be a second paid turn.
 const aborted=()=>request.signal.aborted;
 if(aborted())return new Response(null,{status:499});
 const harness=route;
 const companyId=(JSON.parse(conversationScope) as unknown[]).find((id):id is string=>typeof id==='string')??'';
 const encoder=new TextEncoder();
 let gone=false,closed=false,pending='',shown=false,delivered='',flushTimer:ReturnType<typeof setTimeout>|null=null,keepAlive:ReturnType<typeof setInterval>|null=null;
 const abandon=()=>{gone=true;},isGone=()=>gone||aborted();
 request.signal.addEventListener('abort',abandon,{once:true});
 const stream=new ReadableStream<Uint8Array>({
  // Not awaited: the stream is readable while the turn runs.
  start(controller){void (async()=>{
   const write=(chunk:string)=>{
    if(closed||isGone())return;
    try{controller.enqueue(encoder.encode(chunk));if((controller.desiredSize??0)<0)gone=true;}catch{gone=true;}
   };
   const send=(name:string,data:unknown)=>write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
   const flush=()=>{if(flushTimer){clearTimeout(flushTimer);flushTimer=null;}if(pending){send('text',{text:pending});pending='';shown=true;}};
   const writer:ConversationStream={origin,gone:isGone,emit:event=>{
    if(event.kind==='text'){pending+=event.text;delivered+=event.text;flushTimer??=setTimeout(flush,GROUP_MS);return;}
    if(event.kind==='retract'){
     // Text not yet written is simply dropped; text the person saw is withdrawn.
     pending='';delivered='';if(flushTimer){clearTimeout(flushTimer);flushTimer=null;}
     if(shown)send('retract',{attempt:event.attempt});shown=false;return;
    }
    flush();send('progress',{key:event.key});
   }};
   write(PAD);
   keepAlive=setInterval(()=>write(': keep-alive\n\n'),KEEP_ALIVE_MS);
   try{
    if(isGone())return;
    const {ConversationTurnError,runConversationTurn}=await import('@/core/teras-wiring/turn');
    try{
     const continuation=await withoutDeletedChat(session,token);
     const turn=await runConversationTurn(session,harness,{question,companyId,locale:await getLocale(),...(continuation===undefined?{}:{continuation}),...(page?{page}:{})},writer);
     flush();
     // A person who left never sees this turn, so it is not stored in the chat; its trace and accounting are kept.
     if(isGone())return;
     // S5 review: the reply as the card shows it, sent whole when it did not stream as it is, so the words (the crisis
     // safe message above all) reach the person even when the card cannot be rendered.
     if(delivered!==turn.reply){if(shown)send('retract',{attempt:0});send('text',{text:turn.reply});shown=true;delivered=turn.reply;}
     const {issueTurnCard,turnCardOf}=await import('@/core/teras-wiring/turn-card');
     const chatId=await storeTurn(session,{question,conversationScope,companyId,turn});
     send('done',{card:issueTurnCard(session,turnCardOf(turn)),continuation:turn.continuation,exchangeId:'teras-'+turn.turnId,...(chatId?{chatId}:{})});
     await learnFromTurn(session,{question,companyId,turn});
    }catch(error){
     const {AiAllowanceError}=await import('@/lib/ai/types');
     const code=error instanceof ConversationTurnError?error.code:error instanceof AiAllowanceError?'ai_control':'provider_error';
     if(code==='provider_error'&&!(error instanceof ConversationTurnError))console.error('[noveri conversation turn] unclassified failure',unclassifiedFailure(error));
     pending='';if(flushTimer){clearTimeout(flushTimer);flushTimer=null;}
     if(shown)send('retract',{attempt:0});
     send('error',{code});
    }
   }finally{
    if(keepAlive)clearInterval(keepAlive);
    request.signal.removeEventListener('abort',abandon);
    if(!closed){closed=true;try{controller.close();}catch{/* already cancelled */}}
   }
  })();},
  cancel(){gone=true;closed=true;if(flushTimer)clearTimeout(flushTimer);if(keepAlive)clearInterval(keepAlive);},
 },new ByteLengthQueuingStrategy({highWaterMark:MAX_QUEUED_BYTES}));
 return new Response(stream,{status:200,headers:HEADERS});
}
