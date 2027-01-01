import { notFound } from 'next/navigation';
import type { SessionContext } from '@/db/client';
import { csfPathOpen } from '@/packs/strategy-scorecard/onehr/csf-gate';

/** `path` is the live OneHR path the page or action stands for; shut means not found. */
export async function requireCsf(session: SessionContext, path: string, method: 'GET' | 'POST' = 'GET'): Promise<void> {
  if (!(await csfPathOpen(session, path, method))) notFound();
}
