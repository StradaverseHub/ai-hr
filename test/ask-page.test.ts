/** AI-native P2-7, Ask on every page (web) — the pure parts, no database and no provider. Fictional values only.
 *
 *  1. The page's menu area (owner decision D4): a closed key worked out from the path, equal to the menu's own rows and
 *     areas (core/tool-catalogue/menu.ts), or none. Nothing else of the path is kept.
 *  2. The switch (D1): an operator server setting, off unless it lists the company; only the floating chat; with the
 *     contract unapproved, the old path with a note, never the fixed tools.
 *  3. The provider-data contract ask_page_turn_v1: declared for hr_assistant, approved for staging by the owner on 22 Dec
 *     2026 for the current transform digest only (any other digest, or an installation without the approval, is refused
 *     as unreviewed); its capture admits only the five fixed tools and final_answer, and refuses a request
 *     whose tool results or declarations hold a record id, without cleaning it.
 *  4. The runner's two hooks (spec v35): a fixed-tools turn is sent the fixedTools instructions and link note, a binding
 *     with its own disclosure discloses with the turn's ledger and policy (a throw withholds the result), and a result
 *     names the read it counts as. A native turn is unchanged. */
import {afterEach,describe,expect,it,vi} from 'vitest';
const review=vi.hoisted(()=>({askPage:'real' as 'real'|'approved'|'unapproved'}));
// Test isolation only, never an approval: `real` is the real record set (the owner approved ask_page_turn_v1 for staging on
// 22 Dec 2026, 01:11:34Z); `approved` holds it approved whatever the record set; `unapproved` stands for an installation or
// a transform digest without that approval, so the not-approved path stays tested now the real record exists.
vi.mock('../lib/ai/provider-data-reviews',async original=>{const actual=await original<typeof import('../lib/ai/provider-data-reviews')>();
 return{...actual,providerDataReviewStatus:(contractId:string)=>contractId!=='ask_page_turn_v1'||review.askPage==='real'?actual.providerDataReviewStatus(contractId)
  :review.askPage==='approved'?'approved':'pending'};});
import type {SessionContext} from '../db/client';
import {PAGE_MENU_AREAS,PAGE_MENU_AREA_KEYS,isPageMenuArea,pageMenuArea} from '../lib/ai/page-menu-area';
import {TOOL_MENU_AREAS,TOOL_MENU_ENTRIES} from '../core/tool-catalogue/menu';
import {FIXED_TOOL_NAMES} from '../core/tool-catalogue/fixed-tools';
import {ASK_PAGE_COMPANIES_VAR,askPageCompanies,askPageRoute} from '../core/teras-wiring/ask-page';
import {ASK_PAGE_CONTRACT,ASK_PAGE_DESCRIPTOR,ASK_PAGE_FINAL_TOOL,ASK_PAGE_TOOLS,captureAskPageTask,fingerprintAskPageTask} from '../lib/ai/ask-page-policy';
import {fingerprintTerasHarnessTask} from '../lib/ai/teras-harness-policy';
import {privateTaskDescriptor} from '../lib/ai/provider-task-registry';
import {PROVIDER_DATA_REVIEW_RECORDS,assertProviderDataContractReviewed,providerDataReviewStatus} from '../lib/ai/provider-data-reviews';
import {PROVIDER_DATA_TRANSFORM_SOURCE_DIGEST} from '../lib/ai/provider-data-source-manifest';
import {AiPrivacyGateError} from '../lib/ai/provider-privacy-error';
import {HARNESS_SPEC} from '../core/harness/spec';
import {HARNESS_TEST_ONLY,runTurn} from '../core/harness/runner';
import {InMemoryTaskMemoryStore} from '../core/harness/memory';
import {DisclosureLedger} from '../core/harness/disclosure';
import type {ToolBinding,ToolProvider} from '../core/harness/tools';
import {scriptedModel} from './harness-ratchet/scripted-model';
import {openDisclosure} from './helpers/turn-disclosure';

const COMPANY_A='0c4a7100-0000-4000-8000-00000000a001',COMPANY_B='0c4a7100-0000-4000-8000-00000000b002';
afterEach(()=>{vi.unstubAllEnvs();review.askPage='real';});

