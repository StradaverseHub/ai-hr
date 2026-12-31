import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { loadResetPage } from '@/packs/strategy-scorecard/onehr/csf-reset-store';
import { ResetScreen } from './screen';

/** The super admin's Reset of the CSF signing. Not found for everyone else. */
export default async function CsfResetPage() {
  const session = await requireModule('performance');
  const view = await loadResetPage(session);
  if (!view) notFound();
  return <ResetScreen view={view} />;
}
