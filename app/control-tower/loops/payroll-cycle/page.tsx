import { permanentRedirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';
import { teamHref } from '../../teams/team-choice';

/** Payroll cycle is part of Teams › Payroll team (owner, 27 December 2026): the month, each company and the last three
 * months are there. This address keeps working, with its month and company: the unchanged guard, then a permanent forward.
 * It reads nothing. */
export default async function PayrollCyclePage({ searchParams }: { searchParams: Promise<{ period?: string; company?: string }> }) {
  await requireAdmin();
  const query = await searchParams;
  permanentRedirect(teamHref('payroll', query.period, query.company));
}
