import { notFound, redirect } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { requireCsf } from '@/app/performance/csf/gate';
import { loadSigningPage } from '@/packs/strategy-scorecard/onehr/csf-signing-page';
import { signingHref } from './href';
import { SigningScreen } from './screen';

/** The CSF signing page: a signer's own signatures, and for the super admin each group's signing to read. Anyone with no part in a signing,
 * and everyone while CSF is off, gets not found. */
export default async function CsfSigningPage({ searchParams }: { searchParams: Promise<{ fy?: string | string[]; group?: string | string[] }> }) {
  const session = await requireModule('performance');
  await requireCsf(session, '/csf/commit');
  const { fy, group } = await searchParams;
  const year = typeof fy === 'string' && /^\d{4}$/.test(fy) ? Number(fy) : undefined;
  const view = await loadSigningPage(session, { fy: year, group: typeof group === 'string' ? group : undefined });
  if (!view) notFound();
  // the year stays in the address, so signing one year never moves the page to another
  if (view.years.length > 1 && year !== view.fy) redirect(signingHref(view.fy, view.group?.groupId));
  return <SigningScreen view={view} />;
}
