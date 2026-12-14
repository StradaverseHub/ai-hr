/** TEST ONLY: the synthetic privacy-review seam of test/ai-converse.test.ts, for the same reason: the dedicated
 * provider-privacy-request and provider-data-review-gate suites exercise the real policy. Provider egress dispatch, the
 * OpenRouter adapter and transport, and the gateway's own admission marking run unchanged; only fetch is stubbed.
 * Fictional values only: no key, network, HR record or price is real. */
vi.mock('../lib/ai/provider-privacy-request', async importActual => {
 const actual=await importActual<typeof import('../lib/ai/provider-privacy-request')>();
 return {...actual,assertProviderPrivacyRequest:()=>{},consumeProviderPrivacyRequest:()=>{}};
});

/** AI-native S5 — the gateway's converseStream(): the same one exchange as converse(), with its admission marked
 * `delivery:'stream'`, and the whole exchange instead when the reviewed spend carrier has no streamed profile. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {converse,converseStream,type ConverseArgs,type ConverseStreamEvent,type ResolvedAiConfig} from '../lib/ai';
import {AiAdmissionRefusal,type AiAdmissionRefusalCode} from '../lib/ai/admission-refusal';
import type {AiAdmission} from '../lib/ai/governance';

const finalTool={name:'final_answer',description:'Fictional final answer',inputSchema:{type:'object' as const,properties:{reply:{type:'string'}},required:['reply'],additionalProperties:false as const}};
const args=():ConverseArgs=>({system:['Fictional scope only'],turns:[{role:'user',content:'No HR data'}],tools:[finalTool],maxTokens:64,timeoutMs:5000});
const usage='{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15,"prompt_tokens_details":{"cached_tokens":0},"cost":0}';
const chunk=(delta:unknown,finish:string|null=null,withUsage=false)=>JSON.stringify({id:'gen-fictional',model:'fictional/model',object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason:finish}]}).replace(/}$/,withUsage?',"usage":'+usage+'}':'}');
const call=(fragment:string,first=false)=>({tool_calls:[{index:0,...(first?{id:'call-1',type:'function'}:{}),function:{...(first?{name:'final_answer'}:{}),arguments:fragment}}]});
const streamed=()=>new Response([chunk(call('',true)),chunk(call('{"reply":"Hi')),chunk(call(' there."}'),'tool_calls'),chunk({content:''},'tool_calls',true),'[DONE]'].map(event=>'data: '+event+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}});
const whole=()=>new Response(JSON.stringify({id:'gen-fictional',model:'fictional/model',choices:[{index:0,finish_reason:'tool_calls',message:{role:'assistant',content:'',tool_calls:[{id:'call-1',type:'function',function:{name:'final_answer',arguments:'{"reply":"Hi there."}'}}]}}],usage:JSON.parse(usage)}),{headers:{'content-type':'application/json'}});
/** A governance that records each admission and refuses it with `refuse` when that returns a code. */
function configuration(refuse:(request:AiAdmission)=>AiAdmissionRefusalCode|null=()=>null){
 const admissions:AiAdmission[]=[];
 const cfg:ResolvedAiConfig={provider:'openrouter',model:'fictional/model',apiKey:'fictional-never-live',
  providerOptions:{version:1,routing:{allowedProviders:['fictional'],allowFallbacks:false,sort:'latency'}},
  governance:{async run(request,call){admissions.push({...request});const code=refuse(request);if(code)throw new AiAdmissionRefusal(code);return call(()=>{});}}};
 return {cfg,admissions};
}
const bodies=(fetcher:ReturnType<typeof vi.fn>)=>fetcher.mock.calls.map(([,init])=>JSON.parse(String((init as RequestInit).body)));
afterEach(()=>{vi.unstubAllGlobals();});

describe('converseStream',()=>{
 it('admits the exchange marked as a stream, sends stream:true once, and returns the same result converse() would',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(streamed()).mockResolvedValueOnce(whole());vi.stubGlobal('fetch',fetcher);
  const {cfg,admissions}=configuration(),events:ConverseStreamEvent[]=[];
  const result=await converseStream(cfg,args(),event=>events.push(event));
  expect(admissions).toHaveLength(1);expect(admissions[0]).toMatchObject({operation:'conversation',delivery:'stream'});
  expect(bodies(fetcher)[0].stream).toBe(true);
  expect(events.map(event=>event.kind)).toEqual(['response','tool_call','tool_call','tool_call']);
  expect(events.filter(event=>event.kind==='tool_call').map(event=>event.kind==='tool_call'?event.arguments:'').join('')).toBe('{"reply":"Hi there."}');
  const plain=configuration(),again=await converse(plain.cfg,args());
  expect(plain.admissions[0]).not.toHaveProperty('delivery');expect(bodies(fetcher)[1].stream).toBe(false);
  expect(result).toEqual(again);expect(result.toolCalls[0]).toMatchObject({name:'final_answer',input:{reply:'Hi there.'}});
 });
 it('falls back to the whole exchange, with no events, when the spend carrier has no streamed profile',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(whole());vi.stubGlobal('fetch',fetcher);
  const {cfg,admissions}=configuration(request=>request.delivery==='stream'?'spend_capability_unavailable':null),events:ConverseStreamEvent[]=[];
  const result=await converseStream(cfg,args(),event=>events.push(event));
  expect(admissions.map(request=>request.delivery??'whole')).toEqual(['stream','whole']);
  expect(admissions[0].inputDigest).toBe(admissions[1].inputDigest);
  expect(fetcher).toHaveBeenCalledTimes(1);expect(bodies(fetcher)[0].stream).toBe(false);expect(events).toEqual([]);
  expect(result.toolCalls[0]).toMatchObject({name:'final_answer'});
 });
 it.each(['spend_reservation_unavailable','spend_allocation_exhausted','admission_refused'] as const)('does not retry after any other refusal (%s)',async code=>{
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  const {cfg,admissions}=configuration(()=>code);
  await expect(converseStream(cfg,args(),()=>{})).rejects.toMatchObject({code});
  expect(admissions).toHaveLength(1);expect(fetcher).not.toHaveBeenCalled();
 });
 it('does not retry again when the whole fallback is refused too',async()=>{
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  const {cfg,admissions}=configuration(()=>'spend_capability_unavailable');
  await expect(converseStream(cfg,args(),()=>{})).rejects.toMatchObject({code:'spend_capability_unavailable'});
  expect(admissions.map(request=>request.delivery??'whole')).toEqual(['stream','whole']);expect(fetcher).not.toHaveBeenCalled();
 });
 it('refuses a missing event consumer before admission',async()=>{
  const {cfg,admissions}=configuration();
  await expect(converseStream(cfg,args(),undefined as unknown as (event:ConverseStreamEvent)=>void)).rejects.toThrow('The AI stream could not be confirmed.');
  expect(admissions).toEqual([]);
 });
 it('keeps the result authoritative when the event consumer throws',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(streamed()));
  const {cfg}=configuration();
  const result=await converseStream(cfg,args(),()=>{throw Error('fictional consumer fault');});
  expect(result.toolCalls[0]).toMatchObject({name:'final_answer',input:{reply:'Hi there.'}});
 });
});
