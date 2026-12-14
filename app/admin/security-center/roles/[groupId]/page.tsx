import Link from 'next/link';
import {notFound} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {requireAccessConfiguration} from '@/lib/access-configuration-authz';
import {pageWideCls} from '@/components/ui';
import {SecurityPageHeader} from '@/app/admin/users/security-page';
import {previewAccessConfigurationAction,saveAccessConfigurationAction} from '@/app/admin/users/access/actions';
import {RoleEditor} from '../role-editor';
import {readRoleGroups} from '../data';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Board a9cfdca9 — one Role / User Group: View, or Edit with ?mode=edit. Gate: current SQL access.configure. */
export default async function RoleGroupPage({params,searchParams}:{params:Promise<{groupId:string}>;searchParams?:Promise<{mode?:string}>}){
 const {groupId}=await params;
 if(!UUID.test(groupId))notFound();
 const {data,users,rows,capabilityLabels}=await readRoleGroups(await requireAccessConfiguration()),t=await getTranslations('accessRoles');
 const group=data.snapshot.groups.find(row=>row.id===groupId),row=rows.find(item=>item.id===groupId);
 if(!group||!row)notFound();
 const mode=(await searchParams)?.mode==='edit'?'edit':'view';
 return <div className={pageWideCls}><SecurityPageHeader title={t(mode==='edit'?'editTitle':'viewTitle')}/>
  <Link href="/admin/security-center/roles" className="inline-flex text-sm text-muted-foreground hover:text-foreground">← {t('backToRoles')}</Link>
  <RoleEditor revision={data.snapshot.revision} mode={mode} kind={row.kind} group={group} groups={data.snapshot.groups.map(({id,name})=>({id,name}))}
   catalog={data.capabilities} members={data.snapshot.memberships.filter(item=>item.groupId===groupId).map(({userId,companyId,derived})=>({userId,companyId,derived:derived===true}))}
   users={users} companies={data.companies} capabilityLabels={capabilityLabels}
   previewAction={previewAccessConfigurationAction} saveAction={saveAccessConfigurationAction}/></div>;
}
