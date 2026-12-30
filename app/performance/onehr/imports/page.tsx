import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getSession } from '@/lib/session';
import { Card, PageHeader } from '@/components/ui';
import { importHome, type ImportHome, type LastRun } from '@/packs/performance/onehr/imports-home-service';
import { ImportRefusal } from '@/packs/performance/onehr/imports-model';
import { importSpecs } from '@/packs/performance/onehr/imports-registry';

const STEP = { quality: 'Step 2, quality', changes: 'Step 3, your answers', apply: 'Step 4, apply' } as const;
const when = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kuala_Lumpur',
});
const counts = (c: LastRun['counts']) =>
  (['rows', 'valid', 'added', 'changed', 'removed'] as const).filter((k) => c[k] !== undefined).map((k) => `${c[k]} ${k}`).join(', ');
/** ai-hr's own imports and calendar: linked, never copied. */
const elsewhere = [
  { title: 'Employees and movements', href: '/admin/personnel/import', open: 'Open employee import', check: '/performance/onehr/imports/check' },
  { title: 'Holidays', href: '/admin/holidays', open: 'Open holidays', check: null },
];

export default async function ImportHomePage() {
  const session = await getSession();
  let home: ImportHome;
  try {
    home = await importHome(session);
  } catch (e) {
    if (e instanceof ImportRefusal) notFound();
    throw e;
  }
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <PageHeader title="Import" />
      <div className="grid gap-4 md:grid-cols-2">
        {importSpecs().map((spec) => {
          const base = `/performance/onehr/imports/${spec.kind}`;
          const last = home.last.get(spec.kind), open = home.open.get(spec.kind);
          return (
            <Card key={spec.kind}>
              <h2 className="font-semibold">{spec.title}</h2>
              <p className="text-sm text-muted-foreground">
                {last ? `Last run ${when.format(last.at)}${last.by ? ` by ${last.by}` : ''}` : 'Not run yet'}
              </p>
              {last && <p className="text-sm text-muted-foreground">{[last.filename, counts(last.counts)].filter(Boolean).join(' · ')}</p>}
              {open && (
                <p className="mt-2 text-sm">
                  {STEP[open.step]}{' '}
                  <Link className="underline" href={`${base}?run=${open.id}${open.step === 'quality' ? '' : `&step=${open.step}`}`}>Continue</Link>
                </p>
              )}
              <div className="mt-3 flex justify-end gap-3 text-sm">
                <a className="rounded-md border border-border px-3 py-1.5" href={`${base}/download?what=template`}>Template</a>
                <Link className="rounded-md border border-border px-3 py-1.5" href={base}>Import</Link>
              </div>
            </Card>
          );
        })}
        {elsewhere.map((x) => (
          <Card key={x.href}>
            <h2 className="font-semibold">{x.title}</h2>
            <div className="mt-3 flex justify-end gap-3 text-sm">
              {x.check && <Link className="rounded-md border border-border px-3 py-1.5" href={x.check}>What OneHR still needs</Link>}
              <Link className="rounded-md border border-border px-3 py-1.5" href={x.href}>{x.open}</Link>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
