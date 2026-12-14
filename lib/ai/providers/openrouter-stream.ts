/** AI-native S5: the bounded reader of one streamed OpenRouter chat completion (server-sent events).
 *
 * It assembles the response shape the whole-delivery reader returns, so readOpenRouterCompletion validates it unchanged,
 * and it keeps the raw text of the one chunk that carried usage, so the inline charge is read by the same lossless
 * money parser (openrouter-spend-evidence.ts). Official format checked 14 December 2026
 * (https://openrouter.ai/docs/api/reference/streaming): `data:` lines, `:` comment lines, `data: [DONE]` last; every
 * Chat Completions stream ends with one chunk that carries `usage`; an error after the headers arrives as a chunk with
 * a top-level `error` and `finish_reason: "error"`.
 *
 * Refused, so no completion and no charge evidence (the spend hold stays, as for any unreadable response): a status
 * other than 2xx, another content type, more than 2 MiB, a chunk that is not one JSON object, chunks with different
 * ids, an error chunk, a second usage chunk, conflicting stop reasons or call ids, more than one choice, data after
 * `[DONE]`, or a stream without `[DONE]`. No first token within `firstTokenMs`, or no chunk for `idleMs` after it, aborts
 * the call through the caller's own abort.
 *
 * Events are hints only (lib/ai/types.ts ConverseStreamEvent): content text and raw chunks never leave this module,
 * and a consumer that throws cannot change the reading or the accounting. */
import {AiGatewayError,type ConverseStreamEvent} from '../types';

const MAX_BYTES=2*1024*1024,MAX_READS=65_536,MAX_EVENTS=32_768,MAX_CALLS=32,MAX_ARGUMENTS=65_536,MAX_TEXT=262_144;
const unavailable=()=>new AiGatewayError('AI provider response unavailable.');
/** The timing limits of one streamed call, both inside the call's own timeout. Proposed defaults (S5 design §6); the
 * harness spec takes them over when the runner streams. */
export type OpenRouterStreamLimits=Readonly<{firstTokenMs:number;idleMs:number}>;
export const OPENROUTER_STREAM_LIMITS:OpenRouterStreamLimits=Object.freeze({firstTokenMs:15_000,idleMs:20_000});
export type OpenRouterStreamRead=Readonly<{value:unknown;usageRaw:string|null}>;

type Call={id:string|null;name:string|null;arguments:string};
const record=(value:unknown):Record<string,unknown>|null=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
const text=(value:unknown)=>typeof value==='string'?value:'';

