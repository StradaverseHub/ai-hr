import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, StatusBadge, btnGhost, btnPrimary, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { ApiBuilderError } from '@/core/api-builder/access';
import { readAction, type ActionVersion } from '@/core/api-builder/actions';
import { listConnections, readConnection, type ConnectionDetail } from '@/core/api-builder/connections';
import { listRuns, sampleRecords } from '@/core/api-builder/run';
import { apiBuilderPeople } from '@/core/api-builder/screens';
import { apiBatches } from '@/lib/outbound/payload';
import {
  decideApprovalAction, deleteActionAction, requestApprovalAction, runNowAction, saveActionAction, sendTestAction, setActionPausedAction, withdrawApprovalAction,
} from '../actions';
import { ActionEditor } from '../action-editor';
import { apiEditorFields, editorConnections } from '../editor-data';
import { ApiBuilderFrame, formatWhen } from '../frame';
import { scopedSession } from '@/lib/scope';
import { apiBuilderGate } from '../gate';
import { apiActionStatus, apiBuilderReason, approvalCurrent } from '../labels';

/**
 * Board 4972accf (API Builder, stage 1) — ONE API ACTION: what it sends, to whom and from which companies; what changed
 * since the last approval (marked); the approval request and its decision; a preview of the body with made-up
 * employees; Send test, Run now, Pause / Resume, Edit and Delete for a person who manages it; Approve / Reject for a
 * second person who may approve it. Never shows employee data or a receiver's reply. Reads: the reach, the action with
 * its versions and approvals, its connection (when the person may see it), the last runs, the people named.
 */
const STATUS_TONE = { approved: 'active', changed: 'active_serving_notice', pending: 'probation', draft: 'draft', paused: 'resigned' } as const;

type Change = 'companies' | 'connection' | 'population' | 'fields' | 'address' | 'headers' | 'body';
function changes(current: ActionVersion, approved: ActionVersion | undefined, connectionChanged: boolean): Set<Change> {
  const out = new Set<Change>();
  if (!approved) return out;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (!same([...current.companyIds].sort(), [...approved.companyIds].sort())) out.add('companies');
  if (current.connectionId !== approved.connectionId || connectionChanged) out.add('connection');
  if (current.population !== approved.population) out.add('population');
  if (!same(current.fields, approved.fields)) out.add('fields');
  if (current.method !== approved.method || current.path !== approved.path) out.add('address');
  if (!same(current.headers, approved.headers)) out.add('headers');
  if (current.shape !== approved.shape || current.batchSize !== approved.batchSize) out.add('body');
  return out;
}

