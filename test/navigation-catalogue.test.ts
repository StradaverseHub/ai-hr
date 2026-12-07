import {describe,it,expect} from 'vitest';
import {declaredNavigationCatalogue,resolveNavigationCatalogue} from '../lib/navigation/catalogue';
import {resolveShellNavigation,type ShellNavigationFacts} from '../lib/navigation/shell-resolver';
import {SIDEBAR_AUDIENCE_INVENTORY,PERFORMANCE_ADMIN_ROW,SCOPED_LIFECYCLE_NAVIGATION,AUTOMATION_NAVIGATION,isCollapsible} from '../lib/navigation/shell-inventory';

const facts:ShellNavigationFacts={isAdmin:false};
describe('stable shell metadata uses the canonical runtime policy',()=>{
 it('has explicit unique business identities, provenance, and complete placement for known declarations',()=>{
  const catalogue=declaredNavigationCatalogue();
  expect(catalogue.issues).toEqual([]);
  expect(catalogue.declarations.length).toBeGreaterThan(100);
  expect(new Set(catalogue.declarations.map(row=>row.id)).size).toBe(catalogue.declarations.length);
  expect(catalogue.declarations.every(row=>row.sourceOwner&&row.sourceKey&&row.placement)).toBe(true);
 });
 it.each([
  facts,{isAdmin:true},{isAdmin:false,enabledModules:[]},
  {isAdmin:false,hasAssignedApproval:true},{isAdmin:false,canConfigureIdentityEmail:true},
  {isAdmin:false,canConfigureAccess:true,canProvisionUsers:true},
  {isAdmin:false,onboardingV9Access:true,onboardingV9Navigation:{onboarding:true,offboarding:true,administration:true,records:true}},
  {isAdmin:false,rewardDestinations:['/rewards','/admin/rewards/access']},
  {isAdmin:false,probationAccess:{page:true,configure:true,intake:true},contractStaffAccess:{page:true,configure:true,intake:true}},
  {isAdmin:false,probationAccess:{page:false,configure:false,intake:true},contractStaffAccess:{page:false,configure:false,intake:true}},
  {isAdmin:false,probationAccess:{page:false,configure:true},onboardingV9Access:true,onboardingV9Navigation:{onboarding:false,offboarding:false,administration:true}},
 ])('binds the exact resolver result without adding a second capability policy (%j)',capabilities=>{
  const actual=resolveNavigationCatalogue(capabilities);
  expect(actual.issues).toEqual([]);
  expect(actual.rows.map(entry=>entry.row)).toEqual(resolveShellNavigation(capabilities).destinations);
 });
 it('composes all twelve canonical scoped descriptors by reference without duplicating their visibility policy',()=>{
  const declared=declaredNavigationCatalogue().declarations.filter(row=>row.selector.startsWith('scoped/'));
  expect(declared).toHaveLength(12);
  expect(declared.map(row=>row.descriptor)).toEqual(SCOPED_LIFECYCLE_NAVIGATION);
  expect(declared.every((row,index)=>row.descriptor===SCOPED_LIFECYCLE_NAVIGATION[index])).toBe(true);
  expect(declared.map(row=>row.id)).toEqual([
   'shell.probationTracker','shell.probationPostings','shell.contractManagement','shell.contractPersonnelPostings','shell.probationSettings','shell.probationForms',
   'shell.probationIntake','shell.probationAccess',
   'shell.contractIntake','shell.contractSettings','shell.contractWorkflows','shell.contractTemplates',
  ]);
 });
 it('declares the shared HR Automation builders and keeps the moved On/Off Boarding builder identities',()=>{
  const catalogue=declaredNavigationCatalogue();
  const automation=catalogue.declarations.filter(row=>row.selector.startsWith('automation/'));
  expect(automation.map(row=>[row.id,row.declaredHref])).toEqual([
   ['shell.automationWorkflows','/automation/workflows'],['shell.automationTemplates','/automation/templates'],['shell.automationGroups','/automation/groups'],
  ]);
  expect(automation.every((row,index)=>row.descriptor===AUTOMATION_NAVIGATION[index])).toBe(true);
  // Board 4c00b112: same identities and addresses, placed in On/Off Boarding › Configuration; every Probation and
  // Contract declaration in Employee Lifecycle. No identity was added or retired by the move.
  expect(automation.map(row=>row.placement)).toEqual(Array(3).fill({area:'ops',module:'onboarding',section:'config'}));
  const scoped=catalogue.declarations.filter(row=>row.selector.startsWith('scoped/'));
  expect(scoped).toHaveLength(SCOPED_LIFECYCLE_NAVIGATION.length);
  expect(scoped.every(row=>row.placement&&'module' in row.placement&&row.placement.module==='employeeLifecycle')).toBe(true);
  const moved=catalogue.declarations.filter(row=>['v9/v9Templates','v9/v9Workflows','v9/v9AssignmentGroups'].includes(row.selector));
  expect(moved.map(row=>[row.descriptor.labelKey,row.declaredHref,row.placement])).toEqual([
   ['automationOnOffTemplates','/lifecycle/v9?view=templates',{area:'ops',module:'onboarding',section:'config'}],
   ['automationOnOffWorkflows','/lifecycle/v9?view=workflows',{area:'ops',module:'onboarding',section:'config'}],
   ['automationOnOffGroups','/lifecycle/v9?view=groups',{area:'ops',module:'onboarding',section:'config'}],
  ]);
  expect(catalogue.declarations.some(row=>['shell.probationWorkflows','shell.probationTemplates'].includes(row.id))).toBe(false);
 });
 it('retains Performance admin identity at the declared address and a substituted latest cycle',()=>{
  const base=resolveNavigationCatalogue({...facts,canAdministerOnehr:true});
  const href='/performance/11111111-2222-4333-8444-555555555555/cycle/calendar';
  const latest=resolveNavigationCatalogue({...facts,canAdministerOnehr:true,performanceAdminHref:href});
  const admin=base.rows.find(entry=>entry.declaration.descriptor===PERFORMANCE_ADMIN_ROW)!;
  const dynamic=latest.rows.find(entry=>entry.navigationHref===href)!;
  expect(dynamic.declaration.id).toBe(admin.declaration.id);
  expect(dynamic.declaration.sourceKey).toBe(admin.declaration.sourceKey);
  expect(dynamic.declaration.declaredHref).toBe('/performance');
  expect(dynamic.declaration.ownedSubpaths).toEqual(['/performance']);
  expect(latest.rows.find(entry=>entry.row.href==='/performance/home')?.declaration.id).not.toBe(admin.declaration.id);
 });
 it('preserves click query semantics and distinct report/V9 query destinations',()=>{
  const catalogue=declaredNavigationCatalogue();
  expect(catalogue.declarations.find(row=>row.descriptor.labelKey==='teamLeaveTracker')?.navigationHref).toBe('/leave/tracker?calendar=1');
  const reports=catalogue.declarations.filter(row=>row.declaredHref.startsWith('/reports?cat='));
  expect(reports).toHaveLength(6);
  expect(new Set(reports.map(row=>row.id)).size).toBe(6);
  expect(new Set(reports.map(row=>row.navigationHref)).size).toBe(6);
 });
 it('keeps replaced and duplicate presentation explicit and disabled rows non-actionable',()=>{
  const result=resolveNavigationCatalogue({isAdmin:true,onboardingAccess:true,onboardingMaster:true});
  expect(result.rows.some(entry=>entry.declaration.status==='replaced')).toBe(false);
  expect(result.rows.find(entry=>entry.declaration.id==='shell.rosterAdministration')?.state).toBe('duplicate');
  const first=SIDEBAR_AUDIENCE_INVENTORY[0].items[0];
  if(isCollapsible(first))throw new Error('Dashboard fixture must be a leaf');
  const original=first.disabled;first.disabled=true;
  try{expect(resolveNavigationCatalogue(facts).rows.find(entry=>entry.row===first)?.state).toBe('disabled');}
  finally{first.disabled=original;}
 });
 it('refuses an ambiguous repeated selector instead of assigning an automatic duplicate ID',()=>{
  const group=SIDEBAR_AUDIENCE_INVENTORY[0],first=group.items[0];
  group.items.push(first);
  try{
   const result=resolveNavigationCatalogue(facts);
   expect(result.issues.some(issue=>issue.code==='duplicate-id')).toBe(true);
   expect(result.issues.some(issue=>issue.code==='ambiguous-runtime-binding')).toBe(true);
  }finally{group.items.pop();}
 });
 it('fails closed on a newly injected leaf instead of deriving a fresh identity from its URL or label',()=>{
  const group=SIDEBAR_AUDIENCE_INVENTORY[0],first=group.items[0];
  if(isCollapsible(first))throw new Error('Dashboard fixture must be a leaf');
  group.items.push({...first,href:'/future-new-leaf',labelKey:'futureNewLeaf'});
  try{
   const result=resolveNavigationCatalogue(facts);
   expect(result.issues.some(issue=>issue.code==='unmapped-declaration')).toBe(true);
   expect(result.issues.some(issue=>issue.code==='unmapped-runtime-row')).toBe(true);
   expect(result.rows.some(entry=>entry.row.href==='/future-new-leaf')).toBe(false);
  }finally{group.items.pop();}
 });
});
