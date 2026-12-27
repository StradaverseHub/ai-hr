import { permanentRedirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';
import { payChangesHref } from '../../../exceptions/pay-changes-href';

/** Salary payroll's one decision, a pay change nobody has explained, is made on Exceptions with every other payroll
 * exception (owner, 27 December 2026); its runs are on Teams › Payroll team. This address keeps working, with its month:
 * the unchanged guard, then a permanent forward. It reads nothing. */
export default async function SalaryLoopPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  await requireAdmin();
  permanentRedirect(payChangesHref((await searchParams).period));
}
