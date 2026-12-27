// @vitest-environment jsdom
/** Board a9cfdca9 — Role / User Groups listing and role screen with real components and fictional owners: unsupported
 * actions stay unavailable, writes tick View, Delete is offered only for an unassigned custom role, and every change is
 * previewed before a single confirmation. */
import {captureAiReviewScreenshots,aiReviewDomHtml} from './helpers/ai-review-screenshots';
import type {ReactNode} from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import vi_ from '../messages/vi.json';
import th from '../messages/th.json';
import {RolesListing,type RolesListingProps} from '../app/admin/security-center/roles/roles-listing';
import {RoleEditor,type RoleEditorProps} from '../app/admin/security-center/roles/role-editor';
import type {AccessChangeActions} from '../app/admin/security-center/roles/access-change';

const routing=vi.hoisted(()=>({push:vi.fn(),replace:vi.fn(),refresh:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>routing}));
const id=(n:number)=>`30000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const companyA=id(6),companyB=id(7),worker=id(3),other=id(9);
const r=en.accessRoles,a=en.accessConfiguration;
function actions(){
 const previewAction=vi.fn<AccessChangeActions['previewAction']>().mockResolvedValue({ok:true,value:{revision:id(8),fingerprint:'b'.repeat(64),changes:[],changesUnrestrictedScope:false}});
 const saveAction=vi.fn<AccessChangeActions['saveAction']>().mockResolvedValue({ok:true,value:{revision:id(9)}});
 return {previewAction,saveAction};
}
const wrap=(node:ReactNode,messages:object=en,locale='en')=><NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={messages}>{node}</NextIntlClientProvider>;
function listing(){
 const act=actions();
 const props:RolesListingProps={...act,revision:id(8),users:[],companies:[],capabilityLabels:{},rows:[
  {id:id(10),name:'System Administrators',kind:'protected',assignedUsers:1,retired:false,deletable:false,permissionCount:4},
  {id:id(11),name:'HR Administrators',kind:'builtIn',assignedUsers:3,retired:false,deletable:false,permissionCount:3},
  {id:id(12),name:'Fictional Payroll Clerks',kind:'custom',assignedUsers:2,retired:false,deletable:false,permissionCount:1},
  {id:id(13),name:'Fictional Unused Role',kind:'custom',assignedUsers:0,retired:false,deletable:true,permissionCount:0},
  {id:id(14),name:'Fictional Old Role',kind:'custom',assignedUsers:0,retired:true,deletable:false,permissionCount:0},
 ]};
 return {...act,props,view:render(wrap(<RolesListing {...props}/>))};
}
function editor(over:Partial<RoleEditorProps>={}){
 const act=actions();
 const props:RoleEditorProps={...act,revision:id(8),mode:'edit',kind:'custom',
  group:{id:id(12),name:'Fictional Payroll Clerks',retired:false,systemAdministrator:false,grants:[{capabilityId:'workforce.view',companyId:companyB}]},
  groups:[{id:id(12),name:'Fictional Payroll Clerks'}],
  catalog:[{id:'access.system_admin',scope:'tenant',supported:true},{id:'access.configure',scope:'tenant',supported:true},{id:'workforce.view',scope:'company',supported:true},
   {id:'workforce.maintain',scope:'company',supported:true},{id:'workforce.movement.delete',scope:'company',supported:true},{id:'profile.review',scope:'company',supported:false},{id:'probation.module',scope:'tenant',supported:true},
   {id:'support.ticket.answer',scope:'company',supported:true},{id:'ai.workforce_insights',scope:'tenant',supported:true},
   {id:'integration.api_view',scope:'company',supported:true},{id:'integration.api_manage',scope:'company',supported:true},{id:'integration.api_approve',scope:'company',supported:true}],
  members:[{userId:worker,companyId:companyA,derived:false},{userId:other,companyId:null,derived:true}],
  users:[{id:worker,label:'Fictional Worker',active:true},{id:other,label:'Fictional Manager',active:true},{id:id(20),label:'Fictional Newcomer',active:true},{id:id(21),label:'Fictional Leaver',active:false}],
  companies:[{id:companyA,label:'Fictional Company A'},{id:companyB,label:'Fictional Company B'}],capabilityLabels:{'workforce.view':'View employee records'},...over};
 return {...act,props,view:render(wrap(<RoleEditor {...props}/>))};
}
const box=(name:string|RegExp)=>screen.getByRole('checkbox',{name}) as HTMLInputElement;
afterEach(()=>{cleanup();vi.clearAllMocks();});

describe('Role / User Groups listing',()=>{
 it('renders one row per role with View, Edit and Delete only where allowed',async()=>{
  listing();
  const table=screen.getByRole('table');
  expect(within(table).getAllByRole('row')).toHaveLength(5);// header + four active rows (deleted hidden by default)
  expect(screen.queryByText('Fictional Old Role')).toBeNull();
  expect(screen.queryByRole('link',{name:`${r.edit}: System Administrators`})).toBeNull();
  expect(screen.getByRole('link',{name:`${r.edit}: HR Administrators`}).getAttribute('href')).toBe(`/admin/security-center/roles/${id(11)}?mode=edit`);
  expect((screen.getByRole('button',{name:`${r.delete}: HR Administrators`}) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button',{name:`${r.delete}: Fictional Payroll Clerks`}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getAllByText(r.deleteAssigned).length).toBeGreaterThan(0);
  expect((screen.getByRole('button',{name:`${r.delete}: Fictional Unused Role`}) as HTMLButtonElement).disabled).toBe(false);
  await captureAiReviewScreenshots(aiReviewDomHtml(document.body),'en','security-roles');
 },60000);
 it('filters by search and status',()=>{
  listing();
  fireEvent.change(screen.getByRole('searchbox',{name:r.search}),{target:{value:'payroll'}});
  expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2);
  fireEvent.change(screen.getByRole('searchbox',{name:r.search}),{target:{value:''}});
  fireEvent.change(screen.getByRole('combobox',{name:r.statusFilter}),{target:{value:'retired'}});
  expect(screen.getByText('Fictional Old Role')).toBeTruthy();
 });
 it('previews a deletion before one confirmation and redraws the page in place',async()=>{
  const f=listing();
  fireEvent.click(screen.getByRole('button',{name:`${r.delete}: Fictional Unused Role`}));
  await waitFor(()=>expect(f.previewAction).toHaveBeenCalledWith({expectedRevision:id(8),command:{kind:'retireGroup',groupId:id(13)}}));
  expect(f.saveAction).not.toHaveBeenCalled();
  const confirm=await screen.findByRole('button',{name:a.confirm});fireEvent.click(confirm);fireEvent.click(confirm);
  await waitFor(()=>expect(routing.replace).toHaveBeenCalledTimes(1));
  expect(f.saveAction).toHaveBeenCalledTimes(1);expect(routing.refresh).not.toHaveBeenCalled();
 });
 it('shows the owner refusal for an assigned role without confirming',async()=>{
  const f=listing();f.previewAction.mockResolvedValueOnce({ok:false,code:'assigned'});
  fireEvent.click(screen.getByRole('button',{name:`${r.delete}: Fictional Unused Role`}));
  expect((await screen.findByRole('alert')).textContent).toBe(r.errors.assigned);
  expect(screen.queryByRole('button',{name:a.confirm})).toBeNull();
 });
 it('creates a role through preview and opens its editor',async()=>{
  const f=listing();
  fireEvent.change(screen.getByRole('textbox',{name:r.newRole}),{target:{value:'Fictional Auditors'}});
  fireEvent.click(screen.getByRole('button',{name:r.createRole}));
  await waitFor(()=>expect(f.previewAction).toHaveBeenCalledTimes(1));
  const command=f.previewAction.mock.calls[0][0].command as {kind:string;groupId:string;name:string};
  expect(command).toMatchObject({kind:'createGroup',name:'Fictional Auditors'});
  fireEvent.click(await screen.findByRole('button',{name:a.confirm}));
  await waitFor(()=>expect(routing.push).toHaveBeenCalledWith(`/admin/security-center/roles/${command.groupId}?mode=edit`));
 });
});

describe('role permission matrix',()=>{
 it('offers only enforced capabilities and marks unpublished and unmapped actions unavailable',async()=>{
  editor();
  expect(box(`${r.matrix.rows.profileReview}: ${r.matrix.actions.edit}`).disabled).toBe(true);
  expect(screen.getAllByText(r.matrix.notYetAvailable).length).toBe(1);
  expect(screen.queryByRole('checkbox',{name:`${r.matrix.rows.employeeRecords}: ${r.matrix.actions.add}`})).toBeNull();
  expect(screen.getAllByText(`${r.matrix.rows.employeeRecords}: ${r.matrix.actions.add}: ${r.matrix.notAvailable}`)).toHaveLength(1);
  expect(box(`${r.matrix.rows.securityPermissions}: View, Add, Edit, Delete`).disabled).toBe(false);
  // AI-native P1-7: Workforce insights is published (migration 10280), so it is one enabled checkbox across View, Add and Edit.
  expect(screen.getAllByRole('checkbox',{name:`${r.matrix.rows.workforceInsights}: View, Add, Edit`})).toHaveLength(1);
  expect(box(`${r.matrix.rows.workforceInsights}: View, Add, Edit`).disabled).toBe(false);
  // Board 4972accf: API Builder is View, one write box across Add, Edit and Delete, and a separate approval row.
  expect(box(`${r.matrix.rows.apiBuilder}: ${r.matrix.actions.view}`).disabled).toBe(false);
  expect(box(`${r.matrix.rows.apiBuilder}: Add, Edit, Delete`).disabled).toBe(false);
  expect(box(`${r.matrix.rows.apiBuilderApproval}: ${r.matrix.actions.edit}`).disabled).toBe(false);
  await captureAiReviewScreenshots(aiReviewDomHtml(document.body),'en','security-role-editor');
 },60000);
 it('ticks View with Edit and Delete, clears dependants with View, and previews the scoped grants',async()=>{
  const f=editor();
  fireEvent.change(screen.getByRole('combobox',{name:a.companyScope}),{target:{value:companyA}});
  fireEvent.click(box(`${r.matrix.rows.movementHistory}: ${r.matrix.actions.delete}`));
  expect(box(`${r.matrix.rows.employeeRecords}: ${r.matrix.actions.view}`).checked).toBe(true);
  expect(box(`${r.matrix.rows.employeeRecords}: ${r.matrix.actions.edit}`).checked).toBe(true);
  fireEvent.click(box(`${r.matrix.rows.employeeRecords}: ${r.matrix.actions.view}`));
  expect(box(`${r.matrix.rows.employeeRecords}: ${r.matrix.actions.edit}`).checked).toBe(false);
  expect(box(`${r.matrix.rows.movementHistory}: ${r.matrix.actions.delete}`).checked).toBe(false);
  fireEvent.click(box(`${r.matrix.rows.employeeRecords}: ${r.matrix.actions.edit}`));
  fireEvent.click(screen.getByRole('button',{name:a.previewPermissions}));
  await waitFor(()=>expect(f.previewAction).toHaveBeenCalledTimes(1));
  const grants=(f.previewAction.mock.calls[0][0].command as {grants:{capabilityId:string;companyId:string|null}[]}).grants;
  // The other company's grant is preserved; the new pair applies to the chosen company only.
  expect([...grants].sort((x,y)=>(x.capabilityId+x.companyId).localeCompare(y.capabilityId+y.companyId))).toEqual([
   {capabilityId:'workforce.maintain',companyId:companyA},{capabilityId:'workforce.view',companyId:companyA},{capabilityId:'workforce.view',companyId:companyB}]);
  expect(f.saveAction).not.toHaveBeenCalled();
 });
 // Board 132ddc4b — "Answer support tickets" is one tickable cell spanning View, Add and Edit (Delete stays unavailable),
 // granted to the chosen company only; the role's other grants are kept.
 it('ticks Answer support tickets for one company and previews it beside the existing grants',async()=>{
  const f=editor();
  const label=`${r.matrix.rows.supportTickets}: ${r.matrix.actions.view}, ${r.matrix.actions.add}, ${r.matrix.actions.edit}`;
  expect(screen.getByText(r.matrix.modules.supportTickets)).toBeTruthy();
  expect(box(label).disabled).toBe(false);expect(box(label).checked).toBe(false);
  expect(screen.getAllByText(`${r.matrix.rows.supportTickets}: ${r.matrix.actions.delete}: ${r.matrix.notAvailable}`)).toHaveLength(1);
  fireEvent.change(screen.getByRole('combobox',{name:a.companyScope}),{target:{value:companyA}});
  fireEvent.click(box(label));
  fireEvent.click(screen.getByRole('button',{name:a.previewPermissions}));
  await waitFor(()=>expect(f.previewAction).toHaveBeenCalledTimes(1));
  const grants=(f.previewAction.mock.calls[0][0].command as {grants:{capabilityId:string;companyId:string|null}[]}).grants;
  expect([...grants].sort((x,y)=>(x.capabilityId+x.companyId).localeCompare(y.capabilityId+y.companyId))).toEqual([
   {capabilityId:'support.ticket.answer',companyId:companyA},{capabilityId:'workforce.view',companyId:companyB}]);
 });
 it('is read-only in View mode and for the protected role',()=>{
  editor({mode:'view'});
  expect(box(`${r.matrix.rows.employeeRecords}: ${r.matrix.actions.view}`).disabled).toBe(true);
  expect(screen.queryByRole('button',{name:a.previewPermissions})).toBeNull();
  expect(screen.getByRole('link',{name:r.edit})).toBeTruthy();
  cleanup();
  editor({kind:'protected',group:{id:id(10),name:'System Administrators',retired:false,systemAdministrator:true,grants:[]}});
  expect(box(`${r.matrix.rows.employeeRecords}: ${r.matrix.actions.view}`).disabled).toBe(true);
  expect(screen.queryByRole('button',{name:r.members.add})).toBeNull();
 });
 it('assigns and removes direct members through preview; role-derived members stay with Users & roles',async()=>{
  const f=editor();
  expect(screen.queryByRole('button',{name:`${r.members.remove}: Fictional Manager`})).toBeNull();
  expect(screen.getByText(a.fromRoles)).toBeTruthy();
  const userSelect=screen.getByRole('combobox',{name:a.user});
  expect(within(userSelect).queryByText('Fictional Leaver')).toBeNull();
  fireEvent.change(userSelect,{target:{value:id(20)}});
  fireEvent.click(screen.getByRole('button',{name:r.members.add}));
  await waitFor(()=>expect(f.previewAction).toHaveBeenCalledWith({expectedRevision:id(8),command:{kind:'setMembership',groupId:id(12),userId:id(20),companyId:null,enabled:true}}));
  fireEvent.click(screen.getByRole('button',{name:a.back}));
  fireEvent.click(screen.getByRole('button',{name:`${r.members.remove}: Fictional Worker`}));
  await waitFor(()=>expect(f.previewAction).toHaveBeenLastCalledWith({expectedRevision:id(8),command:{kind:'setMembership',groupId:id(12),userId:worker,companyId:companyA,enabled:false}}));
 });
 it('explains a hierarchy refusal from the owner',async()=>{
  const f=editor();f.previewAction.mockResolvedValueOnce({ok:false,code:'requiresView'});
  fireEvent.change(screen.getByRole('textbox',{name:a.groupName}),{target:{value:'Fictional Renamed'}});
  fireEvent.click(screen.getByRole('button',{name:a.reviewName}));
  expect((await screen.findByRole('alert')).textContent).toBe(r.errors.requiresView);
 });
 it.each([['ms',ms],['zh',zh],['ta',ta],['vi',vi_],['th',th]] as const)('renders the listing and matrix in %s with every key translated',(locale,messages)=>{
  const keys=(object:object,prefix=''):string[]=>Object.entries(object).flatMap(([key,value])=>typeof value==='object'?keys(value,`${prefix}${key}.`):[`${prefix}${key}`]);
  expect(keys(messages.accessRoles).sort()).toEqual(keys(en.accessRoles).sort());
  expect(messages.nav.rolesUserGroups.trim()).not.toBe('');
  const act=actions();
  render(wrap(<RolesListing {...act} revision={id(8)} users={[]} companies={[]} capabilityLabels={{}} rows={[{id:id(13),name:'Fictional',kind:'custom',assignedUsers:0,retired:false,deletable:true,permissionCount:0}]}/>,messages,locale));
  expect(screen.getByRole('button',{name:`${messages.accessRoles.delete}: Fictional`})).toBeTruthy();
 });
});

// Board 0bf0b3f9 — the read-only "Employee data access" panel above the tick grid. It states own-record and reporting-line
// visibility as fixed text (they are not grants) and lists the role's own saved grants with their company scope.
describe('employee data access panel',()=>{
 const d=en.accessRoles.dataAccess;
 const panel=()=>screen.getByRole('region',{name:d.title});
 const employeeRole={id:id(15),name:'Employees',retired:false,systemAdministrator:false,grants:[]};
 it('shows own record always on, the reporting line rule and Company "None" for the Employee role, with no inputs',()=>{
  editor({mode:'view',kind:'builtIn',group:employeeRole});
  const region=panel();
  expect(within(region).getByText(d.own.label)).toBeTruthy();
  expect(within(region).getByText(d.own.text)).toBeTruthy();
  expect(within(region).getByText(d.reportingLine.text)).toBeTruthy();
  expect(within(region).getByText(d.company.none)).toBeTruthy();
  expect(within(region).getByRole('link',{name:d.own.link}).getAttribute('href')).toBe('/admin/settings/profile-requests');
  expect(region.querySelectorAll('input,select,textarea,button')).toHaveLength(0);
  // Above the tick grid: the panel precedes the Permissions matrix in document order.
  const grid=screen.getByRole('region',{name:r.matrix.title});
  expect(region.compareDocumentPosition(grid)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 });
 it('lists a role scoped to one company with that company name, and an all-companies grant as such',()=>{
  editor({mode:'view',group:{id:id(16),name:'Fictional HR (Company A)',retired:false,systemAdministrator:false,grants:[
   {capabilityId:'workforce.view',companyId:companyA},{capabilityId:'access.system_admin',companyId:null},{capabilityId:'probation.module',companyId:null}]},
   capabilityLabels:{'workforce.view':'View employee records','probation.module':'Probation'}});
  const items=within(panel()).getAllByRole('listitem').map(item=>item.textContent);
  // all-companies first; the protected recovery authority is never listed.
  expect(items).toEqual([`Probation · ${a.allCompanies}`,'View employee records · Fictional Company A']);
  expect(within(panel()).queryByText(d.company.none)).toBeNull();
 });
 it('is identical in view and edit modes and ignores unsaved ticks in the grid',()=>{
  editor({mode:'view'});
  const viewed=panel().innerHTML;
  expect(viewed).toContain('Fictional Company B');
  cleanup();
  editor({mode:'edit'});
  expect(panel().innerHTML).toBe(viewed);
  fireEvent.change(screen.getByRole('combobox',{name:a.companyScope}),{target:{value:companyA}});
  fireEvent.click(box(`${r.matrix.rows.employeeRecords}: ${r.matrix.actions.view}`));
  expect(panel().innerHTML).toBe(viewed);
 });
 it.each([['ms',ms],['zh',zh],['ta',ta],['vi',vi_],['th',th]] as const)('renders translated in %s',(locale,messages)=>{
  const act=actions();
  render(wrap(<RoleEditor {...act} revision={id(8)} mode="view" kind="builtIn" group={employeeRole} groups={[]} catalog={[]} members={[]} users={[]} companies={[]} capabilityLabels={{}}/>,messages,locale));
  const region=screen.getByRole('region',{name:messages.accessRoles.dataAccess.title});
  expect(within(region).getByText(messages.accessRoles.dataAccess.own.text)).toBeTruthy();
  expect(within(region).getByText(messages.accessRoles.dataAccess.company.none)).toBeTruthy();
  expect(messages.admin.users.scope.orgChart.trim()).not.toBe('');
  expect(messages.admin.users.scope.employeeMasterReports.trim()).not.toBe('');
 });
});
