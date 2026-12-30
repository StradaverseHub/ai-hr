import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { getKpiTargets, type KpiStage } from '@/packs/performance/onehr/kpi-admin-service';
import { Button, Card, PageHeader, inputCls } from '@/components/ui';
import { PerformanceAdminShell } from '../../onehr/admin-shell';

type Query = { q?: string; company?: string; show?: string; person?: string; page?: string };
const STAGES: Record<KpiStage, string> = { none: 'None', no_mod: 'No moderator', ready: 'Ready' };
const DOTS: Record<KpiStage, string> = { none: 'bg-red-600', no_mod: 'bg-amber-500', ready: 'bg-green-600' };
const PER_PAGE = 50;

export default async function KpiTargetsPage({ params, searchParams }: { params: Promise<{ cycleId: string }>; searchParams: Promise<Query> }) {
  const session = await requireOnehrAdminAccess(), { cycleId } = await params, query = await searchParams;
  const data = await getKpiTargets(session, cycleId);
  if (!data) notFound();
  const base = `/performance/${cycleId}/kpi-targets`;
  const person = data.people.find((p) => p.reviewId === query.person);
  if (query.person && !person) notFound();
  const show = query.show ?? 'not_done', needle = (query.q ?? '').trim().toLowerCase();
  const scoped = data.people.filter((p) => (!query.company || p.company === query.company)
    && (!needle || `${p.name} ${p.code ?? ''}`.toLowerCase().includes(needle)));
  const matches = (p: (typeof scoped)[number], key: string) => key === 'everyone' || (key === 'not_done' ? p.stage !== 'ready' : p.stage === key);
  const rows = scoped.filter((p) => matches(p, show));
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1));
  const href = (change: Query) => {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries({ q: query.q, company: query.company, show: query.show, ...change })) if (value) next.set(key, value);
    return `${base}?${next}`;
  };
  const companies = [...new Set(data.people.flatMap((p) => (p.company ? [p.company] : [])))].sort();
  const chips = [['not_done', 'Not done'], ['everyone', 'Everyone'], ...Object.entries(STAGES)] as [string, string][];
  return (
    <PerformanceAdminShell cycleId={cycleId} cycleName={data.cycleName} section="performance" tab="run" page="kpiTargets">
      <div className="mx-auto max-w-[1280px] space-y-4">
        <PageHeader title="KPI targets" description={data.cycleName} />
        {person ? (
          <Card className="overflow-hidden">
            <div className="flex items-start justify-between gap-4 border-b border-border p-4">
              <div>
                <p className="font-semibold">{person.name}</p>
                <p className="text-xs text-muted-foreground">{[person.code, person.company, person.manager].filter(Boolean).join(' · ')}</p>
              </div>
              <Link href={href({})} className="text-sm text-primary">Back</Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted/40"><tr>{['KPI', 'Weight', 'Unit', 'Method', 'Scale'].map((head) => <th key={head} className="whitespace-nowrap p-3">{head}</th>)}</tr></thead>
                <tbody className="divide-y divide-border">
                  {person.lines.map((line) => (
                    <tr key={line.id}>
                      <td className="p-3"><p className="font-medium">{line.title}</p><p className="text-xs text-muted-foreground">{line.description}</p></td>
                      <td className="p-3 tabular-nums">{line.weightBp / 100}%</td>
                      <td className="p-3">{line.unit || '—'}</td>
                      <td className="p-3">{line.scoring.method || '—'}</td>
                      <td className="p-3 tabular-nums">
                        {line.scoring.mechanism === 'A'
                          ? line.scoring.rates.map((rate, index) => `Rate ${index + 1}: ${rate ?? '—'}`).join(' · ')
                          : `Threshold ${line.scoring.threshold ?? '—'} · Target ${line.scoring.target ?? '—'} · Excellence ${line.scoring.excellence ?? '—'}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!person.lines.length && <p className="p-6 text-sm text-muted-foreground">No KPIs set yet.</p>}
          </Card>
        ) : (
          <>
            <nav className="flex flex-wrap gap-2" aria-label="Status">
              {chips.map(([key, label]) => (
                <Link key={key} href={href({ show: key })} aria-current={show === key ? 'true' : undefined}
                  className={`rounded-full border border-border px-3 py-1 text-sm ${show === key ? 'bg-primary text-primary-foreground' : ''}`}>
                  {label} {scoped.filter((p) => matches(p, key)).length}
                </Link>
              ))}
            </nav>
            <form method="get" className="flex flex-wrap items-center gap-3">
              <input type="hidden" name="show" value={show} />
              <input name="q" defaultValue={query.q ?? ''} placeholder="Search by name or Employee ID" className={inputCls} />
              <select name="company" defaultValue={query.company ?? ''} className={inputCls}>
                <option value="">All units</option>
                {companies.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
              <Button type="submit" variant="secondary">Search</Button>
              <span className="text-sm text-muted-foreground">{rows.length.toLocaleString('en-GB')} {rows.length === 1 ? 'person' : 'people'}</span>
            </form>
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted/40"><tr>{['Person', 'Line manager', 'KPI lines', 'Weight', 'Status'].map((head) => <th key={head} className="whitespace-nowrap p-3">{head}</th>)}</tr></thead>
                  <tbody className="divide-y divide-border">
                    {rows.slice((page - 1) * PER_PAGE, page * PER_PAGE).map((p) => (
                      <tr key={p.reviewId}>
                        <td className="p-3">
                          <Link href={href({ person: p.reviewId })} className="font-semibold text-primary">{p.name}</Link>
                          <p className="text-xs text-muted-foreground">{[p.code, p.company].filter(Boolean).join(' · ')}</p>
                        </td>
                        <td className="p-3">{p.manager ?? '—'}</td>
                        <td className="p-3 tabular-nums">{p.lines.length}</td>
                        <td className="p-3 tabular-nums">{p.lines.length ? `${p.weight}%` : '—'}</td>
                        <td className="whitespace-nowrap p-3"><span className={`mr-2 inline-block size-2 rounded-full ${DOTS[p.stage]}`} /><b>{STAGES[p.stage]}</b></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!rows.length && <p className="p-6 text-sm text-muted-foreground">Nobody matches the filters.</p>}
              {pages > 1 && (
                <nav className="flex justify-between border-t border-border p-4 text-sm" aria-label="Pages">
                  {page > 1 ? <Link href={href({ page: String(page - 1) })}>Previous</Link> : <span />}
                  <span className="text-muted-foreground">Page {page} of {pages}</span>
                  {page < pages ? <Link href={href({ page: String(page + 1) })}>Next</Link> : <span />}
                </nav>
              )}
            </Card>
          </>
        )}
      </div>
    </PerformanceAdminShell>
  );
}
