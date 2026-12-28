/**
 * Board a9cfdca9 — the Role / User Groups permission matrix is a presentation of the canonical capability catalogue,
 * not a second permission engine. Each cell names one published capability and the View/Add/Edit/Delete columns it
 * actually controls. A capability that is not supported (or has no enforcement bindings) in the tenant's catalogue is
 * shown as unavailable and can never be ticked. Columns with no capability stay visibly unavailable: they are not
 * enforced anywhere yet, so they are not offered (plan: "Do not enable a tickbox before its restriction works").
 *
 * Hierarchy: a write cell requires the View capability of the same area where one is enforced (workforce.maintain
 * requires workforce.view; Movement delete already requires maintenance in SQL). Requirements on an unsupported
 * capability are not imposed, because that area is still governed by the legacy role rules.
 */
import {AccessPermissionError,type AccessCapability,type CapabilityGrant,type CompanyScopeEvidence} from './access-permission-model';

export const ROLE_ACTIONS=['view','add','edit','delete'] as const;
export type RoleAction=(typeof ROLE_ACTIONS)[number];
export type RoleMatrixCell={capabilityId:string;actions:readonly RoleAction[];requires:readonly string[]};
export type RoleMatrixRow={key:string;module:'securityCenter'|'people'|'lifecycle'|'supportTickets'|'aiCentre'|'integrations';cells:readonly RoleMatrixCell[]};

export const ROLE_PERMISSION_MATRIX:readonly RoleMatrixRow[]=[
 {key:'securityPermissions',module:'securityCenter',cells:[{capabilityId:'access.configure',actions:['view','add','edit','delete'],requires:[]}]},
 {key:'employeeRecords',module:'people',cells:[
  {capabilityId:'workforce.view',actions:['view'],requires:[]},
  {capabilityId:'workforce.maintain',actions:['edit'],requires:['workforce.view']},
 ]},
 {key:'movementHistory',module:'people',cells:[{capabilityId:'workforce.movement.delete',actions:['delete'],requires:['workforce.maintain','workforce.view']}]},
 {key:'profileReview',module:'people',cells:[{capabilityId:'profile.review',actions:['edit'],requires:[]}]},
 {key:'probation',module:'lifecycle',cells:[{capabilityId:'probation.module',actions:['view','add','edit','delete'],requires:[]}]},
 // Board 132ddc4b: one permission opens the Support Desk and every desk command (read, reply, assign, resolve, close),
 // per company scope. Delete stays unavailable: no one deletes a ticket.
 {key:'supportTickets',module:'supportTickets',cells:[{capabilityId:'support.ticket.answer',actions:['view','add','edit'],requires:[]}]},
 // AI-native P1-7 (10280): "Workforce insights" opens a team's efficiency page and sets its standard times, for the whole
 // group (tenant scope). Initial holders are System administrators only. Setting a standard time for a kind of work that has
 // none adds one, and changing it edits it, so the one cell covers View, Add and Edit: a cell's actions are always adjoining
 // columns, because the role editor draws each cell as one checkbox across them.
 {key:'workforceInsights',module:'aiCentre',cells:[{capabilityId:'ai.workforce_insights',actions:['view','add','edit'],requires:[]}]},
 // Board 4972accf (10660): API Builder, per company scope; System and HR Administrators hold all three (10800, board
 // 55958aa0) and grant them to other roles here. View
 // reads connections, actions and runs; one write cell sets them up and runs them; approving is its own row because the
 // approver must be a second person. Both writes need View in the same scope: their records are read through View.
 {key:'apiBuilder',module:'integrations',cells:[
  {capabilityId:'integration.api_view',actions:['view'],requires:[]},
  {capabilityId:'integration.api_manage',actions:['add','edit','delete'],requires:['integration.api_view']},
 ]},
 {key:'apiBuilderApproval',module:'integrations',cells:[{capabilityId:'integration.api_approve',actions:['edit'],requires:['integration.api_view']}]},
];

/** The protected recovery authority is never a matrix cell; its holders come from the real role owner. */
export const ROLE_MATRIX_EXCLUDED=new Set(['access.system_admin']);

/** Board 0bf0b3f9 — the grants a role gives over other employees' records, for the read-only "Employee data access"
 * panel. The role's own grant rows, nothing derived: own-record and reporting-line visibility are not grants (they
 * come from the login's person and the organisation structure), and the protected recovery authority is excluded as
 * it is from the matrix. Ordered by scope (all companies first) then capability, so the panel is stable. */
