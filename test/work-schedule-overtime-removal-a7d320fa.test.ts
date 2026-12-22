/** Board a7d320fa: Attendance > Settings > Work Schedule & Overtime Rates is removed and its parts live elsewhere.
 * ADR 0181 read budget of app/payroll/configuration/ot/page.tsx, plus what the new screens show, on the fictional
 * 71-company group (test/helpers/ai-centre-scale-fixture.ts). It proves:
 *  - the Overtime tab shows the resolved ruleset's three rates (legal defaults, then a published override), lists only
 *    overtime's own history, and costs the same for one company as for 71;
 *  - its save returns to the tab; a shift's save returns to that shift's page, refusals included;
 *  - the shift page has the premium and the windows it still has (cd72cebb) each in a form of its own, filled from what is stored;
 *  - Company Policy Settings names the employees without a backup shift, from its own companies only;
 *  - the removed address and its three old anchors open the new screens, after the guard, and the route stays registered.
 * All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
class Redirected extends Error{digest:string;constructor(public path:string){super(`NEXT_REDIRECT ${path}`);this.digest=`NEXT_REDIRECT;replace;${path}`;}}
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/payroll/configuration/ot'}),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,getAll:()=>[],has:(name:string)=>name in state.cookies}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:(path:string)=>{throw new Redirected(path);},notFound:()=>{throw new Error('NEXT_NOT_FOUND');}}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import OvertimeConfigPage from '../app/payroll/configuration/ot/page';
import RemovedPage from '../app/admin/attendance/settings/work-schedule-overtime/page';
import ShiftPage from '../app/admin/attendance/[shiftId]/page';
import CompanyPolicyPage from '../app/admin/attendance/settings/company-policy/page';
import {setStatutoryComponentAction} from '../app/payroll/configuration/actions';
import {saveShiftWindowsAction} from '../app/admin/attendance/[shiftId]/overtime-windows/actions';
import {saveShiftPayAction} from '../app/admin/attendance/shift-actions';
import {ATTENDANCE_SETTINGS_CARDS} from '../app/admin/attendance/settings/cards';
import {createShift,employmentsWithoutBackupShift} from '../core/roster';
import {seedShiftOtWindows,shiftOtWindowRows} from './helpers/shift-ot-windows';
import {REGISTERED_ROUTES} from '../lib/permissions';
import {legacyScheduleAnchorRedirect} from '../lib/legacy-schedule-redirect';
import {adminCtx,closeAll,migrateTestDb,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

/** Recorded budget: the largest (transactions, statements) over every persona and scope below
 * (measured on CI, run 50626697447, the same for all four). It only goes down;
 * raising it needs an ADR note. */
const BUDGET={transactions:4,statements:11};
const OT='/payroll/configuration/ot';
let b:Base,fixture:ScaleFixture;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'attendance','active');
 fixture=await buildScaleFixture(b,{employments:300,events:50});
},300_000);
afterAll(closeAll);

const member=():SessionContext=>({...adminCtx(b),roles:['employee'],grants:[{role:'employee',companyId:null}]});
type Persona='group'|'multi'|'single';
const as=(persona:Persona,scope:'all'|'one'='all')=>{state.session={...fixture.personas[persona]} as SessionContext;state.cookies=scope==='one'?{company_scope:fixture.singleCompanyId}:{};};
const form=(values:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries(values))f.set(k,v);return f;};
async function goes(run:()=>Promise<unknown>):Promise<string>{
 try{await run();}catch(error){if(error instanceof Redirected)return error.path;throw error;}
 throw new Error('no redirect');
}
const otPage=async()=>serverTreeSnapshot(createElement(OvertimeConfigPage,{searchParams:Promise.resolve({})}));
type Node={type?:string;props?:Record<string,unknown>};
function nodes(tree:unknown,out:Node[]=[]):Node[]{
 if(Array.isArray(tree))tree.forEach(n=>nodes(n,out));
 else if(tree&&typeof tree==='object'){if('type' in tree)out.push(tree as Node);Object.values(tree).forEach(n=>nodes(n,out));}
 return out;
}
const text=(tree:unknown)=>JSON.stringify(tree);

