import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import { defaultActionSettings } from '@/core/api-builder/actions';
import { listConnections } from '@/core/api-builder/connections';
import { saveActionAction } from '../actions';
import { ActionEditor } from '../action-editor';
import { apiEditorFields, editorConnections } from '../editor-data';
import { ApiBuilderFrame } from '../frame';
import { scopedSession } from '@/lib/scope';
import { apiBuilderGate } from '../gate';

/**
 * Board 4972accf — NEW API ACTION. For a person who may manage API actions somewhere; the companies offered are the
 * ones they manage, the connections the live ones they can see. Saving creates a draft: nothing is sent until a second
 * person approves it. Reads: the reach and company names, the connections.
 */
export default async function NewApiActionPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { s } = await scopedSession();
  const page = await apiBuilderGate(s);
  if (!page.abilities.manage) redirect('/admin/settings/api-builder');
  const t = await getTranslations('apiBuilder');
  const { error } = await searchParams;
  const connections = editorConnections(await listConnections(s));
  const companies = page.companies.filter(company => company.manage);
  const fields = await apiEditorFields();
  const settings = defaultActionSettings(connections[0]?.id ?? '', []);
  return (
    <ApiBuilderFrame tab="actions" title={t('actions.newTitle')} back={{ href: '/admin/settings/api-builder', label: t('backToActions') }} error={error}>
      {connections.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">{t('actions.needConnection')}</Card>
      ) : (
        <Card className="p-4 sm:p-6">
          <ActionEditor save={saveActionAction} cancelHref="/admin/settings/api-builder" companies={companies} connections={connections} fields={fields} unreadable={[]}
            initial={{ id: null, expectedVersionId: null, name: '', ...settings }} />
        </Card>
      )}
    </ApiBuilderFrame>
  );
}
