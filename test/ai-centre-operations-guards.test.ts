/** Issue 17 (owner: "Merge both entirely", 3 November 2026): the Control Tower became AI Centre › Operations and
 * Administration, and "Guards don't change". This runs the real guards with Next's real redirect, per role:
 *  - an employee or a manager requesting any /control-tower page is still refused (the shared layout and the page
 *    each run requireAdmin, which sends them home with a temporary 307);
 *  - "How the Control Tower works" answers a permanent 308 to /assistant?view=how, and only after that same guard;
 *  - requireAdmin's check and its isAdmin predicate are byte-for-byte what they were; since 90377f8ca it may reuse a
 *    session already resolved for the request, which it re-checks exactly like one it resolves itself.
 * No database: the session owner is the only stand-in. */
import {beforeEach,describe,expect,it,vi} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const state=vi.hoisted(()=>({session:null as unknown,auditor:false}));
vi.mock('../lib/session',()=>({getSession:async()=>state.session}));
// Phase 2 hardening: whether the login holds a current read-only auditor grant (the database's answer, stood in for here).
vi.mock('../core/payroll-audit/reader-grant',()=>({hasAuditReaderGrant:async()=>state.auditor,auditReaderCompaniesTx:async()=>[]}));
// lib/authz imports the entitlement owner for other guards; none of the guards exercised here reads it.
vi.mock('../core/entitlements',()=>({isModuleEnabled:()=>{throw Error('not read by requireAdmin');}}));
import ControlTowerLayout from '../app/control-tower/layout';
import HowItWorksPage from '../app/control-tower/how-it-works/page';
import OverviewStub from '../app/control-tower/page';
import LoopsStub from '../app/control-tower/loops/page';
import PayrollCycleStub from '../app/control-tower/loops/payroll-cycle/page';
import SalaryPayrollStub from '../app/control-tower/loops/payroll-cycle/salary/page';
import ProposedActionsStub from '../app/control-tower/actions/page';
import OpportunitiesStub from '../app/control-tower/opportunities/page';
import InventoryStub from '../app/control-tower/agents/inventory/page';
import FeaturesStub from '../app/control-tower/agents/features/page';
import AssistantSettingsStub from '../app/control-tower/agents/assistant/page';
import SpendingStub from '../app/control-tower/agents/spending/page';
import ProviderStub from '../app/control-tower/agents/provider/page';
import RunsStub from '../app/control-tower/agents/runs/page';
import AllowancesStub from '../app/control-tower/agents/allowances/page';
import OrchestratorStub from '../app/control-tower/agents/orchestrator/page';
import BuildListPage from '../app/control-tower/agents/build-list/page';
import {requireAdmin} from '../lib/authz';
import type {SessionContext} from '../db/client';

const ROOT=path.resolve(__dirname,'..');
const read=(rel:string)=>fs.readFileSync(path.join(ROOT,rel),'utf8');
const TENANT='00000000-0000-4000-8000-0000000000a1',COMPANY='00000000-0000-4000-8000-0000000000c1';
const SESSIONS={
 employee:{tenantId:TENANT,userId:'00000000-0000-4000-8000-000000000001',roles:['employee'],grants:[{role:'employee',companyId:COMPANY}]},
 manager:{tenantId:TENANT,userId:'00000000-0000-4000-8000-000000000002',roles:['employee','manager'],grants:[{role:'manager',companyId:COMPANY}]},
 hrAdmin:{tenantId:TENANT,userId:'00000000-0000-4000-8000-000000000003',roles:['hr_admin'],grants:[{role:'hr_admin',companyId:COMPANY}]},
 groupAdmin:{tenantId:TENANT,userId:'00000000-0000-4000-8000-000000000004',roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]},
} as const;
/** Next's redirect error carries `NEXT_REDIRECT;<type>;<url>;<status>;` in its digest. */
async function redirectOf(run:()=>unknown):Promise<{url:string;status:string}|null>{
 try{await run();return null;}catch(error){
  const digest=String((error as {digest?:unknown}).digest??'');
  const parts=digest.split(';');
  if(parts[0]!=='NEXT_REDIRECT')throw error;
  return {url:parts.slice(2,-2).join(';'),status:parts[parts.length-2]};
 }
}
beforeEach(()=>{state.session=null;state.auditor=false;});

