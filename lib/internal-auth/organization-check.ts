import { loginOrganization } from './login-navigation';
import { readAuthRecord } from './store';
import { takeRate } from './service';

/** Board 9a318f96: whether an Organization Code exists, so the login page can say a wrong code before a username is
 * typed. It never authenticates or selects anything: startLogin resolves the organization again with the username and
 * password. Codes are issued to every employee and are not secret; the check still has its own limits (per source and
 * for the installation) and answers in the same time either way. */
export const ORGANIZATION_CHECK_FLOOR_MS = 250;
/** Per installation per minute, and per request source per 15 minutes (an office behind one address included). */
export const ORGANIZATION_CHECK_LIMITS = { global: 600, perSource: 120 };
export async function organizationKnown(value: string, source: string | null, limits = ORGANIZATION_CHECK_LIMITS): Promise<boolean> {
  const startedAt = Date.now();
  try {
    await takeRate('org-check-global', limits.global, 60_000);
    if (source) await takeRate(`org-check:${source}`, limits.perSource);
    const code = loginOrganization(value);
    return !!code && !!await readAuthRecord(`org:${code}`);
  } finally {
    await new Promise(resolve => setTimeout(resolve, Math.max(0, ORGANIZATION_CHECK_FLOOR_MS - (Date.now() - startedAt))));
  }
}
