/** The Year-End calculation's own database login (OneHR slice 8d), as db/platform.ts holds the control plane's.
 *
 * Correcting a released result reads 360 answers and unreleased bands that the person whose click caused it may not see. So that work runs as
 * `ai_hr_ye_calc`: no BYPASSRLS, tenant-bound policies, and only the grants app.onehr_ye_calc_attach() (migration 10740) gives.
 * No fallback: without its own login the queue waits and says so. Borrowing the app's login would read nothing; the owner's or the
 * platform's would hold far more than this needs. */
import { createDb } from './client';

export class YearendCalcConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'YearendCalcConnectionError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;
/** Every other login this app holds. The calc login must be none of them. */
const OTHER_LOGINS = ['DATABASE_URL', 'MIGRATION_DATABASE_URL', 'PLATFORM_DATABASE_URL'] as const;

/** The one login whose grants and policies this work was given. */
const CALC_LOGIN = 'ai_hr_ye_calc';

const userOf = (url: string): string | null => { try { return decodeURIComponent(new URL(url).username) || null; } catch { return null; } };

/** The calc login's URL, or an error naming the setting at fault. Never prints a URL. */
export function assertYearendCalcUrl(env: Env): string {
  const url = env.YEAREND_CALC_DATABASE_URL?.trim();
  if (!url) throw new YearendCalcConnectionError('YEAREND_CALC_DATABASE_URL is not set. It has no fallback: set it to the ai_hr_ye_calc login.');
  for (const name of OTHER_LOGINS) {
    const other = env[name]?.trim();
    // The same user under another host or option is still the same login.
    if (other && (other === url || (userOf(other) !== null && userOf(other) === userOf(url)))) {
      throw new YearendCalcConnectionError(`YEAREND_CALC_DATABASE_URL uses the same login as ${name}. It must be ai_hr_ye_calc's own.`);
    }
  }
  if (userOf(url) !== CALC_LOGIN) throw new YearendCalcConnectionError(`YEAREND_CALC_DATABASE_URL must be the ${CALC_LOGIN} login.`);
  return url;
}

let cached: ReturnType<typeof createDb> | null = null;

/** The calc pool: made on first use, so a deployment without it starts as before. */
export function yearendCalcDb(): ReturnType<typeof createDb> {
  cached ??= createDb(assertYearendCalcUrl(process.env), { max: 2 });
  return cached;
}

/** For the sweep and the tests: a later use opens a new pool. */
export async function closeYearendCalcDb(): Promise<void> {
  const open = cached;
  cached = null;
  await open?.client.end();
}
