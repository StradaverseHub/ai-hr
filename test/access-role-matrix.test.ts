/** Board a9cfdca9 — the Role / User Groups matrix is a presentation of the canonical catalogue: only published
 * capabilities become cells, writes need View at the same scope, and deletion refuses any assigned role. */
import {describe,expect,it} from 'vitest';
import {applyAccessConfigurationCommand} from '../lib/access-configuration-command';
import type {AccessCapability,AccessSnapshot,CompanyScopeEvidence} from '../lib/access-permission-model';
import {ROLE_ACTIONS,ROLE_PERMISSION_MATRIX,assertRoleGrantHierarchy,roleGroupDeletable,roleGroupKind,toggleRoleGrant} from '../lib/access-role-matrix';
import {parseAccessEditorMetadata} from '../lib/access-editor-data';

const id=(n:number)=>`20000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const tenant=id(1),admin=id(2),worker=id(3),system=id(4),team=id(5),parent=id(6),child=id(7),other=id(8);
const bind=[{owner:'fixture',operation:'enforced'}];
const catalog:AccessCapability[]=[
 {id:'access.system_admin',scope:'tenant',supported:true,bindings:bind},
 {id:'access.configure',scope:'tenant',supported:true,bindings:bind},
 {id:'workforce.view',scope:'company',supported:true,bindings:bind},
 {id:'workforce.maintain',scope:'company',supported:true,bindings:bind},
 {id:'workforce.movement.delete',scope:'company',supported:true,bindings:bind},
 {id:'profile.review',scope:'company',supported:false,bindings:[]},
];
const evidence:CompanyScopeEvidence={tenantId:tenant,knownCompanyIds:new Set([parent,child,other]),covers:(a,c)=>a===parent&&c===child};
const snapshot=(memberships:AccessSnapshot['memberships']=[]):AccessSnapshot=>({tenantId:tenant,revision:'r1',users:[{id:admin,active:true},{id:worker,active:true}],groups:[
 {id:system,name:'System Administrators',retired:false,systemAdministrator:true,grants:catalog.filter(c=>c.supported).map(c=>({capabilityId:c.id,companyId:null}))},
 {id:team,name:'Fictional role',retired:false,systemAdministrator:false,grants:[]},
],memberships:[{userId:admin,groupId:system,companyId:null},...memberships],overrides:[]});
const apply=(before:AccessSnapshot,value:unknown)=>applyAccessConfigurationCommand(before,catalog,admin,before.revision,value,evidence);

describe('matrix definition',()=>{
 it('maps each cell to one capability and known actions, never the protected recovery authority',()=>{
  const ids=ROLE_PERMISSION_MATRIX.flatMap(row=>row.cells.map(cell=>cell.capabilityId));
  expect(new Set(ids).size).toBe(ids.length);expect(ids).not.toContain('access.system_admin');
  for(const row of ROLE_PERMISSION_MATRIX){
   const actions=row.cells.flatMap(cell=>cell.actions);
   expect(new Set(actions).size,row.key).toBe(actions.length);
   expect(actions.every(action=>(ROLE_ACTIONS as readonly string[]).includes(action))).toBe(true);
   // The role editor draws each cell as one checkbox spanning its columns, so a cell's actions are adjoining columns in
   // order; a gap (View and Edit without Add) drew the same checkbox twice.
   for(const cell of row.cells){
    const at=cell.actions.map(action=>(ROLE_ACTIONS as readonly string[]).indexOf(action));
    expect(at.every((index,i)=>i===0||index===at[i-1]+1),`${row.key} ${cell.capabilityId}`).toBe(true);
   }
  }
  // Personnel maintenance is one enforced capability: it is offered as Edit only, never as separate Add/Delete.
  expect(ROLE_PERMISSION_MATRIX.find(row=>row.key==='employeeRecords')?.cells.flatMap(cell=>cell.actions)).toEqual(['view','edit']);
 });
 it('offers Answer support tickets as one company-scoped cell without requirements (board 132ddc4b)',()=>{
  expect(ROLE_PERMISSION_MATRIX.find(row=>row.key==='supportTickets')).toEqual({key:'supportTickets',module:'supportTickets',
   cells:[{capabilityId:'support.ticket.answer',actions:['view','add','edit'],requires:[]}]});
  const withSupport=[...catalog,{id:'support.ticket.answer',scope:'company' as const,supported:true,bindings:bind}];
  expect(()=>assertRoleGrantHierarchy([{capabilityId:'support.ticket.answer',companyId:child}],withSupport,evidence)).not.toThrow();
  expect(toggleRoleGrant([{capabilityId:'workforce.view',companyId:other}],withSupport,'support.ticket.answer',child,true))
   .toEqual([{capabilityId:'workforce.view',companyId:other},{capabilityId:'support.ticket.answer',companyId:child}]);
  expect(toggleRoleGrant([{capabilityId:'support.ticket.answer',companyId:child}],withSupport,'support.ticket.answer',child,false)).toEqual([]);
 });
});

describe('API Builder rows (board 4972accf)',()=>{
 const withApi=[...catalog,...['integration.api_view','integration.api_manage','integration.api_approve'].map(id=>({id,scope:'company' as const,supported:true,bindings:bind}))];
 it('offers View, one write cell and a separate approval row, both writes needing View',()=>{
  expect(ROLE_PERMISSION_MATRIX.filter(row=>row.module==='integrations')).toEqual([
   {key:'apiBuilder',module:'integrations',cells:[{capabilityId:'integration.api_view',actions:['view'],requires:[]},
    {capabilityId:'integration.api_manage',actions:['add','edit','delete'],requires:['integration.api_view']}]},
   {key:'apiBuilderApproval',module:'integrations',cells:[{capabilityId:'integration.api_approve',actions:['edit'],requires:['integration.api_view']}]}]);
 });
 it('refuses manage or approve without View in a covering scope, and ticks View with them',()=>{
  for(const id of ['integration.api_manage','integration.api_approve']){
   expect(()=>assertRoleGrantHierarchy([{capabilityId:id,companyId:child}],withApi,evidence)).toThrow(/requiresView/);
   expect(()=>assertRoleGrantHierarchy([{capabilityId:id,companyId:child},{capabilityId:'integration.api_view',companyId:parent}],withApi,evidence)).not.toThrow();
   expect(toggleRoleGrant([],withApi,id,child,true).map(g=>g.capabilityId).sort()).toEqual([id,'integration.api_view'].sort());
  }
  expect(toggleRoleGrant([{capabilityId:'integration.api_view',companyId:child},{capabilityId:'integration.api_manage',companyId:child},{capabilityId:'integration.api_approve',companyId:child}],
   withApi,'integration.api_view',child,false)).toEqual([]);
 });
});

describe('hierarchy',()=>{
 it('requires View at a covering scope for Edit and Delete',()=>{
  expect(()=>assertRoleGrantHierarchy([{capabilityId:'workforce.maintain',companyId:child}],catalog,evidence)).toThrow(/requiresView/);
  expect(()=>assertRoleGrantHierarchy([{capabilityId:'workforce.maintain',companyId:child},{capabilityId:'workforce.view',companyId:other}],catalog,evidence)).toThrow(/requiresView/);
  expect(()=>assertRoleGrantHierarchy([{capabilityId:'workforce.maintain',companyId:child},{capabilityId:'workforce.view',companyId:parent}],catalog,evidence)).not.toThrow();
  expect(()=>assertRoleGrantHierarchy([{capabilityId:'workforce.maintain',companyId:null},{capabilityId:'workforce.view',companyId:parent}],catalog,evidence)).toThrow(/requiresView/);
  expect(()=>assertRoleGrantHierarchy([{capabilityId:'workforce.movement.delete',companyId:child},{capabilityId:'workforce.view',companyId:child}],catalog,evidence)).toThrow(/requiresView/);
 });
 it('does not impose a requirement on an unpublished capability (legacy rules still govern it)',()=>{
  const unpublished=catalog.map(c=>c.id==='workforce.view'?{...c,supported:false,bindings:[]}:c);
  expect(()=>assertRoleGrantHierarchy([{capabilityId:'workforce.maintain',companyId:child}],unpublished,evidence)).not.toThrow();
 });
 it('ticks requirements with a write and clears dependants with View, at the chosen scope only',()=>{
  const ticked=toggleRoleGrant([],catalog,'workforce.movement.delete',child,true);
  expect(ticked.map(g=>g.capabilityId).sort()).toEqual(['workforce.maintain','workforce.movement.delete','workforce.view']);
  const kept=[...ticked,{capabilityId:'workforce.view',companyId:other},{capabilityId:'workforce.maintain',companyId:other}];
  const cleared=toggleRoleGrant(kept,catalog,'workforce.view',child,false);
  expect(cleared).toEqual([{capabilityId:'workforce.view',companyId:other},{capabilityId:'workforce.maintain',companyId:other}]);
 });
 it('refuses a reducer save that breaks the hierarchy and accepts the pair',()=>{
  expect(()=>apply(snapshot(),{kind:'replaceGroupGrants',groupId:team,grants:[{capabilityId:'workforce.maintain',companyId:child}]})).toThrow(/requiresView/);
  const after=apply(snapshot(),{kind:'replaceGroupGrants',groupId:team,grants:[{capabilityId:'workforce.view',companyId:child},{capabilityId:'workforce.maintain',companyId:child}]});
  expect(after.groups.find(g=>g.id===team)?.grants).toHaveLength(2);
 });
 it('refuses granting an unpublished capability even when the actor holds every published one',()=>{
  expect(()=>apply(snapshot(),{kind:'replaceGroupGrants',groupId:team,grants:[{capabilityId:'profile.review',companyId:child}]})).toThrow(/unsupported/);
 });
});

describe('delete refusal',()=>{
 it('refuses a role with a direct or role-derived member and retires an unassigned one',()=>{
  expect(()=>apply(snapshot([{userId:worker,groupId:team,companyId:child}]),{kind:'retireGroup',groupId:team})).toThrow(/assigned/);
  expect(()=>apply(snapshot([{userId:worker,groupId:team,companyId:null,derived:true}]),{kind:'retireGroup',groupId:team})).toThrow(/assigned/);
  expect(apply(snapshot(),{kind:'retireGroup',groupId:team}).groups.find(g=>g.id===team)?.retired).toBe(true);
 });
 it('offers Delete only for a known custom role without members',()=>{
  const group={id:team,systemAdministrator:false,retired:false};
  expect(roleGroupDeletable(group,null,[])).toBe(true);
  expect(roleGroupDeletable(group,null,[{groupId:team}])).toBe(false);
  expect(roleGroupDeletable(group,'payroll_partner',[])).toBe(false);
  expect(roleGroupDeletable(group,undefined,[])).toBe(false);
  expect(roleGroupDeletable({...group,systemAdministrator:true},null,[])).toBe(false);
  expect(roleGroupKind(group,undefined)).toBe('unknown');expect(roleGroupKind({systemAdministrator:true},'system_administrator')).toBe('protected');
 });
 it('parses the owner role keys strictly and tolerates their absence before migration 8830',()=>{
  const s=snapshot(),base={users:s.users.map(u=>({id:u.id,label:'Fictional'})),companies:[...evidence.knownCompanyIds].map(c=>({id:c,label:'Fictional company'})),history:[]};
  const ids=evidence.knownCompanyIds;
  expect(parseAccessEditorMetadata(base,s,ids).groupRoles).toBeUndefined();
  expect(parseAccessEditorMetadata({...base,groups:[{id:system,roleKey:'system_administrator'},{id:team,roleKey:null}]},s,ids).groupRoles).toEqual({[system]:'system_administrator',[team]:null});
  for(const groups of [[{id:system,roleKey:'operator'},{id:team,roleKey:null}],[{id:system,roleKey:null}],[{id:system,roleKey:null},{id:system,roleKey:null}],[{id:system,roleKey:null},{id:other,roleKey:null}]])
   expect(()=>parseAccessEditorMetadata({...base,groups},s,ids)).toThrow(/invalid/);
 });
});
