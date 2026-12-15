/** AI-native rebuild, slice S7 — the model planner: an AgentPlanner over the harness's ModelClient port
 * (docs/adr/2026-12-14-ai-native-rebuild.md, S7 addendum, section 3).
 *
 * It proposes; it decides nothing. Each step it builds one model request from the runner's PlannerInput and the
 * contracts the run's skill offers (./agents.ts skillUse), through the provider-data policy's own builder
 * (lib/ai/agent-planner-policy.ts agentPlannerRequest), so the request a recorded client sees is exactly what the
 * gateway's capture would send. It offers the one `next_step` tool with toolChoice 'required' and parses the reply
 * strictly into a PlannerDecision:
 *  - one call to `next_step`, whose arguments are a JSON object of `tool`, `name` and `input` only;
 *  - `tool` read, preview, run or finish; for read, preview and run, `name` is one of the skill's contracts and `input`
 *    an object whose keys are the declared input keys, each a string or null (null is dropped). A contract named
 *    through another tool than the skill's passes on: the runner refuses it `outside_skill` (S4), as the spec says;
 *  - finish names no contract and has no value in its input.
 * Anything else throws PlannerInvalid (the runner refuses the step `invalid_plan`). A reply cut off by the output cap
 * or whose arguments are not JSON is malformed, and so is a failed call: it is tried once more, then PlannerUnavailable.
 * A PlannerRefused, PlannerUnavailable or PlannerInvalid from the client passes as it is.
 *
 * Values are not judged here: a uuid or a placeholder in the input passes unchanged, so the runner refuses it as the
 * spec says (`raw_id`, which ends the run at once, and `placeholder`); a handle is resolved by the runner alone.
 *
 * The runner adds `goal` to PlannerInput in this slice; until then this file types it locally (ModelPlannerInput). */
import {AGENT_PLANNER_SPEC,agentPlannerRequest,type AgentPlannerOffer,type AgentPlannerRequest} from '../../lib/ai/agent-planner-policy';
import type {ModelClient,ModelRequest,ModelResponse} from '../teras-wiring/harness-bridge';
import {agentSkill,skillUse} from './agents';
import {PlannerInvalid,PlannerRefused,PlannerUnavailable,type PlannerGoalView} from './planner-contract';
import type {AgentPlanner,PlannerDecision,PlannerInput} from './runner';

export type ModelPlannerInput=PlannerInput&Readonly<{goal:PlannerGoalView}>;
/** The provider-data source of one step: the planner input as plain JSON, with the skill's offer. */
export type AgentPlannerSource=Readonly<{skill:string;goal:PlannerGoalView;offer:readonly AgentPlannerOffer[];
 steps:unknown;last:unknown;resumed:unknown}>;
/** The client for one step's source: the production gateway builds one per source (./planner-gateway.ts). */
export type ModelClientFor=(source:AgentPlannerSource)=>ModelClient;

const MALFORMED:unique symbol=Symbol('malformed');
const ATTEMPTS=2;
const TOOLS:readonly string[]=AGENT_PLANNER_SPEC.tool.tools;
const INPUT_KEYS:readonly string[]=AGENT_PLANNER_SPEC.tool.inputKeys;
const REPLY_KEYS:readonly string[]=['tool','name','input'];

const plannerError=(error:unknown)=>error instanceof PlannerRefused||error instanceof PlannerUnavailable||error instanceof PlannerInvalid;
const plain=(value:unknown):value is Record<string,unknown>=>
 !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;

/** The contracts the skill offers, each with the fixed tool it is used through, in the skill's order. */
export function skillOffer(skillKey:string):readonly AgentPlannerOffer[]{
 const skill=agentSkill(skillKey);
 if(!skill)return Object.freeze([]);
 return Object.freeze([...skill.reads,...skill.previews,...skill.changes].flatMap(name=>{
  const use=skillUse(skill,name);
  return use?[Object.freeze({tool:use,name})]:[];
 }));
}
/** The step's source as plain JSON: held values become their markers and absent keys vanish. Nothing is added,
 * resolved or dropped beyond that; the policy's capture then refuses anything it does not list. */
