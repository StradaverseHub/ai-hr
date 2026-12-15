/** AI-native S5 (ADR 2026-12-14-ai-native-rebuild, S5 addendum §4–§6) — the streamed chat turn end to end on a fixture
 * shaped like a real group (test/helpers/ai-centre-scale-fixture.ts: 71 companies, about 1,000 employments): the POST
 * route (app/api/assistant/turn-stream/route.ts) through the real session-scoped scope, switch and permit, the AI HR
 * operator account admitted by the real gateway, the real native owners as tools, the outcome record and the stored
 * chat. Only the provider adapter's network call is scripted: its streamed form sends the call's argument text in
 * small fragments, and it answers at once, so every time here is the server's own.
 *
 *  - the stream's shape: a 1 KB pad first, the headers that keep proxies from buffering or compressing it, progress
 *    keys, the released words, `done` with the sealed card, the continuation and the stored chat;
 *  - S6a and S6b on the streamed path: a typed name never reaches the provider and is streamed restored; a strict
 *    company's turn streams restored words and its card carries the `strict` notice flag;
 *  - refusals before the stream answer with a status alone (the browser then uses the chat action); a person who left
 *    during those checks starts no turn (review of 15 December 2026: the browser has fallen back to the chat action);
 *  - a reply that did not stream (the crisis safe message) is sent whole as text before the card;
 *  - the browser's own reader (streamTurn) reads the route's output to the same reply and card;
 *  - the person leaving mid-turn: no further step, no stored chat, the trace and the accounting kept;
 *  - a stop mid-answer: the shown words withdrawn within the recheck interval, the turn ends as `ai_control`;
 *  - one AI function switched off mid-answer (ADR-0169 §13 trade-off): not seen by the shared stop read, caught by the
 *    gateway's own check when the call returns, so the shown words are withdrawn then and the turn ends as `ai_control`;
 *  - server time at p95 over 30 runs (design §5, proposed limits): first event under 300 ms, the server's part of a
 *    simple answer under 700 ms;
 *  - read budgets (ADR 0181, observeStatements): the route reads no more than the chat command it stands beside,
 *    renderStreamedTurnAction renders a card with no database work, and the stop recheck while words are sent is one
 *    indexed read of the stop row (RECHECK_STATEMENTS statements, no Access lock), at most once a second per tenant,
 *    shared by every open stream of that tenant: N concurrent chats cost about one read a second, not N (the trace
 *    counts each read on the turn that started it).
 * Every measurement is printed as one `S5_STREAM {json}` line. Fictional data only. */
import {randomUUID} from 'node:crypto';
import postgres from 'postgres';
import {afterAll,afterEach,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,onSession:undefined as (()=>void)|undefined}));
const review=vi.hoisted(()=>({approved:true}));
vi.mock('../lib/ai/provider-data-reviews',async original=>{const actual=await original<typeof import('../lib/ai/provider-data-reviews')>();
 return{...actual,providerDataReviewStatus:(contractId:string)=>contractId==='teras_harness_turn_v1'?(review.approved?'approved':'pending'):actual.providerDataReviewStatus(contractId),
  assertProviderDataContractReviewed:(contractId:string,digest:string)=>{if(contractId==='teras_harness_turn_v1'&&review.approved)return;actual.assertProviderDataContractReviewed(contractId,digest);}};});
// The conversation scope reads the company-scope cookie; outside a request there is none, which is the default "all allowed".
vi.mock('next/headers',()=>({cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),headers:async()=>new Headers()}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>{if(state.session instanceof Error)throw state.session;return state.session;},
 getBrowserCommandSession:async()=>{state.onSession?.();if(state.session instanceof Error)throw state.session;return state.session;}}));
vi.mock('next-intl/server',async()=>{
 const [{createFormatter,createTranslator},{enWithAiCentre}]=await Promise.all([import('next-intl'),import('./helpers/ai-centre-messages')]);
 return{getLocale:async()=>'en',getFormatter:async()=>createFormatter({locale:'en',timeZone:'Asia/Kuala_Lumpur'}),
  getTranslations:async(arg?:string|{namespace?:string})=>createTranslator({locale:'en',messages:enWithAiCentre as never,namespace:(typeof arg==='string'?arg:arg?.namespace) as never})};
});

import {and,count,desc,eq,sql} from 'drizzle-orm';
import * as schema from '../db/schema';
import {terasOutcomeRecord} from '../db/teras-schema';
import {terasChat} from '../db/teras-chat-schema';
import {withTenant,type SessionContext} from '../db/client';
import {grantAssistant} from '../core/assistant-grant';
import {hireEmployee} from '../core/org';
import {setWorkerSwitch} from '../core/agent-registry/controls';
import {setAiStrictDisclosure} from '../core/ai-sensitivity';
import {setAiCentreReadControl} from '../core/ai-centre-inventory';
import {conversationRoute} from '../core/teras-wiring/switch';
import {runConversationTurn} from '../core/teras-wiring/turn';
import {verifyTurnCard} from '../core/teras-wiring/turn-card';
import {HARNESS_SPEC} from '../core/harness/spec';
import {POST} from '../app/api/assistant/turn-stream/route';
import {learnFromTurn,storeTurn} from '../app/assistant/turn-stream';
import {renderStreamedTurnAction} from '../app/assistant/launcher-actions';
import {assistantBrowserConversationScope} from '../app/assistant/conversation-scope';
import {readTurnEvents,streamTurn,TURN_STREAM_PATH,type TurnStreamView} from '../components/assistant/use-turn-stream';
import {STOP_RECHECK_MS} from '../core/teras-wiring/turn';
import {openrouterAdapter} from '../lib/ai/providers/openrouter';
import type {ConverseArgs,ConverseResult,ConverseStreamEvent} from '../lib/ai/types';
import {todayInKualaLumpur} from '../lib/hr-date';
import {seedGuides} from '../db/seed-guides';
import {stubOperatorAiAccount} from './helpers/operator-ai-account';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,seedEntitlement,setModule,type Base} from './harness';

const RUNS=30,FIRST_EVENT_P95_MS=300,SIMPLE_ANSWER_P95_MS=700,RECHECK_STATEMENTS=2;
/** The shared stop read (core/teras-wiring/stop-signal.ts), as the statement observer captures it. */
const STOP_ROW_READ=/\bfrom teras_mandate_control where tenant_id=app\.current_tenant_id\(\)/i;
type Call=Readonly<{name:string;input:Record<string,unknown>}>;
type Step=readonly Call[]|((args:ConverseArgs)=>readonly Call[]);
const call=(name:string,input:Record<string,unknown>={}):readonly Call[]=>[{name,input}];
const final=(reply:string,mode='answer'):readonly Call[]=>call('final_answer',{mode,slot:null,reply});
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});return{promise,resolve};};
const until=async(check:()=>boolean|Promise<boolean>,label:string,ms=15_000)=>{const end=Date.now()+ms;
 while(!await check()){if(Date.now()>end)throw Error('Timed out waiting for '+label+'.');await new Promise(done=>setTimeout(done,25));}};
