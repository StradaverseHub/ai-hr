import {captureAiReviewScreenshots} from './helpers/ai-review-screenshots';
import {MODULE_JOBS} from '../lib/ai/module-jobs';
/** Actual AI settings screen, fictional data owners. */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {createFormatter,createTranslator,NextIntlClientProvider} from 'next-intl';
import {enWithAiCentre as en,withAiCentre} from './helpers/ai-centre-messages';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import viCopy from '../messages/vi.json';
import th from '../messages/th.json';
import ta from '../messages/ta.json';
const copies={en,ms,zh,vi:viCopy,th,ta};
const state=vi.hoisted(()=>({locale:'en' as 'en'|'ms'|'zh'|'vi'|'th'|'ta'}));
vi.mock('next/link',()=>({default:({children,...props}:any)=><a {...props}>{children}</a>}));
vi.mock('next-intl/server',()=>({getTranslations:async(namespace:any)=>createTranslator({locale:state.locale,messages:withAiCentre(state.locale,copies[state.locale] as any),namespace}),getFormatter:async()=>createFormatter({locale:state.locale,timeZone:'Asia/Kuala_Lumpur'})}));
vi.mock('next/navigation',()=>({redirect:vi.fn(),usePathname:()=>'/control-tower/agents',useSearchParams:()=>new URLSearchParams(),useRouter:()=>({refresh:vi.fn(),push:vi.fn()})}));
vi.mock('../lib/session',()=>({getSession:vi.fn()}));
vi.mock('../app/delegations/actions',()=>({loadDelegationContextAction:vi.fn()}));
vi.mock('../components/delegation-manager',()=>({DelegationManager:()=>null}));
vi.mock('../lib/authz',()=>({isGroupAdmin:()=>true,isAdmin:()=>true}));
vi.mock('../core/entitlements',()=>({isModuleEnabledOrFalse:()=>true,isModuleEnabled:()=>true}));
vi.mock('../core/ai-inventory',()=>({aiInventoryView:async()=>({scope:'registry',rows:[]}),aiManagementAlerts:async()=>({status:'ok',alerts:[]}),aiRunHistory:async()=>({range:{from:'2026-10-01',to:'2026-10-30',page:1},hasMore:false,rows:[]})}));
vi.mock('../core/ai-management',async()=>{
 const {AI_FEATURES}=await import('../lib/ai/features');const assistant=AI_FEATURES.find(feature=>feature.id==='hr_assistant');if(!assistant)throw Error('Missing actual Assistant feature definition');
 // Match the native status owner: enabled module/switch, but no configured provider means provider-required.
 return {AI_RUN_STATE_FILTERS:['blocked','failed'],aiManagementPageView: async(_ctx:unknown,section:string)=>{const full=await (async()=>({provider:null,mayWriteUsers:true,features:[{...assistant,enabled:true,state:'provider',mayWrite:true}],agentSwitches:{},usage:[],policies:[],userDefault:null,companies:[],companyUsage:[],users:[],moreUsers:false,groups:[],attention:{companies:[],users:[],blocked:[]},runs:[],runFilter:{},legacyBudget:null,spend:null}))();if(!full||typeof full!=='object'||!('users' in full)||!('moreUsers' in full)||!('legacyBudget' in full)||!('runs' in full)||!('runFilter' in full))throw new Error('AI management page fixture is missing');const {users,moreUsers,legacyBudget,runs:_runs,runFilter:_filter,...common}=full;return {...common,section,allowances:section==='allowances'?{users,moreUsers,legacyBudget}:null};},bulkAssistantDepartments:async()=>[],previewBulkAssistantAccess:async()=>({matched:0,changing:0})};
});
vi.mock('../core/agent-registry/controls',()=>({SWITCHES_ON_SETTINGS:['conversation','explainers','approver_recommendation'],workerSwitchesOn:async()=>new Set()}));
vi.mock('../core/hr-orchestrator',()=>({orchestrationQueue:async()=>({})}));
vi.mock('../app/control-tower/work-queue',()=>({OrchestrationWorkQueue:()=>null}));
vi.mock('../app/control-tower/agents/actions',()=>({applyBulkAssistantAction:vi.fn(),clearGroupAllowanceAction:vi.fn(),setGroupAllowanceAction:vi.fn(),clearUserAllowanceAction:vi.fn(),setAiSpendBudgetAction:vi.fn(),setAiAllowanceAction:vi.fn(),setAiFeatureAction:vi.fn(),setAssistantPermissionAction:vi.fn()}));
import {Sidebar} from '../components/sidebar';
import {AiSettingsScreen} from '../app/control-tower/agents/screen';
afterEach(()=>{cleanup();document.documentElement.removeAttribute('data-ui-theme');});
const queueNames={en:'HR work queue',ms:'Baris kerja HR',zh:'HR 工作队列',vi:'Hàng đợi công việc HR',th:'คิวงาน HR',ta:'HR பணிவரிசை'};
describe('approved AI vocabulary in six rendered locales',()=>{
 it.each(Object.keys(copies) as (keyof typeof copies)[])('%s names what Ask can read without implying a model is available, and the HR work queue',async locale=>{
  state.locale=locale;document.documentElement.setAttribute('data-ui-theme','classic');
  const renderPart=async(show:'on'|'list')=>{
   const page=await AiSettingsScreen({session:{tenantId:'fictional',userId:'fictional',roles:['hr_admin']} as never,searchParams:Promise.resolve({show})});
   return render(<NextIntlClientProvider locale={locale} messages={withAiCentre(locale,copies[locale] as any)}><div className="flex min-h-screen max-sm:flex-col"><div className="h-screen shrink-0 max-sm:h-auto"><Sidebar isAdmin canAdministerAi canConfigureAiProvider canApprove canAccessTeam enabledModules={null} defaultCollapsed={false}/></div><main className="min-w-0 flex-1 p-4">{page}</main></div></NextIntlClientProvider>);
  };
  const settings=(withAiCentre(locale,copies[locale] as any) as any).aiCentre.settings;
  await renderPart('on');
  // Switched on with no provider: on, and waiting for the set-up; never plain "On", never "module not available".
  const ask=document.querySelector('#ai-feature-hr_assistant')!;
  expect(ask.getAttribute('data-feature-state')).toBe('provider');
  expect(ask.textContent).toContain(settings.on.states.provider);
  expect(ask.textContent).not.toContain(settings.on.states.module);
  expect(document.querySelector('[data-ai-provider]')!.textContent).toBe(settings.noProvider);
  // Issue 17: no Control Tower menu; the AI Centre row is the current row on an AI settings page.
  expect(screen.queryByRole('button',{name:copies[locale].nav.aiControlTower})).toBeNull();
  expect(document.querySelector('a[href="/assistant"][aria-current="page"]')).not.toBeNull();
  expect(screen.queryByRole('link',{name:copies[locale].nav.aiConfig})).toBeNull();
  await captureAiReviewScreenshots(document.body.innerHTML,locale,'overview');
  cleanup();
  await renderPart('list');
  const t=createTranslator({locale,messages:copies[locale] as any,namespace:'aiManagement'}),count=t('mapSpecialists',{available:MODULE_JOBS.length,total:MODULE_JOBS.length});
  expect(document.querySelector('#ai-specialists summary')!.textContent).toContain(count);
  // The work queue itself is part of Record readiness; its approved name stays.
  expect(copies[locale].aiManagement.orchestrator).toBe(queueNames[locale]);
 },60000);
});
