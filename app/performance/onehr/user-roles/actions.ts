'use server';
// The user roles page's writes. Super admin only: the service refuses anyone else.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { addUserRole, renameUserRole, retireUserRole, saveUserRoleTicks } from '@/packs/performance/onehr/user-role-admin-service';
import type { RoleResult } from '@/packs/performance/onehr/role-admin-service';

const PATH = '/performance/onehr/user-roles';
const str = (f: FormData, k: string) => String(f.get(k) ?? '');
const all = (f: FormData, k: string) => f.getAll(k).map(String);

async function run(roleId: string | null, write: (s: NonNullable<Awaited<ReturnType<typeof getSession>>>) => Promise<RoleResult>): Promise<never> {
  const session = await getSession();
  if (!session) redirect('/login');
  let result: RoleResult;
  try {
    result = await write(session);
  } catch (error) {
    result = { ok: false, message: publicErrorMessage(error) };
  }
  revalidatePath(PATH);
  const q = new URLSearchParams({ [result.ok ? 'done' : 'error']: result.message });
  if (roleId) q.set('role', roleId);
  redirect(`${PATH}?${q.toString()}`);
}

export async function saveUserRoleTicksAction(f: FormData) {
  const roleId = str(f, 'roleId');
  await run(roleId, (s) => saveUserRoleTicks(s, { roleId: Number(roleId), stamp: str(f, 'stamp'), shown: all(f, 'shown'), ticked: all(f, 'ticked') }));
}
export async function addUserRoleAction(f: FormData) {
  await run(null, (s) => addUserRole(s, { name: str(f, 'name') }));
}
export async function renameUserRoleAction(f: FormData) {
  const roleId = str(f, 'roleId');
  await run(roleId, (s) => renameUserRole(s, { roleId: Number(roleId), stamp: str(f, 'stamp'), name: str(f, 'name') }));
}
export async function retireUserRoleAction(f: FormData) {
  await run(null, (s) => retireUserRole(s, { roleId: Number(str(f, 'roleId')), stamp: str(f, 'stamp') }));
}
