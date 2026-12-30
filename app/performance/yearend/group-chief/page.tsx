// The Group Chief's Year-End calibration: the people of their calibration group. No seat on the group, no page.
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/auth/require-module';
import { loadGroupChiefTable } from '@/packs/performance/onehr/yearend-calib-group-chief';
import { withGroupChiefDeps } from '@/packs/performance/onehr/yearend-calib-host';
import { GroupChiefScreen } from './screen';

export default async function GroupChiefPage({ searchParams }: { searchParams: Promise<{ group?: string; axis?: string }> }) {
  await requireModule('performance');
  const { group, axis: asked } = await searchParams;
  const axis = asked === 'pot' ? 'pot' : 'pm';
  const groupId = Number(group);
  const page = await withGroupChiefDeps(Number.isInteger(groupId) && groupId > 0 ? groupId : null, {}, async (tx, deps, options) => ({
    groupId: deps.groupId, options, table: await loadGroupChiefTable(tx, deps, axis),
  }));
  if (!page) notFound();
  return (
    <main>
      <nav>
        {page.options.map((o) => (
          <Link key={o.id} href={`?group=${o.id}&axis=${axis}`} aria-current={o.id === page.groupId ? 'page' : undefined}>{o.label}</Link>
        ))}
        <Link href={`?group=${page.groupId}&axis=pm`} aria-current={axis === 'pm' ? 'page' : undefined}>Performance</Link>
        <Link href={`?group=${page.groupId}&axis=pot`} aria-current={axis === 'pot' ? 'page' : undefined}>Potential</Link>
      </nav>
      <GroupChiefScreen key={`${page.groupId}-${axis}`} groupId={page.groupId} axis={axis} table={page.table} />
    </main>
  );
}
