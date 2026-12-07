'use client';
/** Board a9cfdca9 — Role / User Groups listing. Rows come from the canonical access owner; Delete is offered only for a
 * custom group with no member and is refused again by the reducer and the SQL owner. */
import Link from 'next/link';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {Badge} from '@/components/ui/badge';
import {Button,Card,Field,inputCls} from '@/components/ui';
import {redrawPageKeepingFrame} from '@/lib/action-navigation';
import {AccessChangeReview,AccessChangeStatus,useAccessChange,type AccessChangeActions} from './access-change';
import type {RoleGroupKind} from '@/lib/access-role-matrix';

export type RoleListingRow={id:string;name:string;kind:RoleGroupKind|'unknown';assignedUsers:number;retired:boolean;deletable:boolean;permissionCount:number};
export type RolesListingProps=AccessChangeActions&{revision:string;rows:readonly RoleListingRow[];users:readonly {id:string;label:string}[];companies:readonly {id:string;label:string}[];capabilityLabels:Readonly<Record<string,string>>};

export const roleHref=(id:string,edit=false)=>`/admin/security-center/roles/${id}${edit?'?mode=edit':''}`;

export function RolesListing(props:RolesListingProps){
 return <RolesListingDraft key={props.revision} {...props}/>;
}
function RolesListingDraft({revision,rows,users,companies,capabilityLabels,previewAction,saveAction}:RolesListingProps){
 const t=useTranslations('accessRoles'),router=useRouter();
 const [query,setQuery]=useState(''),[status,setStatus]=useState<'active'|'retired'|'all'>('active'),[newName,setNewName]=useState('');
 const change=useAccessChange(revision,{previewAction,saveAction},command=>{
  if(command.kind==='createGroup')router.push(roleHref(command.groupId,true));else redrawPageKeepingFrame(router);
 });
 const needle=query.trim().toLocaleLowerCase();
 const shown=rows.filter(row=>(status==='all'||(status==='retired')===row.retired)&&(!needle||row.name.toLocaleLowerCase().includes(needle)));
 const name=(id:string)=>rows.find(row=>row.id===id)?.name??t('unavailable');
 const busy=change.pending!==null||change.saved;
 return <div className="space-y-6">
  <Card className="space-y-4 p-4 sm:p-6">
   <div className="flex flex-wrap items-end gap-3">
    <Field label={t('search')} className="min-w-48 flex-1"><input type="search" className={inputCls} value={query} onChange={event=>setQuery(event.target.value)}/></Field>
    <Field label={t('statusFilter')}><select className={inputCls} value={status} onChange={event=>setStatus(event.target.value as typeof status)}><option value="active">{t('status.active')}</option><option value="retired">{t('status.retired')}</option><option value="all">{t('status.all')}</option></select></Field>
    <form className="flex flex-wrap items-end gap-3" onSubmit={event=>{event.preventDefault();if(newName.trim())void change.review({kind:'createGroup',groupId:crypto.randomUUID(),name:newName.trim()});}}>
     <Field label={t('newRole')}><input className={inputCls} value={newName} maxLength={100} disabled={busy} onChange={event=>{change.reset();setNewName(event.target.value);}}/></Field>
     <Button type="submit" disabled={busy||!newName.trim()}>{t('createRole')}</Button>
    </form>
   </div>
   <div role="region" aria-label={t('tableLabel')} tabIndex={0} className="overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <table className="w-full min-w-[44rem] text-sm">
     <thead><tr className="border-b text-left text-muted-foreground"><th scope="col" className="p-2">{t('columns.name')}</th><th scope="col" className="p-2">{t('columns.type')}</th><th scope="col" className="p-2 text-right">{t('columns.permissions')}</th><th scope="col" className="p-2 text-right">{t('columns.assigned')}</th><th scope="col" className="p-2">{t('columns.status')}</th><th scope="col" className="p-2 text-right">{t('columns.actions')}</th></tr></thead>
     <tbody>{shown.map(row=><tr key={row.id} className="border-b last:border-0">
      <th scope="row" className="p-2 text-left font-medium">{row.name}</th>
      <td className="p-2"><Badge variant={row.kind==='protected'?'warning':row.kind==='custom'?'accent':'default'}>{t(`kind.${row.kind}`)}</Badge></td>
      <td className="p-2 text-right tabular-nums">{row.permissionCount}</td>
      <td className="p-2 text-right tabular-nums">{row.assignedUsers}</td>
      <td className="p-2">{row.retired?t('status.retired'):t('status.active')}</td>
      <td className="p-2"><div className="flex flex-wrap justify-end gap-2">
       <Link className="text-primary hover:underline" href={roleHref(row.id)} aria-label={`${t('view')}: ${row.name}`}>{t('view')}</Link>
       {!row.retired&&row.kind!=='protected'&&<Link className="text-primary hover:underline" href={roleHref(row.id,true)} aria-label={`${t('edit')}: ${row.name}`}>{t('edit')}</Link>}
       {!row.retired&&<button type="button" className="text-destructive hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline" disabled={busy||!row.deletable} title={row.deletable?undefined:t(row.kind==='custom'?'deleteAssigned':'deleteBuiltIn')} aria-label={`${t('delete')}: ${row.name}`} onClick={()=>void change.review({kind:'retireGroup',groupId:row.id})}>{t('delete')}</button>}
      </div>{!row.retired&&!row.deletable&&<p className="mt-1 text-right text-xs text-muted-foreground">{t(row.kind==='custom'?'deleteAssigned':'deleteBuiltIn')}</p>}</td>
     </tr>)}</tbody>
    </table>
    {!shown.length&&<p role="status" className="p-4 text-sm text-muted-foreground">{t('noRoles')}</p>}
   </div>
  </Card>
  <AccessChangeStatus error={change.error} saved={change.saved} pending={change.pending}/>
  {change.preview&&<AccessChangeReview preview={change.preview} pending={change.pending} saved={change.saved} onConfirm={()=>void change.confirm()} onBack={change.reset}
   title={change.preview.command.kind==='createGroup'?`${t('createRole')}: ${change.preview.command.name}`:change.preview.command.kind==='retireGroup'?`${t('delete')}: ${name(change.preview.command.groupId)}`:''}
   users={users} companies={companies} capabilityLabel={id=>capabilityLabels[id]??t('unavailable')} groupName={name}/>}
 </div>;
}
