import { redirect } from 'next/navigation';

/**
 * a708233b — redirect stub. Company Rules is gone: its Encashment policy and its Minimum people present no longer exist, so
 * the address opens Leave Settings, the list of cards it was one of.
 *
 * No guard here: the page it opens enforces admin access, so the address left lib/permissions.ts with the page. The query
 * rides along, as on every stub in this area.
 */
export default async function LeaveConfigCompanyRulesRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === 'string') usp.set(k, v);
    else if (Array.isArray(v) && v[0] != null) usp.set(k, v[0]);
  }
  const qs = usp.toString();
  redirect(`/admin/leave-config/settings${qs ? `?${qs}` : ''}`);
}
