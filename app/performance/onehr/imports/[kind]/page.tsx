import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getSession } from '@/lib/session';
import { Button, Card, ErrorBanner, Field, PageHeader, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { ImportRefusal, type Tile } from '@/packs/performance/onehr/imports-model';
import { isGradehGapKind } from '@/packs/performance/onehr/gradeh-gap-export-service';
import { importSpec } from '@/packs/performance/onehr/imports-registry';
import { requireImportSuper, viewImport, type ImportView } from '@/packs/performance/onehr/imports-service';
import { answerImportAction, applyImportAction, passQualityAction, uploadImportAction } from './actions';

type Query = { run?: string; step?: string; error?: string };

const Tiles = ({ tiles }: { tiles: Tile[] }) => (
  <div className="flex flex-wrap gap-3">
    {tiles.map((t) => <Card key={t.label}><strong>{t.n}</strong> <span>{t.label}</span></Card>)}
  </div>
);
const Table = ({ head, rows, more }: { head: string[]; rows: string[][]; more?: number }) => (
  <div className="max-h-96 overflow-auto">
    <table className="w-full text-sm">
      <thead><tr>{head.map((h) => <th key={h} className="whitespace-nowrap px-3 py-1 text-left">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="px-3 py-1">{c}</td>)}</tr>)}</tbody>
    </table>
    {more ? <p className="text-sm">{more} more</p> : null}
  </div>
);
const Hidden = ({ view, seen }: { view: ImportView; seen?: string }) => (
  <>
    <input type="hidden" name="kind" value={view.kind} />
    <input type="hidden" name="run" value={view.id} />
    {seen === undefined ? null : <input type="hidden" name="seen" value={seen} />}
  </>
);

