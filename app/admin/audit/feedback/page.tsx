import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ExportDownloadLink } from '@/components/export-download-link';
import { SearchIn } from '@/components/search-in';
import { Card, Field, PageHeader, SectionHeader, btnGhost, btnPrimary, inputCls, tableAmountCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { requireAdmin } from '@/lib/authz';
import { readSearchField } from '@/lib/people-search';
import { reviewFeedbackPersonas } from '@/packs/performance/onehr/journey-feedback-model';
import { feedbackReport, feedbackStats, searchFeedback } from '@/packs/performance/onehr/journey-feedback-report';
import { peopleSearchExtras } from '@/packs/performance/onehr/people-find-service';

const LINES_SHOWN = 500;
const when = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default async function FeedbackPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireAdmin();
  const params = await searchParams;
  const field = readSearchField(params.in, peopleSearchExtras), q = params.q ?? '';
  const report = await feedbackReport(s, { cycle: params.cycle, persona: params.persona, group: params.group });
  if (!report) notFound();
  const t = await getTranslations('admin.audit.feedback');
  const ts = await getTranslations('onehr.peopleSearch');
  const faces = await getTranslations('onehrFeedback.faces');
  const face = (n: number) => faces(String(n) as '1' | '2' | '3' | '4' | '5');
  const { cycle, persona, group, rows, inGroup, every } = report;

  const query = new URLSearchParams(Object.entries({ cycle: cycle?.id, persona, group, q, in: q ? field : '' }).filter((e): e is [string, string] => !!e[1])).toString();
  const groups = [...new Set(every.map((r) => r.businessGroup).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const inPersona = every.filter((r) => !persona || r.persona === persona);
  const total = feedbackStats(rows);
  const percent = (n: number, of: number) => (of ? Math.round((100 * n) / of) : 0);
  const tiles = [
    { label: t('asked'), value: total.asked.toLocaleString('en-MY'), sub: t('askedSub') },
    { label: t('answered'), value: total.answered.toLocaleString('en-MY'), sub: total.asked ? t('answeredSub', { percent: percent(total.answered, total.asked) }) : t('nobody') },
    { label: t('average'), value: total.average === null ? '–' : `${total.average.toFixed(1)} / 5`, sub: persona ? t(`persona_${persona}`) : t('everyPersona') },
    { label: t('written'), value: total.written.toLocaleString('en-MY'), sub: total.answered ? t('writtenSub', { percent: percent(total.written, total.answered) }) : t('noneYet') },
  ];
  const written = rows.filter((r) => r.comment);
  const lines = q.trim() ? searchFeedback(written, q, field) : written;

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} description={cycle ? `${cycle.name}. ${t('description')}` : t('description')} back={{ href: '/admin/audit', label: t('back') }}
        actions={report.isSuper ? <Link href="/admin/audit/feedback/where" className={btnGhost}>{t('where.link')}</Link> : undefined} />
      <Card>
        <form method="get" className="grid gap-3 p-4 sm:grid-cols-3">
          <Field label={t('cycle')}>
            <select name="cycle" defaultValue={cycle?.id ?? ''} className={inputCls}>
              {report.cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label={t('persona')}>
            <select name="persona" defaultValue={persona ?? ''} className={inputCls}>
              <option value="">{t('all')}</option>
              {reviewFeedbackPersonas.map((p) => <option key={p} value={p}>{`${t(`persona_${p}`)} (${inGroup.filter((r) => r.persona === p).length})`}</option>)}
            </select>
          </Field>
          <Field label={t('group')}>
            <select name="group" defaultValue={group} className={inputCls}>
              <option value="">{t('all')}</option>
              {groups.map((g) => <option key={g} value={g}>{`${g} (${inPersona.filter((r) => r.businessGroup === g).length})`}</option>)}
            </select>
          </Field>
          <div className="sm:col-span-3">
            <SearchIn fields={peopleSearchExtras} defaultField={field} defaultQuery={q} label={ts('searchPeople')} />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-3">
            <ExportDownloadLink href={`/admin/audit/feedback/export${query ? `?${query}` : ''}`} className={btnGhost}>{t('excel')}</ExportDownloadLink>
            <button type="submit" className={btnPrimary}>{t('apply')}</button>
          </div>
        </form>
      </Card>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <Card key={tile.label}>
            <div className="p-4">
              <dt className="text-sm text-muted-foreground">{tile.label}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{tile.value}</dd>
              <dd className="text-sm text-muted-foreground">{tile.sub}</dd>
            </div>
          </Card>
        ))}
      </dl>
      <section className="space-y-3">
        <SectionHeader title={t('byPersona')} />
        <div className={tableWrapCls}>
          <table className="w-full text-sm">
            <thead className={theadCls}>
              <tr>
                <th className={thCls}>{t('persona')}</th>
                {(['asked', 'answered', 'average'] as const).map((k) => <th key={k} className={`${thCls} text-right`}>{t(k)}</th>)}
                {[1, 2, 3, 4, 5].map((n) => <th key={n} className={`${thCls} text-right whitespace-nowrap`}>{face(n)}</th>)}
                <th className={`${thCls} text-right`}>{t('written')}</th>
              </tr>
            </thead>
            <tbody className={tbodyCls}>
              {reviewFeedbackPersonas.map((p) => {
                const st = feedbackStats(inGroup.filter((r) => r.persona === p));
                return (
                  <tr key={p}>
                    <td className="px-3 py-2">{t(`persona_${p}`)}</td>
                    <td className={`px-3 py-2 ${tableAmountCls}`}>{st.asked}</td>
                    <td className={`px-3 py-2 whitespace-nowrap ${tableAmountCls}`}>{`${st.answered} · ${percent(st.answered, st.asked)}%`}</td>
                    <td className={`px-3 py-2 ${tableAmountCls}`}>{st.average === null ? '–' : st.average.toFixed(1)}</td>
                    {st.dist.map((n, i) => <td key={i} className={`px-3 py-2 ${tableAmountCls}`}>{n}</td>)}
                    <td className={`px-3 py-2 ${tableAmountCls}`}>{st.written}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <section className="space-y-3">
        <SectionHeader title={`${t('lines')} (${lines.length.toLocaleString('en-MY')})`} />
        {lines.length === 0 ? <p className="text-sm text-muted-foreground">{q.trim() ? t('noMatch') : persona || group ? t('noLinesChoice') : t('noLines')}</p> : (
          <div className={`${tableWrapCls} max-h-[32rem] overflow-y-auto`}>
            <table className="w-full text-sm">
              <thead className={theadCls}>
                <tr>{(['when', 'persona', 'face', 'wrote', 'unit', 'person'] as const).map((k) => <th key={k} className={thCls}>{t(k)}</th>)}</tr>
              </thead>
              <tbody className={tbodyCls}>
                {lines.slice(0, LINES_SHOWN).map((r, i) => (
                  <tr key={i} className="align-top">
                    <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{when.format(r.commentedAt ?? r.askedAt)}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{t(`persona_${r.persona}`)}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{r.rating ? face(r.rating) : '–'}</td>
                    <td className="min-w-64 px-3 py-2">{r.comment}</td>
                    <td className="px-3 py-2">
                      <span className="block">{r.businessGroup || '–'}</span>
                      <span className="block text-muted-foreground">{r.company}</span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="block font-medium">{r.name}</span>
                      <span className="block text-muted-foreground">{[r.jobTitle, r.department].filter(Boolean).join(' · ')}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {lines.length > LINES_SHOWN && <p className="text-sm text-muted-foreground">{t('newest', { shown: LINES_SHOWN, total: lines.length })}</p>}
      </section>
    </div>
  );
}