describe('the page\'s menu area (D4)',()=>{
 it('is the menu\'s own row and area for every tool, written out for the browser',()=>{
  // Worked out from the menu itself: each tool's row, with the area the tool is placed in. One area per row.
  const rows:Record<string,string>={};
  for(const [name,href] of Object.entries(TOOL_MENU_ENTRIES)){
   const area=TOOL_MENU_AREAS[name];expect(area,name).toBeDefined();
   expect(rows[href]===undefined||rows[href]===area,href+' has tools of two areas').toBe(true);rows[href]=area;
  }
  expect(PAGE_MENU_AREAS).toEqual(rows);
  expect([...PAGE_MENU_AREA_KEYS].sort()).toEqual([...new Set(Object.values(TOOL_MENU_AREAS))].sort());
 });
 it('is the longest menu row the path starts with, segment by segment, or none; never anything else of the path',()=>{
  const cases:readonly [unknown,string|null][]=[
   ['/leave','own_record'],['/leave/history','own_record'],['/leave/history/0c4a7100-0000-4000-8000-000000000001','own_record'],
   ['/approvals','approvals'],['/approvals/leave/42','approvals'],['/manage/my-team','team'],['/manage',null],['/manage/my-team-old',null],
   ['/attendance','admin'],['/attendance/requests','own_record'],['/attendance/request-status/7','own_record'],
   ['/payroll/transaction-view','admin'],['/payroll','admin'],['/me','own_record'],['/me/payslip','own_record'],['/me/lifecycle/tasks','own_record'],
   ['/admin/personnel/0c4a7100-0000-4000-8000-000000000002','admin'],['/admin/leave-config/settings','admin'],['/admin/leave-config',null],
   ['/recruitment','module_staff'],['/recruitment/approvals','module_staff'],['/recruitments',null],
   ['/lifecycle/v9','module_staff'],['/lifecycle/v9/onboarding','module_staff'],['/lifecycle',null],['/lifecycle/v90',null],
   ['/leaves',null],['/',null],['/assistant',null],
   ['//elsewhere.example/leave',null],['leave',null],['/leave?employee=7',null],['/leave#top',null],['/leave\\x',null],['/le ave',null],
   ['/'+'a'.repeat(600),null],[undefined,null],[null,null],[42,null],[{area:'admin'},null],['own_record',null],
  ];
  for(const [path,area] of cases)expect(pageMenuArea(path),String(path)).toBe(area);
 });
 it('accepts only the five closed keys',()=>{
  for(const key of ['own_record','team','approvals','admin','module_staff'])expect(isPageMenuArea(key)).toBe(true);
  for(const value of ['Admin','payroll_admin','/leave','/recruitment','staff','',null,undefined,1,{area:'admin'},['admin']])expect(isPageMenuArea(value),String(value)).toBe(false);
 });
});

describe('the switch (D1)',()=>{
 it('is off unless the operator setting lists the company, and a malformed setting is off for everyone',()=>{
  expect(askPageCompanies().size).toBe(0);expect(askPageRoute(COMPANY_A,true)).toBe('off');
  vi.stubEnv(ASK_PAGE_COMPANIES_VAR,'');expect(askPageRoute(COMPANY_A,true)).toBe('off');
  vi.stubEnv(ASK_PAGE_COMPANIES_VAR,' '+COMPANY_A.toUpperCase()+' ');expect([...askPageCompanies()]).toEqual([COMPANY_A]);
  expect(askPageRoute(COMPANY_B,true)).toBe('off');
  for(const value of [COMPANY_A+',yes',COMPANY_A+';'+COMPANY_B,'all','*',COMPANY_A+',,'+COMPANY_B,'true']){
   vi.stubEnv(ASK_PAGE_COMPANIES_VAR,value);expect(askPageCompanies().size,value).toBe(0);expect(askPageRoute(COMPANY_A,true),value).toBe('off');
  }
  vi.stubEnv(ASK_PAGE_COMPANIES_VAR,COMPANY_A+', '+COMPANY_B);expect([...askPageCompanies()].sort()).toEqual([COMPANY_A,COMPANY_B]);
 });
 it('applies only to the floating chat, and while the contract is not approved gives the old path with a note',()=>{
  vi.stubEnv(ASK_PAGE_COMPANIES_VAR,COMPANY_A);
  review.askPage='unapproved';
  expect(askPageRoute(COMPANY_A,false)).toBe('off');
  expect(askPageRoute(COMPANY_A,true)).toBe('unavailable');
  for(const value of [undefined,null,42,''])expect(askPageRoute(value,true)).toBe('off');
  review.askPage='approved';
  expect(askPageRoute(COMPANY_A,true)).toBe('fixed');expect(askPageRoute(COMPANY_A,false)).toBe('off');expect(askPageRoute(COMPANY_B,true)).toBe('off');
  // The real record set: the owner's staging approval, so a listed company gets the fixed tools.
  review.askPage='real';
  expect(askPageRoute(COMPANY_A,true)).toBe('fixed');expect(askPageRoute(COMPANY_B,true)).toBe('off');
 });
});

