'use server';
// The Admins page's writes. Super admin only: the service refuses anyone else.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { giveAdminRole, takeAdminRole } from '@/packs/performance/onehr/admin-holder-service';
import { addNotifyEmail, removeNotifyEmail } from '@/packs/performance/onehr/admin-notify-service';
import type { RoleResult } from '@/packs/performance/onehr/role-admin-service';

const PATH = '/performance/onehr/admins';
const str = (f: FormData, k: string) => String(f.get(k) ?? '');

async function run(write: (s: NonNullable<Awaited<ReturnType<typeof getSession>>>) => Promise<RoleResult>): Promise<never> {
  const session = await getSession();
  if (!session) redirect('/login');
  let result: RoleResult;
  try {
    result = await write(session);
  } catch (error) {
    result = { ok: false, message: publicErrorMessage(error) };
  }
  revalidatePath(PATH);
  redirect(`${PATH}?${new URLSearchParams({ [result.ok ? 'done' : 'error']: result.message }).toString()}`);
}

export async function giveAdminRoleAction(f: FormData) {
  await run((s) => giveAdminRole(s, {
    userId: str(f, 'userId'), stamp: str(f, 'stamp'), roleId: str(f, 'roleId'), groupId: str(f, 'groupId'),
    unitIds: f.getAll('unitId').map(String),
  }));
}
export async function takeAdminRoleAction(f: FormData) {
  await run((s) => takeAdminRole(s, { userId: str(f, 'userId'), stamp: str(f, 'stamp') }));
}

const notify = (f: FormData) => ({ userId: str(f, 'userId'), email: str(f, 'email'), stamp: str(f, 'stamp') });
export async function addNotifyEmailAction(f: FormData) {
  await run((s) => addNotifyEmail(s, notify(f)));
}
export async function removeNotifyEmailAction(f: FormData) {
  await run((s) => removeNotifyEmail(s, notify(f)));
}
