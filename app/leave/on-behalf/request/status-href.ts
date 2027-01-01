import type { SessionContext } from '@/db/client';
import { isAdmin } from '@/lib/authz';
import { applicationStatusHref, parseApplicationStatusQuery } from '@/lib/leave-application-status';

/** 8c6b510b — Application History for the employee HR is applying for. Null where the caller could not open it: that page is
 *  HR's and lists the companies chosen at the top of the page, while Request on Behalf is also for others who hold the key.
 *  It opens on Pending, as that page does since 46df174c: no list there holds every status. The other three are one click away. */
export function employeeStatusHref(s: SessionContext, scopeIds: readonly string[], employee: { employeeCode: string | null; name: string; companyId: string }): string | null {
  return isAdmin(s) && scopeIds.includes(employee.companyId)
    ? applicationStatusHref(parseApplicationStatusQuery({ q: employee.employeeCode ?? employee.name.slice(0, 100), company: employee.companyId }))
    : null;
}
