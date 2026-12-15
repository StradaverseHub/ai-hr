import 'server-only';
import { cache } from 'react';
import { getSettingOrFallback } from '@/core/entitlements';
import { getSession } from '@/lib/session';
import { EMPTY_ORGANISATION_NAMES, organisationNameOverrides, type OrganisationNamesSetting } from '@/lib/organisation-names';

/**
 * The viewer's tenant organisation names for DISPLAY (board 0364a272), read from the request's existing entitlement
 * snapshot: no statement of its own, because getSession is memoised per request and already carries every tenant
 * setting.
 *
 * A display decision, so it degrades rather than fails: with no session (sign-in pages, public careers pages, a
 * bearer-authenticated mobile request) or an unreadable snapshot, the answer is no overrides, which is the
 * installation default names. The only cost of that answer is a default word on screen, never access.
 */
export const organisationNamesForDisplay = cache(async (): Promise<OrganisationNamesSetting> => {
  try {
    const session = await getSession();
    return organisationNameOverrides(getSettingOrFallback(session, 'organisation.names', EMPTY_ORGANISATION_NAMES));
  } catch {
    return EMPTY_ORGANISATION_NAMES;
  }
});
