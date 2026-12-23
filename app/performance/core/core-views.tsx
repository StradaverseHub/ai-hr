/**
 * Performance Core slice D — the three launch views as presentational server components (re-scope §1 items 1-3).
 * They render ONLY what slice C's read service returns (`myKpis`, `myTeam`, `leaderView`):
 *  - The KPI lines as stored. No total row and no Total KPI score: OneHR's own record card (`_s27_card`, app.py:71360
 *    at cc994df2) shows the lines; its `nxt["total"]` is the sum of WEIGHTS, never a score, and the page never computes
 *    one (OneHR CLAUDE.md "the page never computes the Total KPI score"). The service's `kpiTotal` is not shown either.
 *  - A 2026 band only where the service's `history` carries it (slice B's `historyBandFor`); no history, no band column
 *    value. Past talent status has no field in any type here and is never shown (OneHR `test_past_talent`).
 *  - Leader: per seat reach, the unit counts OneHR's progress abilities give (hod/bu/cg/bg/gc.progress, "never a
 *    result"), and people's records only where the service returns them (hod/bu/bg.kpi_view, app.py:13677/13683/13697).
 * Layout: ai-hr's PageHeader with the one action (Download) on the right; the ADR-0152 theme comes from
 * app/performance/layout.tsx. Wording says Group People, never HR.
 */
