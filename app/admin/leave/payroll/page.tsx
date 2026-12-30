import { redirect } from 'next/navigation';

/**
 * a6fe37fc ROUND 5 (cutover) — redirect stub, and the LAST of the ten. Payroll Related is gone as a
 * screen: its two settings were not one subject, and IA §2.0's table splits them accordingly.
 *
 * ══ WHERE THE TWO HALVES WENT ════════════════════════════════════════════════════════════════════════
 *
 *   · F39 — the per-leave-type "Send to payroll module" switch — moved to the leave type, and is gone since d5444f97:
 *     nothing read the notice it sent. What payroll does with a leave type is on its Payroll Impact step.
 *   · F40 — the per-COMPANY leave encashment policy (ADR-0069) — went to Company Rules, and is gone since a708233b.
 *
 * THE STUB POINTS AT LEAVE SETTINGS, where Company Rules itself redirects now: one hop, not two. Landing a bookmark on the
 * leave types would open a list and no obvious reason why.
 *
 * ⚠️ THIS STUB IS NEVER DELETED (migration order → Round 6).
 *
 * No guard here — the destination page enforces admin access; this stub only redirects, so it is
 * deliberately NOT a function-access column and `/admin/leave/payroll` left lib/permissions.ts's
 * leaveConfig `routes` in the SAME commit that emptied this page. `nav.leavePayroll`, the sidebar row's
 * label, is pruned in all six catalogues with the row rather than left as an untranslatable orphan —
 * the df00b85f / f1b994e3 precedent.
 */
export default async function LeavePayrollRedirect({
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
