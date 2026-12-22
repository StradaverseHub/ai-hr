/** AI-native S5 (S5 design §4) — the browser side of a streamed chat turn (app/api/assistant/turn-stream/route.ts).
 *
 * The question is POSTed with fetch and the response read with a stream reader (EventSource only sends GET). While it
 * arrives the caller is shown a view: the latest progress key, the provisional reply text, and whether the text shown
 * was withdrawn. Provisional text is only ever what the server's release rule let through; the card (prepared changes,
 * links, notices) arrives at the end, as `done`, and is rendered by a server action from its sealed card.
 *
 * Outcomes:
 *  - `done`: the card, the continuation, the display id and the stored chat id;
 *  - `unavailable`: the server refused before streaming (any status but 200, such as 409 for the closed grammar), or
 *    the request could not be sent; the caller asks through the unchanged chat action instead;
 *  - `error`: the turn ended with a closed error code (aiCentre.conversation.errors.<code>);
 *  - `dropped`: the stream broke before `done`. There is no resume: the person asks again, and the conversation goes on
 *    from the continuation the caller already holds.
 *
 * AI-native P2-7 (owner decision D4): the floating chat also posts `page`, the menu area of the page it is open on (a
 * closed key from lib/ai/page-menu-area.ts, or null), worked out here from the path. Never the path itself, a record id or
 * anything on the screen. Ask, which has no page, posts none. */

import type {PageMenuArea} from '../../lib/ai/page-menu-area';

export type TurnStreamView=Readonly<{progress:string|null;text:string;retracted:boolean}>;
export type TurnStreamOutcome=
 |Readonly<{kind:'done';card:string;continuation:string;exchangeId:string;chatId?:string}>
 |Readonly<{kind:'unavailable'}>
 |Readonly<{kind:'error';code:string}>
 |Readonly<{kind:'dropped'}>;
export type TurnStreamEvent=Readonly<{name:string;data:unknown}>;

export const TURN_STREAM_PATH='/api/assistant/turn-stream';
const PROGRESS=/^[a-z_]{1,40}$/,CODE=/^[a-z_]{1,40}$/;

/** Splits Server-Sent Events out of the text received so far. Returns the complete events and the unfinished rest.
 * Comment lines (`:`) are dropped; an event whose data is not JSON is dropped. */
export function readTurnEvents(buffer:string):{events:TurnStreamEvent[];rest:string}{
 const events:TurnStreamEvent[]=[];const blocks=buffer.replace(/\r\n?/g,'\n').split('\n\n');const rest=blocks.pop()??'';
 for(const block of blocks){
  let name='message';const data:string[]=[];
  for(const line of block.split('\n')){
   if(!line||line.startsWith(':'))continue;
   const at=line.indexOf(':'),field=at<0?line:line.slice(0,at),value=at<0?'':line.slice(at+1).replace(/^ /,'');
   if(field==='event')name=value;else if(field==='data')data.push(value);
  }
  if(!data.length)continue;
  try{events.push({name,data:JSON.parse(data.join('\n')) as unknown});}catch{/* not one of ours */}
 }
 return{events,rest};
}

/** Runs one streamed turn. `onView` is called with each new view; nothing else of the stream reaches the caller. */
export async function streamTurn(input:Readonly<{question:string;previousConversationToken?:string;page?:Readonly<{area:PageMenuArea|null}>}>,onView:(view:TurnStreamView)=>void,
 fetcher:typeof fetch=(url,init)=>fetch(url,init)):Promise<TurnStreamOutcome>{
 let response:Response;
 try{response=await fetcher(TURN_STREAM_PATH,{method:'POST',headers:{'Content-Type':'application/json',Accept:'text/event-stream'},credentials:'same-origin',
  body:JSON.stringify({question:input.question,...(input.previousConversationToken===undefined?{}:{previousConversationToken:input.previousConversationToken}),
   ...(input.page===undefined?{}:{page:{area:input.page.area}})})});}
 catch{return{kind:'unavailable'};}
 if(response.status!==200||!response.body||!/^text\/event-stream\b/.test(response.headers.get('content-type')??''))return{kind:'unavailable'};
 let view:TurnStreamView={progress:null,text:'',retracted:false};
 const show=(next:TurnStreamView)=>{view=next;onView(view);};
 const reader=response.body.getReader(),decoder=new TextDecoder();
 let buffer='';
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)return{kind:'dropped'};
   const {events,rest}=readTurnEvents(buffer+decoder.decode(value,{stream:true}));buffer=rest;
   for(const event of events){
    const data=(event.data&&typeof event.data==='object'?event.data:{}) as Record<string,unknown>;
    if(event.name==='progress'&&typeof data.key==='string'&&PROGRESS.test(data.key))show({...view,progress:data.key});
    else if(event.name==='text'&&typeof data.text==='string')show({...view,text:view.text+data.text,retracted:false});
    else if(event.name==='retract')show({...view,text:'',retracted:true});
    else if(event.name==='error')return{kind:'error',code:typeof data.code==='string'&&CODE.test(data.code)?data.code:'provider_error'};
    else if(event.name==='done'){
     if(typeof data.card!=='string'||typeof data.continuation!=='string'||typeof data.exchangeId!=='string')return{kind:'dropped'};
     return{kind:'done',card:data.card,continuation:data.continuation,exchangeId:data.exchangeId,...(typeof data.chatId==='string'?{chatId:data.chatId}:{})};
    }
   }
  }
 }catch{return{kind:'dropped'};}
 finally{reader.cancel().catch(()=>undefined);}
}