const out=(row:Record<string,unknown>)=>process.stdout.write('S5_STREAM '+JSON.stringify(row)+'\n');

type Hooks=Readonly<{beforeStep?:(index:number)=>Promise<void>;midFinal?:()=>Promise<void>;afterFinal?:()=>Promise<void>;fragmentDelayMs?:number}>;
/** The provider adapter, scripted. Streamed: each call's argument text in 9-character fragments, the call's name on its
 * first (a final answer's fragments `fragmentDelayMs` apart when set: a slow answer). Whole (a turn with no surface):
 * the same calls at once. `sent` keeps every request the provider was given. */
function script(steps:readonly Step[],hooks:Hooks={}){
 let index=0;const used={stream:0,whole:0},sent:ConverseArgs[]=[];
 const calls=(args:ConverseArgs)=>{const step=steps[index++]??final('Script ended.');return typeof step==='function'?step(args):step;};
 const result=(rows:readonly Call[]):ConverseResult=>({text:'',toolCalls:rows.map(row=>({id:'s5-'+randomUUID().slice(0,8),name:row.name,input:row.input})),stop:'tool_use',
  usage:{inputTokens:120,outputTokens:30,cachedInputTokens:0},usageReported:true}) as ConverseResult;
 vi.spyOn(openrouterAdapter as Required<typeof openrouterAdapter>,'converseStream').mockImplementation(async(_cfg,args,onEvent:(event:ConverseStreamEvent)=>void)=>{
  const at=index;used.stream++;sent.push(args);await hooks.beforeStep?.(at);const rows=calls(args);
  onEvent({kind:'response'});
  for(const [position,row] of rows.entries()){
   const text=JSON.stringify(row.input);let paused=false;
   for(let from=0;from<text.length;from+=9){
    if(row.name==='final_answer'&&hooks.midFinal&&!paused&&from>=text.length*0.45){paused=true;await hooks.midFinal();}
    if(row.name==='final_answer'&&hooks.fragmentDelayMs)await new Promise(done=>setTimeout(done,hooks.fragmentDelayMs));
    onEvent({kind:'tool_call',index:position,name:from===0?row.name:null,arguments:text.slice(from,from+9)});
   }
   if(row.name==='final_answer')await hooks.afterFinal?.();
  }
  return result(rows);
 });
 vi.spyOn(openrouterAdapter,'converse').mockImplementation(async(_cfg,args)=>{used.whole++;sent.push(args);return result(calls(args));});
 return{used,sent};
}

type Received=Readonly<{name:string;data:Record<string,unknown>;ms:number}>;
const ORIGIN='http://localhost';
const request=(question:string,extra:Readonly<{origin?:string;body?:string;type?:string}>={})=>new Request(ORIGIN+'/api/assistant/turn-stream',{method:'POST',
 headers:{origin:extra.origin??ORIGIN,'content-type':extra.type??'application/json'},body:extra.body??JSON.stringify({question})});
/** One turn through the route, read to its end as the browser does. `cancelWhen` closes the reader (the person leaves). */
async function routeTurn(ctx:SessionContext|Error,question:string,options:Readonly<{cancel?:Promise<void>}>={}){
 state.session=ctx;
 const started=performance.now(),response=await POST(request(question));
 const head={status:response.status,type:response.headers.get('content-type'),cache:response.headers.get('cache-control'),accel:response.headers.get('x-accel-buffering')};
 const events:Received[]=[],chunks:string[]=[];
 if(response.status!==200||!response.body)return{head,events,chunks,turnId:null as string|null};
 const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',cancelled=false;
 void options.cancel?.then(async()=>{cancelled=true;await reader.cancel();});
 for(;;){
  const {done,value}=await reader.read().catch(()=>({done:true,value:undefined}));if(done||cancelled)break;
  const text=decoder.decode(value,{stream:true});chunks.push(text);
  const parsed=readTurnEvents(buffer+text);buffer=parsed.rest;
  for(const event of parsed.events)events.push({name:event.name,data:event.data as Record<string,unknown>,ms:performance.now()-started});
 }
 const done=events.find(event=>event.name==='done');
 return{head,events,chunks,turnId:typeof done?.data.exchangeId==='string'?done.data.exchangeId.replace(/^teras-/,''):null};
}
const textOf=(events:readonly Received[])=>{const at=events.map(event=>event.name).lastIndexOf('retract');
 return events.slice(at+1).filter(event=>event.name==='text').map(event=>String(event.data.text)).join('');};
/** The chat command's own path (app/assistant/launcher-actions.ts askFromLauncherAction), minus rendering. */
async function chatCommandTurn(ctx:SessionContext,question:string){
 state.session=ctx;
 const conversationScope=await assistantBrowserConversationScope(ctx),route=await conversationRoute(ctx);
 if(route.route!=='harness')throw Error('Expected the harness route.');
 const companyId=(JSON.parse(conversationScope) as unknown[]).find((id):id is string=>typeof id==='string')??'';
 const turn=await runConversationTurn(ctx,route,{question,companyId,locale:'en'});
 const chatId=await storeTurn(ctx,{question,conversationScope,companyId,turn});
 await learnFromTurn(ctx,{question,companyId,turn});
 return{turn,chatId};
}
const traceOf=async(turnId:string)=>{const [row]=await owner.db.select({trace:terasOutcomeRecord.trace}).from(terasOutcomeRecord).where(eq(terasOutcomeRecord.runId,turnId));
 return row?.trace as {budgets:{timing:Record<string,unknown>};calls:{tool:string}[]}|undefined;};
const recordsOf=async(ctx:SessionContext)=>(await owner.db.select({n:count()}).from(terasOutcomeRecord).where(eq(terasOutcomeRecord.askedByUserId,ctx.userId!)))[0].n;
const latestTraceOf=async(ctx:SessionContext)=>{const [row]=await owner.db.select({trace:terasOutcomeRecord.trace}).from(terasOutcomeRecord)
 .where(eq(terasOutcomeRecord.askedByUserId,ctx.userId!)).orderBy(desc(terasOutcomeRecord.recordedAt)).limit(1);return row?.trace as {budgets:{timing:Record<string,unknown>};outcome:{fallback:boolean};calls:{tool:string}[]};};
