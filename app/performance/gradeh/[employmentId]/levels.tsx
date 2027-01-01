import { getTranslations } from 'next-intl/server';
import { Card, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { gradehLevelsAction } from '../results/actions';

/** What each level set for this person, and the band that stands now. */
export async function GradehLevels({ employmentId }: { employmentId: string }) {
  const v = await gradehLevelsAction(employmentId), t = await getTranslations('gradehResults');
  if (!v) return null;
  const now = (x: 'perf' | 'pot') => (v.now[x] ? t('at', { band: v.now[x], level: v.at[x] ?? 'final' }) : null);
  const rows = [
    ['lm', v.lm.perf, v.lm.pot], ['hod', v.hod.perf, v.hod.pot], ['bu', v.bu.perf, v.bu.pot],
    ['now', now('perf'), now('pot')], ['finalLevel', v.final.perf, v.final.pot],
  ] as const;
  return (
    <Card className="space-y-3 p-5">
      <h2 className="text-base font-semibold">{t('bands')}</h2>
      <div className={tableWrapCls}>
        <table className="w-full text-sm">
          <thead className={theadCls}><tr>{(['level', 'perf', 'pot'] as const).map((c) => <th key={c} className={thCls}>{t(c)}</th>)}</tr></thead>
          <tbody className={tbodyCls}>
            {rows.map(([level, perf, pot]) => (
              <tr key={level}>
                <td className="px-3 py-2">{t(level)}</td>
                <td className="px-3 py-2">{perf ?? t('notYet')}</td>
                <td className="px-3 py-2">{pot ?? t('notYet')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
