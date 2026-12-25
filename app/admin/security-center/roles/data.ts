/** Board a9cfdca9 — server-only shaping of the one locked access-editor read for the Role / User Groups pages.
 * The read itself (requireAccessConfiguration) repeats the current SQL configure check; nothing here grants access. */
import {getTranslations} from 'next-intl/server';
import {requireAccessConfiguration} from '@/lib/access-configuration-authz';
import {ROLE_MATRIX_EXCLUDED,roleGroupDeletable,roleGroupKind} from '@/lib/access-role-matrix';

const capabilityKeys:Record<string,string>={'access.system_admin':'systemAdministrator','access.configure':'configure','workforce.view':'workforceView','workforce.maintain':'workforceMaintain','workforce.movement.delete':'movementDelete','profile.review':'profileReview','probation.module':'probationModule','support.ticket.answer':'supportTicketAnswer','ai.workforce_insights':'workforceInsights','integration.api_view':'apiBuilderView','integration.api_manage':'apiBuilderManage','integration.api_approve':'apiBuilderApprove'};

/** The caller page runs requireAccessConfiguration() itself, so the route's guard is visible where the page is declared. */
export async function readRoleGroups({session,data}:Awaited<ReturnType<typeof requireAccessConfiguration>>){
 const t=await getTranslations('accessConfiguration');
 const active=new Set(data.snapshot.users.filter(user=>user.active).map(user=>user.id));
 const users=data.users.map(user=>({...user,active:active.has(user.id)}));
 const capabilityLabels=Object.fromEntries(data.capabilities.map(cap=>[cap.id,capabilityKeys[cap.id]?t(`capabilities.${capabilityKeys[cap.id]}`):t('unavailable')]));
 const roleKey=(id:string)=>data.groupRoles?(data.groupRoles[id]??null):undefined;
 const rows=data.snapshot.groups.map(group=>({id:group.id,name:group.name,retired:group.retired,
  kind:roleGroupKind(group,roleKey(group.id)),
  assignedUsers:new Set(data.snapshot.memberships.filter(row=>row.groupId===group.id&&active.has(row.userId)).map(row=>row.userId)).size,
  deletable:roleGroupDeletable(group,roleKey(group.id),data.snapshot.memberships),
  permissionCount:group.grants.filter(grant=>!ROLE_MATRIX_EXCLUDED.has(grant.capabilityId)).length,
 })).sort((a,b)=>Number(a.retired)-Number(b.retired)||(a.kind==='custom'?1:0)-(b.kind==='custom'?1:0)||a.name.localeCompare(b.name));
 return {session,data,users,capabilityLabels,rows,roleKey};
}