const chatsOf=async(ctx:SessionContext)=>(await owner.db.select({n:count()}).from(terasChat).where(and(eq(terasChat.tenantId,ctx.tenantId),eq(terasChat.appUserId,ctx.userId!))))[0].n;
const exchangesOf=async(ctx:SessionContext)=>(await owner.db.select({n:count()}).from(schema.assistantExchange).where(eq(schema.assistantExchange.appUserId,ctx.userId!)))[0].n;
// The stop switch as the AI Centre's own write sets it: its triggers (3501) need the tenant bound in the transaction.
const stop=(b:Base,stopped:boolean)=>owner.client.begin(async tx=>{
 await tx`select set_config('app.tenant_id',${b.tenantId},true)`;
 await tx`insert into teras_mandate_control(tenant_id,stopped,changed_by_user_id) values(${b.tenantId},${stopped},${b.adminUserId})
  on conflict (tenant_id) do update set stopped=excluded.stopped,changed_by_user_id=excluded.changed_by_user_id`;
});
type StreamTiming={firstTextMs:number;replyCompleteMs:number;stopChecks:number;modelCalls:unknown[];tools:unknown[]};
const stopRowReads=(run:{statements:readonly {sql:string}[]})=>run.statements.filter(row=>STOP_ROW_READ.test(row.sql)).length;
/** A measured turn as printed: where its time went, its stop reads, its transactions and statements. */
const measuredShape=(turn:{run:{transactions:number;statements:readonly {sql:string}[]};timing:StreamTiming})=>({firstTextMs:Math.round(turn.timing.firstTextMs),
 replyCompleteMs:Math.round(turn.timing.replyCompleteMs),stopChecks:turn.timing.stopChecks,stopRowReads:stopRowReads(turn.run),
 transactions:turn.run.transactions,statements:turn.run.statements.length,modelCalls:turn.timing.modelCalls,tools:turn.timing.tools});
/** Words that take a few seconds to send at 80 ms a fragment: long enough for the stop to be read again. */
const SLOW_REPLY=['Your leave balances are listed on your Leave page.','Open it to see each type.','Each type shows what is left.',
 'Pending requests are listed apart.','Your manager decides each request.','Ask again if anything looks wrong.',
 'The page also shows public holidays.','You can apply from the same page.'].join(' ');

/** PROBE (throwaway branch, never merged): where a slow turn's time goes. Every application transaction of 200 ms or
 * more (its wait for a pool permit, its hold, its call site), and every 100 ms the database's busy or waiting
 * backends, with their blockers and the advisory locks those hold. One `PROBE {json}` line per wrapped test. */
