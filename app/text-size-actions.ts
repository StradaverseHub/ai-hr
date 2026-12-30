'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { TEXT_SIZE_COOKIE, isTextSize } from '@/lib/text-size';

/** Sets the reader's own text size. Like `setUiTheme`, it reads no session and touches no data. */
export async function setTextSize(size: unknown): Promise<{ ok: boolean }> {
  if (!isTextSize(size)) return { ok: false };
  (await cookies()).set(TEXT_SIZE_COOKIE, size, { sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 365 });
  revalidatePath('/', 'layout');
  return { ok: true };
}
