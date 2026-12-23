/** AI-native P2-7, Ask on every page (web) — the floating chat's tools when its company is switched on (./ask-page.ts):
 * the tool catalogue's five fixed tools, find, describe, read, preview and run, bound for one caller and one turn, as the
 * harness runner's ToolProvider. Owner decisions D1 to D4 of 22 December 2026 ("Build as recommended (Recommended)").
 *
 * D1, the caller's own catalogue: one tool session per turn (core/tool-catalogue openToolSession, one statement), opened
 * as the caller for the chat's company. It holds only the tools the caller's own menu offers; every name the model gives
 * is looked up in it, so a tool outside the menu is the same unknown tool as no tool at all.
 *
 * Inputs: the model never types a record id. A raw id anywhere in an input is refused before any owner runs. Each record
 * the model names is a handle (ref-1) this turn's disclosure issued for a field the contract marks (today the leave type
 * of a leave balance row), passed back at the input of that field's own name; any other handle is refused. The server
 * fills what it owns, and only where the contract declares the input and the model left it out: employmentId with the
 * caller's own current employment for a tool of the person's own pages (one read, at most once a turn, only when such a
 * tool is called), and companyId or companyIds with the chat's company, which the session already proved. So another
 * company, and another person's record, is never reachable from words. The provider-facing `input` is a map of strings
 * (strict function calling allows no open object): each value is turned into what the contract's own JSON Schema
 * declares (a number, a boolean, null, or a one-item list), and the contract's schema then checks it as always.
 *
 * Outputs: read and preview replies are disclosed with THIS turn's ledger and policy by the contract's own field classes
 * (core/tool-catalogue discloseFixedReply), through the binding's own disclose (spec v35): figures as banded placeholders,
 * other people's details and names as placeholders, type names by their sensitive marks, every string screened for
 * identifiers, `never` fields removed, held values as markers, and a marked record id as a handle. find, describe and run
 * hold no record and are swept by the runner as context tools.
 *
 * D3, run: a change contract the chat has a card for (core/change-cards CHAT_CHANGE_CONTRACTS, the Leave changes) is
 * prepared through the checkpoint as a person's run at "Ask first" (prepareChatChange, one transaction), and its card goes
 * to the turn; the person confirms it. Any other change contract answers with what it would do and its menu page
 * (core/tool-catalogue TOOL_MENU_ENTRIES), without a database read: no new card kind. Nothing is changed in chat.
 *
 * D4, the page: `area` is the menu area of the page the person has open (lib/ai/page-menu-area.ts), a closed key or null.
 * It only puts find's matches of that area first; the set of matches, everything else and what is sent are unchanged.
 *
 * Statements per turn, besides the owners' own: the session (one), S6b's policy (one transaction), the caller's own
 * employment (one, only when needed), a card (prepare's one transaction). find, describe and a page-only run read nothing.
 *
 * AI-native P4-4, saved asks (owner D2, 22 December 2026): Run on a saved ask is one Ask turn on these same tools, whose
 * session is opened by openSavedAskSession before the turn is admitted (core/teras-wiring/turn.ts) and handed to the
 * provider (`session`), so the turn still opens one session. It holds only the saved ask's chosen tools that are read
 * contracts and that the caller's own catalogue offers (core/tool-catalogue openToolSession `only`): find and describe see
 * nothing else, read answers any other name as an unknown tool, and preview and run refuse as they refuse any read tool
 * (wrong_effect) or unknown name. The five tools' definitions, what they send and the contract are unchanged. */
import {randomUUID} from 'node:crypto';
import {withTenant,type SessionContext} from '../../db/client';
import {myDecidingEmploymentIdTx} from '../read';
import {linkablePathsFor} from '../../lib/product-context/destinations';
import {visibleModuleCodes} from '../../lib/nav-entitlements';
import type {AiToolSpec} from '../../lib/ai/types';
import type {PageMenuArea} from '../../lib/ai/page-menu-area';
import {FIND_LIMIT,FIXED_TOOLS,TOOL_MENU_AREAS,TOOL_MENU_ENTRIES,describeTool,discloseFixedReply,openToolSession,previewTool,readTool,searchCatalogue,sessionTool,toolCatalogue,
 type CatalogueEntry,type FixedToolName,type FixedToolReply,type ToolSession} from '../tool-catalogue';
