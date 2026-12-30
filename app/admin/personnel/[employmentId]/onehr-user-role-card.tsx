// The person's OneHR user role, on their Employment tab. Shows nothing to anyone but the super admin, and nothing for
// someone who isn't on OneHR's people list: the service answers null.
import type { SessionContext } from '@/db/client';
import { formatCalendarDayLong, todayInKualaLumpur } from '@/lib/hr-date';
import { readPersonUserRole } from '@/packs/performance/onehr/person-user-role-service';
import { OneHrUserRoleForm } from './onehr-user-role-form';

export async function OneHrUserRoleCard({ session, employmentId }: { session: SessionContext; employmentId: string }) {
  const role = await readPersonUserRole(session, employmentId);
  if (!role) return null;
  const day = role.confirmationDate;
  const date = day ? formatCalendarDayLong(day, 'en') : null;
  const why = role.givenRoleId !== null ? 'Given by hand'
    : role.byService ? 'Automatic, by length of service'
      : 'Automatic, by confirmation date';
  const dateNote = !day ? 'No confirmation date on their employment record.'
    : day <= todayInKualaLumpur() ? `Confirmed on ${date}.` : `Confirmation date ${date}: Basic until then.`;
  return (
    <OneHrUserRoleForm key={role.stamp} employmentId={employmentId} role={role} why={why} dateNote={dateNote} />
  );
}
