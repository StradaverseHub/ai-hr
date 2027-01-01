import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { finalBandPage } from '@/packs/performance/onehr/yearend-final-band-host';
import { FinalBand } from './screen';

/** The super admin's final band, one person at a time; anyone else gets "not found". */
export default async function FinalBandRoute({ searchParams }: { searchParams: Promise<{ find?: string; person?: string }> }) {
  await requireModule('performance');
  const q = await searchParams;
  const find = String(q.find ?? '');
  const data = await finalBandPage(find, Number(q.person) || 0);
  if (!data) notFound();
  return <FinalBand find={find} {...data} />;
}
