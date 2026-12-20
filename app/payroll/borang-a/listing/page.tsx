import { scopedAdmin } from '@/lib/scope';
import { KwspDetailListingPage } from './kwsp-listing';
import { BORANG_A_REPORT_ID } from '../shared';
import type { Search } from '../query';

/**
 * Board 6bffcfc9 — Payroll > Statutory Forms > EPF (KWSP) > Borang A > Detail Listing: every employee of the selected
 * Borang A (company, payroll month, payroll cycles), searched and filtered in SQL, a page at a time, with the form's
 * exact totals. Opened from the Borang A preview's Detail Listing button; Back returns there with the same selection.
 *
 * GATED LIKE THE PREVIEW: `scopedAdmin` and the same Continue gate (./kwsp-listing.tsx). Registered in the
 * function-access matrix under `statutoryForms` beside the preview (lib/permissions.ts): it lists the same names,
 * identity numbers, EPF member numbers, wages and contributions.
 */
export const dynamic = 'force-dynamic';

export default async function BorangAListingPage({ searchParams }: { searchParams: Promise<Search> }) {
  const scope = await scopedAdmin();
  return KwspDetailListingPage({
    scope,
    form: {
      reportId: BORANG_A_REPORT_ID,
      path: '/payroll/borang-a/listing',
      previewPath: '/payroll/borang-a/preview',
      titleKey: 'titleA',
    },
    searchParams,
  });
}
