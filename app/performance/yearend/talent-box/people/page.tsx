import Link from 'next/link';
import { notFound } from 'next/navigation';
import { withTenant } from '@/db/client';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { loadAccess } from '@/packs/performance/onehr/access-store';
import { loadStepPeople } from '@/packs/performance/onehr/yearend-talent-box-step';
import { PeopleList } from './list';

/** Who locks on the Talent Box; the super admin's alone, anyone else gets not found. */
export default async function TalentBoxPeoplePage() {
  await requireModule('performance');
  const { s } = await scopedSession();
  const people = await withTenant(s, async (tx) => ((await loadAccess(tx, s)).isSuper ? loadStepPeople(tx) : null));
  if (!people) notFound();
  return (
    <section className="rounded-xl border p-4">
      <header className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Who locks on the Talent Box</h2>
        <Link href="/performance/yearend/talent-box" className="text-sm">Talent Box</Link>
      </header>
      <PeopleList people={people} />
    </section>
  );
}
