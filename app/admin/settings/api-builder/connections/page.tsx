import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, btnPrimary, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { listConnections } from '@/core/api-builder/connections';
import { ApiBuilderFrame, formatWhen } from '../frame';
import { scopedSession } from '@/lib/scope';
import { apiBuilderGate } from '../gate';

/**
 * Board 4972accf — the Connections tab: each saved receiving system (address, receiver, sign-in method) the person may
 * see, newest change first. One connection serves several API actions, so a changed password is entered once.
 * Archived connections are listed last and greyed. Reads: the reach and company names, the connections.
 */
export default async function ApiConnectionsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { s } = await scopedSession();
  const page = await apiBuilderGate(s);
  const t = await getTranslations('apiBuilder'), locale = await getLocale();
  const { error } = await searchParams;
  const rows = await listConnections(s, { includeArchived: true });
  const ordered = [...rows.filter(row => !row.archived), ...rows.filter(row => row.archived)];
  return (
    <ApiBuilderFrame tab="connections" error={error}
      actions={page.abilities.manage ? <Link href="/admin/settings/api-builder/connections/new" className={btnPrimary}>{t('connection.new')}</Link> : undefined}>
      {ordered.length === 0 ? <Card className="p-6 text-sm text-muted-foreground">{t(page.abilities.manage ? 'connection.emptyManage' : 'connection.empty')}</Card> : (
        <div className={tableWrapCls}>
          <table className="w-full text-sm">
            <thead className={theadCls}><tr>
              <th className={thCls}>{t('connection.name')}</th><th className={thCls}>{t('connection.receiverName')}</th>
              <th className={thCls}>{t('connection.baseUrl')}</th><th className={thCls}>{t('connection.signIn')}</th><th className={thCls}>{t('actions.updated')}</th>
            </tr></thead>
            <tbody className={tbodyCls}>
              {ordered.map(row => (
                <tr key={row.id} className={row.archived ? 'text-muted-foreground' : undefined}>
                  <td className="px-3 py-2"><Link href={`/admin/settings/api-builder/connections/${row.id}`} className="font-medium text-primary hover:underline">{row.name}</Link>{row.archived && <span className="ml-2 text-xs">{t('connection.archived')}</span>}</td>
                  <td className="px-3 py-2">{row.currentVersion.receiverName} ({row.currentVersion.receiverCountry})</td>
                  <td className="break-all px-3 py-2 font-mono text-xs">{row.currentVersion.baseUrl}</td>
                  <td className="px-3 py-2">{t(`signIn.${row.currentVersion.signIn.kind}`)}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatWhen(locale, row.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </ApiBuilderFrame>
  );
}
