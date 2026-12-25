import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, btnGhost } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { ApiBuilderError } from '@/core/api-builder/access';
import { readConnection } from '@/core/api-builder/connections';
import { apiBuilderPeople } from '@/core/api-builder/screens';
import { archiveConnectionAction, saveConnectionAction, testTokenAction } from '../../actions';
import { ConnectionEditor } from '../../connection-editor';
import { ApiBuilderFrame, formatWhen } from '../../frame';
import { scopedSession } from '@/lib/scope';
import { apiBuilderGate } from '../../gate';

/**
 * Board 4972accf — ONE CONNECTION. A manager edits it (a changed address or sign-in makes a new version, and every API
 * action using it needs approval again before it sends with the change), replaces a secret, tries the token step on
 * its own (only "it worked" and the expiry are shown, never the token), or archives it once no action uses it. A viewer
 * sees the settings and which secrets are set and when, never a secret. Reads: the reach, the connection with its
 * versions and secret slots, the people named.
 */
export default async function ApiConnectionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { s } = await scopedSession();
  const page = await apiBuilderGate(s);
  const { id } = await params, { error } = await searchParams;
  const t = await getTranslations('apiBuilder'), locale = await getLocale();
  const connection = await readConnection(s, id).catch(e => { if (e instanceof ApiBuilderError && e.code === 'not_found') notFound(); throw e; });
  const current = connection.currentVersion, manage = connection.abilities.manage && !connection.archived;
  const people = await apiBuilderPeople(s, connection.versions.map(version => version.createdBy));
  const setSlots = connection.secretSlots.map(slot => slot.slot);
  const missing = connection.requiredSlots.filter(slot => !setSlots.includes(slot));
  const companyName = new Map(page.companies.map(company => [company.id, company.name]));
  const slotLabel = (slot: string) => slot.startsWith('header:') ? t('connection.secret.header', { n: Number(slot.slice(7)) + 1 }) : t(`connection.secret.${slot}`);

  const headerActions = manage ? (
    <>
      {current.signIn.kind !== 'none' && <form action={testTokenAction}><input type="hidden" name="id" value={connection.id} /><button type="submit" className={btnGhost}>{t('connection.testToken')}</button></form>}
      <form action={archiveConnectionAction}><input type="hidden" name="id" value={connection.id} />
        <ConfirmSubmit title={t('connection.archiveTitle')} description={t('connection.archiveHelp')} confirmLabel={t('connection.archive')}>{t('connection.archive')}</ConfirmSubmit></form>
    </>
  ) : undefined;

  return (
    <ApiBuilderFrame tab="connections" title={connection.name} description={t('connection.detailDescription', { receiver: current.receiverName })}
      back={{ href: '/admin/settings/api-builder/connections', label: t('backToConnections') }} actions={headerActions} error={error}>
      {connection.archived && <p role="status" className="text-sm text-muted-foreground">{t('connection.archivedHelp')}</p>}
      {missing.length > 0 && <p role="alert" className="text-sm text-destructive">{t('connection.missingSecrets', { slots: missing.map(slotLabel).join(', ') })}</p>}

      <Card className="space-y-3 p-4" aria-labelledby="api-secrets">
        <h2 id="api-secrets" className="text-base font-semibold">{t('connection.secretsTitle')}</h2>
        {connection.requiredSlots.length === 0 ? <p className="text-sm text-muted-foreground">{t('connection.noSecrets')}</p> : (
          <ul className="space-y-1 text-sm">
            {connection.requiredSlots.map(slot => {
              const set = connection.secretSlots.find(row => row.slot === slot);
              return <li key={slot}>{slotLabel(slot)}: {set ? t('connection.secretSetAt', { when: formatWhen(locale, set.setAt) }) : t('connection.secretNotSet')}</li>;
            })}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">{t('connection.secretHelp')}</p>
      </Card>

      {manage ? (
        <Card className="p-4 sm:p-6">
          <ConnectionEditor save={saveConnectionAction} cancelHref="/admin/settings/api-builder/connections" setSlots={setSlots}
            companies={page.companies.filter(company => company.manage || connection.companyIds.includes(company.id))}
            initial={{ id: connection.id, expectedVersionId: current.id, name: connection.name, companyIds: connection.companyIds, baseUrl: current.baseUrl,
              receiverName: current.receiverName, receiverCountry: current.receiverCountry, purpose: current.purpose, signIn: current.signIn }} />
        </Card>
      ) : (
        <Card className="space-y-3 p-4" aria-labelledby="api-connection-settings">
          <h2 id="api-connection-settings" className="text-base font-semibold">{t('detail.summary')}</h2>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[12rem_1fr]">
            <dt className="text-muted-foreground">{t('connection.baseUrl')}</dt><dd className="break-all font-mono text-xs">{current.baseUrl}</dd>
            <dt className="text-muted-foreground">{t('connection.receiverName')}</dt><dd>{current.receiverName} ({current.receiverCountry})</dd>
            <dt className="text-muted-foreground">{t('connection.purpose')}</dt><dd className="whitespace-pre-wrap">{current.purpose}</dd>
            <dt className="text-muted-foreground">{t('connection.signIn')}</dt><dd>{t(`signIn.${current.signIn.kind}`)}</dd>
            <dt className="text-muted-foreground">{t('editor.companies')}</dt><dd>{connection.companyIds.map(companyId => companyName.get(companyId) ?? t('detail.companyHidden')).join(', ')}</dd>
          </dl>
        </Card>
      )}

      <Card className="space-y-3 p-4" aria-labelledby="api-connection-versions">
        <h2 id="api-connection-versions" className="text-base font-semibold">{t('connection.versions')}</h2>
        <ul className="divide-y divide-border text-sm">
          {connection.versions.map(version => (
            <li key={version.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span>{t('connection.versionLine', { n: version.versionNo, url: version.baseUrl, method: t(`signIn.${version.signIn.kind}`) })}</span>
              <span className="text-muted-foreground">{people[version.createdBy] ?? t('someone')} · {formatWhen(locale, version.createdAt)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </ApiBuilderFrame>
  );
}
