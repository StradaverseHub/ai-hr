/**
 * ef42c78b — WHO IS COVERED BY WHICH ENTITLEMENT TABLE, for one leave type on one day. Reads only.
 * The types are lib/entitlement-coverage.ts (safe for the browser). Outside callers use packs/leave/service.
 */
import type { SessionContext } from '../db/client';
import type {
  EntitlementCoverageDetail,
  EntitlementCoverageFilter,
  EntitlementCoveragePage,
  EntitlementCoverageSummary,
} from '../lib/entitlement-coverage';

/** The three counts, and the employees of each table by service range. */
export async function entitlementCoverageSummary(
  _ctx: SessionContext,
  _p: { leaveTypeId: string; asOf?: string },
): Promise<EntitlementCoverageSummary> {
  throw new Error('not built yet');
}

/** One page of the employees matching the filter. */
export async function entitlementCoveragePage(
  _ctx: SessionContext,
  _p: { leaveTypeId: string; asOf?: string; filter: EntitlementCoverageFilter; cursor?: string | null },
): Promise<EntitlementCoveragePage> {
  throw new Error('not built yet');
}

/** One employee, or null when the administrator may not see them. */
export async function entitlementCoverageDetail(
  _ctx: SessionContext,
  _p: { leaveTypeId: string; employmentId: string; asOf?: string },
): Promise<EntitlementCoverageDetail | null> {
  throw new Error('not built yet');
}
