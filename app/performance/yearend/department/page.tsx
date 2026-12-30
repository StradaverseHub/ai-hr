import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { withHodDeps } from '@/packs/performance/onehr/yearend-calib-host';
import { loadDeptReview } from '@/packs/performance/onehr/yearend-dept-review-service';
import { HodScreen } from '../screens';

/** The HOD's Department Review; anyone without an HOD role gets not found. */
export default async function YearendDepartmentReviewPage({ searchParams }: { searchParams: Promise<{ axis?: string | string[] }> }) {
  await requireModule('performance');
  const axis = (await searchParams).axis === 'pot' ? 'pot' : 'pm';
  const review = await withHodDeps({}, (tx, deps) => loadDeptReview(tx, deps, axis));
  if (!review) notFound();
  return (
    <>
      <nav className="mb-4 flex gap-3 text-sm">
        <Link href="?axis=pm" aria-current={axis === 'pm' ? 'page' : undefined}>Performance</Link>
        <Link href="?axis=pot" aria-current={axis === 'pot' ? 'page' : undefined}>Potential</Link>
      </nav>
      <HodScreen key={axis} axis={axis} review={review} />
    </>
  );
}
