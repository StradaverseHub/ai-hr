import { scopedAdmin } from '@/lib/scope';
import { PerkesoDetailListingPage } from '../../perkeso-listing/listing';
import type { Search } from '../../borang-8a/query';

/**
 * Board b8b9972e — Payroll > Statutory Forms > SOCSO / EIS (PERKESO) > the EIS (SIP) schedule > Detail Listing: every employee of the
 * selected form, searched in SQL, a page at a time, with the form's exact totals. Opened from the preview's Detail
 * Listing button; Back returns there with the same selection. Everything but the form is
 * ../../perkeso-listing/listing.tsx.
 *
 * GATED LIKE THE PREVIEW: `scopedAdmin` here, and the preview's own gate there. Registered in the function-access
 * matrix under `statutoryForms` beside the preview (lib/permissions.ts): it lists the same names and identity numbers.
 */
export const dynamic = 'force-dynamic';

export default async function SipContributionListingPage({ searchParams }: { searchParams: Promise<Search> }) {
  const scope = await scopedAdmin();
  return PerkesoDetailListingPage({ form: 'sip', searchParams, scope });
}