/** Reads the whole stream. `abort` is the caller's own abort (its controller), called when a timing limit is missed. */
export async function readOpenRouterEventStream(response:Response,signal:AbortSignal,expired:()=>boolean,abort:()=>void,
 limits:OpenRouterStreamLimits,onEvent?:(event:ConverseStreamEvent)=>void):Promise<OpenRouterStreamRead>{
 if(!response.ok||response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='text/event-stream'||!response.body){
  void response.body?.cancel().catch(()=>{});throw unavailable();
 }
 const emit=(event:ConverseStreamEvent)=>{try{onEvent?.(Object.freeze(event));}catch{/* Hints only: a consumer cannot change the read. */}};
 const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 const cancel=()=>{void reader.cancel().catch(()=>{});};
 signal.addEventListener('abort',cancel,{once:true});
 let timer:ReturnType<typeof setTimeout>|null=setTimeout(abort,limits.firstTokenMs),tokens=false;
 const activity=(token:boolean)=>{
  if(!tokens&&!token)return;
  tokens=true;if(timer)clearTimeout(timer);timer=setTimeout(abort,limits.idleMs);
 };
 let bytes=0,reads=0,events=0,pending='',data:string[]=[],done=false;
 let id:string|null=null,model:string|null=null,finish:string|null=null,content='',refusal='',usage:unknown=undefined,usageRaw:string|null=null;
 const calls=new Map<number,Call>();
 const chunk=(raw:string)=>{
  if(done||++events>MAX_EVENTS)throw unavailable();
  if(raw==='[DONE]'){done=true;return;}
  const value=record(JSON.parse(raw));if(!value)throw unavailable();
  if(typeof value.id!=='string'||!value.id||value.id.length>256||(id!==null&&value.id!==id))throw unavailable();
  id=value.id;
  if(typeof value.model==='string'&&model===null)model=value.model.slice(0,200);
  if(value.error!==undefined&&value.error!==null)throw unavailable();
  const choices=value.choices;let token=false;
  if(choices!==undefined&&choices!==null){
   if(!Array.isArray(choices)||choices.length>1)throw unavailable();
   const choice=record(choices[0]);
   if(choices.length===1){
    if(!choice||(choice.index!==undefined&&choice.index!==0)||(choice.error!==undefined&&choice.error!==null))throw unavailable();
    const reason=choice.finish_reason;
    if(reason==='error')throw unavailable();
    if(reason!==undefined&&reason!==null){
     if(typeof reason!=='string'||reason.length>128||(finish!==null&&finish!==reason))throw unavailable();
     finish=reason;
    }
    const delta=record(choice.delta);
    if(delta){
     const said=text(delta.content),declined=text(delta.refusal),thought=text(delta.reasoning);
     if(said){content+=said;token=true;emit({kind:'content'});}
     if(declined){refusal+=declined;token=true;}
     if(thought)token=true;
     if(content.length>MAX_TEXT||refusal.length>MAX_TEXT)throw unavailable();
     if(delta.tool_calls!==undefined&&delta.tool_calls!==null){
      if(!Array.isArray(delta.tool_calls))throw unavailable();
      for(const part of delta.tool_calls){
       const item=record(part),index=item?.index;
       if(!item||typeof index!=='number'||!Number.isSafeInteger(index)||index<0||index>=MAX_CALLS)throw unavailable();
       const call=calls.get(index)??{id:null,name:null,arguments:''};calls.set(index,call);
       if(item.id!==undefined&&item.id!==null){if(typeof item.id!=='string'||!item.id||(call.id!==null&&call.id!==item.id))throw unavailable();call.id=item.id;}
       const fn=record(item.function);let named:string|null=null;
       if(fn?.name!==undefined&&fn.name!==null){
        if(typeof fn.name!=='string'||!fn.name||(call.name!==null&&call.name!==fn.name))throw unavailable();
        if(call.name===null){call.name=fn.name;named=fn.name;}
       }
       const fragment=text(fn?.arguments);
       call.arguments+=fragment;if(call.arguments.length>MAX_ARGUMENTS)throw unavailable();
       if(fragment||named){token=true;emit({kind:'tool_call',index,name:named,arguments:fragment});}
      }
     }
    }
   }
  }
  if(value.usage!==undefined&&value.usage!==null){
   if(usageRaw!==null||!record(value.usage))throw unavailable();
   usage=value.usage;usageRaw=raw;
  }
  activity(token);
 };
 const line=(raw:string)=>{
  const value=raw.endsWith('\r')?raw.slice(0,-1):raw;
  if(value===''){if(data.length){const joined=data.join('\n');data=[];chunk(joined);}return;}
  if(value.startsWith(':'))return;
  const colon=value.indexOf(':'),field=colon<0?value:value.slice(0,colon);
  let rest=colon<0?'':value.slice(colon+1);if(rest.startsWith(' '))rest=rest.slice(1);
  if(field==='data')data.push(rest);
  // Other fields (event, id, retry) carry nothing this reader uses.
 };
 try{
  emit({kind:'response'});
  while(true){
   if(signal.aborted||expired()||++reads>MAX_READS)throw unavailable();
   const part=await reader.read();
   if(part.done){pending+=decoder.decode();break;}
   bytes+=part.value.byteLength;if(bytes>MAX_BYTES)throw unavailable();
   pending+=decoder.decode(part.value,{stream:true});
   let at:number;
   while((at=pending.indexOf('\n'))>=0){line(pending.slice(0,at));pending=pending.slice(at+1);}
   if(pending.length>MAX_BYTES)throw unavailable();
  }
  if(pending)line(pending);
  line('');
  if(signal.aborted||expired()||!done||id===null)throw unavailable();
  const ordered=[...calls.entries()].sort((a,b)=>a[0]-b[0]).map(([,call])=>{
   if(call.id===null||call.name===null)throw unavailable();
   return{id:call.id,type:'function',function:{name:call.name,arguments:call.arguments}};
  });
  const value={id,...(model===null?{}:{model}),choices:[{finish_reason:finish,message:{role:'assistant',content,
   ...(refusal?{refusal}:{}),...(ordered.length?{tool_calls:ordered}:{})}}],...(usage===undefined?{}:{usage})};
  return Object.freeze({value,usageRaw});
 }catch{cancel();throw unavailable();}
 finally{if(timer)clearTimeout(timer);signal.removeEventListener('abort',cancel);reader.releaseLock();}
}