import { Button, PageHeader, SectionHeader, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import type { HistoryView, LeaderReach, MyKpisView, PersonView } from '@/packs/performance/onehr/core-read-service';
import type { KpiRecord } from '@/packs/performance/onehr/core-kpi-record';
import type { CoreScope } from '@/packs/performance/onehr/core-permissions';

export const CORE_VIEW_LABELS = {
  myKpisTitle: 'My KPIs 2027',
  myTeamTitle: 'My team',
  leaderTitle: 'Leader',
  download: 'Download',
  noRecord: 'No 2027 KPIs yet. Your line manager or Group People sets them.',
  noPeople: 'No one to show yet.',
  plan: 'Development plan',
  history: '2026 Year-End',
  kinds: { pm: 'Performance', pot: 'Potential' },
  planParts: [['experience70', '70% Experience'], ['exposure20', '20% Exposure'], ['education10', '10% Education']] as const,
  reach: {
    self: 'Me', reports: 'My team', department: 'Department', calibration_group: 'Calibration group',
    unit: 'Business unit', business_group: 'Business group', tenant: 'Group',
  } satisfies Record<CoreScope, string>,
} as const;
const L = CORE_VIEW_LABELS;

const td = 'px-3 py-2 align-top';
const num = (n: number | null) => (n === null ? '' : String(n));

/** `Button asChild`, never `buttonVariants()`: this is a server component and that helper lives in a client module. */
function DownloadAction({ href }: { href: string }) {
  return <Button asChild size="sm"><a href={href} download data-core-action="download">{L.download}</a></Button>;
}

/** The KPI lines as stored: no total row, no score. */
export function KpiLinesTable({ record }: { record: KpiRecord }) {
  return (
    <div className={tableWrapCls}>
      <table className="w-full text-sm" data-core-kpi-lines>
        <thead className={theadCls}>
          <tr>{['No.', 'KPI', 'Description', 'Method', 'Unit', 'Weight %', 'Mid-Year', 'Year-End'].map((h) => <th key={h} className={`${thCls} whitespace-nowrap`}>{h}</th>)}</tr>
        </thead>
        <tbody className={tbodyCls}>
          {record.lines.map((l) => (
            <tr key={l.id} data-core-kpi-line>
              <td className={td}>{l.position}</td>
              <td className={td}>{l.kpiName}{l.buLevel && <span className="ml-2 text-xs text-muted-foreground">BU</span>}{l.csfLabel && <span className="ml-2 text-xs text-muted-foreground">{l.csfLabel}</span>}</td>
              <td className={td}>{l.description ?? ''}</td>
              <td className={td}>{l.method}</td>
              <td className={td}>{l.unit ?? ''}</td>
              <td className={td}>{l.weight}</td>
              <td className={td}>{num(l.midYearTarget)}</td>
              <td className={td}>{num(l.yearEndTarget)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PlanBlock({ record }: { record: KpiRecord }) {
  const plan = record.plan;
  if (!plan) return null;
  return (
    <section className="space-y-2" data-core-plan>
      <SectionHeader title={L.plan} />
      <dl className="grid gap-2 text-sm">
        {L.planParts.map(([k, label]) => plan[k] ? (<div key={k}><dt className="font-medium">{label}</dt><dd className="text-muted-foreground">{plan[k]}</dd></div>) : null)}
      </dl>
    </section>
  );
}

/** A band per kind, only from the service's history (withheld = no entry = blank). */
const bandOf = (history: readonly HistoryView[], kind: HistoryView['kind']) => history.find((h) => h.kind === kind)?.band ?? '';

function HistoryBlock({ history }: { history: readonly HistoryView[] }) {
  if (!history.length) return null;
  return (
    <section className="space-y-2" data-core-history>
      <SectionHeader title={L.history} />
      <dl className="flex flex-wrap gap-6 text-sm">
        {history.map((h) => (<div key={h.kind} data-core-band={h.kind}><dt className="text-muted-foreground">{L.kinds[h.kind]}</dt><dd className="font-medium">{h.band}</dd></div>))}
      </dl>
    </section>
  );
}

export function MyKpisScreen({ view, downloadHref }: { view: MyKpisView; downloadHref: string }) {
  return (
    <div className="w-full space-y-6">
      <PageHeader title={L.myKpisTitle} actions={<DownloadAction href={downloadHref} />} />
      {view.record && view.record.lines.length ? <KpiLinesTable record={view.record} /> : <p className="text-sm text-muted-foreground">{L.noRecord}</p>}
      {view.record && <PlanBlock record={view.record} />}
      <HistoryBlock history={view.history} />
    </div>
  );
}

/** People with their status, bands only where the service returns them, and each record folded under its row. */
export function PeopleTable({ people }: { people: readonly PersonView[] }) {
  if (!people.length) return <p className="text-sm text-muted-foreground">{L.noPeople}</p>;
  const showBands = people.some((p) => p.history.length > 0);
  return (
    <div className={tableWrapCls}>
      <table className="w-full text-sm" data-core-people>
        <thead className={theadCls}>
          <tr>
            {['Employee ID', 'Name', 'Department', 'KPIs', 'Plan', ...(showBands ? [L.kinds.pm, L.kinds.pot] : [])].map((h) => <th key={h} className={`${thCls} whitespace-nowrap`}>{h}</th>)}
          </tr>
        </thead>
        <tbody className={tbodyCls}>
          {people.map((p) => (
            <tr key={p.employmentId} data-core-person={p.employmentId}>
              <td className={td}>{p.employeeNo}</td>
              <td className={td}>
                {p.record && p.record.lines.length ? (
                  <details className="fold"><summary className="cursor-pointer">{p.name}</summary><div className="mt-2 space-y-3"><KpiLinesTable record={p.record} /><PlanBlock record={p.record} /></div></details>
                ) : p.name}
              </td>
              <td className={td}>{p.department ?? ''}</td>
              <td className={td}>{p.hasRecord ? 'Set' : 'Not set'}</td>
              <td className={td}>{p.hasPlan ? 'Set' : 'Not set'}</td>
              {showBands && <td className={td}>{bandOf(p.history, 'pm')}</td>}
              {showBands && <td className={td}>{bandOf(p.history, 'pot')}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MyTeamScreen({ people, downloadHref }: { people: readonly PersonView[]; downloadHref: string }) {
  return (
    <div className="w-full space-y-6">
      <PageHeader title={L.myTeamTitle} actions={<DownloadAction href={downloadHref} />} />
      <PeopleTable people={people} />
    </div>
  );
}

export function LeaderScreen({ reaches }: { reaches: readonly LeaderReach[] }) {
  return (
    <div className="w-full space-y-6">
      <PageHeader title={L.leaderTitle} />
      {reaches.map((r) => (
        <section key={r.reach} className="space-y-3" data-core-reach={r.reach}>
          <SectionHeader title={L.reach[r.reach]} count={r.units.length} />
          {r.units.length ? (
            <div className={tableWrapCls}>
              <table className="w-full text-sm" data-core-units>
                <thead className={theadCls}><tr>{['Business group', 'Company', 'Department', 'People', 'With KPIs', 'With plan'].map((h) => <th key={h} className={`${thCls} whitespace-nowrap`}>{h}</th>)}</tr></thead>
                <tbody className={tbodyCls}>
                  {r.units.map((u) => (
                    <tr key={JSON.stringify([u.businessGroup, u.company, u.department])} data-core-unit>
                      <td className={td}>{u.businessGroup ?? ''}</td><td className={td}>{u.company ?? ''}</td><td className={td}>{u.department ?? ''}</td>
                      <td className={td}>{u.people}</td><td className={td}>{u.withRecord}</td><td className={td}>{u.withPlan}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-sm text-muted-foreground">{L.noPeople}</p>}
          {r.people.some((p) => p.record || p.history.length) && <PeopleTable people={r.people} />}
        </section>
      ))}
    </div>
  );
}

/** A refusal from the service, in its own words (e.g. My team before the viewer leads anyone). */
export function CoreRefusal({ title, message }: { title: string; message: string }) {
  return (
    <div className="w-full space-y-6">
      <PageHeader title={title} />
      <p className="text-sm text-muted-foreground" data-core-refusal>{message}</p>
    </div>
  );
}
