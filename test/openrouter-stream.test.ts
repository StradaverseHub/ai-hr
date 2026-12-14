import {fixtureOpenRouterTransport as createOpenRouterTransport} from './helpers/provider-egress-fixture';
/** AI-native S5 — the streamed OpenRouter delivery (lib/ai/providers/openrouter-stream.ts and the transport's stream mode).
 * Only fetch is mocked; the actual transport, egress permit, completion reader, accounting reader, lossless money parser
 * and receipt scope run. Fictional values only: no key, network, HR record or price is real. */
import {createHmac} from 'node:crypto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {buildOpenRouterRequest} from '../lib/ai/providers/openrouter-transport';
import {readOpenRouterOptions} from '../lib/ai/providers/openrouter-configuration';
import {readOpenRouterGenerationCharge} from '../lib/ai/providers/openrouter-spend-evidence';
import {aiSpendConfigurationDigest,createAiSpendReceiptScope} from '../lib/ai/spend-receipt';
import type {ConverseArgs,ConverseStreamEvent} from '../lib/ai/types';

const secret='1'.repeat(64),options=readOpenRouterOptions({version:1,routing:{allowedProviders:['fictional'],allowFallbacks:false,sort:'latency'}});
const cfg={provider:'openrouter' as const,model:'fictional/model',apiKey:'fictional-never-live',providerOptions:options};
const route=()=>({model:cfg.model,apiKey:cfg.apiKey,routing:options.routing});
const finalTool={name:'final_answer',description:'Fictional final answer',inputSchema:{type:'object' as const,properties:{reply:{type:'string'}},required:['reply'],additionalProperties:false as const}};
const args=(timeoutMs=5000):ConverseArgs=>({system:['Fictional scope only'],turns:[{role:'user',content:'No HR data'}],tools:[finalTool],maxTokens:64,timeoutMs});
const usage='{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15,"prompt_tokens_details":{"cached_tokens":0},"cost":0.0000000012}';
const chunk=(delta:string,finish:string|null=null,id='gen-fictional')=>`{"id":"${id}","model":"fictional/model","object":"chat.completion.chunk","choices":[{"index":0,"delta":${delta},"finish_reason":${finish===null?'null':JSON.stringify(finish)}}]}`;
const argumentsDelta=(fragment:string,first=false)=>JSON.stringify({tool_calls:[{index:0,...(first?{id:'call-1',type:'function'}:{}),function:{...(first?{name:'final_answer'}:{}),arguments:fragment}}]});
const usageChunk=(finish='tool_calls',id='gen-fictional')=>`{"id":"${id}","model":"fictional/model","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":"${finish}"}],"usage":${usage}}`;
const answer=['{"reply":"Hel','lo th','ere."}'];
const standard=()=>[': OPENROUTER PROCESSING',chunk(argumentsDelta('',true)),...answer.map((part,i)=>chunk(argumentsDelta(part),i===answer.length-1?'tool_calls':null)),usageChunk(),'[DONE]'];
/** Server-sent events cut into `size`-byte pieces, so lines, JSON and UTF-8 characters split anywhere. */
function sse(events:readonly string[],size=7,crlf=false,status=200,type='text/event-stream'){
 const end=crlf?'\r\n':'\n',text=events.map(event=>(event.startsWith(':')?event:'data: '+event)+end+end).join('');
 const bytes=new TextEncoder().encode(text);let at=0;
 return new Response(new ReadableStream<Uint8Array>({pull(controller){if(at>=bytes.length){controller.close();return;}controller.enqueue(bytes.slice(at,at+size));at+=size;}}),{status,headers:{'content-type':type}});
}
const json=(text:string)=>new Response(text,{headers:{'content-type':'application/json'}});
const metadata=(streamed:boolean)=>`{"data":{"id":"gen-fictional","model":"fictional/model","total_cost":0.0000000012,"is_byok":false,"streamed":${streamed}}}`;
const binding=()=>({tenantId:'00000000-0000-0000-0000-000000000001',userId:'00000000-0000-0000-0000-000000000002',runId:'00000000-0000-0000-0000-000000000003',rootTaskId:'00000000-0000-0000-0000-000000000004',requestDigest:'a'.repeat(64),capabilityDigest:'b'.repeat(64),configurationDigest:aiSpendConfigurationDigest(cfg)});
beforeEach(()=>{vi.stubEnv('AI_SPEND_RECEIPT_KEY_ID','fictional-key-v1');vi.stubEnv('AI_SPEND_RECEIPT_SIGNING_KEY',secret);});
afterEach(()=>{vi.unstubAllEnvs();vi.useRealTimers();});