export function agentPlannerSource(input:ModelPlannerInput):AgentPlannerSource{
 const offer=skillOffer(input.skill);
 if(!offer.length)throw new PlannerUnavailable();
 return JSON.parse(JSON.stringify({skill:input.skill,goal:input.goal,offer,steps:input.steps,last:input.last,resumed:input.resumed})) as AgentPlannerSource;
}
function modelRequest(request:AgentPlannerRequest):ModelRequest{
 return Object.freeze({
  messages:Object.freeze([Object.freeze({role:'system' as const,content:request.system}),Object.freeze({role:'user' as const,content:request.user})]),
  tools:Object.freeze([Object.freeze({name:request.tool.name,description:request.tool.description,parameters:request.tool.parameters})]),
  toolChoice:'required' as const,maxOutputTokens:request.maxOutputTokens,signal:AbortSignal.timeout(request.timeoutMs)});
}
/** finish: no contract, and an input with no value (null, or only declared keys, each null). */
function finishInput(input:unknown):boolean{
 if(input===null||input===undefined)return true;
 return plain(input)&&Object.entries(input).every(([key,value])=>INPUT_KEYS.includes(key)&&value===null);
}
/** The reply as a decision, MALFORMED, or PlannerInvalid thrown. */
function decide(response:ModelResponse,offer:readonly AgentPlannerOffer[]):PlannerDecision|typeof MALFORMED{
 if(!response||typeof response!=='object'||!Array.isArray(response.toolCalls)||response.finish==='length')return MALFORMED;
 const calls=response.toolCalls;
 if(calls.length!==1||calls[0]?.name!==AGENT_PLANNER_SPEC.tool.name)throw new PlannerInvalid();
 if(typeof calls[0].arguments!=='string')return MALFORMED;
 let args:unknown;
 try{args=JSON.parse(calls[0].arguments);}catch{return MALFORMED;}
 if(!plain(args)||Object.keys(args).some(key=>!REPLY_KEYS.includes(key)))throw new PlannerInvalid();
 const {tool,name,input}=args;
 if(typeof tool!=='string'||!TOOLS.includes(tool))throw new PlannerInvalid();
 if(tool==='finish'){
  if((name!==null&&name!==undefined)||!finishInput(input))throw new PlannerInvalid();
  return Object.freeze({tool:'finish' as const});
 }
 // The contract must be one the skill offers; the tool it is used through is the runner's check (S4 `outside_skill`).
 const offered=offer.find(row=>row.name===name);
 if(!offered||!plain(input))throw new PlannerInvalid();
 const out:Record<string,string>={};
 for(const [key,value] of Object.entries(input)){
  if(!INPUT_KEYS.includes(key))throw new PlannerInvalid();
  if(value===null)continue;
  if(typeof value!=='string'||value.length<1||value.length>AGENT_PLANNER_SPEC.limits.inputValue)throw new PlannerInvalid();
  out[key]=value;
 }
 return Object.freeze({tool:tool as 'read'|'preview'|'run',name:offered.name,input:Object.freeze(out)});
}

/** The step's request and client. A source the policy refuses never reaches a model: the step cannot be planned. */
function prepare(clientFor:ModelClientFor,input:ModelPlannerInput):Readonly<{request:AgentPlannerRequest;client:ModelClient}>{
 try{
  const source=agentPlannerSource(input);
  return Object.freeze({request:agentPlannerRequest(source),client:clientFor(source)});
 }catch(error){
  if(plannerError(error))throw error;
  throw new PlannerUnavailable();
 }
}
async function plan(clientFor:ModelClientFor,input:ModelPlannerInput):Promise<PlannerDecision>{
 const {request,client}=prepare(clientFor,input);
 for(let attempt=0;attempt<ATTEMPTS;attempt++){
  const response=await Promise.resolve().then(()=>client.complete(modelRequest(request))).catch((error:unknown):typeof MALFORMED=>{
   if(plannerError(error))throw error;
   return MALFORMED;
  });
  if(response===MALFORMED)continue;
  const decision=decide(response,request.offer);
  if(decision!==MALFORMED)return decision;
 }
 throw new PlannerUnavailable();
}

/** A planner over a client built for each step's source (the production gateway). */
export function modelPlannerOver(clientFor:ModelClientFor):AgentPlanner{
 if(typeof clientFor!=='function')throw new PlannerUnavailable();
 return Object.freeze({next:(input:PlannerInput)=>plan(clientFor,input as ModelPlannerInput)});
}
/** A planner over one client (tests: a recorded fake). */
export function modelPlanner(client:ModelClient):AgentPlanner{
 return modelPlannerOver(()=>client);
}
