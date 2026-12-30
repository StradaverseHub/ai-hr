'use server';
// The user role card's one write. Super admin only: the service refuses anyone else.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { setPersonUserRole } from '@/packs/performance/onehr/person-user-role-service';
import type { RoleResult } from '@/packs/performance/onehr/role-admin-service';

export async function setPersonUserRoleAction(_: RoleResult | null, f: FormData): Promise<RoleResult> {
  const session = await getSession();
  if (!session) redirect('/login');
  const employmentId = String(f.get('employmentId') ?? '');
  const roleId = String(f.get('roleId') ?? '');
  let result: RoleResult;
  try {
    result = await setPersonUserRole(session, {
      employmentId, roleId: roleId ? Number(roleId) : null,
      reason: String(f.get('reason') ?? ''), stamp: String(f.get('stamp') ?? ''),
    });
  } catch (error) {
    result = { ok: false, message: publicErrorMessage(error) };
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  return result;
}