export default async function ApiActionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; edit?: string }> }) {
  const { s } = await scopedSession();
  const page = await apiBuilderGate(s);
  const { id } = await params, { error, edit } = await searchParams;
  const t = await getTranslations('apiBuilder'), locale = await getLocale();
  const action = await readAction(s, id).catch(e => { if (e instanceof ApiBuilderError && e.code === 'not_found') notFound(); throw e; });
  const current = action.currentVersion, approved = action.versions.find(version => version.id === action.approvedVersionId);
  const connection: ConnectionDetail | null = await readConnection(s, current.connectionId).catch(() => null);
  const connectionVersion = connection?.currentVersion ?? null;
  const changed = changes(current, approved, !!approved && !!connection && action.approvedConnectionVersionId !== connection.currentVersion.id);
  // What Run now sends with: the connection version that was approved, which can be older than the current one.
  const approvedConnection = connection?.versions.find(version => version.id === action.approvedConnectionVersionId) ?? null;
  const tokenUrl = (version: typeof connectionVersion) => version && 'tokenUrl' in version.signIn ? version.signIn.tokenUrl : null;
  const secretReplaced = !!approvedConnection && !!connectionVersion && JSON.stringify(Object.entries(approvedConnection.secretIds).sort()) !== JSON.stringify(Object.entries(connectionVersion.secretIds).sort());
  const pending = action.approvals.find(approval => approval.outcome === 'pending');
  const lastDecision = action.approvals.find(approval => approval.outcome !== 'pending');
  const runs = await listRuns(s, { actionId: action.id, limit: 5 });
  const people = await apiBuilderPeople(s, [pending?.requestedBy, pending?.versionAuthor, lastDecision?.decidedBy, ...runs.map(run => run.startedBy)]);
  const status = apiActionStatus(action), { manage, approve } = action.abilities;
  const fields = await apiEditorFields(), byId = new Map(fields.map(field => [field.id, field]));
  const companyName = new Map(page.companies.map(company => [company.id, company.name]));
  const isSelf = !!pending && [pending.requestedBy, pending.versionAuthor, pending.connectionAuthor].includes(s.userId ?? '');
  const canRun = manage && !!action.approvedVersionId && !action.pausedAt;
  const preview = apiBatches({
    runId: '00000000-0000-4000-8000-000000000000', dataset: 'employees', test: true, mode: 'all', sentAt: new Date(), shape: current.shape, batchSize: current.batchSize,
    records: sampleRecords('0'.repeat(64), current.fields),
  })[0]?.body ?? '';
  const mark = (key: Change) => changed.has(key) ? <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-xs text-sky-900 dark:bg-sky-500/15 dark:text-sky-200">{t('detail.changed')}</span> : null;
  const editing = edit === '1' && manage;

  const headerActions = manage ? (
    <>
      {!editing && <Link href={`/admin/settings/api-builder/${action.id}?edit=1`} className={btnGhost}>{t('detail.edit')}</Link>}
      <form action={setActionPausedAction}><input type="hidden" name="id" value={action.id} /><input type="hidden" name="paused" value={action.pausedAt ? 'false' : 'true'} />
        <button type="submit" className={btnGhost}>{t(action.pausedAt ? 'detail.resume' : 'detail.pause')}</button></form>
      <form action={deleteActionAction}><input type="hidden" name="id" value={action.id} />
        <ConfirmSubmit title={t('detail.deleteTitle')} description={t('detail.deleteHelp')} confirmLabel={t('detail.delete')}>{t('detail.delete')}</ConfirmSubmit></form>
    </>
  ) : undefined;

  return (
    <ApiBuilderFrame tab="actions" title={action.name} description={t('detail.description', { connection: action.connectionName })}
      back={{ href: '/admin/settings/api-builder', label: t('backToActions') }} actions={headerActions} error={error}>
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge status={STATUS_TONE[status]} label={t(`status.${status}`)} />
        <span className="text-sm text-muted-foreground">{t(`statusHelp.${status}`)}</span>
      </div>

      {editing ? (
        <Card className="p-4 sm:p-6">
          <ActionEditor save={saveActionAction} cancelHref={`/admin/settings/api-builder/${action.id}`}
            companies={page.companies.filter(company => company.manage)} connections={editorConnections(await listConnections(s))} fields={fields} unreadable={action.unreadableFields}
            initial={{ id: action.id, expectedVersionId: current.id, name: action.name, companyIds: current.companyIds, connectionId: current.connectionId, population: current.population,
              fields: current.fields, method: current.method, path: current.path, headers: current.headers, shape: current.shape, batchSize: current.batchSize }} />
        </Card>
      ) : (
        <>
          {action.unreadableFields.length > 0 && <p role="alert" className="text-sm text-destructive">{t('editor.unreadable', { fields: action.unreadableFields.map(field => byId.get(field)?.label ?? field).join(', ') })}</p>}

          <Card className="space-y-3 p-4" aria-labelledby="api-approval">
            <h2 id="api-approval" className="text-base font-semibold">{t('approval.title')}</h2>
            {pending ? (
              <div className="space-y-3 text-sm">
                <p>{t('approval.requestedBy', { name: people[pending.requestedBy] ?? t('someone'), when: formatWhen(locale, pending.requestedAt) })}</p>
                {pending.requestNote && <p className="whitespace-pre-wrap rounded-md bg-muted/50 p-3">{pending.requestNote}</p>}
                {approve && !isSelf && (
                  <form action={decideApprovalAction} className="space-y-2">
                    <input type="hidden" name="actionId" value={action.id} /><input type="hidden" name="approvalId" value={pending.id} />
                    <label className="block text-sm">{t('approval.note')}<textarea name="note" className={inputCls} rows={2} maxLength={2000} /></label>
                    <p className="text-xs text-muted-foreground">{t('approval.decideHelp')}</p>
                    <div className="flex flex-wrap gap-2">
                      <button type="submit" name="outcome" value="approved" className={btnPrimary}>{t('approval.approve')}</button>
                      <button type="submit" name="outcome" value="rejected" className={btnGhost}>{t('approval.reject')}</button>
                    </div>
                  </form>
                )}
                {approve && isSelf && <p className="text-muted-foreground">{t('approval.notYours')}</p>}
                {pending.requestedBy === s.userId && (
                  <form action={withdrawApprovalAction}><input type="hidden" name="actionId" value={action.id} /><input type="hidden" name="approvalId" value={pending.id} />
                    <button type="submit" className={btnGhost}>{t('approval.withdraw')}</button></form>
                )}
              </div>
            ) : (
              <div className="space-y-3 text-sm">
                {lastDecision && <p>{t(`approval.last.${lastDecision.outcome}`, { name: people[lastDecision.decidedBy ?? ''] ?? t('someone'), when: formatWhen(locale, lastDecision.decidedAt) })}{lastDecision.decisionNote ? ` — ${lastDecision.decisionNote}` : ''}</p>}
                {manage && (status === 'draft' || status === 'changed' || (status === 'paused' && !approvalCurrent(action))) && (
                  <form action={requestApprovalAction} className="space-y-2">
                    <input type="hidden" name="id" value={action.id} /><input type="hidden" name="versionId" value={current.id} />
                    <label className="block text-sm">{t('approval.requestNote')}<textarea name="note" className={inputCls} rows={2} maxLength={2000} /></label>
                    <button type="submit" className={btnPrimary}>{t('approval.submit')}</button>
                  </form>
                )}
              </div>
            )}
          </Card>

          <Card className="space-y-3 p-4" aria-labelledby="api-summary">
            <h2 id="api-summary" className="text-base font-semibold">{t('detail.summary')}</h2>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[12rem_1fr]">
              <dt className="text-muted-foreground">{t('detail.receiver')}</dt>
              <dd>{connectionVersion ? `${connectionVersion.receiverName} (${connectionVersion.receiverCountry})` : t('detail.connectionHidden')}{mark('connection')}</dd>
              <dt className="text-muted-foreground">{t('detail.purpose')}</dt><dd>{connectionVersion?.purpose ?? '—'}</dd>
              <dt className="text-muted-foreground">{t('detail.address')}</dt>
              <dd className="break-all font-mono text-xs">{current.method} {connectionVersion ? connectionVersion.baseUrl : '…'}{current.path}{mark('address')}
                {approvedConnection && connectionVersion && approvedConnection.baseUrl !== connectionVersion.baseUrl && <span className="ml-2 text-sky-700 dark:text-sky-300">{t('detail.renamed', { from: approvedConnection.baseUrl })}</span>}</dd>
              <dt className="text-muted-foreground">{t('detail.signIn')}</dt><dd>{connectionVersion ? t(`signIn.${connectionVersion.signIn.kind}`) : '—'}
                {secretReplaced && <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-xs text-sky-900 dark:bg-sky-500/15 dark:text-sky-200">{t('detail.secretChanged')}</span>}</dd>
              {tokenUrl(connectionVersion) && (
                <><dt className="text-muted-foreground">{t('connection.tokenUrl')}</dt>
                  <dd className="break-all font-mono text-xs">{tokenUrl(connectionVersion)}{approvedConnection && tokenUrl(approvedConnection) !== tokenUrl(connectionVersion) && <span className="ml-2 text-sky-700 dark:text-sky-300">{t('detail.renamed', { from: tokenUrl(approvedConnection) ?? '—' })}</span>}</dd></>
              )}
              <dt className="text-muted-foreground">{t('editor.companies')}</dt>
              <dd>{current.companyIds.map(companyId => companyName.get(companyId) ?? t('detail.companyHidden')).join(', ')}{mark('companies')}</dd>
              <dt className="text-muted-foreground">{t('editor.population')}</dt><dd>{t(`population.${current.population}`)}{mark('population')}</dd>
              <dt className="text-muted-foreground">{t('editor.headers')}</dt>
              <dd>{current.headers.length ? current.headers.map(header => manage || approve ? `${header.name}: ${header.value}` : header.name).join(', ') : '—'}{mark('headers')}</dd>
              <dt className="text-muted-foreground">{t('editor.body')}</dt><dd>{t(`shape.${current.shape}`)} · {t('detail.batchOf', { size: current.batchSize })}{mark('body')}</dd>
            </dl>
          </Card>

          <Card className="space-y-3 p-4" aria-labelledby="api-fields">
            <h2 id="api-fields" className="text-base font-semibold">{t('editor.fields', { count: current.fields.length })}{mark('fields')}</h2>
            <div className={tableWrapCls}>
              <table className="w-full text-sm">
                <thead className={theadCls}><tr><th className={thCls}>{t('detail.receiverSees')}</th><th className={thCls}>{t('detail.ourField')}</th><th className={thCls}>{t('detail.mark')}</th></tr></thead>
                <tbody className={tbodyCls}>
                  <tr><td className="px-3 py-2 font-mono text-xs">recordId</td><td className="px-3 py-2 text-muted-foreground">{t('detail.recordId')}</td><td className="px-3 py-2" /></tr>
                  {current.fields.map(field => {
                    const before = approved?.fields.find(row => row.id === field.id);
                    return (
                      <tr key={field.id}>
                        <td className="px-3 py-2 font-mono text-xs">{field.key}</td>
                        <td className="px-3 py-2">{byId.get(field.id)?.label ?? field.id}</td>
                        <td className="px-3 py-2 text-xs">
                          {current.sensitiveFields.includes(field.id) && <span className="mr-2 text-amber-700 dark:text-amber-300">{t('editor.sensitive')}</span>}
                          {approved && !before && <span className="text-sky-700 dark:text-sky-300">{t('detail.added')}</span>}
                          {before && before.key !== field.key && <span className="text-sky-700 dark:text-sky-300">{t('detail.renamed', { from: before.key })}</span>}
                        </td>
                      </tr>
                    );
                  })}
                  {approved?.fields.filter(field => !current.fields.some(row => row.id === field.id)).map(field => (
                    <tr key={`removed-${field.id}`} className="text-muted-foreground line-through"><td className="px-3 py-2 font-mono text-xs">{field.key}</td><td className="px-3 py-2">{byId.get(field.id)?.label ?? field.id}</td><td className="px-3 py-2 text-xs no-underline">{t('detail.removed')}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="space-y-3 p-4" aria-labelledby="api-preview">
            <h2 id="api-preview" className="text-base font-semibold">{t('detail.preview')}</h2>
            <p className="text-sm text-muted-foreground">{t('detail.previewHelp')}</p>
            <pre className="max-h-80 overflow-auto rounded-md bg-muted/50 p-3 text-xs" tabIndex={0}>{JSON.stringify(JSON.parse(preview || 'null'), null, 2)}</pre>
            {manage && (
              <div className="flex flex-wrap gap-2">
                <form action={sendTestAction}><input type="hidden" name="id" value={action.id} /><button type="submit" className={btnGhost}>{t('detail.sendTest')}</button></form>
                <form action={runNowAction}><input type="hidden" name="id" value={action.id} />
                  <ConfirmSubmit variant="default" disabled={!canRun} title={t('detail.runTitle')} description={t('detail.runHelp', { receiver: approvedConnection ? `${approvedConnection.receiverName} (${approvedConnection.baseUrl})` : action.connectionName })} confirmLabel={t('detail.runNow')}>{t('detail.runNow')}</ConfirmSubmit></form>
              </div>
            )}
            {manage && !canRun && <p className="text-xs text-muted-foreground">{t(action.pausedAt ? 'detail.runPaused' : 'detail.runNeedsApproval')}</p>}
          </Card>

          <Card className="space-y-3 p-4" aria-labelledby="api-runs">
            <div className="flex items-center justify-between gap-2">
              <h2 id="api-runs" className="text-base font-semibold">{t('runs.recent')}</h2>
              <Link href="/admin/settings/api-builder/runs" className="text-sm text-primary hover:underline">{t('runs.all')}</Link>
            </div>
            {runs.length === 0 ? <p className="text-sm text-muted-foreground">{t('runs.empty')}</p> : (
              <ul className="divide-y divide-border text-sm">
                {runs.map(run => {
                  const reason = apiBuilderReason(run.reason, run.statusCode);
                  return (
                    <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <Link href={`/admin/settings/api-builder/runs/${run.id}`} className="text-primary hover:underline">{formatWhen(locale, run.createdAt)} · {t(`runs.kind.${run.kind}`)}</Link>
                      <span>{t(`runs.state.${run.state}`)}{run.reason ? ` — ${t(`reasons.${reason.key}`, reason.values)}` : ''}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}
    </ApiBuilderFrame>
  );
}
