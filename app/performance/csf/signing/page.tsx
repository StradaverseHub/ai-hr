import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { loadSigningPage } from '@/packs/strategy-scorecard/onehr/csf-signing-page';
import { readSignature } from '@/packs/strategy-scorecard/onehr/csf-signing-store';
import { SigningScreen } from './screen';

/** The CSF signing page. Anyone with no part in a signing, and everyone while CSF is off, gets not found. */
export default async function CsfSigningPage() {
  const session = await requireModule('performance');
  const view = await loadSigningPage(session);
  if (!view) notFound();
  const png = view.signatureId === null ? null : await readSignature(session, view.signatureId);
  return <SigningScreen view={view} saved={png ? `data:image/png;base64,${Buffer.from(png).toString('base64')}` : null} />;
}