describe('the Overtime tab in Statutory Configuration',()=>{
 it('shows the legal defaults, then what a save published, with only its own history, at one cost for every scope',async()=>{
  as('group');
  const first=text(await otPage());
  for(const value of ['4,000','2×','3×','payroll.config.otWageCeilingLegalNote','payroll.config.otMultipliersNote'])expect(first).toContain(value);
  expect(await goes(()=>setStatutoryComponentAction(form({body:'hrdf',version:'a7d-hrdf-only',effectiveFrom:'2026-01-01',mandatoryRate:'0.01',optionalRate:'0.005'})))).not.toContain('error=');
  const target=await goes(()=>setStatutoryComponentAction(form({body:'ot',version:'a7d-ot-tab',effectiveFrom:'2026-01-01',wageCeiling:'4321',restDayExcessMultiplier:'2.25',holidayExcessMultiplier:'3.75',returnTo:OT})));
  expect(target.startsWith(`${OT}?toast=`),target).toBe(true);
  const refused=await goes(()=>setStatutoryComponentAction(form({body:'ot',version:'',effectiveFrom:'2026-01-01',wageCeiling:'4000',returnTo:OT})));
  expect(refused.startsWith(`${OT}?error=`),refused).toBe(true);

  const costs:Record<string,{transactions:number;statements:number}>={};
  for(const [persona,scope] of [['group','all'],['group','one'],['multi','all'],['single','all']] as const){
   as(persona,scope);
   const seen=await observeStatements(otPage),key=`${persona}|${scope}`;
   costs[key]={transactions:seen.transactions,statements:seen.statements.length};
   console.log('OT_TAB_BUDGET '+JSON.stringify({key,...costs[key]}));
   const page=text(seen.result);
   for(const value of ['4,321','2.25×','3.75×','a7d-ot-tab'])expect(page,key).toContain(value);
   expect(page,key).not.toContain('a7d-hrdf-only');
   expect(costs[key].transactions,key).toBeGreaterThan(0);
   expect(costs[key].transactions,key).toBeLessThanOrEqual(BUDGET.transactions);
   expect(costs[key].statements,key).toBeLessThanOrEqual(BUDGET.statements);
  }
  expect(costs['group|all'].statements).toBeLessThanOrEqual(costs['group|one'].statements);
  expect(costs['multi|all'].statements).toBeLessThanOrEqual(costs['single|all'].statements);
 },300_000);

 it('refuses a member',async()=>{
  state.session=member();state.cookies={};
  await expect(otPage()).rejects.toThrow();
 });
});

describe('the shift premium and the overtime windows on the shift page (cd72cebb)',()=>{
 it('each is a form of its own whose save returns to the shift; the windows can be changed until they have an end date',async()=>{
  as('group');
  const shift=await createShift(state.session as SessionContext,{name:'Fictional Evening',code:'A7D-EVE',startTime:'09:00',endTime:'18:00',weeklyPattern:[1,2,3,4,5]});
  const at=`/admin/attendance/${shift.id}`;
  await seedShiftOtWindows(b.tenantId,shift.id,[{label:'After work',startTime:'18:00',endTime:'21:00',minMinutes:30}]);
  const windows=await shiftOtWindowRows(shift.id);
  expect(await goes(()=>saveShiftPayAction(form({shiftId:shift.id,differentialKind:'percent',differentialValue:'12.5'})))).toBe(`${at}#shift-pay`);
  // Clearing without the tick is refused back on the same shift, and keeps what is stored.
  const refused=await goes(()=>saveShiftPayAction(form({shiftId:shift.id,otWindows:'[]',differentialKind:'',differentialValue:''})));
  expect(refused.startsWith(`${at}?error=`),refused).toBe(true);
  // An old copy of the form still posts the windows: they are ignored.
  expect(await shiftOtWindowRows(shift.id)).toEqual(windows);

  const tree=nodes(await serverTreeSnapshot(createElement(ShiftPage,{params:Promise.resolve({shiftId:shift.id}),searchParams:Promise.resolve({})})));
  const pay=tree.filter(n=>n.type==='form'&&text(n).includes('"differentialKind"'));
  expect(pay,'one pay form').toHaveLength(1);
  const inside=text(pay[0]);
  for(const value of [shift.id,'percent','12.5','confirmClear'])expect(inside).toContain(value);
  expect(inside).not.toContain('After work');
  const editors=(from:typeof tree)=>from.filter(n=>n.props?.['data-shift-windows-form']!==undefined),tables=(from:typeof tree)=>from.filter(n=>n.type==='table'&&n.props?.['data-shift-windows']!==undefined);
  expect(editors(tree),'one form of windows').toHaveLength(1);expect(tables(tree)).toHaveLength(0);
  const grid=text(editors(tree)[0]);
  for(const value of [shift.id,windows[0].id,'After work','18:00','21:00','admin.shiftWindows.saveWindows'])expect(grid).toContain(value);
  expect(grid,'the premium is not in it').not.toContain('differentialKind');
  expect(text(tree)).toContain(`${at}/overtime-windows`);
  // Its save returns to the shift, writes the windows and leaves the premium.
  const posted=JSON.stringify([{id:windows[0].id,label:'After work',startTime:'18:00',endTime:'22:00',endNextDay:false,minMinutes:30,maxMinutes:null,adjustAfterMinutes:null,adjustDeltaMinutes:null}]);
  expect(await saveShiftWindowsAction(form({shiftId:shift.id,otWindows:posted}))).toEqual({navigate:`${at}?toast=admin.shiftWindows.windowsSaved#overtime-windows`});
  expect(await shiftOtWindowRows(shift.id)).toMatchObject([{id:windows[0].id,endTime:'22:00:00',minMinutes:30}]);
  const damaged=await saveShiftWindowsAction(form({shiftId:shift.id,otWindows:'{'}));
  expect(damaged.navigate.startsWith(`${at}?error=`),damaged.navigate).toBe(true);
  expect(await shiftOtWindowRows(shift.id)).toMatchObject([{id:windows[0].id,endTime:'22:00:00'}]);
  // Neither form contains the other: each save posts only its own fields.
  expect(inside).not.toContain('"id":"shift-form"');
  const main=tree.find(n=>n.type==='form'&&n.props?.id==='shift-form');
  expect(main).toBeTruthy();
  expect(text(main)).not.toContain('differentialKind');expect(text(main)).not.toContain('After work');

  // A shift without windows gets no editor; one whose windows have an end date shows them as they are.
  const page=async(id:string)=>nodes(await serverTreeSnapshot(createElement(ShiftPage,{params:Promise.resolve({shiftId:id}),searchParams:Promise.resolve({})})));
  const make=async(code:string)=>(await createShift(state.session as SessionContext,{name:`Fictional ${code}`,code,startTime:'09:00',endTime:'18:00',weeklyPattern:[1,2,3,4,5]})).id;
  const plain=await page(await make('A7D-NONE'));
  expect([editors(plain).length,tables(plain).length]).toEqual([0,0]);expect(text(plain)).not.toContain('/overtime-windows');
  const datedId=await make('A7D-DATED');await seedShiftOtWindows(b.tenantId,datedId,[{label:'Kept',startTime:'18:00',endTime:'21:00',retiredFrom:'2026-07-01'}]);
  const dated=await page(datedId);
  expect(editors(dated)).toHaveLength(0);expect(tables(dated)).toHaveLength(1);
  expect(text(tables(dated)[0])).toContain('Kept');expect(text(tables(dated)[0]),'nothing to type in').not.toContain('"type":"input"');
 },120_000);

 it('cannot turn a posted shift id into another address',async()=>{
  as('group');
  const target=await goes(()=>saveShiftPayAction(form({shiftId:'../../evil?x=1#y'})));
  expect(target.startsWith('/admin/attendance/..%2F..%2Fevil%3Fx%3D1%23y?error='),target).toBe(true);
 });
});

