import { redirect } from 'next/navigation';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';

/** Board 6e7d2d2f — the settings address before plan revision 2: Payroll > Settings > Transaction Submission Settings now,
 *  which checks the caller itself. A saved link's company opens that company's notices and cut-off day. */
export default async function TransactionSubmissionSettingsPage({ searchParams }: { searchParams: Promise<{ company?: string | string[] }> }): Promise<never> {
  const { s } = await scopedSession();
  await requireModule('payroll', s);
  const { company } = await searchParams;
  redirect(`/payroll/setup/transaction-submission${typeof company === 'string' && company ? `?company=${encodeURIComponent(company)}` : ''}`);
}
