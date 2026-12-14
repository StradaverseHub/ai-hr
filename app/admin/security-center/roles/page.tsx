import {getTranslations} from 'next-intl/server';
import {requireAccessConfiguration} from '@/lib/access-configuration-authz';
import {pageWideCls} from '@/components/ui';
import {SecurityPageHeader} from '@/app/admin/users/security-page';
import {previewAccessConfigurationAction,saveAccessConfigurationAction} from '@/app/admin/users/access/actions';
import {RolesListing} from './roles-listing';
import {readRoleGroups} from './data';

/** Board a9cfdca9 — Security Center › Role / User Groups (full width). Gate: current SQL access.configure. */
export default async function RoleGroupsPage(){
 const {data,users,rows,capabilityLabels}=await readRoleGroups(await requireAccessConfiguration()),t=await getTranslations('accessRoles');
 return <div className={pageWideCls}><SecurityPageHeader title={t('title')}/><p className="text-sm text-muted-foreground">{t('description')}</p>
  <RolesListing revision={data.snapshot.revision} rows={rows} users={users} companies={data.companies} capabilityLabels={capabilityLabels}
   previewAction={previewAccessConfigurationAction} saveAction={saveAccessConfigurationAction}/></div>;
}
