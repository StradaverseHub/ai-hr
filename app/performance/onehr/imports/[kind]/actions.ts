'use server';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { IMPORT_MAX_BYTES, ImportRefusal } from '@/packs/performance/onehr/imports-model';
import { importSpec } from '@/packs/performance/onehr/imports-registry';
import { readImportFile } from '@/packs/performance/onehr/imports-file';
import { answerImport, applyImport, createRunTx, passQuality } from '@/packs/performance/onehr/imports-service';
import { withTenant } from '@/db/client';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const page = (kind: string, query: Record<string, string>) =>
  `/performance/onehr/imports/${encodeURIComponent(kind)}?${new URLSearchParams(query)}`;
const words = (error: unknown) =>
  error instanceof ImportRefusal ? error.message : 'Not done. Nothing changed; try again in a moment.';
const prefixed = (f: FormData, prefix: string) =>
  Object.fromEntries([...f.entries()].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), String(v)]).filter(([, v]) => v !== ''));

export async function uploadImportAction(f: FormData) {
  const session = await getSession(), kind = str(f, 'kind');
  let to: string;
  try {
    const spec = importSpec(kind);
    if (!spec) throw new ImportRefusal('There is no such import.');
    const file = f.get('file');
    if (!(file instanceof File) || !file.name) throw new ImportRefusal('Choose a CSV or XLSX file to upload.');
    if (file.size > IMPORT_MAX_BYTES) throw new ImportRefusal('That file is too large.');
    const read = readImportFile(file.name, Buffer.from(await file.arrayBuffer()), spec.columns);
    const run = await withTenant(session, (tx) => createRunTx(tx, session, { kind, filename: file.name, opts: {}, ...read }));
    to = page(kind, { run, step: 'quality' });
  } catch (error) { to = page(kind, { error: words(error) }); }
  redirect(to);
}

export async function passQualityAction(f: FormData) {
  const session = await getSession(), kind = str(f, 'kind'), run = str(f, 'run');
  let to = page(kind, { run, step: 'changes' });
  try { await passQuality(session, kind, run, str(f, 'seen'), f.get('looked') === '1'); }
  catch (error) { to = page(kind, { run, step: 'quality', error: words(error) }); }
  redirect(to);
}

export async function answerImportAction(f: FormData) {
  const session = await getSession(), kind = str(f, 'kind'), run = str(f, 'run'), toApply = f.get('to') === 'apply';
  let to = page(kind, { run, step: toApply ? 'apply' : 'changes' });
  try {
    await answerImport(session, kind, run, { seen: str(f, 'seen'), decisions: prefixed(f, 'd:'), reasons: prefixed(f, 'r:'), toApply });
  } catch (error) { to = page(kind, { run, step: 'changes', error: words(error) }); }
  redirect(to);
}

export async function applyImportAction(f: FormData) {
  const session = await getSession(), kind = str(f, 'kind'), run = str(f, 'run');
  let to = page(kind, { run });
  try { await applyImport(session, kind, run, str(f, 'seen')); }
  catch (error) { to = page(kind, { run, step: 'changes', error: words(error) }); }
  redirect(to);
}
