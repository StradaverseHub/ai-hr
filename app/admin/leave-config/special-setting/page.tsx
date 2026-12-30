import { redirect } from 'next/navigation';

/**
 * a708233b — redirect stub. Special Setting is gone: its one setting, the half-day deduction, is on Leave Configuration ›
 * Application Rules › Leave Duration Calculation, which every leave type has, so the address opens the list of leave types.
 *
 * No guard here: the page it opens enforces admin access, so the address left lib/permissions.ts with the page. The query
 * rides along, as on every stub in this area.
 */
export default async function LeaveConfigSpecialSettingRedirect({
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
  redirect(`/admin/leave-config/types${qs ? `?${qs}` : ''}`);
}
