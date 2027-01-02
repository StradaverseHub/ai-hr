import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { listOnehrHistory, listOnehrLedPeople, historyTabs, ledTabs, type HistoryTab, type LedTab } from '@/packs/performance/service';
import { PageHeader } from '@/components/ui';
import { LedHistory } from '../onehr/led-history';
import { LedPeople } from '../onehr/led-people';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * WP-E (CF-08) — "What you led". Every authenticated person reaches it; the data is only the people the viewer
 * leads through app.onehr_leader_role (line manager, HOD, BU CEO, BG CEO or group chief seat). Someone who
 * leads nobody sees an empty page, never a refusal that would say more. Below it, the closed cycles the viewer led when they
 * closed, in a seat they may have left since.
 */
export default async function WhatYouLedPage({ searchParams }: { searchParams: Promise<{ cycle?: string; tab?: string; closed?: string; role?: string }> }) {
  await requireModule('performance');
  const { s } = await scopedSession(), q = await searchParams, t = await getTranslations('onehr.led');
  const data = await listOnehrLedPeople(s, {
    cycleId: q.cycle && UUID.test(q.cycle) ? q.cycle : undefined,
    tab: (ledTabs as readonly string[]).includes(q.tab ?? '') ? (q.tab as LedTab) : undefined,
  });
  const history = await listOnehrHistory(s, {
    cycleId: q.closed && UUID.test(q.closed) ? q.closed : undefined,
    tab: (historyTabs as readonly string[]).includes(q.role ?? '') ? (q.role as HistoryTab) : undefined,
  });
  return <div className="mx-auto max-w-6xl space-y-6">
    <PageHeader back={{ href: '/performance', label: t('back') }} title={t('title')} description={t('description')}/>
    {(data.cycle || !history.cycle) && <LedPeople data={data}/>}
    {history.cycle && <LedHistory key={`${history.cycle.id}.${history.tab}`} data={history} keep={{ cycle: q.cycle, tab: q.tab }}/>}
  </div>;
}
