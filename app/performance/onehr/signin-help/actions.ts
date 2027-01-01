'use server';
// Closing a sign-in help request. Super admin only: the service refuses anyone else.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { closeSigninHelp } from '@/packs/performance/onehr/signin-help-service';
import type { RoleResult } from '@/packs/performance/onehr/role-admin-service';

const PATH = '/performance/onehr/signin-help';
const str = (f: FormData, k: string) => String(f.get(k) ?? '');

export async function closeSigninHelpAction(f: FormData) {
  const session = await getSession();
  if (!session) redirect('/login');
  let result: RoleResult;
  try {
    result = await closeSigninHelp(session, { id: str(f, 'id'), didNote: str(f, 'didNote'), reply: str(f, 'reply') });
  } catch (error) {
    result = { ok: false, message: publicErrorMessage(error) };
  }
  revalidatePath(PATH);
  redirect(`${PATH}?${new URLSearchParams({ [result.ok ? 'done' : 'error']: result.message }).toString()}`);
}
