import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';
import { OrganisationNamesError, organisationNamesView } from '@/core/organisation-names';
import { PageHeader } from '@/components/ui';
import { OrganisationNamesForm } from './names-form';

/**
 * System Configuration › Organisation names (board 0364a272): the names every screen, email, notification, export
 * and upload template uses for the organisation levels and their heads. Administrators view; full-group
 * administrators save. Words only: no code, access rule or route is read or changed here.
 */
export default async function OrganisationNamesPage() {
  const session = await requireAdmin();
  let view;
  try {
    view = organisationNamesView(session);
  } catch (error) {
    if (error instanceof OrganisationNamesError && error.reason === 'not_admin') redirect('/');
    throw error;
  }
  const t = await getTranslations('organisationNames');
  return <div className="mx-auto max-w-5xl space-y-6">
    <PageHeader title={t('title')} description={t('description')}/>
    <OrganisationNamesForm view={view}/>
  </div>;
}