/** A request as the gateway model client builds it for a fixed-tools turn. */
const source=(tools:readonly string[]=[...ASK_PAGE_TOOLS,ASK_PAGE_FINAL_TOOL],toolResult='{"ok":true,"matches":[]}')=>({version:1 as const,
 messages:[{role:'system',content:'Fictional system text.'},{role:'user',content:'How much leave do I have?'},
  {role:'assistant',content:null,toolCalls:[{id:'call-1',name:'find',arguments:'{"query":"leave balance"}'}]},
  {role:'tool',toolCallId:'call-1',content:toolResult}],
 tools:tools.map(name=>({name,description:'Fictional '+name+'.',parameters:{type:'object',properties:{},required:[],additionalProperties:false}})),
 maxOutputTokens:1000,timeoutMs:60_000});
const refusedAs=(run:()=>unknown,reason:string)=>{let caught:unknown;try{run();}catch(error){caught=error;}
 expect(caught).toBeInstanceOf(AiPrivacyGateError);expect((caught as AiPrivacyGateError).reason).toBe(reason);};

describe('the provider-data contract ask_page_turn_v1',()=>{
 it('is declared for the Assistant\'s conversations; approved for this digest only, so any other digest is refused',()=>{
  expect(ASK_PAGE_CONTRACT).toBe('ask_page_turn_v1');
  expect([...ASK_PAGE_TOOLS]).toEqual([...FIXED_TOOL_NAMES]);expect(ASK_PAGE_FINAL_TOOL).toBe(HARNESS_SPEC.offer.finalTool);
  // The owner's staging approval (22 Dec 2026, 01:11:34Z): one record, bound to the current transform digest.
  const records=PROVIDER_DATA_REVIEW_RECORDS.filter(row=>row.contractId===ASK_PAGE_CONTRACT);
  expect(records).toHaveLength(1);expect(records[0].status).toBe('approved');expect(records[0].sourceDigest).toBe(PROVIDER_DATA_TRANSFORM_SOURCE_DIGEST);
  expect(providerDataReviewStatus(ASK_PAGE_CONTRACT)).toBe('approved');
  expect(()=>assertProviderDataContractReviewed(ASK_PAGE_CONTRACT,PROVIDER_DATA_TRANSFORM_SOURCE_DIGEST)).not.toThrow();
  // Not approved: a transform digest the approval was not given for is refused by the real gate, not cleaned.
  refusedAs(()=>assertProviderDataContractReviewed(ASK_PAGE_CONTRACT,'0'.repeat(64)),'unreviewed');
  review.askPage='unapproved';expect(providerDataReviewStatus(ASK_PAGE_CONTRACT)).toBe('pending');
  expect(privateTaskDescriptor(ASK_PAGE_CONTRACT,'hr_assistant',source())).toBe(ASK_PAGE_DESCRIPTOR);
  expect(ASK_PAGE_DESCRIPTOR.operation).toBe('conversation');
  refusedAs(()=>privateTaskDescriptor(ASK_PAGE_CONTRACT,'report_insight',source()),'unsupported');
 });
 it('admits only the five fixed tools and final_answer, each once, and has its own fingerprint',()=>{
  const captured=captureAskPageTask(source());
  expect((captured.args as {tools:{name:string}[]}).tools.map(tool=>tool.name)).toEqual([...ASK_PAGE_TOOLS,ASK_PAGE_FINAL_TOOL]);
  expect(captureAskPageTask(source(['find','final_answer'])).args).toBeDefined();
  expect(captureAskPageTask(source(['final_answer'])).args).toBeDefined();
  for(const tools of [['find'],['find','my_leave_balances','final_answer'],['find','find','final_answer'],['suggest_action','final_answer'],
   [...ASK_PAGE_TOOLS,'product_destinations','final_answer']])refusedAs(()=>captureAskPageTask(source(tools)),'unsupported');
  expect(fingerprintAskPageTask(source())).toMatch(/^[0-9a-f]{64}$/);
  expect(fingerprintAskPageTask(source())).not.toBe(fingerprintTerasHarnessTask(source()));
  expect(fingerprintAskPageTask(source())).toBe(fingerprintAskPageTask(source()));
 });
 it('refuses a tool result or declaration holding a record id, and never cleans it',()=>{
  for(const id of ['0c4a7100-0000-4000-8000-000000000001','0C4A7100-0000-4000-8000-000000000001','0c4a7100000040008000000000000001'])
   refusedAs(()=>captureAskPageTask(source(undefined,'{"ok":true,"leaveTypeId":"'+id+'"}')),'unsupported');
  const declared=source();declared.tools[0].description='Fictional 0c4a7100-0000-4000-8000-000000000001.';
  refusedAs(()=>captureAskPageTask(declared),'unsupported');
  // A handle, a placeholder and a longer digest are not record ids.
  expect(captureAskPageTask(source(undefined,'{"ok":true,"leaveTypeId":"ref-1","canApplyFor":"{{F1}} (10 to 20)","digest":"'+'ab'.repeat(32)+'"}')).args).toBeDefined();
 });
});