describe('guards are unchanged by the merge',()=>{
 it.each(['employee','manager'] as const)('%s: every /control-tower route is refused by the shared layout, and the old explainer refuses before forwarding',async role=>{
  state.session=SESSIONS[role];
  expect(await redirectOf(()=>ControlTowerLayout({children:null}))).toEqual({url:'/',status:'307'});
  expect(await redirectOf(()=>requireAdmin())).toEqual({url:'/',status:'307'});
  // Refused, not forwarded: a non-administrator never learns the new address from this route.
  expect(await redirectOf(()=>HowItWorksPage())).toEqual({url:'/',status:'307'});
 });

 it.each(['hrAdmin','groupAdmin'] as const)('%s: admitted by the layout; "How the Control Tower works" answers 308 to How it works',async role=>{
  state.session=SESSIONS[role];
  expect(await redirectOf(()=>ControlTowerLayout({children:null}))).toBeNull();
  expect(await requireAdmin()).toBe(SESSIONS[role]);
  expect(await redirectOf(()=>HowItWorksPage())).toEqual({url:'/assistant?view=how',status:'308'});
 });

 it('a session the caller already resolved for this request is re-checked, never trusted',async()=>{
  // 90377f8ca lets a route reuse the session it resolved; requireAdmin still applies isAdmin to that session.
  const resolved=(role:keyof typeof SESSIONS)=>SESSIONS[role] as unknown as SessionContext;
  for(const role of ['employee','manager'] as const){
   state.session=SESSIONS.groupAdmin;
   expect(await redirectOf(()=>requireAdmin(resolved(role)))).toEqual({url:'/',status:'307'});
   state.session=SESSIONS[role];
   expect(await redirectOf(()=>requireAdmin(resolved(role)))).toEqual({url:'/',status:'307'});
  }
  for(const role of ['hrAdmin','groupAdmin'] as const){
   state.session=SESSIONS[role];
   expect(await requireAdmin(resolved(role))).toBe(SESSIONS[role]);
  }
 });

 it('the guard functions are the same source as before the merge',()=>{
  const authz=read('lib/authz.ts');
  // 90377f8ca: the only change is the optional session already resolved for this request; the check is unchanged.
  expect(authz).toContain(`export async function requireAdmin(session?: SessionContext): Promise<SessionContext> {
  const s = session ?? await getSession();
  if (!isAdmin(s)) redirect('/');
  return s;
}`);
  expect(read('lib/authz-model.ts')).toContain(`const ADMIN_ROLES = new Set(['hr_admin', 'super_admin']);`);
  expect(read('app/control-tower/layout.tsx')).toContain(`export default async function ControlTowerLayout({ children }: { children: ReactNode }) {
  await requireAdminOrAuditReader();
  return <>{children}</>;
}`);
  expect(read('lib/authz.ts')).toContain(`export async function requireAdminOrAuditReader(): Promise<SessionContext> {
  const s = await getSession();
  if (isAdmin(s)) return s;
  if (!(await hasAuditReaderGrant(s))) redirect('/');
  return s;
}`);
 });

 it('Phase 2 hardening: a read-only auditor passes the layout for the Audit loop page, and every other page still sends them home',async()=>{
  state.session=SESSIONS.employee;state.auditor=true;
  expect(await redirectOf(()=>ControlTowerLayout({children:null}))).toBeNull();
  expect(await redirectOf(()=>requireAdmin())).toEqual({url:'/',status:'307'});
  expect(await redirectOf(()=>HowItWorksPage())).toEqual({url:'/',status:'307'});
  state.auditor=false;
  expect(await redirectOf(()=>ControlTowerLayout({children:null}))).toEqual({url:'/',status:'307'});
 });

 it('every /control-tower page still calls requireAdmin first, under the shared layout',()=>{
  const pages:string[]=[];
  const walk=(dir:string)=>{for(const entry of fs.readdirSync(path.join(ROOT,dir),{withFileTypes:true})){
   const rel=path.join(dir,entry.name);if(entry.isDirectory())walk(rel);else if(entry.name==='page.tsx')pages.push(rel);}};
  walk('app/control-tower');
  // Fifteen, plus the AI v2 W8 loops list and loop detail (app/control-tower/loops/page.tsx and [loop]/page.tsx), plus
  // AI v2 P2-2a's Payroll cycle view, its Salary payroll page and its settings (app/control-tower/loops/payroll-cycle/), and
  // the AI v2 P2-2b Audit loop page (app/control-tower/loops/loop_payroll_audit/page.tsx), and AI v2 P2-1's promote page
  // (app/control-tower/loops/[loop]/promote/page.tsx).
  // AI Centre restructure (4 Nov 2026): plus Administration › Build list (app/control-tower/agents/build-list/page.tsx).
  // AI-native rebuild P1-4: plus Operations › Teams (app/control-tower/teams/page.tsx).
  // AI-native rebuild P1-7: plus the team's efficiency page (app/control-tower/teams/efficiency/page.tsx).
  expect(pages.length).toBe(25);
  expect(pages).toContain(path.join('app/control-tower/teams','efficiency','page.tsx'));
  expect(pages).toContain(path.join('app/control-tower/teams','page.tsx'));
  expect(pages).toContain(path.join('app/control-tower/loops','[loop]','promote','page.tsx'));
  expect(pages).toEqual(expect.arrayContaining([path.join('app/control-tower/loops','page.tsx'),path.join('app/control-tower/loops','[loop]','page.tsx'),
   path.join('app/control-tower/loops','loop_payroll_audit','page.tsx')]));
  expect(pages).toEqual(expect.arrayContaining([path.join('app/control-tower/loops','payroll-cycle','page.tsx'),
   path.join('app/control-tower/loops','payroll-cycle','salary','page.tsx'),path.join('app/control-tower/loops','payroll-cycle','settings','page.tsx')]));
  // Phase 2 hardening: the Audit loop page alone admits a read-only auditor (its own read is the auditor's granted companies).
  const auditPage=path.join('app/control-tower/loops','loop_payroll_audit','page.tsx');
  for(const page of pages)expect(read(page),page).toMatch(page===auditPage?/await requireAdminOrAuditReader\(\)/:/await requireAdmin\(\)/);
 });

 // AI Centre restructure (owner decisions 26–29, 4 Nov 2026): every removed page is a guarded forward stub. Each runs the
 // unchanged requireAdmin first (a non-administrator, and an auditor, is refused exactly as before and never learns the new
 // address) and forwards an administrator, permanently, to the one page that owns the fact now. None of them reads.
 const STUBS=[
  ['/control-tower (Overview)',OverviewStub,'/control-tower/teams','308'],
  // Owner, 27 December 2026: the Loops list is part of Teams.
  ['/control-tower/loops',LoopsStub,'/control-tower/teams','308'],
  ['/control-tower/actions (Proposed actions)',ProposedActionsStub,'/control-tower/exceptions#fixed-causes','308'],
  ['/control-tower/opportunities',OpportunitiesStub,'/assistant?view=insights#hr-capacity','308'],
  ['/control-tower/agents/inventory',InventoryStub,'/control-tower/agents?show=list#ai-inventory','308'],
  // Owner, 27 December 2026: one AI settings page.
  ['/control-tower/agents/features (Workers)',FeaturesStub,'/control-tower/agents?show=on','308'],
  ['/control-tower/agents/assistant',AssistantSettingsStub,'/control-tower/agents?show=on','308'],
  ['/control-tower/agents/spending',SpendingStub,'/control-tower/agents?show=spending','308'],
  ['/control-tower/agents/provider',ProviderStub,'/control-tower/agents','308'],
  ['/control-tower/agents/runs',RunsStub,'/control-tower/agents?show=history','308'],
  ['/control-tower/agents/orchestrator',OrchestratorStub,'/control-tower/readiness','307'],
 ] as const;
 /** Opened with nothing asked for in the address, as the plain old link. */
 const plain=(page:unknown)=>(page as (props:{searchParams:Promise<Record<string,string>>})=>unknown)({searchParams:Promise.resolve({})});
 it.each(STUBS)('%s refuses employees, managers and auditors before forwarding',async(_name,page)=>{
  for(const role of ['employee','manager'] as const){state.session=SESSIONS[role];expect(await redirectOf(()=>plain(page))).toEqual({url:'/',status:'307'});}
  state.session=SESSIONS.employee;state.auditor=true;
  expect(await redirectOf(()=>plain(page))).toEqual({url:'/',status:'307'});
 });
 it.each(STUBS)('%s forwards an HR or group administrator to its single source',async(_name,page,url,status)=>{
  for(const role of ['hrAdmin','groupAdmin'] as const){state.session=SESSIONS[role];expect(await redirectOf(()=>plain(page))).toEqual({url,status});}
 });
 it('each stub reads nothing: its code is the guard and the forward',()=>{
  for(const file of ['app/control-tower/page.tsx','app/control-tower/loops/page.tsx','app/control-tower/actions/page.tsx','app/control-tower/opportunities/page.tsx','app/control-tower/agents/orchestrator/page.tsx']){
   const code=read(file).replace(/\/\*[\s\S]*?\*\//g,'').replace(/^\s*\/\/.*$/gm,'');
   expect(code.match(/^import .*$/gm),file).toEqual([expect.stringMatching(/next\/navigation/),"import { requireAdmin } from '@/lib/authz';"]);
   expect(code,file).toMatch(/await requireAdmin\(\);\s*(permanentRedirect|redirect)\('/);
  }
  // The former AI management pages build the address from the one page's own list of parts.
  for(const name of ['features','assistant','spending','provider','runs','inventory','allowances']){
   const file=`app/control-tower/agents/${name}/page.tsx`,code=read(file).replace(/\/\*[\s\S]*?\*\//g,'').replace(/^\s*\/\/.*$/gm,'');
   expect(code.match(/^import .*$/gm),file).toEqual([expect.stringMatching(/next\/navigation/),"import { requireAdmin } from '@/lib/authz';",expect.stringMatching(/from '\.\.\/sections';$/)]);
   // The guard first, then at most what the old link asked for, then the forward.
   expect(['await requireAdmin','await requireAdmin,await searchParams'],file).toContain((code.match(/\bawait \w+/g)??[]).join());
   expect(code,file).toMatch(/permanentRedirect\([^\n]*\);\s*\}\s*$/);
  }
 });
 it('an old link to one worker or to a filtered list of runs keeps what it asked for, and nothing else',async()=>{
  state.session=SESSIONS.groupAdmin;
  expect((await redirectOf(()=>FeaturesStub({searchParams:Promise.resolve({worker:'daily_digest'})})))!.url).toBe('/control-tower/agents?show=list&worker=daily_digest');
  expect((await redirectOf(()=>RunsStub({searchParams:Promise.resolve({from:'2026-10-01',feature:'hr_assistant',next:'//example.test'})})))!.url).toBe('/control-tower/agents?show=history&from=2026-10-01&feature=hr_assistant');
 });
 // Owner, 27 December 2026: Payroll cycle is the Payroll team, and Salary payroll's one decision is on Exceptions. Both old
 // addresses keep the month and company they were opened with, and take nothing else along.
 it('Payroll cycle and Salary payroll: refused first, then forwarded with their month and company, reading nothing',async()=>{
  const ask=(query:Record<string,string>)=>({searchParams:Promise.resolve(query)});
  for(const role of ['employee','manager'] as const){
   state.session=SESSIONS[role];
   for(const page of [PayrollCycleStub,SalaryPayrollStub])expect(await redirectOf(()=>page(ask({period:'2026-10'})))).toEqual({url:'/',status:'307'});
  }
  for(const role of ['hrAdmin','groupAdmin'] as const){
   state.session=SESSIONS[role];
   expect(await redirectOf(()=>PayrollCycleStub(ask({})))).toEqual({url:'/control-tower/teams?team=payroll',status:'308'});
   expect(await redirectOf(()=>PayrollCycleStub(ask({period:'2026-10',company:COMPANY})))).toEqual({url:`/control-tower/teams?team=payroll&period=2026-10&company=${COMPANY}`,status:'308'});
   expect(await redirectOf(()=>SalaryPayrollStub(ask({})))).toEqual({url:'/control-tower/exceptions#pay-changes',status:'308'});
   expect(await redirectOf(()=>SalaryPayrollStub(ask({period:'2026-10'})))).toEqual({url:'/control-tower/exceptions?payMonth=2026-10#pay-changes',status:'308'});
   expect(await redirectOf(()=>SalaryPayrollStub(ask({period:'//elsewhere'})))).toEqual({url:'/control-tower/exceptions#pay-changes',status:'308'});
  }
  for(const file of ['app/control-tower/loops/payroll-cycle/page.tsx','app/control-tower/loops/payroll-cycle/salary/page.tsx'])
   expect(read(file).match(/^import .*$/gm),file).toEqual([expect.stringMatching(/next\/navigation/),"import { requireAdmin } from '@/lib/authz';",expect.stringMatching(/(team-choice|pay-changes-href)'/)]);
 });
 it('Allowances: refused first, then forwarded to Who can use AI with the search it was opened with',async()=>{
  const ask=(query:Record<string,string|string[]>)=>({searchParams:Promise.resolve(query)});
  state.session=SESSIONS.employee;expect(await redirectOf(()=>AllowancesStub(ask({q:'Aminah'})))).toEqual({url:'/',status:'307'});
  state.session=SESSIONS.groupAdmin;
  expect(await redirectOf(()=>AllowancesStub(ask({})))).toEqual({url:'/control-tower/agents?show=people',status:'308'});
  expect(await redirectOf(()=>AllowancesStub(ask({q:'Aminah'})))).toEqual({url:'/control-tower/agents?show=people&q=Aminah',status:'308'});
  expect(await redirectOf(()=>AllowancesStub(ask({q:['a','b']})))).toEqual({url:'/control-tower/agents?show=people',status:'308'});
 });
 it('Build list: a company HR administrator is sent to AI settings before anything is read; employees are refused',async()=>{
  state.session=SESSIONS.hrAdmin;
  expect(await redirectOf(()=>BuildListPage({searchParams:Promise.resolve({})}))).toEqual({url:'/control-tower/agents',status:'307'});
  state.session=SESSIONS.employee;
  expect(await redirectOf(()=>BuildListPage({searchParams:Promise.resolve({})}))).toEqual({url:'/',status:'307'});
 });
});