/** Runs any registered import: File, Quality, Changes, Apply. The tenant-wide super admin only. */
export default async function ImportPage({ params, searchParams }: { params: Promise<{ kind: string }>; searchParams: Promise<Query> }) {
  const session = await getSession(), { kind } = await params, q = await searchParams;
  const spec = importSpec(kind);
  if (!spec) notFound();
  try { await requireImportSuper(session); }
  catch (e) { if (e instanceof ImportRefusal) notFound(); throw e; }
  let view: ImportView | null = null;
  let error = q.error?.slice(0, 300);
  try {
    const wanted = q.step === 'changes' || q.step === 'apply' ? q.step : 'quality';
    if (q.run) view = await viewImport(session, kind, q.run, wanted);
  } catch (e) {
    if (!(e instanceof ImportRefusal)) throw e;
    error = e.message;
  }
  const download = (what: string) =>
    `/performance/onehr/imports/${kind}/download?${new URLSearchParams({ what, ...(view ? { run: view.id } : {}) })}`;
  const q1 = view?.quality;
  return (
    <div className="space-y-4">
      <PageHeader title={spec.title} />
      <ErrorBanner message={error} />

      {!view ? (
        <Card>
          <p>File</p>
          <p className="text-sm">Columns: {spec.columns.map((c) => (c.required ? `${c.label} *` : c.label)).join(', ')}</p>
          <ul className="list-disc pl-5 text-sm">{spec.checks.map((c) => <li key={c}>{c}</li>)}</ul>
          <form action={uploadImportAction} className="space-y-3">
            <input type="hidden" name="kind" value={kind} />
            <Field label="CSV or XLSX file"><input type="file" name="file" accept=".csv,.xlsx" required className={inputCls} /></Field>
            <div className="flex justify-end gap-2">
              {isGradehGapKind(kind) ? <a href={download('missing')}>Who is missing</a> : null}
              <a href={download('template')}>Template</a>
              <Button type="submit">Check</Button>
            </div>
          </form>
        </Card>
      ) : null}

      {view?.step === 'quality' && q1 ? (
        <Card>
          <p>Quality: {view.filename}</p>
          <Tiles tiles={[{ n: q1.rows, label: 'rows' }, { n: q1.clean, label: 'clean' }, { n: q1.errorCount, label: "can't be imported" }]} />
          {view.blankRows ? <p className="text-sm">{view.blankRows} blank rows skipped.</p> : null}
          {q1.fix.map((f) => <p key={f.kind} className="text-sm">{f.kind}: {f.n}{f.rows.length ? ` (row ${f.rows.slice(0, 20).join(', ')})` : ''}</p>)}
          {view.errors.length ? (
            <Table head={['Row', 'Employee ID', 'Why']} rows={view.errors.map((e) => [String(e.row ?? ''), e.eid, e.why])} more={q1.errorCount - view.errors.length || undefined} />
          ) : null}
          {q1.look.map((l) => (
            <details key={l.key} className="fold">
              <summary>{l.n} {l.what}</summary>
              <p className="text-sm">{l.why}</p>
              <Table head={['Row', 'Employee ID', 'Detail']} rows={l.found.slice(0, 100).map((f) => [String(f.row ?? ''), f.eid, f.detail])} more={l.n - 100 > 0 ? l.n - 100 : undefined} />
            </details>
          ))}
          <form action={passQualityAction} className="flex items-center justify-end gap-2">
            <Hidden view={view} seen={q1.fingerprint} />
            <Link href={`/performance/onehr/imports/${kind}`}>Choose again</Link>
            {q1.errorCount || q1.look.length ? <a href={download('issues')}>Download</a> : null}
            {q1.look.length && !q1.errorCount ? <label><input type="checkbox" name="looked" value="1" required /> I&rsquo;ve looked at these</label> : null}
            {q1.errorCount ? <p className="text-sm">Fix these rows in your file and choose it again.</p> : <Button type="submit">Continue</Button>}
          </form>
        </Card>
      ) : null}

      {view?.step === 'changes' && view.changes ? (
        <Card>
          <p>Changes: {view.filename}</p>
          <Tiles tiles={view.changes.tiles} />
          {view.changes.sections.map((s) => <section key={s.title}><p>{s.title}</p><Table head={s.head} rows={s.rows} more={s.more} /></section>)}
          {/* The key redraws the answers when the saved ones change. */}
          <form key={JSON.stringify([view.decisions, view.reasons])} action={answerImportAction} className="space-y-3">
            <Hidden view={view} seen={view.changesFp} />
            {view.changes.decide.map((g) => (
              <section key={g.title} className="space-y-2">
                <p>{g.title}</p>
                {g.note ? <p className="text-sm">{g.note}</p> : null}
                {g.items.map((item) => (
                  <div key={item.key} className="flex flex-wrap items-center gap-3 text-sm">
                    {item.cells.map((c, i) => <span key={i}>{c}</span>)}
                    {g.info ? null : (
                      <select name={`d:${item.key}`} aria-label={item.cells.join(' ')} className={inputCls} defaultValue={view.decisions[item.key] ?? item.default ?? ''}>
                        <option value="">Choose</option>
                        {g.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    )}
                  </div>
                ))}
                {g.reason && !g.info ? (
                  <Field label={g.reason.label}>
                    <textarea name={`r:${g.reason.key}`} maxLength={g.reason.max} defaultValue={view.reasons[g.reason.key] ?? ''} className={inputCls} />
                  </Field>
                ) : null}
              </section>
            ))}
            {view.asked ? <p className="text-sm">{view.answered} of {view.asked} answered.</p> : null}
            <div className="flex justify-end gap-2">
              <a href={download('changes')}>Download</a>
              {view.asked ? <Button type="submit" variant="outline" name="to" value="save">Save</Button> : null}
              <Button type="submit" name="to" value="apply">Continue</Button>
            </div>
          </form>
        </Card>
      ) : null}

      {view?.step === 'apply' && view.final ? (
        <Card>
          <p>Apply: {view.filename}</p>
          <p className="text-sm">{view.final.lede}</p>
          <Tiles tiles={view.final.tiles} />
          <Table head={view.final.head} rows={view.final.rows} more={view.final.more} />
          <form action={applyImportAction} className="flex justify-end gap-2">
            <Hidden view={view} seen={view.changesFp} />
            <Link href={`/performance/onehr/imports/${kind}?run=${view.id}&step=changes`}>Back</Link>
            <a href={download('final')}>Download</a>
            <ConfirmSubmit title={spec.title} description={view.final.confirm} confirmLabel="Apply">Apply</ConfirmSubmit>
          </form>
        </Card>
      ) : null}

      {view?.step === 'done' && view.result ? (
        <Card>
          <p>{view.result.summary}</p>
          <ul className="list-disc pl-5 text-sm">{view.result.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          <div className="flex justify-end gap-2">
            <Link href={`/performance/onehr/imports/${kind}`}>Another file</Link>
            <Link href="/performance/onehr/imports/check">What OneHR still needs</Link>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