describe('the streamed request',()=>{
 it('differs from the whole request only in stream:true, with no new key',()=>{
  const whole=JSON.parse(buildOpenRouterRequest({model:cfg.model,routing:options.routing},args())),streamed=JSON.parse(buildOpenRouterRequest({model:cfg.model,routing:options.routing},args(),'stream'));
  expect(whole.stream).toBe(false);expect(streamed.stream).toBe(true);expect({...streamed,stream:false}).toEqual(whole);
  expect(Object.keys(streamed).sort()).toEqual(Object.keys(whole).sort());
 });
});

describe('reading a stream',()=>{
 it.each([[1,false],[7,false],[64,true],[100000,false]])('assembles the same completion from %i-byte pieces (CRLF %s), with hints in order and no content text',async(size,crlf)=>{
  const events:ConverseStreamEvent[]=[],observations:unknown[]=[];
  const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(sse(standard(),size,crlf)).mockResolvedValueOnce(json(metadata(true)));
  const result=await createOpenRouterTransport(fetcher)(route(),args(),undefined,value=>observations.push(value),{onEvent:event=>events.push(event)});
  expect(result.completion).toMatchObject({stop:'tool_use',toolCalls:[{id:'call-1',name:'final_answer',input:{reply:'Hello there.'}}],usage:{inputTokens:10,outputTokens:5,cachedInputTokens:0}});
  expect(events[0]).toEqual({kind:'response'});
  expect(events.slice(1)).toEqual([{kind:'tool_call',index:0,name:'final_answer',arguments:''},...answer.map(part=>({kind:'tool_call',index:0,name:null,arguments:part}))]);
  expect(observations).toHaveLength(1);
  const body=JSON.parse(String(fetcher.mock.calls[0][1]?.body));expect(body.stream).toBe(true);
 });
 it('says that content arrived without carrying its text',async()=>{
  const events:ConverseStreamEvent[]=[];
  const fetcher=vi.fn<typeof fetch>().mockResolvedValue(sse([chunk('{"role":"assistant","content":"Private words"}'),chunk('{"content":" here"}','stop'),usageChunk('stop'),'[DONE]']));
  const result=await createOpenRouterTransport(fetcher)(route(),{...args(),tools:[]},undefined,undefined,{onEvent:event=>events.push(event)});
  expect(result.completion.text).toBe('Private words here');expect(events).toEqual([{kind:'response'},{kind:'content'},{kind:'content'}]);
  expect(JSON.stringify(events)).not.toContain('Private');
 });
 it('keeps reading when the event consumer throws',async()=>{
  const fetcher=vi.fn<typeof fetch>().mockResolvedValue(sse(standard()));
  const result=await createOpenRouterTransport(fetcher)(route(),args(),undefined,undefined,{onEvent:()=>{throw Error('fictional consumer fault');}});
  expect(result.completion.toolCalls[0]).toMatchObject({name:'final_answer'});
 });
 const refused:readonly (readonly [string,()=>Response])[]=[
  ['a status other than 2xx',()=>sse(standard(),7,false,502)],
  ['another content type',()=>sse(standard(),7,false,200,'application/json')],
  ['chunks with different ids',()=>sse([chunk(argumentsDelta('',true)),chunk(argumentsDelta('{"reply":"x"}'),'tool_calls','gen-other'),usageChunk(),'[DONE]'])],
  ['an error chunk',()=>sse([chunk(argumentsDelta('',true)),'{"id":"gen-fictional","object":"chat.completion.chunk","error":{"code":502,"message":"fictional upstream"},"choices":[{"index":0,"delta":{"content":""},"finish_reason":"error"}]}','[DONE]'])],
  ['a stop reason of error',()=>sse([chunk('{"content":""}','error'),'[DONE]'])],
  ['two usage chunks',()=>sse([...standard().slice(0,-1),usageChunk(),'[DONE]'])],
  ['no [DONE]',()=>sse(standard().slice(0,-1))],
  ['data after [DONE]',()=>sse([...standard(),usageChunk()])],
  ['a chunk that is not JSON',()=>sse([chunk(argumentsDelta('',true)),'{not json','[DONE]'])],
  ['two choices',()=>sse(['{"id":"gen-fictional","choices":[{"index":0,"delta":{}},{"index":1,"delta":{}}]}','[DONE]'])],
  ['conflicting stop reasons',()=>sse([chunk('{"content":"a"}','stop'),chunk('{"content":"b"}','length'),'[DONE]'])],
  ['a call that changes its id',()=>sse([chunk(argumentsDelta('',true)),chunk(JSON.stringify({tool_calls:[{index:0,id:'call-2',function:{arguments:'{}'}}]}),'tool_calls'),'[DONE]'])],
  ['a call index out of range',()=>sse([chunk(JSON.stringify({tool_calls:[{index:32,id:'call-1',function:{name:'final_answer',arguments:'{}'}}]}),'tool_calls'),'[DONE]'])],
  ['a call with no name',()=>sse([chunk(JSON.stringify({tool_calls:[{index:0,id:'call-1',function:{arguments:'{}'}}]}),'tool_calls'),'[DONE]'])],
  ['a body over 2 MiB, comments included',()=>sse([...Array.from({length:40},()=>':'+'x'.repeat(60_000)),...standard()],65_536)],
  ['reply text over its limit',()=>sse([...Array.from({length:5},()=>chunk(JSON.stringify({content:'x'.repeat(60_000)}))),'[DONE]'],65_536)],
 ];
 it.each(refused)('refuses %s with the generic error and no charge evidence',async(_name,make)=>{
  const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(make()).mockResolvedValue(json(metadata(true))),scope=createAiSpendReceiptScope(binding());
  await expect(scope.run(()=>createOpenRouterTransport(fetcher)(route(),args(),undefined,undefined,{onEvent:()=>{}}))).rejects.toThrow('AI provider response unavailable.');
  expect(scope.receipt()).toBeNull();expect(fetcher).toHaveBeenCalledTimes(1);
 });
});

