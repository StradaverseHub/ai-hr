import { scopedAdmin } from '@/lib/scope';
import { KwspDetailListingPage } from '../../borang-a/listing/kwsp-listing';
import type { Search } from '../../borang-a/query';
import { BORANG_BBCD_REPORT_ID } from '../shared';

/**
 * Board 6bffcfc9 — Payroll > Statutory Forms > EPF (KWSP) > BBCD > Detail Listing: the employees of the Borang A
 * behind this BBCD (the BBCD's Amaun Caruman is that form's total), for the same company, payroll month and payroll
 * cycles. Its own page so Back returns to the BBCD preview, not to Borang A's.
 *
 * GATED LIKE THE BBCD PREVIEW: `scopedAdmin` and the same Continue gate, addressed by the BBCD's own catalog id.
 * Registered under `statutoryForms` in lib/permissions.ts beside the BBCD preview.
 */
export const dynamic = 'force-dynamic';

export default async function BorangBbcdListingPage({ searchParams }: { searchParams: Promise<Search> }) {
  const scope = await scopedAdmin();
  return KwspDetailListingPage({
    scope,
    form: {
      reportId: BORANG_BBCD_REPORT_ID,
      path: '/payroll/borang-bbcd/listing',
      previewPath: '/payroll/borang-bbcd/preview',
      titleKey: 'titleBbcd',
    },
    searchParams,
  });
}
