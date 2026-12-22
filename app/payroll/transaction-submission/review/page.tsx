import { redirect } from 'next/navigation';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { submissionOfLine } from '@/packs/payroll/service';

/**
 * Board 6e7d2d2f — the review list's address before plan revision 2 (Payroll > Transaction Submission is the review list
 * now). It keeps working for saved links and earlier notices, with their filters. ?line=<submission row id> (the reference
 * an Individual Transaction row carries) opens that row's submission. Both open the caller's own view.
 */
const KEPT = ['company', 'status', 'month', 'q', 'size'] as const;

export default async function TransactionSubmissionReviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }): Promise<never> {
  const { s } = await scopedSession();
  await requireModule('payroll', s);
  const sp = await searchParams;
  const id = typeof sp.line === 'string' ? await submissionOfLine(s, sp.line) : null;
  if (id) redirect(`/payroll/transaction-submission/${id}`);
  const query = new URLSearchParams(KEPT.flatMap((key) => (typeof sp[key] === 'string' && sp[key] ? [[key, sp[key]] as [string, string]] : []))).toString();
  redirect(`/payroll/transaction-submission${query ? `?${query}` : ''}`);
}
