/** AI settings (app/control-tower/agents/screen.tsx; owner, 27 December 2026: one page instead of eight): one part at a
 * time, lists that show only what is set, and each save returning to its own row. Kept from the walkthrough of 28 October
 * 2026: USD amounts are never raw nano-USD, both USD inputs are named, and a company with a zero cap is under "Needs
 * attention". Renders the real page with its data owners stubbed; no database is touched.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { createFormatter, createTranslator, NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import {enWithAiCentre} from './helpers/ai-centre-messages';

const data=vi.hoisted(()=>({view:undefined as unknown,groupAdmin:true}));
vi.mock('next/link',()=>({default:({children,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next-intl/server',()=>({
  getTranslations:async(namespace:any)=>createTranslator({locale:'en',messages:enWithAiCentre,namespace}),
  getFormatter:async()=>createFormatter({locale:'en',timeZone:'Asia/Kuala_Lumpur'}),
}));
vi.mock('../lib/authz',()=>({requireAdmin:async()=>({tenantId:'fixture-tenant',userId:'fixture-user',roles:['group_admin'],grants:[]}),isGroupAdmin:()=>data.groupAdmin,isAdmin:()=>true}));
vi.mock('../core/entitlements',()=>({isModuleEnabledOrFalse:(_ctx:unknown,code:string)=>['employees','leave','payroll'].includes(code)}));
vi.mock('../core/ai-inventory',()=>({aiInventoryView:async()=>({scope:'registry',rows:[]}),aiManagementAlerts:async()=>({status:'ok',alerts:[]}),aiRunHistory:async()=>({range:{from:'2026-10-01',to:'2026-10-30',page:1},hasMore:false,rows:[]})}));
vi.mock('../core/ai-management',()=>({AI_RUN_STATE_FILTERS:['blocked','failed'],aiManagementPageView: async(_ctx:unknown,section:string)=>{const full=await (async()=>data.view)();if(!full||typeof full!=='object'||!('users' in full)||!('moreUsers' in full)||!('legacyBudget' in full)||!('runs' in full)||!('runFilter' in full))throw new Error('AI management page fixture is missing');const {users,moreUsers,matching,legacyBudget,runs:_runs,runFilter:_filter,...common}=full as typeof full&{matching?:number};return {...common,section,allowances:section==='allowances'?{users,moreUsers,matching:matching??(users as unknown[]).length,legacyBudget}:null};},bulkAssistantDepartments:async()=>[{id:'44444444-4444-4444-8444-444444444444',label:'Fictional Finance · Fictional Zero Cap Sdn Bhd'}],previewBulkAssistantAccess:async()=>({matched:3,changing:2})}));
vi.mock('../core/hr-orchestrator',()=>({orchestrationQueue:async()=>({})}));
vi.mock('../app/control-tower/work-queue',()=>({OrchestrationWorkQueue:()=>null}));
vi.mock('../lib/ai/spend-allocation',()=>({nanosToUsd:(value:string)=>value}));
vi.mock('../app/control-tower/agents/actions',()=>({applyBulkAssistantAction:vi.fn(),setGroupAllowanceAction:vi.fn(),clearGroupAllowanceAction:vi.fn(),clearUserAllowanceAction:vi.fn(),setAiSpendBudgetAction:vi.fn(),setAiAllowanceAction:vi.fn(),setAiFeatureAction:vi.fn(),setAiFeatureCapAction:vi.fn(),setAssistantPermissionAction:vi.fn()}));
import { AiSettingsScreen } from '../app/control-tower/agents/screen';
import type { AiSettingsPart } from '../app/control-tower/agents/sections';
const navigation=vi.hoisted(()=>({redirect:vi.fn((location:string)=>{throw Object.assign(Error('fixture redirect'),{location});})}));
vi.mock('next/navigation',()=>({redirect:navigation.redirect,permanentRedirect:navigation.redirect,useRouter:()=>({refresh:vi.fn(),push:vi.fn()})}));
// These read the database themselves; each has its own test. Unreachable here, their reads would only wait.
vi.mock('../core/teras-chats',()=>({readChatRetention:async()=>({keepDays:30,version:null,changedAt:null})}));
vi.mock('../app/control-tower/agents/disclosure-control',()=>({AiStrictDisclosureControl:async()=>null}));
vi.mock('../app/control-tower/agents/helpers-section',()=>({AiHelpersAdminCards:async()=>null,AiHelperRunsSection:async()=>null}));
vi.mock('../app/control-tower/agents/centre-controls',async original=>({...(await original<object>()),AiRecurringWork:async()=>null}));
vi.mock('../core/ai-centre-control',()=>({aiCentreControlState:async()=>({stopped:false,generation:0,pending:0})}));
vi.mock('../app/control-tower/agents/centre-control-actions',()=>({setAiCentreFunctionAction:vi.fn(),setAiCentreJobAction:vi.fn(),setAiCentreStopAction:vi.fn()}));
const switches=vi.hoisted(()=>({on:async():Promise<ReadonlySet<string>>=>new Set()}));
vi.mock('../core/agent-registry/controls',()=>({SWITCHES_ON_SETTINGS:['conversation','explainers','approver_recommendation'],workerSwitchesOn:()=>switches.on()}));
vi.mock('../components/ai-centre/centre-tabs-scroll',()=>({ScrollCurrentTabIntoView:()=>null}));
import AiManagementProviderPage from '../app/control-tower/agents/provider/page';
import { usdDisplay } from '../app/control-tower/agents/usd-display';

const ZERO='11111111-1111-4111-8111-111111111111',CAPPED='33333333-3333-4333-8333-333333333333';
const use=(daily:number|null,maxConcurrent:number|null=null)=>({daily:{used:0,limit:daily,level:daily===0?'at':null},tokens:{used:0,limit:null,level:null},recorded:0,held:0,enabled:true,maxConcurrent,blocked:0,failed:0});
function view(spend:{heldNanos:string;confirmedNanos:string|null}){
  const zero={id:ZERO,label:'Fictional Zero Cap Sdn Bhd',...use(0)},capped={id:CAPPED,label:'Fictional Capped Sdn Bhd',...use(5)};
  return {provider:null,mayWriteUsers:true,features:[],agentSwitches:{},usage:[],policies:[],userDefault:null,companies:[zero,capped],companyUsage:[],users:[],moreUsers:false,groups:[],
    attention:{companies:[zero],users:[],blocked:[]},runs:[],runFilter:{},legacyBudget:null,
    spend:{currency:'USD',unit:'nano_usd',semantics:'application_inference_allocation',certifiedLiveRoutes:0,reviewedCarrierRecords:0,liveCapability:'not_verified_here',
      budgets:[{scopeKey:'tenant',monthlyNanos:null,rootNanos:null}],unpricedUnknownRuns:0,breached:false,...spend}};
}
const session={tenantId:'fixture-tenant',userId:'fixture-user',roles:['group_admin'],grants:[]};
const NONE={heldNanos:'0',confirmedNanos:null},words=enWithAiCentre.aiCentre.settings;
async function open(search:Record<string,string>={}){
  const page=await AiSettingsScreen({session:session as never,searchParams:Promise.resolve(search)});
  return render(<NextIntlClientProvider locale="en" messages={enWithAiCentre}>{page}</NextIntlClientProvider>);
}
async function show(spend:{heldNanos:string;confirmedNanos:string|null},part:AiSettingsPart='spending',search:Record<string,string>={},mayWriteUsers=true){
  data.view={...view(spend),mayWriteUsers};
  return open({show:part,...search});
}
const fold=(container:HTMLElement,id:string)=>container.querySelector(`details#${id}`) as HTMLDetailsElement;
const shownPart=(container:HTMLElement)=>[...container.querySelectorAll('[data-settings-part]')].map(node=>node.getAttribute('data-settings-part'));
afterEach(()=>{cleanup();data.groupAdmin=true;});

describe('USD display of stored nano-USD',()=>{
  it('rounds to cents for display only, keeps unknown explicit and never shows a non-zero amount as zero',()=>{
    expect(usdDisplay('0')).toEqual({kind:'amount',value:0});
    expect(usdDisplay('1')).toEqual({kind:'belowCent'});
    expect(usdDisplay('4999999')).toEqual({kind:'belowCent'});
    expect(usdDisplay('5000000')).toEqual({kind:'amount',value:0.01});
    expect(usdDisplay('2500000000')).toEqual({kind:'amount',value:2.5});
    expect(usdDisplay('1234567890')).toEqual({kind:'amount',value:1.23});
    for(const unknown of [null,undefined,'','-5','1.5','abc'])expect(usdDisplay(unknown)).toEqual({kind:'unknown'});
  });
});

describe('AI settings, one part at a time',()=>{
  it('opens on who can use AI, with the stop switch above it and every part in the list beside it',async()=>{
    data.view=view(NONE);
    const {container}=await open();
    expect(screen.getByRole('heading',{level:1}).textContent).toBe('AI settings');
    expect(shownPart(container)).toEqual(['people']);
    const parts=screen.getByRole('navigation',{name:words.parts.label});
    expect(within(parts).getAllByRole('link').map(link=>[link.textContent,link.getAttribute('href')])).toEqual([
      ['Who can use AI','/control-tower/agents?show=people'],['What is on','/control-tower/agents?show=on'],
      ['Spending','/control-tower/agents?show=spending'],['History','/control-tower/agents?show=history']]);
    expect(within(parts).getByRole('link',{current:'page'}).textContent).toBe('Who can use AI');
    const stop=container.querySelector('#ai-centre-stop') as HTMLElement;
    expect(within(stop).getByRole('status').textContent).toBe('Not stopped');
    expect(within(stop).getByRole('button',{name:'Stop all AI'}).closest('form')!.querySelector<HTMLInputElement>('input[name="stopped"]')!.value).toBe('true');
    expect(container.querySelector('[data-ai-provider]')!.textContent).toBe('AI is not set up yet, so nothing can run.');
  });
  it.each([['on','#ai-features'],['spending','#ai-spend'],['history','#ai-runs']] as const)('shows only %s when it is asked for',async(part,anchor)=>{
    const {container}=await show(NONE,part);
    expect(shownPart(container)).toEqual([part]);
    expect(container.querySelector(anchor)).not.toBeNull();
    for(const other of ['#user-limits','#company-limits','#ai-features','#ai-spend','#ai-runs'].filter(id=>id!==anchor))expect(container.querySelector(other),other).toBeNull();
    // AI settings is one tab: no second row of tabs under it.
    const tabs=container.querySelector('nav[data-ai-centre-tabs]') as HTMLElement;
    expect(within(tabs).getByRole('link',{current:'page'})).toHaveAttribute('href','/control-tower/agents');
    expect(container.querySelector('nav[data-ai-centre-sections]')).toBeNull();
  });
  it('an unknown part opens the first one, and a part this administrator is not offered does too',async()=>{
    expect(shownPart((await show(NONE,'people',{show:'orchestrator'})).container)).toEqual(['people']);cleanup();
    data.view={...view(NONE),spend:null};
    const {container}=await open({show:'spending'});
    expect(shownPart(container)).toEqual(['people']);
    expect(container.querySelector('[data-settings-link="spending"]')).toBeNull();
  });
  it('a company administrator gets the limits of their companies, and no stop switch, people list or provider link',async()=>{
    data.groupAdmin=false;
    data.view={...view(NONE),spend:null,mayWriteUsers:false};
    const {container}=await open();
    for(const gone of ['#ai-centre-stop','#user-limits','#ai-bulk','#person-limits','#feature-limits','[data-settings-link="spending"]'])expect(container.querySelector(gone),gone).toBeNull();
    expect(fold(container,'company-limits').open).toBe(true);
    expect(container.querySelector('a[href^="/control-tower/agents/provider"]')).toBeNull();
    // The old Provider address leads to the page; its technical details are in the group administrator's list only.
    await expect(AiManagementProviderPage()).rejects.toMatchObject({location:expect.stringMatching(/^\/control-tower\/agents/)});
  });
  it('shows only closed save outcomes, never words carried in the address',async()=>{
    const saved=await show(NONE,'spending',{saved:'saved'});
    expect(screen.getAllByRole('status').map(node=>node.textContent)).toContain(en.aiManagement.saved);saved.unmount();
    await show(NONE,'spending',{saved:'Your account is locked. Call 555-0100.'});
    expect(screen.queryByText(/account is locked/)).toBeNull();
  });
});

describe('Spending',()=>{
  const amounts=(container:HTMLElement)=>[...container.querySelectorAll('#ai-spend dl > div')].map(node=>[node.querySelector('dt')!.textContent,node.querySelector('dd')!.textContent]);
  it('shows USD amounts in dollars, keeps an unknown charge unknown, and never rounds a non-zero amount to zero',async()=>{
    const {container}=await show(NONE);
    expect(amounts(container)).toEqual([['Charged in total','unknown'],['Waiting to be confirmed','US$0.00']]);
    expect(container.textContent).not.toContain('nano-USD');cleanup();
    expect(amounts((await show({heldNanos:'1',confirmedNanos:'2500000000'})).container)).toEqual([['Charged in total','US$2.50'],['Waiting to be confirmed','less than US$0.01']]);
  });
  it('names both USD inputs through their labels',async()=>{
    await show(NONE);
    expect(screen.getByLabelText('Limit each month').getAttribute('name')).toBe('monthlyUsd');
    expect(screen.getByLabelText('Limit for one task').getAttribute('name')).toBe('rootUsd');
  });
});

describe('Who can use AI',()=>{
  const companies=Array.from({length:71},(_,n)=>({id:`77777777-7777-4777-8777-${String(n).padStart(12,'0')}`,label:`Fictional Company ${n}`,...use(null)}));
  it('marks a company paused by a zero cap, and links to its own row',async()=>{
    const {container}=await show(NONE,'people');
    const attention=container.querySelector('#ai-attention') as HTMLElement;
    expect(within(attention).getAllByText(en.aiManagement.zeroCapPaused)).toHaveLength(1);
    expect(within(attention).getByRole('link',{name:'Fictional Zero Cap Sdn Bhd'}).getAttribute('href')).toBe(`/control-tower/agents?show=people&open=company-limits&company=${ZERO}#ai-company-${ZERO}`);
    for(const id of [ZERO,CAPPED])expect(container.querySelector(`#ai-company-${id}`)).not.toBeNull();
    expect(within(container.querySelector(`#ai-company-${CAPPED}`) as HTMLElement).queryByText(en.aiManagement.zeroCapPaused)).toBeNull();
    expect(container.querySelector('#ai-user-default')).not.toBeNull();
  });
  it('lists only the companies with a limit, near one or chosen; any other is one choice away',async()=>{
    data.view={...view(NONE),companies,attention:{companies:[companies[5]],users:[],blocked:[]},
      policies:[{scopeKey:`company:${companies[2].id}`,kind:'company',featureId:null,subjectId:companies[2].id,enabled:true,dailyRequests:20,monthlyTokens:null,maxConcurrent:null}]};
    const listed=(container:HTMLElement)=>[...container.querySelectorAll('[id^="ai-company-"]')].map(row=>row.id.slice('ai-company-'.length));
    const {container}=await open();
    expect(listed(container)).toEqual([companies[2].id,companies[5].id]);
    expect(fold(container,'company-limits').open).toBe(false);
    expect(fold(container,'company-limits').querySelector('summary')!.textContent).toContain('1 set');
    const picker=container.querySelector('[data-limit-picker="company"]') as HTMLFormElement;
    // The chooser's own first line, then every company that is not listed.
    expect(picker.querySelectorAll('option')).toHaveLength(1+69);
    expect([...new FormData(picker).entries()].filter(([name])=>name!=='company')).toEqual([['show','people'],['open','company-limits']]);cleanup();
    const chosen=await open({open:'company-limits',company:companies[40].id});
    expect(listed(chosen.container)).toEqual([companies[2].id,companies[5].id,companies[40].id]);
    expect(fold(chosen.container,'company-limits').open).toBe(true);
  });
  it('offers feature limits to group administrators only, for features without a module setting (WP14)',async()=>{
    data.view={...view(NONE),policies:[{scopeKey:'feature:pay_rule_draft',kind:'feature',featureId:'pay_rule_draft',subjectId:null,enabled:true,dailyRequests:0,monthlyTokens:5000,maxConcurrent:null}],
      usage:[{feature_id:'pay_rule_draft',daily_requests:'3',monthly_tokens:'1200',held_tokens:'0',blocked:'1',failed:'0'}]};
    const {container}=await open();
    const caps=fold(container,'feature-limits');
    // One feature has a limit and is listed; the other nine are choices.
    expect([...caps.querySelectorAll('input[name="feature"]')].map(input=>(input as HTMLInputElement).value)).toEqual(['pay_rule_draft']);
    expect([...caps.querySelectorAll('select[name="cap"] option')].map(option=>(option as HTMLOptionElement).value).filter(Boolean).sort()).toEqual(['agent_skill_planning','hr_assistant','module_agent_evaluation','module_agent_planning','payroll_explanation','performance_assistant','personnel_import_mapping','provider_evaluation','report_insight']);
    const row=caps.querySelector('#ai-feature-cap-pay_rule_draft') as HTMLElement;
    expect((within(row).getByLabelText(`${en.aiManagement.features.pay_rule_draft} · ${en.aiManagement.daily}`) as HTMLInputElement).value).toBe('0');
    expect((within(row).getByLabelText(`${en.aiManagement.features.pay_rule_draft} · ${en.aiManagement.monthly}`) as HTMLInputElement).value).toBe('5000');
    expect(within(row).getByText(en.aiManagement.zeroCapPaused)).toBeTruthy();
    expect(caps.querySelector('select[name="enabled"]')).toBeNull();cleanup();
    expect((await show(NONE,'people',{},false)).container.querySelector('#feature-limits')).toBeNull();
  });
  it('says how many people can use Ask, searches for anyone else, and gives or removes access in one press',async()=>{
    const person=(id:string,label:string,assistantGranted:boolean)=>({id,label,source:'default',group:null,...use(null),assistantGranted});
    data.view={...view(NONE),users:[person('55555555-5555-4555-8555-555555555501','Fictional One',true)]};
    const {container}=await open();
    expect(container.querySelector('[data-people-count]')!.textContent).toBe('1 person');expect(screen.queryByText('Can use Ask')).toBeNull();
    const form=screen.getByRole('button',{name:'Fictional One · Remove access'}).closest('form')!;
    expect([new FormData(form).get('userId'),new FormData(form).get('enabled')]).toEqual(['55555555-5555-4555-8555-555555555501','false']);cleanup();
    data.view={...view(NONE),users:[person('55555555-5555-4555-8555-555555555502','Fictional Two',false)],matching:1};
    const found=await open({q:'two'});
    expect(found.container.querySelector('[data-people-count]')!.textContent).toBe('1 person matches “two”');
    expect(new FormData(screen.getByRole('button',{name:'Fictional Two · Give access'}).closest('form')!).get('enabled')).toBe('true');cleanup();
    data.view=view(NONE);
    expect((await open()).container.querySelector('[data-people-count]')!.textContent).toBe('Nobody can use Ask yet. Search for a person to give access.');
  });
  it('an administrator without access gives it to themself, and is not offered it when they have it or a search is open',async()=>{
    data.view=view(NONE);
    const {container}=await open(),self=container.querySelector('[data-give-self]') as HTMLFormElement;
    expect([new FormData(self).get('userId'),new FormData(self).get('enabled'),within(self).getByRole('button').textContent]).toEqual(['fixture-user','true','Give yourself access']);cleanup();
    data.view={...view(NONE),users:[{id:'fixture-user',label:'Fictional Self',source:null,group:null,...use(null),assistantGranted:true}]};
    expect((await open()).container.querySelector('[data-give-self]')).toBeNull();cleanup();
    data.view=view(NONE);
    expect((await open({q:'two'})).container.querySelector('[data-give-self]')).toBeNull();
  });
  it('removing access searches for the person, so one press gives it back; ticked people start on the change that fits the list',async()=>{
    const person=(n:number,assistantGranted:boolean)=>({id:`55555555-5555-4555-8555-55555555550${n}`,label:`Fictional ${n}`,source:null,group:null,...use(null),assistantGranted});
    data.view={...view(NONE),users:[person(1,true),person(2,true)]};
    const {container}=await open();
    expect(new FormData(screen.getByRole('button',{name:'Fictional 1 · Remove access'}).closest('form')!).get('q')).toBe('Fictional 1');
    expect((container.querySelector('#ai-bulk-selected select') as HTMLSelectElement).value).toBe('revoke');cleanup();
    data.view={...view(NONE),users:[person(1,false),person(2,false)]};
    expect(((await open({q:'fict'})).container.querySelector('#ai-bulk-selected select') as HTMLSelectElement).value).toBe('grant');
  });
  it('shows the overall Ask limit that also applies, and says a blank limit is not the end of the limits',async()=>{
    data.view={...view(NONE),legacyBudget:{daily:30,monthly:2000000,effectiveFrom:new Date('2026-01-01T00:00:00Z')}};
    const {container}=await open();
    expect(container.querySelector('[data-overall-limit]')!.textContent).toBe('Everyone also has an overall limit for Ask: 30 questions a day for each person, and 2,000,000 tokens a month in total.');
    expect(container.textContent).toContain('Blank means no extra limit: the other limits still apply. 0 stops it.');cleanup();
    data.view=view(NONE);expect((await open()).container.querySelector('[data-overall-limit]')).toBeNull();
  });
  it('names five that need attention, and the rest behind one press',async()=>{
    data.view={...view(NONE),attention:{companies:[],users:[],blocked:Array.from({length:8},(_,n)=>({id:`b${n}`,label:`Fictional Blocked ${n}`,count:1,reason:'daily_limit'}))}};
    const attention=(await open()).container.querySelector('#ai-attention') as HTMLElement,more=attention.querySelector('details') as HTMLDetailsElement;
    expect(attention.querySelectorAll('li')).toHaveLength(8);expect(more.open).toBe(false);
    expect(more.querySelector('summary')!.textContent).toBe('3 more');expect(more.querySelectorAll('li')).toHaveLength(3);
  });
  it('names the group limit a person follows, and reviews a change for many people with its count before anything is written',async()=>{
    data.view={...view(NONE),users:[{id:'55555555-5555-4555-8555-555555555555',label:'Fictional Grouped Person',source:'group',group:{kind:'group_department',count:1,scopeKey:'group_department:44444444-4444-4444-8444-444444444444'},...use(10),assistantGranted:false}],
      groups:[{kind:'group_department',scopeKey:'group_department:44444444-4444-4444-8444-444444444444',subjectId:'44444444-4444-4444-8444-444444444444',enabled:true,dailyRequests:10,monthlyTokens:null,maxConcurrent:null}]};
    const {container}=await open({open:'ai-bulk',bulk:'grant',bulkWho:'role:manager'});
    expect(container.querySelector('#ai-user-55555555-5555-4555-8555-555555555555 summary')!.textContent).toContain('Follows the Fictional Finance · Fictional Zero Cap Sdn Bhd (department) allowance');
    expect(fold(container,'ai-bulk').open).toBe(true);
    expect(screen.getByText('This will give 2 people access to the HR assistant.')).toBeTruthy();
    const confirm=screen.getByRole('button',{name:'Give 2 people access'}).closest('form')!;
    expect(JSON.parse(String(new FormData(confirm).get('scope')))).toEqual({kind:'role',role:'manager'});expect(new FormData(confirm).get('confirmed')).toBe('2');
  });
});

describe('What is on',()=>{
  it('one line for each feature with its state and switch; a feature the platform switches is not offered',async()=>{
    data.view={...view(NONE),features:[
      {id:'hr_assistant',kind:'assistant',state:'provider',enabled:true,mayWrite:true},
      {id:'readiness_reminders',kind:'agent',state:'ready',enabled:true,mayWrite:true},{id:'claims_triage',kind:'agent',state:'paused',enabled:false,mayWrite:true},
      {id:'provider_evaluation',kind:'platform',state:'paused',enabled:false,mayWrite:false}]};
    const {container}=await open({show:'on'});
    const row=(id:string)=>container.querySelector(`#ai-feature-${id}`) as HTMLElement;
    expect([...container.querySelectorAll('[id^="ai-feature-"]')].map(node=>node.id.slice('ai-feature-'.length)).sort()).toEqual(['claims_triage','hr_assistant','readiness_reminders']);
    expect(row('hr_assistant').textContent).toContain('On, waiting for AI to be set up');
    expect(new FormData(within(row('claims_triage')).getByRole('button',{name:/^Turn on · /}).closest('form')!).get('enabled')).toBe('true');
    expect(new FormData(within(row('readiness_reminders')).getByRole('button',{name:/^Turn off · /}).closest('form')!).get('enabled')).toBe('false');
    // What a feature reads and does waits behind its own press.
    for(const detail of container.querySelectorAll<HTMLDetailsElement>('#ai-features details'))expect(detail.open).toBe(false);
  });
  it('the live chat, its explanations and the approver\'s recommendation are switched here too, for a group administrator',async()=>{
    data.view=view(NONE);switches.on=async()=>new Set(['conversation']);
    const {container}=await open({show:'on'});
    const rows=()=>[...container.querySelectorAll('[data-worker-state]')].map(node=>[node.id,node.getAttribute('data-worker-state')]);
    expect(rows()).toEqual([['ai-worker-conversation','on'],['ai-worker-explainers','off'],['ai-worker-approver_recommendation','off']]);
    const posted=new FormData(within(container.querySelector('#ai-worker-conversation') as HTMLElement).getByRole('button',{name:'Turn off · Live chat conversation'}).closest('form')!);
    expect([posted.get('worker'),posted.get('from'),posted.get('enabled')]).toEqual(['conversation','on','false']);cleanup();
    switches.on=async()=>{throw Error('unavailable');};
    const unread=(await open({show:'on'})).container;
    expect([...unread.querySelectorAll('[data-worker-state]')].map(node=>node.getAttribute('data-worker-state'))).toEqual(['unknown','unknown','unknown']);
    expect(unread.querySelector('[data-worker-state] form')).toBeNull();cleanup();
    data.groupAdmin=false;expect((await open({show:'on'})).container.querySelector('[data-worker-state]')).toBeNull();
    switches.on=async()=>new Set();
  });
  it('says that AI only suggests and people decide',async()=>{
    await show(NONE,'on');
    expect(screen.getByText(/AI only suggests\. People still decide pay, ratings, hiring and access\./)).toBeTruthy();
  });
  it('names the administrator an agent runs under, and says when an agent is on without one (ADR-0151 §4.5)',async()=>{
    data.view={...view(NONE),features:[
      {id:'readiness_reminders',kind:'agent',state:'ready',enabled:true,mayWrite:true},
      {id:'claims_triage',kind:'agent',state:'ready',enabled:true,mayWrite:true},
      {id:'payroll_hypotheses',kind:'agent',state:'paused',enabled:false,mayWrite:true}],
      agentSwitches:{readiness_reminders:{state:'attributed',by:'Fictional Group Admin',at:new Date('2026-10-29T02:00:00Z')},claims_triage:{state:'unattributed'}}};
    await open({show:'on'});
    const row=(id:string)=>document.querySelector(`#ai-feature-${id}`)!.textContent!;
    expect(row('readiness_reminders')).toContain('Runs as the HR agent account, switched on by Fictional Group Admin on Oct 29, 2026.');
    expect(row('claims_triage')).toContain(en.aiManagement.agentUnattributed);
    // Payroll hypotheses is not run by the principal: no attribution line either way.
    expect(row('payroll_hypotheses')).not.toContain('HR agent account');
  });
});