export function roleCompanyGrants(grants:readonly CapabilityGrant[]):CapabilityGrant[]{
 const seen=new Set<string>(),out:CapabilityGrant[]=[];
 for(const grant of grants){
  const key=grant.capabilityId+'\u0000'+(grant.companyId??'');
  if(ROLE_MATRIX_EXCLUDED.has(grant.capabilityId)||seen.has(key))continue;
  seen.add(key);out.push({capabilityId:grant.capabilityId,companyId:grant.companyId});
 }
 return out.sort((a,b)=>Number(a.companyId!==null)-Number(b.companyId!==null)||(a.companyId??'').localeCompare(b.companyId??'')||a.capabilityId.localeCompare(b.capabilityId));
}

export function roleMatrixCell(capabilityId:string):RoleMatrixCell|undefined{
 for(const row of ROLE_PERMISSION_MATRIX)for(const cell of row.cells)if(cell.capabilityId===capabilityId)return cell;
 return undefined;
}

type CatalogEntry=Pick<AccessCapability,'id'|'supported'>&{bindings?:AccessCapability['bindings']};
/** The owner's parser already refuses a supported capability without bindings; a client copy carries no bindings. */
export function capabilityConfigurable(catalog:readonly CatalogEntry[],capabilityId:string){
 const definition=catalog.find(item=>item.id===capabilityId);
 return Boolean(definition?.supported&&(definition.bindings===undefined||definition.bindings.length>0));
}

/** Required capabilities that are themselves configurable; unsupported areas keep their legacy rules. */
export function enforcedRequirements(catalog:readonly CatalogEntry[],capabilityId:string):string[]{
 return (roleMatrixCell(capabilityId)?.requires??[]).filter(id=>capabilityConfigurable(catalog,id));
}

function coveredBy(required:CapabilityGrant,grant:CapabilityGrant,evidence:CompanyScopeEvidence){
 return required.companyId===null||required.companyId===grant.companyId||grant.companyId!==null&&evidence.covers(required.companyId,grant.companyId);
}

/** A group's grants must hold each write's View (or other required capability) over the same company scope. */
export function assertRoleGrantHierarchy(grants:readonly CapabilityGrant[],catalog:readonly AccessCapability[],evidence:CompanyScopeEvidence){
 for(const grant of grants)for(const required of enforcedRequirements(catalog,grant.capabilityId))
  if(!grants.some(other=>other.capabilityId===required&&coveredBy(other,grant,evidence)))throw new AccessPermissionError('requiresView');
}

/** Client draft helper: ticking a cell adds its requirements at that scope; clearing one clears its dependants. */
export function toggleRoleGrant(grants:readonly CapabilityGrant[],catalog:readonly CatalogEntry[],capabilityId:string,companyId:string|null,checked:boolean):CapabilityGrant[]{
 const same=(row:CapabilityGrant,id:string)=>row.capabilityId===id&&row.companyId===companyId;
 if(checked){
  const wanted=[capabilityId,...enforcedRequirements(catalog,capabilityId)];
  return [...grants.map(row=>({...row})),...wanted.filter(id=>!grants.some(row=>same(row,id))).map(id=>({capabilityId:id,companyId}))];
 }
 const removed=new Set([capabilityId]);
 let grew=true;
 while(grew){grew=false;for(const row of ROLE_PERMISSION_MATRIX)for(const cell of row.cells)
  if(!removed.has(cell.capabilityId)&&enforcedRequirements(catalog,cell.capabilityId).some(id=>removed.has(id))){removed.add(cell.capabilityId);grew=true;}}
 return grants.filter(row=>!(row.companyId===companyId&&removed.has(row.capabilityId))).map(row=>({...row}));
}

export type RoleGroupKind='protected'|'builtIn'|'custom';
/** Role keys come from the database owner's legacy_key; absent metadata means unknown, which never offers Delete. */
export const ROLE_GROUP_KEYS=['system_administrator','hr_admin','manager','employee','payroll_partner','performance_comp_partner'] as const;
export type RoleGroupKey=(typeof ROLE_GROUP_KEYS)[number];
export function roleGroupKind(group:{systemAdministrator:boolean},roleKey:RoleGroupKey|null|undefined):RoleGroupKind|'unknown'{
 if(group.systemAdministrator)return 'protected';
 if(roleKey===undefined)return 'unknown';
 return roleKey===null?'custom':'builtIn';
}
/** Delete is offered only for a known custom group with no member (direct or derived from roles). */
export function roleGroupDeletable(group:{id:string;systemAdministrator:boolean;retired:boolean},roleKey:RoleGroupKey|null|undefined,memberships:readonly {groupId:string}[]){
 return !group.retired&&roleGroupKind(group,roleKey)==='custom'&&!memberships.some(row=>row.groupId===group.id);
}
