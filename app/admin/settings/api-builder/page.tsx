import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, StatusBadge, btnPrimary, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { listActions } from '@/core/api-builder/actions';
import { listPendingApprovals } from '@/core/api-builder/approval';
import { apiBuilderPeople } from '@/core/api-builder/screens';
import { ApiBuilderFrame, formatWhen } from './frame';
import { scopedSession } from '@/lib/scope';
import { apiBuilderGate } from './gate';
import { apiActionStatus } from './labels';

/**
 * Board 4972accf (API Builder, stage 1) — SETTINGS > API BUILDER, the API actions tab: every action the person may see
 * (row security keeps it to actions whose every company they hold "View API actions" in), with its connection, its
 * status and when it last changed, and, for an approver, the requests waiting for them. "New API action" shows for a
 * person who may manage somewhere. Reads: the reach and company names, the actions, the waiting requests (approvers
 * only), and the requesters' names.
 */
const STATUS_TONE = { approved: 'active', changed: 'active_serving_notice', pending: 'probation', draft: 'draft', paused: 'resigned' } as const;

export default async function ApiBuilderActionsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { s } = await scopedSession();
  const page = await apiBuilderGate(s);
  const t = await getTranslations('apiBuilder'), locale = await getLocale();
  const { error } = await searchParams;
  const actions = await listActions(s);
  const waiting = page.abilities.approve ? (await listPendingApprovals(s)).filter(row => row.requestedBy !== s.userId && row.versionAuthor !== s.userId) : [];
  const people = await apiBuilderPeople(s, waiting.map(row => row.requestedBy));
  return (
    <ApiBuilderFrame tab="actions" error={error}
      actions={page.abilities.manage ? <Link href="/admin/settings/api-builder/new" className={btnPrimary}>{t('actions.new')}</Link> : undefined}>
      {waiting.length > 0 && (
        <Card className="space-y-3 p-4" aria-labelledby="api-waiting">
          <h2 id="api-waiting" className="text-base font-semibold">{t('approval.waitingTitle', { count: waiting.length })}</h2>
          <ul className="divide-y divide-border text-sm">
            {waiting.map(row => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/admin/settings/api-builder/${row.actionId}`} className="font-medium text-primary hover:underline">{row.actionName}</Link>
                <span className="text-muted-foreground">{t('approval.requestedBy', { name: people[row.requestedBy] ?? t('someone'), when: formatWhen(locale, row.requestedAt) })}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {actions.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">{t(page.abilities.manage ? 'actions.emptyManage' : 'actions.empty')}</Card>
      ) : (
        <div className={tableWrapCls}>
          <table className="w-full text-sm">
            <thead className={theadCls}><tr>
              <th className={thCls}>{t('actions.name')}</th><th className={thCls}>{t('actions.connection')}</th>
              <th className={thCls}>{t('actions.companies')}</th><th className={thCls}>{t('actions.fields')}</th>
              <th className={thCls}>{t('actions.status')}</th><th className={thCls}>{t('actions.updated')}</th>
            </tr></thead>
            <tbody className={tbodyCls}>
              {actions.map(action => {
                const status = apiActionStatus(action);
                return (
                  <tr key={action.id}>
                    <td className="px-3 py-2"><Link href={`/admin/settings/api-builder/${action.id}`} className="font-medium text-primary hover:underline">{action.name}</Link></td>
                    <td className="px-3 py-2">{action.connectionName}</td>
                    <td className="px-3 py-2 tabular-nums">{action.companyIds.length}</td>
                    <td className="px-3 py-2 tabular-nums">{action.currentVersion.fields.length}{action.currentVersion.sensitiveFields.length > 0 && <span className="ml-1 text-xs text-amber-700 dark:text-amber-300">{t('actions.sensitiveCount', { count: action.currentVersion.sensitiveFields.length })}</span>}</td>
                    <td className="px-3 py-2"><StatusBadge status={STATUS_TONE[status]} label={t(`status.${status}`)} /></td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatWhen(locale, action.updatedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </ApiBuilderFrame>
  );
}