describe('backup shift coverage on Company Policy Settings',()=>{
 it('counts the employees of the companies shown, and no others',async()=>{
  const gap=async()=>{
   const page=text(await serverTreeSnapshot(createElement(CompanyPolicyPage,{searchParams:Promise.resolve({})})));
   return Number(/coverageGap\{\\"count\\":(\d+)\}/.exec(page)?.[1]);
  };
  as('group');
  const all=await gap();
  expect(all).toBe((await employmentsWithoutBackupShift(state.session as SessionContext,{companyIds:[...fixture.companyIds,b.companyId]})).length);
  as('group','one');
  const one=await gap();
  expect(one).toBe((await employmentsWithoutBackupShift(state.session as SessionContext,{companyIds:[fixture.singleCompanyId]})).length);
  expect(one).toBeGreaterThan(0);expect(one).toBeLessThan(all);
 },120_000);
});

describe('the removed address',()=>{
 const removed=(sp:Record<string,string|string[]>={})=>goes(()=>RemovedPage({searchParams:Promise.resolve(sp)}));
 it('opens the Overtime tab after the guard, carrying only a bounded message',async()=>{
  as('group');
  expect(await removed()).toBe(`${OT}#overtime-rates`);
  expect(await removed({error:'Refused & kept',returnTo:'https://evil.example',policy:randomUUID()})).toBe(`${OT}?error=Refused+%26+kept#overtime-rates`);
  state.session=member();state.cookies={};
  const refused=await RemovedPage({searchParams:Promise.resolve({})}).then(()=>'rendered',(e:unknown)=>e instanceof Redirected?e.path:'refused');
  expect(refused).not.toContain(OT);expect(refused).not.toBe('rendered');
 });
 it('sends each old anchor to the screen that holds its content, keeps its permission and has no card',()=>{
  expect(legacyScheduleAnchorRedirect('#overtime-rates')).toBe(`${OT}#overtime-rates`);
  expect(legacyScheduleAnchorRedirect('#backup-shift-coverage')).toBe('/admin/attendance/settings/company-policy#backup-shift-coverage');
  expect(legacyScheduleAnchorRedirect('#work-schedule-overtime')).toBe('/admin/attendance/settings');
  expect(REGISTERED_ROUTES.has('/admin/attendance/settings/work-schedule-overtime')).toBe(true);
  expect(REGISTERED_ROUTES.has(OT)).toBe(true);
  expect(ATTENDANCE_SETTINGS_CARDS.map(card=>card.href)).not.toContain('/admin/attendance/settings/work-schedule-overtime');
 });
});