import {CHANGE_CARD_HUMAN_INPUTS,CHAT_CHANGE_CONTRACTS,type ChatChangeAction,type ChatChangeContract} from '../change-cards/card';
import {prepareChatChange,type ChatChangePrepared} from '../change-cards/prepare';
import {canonicalJson} from '../proposals/proposal';
import type {DisclosureApplied,DisclosureLedger,TurnDisclosure} from '../harness/disclosure';
import {readTurnDisclosure} from '../harness/turn-disclosure';
import type {ToolBinding,ToolKind,ToolProvider,ToolRun} from '../harness/tools';

/** A record id as the model might type it: refused anywhere in an input. */
const RAW_ID=/[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/i;
const HANDLE=/^ref-\d{1,6}$/;
const MAX_INPUT_KEYS=24,MAX_INPUT_CHARS=2000;

/** The provider-facing input of read, preview and run: the fixed tools' own definitions, with `input` as a string map. */
const INPUT_MAP=Object.freeze({type:'object',description:'The tool\'s input, as describe gives it: each key with its value as text. Leave out employmentId and companyId.',
 additionalProperties:Object.freeze({type:'string',maxLength:MAX_INPUT_CHARS})});
function specOf(name:FixedToolName):AiToolSpec{
 const definition=FIXED_TOOLS.find(row=>row.name===name)!;
 const properties=Object.fromEntries(Object.entries(definition.inputSchema.properties).map(([key,schema])=>[key,key==='input'?INPUT_MAP:schema]));
 return Object.freeze({name,description:definition.description,inputSchema:Object.freeze({...definition.inputSchema,properties:Object.freeze(properties)})}) as unknown as AiToolSpec;
}

/** The chat action each carded change contract belongs to. */
const CARD_ACTION:ReadonlyMap<string,ChatChangeAction>=new Map(Object.entries(CHAT_CHANGE_CONTRACTS)
 .flatMap(([action,contracts])=>(contracts as readonly string[]).map(contract=>[contract,action as ChatChangeAction] as const)));

const isRecord=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
type Refusal=Readonly<{kind:string;[key:string]:unknown}>;
const refused=(tool:FixedToolName,refusal:Refusal,name?:string):ToolRun=>
 ({ok:false,refusal:refusal.kind,readAs:null,content:{ok:false,tool,...(name===undefined?{}:{name}),refusal}});

/** The JSON types a contract input's schema admits (its type, or the types of its anyOf branches). */
function typesOf(schema:unknown):ReadonlySet<string>{
 const out=new Set<string>();
 const visit=(node:unknown)=>{if(!isRecord(node))return;
  if(typeof node.type==='string')out.add(node.type);else if(Array.isArray(node.type))for(const type of node.type)if(typeof type==='string')out.add(type);
  if(Array.isArray(node.anyOf))node.anyOf.forEach(visit);};
 visit(schema);
 return out;
}
/** One text value as the contract's schema declares it. Anything it cannot be is left as text for the contract to refuse. */
function typed(schema:unknown,value:string):unknown{
 const types=typesOf(schema);
 if(value==='null'&&types.has('null'))return null;
 if((types.has('integer')||types.has('number'))&&/^-?\d+(?:\.\d+)?$/.test(value.trim()))return Number(value.trim());
 if(types.has('boolean')&&(value==='true'||value==='false'))return value==='true';
 if(types.has('array')&&!types.has('string')){const items=isRecord(schema)?schema.items:undefined;return [typed(items,value)];}
 return value;
}

export type FixedToolsOptions=Readonly<{area:PageMenuArea|null;
 /** P4-4: a saved ask's session, opened by openSavedAskSession for this turn's caller and company. Used instead of opening
  * one; for any other company (or a turn carrying a file) the turn gets an empty session, never the caller's whole catalogue. */
 session?:ToolSession}>;

/** P4-4, saved asks: the session of a saved ask's turn, as the caller: their own catalogue for the chat's company, kept to
 * the read contracts `tools` names (one statement; none when nothing is left). Null when it holds no tool. */
export async function openSavedAskSession(ctx:SessionContext,companyId:string,tools:readonly string[]):Promise<ToolSession|null>{
 const named=new Set(Array.isArray(tools)?tools:[]);
 const only=toolCatalogue().filter(entry=>entry.effect==='read'&&named.has(entry.name)).map(entry=>entry.name);
 const session=await openToolSession(ctx,{companyId,run:{runId:randomUUID(),firstStep:0,outsideText:false},only});
 return session.companyId&&session.tools.length?session:null;
}

/** The fixed tools as the runner's provider for one turn. */
export function fixedToolProvider(options:FixedToolsOptions):ToolProvider{
 return async(ctx,scope,actions)=>{
  // One session (one statement) and S6b's policy (one transaction), together.
  const outsideText=scope.importFile!==undefined;
  const given=options.session,companyId=typeof scope.companyId==='string'?scope.companyId.toLowerCase():null;
  const [session,disclosure]=await Promise.all([
   given===undefined?openToolSession(ctx,{companyId:scope.companyId,run:{runId:randomUUID(),firstStep:0,outsideText}})
    :given.companyId===companyId&&!outsideText?given:openToolSession(ctx,{companyId:scope.companyId,only:[]}),
   readTurnDisclosure(ctx,scope)]);
  const destinations=linkablePathsFor(ctx,visibleModuleCodes(ctx)??undefined);
  return Object.freeze({bindings:Object.freeze(fixedBindings(ctx,session,destinations,{actions,area:options.area,outsideText})),reviewRoutes:Object.freeze([]),
   destinations,disclosure});
 };
}

function fixedBindings(ctx:SessionContext,session:ToolSession,destinations:readonly string[],
 turn:Readonly<{actions:boolean;area:PageMenuArea|null;outsideText:boolean}>):ToolBinding[]{
 const area=turn.area;
 if(!session.companyId||!session.tools.length)return [];
 const companyId=session.companyId,linkable=new Set(destinations.map(path=>path.replace(/\/$/,'')||'/'));
 /** A tool's menu page, when the caller may open it (the runner's link check allows exactly these paths). */
 const pageOf=(name:string)=>{const href=TOOL_MENU_ENTRIES[name];return href&&linkable.has(href.replace(/\/$/,'')||'/')?href:null;};
 /** The turn's ledger, captured from the runner at the first disclosure: the only source of the handles an input may use. */
 let ledger:DisclosureLedger|null=null;
 // The caller's own current employment, read once and only when a tool of their own pages needs it.
 let own:Promise<string|null>|null=null;
 const ownEmployment=()=>own??=withTenant(ctx,tx=>myDecidingEmploymentIdTx(tx,ctx),{readOnlySnapshot:true}).catch(()=>null);

 /** The contract input the owner receives, or a refusal. Never echoes a value the model typed. */
 async function inputFor(tool:FixedToolName,entry:CatalogueEntry,given:unknown):Promise<Readonly<{ok:true;input:Record<string,unknown>}>|Readonly<{ok:false;run:ToolRun}>>{
  const properties=entry.input.properties as Readonly<Record<string,unknown>>,declared=(key:string)=>Object.prototype.hasOwnProperty.call(properties,key);
  const issue=(key:string,code:string)=>({ok:false as const,run:refused(tool,{kind:'invalid_input',issues:[{path:declared(key)?key:'',code}]},entry.name)});
  const raw=given===undefined?{}:given;
  if(!isRecord(raw)||Object.keys(raw).length>MAX_INPUT_KEYS)return issue('','invalid_type');
  const input:Record<string,unknown>={};
  for(const [key,value] of Object.entries(raw)){
   if(typeof value!=='string')return issue(key,'invalid_type');
   if(RAW_ID.test(value)||RAW_ID.test(key))return issue(key,'raw_id');
   if(HANDLE.test(value.trim())){
    // A handle stands for the record it was issued for, at the input of that field's own name, in this turn only.
    const held=ledger?.handles.get(value.trim());
    if(!held||held.callerKey!==ledger?.callerKey||held.path!==key||!declared(key))return issue(key,'unknown_handle');
    input[key]=held.value;continue;
   }
   input[key]=declared(key)?typed(properties[key],value):value;
  }
  // What the server fills: never from the model, only where the contract declares it and the model left it out.
  if(declared('companyId')&&input.companyId===undefined)input.companyId=companyId;
  if(declared('companyIds')&&input.companyIds===undefined)input.companyIds=[companyId];
  if(declared('employmentId')&&input.employmentId===undefined&&TOOL_MENU_AREAS[entry.name]==='own_record'){
   const employmentId=await ownEmployment();
   if(employmentId)input.employmentId=employmentId;
  }
  return {ok:true,input};
 }

 const binding=(name:FixedToolName,kind:ToolKind,run:(input:Record<string,unknown>)=>Promise<ToolRun>,disclose?:ToolBinding['disclose']):ToolBinding=>
  Object.freeze({name,kind,entity:null,spec:specOf(name),identifierInputs:Object.freeze([]),typeNameInputs:()=>[],...(disclose?{disclose}:{}),run});

 // find: the caller's own catalogue by words; matches of the open page's menu area first, the same set either way.
 const find=binding('find','context',async input=>{
  const query=typeof input.query==='string'?input.query:'';
  const {matches,more}=searchCatalogue(session.tools,query);
  const ordered=area?[...matches.filter(entry=>TOOL_MENU_AREAS[entry.name]===area),...matches.filter(entry=>TOOL_MENU_AREAS[entry.name]!==area)]:[...matches];
  return {ok:true,readAs:null,content:{ok:true,tool:'find',more,matches:ordered.slice(0,FIND_LIMIT).map(entry=>{const page=pageOf(entry.name);
   return {name:entry.name,effect:entry.effect,purpose:entry.purpose,...(page?{page}:{})};})}};
 });
 const describe=binding('describe','context',async input=>{
  const reply=describeTool(session,{name:input.name});
  if(!reply.ok||reply.tool!=='describe')return {ok:false,refusal:reply.ok?'unknown_tool':reply.refusal.kind,readAs:null,content:reply};
  const page=pageOf(reply.entry.name);
  return {ok:true,readAs:null,content:{...reply,...(page?{page}:{})}};
 });

 /** A read or preview reply, disclosed by its contract's fields with the turn's ledger and policy. */
 const discloseReply:NonNullable<ToolBinding['disclose']>=(content,turnLedger,policy:TurnDisclosure)=>{
  ledger=turnLedger;
  const reply=content as FixedToolReply;
  let handles=0;
  const output=reply.ok&&(reply.tool==='read'||reply.tool==='preview')?sessionTool(session,reply.name)?.contract.output:undefined;
  const disclosed=discloseFixedReply(reply,output,turnLedger,policy,(contract,path,_kind,recordId)=>{handles++;return turnLedger.handle(recordId,contract,path);});
  // Held values leave as their markers, so what the runner and the model see is plain JSON.
  const value:unknown=JSON.parse(JSON.stringify(disclosed.reply));
  const applied:DisclosureApplied=Object.freeze({tool:'name' in reply&&typeof reply.name==='string'?reply.name:reply.tool??'fixed',entity:null,
   removed:disclosed.applied.removed,banded:disclosed.applied.banded,handles,undeclared:Object.freeze([]),withheld:disclosed.applied.withheld,
   identifiers:disclosed.applied.identifiers,identifierKinds:Object.freeze([])});
  return Object.freeze({value,applied});
 };
 const invoke=(tool:'read'|'preview')=>binding(tool,'read',async input=>{
  const name=typeof input.name==='string'?input.name:'',found=sessionTool(session,name);
  if(!found)return refused(tool,{kind:'unknown_tool'});
  const prepared=await inputFor(tool,found.entry,input.input);
  if(!prepared.ok)return prepared.run;
  const reply=await (tool==='read'?readTool:previewTool)(session,{name,input:prepared.input});
  return reply.ok?{ok:true,readAs:name,content:reply}:{ok:false,refusal:reply.refusal.kind,readAs:null,content:reply};
 },discloseReply);

 // run: a card where the chat has one, else what it would do and its page. Nothing is changed here.
 const steps=new Map<string,Promise<ChatChangePrepared>>(),runId=randomUUID();
 const run=binding('run','suggest',async input=>{
  const name=typeof input.name==='string'?input.name:'',found=sessionTool(session,name);
  if(!found)return refused('run',{kind:'unknown_tool'});
  const entry=found.entry;
  if(entry.effect!=='change')return refused('run',{kind:'wrong_effect',effect:entry.effect,use:entry.effect==='read'?'read':'preview'},name);
  const page=pageOf(name),action=CARD_ACTION.get(name);
  if(!action)return {ok:true,readAs:null,content:{ok:true,tool:'run',name,answer:'use_page',purpose:entry.purpose,...(page?{page}:{}),changed:false,
   note:'This change is made on its page, by the person. Say what it would do and link the page; nothing was changed or prepared.'}};
  const given=isRecord(input.input)?input.input:{};
  // A human input is the person's, typed on the card.
  if((CHANGE_CARD_HUMAN_INPUTS as readonly string[]).some(key=>Object.prototype.hasOwnProperty.call(given,key)))
   return refused('run',{kind:'invalid_input',issues:[{path:'',code:'unrecognized_keys'}]},name);
  const prepared=await inputFor('run',entry,given);
  if(!prepared.ok)return prepared.run;
  const checked=found.contract.input.safeParse(prepared.input);
  if(!checked.success)return refused('run',{kind:'invalid_input',issues:checked.error.issues.slice(0,20).map(issue=>({path:typeof issue.path[0]==='string'&&Object.prototype.hasOwnProperty.call(entry.input.properties,issue.path[0])?issue.path[0]:'',
   code:typeof issue.code==='string'&&/^[a-z][a-z_]{0,39}$/.test(issue.code)?issue.code:'invalid'}))},name);
  const contract=name as ChatChangeContract,changeInput=checked.data as Record<string,unknown>,key=canonicalJson([contract,changeInput]);
  // The same change asked again this turn is the same card, prepared once.
  let pending=steps.get(key);
  if(!pending){
   pending=prepareChatChange(ctx,{action,contract,input:changeInput,...(page?{pageHref:page}:{})},{runId,step:steps.size,outsideText:turn.outsideText})
    .catch(():ChatChangePrepared=>Object.freeze({kind:'unavailable' as const,code:'fault'}));
   steps.set(key,pending);
  }
  const outcome=await pending;
  if(outcome.kind==='card')return {ok:true,readAs:null,change:outcome.card,content:{ok:true,tool:'run',name,answer:'card',changed:false,
   note:'A card is ready for the person to review and confirm in this chat. Nothing is submitted until they do.'}};
  if(outcome.kind==='refused')return {ok:false,refusal:'checkpoint_refused',readAs:null,...(outcome.card?{change:outcome.card}:{}),
   content:{ok:false,tool:'run',name,refusal:{kind:'checkpoint_refused',...(outcome.code?{code:outcome.code}:{}),changed:false},...(page?{page}:{}),
    note:'This change cannot be asked for here. Say so in one line and link its page if one is given.'}};
  return {ok:false,refusal:'checkpoint_unavailable',readAs:null,content:{ok:false,tool:'run',name,refusal:{kind:'checkpoint_unavailable',code:outcome.code,changed:false},...(page?{page}:{})}};
 });
 return [find,describe,invoke('read'),invoke('preview'),...(turn.actions?[run]:[])];
}
