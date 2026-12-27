import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import { saveConnectionAction } from '../../actions';
import { ConnectionEditor } from '../../connection-editor';
import { ApiBuilderFrame } from '../../frame';
import { scopedSession } from '@/lib/scope';
import { apiBuilderGate } from '../../gate';

/** Board 4972accf — NEW CONNECTION, for a person who may manage API actions somewhere; the companies offered are the
 * ones they manage. Reads: the reach and company names. */
export default async function NewApiConnectionPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { s } = await scopedSession();
  const page = await apiBuilderGate(s);
  if (!page.abilities.manage) redirect('/admin/settings/api-builder/connections');
  const t = await getTranslations('apiBuilder');
  const { error } = await searchParams;
  return (
    <ApiBuilderFrame tab="connections" title={t('connection.newTitle')} back={{ href: '/admin/settings/api-builder/connections', label: t('backToConnections') }} error={error}>
      <Card className="p-4 sm:p-6">
        <ConnectionEditor save={saveConnectionAction} cancelHref="/admin/settings/api-builder/connections" setSlots={[]}
          companies={page.companies.filter(company => company.manage)}
          initial={{ id: null, expectedVersionId: null, name: '', companyIds: [], baseUrl: '', receiverName: '', receiverCountry: 'MY', purpose: '', signIn: { kind: 'none' } }} />
      </Card>
    </ApiBuilderFrame>
  );
}
