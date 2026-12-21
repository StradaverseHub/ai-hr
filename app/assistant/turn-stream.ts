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
 * gap is learned from after it. */
import {randomUUID} from 'node:crypto';
import {getLocale} from 'next-intl/server';
import {getBrowserCommandSession} from '@/lib/session';
import {isSameOriginBrowserRequest} from '@/lib/request-origin';
import type {SessionContext} from '@/db/client';
import type {ConversationRoute} from '@/core/teras-wiring/switch';
import type {ConversationStream,ConversationTurn} from '@/core/teras-wiring/turn';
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
export async function learnFromTurn(session:SessionContext,input:{question:string;companyId:string;turn:ConversationTurn}):Promise<void>{
 try{
  // Classified first, with no database and no model: only a gap goes further.
  const {gapKindOf,gapTurnOf}=await import('@/core/learning/gaps');
  const turn=gapTurnOf(input.turn);
  if(!gapKindOf(turn))return;
  const [{recordGapFromTurn},locale]=await Promise.all([import('@/core/learning/signals'),getLocale()]);
  await recordGapFromTurn(session,{turnId:input.turn.turnId,turn,question:input.question,companyId:input.companyId,locale});
 }catch(error){console.error('[noveri conversation turn] gap not recorded',unclassifiedFailure(error));}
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
