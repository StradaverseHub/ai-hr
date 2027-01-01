import { getTranslations } from 'next-intl/server';
import Link from '@/components/intent-link';
import { Button, Card, Field, PageHeader, inputCls } from '@/components/ui';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { SETUP_APPLIES, SETUP_AREAS, setupMatches } from '@/packs/performance/onehr/setup-model';
import { readSetup } from '@/packs/performance/onehr/setup-service';
import { AdminPageLinks } from '../admin-page-links';

/** Every setting in one table. It reads only: a setting is changed on its own page, by that page's writer. */
export default async function SetupPage({ searchParams }: { searchParams: Promise<{ q?: string; area?: string; applies?: string }> }) {
  const session = await requireOnehrAdminAccess();
  const { q = '', area = '', applies = '' } = await searchParams;
  const t = await getTranslations('onehrSetup');
  const { rows, cycleName } = await readSetup(session);
  const worded = rows.map((row) => ({
    ...row,
    name: t(`rows.${row.key}.name`),
    tip: t(`rows.${row.key}.tip`),
    areaName: t(`areas.${row.area}`),
    appliesName: t(`appliesTo.${row.applies}`),
    value: row.now.map((n) => t(`now.${n.say}`, n.values)).join(' · '),
  }));
  const shown = worded.filter((r) => (!area || r.area === area) && (!applies || r.applies === applies)
    && setupMatches(q.slice(0, 100), r.name, r.areaName, r.appliesName, r.value, r.tip));
  return (
    <div className="space-y-4">
      <PageHeader title={t('title')} description={cycleName ? t('cycle', { name: cycleName }) : t('noCycle')} />
      {!worded.length ? <Card className="p-5"><p>{t('nothing')}</p></Card> : <>
        <Card className="p-5">
          <form className="flex flex-wrap items-end justify-end gap-3">
            <div className="min-w-52 flex-1"><Field label={t('search')}><input className={inputCls} type="search" name="q" defaultValue={q} maxLength={100} /></Field></div>
            <Field label={t('area')}><select className={inputCls} name="area" defaultValue={area}>
              <option value="">{t('all')}</option>
              {SETUP_AREAS.filter((a) => worded.some((r) => r.area === a)).map((a) => <option key={a} value={a}>{t(`areas.${a}`)}</option>)}
            </select></Field>
            <Field label={t('applies')}><select className={inputCls} name="applies" defaultValue={applies}>
              <option value="">{t('all')}</option>
              {SETUP_APPLIES.filter((a) => worded.some((r) => r.applies === a)).map((a) => <option key={a} value={a}>{t(`appliesTo.${a}`)}</option>)}
            </select></Field>
            <Button type="submit">{t('apply')}</Button>
          </form>
        </Card>
        <Card className="overflow-x-auto p-5">
          {!shown.length ? <p>{t('noMatch')}</p> : <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-border">
              {(['setting', 'current', 'applies'] as const).map((h) => <th key={h} className="whitespace-nowrap py-2 pe-4 font-medium">{t(h)}</th>)}
            </tr></thead>
            <tbody>{shown.map((r) => <tr key={r.key} className="border-b border-border align-top last:border-0">
              <td className="py-3 pe-4">
                {r.href ? <Link className="font-medium text-primary" href={r.href} title={r.tip}>{r.name}</Link> : <span className="font-medium" title={r.tip}>{r.name}</span>}
                <p className="text-muted-foreground">{r.areaName}</p>
              </td>
              <td className="py-3 pe-4">{r.value}</td>
              <td className="py-3">{r.appliesName}</td>
            </tr>)}</tbody>
          </table>}
        </Card>
      </>}
      <AdminPageLinks session={session} />
    </div>
  );
}