const employee:SessionContext={tenantId:'00000000-0000-4000-8000-0000000000aa',userId:'00000000-0000-4000-8000-0000000000bb',personId:'00000000-0000-4000-8000-0000000000cc',
 roles:['employee'],grants:[{role:'employee',companyId:null}]};
const SCOPE={companyId:'00000000-0000-4000-8000-0000000000dd',locale:'en'};
const RECORD='0c4a7100-0000-4000-8000-0000000000e1';
/** A fictional fixed-tools provider: a find with no read, and a read that discloses itself and issues a handle. */
function fixedProvider(options:{throwOnDisclose?:boolean}={}){
 const seen:{ledger:DisclosureLedger|null;policy:unknown}={ledger:null,policy:null};
 const spec=(name:string)=>({name,description:'Fictional '+name+'.',inputSchema:{type:'object',properties:{name:{type:'string'}},required:[],additionalProperties:false}}) as never;
 const find:ToolBinding={name:'find',kind:'context',entity:null,spec:spec('find'),identifierInputs:[],async run(){return{ok:true,readAs:null,content:{ok:true,matches:[{name:'leave.balance'}]}};}};
 const read:ToolBinding={name:'read',kind:'read',entity:null,spec:spec('read'),identifierInputs:[],
  async run(){return{ok:true,readAs:'leave.balance',content:{ok:true,secret:RECORD,figure:17.25}};},
  disclose(_content,ledger,policy){seen.ledger=ledger;seen.policy=policy;if(options.throwOnDisclose)throw Error('fictional disclosure failure');
   return{value:{ok:true,leaveTypeId:ledger.handle(RECORD,'leave.balance','leaveTypeId'),canApplyFor:ledger.figure(17.25,'leave.balance','canApplyFor')},
    applied:{tool:'leave.balance',entity:null,removed:[],banded:['canApplyFor'],handles:1,undeclared:[],withheld:[],identifiers:0,identifierKinds:[]}};}};
 const provider:ToolProvider=async()=>({bindings:[find,read],reviewRoutes:[],destinations:['/leave'],disclosure:openDisclosure()});
 return{provider,seen};
}
const systemOf=(model:ReturnType<typeof scriptedModel>,index=0)=>String(model.requests[index].messages[0].content);
const toolText=(model:ReturnType<typeof scriptedModel>,index:number)=>model.requests[index].messages.filter(message=>message.role==='tool').map(message=>String(message.content)).join('\n');