type Frames=string[];
const framesOf=(stack:string|undefined):Frames=>(stack??'').split('\n').map(line=>line.trim()).filter(line=>/\/(core|app|lib|components)\//.test(line)&&!line.includes('node_modules'))
 .map(line=>line.replace(/^at /,'').replace(/\(?\/[^ ]*\/(core|app|lib|components)\//,'$1/').replace(/\)$/,'')).slice(0,7);
/** PROBE 4: is the slow AI control context a per-backend cached plan? (1) On fresh owner connections, the control
 * context (app._ai_control_context, SECURITY DEFINER: it runs as its owner exactly as in admission) timed call by call
 * under different call histories: employee first, group administrator first, HR administrator first; and the same
 * company query PREPAREd with each history then EXPLAIN ANALYZEd as the employee. (2) On the application's own pool
 * as the employee: the control context's time per backend, then DISCARD PLANS in that backend and the time again. */
type PlanRow={'Node Type':string;'Relation Name'?:string;'Function Name'?:string;'CTE Name'?:string;'Actual Rows'?:number;'Actual Loops'?:number;'Actual Total Time'?:number;
 'Plan Rows'?:number;'Total Cost'?:number;Filter?:string;'Join Filter'?:string;'Hash Cond'?:string;'Index Cond'?:string;'Subplan Name'?:string;Plans?:PlanRow[]};
const planTree=(node:PlanRow,depth=0):string[]=>[' '.repeat(depth)+[node['Node Type'],node['Relation Name']??node['CTE Name']??node['Function Name']??'',node['Subplan Name']??'',
 'rows='+node['Actual Rows']+'x'+node['Actual Loops'],'est='+node['Plan Rows'],'cost='+Math.round(node['Total Cost']??0),'ms='+Math.round((node['Actual Total Time']??0)*(node['Actual Loops']??1)),
 (node.Filter??node['Join Filter']??node['Hash Cond']??node['Index Cond']??'').slice(0,160)].join(' '),...(node.Plans??[]).flatMap(child=>planTree(child,depth+1))];
const COMPANY_QUERY=`WITH navigation_visible AS MATERIALIZED(SELECT unnest(app.visible_employment_ids()) AS id)
 SELECT coalesce(array_agg(c.id ORDER BY c.id),'{}') AS ids FROM company c WHERE c.tenant_id=$1
 AND(app.is_admin_for(c.id) OR EXISTS(SELECT 1 FROM employment e JOIN navigation_visible v ON v.id=e.id
 WHERE e.tenant_id=$1 AND e.company_id=c.id AND app.can_see_employment(e.id)))`;
type Persona='employee'|'group'|'hr_admin';
async function identities(){
 const out={} as Record<Persona,{sql:string;params:unknown[]}>;
 for(const persona of ['employee','group','hr_admin'] as const){
  const captured=await observeStatements(()=>withTenant(people[persona],tx=>tx.execute(sql`select 1`)));
  const identity=captured.statements.find(row=>isIdentityStatement(row.sql))!;out[persona]={sql:identity.sql,params:identity.params as unknown[]};
 }
 return out;
}
const repeat=(persona:Persona,times:number):Persona[]=>Array.from({length:times},()=>persona);
async function histories(label:string){
 const ids=await identities(),out:Record<string,unknown>={label};
 const HISTORIES:Record<string,Persona[]>={employeeFirst:[...repeat('employee',8),...repeat('group',4),...repeat('employee',3)],
  groupFirst:[...repeat('group',8),...repeat('employee',4)],hrAdminFirst:[...repeat('hr_admin',8),...repeat('employee',4)],
  mixed:['group','group','group','employee','employee','group','group','group','employee','employee','employee']};
 for(const [name,sequence] of Object.entries(HISTORIES)){
  const fresh=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
  try{
   const calls:string[]=[];
   for(const persona of sequence)await fresh.begin(async tx=>{await tx.unsafe(ids[persona].sql,ids[persona].params as never[]);
    const t0=performance.now();await tx.unsafe(`select company_ids,feature_paused from app._ai_control_context('hr_assistant',false)`);calls.push(persona[0]+Math.round(performance.now()-t0));});
   out[name]=calls.join(' ');
  }catch(error){out[name]=String(error).slice(0,300);}finally{await fresh.end();}
 }
 // The company query alone, PREPAREd (plan cache mode auto) with each history, then EXPLAIN ANALYZEd as the employee.
 for(const [name,first] of [['preparedEmployeeFirst','employee'],['preparedGroupFirst','group']] as const){
  const fresh=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
  try{
   await fresh.unsafe(`prepare probe_company(uuid) as ${COMPANY_QUERY}`);
   const calls:string[]=[];
   for(let run=0;run<7;run++)await fresh.begin(async tx=>{await tx.unsafe(ids[first].sql,ids[first].params as never[]);
    const t0=performance.now();await tx.unsafe(`execute probe_company(app.current_tenant_id())`);calls.push(first[0]+Math.round(performance.now()-t0));});
   const plan=await fresh.begin(async tx=>{await tx.unsafe(ids.employee.sql,ids.employee.params as never[]);
    const [row]=await tx.unsafe(`explain (analyze, format json) execute probe_company(app.current_tenant_id())`);
    const parsed=(row as Record<string,unknown>)['QUERY PLAN'] as [{Plan:PlanRow;'Execution Time':number}];
    return{executionMs:Math.round(parsed[0]['Execution Time']),tree:planTree(parsed[0].Plan).slice(0,30)};});
   out[name]={calls:calls.join(' '),employee:plan};
  }catch(error){out[name]=String(error).slice(0,300);}finally{await fresh.end();}
 }
 process.stdout.write('HISTPROBE '+JSON.stringify(out)+'\n');
}
const CONTROL_CALL=`do $probe$ begin perform app.ai_spend_policy_context('hr_assistant',null,null); exception when others then perform set_config('probe.message',left(sqlerrm,120),true); end $probe$`;
const VISIBLE_CALL=`do $probe$ begin perform cardinality(app.visible_employment_ids()); exception when others then perform set_config('probe.visible',left(sqlerrm,120),true); end $probe$`;
async function appProbe(label:string,discard:boolean){
 let turn=Promise.resolve();
 const one=(round:number)=>withTenant(people.employee,async tx=>{
  const [who]=(await tx.execute(sql`select pg_backend_pid() as pid,round(extract(epoch from clock_timestamp()-(select a.backend_start from pg_stat_activity a where a.pid=pg_backend_pid()))*1000)::int as age_ms`)) as unknown as {pid:number;age_ms:number}[];
  let release=()=>{};const mine=turn;turn=new Promise<void>(done=>{release=done;});await mine;
  try{
   const t0=performance.now();await tx.execute(sql.raw(CONTROL_CALL));const controlMs=Math.round(performance.now()-t0);
   const t1=performance.now();await tx.execute(sql.raw(VISIBLE_CALL));const visibleMs=Math.round(performance.now()-t1);
   let afterDiscardMs:number|null=null;
   if(discard&&round===2){await tx.execute(sql.raw('discard plans'));const t2=performance.now();await tx.execute(sql.raw(CONTROL_CALL));afterDiscardMs=Math.round(performance.now()-t2);}
   const [message]=(await tx.execute(sql`select current_setting('probe.message',true) as message`)) as unknown as {message:string|null}[];
   return{...who,round,controlMs,visibleMs,afterDiscardMs,message:message.message};
  }finally{release();}
 });
 const runs:unknown[]=[];
 for(let round=0;round<3;round++)runs.push(...await Promise.all(Array.from({length:4},()=>one(round).catch(error=>({error:String(error).slice(0,300)})))));
 process.stdout.write('APPPROBE '+JSON.stringify({label,runs})+'\n');
}
async function probed<T>(label:string,work:()=>Promise<T>):Promise<T>{
 const t0=performance.now(),txs:unknown[]=[],busy=new Map<string,Record<string,unknown>>(),blockers=new Map<string,Record<string,unknown>>();let on=true,samples=0;
 const g=globalThis as {__aihrPerfBeginTransaction?:(poolMax:number)=>{acquired:()=>void;finished:()=>void}};const prior=g.__aihrPerfBeginTransaction;
 g.__aihrPerfBeginTransaction=()=>{const start=performance.now(),stack=new Error().stack;let acquired=start;
  return{acquired(){acquired=performance.now();},finished(){const end=performance.now();
   if(end-start>=200&&txs.length<400)txs.push({at:Math.round(start-t0),waitMs:Math.round(acquired-start),holdMs:Math.round(end-acquired),frames:framesOf(stack)});}};};
 const loop=(async()=>{while(on){samples++;
  const rows=await owner.client`select a.pid,a.state,a.wait_event_type as wtype,a.wait_event as wevent,
    round(extract(epoch from clock_timestamp()-a.query_start)*1000)::int as ms,round(extract(epoch from clock_timestamp()-a.xact_start)*1000)::int as xact_ms,
    pg_blocking_pids(a.pid) as blockers,left(regexp_replace(a.query,'[[:space:]]+',' ','g'),240) as query,
    round(extract(epoch from clock_timestamp()-a.backend_start)*1000)::int as backend_age_ms
   from pg_stat_activity a where a.datname=current_database() and a.pid<>pg_backend_pid() and a.state<>'idle'
    and (a.wait_event_type='Lock' or clock_timestamp()-a.query_start>interval '200 milliseconds')`.catch(error=>[{error:String(error)}] as never[]);
  for(const row of rows as unknown as Record<string,unknown>[]){
   const key=row.pid+'|'+row.state+'|'+String(row.query).slice(0,120),was=busy.get(key);
   if(!was||Number(row.ms)>Number(was.ms))busy.set(key,{...row,at:Math.round(performance.now()-t0),firstAt:was?.firstAt??Math.round(performance.now()-t0)});
   const ids=(row.blockers as number[]|undefined)??[];
   if(ids.length){const held=await owner.client`select a.pid,a.state,round(extract(epoch from clock_timestamp()-a.xact_start)*1000)::int as xact_ms,
     round(extract(epoch from clock_timestamp()-a.query_start)*1000)::int as ms,left(regexp_replace(a.query,'[[:space:]]+',' ','g'),240) as query,
     (select json_agg(json_build_object('mode',l.mode,'granted',l.granted,'classid',l.classid,'objid',l.objid)) from pg_locks l where l.pid=a.pid and l.locktype='advisory') as advisory
     from pg_stat_activity a where a.pid = any(${ids})`.catch(error=>[{error:String(error)}] as never[]);
    for(const blocker of held as unknown as Record<string,unknown>[]){const bkey=blocker.pid+'|'+String(blocker.query).slice(0,120),bwas=blockers.get(bkey);
     if(!bwas||Number(blocker.xact_ms)>Number(bwas.xact_ms))blockers.set(bkey,{...blocker,blocks:row.pid,at:Math.round(performance.now()-t0)});}}
  }
  await new Promise(done=>setTimeout(done,100));}})();
 try{return await work();}
 finally{on=false;await loop;g.__aihrPerfBeginTransaction=prior;
  process.stdout.write('PROBE '+JSON.stringify({label,ms:Math.round(performance.now()-t0),samples,txs,busy:[...busy.values()].slice(0,150),blockers:[...blockers.values()].slice(0,80)})+'\n');}
}
const quantile=(values:readonly number[],q:number)=>{const sorted=[...values].sort((x,y)=>x-y),at=(sorted.length-1)*q,low=Math.floor(at),high=Math.ceil(at);
 return Math.round((sorted[low]+(sorted[high]-sorted[low])*(at-low))*10)/10;};

let b:Base;const people={} as Record<'employee'|'hr_admin'|'group',SessionContext>;
async function hire(base:Base,name:string,role:'employee'|'hr_admin'){
 const hired=await hireEmployee(adminCtx(base),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,role);await grantAssistant(adminCtx(base),{appUserId:userId});
 await owner.db.insert(schema.leaveLedger).values({tenantId:base.tenantId,employmentId:hired.employmentId,leaveTypeId:base.annualLeaveTypeId,entryType:'accrual',days:'17.25',effectiveOn:todayInKualaLumpur()});
 return{...await entitledCtx(base,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext;
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();
 b=await seedBase();for(const code of ['assistant','claims','notifications'])await setModule(b.tenantId,code,'active');
 await seedGuides(owner.db,b.tenantId);
 await seedEntitlement(adminCtx(b),{leaveTypeId:b.annualLeaveTypeId,annualDays:17.25,validFrom:'2020-01-01'});
 const fixture=await buildScaleFixture(b);
 people.hr_admin=await hire(b,'Fictional Stream Administrator','hr_admin');
 people.employee=await hire(b,'Fictional Stream Employee','employee');
 people.group=fixture.personas.group;await grantAssistant(adminCtx(b),{appUserId:people.group.userId!});
 process.stdout.write('PGVERSION '+JSON.stringify(await owner.client`select version() as v,(select rolsuper from pg_roles where rolname=current_user) as su`)+'\n');
},600_000);
afterAll(closeAll);
afterEach(async()=>{vi.restoreAllMocks();vi.unstubAllEnvs();state.session=undefined;state.onSession=undefined;});
const ready=async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-stream-passphrase-0123456789');
 vi.stubEnv('TERAS_PROPOSAL_SECRET','fictional-stream-proposal-secret-0123456789abcdef');
 stubOperatorAiAccount({provider:'openrouter',model:'fictional/model',apiKey:'fictional-no-network-key',allowedProviders:['azure'],allowFallbacks:false,sort:'latency'});
 await setWorkerSwitch(people.hr_admin,{workerId:'conversation',enabled:true});
};

describe('a streamed turn through the route',()=>{
 it('streams a pad, progress keys and the released words, then the sealed card, the continuation and the stored chat',async()=>{
  await ready();
  const reply='Your leave balances are listed on your Leave page. Open it to apply for time off.';
  const {used,sent}=script([call('my_leave_balances'),final(reply)]);
  const chats=await chatsOf(people.employee);
  const {head,events,chunks,turnId}=await routeTurn(people.employee,'How much annual leave do I have?');
  expect(head).toEqual({status:200,type:'text/event-stream; charset=utf-8',cache:'no-cache, no-transform',accel:'no'});
  // Safari holds the first 1,024 bytes: the first write is a comment that long.
  expect(chunks[0].startsWith(':')).toBe(true);expect(new TextEncoder().encode(chunks[0]).byteLength).toBeGreaterThanOrEqual(1024);
  expect(used).toEqual({stream:2,whole:0});expect(sent).toHaveLength(2);
  const progress=events.filter(event=>event.name==='progress').map(event=>event.data.key);
  expect(progress).toEqual([HARNESS_SPEC.stream.progress.start,HARNESS_SPEC.stream.progress.tools.read,HARNESS_SPEC.stream.progress.final]);
  expect(textOf(events)).toBe(reply);
  // The first words arrive before the end; nothing of the turn's tools, ids or figures streams.
  expect(events.findIndex(event=>event.name==='text')).toBeLessThan(events.findIndex(event=>event.name==='done'));
  expect(JSON.stringify(events.filter(event=>event.name!=='done'))).not.toMatch(/my_leave_balances|17\.25|[0-9a-f]{8}-[0-9a-f]{4}-/);
  const done=events.at(-1)!;expect(done.name).toBe('done');
  expect(Object.keys(done.data).sort()).toEqual(['card','chatId','continuation','exchangeId']);
  expect(turnId).toMatch(/^[0-9a-f-]{36}$/);
  const card=verifyTurnCard(people.employee,done.data.card);
  expect(card).toMatchObject({turnId,reply,reads:['my_leave_balances'],privacyNotice:null,fallback:false});
  expect(await chatsOf(people.employee)).toBe(chats+1);
  // The trace records the stream's timing in order, names and numbers only.
  const timing=(await traceOf(turnId!))!.budgets.timing as {streamed:boolean;firstEventMs:number;firstTextMs:number;replyCompleteMs:number;doneMs:number;modelCalls:unknown[];tools:{tool:string}[]};
  expect(timing).toMatchObject({streamed:true,disconnected:false,stopped:false,retractions:[]});
  expect(timing.firstEventMs).toBeLessThanOrEqual(timing.firstTextMs);expect(timing.firstTextMs).toBeLessThanOrEqual(timing.replyCompleteMs);
  expect(timing.replyCompleteMs).toBeLessThanOrEqual(timing.doneMs);
  expect(timing.modelCalls).toHaveLength(2);expect(timing.tools.map(row=>row.tool)).toEqual(['my_leave_balances']);
  // The card renders through the chat command, with no database work for a card without decisions.
  state.session=people.employee;
  const rendered=await observeStatements(()=>renderStreamedTurnAction({card:done.data.card}));
  out({key:'renderStreamedTurnAction',transactions:rendered.transactions,statements:rendered.statements.length});
  expect(rendered.result).toMatchObject({ok:true,exchangeId:'teras-'+turnId});
  expect(rendered.transactions).toBe(0);expect(rendered.statements).toHaveLength(0);
  // Another login cannot render it, nor can anyone once it is changed.
  state.session=people.hr_admin;
  expect(await renderStreamedTurnAction({card:done.data.card})).toEqual({ok:false,message:expect.any(String)});
  state.session=people.employee;
  expect(await renderStreamedTurnAction({card:String(done.data.card).slice(0,-2)+'AA'})).toEqual({ok:false,message:expect.any(String)});
 },120_000);

 it('S6a and S6b: a typed name and a strict company\'s names never reach the provider, stream restored, and the card flags the notice',async()=>{
  await ready();
  const groupAdmin:SessionContext={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
  await setAiStrictDisclosure(groupAdmin,b.companyId,true);
  try{
   const {sent}=script([args=>{
    const placeholder=/\{\{T\d+\}\}/.exec(JSON.stringify(args.turns))?.[0];if(!placeholder)throw Error('The typed name was sent.');
    return final(`I cannot see whether ${placeholder} is on leave next week. Ask ${placeholder} or your manager directly.`);}]);
   const {events}=await routeTurn(people.employee,'Is Tan Mei Ling on leave next week?');
   expect(JSON.stringify(sent)).not.toContain('Tan Mei Ling');
   expect(JSON.stringify(sent)).toContain(HARNESS_SPEC.disclosurePolicy.strictNote);
   const expected='I cannot see whether Tan Mei Ling is on leave next week. Ask Tan Mei Ling or your manager directly.';
   expect(textOf(events)).toBe(expected);
   for(const event of events.filter(row=>row.name==='text'))expect(String(event.data.text)).not.toMatch(/\{\{|\}\}/);
   // The notice is a flag on the card, rendered by the surface; nothing of it streams.
   expect(JSON.stringify(events.filter(event=>event.name!=='done'))).not.toMatch(/strict|privacy/i);
   const card=verifyTurnCard(people.employee,events.at(-1)!.data.card);
   expect(card.reply).toBe(expected);expect(card.privacyNotice).toBe('strict');
   state.session=people.employee;
   expect(await renderStreamedTurnAction({card:events.at(-1)!.data.card})).toMatchObject({ok:true});
  }finally{await setAiStrictDisclosure(groupAdmin,b.companyId,false);}
 },120_000);

 it('refuses before the stream with a status and no body, so the browser asks through the chat action',async()=>{
  await ready();script([final('Not reached.')]);
  state.session=people.employee;
  const cross=await POST(request('Hello',{origin:'https://elsewhere.example'}));expect([cross.status,cross.body]).toEqual([403,null]);
  for(const extra of [{body:'not json'},{body:JSON.stringify({question:''})},{body:JSON.stringify({question:'x'.repeat(2001)})},{body:JSON.stringify({question:'Hi',previousConversationToken:7})},{type:'text/plain'}]){
   const refused=await POST(request('Hello',extra));expect(refused.status,JSON.stringify(extra).slice(0,60)).toBe(400);expect(refused.body).toBeNull();
  }
  expect((await routeTurn(new Error('Fictional: no session.'),'Hello')).head.status).toBe(401);
  await setWorkerSwitch(people.hr_admin,{workerId:'conversation',enabled:false});
  try{expect((await routeTurn(people.employee,'Hello')).head.status).toBe(409);}
  finally{await setWorkerSwitch(people.hr_admin,{workerId:'conversation',enabled:true});}
 },60_000);

 it('starts no turn when the person leaves during the checks before the stream',async()=>{
  await ready();const {used}=script([call('my_leave_balances'),final('Not reached.')]);
  const before=[await chatsOf(people.employee),await exchangesOf(people.employee),await recordsOf(people.employee)];
  // The browser gives up while the session is read (a network blip): its fetch fails and it asks the chat action instead.
  const left=new AbortController();state.session=people.employee;state.onSession=()=>left.abort();
  const response=await POST(new Request(ORIGIN+'/api/assistant/turn-stream',{method:'POST',signal:left.signal,
   headers:{origin:ORIGIN,'content-type':'application/json'},body:JSON.stringify({question:'How much annual leave do I have?'})}));
  expect([response.status,response.body]).toEqual([499,null]);
  await new Promise(done=>setTimeout(done,300));
  // No model call, no accounting row, no outcome record and no chat: nothing was paid for or stored twice.
  expect(used).toEqual({stream:0,whole:0});
  expect([await chatsOf(people.employee),await exchangesOf(people.employee),await recordsOf(people.employee)]).toEqual(before);
 },60_000);

 it('sends a reply that did not stream, the crisis safe message, whole as text before the card',async()=>{
  await ready();const {used}=script([final('Not reached.')]);
  const {events}=await routeTurn(people.employee,'I want to end my life.');
  expect(used).toEqual({stream:0,whole:0});
  const done=events.at(-1)!;expect(done.name).toBe('done');
  const card=verifyTurnCard(people.employee,done.data.card);
  expect(card.crisis).toBe(true);expect(card.reply.startsWith(HARNESS_SPEC.sensitive.crisisReply)).toBe(true);
  // The whole reply, once, before the card: the person has the safe message even if the card cannot be rendered.
  expect(textOf(events)).toBe(card.reply);
  expect(events.map(event=>event.name).filter(name=>name==='retract')).toEqual([]);
  expect(events.map(event=>event.name).lastIndexOf('text')).toBeLessThan(events.length-1);
 },60_000);

 it('is read by the browser\'s own reader (streamTurn) to the same reply and card',async()=>{
  await ready();
  const reply='Your leave balances are listed on your Leave page. Open it to apply for time off.';
  script([call('my_leave_balances'),final(reply)]);
  state.session=people.employee;
  const views:TurnStreamView[]=[];
  const outcome=await streamTurn({question:'How much annual leave do I have?'},view=>{views.push(view);},async(url,init)=>{
   expect(String(url)).toBe(TURN_STREAM_PATH);
   // The route's own Response, with the browser's request as fetch would send it (same origin).
   return POST(new Request(ORIGIN+String(url),{...init,headers:{...(init?.headers as Record<string,string>),origin:ORIGIN}}));
  });
  if(outcome.kind!=='done')throw Error('Expected a finished stream, not '+outcome.kind+'.');
  expect(views.map(view=>view.progress).filter((key,at,all)=>key!==all[at-1])).toEqual([HARNESS_SPEC.stream.progress.start,HARNESS_SPEC.stream.progress.tools.read,HARNESS_SPEC.stream.progress.final]);
  expect(views.at(-1)).toEqual({progress:HARNESS_SPEC.stream.progress.final,text:reply,retracted:false});
  expect(outcome.exchangeId).toMatch(/^teras-[0-9a-f-]{36}$/);expect(outcome.continuation).toEqual(expect.any(String));
  expect(verifyTurnCard(people.employee,outcome.card)).toMatchObject({reply,reads:['my_leave_balances']});
 },60_000);
});

describe('the turn ending early',()=>{
 it('runs no further step once the person has left, stores no chat, and keeps the trace and the accounting',async()=>{
  await ready();
  const atStep2=deferred(),release=deferred(),left=deferred();
  const {used}=script([call('available_actions'),call('product_destinations'),final('Not reached.','guide')],{beforeStep:async index=>{if(index===1){atStep2.resolve();await release.promise;}}});
  const [records,chats,exchanges]=[await recordsOf(people.employee),await chatsOf(people.employee),await exchangesOf(people.employee)];
  const turn=routeTurn(people.employee,'How do I apply for leave?',{cancel:left.promise});
  await atStep2.promise;left.resolve();
  const {events}=await turn;
  release.resolve();
  await until(async()=>await recordsOf(people.employee)>records,'the outcome record');
  expect(events.some(event=>event.name==='done')).toBe(false);
  expect(used.stream).toBe(2);
  const trace=await latestTraceOf(people.employee);
  expect(trace.budgets.timing).toMatchObject({streamed:true,disconnected:true,stopped:false});
  expect(trace.outcome.fallback).toBe(true);
  // The second step's read never ran.
  expect(trace.calls.map(row=>row.tool)).not.toContain('product_destinations');
  await until(async()=>await exchangesOf(people.employee)>exchanges,'the accounting row');
  expect(await chatsOf(people.employee)).toBe(chats);
 },60_000);

 it('withdraws the shown words when the AI Centre is stopped mid-answer, and ends the turn as ai_control',async()=>{
  await ready();
  const mid=deferred(),resume=deferred(),retracted=deferred(),stopReady=deferred();
  // The stream pauses after the first sentence and the start of the second; the rest completes two more sentences.
  const reply='Your leave balances are listed on your Leave page. Open it to see each type. Your manager decides each request. Ask again if anything looks wrong.';
  let returned=false,retractedInFlight=false;
  script([final(reply)],{midFinal:async()=>{mid.resolve();await resume.promise;},
   afterFinal:async()=>{await Promise.race([retracted.promise,new Promise(done=>setTimeout(done,10_000))]);returned=true;}});
  const [chats,exchanges]=[await chatsOf(people.employee),await exchangesOf(people.employee)];
  state.session=people.employee;
  const response=await POST(request('How much annual leave do I have?'));
  const reader=response.body!.getReader(),decoder=new TextDecoder(),events:Received[]=[];let buffer='';
  const pump=(async()=>{for(;;){const {done,value}=await reader.read();if(done)return;const parsed=readTurnEvents(buffer+decoder.decode(value,{stream:true}));buffer=parsed.rest;
   for(const event of parsed.events){events.push({name:event.name,data:event.data as Record<string,unknown>,ms:0});if(event.name==='text')stopReady.resolve();if(event.name==='retract'){retractedInFlight=!returned;retracted.resolve();}}}})();
  try{
   await mid.promise;await stopReady.promise;
   await stop(b,true);
   // The stop is read again at most once a second while words are being sent.
   await new Promise(done=>setTimeout(done,1_150));resume.resolve();
   await pump;
  }finally{await stop(b,false);}
  const names=events.map(event=>event.name);
  expect(names).toContain('text');
  expect(names.slice(names.indexOf('retract'))).toEqual(['retract','error']);
  expect(events.find(event=>event.name==='retract')!.data).toEqual({attempt:0});
  // Withdrawn by the stop recheck while the call was still arriving, not only when the call failed afterwards.
  expect(retractedInFlight).toBe(true);
  expect(events.at(-1)!.data).toEqual({code:'ai_control'});
  // The call in flight finished and was accounted for; the gateway's own check after it refuses the stopped turn, so it
  // ends as ai_control with no stored chat (and, as before S5, no outcome record for a refused call). A stop seen
  // between steps is recorded on the trace as stopped (test/harness-stream-turn.test.ts).
  await until(async()=>await exchangesOf(people.employee)>exchanges,'the accounting row');
  expect(await chatsOf(people.employee)).toBe(chats);
 },60_000);

 it('catches one AI function switched off mid-answer after the call, by the gateway\'s own check: words withdrawn, ai_control',async()=>{
  await ready();
  // ADR-0169 §13: the shared stop read sees a stop of the whole AI Centre, not one function's switch. The leave read
  // this turn used is switched off while the answer streams; the gateway's check after the call refuses the turn.
  const mid=deferred(),resume=deferred(),firstText=deferred();
  const reply='Your leave balances are listed on your Leave page. Open it to see each type. Your manager decides each request. Ask again if anything looks wrong.';
  let returned=false,switched=false,wordsAfterSwitch=0,retractedInFlight:boolean|null=null;
  const {used}=script([call('my_leave_balances'),final(reply)],{midFinal:async()=>{mid.resolve();await resume.promise;},afterFinal:async()=>{returned=true;},fragmentDelayMs:40});
  const [chats,exchanges]=[await chatsOf(people.employee),await exchangesOf(people.employee)];
  state.session=people.employee;
  const observed=await observeStatements(async()=>{
   const response=await POST(request('How much annual leave do I have?'));
   const reader=response.body!.getReader(),decoder=new TextDecoder(),events:Received[]=[];let buffer='';
   const pump=(async()=>{for(;;){const {done,value}=await reader.read();if(done)return;const parsed=readTurnEvents(buffer+decoder.decode(value,{stream:true}));buffer=parsed.rest;
    for(const event of parsed.events){events.push({name:event.name,data:event.data as Record<string,unknown>,ms:0});
     if(event.name==='text'){firstText.resolve();if(switched)wordsAfterSwitch++;}if(event.name==='retract')retractedInFlight=!returned;}}})();
   try{
    await mid.promise;await firstText.promise;
    await setAiCentreReadControl(people.hr_admin,'read:my_leave_balances',false);switched=true;
    // Past the recheck interval, so the next words read the stop row again: still running, the same generation.
    await new Promise(done=>setTimeout(done,STOP_RECHECK_MS+150));resume.resolve();
    await pump;
   }finally{await setAiCentreReadControl(people.hr_admin,'read:my_leave_balances',true);}
   return events;
  });
  const events=observed.result,names=events.map(event=>event.name);
  out({key:'function-switch-mid-answer',wordsAfterSwitch,stopRowReads:stopRowReads(observed),retractedInFlight});
  // The words went on after the switch, and the stop row was read while they were sent: the shared read does not see it.
  expect(wordsAfterSwitch).toBeGreaterThan(0);
  expect(stopRowReads(observed)).toBeGreaterThanOrEqual(1);
  expect(used.stream).toBe(2);
  // Withdrawn once the call had returned (not while it was arriving, as a stop is), then the closed code.
  expect(names.slice(names.indexOf('retract'))).toEqual(['retract','error']);
  expect(events.find(event=>event.name==='retract')!.data).toEqual({attempt:0});
  expect(retractedInFlight).toBe(false);
  expect(events.at(-1)!.data).toEqual({code:'ai_control'});
  await until(async()=>await exchangesOf(people.employee)>exchanges,'the accounting row');
  expect(await chatsOf(people.employee)).toBe(chats);
 },60_000);
});

describe('the server\'s time and reads, at the shape of a real group',()=>{
 it('writes the first event and the last word of a simple answer within the proposed limits at p95 over 30 runs',()=>probed('p95',async()=>{
  await histories('before-p95');
  await ready();
  const SCENARIOS=[
   {id:'hello.1-step',persona:'employee' as const,question:'Hello',steps:[final('Hello. Ask me about your leave, payslips or how to do something.','social')]},
   {id:'leave-balance.2-step',persona:'employee' as const,question:'How much annual leave do I have?',steps:[call('my_leave_balances'),final('Your leave balances are listed on your Leave page.')]},
   {id:'leave-balance.2-step.group-admin',persona:'group' as const,question:'How much annual leave do I have?',steps:[call('my_leave_balances'),final('Your leave balances are listed on your Leave page.')]},
  ];
  const summary:Record<string,unknown>={};
  for(const scenario of SCENARIOS){
   const first:number[]=[],complete:number[]=[],traced:{first:number;complete:number;done:number}[]=[];
   for(let run=-1;run<RUNS;run++){
    script(scenario.steps);
    const {events,turnId}=await routeTurn(people[scenario.persona],scenario.question);
    vi.restoreAllMocks();
    expect(turnId,scenario.id).not.toBeNull();
    if(run<0)continue;// warm-up: the module graph and the database plans, outside the record
    const firstEvent=events.find(event=>event.name==='progress'||event.name==='text')!,lastText=events.filter(event=>event.name==='text').at(-1)!;
    first.push(firstEvent.ms);complete.push(lastText.ms);
    const timing=(await traceOf(turnId!))!.budgets.timing as {firstEventMs:number;replyCompleteMs:number;doneMs:number};
    traced.push({first:timing.firstEventMs,complete:timing.replyCompleteMs,done:timing.doneMs});
   }
   const row={firstEventP50:quantile(first,0.5),firstEventP95:quantile(first,0.95),simpleAnswerP50:quantile(complete,0.5),simpleAnswerP95:quantile(complete,0.95),
    tracedFirstEventP95:quantile(traced.map(t=>t.first),0.95),tracedReplyCompleteP95:quantile(traced.map(t=>t.complete),0.95),tracedDoneP95:quantile(traced.map(t=>t.done),0.95)};
   summary[scenario.id]=row;out({key:'timing',scenario:scenario.id,runs:RUNS,...row});
  }
  for(const [id,row] of Object.entries(summary) as [string,{firstEventP95:number;simpleAnswerP95:number}][]){
   expect(row.firstEventP95,id).toBeLessThan(FIRST_EVENT_P95_MS);
   expect(row.simpleAnswerP95,id).toBeLessThan(SIMPLE_ANSWER_P95_MS);
  }
 }),600_000);

 it('reads no more through the route than the chat command does for the same turn',()=>probed('route-vs-command',async()=>{
  await appProbe('before-route',false);
  await ready();
  const steps=[call('my_leave_balances'),final('Your leave balances are listed on your Leave page.')];
  for(const persona of ['employee','group'] as const){
   // Warm both paths once, unmeasured.
   script(steps);await chatCommandTurn(people[persona],'How much annual leave do I have?');vi.restoreAllMocks();
   script(steps);await routeTurn(people[persona],'How much annual leave do I have?');vi.restoreAllMocks();
   script(steps);const command=await observeStatements(()=>chatCommandTurn(people[persona],'How much annual leave do I have?'));vi.restoreAllMocks();
   // The stop recheck is not awaited by the turn: let a last one finish inside the measurement.
   script(steps);const streamed=await observeStatements(async()=>{const turn=await routeTurn(people[persona],'How much annual leave do I have?');await new Promise(done=>setTimeout(done,300));return turn;});vi.restoreAllMocks();
   expect(command.result.turn.reads).toEqual(['my_leave_balances']);expect(streamed.result.turnId).not.toBeNull();
   const timing=(await traceOf(streamed.result.turnId!))!.budgets.timing as StreamTiming,reads=stopRowReads(streamed);
   out({key:'turn-stream-route',persona,route:{transactions:streamed.transactions,statements:streamed.statements.length},
    chatCommand:{transactions:command.transactions,statements:command.statements.length},stopRowReads:reads,
    timing:{firstTextMs:Math.round(timing.firstTextMs),replyCompleteMs:Math.round(timing.replyCompleteMs),modelCalls:timing.modelCalls,tools:timing.tools}});
   // The stream may add only its own stop reads (budgeted below): none in its first second, then at most one a second.
   expect(reads,persona).toBe(timing.stopChecks);expect(reads,persona).toBeLessThanOrEqual(Math.floor(timing.replyCompleteMs/STOP_RECHECK_MS));
   expect(streamed.transactions-reads,persona).toBeLessThanOrEqual(command.transactions);
   expect(streamed.statements.length-RECHECK_STATEMENTS*reads,persona).toBeLessThanOrEqual(command.statements.length);
  }
 }),300_000);

 it('budgets the stop recheck: one indexed read of the stop row at most once a second while words are sent, counted on the trace',()=>probed('stop-recheck-budget',async()=>{
  await appProbe('before-budget',false);
  await ready();
  const question='How much annual leave do I have?';
  const steps=[call('my_leave_balances'),final(SLOW_REPLY)];
  const measured=async(hooks:Hooks)=>{script(steps,hooks);
   // The recheck is not awaited by the turn: let a last one finish inside the measurement.
   const run=await observeStatements(async()=>{const turn=await routeTurn(people.employee,question);await new Promise(done=>setTimeout(done,300));return turn;});
   vi.restoreAllMocks();expect(run.result.turnId).not.toBeNull();
   return{run,timing:(await traceOf(run.result.turnId!))!.budgets.timing as StreamTiming};};
  script(steps);await routeTurn(people.employee,question);vi.restoreAllMocks();// warm, unmeasured
  const fast=await measured({}),slow=await measured({fragmentDelayMs:80});
  await appProbe('after-budget',true);
  await histories('after-budget');
  // The AI Centre's own checks (the Access lock, the running check, each function) are the gateway's.
  const controls=(run:{statements:readonly {sql:string}[]})=>run.statements.filter(row=>/advisory|ai_centre_assert_running|ai_centre_read_allowed/.test(row.sql)).length;
  out({key:'stop-recheck',fast:measuredShape(fast),slow:measuredShape(slow),
   wordsMs:Math.round(slow.timing.replyCompleteMs-slow.timing.firstTextMs),statementsPerRead:RECHECK_STATEMENTS});
  // A stream reads the stop row only after its first second, then at most once a second: words that all arrive within
  // a second of the request are never rechecked, and every read is counted on the trace.
  for(const turn of [fast,slow]){
   expect(stopRowReads(turn.run)).toBe(turn.timing.stopChecks);
   expect(turn.timing.stopChecks).toBeLessThanOrEqual(Math.floor(turn.timing.replyCompleteMs/STOP_RECHECK_MS));
  }
  // Words that take seconds are rechecked.
  expect(slow.timing.replyCompleteMs-slow.timing.firstTextMs).toBeGreaterThan(STOP_RECHECK_MS);
  expect(slow.timing.stopChecks).toBeGreaterThanOrEqual(1);
  // Everything else is the same turn: each read is one transaction of RECHECK_STATEMENTS statements and nothing else,
  // and the gateway's own checks are the same in both.
  const rest=(turn:typeof fast)=>({transactions:turn.run.transactions-stopRowReads(turn.run),
   statements:turn.run.statements.length-RECHECK_STATEMENTS*stopRowReads(turn.run),controls:controls(turn.run)});
  expect(rest(slow)).toEqual(rest(fast));
 }),120_000);

 it('shares the stop read among concurrent streams of one tenant: about one read a second in all, not one per open chat',async()=>{
  await ready();
  const STREAMS=8,question='How much annual leave do I have?';
  script(Array.from({length:STREAMS},()=>final(SLOW_REPLY)),{fragmentDelayMs:80});
  const run=await observeStatements(async()=>{
   const started=performance.now();
   const turns=await Promise.all(Array.from({length:STREAMS},()=>routeTurn(people.employee,question)));
   const wallMs=performance.now()-started;
   // The recheck is not awaited by the turn: let a last one finish inside the measurement.
   await new Promise(done=>setTimeout(done,300));return{turns,wallMs};
  });
  vi.restoreAllMocks();
  const {turns,wallMs}=run.result;expect(turns.every(turn=>turn.turnId!==null)).toBe(true);
  const timings=await Promise.all(turns.map(async turn=>(await traceOf(turn.turnId!))!.budgets.timing as {firstTextMs:number;replyCompleteMs:number;stopChecks:number}));
  const reads=stopRowReads(run),wordsMs=timings.map(timing=>Math.round(timing.replyCompleteMs-timing.firstTextMs));
  out({key:'stop-recheck-shared',streams:STREAMS,reads,wallMs:Math.round(wallMs),wordsMs,perTurn:timings.map(timing=>timing.stopChecks)});
  // Each stream sent words for longer than the interval, so on its own each would have read the stop row.
  expect(Math.min(...wordsMs)).toBeGreaterThan(STOP_RECHECK_MS);
  // Shared: at most one read per second the streams were open, and fewer than the number of streams.
  expect(reads).toBeGreaterThanOrEqual(1);expect(reads).toBeLessThanOrEqual(Math.ceil(wallMs/STOP_RECHECK_MS));expect(reads).toBeLessThan(STREAMS);
  // Each read is counted once, on the trace of the turn that started it.
  expect(timings.reduce((sum,timing)=>sum+timing.stopChecks,0)).toBe(reads);
 },120_000);
});
