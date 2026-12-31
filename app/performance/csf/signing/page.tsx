import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { loadSigningPage } from '@/packs/strategy-scorecard/onehr/csf-signing-page';
import { SigningScreen } from './screen';

/** The CSF signing page. Anyone with no part in a signing, and everyone while CSF is off, gets not found. */
export default async function CsfSigningPage() {
  const session = await requireModule('performance');
  const view = await loadSigningPage(session);
  if (!view) notFound();
  return <SigningScreen view={view} />;
}