describe('the runner\'s fixed-tools hooks (spec v35)',()=>{
 it('sends the fixedTools instructions, discloses with the turn\'s own ledger and policy, and counts the read it names',async()=>{
  const {provider,seen}=fixedProvider();
  const model=scriptedModel([{calls:[{name:'find',args:{query:'leave'}},{name:'read',args:{name:'leave.balance'}}]},
   request=>{const tools=request.messages.filter(message=>message.role==='tool').map(message=>String(message.content)).join('\n');
    return{final:{reply:'You can apply for '+/\{\{F\d+\}\}/.exec(tools)![0]+' days.'}};}]);
  const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx:employee,conversationId:'c-1',question:'How much leave do I have?',scope:SCOPE,model,
   memory:new InMemoryTaskMemoryStore(),tools:provider,fixedTools:true});
  expect(systemOf(model)).toContain(HARNESS_SPEC.fixedTools.instructions[1]);
  expect(systemOf(model)).not.toContain(HARNESS_SPEC.instructions[1]);expect(systemOf(model)).not.toContain('product_destinations');
  // The binding's own disclosure ran with the turn's ledger: its figure is restored for the person, its handle stayed one.
  expect(seen.ledger).toBeInstanceOf(DisclosureLedger);expect(seen.policy).toMatchObject({strict:false,failed:false});
  expect(result.reply).toBe('You can apply for 17.25 days.');
  const sent=toolText(model,1);expect(sent).toContain('ref-1');expect(sent).not.toContain(RECORD);expect(sent).not.toContain('17.25');
  expect(seen.ledger!.resolveHandle('ref-1')).toBe(RECORD);
  // find is no read; the read counts as the catalogue tool it ran.
  expect(result.reads).toEqual(['leave.balance']);
 });
 it('restores a figure under the catalogue read\'s name only on a fixed-tools turn',async()=>{
  // The same bindings on a native turn: the figure is issued under leave.balance, which no native turn offers, so the
  // person is shown the spec's "not available" text, as for any read the caller is not offered.
  const {provider}=fixedProvider();
  const model=scriptedModel([{calls:[{name:'read',args:{name:'leave.balance'}}]},
   request=>{const tools=request.messages.filter(message=>message.role==='tool').map(message=>String(message.content)).join('\n');
    return{final:{reply:'You can apply for '+/\{\{F\d+\}\}/.exec(tools)![0]+' days.'}};}]);
  const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx:employee,conversationId:'c-4',question:'How much leave do I have?',scope:SCOPE,model,
   memory:new InMemoryTaskMemoryStore(),tools:provider});
  expect(result.reply).not.toContain('17.25');expect(result.reply).toContain(HARNESS_SPEC.replyChecks.unavailableFigure);
 });
 it('withholds a result whose own disclosure fails, sending nothing of it',async()=>{
  const {provider}=fixedProvider({throwOnDisclose:true});
  const model=scriptedModel([{calls:[{name:'read',args:{name:'leave.balance'}}]},{final:{reply:'That is not available just now.'}}]);
  const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx:employee,conversationId:'c-2',question:'How much leave do I have?',scope:SCOPE,model,
   memory:new InMemoryTaskMemoryStore(),tools:provider,fixedTools:true});
  const sent=toolText(model,1);expect(sent).toContain('This source is unavailable for this request.');expect(sent).not.toContain(RECORD);expect(sent).not.toContain('17.25');
  expect(result.reads).toEqual([]);expect(result.trace.calls.map(call=>call.status)).toEqual(['error']);
 });
 it('asks again with the fixed-tools link note on a fixed turn, and with the native note on a native turn',async()=>{
  for(const fixedTools of [true,false]){
   const {provider}=fixedProvider();
   const model=scriptedModel([{final:{reply:'Go to /leave/apply-now.'}},{final:{reply:'Go to /leave.'}}]);
   const result=await runTurn({enabled:HARNESS_TEST_ONLY,ctx:employee,conversationId:'c-3',question:'Where do I apply for leave?',scope:SCOPE,model,memory:new InMemoryTaskMemoryStore(),
    tools:provider,...(fixedTools?{fixedTools:true as const}:{})});
   expect(result.trace.retries.map(row=>row.reason)).toEqual(['destination_links']);expect(result.reply).toBe('Go to /leave.');
   const notes=model.requests[1].messages.filter(message=>message.role==='system').map(message=>String(message.content));
   expect(notes).toContain(fixedTools?HARNESS_SPEC.fixedTools.destinationLinks:HARNESS_SPEC.retryNotes.destination_links);
   expect(notes).not.toContain(fixedTools?HARNESS_SPEC.retryNotes.destination_links:HARNESS_SPEC.fixedTools.destinationLinks);
   expect(systemOf(model).includes(HARNESS_SPEC.fixedTools.instructions[1])).toBe(fixedTools);
   expect(systemOf(model).includes(HARNESS_SPEC.instructions[1])).toBe(!fixedTools);
  }
 });
});
