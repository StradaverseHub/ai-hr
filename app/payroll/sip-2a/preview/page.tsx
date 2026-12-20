import { scopedAdmin } from '@/lib/scope';
import { SipRegistrationPreview } from '../../sip-registration/preview';

/**
 * Board b8b9972e — Payroll > Statutory Forms > SOCSO / EIS (PERKESO) > Borang SIP 2A (Borang Pemberitahuan Pekerja): Company, Year and
 * Month, Continue, look, download. The screen is ../../sip-registration/preview.tsx with `which="sip2a"`, which picks
 * THIS form's catalog id, loader, PDF route, Detail Listing and words — never the other SIP form's.
 *
 * GATED LIKE ITS SIBLINGS: `scopedAdmin`, registered under `statutoryForms` in lib/permissions.ts.
 */
export const dynamic = 'force-dynamic';

type Search = Record<string, string | string[] | undefined>;

export default async function Sip2aPreviewPage({ searchParams }: { searchParams: Promise<Search> }) {
  const scope = await scopedAdmin();
  return SipRegistrationPreview({ which: 'sip2a', searchParams, scope });
}
