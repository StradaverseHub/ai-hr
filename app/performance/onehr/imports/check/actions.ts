'use server';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { holdLine, settleHeldLine } from '@/packs/performance/onehr/held-lines-service';
import { ImportRefusal } from '@/packs/performance/onehr/imports-model';

const PAGE = '/performance/onehr/imports/check';
const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
async function run(write: () => Promise<void>) {
  let to = PAGE;
  try { await write(); }
  catch (e) { to = `${PAGE}?${new URLSearchParams({ error: e instanceof ImportRefusal ? e.message : 'Not done. Nothing changed; try again in a moment.' })}`; }
  redirect(to);
}

export async function holdLineAction(f: FormData) {
  const session = await getSession();
  await run(() => holdLine(session, {
    employmentId: str(f, 'employmentId'), kind: str(f, 'kind'), lines: str(f, 'lines'), waitsFor: str(f, 'waitsFor'),
    reason: str(f, 'reason'), sourceFile: str(f, 'sourceFile'), sourceRows: str(f, 'sourceRows'),
  }));
}

export async function settleHeldLineAction(f: FormData) {
  const session = await getSession();
  await run(() => settleHeldLine(session, str(f, 'id'), str(f, 'to')));
}