describe('timing limits inside the call',()=>{
 const stalled=(first:readonly string[])=>{
  const bytes=new TextEncoder().encode(first.map(event=>(event.startsWith(':')?event:'data: '+event)+'\n\n').join(''));let sent=false;
  return new Response(new ReadableStream<Uint8Array>({pull(controller){if(!sent){sent=true;controller.enqueue(bytes);}return new Promise<void>(()=>{});}}),{headers:{'content-type':'text/event-stream'}});
 };
 it('aborts when no token arrives within the first-token limit, keep-alive comments notwithstanding',async()=>{
  vi.useFakeTimers();const fetcher=vi.fn<typeof fetch>().mockResolvedValue(stalled([': OPENROUTER PROCESSING',chunk('{"role":"assistant"}')]));
  const pending=createOpenRouterTransport(fetcher)(route(),args(60_000),undefined,undefined,{onEvent:()=>{},limits:{firstTokenMs:1000,idleMs:5000}});void pending.catch(()=>undefined);
  await vi.advanceTimersByTimeAsync(999);let settled=false;void pending.then(()=>{settled=true;},()=>{settled=true;});await Promise.resolve();expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(2);await expect(pending).rejects.toThrow('AI provider response unavailable.');
 });
 it('aborts when the stream goes idle after the first token',async()=>{
  vi.useFakeTimers();const fetcher=vi.fn<typeof fetch>().mockResolvedValue(stalled([chunk(argumentsDelta('{"reply":"Hel',true))]));
  const pending=createOpenRouterTransport(fetcher)(route(),args(60_000),undefined,undefined,{onEvent:()=>{},limits:{firstTokenMs:1000,idleMs:3000}});void pending.catch(()=>undefined);
  await vi.advanceTimersByTimeAsync(2999);let settled=false;void pending.then(()=>{settled=true;},()=>{settled=true;});await Promise.resolve();expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(2);await expect(pending).rejects.toThrow('AI provider response unavailable.');
 });
 // The transport clamps each limit to a whole number of milliseconds within the call timeout. Without the clamp a limit
 // that is not a usable timer delay (not finite, or above the timer maximum) would fire at once, cutting every call.
 it.each([Number.POSITIVE_INFINITY,Number.NaN,2**31])('holds a limit of %s at the call timeout instead of firing at once',async limit=>{
  vi.useFakeTimers();const fetcher=vi.fn<typeof fetch>().mockResolvedValue(stalled([': OPENROUTER PROCESSING']));
  const pending=createOpenRouterTransport(fetcher)(route(),args(5000),undefined,undefined,{onEvent:()=>{},limits:{firstTokenMs:limit,idleMs:limit}});void pending.catch(()=>undefined);
  await vi.advanceTimersByTimeAsync(4999);let settled=false;void pending.then(()=>{settled=true;},()=>{settled=true;});await Promise.resolve();expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(2);await expect(pending).rejects.toThrow('AI provider response unavailable.');
 });
});

