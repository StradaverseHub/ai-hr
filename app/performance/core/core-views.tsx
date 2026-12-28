/**
 * Performance Core slice D — the three launch views as presentational server components.
 * They render ONLY what slice C's read service returns (`myKpis`, `myTeam`, `leaderView`):
 *  - The KPI lines as stored. No total row and no Total KPI score: OneHR's own record card (`_s27_card`, app.py:71360
 *    at cc994df2) shows the lines; its `nxt["total"]` is the sum of WEIGHTS, never a score, and the page never computes
 *    one (OneHR rule "the page never computes the Total KPI score"). The service's `kpiTotal` is not shown either.
 *  - A 2026 band only where the service's `history` carries it (slice B's `historyBandFor`); no history, no band column
 *    value. Past talent status has no field in any type here and is never shown (OneHR `test_past_talent`).
 *  - Leader: per seat reach, the unit counts OneHR's progress abilities give (hod/bu/cg/bg/gc.progress, "never a
 *    result"), and people's records only where the service returns them (hod/bu/bg.kpi_view, app.py:13677/13683/13697).
 * Layout: ai-hr's PageHeader with the one action (Download) on the right; the ADR-0152 theme comes from
 * app/performance/layout.tsx. Wording says Group People, never HR, in the reader's language (`performanceCore` messages);
 * what a person typed (KPI names, units, plans) stays as it is stored.
 */
