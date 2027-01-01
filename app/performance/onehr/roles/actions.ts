'use server';
// The admin roles page's writes. Super admin only: the service refuses anyone else.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { addAdminRole, renameAdminRole, retireAdminRole, saveRoleTicks, type RoleResult } from '@/packs/performance/onehr/role-admin-service';

const PATH = '/performance/onehr/roles';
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

export async function saveRoleTicksAction(f: FormData) {
  const roleId = str(f, 'roleId');
  await run(roleId, (s) => saveRoleTicks(s, { roleId, stamp: str(f, 'stamp'), shown: all(f, 'shown'), ticked: all(f, 'ticked') }));
}
export async function addAdminRoleAction(f: FormData) {
  await run(null, (s) => addAdminRole(s, { name: str(f, 'name'), scope: str(f, 'scope') }));
}
export async function renameAdminRoleAction(f: FormData) {
  const roleId = str(f, 'roleId');
  await run(roleId, (s) => renameAdminRole(s, { roleId, stamp: str(f, 'stamp'), name: str(f, 'name') }));
}
export async function retireAdminRoleAction(f: FormData) {
  await run(null, (s) => retireAdminRole(s, { roleId: str(f, 'roleId'), stamp: str(f, 'stamp') }));
}