describe('charge evidence bound to the delivery',()=>{
 it('signs a receipt from the final usage chunk only when the generation record says streamed',async()=>{
  const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(sse(standard())).mockResolvedValueOnce(json(metadata(true))),scope=createAiSpendReceiptScope(binding());
  await scope.run(()=>createOpenRouterTransport(fetcher)(route(),args(),undefined,undefined,{onEvent:()=>{}}));
  const receipt=scope.receipt()!;expect(receipt).not.toBeNull();expect(receipt.signature).toBe(createHmac('sha256',Buffer.from(secret,'hex')).update(receipt.payload).digest('hex'));
  expect(JSON.parse(receipt.payload).slice(8,10)).toEqual(['gen-fictional','2']);
  expect(fetcher.mock.calls[1][0]).toBe('https://openrouter.ai/api/v1/generation?id=gen-fictional');
  expect(receipt.payload).not.toContain('Hello');
 });
 it('keeps the hold when a streamed call meets a whole-delivery record, and a whole call meets a streamed one',async()=>{
  const streamedCall=vi.fn<typeof fetch>().mockResolvedValueOnce(sse(standard())).mockResolvedValueOnce(json(metadata(false))),first=createAiSpendReceiptScope(binding());
  await first.run(()=>createOpenRouterTransport(streamedCall)(route(),args(),undefined,undefined,{onEvent:()=>{}}));expect(first.receipt()).toBeNull();
  const whole=`{"id":"gen-fictional","model":"fictional/model","usage":{"cost":0.0000000012},"choices":[{"index":0,"message":{"role":"assistant","content":"Fictional"},"finish_reason":"stop"}]}`;
  const wholeCall=vi.fn<typeof fetch>().mockResolvedValueOnce(json(whole)).mockResolvedValueOnce(json(metadata(true))),second=createAiSpendReceiptScope(binding());
  await second.run(()=>createOpenRouterTransport(wholeCall)(route(),{...args(),tools:[]}));expect(second.receipt()).toBeNull();
 });
 it('reads the record\'s delivery as the request\'s, never as either',()=>{
  expect(readOpenRouterGenerationCharge(metadata(true),true).chargeNanos).toBe('2');expect(readOpenRouterGenerationCharge(metadata(false)).chargeNanos).toBe('2');
  expect(()=>readOpenRouterGenerationCharge(metadata(true))).toThrow();expect(()=>readOpenRouterGenerationCharge(metadata(false),true)).toThrow();
  expect(()=>readOpenRouterGenerationCharge('{"data":{"id":"gen-fictional","model":"fictional/model","total_cost":0,"is_byok":false}}',true)).toThrow();
 });
});
