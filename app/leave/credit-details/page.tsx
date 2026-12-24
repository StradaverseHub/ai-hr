import { permanentRedirect } from 'next/navigation';
import { creditRequestDates } from '@/lib/leave-credit-history';

/** c507f512 — Replacement Credit Details is part of Replacement Credit Request now. A saved link opens it, with the
 *  dates it asked for; its credit status filter has no counterpart there. */
export default async function LeaveCreditDetailsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { year, from, to } = creditRequestDates(await searchParams);
  const query = new URLSearchParams({ ...(year ? { year } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) });
  permanentRedirect(`/leave/credit${query.size ? `?${query}` : ''}`);
}