import { useTranslations } from 'next-intl';
import { Button, PageHeader, SectionHeader, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import type { HistoryView, LeaderReach, MyKpisView, PersonView } from '@/packs/performance/onehr/core-read-service';
import type { KpiRecord } from '@/packs/performance/onehr/core-kpi-record';
import { refusalWords } from './refusal-words';

/** The `performanceCore` messages (messages/<locale>.json). Read once a screen and passed down, never once a row. */
type Words = ReturnType<typeof useTranslations>;
const useWords = (): Words => useTranslations('performanceCore');

const PLAN_PARTS = ['experience70', 'exposure20', 'education10'] as const;

const td = 'px-3 py-2 align-top';
const num = (n: number | null) => (n === null ? '' : String(n));

/** `Button asChild`, never the button's class helper: this is a server component and that helper lives in a client module. */
export function DownloadAction({ href, t }: { href: string; t: Words }) {
  return <Button asChild size="sm"><a href={href} download data-core-action="download">{t('download')}</a></Button>;
}

const LINE_COLUMNS = ['no', 'kpi', 'description', 'method', 'unit', 'weight', 'midYear', 'yearEnd'] as const;
/** OneHR's two methods in words; any other stored word as it is. */
const methodWords = (t: Words, method: string) => (method === 'more' || method === 'less' ? t(`methods.${method}`) : method);

/** The KPI lines as stored: no total row, no score. */
function KpiLinesTable({ record, t }: { record: KpiRecord; t: Words }) {
  return (
    <div className={tableWrapCls}>
      <table className="w-full text-sm" data-core-kpi-lines>
        <thead className={theadCls}>
          <tr>{LINE_COLUMNS.map((c) => <th key={c} className={`${thCls} whitespace-nowrap`}>{t(`lines.${c}`)}</th>)}</tr>
        </thead>
        <tbody className={tbodyCls}>
          {record.lines.map((l) => (
            <tr key={l.id} data-core-kpi-line>
              <td className={td}>{l.position}</td>
              <td className={td}>{l.kpiName}{l.buLevel && <span className="ml-2 text-xs text-muted-foreground">{t('lines.unitKpi')}</span>}{l.csfLabel && <span className="ml-2 text-xs text-muted-foreground">{l.csfLabel}</span>}</td>
              <td className={td}>{l.description ?? ''}</td>
              <td className={td}>{methodWords(t, l.method)}</td>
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

function PlanBlock({ record, t }: { record: KpiRecord; t: Words }) {
  const plan = record.plan;
  if (!plan) return null;
  return (
    <section className="space-y-2" data-core-plan>
      <SectionHeader title={t('plan')} />
      <dl className="grid gap-2 text-sm">
        {PLAN_PARTS.map((k) => plan[k] ? (<div key={k}><dt className="font-medium">{t(`planParts.${k}`)}</dt><dd className="text-muted-foreground">{plan[k]}</dd></div>) : null)}
      </dl>
    </section>
  );
}

/** A band per kind, only from the service's history (withheld = no entry = blank). */
const bandOf = (history: readonly HistoryView[], kind: HistoryView['kind']) => history.find((h) => h.kind === kind)?.band ?? '';

function HistoryBlock({ history, t }: { history: readonly HistoryView[]; t: Words }) {
  if (!history.length) return null;
  return (
    <section className="space-y-2" data-core-history>
      <SectionHeader title={t('yearEnd2026')} />
      <dl className="flex flex-wrap gap-6 text-sm">
        {history.map((h) => (<div key={h.kind} data-core-band={h.kind}><dt className="text-muted-foreground">{t(`kinds.${h.kind}`)}</dt><dd className="font-medium">{h.band}</dd></div>))}
      </dl>
    </section>
  );
}

export function MyKpisScreen({ view, downloadHref }: { view: MyKpisView; downloadHref: string }) {
  const t = useWords();
  return (
    <div className="w-full space-y-6">
      <PageHeader title={t('titles.myKpis')} actions={<DownloadAction href={downloadHref} t={t} />} />
      {view.record && view.record.lines.length ? <KpiLinesTable record={view.record} t={t} /> : <p className="text-sm text-muted-foreground">{t('noRecord')}</p>}
      {view.record && <PlanBlock record={view.record} t={t} />}
      <HistoryBlock history={view.history} t={t} />
    </div>
  );
}

/**
 * People with their status, bands only where the service returns them, and each record folded under its row. A list read
 * a page at a time says itself whether the band columns show (`showBands`), so they do not come and go between pages.
 */
export function PeopleTable({ people, showBands = people.some((p) => p.history.length > 0) }: { people: readonly PersonView[]; showBands?: boolean }) {
  const t = useWords();
  if (!people.length) return <p className="text-sm text-muted-foreground">{t('noPeople')}</p>;
  const columns = ['people.employeeId', 'people.name', 'people.department', 'people.kpis', 'people.plan', ...(showBands ? ['kinds.pm', 'kinds.pot'] : [])];
  const status = (set: boolean) => t(set ? 'people.set' : 'people.notSet');
  return (
    <div className={tableWrapCls}>
      <table className="w-full text-sm" data-core-people>
        <thead className={theadCls}>
          <tr>
            {columns.map((c) => <th key={c} className={`${thCls} whitespace-nowrap`}>{t(c)}</th>)}
          </tr>
        </thead>
        <tbody className={tbodyCls}>
          {people.map((p) => (
            <tr key={p.employmentId} data-core-person={p.employmentId}>
              <td className={td}>{p.employeeNo}</td>
              <td className={td}>
                {p.record && p.record.lines.length ? (
                  <details className="fold"><summary className="cursor-pointer">{p.name}</summary><div className="mt-2 space-y-3"><KpiLinesTable record={p.record} t={t} /><PlanBlock record={p.record} t={t} /></div></details>
                ) : p.name}
              </td>
              <td className={td}>{p.department ?? ''}</td>
              <td className={td}>{status(p.hasRecord)}</td>
              <td className={td}>{status(p.hasPlan)}</td>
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
  const t = useWords();
  return (
    <div className="w-full space-y-6">
      <PageHeader title={t('titles.team')} actions={<DownloadAction href={downloadHref} t={t} />} />
      <PeopleTable people={people} />
    </div>
  );
}

const UNIT_COLUMNS = ['group', 'company', 'department', 'people', 'withKpis', 'withPlan'] as const;

export function LeaderScreen({ reaches }: { reaches: readonly LeaderReach[] }) {
  const t = useWords();
  return (
    <div className="w-full space-y-6">
      <PageHeader title={t('titles.leader')} />
      {reaches.map((r) => (
        <section key={r.reach} className="space-y-3" data-core-reach={r.reach}>
          <SectionHeader title={t(`reach.${r.reach}`)} count={r.units.length} />
          {r.units.length ? (
            <div className={tableWrapCls}>
              <table className="w-full text-sm" data-core-units>
                <thead className={theadCls}><tr>{UNIT_COLUMNS.map((c) => <th key={c} className={`${thCls} whitespace-nowrap`}>{t(`units.${c}`)}</th>)}</tr></thead>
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
          ) : <p className="text-sm text-muted-foreground">{t('noPeople')}</p>}
          {r.people.some((p) => p.record || p.history.length) && <PeopleTable people={r.people} />}
        </section>
      ))}
    </div>
  );
}

/** A refusal from the service, in the reader's language (e.g. My team before the viewer leads anyone). */
export function CoreRefusal({ screen, message }: { screen: 'myKpis' | 'team' | 'leader' | 'list'; message: string }) {
  const t = useWords();
  return (
    <div className="w-full space-y-6">
      <PageHeader title={t(`titles.${screen}`)} />
      <p className="text-sm text-muted-foreground" data-core-refusal>{refusalWords(t, message)}</p>
    </div>
  );
}
