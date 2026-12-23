'use client';
/** Board a9cfdca9 — dedicated Role / User Group screen: details, the View/Add/Edit/Delete matrix and assigned users.
 * Every change is one canonical command previewed and confirmed through the existing access owner. Cells exist only
 * for published, enforced capabilities (lib/access-role-matrix.ts); all other actions are shown as not available. */
import Link from 'next/link';
import {Fragment,useState,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {Badge} from '@/components/ui/badge';
import {Button,Card,Field,inputCls} from '@/components/ui';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import type {AccessCapability,AccessGroup,CapabilityGrant} from '@/lib/access-permission-model';
import type {AccessConfigurationCommand} from '@/lib/access-configuration-command';
import {ROLE_ACTIONS,ROLE_PERMISSION_MATRIX,capabilityConfigurable,toggleRoleGrant,type RoleAction,type RoleGroupKind,type RoleMatrixCell} from '@/lib/access-role-matrix';
import {AccessChangeReview,AccessChangeStatus,useAccessChange,type AccessChangeActions} from './access-change';
import {roleHref} from './roles-listing';
import {EmployeeDataAccessPanel} from './employee-data-access-panel';

type Choice={id:string;label:string};
export type RoleEditorProps=AccessChangeActions&{
 revision:string;mode:'view'|'edit';kind:RoleGroupKind|'unknown';
 group:AccessGroup;groups:readonly Pick<AccessGroup,'id'|'name'>[];
 catalog:readonly Pick<AccessCapability,'id'|'scope'|'supported'>[];
 members:readonly {userId:string;companyId:string|null;derived:boolean}[];
 users:readonly (Choice&{active:boolean})[];companies:readonly Choice[];capabilityLabels:Readonly<Record<string,string>>;
};

export function RoleEditor(props:RoleEditorProps){
 return <RoleEditorDraft key={props.revision+':'+props.group.id+':'+props.mode} {...props}/>;
}
function RoleEditorDraft({revision,mode,kind,group,groups,catalog,members,users,companies,capabilityLabels,previewAction,saveAction}:RoleEditorProps){
 const t=useTranslations('accessRoles'),a=useTranslations('accessConfiguration'),router=useRouter();
 const editable=mode==='edit'&&!group.retired&&kind!=='protected';
 const [name,setName]=useState(group.name),[scope,setScope]=useState<string|null>(null),[grants,setGrants]=useState<CapabilityGrant[]>(group.grants.map(row=>({...row})));
 const [query,setQuery]=useState(''),[userId,setUserId]=useState(''),[memberScope,setMemberScope]=useState<string|null>(null);
 const change=useAccessChange(revision,{previewAction,saveAction},()=>redrawPageKeepingFrame(router));
 const busy=change.pending!==null||change.saved;
 const configurable=(id:string)=>capabilityConfigurable(catalog,id);
 const companyLabel=(id:string|null)=>id===null?a('allCompanies'):companies.find(row=>row.id===id)?.label??a('unavailable');
 const userLabel=(id:string)=>users.find(row=>row.id===id)?.label??a('unavailable');
 const scopeOf=(capabilityId:string)=>catalog.find(row=>row.id===capabilityId)?.scope==='tenant'?null:scope;
 const has=(capabilityId:string)=>grants.some(row=>row.capabilityId===capabilityId&&row.companyId===scopeOf(capabilityId));
 const edit=(next:CapabilityGrant[])=>{change.reset();setGrants(next);};
 const toggle=(capabilityId:string,checked:boolean)=>edit(toggleRoleGrant(grants,catalog,capabilityId,scopeOf(capabilityId),checked));
 const cells=ROLE_PERMISSION_MATRIX.flatMap(row=>row.cells).filter(cell=>configurable(cell.capabilityId));
 const setAll=(checked:boolean)=>{let next=grants;for(const cell of cells)next=toggleRoleGrant(next,catalog,cell.capabilityId,scopeOf(cell.capabilityId),checked);edit(next);};
 const sameGrants=JSON.stringify([...grants].map(g=>g.capabilityId+':'+g.companyId).sort())===JSON.stringify(group.grants.map(g=>g.capabilityId+':'+g.companyId).sort());
 const otherScopeGrants=group.grants.filter(row=>row.companyId!==null&&row.companyId!==scope);
 const found=users.filter(row=>row.active&&row.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
 const already=members.some(row=>row.userId===userId&&row.companyId===memberScope);
 const reviewTitle=(command:AccessConfigurationCommand)=>command.kind==='renameGroup'?`${a('operations.renameGroup')}: ${command.name}`:command.kind==='replaceGroupGrants'?`${a('operations.replaceGroupGrants')}: ${group.name}`
  :command.kind==='setMembership'?`${command.enabled?t('members.add'):t('members.remove')}: ${userLabel(command.userId)} · ${companyLabel(command.companyId)}`:group.name;

 function cellFor(row:(typeof ROLE_PERMISSION_MATRIX)[number],action:RoleAction):RoleMatrixCell|undefined{return row.cells.find(cell=>cell.actions.includes(action));}
 function matrixRow(row:(typeof ROLE_PERMISSION_MATRIX)[number]){
  const label=t(`matrix.rows.${row.key}`),out:ReactNode[]=[];
  for(let i=0;i<ROLE_ACTIONS.length;i++){
   const action=ROLE_ACTIONS[i],cell=cellFor(row,action);
   if(!cell){out.push(<td key={action} className="p-2 text-center text-muted-foreground"><span aria-hidden="true">—</span><span className="sr-only">{`${label}: ${t(`matrix.actions.${action}`)}: ${t('matrix.notAvailable')}`}</span></td>);continue;}
   const span=cell.actions.length;i+=span-1;
   const enabled=configurable(cell.capabilityId);
   const actions=cell.actions.map(item=>t(`matrix.actions.${item}`)).join(', ');
   out.push(<td key={action} colSpan={span} className="p-2 text-center"><label className="inline-flex items-center gap-2"><input type="checkbox" className="size-4" aria-label={`${label}: ${actions}`} checked={enabled&&has(cell.capabilityId)} disabled={!editable||busy||!enabled} onChange={event=>toggle(cell.capabilityId,event.target.checked)}/>{span>1&&<span className="text-xs text-muted-foreground">{t('matrix.allActions')}</span>}</label>{!enabled&&<span className="mt-1 block text-xs text-muted-foreground">{t('matrix.notYetAvailable')}</span>}</td>);
  }
  return <tr key={row.key} className="border-b"><th scope="row" className="p-2 text-left font-normal">{label}<span className="mt-0.5 block text-xs text-muted-foreground">{t(`matrix.help.${row.key}`)}</span></th>{out}</tr>;
 }
 const modules=[...new Set(ROLE_PERMISSION_MATRIX.map(row=>row.module))];

 return <div className="space-y-6">
  <div className="flex flex-wrap items-center gap-3">
   <h2 className="text-lg font-semibold">{group.name}</h2>
   <Badge variant={kind==='protected'?'warning':kind==='custom'?'accent':'default'}>{t(`kind.${kind}`)}</Badge>
   {group.retired&&<Badge>{t('status.retired')}</Badge>}
   <span className="flex-1"/>
   {mode==='view'&&!group.retired&&kind!=='protected'&&<Link className="text-sm text-primary hover:underline" href={roleHref(group.id,true)}>{t('edit')}</Link>}
   {mode==='edit'&&<Link className="text-sm text-primary hover:underline" href={roleHref(group.id)}>{t('done')}</Link>}
  </div>
  {kind==='protected'&&<p className="text-sm text-muted-foreground">{a('protectedHelp')}</p>}
  {kind==='builtIn'&&<p className="text-sm text-muted-foreground">{t('builtInHelp')}</p>}
  <AccessChangeStatus error={change.error} saved={change.saved} pending={change.pending}/>
  {change.preview&&<AccessChangeReview preview={change.preview} title={reviewTitle(change.preview.command)} pending={change.pending} saved={change.saved} onConfirm={()=>void change.confirm()} onBack={change.reset}
   users={users} companies={companies} capabilityLabel={id=>capabilityLabels[id]??a('unavailable')} groupName={id=>groups.find(row=>row.id===id)?.name??a('unavailable')}/>}

  {editable&&<Card className="space-y-4 p-4 sm:p-6"><h3 className="font-semibold">{t('details')}</h3>
   <form className="flex flex-wrap items-end gap-3" onSubmit={event=>{event.preventDefault();void change.review({kind:'renameGroup',groupId:group.id,name:name.trim()});}}>
    <Field label={a('groupName')} className="min-w-48 flex-1"><input className={inputCls} value={name} maxLength={100} disabled={busy} onChange={event=>{change.reset();setName(event.target.value);}}/></Field>
    <Button type="submit" variant="outline" disabled={busy||!name.trim()||name.trim()===group.name}>{a('reviewName')}</Button>
   </form></Card>}

  {/* Board 0bf0b3f9: the role's saved grants (not the unsaved draft), identical in view and edit modes. */}
  <EmployeeDataAccessPanel grants={group.grants} companies={companies} capabilityLabels={capabilityLabels}/>

  <Card className="space-y-4 p-4 sm:p-6">
   <div className="flex flex-wrap items-end justify-between gap-3"><div><h3 className="font-semibold">{t('matrix.title')}</h3><p className="mt-1 text-sm text-muted-foreground">{t('matrix.help.intro')}</p></div>
    <Field label={a('companyScope')}><select className={inputCls} value={scope??''} disabled={busy} onChange={event=>{change.reset();setScope(event.target.value||null);}}><option value="">{a('allCompanies')}</option>{companies.map(row=><option key={row.id} value={row.id}>{row.label}</option>)}</select></Field></div>
   {otherScopeGrants.length>0&&<p className="text-xs text-muted-foreground">{t('matrix.otherScopes',{count:otherScopeGrants.length})}</p>}
   {editable&&<div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={busy||!cells.length} onClick={()=>setAll(true)}>{t('matrix.selectAll')}</Button><Button type="button" variant="outline" disabled={busy} onClick={()=>setAll(false)}>{t('matrix.clearAll')}</Button></div>}
   <div role="region" aria-label={t('matrix.title')} tabIndex={0} className="relative overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <table className="w-full min-w-[40rem] text-sm">
     <thead className="bg-card"><tr className="border-b"><th scope="col" className="p-2 text-left">{t('matrix.area')}</th>{ROLE_ACTIONS.map(action=><th scope="col" key={action} className="w-24 p-2 text-center">{t(`matrix.actions.${action}`)}</th>)}</tr></thead>
     <tbody>{modules.map(module=><Fragment key={module}><tr><th scope="colgroup" colSpan={5} className="bg-muted/50 p-2 text-left font-semibold">{t(`matrix.modules.${module}`)}</th></tr>{ROLE_PERMISSION_MATRIX.filter(row=>row.module===module).map(matrixRow)}</Fragment>)}</tbody>
    </table>
   </div>
   <p className="text-xs text-muted-foreground">{t('matrix.hierarchy')}</p>
   <p className="text-xs text-muted-foreground">{t('matrix.otherModules')} <Link className="text-primary hover:underline" href="/admin/users/function-access">{t('matrix.functionAccess')}</Link></p>
   {editable&&<Button type="button" disabled={busy||sameGrants} onClick={()=>void change.review({kind:'replaceGroupGrants',groupId:group.id,grants})}>{a('previewPermissions')}</Button>}
  </Card>

  <Card className="space-y-4 p-4 sm:p-6">
   <h3 className="font-semibold">{t('members.title')}</h3>
   <p className="text-sm text-muted-foreground">{t('members.help')}</p>
   {members.length?<div className="overflow-x-auto"><table className="w-full min-w-[32rem] text-sm"><thead><tr className="border-b text-left text-muted-foreground"><th scope="col" className="p-2">{a('user')}</th><th scope="col" className="p-2">{a('membershipScope')}</th><th scope="col" className="p-2">{t('members.source')}</th>{editable&&<th scope="col" className="p-2 text-right">{t('columns.actions')}</th>}</tr></thead>
    <tbody>{members.map(row=><tr key={row.userId+':'+row.companyId+':'+row.derived} className="border-b last:border-0"><th scope="row" className="p-2 text-left font-normal">{userLabel(row.userId)}{users.find(user=>user.id===row.userId)?.active===false&&<span className="ml-2 text-xs text-muted-foreground">{a('inactive')}</span>}</th><td className="p-2">{companyLabel(row.companyId)}</td><td className="p-2">{row.derived?a('fromRoles'):t('members.direct')}</td>
     {editable&&<td className="p-2 text-right">{!row.derived&&<Button type="button" variant="outline" disabled={busy} aria-label={`${t('members.remove')}: ${userLabel(row.userId)}`} onClick={()=>void change.review({kind:'setMembership',groupId:group.id,userId:row.userId,companyId:row.companyId,enabled:false})}>{t('members.remove')}</Button>}</td>}</tr>)}</tbody></table></div>
    :<p className="text-sm text-muted-foreground">{t('members.none')}</p>}
   {editable&&<div className="grid gap-3 border-t pt-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
    <Field label={a('searchUsers')}><input type="search" className={inputCls} value={query} disabled={busy} onChange={event=>{change.reset();setQuery(event.target.value);}}/></Field>
    <Field label={a('user')}><select className={inputCls} value={userId} disabled={busy} onChange={event=>{change.reset();setUserId(event.target.value);}}><option value="">{t('members.choose')}</option>{found.slice(0,200).map(row=><option key={row.id} value={row.id}>{row.label}</option>)}</select></Field>
    <Field label={a('membershipScope')}><select className={inputCls} value={memberScope??''} disabled={busy} onChange={event=>{change.reset();setMemberScope(event.target.value||null);}}><option value="">{a('allCompanies')}</option>{companies.map(row=><option key={row.id} value={row.id}>{row.label}</option>)}</select></Field>
    <Button type="button" disabled={busy||!userId||already} onClick={()=>void change.review({kind:'setMembership',groupId:group.id,userId,companyId:memberScope,enabled:true})}>{t('members.add')}</Button>
   </div>}
  </Card>
 </div>;
}
