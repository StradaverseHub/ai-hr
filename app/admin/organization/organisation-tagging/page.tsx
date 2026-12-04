import {permanentRedirect} from 'next/navigation';
/**
 * Board bdaae643 — the "Group structure and organisation tags" page is removed. A company's Business Unit is set on the
 * Organization page (core/company-business-unit.ts). Old links and bookmarks, including an old review link's runId,
 * open the Organization page with Unmapped only switched on; the runId is ignored (nothing of the old run is shown).
 */
export default function OrganisationTaggingRemovedPage(){
 permanentRedirect('/admin/organization?unmapped=1');
}
